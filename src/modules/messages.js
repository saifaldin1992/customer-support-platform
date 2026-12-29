// Sending and reading messages. One transaction holds the message, its event and its audit line.
import { withIdentity, audit, emit } from '../db.js';
import { fail } from '../errors.js';

const sideName = { customer: 'customer', member: 'store', platform: 'platform' };

export async function sendMessage(pool, ctx, input, config) {
  const body = typeof input.body === 'string' ? input.body.trim() : '';
  if (!body) fail(400, 'EMPTY_BODY');
  if (body.length > 5000) fail(400, 'BODY_TOO_LONG');
  if (!input.idempotencyKey || input.idempotencyKey.length > 200) fail(400, 'IDEMPOTENCY_KEY_REQUIRED');
  if (!input.conversationId) fail(400, 'CONVERSATION_REQUIRED');
  const visibility = input.note ? 'note' : 'public';
  if (input.note && ctx.side === 'customer') fail(403, 'FORBIDDEN');

  return withIdentity(pool, ctx, async (client) => {
    // Locking the conversation row orders senders one after another: numbers have no gaps, a retry sees the first try.
    const conv = (await client.query(
      `SELECT tenant_id, kind, status, last_seq, customer_name, first_responded_at, sla_first_response_due_at, assigned_to
       FROM support.conversations WHERE id = $1 FOR UPDATE`, [input.conversationId])).rows[0];
    if (!conv) fail(404, 'CONVERSATION_NOT_FOUND');
    if (ctx.role === 'viewer' && conv.kind !== 'team') fail(403, 'VIEWER_CANNOT_WRITE');

    const senderSide = sideName[ctx.side];
    const existing = (await client.query(
      `SELECT id, sequence_number, sender_side, sender_id FROM support.messages WHERE tenant_id = $1 AND conversation_id = $2 AND idempotency_key = $3`,
      [conv.tenant_id, input.conversationId, input.idempotencyKey])).rows[0];
    if (existing) {
      if (existing.sender_side !== senderSide || (existing.sender_id || null) !== (ctx.userId || null)) fail(409, 'IDEMPOTENCY_KEY_USED');
      return { messageId: existing.id, sequenceNumber: Number(existing.sequence_number), deduped: true };
    }

    const seq = Number(conv.last_seq) + 1;
    const senderName = ctx.side === 'customer' ? conv.customer_name || 'زبون' : ctx.userName;
    const { id: messageId } = (await client.query(
      `INSERT INTO support.messages (tenant_id, conversation_id, sequence_number, sender_side, sender_id, sender_name, visibility, body, idempotency_key)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [conv.tenant_id, input.conversationId, seq, senderSide, ctx.userId || null, senderName, visibility, body, input.idempotencyKey])).rows[0];

    const customerWrote = ctx.side === 'customer';
    const reopened = customerWrote && conv.status === 'closed';
    const startClock = customerWrote && (reopened || !conv.sla_first_response_due_at);
    const firstReply = conv.kind === 'customer' && !customerWrote && visibility === 'public' && !conv.first_responded_at;
    await client.query(
      `UPDATE support.conversations SET last_seq = $2, last_message_at = now(), updated_at = now(),
         status = CASE WHEN $3 THEN 'open' ELSE status END,
         first_responded_at = CASE WHEN $4 THEN NULL WHEN $5 THEN now() ELSE first_responded_at END,
         sla_first_response_due_at = CASE WHEN $4 THEN now() + $6 * interval '1 minute' ELSE sla_first_response_due_at END,
         sla_resolution_due_at = CASE WHEN $4 THEN now() + $7 * interval '1 minute' ELSE sla_resolution_due_at END,
         sla_breached = CASE WHEN $4 THEN FALSE ELSE sla_breached END
       WHERE id = $1`,
      [input.conversationId, seq, reopened, startClock, firstReply, config.firstResponseMinutes, config.resolutionMinutes]);

    // The event carries no text: the host platform learns that something arrived and fetches it with its own rights.
    await emit(client, conv.tenant_id, 'message.created', { conversationId: input.conversationId, messageId, sequenceNumber: seq, kind: conv.kind, senderSide, senderId: ctx.userId || null, visibility });
    await audit(client, ctx, conv.tenant_id, 'message.send', 'message', messageId, null, { conversationId: input.conversationId, sequenceNumber: seq, visibility });
    return { messageId, sequenceNumber: seq, deduped: false };
  });
}

export async function listMessages(pool, ctx, conversationId, { after, before, limit }) {
  const n = Math.min(Math.max(Number(limit) || 50, 1), 100);
  const cursor = (v) => (v === null || v === undefined || v === '' ? null : /^\d{1,15}$/.test(v) ? v : fail(400, 'INVALID_CURSOR'));
  const [from, to] = [cursor(after), cursor(before)];
  return withIdentity(pool, ctx, async (client) => {
    const conv = (await client.query('SELECT tenant_id, kind, status FROM support.conversations WHERE id = $1', [conversationId])).rows[0];
    if (!conv) fail(404, 'CONVERSATION_NOT_FOUND');
    const { rows } = await client.query(
      `SELECT id, sequence_number, sender_side, sender_id, sender_name, visibility, body, created_at FROM support.messages
       WHERE tenant_id = $1 AND conversation_id = $2 AND ($3::bigint IS NULL OR sequence_number > $3::bigint) AND ($4::bigint IS NULL OR sequence_number < $4::bigint)
       ORDER BY sequence_number ${from === null ? 'DESC' : 'ASC'} LIMIT ${n}`,
      [conv.tenant_id, conversationId, from, to]);
    if (from === null) rows.reverse();
    return {
      status: conv.status,
      messages: rows.map((m) => ({
        id: m.id, sequenceNumber: Number(m.sequence_number), senderSide: m.sender_side,
        // A customer sees the store's name, not the person's.
        senderName: ctx.side === 'customer' && m.sender_side === 'store' ? ctx.tenantName : m.sender_name,
        mine: ctx.side === 'customer' ? m.sender_side === 'customer' : m.sender_id === ctx.userId,
        note: m.visibility === 'note', body: m.body, createdAt: m.created_at,
      })),
    };
  });
}

export async function markRead(pool, ctx, conversationId, seq) {
  if (!Number.isSafeInteger(seq) || seq < 0) fail(400, 'INVALID_CURSOR');
  return withIdentity(pool, ctx, async (client) => {
    const conv = (await client.query('SELECT tenant_id, last_seq FROM support.conversations WHERE id = $1', [conversationId])).rows[0];
    if (!conv) fail(404, 'CONVERSATION_NOT_FOUND');
    const { rows } = await client.query(
      `INSERT INTO support.conversation_reads AS r (tenant_id, conversation_id, reader, last_read_seq) VALUES ($1,$2,$3,least($4::bigint,$5::bigint))
       ON CONFLICT (tenant_id, conversation_id, reader) DO UPDATE SET last_read_seq = greatest(r.last_read_seq, excluded.last_read_seq), updated_at = now()
       RETURNING last_read_seq`, [conv.tenant_id, conversationId, ctx.userId || 'customer', seq, conv.last_seq]);
    return { lastReadSeq: Number(rows[0].last_read_seq) };
  });
}
