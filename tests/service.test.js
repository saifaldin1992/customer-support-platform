import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, world } from './helpers.js';
import { withIdentity, asSystem } from '../src/db.js';
import { openMinutes } from '../src/modules/hours.js';
import { markLateComplaints } from '../src/modules/tickets.js';
import { createAutomatic } from '../src/modules/automatic.js';
import { sendNotifications } from '../src/modules/notifications.js';
import { buildProviders } from '../src/providers/index.js';
import { newPushKeys } from '../src/push.js';
import { loadConfig } from '../src/config.js';

let s, w; const push = { ...newPushKeys(), subject: 'mailto:ops@service.example' };
before(async () => { s = await start({ push, providers: buildProviders({ PRETEND_PROVIDER: 'true' }) }); w = await world(s); });
after(() => s.stop());
const as = (who, method, path, body) => s.call(method, `/api${path}`, { token: w.t[who], body });
const say = (who, conversationId, body = 'تفضل') => as(who, 'POST', '/messages', { conversationId, body });
const close = (who, id) => as(who, 'PATCH', `/conversations/${id}`, { status: 'closed' });
const write = (chat, body = 'سؤال') => s.call('POST', '/api/widget/messages', { widget: chat.token, body: { body } });
const link = (url, body) => s.call(body ? 'POST' : 'GET', '/api/rate', { headers: { 'x-rating-code': url.split('#')[1] }, body });
const talk = async (ref, order = 'order-77', store = 'a') => { const c = await s.chat(store, ref, order); await write(c); return c; };
const count = async (sql, p) => Number((await s.db(sql, p)).rows[0].count);

test('a rating link opens without signing in, works once, and shows nothing about the order or the customer', async () => {
  const c = await talk('link-1'); const made = (await as('a-agent', 'POST', `/conversations/${c.conversationId}/rating-link`)).body;
  assert.match(made.url, /^https:\/\/service\.example\/rate#[a-z2-9]{24}$/);
  assert.equal((await as('a-agent', 'POST', `/conversations/${c.conversationId}/rating-link`)).body.url, made.url, 'asking again gives the same link');
  const before = await link(made.url); assert.deepEqual(before.body, { name: 'Store a', about: 'store', color: null, logo: null, state: 'open', score: null, reply: null, language: 'ar' });
  for (const body of [{}, { score: 0 }, { score: '5' }, { score: 5, comment: 'x'.repeat(501) }]) assert.equal((await link(made.url, body)).status, 400);
  const both = await Promise.all([link(made.url, { score: 4, comment: 'ممتاز، رقمي 1' }), link(made.url, { score: 1 })]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409], 'two at once are one rating');
  const shown = JSON.stringify((await link(made.url)).body); for (const secret of ['Customer', 'order-77', 'link-1', 'رقمي']) assert.ok(!shown.includes(secret), secret);
  assert.equal((await as('a-agent', 'POST', `/conversations/${c.conversationId}/rating-link`)).body.rated, true, 'one order is rated once');
  for (const bad of ['', 'abc', 'a'.repeat(24), "'; drop"]) assert.equal((await link(`#${bad}`)).status, 404);
});
test('a link ends after its time, and with the store', async () => {
  const { url } = (await as('a-agent', 'POST', '/rating-links', { contextRef: 'order-x' })).body; const code = url.split('#')[1];
  await s.db("UPDATE support.rating_links SET expires_at = now() - interval '1 second' WHERE code = $1", [code]);
  assert.equal((await link(url)).body.state, 'ended'); assert.equal((await link(url, { score: 5 })).status, 410);
  const other = (await as('a-agent', 'POST', '/rating-links', {})).body.url; await s.host('PUT', '/tenants/a', { name: 'Store a', status: 'suspended' });
  assert.equal((await link(other, { score: 5 })).status, 410); await s.host('PUT', '/tenants/a', { name: 'Store a', status: 'active' });
  assert.equal((await as('a-viewer', 'POST', '/rating-links', {})).status, 403);
});
test('the platform asks for a link by its own ids, and reads a store\'s average for its page', async () => {
  const made = (await s.host('POST', '/tenants/b/rating-links', { customerRef: 'z9', customerName: 'سارة', contextRef: 'o9' })).body;
  assert.equal((await s.host('POST', '/tenants/b/rating-links', { customerRef: 'z9', contextRef: 'o9' })).body.url, made.url);
  await link(made.url, { score: 5 }); assert.deepEqual((await s.host('POST', '/tenants/b/rating-links', { customerRef: 'z9', contextRef: 'o9' })).body, { rated: true });
  assert.deepEqual((await s.host('GET', '/tenants/b/rating')).body, { count: 1, average: 5, counts: [0, 0, 0, 0, 1] });
  assert.equal((await s.call('GET', '/api/integration/tenants/b/rating')).status, 401);
});
test("the store's own colour and logo dress the page its customer opens", async () => {
  await s.host('PUT', '/tenants/b', { name: 'Store b', brand: { color: '#0E6B57', logo: 'https://b.example/l.png' } }); await s.host('PUT', '/tenants/b', { name: 'Store b' });
  const { url } = (await as('b-owner', 'POST', '/rating-links', {})).body; const r = (await link(url)).body; assert.deepEqual([r.color, r.logo], ['#0E6B57', 'https://b.example/l.png']);
  for (const brand of [{ color: 'red' }, { logo: 'http://b.example/l.png' }, { logo: 'javascript:alert(1)' }]) assert.equal((await s.host('PUT', '/tenants/b', { name: 'Store b', brand })).status, 400);
});

test('two things are rated and never mix: the store, and what the platform\'s team did', async () => {
  const c = await talk('both-1', 'order-81'); await say('a-agent', c.conversationId); await as('a-agent', 'PATCH', `/conversations/${c.conversationId}`, { escalated: true });
  await say('helper', c.conversationId, 'نساعدك'); await close('a-agent', c.conversationId);
  const seen = async () => (await s.call('GET', '/api/widget/messages', { widget: c.token })).body.question; const rate = (body) => s.call('POST', '/api/widget/rating', { widget: c.token, body });
  assert.deepEqual(await seen(), { about: 'store', name: 'Store a' }); assert.deepEqual((await rate({ about: 'store', score: 5 })).body.next, { about: 'platform', name: 'Platform' });
  assert.equal((await rate({ about: 'platform', score: 3, comment: 'تأخر فريقكم' })).status, 200); assert.equal(await seen(), null);
  const store = (await as('a-owner', 'GET', '/ratings')).body.ratings; assert.ok(!store.some((r) => r.comment === 'تأخر فريقكم'), 'the store does not read what was said about the platform');
  const own = (await as('boss', 'GET', '/ratings')).body.ratings; assert.deepEqual([own[0].score, own[0].rater, own[0].store], [3, 'customer', 'Store a']); assert.ok(own.every((r) => r.score === 3));
  assert.equal((await as('helper', 'GET', '/ratings')).status, 403, 'for the platform\'s owner and managers');
  assert.equal(await withIdentity(s.pool, { side: 'member', tenantId: w.tenants.a, userId: w.id['a-owner'], role: 'owner' }, async (x) => (await x.query('SELECT 1 FROM support.ratings WHERE tenant_id = $1', [w.tenants.hq])).rows.length), 0, 'and the database says so too');
});
test('a merchant rates the platform after their talk is closed, and the platform cannot rate itself', async () => {
  const id = (await as('a-owner', 'POST', '/conversations', { kind: 'support', topic: 'account', title: 'سؤال' })).body.conversationId; await say('a-owner', id, 'متى التحويل؟');
  const asked = async (who) => (await as(who, 'GET', `/conversations/${id}/messages`)).body.question; const rate = (who, body) => as(who, 'POST', `/conversations/${id}/rating`, { about: 'platform', ...body });
  await close('a-owner', id); assert.equal(await asked('a-owner'), null, 'nobody answered');
  await as('a-owner', 'PATCH', `/conversations/${id}`, { status: 'open' }); await say('boss', id, 'غداً'); assert.equal((await rate('a-owner', { score: 5 })).status, 409); await close('boss', id);
  assert.deepEqual(await asked('a-owner'), { about: 'platform', name: 'Platform' }); assert.equal(await asked('boss'), null); assert.equal((await rate('boss', { score: 5 })).status, 403); assert.equal((await rate('b-owner', { score: 5 })).status, 404);
  assert.equal((await rate('a-owner', { score: 2, comment: 'لم أفهم' })).status, 200); assert.equal((await rate('a-owner', { score: 5 })).status, 409);
  const own = (await as('boss', 'GET', '/ratings?filter=weak')).body.ratings[0]; assert.deepEqual([own.rater, own.customerName, own.store, own.ticket.status], ['merchant', 'a-owner', 'Store a', 'open']);
  assert.ok(!(await as('a-owner', 'GET', '/tickets')).body.tickets.some((t) => t.details === 'لم أفهم')); assert.ok(!(await as('helper', 'GET', '/tickets')).body.tickets.some((t) => t.details === 'لم أفهم'));
  // The platform's link in that same talk is about the platform.
  const { url } = (await as('boss', 'POST', `/conversations/${id}/rating-link`)).body; assert.equal((await link(url)).body.about, 'platform'); assert.equal((await as('a-owner', 'POST', `/conversations/${id}/rating-link`)).status, 403);
});
test('a weak rating opens one complaint, tells the managers, and the answer reaches the customer', async () => {
  const c = await talk('weak-1', 'order-90'); await say('a-agent', c.conversationId); await close('a-agent', c.conversationId);
  await s.db('DELETE FROM support.push_jobs'); await s.call('POST', '/api/widget/rating', { widget: c.token, body: { about: 'store', score: 1, comment: 'وصل مكسوراً' } });
  const r = (await as('a-agent', 'GET', '/ratings?filter=weak')).body.ratings[0]; assert.deepEqual([r.score, r.contextRef, r.customerName, r.ticket.status], [1, 'order-90', 'Customer', 'open']);
  const t = (await as('a-agent', 'GET', `/tickets/${r.ticket.id}`)).body; assert.deepEqual([t.source, t.priority, t.details, t.conversationId, t.rating.score, t.steps[0].kind], ['rating', 'urgent', 'وصل مكسوراً', c.conversationId, 1, 'opened']);
  assert.equal((await as('a-agent', 'POST', '/tickets', { title: 'x', ratingId: r.id })).body.existing, true);
  assert.equal(await count("SELECT count(*) FROM support.push_jobs WHERE reason = 'ticket' AND ticket_id = $1", [t.id]), 1);
  assert.equal((await as('a-agent', 'POST', `/ratings/${r.id}/reply`, { text: 'نعتذر، نستبدله اليوم' })).body.inChat, true); assert.equal((await as('a-agent', 'POST', `/ratings/${r.id}/reply`, { text: 'نعتذر، نستبدله اليوم' })).status, 200);
  assert.equal((await as('a-agent', 'POST', `/ratings/${r.id}/reply`, { text: 'نص آخر' })).status, 409); assert.equal((await as('b-owner', 'POST', `/ratings/${r.id}/reply`, { text: 'x' })).status, 404); assert.equal((await as('a-viewer', 'POST', `/ratings/${r.id}/reply`, { text: 'x' })).status, 403);
  const got = (await s.call('GET', '/api/widget/messages', { widget: c.token })).body.messages.filter((m) => m.body.startsWith('نعتذر')); assert.equal(got.length, 1);
});
test('nobody can change, add or remove a rating, not even through the database', async () => {
  const who = { side: 'member', tenantId: w.tenants.a, userId: w.id['a-owner'], role: 'owner' }; const run = (sql, ctx = who) => withIdentity(s.pool, ctx, (c) => c.query(sql));
  await assert.rejects(run('UPDATE support.ratings SET score = 5'), { code: '42501' }); await assert.rejects(run("UPDATE support.ratings SET comment = 'رائع'"), { code: '42501' }); await assert.rejects(run('DELETE FROM support.ratings'), { code: '42501' });
  await assert.rejects(run(`INSERT INTO support.ratings (tenant_id, source, score) VALUES ('${w.tenants.a}','link',5)`), { code: '42501' }); await assert.rejects(run('UPDATE support.ratings SET score = 5', { side: 'system' }), { code: '42501' });
});
test("the platform's managers see every store's score, and not whose words they are", async () => {
  const { stores } = (await as('boss', 'GET', '/ratings/stores')).body; assert.ok(stores.find((x) => x.name === 'Store a').count > 0);
  const { ratings } = (await as('boss', 'GET', `/ratings?store=${w.tenants.a}`)).body; assert.ok(ratings.length && ratings.every((r) => !('customerName' in r) && !('contextRef' in r) && !('conversationId' in r)));
  assert.equal((await as('helper', 'GET', '/ratings/stores')).status, 403); assert.equal((await as('a-owner', 'GET', '/ratings/stores')).status, 403); assert.equal((await as('a-owner', 'GET', `/ratings?store=${w.tenants.b}`)).status, 403);
});
test('ratings page by page, and by filter', async () => {
  const all = []; let cursor = ''; do { const r = (await as('a-agent', 'GET', `/ratings?limit=1${cursor && `&cursor=${encodeURIComponent(cursor)}`}`)).body; all.push(...r.ratings.map((x) => x.id)); cursor = r.nextCursor; } while (cursor);
  assert.equal(new Set(all).size, all.length); assert.equal(all.length, (await as('a-agent', 'GET', '/ratings')).body.summary.count);
  assert.ok((await as('a-agent', 'GET', '/ratings?filter=waiting')).body.ratings.every((r) => r.comment && !r.reply)); assert.equal((await as('a-agent', 'GET', '/ratings?filter=x')).status, 400); assert.equal((await as('a-agent', 'GET', '/ratings?cursor=x')).status, 400);
});

test('a complaint has a number, a person, a date and an outcome that is told once', async () => {
  const c = await talk('cmp-1', 'order-95'); const open = (title) => as('a-agent', 'POST', '/tickets', { title, conversationIds: [c.conversationId] });
  const many = await Promise.all([1, 2, 3, 4].map((i) => open(`شكوى ${i}`))); const numbers = many.map((r) => r.body.number).sort((a, b) => a - b); assert.deepEqual(numbers, [0, 1, 2, 3].map((i) => numbers[0] + i), 'numbers run without gaps');
  const id = many[0].body.ticketId; const patch = (who, body) => as(who, 'PATCH', `/tickets/${id}`, body); const read = async () => (await as('a-agent', 'GET', `/tickets/${id}`)).body;
  assert.deepEqual([(await read()).customerName, (await read()).contextRef], ['Customer', 'order-95']);
  assert.equal((await patch('a-viewer', { status: 'waiting' })).status, 403); assert.equal((await patch('b-owner', { status: 'waiting' })).status, 404); assert.equal((await patch('a-agent', { assignedTo: w.id['b-owner'] })).status, 400, 'only someone of the store');
  await patch('a-agent', { status: 'in_progress', assignedTo: w.id['a-agent2'], assignedName: 'a-agent2' }); await as('a-agent', 'POST', `/tickets/${id}/notes`, { text: 'اتصلت بالمندوب' });
  assert.equal((await as('a-agent', 'POST', `/tickets/${id}/tell`, {})).body.error, 'RESULT_NEEDED'); await patch('a-agent', { status: 'resolved', result: 'نعيد لك المبلغ' });
  await as('a-agent', 'POST', `/tickets/${id}/tell`, {}); await as('a-agent', 'POST', `/tickets/${id}/tell`, {}); const t = await read(); assert.ok(t.toldAt && t.resolvedAt);
  assert.equal((await s.call('GET', '/api/widget/messages', { widget: c.token })).body.messages.filter((m) => m.body === 'نعيد لك المبلغ').length, 1);
  assert.deepEqual(t.steps.map((x) => x.kind).reverse(), ['opened', 'status', 'assigned', 'note', 'result', 'status', 'told']);
  assert.ok(!(await as('a-agent', 'GET', '/tickets?view=open')).body.tickets.some((x) => x.id === id)); assert.equal((await as('a-agent', 'GET', `/tickets?q=${t.number}`)).body.tickets[0].id, id);
  await patch('a-agent', { status: 'open', result: 'نتيجة ثانية' }); assert.equal((await read()).toldAt, null, 'a new outcome has not been told yet');
});
test('a complaint past its date is marked once, and its person hears of it', async () => {
  const { ticketId } = (await as('a-owner', 'POST', '/tickets', { title: 'متأخرة', assignedTo: w.id['a-agent'] })).body; await s.db("UPDATE support.tickets SET due_at = now() - interval '1 minute' WHERE id = $1", [ticketId]);
  await s.db('DELETE FROM support.push_jobs'); const mark = () => asSystem(s.pool, (c) => markLateComplaints(c, s.config)); assert.equal(await mark(), 1); assert.equal(await mark(), 0);
  const { tickets, counts } = (await as('a-agent', 'GET', '/tickets?view=open')).body; assert.equal(tickets[0].id, ticketId); assert.equal(tickets[0].late, true); assert.ok(counts.late >= 1);
  for (const who of ['a-owner', 'a-agent']) await s.db("INSERT INTO support.push_devices (tenant_id, user_id, endpoint, p256dh, auth) VALUES ($1,$2,$3,$4,$5)", [w.tenants.a, w.id[who], `https://fcm.googleapis.com/fcm/send/${who}`, newPushKeys().publicKey, 'A'.repeat(22)]);
  const rung = []; await s.db('UPDATE support.push_jobs SET due_at = now()'); await sendNotifications(s.pool, s.config, async (url) => { rung.push(String(url)); return new Response(null, { status: 201 }); }); assert.deepEqual(rung, ['https://fcm.googleapis.com/fcm/send/a-agent']);
});

test('open minutes leave the night out', () => {
  const hours = { time_zone: 'UTC', days: Array(7).fill(['09:00', '17:00']) }; const at = (t) => Date.parse(`2027-01-0${t}:00Z`);
  assert.equal(openMinutes(hours, at('4T10:00'), at('4T10:30')), 30); assert.equal(openMinutes(hours, at('4T16:50'), at('5T09:05')), 15); assert.equal(openMinutes(hours, at('4T20:00'), at('5T08:00')), 0); assert.equal(openMinutes(null, at('4T20:00'), at('5T08:00')), 720);
});
test('the numbers count a first reply, a closing and what came back', async () => {
  await s.host('PUT', '/tenants/n', { name: 'Store n' }); await s.host('PUT', '/tenants/n/members/n-owner', { name: 'كرم', role: 'owner' }); await s.host('PUT', '/tenants/n/members/n-agent', { name: 'علي', role: 'agent' });
  w.t['n-owner'] = await s.login('n', 'n-owner'); w.t['n-agent'] = await s.login('n', 'n-agent');
  const [a, b] = [await talk('n1', 'o1', 'n'), await talk('n2', 'o2', 'n')]; await s.db("UPDATE support.conversation_rounds SET started_at = now() - interval '12 minutes' WHERE conversation_id = $1", [a.conversationId]);
  await say('n-agent', a.conversationId); await say('n-agent', a.conversationId); await close('n-agent', a.conversationId); await write(a, 'عدت'); await say('n-owner', a.conversationId);
  const r = (await as('n-owner', 'GET', '/numbers?days=7')).body; assert.deepEqual([r.now.asked, r.now.answered, r.now.cameBack, r.now.closed, r.now.inTime, r.now.closeMinutes], [3, 2, 1, 1, 1, 12]); assert.deepEqual(r.waiting, { unanswered: 1, late: 0 });
  assert.deepEqual(r.people.map((p) => [p.name, p.answered]).sort(), [['كرم', 1], ['علي', 1]].sort()); assert.deepEqual((await as('n-agent', 'GET', '/numbers')).body.people, [], 'who answered how much is for the managers');
  const all = (await as('boss', 'GET', '/numbers')).body.stores.find((x) => x.name === 'Store n'); assert.equal(all.asked, 3); assert.equal((await as('helper', 'GET', '/numbers')).status, 403); assert.equal((await as('n-owner', 'GET', '/numbers?days=8')).status, 400); void b;
});
test('two people of a store see each other in a chat, and how far the customer has read', async () => {
  const c = await talk('here-1'); await say('a-agent', c.conversationId); const read = async (who) => (await as(who, 'GET', `/conversations/${c.conversationId}/messages`)).body;
  await read('a-agent'); assert.deepEqual((await read('a-agent2')).alsoHere, ['a-agent']); await s.db("UPDATE support.conversation_viewers SET seen_at = now() - interval '1 minute'"); assert.deepEqual((await read('a-agent')).alsoHere, []);
  assert.equal((await read('a-agent')).readSeq, 0); await s.call('POST', '/api/widget/read', { widget: c.token, body: { seq: 2 } }); assert.equal((await read('a-agent')).readSeq, 2);
  const w1 = (await s.call('GET', '/api/widget/messages', { widget: c.token })).body; assert.ok(!('alsoHere' in w1) && !('readSeq' in w1), 'the customer is told neither');
});

test('after a delivery the rating is asked for later, once, and only when the store is open', async () => {
  const auto = createAutomatic(s.pool, s.config); await s.host('PUT', '/tenants/a', { name: 'Store a', sections: { externalAuto: true } }); await s.host('PUT', '/tenants/a/channels/whatsapp', { provider: 'pretend', accountRef: 'p-a', address: '+9995551000000', token: 'x' });
  for (const key of ['ask_rating', 'on_the_way']) { await as('a-owner', 'POST', `/external/automatic/templates/${key}`); await auto.work(); await as('a-owner', 'PUT', '/external/automatic', { automatic: { [key]: true } }); }
  assert.ok((await as('a-owner', 'GET', '/external/automatic')).body.texts.filter((t) => ['ask_rating', 'on_the_way'].includes(t.id)).every((t) => t.status === 'approved'));
  await s.host('PUT', '/tenants/a/contacts/d1', { name: 'سارة', accounts: { whatsapp: '+9995551000009' }, contextRef: 'od1', facts: { order_number: '55', total: '10' }, consent: { whatsapp: { agreed: true, at: new Date(Date.now() - 60000).toISOString() } } });
  const report = async (event) => (await s.host('POST', '/tenants/a/external-events', { event, customerRef: 'd1', contextRef: 'od1' })).body;
  const r = await report('delivered'); assert.equal(r.reason, 'NOT_AUTOMATIC'); assert.equal(r.rating.sent, true); assert.ok(new Date(r.rating.planned) - Date.now() > 2.9 * 3600000); assert.equal((await report('delivered')).rating.deduped, true);
  const m = async (id) => (await s.db('SELECT * FROM support.external_messages WHERE id = $1', [id])).rows[0]; const asked = await m(r.rating.messageId); assert.match(asked.body, /https:\/\/service\.example\/rate#[a-z2-9]{24}/); assert.ok(!asked.body.includes('{{'));
  const way = await report('on_the_way'); await auto.work(); assert.notEqual((await m(way.messageId)).status, 'queued', 'a message planned for later does not hold up the next one'); assert.equal((await m(asked.id)).status, 'queued');
  await s.db("UPDATE support.external_messages SET planned_at = now(), due_at = now(), created_at = now() - interval '20 hours' WHERE id = $1", [asked.id]); await auto.work(); assert.equal((await m(asked.id)).status, 'accepted');
  await link(asked.body.match(/https:\S+/)[0], { score: 5 }); await s.db('UPDATE support.external_messages SET idempotency_key = id::text WHERE id = $1', [asked.id]); assert.equal((await report('ask_rating')).reason, 'ALREADY_RATED');
  const contact = asked.contact_id; await as('a-owner', 'DELETE', `/external/contacts/${contact}`); assert.equal(await count("SELECT count(*) FROM support.ratings WHERE contact_id IS NULL AND source = 'link' AND score = 5 AND customer_name IS NULL AND context_ref IS NULL AND tenant_id = $1", [w.tenants.a]), 1, 'forgotten with the customer, the score stays');
});
test('without a public address there are no links, and a wrong one is refused', async () => {
  const env = { DATABASE_URL: 'x', JWT_SECRET: 'a'.repeat(32), WIDGET_SECRET: 'b'.repeat(32), INTEGRATION_KEY: 'c'.repeat(32) };
  assert.equal(loadConfig({ ...env, PUBLIC_URL: 'https://m.example/support/' }).publicUrl, 'https://m.example/support'); assert.throws(() => loadConfig({ ...env, PUBLIC_URL: 'm.example' }), /PUBLIC_URL/); assert.throws(() => loadConfig({ ...env, PUBLIC_URL: 'http://m.example', NODE_ENV: 'production' }), /https/);
  const before2 = s.config.publicUrl; s.config.publicUrl = ''; assert.equal((await as('a-agent', 'POST', '/rating-links', {})).body.error, 'RATING_LINKS_OFF'); s.config.publicUrl = before2;
});
