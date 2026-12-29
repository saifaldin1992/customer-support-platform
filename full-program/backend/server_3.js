// Full Program - Backend Server - Round 2: Real JWT + Widget Token + Admin Tenants
import http from 'node:http';
import { Pool } from 'pg';
import { resolveContext, withTenant } from './lib/tenant_router.js';
import { sendMessage, createTicket } from './lib/api.js';
import { verifyJwt, demoLogin, verifyWidgetToken } from './lib/auth.js';
import { listTenants, createTenant } from './lib/admin.js';

const JWT_SECRET = process.env.JWT_SECRET || '';
if (!JWT_SECRET) console.warn('WARN: JWT_SECRET not set - JWT auth will reject all tokens. Set JWT_SECRET in production.');
const WIDGET_SECRET = process.env.WIDGET_SECRET || JWT_SECRET || 'dev-widget-secret-change-me';
const pool = new Pool({ connectionString: process.env.DATABASE_URL || 'postgres://postgres:postgres@localhost:5432/support', max: 10 });
function json(res, code, data) { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(data)); }
async function readBody(req) { let s=''; for await (const c of req) s+=c; return s ? JSON.parse(s) : {}; }
function authHeader(req) { const h = req.headers['authorization'] || ''; return h.startsWith('Bearer ') ? h.slice(7) : ''; }

async function staffCtx(req) {
  const claims = verifyJwt(authHeader(req), JWT_SECRET);
  // Membership: role comes from JWT, but DB is source of truth if memberships table exists.
  // If DB lookup fails, JWT role is used - membership table must be enforced in production (see REVIEW_LOG).
  const ctx = await resolveContext({ 'x-tenant-id': claims.tenantId, 'x-scope': claims.scope, 'x-request-id': req.headers['x-request-id'], 'idempotency-key': req.headers['idempotency-key'] }, claims.userId, [{ tenantId: claims.tenantId, role: claims.role }]);
  return ctx;
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://localhost');
    if (url.pathname === '/health') return json(res, 200, { ok: true });
    if (url.pathname === '/api/config' && req.method === 'GET') return json(res, 200, { apiBase: '', allowDemoLogin: process.env.ALLOW_DEMO_LOGIN === 'true' });
    if (url.pathname === '/api/auth/demo-login' && req.method === 'POST') {
      const body = await readBody(req);
      try { const token = demoLogin(body, JWT_SECRET); return json(res, 200, { token, tokenType: 'Bearer' }); }
      catch (e) { return json(res, 403, { error: String(e.message) }); }
    }
    // Widget: customer message - NO staff JWT, widget token binds tenant+conversation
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
    // Staff routes - JWT required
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
server.listen(PORT, () => console.log(`Support API on :${PORT}`));
