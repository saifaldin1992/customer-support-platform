// Phase 3 - Step 2: Messages API - Atomic Message + Outbox + Audit
// One transaction: sequence + message save + outbox + audit.
// Double-submit with same idempotency_key returns original, no duplicate.

import { withTenant, type RequestContext } from './tenant_router.js';

export interface Db {
  query: (sql: string, params: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
}

export async function sendMessage(
  db: Db,
  ctx: RequestContext,
  input: { conversationId: string; body: string; senderType: 'customer' | 'agent' }
): Promise<{ messageId: string; sequenceNumber: number; deduped: boolean }> {
  if (!ctx.idempotencyKey) throw new Error('IDEMPOTENCY_KEY_REQUIRED');
  if (!input.body.trim()) throw new Error('EMPTY_BODY');

  return withTenant(db, ctx, async () => {
    // 1) Idempotency: return existing if already processed
    const existing = await db.query(
      'SELECT id, sequence_number FROM messages WHERE tenant_id = $1 AND idempotency_key = $2',
      [ctx.tenantId, ctx.idempotencyKey]
    );
    if (existing.rows.length > 0) {
      return {
        messageId: String(existing.rows[0]['id']),
        sequenceNumber: Number(existing.rows[0]['sequence_number']),
        deduped: true,
      };
    }

    // 2) Next sequence - locked per conversation to avoid gaps/duplicates
    const seq = await db.query(
      `SELECT COALESCE(MAX(sequence_number), 0) + 1 AS next_seq FROM messages
       WHERE tenant_id = $1 AND conversation_id = $2 FOR UPDATE`,
      [ctx.tenantId, input.conversationId]
    );
    const nextSeq = Number(seq.rows[0]['next_seq']);

    // 3) Save message
    const msg = await db.query(
      `INSERT INTO messages (tenant_id, conversation_id, sequence_number, sender_type, sender_id, body, idempotency_key, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'saved') RETURNING id`,
      [ctx.tenantId, input.conversationId, nextSeq, input.senderType, ctx.userId, input.body, ctx.idempotencyKey]
    );
    const messageId = String(msg.rows[0]['id']);

    // 4) Outbox in SAME transaction
    await db.query(
      `INSERT INTO outbox (tenant_id, aggregate_type, aggregate_id, event_type, payload)
       VALUES ($1,'message',$2,'message.created',$3)`,
      [ctx.tenantId, messageId, JSON.stringify({ conversationId: input.conversationId, sequenceNumber: nextSeq })]
    );

    // 5) Audit in SAME transaction - COMMIT failure here rolls back everything (Fail-Closed)
    await db.query(
      `INSERT INTO audit_log (tenant_id, actor_id, action, entity_type, entity_id, after_json)
       VALUES ($1,$2,'message.send','message',$3,$4)`,
      [ctx.tenantId, ctx.userId, messageId, JSON.stringify({ body: input.body, sequenceNumber: nextSeq })]
    );

    return { messageId, sequenceNumber: nextSeq, deduped: false };
  });
}
