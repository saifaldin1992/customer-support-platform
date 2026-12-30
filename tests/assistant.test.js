import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, world } from './helpers.js';
import { asSystem } from '../src/db.js';
import { fold, closeIdleAssistant } from '../src/modules/assistant.js';

let s, w;
before(async () => {
  s = await start(); w = await world(s);
  await s.host('PUT', '/tenants/a', { name: 'Store a', assistant: { on: true, deliveryText: 'التوصيل بخمسة آلاف خلال يومين.' } });
  const order = (customer, ref, facts) => s.host('PUT', `/tenants/a/contacts/${customer}`, { name: 'كرم', contextRef: ref, facts });
  await order('two', 'o-1', { order_number: '1042', total: '25,000', status: 'في الطريق', tracking_link: 'https://track.example/1042' });
  await order('two', 'o-2', { order_number: '1043', total: '9,000', status: 'قيد التجهيز', tracking_link: 'javascript:alert(1)' });
  await order('one', 'o-3', { order_number: '2001', status: 'وصل' });
  await order('other', 'o-9', { order_number: '9999' });
});
after(() => s.stop());
const write = async (c, body, extra = {}) => { const r = await s.call('POST', '/api/widget/messages', { widget: c.token, body: { body, ...extra } }); assert.equal(r.status, 200, JSON.stringify(r.body)); return (await look(c)).messages.at(-1); };
const look = async (c) => (await s.call('GET', '/api/widget/messages', { widget: c.token })).body;
const row = async (c) => (await s.db('SELECT * FROM support.conversations WHERE id = $1', [c.conversationId])).rows[0];
const inbox = async (id) => (await s.call('GET', `/api/conversations?id=${id}`, { token: w.t['a-agent'] })).body.conversations[0];

test('it introduces itself as automatic, and answers with the customer\'s own orders without anyone waiting', async () => {
  const c = await s.chat('a', 'two'); const first = await look(c);
  assert.match(first.assistant.hello, /الآلي/); assert.deepEqual(first.assistant.buttons.map((b) => b.id), ['orders', 'delivery', 'cancel', 'problem', 'human']);
  const m = await write(c, 'طلباتي', { choice: 'orders' });
  assert.deepEqual([m.senderSide, m.extra.cards.map((x) => [x.number, x.status, x.link])], ['system', [['1043', 'قيد التجهيز', undefined], ['1042', 'في الطريق', 'https://track.example/1042']]]);
  const r = await row(c); assert.deepEqual([r.assistant, r.sla_first_response_due_at], ['on', null]);
  assert.equal((await s.db('SELECT 1 FROM support.conversation_rounds WHERE conversation_id = $1', [c.conversationId])).rows.length, 0);
  const item = await inbox(c.conversationId); assert.deepEqual([item.assistant, item.unread], ['on', 0]);
});

test('it understands plain words, however they are spelled', async () => {
  assert.equal(fold('أُريــد إلغاءَ الطَّلب ١٠٤٢؟'), 'اريد الغاء الطلب 1042');
  const c = await s.chat('a', 'two', 'words');
  assert.match((await write(c, 'وين طلبيتي؟')).body, /طلباتك/);
  assert.equal((await write(c, 'بكم التوصيل')).body, 'التوصيل بخمسة آلاف خلال يومين.');
  assert.deepEqual((await write(c, 'شنو صار بـ ١٠٤٢')).extra.cards.map((x) => x.number), ['1042']);
  assert.match((await write(c, '9999')).body, /لم أفهم/); // someone else's order is not even confirmed to exist
  assert.equal((await row(c)).assistant, 'on');
});

test('it answers from the store\'s own published articles, and never from a draft', async () => {
  const add = async (title, body, status) => { const { articleId } = (await s.call('POST', '/api/knowledge', { token: w.t['a-owner'], body: { title, body } })).body; if (status) await s.call('PATCH', `/api/knowledge/${articleId}`, { token: w.t['a-owner'], body: { status } }); return articleId; };
  const id = await add('الاستبدال', 'تستبدل القطعة خلال ثلاثة أيام.', 'published'); await add('الدفع بالبطاقة', 'مسودة', null);
  const c = await s.chat('a', 'one', 'articles');
  assert.equal((await write(c, 'كيف استبدال القطعة؟')).body, 'تستبدل القطعة خلال ثلاثة أيام.');
  assert.match((await write(c, 'هل الدفع بالبطاقة')).body, /لم أفهم/);
  await add('الاستبدال في العيد', 'خلال أسبوع.', 'published');
  const many = await write(c, 'استبدال'); assert.equal(many.extra.choices.length, 2);
  assert.equal((await write(c, 'الاستبدال', { choice: `answer:${id}` })).body, 'تستبدل القطعة خلال ثلاثة أيام.');
  assert.equal((await s.call('PUT', `/api/knowledge/${id}`, { token: w.t['a-owner'], body: { title: 'الاستبدال', body: 'خمسة أيام.' } })).body.status, 'published');
  assert.equal((await s.call('PUT', `/api/knowledge/${id}`, { token: w.t['b-owner'], body: { title: 'x', body: 'y' } })).status, 404);
});

test('cancelling asks which order, cancels nothing, and hands over with what was wanted', async () => {
  const c = await s.chat('a', 'two', 'cancel');
  const ask = await write(c, 'إلغاء طلب', { choice: 'cancel' }); assert.deepEqual([ask.extra.pick, ask.extra.cards.length], ['cancel', 2]);
  assert.equal((await write(c, 'x', { choice: 'cancel', order: 'o-9' })).extra.pick, 'cancel'); // not their order: asked again
  const done = await write(c, '1042', { choice: 'cancel', order: 'o-1' }); assert.match(done.body, /1042.*لم يُلغَ بعد/);
  const r = await row(c); assert.equal(r.assistant, 'done'); assert.ok(r.sla_first_response_due_at);
  assert.deepEqual((await inbox(c.conversationId)).handedOver, { want: 'cancel', order: '1042' });
  assert.equal((await inbox(c.conversationId)).unread > 0, true);
  assert.equal((await look(c)).assistant, undefined);
  assert.equal((await write(c, 'التوصيل')).senderSide, 'customer'); // it stays silent from here
});

test('a person is given at once when asked for, for a picture, and after two misses', async () => {
  const a = await s.chat('a', 'p1'); assert.match((await write(a, 'أريد أكلم موظف')).body, /حوّلتك/);
  const b = await s.chat('a', 'p2'); await write(b, 'خشبتبت'); assert.match((await write(b, 'سشيسشي')).body, /حوّلتك/); assert.equal((await row(b)).assistant, 'done');
  assert.equal((await s.db('SELECT n FROM support.conversation_rounds WHERE conversation_id = $1', [b.conversationId])).rows.length, 1);
  const none = await s.chat('a', 'p3'); assert.match((await write(none, 'طلباتي', { choice: 'orders' })).body, /لم أجد/);
});

test('someone of the store who writes takes over, and a chat opened again starts with the assistant', async () => {
  const c = await s.chat('a', 'take'); await write(c, 'التوصيل');
  await s.call('POST', '/api/messages', { token: w.t['a-agent'], body: { conversationId: c.conversationId, body: 'أنا معك' } });
  assert.equal((await row(c)).assistant, 'done'); assert.equal((await write(c, 'شكراً لك')).senderSide, 'customer');
  await s.call('PATCH', `/api/conversations/${c.conversationId}`, { token: w.t['a-agent'], body: { status: 'closed' } });
  assert.ok((await look(c)).assistant); assert.equal((await write(c, 'التوصيل')).senderSide, 'system');
  const r = await row(c); assert.deepEqual([r.status, r.assistant, r.sla_first_response_due_at, r.first_responded_at], ['open', 'on', null, null]);
});

test('a note of the store does not take the chat over', async () => {
  const c = await s.chat('a', 'note'); await write(c, 'التوصيل');
  await s.call('POST', '/api/messages', { token: w.t['a-agent'], body: { conversationId: c.conversationId, body: 'ملاحظة', note: true } });
  assert.equal((await row(c)).assistant, 'on');
});

test('outside opening hours it still answers, and the closed text comes only when it hands over', async () => {
  const shut = Array(7).fill(null); const day = new Date(Date.now() + 3 * 864e5).getUTCDay(); shut[day] = ['10:00', '10:30'];
  await s.call('PUT', '/api/hours', { token: w.t['a-owner'], body: { hours: { timeZone: 'UTC', days: shut } } });
  const c = await s.chat('a', 'night'); await write(c, 'التوصيل'); assert.equal((await look(c)).messages.length, 2);
  await write(c, 'موظف', { choice: 'human' }); const all = (await look(c)).messages.map((m) => m.body);
  assert.deepEqual([all.length, /حوّلتك/.test(all[3]), /خارج وقت الدوام/.test(all[4])], [5, true, true]);
  await s.call('PUT', '/api/hours', { token: w.t['a-owner'], body: { hours: null } });
});

test('it is off unless a store switches it on, and only its managers can', async () => {
  const c = await s.chat('b', 'x'); assert.equal((await look(c)).assistant, undefined);
  assert.equal((await write(c, 'التوصيل')).senderSide, 'customer');
  assert.equal((await s.call('PUT', '/api/assistant', { token: w.t['a-agent'], body: { on: false } })).status, 403);
  assert.deepEqual((await s.call('PUT', '/api/assistant', { token: w.t['b-owner'], body: { on: true } })).body, { on: true, deliveryText: null });
  assert.match((await write(await s.chat('b', 'y'), 'كم التوصيل')).body, /حوّلتك/); // no text about delivery: a person answers
  await s.call('PUT', '/api/assistant', { token: w.t['b-owner'], body: { on: false } });
  assert.equal((await write(c, 'التوصيل')).senderSide, 'customer');
});

test('it writes in the customer\'s language, or the store\'s', async () => {
  const c = (await s.host('POST', '/customer-sessions', { tenantRef: 'a', customerRef: 'en', language: 'en' })).body;
  assert.match((await look(c)).assistant.hello, /automatic assistant/); assert.match((await write(c, 'talk to a human please')).body, /A person will answer/);
  await s.host('PUT', '/tenants/a', { name: 'Store a', language: 'ckb' }); assert.match((await look(await s.chat('a', 'ku'))).assistant.hello, /یاریدەدەری خۆکاری/);
  await s.host('PUT', '/tenants/a', { name: 'Store a', language: 'ar' });
  assert.equal((await s.host('PUT', '/tenants/a', { name: 'Store a', language: 'xx' })).body.error, 'INVALID_LANGUAGE');
});

test('chats that ended with the assistant close by themselves and ask for no rating', async () => {
  const c = await s.chat('a', 'idle'); await write(c, 'التوصيل'); const h = await s.chat('a', 'idle2'); await write(h, 'موظف', { choice: 'human' });
  await s.db("UPDATE support.conversations SET last_message_at = now() - interval '13 hours' WHERE id = ANY($1::uuid[])", [[c.conversationId, h.conversationId]]);
  await asSystem(s.pool, closeIdleAssistant);
  assert.deepEqual([(await row(c)).status, (await row(h)).status, (await look(c)).question], ['closed', 'open', null]);
});
