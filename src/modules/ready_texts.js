// Ready texts: written once, filled with an order's facts, and still editable before the message is opened.
import { withIdentity, audit } from '../db.js';
import { fail } from '../errors.js';

// The only blanks a text may have, by the name people type and the fact that fills it.
export const VARIABLES = { 'اسم_الزبون': 'customer_name', 'رقم_الطلب': 'order_number', 'اسم_المتجر': 'store_name', 'المبلغ': 'total', 'اسم_المندوب': 'courier_name', 'موعد_التوصيل': 'delivery_date', 'رابط_التتبع': 'tracking_link', 'رابط_التقييم': 'rating_link' };
export const FACTS = [...Object.values(VARIABLES).filter((f) => !['customer_name', 'store_name', 'rating_link'].includes(f)), 'status']; // the status is for the assistant, which shows a customer their own orders

const BUILT_IN = { external: [
  { key: 'order_received', title: 'استلام الطلب', body: 'أهلاً {{اسم_الزبون}}، وصلنا طلبك رقم {{رقم_الطلب}} في {{اسم_المتجر}} ومجموعه {{المبلغ}}.\nاكتب لنا كلمة نعم لنبدأ تجهيزه.' },
  { key: 'on_the_way', title: 'الطلب في الطريق', body: 'أهلاً {{اسم_الزبون}}، طلبك رقم {{رقم_الطلب}} من {{اسم_المتجر}} خرج للتوصيل.\nجهّز من فضلك {{المبلغ}} عند الاستلام.' },
  { key: 'no_answer', title: 'لم يرد على الاتصال', body: 'أهلاً {{اسم_الزبون}}، حاولنا الاتصال بك بخصوص طلبك رقم {{رقم_الطلب}} من {{اسم_المتجر}}.\nأي وقت يناسبك؟' },
  { key: 'ask_rating', title: 'طلب التقييم', body: 'أهلاً {{اسم_الزبون}}، وصلك طلبك رقم {{رقم_الطلب}} من {{اسم_المتجر}}. كيف كان؟\nقيّمنا من هنا: {{رابط_التقييم}}\nيأخذ منك لحظة واحدة.' },
  { key: 'delivered', title: 'شكر بعد التسليم', body: 'شكراً {{اسم_الزبون}} لثقتك بـ{{اسم_المتجر}}. إن احتجت أي شيء بخصوص طلبك فاكتب لنا هنا.' },
], internal: [
  { key: 'welcome', title: 'ترحيب', body: 'أهلاً {{اسم_الزبون}}، معك {{اسم_المتجر}}. كيف أساعدك؟' },
  { key: 'checking', title: 'أتحقق من الطلب', body: 'وصلتني رسالتك عن طلبك رقم {{رقم_الطلب}}. أتحقق منه وأرد عليك هنا.' },
  { key: 'send_picture', title: 'طلب صورة', body: 'أرسل لي صورة واضحة من فضلك لأساعدك أسرع.' },
  { key: 'anything_else', title: 'قبل الإغلاق', body: 'هل تحتاج شيئاً آخر؟ إن لم يبقَ شيء أغلق المحادثة، وتستطيع الكتابة هنا متى شئت.' },
] };
const RATING = 'رابط_التقييم'; // made for one customer when it is sent; in the chat a button makes it
export const asksRating = (body) => body.includes(RATING);
const BLANK = /\{\{\s*([^{}]*?)\s*\}\}/g;
const manages = (ctx) => { if (!['owner', 'admin'].includes(ctx.role)) fail(403, 'FORBIDDEN'); };

export async function readAll(client, place = 'external', tenantId = null) { // the service itself sees every store, so it names one
  const builtIn = BUILT_IN[place];
  const own = (await client.query('SELECT id, key, title, body FROM support.ready_texts WHERE place = $1 AND ($2::uuid IS NULL OR tenant_id = $2::uuid) ORDER BY title', [place, tenantId])).rows;
  const replaced = new Set(own.map((r) => r.key).filter(Boolean));
  return [...builtIn.map((b) => own.find((o) => o.key === b.key) ? { ...own.find((o) => o.key === b.key), builtIn: true, changed: true } : { id: b.key, ...b, builtIn: true, changed: false }),
    ...own.filter((o) => !o.key || !replaced.has(o.key) || !builtIn.some((b) => b.key === o.key)).map((o) => ({ ...o, builtIn: false, changed: true }))];
}
export const listReadyTexts = (pool, ctx, place) => withIdentity(pool, ctx, async (client) => ({ variables: Object.keys(VARIABLES).filter((v) => place === 'external' || v !== RATING), readyTexts: await readAll(client, place) }));

// The store's replies, already filled for one conversation. Still only a draft: a person reads it and presses send.
export const repliesFor = (pool, ctx, conversationId) => withIdentity(pool, ctx, async (client) => {
  const conv = (await client.query(`SELECT c.customer_name, c.context_ref, x.facts FROM support.conversations c
    LEFT JOIN support.contacts k ON k.tenant_id = c.tenant_id AND k.external_ref = c.customer_ref
    LEFT JOIN support.contact_contexts x ON x.tenant_id = k.tenant_id AND x.contact_id = k.id AND x.ref = c.context_ref WHERE c.id = $1`, [conversationId])).rows[0];
  if (!conv) fail(404, 'CONVERSATION_NOT_FOUND');
  const facts = { order_number: conv.context_ref, ...conv.facts, customer_name: conv.customer_name, store_name: ctx.tenantName };
  return { readyTexts: (await readAll(client, 'internal')).map((r) => ({ id: r.id, title: r.title, ...fill(r.body, facts) })) };
});

export async function saveReadyText(pool, ctx, place, id, input) {
  manages(ctx);
  const [title, body] = [input.title, input.body].map((v) => (typeof v === 'string' ? v.trim() : ''));
  if (!title || title.length > 100 || !body || body.length > 1000) fail(400, 'INVALID_READY_TEXT');
  for (const [, name] of body.matchAll(BLANK)) if (!Object.hasOwn(VARIABLES, name) || (place === 'internal' && name === RATING)) fail(400, 'UNKNOWN_VARIABLE');
  const builtIn = BUILT_IN[place].find((b) => b.key === id);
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
