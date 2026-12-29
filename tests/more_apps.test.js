import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { start, world } from './helpers.js';
import { buildProviders } from '../src/providers/index.js';
import { kindOf } from '../src/providers/meta_page.js';
import { createAutomatic } from '../src/modules/automatic.js';

// Instagram and Messenger, with Meta played by this file in its documented shapes. No real account, name or address is used.
const env = { META_APP_SECRET: 'app-secret', META_VERIFY_TOKEN: 'verify-me', WHATSAPP_APP_SECRET: 'other', WHATSAPP_VERIFY_TOKEN: 'other' };
let calls = []; let answer; let n = 0; let people = {};
const ok = () => ({ status: 200, body: { recipient_id: 'x', message_id: `mid.${++n}` } });
const error = (code, error_subcode) => () => ({ status: 400, body: { error: { message: 'x', code, error_subcode } } });
const meta = async (url, req) => {
  const u = new URL(url); const call = { url: u, path: u.pathname, auth: req.headers?.authorization, body: req.body && JSON.parse(req.body) };
  if (u.hostname === 'graph.facebook.com' && !req.body && u.searchParams.has('fields')) { const who = people[u.pathname.split('/').pop()]; if (who instanceof Error) throw who; return new Response(JSON.stringify(who || { error: { code: 100 } }), { status: who ? 200 : 400 }); }
  calls.push(call); const r = answer(call); if (r instanceof Error) throw r; return new Response(Buffer.isBuffer(r.body) ? r.body : JSON.stringify(r.body), { status: r.status });
};
let s, w, auto;
const PAGE = { instagram: 'ig-a', messenger: 'page-a' };
before(async () => {
  s = await start({ providers: buildProviders(env, meta) }); w = await world(s); auto = createAutomatic(s.pool, s.config); answer = ok;
  for (const t of ['a', 'b']) {
    await s.host('PUT', `/tenants/${t}`, { name: `Store ${t}`, sections: { externalAuto: true } });
    assert.equal((await s.host('PUT', `/tenants/${t}/channels/instagram`, { provider: 'instagram_page', accountRef: `ig-${t}`, businessRef: `page-of-ig-${t}`, address: `store.${t}`, token: `ig-token-${t}` })).body.connected, true);
    assert.equal((await s.host('PUT', `/tenants/${t}/channels/messenger`, { provider: 'messenger_page', accountRef: `page-${t}`, address: `store.page.${t}`, token: `page-token-${t}` })).body.connected, true);
  }
});
after(() => s?.stop()); beforeEach(() => { calls = []; answer = ok; });

const send = async (app, event, { secret = 'app-secret', entry } = {}) => {
  const raw = JSON.stringify({ object: app === 'instagram' ? 'instagram' : 'page', entry: [{ id: PAGE[app], time: Date.now(), messaging: [event], ...entry }] });
  return (await fetch(`${s.url}/api/hooks/${app}_page`, { method: 'POST', body: raw, headers: { 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${crypto.createHmac('sha256', secret).update(raw).digest('hex')}` } })).status;
};
const from = (app, user, more, page = PAGE[app]) => ({ sender: { id: user }, recipient: { id: page }, timestamp: Date.now(), ...more });
const says = (app, user, text, more = {}, page) => send(app, from(app, user, { message: { mid: `in.${++n}`, text, ...more } }, page));
const as = (who) => (method, path, body) => s.call(method, `/api/external${path}`, { token: w.t[who], body });
const agentDo = (...a) => as('a-agent')(...a); const owner = (...a) => as('a-owner')(...a);
const list = async (q = '', who = 'a-agent') => (await as(who)('GET', `/contacts?${q}`)).body.contacts;
const card = async (id, who = 'a-agent') => (await as(who)('GET', `/contacts/${id}`)).body;
const cardOf = async (user) => { const r = (await s.db('SELECT contact_id FROM support.contact_accounts WHERE user_ref = $1', [user])).rows[0]; return r && card(r.contact_id); };
const last = async (id) => (await card(id)).messages.at(-1);
const work = async () => { await s.db('UPDATE support.external_messages SET due_at = now()'); await s.db('UPDATE support.contact_accounts SET look_up_at = now() WHERE look_up_at IS NOT NULL'); return auto.work(); };
const answerThem = (c, text) => agentDo('POST', `/contacts/${c.id}/messages`, { accountId: c.accounts[0].id, text });
const old = (user) => s.db("UPDATE support.contact_accounts SET last_in_at = now() - interval '25 hours' WHERE user_ref = $1", [user]);

test('only Meta gets in, and only to its own door', async () => {
  assert.equal(await says('instagram', 'u0', 'x', {}), 200);
  assert.equal(await send('instagram', from('instagram', 'u1', { message: { mid: 'x', text: 'x' } }), { secret: 'wrong' }), 401);
  const ask = async (app, token) => { const r = await fetch(`${s.url}/api/hooks/${app}?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=77`); return [r.status, await r.text()]; };
  assert.deepEqual(await ask('messenger_page', 'verify-me'), [200, '77']); assert.equal((await ask('instagram_page', 'no'))[0], 403);
  assert.equal(await send('messenger', from('messenger', 'u1', { message: { mid: 'x', text: 'x' } }, 'someone-else')), 200, 'a page we do not know is ignored');
  assert.equal(await cardOf('u1'), undefined);
});

test('a customer writes on each app, the service learns the name, and the store answers from one place', async () => {
  people = { ig1: { name: 'سارة أحمد', username: 'sara.demo' }, fb1: { first_name: 'علي', last_name: 'حسن' } };
  await says('instagram', 'ig1', 'هل عندكم قياس 38؟'); await says('messenger', 'fb1', 'متى يصل طلبي؟'); assert.equal((await cardOf('ig1')).name, 'زبون جديد'); await work();
  const [a, b] = [await cardOf('ig1'), await cardOf('fb1')]; assert.deepEqual([a.name, a.accounts[0].address, b.name, b.accounts[0].address], ['سارة أحمد', 'sara.demo', 'علي حسن', null]);
  assert.deepEqual((await list('app=instagram&q=sara')).map((c) => c.name), ['سارة أحمد']); assert.ok(!(await list('app=messenger')).some((c) => c.id === a.id));
  await answerThem(a, 'نعم متوفر'); await answerThem(b, 'غداً'); await work();
  const by = Object.fromEntries(calls.map((c) => [c.path, c])); const ig = by['/v26.0/page-of-ig-a/messages']; const fb = by['/v26.0/page-a/messages'];
  assert.deepEqual(ig.body, { recipient: { id: 'ig1' }, message: { text: 'نعم متوفر' } }); assert.equal(ig.auth, 'Bearer ig-token-a');
  assert.deepEqual(fb.body, { recipient: { id: 'fb1' }, messaging_type: 'RESPONSE', message: { text: 'غداً' } });
  assert.equal((await last(a.id)).status, 'accepted');
  assert.equal((await as('b-owner')('GET', `/contacts/${a.id}`)).status, 404);
});

test('delivered and read, by list, by moment and by message, never backwards', async () => {
  const [a, b] = [await cardOf('ig1'), await cardOf('fb1')]; const mid = async (c) => (await s.db("SELECT provider_message_id AS id FROM support.external_messages WHERE contact_id = $1 AND direction = 'out' ORDER BY created_at DESC LIMIT 1", [c.id])).rows[0].id;
  await send('messenger', from('messenger', 'fb1', { delivery: { mids: [await mid(b)], watermark: Date.now() } })); assert.equal((await last(b.id)).status, 'delivered');
  await send('messenger', from('messenger', 'fb1', { read: { watermark: Date.now() + 1000 } })); assert.equal((await last(b.id)).status, 'read');
  await send('messenger', from('messenger', 'fb1', { delivery: { mids: [await mid(b)] } })); assert.equal((await last(b.id)).status, 'read');
  await send('instagram', from('instagram', 'ig1', { read: { mid: 'unknown' } })); assert.equal((await last(a.id)).status, 'accepted');
  await send('instagram', from('instagram', 'ig1', { read: { mid: await mid(a) } })); assert.equal((await last(a.id)).status, 'read');
});

test('after 24 hours nothing goes, and a click on our link opens the window again', async () => {
  const a = await cardOf('ig1'); await old('ig1'); assert.equal((await answerThem(a, 'x')).body.error, 'WINDOW_CLOSED');
  assert.equal((await agentDo('POST', `/contacts/${a.id}/messages`, { accountId: a.accounts[0].id, readyTextId: 'on_the_way' })).body.error, 'WINDOW_CLOSED');
  assert.equal((await owner('POST', '/automatic/templates/on_the_way?app=instagram')).body.error, 'NO_TEMPLATES'); assert.equal((await owner('PUT', '/automatic?app=nothing', {})).body.error, 'UNKNOWN_APP');
  await send('instagram', from('instagram', 'ig1', { referral: { ref: 'spring-sale', source: 'SHORTLINK', type: 'OPEN_THREAD' } })); assert.equal((await answerThem(a, 'أهلاً من جديد')).status, 200);
  await old('ig1'); calls = []; await work(); assert.equal(calls.length, 0, 'closed again while it waited'); assert.deepEqual([(await last(a.id)).status, (await last(a.id)).reason], ['held', 'WINDOW_CLOSED']);
  await says('instagram', 'ig1', 'لحظة');
});

test('a text that the app would cut or refuse is stopped before it goes', async () => {
  const [a, b] = [await cardOf('ig1'), await cardOf('fb1')];
  assert.equal((await answerThem(a, 'ا'.repeat(501))).body.error, 'TOO_LONG', 'two bytes a letter'); assert.equal((await answerThem(a, 'ا'.repeat(500))).status, 200);
  assert.equal((await answerThem(b, 'ا'.repeat(2001))).body.error, 'TOO_LONG'); await work(); await work();
});

test('an answer given from the app itself is shown here once, and ours is not shown twice', async () => {
  await says('instagram', 'ig2', 'سؤال'); const c = await cardOf('ig2'); const echo = (mid, text) => send('instagram', { sender: { id: PAGE.instagram }, recipient: { id: 'ig2' }, timestamp: Date.now(), message: { mid, text, is_echo: true } });
  await echo('mid.phone', 'جواب من الهاتف'); await echo('mid.phone', 'جواب من الهاتف'); let all = (await card(c.id)).messages; assert.deepEqual(all.map((m) => [m.body, m.mine, m.elsewhere]), [['سؤال', false, false], ['جواب من الهاتف', true, true]]);
  assert.equal((await list('q=')).find((x) => x.id === c.id).unread, 0, 'it was read there');
  answer = (x) => { const r = ok(); return { ...r, late: echo(r.body.message_id, x.body.message.text) }; }; await answerThem(c, 'جواب من هنا'); await work(); await echo(`mid.${n}`, 'جواب من هنا');
  all = (await card(c.id)).messages; assert.equal(all.filter((m) => m.body === 'جواب من هنا').length, 1); assert.equal(all.at(-1).elsewhere, false);
  answer = () => new Error('lost'); await answerThem(c, 'ضاع الجواب'); await work(); assert.equal((await last(c.id)).status, 'unknown'); await echo('mid.late', 'ضاع الجواب'); assert.equal((await last(c.id)).status, 'accepted', 'the echo settles it');
  assert.equal((await owner('GET', '/automatic/apps')).body.apps.find((x) => x.app === 'instagram').usedToday, (await s.db("SELECT count(*)::int AS n FROM support.external_messages WHERE tenant_id = $1 AND app = 'instagram' AND direction = 'out' AND status NOT IN ('held','failed') AND body NOT LIKE '%الهاتف'", [w.tenants.a])).rows[0].n);
});

test('a message taken back loses its words and its picture', async () => {
  const part = (marker, d) => { const h = Buffer.from([0xff, marker, 0, 0]); h.writeUInt16BE(d.length + 2, 2); return Buffer.concat([h, d]); };
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8]), part(0xe1, Buffer.from('Exif\0\0GPS-SECRET')), part(0xc0, Buffer.from([8, 0, 30, 0, 40, 1, 1, 0x11, 0])), part(0xda, Buffer.from([1, 1, 0, 0, 63, 0])), Buffer.from([1, 2, 3, 0xff, 0xd9])]);
  const image = (url) => ({ type: 'image', payload: { url } }); await says('messenger', 'fb2', undefined, { mid: 'two', attachments: [image('https://scontent.fbcdn.net/1?sig=x'), image('https://scontent.fbcdn.net/2')] }); const c = await cardOf('fb2'); assert.equal(c.messages.length, 2);
  answer = () => ({ status: 200, body: jpeg }); await work(); assert.deepEqual((await card(c.id)).messages.map((m) => m.picture?.width), [40, 40]); assert.deepEqual(calls.map((x) => x.auth), [undefined, undefined], 'the token does not go to file servers');
  const m = (await card(c.id)).messages[0]; const bytes = (await s.picture(`/api/external/pictures/${m.id}`, { authorization: `Bearer ${w.t['a-agent']}` })).bytes; assert.ok(!bytes.toString('latin1').includes('GPS'));
  await says('messenger', 'fb2', undefined, { attachments: [image('https://evil.example/x')] }); calls = []; await work(); assert.equal(calls.length, 0); assert.equal((await last(c.id)).reason, 'MEDIA_HOST');
  await says('messenger', 'fb2', undefined, { attachments: [{ type: 'audio', payload: { url: 'https://scontent.fbcdn.net/a' } }] }); assert.deepEqual([(await last(c.id)).kind, (await last(c.id)).reason], ['other', 'audio']);
  await send('messenger', from('messenger', 'fb2', { message: { mid: 'two', is_deleted: true } })); const after = (await card(c.id)).messages; assert.deepEqual(after.slice(0, 2).map((x) => [x.reason, x.picture]), [['DELETED', null], ['DELETED', null]]);
  assert.equal((await s.picture(`/api/external/pictures/${m.id}`, { authorization: `Bearer ${w.t['a-agent']}` })).status, 404);
});

test('a link made for one customer brings their account to their card, once, and nobody else', async () => {
  await s.host('PUT', '/tenants/a/contacts/c-1', { name: 'منى', accounts: { whatsapp: '05551000031' } }); const c = (await list('q=منى'))[0];
  assert.equal((await agentDo('POST', `/contacts/${c.id}/links/instagram`)).body.error, 'NO_STORE_ACCOUNT'); await owner('PUT', '/store-accounts/instagram', { address: 'store.a' }); await owner('PUT', '/store-accounts/messenger', { address: 'store.page.a' });
  const { url } = (await agentDo('POST', `/contacts/${c.id}/links/instagram`)).body; const ref = new URL(url).searchParams.get('ref'); assert.match(url, /^https:\/\/ig\.me\/m\/store\.a\?ref=[a-z2-9]{24}$/);
  assert.equal((await agentDo('POST', `/contacts/${c.id}/links/instagram`)).body.url, url, 'the same link while it is good'); assert.equal((await agentDo('POST', `/contacts/${c.id}/links/whatsapp`)).body.error, 'NO_STORE_ACCOUNT');
  await says('instagram', 'ig-in-b', 'x', { referral: { ref } }, 'ig-b'); assert.equal((await card(c.id)).accounts.length, 1, 'useless in another store');
  await says('instagram', 'ig-mona', 'أنا منى', { referral: { ref } }); assert.deepEqual((await card(c.id)).accounts.map((x) => x.app).sort(), ['instagram', 'whatsapp']); assert.equal((await last(c.id)).body, 'أنا منى');
  await says('instagram', 'ig-friend', 'وصلني الرابط', { referral: { ref } }); assert.notEqual((await cardOf('ig-friend')).id, c.id, 'a forwarded link does not show her card to a friend');
  // Someone who had already written gets their own card joined to it, with what they said.
  await says('messenger', 'fb-mona', 'سؤال قديم'); const links = (await s.host('GET', '/tenants/a/links?customerRef=c-1')).body.links; const again = new URL(links.find((l) => l.app === 'messenger').url).searchParams.get('ref');
  await send('messenger', from('messenger', 'fb-mona', { referral: { ref: again, source: 'SHORTLINK', type: 'OPEN_THREAD' } })); assert.deepEqual((await card(c.id)).accounts.length, 3); assert.ok((await card(c.id)).messages.some((m) => m.body === 'سؤال قديم'));
  assert.ok(!(await s.host('GET', '/tenants/a/links')).body.links.some((l) => l.url.includes('ref=')));
  assert.equal((await as('a-viewer')('POST', `/contacts/${c.id}/links/messenger`)).status, 403); assert.equal((await as('b-owner')('POST', `/contacts/${c.id}/links/messenger`)).status, 404);
});

test('an account that staff had typed is the same customer, and two customers of the platform stay two', async () => {
  const typed = (await agentDo('POST', '/contacts', { name: 'هدى', app: 'instagram', address: 'huda.demo' })).body.contactId; people.ig7 = { name: 'Huda', username: 'Huda.Demo' };
  await says('instagram', 'ig7', 'مرحبا'); await work(); const c = await card(typed); assert.deepEqual([c.name, c.accounts.length, c.accounts[0].address, c.messages.length], ['هدى', 1, 'huda.demo', 1]); assert.equal((await answerThem(c, 'أهلاً')).status, 200);
  people.ig8 = new Error('down'); await says('instagram', 'ig8', 'x'); await work(); assert.equal((await cardOf('ig8')).name, 'زبون جديد'); people.ig8 = { name: 'نور', username: 'nour.demo' }; await work(); assert.equal((await cardOf('ig8')).name, 'نور', 'asked again later');
  await s.db("UPDATE support.contacts SET external_ref = 'p1' WHERE id = $1", [(await cardOf('ig8')).id]); await s.host('PUT', '/tenants/a/contacts/p2', { name: 'رنا', accounts: { messenger: 'rana.demo' } }); const rana = (await list('q=رنا'))[0].id;
  await owner('PUT', '/store-accounts/instagram', { address: 'store.a' }); const ref = new URL((await agentDo('POST', `/contacts/${rana}/links/instagram`)).body.url).searchParams.get('ref'); await says('instagram', 'ig8', 'y', { referral: { ref } }); assert.notEqual((await cardOf('ig8')).id, rana);
});

test('an event reaches the customer once: free where they are talking now, otherwise by the approved text', async () => {
  await owner('PUT', '/automatic?app=instagram', { automatic: { on_the_way: true, ask_rating: true } }); const event = (customerRef, contextRef, more) => s.host('POST', '/tenants/a/external-events', { event: 'on_the_way', customerRef, contextRef, ...more }).then((r) => r.body);
  await s.host('PUT', '/tenants/a/contacts/c-1', { name: 'منى', contextRef: 'o1', facts: { order_number: '1050', total: '25,000' } }); const c = (await list('q=منى'))[0]; await work(); await work(); calls = [];
  const done = await event('c-1', 'o1'); assert.deepEqual([done.sent, done.app], [true, 'instagram']); assert.equal((await event('c-1', 'o1')).deduped, true); await work(); assert.equal(calls.length, 1); assert.match(calls[0].body.message.text, /1050/); assert.equal((await last(c.id)).app, 'instagram');
  await old('ig-mona'); await s.host('PUT', '/tenants/a/contacts/c-1', { name: 'منى', contextRef: 'o2', facts: { order_number: '1051', total: '25,000' } }); const before = (await card(c.id)).messages.length; const no = await event('c-1', 'o2'); assert.deepEqual([no.sent, no.reason], [false, 'WINDOW_CLOSED']); assert.equal((await card(c.id)).messages.length, before, 'nothing left waiting');
  await says('instagram', 'ig-mona', 'توقف'); assert.equal((await event('c-1', 'o2')).reason, 'ASKED_TO_STOP'); assert.equal((await s.host('POST', '/tenants/a/external-events', { event: 'on_the_way', customerRef: 'c-1', contextRef: 'o2', app: 'telegram' })).status, 400);
  // Both at once: one message, whichever app gets it.
  await says('instagram', 'ig-mona', 'شكراً، أكملوا'); await s.host('PUT', '/tenants/a/contacts/c-1', { name: 'منى', contextRef: 'o3', facts: { order_number: '1052', total: '25,000' } }); await s.db("INSERT INTO support.auto_texts (tenant_id, app, event) VALUES ($1,'messenger','on_the_way')", [w.tenants.a]); await says('messenger', 'fb-mona', 'وأنا هنا أيضاً');
  const many = await Promise.all(Array.from({ length: 6 }, () => event('c-1', 'o3'))); assert.equal(new Set(many.map((r) => r.messageId)).size, 1, JSON.stringify(many));
});

test('a refused page stops its own app only', async () => {
  const [a, b] = [await cardOf('ig2'), await cardOf('fb1')]; await says('messenger', 'fb1', 'x'); await work(); await work();
  answer = (x) => (x.path.includes('page-a') ? error(190)() : ok()); await answerThem(b, 'x'); await answerThem(a, 'y'); await work(); assert.deepEqual([(await last(b.id)).reason, (await last(a.id)).status], ['CHANNEL_STOPPED', 'accepted']);
  const apps = Object.fromEntries((await owner('GET', '/automatic/apps')).body.apps.map((x) => [x.app, x])); assert.deepEqual([apps.messenger.channel.stoppedReason, apps.instagram.channel.stoppedReason, apps.whatsapp.channel, apps.instagram.templates, apps.whatsapp.templates], ['190', null, null, false, true]);
  await owner('PUT', '/automatic?app=messenger', { resume: true }); answer = error(10, 2018278); await answerThem(b, 'z'); await work(); assert.deepEqual([(await last(b.id)).status, (await last(b.id)).reason], ['failed', '2018278']);
  assert.deepEqual([kindOf(613), kindOf(190), kindOf(200, 1545041), kindOf(551), kindOf(10), kindOf(999)], ['later', 'account', 'no', 'no', 'account', 'no']);
  assert.equal((await s.host('PUT', '/tenants/b/channels/instagram', { provider: 'instagram_page', accountRef: 'x', token: 'x' })).body.error, 'INVALID_BUSINESS'); assert.ok(!JSON.stringify(apps).includes('token'));
});

test('get started and an unsupported message are not lost', async () => {
  await send('messenger', from('messenger', 'fb9', { postback: { title: 'ابدأ', payload: 'START' } })); assert.equal((await cardOf('fb9')).messages[0].body, 'ابدأ');
  await says('instagram', 'ig9', undefined, { is_unsupported: true }); assert.equal((await cardOf('ig9')).messages[0].reason, 'unsupported');
  await says('messenger', 'fb9', 'توقف'); assert.equal((await cardOf('fb9')).accounts[0].stoppedByCustomer, true);
});

test('no request in this file ended in an unexpected error', () => assert.deepEqual(s.errors, []));
