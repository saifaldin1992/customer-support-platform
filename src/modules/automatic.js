// The external section, automatic: the service sends and receives on an app itself, through a provider (src/providers).
// What may be sent, and when:
//   a free text     only while the app's reply window is open (24 hours after the customer last wrote, on WhatsApp)
//   a template      any time, but only wording the app approved, and only to someone who agreed to be written to
//   On an app with no approved texts (Instagram, Messenger) only the first line holds, so everything goes out inside that window or by hand.
//   neither         once the customer asks us to stop, until they write again or agree again
// A message that may not go is kept as "held" with the reason, so a person can still send it by hand.
import { withIdentity, asSystem, continueAsSystem, audit, emit } from '../db.js';
import { phrase, dictionaries } from '../lang/index.js';
import { fail } from '../errors.js';
import { seal, unseal } from '../seal.js';
import { mergeCards } from './external.js';
import { readAll, fill, hasBlank, asksRating, templateBody } from './ready_texts.js';
import { linkForContact } from './ratings.js';
import { factsOf } from './orders.js';
import { readHours, isOpen, nextOpening } from './hours.js';
import { cleanJpeg } from './pictures.js';
import { queuePush } from './notifications.js';

const MAX_ATTEMPTS = 6;
const RATING_AFTER_HOURS = 3; // long enough to open the parcel
const STALE_HOURS = 12; // "your order is on the way" is wrong the next day
const STOP = new Set(['توقف', 'توقفوا', 'ايقاف', 'اوقف الرسائل', 'اوقفوا الرسائل', 'بوەستە', 'بوەستێنە', 'ڕاگرە', 'stop', 'unsubscribe']);
const bare = (s) => s.trim().toLowerCase().replace(/[إأآ]/g, 'ا').replace(/[\u064b-\u0652.!،]/g, '').trim();
const NAMELESS = Object.values(dictionaries).map((d) => d.new_customer); // a customer's name until the app tells us
const nameless = async (client, tenantId) => phrase((await client.query('SELECT language FROM support.tenants WHERE id = $1', [tenantId])).rows[0]?.language, 'new_customer');
// The app approves a text in one language and has no Kurdish (Meta's list, October 2026). The letters say which language a text is in.
const languageOfText = (body) => { const text = body.replace(/\{\{.*?\}\}/g, ''); return /[\u06CE\u06D5\u06C6\u0695\u06B5]/.test(text) ? 'ckb' : /[\u0600-\u06FF]/.test(text) ? 'ar' : 'en'; };
const RANK = { queued: 0, sending: 0, unknown: 0, accepted: 1, sent: 2, delivered: 3, read: 4 };
const EXAMPLES = { customer_name: 'سارة', order_number: '1042', store_name: 'متجر الورد', total: '25,000', courier_name: 'علي', delivery_date: 'غداً', tracking_link: 'https://example.com/t/1042', rating_link: 'https://example.com/rate#abcdefghijkmnpqrstuvwxyz', cancel_reason: 'نفد المنتج', order_link: 'https://example.com/order#abcdefghijkmnpqrstuvwxyz' };
const manages = (ctx) => { if (!['owner', 'admin'].includes(ctx.role)) fail(403, 'FORBIDDEN'); };
const text = (v, code, max = 200) => { const s = typeof v === 'string' || typeof v === 'number' ? String(v).trim() : ''; if (!s || s.length > max) fail(400, code); return s; };
const isId = (v) => /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(String(v));

export const windowEnds = (provider, lastInAt) => (lastInAt ? new Date(new Date(lastInAt).getTime() + provider.replyHours * 3600000 - 60000) : null); // a minute early: their clock decides
const askedToStop = (a) => a.consent === false && !(a.last_in_at && a.consent_at && new Date(a.last_in_at) > new Date(a.consent_at));
// The template that carries this very wording, if the app approved it as an order message. One that the app counts as advertising costs more, so it never goes out unnoticed.
const latest = async (client, tenantId, app, readyId) => (await client.query('SELECT * FROM support.templates WHERE tenant_id = $1 AND app = $2 AND ready_text = $3 ORDER BY version DESC LIMIT 1', [tenantId, app, readyId])).rows[0];
const usable = async (client, tenantId, app, ready) => {
  const t = (await client.query("SELECT * FROM support.templates WHERE tenant_id = $1 AND app = $2 AND ready_text = $3 AND body = $4 AND status = 'approved' AND category = 'utility' ORDER BY version DESC LIMIT 1", [tenantId, app, ready.key || ready.id, templateBody(ready.body)])).rows[0];
  return t || null;
};
const valuesFor = (body, facts) => [...new Set([...body.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]))].map((name) => [name, String(facts[name]).replace(/\s+/g, ' ')]);

export function createAutomatic(pool, config) {
  const providers = new Map(config.providers.map((p) => [p.id, p]));
  const labels = new Map(config.apps.map((a) => [a.id, a]));
  const servedApps = [...labels.keys()].filter((id) => config.providers.some((p) => p.app === id));
  const known = (app) => (servedApps.includes(app) ? app : fail(400, 'UNKNOWN_APP'));
  const templated = (app) => config.providers.some((p) => p.app === app && p.submitTemplate);
  const channelOf = async (client, tenantId, app, lock = false) => (await client.query(`SELECT * FROM support.channels WHERE tenant_id = $1 AND app = $2${lock ? ' FOR UPDATE' : ''}`, [tenantId, app])).rows[0] || null;
  const usedToday = async (client, tenantId, app) => (await client.query("SELECT count(*)::int AS n FROM support.external_messages WHERE tenant_id = $1 AND app = $2 AND direction = 'out' AND status NOT IN ('held','failed') AND idempotency_key NOT LIKE 'echo:%' AND created_at > now() - interval '24 hours'", [tenantId, app])).rows[0].n;
  // Runs as the service. Returns why nothing can be sent now, or null. Locking the channel makes the daily limit exact.
  async function obstacle(client, tenantId, app, own = 0) {
    const channel = await channelOf(client, tenantId, app, true);
    if (!channel || !providers.has(channel.provider)) return 'NO_CHANNEL';
    if (channel.stopped_reason) return 'CHANNEL_STOPPED';
    return (await usedToday(client, tenantId, app)) - own >= channel.daily_limit ? 'DAILY_LIMIT' : null;
  }
  const open = (channel) => ({ token: unseal(channel.token_sealed, config.channelSecret), accountRef: channel.account_ref, businessRef: channel.business_ref });
  async function stop(client, tenantId, app, reason) {
    await client.query('UPDATE support.channels SET stopped_reason = $3, updated_at = now() WHERE tenant_id = $1 AND app = $2 AND stopped_reason IS NULL', [tenantId, app, reason]);
    // What waits is handed to people now. It does not go out by itself later, when it may be too late or already sent by hand.
    await client.query("UPDATE support.external_messages SET status = 'held', reason = 'CHANNEL_STOPPED' WHERE tenant_id = $1 AND app = $2 AND status = 'queued'", [tenantId, app]);
    await emit(client, tenantId, 'external.stopped', { app, reason });
  }

  return {
    // --- staff ---
    async send(ctx, contactId, input, idempotencyKey) {
      if (ctx.role === 'viewer') fail(403, 'VIEWER_CANNOT_WRITE');
      if (!idempotencyKey || idempotencyKey.length > 200) fail(400, 'IDEMPOTENCY_KEY_REQUIRED');
      const key = `staff:${ctx.userId}:${idempotencyKey}`;
      return withIdentity(pool, ctx, async (client) => {
        const contact = (await client.query('SELECT id, name FROM support.contacts WHERE id = $1 FOR UPDATE', [contactId])).rows[0] || fail(404, 'CONTACT_NOT_FOUND');
        const before = (await client.query('SELECT id, status FROM support.external_messages WHERE idempotency_key = $1', [key])).rows[0];
        if (before) return { messageId: before.id, deduped: true };
        const a = (await client.query('SELECT * FROM support.contact_accounts WHERE contact_id = $1 AND id = $2', [contactId, input.accountId ?? null])).rows[0] || fail(404, 'ACCOUNT_NOT_FOUND');
        const provider = config.providers.find((p) => p.app === a.app) || fail(409, 'NO_CHANNEL');
        if (askedToStop(a)) fail(409, 'ASKED_TO_STOP');
        const m = { kind: 'text', body: '', template: null, values: null, context: input.contextRef ? text(input.contextRef, 'INVALID_CONTEXT') : null };
        if (input.readyTextId) {
          if (!templated(a.app)) fail(409, 'WINDOW_CLOSED');
          if (a.consent !== true) fail(409, 'NO_CONSENT');
          const ready = (await readAll(client)).find((r) => r.id === input.readyTextId) || fail(404, 'READY_TEXT_NOT_FOUND');
          const t = await usable(client, ctx.tenantId, a.app, ready) || fail(409, 'TEMPLATE_NOT_APPROVED');
          const facts = { ...(m.context && await factsOf(client, config, ctx.tenantId, contactId, m.context, ready.body)), customer_name: contact.name, store_name: ctx.tenantName };
          if (asksRating(ready.body)) { const link = await linkForContact(client, config, ctx.tenantId, contactId, m.context, ctx.userId); if (link.rated) fail(409, 'ALREADY_RATED'); facts.rating_link = link.url; }
          const filled = fill(ready.body, facts); if (filled.missing.length) fail(400, 'BLANK_LEFT');
          Object.assign(m, { kind: 'template', body: filled.text, template: t.id, values: valuesFor(t.body, facts) });
        } else {
          m.body = text(input.text, 'EMPTY_BODY', 4096); if (hasBlank(m.body)) fail(400, 'BLANK_LEFT'); if (provider.tooLong?.(m.body)) fail(400, 'TOO_LONG');
          if (!(windowEnds(provider, a.last_in_at) > new Date())) fail(409, 'WINDOW_CLOSED');
        }
        const { id } = (await client.query(`INSERT INTO support.external_messages (tenant_id, contact_id, account_id, app, direction, kind, body, template_id, template_values, context_ref, actor_id, actor_name, status, idempotency_key)
          VALUES ($1,$2,$3,$4,'out',$5,$6,$7,$8,$9,$10,$11,'queued',$12) RETURNING id`, [ctx.tenantId, contactId, a.id, a.app, m.kind, m.body, m.template, m.values && JSON.stringify(m.values), m.context, ctx.userId, ctx.userName, key])).rows[0];
        await client.query('UPDATE support.contacts SET updated_at = now() WHERE id = $1', [contactId]);
        await client.query('UPDATE support.contact_accounts SET read_at = now() WHERE contact_id = $1', [contactId]);
        await audit(client, ctx, ctx.tenantId, 'external.send', 'contact', contactId, null, { app: a.app, kind: m.kind });
        await continueAsSystem(client);
        const why = await obstacle(client, ctx.tenantId, a.app, 1); if (why) fail(409, why); // undoes the lines above
        return { messageId: id, deduped: false };
      });
    },
    markRead: (ctx, contactId) => withIdentity(pool, ctx, async (client) => { await client.query('UPDATE support.contact_accounts SET read_at = now() WHERE contact_id = $1', [contactId]); return { read: true }; }),
    async setHandled(ctx, messageId) {
      if (ctx.role === 'viewer') fail(403, 'VIEWER_CANNOT_WRITE');
      return withIdentity(pool, ctx, async (client) => ((await client.query("UPDATE support.external_messages SET reason = 'HANDLED' WHERE id = $1 AND status = 'held' RETURNING id", [messageId])).rows[0] ? { handled: true } : fail(404, 'MESSAGE_NOT_FOUND')));
    },
    async setConsent(ctx, contactId, accountId, input) {
      if (ctx.role === 'viewer') fail(403, 'VIEWER_CANNOT_WRITE');
      if (typeof input.consent !== 'boolean') fail(400, 'INVALID_VALUE');
      return withIdentity(pool, ctx, async (client) => {
        const a = (await client.query('SELECT consent, consent_from FROM support.contact_accounts WHERE contact_id = $1 AND id = $2 FOR UPDATE', [contactId, accountId])).rows[0] || fail(404, 'ACCOUNT_NOT_FOUND');
        if (input.consent && a.consent === false && a.consent_from === 'customer') fail(409, 'ASKED_TO_STOP'); // their own word: staff cannot take it back for them
        await client.query("UPDATE support.contact_accounts SET consent = $3, consent_at = now(), consent_from = 'staff' WHERE contact_id = $1 AND id = $2", [contactId, accountId, input.consent]);
        await audit(client, ctx, ctx.tenantId, 'contact.consent', 'contact', contactId, { consent: a.consent }, { consent: input.consent });
        return { consent: input.consent };
      });
    },
    async picture(ctx, messageId) {
      const row = await withIdentity(pool, ctx, async (client) => (await client.query('SELECT bytes FROM support.external_pictures WHERE message_id = $1', [messageId])).rows[0]);
      return row ? { file: row.bytes, type: 'image/jpeg' } : fail(404, 'PICTURE_NOT_FOUND');
    },

    // --- settings ---
    async everyApp(ctx) { const apps = []; for (const app of servedApps) apps.push(await this.settings(ctx, app)); return { apps }; },
    async settings(ctx, app = 'whatsapp') {
      known(app);
      const { ready, templates, auto } = await withIdentity(pool, ctx, async (client) => ({ ready: await readAll(client),
        templates: (await client.query('SELECT DISTINCT ON (ready_text) * FROM support.templates WHERE app = $1 ORDER BY ready_text, version DESC', [app])).rows,
        auto: new Set((await client.query('SELECT event FROM support.auto_texts WHERE app = $1', [app])).rows.map((r) => r.event)) }));
      return asSystem(pool, async (client) => {
        const channel = await channelOf(client, ctx.tenantId, app);
        const month = (await client.query(`SELECT count(*) FILTER (WHERE billable)::int AS charged, count(*) FILTER (WHERE billable IS FALSE)::int AS free FROM support.external_messages
          WHERE tenant_id = $1 AND app = $2 AND direction = 'out' AND created_at >= date_trunc('month', now())`, [ctx.tenantId, app])).rows[0];
        return {
          app, label: labels.get(app).label, templates: templated(app), cost: !channel || providers.get(channel.provider)?.countsCost !== false,
          channel: channel && { address: channel.display_address, stoppedReason: channel.stopped_reason, dailyLimit: channel.daily_limit, pretend: providers.get(channel.provider)?.pretends === true },
          usedToday: await usedToday(client, ctx.tenantId, app), month,
          texts: ready.map((r) => { const t = templates.find((x) => x.ready_text === (r.key || r.id)); const same = t?.body === templateBody(r.body);
            return { id: r.id, title: r.title, status: !t ? 'none' : !same ? 'changed' : t.status === 'approved' && t.category !== 'utility' ? 'advertising' : t.status, reason: same ? t.reason : null, automatic: r.builtIn ? auto.has(r.key) : null }; }),
        };
      });
    },
    async change(ctx, input, app = 'whatsapp') {
      manages(ctx); known(app);
      const limit = input.dailyLimit; if (limit !== undefined && !(Number.isInteger(limit) && limit >= 1 && limit <= 100000)) fail(400, 'INVALID_LIMIT');
      const auto = Object.entries(input.automatic || {}); if (auto.some(([, v]) => typeof v !== 'boolean')) fail(400, 'INVALID_VALUE');
      await withIdentity(pool, ctx, async (client) => {
        const known = new Set((await readAll(client)).filter((r) => r.builtIn).map((r) => r.key));
        for (const [event, on] of auto) {
          if (!known.has(event)) fail(400, 'UNKNOWN_EVENT');
          await client.query(on ? 'INSERT INTO support.auto_texts (tenant_id, app, event) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING' : 'DELETE FROM support.auto_texts WHERE tenant_id = $1 AND app = $2 AND event = $3', [ctx.tenantId, app, event]);
        }
        await audit(client, ctx, ctx.tenantId, 'automatic.change', 'tenant', ctx.tenantId, null, { dailyLimit: limit, automatic: input.automatic, resume: input.resume === true });
        await continueAsSystem(client);
        if (limit !== undefined) await client.query('UPDATE support.channels SET daily_limit = $3 WHERE tenant_id = $1 AND app = $2', [ctx.tenantId, app, limit]);
        if (input.resume === true) await client.query('UPDATE support.channels SET stopped_reason = NULL, updated_at = now() WHERE tenant_id = $1 AND app = $2', [ctx.tenantId, app]);
      });
      return this.settings(ctx, app);
    },
    async submitTemplate(ctx, readyId, app = 'whatsapp') {
      manages(ctx); known(app);
      const channel = await asSystem(pool, (client) => channelOf(client, ctx.tenantId, app)); const provider = providers.get(channel?.provider) || fail(409, 'NO_CHANNEL'); if (!provider.submitTemplate) fail(409, 'NO_TEMPLATES');
      const t = await withIdentity(pool, ctx, async (client) => {
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 1))', [`${ctx.tenantId}:${readyId}`]);
        const ready = (await readAll(client)).find((r) => r.id === readyId) || fail(404, 'READY_TEXT_NOT_FOUND');
        const id = ready.key || ready.id; const body = templateBody(ready.body);
        // The app refuses a text that begins or ends with a blank, so say it here at once.
        const edge = body.replace(/^[\s.,،!؟?:]+|[\s.,،!؟?:]+$/g, ''); if (/^\{\{|\}\}$/.test(edge)) fail(400, 'BLANK_AT_EDGE');
        const language = provider.languages[languageOfText(body)] || fail(409, 'LANGUAGE_NOT_APPROVED');
        const last = await latest(client, ctx.tenantId, app, id);
        if (last?.body === body && ['pending', 'approved'].includes(last.status)) fail(409, 'ALREADY_SUBMITTED');
        const version = (last?.version || 0) + 1;
        const name = `${ready.key || `text_${ready.id.slice(0, 8)}`}_${ctx.tenantId.slice(0, 4)}_${version}`.toLowerCase();
        const row = (await client.query('INSERT INTO support.templates (tenant_id, app, ready_text, version, name, language, body) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id', [ctx.tenantId, app, id, version, name, language, body])).rows[0];
        await audit(client, ctx, ctx.tenantId, 'template.submit', 'template', row.id, null, { name });
        return { id: row.id, name, language, body, examples: valuesFor(body, EXAMPLES) };
      });
      let r; try { r = await provider.submitTemplate(open(channel), t); } catch { r = { error: { code: 'NO_ANSWER' } }; }
      await asSystem(pool, (client) => client.query("UPDATE support.templates SET status = $3, reason = $4, category = $5, updated_at = now() WHERE tenant_id = $1 AND id = $2 AND status = 'pending'",
        [ctx.tenantId, t.id, r.error ? 'rejected' : r.status, r.error ? r.error.code : null, r.category || 'utility']));
      return this.settings(ctx, app);
    },

    // --- the host platform's server ---
    async putChannel(tenantRef, app, input) {
      const provider = providers.get(String(input.provider || '')); if (!provider || provider.app !== app) fail(400, 'UNKNOWN_PROVIDER');
      if (!config.channelSecret || provider.problems.length) fail(503, 'PROVIDER_NOT_READY');
      const [accountRef, token] = [text(input.accountRef, 'INVALID_ACCOUNT'), text(input.token, 'INVALID_TOKEN_VALUE', 2000)]; if (!/^[\w.-]+$/.test(accountRef)) fail(400, 'INVALID_ACCOUNT');
      const businessRef = input.businessRef ? text(input.businessRef, 'INVALID_BUSINESS') : null; if (businessRef ? !/^[\w.-]+$/.test(businessRef) : provider.needsBusiness) fail(400, 'INVALID_BUSINESS');
      const address = input.address ? labels.get(app)?.address.clean(input.address, config) || fail(400, 'INVALID_ADDRESS') : null;
      return asSystem(pool, async (client) => {
        const tenant = (await client.query('SELECT id FROM support.tenants WHERE external_ref = $1', [tenantRef])).rows[0] || fail(404, 'TENANT_NOT_FOUND');
        await client.query(`INSERT INTO support.channels (tenant_id, app, provider, account_ref, business_ref, display_address, token_sealed) VALUES ($1,$2,$3,$4,$5,$6,$7)
          ON CONFLICT (tenant_id, app) DO UPDATE SET provider = excluded.provider, account_ref = excluded.account_ref, business_ref = excluded.business_ref, display_address = excluded.display_address,
            token_sealed = excluded.token_sealed, stopped_reason = NULL, updated_at = now()`, [tenant.id, app, provider.id, accountRef, businessRef, address, seal(token, config.channelSecret)]);
        await audit(client, { side: 'system' }, tenant.id, 'channel.put', 'tenant', tenant.id, null, { app, provider: provider.id });
        return { app, provider: provider.id, connected: true }; // the token is never given back
      });
    },
    removeChannel: (tenantRef, app) => asSystem(pool, async (client) => {
      const tenant = (await client.query('SELECT id FROM support.tenants WHERE external_ref = $1', [tenantRef])).rows[0] || fail(404, 'TENANT_NOT_FOUND');
      await client.query("UPDATE support.external_messages SET status = 'held', reason = 'NO_CHANNEL' WHERE tenant_id = $1 AND app = $2 AND status = 'queued'", [tenant.id, app]);
      const gone = (await client.query('DELETE FROM support.channels WHERE tenant_id = $1 AND app = $2 RETURNING app', [tenant.id, app])).rows.length > 0;
      if (gone) await audit(client, { side: 'system' }, tenant.id, 'channel.remove', 'tenant', tenant.id, null, { app });
      return { removed: gone };
    }),
    // "This happened to that order". Sends the store's text for it when everything allows, and otherwise says why not.
    // A delivery is also the moment to ask for a rating, as its own message some hours later, when the store switched that on.
    // The same, for a change that the service wrote down itself: it knows the card, whether or not the platform knows that customer.
    async reportHere(tenantId, contactId, input) {
      const ref = await asSystem(pool, async (client) => (await client.query('SELECT external_ref FROM support.tenants WHERE id = $1', [tenantId])).rows[0]?.external_ref);
      return ref ? this.report(ref, { ...input, contactId: undefined }, contactId) : null;
    },
    async report(tenantRef, input, contactId = null) {
      const done = await this.tellOnce(tenantRef, input, contactId);
      return input.event === 'delivered' ? { ...done, rating: await this.tellOnce(tenantRef, { ...input, event: 'ask_rating' }, contactId) } : done;
    },
    // One event reaches the customer once, on one app: first where they are talking to the store right now, which costs nothing, then by an approved text.
    async tellOnce(tenantRef, input, contactId) {
      const order = input.app ? [known(input.app)] : [...servedApps].sort((x, y) => templated(x) - templated(y)); const said = [];
      for (const app of order) { const r = await this.tell(tenantRef, input, app, contactId); if (r.sent || r.messageId) return { ...r, app }; said.push(r); }
      return said.find((r) => !['NOT_AUTOMATIC', 'NO_ADDRESS', 'NO_CHANNEL'].includes(r.reason)) || said.at(-1);
    },
    async tell(tenantRef, input, app, contactId) {
      const [event, customerRef, contextRef] = [text(input.event, 'INVALID_EVENT', 50), contactId ? null : text(input.customerRef, 'INVALID_CUSTOMER_REF'), text(input.contextRef, 'INVALID_CONTEXT')];
      return asSystem(pool, async (client) => {
        const tenant = (await client.query('SELECT id, name, status, external_auto_on, language FROM support.tenants WHERE external_ref = $1', [tenantRef])).rows[0] || fail(404, 'TENANT_NOT_FOUND');
        const not = (reason) => ({ sent: false, reason });
        if (!tenant.external_auto_on || tenant.status !== 'active') return not('SECTION_OFF');
        if (!(await client.query('SELECT 1 FROM support.auto_texts WHERE tenant_id = $1 AND app = $2 AND event = $3', [tenant.id, app, event])).rows.length) return not('NOT_AUTOMATIC');
        const contact = (await client.query('SELECT id, name FROM support.contacts WHERE tenant_id = $1 AND CASE WHEN $3::uuid IS NULL THEN external_ref = $2 ELSE id = $3::uuid END FOR UPDATE', [tenant.id, customerRef, contactId])).rows[0]; if (!contact) return not('CUSTOMER_UNKNOWN');
        const keyOn = (x) => `event:${x}:${event}:${contact.id}:${contextRef}`; const key = keyOn(app); // one event of one order is one message, however often it is reported and on whichever app
        const before = (await client.query('SELECT id, status, reason FROM support.external_messages WHERE tenant_id = $1 AND idempotency_key = ANY($2) LIMIT 1', [tenant.id, servedApps.map(keyOn)])).rows[0];
        if (before) return before.status === 'held' ? { ...not(before.reason), messageId: before.id } : { sent: true, messageId: before.id, deduped: true };
        const a = (await client.query('SELECT * FROM support.contact_accounts WHERE tenant_id = $1 AND contact_id = $2 AND app = $3 ORDER BY consent DESC NULLS LAST, created_at DESC LIMIT 1', [tenant.id, contact.id, app])).rows[0]; if (!a) return not('NO_ADDRESS');
        const ready = (await readAll(client, 'external', tenant.id)).find((r) => r.key === event) || fail(400, 'UNKNOWN_EVENT');
        const facts = { ...await factsOf(client, config, tenant.id, contact.id, contextRef, ready.body), customer_name: contact.name, store_name: tenant.name }; facts.cancel_reason ||= phrase(tenant.language, 'no_reason'); // nobody is there to fill it, and the news should not wait for it
        // Asking for a rating waits until the customer has seen the order, and then for the store to be open.
        let planned = new Date();
        if (asksRating(ready.body)) {
          if (!config.publicUrl) return not('RATING_LINKS_OFF');
          const link = await linkForContact(client, config, tenant.id, contact.id, contextRef, null); if (link.rated) return not('ALREADY_RATED'); facts.rating_link = link.url;
          const at = Date.now() + RATING_AFTER_HOURS * 3600000; const hours = await readHours(client, tenant.id); planned = new Date(!hours || isOpen(hours, at) ? at : nextOpening(hours, at) ?? at);
        }
        const filled = fill(ready.body, facts);
        if (!templated(app)) { // inside the window or not at all: nothing is kept as "not sent", because another app or a person may still say it
          const channel = await channelOf(client, tenant.id, app); const provider = providers.get(channel?.provider); if (!provider) return not('NO_CHANNEL');
          const why = askedToStop(a) || a.consent === false ? 'ASKED_TO_STOP' : !(windowEnds(provider, a.last_in_at) > planned) ? 'WINDOW_CLOSED' : filled.missing.length ? 'BLANK_LEFT' : provider.tooLong?.(filled.text) ? 'TOO_LONG' : await obstacle(client, tenant.id, app);
          if (why) return not(why);
          const { id } = (await client.query(`INSERT INTO support.external_messages (tenant_id, contact_id, account_id, app, direction, kind, body, context_ref, status, idempotency_key, planned_at, due_at)
            VALUES ($1,$2,$3,$4,'out','text',$5,$6,'queued',$7,$8,$8) RETURNING id`, [tenant.id, contact.id, a.id, app, filled.text, contextRef, key, planned])).rows[0];
          await client.query('UPDATE support.contacts SET updated_at = now() WHERE id = $1', [contact.id]);
          return { sent: true, messageId: id, ...(planned > new Date() && { planned }) };
        }
        const t = await usable(client, tenant.id, app, ready);
        const why = askedToStop(a) || a.consent === false ? 'ASKED_TO_STOP' : a.consent !== true ? 'NO_CONSENT' : !t ? 'TEMPLATE_NOT_APPROVED' : filled.missing.length ? 'BLANK_LEFT' : await obstacle(client, tenant.id, app);
        const { id } = (await client.query(`INSERT INTO support.external_messages (tenant_id, contact_id, account_id, app, direction, kind, body, template_id, template_values, context_ref, status, reason, idempotency_key, planned_at, due_at)
          VALUES ($1,$2,$3,$4,'out','template',$5,$6,$7,$8,$9,$10,$11,$12,$12) RETURNING id`, [tenant.id, contact.id, a.id, app, filled.text, t?.id || null, t && !filled.missing.length ? JSON.stringify(valuesFor(t.body, facts)) : null, contextRef, why ? 'held' : 'queued', why, key, planned])).rows[0];
        await client.query('UPDATE support.contacts SET updated_at = now() WHERE id = $1', [contact.id]);
        return why ? { ...not(why), messageId: id } : { sent: true, messageId: id, ...(planned > new Date() && { planned }) };
      });
    },

    // --- the provider's server ---
    hookChallenge(id, query) { const answer = providers.get(id)?.challenge(query); return answer === null || answer === undefined ? fail(403, 'FORBIDDEN') : { file: Buffer.from(answer), type: 'text/plain; charset=utf-8' }; },
    async hook(id, raw, headers) {
      const provider = providers.get(id) || fail(404, 'NOT_FOUND'); if (!provider.authentic(raw, headers)) fail(401, 'INVALID_SIGNATURE');
      let body; try { body = JSON.parse(raw.toString('utf8')); } catch { fail(400, 'INVALID_JSON'); }
      for (const e of provider.parse(body)) await this.apply(provider, e); // each on its own; a failure is reported to the provider, which sends all of it again
      return { ok: true };
    },
    async apply(provider, e) {
      return asSystem(pool, async (client) => {
        if (e.type === 'template') return client.query(`UPDATE support.templates t SET status = coalesce($5, t.status), reason = CASE WHEN $5::text IS NULL THEN t.reason ELSE $6 END, category = coalesce($7, t.category), updated_at = now()
          FROM support.channels c WHERE c.tenant_id = t.tenant_id AND c.app = t.app AND c.provider = $1 AND c.business_ref = $2 AND t.name = $3 AND t.language = $4`, [provider.id, e.businessRef, e.name, e.language, e.status || null, e.reason || null, e.category || null]);
        const channel = (await client.query('SELECT tenant_id, app FROM support.channels WHERE provider = $1 AND account_ref = $2', [provider.id, e.accountRef])).rows[0];
        if (!channel) return null; // not one of ours any more
        return { message: receive, status: progress, echo, seen, deleted, opened }[e.type]?.(client, channel, e, provider) ?? null;
      });
    },

    // --- the worker ---
    async work() {
      for (const p of config.providers) for (const e of p.collect?.() || []) await this.apply(p, e);
      // Handed over and never answered, because the process died in between: it may have gone, so it is not sent twice.
      await asSystem(pool, (client) => client.query("UPDATE support.external_messages SET status = 'unknown' WHERE status = 'sending' AND due_at < now() - interval '2 minutes'"));
      const jobs = await asSystem(pool, async (client) => (await client.query(
        `WITH next AS (SELECT m.tenant_id, m.id FROM support.external_messages m
             WHERE m.status = 'queued' AND m.due_at <= now() AND NOT EXISTS (SELECT 1 FROM support.external_messages o WHERE o.tenant_id = m.tenant_id AND o.contact_id = m.contact_id
               AND o.status IN ('queued','sending') AND o.planned_at <= now() AND (o.created_at, o.id) < (m.created_at, m.id)) -- one after another to the same person
             ORDER BY m.due_at LIMIT 20 FOR UPDATE SKIP LOCKED)
         UPDATE support.external_messages m SET status = 'sending', attempts = attempts + 1, due_at = now() FROM next WHERE m.tenant_id = next.tenant_id AND m.id = next.id RETURNING m.*`)).rows);
      await Promise.all(jobs.map((m) => deliver(m)));
      return jobs.length + await fetchPictures() + await fetchNames();
    },
  };

  // The account that wrote, on its card. A first message opens a card; a link made for one customer brings them to theirs.
  async function whoWrote(client, tenantId, app, e, provider) {
    const address = e.address ? labels.get(app)?.address.clean(app === 'whatsapp' ? `+${e.address}` : e.address, config) || null : null; if (!address && !e.userRef) return null;
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 2))', [`${tenantId}:${app}:${address || e.userRef}`]); // two first messages at once open one card
    const find = async (column, value) => value && (await client.query(`SELECT id, contact_id, user_ref FROM support.contact_accounts WHERE tenant_id = $1 AND app = $2 AND ${column} = $3 FOR UPDATE`, [tenantId, app, value])).rows[0];
    const [byAddress, byUser] = [await find('address', address), await find('user_ref', e.userRef)];
    const invited = /^[a-z2-9]{24}$/.test(e.ref || '') && (await client.query("UPDATE support.contact_links SET used_at = now() WHERE code = $1 AND tenant_id = $2 AND app = $3 AND used_at IS NULL AND expires_at > now() RETURNING contact_id", [e.ref, tenantId, app])).rows[0]?.contact_id;
    let a = byAddress || byUser;
    if (!a) {
      const contactId = invited || (await client.query('INSERT INTO support.contacts (tenant_id, name) VALUES ($1,$2) RETURNING id', [tenantId, (e.name || '').trim().slice(0, 200) || await nameless(client, tenantId)])).rows[0].id;
      a = (await client.query('INSERT INTO support.contact_accounts (tenant_id, contact_id, app, address, user_ref, look_up_at) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, contact_id, user_ref', [tenantId, contactId, app, address, e.userRef, provider.profile && !e.name ? new Date() : null])).rows[0];
    } else if (byAddress && e.userRef && !byAddress.user_ref && !byUser) await client.query('UPDATE support.contact_accounts SET user_ref = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, a.id, e.userRef]);
    else if (!byAddress && address) await client.query('UPDATE support.contact_accounts SET address = $3 WHERE tenant_id = $1 AND id = $2 AND address IS NULL', [tenantId, a.id, address]);
    if (invited && a.contact_id !== invited && await join(client, tenantId, invited, a.contact_id)) a.contact_id = invited;
    return a;
  }
  // Two cards that turned out to be one person. Cards that the platform knows as two customers stay two.
  async function join(client, tenantId, keepId, goneId) {
    const { rows } = await client.query('SELECT id, external_ref FROM support.contacts WHERE tenant_id = $1 AND id = ANY($2) ORDER BY id FOR UPDATE', [tenantId, [keepId, goneId]]);
    const [keep, gone] = [rows.find((r) => r.id === keepId), rows.find((r) => r.id === goneId)]; if (!keep || !gone || gone.external_ref) return false;
    await mergeCards(client, keep, gone); await audit(client, { side: 'system' }, tenantId, 'contact.merge', 'contact', keepId, null, { from: goneId }); return true;
  }
  async function seenBefore(client, tenantId, app, id) { return (await client.query('SELECT 1 FROM support.external_messages WHERE tenant_id = $1 AND app = $2 AND provider_message_id = $3', [tenantId, app, id])).rows.length > 0; }
  async function receive(client, { tenant_id: tenantId, app }, e, provider) {
    if (await seenBefore(client, tenantId, app, e.id)) return null;
    const a = await whoWrote(client, tenantId, app, e, provider); if (!a) return null;
    const at = new Date(Math.min(Number(e.at) || Date.now(), Date.now()));
    const { id } = (await client.query(`INSERT INTO support.external_messages (tenant_id, contact_id, account_id, app, direction, kind, body, status, reason, provider_message_id, media_ref, idempotency_key) VALUES ($1,$2,$3,$4,'in',$5,$6,'received',$7,$8,$9,$10) RETURNING id`,
      [tenantId, a.contact_id, a.id, app, e.kind, String(e.text || '').slice(0, 5000), e.original || null, e.id, e.mediaRef || null, `in:${app}:${e.id}`])).rows[0];
    const stopWord = e.kind === 'text' && STOP.has(bare(e.text));
    await client.query(`UPDATE support.contact_accounts SET last_in_at = greatest(last_in_at, $3), consent = CASE WHEN $4 THEN FALSE ELSE consent END, consent_at = CASE WHEN $4 THEN greatest(now(), $3) ELSE consent_at END,
      consent_from = CASE WHEN $4 THEN 'customer' ELSE consent_from END WHERE tenant_id = $1 AND id = $2`, [tenantId, a.id, at, stopWord]);
    await client.query('UPDATE support.contacts SET updated_at = now() WHERE id = $1', [a.contact_id]);
    await emit(client, tenantId, stopWord ? 'external.stop_asked' : 'external.received', { contactId: a.contact_id, app, kind: e.kind, messageId: id });
    if (!stopWord) await queuePush(client, config, { tenantId, contactId: a.contact_id, reason: 'external' });
    return id;
  }
  async function progress(client, { tenant_id: tenantId, app }, e) {
    const m = (await client.query('SELECT id, status, contact_id FROM support.external_messages WHERE tenant_id = $1 AND app = $2 AND (provider_message_id = $3 OR id = $4::uuid) AND direction = \'out\' FOR UPDATE', [tenantId, app, e.id, isId(e.ours) ? e.ours : null])).rows[0];
    if (!m || m.status === 'held') return null;
    const forward = e.status === 'failed' ? (RANK[m.status] ?? 9) < RANK.delivered : RANK[e.status] > (RANK[m.status] ?? 9); // reports may come late or out of order
    await client.query('UPDATE support.external_messages SET provider_message_id = coalesce(provider_message_id, $3), status = CASE WHEN $4 THEN $5 ELSE status END, reason = CASE WHEN $4 THEN $6 ELSE reason END, billable = coalesce($7, billable), charge_category = coalesce($8, charge_category) WHERE tenant_id = $1 AND id = $2',
      [tenantId, m.id, e.id, forward, e.status, e.error?.code || null, e.billable ?? null, e.category || null]);
    if (forward && e.status === 'failed') { await emit(client, tenantId, 'external.failed', { contactId: m.contact_id, app, messageId: m.id, reason: e.error?.code || null }); if (e.error?.kind === 'account') await stop(client, tenantId, app, e.error.code); }
    return m.id;
  }

  // They came back through one of our links without writing yet. The app counts that as writing, so an answer may go.
  async function opened(client, { tenant_id: tenantId, app }, e, provider) {
    const known = (await client.query('SELECT 1 FROM support.contact_accounts WHERE tenant_id = $1 AND app = $2 AND user_ref = $3', [tenantId, app, e.userRef])).rows.length; if (!known) return null;
    const a = await whoWrote(client, tenantId, app, e, provider);
    if (e.ref) await client.query('UPDATE support.contact_accounts SET last_in_at = greatest(last_in_at, least($3, now())) WHERE tenant_id = $1 AND id = $2', [tenantId, a.id, e.at]);
    return a.id;
  }
  // Someone of the store answered from the app itself. It is shown here too, so nobody answers twice.
  async function echo(client, { tenant_id: tenantId, app }, e, provider) {
    if (await seenBefore(client, tenantId, app, e.id)) return null;
    const a = await whoWrote(client, tenantId, app, e, provider); if (!a) return null;
    // Our own message may be echoed before the app has answered the call that sent it.
    const ours = (await client.query(`UPDATE support.external_messages SET provider_message_id = $4, status = CASE WHEN status IN ('sending','unknown') THEN 'accepted' ELSE status END, reason = NULL WHERE tenant_id = $1 AND id = (SELECT id FROM support.external_messages
      WHERE tenant_id = $1 AND account_id = $2 AND direction = 'out' AND status IN ('sending','unknown','accepted') AND provider_message_id IS NULL AND body = $3 AND created_at > now() - interval '1 day' ORDER BY created_at LIMIT 1) RETURNING id`, [tenantId, a.id, e.text || '', e.id])).rows[0];
    if (ours) return ours.id;
    const { id } = (await client.query(`INSERT INTO support.external_messages (tenant_id, contact_id, account_id, app, direction, kind, body, status, reason, provider_message_id, media_ref, idempotency_key) VALUES ($1,$2,$3,$4,'out',$5,$6,'sent',$7,$8,$9,$10) RETURNING id`,
      [tenantId, a.contact_id, a.id, app, e.kind, String(e.text || '').slice(0, 5000), e.original || null, e.id, e.mediaRef || null, `echo:${app}:${e.id}`])).rows[0];
    await client.query('UPDATE support.contact_accounts SET read_at = greatest(read_at, now()) WHERE tenant_id = $1 AND id = $2', [tenantId, a.id]);
    await client.query('UPDATE support.contacts SET updated_at = now() WHERE id = $1', [a.contact_id]);
    return id;
  }
  // "Read up to here": by a moment, or by a message.
  function seen(client, { tenant_id: tenantId, app }, e) { return client.query(`UPDATE support.external_messages m SET status = 'read' FROM support.contact_accounts a WHERE a.tenant_id = $1 AND a.app = $2 AND a.user_ref = $3 AND m.tenant_id = a.tenant_id AND m.account_id = a.id
    AND m.direction = 'out' AND m.status IN ('accepted','sent','delivered') AND m.created_at <= coalesce($4::timestamptz, (SELECT created_at FROM support.external_messages WHERE tenant_id = $1 AND app = $2 AND provider_message_id = $5))`, [tenantId, app, e.userRef, e.until, e.id]); }
  async function deleted(client, { tenant_id: tenantId, app }, e) {
    const { rows } = await client.query("UPDATE support.external_messages SET body = '', kind = 'other', reason = 'DELETED', media_ref = NULL WHERE tenant_id = $1 AND app = $2 AND direction = 'in' AND (provider_message_id = $3 OR provider_message_id LIKE $4) RETURNING id", [tenantId, app, e.id, `${String(e.id).replace(/[\\%_]/g, '\\$&')}#%`]);
    await client.query('DELETE FROM support.external_pictures WHERE tenant_id = $1 AND message_id = ANY($2)', [tenantId, rows.map((r) => r.id)]);
    return rows.length;
  }

  async function deliver(m) {
    const finish = (status, reason, extra = {}) => asSystem(pool, async (client) => {
      const row = (await client.query("UPDATE support.external_messages SET provider_message_id = coalesce(provider_message_id, $3), status = CASE WHEN status IN ('sending','unknown') THEN $4 ELSE status END, reason = CASE WHEN status IN ('sending','unknown') THEN $5 ELSE reason END, due_at = now() + $6::int * interval '1 second' WHERE tenant_id = $1 AND id = $2 RETURNING status",
        [m.tenant_id, m.id, extra.providerId || null, status, reason, extra.wait || 0])).rows[0];
      if (extra.stop) await stop(client, m.tenant_id, m.app, reason === 'CHANNEL_STOPPED' ? extra.stop : reason);
      if (row?.status === 'failed') await emit(client, m.tenant_id, 'external.failed', { contactId: m.contact_id, app: m.app, messageId: m.id, reason });
    });
    // Things may have changed while it waited: look again right before it goes.
    const now = await asSystem(pool, async (client) => ({ channel: await channelOf(client, m.tenant_id, m.app), on: (await client.query('SELECT external_auto_on AND status = \'active\' AS on FROM support.tenants WHERE id = $1', [m.tenant_id])).rows[0].on,
      a: (await client.query('SELECT * FROM support.contact_accounts WHERE tenant_id = $1 AND id = $2', [m.tenant_id, m.account_id])).rows[0], t: m.template_id && (await client.query('SELECT * FROM support.templates WHERE tenant_id = $1 AND id = $2', [m.tenant_id, m.template_id])).rows[0] }));
    const provider = providers.get(now.channel?.provider);
    const why = !now.on ? 'SECTION_OFF' : !provider ? 'NO_CHANNEL' : now.channel.stopped_reason ? 'CHANNEL_STOPPED' : !now.a || (!now.a.address && !now.a.user_ref) || (!templated(m.app) && !now.a.user_ref) ? 'NO_ADDRESS' : askedToStop(now.a) || (now.t && now.a.consent !== true) ? 'ASKED_TO_STOP'
      : now.t && (now.t.status !== 'approved' || now.t.category !== 'utility') ? 'TEMPLATE_NOT_APPROVED' : Date.now() - m.planned_at > STALE_HOURS * 3600000 ? 'TOO_LATE' : !now.t && !(windowEnds(provider, now.a.last_in_at) > new Date()) ? 'WINDOW_CLOSED' : null;
    if (why) return finish('held', why);
    let r;
    try { r = await provider.send(open(now.channel), { id: m.id, address: now.a.address, userRef: now.a.user_ref, text: m.body, template: now.t && { name: now.t.name, language: now.t.language, values: m.template_values || [] } }); }
    catch { return finish('unknown', 'NO_ANSWER'); }
    if (!r.error) return finish('accepted', null, { providerId: r.id });
    if (r.error.kind === 'account') return finish('held', 'CHANNEL_STOPPED', { stop: r.error.code });
    if (r.error.kind === 'later' && m.attempts < MAX_ATTEMPTS) return finish('queued', r.error.code, { wait: 5 * 3 ** m.attempts });
    return finish('failed', r.error.code);
  }

  async function fetchPictures() {
    const rows = await asSystem(pool, async (client) => (await client.query(`WITH next AS (SELECT tenant_id, id FROM support.external_messages WHERE media_ref IS NOT NULL AND due_at <= now() ORDER BY due_at LIMIT 5 FOR UPDATE SKIP LOCKED)
      UPDATE support.external_messages m SET attempts = attempts + 1, due_at = now() + interval '2 minutes' FROM next WHERE m.tenant_id = next.tenant_id AND m.id = next.id RETURNING m.*`)).rows);
    for (const m of rows) {
      const channel = await asSystem(pool, (client) => channelOf(client, m.tenant_id, m.app)); const provider = providers.get(channel?.provider);
      let r; try { r = provider ? await provider.media(open(channel), m.media_ref) : { error: { kind: 'no', code: 'NO_CHANNEL' } }; } catch { r = { error: { kind: 'later', code: 'NO_ANSWER' } }; }
      let pic = null; if (r.bytes) try { pic = cleanJpeg(r.bytes); } catch { r = { error: { kind: 'no', code: 'NOT_A_JPEG' } }; }
      if (r.error?.kind === 'later' && m.attempts < MAX_ATTEMPTS) continue; // it is due again in two minutes
      await asSystem(pool, async (client) => {
        if (pic) await client.query('INSERT INTO support.external_pictures (tenant_id, message_id, width, height, bytes) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING', [m.tenant_id, m.id, pic.width, pic.height, pic.bytes]);
        await client.query('UPDATE support.external_messages SET media_ref = NULL, reason = $3 WHERE tenant_id = $1 AND id = $2', [m.tenant_id, m.id, pic ? null : r.error?.code || 'NOT_A_JPEG']);
      });
    }
    return rows.length;
  }

  async function fetchNames() {
    const rows = await asSystem(pool, async (client) => (await client.query(`WITH next AS (SELECT tenant_id, id FROM support.contact_accounts WHERE look_up_at <= now() ORDER BY look_up_at LIMIT 5 FOR UPDATE SKIP LOCKED)
      UPDATE support.contact_accounts a SET look_up_at = CASE WHEN a.created_at > now() - interval '1 day' THEN now() + interval '10 minutes' END FROM next WHERE a.tenant_id = next.tenant_id AND a.id = next.id RETURNING a.*`)).rows);
    for (const a of rows) {
      const channel = await asSystem(pool, (client) => channelOf(client, a.tenant_id, a.app)); const provider = providers.get(channel?.provider);
      let r; try { r = provider?.profile && channel ? await provider.profile(open(channel), a.user_ref) : { error: { kind: 'no' } }; } catch { r = { error: { kind: 'later' } }; }
      if (r.error?.kind === 'later') continue; // tried again in ten minutes, for a day
      await asSystem(pool, async (client) => {
        const mine = (await client.query('UPDATE support.contact_accounts SET look_up_at = NULL WHERE tenant_id = $1 AND id = $2 RETURNING contact_id', [a.tenant_id, a.id])).rows[0]; if (!mine || r.error) return;
        if (r.name) await client.query('UPDATE support.contacts SET name = $3 WHERE tenant_id = $1 AND id = $2 AND name = ANY($4::text[])', [a.tenant_id, mine.contact_id, r.name.trim().slice(0, 200) || NAMELESS[0], NAMELESS]);
        const address = r.address && labels.get(a.app)?.address.clean(r.address, config); if (!address) return;
        const holder = (await client.query('SELECT id, contact_id, user_ref, consent, consent_at, consent_from FROM support.contact_accounts WHERE tenant_id = $1 AND app = $2 AND address = $3 AND id <> $4 FOR UPDATE', [a.tenant_id, a.app, address, a.id])).rows[0];
        if (holder) { // staff had typed this very account on a card: it is the same customer
          if (holder.user_ref || (holder.contact_id !== mine.contact_id && !(await join(client, a.tenant_id, holder.contact_id, mine.contact_id)))) return;
          await client.query('UPDATE support.external_messages SET account_id = $3 WHERE tenant_id = $1 AND account_id = $2', [a.tenant_id, holder.id, a.id]); await client.query('DELETE FROM support.contact_accounts WHERE tenant_id = $1 AND id = $2', [a.tenant_id, holder.id]);
          if (holder.consent_at) await client.query('UPDATE support.contact_accounts SET consent = $3, consent_at = $4, consent_from = $5 WHERE tenant_id = $1 AND id = $2 AND consent_at IS NULL', [a.tenant_id, a.id, holder.consent, holder.consent_at, holder.consent_from]);
        }
        await client.query('UPDATE support.contact_accounts SET address = $3 WHERE tenant_id = $1 AND id = $2 AND address IS NULL', [a.tenant_id, a.id, address]);
      });
    }
    return rows.length;
  }
}
