// Full Program - Backend Lib - Messages + Tickets (JS, runnable)
// Atomic: sequence + message + outbox + audit in ONE transaction.

export async function sendMessage(pool, ctx, input) {
  if (!ctx.idempotencyKey) throw new Error('IDEMPOTENCY_KEY_REQUIRED');
  if (!input.body || !input.body.trim()) throw new Error('EMPTY_BODY');
  const { withTenant } = await import('./tenant_router.js');
  return withTenant(pool, ctx, async (client) => {
    const existing = await client.query(
      'SELECT id, sequence_number FROM messages WHERE tenant_id = $1 AND idempotency_key = $2',
      [ctx.tenantId, ctx.idempotencyKey]
    );
    if (existing.rows.length > 0) {
      return { messageId: String(existing.rows[0].id), sequenceNumber: Number(existing.rows[0].sequence_number), deduped: true };
    }
    const seq = await client.query(
      'SELECT COALESCE(MAX(sequence_number),0)+1 AS next_seq FROM messages WHERE tenant_id=$1 AND conversation_id=$2',
      [ctx.tenantId, input.conversationId]
    );
    const nextSeq = Number(seq.rows[0].next_seq);
    const msg = await client.query(
      `INSERT INTO messages (tenant_id, conversation_id, sequence_number, sender_type, sender_id, body, idempotency_key, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'saved') RETURNING id`,
      [ctx.tenantId, input.conversationId, nextSeq, input.senderType, ctx.userId, input.body, ctx.idempotencyKey]
    );
    const messageId = String(msg.rows[0].id);
    await client.query(
      `INSERT INTO outbox (tenant_id, aggregate_type, aggregate_id, event_type, payload)
       VALUES ($1,'message',$2,'message.created',$3)`,
      [ctx.tenantId, messageId, JSON.stringify({ conversationId: input.conversationId, sequenceNumber: nextSeq })]
    );
    await client.query(
      `INSERT INTO audit_log (tenant_id, actor_id, action, entity_type, entity_id, after_json)
       VALUES ($1,$2,'message.send','message',$3,$4)`,
      [ctx.tenantId, ctx.userId, messageId, JSON.stringify({ body: input.body, sequenceNumber: nextSeq })]
    );
    return { messageId, sequenceNumber: nextSeq, deduped: false };
  });
}

export async function createTicket(pool, ctx, input) {
  if (!['owner','admin','agent'].includes(ctx.role)) throw new Error('FORBIDDEN_CREATE_TICKET');
  if (!input.title || !input.title.trim()) throw new Error('EMPTY_TITLE');
  const { withTenant } = await import('./tenant_router.js');
  return withTenant(pool, ctx, async (client) => {
    const t = await client.query(
      `INSERT INTO tickets (tenant_id, title, priority, created_by) VALUES ($1,$2,$3,$4) RETURNING id`,
      [ctx.tenantId, input.title, input.priority || 'medium', ctx.userId]
    );
    const ticketId = String(t.rows[0].id);
    for (const convId of input.conversationIds || []) {
      await client.query(
        `INSERT INTO ticket_conversations (tenant_id, ticket_id, conversation_id) VALUES ($1,$2,$3)`,
        [ctx.tenantId, ticketId, convId]
      );
    }
    await client.query(
      `INSERT INTO audit_log (tenant_id, actor_id, action, entity_type, entity_id, after_json) VALUES ($1,$2,'ticket.create','ticket',$3,$4)`,
      [ctx.tenantId, ctx.userId, ticketId, JSON.stringify({ title: input.title })]
    );
    return { ticketId };
  });
}
