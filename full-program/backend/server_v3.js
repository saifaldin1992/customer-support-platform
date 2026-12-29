// Full Program - Backend Server v3 - CANONICAL entry point (Round 3)
// Run: node backend/server_v3.js  (server.js is legacy v1, kept for history, do NOT use)
// Round 2 + Round 3: Real JWT + DB membership (source of truth) + Widget issuance + Admin Tenants
import http from 'node:http';
import { Pool } from 'pg';
import { resolveContext, withTenant } from './lib/tenant_router.js';
import { sendMessage, createTicket } from './lib/api.js';
import { verifyJwt, signJwt, verifyWidgetToken } from './lib/auth.js';
import { listTenants, createTenant } from './lib/admin.js';
import { getMembership, getTenantStatus } from './lib/membership_v2.js';
import { issueWidgetToken } from './lib/widget_issue_v2.js';

const JWT_SECRET = process.env.JWT_SECRET || '';
if (!JWT_SECRET) console.warn('WARN: JWT_SECRET not set - JWT auth will reject all tokens.');
const WIDGET_SECRET = process.env.WIDGET_SECRET || JWT_SECRET || 'dev-widget-secret-change-me';
const pool = new Pool({ connectionString: process.env.DATABASE_URL || 'postgres://postgres:postgres@localhost:5432/support', max: 10 });
function json(res, code, data) { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(data)); }
async function readBody(req) { let s=''; for await (const c of req) s+=c; return s ? JSON.parse(s) : {}; }
function authHeader(req) { const h = req.headers['authorization'] || ''; return h.startsWith('Bearer ') ? h.slice(7) : ''; }

async function staffCtx(req) {
  const claims = verifyJwt(authHeader(req), JWT_SECRET);
  let role = claims.role;
  if (claims.demo === true) {
    if (process.env.ALLOW_DEMO_LOGIN !== 'true') throw new Error('DEMO_TOKEN_NOT_ALLOWED');
  } else {
    const status = await getTenantStatus(pool, claims.tenantId);
    if (status === null) throw new Error('TENANT_NOT_FOUND');
    if (status !== 'active') throw new Error('TENANT_NOT_ACTIVE:' + status);
    const m = await getMembership(pool, claims.tenantId, claims.userId);
    if (!m) throw new Error('NOT_A_MEMBER_OF_TENANT');
    role = m.role;
  }
  return resolveContext({ 'x-tenant-id': claims.tenantId, 'x-scope': claims.scope, 'x-request-id': req.headers['x-request-id'], 'idempotency-key': req.headers['idempotency-key'] }, claims.userId, [{ tenantId: claims.tenantId, role }]);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://localhost');
    if (url.pathname === '/health') return json(res, 200, { ok: true });
    if (url.pathname === '/api/config' && req.method === 'GET') return json(res, 200, { apiBase: '', allowDemoLogin: process.env.ALLOW_DEMO_LOGIN === 'true' });
    if (url.pathname === '/api/auth/demo-login' && req.method === 'POST') {
      if (process.env.ALLOW_DEMO_LOGIN !== 'true') return json(res, 403, { error: 'DEMO_LOGIN_DISABLED' });
      const body = await readBody(req);
      const tenantId = body.tenantId, role = body.role || 'agent';
      if (!tenantId) return json(res, 400, { error: 'MISSING_TENANT_ID' });
      if (!['owner','admin','agent','viewer'].includes(role)) return json(res, 400, { error: 'INVALID_ROLE' });
      const token = signJwt({ sub: body.userId || '00000000-0000-0000-0000-000000000001', tenant_id: tenantId, role, scope: body.scope || 'store', iss: 'support-platform', demo: true, exp: Math.floor(Date.now()/1000) + 3600 }, JWT_SECRET);
      return json(res, 200, { token, tokenType: 'Bearer' });
    }
    if (url.pathname === '/api/widget/messages' && req.method === 'POST') {
      const body = await readBody(req);
      let w;
      try { w = verifyWidgetToken(req.headers['x-widget-token'], WIDGET_SECRET); }
      catch (e) { return json(res, 401, { error: String(e.message) }); }
      if (body.conversationId && body.conversationId !== w.conversationId) return json(res, 403, { error: 'WIDGET_CONVERSATION_MISMATCH' });
      const ctx = { userId: 'customer', tenantId: w.tenantId, role: 'customer', scope: 'store', requestId: req.headers['x-request-id'] || crypto.randomUUID(), idempotencyKey: req.headers['idempotency-key'] };
      const out = await sendMessage(pool, ctx, { conversationId: w.conversationId, body: body.body, senderType: 'customer' });
      return json(res, 200, out);
    }
    if (url.pathname === '/api/widget/token' && req.method === 'POST') {
      let wctx;
      try { wctx = await staffCtx(req); } catch (e) { return json(res, 401, { error: String(e.message) }); }
      const body = await readBody(req);
      try { return json(res, 201, await issueWidgetToken(pool, wctx, body, WIDGET_SECRET)); } catch (e) { return json(res, 403, { error: String(e.message) }); }
    }
    let ctx;
    try { ctx = await staffCtx(req); } catch (e) { return json(res, 401, { error: String(e.message) }); }
    if (url.pathname === '/api/conversations' && req.method === 'GET') {
      const r = await withTenant(pool, ctx, async (client) => { const q = await client.query('SELECT tenant_id, id, scope, channel, status, sla_breached, created_at FROM conversations ORDER BY updated_at DESC LIMIT 50'); return q.rows; });
      return json(res, 200, { conversations: r });
    }
    if (url.pathname === '/api/messages' && req.method === 'POST') {
      const body = await readBody(req);
      const out = await sendMessage(pool, ctx, { conversationId: body.conversationId, body: body.body, senderType: body.senderType || 'agent' });
      return json(res, 200, out);
    }
    if (url.pathname === '/api/tickets' && req.method === 'POST') {
      const body = await readBody(req);
      const out = await createTicket(pool, ctx, { title: body.title, priority: body.priority, conversationIds: body.conversationIds });
      return json(res, 200, out);
    }
    if (url.pathname === '/api/admin/tenants' && req.method === 'GET') {
      try { return json(res, 200, await listTenants(pool, ctx)); } catch (e) { return json(res, 403, { error: String(e.message) }); }
    }
    if (url.pathname === '/api/admin/tenants' && req.method === 'POST') {
      const body = await readBody(req);
      try { return json(res, 201, await createTenant(pool, ctx, body)); } catch (e) { return json(res, 403, { error: String(e.message) }); }
    }
    return json(res, 404, { error: 'NOT_FOUND' });
  } catch (e) { console.error('ERR', e?.message); return json(res, 500, { error: String(e?.message || e) }); }
});
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Support API v3 on :${PORT}`));
