// The HTTP surface. createApp returns a plain Node handler, so it runs on its own (src/server.js)
// or mounts inside an Express platform: platform.use('/support', createApp(pool, config)).
import { readFile } from 'node:fs/promises';
import crypto from 'node:crypto';
import { asSystem } from './db.js';
import { sameSecret, signStaffToken } from './auth.js';
import { AppError, fail, toAppError } from './errors.js';
import { staffIdentity, customerIdentity } from './identity.js';
import { sendMessage, listMessages, markRead } from './modules/messages.js';
import { listConversations, openConversation, updateConversation, setParticipant } from './modules/conversations.js';
import { listTickets, createTicket, moveTicket } from './modules/tickets.js';
import { listArticles, createArticle, setArticleStatus } from './modules/knowledge.js';
import { listTenants, createTenant, listMembers } from './modules/tenants.js';
import { putTenant, putMember, removeMember, staffSession, customerSession } from './modules/integration.js';

const PAGES = { '/': ['index.html', 'text/html'], '/admin': ['admin.html', 'text/html'], '/widget-demo': ['widget-demo.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'], '/admin.js': ['admin.js', 'text/javascript'], '/widget.js': ['widget.js', 'text/javascript'], '/widget-demo.js': ['widget-demo.js', 'text/javascript'], '/styles.css': ['styles.css', 'text/css'] };
const MAX_BODY = 64 * 1024;

export function createApp(pool, config, log = console) {
  const routes = [];
  const on = (method, path, who, run) => routes.push({ method, who, run, re: new RegExp(`^${path.replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`) });
  const staff = (r) => staffIdentity(pool, bearer(r.req), config.jwtSecret);
  const customer = (r) => customerIdentity(pool, r.req.headers['x-widget-token'], config.widgetSecret);
  const platform = (r) => { if (!sameSecret(r.req.headers['x-integration-key'] || '', config.integrationKey)) fail(401, 'INVALID_INTEGRATION_KEY'); };
  const open = () => null;
  const key = (r) => r.req.headers['idempotency-key'];
  const limited = rateLimiter(config.customerMessagesPerMinute);

  on('GET', '/health', open, async () => { await asSystem(pool, (c) => c.query('SELECT 1')); return { ok: true }; });
  on('GET', '/api/config', open, () => ({ allowDemoLogin: config.allowDemoLogin }));

  // Staff: people of a store or of the platform
  on('GET', '/api/me', staff, ({ ctx }) => ({ userId: ctx.userId, name: ctx.userName, role: ctx.role, side: ctx.side, tenantId: ctx.tenantId, tenantName: ctx.tenantName, suspended: ctx.suspended }));
  on('GET', '/api/members', staff, ({ ctx }) => listMembers(pool, ctx));
  on('GET', '/api/conversations', staff, ({ ctx, query }) => listConversations(pool, ctx, query));
  on('POST', '/api/conversations', staff, ({ ctx, body }) => openConversation(pool, ctx, body));
  on('PATCH', '/api/conversations/:id', staff, ({ ctx, p, body }) => updateConversation(pool, ctx, p.id, body));
  on('PUT', '/api/conversations/:id/participants/:userId', staff, ({ ctx, p }) => setParticipant(pool, ctx, p.id, p.userId, true));
  on('DELETE', '/api/conversations/:id/participants/:userId', staff, ({ ctx, p }) => setParticipant(pool, ctx, p.id, p.userId, false));
  on('GET', '/api/conversations/:id/messages', staff, ({ ctx, p, query }) => listMessages(pool, ctx, p.id, query));
  on('POST', '/api/conversations/:id/read', staff, ({ ctx, p, body }) => markRead(pool, ctx, p.id, body.seq));
  on('POST', '/api/messages', staff, (r) => sendMessage(pool, r.ctx, { conversationId: r.body.conversationId, body: r.body.body, note: r.body.note === true, idempotencyKey: key(r) }, config));
  on('GET', '/api/tickets', staff, ({ ctx, query }) => listTickets(pool, ctx, query));
  on('POST', '/api/tickets', staff, ({ ctx, body }) => createTicket(pool, ctx, body));
  on('PATCH', '/api/tickets/:id', staff, ({ ctx, p, body }) => moveTicket(pool, ctx, p.id, body));
  on('GET', '/api/knowledge', staff, ({ ctx }) => listArticles(pool, ctx));
  on('POST', '/api/knowledge', staff, ({ ctx, body }) => createArticle(pool, ctx, body));
  on('PATCH', '/api/knowledge/:id', staff, ({ ctx, p, body }) => setArticleStatus(pool, ctx, p.id, body));
  on('GET', '/api/admin/tenants', staff, ({ ctx }) => listTenants(pool, ctx));
  on('POST', '/api/admin/tenants', staff, ({ ctx, body }) => createTenant(pool, ctx, body));

  // Customer: one conversation, by the token the store's site received
  on('GET', '/api/widget/messages', customer, ({ ctx, query }) => listMessages(pool, ctx, ctx.conversationId, query));
  on('POST', '/api/widget/messages', customer, (r) => { limited(r.ctx.conversationId); return sendMessage(pool, r.ctx, { conversationId: r.ctx.conversationId, body: r.body.body, idempotencyKey: key(r) }, config); });
  on('POST', '/api/widget/read', customer, ({ ctx, body }) => markRead(pool, ctx, ctx.conversationId, body.seq));
  on('GET', '/api/widget/knowledge', customer, ({ ctx }) => listArticles(pool, ctx));

  // Host platform's server
  on('PUT', '/api/integration/tenants/:ref', platform, ({ p, body }) => putTenant(pool, p.ref, body));
  on('PUT', '/api/integration/tenants/:ref/members/:userRef', platform, ({ p, body }) => putMember(pool, p.ref, p.userRef, body));
  on('DELETE', '/api/integration/tenants/:ref/members/:userRef', platform, ({ p }) => removeMember(pool, p.ref, p.userRef));
  on('POST', '/api/integration/staff-sessions', platform, ({ body }) => staffSession(pool, body, config));
  on('POST', '/api/integration/customer-sessions', platform, ({ body }) => customerSession(pool, body, config));

  if (config.allowDemoLogin) on('POST', '/api/auth/demo-login', open, async ({ body }) => { // local development only: config.js refuses it in production
    const token = signStaffToken({ userId: body.userId, tenantId: body.tenantId }, config.jwtSecret, config.staffTokenTtlSec);
    await staffIdentity(pool, token, config.jwtSecret); // still only for a real member
    return { token };
  });

  return async function handler(req, res) {
    const requestId = crypto.randomUUID();
    const url = new URL(req.url || '/', 'http://local');
    const send = (code, data) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-request-id': requestId }); res.end(JSON.stringify(data)); };
    try {
      res.setHeader('x-content-type-options', 'nosniff');
      if (cors(req, res, url.pathname, config.allowedOrigins)) return;
      if (req.method === 'GET' && Object.hasOwn(PAGES, url.pathname)) return await page(res, PAGES[url.pathname]);
      const found = routes.find((r) => r.method === req.method && r.re.test(url.pathname));
      if (!found) return send(404, { error: 'NOT_FOUND' });
      const r = { req, query: Object.fromEntries(url.searchParams), p: decode(found.re.exec(url.pathname).groups) };
      r.ctx = await found.who(r);
      r.body = ['POST', 'PUT', 'PATCH'].includes(req.method) ? await readJson(req) : {};
      return send(200, await found.run(r));
    } catch (e) {
      const known = toAppError(e);
      if (!known) log.error(`[${requestId}]`, e);
      if (res.headersSent) return res.end();
      return known ? send(known.status, { error: known.code }) : send(500, { error: 'INTERNAL_ERROR', requestId });
    }
  };
}

const bearer = (req) => { const h = req.headers.authorization || ''; return h.startsWith('Bearer ') ? h.slice(7) : ''; };
function decode(groups) {
  try { return Object.fromEntries(Object.entries(groups || {}).map(([k, v]) => [k, decodeURIComponent(v)])); } catch { return fail(400, 'INVALID_PATH'); }
}
async function readJson(req) {
  let value = req.body; // already parsed when mounted behind express.json()
  if (value === undefined) {
    const chunks = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > MAX_BODY) fail(413, 'BODY_TOO_LARGE'); chunks.push(c); }
    if (!size) return {};
    try { value = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { fail(400, 'INVALID_JSON'); }
  }
  return value && typeof value === 'object' && !Array.isArray(value) ? value : fail(400, 'INVALID_JSON');
}
// The widget runs on stores' own domains and carries its token in a header, never a cookie, so any origin may call it.
// Staff screens on another domain must be listed in ALLOWED_ORIGINS. The integration API is not for browsers.
function cors(req, res, path, allowed) {
  const { origin } = req.headers;
  if (origin && !path.startsWith('/api/integration/') && (path.startsWith('/api/widget/') || allowed.includes(origin))) {
    res.setHeader('access-control-allow-origin', origin); res.setHeader('vary', 'origin');
    res.setHeader('access-control-allow-headers', 'content-type, authorization, x-widget-token, idempotency-key');
    res.setHeader('access-control-allow-methods', 'GET, POST, PUT, PATCH, DELETE'); res.setHeader('access-control-max-age', '600');
  }
  if (req.method !== 'OPTIONS') return false;
  res.writeHead(204); res.end(); return true;
}
async function page(res, [file, type]) {
  const data = await readFile(new URL(`../public/${file}`, import.meta.url));
  res.writeHead(200, { 'content-type': `${type}; charset=utf-8`, 'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'self'" });
  res.end(data);
}
// Counts per process. With several processes the real limit is this number times their count.
function rateLimiter(perMinute) {
  let windowStart = 0; let counts = new Map();
  return (id) => {
    if (Date.now() - windowStart > 60000) { windowStart = Date.now(); counts = new Map(); }
    const n = (counts.get(id) || 0) + 1; counts.set(id, n);
    if (n > perMinute) throw new AppError(429, 'TOO_MANY_MESSAGES');
  };
}
