// Ready texts: written once, filled with an order's facts, and still editable before the message is opened.
import { withIdentity, audit } from '../db.js';
import { fail } from '../errors.js';

// The only blanks a text may have, by the name people type and the fact that fills it.
export const VARIABLES = { 'اسم_الزبون': 'customer_name', 'رقم_الطلب': 'order_number', 'اسم_المتجر': 'store_name', 'المبلغ': 'total', 'اسم_المندوب': 'courier_name', 'موعد_التوصيل': 'delivery_date', 'رابط_التتبع': 'tracking_link' };
export const FACTS = Object.values(VARIABLES).filter((f) => f !== 'customer_name' && f !== 'store_name');

const BUILT_IN = [
  { key: 'order_received', title: 'استلام الطلب', body: 'أهلاً {{اسم_الزبون}}، وصلنا طلبك رقم {{رقم_الطلب}} في {{اسم_المتجر}} ومجموعه {{المبلغ}}.\nاكتب لنا كلمة نعم لنبدأ تجهيزه.' },
  { key: 'on_the_way', title: 'الطلب في الطريق', body: 'أهلاً {{اسم_الزبون}}، طلبك رقم {{رقم_الطلب}} من {{اسم_المتجر}} خرج للتوصيل.\nجهّز المبلغ من فضلك: {{المبلغ}}.' },
  { key: 'no_answer', title: 'لم يرد على الاتصال', body: 'أهلاً {{اسم_الزبون}}، حاولنا الاتصال بك بخصوص طلبك رقم {{رقم_الطلب}} من {{اسم_المتجر}}.\nأي وقت يناسبك؟' },
  { key: 'delivered', title: 'شكر بعد التسليم', body: 'شكراً {{اسم_الزبون}} لثقتك بـ{{اسم_المتجر}}. إن احتجت أي شيء بخصوص طلبك فاكتب لنا هنا.' },
];
const BLANK = /\{\{\s*([^{}]*?)\s*\}\}/g;
const manages = (ctx) => { if (!['owner', 'admin'].includes(ctx.role)) fail(403, 'FORBIDDEN'); };

export async function readAll(client) {
  const own = (await client.query('SELECT id, key, title, body FROM support.ready_texts ORDER BY title')).rows;
  const replaced = new Set(own.map((r) => r.key).filter(Boolean));
  return [...BUILT_IN.map((b) => own.find((o) => o.key === b.key) ? { ...own.find((o) => o.key === b.key), builtIn: true, changed: true } : { id: b.key, ...b, builtIn: true, changed: false }),
    ...own.filter((o) => !o.key || !replaced.has(o.key) || !BUILT_IN.some((b) => b.key === o.key)).map((o) => ({ ...o, builtIn: false, changed: true }))];
}
export const listReadyTexts = (pool, ctx) => withIdentity(pool, ctx, async (client) => ({ variables: Object.keys(VARIABLES), readyTexts: await readAll(client) }));

export async function saveReadyText(pool, ctx, id, input) {
  manages(ctx);
  const [title, body] = [input.title, input.body].map((v) => (typeof v === 'string' ? v.trim() : ''));
  if (!title || title.length > 100 || !body || body.length > 1000) fail(400, 'INVALID_READY_TEXT');
  for (const [, name] of body.matchAll(BLANK)) if (!Object.hasOwn(VARIABLES, name)) fail(400, 'UNKNOWN_VARIABLE');
  const builtIn = BUILT_IN.find((b) => b.key === id);
  return withIdentity(pool, ctx, async (client) => {
    const row = (await (builtIn
      ? client.query(`INSERT INTO support.ready_texts (tenant_id, key, title, body) VALUES ($1,$2,$3,$4)
          ON CONFLICT (tenant_id, key) DO UPDATE SET title = excluded.title, body = excluded.body, updated_at = now() RETURNING id`, [ctx.tenantId, id, title, body])
      : id ? client.query('UPDATE support.ready_texts SET title = $2, body = $3, updated_at = now() WHERE id = $1 RETURNING id', [id, title, body])
        : client.query('INSERT INTO support.ready_texts (tenant_id, title, body) VALUES ($1,$2,$3) RETURNING id', [ctx.tenantId, title, body]))).rows[0];
    if (!row) fail(404, 'READY_TEXT_NOT_FOUND');
    await audit(client, ctx, ctx.tenantId, 'ready_text.save', 'ready_text', row.id, null, { title });
    return { id: row.id };
  });
}
// Removing a store's wording of a built-in text brings the built-in one back.
export async function removeReadyText(pool, ctx, id) {
  manages(ctx);
  return withIdentity(pool, ctx, async (client) => {
    const row = (await client.query('DELETE FROM support.ready_texts WHERE id = $1 RETURNING id, title', [id])).rows[0];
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
export const hasBlank = (text) => new RegExp(BLANK.source).test(text);
