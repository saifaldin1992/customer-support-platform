// The external section. By hand: pick a customer, pick a text, and their app opens on this device.
// Automatic, when the store has connected a number: read and answer here, and the service sends.
import { L, follow, $, el, icon, button, switchBox, notice, clock, dayName, moment, say, sure, paintBar, initial, rail, languageCard } from './ui.js';
import { orderTools, orderWords } from './orders.js';
import { findPhones } from './phones.js';
const fragment = new URLSearchParams(location.hash.slice(1));
if (fragment.get('token')) { sessionStorage.setItem('staffToken', fragment.get('token')); history.replaceState(null, '', location.pathname + location.search); }
const settingsNext = fragment.get('settings'); if (settingsNext) history.replaceState(null, '', location.pathname + location.search);
if (fragment.get('contact')) { sessionStorage.setItem('openNextContact', fragment.get('contact')); history.replaceState(null, '', location.pathname + location.search); }
const base = new URL('.', location.href).href;
let autos = [], timer, only = ''; // the automatic side's settings for each app, when the store uses it; the app the list shows
const autoOf = (id) => autos.find((x) => x.app === id);
let me, members = [], apps = [], texts = [], variables = [], current = null, chosen = { text: null, context: null }, unsure = null;

async function api(path, { method = 'GET', body, key } = {}) {
  const res = await fetch(new URL(`api/${path}`, base), { method, body: body && JSON.stringify(body), headers: { 'content-type': 'application/json', authorization: `Bearer ${sessionStorage.getItem('staffToken') || ''}`, ...(key && { 'idempotency-key': key }) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'FAILED'), { status: res.status });
  return data;
}
const words = { ...orderWords, ALREADY_RATED: L`قُيّم هذا الطلب من قبل، فلا حاجة لطلب التقييم.`, EMPTY_TITLE: L`اكتب عنوان الشكوى.`, INVALID_ADDRESS: L`الرقم أو اسم الحساب غير صحيح.`, INVALID_NAME: L`اكتب اسم الزبون.`, BLANK_LEFT: L`أكمل الفراغ الباقي في النص أولاً.`, EMPTY_BODY: L`اكتب الرسالة أولاً.`, FORBIDDEN: L`هذه الخطوة لصاحب المتجر أو مديره.`, VIEWER_CANNOT_WRITE: L`صلاحيتك للمشاهدة فقط.`,
  UNKNOWN_VARIABLE: L`في النص فراغ لا نعرفه. استعمل الفراغات الظاهرة فقط.`, INVALID_READY_TEXT: L`اكتب عنواناً ونصاً لا يزيد عن 1000 حرف.`, BOTH_KNOWN_TO_PLATFORM: L`البطاقتان لحسابين مختلفين في المنصة، فلا تُدمجان.`, NO_NUMBER: L`لم يظهر رقم هذا الزبون. أجبه من هنا.`,
  WINDOW_CLOSED: L`مر أكثر من 24 ساعة على آخر رسالة من الزبون. راسله من هاتفك، أو انتظر أن يكتب لك.`, TOO_LONG: L`النص أطول مما يقبله هذا التطبيق. اختصره أو أرسله على رسالتين.`, NO_STORE_ACCOUNT: L`اكتب حساب متجرك على هذا التطبيق أولاً من الإعدادات.`, ASKED_TO_STOP: L`طلب الزبون إيقاف الرسائل. لا نراسله حتى يكتب لك من جديد.`, NO_CONSENT: L`لم يوافق الزبون على رسائلك بعد.`, TEMPLATE_NOT_APPROVED: L`لم يوافق واتساب على هذا النص بعد.`, NO_CHANNEL: L`لم يُربط حساب المتجر على هذا التطبيق.`,
  CHANNEL_STOPPED: L`توقف الإرسال التلقائي. راسله من هاتفك حتى يُصلح.`, DAILY_LIMIT: L`بلغتم الحد اليومي للرسائل. راسله من هاتفك أو ارفع الحد من الإعدادات.`, LANGUAGE_NOT_APPROVED: L`لا يعتمد واتساب نصوصاً بالكردية. اكتب النص بالعربية أو الإنكليزية.`, BLANK_AT_EDGE: L`لا يقبل واتساب نصاً يبدأ بفراغ أو ينتهي به. أضف كلمة قبله أو بعده.`, ALREADY_SUBMITTED: L`هذا النص عند واتساب بالفعل.`, INVALID_LIMIT: L`اكتب حداً يومياً من 1 إلى 100000.` };
// Why a message did not go, in a few words. The numbers are the app's own answers.
const why = { WINDOW_CLOSED: L`مرت 24 ساعة على آخر رسالة منه`, ASKED_TO_STOP: L`طلب الزبون إيقاف الرسائل`, NO_CONSENT: L`لم يوافق الزبون على رسائلك`, TEMPLATE_NOT_APPROVED: L`لم يوافق واتساب على النص`, BLANK_LEFT: L`في النص فراغ بلا معلومة`, NO_CHANNEL: L`لا حساب مربوط`, CHANNEL_STOPPED: L`توقف الإرسال التلقائي`, DAILY_LIMIT: L`بلغتم الحد اليومي`, SECTION_OFF: L`القسم التلقائي مغلق`, TOO_LATE: L`تأخرت كثيراً`, NO_ADDRESS: L`لا رقم للزبون`,
  131026: L`هذا الرقم لا يستقبل واتساب`, 131047: L`مرت 24 ساعة على آخر رسالة منه`, 131049: L`منعها واتساب كي لا تكثر الرسائل عليه`, 131042: L`مشكلة في الدفع عند ميتا`, 131031: L`حساب واتساب موقوف`, 368: L`حساب واتساب موقوف`, 131048: L`قيّد واتساب الرقم بسبب بلاغات`, 190: L`انتهى ربط الحساب`, 0: L`انتهى ربط الحساب`, 10: L`تنقص الربط صلاحية عند ميتا`, 200: L`تنقص الربط صلاحية عند ميتا`, 551: L`لا يستقبل هذا الزبون رسائلك الآن`, 1545041: L`لا يستقبل هذا الزبون رسائلك الآن`, 2018108: L`لا يستقبل هذا الزبون رسائلك الآن`, 2018278: L`مرت 24 ساعة على آخر رسالة منه`, 133010: L`الرقم غير مسجل` };
const because = (r) => why[r] || (r ? L`رمز ${r}` : L`بلا سبب معروف`);
const explain = (e) => say(words[e.message] || L`تعذر إكمال الخطوة. حاول مرة ثانية.`);
const run = (fn) => async (...a) => { try { await fn(...a); } catch (e) { explain(e); } };
const app = (id) => apps.find((a) => a.id === id) || { id, label: id };
const time = moment;
const canWrite = () => me.role !== 'viewer'; const manages = () => ['owner', 'admin'].includes(me.role);

async function begin() {
  me = await api('me'); if (follow(me.language)) return new Promise(() => {});
  if (!me.sections.externalManual && !me.sections.externalAuto) throw Object.assign(new Error('SECTION_OFF'), { status: 403 });
  if (me.suspended) throw Object.assign(new Error('SUSPENDED'), { status: 403 });
  ({ apps } = await api('external/apps')); apps = apps.map(inWords); await loadTexts(); if (me.sections.externalAuto) await loadAutos(); ({ members } = await api('members'));
  rail(me, 'external'); for (const b of document.querySelectorAll('.openSettings')) b.onclick = showSettings;
  $('app').classList.remove('hidden'); for (const a of document.querySelectorAll('.toInternal')) a.classList.toggle('hidden', !me.sections.internal);
  $('meName').textContent = me.name; for (const x of document.querySelectorAll('#tenant,.who b')) x.textContent = me.tenantName; for (const x of document.querySelectorAll('.letter')) x.textContent = initial(me.tenantName); paintBar();
  $('addBtn').classList.toggle('hidden', !canWrite());
  await loadList(); openNext(); if (settingsNext) showSettings();
  if (autos.length) { clearInterval(timer); timer = setInterval(() => { if (!document.hidden) refresh().catch(() => {}); }, 5000); }
}
if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.contact) { sessionStorage.setItem('openNextContact', e.data.contact); openNext(); } });
function openNext() { const id = sessionStorage.getItem('openNextContact'); if (!id || !me) return; sessionStorage.removeItem('openNextContact'); open(id).catch(() => {}); }
const loadAutos = async () => { ({ apps: autos } = await api('external/automatic/apps')); autos = autos.map(inWords); };
const inWords = (a) => ({ ...a, ...Object.fromEntries(['label', 'addressLabel', 'addressHint'].filter((k) => a[k]).map((k) => [k, L(a[k])])) }); // the service names its apps in Arabic
const loadTexts = async () => { ({ readyTexts: texts, variables } = await api('external/ready-texts')); if (!me.ratingLinks) texts = texts.filter((t) => !t.asksRating); };

async function loadList() {
  const { contacts } = await api(`external/contacts?limit=50&app=${only === 'me' ? '' : only}${only === 'me' ? '&assigned=me' : ''}&q=${encodeURIComponent($('q').value.trim())}`);
  const linked = autos.filter((x) => x.channel); const pick = (id, label) => choice(label, only === id, run(async () => { only = id; await loadList(); }));
  $('apps').classList.toggle('hidden', linked.length < 2 && members.length < 2); $('apps').replaceChildren(pick('', L`الكل`), ...(members.length > 1 ? [pick('me', L`عندي`)] : []), ...(linked.length > 1 ? linked.map((x) => pick(x.app, x.label)) : []));
  $('list').replaceChildren(contacts.length ? el('div', { className: 'rows' }, ...contacts.map((c) => button('', run(() => open(c.id)), `item${c.id === current?.id ? ' on' : ''}`, icon('person'), el('div', {},
    el('div', { className: 'row' }, el('b', { textContent: c.name }), c.assignedTo && el('span', { className: 'tag', textContent: nameOf(c.assignedTo) }), c.held > 0 && el('span', { className: 'tag warn', textContent: L`أرسلها بيدك` }), ...[...new Set(c.apps)].map((a) => el('span', { className: 'tag', textContent: app(a).label })), c.unread > 0 && el('span', { className: 'badge', textContent: c.unread })),
    el('div', { className: 'sub', textContent: c.message ? `${c.message.direction === 'out' ? L`المتجر: ` : ''}${c.message.body || (c.message.kind === 'picture' ? L`صورة` : L`رسالة`)}` : c.last ? L`${c.last.actorName} فتح ${app(c.last.app).label} · ${time(c.last.openedAt)}` : L`لم تُفتح له رسالة بعد` })))))
    : el('div', { className: 'empty', textContent: $('q').value || only ? L`لا نتيجة` : L`لا زبائن بعد. أضف أول زبون بزر +` }));
}
$('q').oninput = () => { clearTimeout($('q').t); $('q').t = setTimeout(run(loadList), 300); };
$('back').onclick = () => { $('app').classList.remove('open'); current = null; };
async function refresh() { // while a person is writing, only the messages change under them
  await loadList(); const id = current?.id; if (!id) return; const next = await api(`external/contacts/${id}`); if (current?.id !== id) return;
  const was = current; const changed = JSON.stringify([next.messages, next.accounts, next.moves]) !== JSON.stringify([was.messages, was.accounts, was.moves]); current = next; if (JSON.stringify([was.assignedTo, was.contexts]) !== JSON.stringify([next.assignedTo, next.contexts])) { tools(); showOrders(); } if (!changed) return; drawThread(); drawSend(); if (autos.length) await api(`external/contacts/${id}/read`, { method: 'POST' });
}

async function open(id, keep = false) {
  const draft = keep && $('text')?.value; current = await api(`external/contacts/${id}`);
  if (!keep) { chosen = { text: null, context: current.contexts[0]?.ref || null }; unsure = null; }
  $('title').textContent = current.name; $('moreBtn').classList.toggle('hidden', !canWrite()); $('app').classList.add('open'); draw(); tools(); if (!keep) { orders.forget(); $('order').classList.add('hidden'); } showOrders();
  if (draft) { $('text').value = draft; checkBlanks(); }
  const left = JSON.parse(sessionStorage.getItem('textFor') || 'null'); if (left?.id === id && $('text')) { sessionStorage.removeItem('textFor'); $('text').value = left.text; checkBlanks(); $('text').scrollIntoView({ block: 'center' }); } // an outcome to tell, from a complaint
  if (autos.length && current.messages.length) api(`external/contacts/${id}/read`, { method: 'POST' }).then(loadList).catch(() => {});
}
const nameOf = (id) => members.find((m) => m.id === id)?.name || L`موظف سابق`;
function tools() {
  $('tools').classList.remove('hidden'); const s = $('assign'); s.disabled = !canWrite();
  s.replaceChildren(el('option', { value: '', textContent: L`بلا مسؤول` }), ...members.filter((m) => m.role !== 'viewer' || m.id === current.assignedTo).map((m) => el('option', { value: m.id, textContent: m.name, selected: m.id === current.assignedTo })));
  $('orderBtn').classList.toggle('hidden', !me.newOrders);
}
$('assign').onchange = async () => { const { id } = current; try { await api(`external/contacts/${id}/assignee`, { method: 'PUT', body: { assignedTo: $('assign').value || null } }); say($('assign').value ? L`صار المسؤول ${nameOf($('assign').value)}، ويصله إشعار` : L`بلا مسؤول الآن`); if (current?.id === id) await refresh(); await loadList(); } catch (e) { explain(e); tools(); } };
// The customer's orders, beside their card.
const orders = orderTools({ call: api, run, close: () => $('dialog').close(), canWrite, canOrder: () => me.newOrders,
  window: (title, back, ...content) => { dialog(title, back, ...content); $('dialog').scrollTop = 0; },
  write: (text) => { chosen.text = null; draw(); const t = $('text'); t.value = text; checkBlanks(); t.scrollIntoView({ block: 'center' }); t.focus(); },
  made: async (o) => { await open(current.id); chosen.context = o.ref; if (texts.some((t) => t.id === 'order_received')) await useText('order_received'); $('text')?.scrollIntoView({ block: 'center' }); say(L`سُجّل الطلب رقم ${o.number}. راجع رسالة التأكيد وأرسلها.`); await loadList(); } });
async function showOrders() {
  const { id, name } = current; const theirs = () => [...new Set([...current.messages.filter((m) => !m.mine).reverse().flatMap((m) => findPhones(m.body)), ...current.accounts.filter((a) => a.app === 'whatsapp' && a.address).map((a) => `+${a.address}`)])];
  const h = await orders.load({ path: `external/contacts/${id}`, name, phones: theirs, link: me.ratingLinks && ((ref) => api(`external/contacts/${id}/orders/${encodeURIComponent(ref)}/link`, { method: 'POST' })) }).catch(() => null); if (!h || current?.id !== id) return;
  $('ordersBtn').classList.toggle('hidden', !h.orders.length); $('ordersBtn').textContent = L`طلباته ${h.counts.all}`; orders.strip($('order'));
}
$('orderBtn').onclick = () => run(orders.form)(); $('ordersBtn').onclick = () => orders.all();
const card = (title, ...parts) => el('section', { className: 'card' }, title && el('h2', { textContent: title }), ...parts);
const hint = (textContent) => el('p', { className: 'hint', textContent });
const choice = (label, on, onclick) => { const b = button(label, onclick, 'chip'); b.setAttribute('aria-pressed', on); return b; };
function draw() {
  const list = [el('div', { id: 'thread', className: 'thread', ariaLive: 'polite' })];
  if (unsure) list.push(notice('warn', el('b', { textContent: L`هل أرسلتها؟` }), el('div', { className: 'chips' },
    ...[[L`نعم، أرسلتها`, true], [L`لا`, false]].map(([label, sent]) => button(label, run(async () => { await api(`external/log/${unsure.logId}`, { method: 'PATCH', body: { sent } }); unsure = null; await open(current.id, sent === false); }), 'quiet'))),
    unsure.profileUrl && el('p', {}, L`لم تفتح المحادثة؟ `, el('a', { href: unsure.profileUrl, target: '_blank', rel: 'noopener', textContent: L`افتح حسابه` }))));
  if (canWrite()) {
    if (current.contexts.length) list.push(card(L`عن أي طلب؟`, el('div', { className: 'chips' }, ...current.contexts.map((x) => choice(x.orderNumber, x.ref === chosen.context, run(async () => { chosen.context = x.ref; if (chosen.text) await useText(chosen.text); else draw(); }))))));
    list.push(card(L`ماذا تريد أن تقول؟`, el('div', { className: 'chips' }, ...texts.map((t) => choice(t.title, t.id === chosen.text, run(() => useText(t.id))))),
      el('textarea', { id: 'text', className: 'write', maxLength: 1500, placeholder: L`اختر نصاً جاهزاً أو اكتب رسالتك`, ariaLabel: L`نص الرسالة`, oninput: checkBlanks }), el('div', { id: 'blank', className: 'notice warn hidden', role: 'status' }),
      el('div', { id: 'send', className: 'go' }), el('div', { className: 'go' }, ...(me.sections.externalManual ? current.accounts : []).filter((a) => a.address).map((a, i) => button(`${app(a.app).carriesText ? L`افتح` : L`انسخ النص وافتح`} ${app(a.app).label}${ready(a) ? L` على هاتفي` : ''}`, () => go(a), i || current.accounts.some(ready) ? 'quiet' : '')),
        !current.accounts.length && notice('warn', L`أضف رقمه أو حسابه لتراسله.`), button(L`أضف رقماً أو حساباً`, () => accountDialog(), 'quiet'))));
  }
  if (current.log.length || !current.messages.length) list.push(card(L`ما فُتح له`, current.log.length ? el('div', { className: 'lines' }, ...current.log.map((l) => el('div', { className: 'line' }, el('div', {}, el('p', { textContent: l.body }), el('div', { className: 'sub', textContent: [L`${l.actorName} فتح ${app(l.app).label}`, time(l.openedAt)].join(' · ') })), l.saidSent !== null && l.saidSent !== undefined && el('span', { className: `tag${l.saidSent ? ' good' : ''}`, textContent: l.saidSent ? L`قال إنه أرسلها` : L`لم يرسلها` }))))
    : hint(L`لا شيء بعد`)));
  $('card').replaceChildren(...list); drawThread(); drawSend();
}
// --- the automatic side ---
const ready = (a) => { const c = autoOf(a.app)?.channel; return Boolean(c && !c.stoppedReason && a.automatic); };
const inWindow = (a) => a.replyUntil && new Date(a.replyUntil) > new Date();
const marks = { queued: L`تُرسل الآن`, sending: L`تُرسل الآن`, accepted: L`أُرسلت`, sent: L`أُرسلت`, delivered: L`وصلت`, read: L`قُرئت`, unknown: L`لا نعرف هل أُرسلت. اسأله قبل أن تعيدها` };
function drawThread() {
  let day = null; const lines = [...current.messages, ...current.moves.map((m) => ({ ...m, moved: true, createdAt: m.at }))].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt)); const several = new Set(current.messages.map((m) => m.app)).size > 1;
  $('thread')?.replaceChildren(...lines.flatMap((m) => {
    if (m.moved) { const line = el('span', { className: 'date', textContent: `${m.to ? (m.to === m.by ? L`أخذ ${m.by} المحادثة` : L`حوّل ${m.by} المحادثة إلى ${m.to}`) : L`ترك ${m.by} المحادثة بلا مسؤول`} · ${clock(m.createdAt)}` }); const name = dayName(m.createdAt); const first = name !== day; day = name; return first ? [el('span', { className: 'date', textContent: name }), line] : [line]; }
    const held = m.status === 'held'; const lost = m.status === 'failed'; const open = held && m.reason !== 'HANDLED';
    const by = [several && app(m.app).label, m.mine ? m.actorName || (m.elsewhere ? L`رد من التطبيق نفسه` : L`تلقائي`) : null, m.contextRef && L`طلب ${current.contexts.find((x) => x.ref === m.contextRef)?.orderNumber || m.contextRef}`].filter(Boolean).join(' · ');
    const b = el('div', { className: `msg${m.mine ? ' mine' : ''}${held ? ' note' : lost ? ' lost' : ''}` }, by && el('small', { textContent: by }),
      m.picture && photo(m), m.body || (!m.picture && (m.loading ? L`صورة تصل الآن` : m.kind === 'picture' ? L`صورة لم تُفتح هنا. اطلبها مرة ثانية.` : m.reason === 'DELETED' ? L`حذف الزبون هذه الرسالة.` : m.kind === 'other' ? L`أرسل شيئاً لا يظهر هنا، مثل صوت أو ملف.` : '')),
      el('small', { className: 'mark', textContent: [clock(m.createdAt), m.mine && (held ? (open ? L`لم تُرسل: ${because(m.reason)}` : L`أُرسلت باليد أو تُركت`) : lost ? L`لم تصل: ${because(m.reason)}` : marks[m.status])].filter(Boolean).join(' · ') }));
    if (open && canWrite()) b.append(el('div', { className: 'chips' }, me.sections.externalManual && button(L`أرسلها بيدك`, () => { $('text').value = m.body; chosen = { text: null, context: m.contextRef, held: m.id }; checkBlanks(); $('text').scrollIntoView({ block: 'center' }); }, 'quiet'),
      button(L`اتركها`, run(async () => { await api(`external/messages/${m.id}/handled`, { method: 'POST' }); await refresh(); }), 'quiet')));
    const name = dayName(m.createdAt); const first = name !== day; day = name; return first ? [el('span', { className: 'date', textContent: name }), b] : [b];
  }));
}
function photo(m) {
  const img = el('img', { alt: L`صورة من الزبون` }); const b = el('button', { type: 'button', className: 'photo', ariaLabel: L`كبّر الصورة` }, img); b.style.aspectRatio = `${m.picture.width} / ${Math.min(m.picture.height, m.picture.width * 1.4)}`;
  const load = async () => { try { let url = pictures.get(m.id); if (!url) { const res = await fetch(new URL(`api/external/pictures/${m.id}`, base), { headers: { authorization: `Bearer ${sessionStorage.getItem('staffToken') || ''}` } }); if (!res.ok) throw new Error(); url = URL.createObjectURL(await res.blob()); pictures.set(m.id, url); } img.src = url; b.onclick = () => { $('viewer').firstChild.src = url; $('viewer').showModal(); }; } catch { b.classList.add('lost'); b.textContent = L`لم تُفتح الصورة. اضغط لتحاول.`; b.onclick = () => { b.classList.remove('lost'); b.replaceChildren(img); load(); }; } };
  load(); return b;
}
const pictures = new Map(); $('viewer').onclick = () => $('viewer').close();
function drawSend() {
  if (!$('send') || !autos.length) return; const parts = []; const linked = autos.filter((x) => x.channel && current.accounts.some((a) => a.app === x.app));
  if (linked.some((x) => x.channel.pretend)) parts.push(notice('info', L`تجربة وهمية: لا تصل أي رسالة إلى أحد.`));
  for (const x of linked.filter((y) => y.channel.stoppedReason)) parts.push(notice('warn', el('b', { textContent: L`توقف ${x.label} التلقائي` }), L` ${because(x.channel.stoppedReason)}. راسل زبائنك من هاتفك حتى يُصلح.`));
  for (const a of current.accounts.filter(ready).sort((x, y) => new Date(y.replyUntil || 0) - new Date(x.replyUntil || 0))) {
    const { label, templates } = autoOf(a.app); const wrote = Boolean(a.replyUntil); let may = inWindow(a);
    if (a.stoppedByCustomer) parts.push(notice('bad', L`طلب الزبون إيقاف الرسائل. لا تُرسل له إلا رداً على رسالة جديدة منه.`));
    else if (may) parts.push(hint(L`${label}: تستطيع الرد بأي نص حتى ${time(a.replyUntil)}.`));
    else if (!templates) parts.push(hint(wrote ? L`${label}: مرت 24 ساعة على آخر رسالة منه. راسله من هاتفك، أو انتظر أن يكتب لك.` : L`${label}: لم يكتب لك بعد. هنا يبدأ الزبون أولاً.`));
    else if (a.consent !== true) parts.push(notice('warn', L`لا تُرسل له رسالة أولاً إلا إذا وافق.`, el('div', { className: 'chips' }, button(L`وافق الزبون`, run(async () => { if (!await sure(L`هل قال لك الزبون إنه يوافق أن يراسله المتجر على ${label}؟`, L`نعم، وافق`)) return; await api(`external/contacts/${current.id}/accounts/${a.id}/consent`, { method: 'PUT', body: { consent: true } }); await refresh(); }), 'quiet'))));
    else parts.push(hint(L`${label}: ${wrote ? L`مرت 24 ساعة على آخر رسالة منه.` : L`لم يكتب لك بعد.`} اختر نصاً وافق عليه التطبيق.`));
    if (may || (templates && a.consent !== false)) parts.push(button(L`أرسل على ${label}`, (e) => sendHere(a, e.currentTarget)));
  }
  $('send').replaceChildren(...parts); $('send').classList.toggle('hidden', !parts.length);
}
let sending = null;
async function sendHere(a, button) {
  const text = $('text').value.trim(); if (!text || /\{\{.*?\}\}/s.test(text)) { say(words[text ? 'BLANK_LEFT' : 'EMPTY_BODY']); return; }
  const template = !inWindow(a); if (template && !(chosen.text && text === chosen.filled)) { say(L`مرت 24 ساعة على آخر رسالة منه، فلا يُرسل الآن إلا نص جاهز كما هو. اختر واحداً ولا تغيره.`); return; }
  const body = { accountId: a.id, contextRef: chosen.context, ...(template ? { readyTextId: chosen.text } : { text }) }; const same = JSON.stringify([current.id, body]); if (sending?.same !== same) sending = { same, key: crypto.randomUUID() };
  button.disabled = true;
  try { await api(`external/contacts/${current.id}/messages`, { method: 'POST', key: sending.key, body }); sending = null; chosen.text = null; await open(current.id); $('thread').scrollIntoView({ block: 'end' }); loadList().catch(() => {}); } catch (e) { explain(e); } finally { button.disabled = false; }
}
async function useText(id) {
  const { text } = await api(`external/contacts/${current.id}/preview`, { method: 'POST', body: { readyTextId: id, contextRef: chosen.context } });
  chosen.text = id; draw(); $('text').value = text; chosen.filled = text.trim(); checkBlanks();
}
function checkBlanks() {
  const left = [...new Set([...$('text').value.matchAll(/\{\{\s*([^{}]*?)\s*\}\}/g)].map((m) => m[1].replaceAll('_', ' ')))];
  $('blank').classList.toggle('hidden', !left.length); $('blank').replaceChildren(icon('alert'), el('div', { textContent: L`اكتب بدل الفراغ: ${left.join(L`، `)}` }));
}
function copy(text) { // must start inside the tap, before anything is awaited
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text).then(() => true, () => false);
  $('text').select(); return Promise.resolve(document.execCommand('copy'));
}
let attempt = null; // the same tap tried again after a lost connection is one line in the log
async function go(account) {
  const text = $('text').value.trim();
  if (!text || /\{\{.*?\}\}/s.test(text)) { say(words[text ? 'BLANK_LEFT' : 'EMPTY_BODY']); $('text').focus(); return; }
  const same = attempt && attempt.text === text && attempt.account === account.id && attempt.context === chosen.context; if (!same) attempt = { text, account: account.id, context: chosen.context, key: crypto.randomUUID() };
  const copied = app(account.app).carriesText ? null : copy(text);
  const tab = window.open('', '_blank'); // opened now, inside the tap, or the browser blocks it
  try {
    const r = await api(`external/contacts/${current.id}/open`, { method: 'POST', key: attempt.key, body: { accountId: account.id, text, contextRef: chosen.context, heldId: chosen.held } });
    attempt = null; chosen.held = null; if (copied && !(await copied)) say(L`لم يُنسخ النص وحده. انسخه بنفسك قبل أن تفتح المحادثة.`);
    unsure = { logId: r.logId, profileUrl: r.profileUrl };
    if (tab) { tab.opener = null; tab.location.replace(r.url); } else location.assign(r.url);
    await open(current.id, true); loadList().catch(() => {});
  } catch (e) { tab?.close(); explain(e); }
}

// A window: its name, a way out of it, and its cards.
function dialog(title, back, ...content) {
  $('dialogBody').replaceChildren(el('div', { className: 'bar' }, el('h1', { textContent: title }), Object.assign(button('', back || (() => $('dialog').close()), 'round', icon(back ? 'back' : 'close')), { ariaLabel: back ? L`رجوع` : L`إغلاق` })), ...content.filter(Boolean));
  if (!$('dialog').open) $('dialog').showModal(); document.activeElement?.blur();
}
function accountFields() {
  const pickApp = el('select', { ariaLabel: L`التطبيق` }, ...apps.map((a) => el('option', { value: a.id, textContent: a.label })));
  const label = el('span'); const address = el('input', { dir: 'ltr', autocomplete: 'off' }); const show = () => { const a = app(pickApp.value); label.textContent = L`${a.addressLabel}، ${a.addressHint}`; address.ariaLabel = a.addressLabel; address.inputMode = a.id === 'whatsapp' ? 'tel' : 'text'; }; pickApp.onchange = show; show();
  return { nodes: [el('label', {}, L`التطبيق`, pickApp), el('label', {}, label, address)], value: () => ({ app: pickApp.value, address: address.value }) };
}
$('addBtn').onclick = () => {
  const name = el('input', { maxLength: 200, ariaLabel: L`اسم الزبون` }); const f = accountFields();
  dialog(L`زبون جديد`, null, card(null, el('label', {}, L`الاسم`, name), ...f.nodes), button(L`احفظ`, run(async () => {
    const r = await api('external/contacts', { method: 'POST', body: { name: name.value, ...f.value() } }); $('dialog').close(); if (r.existing) say(L`هذا الرقم أو الحساب عنده بطاقة، وهذه هي.`); await loadList(); await open(r.contactId); })));
};
function accountDialog() {
  const f = accountFields(); const id = current.id;
  // Instagram and Messenger show the store no phone number, so a link tells whose account it is.
  const linkable = autos.filter((x) => x.channel && app(x.app).comesBack && !current.accounts.some((a) => a.app === x.app && a.known));
  const byLink = linkable.length > 0 && card(L`أو اترك الزبون يربطه`, hint(L`أرسل له الرابط. حين يفتحه ويكتب لك تصل رسالته إلى هذه البطاقة. يعمل مرة واحدة خلال 7 أيام.`),
    el('div', { className: 'chips' }, ...linkable.map((x) => button(L`انسخ رابط ${x.label}`, run(async () => { const { url } = await api(`external/contacts/${id}/links/${x.app}`, { method: 'POST' }); say(await navigator.clipboard?.writeText(url).then(() => true, () => false) ? L`نُسخ الرابط` : url); }), 'quiet'))));
  dialog(L`أضف رقماً أو حساباً`, null, card(null, ...f.nodes), button(L`احفظ`, run(async () => {
    const r = await api(`external/contacts/${id}/accounts`, { method: 'POST', body: f.value() });
    if (!r.heldBy) { $('dialog').close(); await open(id, true); await loadList(); return; }
    dialog(L`موجود على بطاقة أخرى`, null, card(null, el('p', { textContent: L`هذا الرقم أو الحساب على بطاقة «${r.heldBy.name}». هل هو الزبون نفسه؟` })), button(L`نعم، ادمج البطاقتين`, run(async () => { await api(`external/contacts/${id}/merge`, { method: 'POST', body: { from: r.heldBy.contactId } }); $('dialog').close(); await open(id, true); await loadList(); })));
  })), byLink);
}
$('moreBtn').onclick = () => {
  const id = current.id; const name = el('input', { value: current.name, maxLength: 200, ariaLabel: L`الاسم` });
  dialog(L`البطاقة`, null, card(null, el('label', {}, L`الاسم`, name), button(L`احفظ الاسم`, run(async () => { await api(`external/contacts/${id}`, { method: 'PATCH', body: { name: name.value } }); $('dialog').close(); await open(id, true); await loadList(); }), 'quiet')),
    current.accounts.length > 0 && card(L`أرقامه وحساباته`, el('div', { className: 'lines' }, ...current.accounts.map((a) => el('div', { className: 'line' }, el('div', {}, el('b', { textContent: app(a.app).label }), el('div', { className: 'sub' }, el('bdi', { textContent: a.address || L`لا يظهر رقمه ولا اسمه` }))), button(L`أزله`, run(async () => { if (!await sure(L`هل تزيل ${app(a.app).label} من البطاقة؟`, L`أزله`)) return; await api(`external/contacts/${id}/accounts/${a.id}`, { method: 'DELETE' }); $('dialog').close(); await open(id, true); await loadList(); }), 'link'))))),
    button(L`افتح شكوى`, () => { const what = el('input', { maxLength: 200, ariaLabel: L`ما المشكلة؟` }); dialog(L`شكوى جديدة`, null, card(null, el('label', {}, L`ما المشكلة؟`, what)), button(L`افتح الشكوى`, run(async () => { const r = await api('tickets', { method: 'POST', body: { title: what.value, contactId: id, contextRef: chosen.context, priority: 'high' } }); location.href = `./complaints#ticket=${r.ticketId}`; }))); }, 'quiet'),
    manages() && button(L`احذف الزبون وكل ما سُجل له`, run(async () => { if (!await sure(L`تُحذف البطاقة وأرقامها وسجلها نهائياً. هل تحذفها؟`, L`احذفها`, true)) return; await api(`external/contacts/${id}`, { method: 'DELETE' }); $('dialog').close(); $('back').click(); $('card').replaceChildren(); $('title').textContent = L`اختر زبوناً`; $('tools').classList.add('hidden'); $('order').classList.add('hidden'); $('moreBtn').classList.add('hidden'); await loadList(); }), 'quiet'));
};
const showSettings = run(async () => {
  if (!manages()) { dialog(L`الإعدادات`, null, languageCard((language) => api('me', { method: 'PATCH', body: { language } }))); return; }
  const { accounts } = await api('external/store-accounts'); if (autos.length) await loadAutos();
  dialog(L`الإعدادات`, null, !me.sections.internal && languageCard((language) => api('me', { method: 'PATCH', body: { language } })), ...automaticSettings(),
    card(L`النصوص الجاهزة`, el('div', { className: 'lines' }, ...texts.map((t) => el('div', { className: 'line' }, el('div', {}, el('b', { textContent: t.title })), button(L`عدّله`, () => textDialog(t), 'link')))), button(L`نص جديد`, () => textDialog(null), 'quiet')),
    card(L`حسابات متجرك`, hint(L`تظهر لزبائنك في صفحة المتجر ليكتبوا لك أولاً.`), ...apps.map((a) => { const i = el('input', { dir: 'ltr', value: accounts.find((x) => x.app === a.id)?.address || '', ariaLabel: a.label });
      return el('div', {}, el('label', { textContent: L`${a.label}، ${a.addressHint}` }), el('div', { className: 'row' }, i, button(L`احفظ`, run(async () => { i.value = (await api(`external/store-accounts/${a.id}`, { method: 'PUT', body: { address: i.value } })).address || ''; say(L`حُفظ`); }), 'link'))); })));
});
const states = { none: L`لم يُرسل إلى واتساب بعد`, pending: L`ينتظر موافقة واتساب`, approved: L`وافق عليه واتساب`, rejected: L`رفضه واتساب`, paused: L`أوقفه واتساب مؤقتاً`, changed: L`تغيّر بعد الموافقة، ويحتاج موافقة جديدة`, advertising: L`عدّه واتساب إعلاناً وأجره أعلى، فلا يُرسل. غيّر النص` };
let shownApp = null; // whose settings are open
function automaticSettings() {
  if (!autos.length) return []; const linked = autos.filter((x) => x.channel); const rest = autos.filter((x) => !x.channel).map((x) => x.label);
  if (!linked.length) return [card(L`التلقائي`, hint(L`لم يُربط أي حساب لمتجرك بعد (${rest.join(L`، `)}). يُربط من منصتك.`))];
  const auto = linked.find((x) => x.app === shownApp) || linked[0]; const c = auto.channel;
  const change = async (body) => { const next = await api(`external/automatic?app=${auto.app}`, { method: 'PUT', body }); autos = autos.map((x) => (x.app === next.app ? next : x)); };
  const again = async (body) => { if (body) await change(body); if (current) { drawThread(); drawSend(); } await showSettings(); };
  const limit = el('input', { type: 'number', min: 1, max: 100000, value: c.dailyLimit, dir: 'ltr', ariaLabel: L`الحد اليومي` });
  return [linked.length > 1 && el('div', { className: 'chips' }, ...linked.map((x) => choice(x.label, x === auto, () => { shownApp = x.app; showSettings(); }))),
  card(null, el('div', { className: 'row' }, el('h2', { className: 'grow', textContent: L`${auto.label} التلقائي` }), el('span', { className: `tag ${c.stoppedReason ? 'warn' : 'good'}`, textContent: c.stoppedReason ? L`متوقف` : L`يعمل` })),
    c.pretend && notice('info', L`تجربة وهمية: لا تصل أي رسالة إلى أحد.`),
    c.stoppedReason && notice('warn', L`توقف الإرسال: ${because(c.stoppedReason)}.`, el('div', { className: 'chips' }, button(L`أصلحته، شغّله`, run(() => again({ resume: true })), 'quiet'))),
    el('div', { className: 'row' }, el('span', { className: 'big', textContent: auto.usedToday }), el('span', { className: 'grow hint', textContent: L`من ${c.dailyLimit} في آخر 24 ساعة` })), auto.cost ? hint(L`هذا الشهر: ${auto.month.charged} بأجر، و${auto.month.free} مجاناً.`) : hint(L`يكتب الزبون أولاً، ثم تردون خلال 24 ساعة بلا أجر من التطبيق.`),
    el('div', {}, el('label', { textContent: L`أكثر عدد يُرسل في 24 ساعة` }), el('div', { className: 'row' }, limit, button(L`احفظ`, run(() => again({ dailyLimit: Number(limit.value) })), 'link')))),
  card(L`ما يُرسل وحده`, !auto.templates && hint(L`يخرج فقط إذا كتب لك الزبون هنا خلال آخر 24 ساعة. ولا يصله الخبر نفسه على تطبيقين.`), el('div', { className: 'lines' }, ...auto.texts.filter((t) => texts.some((x) => x.id === t.id) && (auto.templates || t.automatic !== null)).map((t) => {
    const box = switchBox(t.automatic === true, L`${t.title}، يُرسل وحده`); box.onchange = run(async () => { try { await change({ automatic: { [texts.find((x) => x.id === t.id).key]: box.checked } }); } catch (e) { box.checked = !box.checked; throw e; } });
    const ask = auto.templates && ['none', 'rejected', 'changed', 'advertising'].includes(t.status);
    return el('div', { className: 'line' }, el('div', {}, el('b', { textContent: t.title }), t.id === 'ask_rating' && el('div', { className: 'sub', textContent: L`بعد التسليم بثلاث ساعات، في وقت الدوام` }), auto.templates && el('div', { className: 'sub', textContent: states[t.status] + (t.reason ? ` (${t.reason})` : '') }), ask && button(L`أرسله للموافقة`, run(async () => { await api(`external/automatic/templates/${t.id}?app=${auto.app}`, { method: 'POST' }); await again(); }), 'link')), t.automatic !== null && box); }))),
  rest.length > 0 && hint(L`لم يُربط بعد: ${rest.join(L`، `)}. يُربط من منصتك.`)];
}
function textDialog(t) {
  const title = el('input', { value: t?.title || '', maxLength: 100, ariaLabel: L`العنوان` }); const body = el('textarea', { value: t?.body || '', maxLength: 1000, className: 'write', ariaLabel: L`النص` });
  const done = async () => { await loadTexts(); if (current) draw(); await showSettings(); };
  dialog(t ? L`عدّل النص` : L`نص جديد`, showSettings, card(null, el('label', {}, L`العنوان`, title), el('label', {}, L`النص`, body), hint(L`اضغط كلمة لتضيفها. تمتلئ وحدها.`),
    el('div', { className: 'chips' }, ...variables.map((v) => button(v.replaceAll('_', ' '), () => { body.setRangeText(`{{${v}}}`, body.selectionStart, body.selectionEnd, 'end'); body.focus(); }, 'chip')))),
  button(L`احفظ`, run(async () => { await api(t ? `external/ready-texts/${t.builtIn ? t.key : t.id}` : 'external/ready-texts', { method: t ? 'PUT' : 'POST', body: { title: title.value, body: body.value } }); await done(); })),
  t?.changed && button(t.builtIn ? L`ارجع إلى النص الأصلي` : L`احذف النص`, run(async () => { await api(`external/ready-texts/${t.id}`, { method: 'DELETE' }); await done(); }), 'quiet'));
}
begin().catch((e) => { $('gate').classList.remove('hidden'); $('gate').textContent = e.status === 401 ? L`سجّل الدخول من منصتك ثم افتح الخارجية.` : e.status === 403 ? L`قسم الخارجية غير مفعّل لهذا المتجر.` : L`تعذر فتح الخارجية. حدّث الصفحة.`; });
