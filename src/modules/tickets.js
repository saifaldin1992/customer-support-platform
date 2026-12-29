// Tickets: a piece of work inside one tenant, linked to any number of its conversations.
import { withIdentity, audit } from '../db.js';
import { fail } from '../errors.js';

export const listTickets = (pool, ctx, { status }) => withIdentity(pool, ctx, async (client) => ({
  tickets: (await client.query('SELECT id, title, status, priority, created_by, created_at, updated_at FROM support.tickets WHERE ($1::text IS NULL OR status = $1) ORDER BY updated_at DESC LIMIT 100', [status || null])).rows,
}));
export async function createTicket(pool, ctx, input) {
  if (ctx.role === 'viewer') fail(403, 'FORBIDDEN');
  const title = typeof input.title === 'string' ? input.title.trim().slice(0, 200) : '';
  if (!title) fail(400, 'EMPTY_TITLE');
  if (input.conversationIds !== undefined && !Array.isArray(input.conversationIds)) fail(400, 'INVALID_CONVERSATIONS');
  return withIdentity(pool, ctx, async (client) => {
    const { id } = (await client.query('INSERT INTO support.tickets (tenant_id, title, priority, created_by) VALUES ($1,$2,$3,$4) RETURNING id', [ctx.tenantId, title, input.priority || 'medium', ctx.userId])).rows[0];
    for (const c of input.conversationIds || []) await client.query('INSERT INTO support.ticket_conversations (tenant_id, ticket_id, conversation_id) VALUES ($1,$2,$3)', [ctx.tenantId, id, c]);
    await audit(client, ctx, ctx.tenantId, 'ticket.create', 'ticket', id, null, { title });
    return { ticketId: id };
  });
}
export async function moveTicket(pool, ctx, id, input) {
  if (ctx.role === 'viewer') fail(403, 'FORBIDDEN');
  return withIdentity(pool, ctx, async (client) => {
    const before = (await client.query('SELECT status FROM support.tickets WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!before) fail(404, 'TICKET_NOT_FOUND');
    await client.query('UPDATE support.tickets SET status = $2, updated_at = now() WHERE id = $1', [id, input.status]);
    await audit(client, ctx, ctx.tenantId, 'ticket.move', 'ticket', id, before, { status: input.status });
    return { ticketId: id, status: input.status };
  });
}
