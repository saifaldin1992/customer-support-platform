// The door for the host platform's server. It tells us who its stores and people are, by its own ids,
// and asks for short-lived tokens to hand to their screens. Guarded by INTEGRATION_KEY; never call it from a browser.
import crypto from 'node:crypto';
import { asSystem, audit, emit } from '../db.js';
import { signStaffToken, signCustomerToken } from '../auth.js';
import { saveAssistant } from './assistant.js';
import { STILL_THEIRS } from './orders.js';
import { LANGUAGES, phrase } from '../lang/index.js';
import { fail } from '../errors.js';

const actor = { side: 'system' };
const text = (v, name, max = 200) => { const s = typeof v === 'string' || typeof v === 'number' ? String(v).trim() : ''; if (!s || s.length > max) fail(400, `INVALID_${name}`); return s; };
const optional = (v, name) => (v === undefined || v === null || v === '' ? null : text(v, name));
const language = (v) => (v === undefined || v === null || LANGUAGES.includes(v) ? v : fail(400, 'INVALID_LANGUAGE'));
const mailAddress = (v) => (v === undefined || v === null ? v : typeof v === 'string' && v.length <= 254 && /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/.test(v.trim()) ? v.trim() : fail(400, 'INVALID_EMAIL'));
const tenantByRef = async (c, ref) => (await c.query('SELECT id, name, type, status, internal_on FROM support.tenants WHERE external_ref = $1', [ref])).rows[0] || fail(404, 'TENANT_NOT_FOUND');

export async function putTenant(pool, ref, input) {
  text(ref, 'REF');
  const name = text(input.name, 'NAME');
  const type = input.type || 'store';
  const status = input.status || 'active';
  if (!['store', 'platform'].includes(type)) fail(400, 'INVALID_TYPE');
  if (!['active', 'suspended', 'archived'].includes(status)) fail(400, 'INVALID_STATUS');
  const speaks = language(input.language);
  const { segments } = input; if (segments !== undefined && !(Array.isArray(segments) && segments.length <= 20 && segments.every((x) => typeof x === 'string' && x.trim() && x.length <= 60))) fail(400, 'INVALID_SEGMENTS'); // marks for the platform's announcements
  const on = (v) => (v === undefined || typeof v === 'boolean' ? v ?? null : fail(400, 'INVALID_SECTION'));
  const [internal, externalManual, externalAuto] = [on(input.sections?.internal), on(input.sections?.externalManual), on(input.sections?.externalAuto)]; // left out: stays as it is
  // The store's own colour and logo, for the pages its customers open. Left out: stays. null: taken off.
  const brand = input.brand || {}; const { color, logo } = brand;
  if (color && !/^#[0-9a-f]{6}$/i.test(color)) fail(400, 'INVALID_COLOR'); if (logo && !(/^https:\/\/\S+$/.test(logo) && logo.length <= 500)) fail(400, 'INVALID_LOGO');
  return asSystem(pool, async (c) => {
    const slug = `t-${crypto.createHash('sha256').update(ref).digest('hex').slice(0, 16)}`;
    const t = (await c.query(
      `INSERT INTO support.tenants AS t (external_ref, slug, name, type, status, internal_on, external_manual_on, external_auto_on) VALUES ($1,$2,$3,$4,$5,coalesce($6::boolean,TRUE),coalesce($7::boolean,TRUE),coalesce($8::boolean,FALSE))
       ON CONFLICT (external_ref) DO UPDATE SET name = excluded.name, status = excluded.status, internal_on = coalesce($6::boolean, t.internal_on),
         external_manual_on = coalesce($7::boolean, t.external_manual_on), external_auto_on = coalesce($8::boolean, t.external_auto_on), updated_at = now() WHERE t.type = excluded.type
       RETURNING id, name, type, status, internal_on, external_manual_on, external_auto_on`, [ref, slug, name, type, status, internal, externalManual, externalAuto])).rows[0] || fail(409, 'TYPE_CANNOT_CHANGE');
    if (color !== undefined || logo !== undefined) await c.query('UPDATE support.tenants SET brand_color = CASE WHEN $2 THEN $3 ELSE brand_color END, logo_url = CASE WHEN $4 THEN $5 ELSE logo_url END WHERE id = $1', [t.id, color !== undefined, color || null, logo !== undefined, logo || null]);
    if (speaks) await c.query('UPDATE support.tenants SET language = $2 WHERE id = $1', [t.id, speaks]);
    if (segments) await c.query('UPDATE support.tenants SET segments = $2 WHERE id = $1', [t.id, [...new Set(segments.map((x) => x.trim()))]]);
    if (input.assistant && type === 'store') await saveAssistant(c, t.id, input.assistant);
    await audit(c, actor, t.id, 'tenant.put', 'tenant', t.id, null, { name, type, status });
    return { tenantId: t.id, ref, name: t.name, type: t.type, status: t.status, sections: { internal: t.internal_on, externalManual: t.external_manual_on, externalAuto: t.external_auto_on } };
  });
}

export async function putMember(pool, tenantRef, userRef, input) {
  text(userRef, 'USER_REF');
  const name = text(input.name, 'NAME');
  if (!['owner', 'admin', 'agent', 'viewer'].includes(input.role)) fail(400, 'INVALID_ROLE');
  const speaks = language(input.language); const email = mailAddress(input.email); // null: whatever the store speaks, and no mail
  return asSystem(pool, async (c) => {
    const tenant = await tenantByRef(c, tenantRef);
    const { id: userId } = (await c.query(
      `INSERT INTO support.users (external_ref, display_name) VALUES ($1,$2) ON CONFLICT (external_ref) DO UPDATE SET display_name = excluded.display_name RETURNING id`, [userRef, name])).rows[0];
    if (email !== undefined) await c.query('UPDATE support.users SET email = $2 WHERE id = $1', [userId, email]);
    if (speaks !== undefined) await c.query('UPDATE support.users SET language = $2 WHERE id = $1', [userId, speaks]);
    await c.query(`INSERT INTO support.tenant_members (tenant_id, user_id, role) VALUES ($1,$2,$3) ON CONFLICT (tenant_id, user_id) DO UPDATE SET role = excluded.role`, [tenant.id, userId, input.role]);
    await audit(c, actor, tenant.id, 'member.put', 'user', userId, null, { role: input.role });
    return { tenantId: tenant.id, userId, role: input.role };
  });
}
export async function removeMember(pool, tenantRef, userRef) {
  return asSystem(pool, async (c) => {
    const tenant = await tenantByRef(c, tenantRef);
    const gone = (await c.query('DELETE FROM support.tenant_members m USING support.users u WHERE u.id = m.user_id AND m.tenant_id = $1 AND u.external_ref = $2 RETURNING m.user_id', [tenant.id, userRef])).rows[0];
    if (gone) await audit(c, actor, tenant.id, 'member.remove', 'user', gone.user_id, null, null);
    return { removed: Boolean(gone) };
  });
}

export async function staffSession(pool, input, config) {
  const row = await asSystem(pool, async (c) => (await c.query(
    `SELECT m.tenant_id, m.user_id FROM support.tenant_members m JOIN support.tenants t ON t.id = m.tenant_id JOIN support.users u ON u.id = m.user_id
     WHERE t.external_ref = $1 AND u.external_ref = $2`, [text(input.tenantRef, 'TENANT_REF'), text(input.userRef, 'USER_REF')])).rows[0]);
  if (!row) fail(404, 'MEMBER_NOT_FOUND');
  return { token: signStaffToken({ userId: row.user_id, tenantId: row.tenant_id }, config.jwtSecret, config.staffTokenTtlSec), expiresInSec: config.staffTokenTtlSec };
}

// One open conversation per customer and subject (an order, say). Asking again returns the same one.
export async function customerSession(pool, input, config) {
  const customerRef = text(input.customerRef, 'CUSTOMER_REF');
  const name = optional(input.customerName, 'CUSTOMER_NAME');
  const context = optional(input.contextRef, 'CONTEXT_REF'); const speaks = language(input.language) || null;
  const email = mailAddress(input.customerEmail); const page = optional(input.pageUrl, 'PAGE_URL'); if (page && !/^https?:\/\/\S+$/.test(page)) fail(400, 'INVALID_PAGE_URL'); // where the customer finds this chat again, for a mail
  return asSystem(pool, async (c) => {
    const tenant = await tenantByRef(c, text(input.tenantRef, 'TENANT_REF'));
    if (tenant.type !== 'store' || tenant.status !== 'active' || !tenant.internal_on) fail(403, 'TENANT_NOT_ACTIVE');
    // A chat closed in the last day is still the customer's: they can rate it, and writing in it opens it again. So is one that got news of an order since.
    const recent = (await c.query(`SELECT id FROM support.conversations c WHERE tenant_id = $1 AND kind = 'customer' AND customer_ref = $2 AND coalesce(context_ref, '') = coalesce($3::text, '')
      AND ${STILL_THEIRS('c')} ORDER BY status = 'closed', created_at DESC LIMIT 1`, [tenant.id, customerRef, context])).rows[0];
    const created = !recent && (await c.query(
      `INSERT INTO support.conversations (tenant_id, kind, channel, customer_ref, customer_name, context_ref, language, assistant) VALUES ($1,'customer','widget',$2,$3,$4,$5,(SELECT 'on' FROM support.assistant_settings a WHERE a.tenant_id = $1 AND a.is_on))
       ON CONFLICT (tenant_id, customer_ref, coalesce(context_ref, '')) WHERE kind = 'customer' AND status <> 'closed' AND customer_ref IS NOT NULL DO NOTHING RETURNING id`,
      [tenant.id, customerRef, name, context, speaks])).rows[0];
    const conversationId = recent?.id || created?.id || (await c.query(
      `SELECT id FROM support.conversations WHERE tenant_id = $1 AND kind = 'customer' AND status <> 'closed' AND customer_ref = $2 AND coalesce(context_ref, '') = coalesce($3::text, '')`,
      [tenant.id, customerRef, context])).rows[0].id;
    if (email !== undefined || page) await c.query('UPDATE support.conversations SET customer_email = CASE WHEN $2 THEN $3 ELSE customer_email END, page_url = coalesce($4, page_url) WHERE id = $1', [conversationId, email !== undefined, email ?? null, page]);
    if (!created && speaks) await c.query('UPDATE support.conversations SET language = $2 WHERE id = $1', [conversationId, speaks]);
    if (created) {
      await emit(c, tenant.id, 'conversation.created', { conversationId, kind: 'customer', topic: null });
      await audit(c, actor, tenant.id, 'conversation.create', 'conversation', conversationId, null, { kind: 'customer' });
    }
    return { token: signCustomerToken({ tenantId: tenant.id, conversationId }, config.widgetSecret, config.customerTokenTtlSec), conversationId, language: speaks || (await c.query('SELECT coalesce(c.language, t.language) AS l FROM support.conversations c JOIN support.tenants t ON t.id = c.tenant_id WHERE c.id = $1', [conversationId])).rows[0].l, expiresInSec: config.customerTokenTtlSec };
  });
}

// A customer who deleted their account is forgotten: their chats, pictures, card and links go. What a store must still count (a score,
// a complaint's number and dates) stays without anything that says whose it was. In one store, or in all of them.
export async function forgetCustomer(pool, customerRef, tenantRef = null) {
  const ref = text(customerRef, 'CUSTOMER_REF');
  return asSystem(pool, async (c) => {
    const tenants = tenantRef === null ? null : [(await tenantByRef(c, tenantRef)).id];
    const chats = (await c.query('SELECT id, tenant_id FROM support.conversations WHERE customer_ref = $1 AND ($2::uuid[] IS NULL OR tenant_id = ANY($2::uuid[])) FOR UPDATE', [ref, tenants])).rows;
    const cards = (await c.query('SELECT id, tenant_id FROM support.contacts WHERE external_ref = $1 AND ($2::uuid[] IS NULL OR tenant_id = ANY($2::uuid[])) FOR UPDATE', [ref, tenants])).rows;
    const [chat, card] = [chats, cards].map((x) => x.map((r) => r.id));
    const theirs = '(conversation_id = ANY($1::uuid[]) OR contact_id = ANY($2::uuid[]))';
    await c.query(`UPDATE support.ratings SET customer_name = NULL, comment = NULL, context_ref = NULL, reply = NULL, more = NULL WHERE ${theirs}
      OR link_id IN (SELECT id FROM support.rating_links WHERE customer_ref = $3 AND ($4::uuid[] IS NULL OR tenant_id = ANY($4::uuid[])))`, [chat, card, ref, tenants]);
    for (const t of (await c.query(`SELECT k.id, k.tenant_id, t.language FROM support.tickets k JOIN support.tenants t ON t.id = k.tenant_id WHERE ${theirs}`, [chat, card])).rows) {
      await c.query('UPDATE support.tickets SET title = $2, customer_name = NULL, details = NULL, context_ref = NULL, result = NULL WHERE id = $1', [t.id, phrase(t.language, 'forgotten')]);
      await c.query("DELETE FROM support.ticket_steps WHERE ticket_id = $1 AND kind IN ('note','result')", [t.id]);
    }
    await c.query('DELETE FROM support.rating_links WHERE (customer_ref = $3 AND ($4::uuid[] IS NULL OR tenant_id = ANY($4::uuid[]))) OR conversation_id = ANY($1::uuid[]) OR contact_id = ANY($2::uuid[])', [chat, card, ref, tenants]);
    await c.query('DELETE FROM support.blocked_customers WHERE customer_ref = $1 AND ($2::uuid[] IS NULL OR tenant_id = ANY($2::uuid[]))', [ref, tenants]);
    await c.query('DELETE FROM support.contacts WHERE id = ANY($1::uuid[])', [card]);
    await c.query('DELETE FROM support.conversations WHERE id = ANY($1::uuid[])', [chat]);
    for (const id of new Set([...chats, ...cards].map((r) => r.tenant_id))) await audit(c, actor, id, 'customer.forget', 'tenant', id, null, { conversations: chats.filter((x) => x.tenant_id === id).length });
    return { forgotten: true, conversations: chats.length, cards: cards.length };
  });
}
