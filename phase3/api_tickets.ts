// Phase 3 - Step 3: Tickets API
// Ticket is independent entity. One ticket -> many conversations.
// Cross-tenant link fails at DB level via composite FK.

import { withTenant, type RequestContext } from './tenant_router.js';

export interface Db {
  query: (sql: string, params: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
}

export async function createTicket(
  db: Db, ctx: RequestContext,
  input: { title: string; priority?: 'low' | 'medium' | 'high' | 'urgent'; conversationIds?: string[] }
) {
  if (!['owner', 'admin', 'agent'].includes(ctx.role)) throw new Error('FORBIDDEN_CREATE_TICKET');
  if (!input.title.trim()) throw new Error('EMPTY_TITLE');
  return withTenant(db, ctx, async () => {
    const t = await db.query(
      `INSERT INTO tickets (tenant_id, title, priority, created_by) VALUES ($1,$2,$3,$4) RETURNING id`,
      [ctx.tenantId, input.title, input.priority ?? 'medium', ctx.userId]
    );
    const ticketId = String(t.rows[0]['id']);
    for (const convId of input.conversationIds ?? []) {
      // Composite FK (tenant_id, conversation_id) rejects cross-tenant conversation
      await db.query(
        `INSERT INTO ticket_conversations (tenant_id, ticket_id, conversation_id) VALUES ($1,$2,$3)`,
        [ctx.tenantId, ticketId, convId]
      );
    }
    await db.query(
      `INSERT INTO audit_log (tenant_id, actor_id, action, entity_type, entity_id, after_json) VALUES ($1,$2,'ticket.create','ticket',$3,$4)`,
      [ctx.tenantId, ctx.userId, ticketId, JSON.stringify({ title: input.title })]
    );
    return { ticketId };
  });
}

export async function moveTicket(
  db: Db, ctx: RequestContext,
  input: { ticketId: string; status: 'open' | 'in_progress' | 'waiting' | 'resolved' | 'closed' }
) {
  if (!['owner', 'admin', 'agent'].includes(ctx.role)) throw new Error('FORBIDDEN_MOVE_TICKET');
  return withTenant(db, ctx, async () => {
    const before = await db.query(
      `SELECT status FROM tickets WHERE tenant_id=$1 AND id=$2`,
      [ctx.tenantId, input.ticketId]
    );
    if (before.rows.length === 0) throw new Error('TICKET_NOT_FOUND');
    await db.query(
      `UPDATE tickets SET status=$1, updated_at=now() WHERE tenant_id=$2 AND id=$3`,
      [input.status, ctx.tenantId, input.ticketId]
    );
    await db.query(
      `INSERT INTO audit_log (tenant_id, actor_id, action, entity_type, entity_id, before_json, after_json) VALUES ($1,$2,'ticket.move','ticket',$3,$4,$5)`,
      [ctx.tenantId, ctx.userId, input.ticketId, JSON.stringify({ status: before.rows[0]['status'] }), JSON.stringify({ status: input.status })]
    );
    return { ticketId: input.ticketId, status: input.status };
  });
}
