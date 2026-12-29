import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { start, world } from './helpers.js';
import { withIdentity } from '../src/db.js';
import { buildProviders } from '../src/providers/index.js';
import { kindOf } from '../src/providers/whatsapp_cloud.js';
import { createAutomatic } from '../src/modules/automatic.js';
import { sendNotifications } from '../src/modules/notifications.js';
import { newPushKeys } from '../src/push.js';
import { loadConfig } from '../src/config.js';
import { seal, unseal } from '../src/seal.js';

// Meta is played by this file: it receives what the service sends and answers in Meta's documented shapes.
// Numbers are invented, under a country code that does not exist.
const env = { WHATSAPP_APP_SECRET: 'app-secret', WHATSAPP_VERIFY_TOKEN: 'verify-me' };
let calls = []; let answer; let n = 0;
const ok = () => ({ status: 200, body: { messaging_product: 'whatsapp', messages: [{ id: `wamid.${++n}` }] } });
const error = (code) => () => ({ status: 400, body: { error: { message: `(#${code}) x`, type: 'OAuthException', code, error_data: { details: 'x' } } } });
const meta = async (url, req) => {
  const u = new URL(url); const call = { url: u, path: u.pathname, auth: req.headers.authorization, body: req.body && JSON.parse(req.body) }; calls.push(call);
  const r = answer(call); if (r instanceof Error) throw r; return new Response(Buffer.isBuffer(r.body) ? r.body : JSON.stringify(r.body), { status: r.status });
};
let s, w, auto; const push = { ...newPushKeys(), subject: 'mailto:ops@service.example' };
before(async () => {
  s = await start({ providers: buildProviders(env, meta), push }); w = await world(s); auto = createAutomatic(s.pool, s.config); answer = ok;
  for (const t of ['a', 'b']) {
    await s.host('PUT', `/tenants/${t}`, { name: `Store ${t}`, sections: { externalAuto: true } });
    assert.equal((await s.host('PUT', `/tenants/${t}/channels/whatsapp`, { provider: 'whatsapp_cloud', accountRef: `phone-${t}`, businessRef: `waba-${t}`, address: '+999 555 100 0000', token: `token-${t}` })).body.connected, true);
  }
});
after(() => s.stop());
beforeEach(() => { calls = []; answer = ok; });
const as = (who) => (method, path, body, headers) => s.call(method, `/api/external${path}`, { token: w.t[who], body, headers });
const agent = (...a) => as('a-agent')(...a); const owner = (...a) => as('a-owner')(...a);
const card = async (id, who = 'a-agent') => (await as(who)('GET', `/contacts/${id}`)).body;
const sign = (raw, secret = env.WHATSAPP_APP_SECRET) => `sha256=${crypto.createHmac('sha256', secret).update(raw).digest('hex')}`;
const hook = async (field, value, { signature, id = 'waba-a' } = {}) => {
  const raw = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id, changes: [{ field, value }] }] });
  const res = await fetch(`${s.url}/api/hooks/whatsapp_cloud`, { method: 'POST', body: raw, headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature ?? sign(raw) } }); return res.status;
};
const secs = (ms = Date.now()) => String(Math.floor(ms / 1000));
const says = (from, message, { store = 'a', name = 'سارة', user = null, at = Date.now(), id = `in.${crypto.randomUUID()}` } = {}) => hook('messages', { messaging_product: 'whatsapp', metadata: { phone_number_id: `phone-${store}` },
  contacts: [{ profile: { name }, ...(from && { wa_id: from }), ...(user && { user_id: user }) }], messages: [{ ...(from && { from }), ...(user && { from_user_id: user }), id, timestamp: secs(at), ...(typeof message === 'string' ? { type: 'text', text: { body: message } } : message) }] });
const status = (fields, store = 'a') => hook('messages', { metadata: { phone_number_id: `phone-${store}` }, statuses: [{ timestamp: secs(), ...fields }] });
const find = async (number, who = 'a-agent') => { const { contacts } = (await as(who)('GET', `/contacts?q=${number}`)).body; return contacts[0] && card(contacts[0].id, who); };
const work = async () => { await s.db("UPDATE support.external_messages SET due_at = now() - interval '1 second' WHERE status = 'queued' OR media_ref IS NOT NULL"); return auto.work(); };
const last = async (id) => (await card(id)).messages.at(-1);
const customer = async (ref, number, { consent = true, store = 'a', order = `o-${ref}`, facts = { order_number: '1042', total: '25,000' } } = {}) => (await s.host('PUT', `/tenants/${store}/contacts/${ref}`, { name: 'سارة', accounts: { whatsapp: number }, contextRef: order, facts,
  ...(consent !== null && { consent: { whatsapp: { agreed: consent, at: new Date(Date.now() - 60000).toISOString() } } }) })).body.contactId;
const report = async (ref, event = 'on_the_way', store = 'a') => (await s.host('POST', `/tenants/${store}/external-events`, { event, customerRef: ref, contextRef: `o-${ref}` })).body;
const approve = async (key = 'on_the_way') => { answer = () => ({ status: 200, body: { id: '1', status: 'PENDING', category: 'UTILITY' } }); await owner('POST', `/automatic/templates/${key}`); const t = calls.at(-1).body; answer = ok; await hook('message_template_status_update', { event: 'APPROVED', message_template_name: t.name, message_template_language: 'ar', reason: 'NONE', message_template_category: 'UTILITY' }); calls = []; return t; };

test('only Meta itself is heard, and it checks our address first', async () => {
  const check = (token) => s.picture(`/api/hooks/whatsapp_cloud?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=12345`);
  assert.deepEqual([(await check('verify-me')).bytes.toString(), (await check('wrong')).status, (await check('')).status], ['12345', 403, 403]);
  const raw = '{}'; for (const signature of ['', 'sha256=', sign(raw), sign(raw, 'other')]) assert.equal(await hook('messages', { metadata: { phone_number_id: 'phone-a' } }, { signature }), 401);
  assert.equal(await says('9995551000001', 'x', { store: 'nobody' }), 200, 'a number that is not ours is ignored, not an error');
  assert.equal((await s.call('POST', '/api/hooks/unknown', { body: {} })).status, 404);
});

test('a customer writes, a card opens, staff answer inside the window, and the marks move only forward', async () => {
  const id = 'in.first'; assert.equal(await says('9995551000002', 'وين طلبي؟', { id }), 200); assert.equal(await says('9995551000002', 'وين طلبي؟', { id }), 200);
  const c = await find('9995551000002'); assert.deepEqual([c.name, c.messages.map((m) => [m.mine, m.body])], ['سارة', [[false, 'وين طلبي؟']]], 'told twice, written once');
  assert.equal((await agent('GET', '/contacts?q=9995551000002')).body.contacts[0].unread, 1);
  const hours = (new Date(c.accounts[0].replyUntil) - Date.now()) / 3600000; assert.ok(hours > 23.9 && hours < 24);
  const send = (text, key) => agent('POST', `/contacts/${c.id}/messages`, { accountId: c.accounts[0].id, text }, key && { 'idempotency-key': key });
  const [x, y] = [await send('بالطريق', 'k1'), await send('بالطريق', 'k1')]; assert.equal(x.body.messageId, y.body.messageId); assert.equal(y.body.deduped, true);
  assert.equal(await work(), 1); assert.equal(calls.length, 1);
  assert.deepEqual([calls[0].path, calls[0].auth, calls[0].body.to, calls[0].body.type, calls[0].body.text.body, calls[0].body.biz_opaque_callback_data], ['/v26.0/phone-a/messages', 'Bearer token-a', '+9995551000002', 'text', 'بالطريق', x.body.messageId]);
  assert.equal((await last(c.id)).status, 'accepted'); assert.equal((await agent('GET', '/contacts?q=9995551000002')).body.contacts[0].unread, 0);
  const wamid = `wamid.${n}`;
  await status({ id: wamid, status: 'read' }); await status({ id: wamid, status: 'delivered', pricing: { billable: false, type: 'free_customer_service', category: 'service' } }); await status({ id: wamid, status: 'sent' }); await status({ id: wamid, status: 'failed', errors: [{ code: 131026 }] });
  assert.equal((await last(c.id)).status, 'read'); assert.deepEqual((await owner('GET', '/automatic')).body.month, { charged: 0, free: 1 });
});

test('after 24 hours a free text is refused, and an approved template is what is left', async () => {
  await says('9995551000003', 'قديم', { at: Date.now() - 24 * 3600000 }); const c = await find('9995551000003'); const to = { accountId: c.accounts[0].id };
  assert.equal((await agent('POST', `/contacts/${c.id}/messages`, { ...to, text: 'x' })).body.error, 'WINDOW_CLOSED');
  assert.equal((await agent('POST', `/contacts/${c.id}/messages`, { ...to, readyTextId: 'delivered' })).body.error, 'NO_CONSENT');
  assert.equal((await agent('PUT', `/contacts/${c.id}/accounts/${to.accountId}/consent`, { consent: true })).status, 200);
  assert.equal((await agent('POST', `/contacts/${c.id}/messages`, { ...to, readyTextId: 'delivered' })).body.error, 'TEMPLATE_NOT_APPROVED');
  const t = await approve('delivered');
  assert.deepEqual([t.category, t.language, t.parameter_format], ['UTILITY', 'ar', 'NAMED']); assert.match(t.name, /^delivered_[0-9a-f]{4}_1$/);
  assert.ok(t.components[0].text.startsWith('شكراً {{customer_name}}')); assert.deepEqual(t.components[0].example.body_text_named_params.map((p) => p.param_name), ['customer_name', 'store_name']);
  assert.equal((await agent('POST', `/contacts/${c.id}/messages`, { ...to, readyTextId: 'delivered' })).status, 200); await work();
  assert.deepEqual(calls[0].body.template, { name: t.name, language: { code: 'ar' }, components: [{ type: 'body', parameters: [{ type: 'text', parameter_name: 'customer_name', text: 'سارة' }, { type: 'text', parameter_name: 'store_name', text: 'Store a' }] }] });
  // The window closing while a reply waits: it is handed to a person, not sent and refused.
  await says('9995551000003', 'جديد'); await agent('POST', `/contacts/${c.id}/messages`, { ...to, text: 'رد' }); await s.db("UPDATE support.contact_accounts SET last_in_at = now() - interval '25 hours' WHERE id = $1", [to.accountId]); calls = []; await work();
  assert.equal(calls.length, 0); assert.deepEqual([(await last(c.id)).status, (await last(c.id)).reason], ['held', 'WINDOW_CLOSED']);
});

test('an order event sends once by itself, and every reason not to is kept for a person', async () => {
  const id = await customer('auto-1', '05551000004');
  assert.deepEqual(await report('auto-1'), { sent: false, reason: 'NOT_AUTOMATIC' });
  assert.equal((await agent('PUT', '/automatic', { automatic: { on_the_way: true } })).status, 403); assert.equal((await owner('PUT', '/automatic', { automatic: { on_the_way: true } })).status, 200);
  const early = await report('auto-1'); assert.deepEqual([early.sent, early.reason], [false, 'TEMPLATE_NOT_APPROVED']);
  const held = await last(id); assert.ok(held.status === 'held' && held.body.includes('1042') && held.body.includes('25,000')); assert.equal((await agent('GET', '/contacts?q=auto')).status, 200);
  assert.equal((await agent('GET', '/contacts?q=9995551000004')).body.contacts[0].held, 1);
  const open = await agent('POST', `/contacts/${id}/open`, { accountId: (await card(id)).accounts[0].id, text: held.body, heldId: held.id }); assert.ok(open.body.url.startsWith('https://wa.me/9995551000004'), 'by hand still works');
  assert.equal((await agent('GET', '/contacts?q=9995551000004')).body.contacts[0].held, 0);
  await approve();
  await customer('auto-2', '05551000005'); const [r1, r2] = await Promise.all([report('auto-2'), report('auto-2')]); assert.ok(r1.sent && r2.sent && r1.messageId === r2.messageId); await work(); assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].body.template.components[0].parameters.map((p) => [p.parameter_name, p.text]), [['customer_name', 'سارة'], ['order_number', '1042'], ['store_name', 'Store a'], ['total', '25,000']]);
  await customer('auto-3', '05551000006', { consent: null }); assert.equal((await report('auto-3')).reason, 'NO_CONSENT');
  await customer('auto-4', '05551000007', { facts: { order_number: '7' } }); assert.equal((await report('auto-4')).reason, 'BLANK_LEFT');
  await customer('auto-5', '1'); assert.equal((await report('auto-5')).reason, 'NO_ADDRESS'); assert.equal((await report('nobody')).reason, 'CUSTOMER_UNKNOWN');
  await customer('auto-1', '05551000008', { store: 'b' }); assert.equal((await report('auto-1', 'on_the_way', 'b')).reason, 'NOT_AUTOMATIC', 'each store decides for itself');
});

test('"stop" from the customer is obeyed at once, and only the customer can take it back', async () => {
  const id = await customer('stop-1', '05551000009'); await says('9995551000009', 'إيقاف.'); const a = (await card(id)).accounts[0];
  assert.deepEqual([a.consent, a.stoppedByCustomer], [false, true]);
  assert.equal((await agent('POST', `/contacts/${id}/messages`, { accountId: a.id, text: 'لماذا؟' })).body.error, 'ASKED_TO_STOP');
  assert.equal((await agent('PUT', `/contacts/${id}/accounts/${a.id}/consent`, { consent: true })).body.error, 'ASKED_TO_STOP');
  await customer('stop-1', '05551000009'); assert.equal((await report('stop-1')).reason, 'ASKED_TO_STOP', 'an older agreement does not undo it');
  await says('9995551000009', 'عندي سؤال', { at: Date.now() + 2000 }); await s.db("UPDATE support.contact_accounts SET consent_at = now() - interval '1 minute' WHERE id = $1", [a.id]);
  assert.equal((await agent('POST', `/contacts/${id}/messages`, { accountId: a.id, text: 'تفضل' })).status, 200, 'they wrote again, so an answer is welcome');
  await s.host('PUT', '/tenants/a/contacts/stop-1', { name: 'سارة', consent: { whatsapp: { agreed: true, at: new Date().toISOString() } } }); assert.equal((await card(id)).accounts[0].consent, true, 'a new agreement counts');
  for (const bad of [{ agreed: true }, { agreed: 'yes', at: new Date().toISOString() }, { agreed: true, at: '2099-01-01' }]) assert.equal((await s.host('PUT', '/tenants/a/contacts/stop-1', { name: 'x', consent: { whatsapp: bad } })).status, 400);
  await says('9995551000010', 'لا تتوقف عن العمل'); assert.equal((await find('9995551000010')).accounts[0].consent, null, 'a sentence with the word in it is not a request');
  await work();
});

test('Meta says later, no, or nothing: try again, give up, or never send twice', async () => {
  await says('9995551000011', 'مرحبا'); const c = await find('9995551000011'); const send = (text) => agent('POST', `/contacts/${c.id}/messages`, { accountId: c.accounts[0].id, text });
  answer = error(130429); await send('أولى'); await send('ثانية'); await work(); assert.equal(calls.length, 1, 'the second waits for the first'); assert.equal(await auto.work(), 0, 'and not at once');
  answer = ok; await work(); await work(); assert.deepEqual(calls.slice(1).map((x) => x.body.text.body), ['أولى', 'ثانية']);
  answer = error(130429); await send('ثالثة'); calls = []; for (let i = 0; i < 9; i++) await work(); assert.equal(calls.length, 6); assert.deepEqual([(await last(c.id)).status, (await last(c.id)).reason], ['failed', '130429']);
  answer = error(131026); calls = []; await send('رابعة'); await work(); await work(); assert.equal(calls.length, 1); assert.equal((await last(c.id)).reason, '131026');
  answer = () => new Error('connection lost'); calls = []; const lost = (await send('خامسة')).body.messageId; await work(); await work(); assert.equal(calls.length, 1); assert.equal((await last(c.id)).status, 'unknown');
  await status({ id: 'wamid.found', biz_opaque_callback_data: lost, status: 'delivered' }); assert.equal((await last(c.id)).status, 'delivered', 'a later report settles it');
  await send('سادسة'); await s.db("UPDATE support.external_messages SET status = 'sending', due_at = now() - interval '3 minutes' WHERE status = 'queued'"); calls = []; await work(); assert.equal(calls.length, 0); assert.equal((await last(c.id)).status, 'unknown', 'a process that died mid-send does not send again');
  assert.deepEqual([kindOf(131056), kindOf(131042), kindOf(131047), kindOf(999999)], ['later', 'account', 'no', 'no']);
});

test('when the account itself is refused everything waiting goes to people, and by hand still works', async () => {
  await approve('delivered').catch(() => {}); const c = await find('9995551000011'); const send = () => agent('POST', `/contacts/${c.id}/messages`, { accountId: c.accounts[0].id, text: 'x' });
  const other = await customer('acc-1', '05551000012'); await send(); await report('acc-1'); answer = error(131042); await work(); await work();
  assert.deepEqual([(await last(c.id)).status, (await last(c.id)).reason, (await last(other)).status], ['held', 'CHANNEL_STOPPED', 'held']);
  assert.equal((await owner('GET', '/automatic')).body.channel.stoppedReason, '131042'); assert.equal((await send()).body.error, 'CHANNEL_STOPPED');
  await customer('acc-2', '05551000013'); assert.equal((await report('acc-2')).reason, 'CHANNEL_STOPPED');
  assert.ok((await agent('POST', `/contacts/${c.id}/open`, { accountId: c.accounts[0].id, text: 'بيدي' })).body.url.startsWith('https://wa.me/'));
  assert.ok((await s.db("SELECT 1 FROM support.outbox WHERE event_type = 'external.stopped'")).rows.length); assert.equal((await agent('PUT', '/automatic', { resume: true })).status, 403);
  await owner('PUT', '/automatic', { resume: true }); answer = ok; calls = []; await work(); assert.equal(calls.length, 0, 'old messages do not go out later by themselves'); assert.equal((await send()).status, 200); await work(); assert.equal(calls.length, 1);
});

test('the daily limit holds exactly, even with many at once', async () => {
  const used = (await owner('GET', '/automatic')).body.usedToday; await owner('PUT', '/automatic', { dailyLimit: used + 3 });
  const people = []; for (let i = 0; i < 10; i++) { await says(`99955520000${10 + i}`, 'x'); people.push(await find(`99955520000${10 + i}`)); }
  const all = await Promise.all(people.map((c) => agent('POST', `/contacts/${c.id}/messages`, { accountId: c.accounts[0].id, text: 'x' })));
  assert.equal(all.filter((r) => r.status === 200).length, 3); assert.equal(all.find((r) => r.status !== 200).body.error, 'DAILY_LIMIT');
  await customer('limit-1', '05551000014'); assert.equal((await report('limit-1')).reason, 'DAILY_LIMIT');
  for (const bad of [0, -1, 1.5, '5', 1e9]) assert.equal((await owner('PUT', '/automatic', { dailyLimit: bad })).status, 400);
  await owner('PUT', '/automatic', { dailyLimit: 1000 }); for (let i = 0; i < 4; i++) await work();
});

test('templates: changed wording needs a new approval, a refusal says why, and an advertising price never goes out unseen', async () => {
  const text = async (id) => (await owner('GET', '/automatic')).body.texts.find((t) => t.id === id);
  assert.equal((await text('on_the_way')).status, 'approved'); assert.equal((await owner('POST', '/automatic/templates/on_the_way')).body.error, 'ALREADY_SUBMITTED'); assert.equal((await agent('POST', '/automatic/templates/no_answer')).status, 403);
  await owner('PUT', '/ready-texts/on_the_way', { title: 'في الطريق', body: 'طلبك رقم {{رقم_الطلب}} في الطريق إليك الآن.' }); const changed = (await owner('GET', '/automatic')).body.texts.find((t) => t.automatic && t.title === 'في الطريق'); assert.equal(changed.status, 'changed');
  await customer('tpl-1', '05551000015'); assert.equal((await report('tpl-1')).reason, 'TEMPLATE_NOT_APPROVED');
  answer = () => ({ status: 200, body: { id: '2', status: 'PENDING', category: 'UTILITY' } }); calls = []; await owner('POST', `/automatic/templates/${changed.id}`); assert.match(calls[0].body.name, /_2$/); assert.equal(calls[0].path, '/v26.0/waba-a/message_templates');
  await hook('message_template_status_update', { event: 'REJECTED', message_template_name: calls[0].body.name, message_template_language: 'ar', reason: 'INCORRECT_CATEGORY' }); const refused = await text(changed.id); assert.deepEqual([refused.status, refused.reason], ['rejected', 'INCORRECT_CATEGORY']);
  await hook('message_template_status_update', { event: 'APPROVED', message_template_name: calls[0].body.name, message_template_language: 'ar', reason: 'NONE' }); await customer('tpl-2', '05551000016'); assert.equal((await report('tpl-2')).sent, true);
  await hook('template_category_update', { message_template_name: calls[0].body.name, message_template_language: 'ar', new_category: 'UTILITY', correct_category: 'MARKETING' }); assert.equal((await text(changed.id)).status, 'approved', 'a notice is not the change yet');
  await hook('template_category_update', { message_template_name: calls[0].body.name, message_template_language: 'ar', previous_category: 'UTILITY', new_category: 'MARKETING' }); assert.equal((await text(changed.id)).status, 'advertising');
  calls = []; answer = ok; await work(); assert.equal(calls.length, 0, 'even one already waiting'); await customer('tpl-3', '05551000017'); assert.equal((await report('tpl-3')).reason, 'TEMPLATE_NOT_APPROVED');
  const edge = (await owner('POST', '/ready-texts', { title: 'حافة', body: 'مجموع طلبك {{المبلغ}}.' })).body.id; assert.equal((await owner('POST', `/automatic/templates/${edge}`)).body.error, 'BLANK_AT_EDGE');
  await hook('message_template_status_update', { event: 'APPROVED', message_template_name: calls[0]?.body?.name || 'x', message_template_language: 'ar' }, { id: 'waba-b' });
});

test('a customer who hides their number is one card, and is answered without it', async () => {
  const user = 'XX.13491208655302741918'; await says(null, 'أنا بلا رقم', { user, name: 'نور' }); await says(null, 'مرة ثانية', { user, name: 'نور' });
  const { contacts } = (await agent('GET', '/contacts?q=نور')).body; assert.equal(contacts.length, 1); const c = await card(contacts[0].id); assert.deepEqual([c.messages.length, c.accounts[0].address], [2, null]);
  await agent('POST', `/contacts/${c.id}/messages`, { accountId: c.accounts[0].id, text: 'أهلاً' }); await work(); assert.deepEqual([calls[0].body.recipient, calls[0].body.to], [user, undefined]);
  assert.equal((await agent('POST', `/contacts/${c.id}/open`, { accountId: c.accounts[0].id, text: 'x' })).body.error, 'NO_NUMBER');
  await says('9995551000018', 'وهذا رقمي', { user }); assert.equal((await card(c.id)).accounts[0].address, '9995551000018'); assert.equal((await card(c.id)).messages.length, 4);
  const race = 'XX.race'; await Promise.all(Array.from({ length: 5 }, (_, i) => says(null, `m${i}`, { user: race, name: 'سباق' }))); assert.equal((await agent('GET', '/contacts?q=سباق')).body.contacts.length, 1);
});

test('pictures from the customer arrive clean, and other files are named, not lost', async () => {
  const part = (marker, d) => { const h = Buffer.from([0xff, marker, 0, 0]); h.writeUInt16BE(d.length + 2, 2); return Buffer.concat([h, d]); };
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8]), part(0xe1, Buffer.from('Exif\0\0GPS-SECRET')), part(0xc0, Buffer.from([8, 0, 30, 0, 40, 1, 1, 0x11, 0])), part(0xda, Buffer.from([1, 1, 0, 0, 63, 0])), Buffer.from([1, 2, 3, 0xff, 0xd9])]);
  await says('9995551000019', { type: 'image', image: { id: 'media-1', caption: 'وصل مكسوراً', mime_type: 'image/jpeg' } }); const c = await find('9995551000019'); assert.equal(c.messages[0].loading, true);
  answer = (x) => (x.url.hostname === 'graph.facebook.com' ? { status: 200, body: { url: 'https://lookaside.fbsbx.com/x', file_size: 500 } } : { status: 200, body: jpeg }); await work();
  const m = await last(c.id); assert.deepEqual([m.picture, m.body, m.loading], [{ width: 40, height: 30 }, 'وصل مكسوراً', false]);
  const got = await s.picture(`/api/external/pictures/${m.id}`, { authorization: `Bearer ${w.t['a-agent']}` }); assert.equal(got.status, 200); assert.ok(!got.bytes.toString('latin1').includes('GPS')); assert.equal((await s.picture(`/api/external/pictures/${m.id}`, { authorization: `Bearer ${w.t['b-owner']}` })).status, 404);
  await says('9995551000019', { type: 'image', image: { id: 'media-2' } }); calls = []; answer = () => ({ status: 200, body: { url: 'https://evil.example/x' } }); await work(); assert.equal(calls.length, 1, 'the token never goes to another site'); assert.equal((await last(c.id)).reason, 'MEDIA_HOST');
  await says('9995551000019', { type: 'audio', audio: { id: 'media-3' } }); assert.deepEqual([(await last(c.id)).kind, (await last(c.id)).reason], ['other', 'audio']); await says('9995551000019', { type: 'reaction', reaction: { emoji: '👍' } }); assert.equal((await last(c.id)).reason, 'audio');
});

test('stores are sealed from each other, from the platform, and nobody writes in a customer\'s name', async () => {
  const c = await find('9995551000002'); for (const who of ['b-owner', 'boss']) { assert.equal((await as(who)('GET', `/contacts/${c.id}`)).status, 404); assert.notEqual((await as(who)('POST', `/contacts/${c.id}/messages`, { accountId: c.accounts[0].id, text: 'x' })).status, 200); }
  await says('9995551000002', 'إلى ب', { store: 'b' }); assert.equal((await find('9995551000002', 'b-owner')).messages.length, 1); assert.equal((await card(c.id)).messages.length, 2);
  await status({ id: 'wamid.1', status: 'failed' }, 'b'); assert.equal((await last(c.id)).status, 'read', 'a report for one number touches only its store');
  const me = { side: 'member', tenantId: w.tenants.a, userId: w.id['a-agent'], role: 'agent' }; const run = (sql, p) => withIdentity(s.pool, me, (cl) => cl.query(sql, p));
  const row = (direction, st, actor) => run("INSERT INTO support.external_messages (tenant_id, contact_id, app, direction, kind, body, status, actor_id, idempotency_key) VALUES ($1,$2,'whatsapp',$3,'text','x',$4,$5,$6)", [w.tenants.a, c.id, direction, st, actor, crypto.randomUUID()]);
  for (const bad of [['in', 'received', null], ['out', 'delivered', w.id['a-agent']], ['out', 'queued', w.id['a-owner']]]) await assert.rejects(row(...bad), { code: '42501' });
  await assert.rejects(run("UPDATE support.external_messages SET status = 'read'"), { code: '42501' }); await assert.rejects(run("UPDATE support.external_messages SET body = 'x'"), { code: '42501' });
  assert.equal((await run('SELECT * FROM support.channels')).rows.length, 0, 'the token table is closed to people');
  assert.equal((await as('a-viewer')('POST', `/contacts/${c.id}/messages`, { accountId: c.accounts[0].id, text: 'x' })).status, 403);
});

test('the access token is sealed, never given back, and a number belongs to one store', async () => {
  const stored = (await s.db("SELECT token_sealed FROM support.channels WHERE account_ref = 'phone-a'")).rows[0].token_sealed; assert.ok(!stored.includes('token-a') && !Buffer.from(stored, 'base64url').toString('latin1').includes('token-a'));
  assert.equal(unseal(stored, s.config.channelSecret), 'token-a'); assert.throws(() => unseal(stored, 'd'.repeat(32))); assert.notEqual(seal('x', 'k'), seal('x', 'k'));
  assert.ok(!JSON.stringify((await owner('GET', '/automatic')).body).includes('token')); assert.equal((await s.host('PUT', '/tenants/b/channels/whatsapp', { provider: 'whatsapp_cloud', accountRef: 'phone-a', token: 'x' })).status, 409);
  for (const bad of [{ provider: 'pretend' }, { provider: 'whatsapp_cloud', accountRef: '../me', token: 'x' }, { provider: 'whatsapp_cloud', accountRef: 'p' }]) assert.equal((await s.host('PUT', '/tenants/b/channels/whatsapp', bad)).status, 400);
  assert.equal((await s.call('PUT', '/api/integration/tenants/b/channels/whatsapp', { token: w.t['b-owner'], body: {} })).status, 401);
});

test('merging and forgetting a customer keep and remove the messages with them', async () => {
  await says('9995551000020', 'أ'); await says('9995551000021', 'ب'); const [x, y] = [await find('9995551000020'), await find('9995551000021')];
  assert.equal((await agent('POST', `/contacts/${x.id}/merge`, { from: y.id })).status, 200); assert.deepEqual((await card(x.id)).messages.map((m) => m.body), ['أ', 'ب']);
  assert.equal((await agent('DELETE', `/contacts/${x.id}/accounts/${x.accounts[0].id}`)).status, 200); assert.equal((await card(x.id)).messages.length, 2);
  assert.equal((await owner('DELETE', `/contacts/${x.id}`)).status, 200); assert.equal((await s.db('SELECT 1 FROM support.external_messages WHERE contact_id = $1', [x.id])).rows.length, 0);
});

test('a new message rings the store\'s phones, without its text', async () => {
  const e = crypto.createECDH('prime256v1'); e.generateKeys(); const keys = { p256dh: e.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') };
  for (const who of ['a-agent', 'a-viewer', 'b-owner', 'boss']) await s.call('POST', '/api/devices', { token: w.t[who], body: { endpoint: `https://fcm.googleapis.com/fcm/send/${who}`, keys } });
  await s.db('DELETE FROM support.push_jobs'); let rang = []; const ring = async () => { rang = []; await s.db('UPDATE support.push_jobs SET due_at = now()'); await sendNotifications(s.pool, s.config, async (url) => { rang.push(url.split('/').pop()); return new Response(null, { status: 201 }); }); return rang; };
  await says('9995551000022', 'سري'); assert.deepEqual(await ring(), ['a-agent']); await says('9995551000022', 'x'); await agent('POST', `/contacts/${(await find('9995551000022')).id}/read`); assert.deepEqual(await ring(), [], 'already seen');
});

test('off by default, each side without the other, and a store that switches off sends nothing more', async () => {
  await s.host('PUT', '/tenants/c', { name: 'Store c' }); await s.host('PUT', '/tenants/c/members/c-owner', { name: 'c', role: 'owner' }); const token = await s.login('c', 'c-owner'); const get = async (path) => (await s.call('GET', path, { token })).status;
  assert.deepEqual([(await s.call('GET', '/api/me', { token })).body.sections.externalAuto, await get('/api/external/automatic'), await get('/api/external/contacts')], [false, 403, 200]);
  await s.host('PUT', '/tenants/c', { name: 'Store c', sections: { externalManual: false, externalAuto: true } }); assert.deepEqual([await get('/api/external/automatic'), await get('/api/external/contacts')], [200, 200]);
  assert.equal((await s.call('POST', '/api/external/contacts/00000000-0000-0000-0000-000000000000/open', { token, body: {} })).status, 403);
  const c = await find('9995551000011'); await agent('POST', `/contacts/${c.id}/messages`, { accountId: c.accounts[0].id, text: 'x' }); await s.host('PUT', '/tenants/a', { name: 'Store a', sections: { externalAuto: false } }); calls = []; await work();
  assert.equal(calls.length, 0); assert.deepEqual([(await last(c.id)).status, (await last(c.id)).reason], ['held', 'SECTION_OFF']); assert.equal((await report('auto-2')).reason, 'SECTION_OFF');
  assert.equal(await says('9995551000011', 'رسالة والقسم مغلق'), 200); assert.equal((await last(c.id)).body, 'رسالة والقسم مغلق', 'what a customer writes is never thrown away');
  assert.equal((await s.host('DELETE', '/tenants/a/channels/whatsapp')).body.removed, true);
});

test('the pretend provider never runs in production, and real use needs its secrets', () => {
  const base = { DATABASE_URL: 'x', JWT_SECRET: 'a'.repeat(32), WIDGET_SECRET: 'b'.repeat(32), INTEGRATION_KEY: 'c'.repeat(32) };
  assert.deepEqual(loadConfig(base).providers.map((p) => [p.id, p.problems.length]), [['whatsapp_cloud', 2], ['instagram_page', 2], ['messenger_page', 2]]);
  assert.throws(() => loadConfig({ ...base, PRETEND_PROVIDER: 'true', CHANNEL_SECRET: 'd'.repeat(32), NODE_ENV: 'production' })); for (const k of ['WHATSAPP_APP_SECRET', 'META_APP_SECRET']) assert.throws(() => loadConfig({ ...base, [k]: 'x' })); assert.throws(() => loadConfig({ ...base, CHANNEL_SECRET: 'short' }));
  assert.equal(loadConfig({ ...base, PRETEND_PROVIDER: 'true', CHANNEL_SECRET: 'd'.repeat(32) }).providers.length, 6);
});

test('no request in this file ended in an unexpected error', () => assert.deepEqual(s.errors, []));
