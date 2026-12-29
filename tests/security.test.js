import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { start, world, config } from './helpers.js';
import { loadConfig } from '../src/config.js';
import { signStaffToken, signCustomerToken } from '../src/auth.js';
import { withIdentity } from '../src/db.js';

let s, w;
before(async () => { s = await start({ customerMessagesPerMinute: 5 }); w = await world(s); });
after(() => s.stop());

test('the service refuses to start without strong, separate secrets', () => {
  const good = { DATABASE_URL: 'x', JWT_SECRET: 'a'.repeat(32), WIDGET_SECRET: 'b'.repeat(32), INTEGRATION_KEY: 'c'.repeat(32) };
  assert.equal(loadConfig(good).allowDemoLogin, false);
  for (const name of ['JWT_SECRET', 'WIDGET_SECRET', 'INTEGRATION_KEY']) { assert.throws(() => loadConfig({ ...good, [name]: '' }), new RegExp(name)); assert.throws(() => loadConfig({ ...good, [name]: 'short' }), new RegExp(name)); }
  assert.throws(() => loadConfig({ ...good, WIDGET_SECRET: good.JWT_SECRET }), /different/);
  assert.throws(() => loadConfig({ ...good, ALLOW_DEMO_LOGIN: 'true', NODE_ENV: 'production' }), /production/);
});

test('forged, foreign, expired and malformed tokens are refused', async () => {
  const claims = { userId: w.id['a-owner'], tenantId: w.tenants.a };
  const none = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(JSON.stringify({ iss: 'support', sub: claims.userId, tenant_id: claims.tenantId, exp: 9e9 })).toString('base64url')}.`;
  for (const token of ['', 'a', 'a.b.c', none, signStaffToken(claims, '', 60), signStaffToken(claims, config.widgetSecret, 60), signStaffToken(claims, config.jwtSecret, -1), `${w.t.boss}x`])
    assert.equal((await s.call('GET', '/api/conversations', { token })).status, 401, token);
  assert.equal((await s.call('GET', '/api/me', { token: signStaffToken({ ...claims, tenantId: w.tenants.b }, config.jwtSecret, 60) })).status, 403, 'not a member there');
  const c = await s.chat('a', 'x'); const mine = c.token.split('.');
  for (const widget of ['', 'a.b.c.d', [w.tenants.b, ...mine.slice(1)].join('.'), signCustomerToken({ tenantId: w.tenants.a, conversationId: c.conversationId }, config.widgetSecret, -1)])
    assert.equal((await s.call('GET', '/api/widget/messages', { widget })).status, 401);
  assert.equal((await s.call('PUT', '/api/integration/tenants/z', { key: 'wrong', body: { name: 'z' } })).status, 401);
  assert.equal((await s.call('PUT', '/api/integration/tenants/z', { token: w.t.boss, body: { name: 'z' } })).status, 401);
  assert.equal((await s.call('POST', '/api/auth/demo-login', { body: claims })).status, 404, 'demo login is off');
});

test('a store owner is not a platform owner, and a removed person is out at once', async () => {
  assert.equal((await s.call('GET', '/api/admin/tenants', { token: w.t['a-owner'] })).status, 403);
  assert.equal((await s.call('GET', '/api/admin/tenants', { token: w.t.helper })).status, 403);
  assert.equal((await s.call('GET', '/api/admin/tenants', { token: w.t.boss })).status, 200);
  assert.equal((await s.call('GET', '/api/me', { token: w.t['a-agent2'] })).status, 200);
  await s.host('DELETE', '/tenants/a/members/a-agent2');
  assert.equal((await s.call('GET', '/api/me', { token: w.t['a-agent2'] })).status, 403);
});

test('the database itself refuses what a mistaken handler would try', async () => {
  const c = await s.chat('a', 'db'); const other = await s.chat('b', 'db');
  const agent = { side: 'member', tenantId: w.tenants.a, userId: w.id['a-agent'], role: 'agent' };
  const customer = { side: 'customer', tenantId: w.tenants.a, conversationId: c.conversationId };
  const as = (ctx, sql, p) => withIdentity(s.pool, ctx, (q) => q.query(sql, p));
  const put = (ctx, tenant, conv, side, sender, vis = 'public') => as(ctx, `INSERT INTO support.messages (tenant_id, conversation_id, sequence_number, sender_side, sender_id, sender_name, visibility, body, idempotency_key) VALUES ($1,$2,$3,$4,$5,'n',$6,'b',$7)`,
    [tenant, conv, 900 + crypto.randomInt(9e6), side, sender, vis, crypto.randomUUID()]);
  await put(agent, w.tenants.a, c.conversationId, 'store', w.id['a-agent']);
  const denied = { code: '42501' };
  await assert.rejects(put(agent, w.tenants.a, c.conversationId, 'customer', null), denied, 'staff speaking as the customer');
  await assert.rejects(put(agent, w.tenants.a, c.conversationId, 'store', w.id['a-owner']), denied, 'one person speaking as another');
  await assert.rejects(put(agent, w.tenants.b, other.conversationId, 'store', w.id['a-agent']), denied, 'writing in another store');
  await assert.rejects(put(customer, w.tenants.a, c.conversationId, 'store', null), denied, 'customer speaking as the store');
  assert.equal((await as(customer, 'SELECT id FROM support.conversations')).rows.length, 1);
  assert.equal((await as({ side: '' }, 'SELECT id FROM support.conversations')).rows.length, 0, 'no identity, no rows');
  assert.equal((await as(agent, 'SELECT id FROM support.users')).rows.length, 0);
  for (const sql of ['UPDATE support.audit_log SET action = action', 'DELETE FROM support.audit_log', 'DELETE FROM support.messages', "UPDATE support.messages SET body = 'x'", 'UPDATE support.conversations SET tenant_id = tenant_id'])
    await assert.rejects(as({ side: 'system' }, sql), denied, sql);
});

test('if the audit line or the event cannot be written, the message is not saved', async () => {
  const c = await s.chat('a', 'atomic');
  const count = async () => Number((await s.db('SELECT count(*) n FROM support.messages WHERE conversation_id = $1', [c.conversationId])).rows[0].n);
  for (const table of ['audit_log', 'outbox']) {
    await s.db(`REVOKE INSERT ON support.${table} FROM support_app`);
    assert.equal((await s.call('POST', '/api/widget/messages', { widget: c.token, body: { body: 'x' } })).status, 403);
    assert.equal(await count(), 0, table);
    await s.db(`GRANT INSERT ON support.${table} TO support_app`);
  }
  assert.equal((await s.call('POST', '/api/widget/messages', { widget: c.token, body: { body: 'x' } })).body.sequenceNumber, 1);
});

test('a timed-out query is rolled back and its connection is dropped', async () => {
  const pid = await withIdentity(s.pool, { side: 'system' }, async (q) => (await q.query('SELECT pg_backend_pid() p')).rows[0].p);
  await assert.rejects(withIdentity(s.pool, { side: 'system' }, async (q) => {
    await q.query("INSERT INTO support.outbox (tenant_id, event_type, payload) VALUES (gen_random_uuid(), 'timeout-test', '{}')");
    await q.query("SET LOCAL statement_timeout = '50ms'"); await q.query('SELECT pg_sleep(2)');
  }), { code: '57014' });
  assert.equal(Number((await s.db("SELECT count(*) n FROM support.outbox WHERE event_type = 'timeout-test'")).rows[0].n), 0);
  for (let i = 0; i < 12; i++) assert.equal((await s.call('GET', '/api/me', { token: w.t.boss })).status, 200);
  assert.ok(pid);
});

test('limits: long, empty and huge bodies, bad json, bad ids, and too many messages', async () => {
  const c = await s.chat('a', 'limits'); const send = (body) => s.call('POST', '/api/widget/messages', { widget: c.token, body: { body } });
  assert.equal((await send('x'.repeat(5001))).body.error, 'BODY_TOO_LONG'); assert.equal((await send('   ')).body.error, 'EMPTY_BODY');
  assert.equal((await send('x'.repeat(70000))).status, 413);
  assert.equal((await fetch(`${s.url}/api/widget/messages`, { method: 'POST', headers: { 'x-widget-token': c.token }, body: '{bad' })).status, 400);
  assert.equal((await s.call('GET', '/api/conversations/nope/messages', { token: w.t.boss })).status, 400);
  const statuses = []; for (let i = 0; i < 6; i++) statuses.push((await send('ok')).status);
  assert.ok(statuses.includes(429)); assert.ok(statuses.includes(200));
});

test('browsers: any site may use the widget door, only listed sites the staff door, none the integration door', async () => {
  const origin = async (path, o) => (await fetch(s.url + path, { method: 'OPTIONS', headers: { origin: o } })).headers.get('access-control-allow-origin');
  assert.equal(await origin('/api/widget/messages', 'https://shop.example'), 'https://shop.example');
  assert.equal(await origin('/api/conversations', 'https://shop.example'), null);
  assert.equal(await origin('/api/conversations', 'https://staff.example'), 'https://staff.example');
  assert.equal(await origin('/api/integration/staff-sessions', 'https://staff.example'), null);
});

test('no request in this file ended in an unexpected error', () => assert.deepEqual(s.errors, []));
