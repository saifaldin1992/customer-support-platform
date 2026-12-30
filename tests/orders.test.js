// Orders inside the chat: the customer's own list, the news of a change, the store's view, and a new order asked for from a chat.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { start, world } from './helpers.js';
import { buildOrderDesk } from '../src/orders/index.js';
import { buildProviders } from '../src/providers/index.js';
import { createAutomatic } from '../src/modules/automatic.js';
import { tellOnApps } from '../src/modules/orders.js';
import { sendNotifications } from '../src/modules/notifications.js';
import { newPushKeys } from '../src/push.js';
import { findPhones } from '../public/phones.js';

const desk = buildOrderDesk({ ORDER_DESK: 'pretend' }); const keys = newPushKeys();
const s = await start({ providers: buildProviders({ PRETEND_PROVIDER: 'true', INTEGRATION_KEY: 'i'.repeat(32) }), orderDesk: desk, push: { ...keys, subject: 'mailto:x@example.com' } }); const w = await world(s);
test.after(() => s.stop());
const put = (customer, ref, order, facts = { order_number: ref, total: '50,000 دينار', delivery_date: 'غداً' }, tenant = 'a') => s.host('PUT', `/tenants/${tenant}/contacts/${customer}`, { name: 'سارة', contextRef: ref, facts, order });
const as = (who) => (method, path, body, headers) => s.call(method, `/api${path}`, { token: w.t[who], body, headers });
const agent = as('a-agent'); const owner = as('a-owner');
const mine = async (chat) => (await s.call('GET', '/api/widget/orders', { widget: chat.token })).body;
const messages = async (chat) => (await s.call('GET', '/api/widget/messages', { widget: chat.token })).body.messages;
const lines = async (chat) => (await messages(chat)).filter((m) => m.senderSide === 'system').map((m) => m.body);
const events = async (type) => (await s.db('SELECT payload FROM support.outbox WHERE event_type = $1 ORDER BY id', [type])).rows.map((r) => r.payload);

test('a customer sees their own orders with the reason of a cancellation, and never the store\'s note', async () => {
  const chat = await s.chat('a', 'c1');
  assert.deepEqual(await mine(chat), { known: false, canRing: true, orders: [] });
  await put('c1', '1001', { state: 'delivered', placedAt: '2026-01-02T10:00:00Z', stateAt: '2026-01-04T10:00:00Z', items: [{ name: 'حذاء', quantity: 2, price: '25,000 دينار' }], amount: 50000, currency: 'دينار' });
  await put('c1', '1002', { state: 'cancelled', placedAt: '2026-01-05T10:00:00Z', stateAt: '2026-01-05T12:00:00Z', reason: 'نفد المنتج', storeNote: 'زبون صعب', url: 'https://host.example/orders/1002' });
  await put('c1', '1003', { state: 'preparing', placedAt: '2026-01-06T10:00:00Z', stateAt: '2026-01-06T10:00:00Z' });
  await put('c2', '1004', { state: 'new' }); await put('c1', '9001', { state: 'delivered' }, {}, 'b');
  const { known, orders } = await mine(chat);
  assert.equal(known, true); assert.deepEqual(orders.map((o) => [o.number, o.state, o.stateLabel]), [['1003', 'preparing', 'قيد التجهيز'], ['1002', 'cancelled', 'ملغى'], ['1001', 'delivered', 'وصل']]);
  assert.equal(orders[1].reason, 'نفد المنتج'); assert.deepEqual(orders[2].items, [{ name: 'حذاء', quantity: 2, price: '25,000 دينار' }]);
  for (const secret of ['زبون صعب', 'host.example', 'storeNote', '1004', '9001']) assert.ok(!JSON.stringify(orders).includes(secret), secret);
  assert.deepEqual(await lines(chat), []); // old orders brought over write to nobody
});

test('every change reaches the customer in the chat once, in their language, with a way to open the order', async () => {
  const chat = await s.chat('a', 'c3');
  await put('c3', '1010', { state: 'new' }); await put('c3', '1010', { state: 'new' }); await put('c3', '1010', { state: 'preparing' }); await put('c3', '1010', { state: 'on_the_way' }); await put('c3', '1010', { state: 'delivered' });
  assert.deepEqual(await lines(chat), ['سُجّل طلبك رقم 1010 في Store a.\nالمجموع: 50,000 دينار', 'طلبك رقم 1010 في الطريق إليك.\nالمجموع: 50,000 دينار', 'وصلك طلبك رقم 1010. شكراً لثقتك بنا.']); // "being prepared" is off until the store wants it
  assert.equal((await messages(chat)).at(-1).extra.order, '1010');
  assert.deepEqual((await mine(chat)).orders[0].steps.map((x) => x.state), ['new', 'preparing', 'on_the_way', 'delivered']);
  const told = (await events('order.changed')).filter((e) => e.customerRef === 'c3'); assert.equal(told.length, 4); assert.equal(told[0].conversationId, chat.conversationId); assert.ok(!JSON.stringify(told).includes('50,000'));
  await s.host('POST', '/customer-sessions', { tenantRef: 'a', customerRef: 'c3e', language: 'en' }); const en = (await s.host('POST', '/customer-sessions', { tenantRef: 'a', customerRef: 'c3e' })).body;
  await put('c3e', '1011', { state: 'new' }); await put('c3e', '1011', { state: 'cancelled', reason: 'Out of stock' }); assert.equal((await lines(en)).at(-1), 'Your order 1011 was cancelled.\nReason: Out of stock');
  await put('c3e', '1012', { state: 'new' }); await put('c3e', '1012', { state: 'cancelled' }); assert.match((await lines(en)).at(-1), /Write to us here if you want to know why/);
  await put('c3e', '1012', { state: 'preparing', quiet: true }); assert.equal((await mine(en)).orders.find((o) => o.ref === '1012').reason, null); // an old reason goes with the state it explained
});

test('news waits for a customer who had no chat, and wakes nobody of the store', async () => {
  await put('c4', '1020', { state: 'new' }); await put('c4', '1020', { state: 'cancelled', reason: 'العنوان غير واضح' });
  const rows = (await s.db("SELECT id, status FROM support.conversations WHERE customer_ref = 'c4'")).rows; assert.equal(rows.length, 1); assert.equal(rows[0].status, 'closed');
  const inbox = async (q = '') => (await agent('GET', `/conversations?kind=customer&q=${q}`)).body.conversations.some((c) => c.id === rows[0].id); assert.equal(await inbox(), false); assert.equal(await inbox(encodeURIComponent('سارة')), true); // it does not fill the inbox
  await s.db("UPDATE support.conversations SET closed_at = closed_at - interval '3 days', last_message_at = last_message_at - interval '3 days' WHERE customer_ref = 'c4'");
  const chat = await s.chat('a', 'c4'); assert.equal(chat.conversationId, rows[0].id); assert.equal((await lines(chat)).length, 2);
  assert.equal((await s.db("SELECT count(*)::int AS n FROM support.push_jobs WHERE conversation_id = $1", [rows[0].id])).rows[0].n, 0);
  assert.equal((await s.call('POST', '/api/widget/messages', { widget: chat.token, body: { body: 'ليش؟' } })).status, 200); assert.equal((await s.db('SELECT status FROM support.conversations WHERE id = $1', [rows[0].id])).rows[0].status, 'open');
  const about = await s.chat('a', 'c4', '1021'); await put('c4', '1021', { state: 'new' }); assert.equal((await lines(about)).length, 1); // the chat about that very order comes first
});

test('the store chooses which changes are written by themselves', async () => {
  assert.equal((await agent('PUT', '/order-messages', { new: false })).status, 403);
  const states = (await owner('PUT', '/order-messages', { new: false, preparing: true })).body.states; assert.deepEqual(states.map((x) => x.on), [false, true, true, true, true, true]);
  const chat = await s.chat('a', 'c5'); await put('c5', '1030', { state: 'new' }); await put('c5', '1030', { state: 'preparing' }); assert.deepEqual(await lines(chat), ['بدأ تجهيز طلبك رقم 1030.']);
  assert.equal((await owner('PUT', '/order-messages', { shipped: true })).status, 400);
  await owner('PUT', '/order-messages', { new: true, preparing: false });
});

test('the store sees what a customer ordered before, and nobody else does', async () => {
  const chat = await s.chat('a', 'c1'); const h = (await agent('GET', `/conversations/${chat.conversationId}/orders`)).body;
  assert.deepEqual(h.counts, { all: 3, moving: 1, delivered: 1, ended: 1 }); assert.deepEqual(h.spent, [{ currency: 'دينار', amount: 50000 }]);
  const cancelled = h.orders.find((o) => o.ref === '1002'); assert.equal(cancelled.storeNote, 'زبون صعب'); assert.equal(cancelled.sentence, 'طلبك رقم 1002 حالته الآن: ملغى.\nالسبب: نفد المنتج'); assert.equal(h.orders[0].moving, true);
  assert.equal((await agent('GET', `/external/contacts/${h.contactId}/orders`)).body.orders.length, 3);
  assert.equal((await as('b-owner')('GET', `/external/contacts/${h.contactId}/orders`)).status, 404); assert.equal((await as('b-owner')('GET', `/conversations/${chat.conversationId}/orders`)).status, 404);
  await agent('PATCH', `/conversations/${chat.conversationId}`, { escalated: true }); assert.deepEqual((await as('boss')('GET', `/conversations/${chat.conversationId}/orders`)).body.orders, []); // the platform helps in the chat, and the orders stay the store's
});

const wanted = { items: [{ ref: 'p1', quantity: 2 }], name: 'سارة', phone: '٠٥٥٥ ١٠٠ ٠٠٠٢', city: 'بغداد', address: 'شارع تجريبي 5' };
test('an order is made from the chat, once, with the platform\'s own price and number', async () => {
  const chat = await s.chat('a', 'c6'); const path = `/conversations/${chat.conversationId}/orders`; const key = { 'idempotency-key': 'k1' };
  assert.equal((await owner('GET', '/me')).body.newOrders, true); assert.equal((await as('a-viewer')('POST', path, wanted)).status, 403); assert.equal((await as('boss')('GET', '/orders/products')).status, 403);
  assert.deepEqual((await agent('GET', `/orders/products?q=${encodeURIComponent('أبيض')}`)).body.products.map((p) => [p.ref, p.price]), [['p1', '45,000 دينار']]); assert.ok((await agent('GET', '/orders/options')).body.cities.includes('بغداد'));
  const made = await agent('POST', path, wanted, key); assert.equal(made.status, 200); assert.ok(made.body.orderRef);
  assert.equal((await agent('POST', path, wanted, key)).body.orderRef, made.body.orderRef); assert.equal((await agent('POST', path, { ...wanted, name: 'علي' }, key)).status, 409);
  const { orders } = await mine(chat); assert.equal(orders.length, 1); assert.equal(orders[0].total, '95,000 دينار'); assert.equal(orders[0].phone, '05551000002'); assert.equal(orders[0].address, 'بغداد، شارع تجريبي 5');
  assert.deepEqual(await lines(chat), [`سُجّل طلبك رقم ${made.body.orderRef} في Store a.\nالمجموع: 95,000 دينار`]);
  assert.match((await agent('POST', path, { ...wanted, items: [{ ref: 'p5', quantity: 1 }] })).body.refused, /نفد/);
  for (const [bad, code] of [[{ items: [] }, 'NO_ITEMS'], [{ phone: '12' }, 'INVALID_PHONE'], [{ city: '' }, 'INVALID_CITY'], [{ address: '' }, 'INVALID_ADDRESS_TEXT'], [{ items: [{ ref: 'p1', quantity: 0 }] }, 'INVALID_ITEMS']]) assert.equal((await agent('POST', path, { ...wanted, ...bad })).body.error, code);
});
test('an answer that got lost does not make a second order', async () => {
  const chat = await s.chat('a', 'c7'); const path = `/conversations/${chat.conversationId}/orders`; const key = { 'idempotency-key': 'k2' }; const body = { ...wanted, note: '#lost' };
  const before = desk.made.size; const lost = await agent('POST', path, body, key); assert.equal(lost.status, 502); assert.equal(lost.body.error, 'ORDER_DESK_SILENT'); assert.deepEqual((await mine(chat)).orders, []);
  assert.equal((await agent('POST', path, body, key)).status, 200); assert.equal(desk.made.size, before + 1); assert.equal((await mine(chat)).orders.length, 1);
});
test('an order from a card typed by hand moves to the customer once the platform says who they are', async () => {
  const { contactId } = (await agent('POST', '/external/contacts', { name: 'ليلى' })).body; const { orderRef } = (await agent('POST', `/external/contacts/${contactId}/orders`, wanted)).body;
  assert.equal((await agent('GET', `/external/contacts/${contactId}/orders`)).body.orders.length, 1);
  await put('c8', orderRef, { state: 'on_the_way' }, { order_number: orderRef });
  assert.equal((await agent('GET', `/external/contacts/${contactId}/orders`)).body.orders.length, 0); assert.deepEqual((await mine(await s.chat('a', 'c8'))).orders[0].steps.map((x) => x.state), ['new', 'on_the_way']);
});

test('the page behind an order\'s link shows how far it is, and nothing about whose it is', async () => {
  const chat = await s.chat('a', 'c6'); const [{ ref }] = (await mine(chat)).orders; const { url } = (await s.call('POST', `/api/widget/orders/${ref}/link`, { widget: chat.token, body: {} })).body; const code = url.split('#')[1];
  const open = (c) => s.call('GET', '/api/order', { headers: { 'x-order-code': c } }); const { body } = await open(code); assert.equal(body.order.number, ref); assert.equal(body.order.stateLabel, 'جديد');
  for (const secret of ['سارة', '05551000002', 'شارع']) assert.ok(!JSON.stringify(body).includes(secret), secret); assert.equal((await open('x'.repeat(24))).status, 404);
  assert.equal((await s.call('POST', '/api/widget/orders/1010/link', { widget: chat.token, body: {} })).status, 404); // another customer's order
  const e = crypto.createECDH('prime256v1'); e.generateKeys(); const phone = { endpoint: 'https://fcm.googleapis.com/x/1', keys: { p256dh: e.getPublicKey('base64url'), auth: crypto.randomBytes(16).toString('base64url') } };
  const ring = (b) => s.call('POST', '/api/order/device', { headers: { 'x-order-code': code }, body: b });
  assert.equal((await ring({ ...phone, endpoint: 'https://evil.example/' })).status, 400); assert.deepEqual((await ring(phone)).body, { on: true });
  const rang = async () => { await s.db("DELETE FROM support.push_jobs WHERE reason <> 'order'"); await s.db("UPDATE support.push_jobs SET due_at = now() - interval '1 second'"); const to = []; await sendNotifications(s.pool, s.config, async (u) => { to.push(String(u)); return new Response(null, { status: 201 }); }); return to; };
  await rang(); await put('c6', ref, { state: 'preparing' }, { order_number: ref }); await put('c6', ref, { state: 'on_the_way' }, { order_number: ref });
  assert.deepEqual(await rang(), [phone.endpoint]); // two changes in a row ring once, with the last one
  await put('c2', '1004', { state: 'delivered' }); assert.deepEqual(await rang(), []); await ring({ ...phone, on: false }); await put('c6', ref, { state: 'delivered' }, { order_number: ref }); assert.deepEqual(await rang(), []);
});

test('a change goes to the customer\'s app when the store switched it on, and says why when it could not', async () => {
  const auto = createAutomatic(s.pool, s.config); await s.host('PUT', '/tenants/a', { name: 'Store a', sections: { externalAuto: true } });
  await s.host('PUT', '/tenants/a/channels/whatsapp', { provider: 'pretend', accountRef: 'n1', token: 'secret' });
  await s.host('PUT', '/tenants/a/contacts/c9', { name: 'هدى', accounts: { whatsapp: '0555 100 0009' }, consent: { whatsapp: { agreed: true, at: '2026-01-01T00:00:00Z' } } });
  await owner('PUT', '/external/automatic?app=whatsapp', { automatic: { order_cancelled: true, on_the_way: true } }); await owner('POST', '/external/automatic/templates/order_cancelled', {});
  const id = (await s.db("SELECT id FROM support.contacts WHERE external_ref = 'c9'")).rows[0].id; const sent = async () => { while (await tellOnApps(s.pool, auto)); return (await owner('GET', `/external/contacts/${id}`)).body.messages.map((m) => [m.status, m.reason, m.body]); };
  await put('c9', '1040', { state: 'new' }); await put('c9', '1040', { state: 'on_the_way' }); await put('c9', '1040', { state: 'cancelled' });
  const got = await sent(); assert.equal(got.length, 2); assert.deepEqual(got[0].slice(0, 2), ['held', 'TEMPLATE_NOT_APPROVED']); assert.deepEqual(got[1].slice(0, 2), ['queued', null]); assert.match(got[1][2], /أُلغي طلبك رقم 1040 من Store a\.\nالسبب: اكتب لنا هنا/);
  assert.equal((await sent()).length, 2);
  const p = (await owner('POST', `/external/contacts/${id}/preview`, { readyTextId: 'track_order', contextRef: '1040' })).body; assert.deepEqual(p.missing, []); assert.match(p.text, /\/order#[a-z2-9]{24}\n/);
  assert.deepEqual((await owner('POST', `/external/contacts/${id}/preview`, { readyTextId: 'order_cancelled', contextRef: '1040' })).body.missing, ['سبب_الإلغاء']); // by hand, a person writes the reason
});

test('a customer is passed to a colleague, who hears of it, and the card says by whom', async () => {
  const id = (await s.db("SELECT id FROM support.contacts WHERE external_ref = 'c9'")).rows[0].id; const pass = (who, to) => as(who)('PUT', `/external/contacts/${id}/assignee`, { assignedTo: to });
  assert.equal((await pass('a-viewer', w.id['a-agent2'])).status, 403); assert.equal((await pass('a-agent', w.id['b-owner'])).status, 404); assert.equal((await pass('a-agent', w.id['a-viewer'])).status, 404); assert.equal((await pass('b-owner', w.id['b-owner'])).status, 404);
  await s.db('DELETE FROM support.push_jobs'); assert.deepEqual((await pass('a-agent', w.id['a-agent2'])).body, { contactId: id, assignedTo: w.id['a-agent2'] }); await pass('a-agent', w.id['a-agent2']);
  const c = (await agent('GET', `/external/contacts/${id}`)).body; assert.equal(c.assignedTo, w.id['a-agent2']); assert.deepEqual(c.moves.map((m) => [m.by, m.to]), [['a-agent', 'a-agent2']]);
  assert.deepEqual((await s.db('SELECT reason FROM support.push_jobs')).rows, [{ reason: 'external_assigned' }]);
  assert.deepEqual((await as('a-agent2')('GET', '/external/contacts?assigned=me')).body.contacts.map((x) => x.id), [id]); assert.equal((await agent('GET', '/external/contacts?assigned=me')).body.contacts.length, 0);
  await pass('a-agent2', null); assert.equal((await agent('GET', `/external/contacts/${id}`)).body.moves.at(-1).to, null);
});

test('merging cards keeps the orders with their steps, and forgetting a customer takes them all', async () => {
  const other = (await agent('POST', '/external/contacts', { name: 'هدى ٢' })).body.contactId; const { orderRef } = (await agent('POST', `/external/contacts/${other}/orders`, wanted)).body;
  const id = (await s.db("SELECT id FROM support.contacts WHERE external_ref = 'c9'")).rows[0].id; await agent('POST', `/external/contacts/${id}/merge`, { from: other });
  const { orders } = (await agent('GET', `/external/contacts/${id}/orders`)).body; assert.deepEqual(orders.map((o) => o.ref).sort(), ['1040', orderRef].sort()); assert.equal(orders.find((o) => o.ref === orderRef).steps.length, 1);
  await s.host('DELETE', '/customers/c9'); for (const t of ['contact_contexts', 'order_steps', 'order_links', 'order_requests', 'contact_moves', 'customer_devices']) assert.equal((await s.db(`SELECT count(*)::int AS n FROM support.${t} WHERE contact_id = $1`, [id])).rows[0].n, 0, t);
});

test('the assistant names the state in the customer\'s language and does not offer to cancel what ended', async () => {
  await s.call('PUT', '/api/assistant', { token: w.t['a-owner'], body: { on: true } }); const chat = await s.chat('a', 'c1'); const ask = async (choice) => { await s.call('POST', '/api/widget/messages', { widget: chat.token, body: { body: 'x', choice } }); return (await messages(chat)).at(-1); };
  const fresh = (await s.host('POST', '/customer-sessions', { tenantRef: 'a', customerRef: 'c1', contextRef: '1003' })).body; Object.assign(chat, fresh);
  assert.deepEqual((await ask('orders')).extra.cards.map((c) => c.status), ['قيد التجهيز', 'ملغى', 'وصل']); assert.match((await ask('cancel')).body, /1003/);
});

test('wrong words about an order are refused, and nothing is half written', async () => {
  for (const bad of [{ state: 'shipped' }, { items: 'x' }, { amount: -1 }, { url: 'javascript:1' }, { stateAt: 'soon' }, { reason: 'x'.repeat(301) }]) assert.equal((await put('c10', '1', bad)).status, 400, JSON.stringify(bad));
  assert.equal((await s.db("SELECT 1 FROM support.contacts WHERE external_ref = 'c10'")).rows.length, 0);
  assert.throws(() => buildOrderDesk({ ORDER_DESK: 'pretend', NODE_ENV: 'production' })); assert.throws(() => buildOrderDesk({ ORDER_DESK: 'host' })); assert.throws(() => buildOrderDesk({ ORDER_DESK: 'x' })); assert.equal(buildOrderDesk({}), null);
});
test('the platform is asked with a signature it can check', async () => {
  const http = await import('node:http'); const { signWebhook } = await import('../src/auth.js'); const seen = [];
  const host = http.createServer((req, res) => { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => { seen.push([req.headers['x-support-signature'] === signWebhook('s'.repeat(32), req.headers['x-support-timestamp'], b), JSON.parse(b)]); res.end('{"products":[]}'); }); }); await new Promise((ok) => host.listen(0, '127.0.0.1', ok));
  const real = buildOrderDesk({ ORDER_DESK: 'host', ORDER_DESK_URL: `http://127.0.0.1:${host.address().port}/orders` }, 's'.repeat(32)); await real.products({ tenantRef: 'a', actorRef: 'u', language: 'ar' }, 'حذاء'); host.close();
  assert.deepEqual(seen, [[true, { action: 'products', tenantRef: 'a', actorRef: 'u', language: 'ar', q: 'حذاء' }]]);
});

test('phone numbers are found in what a customer wrote, and prices are not', () => {
  assert.deepEqual(findPhones('رقمي ٠٥٥٥ ١٠٠ ٠٠٠٢ واسمي سارة'), ['05551000002']); assert.deepEqual(findPhones('call +999 555-100-0003 or 0555 100 0004'), ['+9995551000003', '05551000004']);
  assert.deepEqual(findPhones('المبلغ 120,000 والطلب 1042 يوم 2026-01-05'), []); assert.deepEqual(findPhones('المبلغ 120000 دينار'), []); assert.deepEqual(findPhones('05551000002 05551000002'), ['05551000002']); assert.deepEqual(findPhones(null), []);
});
