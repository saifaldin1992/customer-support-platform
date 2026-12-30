// Ready texts: written once, filled with an order's facts, and still editable before the message is opened.
import { withIdentity, audit } from '../db.js';
import { languageOr } from '../lang/index.js';
import ar from '../lang/ready_ar.js';
import en from '../lang/ready_en.js';
import ckb from '../lang/ready_ckb.js';
import { fail } from '../errors.js';

// The only blanks a text may have, by the name people type and the fact that fills it.
const NAMES = {
  ar: { 'اسم_الزبون': 'customer_name', 'رقم_الطلب': 'order_number', 'اسم_المتجر': 'store_name', 'المبلغ': 'total', 'اسم_المندوب': 'courier_name', 'موعد_التوصيل': 'delivery_date', 'رابط_التتبع': 'tracking_link', 'رابط_التقييم': 'rating_link', 'سبب_الإلغاء': 'cancel_reason', 'رابط_الطلب': 'order_link' },
  en: { customer_name: 'customer_name', order_number: 'order_number', store_name: 'store_name', total: 'total', courier_name: 'courier_name', delivery_date: 'delivery_date', tracking_link: 'tracking_link', rating_link: 'rating_link', cancel_reason: 'cancel_reason', order_link: 'order_link' },
  ckb: { 'ناوی_کڕیار': 'customer_name', 'ژمارەی_داواکاری': 'order_number', 'ناوی_فرۆشگا': 'store_name', 'کۆی_گشتی': 'total', 'ناوی_گەیەنەر': 'courier_name', 'کاتی_گەیاندن': 'delivery_date', 'بەستەری_شوێنپێ': 'tracking_link', 'بەستەری_هەڵسەنگاندن': 'rating_link', 'هۆکاری_هەڵوەشاندنەوە': 'cancel_reason', 'بەستەری_داواکاری': 'order_link' },
};
export const VARIABLES = Object.assign({}, ...Object.values(NAMES)); // a text keeps working after a store changes its language
export const FACTS = [...Object.values(NAMES.ar).filter((f) => !['customer_name', 'store_name', 'rating_link', 'cancel_reason', 'order_link'].includes(f)), 'status']; // the status in the platform's own words, when it gives no state

const BUILT_IN = { ar, en, ckb };
const isRating = (name) => VARIABLES[name] === 'rating_link'; // made for one customer when it is sent; in the chat a button makes it
const isOutside = (name) => isRating(name) || VARIABLES[name] === 'order_link'; // the bubble shows the order itself, so no link is needed there
export const asksRating = (body) => [...body.matchAll(BLANK)].some(([, name]) => isRating(name));
export const wantsOrderLink = (body) => [...body.matchAll(BLANK)].some(([, name]) => VARIABLES[name] === 'order_link');
const BLANK = /\{\{\s*([^{}]*?)\s*\}\}/g;
const manages = (ctx) => { if (!['owner', 'admin'].includes(ctx.role)) fail(403, 'FORBIDDEN'); };

const storeLanguage = async (client, tenantId) => languageOr((await client.query(tenantId ? 'SELECT language FROM support.tenants WHERE id = $1' : "SELECT support.setting('language') AS language", tenantId ? [tenantId] : [])).rows[0]?.language);
export async function readAll(client, place = 'external', tenantId = null) { // the service itself sees every store, so it names one
  const builtIn = BUILT_IN[await storeLanguage(client, tenantId)][place];
  const own = (await client.query('SELECT id, key, title, body FROM support.ready_texts WHERE place = $1 AND ($2::uuid IS NULL OR tenant_id = $2::uuid) ORDER BY title', [place, tenantId])).rows;
  const replaced = new Set(own.map((r) => r.key).filter(Boolean));
  return [...builtIn.map((b) => own.find((o) => o.key === b.key) ? { ...own.find((o) => o.key === b.key), builtIn: true, changed: true } : { id: b.key, ...b, builtIn: true, changed: false }),
    ...own.filter((o) => !o.key || !replaced.has(o.key) || !builtIn.some((b) => b.key === o.key)).map((o) => ({ ...o, builtIn: false, changed: true }))];
}
export const listReadyTexts = (pool, ctx, place) => withIdentity(pool, ctx, async (client) => ({ variables: Object.keys(NAMES[ctx.storeLanguage]).filter((v) => place === 'external' || !isOutside(v)), readyTexts: (await readAll(client, place)).map((r) => ({ ...r, asksRating: asksRating(r.body) })) }));

// The store's replies, already filled for one conversation. Still only a draft: a person reads it and presses send.
export const repliesFor = (pool, ctx, conversationId) => withIdentity(pool, ctx, async (client) => {
  const conv = (await client.query(`SELECT c.customer_name, c.context_ref, x.facts, x.reason FROM support.conversations c
    LEFT JOIN support.contacts k ON k.tenant_id = c.tenant_id AND k.external_ref = c.customer_ref
    LEFT JOIN support.contact_contexts x ON x.tenant_id = k.tenant_id AND x.contact_id = k.id AND x.ref = c.context_ref WHERE c.id = $1`, [conversationId])).rows[0];
  if (!conv) fail(404, 'CONVERSATION_NOT_FOUND');
  const facts = { order_number: conv.context_ref, ...conv.facts, cancel_reason: conv.reason, customer_name: conv.customer_name, store_name: ctx.tenantName };
  return { readyTexts: (await readAll(client, 'internal')).map((r) => ({ id: r.id, title: r.title, ...fill(r.body, facts) })) };
});

export async function saveReadyText(pool, ctx, place, id, input) {
  manages(ctx);
  const [title, body] = [input.title, input.body].map((v) => (typeof v === 'string' ? v.trim() : ''));
  if (!title || title.length > 100 || !body || body.length > 1000) fail(400, 'INVALID_READY_TEXT');
  for (const [, name] of body.matchAll(BLANK)) if (!Object.hasOwn(VARIABLES, name) || (place === 'internal' && isOutside(name))) fail(400, 'UNKNOWN_VARIABLE');
  const builtIn = BUILT_IN.ar[place].find((b) => b.key === id);
  return withIdentity(pool, ctx, async (client) => {
    const row = (await (builtIn
      ? client.query(`INSERT INTO support.ready_texts (tenant_id, key, title, body, place) VALUES ($1,$2,$3,$4,$5)
          ON CONFLICT (tenant_id, key) DO UPDATE SET title = excluded.title, body = excluded.body, updated_at = now() RETURNING id`, [ctx.tenantId, id, title, body, place])
      : id ? client.query('UPDATE support.ready_texts SET title = $2, body = $3, updated_at = now() WHERE id = $1 AND place = $4 RETURNING id', [id, title, body, place])
        : client.query('INSERT INTO support.ready_texts (tenant_id, title, body, place) VALUES ($1,$2,$3,$4) RETURNING id', [ctx.tenantId, title, body, place]))).rows[0];
    if (!row) fail(404, 'READY_TEXT_NOT_FOUND');
    await audit(client, ctx, ctx.tenantId, 'ready_text.save', 'ready_text', row.id, null, { title });
    return { id: row.id };
  });
}
// Removing a store's wording of a built-in text brings the built-in one back.
export async function removeReadyText(pool, ctx, place, id) {
  manages(ctx);
  return withIdentity(pool, ctx, async (client) => {
    const row = (await client.query('DELETE FROM support.ready_texts WHERE id = $1 AND place = $2 RETURNING id, title', [id, place])).rows[0];
    if (!row) fail(404, 'READY_TEXT_NOT_FOUND');
    await audit(client, ctx, ctx.tenantId, 'ready_text.remove', 'ready_text', row.id, { title: row.title }, null);
    return { removed: true };
  });
}

// Fills the blanks. One with no fact stays visible and is named in `missing`, so nobody sends a hole by accident.
export function fill(body, facts) {
  const missing = [];
  const text = body.replace(BLANK, (whole, name) => { const v = facts[VARIABLES[name]]; if (v) return v; missing.push(name); return whole; });
  return { text, missing: [...new Set(missing)] };
}
// The same text with the facts' own names in its blanks, which is how apps want a template written.
export const templateBody = (body) => body.replace(BLANK, (whole, name) => (VARIABLES[name] ? `{{${VARIABLES[name]}}}` : whole));
export const hasBlank = (text) => new RegExp(BLANK.source).test(text);
