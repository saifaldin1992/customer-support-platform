// The HTTP surface. createApp returns a plain Node handler, so it runs on its own (src/server.js)
// or mounts inside an Express platform: platform.use('/support', createApp(pool, config)).
import { readFile } from 'node:fs/promises';
import crypto from 'node:crypto';
import path from 'node:path';
import { asSystem } from './db.js';
import { sameSecret, signStaffToken } from './auth.js';
import { AppError, fail, toAppError } from './errors.js';
import { staffIdentity, customerIdentity } from './identity.js';
import { sendMessage, listMessages, markRead } from './modules/messages.js';
import { listConversations, openConversation, updateConversation, setParticipant } from './modules/conversations.js';
import { listTickets, readTicket, createTicket, changeTicket, addNote, tellCustomer } from './modules/tickets.js';
import { listArticles, createArticle, changeArticle, setArticleStatus } from './modules/knowledge.js';
import { listTenants, createTenant, listMembers, setOwn } from './modules/tenants.js';
import { listReadyTexts, repliesFor, saveReadyText, removeReadyText } from './modules/ready_texts.js';
import { addPicture, readPicture, MAX_PICTURE } from './modules/pictures.js';
import { addDevice, removeDevice } from './modules/notifications.js';
import { getHours, setHours } from './modules/hours.js';
import { blockCustomer, listBlocked, unblockCustomer } from './modules/blocks.js';
import { reportMessage, listReports, reportPicture, decideReport } from './modules/reports.js';
import { announce, listAnnouncements, readersOf, readAnnouncement, withdrawAnnouncement, segmentsOf } from './modules/announcements.js';
import { getAssistant, setAssistant } from './modules/assistant.js';
import { rate, linkForConversation, looseLink, linkFromPlatform, publicScore, readLink, rateByLink, listRatings, listStores, replyToRating } from './modules/ratings.js';
import { numbers } from './modules/numbers.js';
import { myOrders, ordersOfChat, ordersOfContact, getOrderMessages, setOrderMessages, orderOptions, findProducts, createOrder, linkForOrder, linkForMe, readOrderLink, ringForOrder } from './modules/orders.js';
import { createExternal } from './modules/external.js';
import { createAutomatic } from './modules/automatic.js';
import { putTenant, putMember, removeMember, staffSession, customerSession, forgetCustomer } from './modules/integration.js';

const PAGES = { '/': ['index.html', 'text/html'], '/admin': ['admin.html', 'text/html'], '/widget-demo': ['widget-demo.html', 'text/html'],
  '/external': ['external.html', 'text/html'], '/external.js': ['external.js', 'text/javascript'],
  '/ratings': ['service.html', 'text/html'], '/complaints': ['service.html', 'text/html'], '/numbers': ['service.html', 'text/html'], '/reports': ['service.html', 'text/html'], '/announcements': ['service.html', 'text/html'], '/service.js': ['service.js', 'text/javascript'],
  '/rate': ['rate.html', 'text/html'], '/rate.js': ['rate.js', 'text/javascript'], '/order': ['order.html', 'text/html'], '/order.js': ['order.js', 'text/javascript'], '/orders.js': ['orders.js', 'text/javascript'], '/phones.js': ['phones.js', 'text/javascript'],
  '/sw.js': ['sw.js', 'text/javascript'], '/picture.js': ['picture.js', 'text/javascript'], '/ui.js': ['ui.js', 'text/javascript'], '/lang.js': ['lang.js', 'text/javascript'], '/lang/en.js': ['lang/en.js', 'text/javascript'], '/lang/ckb.js': ['lang/ckb.js', 'text/javascript'],
  '/app.js': ['app.js', 'text/javascript'], '/admin.js': ['admin.js', 'text/javascript'], '/widget.js': ['widget.js', 'text/javascript'], '/widget-demo.js': ['widget-demo.js', 'text/javascript'], '/styles.css': ['styles.css', 'text/css'] };
const THEME_FILE = /^\/theme\/([a-z0-9][a-z0-9-]*\.(css|svg|woff2|png|json))$/i;
const THEME_TYPES = { css: 'text/css; charset=utf-8', svg: 'image/svg+xml', woff2: 'font/woff2', png: 'image/png', json: 'application/manifest+json' };
const MAX_BODY = 64 * 1024;

export function createApp(pool, config, log = console) {
  const routes = [];
  const on = (method, path, who, run, read = readJson) => routes.push({ method, who, run, read, re: new RegExp(`^${path.replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`) });
  const person = (r) => staffIdentity(pool, bearer(r.req), config.jwtSecret);
  // Each section has its own door, so a store can use one without the other.
  const section = (name) => async (r) => { const ctx = await person(r); if (!ctx.sections[name]) fail(403, 'SECTION_OFF'); return ctx; };
  const staff = section('internal');
  const outside = async (r) => { const ctx = await person(r); if (!ctx.sections.externalManual && !ctx.sections.externalAuto) fail(403, 'SECTION_OFF'); return ctx; }; // the cards serve both sides
  // Ratings, complaints and numbers serve whichever sections a store uses.
  const either = async (r) => { const ctx = await person(r); if (!Object.values(ctx.sections).some(Boolean)) fail(403, 'SECTION_OFF'); if (ctx.suspended) fail(403, 'TENANT_NOT_ACTIVE'); return ctx; };
  const byHand = section('externalManual');
  const automatic = section('externalAuto');
  const auto = createAutomatic(pool, config);
  const external = createExternal(pool, config);
  const customer = (r) => customerIdentity(pool, r.req.headers['x-widget-token'], config.widgetSecret);
  const platform = (r) => { if (!sameSecret(r.req.headers['x-integration-key'] || '', config.integrationKey)) fail(401, 'INVALID_INTEGRATION_KEY'); };
  const open = () => null;
  const key = (r) => r.req.headers['idempotency-key'];
  const limited = rateLimiter(config.customerMessagesPerMinute);

  on('GET', '/health', open, async () => { await asSystem(pool, (c) => c.query('SELECT 1')); return { ok: true }; });
  on('GET', '/api/config', open, () => ({ allowDemoLogin: config.allowDemoLogin, platformUrl: config.platformUrl || null }));

  // Staff: people of a store or of the platform
  on('GET', '/api/me', person, ({ ctx }) => ({ userId: ctx.userId, name: ctx.userName, role: ctx.role, side: ctx.side, tenantId: ctx.tenantId, tenantName: ctx.tenantName, suspended: ctx.suspended, sections: ctx.sections, pushKey: config.push?.publicKey || null, ratingLinks: Boolean(config.publicUrl), newOrders: Boolean(config.orderDesk) && ctx.side === 'member' && ctx.role !== 'viewer', language: ctx.language, mail: config.mail ? { on: ctx.mailOn } : null }));
  on('PATCH', '/api/me', person, ({ ctx, body }) => setOwn(pool, ctx, body));
  on('GET', '/api/members', async (r) => { const ctx = await person(r); if (!Object.values(ctx.sections).some(Boolean)) fail(403, 'SECTION_OFF'); return ctx; }, ({ ctx }) => listMembers(pool, ctx));
  on('GET', '/api/conversations', staff, ({ ctx, query }) => listConversations(pool, ctx, query));
  on('POST', '/api/conversations', staff, ({ ctx, body }) => openConversation(pool, ctx, body));
  on('PATCH', '/api/conversations/:id', staff, ({ ctx, p, body }) => updateConversation(pool, ctx, p.id, body, config));
  on('PUT', '/api/conversations/:id/participants/:userId', staff, ({ ctx, p }) => setParticipant(pool, ctx, p.id, p.userId, true));
  on('DELETE', '/api/conversations/:id/participants/:userId', staff, ({ ctx, p }) => setParticipant(pool, ctx, p.id, p.userId, false));
  on('GET', '/api/conversations/:id/messages', staff, ({ ctx, p, query }) => listMessages(pool, ctx, p.id, query));
  on('POST', '/api/conversations/:id/read', staff, ({ ctx, p, body }) => markRead(pool, ctx, p.id, body.seq));
  on('POST', '/api/messages', staff, (r) => sendMessage(pool, r.ctx, { conversationId: r.body.conversationId, body: r.body.body, pictureId: r.body.pictureId, note: r.body.note === true, idempotencyKey: key(r) }, config));
  on('POST', '/api/messages/:id/report', staff, ({ ctx, p, body }) => reportMessage(pool, ctx, config, p.id, body));
  on('POST', '/api/conversations/:id/block', staff, ({ ctx, p, body }) => blockCustomer(pool, ctx, p.id, body));
  on('GET', '/api/blocked', staff, ({ ctx }) => listBlocked(pool, ctx));
  on('POST', '/api/blocked/remove', staff, ({ ctx, body }) => unblockCustomer(pool, ctx, body));
  on('POST', '/api/conversations/:id/pictures', staff, ({ ctx, p, query, body }) => addPicture(pool, ctx, p.id, query.note === '1', body), readPictureBody);
  on('GET', '/api/pictures/:id', staff, ({ ctx, p }) => readPicture(pool, ctx, p.id));
  on('GET', '/api/conversations/:id/replies', staff, ({ ctx, p }) => repliesFor(pool, ctx, p.id));
  on('GET', '/api/ready-texts', staff, ({ ctx }) => listReadyTexts(pool, ctx, 'internal'));
  on('POST', '/api/ready-texts', staff, ({ ctx, body }) => saveReadyText(pool, ctx, 'internal', null, body));
  on('PUT', '/api/ready-texts/:id', staff, ({ ctx, p, body }) => saveReadyText(pool, ctx, 'internal', p.id, body));
  on('DELETE', '/api/ready-texts/:id', staff, ({ ctx, p }) => removeReadyText(pool, ctx, 'internal', p.id));
  on('GET', '/api/hours', staff, ({ ctx }) => getHours(pool, ctx));
  on('PUT', '/api/hours', staff, ({ ctx, body }) => setHours(pool, ctx, body));
  on('GET', '/api/assistant', staff, ({ ctx }) => getAssistant(pool, ctx));
  on('PUT', '/api/assistant', staff, ({ ctx, body }) => setAssistant(pool, ctx, body));
  on('POST', '/api/devices', staff, ({ ctx, body }) => addDevice(pool, ctx, config, body));
  on('POST', '/api/devices/remove', staff, ({ ctx, body }) => removeDevice(pool, ctx, body));
  on('POST', '/api/conversations/:id/rating', staff, ({ ctx, p, body }) => rate(pool, ctx, p.id, body, config));
  on('POST', '/api/conversations/:id/rating-link', staff, ({ ctx, p }) => linkForConversation(pool, ctx, config, p.id));
  on('GET', '/api/conversations/:id/orders', staff, ({ ctx, p }) => ordersOfChat(pool, ctx, p.id));
  on('POST', '/api/conversations/:id/orders', staff, (r) => createOrder(pool, r.ctx, config, { conversationId: r.p.id }, r.body, key(r)));
  on('GET', '/api/order-messages', staff, ({ ctx }) => getOrderMessages(pool, ctx));
  on('PUT', '/api/order-messages', staff, ({ ctx, body }) => setOrderMessages(pool, ctx, body));
  on('GET', '/api/knowledge', staff, ({ ctx }) => listArticles(pool, ctx));
  on('POST', '/api/knowledge', staff, ({ ctx, body }) => createArticle(pool, ctx, body));
  on('PUT', '/api/knowledge/:id', staff, ({ ctx, p, body }) => changeArticle(pool, ctx, p.id, body));
  on('PATCH', '/api/knowledge/:id', staff, ({ ctx, p, body }) => setArticleStatus(pool, ctx, p.id, body));
  on('GET', '/api/admin/tenants', person, ({ ctx }) => listTenants(pool, ctx));
  on('POST', '/api/admin/tenants', person, ({ ctx, body }) => createTenant(pool, ctx, body));

  // Customer service over both sections
  on('GET', '/api/ratings', either, ({ ctx, query }) => listRatings(pool, ctx, query));
  on('GET', '/api/ratings/stores', either, ({ ctx }) => listStores(pool, ctx));
  on('POST', '/api/ratings/:id/reply', either, ({ ctx, p, body }) => replyToRating(pool, ctx, config, p.id, body));
  on('POST', '/api/rating-links', either, ({ ctx, body }) => looseLink(pool, ctx, config, body));
  on('GET', '/api/tickets', either, ({ ctx, query }) => listTickets(pool, ctx, query));
  on('GET', '/api/tickets/:id', either, ({ ctx, p }) => readTicket(pool, ctx, p.id));
  on('POST', '/api/tickets', either, ({ ctx, body }) => createTicket(pool, ctx, body, config));
  on('PATCH', '/api/tickets/:id', either, ({ ctx, p, body }) => changeTicket(pool, ctx, p.id, body, config));
  on('POST', '/api/tickets/:id/notes', either, ({ ctx, p, body }) => addNote(pool, ctx, p.id, body));
  on('POST', '/api/tickets/:id/tell', either, ({ ctx, p, body }) => tellCustomer(pool, ctx, config, p.id, body));
  on('GET', '/api/reports', either, ({ ctx, query }) => listReports(pool, ctx, query));
  on('GET', '/api/reports/:id/picture', either, ({ ctx, p }) => reportPicture(pool, ctx, p.id));
  on('POST', '/api/reports/:id', either, ({ ctx, p, body }) => decideReport(pool, ctx, p.id, body));
  on('GET', '/api/announcements', either, ({ ctx }) => listAnnouncements(pool, ctx));
  on('GET', '/api/announcements/segments', either, ({ ctx }) => segmentsOf(pool, ctx));
  on('POST', '/api/announcements', either, (r) => announce(pool, r.ctx, config, r.body, key(r)));
  on('GET', '/api/announcements/:id/stores', either, ({ ctx, p }) => readersOf(pool, ctx, p.id));
  on('POST', '/api/announcements/:id/read', either, ({ ctx, p }) => readAnnouncement(pool, ctx, p.id));
  on('POST', '/api/announcements/:id/withdraw', either, ({ ctx, p }) => withdrawAnnouncement(pool, ctx, p.id));
  on('GET', '/api/numbers', either, ({ ctx, query }) => numbers(pool, ctx, config, query));
  on('GET', '/api/orders/options', either, ({ ctx }) => orderOptions(pool, ctx, config));
  on('GET', '/api/orders/products', either, ({ ctx, query }) => findProducts(pool, ctx, config, query.q));
  // Whoever holds the link of an order, and a phone that wants to hear of it.
  on('GET', '/api/order', open, ({ req }) => readOrderLink(pool, config, req.headers['x-order-code']));
  on('POST', '/api/order/device', open, ({ req, body }) => ringForOrder(pool, config, req.headers['x-order-code'], body));
  // Whoever holds a rating link. The code travels in a header, so no log keeps it.
  on('GET', '/api/rate', open, ({ req }) => readLink(pool, req.headers['x-rating-code']));
  on('POST', '/api/rate', open, ({ req, body }) => rateByLink(pool, config, req.headers['x-rating-code'], body));

  // External section, by hand
  on('GET', '/api/external/apps', outside, () => external.apps());
  on('GET', '/api/external/contacts', outside, ({ ctx, query }) => external.listContacts(ctx, query));
  on('POST', '/api/external/contacts', outside, ({ ctx, body }) => external.addContact(ctx, body));
  on('GET', '/api/external/contacts/:id', outside, ({ ctx, p }) => external.getContact(ctx, p.id));
  on('PATCH', '/api/external/contacts/:id', outside, ({ ctx, p, body }) => external.renameContact(ctx, p.id, body));
  on('DELETE', '/api/external/contacts/:id', outside, ({ ctx, p }) => external.removeContact(ctx, p.id));
  on('POST', '/api/external/contacts/:id/accounts', outside, ({ ctx, p, body }) => external.addAccount(ctx, p.id, body));
  on('DELETE', '/api/external/contacts/:id/accounts/:accountId', outside, ({ ctx, p }) => external.removeAccount(ctx, p.id, p.accountId));
  on('POST', '/api/external/contacts/:id/merge', outside, ({ ctx, p, body }) => external.mergeContacts(ctx, p.id, body));
  on('POST', '/api/external/contacts/:id/preview', outside, ({ ctx, p, body }) => external.preview(ctx, p.id, body));
  on('POST', '/api/external/contacts/:id/open', byHand, (r) => external.open(r.ctx, r.p.id, r.body, key(r)));
  on('PUT', '/api/external/contacts/:id/assignee', outside, ({ ctx, p, body }) => external.assign(ctx, p.id, body));
  on('GET', '/api/external/contacts/:id/orders', outside, ({ ctx, p }) => ordersOfContact(pool, ctx, p.id));
  on('POST', '/api/external/contacts/:id/orders', outside, (r) => createOrder(pool, r.ctx, config, { contactId: r.p.id }, r.body, key(r)));
  on('POST', '/api/external/contacts/:id/orders/:ref/link', outside, ({ ctx, p }) => linkForOrder(pool, ctx, config, p.id, p.ref));
  on('PATCH', '/api/external/log/:id', outside, ({ ctx, p, body }) => external.saySent(ctx, p.id, body));
  on('GET', '/api/external/ready-texts', outside, ({ ctx }) => listReadyTexts(pool, ctx, 'external'));
  on('POST', '/api/external/ready-texts', outside, ({ ctx, body }) => saveReadyText(pool, ctx, 'external', null, body));
  on('PUT', '/api/external/ready-texts/:id', outside, ({ ctx, p, body }) => saveReadyText(pool, ctx, 'external', p.id, body));
  on('DELETE', '/api/external/ready-texts/:id', outside, ({ ctx, p }) => removeReadyText(pool, ctx, 'external', p.id));
  on('GET', '/api/external/store-accounts', outside, ({ ctx }) => external.storeAccounts(ctx));
  on('PUT', '/api/external/store-accounts/:app', outside, ({ ctx, p, body }) => external.setStoreAccount(ctx, p.app, body));

  // External section, automatic
  on('POST', '/api/external/contacts/:id/messages', automatic, (r) => auto.send(r.ctx, r.p.id, r.body, key(r)));
  on('POST', '/api/external/contacts/:id/read', automatic, ({ ctx, p }) => auto.markRead(ctx, p.id));
  on('POST', '/api/external/contacts/:id/links/:app', automatic, ({ ctx, p }) => external.linkFor(ctx, p.id, p.app));
  on('PUT', '/api/external/contacts/:id/accounts/:accountId/consent', automatic, ({ ctx, p, body }) => auto.setConsent(ctx, p.id, p.accountId, body));
  on('POST', '/api/external/messages/:id/handled', outside, ({ ctx, p }) => auto.setHandled(ctx, p.id));
  on('GET', '/api/external/pictures/:id', outside, ({ ctx, p }) => auto.picture(ctx, p.id));
  on('GET', '/api/external/automatic', automatic, ({ ctx }) => auto.settings(ctx));
  on('GET', '/api/external/automatic/apps', automatic, ({ ctx }) => auto.everyApp(ctx));
  on('PUT', '/api/external/automatic', automatic, ({ ctx, query, body }) => auto.change(ctx, body, query.app));
  on('POST', '/api/external/automatic/templates/:id', automatic, ({ ctx, p, query }) => auto.submitTemplate(ctx, p.id, query.app));
  // The app's own servers call these. The address goes in the provider's settings: https://SERVICE/api/hooks/whatsapp_cloud
  on('GET', '/api/hooks/:provider', open, ({ p, query }) => auto.hookChallenge(p.provider, query));
  on('POST', '/api/hooks/:provider', open, ({ req, p, body }) => auto.hook(p.provider, body, req.headers), readHook);

  // Customer: one conversation, by the token the store's site received
  on('GET', '/api/widget/messages', customer, ({ ctx, query }) => listMessages(pool, ctx, ctx.conversationId, query));
  on('POST', '/api/widget/messages', customer, (r) => { limited(r.ctx.conversationId); return sendMessage(pool, r.ctx, { conversationId: r.ctx.conversationId, body: r.body.body, pictureId: r.body.pictureId, choice: r.body.choice, order: r.body.order, idempotencyKey: key(r) }, config); });
  on('POST', '/api/widget/pictures', customer, (r) => { limited(r.ctx.conversationId); return addPicture(pool, r.ctx, r.ctx.conversationId, false, r.body); }, readPictureBody);
  on('GET', '/api/widget/pictures/:id', customer, ({ ctx, p }) => readPicture(pool, ctx, p.id));
  on('POST', '/api/widget/messages/:id/report', customer, ({ ctx, p, body }) => reportMessage(pool, ctx, config, p.id, body));
  on('POST', '/api/widget/rating', customer, ({ ctx, body }) => rate(pool, ctx, ctx.conversationId, body, config));
  on('POST', '/api/widget/read', customer, ({ ctx, body }) => markRead(pool, ctx, ctx.conversationId, body.seq));
  on('GET', '/api/widget/orders', customer, ({ ctx }) => myOrders(pool, ctx, config));
  on('POST', '/api/widget/orders/:ref/link', customer, ({ ctx, p }) => linkForMe(pool, ctx, config, p.ref));
  on('GET', '/api/widget/knowledge', customer, ({ ctx }) => listArticles(pool, ctx));

  // Host platform's server
  on('PUT', '/api/integration/tenants/:ref', platform, ({ p, body }) => putTenant(pool, p.ref, body));
  on('PUT', '/api/integration/tenants/:ref/members/:userRef', platform, ({ p, body }) => putMember(pool, p.ref, p.userRef, body));
  on('DELETE', '/api/integration/tenants/:ref/members/:userRef', platform, ({ p }) => removeMember(pool, p.ref, p.userRef));
  on('DELETE', '/api/integration/tenants/:ref/customers/:customerRef', platform, ({ p }) => forgetCustomer(pool, p.customerRef, p.ref));
  on('DELETE', '/api/integration/customers/:customerRef', platform, ({ p }) => forgetCustomer(pool, p.customerRef));
  on('PUT', '/api/integration/tenants/:ref/contacts/:customerRef', platform, ({ p, body }) => external.putContact(p.ref, p.customerRef, body));
  on('GET', '/api/integration/tenants/:ref/links', platform, ({ p, query }) => external.storeLinks(p.ref, query.text, query.customerRef));
  on('PUT', '/api/integration/tenants/:ref/channels/:app', platform, ({ p, body }) => auto.putChannel(p.ref, p.app, body));
  on('DELETE', '/api/integration/tenants/:ref/channels/:app', platform, ({ p }) => auto.removeChannel(p.ref, p.app));
  on('POST', '/api/integration/tenants/:ref/external-events', platform, ({ p, body }) => auto.report(p.ref, body));
  on('POST', '/api/integration/tenants/:ref/rating-links', platform, ({ p, body }) => linkFromPlatform(pool, config, p.ref, body));
  on('GET', '/api/integration/tenants/:ref/rating', platform, ({ p }) => publicScore(pool, p.ref));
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
      const look = req.method === 'GET' && THEME_FILE.exec(url.pathname); if (look) return await theme(res, config.themeDir, look);
      const found = routes.find((r) => r.method === req.method && r.re.test(url.pathname));
      if (!found) return send(404, { error: 'NOT_FOUND' });
      const r = { req, query: Object.fromEntries(url.searchParams), p: decode(found.re.exec(url.pathname).groups) };
      r.ctx = await found.who(r);
      r.body = ['POST', 'PUT', 'PATCH'].includes(req.method) ? await found.read(req) : {};
      const out = await found.run(r);
      if (!out?.file) return send(200, out);
      res.writeHead(200, { 'content-type': out.type, 'cache-control': 'private, max-age=86400', vary: 'origin, authorization, x-widget-token', 'content-security-policy': "default-src 'none'; sandbox" });
      return res.end(out.file);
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
async function collect(req, max) {
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > max) fail(413, 'BODY_TOO_LARGE'); chunks.push(c); }
  return Buffer.concat(chunks);
}
async function readPictureBody(req) {
  if (!/^image\/jpeg\b/i.test(req.headers['content-type'] || '')) fail(415, 'JPEG_ONLY');
  const data = Buffer.isBuffer(req.body) ? req.body : await collect(req, MAX_PICTURE);
  return data.length > MAX_PICTURE ? fail(413, 'BODY_TOO_LARGE') : data;
}
// A signature covers the exact bytes, so they are needed as they came. A platform that mounts the service behind
// express.json() must keep them (its `verify` option can set req.rawBody), or mount the service first.
async function readHook(req) {
  const data = Buffer.isBuffer(req.rawBody) ? req.rawBody : Buffer.isBuffer(req.body) ? req.body : await collect(req, 3 * 1024 * 1024);
  return data.length || req.body === undefined ? data : fail(500, 'RAW_BODY_NEEDED');
}
async function readJson(req) {
  let value = req.body; // already parsed when mounted behind express.json()
  if (value === undefined) {
    const data = await collect(req, MAX_BODY);
    if (!data.length) return {};
    try { value = JSON.parse(data.toString('utf8')); } catch { fail(400, 'INVALID_JSON'); }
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
const PAGE_RULES = "default-src 'self'; img-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'self'";
async function page(res, [file, type]) {
  const data = await readFile(new URL(`../public/${file}`, import.meta.url));
  if (file === 'picture.js') res.setHeader('access-control-allow-origin', '*'); // the chat bubble loads it from the store's page
  const rules = ['rate.html', 'order.html'].includes(file) ? PAGE_RULES.replace("img-src 'self'", "img-src 'self' https:") : PAGE_RULES; // the store's logo
  res.writeHead(200, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-cache', 'referrer-policy': 'no-referrer', 'content-security-policy': rules });
  res.end(data);
}
// The look: a file of the platform's own theme folder, or the neutral one in public/theme when it has none.
async function theme(res, dir, [, file, type]) {
  let data = null;
  for (const from of [dir && path.join(dir, file), new URL(`../public/theme/${file}`, import.meta.url)].filter(Boolean)) { data = await readFile(from).catch(() => null); if (data) break; }
  if (!data) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': THEME_TYPES[type.toLowerCase()], 'cache-control': type === 'woff2' ? 'public, max-age=604800' : 'no-cache', 'access-control-allow-origin': '*', 'content-security-policy': PAGE_RULES }); // the bubble uses it from the store's page
  return res.end(data);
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
