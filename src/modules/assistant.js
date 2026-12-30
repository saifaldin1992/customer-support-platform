// The button assistant: it answers a customer before a person does. Rules only, no guessing and no outside service.
// It says that it is automatic, shows the customer's own orders and the store's own answers, promises nothing and changes nothing.
// Whenever it can't help, asked for a person, or a picture arrives, it hands over, and only then is the store waited on.
import { withIdentity, audit } from '../db.js';
import { phrase } from '../lang/index.js';
import { fail } from '../errors.js';

export const BUTTONS = ['orders', 'delivery', 'cancel', 'problem', 'human'];
const MISSES = 2; // after this many questions it did not understand, a person takes over

export const readAssistant = async (client, tenantId) => (await client.query('SELECT is_on, delivery_text FROM support.assistant_settings WHERE tenant_id = $1', [tenantId])).rows[0] || { is_on: false, delivery_text: null };
export const getAssistant = (pool, ctx) => withIdentity(pool, ctx, async (client) => { const a = await readAssistant(client, ctx.tenantId); return { on: a.is_on, deliveryText: a.delivery_text }; });
// Left out: stays as it is.
export async function saveAssistant(client, tenantId, input) {
  if (input.on !== undefined && typeof input.on !== 'boolean') fail(400, 'INVALID_VALUE');
  const text = input.deliveryText === undefined ? undefined : String(input.deliveryText ?? '').trim() || null;
  if (text && text.length > 1000) fail(400, 'TEXT_TOO_LONG');
  await client.query(`INSERT INTO support.assistant_settings AS a (tenant_id, is_on, delivery_text) VALUES ($1, coalesce($2::boolean, FALSE), $3)
    ON CONFLICT (tenant_id) DO UPDATE SET is_on = coalesce($2::boolean, a.is_on), delivery_text = CASE WHEN $4 THEN $3 ELSE a.delivery_text END, updated_at = now()`, [tenantId, input.on ?? null, text ?? null, text !== undefined]);
}
export async function setAssistant(pool, ctx, input) {
  if (ctx.side !== 'member' || !['owner', 'admin'].includes(ctx.role)) fail(403, 'FORBIDDEN');
  await withIdentity(pool, ctx, async (client) => { await saveAssistant(client, ctx.tenantId, input); await audit(client, ctx, ctx.tenantId, 'assistant.save', 'tenant', ctx.tenantId, null, { on: input.on }); });
  return getAssistant(pool, ctx);
}

// What the chat shows while the assistant answers: its buttons, and its first words while nothing was written yet.
export const greeting = (language, store) => ({ hello: phrase(language, 'hello', { store }), buttons: BUTTONS.map((id) => ({ id, label: phrase(language, id) })) });

// One spelling for letters that people write in several ways, in Arabic and in Kurdish.
export const fold = (text) => String(text).toLowerCase().replace(/[\u064b-\u065f\u0670\u0640\u200c\u200f\u200e]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/[ىیئ]/g, 'ي').replace(/ة/g, 'ه').replace(/ک/g, 'ك').replace(/ؤ/g, 'و')
  .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0)).replace(/[^\p{L}\p{N}\s-]/gu, ' ').replace(/\s+/g, ' ').trim();
const WORDS = {
  human: ['موظف', 'شخص', 'انسان', 'بشر', 'اكلم', 'اتكلم', 'احجي', 'احاجي', 'مسوول', 'خدمه الزبائن', 'human', 'person', 'agent', 'someone', 'representative', 'كارمەند', 'مروڤ', 'كەسێك'],
  cancel: ['الغي', 'الغاء', 'الغو', 'الغيه', 'كنسل', 'ما اريده', 'ماريده', 'بطلت', 'cancel', 'هەڵوەش', 'هەڵبوەش'],
  problem: ['مشكل', 'خربان', 'مكسور', 'كسر', 'تالف', 'غلط', 'ناقص', 'مختلف', 'ارجع', 'ارجاع', 'استرجاع', 'استبدال', 'ابدل', 'تبديل', 'شكوي', 'problem', 'broken', 'damaged', 'wrong', 'missing', 'refund', 'return', 'exchange', 'complaint', 'كێشە', 'شكاو', 'هەڵە'],
  delivery: ['توصيل', 'توصلون', 'شحن', 'delivery', 'shipping', 'deliver', 'گەياندن', 'دەگەيەنن'],
  orders: ['طلبي', 'طلبيتي', 'طلباتي', 'طلبيه', 'وين', 'تتبع', 'وصل', 'يوصل', 'متي', 'order', 'track', 'where', 'when', 'داواكاري', 'كوێ', 'كەي'],
};
// A word counts when a word of the question begins with it, with or without "the" and "and" in front.
const says = (text, id) => WORDS[id].some((w) => (w.includes(' ') ? text.includes(w) : text.split(' ').some((x) => x.startsWith(w) || x.replace(/^(وال|بال|لل|ال|و|ب|ل)/, '').startsWith(w))));

async function ordersOf(client, conv, language, only) {
  const { rows } = await client.query(`SELECT x.ref, x.facts, x.state FROM support.contacts k JOIN support.contact_contexts x ON x.tenant_id = k.tenant_id AND x.contact_id = k.id
    WHERE k.tenant_id = $1 AND k.external_ref = $2 ORDER BY x.ref = $3 DESC, coalesce(x.placed_at, x.updated_at) DESC LIMIT 50`, [conv.tenant_id, conv.customer_ref, conv.context_ref]);
  const cards = rows.map(({ ref, state, facts: f }) => ({ ref, state: state || undefined, number: f.order_number || ref, status: state ? phrase(language, `state_${state}`) : f.status, total: f.total, date: f.delivery_date, courier: f.courier_name, link: /^https:\/\/\S+$/.test(f.tracking_link || '') ? f.tracking_link : undefined }));
  return only ? cards.filter(only) : cards.slice(0, 5);
}
const COMMON = new Set(['كيف', 'هل', 'ما', 'من', 'في', 'علي', 'عن', 'هذا', 'هذه', 'كم', 'شنو', 'اريد', 'ممكن', 'عندي', 'انا', 'the', 'and', 'how', 'can', 'what', 'you', 'for', 'have', 'are', 'your', 'چۆن', 'من', 'لە', 'بۆ']);
const bare = (w) => (w.length > 4 ? w.replace(/^(وال|بال|لل|ال)/, '') : w);
const meaning = (text) => fold(text).split(' ').map(bare).filter((w) => w.length > 2 && !COMMON.has(w));
// The store's own published answers, found by the words of their titles.
async function answersFor(client, tenantId, question) {
  const asked = meaning(question); if (!asked.length) return [];
  const { rows } = await client.query("SELECT id, title, body FROM support.knowledge_articles WHERE tenant_id = $1 AND status = 'published' ORDER BY updated_at DESC LIMIT 200", [tenantId]);
  const near = (a, b) => a === b || (Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a)));
  const found = rows.map((r) => { const title = meaning(r.title); return { ...r, score: asked.filter((w) => title.some((x) => near(w, x))).length }; }).filter((r) => r.score).sort((a, b) => b.score - a.score);
  return found.filter((r) => r.score === found[0].score).slice(0, 4);
}

// Decides what to answer. Returns { body, extra } to write, and `handOver` when a person has to take it from here.
export async function answer(client, conv, settings, { body, choice, order, hasPicture }, store, language) {
  const say = (key, facts) => phrase(language, key, { store, ...facts });
  const give = (want, key, facts) => ({ body: say(key, facts), handOver: { want, order: facts?.order ?? null } });
  const text = fold(body); let id = BUTTONS.includes(choice) ? choice : null;
  if (hasPicture) return give('picture', 'handed');
  if (typeof choice === 'string' && choice.startsWith('answer:')) {
    const [a] = (await client.query("SELECT body FROM support.knowledge_articles WHERE tenant_id = $1 AND status = 'published' AND id::text = $2", [conv.tenant_id, choice.slice(7)])).rows; if (a) return { body: a.body.slice(0, 5000) };
  }
  if (!id) {
    const mine = text.length > 1 && await ordersOf(client, conv, language, (c) => fold(c.number).length > 1 && text.split(' ').includes(fold(c.number)));
    if (mine?.length && !says(text, 'cancel') && !says(text, 'problem')) return { body: say('your_orders'), extra: { cards: mine.slice(0, 3) } };
    if (mine?.length === 1) order = mine[0].ref;
    id = ['human', 'cancel'].find((k) => says(text, k)) || null;
    if (!id) {
      const found = await answersFor(client, conv.tenant_id, body);
      if (found.length === 1) return { body: found[0].body.slice(0, 5000) };
      if (found.length) return { body: say('which_answer'), extra: { choices: found.map((f) => ({ id: `answer:${f.id}`, label: f.title })) } };
      id = ['problem', 'delivery', 'orders'].find((k) => says(text, k)) || null;
    }
  }
  if (id === 'human') return give('human', 'handed');
  if (id === 'delivery') return settings.delivery_text ? { body: settings.delivery_text } : give('delivery', 'handed');
  if (id === 'orders') { const cards = await ordersOf(client, conv, language); return cards.length ? { body: say('your_orders'), extra: { cards } } : { body: say('no_orders') }; }
  if (id === 'cancel' || id === 'problem') {
    const cards = (await ordersOf(client, conv, language)).filter((c) => id !== 'cancel' || !['delivered', 'cancelled', 'returned'].includes(c.state)); // one that ended has nothing to cancel
    const picked = order && (await ordersOf(client, conv, language, (c) => c.ref === order))[0];
    if (!picked && cards.length > 1) return { body: say(`which_${id}`), extra: { cards, pick: id } };
    const one = picked || cards[0]; if (id === 'problem') return give(id, 'handed_problem', { order: one?.number });
    return one ? give(id, 'handed_cancel', { order: one.number }) : give(id, 'handed_cancel_plain');
  }
  return conv.assistant_misses + 1 >= MISSES ? give('unclear', 'handed') : { body: say('missed'), missed: true };
}
// Chats that ended with the assistant. They close by themselves, so the inbox holds only what may need a person.
export const closeIdleAssistant = async (client) => (await client.query("UPDATE support.conversations SET status = 'closed', closed_at = now(), updated_at = now() WHERE assistant = 'on' AND status <> 'closed' AND last_message_at < now() - interval '12 hours'")).rowCount;
