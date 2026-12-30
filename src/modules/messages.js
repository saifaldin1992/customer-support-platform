// Sending and reading messages. One transaction holds the message, its event and its audit line.
import { withIdentity, continueAsSystem, audit, emit } from '../db.js';
import { readHours, isOpen, nextOpening, addOpenMinutes, openMinutes } from './hours.js';
import { queuePush } from './notifications.js';
import { nextQuestion } from './ratings.js';
import { answer, readAssistant, greeting } from './assistant.js';
import { phrase, languageOr } from '../lang/index.js';
import { fail } from '../errors.js';

const sideName = { customer: 'customer', member: 'store', platform: 'platform' };

export async function sendMessage(pool, ctx, input, config) {
  const body = typeof input.body === 'string' ? input.body.trim() : '';
  const pictureId = input.pictureId || null;
  if (!body && !pictureId) fail(400, 'EMPTY_BODY');
  if (body.length > 5000) fail(400, 'BODY_TOO_LONG');
  if (!input.idempotencyKey || input.idempotencyKey.length > 200) fail(400, 'IDEMPOTENCY_KEY_REQUIRED');
  if (!input.conversationId) fail(400, 'CONVERSATION_REQUIRED');
  const visibility = input.note ? 'note' : 'public';
  if (input.note && ctx.side === 'customer') fail(403, 'FORBIDDEN');
  if (ctx.blocked) fail(403, 'BLOCKED');

  return withIdentity(pool, ctx, async (client) => {
    // Locking the conversation row orders senders one after another: numbers have no gaps, a retry sees the first try.
    const conv = (await client.query(
      `SELECT tenant_id, kind, status, last_seq, customer_ref, customer_name, context_ref, language, first_responded_at, sla_first_response_due_at, away_sent_at, assistant, assistant_misses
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

    if (pictureId && !(await client.query('SELECT 1 FROM support.pictures WHERE id = $1 AND conversation_id = $2 AND sender_side = $3 AND sender_id IS NOT DISTINCT FROM $4::uuid AND visibility = $5',
      [pictureId, input.conversationId, senderSide, ctx.userId || null, visibility])).rows.length) fail(400, 'PICTURE_NOT_FOUND');
    const seq = Number(conv.last_seq) + 1;
    const senderName = ctx.side === 'customer' ? conv.customer_name || phrase(conv.language || ctx.language, 'customer') : ctx.userName;
    const { id: messageId } = (await client.query(
      `INSERT INTO support.messages (tenant_id, conversation_id, sequence_number, sender_side, sender_id, sender_name, visibility, body, idempotency_key, picture_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [conv.tenant_id, input.conversationId, seq, senderSide, ctx.userId || null, senderName, visibility, body, input.idempotencyKey, pictureId])).rows[0];

    const customerWrote = ctx.side === 'customer';
    const reopened = customerWrote && conv.status === 'closed';
    // While the assistant answers, nobody of the store is waited for: no clock and no ringing phones until it hands over.
    const helper = customerWrote && (reopened || conv.assistant === 'on') ? await readAssistant(client, conv.tenant_id) : null; const helped = Boolean(helper?.is_on && conv.kind === 'customer');
    if (reopened) conv.assistant_misses = 0;
    const startClock = customerWrote && !helped && (reopened || !conv.sla_first_response_due_at);
    const hours = customerWrote ? await readHours(client, conv.tenant_id) : null;
    const now = Date.now();
    const firstReply = conv.kind === 'customer' && !customerWrote && visibility === 'public' && !conv.first_responded_at;
    await client.query(
      `UPDATE support.conversations SET last_seq = $2, last_message_at = now(), updated_at = now(),
         status = CASE WHEN $3 THEN 'open' ELSE status END,
         first_responded_at = CASE WHEN $4 THEN NULL WHEN $5 THEN now() ELSE first_responded_at END,
         sla_first_response_due_at = CASE WHEN $4 THEN $6::timestamptz ELSE sla_first_response_due_at END,
         sla_resolution_due_at = CASE WHEN $4 THEN $7::timestamptz ELSE sla_resolution_due_at END,
         sla_breached = CASE WHEN $4 THEN FALSE ELSE sla_breached END,
         assistant = CASE WHEN $8::text IS NULL THEN assistant ELSE $8::text END, assistant_misses = $9, assistant_note = CASE WHEN $3 THEN NULL ELSE assistant_note END
       WHERE id = $1`,
      [input.conversationId, seq, reopened, startClock || (reopened && helped), firstReply, startClock ? addOpenMinutes(hours, now, config.firstResponseMinutes) : null, startClock ? addOpenMinutes(hours, now, config.resolutionMinutes) : null,
        helped ? 'on' : conv.assistant === 'on' && visibility === 'public' ? 'done' : null, conv.assistant_misses]); // a person who writes takes the chat over

    if (startClock) await newRound(client, conv, input.conversationId);
    if (firstReply) await answered(client, conv, input.conversationId, ctx, now);

    // The event carries no text: the host platform learns that something arrived and fetches it with its own rights.
    await emit(client, conv.tenant_id, 'message.created', { conversationId: input.conversationId, messageId, sequenceNumber: seq, kind: conv.kind, senderSide, senderId: ctx.userId || null, visibility, hasPicture: pictureId !== null, ...(helped && { assistant: true }) });
    if (visibility === 'public' && !helped) await queuePush(client, config, { tenantId: conv.tenant_id, conversationId: input.conversationId, seq, reason: 'message', actorId: ctx.userId });
    await audit(client, ctx, conv.tenant_id, 'message.send', 'message', messageId, null, { conversationId: input.conversationId, sequenceNumber: seq, visibility });
    if (helped) await help(client, conv, helper, { ...input, body, seq, hours, now, storeName: ctx.tenantName }, config);
    else if (hours && !isOpen(hours, now)) await replyAway(client, conv, input.conversationId, seq, hours, now, ctx.tenantName);
    return { messageId, sequenceNumber: seq, deduped: false };
  });
}

const newRound = (client, conv, id) => client.query('INSERT INTO support.conversation_rounds (tenant_id, conversation_id, n) SELECT $1, $2, coalesce(max(n), 0) + 1 FROM support.conversation_rounds WHERE tenant_id = $1 AND conversation_id = $2', [conv.tenant_id, id]);
const writeAsService = (client, conv, id, seq, name, body, key, extra = null) => client.query(`INSERT INTO support.messages (tenant_id, conversation_id, sequence_number, sender_side, sender_name, body, idempotency_key, extra) VALUES ($1,$2,$3,'system',$4,$5,$6,$7)`,
  [conv.tenant_id, id, seq, name, body, key, extra && JSON.stringify(extra)]);

// The assistant's turn. When it hands over, the store's clock starts and its people hear of the chat, as if the customer had just written to them.
async function help(client, conv, settings, { conversationId: id, body, choice, order, pictureId, seq, hours, now, storeName }, config) {
  await continueAsSystem(client);
  const store = await languageOf(client, conv);
  const r = await answer(client, conv, settings, { body, choice, order, hasPicture: Boolean(pictureId) }, storeName, store);
  const closed = r.handOver && hours && !isOpen(hours, now);
  await writeAsService(client, conv, id, seq + 1, storeName, r.body, `assistant-${seq}`, r.extra);
  await client.query(`UPDATE support.conversations SET last_seq = $2, assistant = CASE WHEN $3 THEN 'done' ELSE 'on' END, assistant_note = $4, assistant_misses = $5,
      sla_first_response_due_at = $6, sla_resolution_due_at = $7 WHERE id = $1`,
  [id, seq + 1, Boolean(r.handOver), r.handOver ? JSON.stringify(r.handOver) : null, conv.assistant_misses + (r.missed ? 1 : 0),
    r.handOver ? addOpenMinutes(hours, now, config.firstResponseMinutes) : null, r.handOver ? addOpenMinutes(hours, now, config.resolutionMinutes) : null]);
  if (!r.handOver) return;
  await newRound(client, conv, id);
  await queuePush(client, config, { tenantId: conv.tenant_id, conversationId: id, seq, reason: 'message' });
  await emit(client, conv.tenant_id, 'conversation.handed_over', { conversationId: id, kind: 'customer', want: r.handOver.want, contextRef: conv.context_ref });
  if (closed) await replyAway(client, conv, id, seq + 1, hours, now, storeName);
}
const languageOf = async (client, conv) => conv.language || languageOr((await client.query('SELECT language FROM support.tenants WHERE id = $1', [conv.tenant_id])).rows[0]?.language);

// The numbers page counts the first reply of each round, in open minutes (006_service.sql).
async function answered(client, conv, conversationId, ctx, now) {
  const r = (await client.query('SELECT n, started_at FROM support.conversation_rounds WHERE tenant_id = $1 AND conversation_id = $2 AND replied_at IS NULL ORDER BY n DESC LIMIT 1', [conv.tenant_id, conversationId])).rows[0];
  if (r) await client.query('UPDATE support.conversation_rounds SET replied_at = now(), replied_by = $4, reply_minutes = $5 WHERE tenant_id = $1 AND conversation_id = $2 AND n = $3',
    [conv.tenant_id, conversationId, r.n, ctx.side === 'member' ? ctx.userId : null, openMinutes(await readHours(client, conv.tenant_id), r.started_at.getTime(), now)]);
}

// Once per closed stretch, and not while someone of the store is answering anyway. It does not count as a reply.
async function replyAway(client, conv, conversationId, seq, hours, now, storeName) {
  if (conv.away_sent_at) { const opens = nextOpening(hours, conv.away_sent_at.getTime()); if (opens === null || opens > now) return; }
  if ((await client.query("SELECT 1 FROM support.messages WHERE tenant_id = $1 AND conversation_id = $2 AND sender_side = 'store' AND created_at > now() - interval '30 minutes' LIMIT 1", [conv.tenant_id, conversationId])).rows.length) return;
  await continueAsSystem(client);
  await writeAsService(client, conv, conversationId, seq + 1, storeName, hours.away_text || phrase(await languageOf(client, conv), 'away'), `away-${seq}`);
  await client.query('UPDATE support.conversations SET last_seq = $2, away_sent_at = $3 WHERE id = $1', [conversationId, seq + 1, new Date(now)]);
}

export async function listMessages(pool, ctx, conversationId, { after, before, limit }) {
  const n = Math.min(Math.max(Number(limit) || 50, 1), 100);
  const cursor = (v) => (v === null || v === undefined || v === '' ? null : /^\d{1,15}$/.test(v) ? v : fail(400, 'INVALID_CURSOR'));
  const [from, to] = [cursor(after), cursor(before)];
  const page = await withIdentity(pool, ctx, async (client) => {
    const conv = (await client.query('SELECT tenant_id, kind, status, assistant, language FROM support.conversations WHERE id = $1', [conversationId])).rows[0];
    if (!conv) fail(404, 'CONVERSATION_NOT_FOUND');
    const { rows } = await client.query(
      `SELECT m.id, m.sequence_number, m.sender_side, m.sender_id, m.sender_name, m.visibility, m.body, m.created_at, m.picture_id, m.extra, m.removed_at, rp.status AS report, p.width, p.height
       FROM support.messages m LEFT JOIN support.pictures p ON p.tenant_id = m.tenant_id AND p.id = m.picture_id LEFT JOIN support.message_reports rp ON rp.tenant_id = m.tenant_id AND rp.message_id = m.id AND rp.reporter_side = $5
       WHERE m.tenant_id = $1 AND m.conversation_id = $2 AND ($3::bigint IS NULL OR sequence_number > $3::bigint) AND ($4::bigint IS NULL OR sequence_number < $4::bigint)
       ORDER BY sequence_number ${from === null ? 'DESC' : 'ASC'} LIMIT ${n}`,
      [conv.tenant_id, conversationId, from, to, sideName[ctx.side]]);
    if (from === null) rows.reverse();
    const staff = ctx.side !== 'customer';
    const helping = !staff && (conv.status === 'closed' || conv.assistant === 'on') && (await readAssistant(client, conv.tenant_id)).is_on;
    return {
      status: conv.status, asks: conv.status === 'closed' && (staff ? ctx.side === 'member' && ctx.role !== 'viewer' && conv.kind === 'support' : conv.kind === 'customer'),
      ...(staff && { alsoHere: await alsoHere(client, ctx, conv.tenant_id, conversationId), readSeq: await othersRead(client, conv, conversationId, ctx) }),
      ...(ctx.blocked && { blocked: true }), ...(helping && !ctx.blocked && { assistant: greeting(conv.language || ctx.language, ctx.tenantName) }),
      messages: rows.map((m) => ({
        id: m.id, sequenceNumber: Number(m.sequence_number), senderSide: m.sender_side,
        // A customer sees the store's name, not the person's.
        senderName: ctx.side === 'customer' && m.sender_side === 'store' ? ctx.tenantName : m.sender_name,
        mine: ctx.side === 'customer' ? m.sender_side === 'customer' : m.sender_id === ctx.userId,
        note: m.visibility === 'note', body: m.body, extra: m.extra || undefined, removed: m.removed_at ? true : undefined, reported: m.report ? true : undefined, createdAt: m.created_at, picture: m.picture_id && { id: m.picture_id, width: m.width, height: m.height },
      })),
    };
  });
  const { asks, ...rest } = page;
  return { ...rest, question: asks ? await nextQuestion(pool, conversationId, ctx.side) : null };
}
// Colleagues of the same side who have this conversation open at this moment, so two people do not answer one customer.
async function alsoHere(client, ctx, tenantId, conversationId) {
  await client.query(`INSERT INTO support.conversation_viewers AS v (tenant_id, conversation_id, user_id, user_name, side) VALUES ($1,$2,$3,$4,$5)
    ON CONFLICT (tenant_id, conversation_id, user_id) DO UPDATE SET seen_at = now(), user_name = excluded.user_name WHERE v.seen_at < now() - interval '4 seconds'`, [tenantId, conversationId, ctx.userId, ctx.userName, ctx.side]);
  return (await client.query("SELECT user_name FROM support.conversation_viewers WHERE tenant_id = $1 AND conversation_id = $2 AND user_id <> $3 AND side = $4 AND seen_at > now() - interval '14 seconds' ORDER BY user_name LIMIT 5", [tenantId, conversationId, ctx.userId, ctx.side])).rows.map((r) => r.user_name);
}
// How far the other end has read: the customer in a customer's chat, anyone else elsewhere.
const othersRead = async (client, conv, conversationId, ctx) => Number((await client.query('SELECT support.read_by_others($1, $2, $3) AS n', [conv.tenant_id, conversationId, conv.kind === 'customer' ? 'customer' : ctx.userId])).rows[0].n);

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
