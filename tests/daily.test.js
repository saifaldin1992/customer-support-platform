import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { start, world } from './helpers.js';
import { cleanJpeg, prunePictures } from '../src/modules/pictures.js';
import { isOpen, nextOpening, addOpenMinutes } from '../src/modules/hours.js';
import { encrypt, isPushEndpoint, newPushKeys, keysMatch } from '../src/push.js';
import { sendNotifications } from '../src/modules/notifications.js';
import { loadConfig } from '../src/config.js';

let s, w;
const push = { ...newPushKeys(), subject: 'mailto:ops@service.example' };
before(async () => { s = await start({ push }); w = await world(s); });
after(() => s.stop());
const say = (token, conversationId, body, extra = {}) => s.call('POST', '/api/messages', { token, body: { conversationId, body, ...extra } });
const write = (c, body, extra = {}) => s.call('POST', '/api/widget/messages', { widget: c.token, body: { body, ...extra } });
const patch = (token, id, body) => s.call('PATCH', `/api/conversations/${id}`, { token, body });
const one = async (token, id) => (await s.call('GET', `/api/conversations?id=${id}`, { token })).body.conversations[0];
const as = (token) => ({ authorization: `Bearer ${token}` });
const seen = async (c) => (await s.call('GET', '/api/widget/messages', { widget: c.token })).body;

// The parts of a JPEG as a phone writes them: place and device, then the picture, then something stuck on the end.
const part = (marker, ...data) => { const d = Buffer.concat(data.map((x) => Buffer.from(x))); const h = Buffer.from([0xff, marker, 0, 0]); h.writeUInt16BE(d.length + 2, 2); return Buffer.concat([h, d]); };
const jpeg = ({ width = 40, height = 30, pad = 0 } = {}) => Buffer.concat([Buffer.from([0xff, 0xd8]), part(0xe0, 'JFIF\0'), part(0xe1, 'Exif\0\0GPS-SECRET'), part(0xe2, 'ICC_PROFILE\0colours'), part(0xfe, 'made by ME'),
  part(0xc0, [8, height >> 8, height & 255, width >> 8, width & 255, 1, 1, 0x11, 0]), part(0xda, [1, 1, 0, 0, 63, 0]), Buffer.from([1, 2, 0xff, 0, 0xff, 0xd0, 3]), Buffer.alloc(pad, 7), Buffer.from([0xff, 0xd9]), Buffer.from('HIDDEN-TAIL')]);

test('a picture loses the place it was taken and anything hidden in it, and a file that is not a picture is refused', () => {
  const out = cleanJpeg(jpeg()); const text = out.bytes.toString('latin1');
  assert.deepEqual([out.width, out.height], [40, 30]);
  for (const gone of ['GPS-SECRET', 'made by', 'HIDDEN-TAIL']) assert.ok(!text.includes(gone), gone);
  for (const kept of ['JFIF', 'ICC_PROFILE']) assert.ok(text.includes(kept), kept);
  assert.deepEqual(cleanJpeg(out.bytes).bytes, out.bytes, 'cleaning twice changes nothing');
  const good = jpeg();
  for (const bad of [Buffer.alloc(0), Buffer.from('<svg onload=alert(1)>'), good.subarray(0, 60), good.subarray(0, good.length - 13), jpeg({ width: 0 }), jpeg({ width: 60000 }), Buffer.from([0xff, 0xd8, 0xff, 0xd9]), Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, 0])])
    assert.throws(() => cleanJpeg(bad), { code: 'INVALID_PICTURE' });
});

test('a customer sends a picture, with or without words, and the store opens it', async () => {
  const c = await s.chat('a', 'pic-1'); const mine = { 'x-widget-token': c.token };
  const up = await s.upload('/api/widget/pictures', jpeg(), mine);
  assert.deepEqual([up.status, up.body.width], [200, 40]);
  assert.equal((await write(c, '', { pictureId: up.body.pictureId })).status, 200);
  const list = (await s.call('GET', `/api/conversations/${c.conversationId}/messages`, { token: w.t['a-agent'] })).body.messages;
  assert.deepEqual([list[0].body, list[0].picture], ['', { id: up.body.pictureId, width: 40, height: 30 }]);
  const got = await s.picture(`/api/pictures/${up.body.pictureId}`, as(w.t['a-agent']));
  assert.deepEqual([got.status, got.headers.get('content-type'), got.headers.get('x-content-type-options')], [200, 'image/jpeg', 'nosniff']);
  assert.deepEqual(got.bytes, cleanJpeg(jpeg()).bytes);
  assert.equal((await one(w.t['a-agent'], c.conversationId)).lastMessage.hasPicture, true);
  assert.equal((await write(c, 'مرة ثانية', { pictureId: up.body.pictureId })).status, 409, 'one upload is one message');
  assert.equal((await write(c, '')).body.error, 'EMPTY_BODY');
});

test('pictures are sealed like messages: other stores, other customers, internal notes, escalation', async () => {
  const [c, other] = [await s.chat('a', 'pic-2'), await s.chat('a', 'pic-3')];
  const pub = (await s.upload('/api/widget/pictures', jpeg(), { 'x-widget-token': c.token })).body.pictureId; await write(c, 'صورة', { pictureId: pub });
  const note = (await s.upload(`/api/conversations/${c.conversationId}/pictures?note=1`, jpeg(), as(w.t['a-agent']))).body.pictureId;
  assert.equal((await say(w.t['a-agent'], c.conversationId, 'داخلي', { pictureId: note })).body.error, 'PICTURE_NOT_FOUND', 'a note picture never goes out as a public message');
  assert.equal((await say(w.t['a-agent'], c.conversationId, 'داخلي', { pictureId: note, note: true })).status, 200);
  const status = async (id, headers, door = '/api/pictures/') => (await s.picture(door + id, headers)).status;
  assert.equal(await status(pub, as(w.t['b-owner'])), 404);
  assert.equal(await status(pub, { 'x-widget-token': other.token }, '/api/widget/pictures/'), 404);
  assert.equal(await status(note, { 'x-widget-token': c.token }, '/api/widget/pictures/'), 404);
  assert.equal(await status(note, as(w.t['a-admin'])), 200);
  assert.equal(await status(pub, as(w.t.boss)), 404);
  await patch(w.t['a-agent'], c.conversationId, { escalated: true });
  assert.deepEqual([await status(pub, as(w.t.boss)), await status(note, as(w.t.boss))], [200, 404]);
  assert.equal((await write(other, 'x', { pictureId: pub })).body.error, 'PICTURE_NOT_FOUND');
  assert.equal((await s.upload(`/api/conversations/${c.conversationId}/pictures`, jpeg(), as(w.t['b-owner']))).status, 404);
  assert.equal((await s.upload(`/api/conversations/${c.conversationId}/pictures`, jpeg(), as(w.t['a-viewer']))).status, 403);
  assert.equal((await s.picture(`/api/pictures/${pub}`, {})).status, 401);
});

test('too large, the wrong type and too many pictures are refused, and unsent ones are cleared after a day', async () => {
  const c = await s.chat('a', 'pic-4'); const mine = { 'x-widget-token': c.token };
  assert.equal((await s.upload('/api/widget/pictures', jpeg({ pad: 2 * 1024 * 1024 }), mine)).status, 413);
  assert.equal((await s.upload('/api/widget/pictures', jpeg({ pad: 2 * 1024 * 1024 - 400 }), mine)).status, 200, 'just under the limit');
  assert.equal((await s.upload('/api/widget/pictures', jpeg(), mine, 'image/png')).status, 415);
  const kept = (await s.upload('/api/widget/pictures', jpeg(), mine)).body.pictureId; await write(c, 'x', { pictureId: kept });
  await s.db("INSERT INTO support.pictures (tenant_id, conversation_id, sender_side, visibility, width, height, bytes) SELECT tenant_id, conversation_id, 'customer', 'public', 1, 1, '' FROM support.pictures, generate_series(1, 48) WHERE id = $1", [kept]);
  assert.equal((await s.upload('/api/widget/pictures', jpeg(), mine)).body.error, 'TOO_MANY_PICTURES');
  await s.db("UPDATE support.pictures SET created_at = now() - interval '2 days' WHERE conversation_id = $1", [c.conversationId]);
  assert.equal(await prunePictures(s.pool), 49);
  assert.equal((await s.picture(`/api/widget/pictures/${kept}`, mine)).status, 200);
});

test('ready replies come filled for the conversation, stay the store\'s own, and are separate from the external ones', async () => {
  const c = await s.chat('a', 'ready-1', '1042');
  const replies = async () => (await s.call('GET', `/api/conversations/${c.conversationId}/replies`, { token: w.t['a-agent'] })).body.readyTexts;
  const checking = (await replies()).find((r) => r.id === 'checking');
  assert.ok(checking.text.includes('1042')); assert.deepEqual(checking.missing, []);
  const add = await s.call('POST', '/api/ready-texts', { token: w.t['a-owner'], body: { title: 'المبلغ', body: 'مجموع طلبك {{المبلغ}} في {{اسم_المتجر}}' } });
  assert.equal(add.status, 200);
  assert.deepEqual((await replies()).find((r) => r.id === add.body.id).missing, ['المبلغ']);
  await s.host('PUT', '/tenants/a/contacts/ready-1', { name: 'سارة', contextRef: '1042', facts: { order_number: 'A-7', total: '25,000' } });
  const filled = await replies();
  assert.equal(filled.find((r) => r.id === add.body.id).text, 'مجموع طلبك 25,000 في Store a'); assert.ok(filled.find((r) => r.id === 'checking').text.includes('A-7'));
  assert.equal((await s.call('GET', `/api/conversations/${c.conversationId}/replies`, { token: w.t['b-owner'] })).status, 404);
  assert.equal((await s.call('POST', '/api/ready-texts', { token: w.t['a-agent'], body: { title: 't', body: 'b' } })).status, 403);
  const list = async (path) => (await s.call('GET', path, { token: w.t['a-owner'] })).body.readyTexts.map((r) => r.id);
  assert.ok(!(await list('/api/external/ready-texts')).includes(add.body.id)); assert.ok(!(await list('/api/ready-texts')).includes('on_the_way'));
  assert.equal((await s.call('PUT', `/api/external/ready-texts/${add.body.id}`, { token: w.t['a-owner'], body: { title: 't', body: 'b' } })).status, 404);
  assert.equal((await s.call('DELETE', `/api/ready-texts/${add.body.id}`, { token: w.t['a-owner'] })).status, 200);
});

test('opening hours: closing after midnight, days off, another time zone, and a clock that stops at night', () => {
  const day = ['09:00', '22:00']; const h = { time_zone: 'Asia/Baghdad', days: [day, day, day, day, ['18:00', '02:00'], null, day] }; // Friday off, Thursday until 2
  const at = (iso) => Date.parse(`${iso}+03:00`); const iso = (d) => new Date(new Date(d).getTime() + 3 * 3600e3).toISOString().slice(0, 16);
  assert.deepEqual(['2027-01-03T09:00', '2027-01-03T21:59', '2027-01-03T22:00', '2027-01-07T23:30', '2027-01-08T01:59', '2027-01-08T02:00', '2027-01-08T12:00'].map((t) => isOpen(h, at(t))), [true, true, false, true, true, false, false]);
  assert.equal(iso(nextOpening(h, at('2027-01-08T03:00'))), '2027-01-09T09:00');
  assert.equal(iso(addOpenMinutes(h, at('2027-01-03T21:58'), 5)), '2027-01-04T09:03');
  assert.equal(iso(addOpenMinutes(h, at('2027-01-08T01:00'), 240)), '2027-01-09T12:00');
  assert.equal(iso(addOpenMinutes(null, at('2027-01-03T23:00'), 5)), '2027-01-03T23:05');
  const always = { time_zone: 'UTC', days: Array(7).fill(['00:00', '00:00']) };
  assert.equal(isOpen(always, Date.now()), true); assert.equal(addOpenMinutes(always, 0, 3000).getTime(), 3000 * 60000);
});

test('a closed store answers once by itself, the night does not count as late, and staff see it is automatic', async () => {
  const set = (token, hours) => s.call('PUT', '/api/hours', { token, body: { hours } });
  const now = new Date(); const off = (h) => `${String((now.getUTCHours() + h + 24) % 24).padStart(2, '0')}:00`;
  const closedNow = { timeZone: 'UTC', days: Array(7).fill([off(3), off(5)]), awayText: 'نفتح بعد قليل' };
  assert.equal((await set(w.t['b-owner'], { ...closedNow, timeZone: 'Mars/Base' })).body.error, 'INVALID_TIME_ZONE');
  for (const days of [[], Array(7).fill(null), Array(7).fill(['9', '10']), Array(7).fill(['25:00', '26:00'])]) assert.equal((await set(w.t['b-owner'], { timeZone: 'UTC', days })).body.error, 'INVALID_HOURS');
  assert.equal((await set(w.t['a-agent'], closedNow)).status, 403);
  assert.equal((await set(w.t['b-owner'], closedNow)).body.hours.awayText, 'نفتح بعد قليل');
  const c = await s.chat('b', 'night');
  await write(c, 'مرحبا'); await write(c, 'هل أنتم هنا؟');
  assert.deepEqual((await seen(c)).messages.map((m) => [m.sequenceNumber, m.senderSide, m.senderName, m.body]), [[1, 'customer', 'Customer', 'مرحبا'], [2, 'system', 'Store b', 'نفتح بعد قليل'], [3, 'customer', 'Customer', 'هل أنتم هنا؟']]);
  const item = await one(w.t['b-owner'], c.conversationId);
  assert.deepEqual([item.unread, item.lastMessage.body], [2, 'هل أنتم هنا؟'], 'the automatic reply is not news to staff');
  const due = (await s.db('SELECT first_responded_at, sla_first_response_due_at AS due FROM support.conversations WHERE id = $1', [c.conversationId])).rows[0];
  assert.equal(due.first_responded_at, null); assert.ok(due.due - Date.now() > 2 * 3600e3, 'due after opening');
  await s.db("UPDATE support.conversations SET away_sent_at = now() - interval '1 day' WHERE id = $1", [c.conversationId]);
  await write(c, 'مساء جديد'); assert.equal((await seen(c)).messages.at(-1).senderSide, 'system', 'a new night, one more');
  await say(w.t['b-owner'], c.conversationId, 'أنا هنا'); await s.db('UPDATE support.conversations SET away_sent_at = NULL WHERE id = $1', [c.conversationId]);
  await write(c, 'شكراً'); assert.equal((await seen(c)).messages.at(-1).senderSide, 'customer', 'quiet while someone is answering');
  assert.equal((await set(w.t['b-owner'], null)).body.hours, null);
  const d = await s.chat('b', 'day'); await write(d, 'x'); assert.equal((await seen(d)).messages.length, 1);
});

test('the customer rates once after closing, only their own chat, and nobody else can', async () => {
  const c = await s.chat('a', 'rate-1', 'o'); const rate = (chat, body) => s.call('POST', '/api/widget/rating', { widget: chat.token, body: { about: 'store', ...body } });
  await write(c, 'x'); assert.equal((await rate(c, { score: 5 })).body.error, 'NOT_ASKED');
  await patch(w.t['a-agent'], c.conversationId, { status: 'closed' }); assert.equal((await seen(c)).question, null, 'nobody answered, so there is nothing to rate');
  await patch(w.t['a-agent'], c.conversationId, { status: 'open' }); await say(w.t['a-agent'], c.conversationId, 'تفضل'); await patch(w.t['a-agent'], c.conversationId, { status: 'closed' });
  assert.equal((await seen(c)).question?.about, 'store');
  assert.equal((await s.chat('a', 'rate-1', 'o')).conversationId, c.conversationId, 'coming back the same day finds the same chat');
  for (const score of [0, 6, '5', 4.5]) assert.equal((await rate(c, { score })).status, 400);
  assert.equal((await rate(c, { score: 4, comment: 'سريعون' })).status, 200);
  assert.equal((await seen(c)).question, null); assert.equal((await rate(c, { score: 1 })).status, 409);
  assert.deepEqual((await one(w.t['a-owner'], c.conversationId)).rating, { score: 4, comment: 'سريعون' });
  await write(c, 'سؤال آخر'); assert.equal((await one(w.t['a-owner'], c.conversationId)).status, 'open');
  await say(w.t['a-agent'], c.conversationId, 'تفضل'); await patch(w.t['a-agent'], c.conversationId, { status: 'closed' }); assert.equal((await seen(c)).question?.about, 'store', 'a new closing asks again');
  await s.db("UPDATE support.conversations SET closed_at = now() - interval '2 days' WHERE id = $1", [c.conversationId]);
  assert.notEqual((await s.chat('a', 'rate-1', 'o')).conversationId, c.conversationId);
});

// A phone, as the browser would make it: it keeps its own key and can open what is sent to it.
function phone(name) {
  const e = crypto.createECDH('prime256v1'); e.generateKeys(); const auth = crypto.randomBytes(16);
  const endpoint = `https://fcm.googleapis.com/fcm/send/${name}`;
  const open = (b) => {
    const [salt, from, body] = [b.subarray(0, 16), b.subarray(21, 86), b.subarray(86)]; const k = (key, salt2, info, n) => Buffer.from(crypto.hkdfSync('sha256', key, salt2, info, n));
    const ikm = k(e.computeSecret(from), auth, Buffer.concat([Buffer.from('WebPush: info\0'), e.getPublicKey(), from]), 32);
    const d = crypto.createDecipheriv('aes-128-gcm', k(ikm, salt, 'Content-Encoding: aes128gcm\0', 16), k(ikm, salt, 'Content-Encoding: nonce\0', 12)); d.setAuthTag(body.subarray(-16));
    return JSON.parse(Buffer.concat([d.update(body.subarray(0, -16)), d.final()]).subarray(0, -1).toString());
  };
  return { endpoint, open, keys: { p256dh: e.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } };
}
const phones = {}; let rang = []; let answer = () => 201;
const fakeService = async (url, req) => { const p = Object.entries(phones).find(([, x]) => x.endpoint === url); rang.push({ who: p[0], says: p[1].open(req.body), headers: req.headers }); return new Response(null, { status: answer(p[0]) }); };
const ring = async () => { rang = []; do await s.db('UPDATE support.push_jobs SET due_at = now()'); while (await sendNotifications(s.pool, s.config, fakeService)); return rang.map((r) => r.who).sort(); };
const register = (who, extra = {}) => { phones[who] ||= phone(who); const { endpoint, keys } = phones[who]; return s.call('POST', '/api/devices', { token: w.t[who], body: { endpoint, keys, ...extra } }); };

test('the notification is sealed exactly as the standard shows (RFC 8291, appendix A)', () => {
  const out = encrypt('When I grow up, I want to be a watermelon', { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' },
    { salt: Buffer.from('DGv6ra1nlYgDCS1FRnbzlw', 'base64url'), secret: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw' });
  assert.equal(out.toString('base64url'), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

test('a phone joins only through a real notification service, and gets a first ring', async () => {
  for (const bad of ['http://fcm.googleapis.com/x', 'https://127.0.0.1/x', 'https://fcm.googleapis.com.evil.example/x', 'https://fcm.googleapis.com:8443/x', 'https://a@fcm.googleapis.com/x', 'https://notify.windows.com.evil.example/', 'file:///etc/passwd', ''])
    assert.equal(isPushEndpoint(bad), false, bad);
  for (const good of ['https://web.push.apple.com/x', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://wns2-am3p.notify.windows.com/w/?token=x']) assert.equal(isPushEndpoint(good), true, good);
  const { keys } = phone('x');
  assert.equal((await s.call('POST', '/api/devices', { token: w.t['a-agent'], body: { endpoint: 'https://10.0.0.1/x', keys } })).body.error, 'INVALID_DEVICE');
  assert.equal((await s.call('POST', '/api/devices', { token: w.t['a-agent'], body: { endpoint: 'https://web.push.apple.com/x', keys: { p256dh: 'AAAA', auth: keys.auth } } })).status, 400);
  await s.db('DELETE FROM support.push_jobs'); assert.equal((await register('a-agent', { hello: true })).body.on, true);
  assert.deepEqual(await ring(), ['a-agent']);
  const jwt = rang[0].headers.authorization.match(/^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/); const claims = JSON.parse(Buffer.from(jwt[2], 'base64url'));
  assert.deepEqual([claims.aud, claims.sub, jwt[4]], ['https://fcm.googleapis.com', push.subject, push.publicKey]);
  const p = Buffer.from(push.publicKey, 'base64url'); const pub = crypto.createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: p.subarray(1, 33).toString('base64url'), y: p.subarray(33).toString('base64url') } });
  assert.ok(crypto.verify('sha256', Buffer.from(`${jwt[1]}.${jwt[2]}`), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(jwt[3], 'base64url')));
});

test('the right phones ring, and never with the text', async () => {
  await s.db('DELETE FROM support.push_jobs');
  for (const who of ['boss', 'helper', 'a-owner', 'a-admin', 'a-agent', 'a-agent2', 'a-viewer', 'b-owner']) await register(who);
  const c = await s.chat('a', 'ring', '1042');
  await write(c, 'كلام سري'); assert.deepEqual(await ring(), ['a-admin', 'a-agent', 'a-agent2', 'a-owner']);
  assert.deepEqual(rang[0].says, { title: 'رسالة من Customer', body: 'طلب 1042 · Store a', language: 'ar', tag: c.conversationId, conversation: c.conversationId });
  await patch(w.t['a-owner'], c.conversationId, { assignedTo: w.id['a-agent'] }); assert.deepEqual(await ring(), ['a-agent']); assert.match(rang[0].says.title, /أُسندت إليك/);
  await write(c, 'x'); assert.deepEqual(await ring(), ['a-agent'], 'only whoever is responsible');
  await write(c, 'y'); await s.call('POST', `/api/conversations/${c.conversationId}/read`, { token: w.t['a-agent'], body: { seq: 9 } }); assert.deepEqual(await ring(), [], 'already read');
  await say(w.t['a-agent2'], c.conversationId, 'ملاحظة', { note: true }); assert.deepEqual(await ring(), [], 'a note does not ring');
  await say(w.t['a-agent'], c.conversationId, 'رد'); assert.deepEqual(await ring(), [], 'not for one\'s own message');
  await patch(w.t['a-agent'], c.conversationId, { escalated: true }); assert.deepEqual(await ring(), ['boss', 'helper']); assert.equal(rang[0].says.title, 'Store a صعّد محادثة');
  await write(c, 'z'); assert.deepEqual(await ring(), ['a-agent'], 'platform staff who have not joined in stay quiet');
  await say(w.t.helper, c.conversationId, 'معكم'); assert.deepEqual(await ring(), ['a-agent']);
  await write(c, 'z2'); assert.deepEqual(await ring(), ['a-agent', 'helper']);
});

test('a private line rings only for who may read it', async () => {
  const room = (await s.call('POST', '/api/conversations', { token: w.t['a-owner'], body: { kind: 'team', title: 'المخزن', participantIds: [w.id['a-agent'], w.id['a-viewer']] } })).body.conversationId;
  await say(w.t['a-owner'], room, 'x'); assert.deepEqual(await ring(), ['a-agent', 'a-viewer']);
  const money = (await s.call('POST', '/api/conversations', { token: w.t['a-owner'], body: { kind: 'support', topic: 'account' } })).body.conversationId;
  await say(w.t['a-owner'], money, 'x'); assert.deepEqual(await ring(), ['boss'], 'the money line is not for platform helpers');
  await say(w.t.boss, money, 'y'); assert.deepEqual(await ring(), ['a-owner'], 'nor for the store\'s staff');
});

test('a phone that changes hands, leaves, disappears or fails for a moment', async () => {
  phones['a-agent2'] = { ...phones['a-agent'] }; delete phones['a-agent']; await register('a-agent2'); // same phone, another person signed in
  assert.equal((await s.db('SELECT count(*)::int AS n FROM support.push_devices WHERE endpoint = $1', [phones['a-agent2'].endpoint])).rows[0].n, 1);
  const c = await s.chat('a', 'hands'); await patch(w.t['a-owner'], c.conversationId, { assignedTo: w.id['a-agent'] }); await write(c, 'x'); assert.deepEqual(await ring(), []);
  await patch(w.t['a-owner'], c.conversationId, { assignedTo: w.id['a-admin'] }); await ring();
  answer = () => 503; await write(c, 'x'); await s.db('UPDATE support.push_jobs SET due_at = now()'); rang = [];
  await sendNotifications(s.pool, s.config, fakeService); assert.equal(await sendNotifications(s.pool, s.config, fakeService), 0, 'waits before trying again');
  answer = () => 201; assert.deepEqual(await ring(), ['a-admin'], 'and then arrives');
  answer = () => 503; await write(c, 'x'); await ring(); assert.equal(rang.length, 5, 'gives up after five tries');
  answer = () => 410; await write(c, 'x'); await ring(); answer = () => 201; await write(c, 'x'); assert.deepEqual(await ring(), [], 'a phone that withdrew is forgotten');
  assert.equal((await s.call('POST', '/api/devices/remove', { token: w.t['b-owner'], body: { endpoint: phones['a-owner'].endpoint } })).status, 200);
  const count = async () => (await s.db('SELECT count(*)::int AS n FROM support.push_devices WHERE endpoint = $1', [phones['a-owner'].endpoint])).rows[0].n;
  assert.equal(await count(), 1, 'nobody can switch off another person\'s phone'); await s.host('DELETE', '/tenants/a/members/a-owner'); assert.equal(await count(), 0, 'whoever leaves the store stops hearing from it');
});

test('without keys notifications are off, and wrong keys stop the service from starting', async () => {
  const env = { DATABASE_URL: 'x', JWT_SECRET: 'a'.repeat(32), WIDGET_SECRET: 'b'.repeat(32), INTEGRATION_KEY: 'c'.repeat(32) };
  assert.equal(loadConfig(env).push, null); assert.ok(keysMatch(push));
  const on = { ...env, PUSH_PUBLIC_KEY: push.publicKey, PUSH_PRIVATE_KEY: push.privateKey, PUSH_CONTACT: push.subject };
  assert.equal(loadConfig(on).push.publicKey, push.publicKey);
  for (const bad of [{ PUSH_PRIVATE_KEY: newPushKeys().privateKey }, { PUSH_CONTACT: '' }, { PUSH_PRIVATE_KEY: '' }]) assert.throws(() => loadConfig({ ...on, ...bad }));
  assert.equal(await sendNotifications(s.pool, { ...s.config, push: null }), 0);
});

test('no request in this file ended in an unexpected error', () => assert.deepEqual(s.errors, []));
