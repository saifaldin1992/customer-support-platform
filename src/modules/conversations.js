// Conversations: who can open which kind, the inbox, and what may change on one.
import crypto from 'node:crypto';
import { withIdentity, asSystem, audit, emit } from '../db.js';
import { fail } from '../errors.js';
import { queuePush } from './notifications.js';
import { readHours, openMinutes } from './hours.js';

const STATUSES = ['open', 'pending', 'closed'];
const isManager = (ctx) => ctx.role === 'owner' || ctx.role === 'admin';

export async function listConversations(pool, ctx, { id, kind, status, assigned, q, cursor, limit }) {
  if (kind && !['customer', 'support', 'team'].includes(kind)) fail(400, 'INVALID_KIND');
  if (status && !STATUSES.includes(status)) fail(400, 'INVALID_STATUS');
  const n = Math.min(Math.max(Number(limit) || 30, 1), 50);
  let from = [null, null];
  if (cursor) {
    try { from = JSON.parse(Buffer.from(cursor, 'base64url')); } catch { fail(400, 'INVALID_CURSOR'); }
    if (!Array.isArray(from) || from.length !== 2 || Number.isNaN(Date.parse(from[0]))) fail(400, 'INVALID_CURSOR');
  }
  const search = q ? `%${String(q).slice(0, 100).replace(/[\\%_]/g, '\\$&')}%` : null;
  const rows = await withIdentity(pool, ctx, async (client) => (await client.query(
    `SELECT c.*, coalesce(c.last_message_at, c.created_at)::text AS sort_key, rt.score, rt.comment, lm.body AS last_body, lm.picture_id AS last_picture, lm.sender_name AS last_sender, lm.visibility AS last_visibility,
       (SELECT count(*) FROM (SELECT 1 FROM support.messages m WHERE m.tenant_id = c.tenant_id AND m.conversation_id = c.id
          AND m.sequence_number > coalesce(r.last_read_seq, 0) AND m.sender_id IS DISTINCT FROM $1::uuid AND m.sender_side <> 'system' AND m.removed_at IS NULL LIMIT 100) x) AS unread,
       EXISTS (SELECT 1 FROM support.blocked_customers b WHERE b.tenant_id = c.tenant_id AND b.customer_ref = c.customer_ref) AS blocked
     FROM support.conversations c
     LEFT JOIN support.conversation_reads r ON r.tenant_id = c.tenant_id AND r.conversation_id = c.id AND r.reader = $1::uuid::text
     LEFT JOIN LATERAL (SELECT score, comment FROM support.ratings x WHERE x.conversation_id = c.id AND (x.tenant_id = c.tenant_id OR c.kind = 'support') ORDER BY created_at DESC LIMIT 1) rt ON TRUE
     LEFT JOIN LATERAL (SELECT body, sender_name, visibility, picture_id FROM support.messages m WHERE m.tenant_id = c.tenant_id AND m.conversation_id = c.id AND m.sender_side <> 'system' AND m.removed_at IS NULL
       ORDER BY sequence_number DESC LIMIT 1) lm ON TRUE
     WHERE ($2::text IS NULL OR c.kind = $2) AND ($3::text IS NULL OR c.status = $3) AND ($4::boolean IS NOT TRUE OR c.assigned_to = $1::uuid)
       AND ($5::text IS NULL OR c.customer_name ILIKE $5 OR c.context_ref ILIKE $5 OR c.title ILIKE $5)
       AND ($6::timestamptz IS NULL OR (coalesce(c.last_message_at, c.created_at), c.id) < ($6::timestamptz, $7::uuid)) AND ($8::uuid IS NULL OR c.id = $8::uuid)
       -- a chat that only ever carried news of an order has nobody to answer: it is found by searching, and does not fill the inbox
       AND ($5::text IS NOT NULL OR $8::uuid IS NOT NULL OR c.kind <> 'customer' OR c.status <> 'closed' OR c.last_seq = 0 OR EXISTS (SELECT 1 FROM support.messages m WHERE m.tenant_id = c.tenant_id AND m.conversation_id = c.id AND m.sender_side <> 'system'))
     ORDER BY coalesce(c.last_message_at, c.created_at) DESC, c.id DESC LIMIT ${n + 1}`,
    [ctx.userId, kind || null, status || null, assigned === 'me', search, from[0], from[1], id || null])).rows);
  const page = rows.slice(0, n);
  const names = ctx.side === 'platform' ? await tenantNames(pool, page.map((r) => r.tenant_id)) : {};
  const last = page.at(-1);
  return {
    conversations: page.map((r) => ({ ...shape(r), store: ctx.side === 'platform' && r.tenant_id !== ctx.tenantId ? names[r.tenant_id] : undefined,
      unread: r.assistant === 'on' ? 0 : Number(r.unread), rating: r.score ? { score: r.score, comment: r.comment } : null, lastMessage: r.last_body === null ? null : { hasPicture: r.last_picture !== null, body: r.last_body.slice(0, 140), senderName: r.last_sender, note: r.last_visibility === 'note' } })),
    nextCursor: rows.length > n ? Buffer.from(JSON.stringify([last.sort_key, last.id])).toString('base64url') : null,
  };
}
const shape = (r) => ({
  id: r.id, kind: r.kind, topic: r.topic, title: r.title, channel: r.channel, status: r.status, customerName: r.customer_name, contextRef: r.context_ref,
  assignedTo: r.assigned_to, escalated: r.escalated_at !== null, blocked: r.blocked === true, assistant: r.assistant, handedOver: r.assistant === 'done' ? r.assistant_note : null, slaBreached: r.sla_breached, lastSeq: Number(r.last_seq), lastMessageAt: r.last_message_at, createdAt: r.created_at,
});
const tenantNames = (pool, ids) => asSystem(pool, async (c) =>
  Object.fromEntries((await c.query('SELECT id, name FROM support.tenants WHERE id = ANY($1::uuid[])', [[...new Set(ids)]])).rows.map((t) => [t.id, t.name])));

export async function openConversation(pool, ctx, input) {
  const title = typeof input.title === 'string' && input.title.trim() ? input.title.trim().slice(0, 200) : null;
  const id = crypto.randomUUID();
  if (input.kind === 'support') {
    if (!['account', 'operations'].includes(input.topic)) fail(400, 'INVALID_TOPIC');
    let tenantId = ctx.tenantId;
    if (ctx.side === 'platform') {
      if (ctx.role === 'viewer' || (input.topic === 'account' && !isManager(ctx))) fail(403, 'FORBIDDEN');
      const store = await asSystem(pool, async (c) => (await c.query("SELECT id FROM support.tenants WHERE id = $1 AND type = 'store' AND status <> 'archived'", [input.tenantId || null])).rows[0]);
      if (!store) fail(404, 'STORE_NOT_FOUND');
      tenantId = store.id;
    } else if (ctx.role !== 'owner' && !(ctx.role === 'admin' && input.topic === 'operations')) fail(403, 'FORBIDDEN');
    return withIdentity(pool, ctx, (client) => insert(client, ctx, { id, tenantId, kind: 'support', topic: input.topic, title }));
  }
  if (input.kind === 'team') {
    if (!Array.isArray(input.participantIds) || input.participantIds.length > 200 || input.participantIds.some((p) => typeof p !== 'string')) fail(400, 'INVALID_PARTICIPANTS');
    const people = [...new Set([ctx.userId, ...input.participantIds.map((p) => p.toLowerCase())])].sort();
    if (people.length < 2) fail(400, 'INVALID_PARTICIPANTS');
    return withIdentity(pool, ctx, async (client) => {
      if (!title) { // no title: a direct line between these people, and there is only one of it
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [ctx.tenantId + people.join()]);
        const same = (await client.query(
          `SELECT c.id FROM support.conversations c WHERE c.kind = 'team' AND c.title IS NULL AND
             (SELECT array_agg(p.user_id ORDER BY p.user_id) FROM support.conversation_participants p WHERE p.tenant_id = c.tenant_id AND p.conversation_id = c.id) = $1::uuid[]`, [people])).rows[0];
        if (same) return { conversationId: same.id, existing: true };
      }
      return insert(client, ctx, { id, tenantId: ctx.tenantId, kind: 'team', topic: null, title }, people);
    });
  }
  return fail(400, 'INVALID_KIND'); // customer conversations are opened through the integration API
}
async function insert(client, ctx, c, people = []) {
  await client.query('INSERT INTO support.conversations (tenant_id, id, kind, topic, title, channel, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [c.tenantId, c.id, c.kind, c.topic, c.title, 'api', ctx.userId]);
  for (const p of people) await client.query('INSERT INTO support.conversation_participants (tenant_id, conversation_id, user_id) VALUES ($1,$2,$3)', [c.tenantId, c.id, p]);
  await emit(client, c.tenantId, 'conversation.created', { conversationId: c.id, kind: c.kind, topic: c.topic });
  await audit(client, ctx, c.tenantId, 'conversation.create', 'conversation', c.id, null, { kind: c.kind, topic: c.topic, people: people.length });
  return { conversationId: c.id, existing: false };
}

export async function updateConversation(pool, ctx, id, input, config) {
  if (input.status !== undefined && !STATUSES.includes(input.status)) fail(400, 'INVALID_STATUS');
  return withIdentity(pool, ctx, async (client) => {
    const before = await lock(client, id);
    if (before.kind === 'team' || ctx.role === 'viewer') fail(403, 'FORBIDDEN');
    const own = before.tenant_id === ctx.tenantId;
    if (input.assignedTo !== undefined && !own) fail(403, 'FORBIDDEN');
    if (input.escalated !== undefined && (!own || before.kind !== 'customer' || (input.escalated === false && !isManager(ctx)))) fail(403, 'FORBIDDEN');
    if (input.status !== undefined && !own && before.kind === 'customer') fail(403, 'FORBIDDEN'); // escalated chats stay the store's to close
    const next = {
      status: input.status ?? before.status,
      assigned_to: input.assignedTo === undefined ? before.assigned_to : input.assignedTo,
      escalated_at: input.escalated === undefined ? before.escalated_at : input.escalated ? before.escalated_at || new Date() : null,
    };
    await client.query(
      `UPDATE support.conversations SET status = $2::text, assigned_to = $3, escalated_at = $4, escalated_by = CASE WHEN $4::timestamptz IS NULL THEN NULL ELSE coalesce(escalated_by, $5) END,
         closed_at = CASE WHEN $2::text <> 'closed' THEN NULL WHEN status <> 'closed' THEN now() ELSE closed_at END, updated_at = now() WHERE id = $1`,
      [id, next.status, next.assigned_to, next.escalated_at, ctx.userId]);
    if (next.status !== before.status && before.kind === 'customer') await closing(client, before.tenant_id, id, next.status === 'closed');
    const view = (r) => ({ status: r.status, assignedTo: r.assigned_to, escalated: r.escalated_at !== null });
    await emit(client, before.tenant_id, 'conversation.updated', { conversationId: id, kind: before.kind, ...view(next) });
    const tell = (reason) => queuePush(client, config, { tenantId: before.tenant_id, conversationId: id, reason, actorId: ctx.userId });
    if (next.assigned_to && next.assigned_to !== before.assigned_to) await tell('assigned');
    if (next.escalated_at && !before.escalated_at) await tell('escalated');
    await audit(client, ctx, before.tenant_id, 'conversation.update', 'conversation', id, view(before), view(next));
    return { conversationId: id, ...view(next) };
  });
}

// For the numbers: when the customer's question ended, in open minutes. Opened again by the store itself, it had not ended.
async function closing(client, tenantId, id, closed) {
  const r = (await client.query('SELECT n, started_at FROM support.conversation_rounds WHERE tenant_id = $1 AND conversation_id = $2 ORDER BY n DESC LIMIT 1', [tenantId, id])).rows[0]; if (!r) return;
  await client.query('UPDATE support.conversation_rounds SET closed_at = $4, close_minutes = $5 WHERE tenant_id = $1 AND conversation_id = $2 AND n = $3', [tenantId, id, r.n, closed ? new Date() : null, closed ? openMinutes(await readHours(client, tenantId), r.started_at.getTime(), Date.now()) : null]);
}

// Team rooms: whoever opened it, or a manager in it. Operations channel: the store's managers decide which staff join it.
export async function setParticipant(pool, ctx, id, userId, present) {
  return withIdentity(pool, ctx, async (client) => {
    const conv = await lock(client, id);
    if (conv.tenant_id !== ctx.tenantId) fail(403, 'FORBIDDEN');
    const leaving = !present && userId === ctx.userId;
    const allowed = conv.kind === 'team' ? conv.title !== null && (leaving || conv.created_by === ctx.userId || isManager(ctx)) : conv.topic === 'operations' && (leaving || isManager(ctx));
    if (!allowed) fail(403, 'FORBIDDEN');
    if (present) await client.query('INSERT INTO support.conversation_participants (tenant_id, conversation_id, user_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [conv.tenant_id, id, userId]);
    else await client.query('DELETE FROM support.conversation_participants WHERE tenant_id = $1 AND conversation_id = $2 AND user_id = $3', [conv.tenant_id, id, userId]);
    await audit(client, ctx, conv.tenant_id, present ? 'participant.add' : 'participant.remove', 'conversation', id, null, { userId });
    return { conversationId: id, userId, present };
  });
}
async function lock(client, id) {
  const row = (await client.query('SELECT tenant_id, kind, topic, title, status, assigned_to, escalated_at, created_by FROM support.conversations WHERE id = $1 FOR UPDATE', [id])).rows[0];
  return row || fail(404, 'CONVERSATION_NOT_FOUND');
}
