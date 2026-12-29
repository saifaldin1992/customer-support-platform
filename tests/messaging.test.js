import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { start, world } from './helpers.js';

let s, w;
before(async () => { s = await start(); w = await world(s); });
after(() => s.stop());
const say = (token, conversationId, body, extra = {}) => s.call('POST', '/api/messages', { token, body: { conversationId, body, ...extra } });
const read = async (token, id, q = '') => s.call('GET', `/api/conversations/${id}/messages${q}`, { token });
const inbox = async (token, q = '') => (await s.call('GET', `/api/conversations${q}`, { token })).body.conversations;

test('customer and store talk both ways, and the customer sees the store name, not the person', async () => {
  const c = await s.chat('a', 'cust-1', 'order-1');
  assert.equal((await s.call('POST', '/api/widget/messages', { widget: c.token, body: { body: 'وين طلبي؟' } })).body.sequenceNumber, 1);
  const item = (await inbox(w.t['a-agent'])).find((x) => x.id === c.conversationId);
  assert.deepEqual([item.unread, item.contextRef, item.lastMessage.body], [1, 'order-1', 'وين طلبي؟']);
  assert.equal((await say(w.t['a-agent'], c.conversationId, 'بالطريق')).body.sequenceNumber, 2);
  const seen = (await s.call('GET', '/api/widget/messages?after=1', { widget: c.token })).body.messages;
  assert.deepEqual([seen.length, seen[0].body, seen[0].senderName, seen[0].mine], [1, 'بالطريق', 'Store a', false]);
  await s.call('POST', `/api/conversations/${c.conversationId}/read`, { token: w.t['a-agent'], body: { seq: 2 } });
  assert.equal((await inbox(w.t['a-agent'])).find((x) => x.id === c.conversationId).unread, 0);
});

test('the same customer and order reuse one conversation; another order opens another', async () => {
  const [x, y, z] = [await s.chat('a', 'cust-2', 'o1'), await s.chat('a', 'cust-2', 'o1'), await s.chat('a', 'cust-2', 'o2')];
  assert.equal(x.conversationId, y.conversationId); assert.notEqual(x.conversationId, z.conversationId);
  const race = await Promise.all(Array.from({ length: 8 }, () => s.chat('a', 'cust-race', 'o')));
  assert.equal(new Set(race.map((r) => r.conversationId)).size, 1);
});

test('internal notes never reach the customer', async () => {
  const c = await s.chat('a', 'cust-3');
  await say(w.t['a-agent'], c.conversationId, 'زبون مهم', { note: true });
  assert.deepEqual((await s.call('GET', '/api/widget/messages', { widget: c.token })).body.messages, []);
  assert.equal((await read(w.t['a-admin'], c.conversationId)).body.messages[0].note, true);
  const sneaky = await s.call('POST', '/api/widget/messages', { widget: c.token, body: { body: 'x', note: true, senderSide: 'store' } });
  assert.equal(sneaky.status, 200);
  const last = (await read(w.t['a-admin'], c.conversationId)).body.messages.at(-1);
  assert.deepEqual([last.senderSide, last.note], ['customer', false]);
});

test('stores are sealed from each other', async () => {
  const c = await s.chat('a', 'cust-4');
  await say(w.t['a-agent'], c.conversationId, 'hi');
  assert.equal((await read(w.t['b-owner'], c.conversationId)).status, 404);
  assert.equal((await say(w.t['b-owner'], c.conversationId, 'x')).status, 404);
  assert.equal((await s.call('PATCH', `/api/conversations/${c.conversationId}`, { token: w.t['b-owner'], body: { status: 'closed' } })).status, 404);
  assert.equal((await s.call('POST', '/api/tickets', { token: w.t['b-owner'], body: { title: 't', conversationIds: [c.conversationId] } })).status, 403);
  assert.deepEqual((await inbox(w.t['b-owner'])), []);
});

test('platform staff read a customer chat only after the store escalates it', async () => {
  const c = await s.chat('a', 'cust-5');
  await s.call('POST', '/api/widget/messages', { widget: c.token, body: { body: 'مشكلة' } });
  await say(w.t['a-agent'], c.conversationId, 'ملاحظة داخلية', { note: true });
  assert.equal((await read(w.t.boss, c.conversationId)).status, 404);
  assert.equal((await s.call('PATCH', `/api/conversations/${c.conversationId}`, { token: w.t['a-agent'], body: { escalated: true } })).status, 200);
  const seen = (await read(w.t.helper, c.conversationId)).body.messages;
  assert.deepEqual(seen.map((m) => m.body), ['مشكلة'], 'the store note stays with the store');
  await say(w.t.helper, c.conversationId, 'نتابعها');
  assert.equal((await s.call('GET', '/api/widget/messages', { widget: c.token })).body.messages.at(-1).body, 'نتابعها');
  assert.equal((await s.call('PATCH', `/api/conversations/${c.conversationId}`, { token: w.t['a-agent'], body: { escalated: false } })).status, 403);
  assert.equal((await s.call('PATCH', `/api/conversations/${c.conversationId}`, { token: w.t['a-owner'], body: { escalated: false } })).status, 200);
  assert.equal((await read(w.t.helper, c.conversationId)).status, 404);
});

test('platform and store: money matters stay with the owner, staff join operations when a manager adds them', async () => {
  const openAs = (who, body) => s.call('POST', '/api/conversations', { token: w.t[who], body: { kind: 'support', ...body } });
  const account = (await openAs('boss', { topic: 'account', tenantId: w.tenants.a, title: 'الاشتراك' })).body.conversationId;
  assert.equal((await say(w.t.boss, account, 'فاتورتك جاهزة')).status, 200);
  assert.equal((await read(w.t['a-owner'], account)).body.messages[0].body, 'فاتورتك جاهزة');
  for (const who of ['a-admin', 'a-agent', 'b-owner', 'helper']) assert.equal((await read(w.t[who], account)).status, 404, who);
  assert.equal((await openAs('a-agent', { topic: 'account' })).status, 403);
  assert.equal((await openAs('helper', { topic: 'account', tenantId: w.tenants.a })).status, 403);
  const ops = (await openAs('a-admin', { topic: 'operations' })).body.conversationId;
  assert.equal((await read(w.t['a-agent'], ops)).status, 404);
  assert.equal((await s.call('PUT', `/api/conversations/${ops}/participants/${w.id['a-agent']}`, { token: w.t['a-owner'] })).status, 200);
  assert.equal((await say(w.t['a-agent'], ops, 'الشاشة لا تفتح')).status, 200);
  assert.equal((await read(w.t.helper, ops)).body.messages[0].senderName, 'a-agent');
  await say(w.t.helper, ops, 'للمنصة فقط', { note: true });
  assert.equal((await read(w.t['a-owner'], ops)).body.messages.length, 1);
  assert.equal((await inbox(w.t.helper, '?kind=support')).find((x) => x.id === ops).store, 'Store a');
});

test('team rooms and direct lines belong to the people in them', async () => {
  const room = (who, body) => s.call('POST', '/api/conversations', { token: w.t[who], body: { kind: 'team', ...body } });
  const id = (await room('a-owner', { title: 'التجهيز', participantIds: [w.id['a-agent']] })).body.conversationId;
  await say(w.t['a-owner'], id, 'صباح الخير');
  assert.equal((await read(w.t['a-agent'], id)).status, 200);
  assert.equal((await read(w.t['a-agent2'], id)).status, 404);
  assert.equal((await read(w.t.boss, id)).status, 404);
  assert.equal((await room('a-owner', { title: 'x', participantIds: [w.id['b-owner']] })).status, 400, 'nobody from another store');
  const [d1, d2] = [await room('a-agent', { participantIds: [w.id['a-agent2']] }), await room('a-agent2', { participantIds: [w.id['a-agent']] })];
  assert.equal(d1.body.conversationId, d2.body.conversationId);
  assert.equal((await read(w.t['a-owner'], d1.body.conversationId)).status, 404, 'the owner is not in a direct line of two others');
  assert.equal((await s.call('PUT', `/api/conversations/${d1.body.conversationId}/participants/${w.id['a-viewer']}`, { token: w.t['a-agent'] })).status, 403);
});

test('a retry is one message, and thirty at once get numbers 1 to 30', async () => {
  const c = await s.chat('a', 'cust-6');
  const headers = { 'idempotency-key': 'same' };
  const send = () => s.call('POST', '/api/widget/messages', { widget: c.token, headers, body: { body: 'مرة' } });
  const [r1, r2] = await Promise.all([send(), send()]);
  assert.equal(r1.body.messageId, r2.body.messageId); assert.equal(Number(r1.body.deduped) + Number(r2.body.deduped), 1);
  assert.equal((await s.call('POST', '/api/messages', { token: w.t['a-agent'], headers, body: { conversationId: c.conversationId, body: 'x' } })).status, 409);
  await Promise.all(Array.from({ length: 29 }, (_, i) => say(w.t['a-agent'], c.conversationId, `m${i}`)));
  const all = (await read(w.t['a-agent'], c.conversationId, '?limit=100')).body.messages.map((m) => m.sequenceNumber);
  assert.deepEqual(all, Array.from({ length: 30 }, (_, i) => i + 1));
  assert.deepEqual((await read(w.t['a-agent'], c.conversationId, '?before=11&limit=5')).body.messages.map((m) => m.sequenceNumber), [6, 7, 8, 9, 10]);
});

test('roles: a viewer reads and does not write; an agent does not publish; assignment stays inside the store', async () => {
  const c = await s.chat('a', 'cust-7');
  assert.equal((await say(w.t['a-viewer'], c.conversationId, 'x')).status, 403);
  assert.equal((await read(w.t['a-viewer'], c.conversationId)).status, 200);
  const patch = (body) => s.call('PATCH', `/api/conversations/${c.conversationId}`, { token: w.t['a-admin'], body });
  assert.equal((await patch({ assignedTo: w.id['a-agent'] })).body.assignedTo, w.id['a-agent']);
  assert.equal((await patch({ assignedTo: w.id['b-owner'] })).status, 400);
  assert.equal((await inbox(w.t['a-agent'], '?assigned=me')).length, 1);
  const art = (await s.call('POST', '/api/knowledge', { token: w.t['a-agent'], body: { title: 'الإرجاع', body: 'خلال 3 أيام' } })).body.articleId;
  const seenByCustomer = async () => (await s.call('GET', '/api/widget/knowledge', { widget: c.token })).body.articles.length;
  assert.equal(await seenByCustomer(), 0);
  assert.equal((await s.call('PATCH', `/api/knowledge/${art}`, { token: w.t['a-agent'], body: { status: 'published' } })).status, 403);
  assert.equal((await s.call('PATCH', `/api/knowledge/${art}`, { token: w.t['a-admin'], body: { status: 'published' } })).status, 200);
  assert.equal(await seenByCustomer(), 1);
});

test('tickets: create, move, reject an unknown status', async () => {
  const c = await s.chat('a', 'cust-8');
  const id = (await s.call('POST', '/api/tickets', { token: w.t['a-agent'], body: { title: 'استبدال', conversationIds: [c.conversationId] } })).body.ticketId;
  assert.equal((await s.call('PATCH', `/api/tickets/${id}`, { token: w.t['a-agent'], body: { status: 'resolved' } })).body.error, 'RESULT_NEEDED');
  assert.equal((await s.call('PATCH', `/api/tickets/${id}`, { token: w.t['a-agent'], body: { status: 'resolved', result: 'استبدلناها' } })).status, 200);
  assert.equal((await s.call('PATCH', `/api/tickets/${id}`, { token: w.t['a-agent'], body: { status: 'nope' } })).status, 400);
  assert.equal((await s.call('GET', '/api/tickets?status=resolved', { token: w.t['b-owner'] })).body.tickets.length, 0);
});

test('a suspended store loses its customers\' chats and keeps its line to the platform', async () => {
  await s.host('PUT', '/tenants/c', { name: 'Store c' }); await s.host('PUT', '/tenants/c/members/c-owner', { name: 'c', role: 'owner' });
  const token = await s.login('c', 'c-owner'); const c = await s.chat('c', 'cust-9');
  await s.host('PUT', '/tenants/c', { name: 'Store c', status: 'suspended' });
  assert.equal((await s.call('POST', '/api/widget/messages', { widget: c.token, body: { body: 'x' } })).status, 403);
  assert.equal((await read(token, c.conversationId)).status, 404);
  const line = (await s.call('POST', '/api/conversations', { token, body: { kind: 'support', topic: 'account' } })).body.conversationId;
  assert.equal((await say(token, line, 'لماذا توقف متجري؟')).status, 200);
  assert.equal((await s.call('POST', '/api/conversations', { token, body: { kind: 'team', title: 'x', participantIds: [crypto.randomUUID()] } })).status, 403);
});

test('a closed chat reopens when the customer writes again', async () => {
  const c = await s.chat('a', 'cust-10');
  await s.call('POST', '/api/widget/messages', { widget: c.token, body: { body: '1' } });
  await s.call('PATCH', `/api/conversations/${c.conversationId}`, { token: w.t['a-agent'], body: { status: 'closed' } });
  await s.call('POST', '/api/widget/messages', { widget: c.token, body: { body: '2' } });
  assert.equal((await read(w.t['a-agent'], c.conversationId)).body.status, 'open');
});

test('inbox pages do not lose or repeat a conversation, and search finds an order', async () => {
  const seen = []; let cursor = '';
  do { const r = (await s.call('GET', `/api/conversations?limit=3${cursor && `&cursor=${cursor}`}`, { token: w.t['a-agent'] })).body; seen.push(...r.conversations.map((x) => x.id)); cursor = r.nextCursor; } while (cursor);
  assert.equal(new Set(seen).size, seen.length); assert.equal(seen.length, (await inbox(w.t['a-agent'], '?limit=50')).length);
  assert.deepEqual((await inbox(w.t['a-agent'], '?q=order-1')).map((x) => x.contextRef), ['order-1']);
  assert.deepEqual(await inbox(w.t['a-agent'], '?q=%25'), []);
});

test('no request in this file ended in an unexpected error', () => assert.deepEqual(s.errors, []));
