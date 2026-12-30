// A customer's orders, as the platform tells them to us: what they hold, how far each one is, and telling the customer when that changes.
// The platform owns the order. Here nobody changes one; a person can only ask the platform to make a new one (src/orders).
import crypto from 'node:crypto';
import { withIdentity, asSystem, continueAsSystem, audit, emit } from '../db.js';
import { phrase, languageOr } from '../lang/index.js';
import { isPushEndpoint, isDeviceKey } from '../push.js';
import { queuePush } from './notifications.js';
import { FACTS, wantsOrderLink } from './ready_texts.js';
import { newCode } from './ratings.js';
import { fail } from '../errors.js';

export const STATES = ['new', 'preparing', 'on_the_way', 'delivered', 'cancelled', 'returned'];
const MOVING = ['new', 'preparing', 'on_the_way'];
const EVENTS = { new: 'order_received', preparing: 'preparing', on_the_way: 'on_the_way', delivered: 'delivered', cancelled: 'order_cancelled', returned: 'order_returned' }; // the ready text each one sends on the apps
const DETAILS = ['subtotal', 'delivery_price', 'payment', 'recipient', 'phone', 'address']; // read with the order, never a blank in a text
const LATE = 24 * 3600000; // a change older than this is history, not news
// A chat that the customer still finds when they come back: open, closed a day ago at most, or with news of an order since it closed.
export const STILL_THEIRS = (c) => `(${c}.status <> 'closed' OR ${c}.closed_at > now() - interval '1 day' OR EXISTS (SELECT 1 FROM support.messages m WHERE m.tenant_id = ${c}.tenant_id AND m.conversation_id = ${c}.id AND m.extra ? 'order' AND m.created_at >= ${c}.closed_at))`;
const clean = (v, code, max = 200) => { const s = typeof v === 'string' || typeof v === 'number' ? String(v).trim() : ''; if (!s || s.length > max) fail(400, code); return s; };
const orNull = (v, code, max) => (v === undefined || v === null || v === '' ? null : clean(v, code, max));
const when = (v) => { if (v === undefined || v === null) return null; const d = new Date(v); if (Number.isNaN(d.getTime()) || d > Date.now() + 86400000) fail(400, 'INVALID_DATE'); return d; };
const amountOf = (v) => (v === undefined || v === null ? null : typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 1e15 ? v : fail(400, 'INVALID_AMOUNT'));
const manages = (ctx) => { if (!['owner', 'admin'].includes(ctx.role)) fail(403, 'FORBIDDEN'); };

// --- what the platform says ---
function readOrder(o) {
  if (typeof o !== 'object' || o === null || Array.isArray(o)) fail(400, 'INVALID_ORDER');
  if (o.state !== undefined && !STATES.includes(o.state)) fail(400, 'INVALID_STATE');
  if (o.items !== undefined && !(Array.isArray(o.items) && o.items.length <= 100)) fail(400, 'INVALID_ITEMS');
  const url = orNull(o.url, 'INVALID_URL', 1000); if (url && !/^https?:\/\/\S+$/.test(url)) fail(400, 'INVALID_URL');
  const items = (o.items || []).map((i) => ({ name: clean(i?.name, 'INVALID_ITEMS'), quantity: Number.isInteger(i.quantity) && i.quantity > 0 ? i.quantity : 1, price: orNull(i.price, 'INVALID_ITEMS', 60) }));
  return { state: o.state ?? null, state_at: when(o.stateAt), placed_at: when(o.placedAt), items: o.items ? JSON.stringify(items) : null, amount: amountOf(o.amount), currency: orNull(o.currency, 'INVALID_CURRENCY', 20),
    reason: orNull(o.reason, 'INVALID_REASON', 300), store_note: orNull(o.storeNote, 'INVALID_NOTE', 500), url, quiet: o.quiet === true };
}
const PARTS = ['state_at', 'placed_at', 'items', 'amount', 'currency', 'reason', 'store_note', 'url'];
const named = { state_at: 'stateAt', placed_at: 'placedAt', items: 'items', amount: 'amount', currency: 'currency', reason: 'reason', store_note: 'storeNote', url: 'url' };

// Writes down one order. What `order` leaves out stays as it was. Runs as the service, and returns what is new about it.
export async function saveOrder(client, config, tenant, contact, ref, { facts, order }) {
  const kept = Object.fromEntries([...FACTS, ...DETAILS].filter((f) => facts?.[f] !== undefined && facts[f] !== null && facts[f] !== '').map((f) => [f, clean(facts[f], 'INVALID_FACT', 500)]));
  const o = order === undefined ? null : readOrder(order);
  await client.query('INSERT INTO support.contact_contexts (tenant_id, contact_id, ref, facts) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [tenant.id, contact.id, ref, '{}']);
  const before = (await client.query('SELECT state, facts FROM support.contact_contexts WHERE tenant_id = $1 AND contact_id = $2 AND ref = $3 FOR UPDATE', [tenant.id, contact.id, ref])).rows[0];
  await client.query('UPDATE support.contact_contexts SET facts = $4, updated_at = now() WHERE tenant_id = $1 AND contact_id = $2 AND ref = $3', [tenant.id, contact.id, ref, facts === undefined && o ? JSON.stringify(before.facts) : JSON.stringify(kept)]);
  if (!o) return { changed: false };
  const given = PARTS.filter((p) => order[named[p]] !== undefined); const changed = o.state !== null && o.state !== before.state;
  if (changed && !given.includes('state_at')) { o.state_at = new Date(); given.push('state_at'); }
  if (changed && !given.includes('reason')) given.push('reason'); // an old reason does not belong to a new state
  if (before.state === null && !given.includes('placed_at')) { o.placed_at = new Date(); given.push('placed_at'); }
  await client.query(`UPDATE support.contact_contexts SET state = coalesce($4, state)${given.map((p, i) => `, ${p} = $${i + 5}`).join('')} WHERE tenant_id = $1 AND contact_id = $2 AND ref = $3`, [tenant.id, contact.id, ref, o.state, ...given.map((p) => o[p])]);
  if (!changed) return { changed: false };
  // The first time we hear of an order only a new one is news: a platform that brings its old orders over writes to nobody.
  const news = !o.quiet && o.state_at > Date.now() - LATE && (before.state !== null || (o.state === 'new' && !(o.placed_at < Date.now() - LATE)));
  const step = (await client.query('INSERT INTO support.order_steps (tenant_id, contact_id, ref, state, at, tell) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [tenant.id, contact.id, ref, o.state, o.state_at, news])).rows[0].id;
  return { changed: true, told: news && await tell(client, config, tenant, contact, ref, o.state, step) };
}

// --- telling the customer ---
const sentence = (language, state, facts, reason, store) => [phrase(language, `order_${state}`, { order: facts.order_number, store }),
  ['cancelled', 'returned'].includes(state) && reason ? phrase(language, 'order_reason', { reason }) : state === 'cancelled' ? phrase(language, 'order_ask_why') : null,
  ['new', 'on_the_way'].includes(state) && facts.total ? phrase(language, 'order_total', { total: facts.total }) : null].filter(Boolean).join('\n');
const oneOrder = async (client, tenantId, contactId, ref) => { const r = (await client.query('SELECT * FROM support.contact_contexts WHERE tenant_id = $1 AND contact_id = $2 AND ref = $3', [tenantId, contactId, ref])).rows[0]; return r && { ...r, facts: { ...r.facts, order_number: r.facts.order_number || r.ref } }; };

// In the customer's own chat with the store, in the same transaction as the change itself. On their apps and phone the worker does it.
async function tell(client, config, tenant, contact, ref, state, step) {
  const t = (await client.query('SELECT name, type, status, language, internal_on, quiet_orders FROM support.tenants WHERE id = $1', [tenant.id])).rows[0]; if (t.status !== 'active') return false;
  const x = await oneOrder(client, tenant.id, contact.id, ref); let chat = null;
  if (contact.external_ref && t.internal_on && t.type === 'store' && !t.quiet_orders.includes(state)) {
    // Where they will see it: the chat about this very order, or the last one they had with the store, closed or not. With none, one is made.
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 4))', [`${tenant.id}:${contact.external_ref}`]);
    chat = (await client.query(`SELECT id, last_seq, language, context_ref FROM support.conversations c WHERE tenant_id = $1 AND kind = 'customer' AND customer_ref = $2 AND ${STILL_THEIRS('c')}
      ORDER BY context_ref IS NOT DISTINCT FROM $3 DESC, status = 'closed', coalesce(last_message_at, created_at) DESC LIMIT 1 FOR UPDATE`, [tenant.id, contact.external_ref, ref])).rows[0]
      || (await client.query(`INSERT INTO support.conversations (tenant_id, kind, channel, customer_ref, customer_name, status, closed_at) VALUES ($1,'customer','widget',$2,$3,'closed',now()) RETURNING id, last_seq, language, context_ref`, [tenant.id, contact.external_ref, contact.name])).rows[0];
    const seq = Number(chat.last_seq) + 1;
    await client.query(`INSERT INTO support.messages (tenant_id, conversation_id, sequence_number, sender_side, sender_name, body, idempotency_key, extra) VALUES ($1,$2,$3,'system',$4,$5,$6,$7)`,
      [tenant.id, chat.id, seq, t.name, sentence(chat.language || languageOr(t.language), state, x.facts, x.reason, t.name), `order-${step}`, JSON.stringify({ order: ref })]);
    await client.query('UPDATE support.conversations SET last_seq = $2, last_message_at = now(), updated_at = now() WHERE id = $1', [chat.id, seq]); // it does not open a closed chat: nobody of the store is waited for
  }
  // The platform hears of it too and rings the customer's phone in its own app. No text: it asks with its own rights.
  await emit(client, tenant.id, 'order.changed', { orderRef: ref, state, customerRef: contact.external_ref, ...(chat && { conversationId: chat.id, chatContextRef: chat.context_ref }) });
  if (config.push) await queuePush(client, config, { tenantId: tenant.id, reason: 'order', contactId: contact.id, stepId: step });
  return chat !== null; // whether the customer reads it in their chat
}
// The customer's own app: the store's ready text for this change, when the store switched it on. `automatic` decides whether it may go, and keeps the reason when it may not.
export async function tellOnApps(pool, automatic, log = console) {
  const steps = await asSystem(pool, async (c) => (await c.query(`WITH due AS (SELECT tenant_id, id FROM support.order_steps WHERE tell ORDER BY id LIMIT 20 FOR UPDATE SKIP LOCKED)
    UPDATE support.order_steps s SET tell = FALSE FROM due WHERE s.tenant_id = due.tenant_id AND s.id = due.id RETURNING s.*`)).rows);
  for (const s of steps) {
    try { await automatic.reportHere(s.tenant_id, s.contact_id, { event: EVENTS[s.state], contextRef: s.ref }); } catch (e) { log.error('order message:', e.message); }
  }
  return steps.length;
}

// What fills the blanks of a ready text about one order. The link is made only for a text that has a place for it.
export async function factsOf(client, config, tenantId, contactId, ref, body) {
  const x = (await client.query('SELECT facts, state, reason FROM support.contact_contexts WHERE tenant_id = $1 AND contact_id = $2 AND ref = $3', [tenantId, contactId, ref])).rows[0]; if (!x) return null;
  return { ...x.facts, cancel_reason: x.reason || undefined, order_link: wantsOrderLink(body) ? await orderLinkFor(client, config, tenantId, contactId, ref) : undefined };
}

// --- reading them ---
const shape = (r, steps, language, forStaff) => {
  const f = r.facts; const link = /^https:\/\/\S+$/.test(f.tracking_link || '') ? f.tracking_link : null;
  return { ref: r.ref, number: f.order_number || r.ref, state: r.state, stateLabel: r.state ? phrase(language, `state_${r.state}`) : f.status || null, stateAt: r.state_at, placedAt: r.placed_at, items: r.items, subtotal: f.subtotal || null, delivery: f.delivery_price || null,
    total: f.total || null, payment: f.payment || null, date: f.delivery_date || null, courier: f.courier_name || null, link, reason: r.reason, recipient: f.recipient || null, phone: f.phone || null, address: f.address || null,
    steps: steps.filter((s) => s.contact_id === r.contact_id && s.ref === r.ref).map((s) => ({ state: s.state, label: phrase(language, `state_${s.state}`), at: s.at })), ...(forStaff && { storeNote: r.store_note, url: r.url }) };
};
async function ordersOf(client, tenantId, contactId, language, forStaff) {
  const { rows } = await client.query('SELECT * FROM support.contact_contexts WHERE tenant_id = $1 AND contact_id = $2 ORDER BY coalesce(placed_at, updated_at) DESC, ref DESC LIMIT 50', [tenantId, contactId]);
  const steps = rows.length ? (await client.query('SELECT contact_id, ref, state, at FROM support.order_steps WHERE tenant_id = $1 AND contact_id = $2 AND ref = ANY($3) ORDER BY id', [tenantId, contactId, rows.map((r) => r.ref)])).rows : [];
  return rows.map((r) => shape(r, steps, language, forStaff));
}
// The customer's own list, in the bubble. The caller holds a token for one chat, and gets the orders of that chat's customer alone.
export const myOrders = (pool, ctx, config) => asSystem(pool, async (client) => {
  const c = (await client.query('SELECT c.customer_ref, coalesce(c.language, t.language) AS language FROM support.conversations c JOIN support.tenants t ON t.id = c.tenant_id WHERE c.tenant_id = $1 AND c.id = $2', [ctx.tenantId, ctx.conversationId])).rows[0];
  const known = (await client.query('SELECT 1 FROM support.contact_contexts WHERE tenant_id = $1 AND state IS NOT NULL LIMIT 1', [ctx.tenantId])).rows.length > 0; // does this platform tell us of orders at all?
  const contact = c?.customer_ref && (await client.query('SELECT id FROM support.contacts WHERE tenant_id = $1 AND external_ref = $2', [ctx.tenantId, c.customer_ref])).rows[0];
  return { known, canRing: Boolean(config.push && config.publicUrl), orders: contact ? await ordersOf(client, ctx.tenantId, contact.id, languageOr(c.language), false) : [] };
});

// For the store: what this customer ordered from it before.
async function history(client, ctx, contact, language) {
  if (!contact) return { contactId: null, orders: [], counts: { all: 0, moving: 0, delivered: 0, ended: 0 }, spent: [] };
  const [n] = (await client.query(`SELECT count(*)::int AS all, count(*) FILTER (WHERE state = ANY($3))::int AS moving, count(*) FILTER (WHERE state = 'delivered')::int AS delivered, count(*) FILTER (WHERE state IN ('cancelled','returned'))::int AS ended
    FROM support.contact_contexts WHERE tenant_id = $1 AND contact_id = $2`, [ctx.tenantId, contact.id, MOVING])).rows;
  const spent = (await client.query(`SELECT currency, sum(amount) AS amount FROM support.contact_contexts WHERE tenant_id = $1 AND contact_id = $2 AND state = 'delivered' AND amount IS NOT NULL GROUP BY currency ORDER BY currency`, [ctx.tenantId, contact.id])).rows;
  const orders = await ordersOf(client, ctx.tenantId, contact.id, language, true);
  return { contactId: contact.id, counts: n, spent: spent.map((x) => ({ currency: x.currency, amount: Number(x.amount) })), orders: orders.map((o) => ({ ...o, moving: MOVING.includes(o.state), sentence: o.stateLabel ? phrase(language, 'order_now', { order: o.number, state: o.stateLabel }) + (o.reason ? `\n${phrase(language, 'order_reason', { reason: o.reason })}` : '') : null })) };
}
const chatFor = async (client, id) => (await client.query("SELECT id, tenant_id, customer_ref, customer_name, language FROM support.conversations WHERE id = $1 AND kind = 'customer'", [id])).rows[0] || fail(404, 'CONVERSATION_NOT_FOUND');
const cardOf = async (client, id) => (await client.query('SELECT id, name, external_ref FROM support.contacts WHERE id = $1', [id])).rows[0] || fail(404, 'CONTACT_NOT_FOUND');
export const ordersOfChat = (pool, ctx, id) => withIdentity(pool, ctx, async (client) => {
  const c = await chatFor(client, id); // a store's orders are its own: whoever helps from outside sees the chat and not these
  const contact = c.tenant_id === ctx.tenantId && c.customer_ref ? (await client.query('SELECT id FROM support.contacts WHERE external_ref = $1', [c.customer_ref])).rows[0] : null;
  return history(client, ctx, contact, c.language || ctx.storeLanguage);
});
export const ordersOfContact = (pool, ctx, id) => withIdentity(pool, ctx, async (client) => history(client, ctx, await cardOf(client, id), ctx.storeLanguage));

// --- which changes are written to the customer's chat by themselves ---
export const getOrderMessages = (pool, ctx) => asSystem(pool, async (client) => {
  const quiet = (await client.query('SELECT quiet_orders FROM support.tenants WHERE id = $1', [ctx.tenantId])).rows[0]?.quiet_orders || [];
  return { states: STATES.map((state) => ({ state, on: !quiet.includes(state), text: sentence(ctx.storeLanguage, state, { order_number: '1042', total: null }, null, ctx.tenantName) })) };
});
export async function setOrderMessages(pool, ctx, input) {
  manages(ctx); const changes = Object.entries(input || {}); if (!changes.length || changes.some(([s, on]) => !STATES.includes(s) || typeof on !== 'boolean')) fail(400, 'INVALID_VALUE');
  await withIdentity(pool, ctx, async (client) => {
    await audit(client, ctx, ctx.tenantId, 'order_messages.save', 'tenant', ctx.tenantId, null, input); await continueAsSystem(client);
    for (const [state, on] of changes) await client.query(on ? 'UPDATE support.tenants SET quiet_orders = array_remove(quiet_orders, $2) WHERE id = $1' : 'UPDATE support.tenants SET quiet_orders = array_append(array_remove(quiet_orders, $2), $2) WHERE id = $1', [ctx.tenantId, state]);
  });
  return getOrderMessages(pool, ctx);
}

// --- a new order, asked for by a person from a chat ---
const asker = async (pool, ctx) => (await asSystem(pool, async (c) => (await c.query('SELECT t.external_ref AS "tenantRef", u.external_ref AS "actorRef", t.language FROM support.tenants t, support.users u WHERE t.id = $1 AND u.id = $2', [ctx.tenantId, ctx.userId])).rows))[0];
const mayOrder = (ctx, config) => { if (!config.orderDesk) fail(404, 'ORDERS_OFF'); if (ctx.side !== 'member' || ctx.role === 'viewer') fail(403, 'FORBIDDEN'); };
async function ask(run) { try { const r = await run(); if (!r || typeof r !== 'object') throw new Error('empty'); return r; } catch (e) { if (e.code && e.status) throw e; return fail(502, 'ORDER_DESK_SILENT'); } }
export async function orderOptions(pool, ctx, config) {
  mayOrder(ctx, config); const who = await asker(pool, ctx); const r = await ask(() => config.orderDesk.options(who));
  return { cities: (Array.isArray(r.cities) ? r.cities : []).filter((x) => typeof x === 'string').slice(0, 500) };
}
export async function findProducts(pool, ctx, config, q) {
  mayOrder(ctx, config); const who = await asker(pool, ctx); const r = await ask(() => config.orderDesk.products(who, String(q || '').trim().slice(0, 100)));
  return { products: (Array.isArray(r.products) ? r.products : []).slice(0, 30).map((p) => ({ ref: String(p.ref), name: String(p.name).slice(0, 200), price: p.price ? String(p.price).slice(0, 60) : null, amount: typeof p.amount === 'number' ? p.amount : null, currency: p.currency ? String(p.currency).slice(0, 20) : null, available: p.available !== false })) };
}
const digits = (s) => String(s ?? '').replace(/[٠-٩]/g, (d) => d.charCodeAt(0) - 0x660).replace(/[۰-۹]/g, (d) => d.charCodeAt(0) - 0x6f0).trim();
function readRequest(input) {
  const { items } = input; if (!Array.isArray(items) || !items.length || items.length > 50) fail(400, 'NO_ITEMS');
  if (items.some((i) => !Number.isInteger(i?.quantity) || i.quantity < 1 || i.quantity > 999)) fail(400, 'INVALID_ITEMS');
  const phone = digits(input.phone); if (!/^\+?\d[\d\s-]{5,18}\d$/.test(phone)) fail(400, 'INVALID_PHONE');
  return { items: items.map((i) => ({ ref: clean(i.ref, 'INVALID_ITEMS'), quantity: i.quantity })), name: clean(input.name, 'INVALID_NAME'), phone: phone.replace(/[\s-]/g, ''), city: clean(input.city, 'INVALID_CITY'), address: clean(input.address, 'INVALID_ADDRESS_TEXT', 500), note: orNull(input.note, 'INVALID_NOTE', 500) };
}
// `from` is { conversationId } or { contactId }. The platform decides the price, the stock and the number; we only carry what was asked.
export async function createOrder(pool, ctx, config, from, input, idempotencyKey) {
  mayOrder(ctx, config); if (!idempotencyKey || idempotencyKey.length > 200) fail(400, 'IDEMPOTENCY_KEY_REQUIRED');
  const order = readRequest(input); const asked = crypto.createHash('sha256').update(JSON.stringify([from, order])).digest('hex');
  const { contact, request } = await withIdentity(pool, ctx, async (client) => {
    let contact;
    if (from.contactId) contact = await cardOf(client, from.contactId);
    else {
      const c = await chatFor(client, from.conversationId); if (c.tenant_id !== ctx.tenantId || !c.customer_ref) fail(403, 'FORBIDDEN');
      contact = (await client.query(`INSERT INTO support.contacts AS k (tenant_id, external_ref, name) VALUES ($1,$2,$3) ON CONFLICT (tenant_id, external_ref) DO UPDATE SET updated_at = now() RETURNING id, name, external_ref`, [ctx.tenantId, c.customer_ref, c.customer_name || order.name])).rows[0];
    }
    await client.query('INSERT INTO support.order_requests (tenant_id, contact_id, actor_id, idempotency_key, asked) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (tenant_id, actor_id, idempotency_key) DO NOTHING', [ctx.tenantId, contact.id, ctx.userId, idempotencyKey, asked]);
    const request = (await client.query('SELECT id, asked, order_ref FROM support.order_requests WHERE actor_id = $1 AND idempotency_key = $2', [ctx.userId, idempotencyKey])).rows[0];
    if (request.asked !== asked) fail(409, 'IDEMPOTENCY_KEY_USED'); return { contact, request };
  });
  let told = null; // null: made by an earlier try, which said it then
  if (!request.order_ref) {
    const who = await asker(pool, ctx);
    const made = await ask(() => config.orderDesk.create(who, { id: request.id, customerRef: contact.external_ref, customerName: contact.name, ...order }));
    if (made.refused) return { refused: String(made.refused).slice(0, 300) };
    const ref = made.orderRef ? clean(made.orderRef, 'INVALID_CONTEXT') : fail(502, 'ORDER_DESK_SILENT');
    await asSystem(pool, async (client) => {
      const first = (await client.query('UPDATE support.order_requests SET order_ref = $3 WHERE tenant_id = $1 AND id = $2 AND order_ref IS NULL RETURNING id', [ctx.tenantId, request.id, ref])).rows.length > 0;
      if (made.customerRef && !contact.external_ref) contact.external_ref = (await client.query('UPDATE support.contacts SET external_ref = $3 WHERE tenant_id = $1 AND id = $2 AND external_ref IS NULL AND NOT EXISTS (SELECT 1 FROM support.contacts o WHERE o.tenant_id = $1 AND o.external_ref = $3) RETURNING external_ref', [ctx.tenantId, contact.id, clean(made.customerRef, 'INVALID_CUSTOMER_REF')])).rows[0]?.external_ref || null;
      const held = (await client.query('SELECT state FROM support.contact_contexts WHERE tenant_id = $1 AND contact_id = $2 AND ref = $3', [ctx.tenantId, contact.id, ref])).rows[0]; // the platform may have told us of it already, and it knows better
      if (first && !held?.state) ({ told } = await saveOrder(client, config, { id: ctx.tenantId }, contact, ref, { facts: { recipient: order.name, phone: order.phone, address: `${order.city}، ${order.address}`, ...made.facts }, order: { state: 'new', ...made.order } }));
      await client.query('UPDATE support.contacts SET updated_at = now() WHERE tenant_id = $1 AND id = $2', [ctx.tenantId, contact.id]);
      if (first) await audit(client, { side: ctx.side, userId: ctx.userId }, ctx.tenantId, 'order.create', 'contact', contact.id, null, { orderRef: ref });
    });
    request.order_ref = ref;
  }
  return { orderRef: request.order_ref, contactId: contact.id, told };
}

// --- by link: one order's state, for a customer on the messaging apps ---
export async function orderLinkFor(client, config, tenantId, contactId, ref) {
  if (!config.publicUrl) return null;
  const old = (await client.query("SELECT code FROM support.order_links WHERE tenant_id = $1 AND contact_id = $2 AND ref = $3 AND expires_at > now() + interval '14 days' LIMIT 1", [tenantId, contactId, ref])).rows[0];
  const code = old?.code || newCode(); if (!old) await client.query('INSERT INTO support.order_links (code, tenant_id, contact_id, ref) VALUES ($1,$2,$3,$4)', [code, tenantId, contactId, ref]);
  return `${config.publicUrl}/order#${code}`; // after the # so it stays out of every server's log
}
export const linkForOrder = (pool, ctx, config, contactId, ref) => { if (ctx.role === 'viewer') fail(403, 'VIEWER_CANNOT_WRITE'); return withIdentity(pool, ctx, async (client) => { await cardOf(client, contactId); if (!await oneOrder(client, ctx.tenantId, contactId, ref)) fail(404, 'CONTEXT_NOT_FOUND'); return { url: await orderLinkFor(client, config, ctx.tenantId, contactId, ref) || fail(503, 'ORDER_LINKS_OFF') }; }); };
// From the bubble, for this customer's own order: the page where they can switch the ringing on.
export const linkForMe = (pool, ctx, config, ref) => asSystem(pool, async (client) => {
  const contact = (await client.query("SELECT k.id FROM support.conversations c JOIN support.contacts k ON k.tenant_id = c.tenant_id AND k.external_ref = c.customer_ref WHERE c.tenant_id = $1 AND c.id = $2", [ctx.tenantId, ctx.conversationId])).rows[0];
  if (!contact || !await oneOrder(client, ctx.tenantId, contact.id, ref)) fail(404, 'CONTEXT_NOT_FOUND');
  return { url: await orderLinkFor(client, config, ctx.tenantId, contact.id, ref) || fail(503, 'ORDER_LINKS_OFF') };
});
const byCode = async (client, code) => (/^[a-z2-9]{24}$/.test(code || '') && (await client.query("SELECT l.*, t.name, t.language, t.brand_color, t.logo_url FROM support.order_links l JOIN support.tenants t ON t.id = l.tenant_id AND t.status = 'active' WHERE l.code = $1 AND l.expires_at > now()", [code])).rows[0]) || fail(404, 'LINK_NOT_FOUND');
// Whoever holds the link sees how far the order is. Not who it is for, nor their number or address: links get passed around.
export const readOrderLink = (pool, config, code) => asSystem(pool, async (client) => {
  const l = await byCode(client, code); const row = await oneOrder(client, l.tenant_id, l.contact_id, l.ref);
  const steps = (await client.query('SELECT contact_id, ref, state, at FROM support.order_steps WHERE tenant_id = $1 AND contact_id = $2 AND ref = $3 ORDER BY id', [l.tenant_id, l.contact_id, l.ref])).rows;
  const { recipient, phone, address, ...order } = shape(row, steps, languageOr(l.language), false);
  return { name: l.name, language: l.language, color: l.brand_color, logo: l.logo_url, order, pushKey: config.push?.publicKey || null };
});
export async function ringForOrder(pool, config, code, { endpoint, keys, on, language }) {
  if (!config.push) fail(404, 'NOTIFICATIONS_OFF');
  if (typeof endpoint !== 'string' || endpoint.length > 2000 || (on !== false && (!isPushEndpoint(endpoint) || !isDeviceKey(keys?.p256dh, keys?.auth)))) fail(400, 'INVALID_DEVICE');
  return asSystem(pool, async (client) => {
    const l = await byCode(client, code); await client.query('DELETE FROM support.customer_devices WHERE tenant_id = $1 AND contact_id = $2 AND endpoint = $3', [l.tenant_id, l.contact_id, endpoint]); if (on === false) return { on: false };
    await client.query('DELETE FROM support.customer_devices WHERE id IN (SELECT id FROM support.customer_devices WHERE tenant_id = $1 AND contact_id = $2 ORDER BY created_at DESC OFFSET 4)', [l.tenant_id, l.contact_id]); // five are plenty for one person
    await client.query('INSERT INTO support.customer_devices (tenant_id, contact_id, endpoint, p256dh, auth, language) VALUES ($1,$2,$3,$4,$5,$6)', [l.tenant_id, l.contact_id, endpoint, keys.p256dh, keys.auth, languageOr(language, l.language)]); return { on: true };
  });
}
