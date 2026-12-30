// Ratings, of two things that never mix: a store, by its customer, and the platform's own service, by a merchant or a customer
// who talked with its team. A rating belongs to the tenant it is about. It is given in the chat after it is closed, or through
// a link that opens without signing in. A weak one opens a complaint by itself, so it is never only a number.
import crypto from 'node:crypto';
import { withIdentity, asSystem, audit, emit } from '../db.js';
import { openComplaint } from './tickets.js';
import { sendMessage } from './messages.js';
import { phrase } from '../lang/index.js';
import { fail } from '../errors.js';

export const WEAK = 2; // this score and below opens a complaint
const SHOWN = "interval '12 months'";
const LETTERS = 'abcdefghijkmnpqrstuvwxyz23456789'; // 32 of them, none that look alike, and none that an app cuts off the end of a link
export const newCode = () => [...crypto.randomBytes(24)].map((b) => LETTERS[b & 31]).join(''); // 120 random bits
const urlOf = (config, code) => `${config.publicUrl}/rate#${code}`; // after the # so it stays out of every server's log
const mayWrite = (ctx) => { if (ctx.role === 'viewer') fail(403, 'VIEWER_CANNOT_WRITE'); };
const words = (v, max, code) => { const s = typeof v === 'string' ? v.trim() : ''; if (s.length > max) fail(400, code); return s || null; };
function answerOf({ score, comment }) {
  if (![1, 2, 3, 4, 5].includes(score)) fail(400, 'INVALID_SCORE');
  return { score, comment: words(comment, 500, 'COMMENT_TOO_LONG') };
}

// --- in the chat ---
// What a closed conversation still asks: about the store when its people answered, and about the platform when its team did.
// Once per closing: opened, answered and closed again, it asks again. Runs as the service, after the caller's right to the chat was checked.
async function questions(client, conversationId, side) {
  const { rows } = await client.query(`SELECT c.tenant_id AS store_id, c.kind, c.customer_name, c.context_ref, t.id AS tenant_id, t.name, t.type FROM support.conversations c
    JOIN support.tenants t ON (c.kind = 'customer' AND t.id = c.tenant_id) OR t.id = (SELECT p.id FROM support.tenants p WHERE p.type = 'platform' AND p.status = 'active' ORDER BY p.created_at LIMIT 1)
    WHERE c.id = $1 AND c.status = 'closed' AND c.kind = $2 AND c.tenant_id <> (CASE WHEN t.type = 'platform' THEN t.id ELSE '00000000-0000-0000-0000-000000000000' END)
      AND EXISTS (SELECT 1 FROM support.messages m WHERE m.tenant_id = c.tenant_id AND m.conversation_id = c.id AND m.visibility = 'public' AND m.sender_side = t.type
        AND m.created_at > coalesce((SELECT max(r.created_at) FROM support.ratings r WHERE r.tenant_id = t.id AND r.conversation_id = c.id), '-infinity'))
    ORDER BY t.type = 'platform'`, [conversationId, side === 'customer' ? 'customer' : 'support']);
  return rows;
}
export async function nextQuestion(pool, conversationId, side) {
  const [q] = await asSystem(pool, (client) => questions(client, conversationId, side));
  return q ? { about: q.type, name: q.name } : null;
}
export async function rate(pool, ctx, conversationId, input, config) {
  const { score, comment } = answerOf(input); if (!['store', 'platform'].includes(input.about)) fail(400, 'INVALID_VALUE'); if (ctx.side === 'platform') fail(403, 'FORBIDDEN'); if (ctx.role) mayWrite(ctx); // the platform's team does not rate itself
  await withIdentity(pool, ctx, async (client) => { if (!(await client.query('SELECT 1 FROM support.conversations WHERE id = $1', [conversationId])).rows.length) fail(404, 'CONVERSATION_NOT_FOUND'); });
  return asSystem(pool, async (client) => {
    await client.query('SELECT 1 FROM support.conversations WHERE id = $1 FOR UPDATE', [conversationId]); // two taps at once are one rating
    const q = (await questions(client, conversationId, ctx.side)).find((x) => x.type === input.about) || fail(409, 'NOT_ASKED');
    const merchant = ctx.side !== 'customer';
    const { id } = (await client.query(`INSERT INTO support.ratings (tenant_id, conversation_id, score, comment, customer_name, context_ref, rater, store_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [q.tenant_id, conversationId, score, comment, merchant ? ctx.userName : q.customer_name, q.context_ref, merchant ? 'merchant' : 'customer', q.type === 'platform' ? q.store_id : null])).rows[0];
    await emit(client, q.tenant_id, 'rating.received', { ratingId: id, about: q.type, score, contextRef: q.context_ref });
    if (score <= WEAK) await complain(client, config, q.tenant_id, id);
    return { score, next: (await questions(client, conversationId, ctx.side)).map((x) => ({ about: x.type, name: x.name }))[0] || null };
  });
}

// --- by link ---
// One order is rated once: asking again gives the same link while it is unused, and says so when it was used.
export async function linkFor(client, config, tenantId, who) {
  if (!config.publicUrl) fail(503, 'RATING_LINKS_OFF');
  const { conversationId = null, contactId = null, customerRef = null, customerName = null, contextRef = null, madeBy = null, rater = null, storeId = null } = who;
  const known = conversationId || contactId || customerRef;
  if (known) {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 3))', [`${tenantId}:${customerRef || contactId || conversationId}:${contextRef || ''}`]);
    const l = (await client.query(`SELECT l.id, l.code, r.id AS rated FROM support.rating_links l LEFT JOIN support.ratings r ON r.tenant_id = l.tenant_id AND r.link_id = l.id
      WHERE l.tenant_id = $1 AND l.context_ref IS NOT DISTINCT FROM $2 AND (l.customer_ref = $3 OR l.contact_id = $4 OR l.conversation_id = $5) AND (r.id IS NOT NULL OR l.expires_at > now())
      ORDER BY l.created_at DESC LIMIT 1`, [tenantId, contextRef, customerRef, contactId, conversationId])).rows[0];
    if (l?.rated && contextRef) return { rated: true };
    if (l && !l.rated) {
      await client.query("UPDATE support.rating_links SET expires_at = now() + interval '30 days', conversation_id = coalesce(conversation_id, $3), contact_id = coalesce(contact_id, $4), customer_ref = coalesce(customer_ref, $5) WHERE tenant_id = $1 AND id = $2", [tenantId, l.id, conversationId, contactId, customerRef]);
      return { rated: false, url: urlOf(config, l.code) };
    }
  }
  const code = newCode();
  await client.query('INSERT INTO support.rating_links (tenant_id, code, conversation_id, contact_id, customer_ref, customer_name, context_ref, made_by, rater, store_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [tenantId, code, conversationId, contactId, customerRef, customerName, contextRef, madeBy, rater, storeId]);
  return { rated: false, url: urlOf(config, code) };
}
// From a customer's card in the external section, about one of their orders.
export async function linkForContact(client, config, tenantId, contactId, contextRef, madeBy) {
  const c = (await client.query('SELECT name, external_ref FROM support.contacts WHERE tenant_id = $1 AND id = $2', [tenantId, contactId])).rows[0] || fail(404, 'CONTACT_NOT_FOUND');
  return linkFor(client, config, tenantId, { contactId, customerRef: c.external_ref, customerName: c.name, contextRef: contextRef || null, madeBy });
}
export async function linkForConversation(pool, ctx, config, conversationId) {
  mayWrite(ctx);
  return withIdentity(pool, ctx, async (client) => {
    const c = (await client.query("SELECT tenant_id, kind, customer_ref, customer_name, context_ref, (SELECT k.id FROM support.contacts k WHERE k.tenant_id = c.tenant_id AND k.external_ref = c.customer_ref) AS contact_id FROM support.conversations c WHERE id = $1 AND kind <> 'team'", [conversationId])).rows[0] || fail(404, 'CONVERSATION_NOT_FOUND');
    // The link is about whoever makes it. The platform's team makes one in a store's chat, and it is about the platform.
    if (c.tenant_id !== ctx.tenantId) return linkFor(client, config, ctx.tenantId, { conversationId, customerName: c.customer_name, contextRef: c.context_ref, madeBy: ctx.userId, rater: c.kind === 'support' ? 'merchant' : 'customer', storeId: c.tenant_id });
    if (c.kind !== 'customer') fail(403, 'FORBIDDEN');
    return linkFor(client, config, ctx.tenantId, { conversationId, contactId: c.contact_id, customerRef: c.customer_ref, customerName: c.customer_name, contextRef: c.context_ref, madeBy: ctx.userId, rater: 'customer' });
  });
}
// A link for anyone: to print on a receipt, or to send some other way. It still works once.
export async function looseLink(pool, ctx, config, input) {
  mayWrite(ctx);
  const [customerName, contextRef] = [words(input.customerName, 200, 'INVALID_NAME'), words(input.contextRef, 200, 'INVALID_CONTEXT')];
  return withIdentity(pool, ctx, (client) => linkFor(client, config, ctx.tenantId, { customerName, contextRef, madeBy: ctx.userId }));
}
const tenantByRef = async (client, ref) => (await client.query("SELECT id FROM support.tenants WHERE external_ref = $1", [ref])).rows[0]?.id || fail(404, 'TENANT_NOT_FOUND');
export const linkFromPlatform = (pool, config, tenantRef, input) => asSystem(pool, async (client) => {
  const tenantId = await tenantByRef(client, tenantRef);
  const customerRef = words(input.customerRef, 200, 'INVALID_CUSTOMER_REF') || fail(400, 'INVALID_CUSTOMER_REF');
  const contact = (await client.query('SELECT id, name FROM support.contacts WHERE tenant_id = $1 AND external_ref = $2', [tenantId, customerRef])).rows[0];
  return linkFor(client, config, tenantId, { contactId: contact?.id, customerRef, customerName: words(input.customerName, 200, 'INVALID_NAME') || contact?.name, contextRef: words(input.contextRef, 200, 'INVALID_CONTEXT') });
});
// For a store's own page: the average and how many, nothing else.
export const publicScore = (pool, tenantRef) => asSystem(pool, async (client) => summary(client, await tenantByRef(client, tenantRef)));

// What anyone holding the link sees: whose store it is, and nothing about the order or the customer.
const byCode = async (client, code, lock) => (/^[a-z2-9]{24}$/.test(String(code || '')) && (await client.query(`SELECT l.*, l.expires_at <= now() AS ended, t.name AS store, t.type AS about, t.status AS store_status, t.brand_color, t.logo_url, coalesce((SELECT c.language FROM support.conversations c WHERE c.id = l.conversation_id), t.language) AS language FROM support.rating_links l
  JOIN support.tenants t ON t.id = l.tenant_id WHERE l.code = $1${lock ? ' FOR UPDATE OF l' : ''}`, [code])).rows[0]) || fail(404, 'LINK_NOT_FOUND');
export const readLink = (pool, code) => asSystem(pool, async (client) => {
  const l = await byCode(client, code); const r = (await client.query('SELECT score, reply FROM support.ratings WHERE tenant_id = $1 AND link_id = $2', [l.tenant_id, l.id])).rows[0];
  return { name: l.store, about: l.about, language: l.language, color: l.brand_color, logo: l.logo_url, state: r ? 'rated' : l.ended || l.store_status !== 'active' ? 'ended' : 'open', score: r?.score || null, reply: r?.reply || null };
});
export async function rateByLink(pool, config, code, input) {
  const { score, comment } = answerOf(input);
  return asSystem(pool, async (client) => {
    const l = await byCode(client, code, true);
    if ((await client.query('SELECT 1 FROM support.ratings WHERE tenant_id = $1 AND link_id = $2', [l.tenant_id, l.id])).rows.length) fail(409, 'ALREADY_RATED');
    if (l.ended || l.store_status !== 'active') fail(410, 'LINK_ENDED');
    const { id } = (await client.query(`INSERT INTO support.ratings (tenant_id, source, link_id, conversation_id, contact_id, customer_name, context_ref, score, comment, rater, store_id) VALUES ($1,'link',$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [l.tenant_id, l.id, l.conversation_id, l.contact_id, l.customer_name, l.context_ref, score, comment, l.rater, l.store_id])).rows[0];
    await emit(client, l.tenant_id, 'rating.received', { ratingId: id, about: l.about, score, contextRef: l.context_ref });
    if (score <= WEAK) await complain(client, config, l.tenant_id, id);
    return { score };
  });
}
// Runs as the service.
async function complain(client, config, tenantId, ratingId) {
  const r = (await client.query('SELECT * FROM support.ratings WHERE tenant_id = $1 AND id = $2', [tenantId, ratingId])).rows[0];
  await openComplaint(client, config, { tenantId, title: phrase((await client.query('SELECT language FROM support.tenants WHERE id = $1', [tenantId])).rows[0]?.language, 'weak_rating', { score: r.score }), details: r.comment, priority: r.score === 1 ? 'urgent' : 'high', source: 'rating', ratingId, conversationId: r.conversation_id, contactId: r.contact_id, customerName: r.customer_name, contextRef: r.context_ref });
}

// --- the page ---
const summary = async (client, tenantId) => {
  const { rows } = await client.query(`SELECT score, count(*)::int AS n FROM support.ratings WHERE tenant_id = $1 AND created_at > now() - ${SHOWN} GROUP BY score`, [tenantId]);
  const counts = [1, 2, 3, 4, 5].map((s) => rows.find((r) => r.score === s)?.n || 0); const count = counts.reduce((a, b) => a + b, 0);
  return { count, average: count ? Math.round((counts.reduce((a, n, i) => a + n * (i + 1), 0) / count) * 10) / 10 : null, counts };
};
const FILTERS = { weak: `score <= ${WEAK}`, comment: 'comment IS NOT NULL', waiting: 'comment IS NOT NULL AND reply IS NULL' };
// The platform's managers read a store's scores and words, not whose they are: a store's customers are its own.
export async function listRatings(pool, ctx, { store, filter, cursor, limit }) {
  if (filter && !Object.hasOwn(FILTERS, filter)) fail(400, 'INVALID_FILTER');
  const foreign = Boolean(store) && store !== ctx.tenantId; if (ctx.side === 'platform' ? !['owner', 'admin'].includes(ctx.role) : foreign) fail(403, 'FORBIDDEN');
  const n = Math.min(Math.max(Number(limit) || 30, 1), 50); let from = [null, null];
  if (cursor) { try { from = JSON.parse(Buffer.from(cursor, 'base64url')); } catch { fail(400, 'INVALID_CURSOR'); } if (!Array.isArray(from) || from.length !== 2 || Number.isNaN(Date.parse(from[0]))) fail(400, 'INVALID_CURSOR'); }
  const tenantId = foreign ? store : ctx.tenantId;
  return (foreign ? asSystem : (p, fn) => withIdentity(p, ctx, fn))(pool, async (client) => {
    const rows = (await client.query(`SELECT r.*, r.created_at::text AS sort_key, t.id AS ticket_id, t.number AS ticket_number, t.status AS ticket_status FROM support.ratings r
      LEFT JOIN LATERAL (SELECT id, number, status FROM support.tickets t WHERE t.tenant_id = r.tenant_id AND t.rating_id = r.id ORDER BY number DESC LIMIT 1) t ON TRUE
      WHERE r.tenant_id = $1 AND r.created_at > now() - ${SHOWN} ${filter ? `AND ${FILTERS[filter]}` : ''} AND ($2::timestamptz IS NULL OR (r.created_at, r.id) < ($2::timestamptz, $3::uuid))
      ORDER BY r.created_at DESC, r.id DESC LIMIT ${n + 1}`, [tenantId, from[0], from[1]])).rows;
    const last = rows[n - 1]; const stores = ctx.side === 'platform' && !foreign ? await storeNames(pool, rows.map((r) => r.store_id)) : {};
    return { summary: await summary(client, tenantId), nextCursor: rows.length > n ? Buffer.from(JSON.stringify([last.sort_key, last.id])).toString('base64url') : null,
      ratings: rows.slice(0, n).map((r) => ({ id: r.id, score: r.score, comment: r.comment, source: r.source, createdAt: r.created_at, reply: r.reply, repliedAt: r.replied_at,
        ...(!foreign && { customerName: r.customer_name, contextRef: r.context_ref, conversationId: r.conversation_id, contactId: r.contact_id, rater: r.rater, store: stores[r.store_id] || null, repliedBy: r.replied_by, ticket: r.ticket_id && { id: r.ticket_id, number: r.ticket_number, status: r.ticket_status } }) })) };
  });
}
const storeNames = (pool, ids) => asSystem(pool, async (c) => Object.fromEntries((await c.query('SELECT id, name FROM support.tenants WHERE id = ANY($1::uuid[])', [[...new Set(ids.filter(Boolean))]])).rows.map((t) => [t.id, t.name])));
// Every store with its score, the ones that need attention first.
export async function listStores(pool, ctx) {
  if (ctx.side !== 'platform' || !['owner', 'admin'].includes(ctx.role)) fail(403, 'FORBIDDEN');
  return asSystem(pool, async (client) => ({ stores: (await client.query(`SELECT t.id, t.name, count(r.id)::int AS count, round(avg(r.score), 1)::float AS average, count(*) FILTER (WHERE r.score <= ${WEAK} AND r.created_at > now() - interval '30 days')::int AS weak
    FROM support.tenants t LEFT JOIN support.ratings r ON r.tenant_id = t.id AND r.created_at > now() - ${SHOWN} WHERE t.type = 'store' AND t.status = 'active' GROUP BY t.id, t.name ORDER BY average NULLS LAST, count DESC, t.name LIMIT 500`)).rows }));
}
// The answer shows on the customer's rating link. When the rating came from a chat, it is also a message there.
export async function replyToRating(pool, ctx, config, id, input) {
  mayWrite(ctx); const text = words(input.text, 500, 'REPLY_TOO_LONG') || fail(400, 'EMPTY_BODY');
  const r = await withIdentity(pool, ctx, async (client) => {
    const row = (await client.query('SELECT conversation_id, reply FROM support.ratings WHERE id = $1 AND tenant_id = $2 FOR UPDATE', [id, ctx.tenantId])).rows[0] || fail(404, 'RATING_NOT_FOUND');
    if (row.reply && row.reply !== text) fail(409, 'ALREADY_ANSWERED');
    if (!row.reply) { await client.query('UPDATE support.ratings SET reply = $2, replied_by = $3, replied_at = now() WHERE id = $1', [id, text, ctx.userName]); await audit(client, ctx, ctx.tenantId, 'rating.reply', 'rating', id, null, null); }
    return row;
  });
  const sent = Boolean(r.conversation_id && ctx.sections.internal);
  if (sent) await sendMessage(pool, ctx, { conversationId: r.conversation_id, body: text, idempotencyKey: `rating-reply:${id}:${crypto.createHash('sha256').update(text).digest('hex').slice(0, 16)}` }, config);
  return { reply: text, inChat: sent };
}
