// A store may stop taking messages from a customer. The customer still reads what was written, and is told that writing is off.
import { withIdentity, audit, emit } from '../db.js';
import { fail } from '../errors.js';

export async function blockCustomer(pool, ctx, conversationId, input) {
  if (ctx.role === 'viewer') fail(403, 'VIEWER_CANNOT_WRITE');
  const reason = typeof input.reason === 'string' ? input.reason.trim().slice(0, 300) || null : null;
  return withIdentity(pool, ctx, async (client) => {
    const c = (await client.query('SELECT tenant_id, kind, customer_ref, customer_name FROM support.conversations WHERE id = $1', [conversationId])).rows[0] || fail(404, 'CONVERSATION_NOT_FOUND');
    if (c.kind !== 'customer' || c.tenant_id !== ctx.tenantId || !c.customer_ref) fail(403, 'FORBIDDEN');
    await client.query('INSERT INTO support.blocked_customers (tenant_id, customer_ref, customer_name, reason, blocked_by) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING', [c.tenant_id, c.customer_ref, c.customer_name, reason, ctx.userName]);
    await emit(client, c.tenant_id, 'customer.blocked', { conversationId });
    await audit(client, ctx, c.tenant_id, 'customer.block', 'conversation', conversationId, null, null);
    return { blocked: true };
  });
}
export const listBlocked = (pool, ctx) => withIdentity(pool, ctx, async (client) => ({
  blocked: (await client.query('SELECT customer_ref, customer_name, reason, blocked_by, created_at FROM support.blocked_customers WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 200', [ctx.tenantId])).rows
    .map((b) => ({ customerRef: b.customer_ref, customerName: b.customer_name, reason: b.reason, by: b.blocked_by, at: b.created_at })) }));
export async function unblockCustomer(pool, ctx, input) {
  if (!['owner', 'admin'].includes(ctx.role)) fail(403, 'FORBIDDEN');
  return withIdentity(pool, ctx, async (client) => {
    const ref = input.conversationId ? (await client.query('SELECT customer_ref FROM support.conversations WHERE id = $1 AND tenant_id = $2', [input.conversationId, ctx.tenantId])).rows[0]?.customer_ref : input.customerRef;
    const gone = (await client.query('DELETE FROM support.blocked_customers WHERE tenant_id = $1 AND customer_ref = $2', [ctx.tenantId, String(ref || '')])).rowCount;
    if (gone) await audit(client, ctx, ctx.tenantId, 'customer.unblock', 'tenant', ctx.tenantId, null, null);
    return { blocked: false };
  });
}
