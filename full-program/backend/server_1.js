// Full Program - Backend Server
// Multi-tenant SaaS - No framework, Node http + pg
// All routes go through Tenant Router. No query without app.tenant_id.

import http from 'node:http';
import { Pool } from 'pg';
import { resolveContext, withTenant } from './lib/tenant_router.js';
import { sendMessage, createTicket } from './lib/api.js';

const pool = new Pool({
  connectionString: process.env.DATABASE_URL || 'postgres://postgres:postgres@localhost:5432/support',
  max: 10,
});

function json(res, code, data) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

async function readBody(req) {
  let s = '';
  for await (const c of req) s += c;
  return s ? JSON.parse(s) : {};
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://localhost');
    if (url.pathname === '/health') return json(res, 200, { ok: true });

    // Demo auth: headers x-user-id, x-tenant-id, x-scope
    // Production: replace with real JWT + membership lookup
    const userId = req.headers['x-user-id'] || '00000000-0000-0000-0000-000000000001';
    const tenantId = req.headers['x-tenant-id'];
    if (!tenantId) return json(res, 400, { error: 'MISSING_TENANT_ID' });

    const ctx = await resolveContext(
      { 'x-tenant-id': tenantId, 'x-scope': req.headers['x-scope'], 'x-request-id': req.headers['x-request-id'], 'idempotency-key': req.headers['idempotency-key'] },
      String(userId),
      [{ tenantId: String(tenantId), role: (req.headers['x-role'] || 'agent') }]
    );

    if (url.pathname === '/api/conversations' && req.method === 'GET') {
      const r = await withTenant(pool, ctx, async () => {
        const q = await pool.query('SELECT tenant_id, id, scope, channel, status, sla_breached, created_at FROM conversations ORDER BY updated_at DESC LIMIT 50', []);
        return q.rows;
      });
      return json(res, 200, { conversations: r });
    }

    if (url.pathname === '/api/messages' && req.method === 'POST') {
      const body = await readBody(req);
      const { sendMessage } = await import('../phase3/api_messages.js');
      const out = await sendMessage(pool, ctx, { conversationId: body.conversationId, body: body.body, senderType: body.senderType || 'agent' });
      return json(res, 200, out);
    }

    if (url.pathname === '/api/tickets' && req.method === 'POST') {
      const body = await readBody(req);
      const { createTicket } = await import('../phase3/api_tickets.js');
      const out = await createTicket(pool, ctx, { title: body.title, priority: body.priority, conversationIds: body.conversationIds });
      return json(res, 200, out);
    }

    return json(res, 404, { error: 'NOT_FOUND' });
  } catch (e) {
    // On 57014 / 25P04: pool discards connection automatically on error in pg, but log it
    console.error('ERR', e?.message);
    return json(res, 500, { error: String(e?.message || e) });
  }
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Support API on :${PORT}`));
