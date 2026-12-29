// Tests run against a real Postgres. Without one they fail, they are never skipped.
import http from 'node:http';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import pg from 'pg';
import { createApp } from '../src/app.js';
import { builtInApps } from '../src/apps/index.js';
import { buildProviders } from '../src/providers/index.js';

const base = process.env.TEST_DATABASE_URL;
if (!base) throw new Error('Set TEST_DATABASE_URL to a Postgres server where the tests may create databases');
const at = (db) => { const u = new URL(base); u.pathname = `/${db}`; return u.href; };

export const config = { jwtSecret: 'j'.repeat(32), widgetSecret: 'w'.repeat(32), integrationKey: 'i'.repeat(32), webhookUrl: '', webhookSecret: 's'.repeat(32), allowedOrigins: ['https://staff.example'],
  allowDemoLogin: false, staffTokenTtlSec: 600, customerTokenTtlSec: 600, firstResponseMinutes: 5, resolutionMinutes: 240, customerMessagesPerMinute: 1000, apps: builtInApps, defaultCountryCode: '999', push: null, platformUrl: '', publicUrl: 'https://service.example', providers: buildProviders({}), channelSecret: 'c'.repeat(32) };

export async function start(overrides = {}) {
  const name = `support_test_${crypto.randomBytes(5).toString('hex')}`;
  const root = new pg.Client({ connectionString: base }); await root.connect();
  await root.query(`CREATE DATABASE ${name}`);
  try { execFileSync(process.execPath, ['scripts/migrate.js'], { env: { ...process.env, DATABASE_URL: at(name) }, stdio: ['ignore', 'ignore', 'inherit'] }); } catch (e) { await root.end(); throw e; }
  const pool = new pg.Pool({ connectionString: at(name), max: 5, connectionTimeoutMillis: 5000 });
  pool.on('error', () => {}); // dropping the test database cuts idle connections
  const errors = [];
  const cfg = { ...config, ...overrides };
  const server = http.createServer(createApp(pool, cfg, { error: (...a) => errors.push(a) }));
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, { token, widget, key, body, headers } = {}) => {
    const res = await fetch(url + path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { 'content-type': 'application/json',
      ...(token && { authorization: `Bearer ${token}` }), ...(widget && { 'x-widget-token': widget }), ...(key && { 'x-integration-key': key }), 'idempotency-key': crypto.randomUUID(), ...headers } });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
  };
  const upload = async (path, bytes, headers, type = 'image/jpeg') => {
    const res = await fetch(url + path, { method: 'POST', body: bytes, headers: { 'content-type': type, ...headers } });
    return { status: res.status, body: await res.json() };
  };
  const picture = async (path, headers) => { const res = await fetch(url + path, { headers }); return { status: res.status, headers: res.headers, bytes: Buffer.from(await res.arrayBuffer()) }; };
  const host = (method, path, body) => call(method, `/api/integration${path}`, { key: cfg.integrationKey, body });
  const login = async (tenantRef, userRef) => (await host('POST', '/staff-sessions', { tenantRef, userRef })).body.token;
  const chat = async (tenantRef, customerRef, contextRef) => (await host('POST', '/customer-sessions', { tenantRef, customerRef, customerName: 'Customer', contextRef })).body;
  return { pool, url, call, upload, picture, host, login, chat, config: cfg, errors,
    db: (sql, p) => pool.query(sql, p), // as the login role; on a superuser this bypasses the policies, for checking only
    stop: async () => { server.closeAllConnections(); await new Promise((ok) => server.close(ok)); await pool.end(); await root.query(`DROP DATABASE ${name} WITH (FORCE)`); await root.end(); } };
}

// Two stores and the platform, the people every test needs.
export async function world(s) {
  await s.host('PUT', '/tenants/hq', { name: 'Platform', type: 'platform' });
  for (const t of ['a', 'b']) await s.host('PUT', `/tenants/${t}`, { name: `Store ${t}` });
  const people = [['hq', 'boss', 'owner'], ['hq', 'helper', 'agent'], ['a', 'a-owner', 'owner'], ['a', 'a-admin', 'admin'], ['a', 'a-agent', 'agent'], ['a', 'a-agent2', 'agent'], ['a', 'a-viewer', 'viewer'], ['b', 'b-owner', 'owner']];
  const t = {}; const id = {};
  for (const [tenant, ref, role] of people) { id[ref] = (await s.host('PUT', `/tenants/${tenant}/members/${ref}`, { name: ref, role })).body.userId; t[ref] = await s.login(tenant, ref); }
  const tenants = Object.fromEntries((await s.db('SELECT external_ref, id FROM support.tenants')).rows.map((r) => [r.external_ref, r.id]));
  return { t, id, tenants };
}
