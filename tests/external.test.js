import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { start, world } from './helpers.js';
import { withIdentity } from '../src/db.js';
import { builtInApps } from '../src/apps/index.js';
import whatsapp from '../src/apps/whatsapp.js';
import instagram from '../src/apps/instagram.js';
import messenger from '../src/apps/messenger.js';

// Numbers here are invented, under a country code that does not exist.
const pigeon = { id: 'pigeon', label: 'Pigeon', carriesText: true, address: { label: 'loft', hint: '', clean: (v) => (/^loft-\d+$/.test(v) ? v : null) }, chatLink: (a, t) => `https://pigeon.example/${a}?m=${encodeURIComponent(t)}` };
let s, w;
before(async () => { s = await start({ apps: [...builtInApps, pigeon] }); w = await world(s); });
after(() => s.stop());
const as = (who) => (method, path, body, headers) => s.call(method, `/api/external${path}`, { token: w.t[who], body, headers });
const agent = (...a) => as('a-agent')(...a); const owner = (...a) => as('a-owner')(...a);
const newCard = async (name, app, address) => (await agent('POST', '/contacts', { name, app, address })).body.contactId;
const card = async (id, who = 'a-agent') => (await as(who)('GET', `/contacts/${id}`)).body;

test('addresses: typed any usual way, stored one way, nonsense refused', () => {
  const wa = (v, defaultCountryCode = '999') => whatsapp.address.clean(v, { defaultCountryCode });
  for (const v of ['0555 000 0001', '٠٥٥٥٠٠٠٠٠٠١', '+999 555 000 0001', '00999-555-0000001', '9995550000001']) assert.equal(wa(v), '9995550000001', v);
  assert.equal(wa('05550000001', ''), null, 'a local number without a country');
  for (const v of ['', '12', 'hello', '+0123456789', '05550000001<b>', '1'.repeat(16)]) assert.equal(wa(v), null, v);
  for (const v of ['@My.Shop', 'https://www.instagram.com/my.shop/?hl=ar', 'ig.me/m/my.shop']) assert.equal(instagram.address.clean(v), 'my.shop', v);
  for (const v of ['', 'a b', '.x', 'x.', 'a/../b c', 'é', 'a'.repeat(31)]) assert.equal(instagram.address.clean(v), null, v);
  for (const v of ['My.Page', 'https://facebook.com/my.page', 'm.me/my.page?ref=1']) assert.equal(messenger.address.clean(v), 'my.page', v);
  for (const v of ['', 'abc', 'https://facebook.com/profile.php?id=1', 'javascript:alert(1)']) assert.equal(messenger.address.clean(v), null, v);
});

test('the platform saves a customer and an order, staff pick a text and WhatsApp opens with it written', async () => {
  const put = await s.host('PUT', '/tenants/a/contacts/cust-1', { name: 'سارة', accounts: { whatsapp: '05550000001', instagram: '@sara.x' }, contextRef: 'o-1', facts: { order_number: '1042', total: '25,000', secret: 'x' } });
  assert.deepEqual(put.body.skipped, []);
  const c = await card(put.body.contactId);
  assert.deepEqual([c.name, c.accounts.map((a) => a.app), c.contexts], ['سارة', ['whatsapp', 'instagram'], [{ ref: 'o-1', orderNumber: '1042' }]]);
  const { text, missing } = (await agent('POST', `/contacts/${c.id}/preview`, { readyTextId: 'on_the_way', contextRef: 'o-1' })).body;
  assert.ok(text.includes('سارة') && text.includes('1042') && text.includes('Store a') && text.includes('25,000')); assert.deepEqual(missing, []);
  const wa = (await agent('POST', `/contacts/${c.id}/open`, { accountId: c.accounts[0].id, text, contextRef: 'o-1' })).body;
  const url = new URL(wa.url);
  assert.deepEqual([url.host, url.pathname, url.searchParams.get('text'), wa.carriesText], ['wa.me', '/9995550000001', text, true]);
  const ig = (await agent('POST', `/contacts/${c.id}/open`, { accountId: c.accounts[1].id, text })).body;
  assert.deepEqual([ig.url, ig.carriesText, ig.profileUrl], ['https://ig.me/m/sara.x', false, 'https://www.instagram.com/sara.x/']);
  const log = (await card(c.id)).log;
  assert.deepEqual(log.map((l) => [l.app, l.actorName, l.body, l.saidSent]), [['instagram', 'a-agent', text, null], ['whatsapp', 'a-agent', text, null]], 'opened, and nothing says it arrived');
});

test('a blank with no fact stays visible, is named, and cannot be sent', async () => {
  const id = await newCard('علي', 'whatsapp', '05550000002'); const c = await card(id);
  const { text, missing } = (await agent('POST', `/contacts/${id}/preview`, { readyTextId: 'order_received' })).body;
  assert.deepEqual(missing.sort(), ['المبلغ', 'رقم_الطلب'].sort());
  assert.equal((await agent('POST', `/contacts/${id}/open`, { accountId: c.accounts[0].id, text })).body.error, 'BLANK_LEFT');
  assert.equal((await agent('POST', `/contacts/${id}/open`, { accountId: c.accounts[0].id, text: ' ' })).body.error, 'EMPTY_BODY');
});

test('a second tap is one line in the log, and only the one who opened it says whether it was sent', async () => {
  const id = await newCard('مرة', 'whatsapp', '05550000003'); const accountId = (await card(id)).accounts[0].id;
  const headers = { 'idempotency-key': 'tap-1' }; const tap = (text) => agent('POST', `/contacts/${id}/open`, { accountId, text }, headers);
  const [x, y] = await Promise.all([tap('مرحبا'), tap('مرحبا')]);
  assert.equal(x.body.logId, y.body.logId); assert.equal((await tap('غيرها')).status, 409); assert.equal((await card(id)).log.length, 1);
  assert.equal((await owner('PATCH', `/log/${x.body.logId}`, { sent: true })).status, 404);
  assert.equal((await agent('PATCH', `/log/${x.body.logId}`, { sent: true })).status, 200);
  assert.equal((await card(id)).log[0].saidSent, true);
});

test('one number is one card: staff find it, may merge, and a shared name alone merges nothing', async () => {
  const [one, two] = [await newCard('نور', 'whatsapp', '05550000004'), await newCard('نور', 'instagram', 'noor.x')];
  assert.notEqual(one, two);
  assert.deepEqual((await agent('POST', '/contacts', { name: 'غيره', app: 'whatsapp', address: '+999 5550000004' })).body, { contactId: one, existing: true });
  const held = (await agent('POST', `/contacts/${one}/accounts`, { app: 'instagram', address: '@noor.x' })).body.heldBy;
  assert.deepEqual(held, { contactId: two, name: 'نور' });
  const ig = (await card(two)).accounts[0].id; await agent('POST', `/contacts/${two}/open`, { accountId: ig, text: 'قبل الدمج' });
  assert.equal((await agent('POST', `/contacts/${one}/merge`, { from: two })).status, 200);
  const merged = await card(one);
  assert.deepEqual([merged.accounts.map((a) => a.app).sort(), merged.log[0].body], [['instagram', 'whatsapp'], 'قبل الدمج']);
  assert.equal((await agent('GET', `/contacts/${two}`)).status, 404);
  const [p, q] = [await s.host('PUT', '/tenants/a/contacts/p', { name: 'p' }), await s.host('PUT', '/tenants/a/contacts/q', { name: 'q' })];
  assert.equal((await agent('POST', `/contacts/${p.body.contactId}/merge`, { from: q.body.contactId })).status, 409);
});

test('the platform takes over a card staff typed first, and a bad number never blocks an order', async () => {
  const typed = await newCard('حسن', 'whatsapp', '05550000005');
  const put = await s.host('PUT', '/tenants/a/contacts/cust-5', { name: 'حسن علي', accounts: { whatsapp: '9995550000005' } });
  assert.equal(put.body.contactId, typed);
  const other = (await s.host('PUT', '/tenants/a/contacts/cust-6', { name: 'أخوه', accounts: { whatsapp: '9995550000005', messenger: 'x' }, contextRef: 'o', facts: {} })).body;
  assert.notEqual(other.contactId, typed);
  assert.deepEqual(other.skipped, [{ app: 'whatsapp', reason: 'ADDRESS_ON_ANOTHER_CARD' }, { app: 'messenger', reason: 'INVALID_ADDRESS' }]);
});

test('customers and numbers stay with their store', async () => {
  const id = await newCard('سر', 'whatsapp', '05550000006'); const accountId = (await card(id)).accounts[0].id;
  for (const who of ['b-owner', 'boss', 'helper']) {
    assert.equal((await as(who)('GET', `/contacts/${id}`)).status, 404, who);
    assert.equal((await as(who)('POST', `/contacts/${id}/open`, { accountId, text: 'x' })).status, 404, who);
    assert.deepEqual((await as(who)('GET', '/contacts?q=0006')).body.contacts, [], who);
  }
  const b = (await as('b-owner')('POST', '/contacts', { name: 'عند ب', app: 'whatsapp', address: '05550000006' })).body;
  assert.equal(b.existing, false, 'the same person can be a customer of two stores, and neither learns of the other');
  assert.equal((await as('b-owner')('POST', `/contacts/${b.contactId}/merge`, { from: id })).status, 404);
  const member = { side: 'member', tenantId: w.tenants.b, userId: w.id['b-owner'], role: 'owner' };
  for (const t of ['contacts', 'contact_accounts', 'contact_contexts', 'external_log']) assert.equal((await withIdentity(s.pool, member, (q) => q.query(`SELECT * FROM support.${t} WHERE tenant_id = $1`, [w.tenants.a]))).rows.length, 0, t);
  await assert.rejects(withIdentity(s.pool, { ...member, tenantId: w.tenants.a, userId: w.id['a-agent'], role: 'agent' }, (q) => q.query(`INSERT INTO support.external_log (tenant_id, contact_id, app, address, actor_id, actor_name, body, idempotency_key) VALUES ($1,$2,'whatsapp','1',$3,'n','b','k')`, [w.tenants.a, id, w.id['a-owner']])), { code: '42501' }, 'a line in another person\'s name');
});

test('ready texts: managers word them, a wrong blank is refused, and the original comes back', async () => {
  assert.equal((await agent('PUT', '/ready-texts/delivered', { title: 'x', body: 'x' })).status, 403);
  assert.equal((await owner('PUT', '/ready-texts/delivered', { title: 'شكر', body: '{{كلمة_السر}}' })).body.error, 'UNKNOWN_VARIABLE');
  assert.equal((await owner('PUT', '/ready-texts/delivered', { title: 'شكر', body: 'شكراً {{اسم_الزبون}}' })).status, 200);
  const { id } = (await owner('POST', '/ready-texts', { title: 'عرض', body: 'أهلاً' })).body;
  const list = async (who = 'a-owner') => (await as(who)('GET', '/ready-texts')).body.readyTexts;
  let mine = await list(); assert.equal(mine.length, 10); const row = mine.find((t) => t.key === 'delivered'); assert.deepEqual([row.title, row.changed], ['شكر', true]);
  assert.equal((await list('b-owner')).length, 9, 'another store keeps its own');
  await owner('DELETE', `/ready-texts/${row.id}`); await owner('DELETE', `/ready-texts/${id}`);
  mine = await list(); assert.equal(mine.length, 9); assert.notEqual(mine.find((t) => t.key === 'delivered').title, 'شكر');
});

test('search finds a customer by name, local number, part of it, account and order', async () => {
  await s.host('PUT', '/tenants/a/contacts/find', { name: 'زينب', accounts: { whatsapp: '05550123456', instagram: 'zz.top' }, contextRef: 'o-77', facts: { order_number: 'A-77' } });
  for (const q of ['زين', '05550123456', '0555012', '+999 5550123456', 'zz.t', 'A-77']) assert.deepEqual((await agent('GET', `/contacts?q=${encodeURIComponent(q)}`)).body.contacts.map((c) => c.name), ['زينب'], q);
  const seen = []; let cursor = ''; do { const r = (await agent('GET', `/contacts?limit=3${cursor && `&cursor=${cursor}`}`)).body; seen.push(...r.contacts.map((c) => c.id)); cursor = r.nextCursor; } while (cursor);
  assert.equal(new Set(seen).size, seen.length); assert.equal(seen.length, (await agent('GET', '/contacts?limit=50')).body.contacts.length);
});

test('a viewer looks and does not write; forgetting a customer removes their numbers and history', async () => {
  const id = await newCard('للنسيان', 'whatsapp', '05550000007'); const accountId = (await card(id)).accounts[0].id; await agent('POST', `/contacts/${id}/open`, { accountId, text: 'x' });
  assert.equal((await as('a-viewer')('GET', `/contacts/${id}`)).status, 200);
  assert.equal((await as('a-viewer')('POST', `/contacts/${id}/open`, { accountId, text: 'x' })).status, 403);
  assert.equal((await agent('DELETE', `/contacts/${id}`)).status, 403); assert.equal((await owner('DELETE', `/contacts/${id}`)).status, 200);
  for (const t of ['contact_accounts', 'external_log']) assert.equal((await s.db(`SELECT 1 FROM support.${t} WHERE contact_id = $1`, [id])).rows.length, 0, t);
  assert.equal((await s.db("SELECT 1 FROM support.audit_log WHERE after_json::text LIKE '%5550000007%' OR before_json::text LIKE '%5550000007%'")).rows.length, 0, 'the audit trail holds no numbers');
});

test('links on the store page let the customer write first', async () => {
  assert.equal((await agent('PUT', '/store-accounts/whatsapp', { address: '05550000008' })).status, 403);
  await owner('PUT', '/store-accounts/whatsapp', { address: '05550000008' }); await owner('PUT', '/store-accounts/messenger', { address: 'store.a' });
  const links = async () => (await s.host('GET', '/tenants/a/links?text=hi%20there')).body.links;
  assert.deepEqual((await links()).map((l) => l.url), ['https://m.me/store.a', 'https://wa.me/9995550000008?text=hi%20there']);
  await owner('PUT', '/store-accounts/messenger', { address: '' }); assert.equal((await links()).length, 1);
});

test('a new app is one file: nothing else changes', async () => {
  assert.ok((await agent('GET', '/apps')).body.apps.some((a) => a.id === 'pigeon'));
  const id = await newCard('برج', 'pigeon', 'loft-7'); const c = await card(id);
  assert.equal((await agent('POST', `/contacts/${id}/open`, { accountId: c.accounts[0].id, text: 'سلام' })).body.url, `https://pigeon.example/loft-7?m=${encodeURIComponent('سلام')}`);
  assert.equal((await agent('POST', '/contacts', { name: 'x', app: 'telegraph', address: 'x' })).body.error, 'UNKNOWN_APP');
});

test('each section works without the other', async () => {
  const sections = (v) => s.host('PUT', '/tenants/b', { name: 'Store b', sections: v }); const token = w.t['b-owner'];
  const status = async () => [(await s.call('GET', '/api/conversations', { token })).status, (await s.call('GET', '/api/external/contacts', { token })).status];
  const chat = await s.chat('b', 'c');
  await sections({ internal: false }); assert.deepEqual(await status(), [403, 200]); assert.equal((await s.call('GET', '/api/widget/messages', { widget: chat.token })).status, 403);
  await s.host('PUT', '/tenants/b', { name: 'Store b' }); assert.deepEqual(await status(), [403, 200], 'an update that does not mention sections keeps them');
  await sections({ internal: true, externalManual: false }); assert.deepEqual(await status(), [200, 403]);
  assert.deepEqual((await s.call('GET', '/api/me', { token })).body.sections, { internal: true, externalManual: false, externalAuto: false });
  assert.equal((await s.host('PUT', '/tenants/b', { name: 'Store b', sections: { internal: 'no' } })).status, 400);
  await sections({ externalManual: true });
});

test('no request in this file ended in an unexpected error', () => assert.deepEqual(s.errors, []));
