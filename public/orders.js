// Orders beside a chat, for the store's people: what the customer ordered before, one order in full, and the form for a new one.
// Both sections use it. `page` gives { call(path, options), window(title, back, ...content), write(text), run(fn), made(order) } and
// tells us of whom: { path, name, phones(), link(ref) }.
import { L, lang, el, icon, button, notice, say, dayName, moment } from './ui.js';
import { findPhones } from './phones.js';

export const STATES = { new: L`جديد`, preparing: L`قيد التجهيز`, on_the_way: L`في الطريق`, delivered: L`وصل`, cancelled: L`ملغى`, returned: L`راجع` };
const TONES = { delivered: ' good', cancelled: ' bad', returned: ' warn' };
export const stateOf = (o) => STATES[o.state] || o.stateLabel || L`بلا حالة`;
export const stateTag = (o) => el('span', { className: `tag${TONES[o.state] || ''}`, textContent: stateOf(o) });
const money = (n, currency) => `${Number(n).toLocaleString('en-US')}${currency ? ` ${currency}` : ''}`;
const card = (title, ...parts) => el('section', { className: 'card' }, title && el('h2', { textContent: title }), ...parts);
const pair = (name, value) => value && el('div', { className: 'pair' }, el('span', { textContent: name }), el('b', { textContent: value }));

// How far an order is, as four marks. One that was cancelled or came back says so instead.
const ROAD = ['new', 'preparing', 'on_the_way', 'delivered'];
export function road(o) {
  if (!ROAD.includes(o.state)) return null; const at = ROAD.indexOf(o.state);
  return el('ol', { className: 'road' }, ...ROAD.map((s, i) => { const step = o.steps.findLast((x) => x.state === s); const li = el('li', { className: i < at ? 'past' : i === at ? 'past now' : '' }, el('i', {}, i <= at && icon('check')), el('span', { textContent: STATES[s] }), el('small', { textContent: step && i <= at ? dayName(step.at) : '' })); if (i === at) li.setAttribute('aria-current', 'step'); return li; }));
}
export function ended(o) {
  if (!['cancelled', 'returned'].includes(o.state)) return null;
  return notice(o.state === 'cancelled' ? 'bad' : 'warn', el('b', { textContent: o.stateAt ? L`${stateOf(o)}، ${moment(o.stateAt)}` : stateOf(o) }), el('p', { textContent: o.reason ? L`السبب: ${o.reason}` : L`لم يُكتب سبب.` }));
}
export const goods = (o) => (o.items.length || o.total) && card(L`المنتجات`, o.items.length > 0 && el('div', { className: 'lines' }, ...o.items.map((i) => el('div', { className: 'line' }, el('div', {}, el('b', { textContent: i.name }), el('div', { className: 'sub', textContent: L`العدد ${i.quantity}` })), i.price && el('b', { textContent: i.price })))),
  el('div', { className: 'sums' }, pair(L`السلة`, o.subtotal), pair(L`التوصيل`, o.delivery), pair(L`المجموع`, o.total), pair(L`الدفع`, o.payment)));

export function orderTools(page) {
  const { call, window: show, run } = page; let history = null; let about = null; // of whom, and what we know
  async function load(who) { about = who; const h = await call(`${who.path}/orders`); if (about !== who) return null; history = h; return h; }
  const moving = () => (history?.orders || []).filter((o) => o.moving);

  // Above the chat: the order on its way, so nobody has to look for it to answer "where is it?".
  function strip(box) {
    const [o, ...more] = moving(); box.classList.toggle('hidden', !o); if (!o) return;
    box.replaceChildren(icon('order'), el('div', {}, el('div', { className: 'row' }, el('b', { textContent: L`طلب ${o.number}` }), stateTag(o)), el('div', { className: 'sub', textContent: [o.total, o.date && L`التوصيل ${o.date}`, more.length > 0 && L`وغيره ${more.length}`].filter(Boolean).join(' · ') })),
      el('div', { className: 'acts' }, button(L`التفاصيل`, () => one(o), 'link'), page.canWrite() && button(L`اكتب حالته`, () => page.write(o.sentence), 'link')));
  }
  function all() {
    const { orders, counts, spent } = history; const tile = (label, value) => el('section', { className: 'card tile' }, el('h2', { textContent: label }), el('div', { className: 'big', textContent: value }));
    show(L`طلبات ${about.name}`, null, el('div', { className: 'tiles two' }, tile(L`كل الطلبات`, counts.all), tile(L`وصلت`, counts.delivered), tile(L`لم تصل بعد`, counts.moving), tile(L`ملغاة أو راجعة`, counts.ended)),
      ...spent.map((s) => el('section', { className: 'card' }, pair(L`مجموع ما وصله`, money(s.amount, s.currency)))),
      orders.length ? el('div', { className: 'rows' }, ...orders.map((o) => button('', () => one(o, all), 'item', icon('order'), el('div', {}, el('div', { className: 'row' }, el('b', { textContent: L`طلب ${o.number}` }), stateTag(o)), el('div', { className: 'sub', textContent: [o.placedAt && dayName(o.placedAt), o.total].filter(Boolean).join(' · ') })))))
        : el('div', { className: 'empty', textContent: L`لا طلبات لهذا الزبون بعد` }), page.canOrder() && button(L`إنشاء طلب`, form, orders.length ? 'quiet' : ''));
  }
  function one(o, back = null) {
    show(L`طلب ${o.number}`, back, el('section', { className: 'card' }, el('div', { className: 'row' }, el('span', { className: 'grow hint', textContent: o.placedAt ? moment(o.placedAt) : '' }), stateTag(o)), road(o), ended(o), pair(L`موعد التوصيل`, o.date), pair(L`المندوب`, o.courier)), goods(o),
      (o.recipient || o.phone || o.address) && card(L`المستلم`, el('div', { className: 'sums' }, pair(L`الاسم`, o.recipient), o.phone && el('div', { className: 'pair' }, el('span', { textContent: L`الرقم` }), el('b', {}, el('bdi', { dir: 'ltr', textContent: o.phone }))), pair(L`عنوان التوصيل`, o.address))),
      o.storeNote && notice('warn', el('b', { textContent: L`ملاحظة للمتجر وحده، لا يراها الزبون` }), el('p', { textContent: o.storeNote })),
      page.canWrite() && o.sentence && button(L`اكتب حالته في الرد`, () => { page.close(); page.write(o.sentence); }),
      page.canWrite() && about.link && button(L`اكتب له رابط التتبع`, run(async () => { const { url } = await about.link(o.ref); page.close(); page.write(L`تابع طلبك رقم ${o.number} من هنا: ${url}`); }), 'quiet'),
      o.link && el('a', { className: 'button quiet', href: o.link, target: '_blank', rel: 'noopener noreferrer', textContent: L`تتبع الشحنة عند شركة التوصيل` }), o.url && el('a', { className: 'button quiet', href: o.url, target: '_blank', rel: 'noopener', textContent: L`افتح الطلب في المنصة` }));
  }

  // --- a new one ---
  async function form() {
    const who = about; const basket = new Map(); let key = crypto.randomUUID(); const live = moving(); const change = () => { key = crypto.randomUUID(); draw(); }; // another order is another key
    const input = (label, props = {}) => el('input', { ariaLabel: label, maxLength: 200, autocomplete: 'off', onkeydown: (e) => { if (e.key === 'Enter') e.preventDefault(); }, oninput: () => { key = crypto.randomUUID(); }, ...props });
    const find = input(L`ابحث عن منتج`, { type: 'search', placeholder: L`اسم المنتج أو رمزه` }); const found = el('div', { className: 'lines' }); const chosen = el('div', { className: 'lines' }); const sum = el('div', { className: 'sums' });
    const name = input(L`اسم المستلم`, { value: who.name || '' }); const phone = input(L`رقم المستلم`, { dir: 'ltr', inputMode: 'tel', maxLength: 30 }); const city = el('span'); let cityBox = input(L`المدينة`); city.append(cityBox); const address = input(L`عنوان التوصيل`, { maxLength: 500 }); const note = input(L`ملاحظة للطلب (اختياري)`, { maxLength: 500 });
    const known = el('div', { className: 'chips' }); const numbers = (list) => known.replaceChildren(...list.map((n) => { const b = button('', () => { phone.value = n; key = crypto.randomUUID(); numbers(list); }, 'chip', el('bdi', { dir: 'ltr', textContent: n })); b.setAttribute('aria-pressed', phone.value === n); return b; }));
    const written = who.phones(); phone.value = written[0] || ''; numbers(written);
    const pasted = el('textarea', { rows: 2, maxLength: 5000, ariaLabel: L`رسالة الزبون`, placeholder: L`الصق رسالة الزبون هنا، ونأخذ الرقم منها`, oninput: () => { const list = findPhones(pasted.value); if (!list.length) return; phone.value = list[0]; key = crypto.randomUUID(); numbers([...new Set([...list, ...written])]); said.textContent = L`أخذنا الرقم من الرسالة. راجعه قبل التأكيد.`; } }); const said = el('p', { className: 'hint' }); said.setAttribute('role', 'status');
    const count = (p, n) => { if (n < 1) basket.delete(p.ref); else basket.set(p.ref, { ...p, quantity: Math.min(n, 999) }); change(); };
    function draw() {
      const list = [...basket.values()]; const plus = (p, n, sign, label) => Object.assign(button('', () => count(p, n), 'round', sign), { ariaLabel: label });
      chosen.replaceChildren(...list.map((p) => el('div', { className: 'line' }, el('div', {}, el('b', { textContent: p.name }), el('div', { className: 'sub', textContent: p.price || '' })), el('div', { className: 'count' }, plus(p, p.quantity + 1, icon('plus'), L`زد ${p.name}`), el('b', { textContent: p.quantity }), plus(p, p.quantity - 1, el('span', { textContent: '−' }), L`أنقص ${p.name}`)))));
      const currency = list[0]?.currency; const sure = list.length && list.every((p) => p.amount !== null && p.currency === currency); // a sum only when every price is a number in one currency
      sum.replaceChildren(...[sure && pair(L`السلة`, money(list.reduce((n, p) => n + p.amount * p.quantity, 0), currency))].filter(Boolean), ...(list.length ? [el('p', { className: 'hint', textContent: L`تحسب المنصة التوصيل والمجموع عند التأكيد.` })] : []));
    }
    let asked = 0; const search = run(async () => { const n = ++asked; const { products } = await call(`orders/products?q=${encodeURIComponent(find.value.trim())}`); if (n !== asked) return;
      found.replaceChildren(...(products.length ? products.slice(0, find.value.trim() ? 8 : 4).map((p) => el('div', { className: 'line' }, el('div', {}, el('b', { textContent: p.name }), el('div', { className: 'sub', textContent: p.available ? p.price || '' : L`نفد` })), p.available && button(L`أضفه`, () => { count(p, (basket.get(p.ref)?.quantity || 0) + 1); find.value = ''; search(); }, 'link'))) : [el('p', { className: 'hint', textContent: L`لا منتج بهذا الاسم` })])); });
    find.oninput = () => { clearTimeout(find.t); find.t = setTimeout(search, 300); };
    const go = button(L`أكّد الطلب`, run(async () => {
      if (!basket.size) { say(L`أضف منتجاً واحداً على الأقل.`); find.focus(); return; } for (const [box, text] of [[name, L`اكتب اسم المستلم.`], [phone, L`اكتب رقم المستلم.`], [cityBox, L`اختر المدينة.`], [address, L`اكتب عنوان التوصيل.`]]) if (!box.value.trim()) { say(text); box.focus(); return; }
      go.disabled = true;
      try {
        const r = await call(`${who.path}/orders`, { method: 'POST', key, body: { items: [...basket.values()].map((p) => ({ ref: p.ref, quantity: p.quantity })), name: name.value, phone: phone.value, city: cityBox.value, address: address.value, note: note.value } });
        if (r.refused) { key = crypto.randomUUID(); say(L`لم يُسجّل الطلب: ${r.refused}`); return; }
        const h = await load(who); page.close(); await page.made(h?.orders.find((o) => o.ref === r.orderRef) || { ref: r.orderRef, number: r.orderRef }, r.told !== false);
      } finally { go.disabled = false; }
    }));
    show(L`طلب جديد`, null, live.length > 0 && notice('warn', el('b', { textContent: L`عند الزبون طلب لم يصل بعد` }), ...live.slice(0, 3).map((o) => el('p', { textContent: [o.number, stateOf(o), o.total].filter(Boolean).join(' · ') }))),
      card(L`المنتجات`, chosen, sum, find, found), card(L`المستلم`, el('label', {}, L`الاسم`, name), el('label', {}, L`الرقم`, phone), known, pasted, said, el('label', {}, L`المدينة`, city), el('label', {}, L`عنوان التوصيل`, address), el('label', {}, L`ملاحظة للطلب (اختياري)`, note)), go);
    draw(); search(); const { cities } = await call('orders/options').catch(() => ({ cities: [] }));
    if (cities.length) { cityBox = el('select', { ariaLabel: L`المدينة`, onchange: () => { key = crypto.randomUUID(); } }, el('option', { value: '', textContent: L`اختر المدينة` }), ...cities.map((c) => el('option', { value: c, textContent: c }))); city.replaceChildren(cityBox); }
  }
  return { write: page.write, load, strip, all, one, form, forget: () => { about = null; history = null; }, count: () => history?.counts.all || 0, find: (ref) => history?.orders.find((o) => o.ref === ref) };
}
export const orderWords = { ORDER_DESK_SILENT: L`لم تجب المنصة. اضغط مرة ثانية، ولن يتكرر الطلب.`, INVALID_PHONE: L`رقم المستلم غير صحيح.`, NO_ITEMS: L`أضف منتجاً واحداً على الأقل.`, ORDER_LINKS_OFF: L`روابط التتبع غير مشغّلة في هذه المنصة بعد.` };
