// The external section, by hand: a customer's card, a ready text, and a link that opens the app on the person's own phone.
import { withIdentity, asSystem, audit, emit } from '../db.js';
import { fail } from '../errors.js';
import { readAll, fill, hasBlank, asksRating } from './ready_texts.js';
import { windowEnds } from './automatic.js';
import { linkForContact, newCode } from './ratings.js';
import { saveOrder, factsOf } from './orders.js';
import { queuePush } from './notifications.js';

const mayWrite = (ctx) => { if (ctx.role === 'viewer') fail(403, 'VIEWER_CANNOT_WRITE'); };
const manages = (ctx) => { if (!['owner', 'admin'].includes(ctx.role)) fail(403, 'FORBIDDEN'); };
const clean = (v, code, max = 200) => { const s = typeof v === 'string' || typeof v === 'number' ? String(v).trim() : ''; if (!s || s.length > max) fail(400, code); return s; };

// Everything of one card moves to another. The caller has decided that they are one person, and holds both.
export async function mergeCards(client, keep, gone) {
  await client.query('UPDATE support.contact_accounts SET contact_id = $1 WHERE contact_id = $2', [keep.id, gone.id]);
  for (const t of ['external_log', 'external_messages', 'rating_links', 'ratings', 'tickets', 'contact_links', 'order_requests', 'contact_moves']) await client.query(`UPDATE support.${t} SET contact_id = $1 WHERE contact_id = $2`, [keep.id, gone.id]);
  // An order brings its steps and links along (ON UPDATE CASCADE). One that both cards hold stays as the kept card has it.
  await client.query('UPDATE support.contact_contexts g SET contact_id = $1 WHERE g.contact_id = $2 AND NOT EXISTS (SELECT 1 FROM support.contact_contexts k WHERE k.tenant_id = g.tenant_id AND k.contact_id = $1 AND k.ref = g.ref)', [keep.id, gone.id]);
  await client.query('UPDATE support.contacts SET assigned_to = coalesce(assigned_to, (SELECT assigned_to FROM support.contacts WHERE id = $2)) WHERE id = $1', [keep.id, gone.id]);
  await client.query('DELETE FROM support.contacts WHERE id = $1', [gone.id]);
  await client.query('UPDATE support.contacts SET external_ref = coalesce(external_ref, $2), updated_at = now() WHERE id = $1', [keep.id, gone.external_ref]);
}

export function createExternal(pool, config) {
  const apps = new Map(config.apps.map((a) => [a.id, a]));
  const appOf = (id) => apps.get(id) || fail(400, 'UNKNOWN_APP');
  const addressFor = (app, raw) => app.address.clean(raw ?? '', config) || fail(400, 'INVALID_ADDRESS');
  const describe = (a) => ({ id: a.id, label: a.label, carriesText: a.carriesText, comesBack: a.comesBack === true, addressLabel: a.address.label, addressHint: a.address.hint });

  async function card(client, id, { lock = false } = {}) {
    return (await client.query(`SELECT id, name, external_ref, assigned_to FROM support.contacts WHERE id = $1${lock ? ' FOR UPDATE' : ''}`, [id])).rows[0] || fail(404, 'CONTACT_NOT_FOUND');
  }
  const touch = (client, id) => client.query('UPDATE support.contacts SET updated_at = now() WHERE id = $1', [id]);

  // Puts an address on a card. When another card of the store holds it, say whose, so a person can decide to merge.
  async function attach(client, tenantId, contactId, app, address) {
    const row = (await client.query('INSERT INTO support.contact_accounts (tenant_id, contact_id, app, address) VALUES ($1,$2,$3,$4) ON CONFLICT (tenant_id, app, address) DO NOTHING RETURNING id', [tenantId, contactId, app.id, address])).rows[0];
    if (row) return { accountId: row.id };
    const holder = (await client.query('SELECT a.id, c.id AS contact_id, c.name FROM support.contact_accounts a JOIN support.contacts c ON c.tenant_id = a.tenant_id AND c.id = a.contact_id WHERE a.tenant_id = $1 AND a.app = $2 AND a.address = $3', [tenantId, app.id, address])).rows[0];
    return holder.contact_id === contactId ? { accountId: holder.id } : { heldBy: { contactId: holder.contact_id, name: holder.name } };
  }

  async function linkingUrl(client, tenantId, contactId, app) {
    const own = (await client.query('SELECT address FROM support.store_accounts WHERE tenant_id = $1 AND app = $2', [tenantId, app.id])).rows[0]; if (!own || !app.comesBack) return null;
    const made = (await client.query("SELECT code FROM support.contact_links WHERE tenant_id = $1 AND contact_id = $2 AND app = $3 AND used_at IS NULL AND expires_at > now() + interval '1 day' LIMIT 1", [tenantId, contactId, app.id])).rows[0];
    const code = made?.code || newCode(); if (!made) await client.query('INSERT INTO support.contact_links (code, tenant_id, contact_id, app) VALUES ($1,$2,$3,$4)', [code, tenantId, contactId, app.id]);
    return app.chatLink(own.address, '', code);
  }

  return {
    apps: () => ({ apps: [...apps.values()].map(describe) }),

    async listContacts(ctx, { q, app, assigned, cursor, limit }) {
      const n = Math.min(Math.max(Number(limit) || 30, 1), 50);
      let from = [null, null];
      if (cursor) { try { from = JSON.parse(Buffer.from(cursor, 'base64url')); } catch { fail(400, 'INVALID_CURSOR'); } if (!Array.isArray(from) || from.length !== 2 || Number.isNaN(Date.parse(from[0]))) fail(400, 'INVALID_CURSOR'); }
      const like = (s) => `%${s.replace(/[\\%_]/g, '\\$&')}%`;
      const word = q ? String(q).trim().slice(0, 100) : '';
      // A number typed the local way finds the stored one, and so does part of it.
      const digits = apps.get('whatsapp')?.address.clean(word, config) || word.replace(/^0+/, '');
      return withIdentity(pool, ctx, async (client) => {
        const { rows } = await client.query(
          `SELECT c.id, c.name, c.assigned_to AS "assignedTo", c.updated_at::text AS sort_key, (SELECT coalesce(json_agg(a.app ORDER BY a.created_at), '[]') FROM support.contact_accounts a WHERE a.tenant_id = c.tenant_id AND a.contact_id = c.id) AS apps,
             (SELECT json_build_object('app', x.app, 'direction', x.direction, 'kind', x.kind, 'body', left(x.body, 140), 'status', x.status, 'at', x.created_at) FROM support.external_messages x WHERE x.tenant_id = c.tenant_id AND x.contact_id = c.id ORDER BY x.created_at DESC, x.id DESC LIMIT 1) AS message,
             (SELECT count(*)::int FROM support.external_messages x JOIN support.contact_accounts a ON a.tenant_id = x.tenant_id AND a.id = x.account_id WHERE x.tenant_id = c.tenant_id AND x.contact_id = c.id AND x.direction = 'in' AND x.created_at > coalesce(a.read_at, '-infinity')) AS unread,
             (SELECT count(*)::int FROM support.external_messages x WHERE x.tenant_id = c.tenant_id AND x.contact_id = c.id AND x.status = 'held' AND x.reason <> 'HANDLED') AS held,
             (SELECT json_build_object('app', l.app, 'actorName', l.actor_name, 'openedAt', l.opened_at) FROM support.external_log l WHERE l.tenant_id = c.tenant_id AND l.contact_id = c.id ORDER BY l.opened_at DESC LIMIT 1) AS last
           FROM support.contacts c
           WHERE c.tenant_id = $1 AND ($2::text IS NULL OR c.name ILIKE $2 OR EXISTS (SELECT 1 FROM support.contact_accounts a WHERE a.tenant_id = c.tenant_id AND a.contact_id = c.id AND (a.address ILIKE $2 OR ($3::text IS NOT NULL AND a.address LIKE $3)))
               OR EXISTS (SELECT 1 FROM support.contact_contexts x WHERE x.tenant_id = c.tenant_id AND x.contact_id = c.id AND (x.ref ILIKE $2 OR x.facts->>'order_number' ILIKE $2)))
             AND ($6::text IS NULL OR EXISTS (SELECT 1 FROM support.contact_accounts a WHERE a.tenant_id = c.tenant_id AND a.contact_id = c.id AND a.app = $6)) AND ($7::uuid IS NULL OR c.assigned_to = $7::uuid)
             AND ($4::timestamptz IS NULL OR (c.updated_at, c.id) < ($4::timestamptz, $5::uuid))
           ORDER BY c.updated_at DESC, c.id DESC LIMIT ${n + 1}`, [ctx.tenantId, word ? like(word) : null, /^\d{3,}$/.test(digits) ? like(digits) : null, from[0], from[1], app || null, assigned === 'me' ? ctx.userId : null]);
        const last = rows[n - 1];
        return { contacts: rows.slice(0, n).map(({ sort_key, ...r }) => r), nextCursor: rows.length > n ? Buffer.from(JSON.stringify([last.sort_key, last.id])).toString('base64url') : null };
      });
    },

    getContact: (ctx, id) => withIdentity(pool, ctx, async (client) => {
      const c = await card(client, id);
      const [accounts, contexts, log, messages, moves] = [
        await client.query('SELECT id, app, address, user_ref, last_in_at, consent, consent_from FROM support.contact_accounts WHERE contact_id = $1 ORDER BY created_at', [id]),
        await client.query('SELECT ref, facts FROM support.contact_contexts WHERE contact_id = $1 ORDER BY updated_at DESC LIMIT 20', [id]),
        await client.query('SELECT id, app, address, actor_id, actor_name, body, context_ref, said_sent, opened_at FROM support.external_log WHERE contact_id = $1 ORDER BY opened_at DESC LIMIT 50', [id]),
        await client.query('SELECT m.*, p.width, p.height FROM support.external_messages m LEFT JOIN support.external_pictures p ON p.tenant_id = m.tenant_id AND p.message_id = m.id WHERE m.contact_id = $1 ORDER BY m.created_at DESC, m.id DESC LIMIT 60', [id]),
        await client.query('SELECT id, actor_name, to_name, created_at FROM support.contact_moves WHERE contact_id = $1 ORDER BY id DESC LIMIT 20', [id]),
      ];
      return { id: c.id, name: c.name, assignedTo: c.assigned_to, moves: moves.rows.reverse().map((m) => ({ id: m.id, by: m.actor_name, to: m.to_name, at: m.created_at })), accounts: accounts.rows.map((a) => { const p = config.providers.find((x) => x.app === a.app); return { id: a.id, app: a.app, address: a.address, consent: a.consent, stoppedByCustomer: a.consent === false && a.consent_from === 'customer', replyUntil: p ? windowEnds(p, a.last_in_at) : null, automatic: Boolean(p), known: Boolean(a.user_ref || a.last_in_at) }; }),
        messages: messages.rows.reverse().map((m) => ({ id: m.id, app: m.app, mine: m.direction === 'out', kind: m.kind, body: m.body, actorName: m.actor_name, contextRef: m.context_ref, status: m.status, reason: m.reason, createdAt: m.created_at, elsewhere: m.idempotency_key.startsWith('echo:'), picture: m.width ? { width: m.width, height: m.height } : null, loading: m.media_ref !== null })),
        contexts: contexts.rows.map((x) => ({ ref: x.ref, orderNumber: x.facts.order_number || x.ref })),
        log: log.rows.map((l) => ({ id: l.id, app: l.app, address: l.address, actorName: l.actor_name, mine: l.actor_id === ctx.userId, body: l.body, contextRef: l.context_ref, saidSent: l.said_sent, openedAt: l.opened_at })) };
    }),

    async addContact(ctx, input) {
      mayWrite(ctx);
      const name = clean(input.name, 'INVALID_NAME');
      const app = input.app ? appOf(input.app) : null;
      const address = app && addressFor(app, input.address);
      return withIdentity(pool, ctx, async (client) => {
        if (app) {
          const held = (await client.query('SELECT contact_id FROM support.contact_accounts WHERE app = $1 AND address = $2', [app.id, address])).rows[0];
          if (held) return { contactId: held.contact_id, existing: true };
        }
        const { id } = (await client.query('INSERT INTO support.contacts (tenant_id, name) VALUES ($1,$2) RETURNING id', [ctx.tenantId, name])).rows[0];
        if (app && (await attach(client, ctx.tenantId, id, app, address)).heldBy) fail(409, 'ADDRESS_ON_ANOTHER_CARD');
        await audit(client, ctx, ctx.tenantId, 'contact.create', 'contact', id, null, null);
        return { contactId: id, existing: false };
      });
    },
    async renameContact(ctx, id, input) {
      mayWrite(ctx);
      const name = clean(input.name, 'INVALID_NAME');
      return withIdentity(pool, ctx, async (client) => { await card(client, id, { lock: true }); await client.query('UPDATE support.contacts SET name = $2, updated_at = now() WHERE id = $1', [id, name]); return { contactId: id, name }; });
    },
    // Passing a customer to a colleague: one person answers, everyone still sees the card, and the thread says who passed it to whom.
    async assign(ctx, id, input) {
      mayWrite(ctx); const to = input.assignedTo ?? null; if (to !== null && typeof to !== 'string') fail(400, 'INVALID_VALUE');
      return withIdentity(pool, ctx, async (client) => {
        const c = await card(client, id, { lock: true }); if (c.assigned_to === to) return { contactId: id, assignedTo: to };
        const person = to && (await asSystem(pool, async (s) => (await s.query("SELECT u.display_name FROM support.tenant_members m JOIN support.users u ON u.id = m.user_id WHERE m.tenant_id = $1 AND m.user_id::text = $2 AND m.role <> 'viewer'", [ctx.tenantId, to])).rows[0])); if (to && !person) fail(404, 'MEMBER_NOT_FOUND');
        await client.query('UPDATE support.contacts SET assigned_to = $2, updated_at = now() WHERE id = $1', [id, to]);
        await client.query('INSERT INTO support.contact_moves (tenant_id, contact_id, actor_name, to_name) VALUES ($1,$2,$3,$4)', [ctx.tenantId, id, ctx.userName, person ? person.display_name : null]);
        await audit(client, ctx, ctx.tenantId, 'contact.assign', 'contact', id, { assignedTo: c.assigned_to }, { assignedTo: to });
        await emit(client, ctx.tenantId, 'external.assigned', { contactId: id, assignedTo: to });
        if (to && to !== ctx.userId) await queuePush(client, config, { tenantId: ctx.tenantId, reason: 'external_assigned', actorId: ctx.userId, contactId: id });
        return { contactId: id, assignedTo: to };
      });
    },
    async addAccount(ctx, id, input) {
      mayWrite(ctx);
      const app = appOf(input.app); const address = addressFor(app, input.address);
      return withIdentity(pool, ctx, async (client) => {
        await card(client, id, { lock: true });
        const r = await attach(client, ctx.tenantId, id, app, address);
        if (r.accountId) { await touch(client, id); await audit(client, ctx, ctx.tenantId, 'contact.link', 'contact', id, null, { app: app.id }); }
        return r;
      });
    },
    async removeAccount(ctx, id, accountId) {
      mayWrite(ctx);
      return withIdentity(pool, ctx, async (client) => {
        const row = (await client.query('DELETE FROM support.contact_accounts WHERE contact_id = $1 AND id = $2 RETURNING app', [id, accountId])).rows[0];
        if (!row) fail(404, 'ACCOUNT_NOT_FOUND');
        await audit(client, ctx, ctx.tenantId, 'contact.unlink', 'contact', id, { app: row.app }, null);
        return { removed: true };
      });
    },
    // Two cards that a person says are one customer. Never done by itself: a shared name is no proof.
    async mergeContacts(ctx, id, input) {
      mayWrite(ctx);
      const other = clean(input.from, 'INVALID_ID');
      if (other === id) fail(400, 'SAME_CARD');
      return withIdentity(pool, ctx, async (client) => {
        for (const x of [id, other].sort()) await card(client, x, { lock: true }); // always in one order, so two merges cannot block each other
        const [keep, gone] = [await card(client, id), await card(client, other)];
        if (keep.external_ref && gone.external_ref) fail(409, 'BOTH_KNOWN_TO_PLATFORM');
        await mergeCards(client, keep, gone);
        await audit(client, ctx, ctx.tenantId, 'contact.merge', 'contact', id, null, { from: other });
        return { contactId: id };
      });
    },
    async removeContact(ctx, id) { // the customer's card, numbers and history, when they ask to be forgotten
      manages(ctx);
      return withIdentity(pool, ctx, async (client) => { await card(client, id, { lock: true });
        // The score still counts for the store; whose it was and what they wrote do not stay.
        await client.query('UPDATE support.ratings SET customer_name = NULL, comment = NULL, context_ref = NULL, reply = NULL WHERE contact_id = $1', [id]);
        await client.query('UPDATE support.tickets SET customer_name = NULL, details = NULL WHERE contact_id = $1', [id]);
        await client.query('DELETE FROM support.contacts WHERE id = $1', [id]); await audit(client, ctx, ctx.tenantId, 'contact.remove', 'contact', id, null, null); return { removed: true }; });
    },

    async preview(ctx, id, input) {
      return withIdentity(pool, ctx, async (client) => {
        const c = await card(client, id);
        const ready = (await readAll(client)).find((r) => r.id === input.readyTextId) || fail(404, 'READY_TEXT_NOT_FOUND');
        const facts = input.contextRef ? await factsOf(client, config, ctx.tenantId, id, String(input.contextRef), ctx.role === 'viewer' ? '' : ready.body) || fail(404, 'CONTEXT_NOT_FOUND') : {};
        const link = asksRating(ready.body) && ctx.role !== 'viewer' && config.publicUrl ? await linkForContact(client, config, ctx.tenantId, id, input.contextRef, ctx.userId) : null;
        if (link?.rated) fail(409, 'ALREADY_RATED');
        return fill(ready.body, { ...facts, customer_name: c.name, store_name: ctx.tenantName, rating_link: link?.url });
      });
    },
    // The link is built here from the very text that goes in the log, so the log says what the app was opened with.
    async open(ctx, id, input, idempotencyKey) {
      mayWrite(ctx);
      if (!idempotencyKey || idempotencyKey.length > 200) fail(400, 'IDEMPOTENCY_KEY_REQUIRED');
      const text = clean(input.text, 'EMPTY_BODY', 1500);
      if (hasBlank(text)) fail(400, 'BLANK_LEFT');
      return withIdentity(pool, ctx, async (client) => {
        await card(client, id, { lock: true });
        const account = (await client.query('SELECT app, address FROM support.contact_accounts WHERE contact_id = $1 AND id = $2', [id, input.accountId ?? null])).rows[0] || fail(404, 'ACCOUNT_NOT_FOUND');
        if (!account.address) fail(409, 'NO_NUMBER'); // they wrote to us without showing one, so there is no link to open
        const app = appOf(account.app);
        const contextRef = input.contextRef ? clean(input.contextRef, 'INVALID_CONTEXT') : null;
        const made = (await client.query(`INSERT INTO support.external_log (tenant_id, contact_id, app, address, actor_id, actor_name, body, context_ref, idempotency_key) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
          ON CONFLICT (tenant_id, actor_id, idempotency_key) DO NOTHING RETURNING id`, [ctx.tenantId, id, app.id, account.address, ctx.userId, ctx.userName, text, contextRef, idempotencyKey])).rows[0];
        const line = made || (await client.query('SELECT id, contact_id, address, app, body FROM support.external_log WHERE actor_id = $1 AND idempotency_key = $2', [ctx.userId, idempotencyKey])).rows[0];
        if (!made && (line.contact_id !== id || line.app !== app.id || line.address !== account.address || line.body !== text)) fail(409, 'IDEMPOTENCY_KEY_USED');
        if (made) {
          await touch(client, id);
          if (input.heldId) await client.query("UPDATE support.external_messages SET reason = 'HANDLED' WHERE id = $1 AND contact_id = $2 AND status = 'held'", [input.heldId, id]);
          await emit(client, ctx.tenantId, 'external.opened', { contactId: id, app: app.id, contextRef, actorId: ctx.userId });
          await audit(client, ctx, ctx.tenantId, 'external.open', 'contact', id, null, { app: app.id });
        }
        return { logId: line.id, url: app.chatLink(account.address, app.carriesText ? text : ''), carriesText: app.carriesText, profileUrl: app.profileLink?.(account.address) || null };
      });
    },
    async saySent(ctx, logId, input) {
      if (typeof input.sent !== 'boolean') fail(400, 'INVALID_VALUE');
      return withIdentity(pool, ctx, async (client) => {
        const row = (await client.query('UPDATE support.external_log SET said_sent = $2 WHERE id = $1 AND actor_id = $3 RETURNING id', [logId, input.sent, ctx.userId])).rows[0];
        return row ? { logId: row.id, saidSent: input.sent } : fail(404, 'LOG_NOT_FOUND');
      });
    },

    // A link for this customer: when they open it and write, their Instagram or Messenger account lands on this card and not on a new one.
    async linkFor(ctx, id, appId) {
      mayWrite(ctx); const app = appOf(appId);
      return withIdentity(pool, ctx, async (client) => { await card(client, id, { lock: true }); return { url: await linkingUrl(client, ctx.tenantId, id, app) || fail(409, 'NO_STORE_ACCOUNT') }; });
    },

    storeAccounts: (ctx) => withIdentity(pool, ctx, async (client) => ({ accounts: (await client.query('SELECT app, address FROM support.store_accounts ORDER BY app')).rows })),
    async setStoreAccount(ctx, appId, input) {
      manages(ctx);
      const app = appOf(appId);
      const address = input.address === null || input.address === '' ? null : addressFor(app, input.address);
      return withIdentity(pool, ctx, async (client) => {
        if (address) await client.query('INSERT INTO support.store_accounts (tenant_id, app, address) VALUES ($1,$2,$3) ON CONFLICT (tenant_id, app) DO UPDATE SET address = excluded.address', [ctx.tenantId, app.id, address]);
        else await client.query('DELETE FROM support.store_accounts WHERE app = $1', [app.id]);
        await audit(client, ctx, ctx.tenantId, 'store_account.set', 'tenant', ctx.tenantId, null, { app: app.id, set: address !== null });
        return { app: app.id, address };
      });
    },

    // Host platform's server: keeps a customer's card and an order's facts up to date. Safe to repeat.
    async putContact(tenantRef, customerRef, input) {
      const name = clean(input.name, 'INVALID_NAME');
      if (input.accounts !== undefined && (typeof input.accounts !== 'object' || input.accounts === null)) fail(400, 'INVALID_ACCOUNTS');
      const wanted = Object.entries(input.accounts || {}).filter(([, v]) => v !== null && v !== '').map(([app, raw]) => [appOf(app), raw]);
      return asSystem(pool, async (client) => {
        const tenant = (await client.query('SELECT id FROM support.tenants WHERE external_ref = $1', [tenantRef])).rows[0] || fail(404, 'TENANT_NOT_FOUND');
        const ref = clean(customerRef, 'INVALID_CUSTOMER_REF');
        // Staff may have typed this customer in before the platform told us about them. The very same number or
        // account is the same customer, so the platform takes that card over instead of starting a second one.
        if (!(await client.query('SELECT 1 FROM support.contacts WHERE tenant_id = $1 AND external_ref = $2', [tenant.id, ref])).rows.length) {
          for (const [app, raw] of wanted) {
            const taken = (await client.query(`UPDATE support.contacts c SET external_ref = $4 FROM support.contact_accounts a WHERE a.tenant_id = c.tenant_id AND a.contact_id = c.id
              AND c.tenant_id = $1 AND a.app = $2 AND a.address = $3 AND c.external_ref IS NULL RETURNING c.id`, [tenant.id, app.id, app.address.clean(raw, config), ref])).rows[0];
            if (taken) break;
          }
        }
        const { id } = (await client.query(`INSERT INTO support.contacts (tenant_id, external_ref, name) VALUES ($1,$2,$3)
          ON CONFLICT (tenant_id, external_ref) DO UPDATE SET name = excluded.name, updated_at = now() RETURNING id`, [tenant.id, ref, name])).rows[0];
        const skipped = []; // a bad number or one on another card never stops the platform from saving an order
        for (const [app, raw] of wanted) {
          const address = app.address.clean(raw, config);
          const r = address ? await attach(client, tenant.id, id, app, address) : null;
          if (!r?.accountId) skipped.push({ app: app.id, reason: address ? 'ADDRESS_ON_ANOTHER_CARD' : 'INVALID_ADDRESS' });
        }
        // Agreement to be written to first, with the moment it was given. It never undoes a later "stop" from the customer.
        for (const [appId, c] of Object.entries(input.consent || {})) {
          const app = appOf(appId); const at = new Date(c?.at); if (typeof c?.agreed !== 'boolean' || Number.isNaN(at.getTime()) || at > Date.now() + 60000) fail(400, 'INVALID_CONSENT');
          await client.query("UPDATE support.contact_accounts SET consent = $4, consent_at = $5, consent_from = 'platform' WHERE tenant_id = $1 AND contact_id = $2 AND app = $3 AND (consent_at IS NULL OR consent_at < $5)", [tenant.id, id, app.id, c.agreed, at]);
        }
        if (input.contextRef) {
          const order = clean(input.contextRef, 'INVALID_CONTEXT');
          // Made from a chat on a card that the platform did not know yet, and now it says whose it is: the order moves to that customer.
          await client.query(`UPDATE support.contact_contexts x SET contact_id = $2 FROM support.order_requests r WHERE r.tenant_id = $1 AND r.order_ref = $3 AND x.tenant_id = $1 AND x.ref = $3 AND x.contact_id = r.contact_id AND x.contact_id <> $2
            AND NOT EXISTS (SELECT 1 FROM support.contact_contexts k WHERE k.tenant_id = $1 AND k.contact_id = $2 AND k.ref = $3)`, [tenant.id, id, order]);
          await saveOrder(client, config, tenant, { id, name, external_ref: ref }, order, { facts: input.facts, order: input.order });
        }
        return { contactId: id, skipped };
      });
    },
    // Links for the store's own page: the customer presses one and writes first. With customerRef they are for that customer alone, and tie the account to their card.
    storeLinks: (tenantRef, text, customerRef) => asSystem(pool, async (client) => {
      const tenant = (await client.query('SELECT id FROM support.tenants WHERE external_ref = $1', [tenantRef])).rows[0] || fail(404, 'TENANT_NOT_FOUND');
      const { rows } = await client.query('SELECT app, address FROM support.store_accounts WHERE tenant_id = $1 ORDER BY app', [tenant.id]);
      const contact = customerRef && (await client.query('SELECT id FROM support.contacts WHERE tenant_id = $1 AND external_ref = $2', [tenant.id, String(customerRef)])).rows[0]; const links = [];
      for (const r of rows.filter((x) => apps.has(x.app))) { const a = apps.get(r.app); links.push({ app: a.id, label: a.label, url: (contact && await linkingUrl(client, tenant.id, contact.id, a)) || a.chatLink(r.address, a.carriesText ? String(text || '').slice(0, 1000) : '') }); }
      return { links };
    }),
  };
}
