import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { start, world } from './helpers.js';
import { asSystem } from '../src/db.js';
import { mailUnread } from '../src/modules/mail.js';
import { buildMail } from '../src/mail/index.js';

let s, w; const jpeg = Buffer.from('ffd8ffc0000b080010001001011100ffda0008010100003f00d2cf20ffd9', 'hex');
before(async () => { s = await start({ mail: buildMail({ MAIL_SENDER: 'pretend' }), platformUrl: '' }); w = await world(s); });
after(() => s.stop());
const post = (token, path, body) => s.call('POST', path, { token, body });
const say = async (token, conversationId, body) => (await post(token, '/api/messages', { conversationId, body })).body.messageId;
const write = (c, body) => s.call('POST', '/api/widget/messages', { widget: c.token, body: { body } });
const look = async (c) => (await s.call('GET', '/api/widget/messages', { widget: c.token })).body;
const rowOf = async (sql, p) => (await s.db(sql, p)).rows[0];

test('a blocked customer can read and not write, in this store alone, until a manager allows them again', async () => {
  const c = await s.chat('a', 'rude'); await write(c, 'x'); const other = await s.chat('b', 'rude');
  assert.equal((await post(w.t['a-viewer'], `/api/conversations/${c.conversationId}/block`, {})).status, 403);
  assert.equal((await post(w.t['b-owner'], `/api/conversations/${c.conversationId}/block`, {})).status, 404);
  assert.equal((await post(w.t['a-agent'], `/api/conversations/${c.conversationId}/block`, { reason: 'كلام مسيء' })).body.blocked, true);
  assert.deepEqual([(await write(c, 'y')).body.error, (await look(c)).blocked, (await look(c)).messages.length], ['BLOCKED', true, 1]);
  assert.equal((await write(await s.chat('a', 'rude', 'another order'), 'y')).body.error, 'BLOCKED'); // a new chat does not get around it
  assert.equal((await write(other, 'y')).status, 200);
  const item = (await s.call('GET', `/api/conversations?id=${c.conversationId}`, { token: w.t['a-agent'] })).body.conversations[0]; assert.equal(item.blocked, true);
  assert.deepEqual((await s.call('GET', '/api/blocked', { token: w.t['a-agent'] })).body.blocked.map((b) => [b.customerRef, b.reason]), [['rude', 'كلام مسيء']]);
  assert.deepEqual((await s.call('GET', '/api/blocked', { token: w.t['b-owner'] })).body.blocked, []);
  assert.equal((await post(w.t['a-agent'], '/api/blocked/remove', { customerRef: 'rude' })).status, 403);
  await post(w.t['a-owner'], '/api/blocked/remove', { customerRef: 'rude' }); assert.equal((await write(c, 'y')).status, 200);
});

test('a report shows the platform one message, and taking it down hides it from everyone', async () => {
  const c = await s.chat('a', 'reporter'); await write(c, 'سؤال خاص لا يخص البلاغ'); const bad = await say(w.t['a-agent'], c.conversationId, 'كلام جارح'); const own = (await write(c, 'لماذا؟')).body.messageId;
  const report = (id, body = { reason: 'abuse', note: 'شتمني' }) => s.call('POST', `/api/widget/messages/${id}/report`, { widget: c.token, body });
  assert.equal((await report(own)).status, 404); assert.equal((await report(bad, { reason: 'zzz' })).status, 400);
  assert.equal((await report(bad)).body.reported, true); assert.equal((await report(bad)).body.reported, true); // the second one is the same report
  assert.equal((await look(c)).messages.find((m) => m.id === bad).reported, true);
  const staffSees = (await s.call('GET', `/api/conversations/${c.conversationId}/messages`, { token: w.t['a-owner'] })).body.messages.find((m) => m.id === bad); assert.equal(staffSees.reported, undefined);
  for (const who of ['a-owner', 'helper']) assert.equal((await s.call('GET', '/api/reports', { token: w.t[who] })).status, 403);
  const { reports } = (await s.call('GET', '/api/reports', { token: w.t.boss })).body; assert.equal(reports.length, 1);
  assert.deepEqual([reports[0].body, reports[0].store, reports[0].about.name, reports[0].reporter.side, reports[0].note], ['كلام جارح', 'Store a', 'a-agent', 'customer', 'شتمني']);
  assert.ok(!JSON.stringify(reports).includes('سؤال خاص')); assert.equal((await s.call('GET', `/api/conversations/${c.conversationId}/messages`, { token: w.t.boss })).status, 404);
  assert.equal((await post(w.t.helper, `/api/reports/${reports[0].id}`, { decision: 'remove' })).status, 403);
  assert.equal((await post(w.t.boss, `/api/reports/${reports[0].id}`, { decision: 'remove' })).body.status, 'removed');
  assert.equal((await post(w.t.boss, `/api/reports/${reports[0].id}`, { decision: 'keep' })).body.error, 'ALREADY_DECIDED');
  const gone = (await look(c)).messages.find((m) => m.id === bad); assert.deepEqual([gone.body, gone.removed], ['', true]);
  assert.equal((await s.call('GET', '/api/reports?view=done', { token: w.t.boss })).body.reports[0].body, 'كلام جارح'); // the record of the decision keeps it
});

test('a store reports a customer\'s picture, and the picture goes with the message', async () => {
  const c = await s.chat('a', 'pic'); const { pictureId } = (await s.upload('/api/widget/pictures', jpeg, { 'x-widget-token': c.token })).body;
  const sent = (await s.call('POST', '/api/widget/messages', { widget: c.token, body: { pictureId } })).body.messageId; assert.ok(sent);
  assert.equal((await post(w.t['a-viewer'], `/api/messages/${sent}/report`, { reason: 'other' })).status, 403);
  assert.equal((await post(w.t['b-owner'], `/api/messages/${sent}/report`, { reason: 'other' })).status, 404);
  assert.equal((await post(w.t['a-agent'], `/api/messages/${sent}/report`, { reason: 'other' })).status, 200);
  const [r] = (await s.call('GET', '/api/reports', { token: w.t.boss })).body.reports; assert.equal(r.hasPicture, true);
  assert.equal((await s.picture(`/api/reports/${r.id}/picture`, { authorization: `Bearer ${w.t.boss}` })).status, 200);
  assert.equal((await s.picture(`/api/reports/${r.id}/picture`, { authorization: `Bearer ${w.t['a-owner']}` })).status, 403);
  await post(w.t.boss, `/api/reports/${r.id}`, { decision: 'remove' });
  assert.equal((await s.picture(`/api/widget/pictures/${pictureId}`, { 'x-widget-token': c.token })).status, 404);
  assert.equal((await rowOf('SELECT count(*)::int AS n FROM support.pictures')).n, 0);
  const item = (await s.call('GET', `/api/conversations?id=${c.conversationId}`, { token: w.t['a-agent'] })).body.conversations[0]; assert.deepEqual([item.lastMessage, item.unread], [null, 0]);
});

test('a report that is kept leaves the message where it was', async () => {
  const c = await s.chat('a', 'kept'); const id = await say(w.t['a-agent'], c.conversationId, 'لا بأس');
  await s.call('POST', `/api/widget/messages/${id}/report`, { widget: c.token, body: { reason: 'spam' } });
  const [r] = (await s.call('GET', '/api/reports', { token: w.t.boss })).body.reports; await post(w.t.boss, `/api/reports/${r.id}`, { decision: 'keep' });
  assert.equal((await look(c)).messages[0].body, 'لا بأس');
});

test('an announcement reaches the stores it is for, once, and counts the first reading of each', async () => {
  await s.host('PUT', '/tenants/a', { name: 'Store a', segments: ['مدينة أولى', 'كبيرة'] }); await s.host('PUT', '/tenants/b', { name: 'Store b', segments: ['مدينة ثانية'] });
  assert.deepEqual((await s.call('GET', '/api/announcements/segments', { token: w.t.boss })).body.segments.map((x) => x.stores), [1, 1, 1]);
  const send = (token, body, key = crypto.randomUUID()) => s.call('POST', '/api/announcements', { token, body, headers: { 'idempotency-key': key } });
  assert.equal((await send(w.t['a-owner'], { title: 't', body: 'b' })).status, 403); assert.equal((await send(w.t.helper, { title: 't', body: 'b' })).status, 403);
  assert.equal((await send(w.t.boss, { title: 't', body: 'b', segments: ['لا أحد'] })).body.error, 'NO_STORES');
  const key = crypto.randomUUID(); const all = (await send(w.t.boss, { title: 'صيانة', body: 'الليلة' }, key)).body; assert.equal(all.stores, 2); assert.equal((await send(w.t.boss, { title: 'صيانة', body: 'الليلة' }, key)).body.id, all.id);
  assert.equal((await send(w.t.boss, { title: 'للكبار', body: 'خبر', segments: ['كبيرة'] })).body.stores, 1);
  const inA = (await s.call('GET', '/api/announcements', { token: w.t['a-agent'] })).body; const inB = (await s.call('GET', '/api/announcements', { token: w.t['b-owner'] })).body;
  assert.deepEqual([inA.announcements.map((x) => x.title), inA.unread, inB.announcements.length], [['للكبار', 'صيانة'], 2, 1]);
  assert.equal(inA.announcements[0].sent, undefined); // a store does not see who else was told
  const secret = (await s.call('GET', '/api/announcements', { token: w.t.boss })).body.announcements.find((x) => x.title === 'للكبار').id;
  assert.equal((await post(w.t['b-owner'], `/api/announcements/${secret}/read`, {})).status, 404);
  await post(w.t['a-agent'], `/api/announcements/${all.id}/read`, {}); await post(w.t['a-owner'], `/api/announcements/${all.id}/read`, {});
  const mine = (await s.call('GET', '/api/announcements', { token: w.t.boss })).body.announcements.find((x) => x.id === all.id); assert.deepEqual([mine.sent, mine.read], [2, 1]);
  assert.deepEqual((await s.call('GET', `/api/announcements/${all.id}/stores`, { token: w.t.boss })).body.stores.map((x) => [x.name, x.by]), [['Store b', null], ['Store a', 'a-agent']]);
  await post(w.t.boss, `/api/announcements/${all.id}/withdraw`, {}); assert.equal((await s.call('GET', '/api/announcements', { token: w.t['b-owner'] })).body.announcements.length, 0);
});

const later = (id, minutes) => s.db("ALTER TABLE support.messages DISABLE TRIGGER keep_message").then(() => s.db("UPDATE support.messages SET created_at = created_at - $2 * interval '1 minute' WHERE conversation_id = $1", [id, minutes])).then(() => s.db("ALTER TABLE support.messages ENABLE TRIGGER keep_message"));
const mailed = async () => { const from = s.config.mail.box.length; await mailUnread(s.pool, s.config); return s.config.mail.box.slice(from); };
test('a message unread for half an hour is mailed once, without its words', async () => {
  await mailed(); const c = (await s.host('POST', '/customer-sessions', { tenantRef: 'a', customerRef: 'm1', customerName: 'هدى', customerEmail: 'customer@mail.example', pageUrl: 'https://store.example/chat' })).body;
  await say(w.t['a-agent'], c.conversationId, 'كلام لا يخرج من هنا'); await later(c.conversationId, 20); assert.deepEqual(await mailed(), []);
  await later(c.conversationId, 15); const [m, ...rest] = await mailed(); assert.equal(rest.length, 0);
  assert.deepEqual([m.to.email, m.subject, m.text.includes('https://store.example/chat'), JSON.stringify(m).includes('كلام')], ['customer@mail.example', 'رسالة جديدة من Store a', true, false]);
  assert.deepEqual(await mailed(), []);
  await say(w.t['a-agent'], c.conversationId, 'ثانية'); await later(c.conversationId, 40); assert.deepEqual(await mailed(), []); // one an hour for a conversation
  await s.db("UPDATE support.mail_sent SET sent_at = now() - interval '61 minutes'"); assert.equal((await mailed()).length, 1);
  await say(w.t['a-agent'], c.conversationId, 'ثالثة'); await later(c.conversationId, 40); await s.db("UPDATE support.mail_sent SET sent_at = now() - interval '61 minutes'");
  await s.call('POST', '/api/widget/read', { widget: c.token, body: { seq: 99 } }); assert.deepEqual(await mailed(), []);
});

test('a customer waiting is mailed to the person responsible, or the managers, unless someone read it or it is switched off', async () => {
  for (const [ref, role] of [['a-owner', 'owner'], ['a-admin', 'admin'], ['a-agent', 'agent']]) await s.host('PUT', `/tenants/a/members/${ref}`, { name: ref, role, email: `${ref}@mail.example` });
  const c = await s.chat('a', 'm2'); await write(c, 'أين طلبي'); await later(c.conversationId, 35);
  assert.deepEqual((await mailed()).map((m) => m.to.email).sort(), ['a-admin@mail.example', 'a-owner@mail.example']);
  const d = await s.chat('a', 'm3'); await write(d, 'x'); await s.call('PATCH', `/api/conversations/${d.conversationId}`, { token: w.t['a-owner'], body: { assignedTo: w.id['a-agent'] } }); await later(d.conversationId, 35);
  assert.equal((await s.call('PATCH', '/api/me', { token: w.t['a-agent'], body: { mail: false } })).body.mail, false); assert.deepEqual(await mailed(), []);
  await s.call('PATCH', '/api/me', { token: w.t['a-agent'], body: { mail: true, language: 'en' } }); const [m] = await mailed(); assert.match(m.subject, /^New message from Customer$/);
  const e = await s.chat('a', 'm4'); await write(e, 'x'); await later(e.conversationId, 35); await s.call('POST', `/api/conversations/${e.conversationId}/read`, { token: w.t['a-agent2'], body: { seq: 1 } }); assert.deepEqual(await mailed(), []); // a colleague read it
  assert.equal((await s.host('PUT', '/tenants/a/members/a-owner', { name: 'a-owner', role: 'owner', email: 'not an address' })).body.error, 'INVALID_EMAIL');
});

test('the platform and a store, and colleagues, are mailed about each other', async () => {
  await s.host('PUT', '/tenants/hq/members/boss', { name: 'boss', role: 'owner', email: 'boss@mail.example' });
  const { conversationId } = (await post(w.t['a-owner'], '/api/conversations', { kind: 'support', topic: 'operations', title: 't' })).body; await say(w.t['a-owner'], conversationId, 'سؤال'); await later(conversationId, 35);
  assert.deepEqual((await mailed()).map((m) => [m.to.email, m.subject]), [['boss@mail.example', 'رسالة جديدة من Store a']]);
  await say(w.t.boss, conversationId, 'جواب'); await later(conversationId, 35); assert.deepEqual((await mailed()).map((m) => m.to.email).sort(), ['a-admin@mail.example', 'a-owner@mail.example']);
  const room = (await post(w.t['a-owner'], '/api/conversations', { kind: 'team', participantIds: [w.id['a-admin'], w.id['a-agent2']] })).body.conversationId; await say(w.t['a-owner'], room, 'اجتماع'); await later(room, 35);
  assert.deepEqual((await mailed()).map((m) => m.to.email), ['a-admin@mail.example']); // the third has no address
});

test('a sender that fails is tried again an hour later, and nothing is sent while the assistant answers or the customer is blocked', async () => {
  const c = (await s.host('POST', '/customer-sessions', { tenantRef: 'a', customerRef: 'm5', customerEmail: 'x@fails.example' })).body; await say(w.t['a-agent'], c.conversationId, 'x'); await later(c.conversationId, 35);
  await mailed(); assert.equal((await rowOf("SELECT result, up_to_seq FROM support.mail_sent WHERE conversation_id = $1", [c.conversationId])).result, 'failed');
  await s.host('POST', '/customer-sessions', { tenantRef: 'a', customerRef: 'm5', customerEmail: 'ok@mail.example' }); assert.deepEqual(await mailed(), []);
  await s.db("UPDATE support.mail_sent SET sent_at = now() - interval '61 minutes'"); assert.deepEqual((await mailed()).map((m) => m.to.email), ['ok@mail.example']);
  await say(w.t['a-agent'], c.conversationId, 'y'); await later(c.conversationId, 35); await post(w.t['a-agent'], `/api/conversations/${c.conversationId}/block`, {}); await s.db("UPDATE support.mail_sent SET sent_at = now() - interval '61 minutes'"); assert.deepEqual(await mailed(), []);
  await s.host('PUT', '/tenants/a', { name: 'Store a', assistant: { on: true } }); const h = await s.chat('a', 'm6'); await write(h, 'خشبشي'); await later(h.conversationId, 35); assert.deepEqual(await mailed(), []);
  await s.host('PUT', '/tenants/a', { name: 'Store a', assistant: { on: false } });
});

test('mail through the host platform is an event with no address, and a sender must be named rightly', async () => {
  const c = await s.chat('b', 'm7'); await say(w.t['b-owner'], c.conversationId, 'سر'); await later(c.conversationId, 35);
  await mailUnread(s.pool, { ...s.config, mail: buildMail({ MAIL_SENDER: 'host', WEBHOOK_URL: 'https://x.example' }) });
  const e = (await s.db("SELECT payload FROM support.outbox WHERE event_type = 'mail.due' AND payload->>'conversationId' = $1", [c.conversationId])).rows; assert.equal(e.length, 1);
  assert.deepEqual([e[0].payload.to, JSON.stringify(e[0].payload).includes('سر')], [{ ref: 'm7', side: 'customer' }, false]);
  assert.throws(() => buildMail({ MAIL_SENDER: 'x' })); assert.throws(() => buildMail({ MAIL_SENDER: 'pretend', NODE_ENV: 'production' })); assert.throws(() => buildMail({ MAIL_SENDER: 'host' })); assert.equal(buildMail({}), null);
});

test('a customer who deleted their account is forgotten, and only the counts stay', async () => {
  const c = (await s.host('POST', '/customer-sessions', { tenantRef: 'a', customerRef: 'leaves', customerName: 'اسم يختفي', customerEmail: 'gone@mail.example', contextRef: 'o1' })).body; const inB = await s.chat('b', 'leaves'); await write(inB, 'في متجر آخر');
  await s.host('PUT', '/tenants/a/contacts/leaves', { name: 'اسم يختفي', accounts: { whatsapp: '99955500011' }, contextRef: 'o1', facts: { order_number: '1' } });
  await write(c, 'نص يختفي'); const { pictureId } = (await s.upload('/api/widget/pictures', jpeg, { 'x-widget-token': c.token })).body; await s.call('POST', '/api/widget/messages', { widget: c.token, body: { pictureId } });
  await say(w.t['a-agent'], c.conversationId, 'جواب'); await s.call('PATCH', `/api/conversations/${c.conversationId}`, { token: w.t['a-agent'], body: { status: 'closed' } });
  await s.call('POST', '/api/widget/rating', { widget: c.token, body: { about: 'store', score: 1, comment: 'تعليق يختفي' } });
  const t = await rowOf("SELECT id FROM support.tickets WHERE conversation_id = $1 OR rating_id IN (SELECT id FROM support.ratings WHERE conversation_id = $1)", [c.conversationId]); await post(w.t['a-owner'], `/api/tickets/${t.id}/notes`, { text: 'ملاحظة تختفي' });
  await s.host('POST', '/tenants/a/rating-links', { customerRef: 'leaves', customerName: 'اسم يختفي', contextRef: 'o2' }); await post(w.t['a-agent'], `/api/conversations/${c.conversationId}/block`, {});
  const before = (await rowOf('SELECT count(*)::int AS n, avg(score) AS a FROM support.ratings'));
  assert.equal((await s.call('DELETE', '/api/integration/tenants/a/customers/leaves', { token: w.t['a-owner'] })).status, 401);
  assert.deepEqual((await s.host('DELETE', '/tenants/a/customers/leaves')).body, { forgotten: true, conversations: 1, cards: 1 });
  const tables = (await s.db("SELECT table_name FROM information_schema.tables WHERE table_schema = 'support' AND table_type = 'BASE TABLE'")).rows.map((r) => r.table_name);
  for (const table of tables) { const text = JSON.stringify((await s.db(`SELECT * FROM support.${table}`)).rows); for (const word of ['يختفي', 'تختفي', 'gone@', '99955500011']) assert.ok(!text.includes(word), `${word} is still in ${table}`); }
  assert.deepEqual(await rowOf('SELECT count(*)::int AS n, avg(score) AS a FROM support.ratings'), before); assert.ok(await rowOf('SELECT 1 FROM support.tickets WHERE id = $1', [t.id]));
  assert.equal((await s.call('GET', '/api/widget/messages', { widget: c.token })).status, 404); assert.equal((await look(inB)).messages.length, 1);
  assert.equal((await s.host('DELETE', '/customers/leaves')).body.conversations, 1); assert.equal((await s.host('DELETE', '/customers/leaves')).body.conversations, 0);
});

test('the database itself refuses what the handlers never ask', async () => {
  const c = await s.chat('a', 'rls'); await write(c, 'x'); const { withIdentity } = await import('../src/db.js'); const member = { side: 'member', tenantId: w.tenants.a, userId: w.id['a-owner'], role: 'owner' };
  const tries = [['UPDATE support.messages SET body = \'\', removed_at = now() RETURNING 1', []], ['DELETE FROM support.conversations RETURNING 1', []], ['DELETE FROM support.ticket_steps RETURNING 1', []]];
  for (const [sql, p] of tries) assert.equal((await withIdentity(s.pool, member, (q) => q.query(sql, p))).rows.length, 0, sql);
  await assert.rejects(withIdentity(s.pool, member, (q) => q.query("INSERT INTO support.announcements (tenant_id, title, body, made_by, idempotency_key) VALUES ($1,'x','x','x','x')", [w.tenants.a])), /row-level security/);
  assert.equal((await withIdentity(s.pool, { ...member, tenantId: w.tenants.b }, (q) => q.query('SELECT 1 FROM support.blocked_customers'))).rows.length, 0);
  assert.equal(s.errors.length, 0); await asSystem(s.pool, (q) => q.query('SELECT 1'));
});
