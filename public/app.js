// Staff inbox. The host platform opens this page with a staff token in the address fragment (#token=...),
// which browsers never send to a server; it is moved to this tab's memory at once.
import { toJpeg } from './picture.js';
import { L, follow, $, el, icon, button, switchBox, notice, clock, dayName, say, sure, paintBar, initial, rail, askStars, counted, languageCard } from './ui.js';
import { orderTools, orderWords, STATES } from './orders.js';
import { findPhones } from './phones.js';
const fragment = new URLSearchParams(location.hash.slice(1));
if (fragment.get('token')) { sessionStorage.setItem('staffToken', fragment.get('token')); history.replaceState(null, '', location.pathname + location.search); }
const settingsNext = fragment.get('settings'); if (settingsNext) history.replaceState(null, '', location.pathname + location.search);
if (fragment.get('conversation')) { sessionStorage.setItem('openNext', fragment.get('conversation')); history.replaceState(null, '', location.pathname + location.search); }
const base = new URL('.', location.href).href;
let picture = null; // the picture waiting to be sent, and its id once it is uploaded
let lastDay = null; let me, members = [], kind, current = null, lastSeq = 0, note = false, timer;

const bearer = () => ({ authorization: `Bearer ${sessionStorage.getItem('staffToken') || ''}` });
async function api(path, { method = 'GET', body, key } = {}) {
  const res = await fetch(new URL(path, base), { method, body: body instanceof Blob ? body : body && JSON.stringify(body), headers: { 'content-type': body instanceof Blob ? body.type : 'application/json', ...bearer(), ...(key && { 'idempotency-key': key }) } });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { signIn(); throw new Error('SIGNED_OUT'); }
  if (!res.ok) throw Object.assign(new Error(data.error || 'FAILED'), { status: res.status });
  return data;
}
const errors = { ...orderWords, TOO_MANY_REPORTS: L`أرسلت بلاغات كثيرة اليوم. حاول غداً.`, INVALID_ARTICLE: L`اكتب السؤال وجوابه.`, RATING_LINKS_OFF: L`روابط التقييم غير مشغّلة في هذه المنصة بعد.`, EMPTY_TITLE: L`اكتب عنوان الشكوى.`, NOT_ASKED: L`وصل تقييم هذه المحادثة من قبل.`, VIEWER_CANNOT_WRITE: L`صلاحيتك للمشاهدة فقط`, FORBIDDEN: L`هذه الخطوة ليست ضمن صلاحيتك`, CONVERSATION_NOT_FOUND: L`لم تعد هذه المحادثة متاحة لك`, BODY_TOO_LARGE: L`الصورة كبيرة جداً. اختر صورة أصغر.`, INVALID_HOURS: L`اختر يوماً واحداً على الأقل، ووقت البداية والنهاية لكل يوم.`, AWAY_TEXT_TOO_LONG: L`اجعل الرد التلقائي أقصر من 500 حرف.`,
  UNKNOWN_VARIABLE: L`في النص فراغ لا نعرفه. استعمل الفراغات الظاهرة فقط.`, INVALID_READY_TEXT: L`اكتب عنواناً ونصاً لا يزيد عن 1000 حرف.` };
const explain = (e) => { if (e.message !== 'SIGNED_OUT') say(errors[e.message] || L`تعذر إكمال الخطوة. حاول مرة ثانية.`); };

async function signIn() {
  clearInterval(timer); $('app').classList.add('hidden'); $('signin').classList.remove('hidden');
  const { allowDemoLogin, platformUrl } = await fetch(new URL('api/config', base)).then((r) => r.json()).catch(() => ({}));
  $('demo').classList.toggle('hidden', !allowDemoLogin); $('toPlatform').classList.toggle('hidden', !platformUrl); if (platformUrl) $('toPlatform').href = platformUrl;
}
$('demoBtn').onclick = async () => {
  const [tenantId, userId] = $('who').value.split(' ');
  const res = await fetch(new URL('api/auth/demo-login', base), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tenantId, userId }) });
  if (res.ok) { sessionStorage.setItem('staffToken', (await res.json()).token); begin(); }
};

const TABS = { member: [['customer', L`الزبائن`], ['support', L`المنصة`], ['team', L`الفريق`]], platform: [['support', L`المتاجر`], ['customer', L`مُصعّدة`], ['team', L`الفريق`]] };
async function begin() {
  me = await api('api/me'); if (follow(me.language)) return new Promise(() => {}); // the page opens again in the person's language
  if (!me.sections.internal) { location.replace(new URL('external', base)); return; }
  for (const a of document.querySelectorAll('.toExternal')) a.classList.toggle('hidden', !(me.sections.externalManual || me.sections.externalAuto) || me.suspended); members = (await api('api/members')).members;
  $('signin').classList.add('hidden'); $('app').classList.remove('hidden'); rail(me, 'internal'); for (const b of document.querySelectorAll('.openSettings')) b.onclick = attempt(showSettings); $('meName').textContent = me.name; for (const x of document.querySelectorAll('#tenant,.who b')) x.textContent = me.tenantName; for (const x of document.querySelectorAll('.letter')) x.textContent = initial(me.tenantName); paintBar();
  const tabs = me.suspended ? TABS.member.slice(1, 2) : TABS[me.side];
  $('tabs').replaceChildren(...tabs.map(([k, label]) => Object.assign(button(label, () => pick(k)), { id: `tab-${k}` })));
  pick(tabs[0][0]); showNews(); keepNotifications(); openNext(); if (settingsNext) attempt(showSettings)();
  clearInterval(timer); timer = setInterval(() => { if (!document.hidden) refresh().catch(() => {}); }, 5000);
}
function pick(k) { kind = k; for (const b of $('tabs').children) b.setAttribute('aria-pressed', b.id === `tab-${k}`); loadList().catch(explain); }
// Something new from the platform, above the list until someone of the store opens it.
async function showNews() {
  if (me.side !== 'member' || me.suspended) return; const { announcements, unread } = await api('api/announcements').catch(() => ({ unread: 0 })); $('news').classList.toggle('hidden', !unread); if (!unread) return;
  $('news').replaceChildren(icon('announce'), el('div', {}, el('b', { textContent: L`${counted(unread, ['إعلان جديد', 'إعلانان جديدان', 'إعلانات جديدة', 'إعلاناً جديداً'])} من المنصة` }), el('div', { textContent: announcements.find((a) => !a.read).title })));
}
const refresh = async () => { await loadList(); if (current) await loadMessages(); };

const KIND_ICON = { customer: 'chat', support: 'store', team: 'team' };
const topics = { account: L`الحساب والمال`, operations: L`تشغيل المتجر` };
const titleOf = (c) => c.customerName || c.title || (c.kind === 'support' ? [topics[c.topic], c.store].filter(Boolean).join(' · ') : c.kind === 'team' ? L`محادثة مباشرة` : L`زبون`);
async function loadList() {
  const wanted = kind; const { conversations } = await api(`api/conversations?kind=${kind}&limit=50&q=${encodeURIComponent($('q').value.trim())}`);
  if (wanted !== kind) return;
  $('list').replaceChildren(conversations.length ? el('div', { className: 'rows' }, ...conversations.map((c) => button('', () => open(c), `item${c.id === current?.id ? ' on' : ''}`, icon(KIND_ICON[c.kind]), el('div', {},
    el('div', { className: 'row' }, el('b', { textContent: titleOf(c) }), c.assistant === 'on' && c.status !== 'closed' && el('span', { className: 'tag', textContent: L`مع المساعد` }), c.slaBreached && c.status !== 'closed' && el('span', { className: 'tag bad', textContent: L`متأخر` }), c.escalated && el('span', { className: 'tag warn', textContent: L`مُصعّدة` }),
      c.status === 'closed' && el('span', { className: 'tag', textContent: L`مغلقة` }), c.rating && el('span', { className: 'tag good', textContent: L`${c.rating.score} من 5` }), c.unread > 0 && el('span', { className: 'badge', textContent: c.unread })),
    el('div', { className: 'sub', textContent: [c.store, c.contextRef && L`طلب ${c.contextRef}`, c.lastMessage && `${c.lastMessage.senderName}: ${c.lastMessage.body || L`صورة`}`].filter(Boolean).join(' · ') || L`لا رسائل بعد` })))))
    : el('div', { className: 'empty', textContent: $('q').value ? L`لا نتيجة` : L`لا محادثات هنا بعد` }));
  if (current) { const c = conversations.find((x) => x.id === current.id); if (c) { current = c; tools(); } }
}
$('q').oninput = () => { clearTimeout($('q').t); $('q').t = setTimeout(() => loadList().catch(explain), 300); };

async function open(c) {
  current = c; lastSeq = 0; lastDay = null; note = false; dropPicture(); showReplies(false); forget(); $('text').value = ''; mineSeen = []; numbers = new Set(); orders.forget(); $('order').classList.add('hidden'); about(null); $('here').classList.add('hidden'); $('helper').classList.add('hidden'); $('readyBtn').classList.toggle('hidden', c.kind !== 'customer'); $('rateBtn').classList.toggle('hidden', !me.ratingLinks || me.role === 'viewer' || c.kind === 'team' || (me.side === 'member' && c.kind !== 'customer')); $('msgs').replaceChildren(); $('title').textContent = titleOf(c); $('up').textContent = $(`tab-${c.kind}`)?.textContent || L`الداخلية`;
  $('app').classList.add('open'); $('form').classList.toggle('hidden', me.role === 'viewer' && c.kind !== 'team'); $('noteBtn').classList.toggle('hidden', c.kind === 'team'); showNote(); tools();
  await loadMessages().catch(explain); loadList().catch(() => {}); showOrders();
}
// The customer's orders, beside their chat.
let numbers = new Set(); // what the customer wrote that looks like a phone number, newest first
const orders = orderTools({ call: (path, o) => api(`api/${path}`, o), run: (fn) => attempt(fn), close: () => $('dialog').close(), canWrite: () => me.role !== 'viewer', canOrder: () => me.newOrders && !current.store,
  window: (title, back, ...content) => { $('dialogForm').replaceChildren(...[bar(title, back), ...content].filter(Boolean)); $('dialog').onclose = null; if (!$('dialog').open) $('dialog').showModal(); $('dialog').scrollTop = 0; document.activeElement?.blur(); },
  write: (text) => { if (note) { note = false; showNote(); } const t = $('text'); t.value = [t.value.trim(), text].filter(Boolean).join('\n'); grow(); t.focus(); },
  made: async (o, told) => { orders.strip($('order')); await refresh(); if (told) return say(L`سُجّل الطلب رقم ${o.number}، ووصل الزبون خبره`); say(L`سُجّل الطلب رقم ${o.number}. الخبر في صندوق الكتابة، أرسله إن أردت.`); orders.write(o.sentence || ''); } });
async function showOrders() {
  const c = current; const mine = c?.kind === 'customer' && !c.store && !me.suspended; $('orderBtn').classList.toggle('hidden', !mine || !me.newOrders); $('ordersBtn').classList.add('hidden'); if (!mine) return;
  const h = await orders.load({ path: `conversations/${c.id}`, name: titleOf(c), phones: () => [...numbers].reverse() }).catch(() => null); if (!h || current?.id !== c.id) return;
  $('ordersBtn').classList.toggle('hidden', !h.orders.length); $('ordersBtn').textContent = L`طلباته ${h.counts.all}`; orders.strip($('order'));
}
$('orderBtn').onclick = () => attempt(orders.form)(); $('ordersBtn').onclick = () => orders.all();
$('back').onclick = () => { $('app').classList.remove('open'); current = null; };
function tools() {
  const own = !current.store; const customer = current.kind === 'customer';
  $('tools').classList.toggle('hidden', current.kind === 'team' || me.role === 'viewer' || (customer && !own));
  $('assign').classList.toggle('hidden', !own || !customer);
  $('assign').replaceChildren(el('option', { value: '', textContent: L`بلا مسؤول` }), ...members.map((m) => el('option', { value: m.id, textContent: m.name, selected: m.id === current.assignedTo })));
  $('rating')?.remove(); if (current.rating) $('tools').append(el('span', { id: 'rating', className: 'tag good', textContent: [L`قيّم الزبون: ${current.rating.score} من 5`, current.rating.comment].filter(Boolean).join(' · ') }));
  $('closeBtn').textContent = current.status === 'closed' ? L`أعد فتحها` : L`أغلق المحادثة`;
  $('escalateBtn').classList.toggle('hidden', !own || !customer || me.side !== 'member' || (current.escalated && !['owner', 'admin'].includes(me.role)));
  $('blockBtn').classList.toggle('hidden', me.suspended || !own || !customer || me.side !== 'member' || current.blocked);
  helperNote();
  $('complainBtn').classList.toggle('hidden', me.suspended || !own || !customer);
  $('escalateBtn').textContent = current.escalated ? L`ألغِ التصعيد` : L`صعّدها`;
}
// What the assistant left for a person: why it handed over, or that it is still the one answering.
const WANTED = { human: L`طلب الزبون أن يكلمه شخص.`, cancel: L`يريد الزبون إلغاء طلب. لم يُلغَ شيء بعد.`, problem: L`عند الزبون مشكلة.`, cancelOne: (n) => L`يريد الزبون إلغاء الطلب ${n}. لم يُلغَ بعد.`, problemOne: (n) => L`عند الزبون مشكلة في الطلب ${n}.`, picture: L`أرسل الزبون صورة.`, delivery: L`سأل عن التوصيل، ولم تكتبوا جوابه للمساعد.`, unclear: L`لم يفهم المساعد سؤاله.` };
function helperNote() {
  if (current.blocked) { $('helper').classList.remove('hidden'); $('helper').replaceChildren(icon('block'), el('div', {}, L`هذا الزبون محظور، ولا يستطيع أن يكتب لكم.`, ['owner', 'admin'].includes(me.role) && !current.store && el('div', { className: 'chips' }, button(L`ارفع الحظر`, unblockCurrent, 'quiet')))); return; }
  const h = current.handedOver; const now = current.assistant === 'on' && current.status !== 'closed'; $('helper').classList.toggle('hidden', !h && !now); if (!h && !now) return;
  $('helper').replaceChildren(icon('helper'), el('div', { textContent: now ? L`المساعد يجيب الزبون الآن. إن كتبتَ له توقف المساعد.` : h.order ? WANTED[`${h.want}One`](h.order) : WANTED[h.want] }));
}
const change = async (body) => { try { await api(`api/conversations/${current.id}`, { method: 'PATCH', body }); await loadList(); } catch (e) { explain(e); tools(); } };
$('assign').onchange = () => change({ assignedTo: $('assign').value || null });
$('closeBtn').onclick = () => change({ status: current.status === 'closed' ? 'open' : 'closed' });
$('escalateBtn').onclick = async () => { if (current.escalated || await sure(L`سيقرأ فريق المنصة هذه المحادثة كلها ما عدا ملاحظاتكم الداخلية. هل تصعّدها؟`, L`صعّدها`)) change({ escalated: !current.escalated }); };

async function loadMessages() {
  const id = current.id; const { messages, alsoHere, readSeq, question } = await api(`api/conversations/${id}/messages?limit=100${lastSeq ? `&after=${lastSeq}` : ''}`);
  if (current?.id !== id) return;
  $('here').classList.toggle('hidden', !alsoHere.length); $('here').replaceChildren(icon('person'), el('div', { textContent: L`${alsoHere.join(L` و`)} ${alsoHere.length > 1 ? L`يفتحون` : L`يفتح`} هذه المحادثة الآن` })); about(question);
  const fresh = messages.filter((m) => m.sequenceNumber > lastSeq); if (!fresh.length) return seen(readSeq);
  const first = !lastSeq; lastSeq = fresh.at(-1).sequenceNumber;
  if (!first && fresh.some((m) => m.extra?.order)) showOrders();
  for (const m of fresh) {
    if (m.senderSide === 'customer') for (const n of findPhones(m.body)) { numbers.delete(n); numbers.add(n); }
    const day = dayName(m.createdAt); if (day !== lastDay) { lastDay = day; $('msgs').append(el('span', { className: 'date', textContent: day })); }
    const by = [m.note && L`ملاحظة داخلية`, m.senderSide === 'system' ? (m.extra?.order ? L`رسالة تلقائية` : L`رد تلقائي`) : m.mine ? null : m.senderName].filter(Boolean).join(' · ');
    const ours = !m.mine && current.kind !== 'team' && (current.kind === 'customer' ? m.senderSide !== 'customer' : m.senderSide === me.side);
    const bubble = el('div', { className: `msg${m.mine ? ' mine' : ours ? ' ours' : ''}${m.note ? ' note' : ''}` }, by && el('small', { textContent: by }), m.picture && photo(m.picture), m.body, m.removed && el('span', { className: 'gone', textContent: L`حُذفت هذه الرسالة بعد مراجعة المنصة.` }), (m.extra?.cards || m.extra?.choices) && el('small', { textContent: [...(m.extra.cards || []).map((x) => [L`طلب ${x.number}`, x.status].filter(Boolean).join(L`، `)), ...(m.extra.choices || []).map((x) => x.label)].join(' · ') }), me.side === 'member' && me.role !== 'viewer' && m.senderSide === 'customer' && !m.reported && !m.removed ? el('div', { className: 'end' }, el('small', { textContent: clock(m.createdAt) }), reportButton(m)) : el('small', { textContent: [clock(m.createdAt), m.reported && !m.removed && L`أُبلغ عنها`].filter(Boolean).join(' · ') })); $('msgs').append(bubble); if (m.mine && !m.note) mineSeen.push([m.sequenceNumber, bubble.lastChild, clock(m.createdAt)]);
  }
  seen(readSeq);
  $('msgs').scrollTop = $('msgs').scrollHeight;
  if (!document.hidden) await api(`api/conversations/${id}/read`, { method: 'POST', body: { seq: lastSeq } });
}
// One message a customer wrote, reported to the platform, which then sees this message alone.
const REASONS = { abuse: L`إساءة أو تهديد`, fraud: L`احتيال`, spam: L`إعلان مزعج`, privacy: L`معلومات خاصة`, other: L`سبب آخر` };
function reportButton(m) { return Object.assign(button('', () => reportOne(m), 'dots', icon('more')), { ariaLabel: L`أبلغ عن هذه الرسالة` }); }
function reportOne(m) {
  const { id } = current; let reason = null; const note = el('textarea', { rows: 3, maxLength: 500, ariaLabel: L`ملاحظة`, placeholder: L`تريد أن تضيف شيئاً؟ (اختياري)` });
  const chips = el('div', { className: 'chips' }, ...Object.entries(REASONS).map(([k, label]) => { const b = button(label, () => { reason = k; for (const x of chips.children) x.setAttribute('aria-pressed', x === b); }, 'chip'); b.setAttribute('aria-pressed', false); return b; }));
  $('dialogForm').replaceChildren(bar(L`أبلغ عن الرسالة`), card(null, el('p', { className: 'said', textContent: m.body || L`صورة` }), hint(L`يرى فريق المنصة هذه الرسالة وحدها، ثم يحذفها أو يتركها.`)), card(L`ما السبب؟`, chips, note),
    button(L`أرسل البلاغ`, attempt(async () => { if (!reason) return say(L`اختر السبب أولاً.`); await api(`api/messages/${m.id}/report`, { method: 'POST', body: { reason, note: note.value } }); $('dialog').close(); say(L`وصل البلاغ إلى المنصة`); if (current?.id === id) await open(current); })));
  $('dialog').onclose = null; $('dialog').showModal(); document.activeElement?.blur();
}
$('blockBtn').onclick = () => {
  const { id } = current; const reason = el('input', { maxLength: 300, ariaLabel: L`السبب` });
  $('dialogForm').replaceChildren(bar(L`احظر الزبون`), card(null, el('p', { textContent: L`لن يستطيع هذا الزبون أن يكتب لمتجركم، ويبقى قادراً على قراءة ما سبق.` }), el('label', {}, L`السبب، ويراه فريقك فقط (اختياري)`, reason)),
    button(L`احظره`, attempt(async () => { await api(`api/conversations/${id}/block`, { method: 'POST', body: { reason: reason.value } }); $('dialog').close(); await loadList(); say(L`حُظر الزبون`); }), 'danger'));
  $('dialog').onclose = null; $('dialog').showModal(); document.activeElement?.blur();
};
// Under the last message the other end has read, and only there.
let mineSeen = [];
function seen(readSeq) { const at = mineSeen.findLast(([n]) => n <= readSeq); for (const x of mineSeen) x[1].textContent = x === at ? L`${x[2]} · قُرئت` : x[2]; }
// A merchant's talk with the platform, once closed: how was it?
let asked = '';
function about(q) {
  const key = q ? `${current.id}:${q.name}` : ''; if (key === asked) return; asked = key; $('question').classList.toggle('hidden', !q); if (!q) return; const { id } = current;
  $('question').replaceChildren(el('b', { textContent: L`كيف كانت خدمة فريق ${q.name}؟` }), ...askStars(async (body) => { try { await api(`api/conversations/${id}/rating`, { method: 'POST', body: { about: q.about, ...body } }); say(L`وصل تقييمك، شكراً لك`); await loadMessages(); } catch (e) { explain(e); } }), el('p', { className: 'hint', textContent: L`يقرأ تقييمك مدير ${q.name}.` }));
}
$('rateBtn').onclick = async () => {
  const { id } = current;
  try { const r = await api(`api/conversations/${id}/rating-link`, { method: 'POST' }); if (current?.id !== id) return; if (r.rated) return say(L`قُيّم هذا الطلب من قبل.`); const t = $('text'); if (note) { note = false; showNote(); } t.value = [t.value.trim(), L`قيّم خدمتنا من هنا: ${r.url}`].filter(Boolean).join('\n'); grow(); t.focus(); } catch (e) { explain(e); }
};
$('complainBtn').onclick = () => {
  const { id } = current; const title = el('input', { maxLength: 200, ariaLabel: L`العنوان` }); const details = el('textarea', { className: 'write', maxLength: 2000, ariaLabel: L`التفاصيل` });
  $('dialogForm').replaceChildren(bar(L`شكوى جديدة`), card(null, hint(L`تبقى حتى يعرف الزبون نتيجتها، ولها رقم ومسؤول وموعد.`), el('label', {}, L`ما المشكلة؟`, title), el('label', {}, L`التفاصيل (اختياري)`, details)),
    button(L`افتح الشكوى`, attempt(async () => { const r = await api('api/tickets', { method: 'POST', body: { title: title.value, details: details.value, priority: 'high', conversationIds: [id] } }); location.href = new URL(`complaints#ticket=${r.ticketId}`, base).href; })));
  $('dialog').onclose = null; $('dialog').showModal(); document.activeElement?.blur();
};
function showNote() { $('noteBtn').setAttribute('aria-pressed', note); $('text').placeholder = note ? L`ملاحظة يراها فريقك فقط` : L`اكتب رسالتك`; }
$('noteBtn').onclick = () => { note = !note; showNote(); $('text').focus(); };
$('text').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(min-width:900px)').matches) { e.preventDefault(); $('form').requestSubmit(); } };
let pending = null; // keeps the key of a try that failed, so sending it again cannot create it twice
$('form').onsubmit = async (e) => {
  e.preventDefault(); const body = $('text').value.trim(); if ((!body && !picture) || $('form').busy) return;
  if (!note && LEFT.test(body)) { say(L`أكمل الفراغ الباقي بين القوسين {{ }} أولاً.`); return; }
  const same = pending && pending.body === body && pending.picture === picture && pending.id === current.id && pending.note === note; if (!same) pending = { body, picture, id: current.id, note, key: crypto.randomUUID() };
  $('form').busy = true;
  const p = pending;
  try {
    if (p.picture && !p.pictureId) p.pictureId = (await api(`api/conversations/${p.id}/pictures${p.note ? '?note=1' : ''}`, { method: 'POST', body: p.picture })).pictureId;
    await api('api/messages', { method: 'POST', key: p.key, body: { conversationId: p.id, body, pictureId: p.pictureId, note: p.note } });
    pending = null; if (current?.id === p.id) { $('text').value = ''; dropPicture(); showReplies(false); } await refresh();
  } catch (err) { explain(err); } finally { $('form').busy = false; }
};

// Pictures. They need the token, so each is fetched and shown from this tab's memory, once it is near the screen.
let shown = []; const forget = () => { near.disconnect(); for (const u of shown) URL.revokeObjectURL(u); shown = []; };
const near = new IntersectionObserver((entries) => { for (const e of entries) if (e.isIntersecting) { near.unobserve(e.target); e.target.load(); } }, { rootMargin: '600px' });
function photo({ id, width, height }) {
  const img = el('img', { alt: L`صورة` }); const b = el('button', { className: 'photo', type: 'button', ariaLabel: L`كبّر الصورة` }, img);
  b.style.aspectRatio = `${width} / ${Math.min(height, width * 1.4)}`;
  b.load = async () => {
    try { const res = await fetch(new URL(`api/pictures/${id}`, base), { headers: bearer() }); if (!res.ok) throw new Error(); img.src = URL.createObjectURL(await res.blob()); shown.push(img.src); b.classList.remove('lost'); b.replaceChildren(img); b.onclick = () => { $('viewer').firstChild.src = img.src; $('viewer').showModal(); }; }
    catch { b.classList.add('lost'); b.textContent = L`لم تُفتح الصورة. اضغط لتحاول.`; b.onclick = b.load; }
  };
  near.observe(b); return b;
}
$('viewer').onclick = () => $('viewer').close();
$('pictureBtn').onclick = () => $('file').click();
$('file').onchange = async () => {
  const [file] = $('file').files; $('file').value = ''; if (!file) return; const id = current?.id;
  try { const blob = await toJpeg(file); if (current?.id !== id) return; dropPicture(); picture = blob; $('attachedImg').src = URL.createObjectURL(blob); $('attached').classList.remove('hidden'); }
  catch (e) { say(errors[e.message] || L`لا يستطيع هذا الجهاز فتح هذه الصورة. جرّب صورة أخرى.`); }
};
function dropPicture() { picture = null; if ($('attachedImg').src) URL.revokeObjectURL($('attachedImg').src); $('attachedImg').removeAttribute('src'); $('attached').classList.add('hidden'); }
$('dropPicture').onclick = dropPicture;

// Ready replies: a tap writes one in the box, and nothing is sent until the person sends it.
const LEFT = /\{\{\s*[^{}]*?\s*\}\}/;
function showReplies(on) { $('replies').classList.toggle('hidden', !on); $('readyBtn').setAttribute('aria-expanded', on); $('readyBtn').setAttribute('aria-pressed', on); }
$('readyBtn').onclick = async () => {
  if (!$('replies').classList.contains('hidden')) return showReplies(false);
  const { id } = current;
  try {
    const { readyTexts } = await api(`api/conversations/${id}/replies`); if (current?.id !== id) return;
    $('replies').replaceChildren(...readyTexts.map((r) => button(r.title, () => { const t = $('text'); t.value = [t.value.trim(), r.text].filter(Boolean).join('\n'); grow(); showReplies(false); t.focus(); }, 'chip')));
    showReplies(true);
  } catch (e) { explain(e); }
};
const grow = () => { const t = $('text'); t.style.height = '48px'; t.style.height = `${Math.min(t.scrollHeight + 2, 160)}px`; };
$('text').addEventListener('input', grow); $('form').addEventListener('submit', () => setTimeout(() => { if (!$('text').value) grow(); }, 800));

// Notifications on this phone or computer.
const canNotify = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const onApple = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const keyBytes = (s) => Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
const device = async () => (canNotify() ? (await navigator.serviceWorker.getRegistration(base))?.pushManager.getSubscription() : null);
const tellServer = (sub, hello) => { const { endpoint, keys } = sub.toJSON(); return api('api/devices', { method: 'POST', body: { endpoint, keys, hello } }); };
async function turnOn() {
  if ((await Notification.requestPermission()) !== 'granted') return;
  await navigator.serviceWorker.register(new URL('sw.js', base), { scope: new URL('.', base).pathname }); const reg = await navigator.serviceWorker.ready;
  const old = await reg.pushManager.getSubscription(); if (old) await old.unsubscribe(); // it may carry an older key of the service
  await tellServer(await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(me.pushKey) }), true);
}
async function turnOff() { const sub = await device(); if (!sub) return; await api('api/devices/remove', { method: 'POST', body: { endpoint: sub.endpoint } }); await sub.unsubscribe(); }
// The device belongs to whoever is signed in now, so the previous person stops hearing on it.
async function keepNotifications() { try { const sub = me.pushKey && await device(); if (sub && Notification.permission === 'granted') await tellServer(sub, false); } catch { /* tried again next time */ } }
if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.page) location.href = new URL(e.data.page, base).href; else if (e.data?.conversation) { sessionStorage.setItem('openNext', e.data.conversation); openNext(); } });
async function openNext() {
  const id = sessionStorage.getItem('openNext'); if (!id || !me) return; sessionStorage.removeItem('openNext');
  try { const [c] = (await api(`api/conversations?id=${encodeURIComponent(id)}`)).conversations; if (!c) return; if ($(`tab-${c.kind}`)) pick(c.kind); await open(c); } catch { /* the inbox stays open */ }
}

// Settings: this device for everyone, hours and ready replies for managers.
const DAYS = [L`الأحد`, L`الاثنين`, L`الثلاثاء`, L`الأربعاء`, L`الخميس`, L`الجمعة`, L`السبت`];
const attempt = (fn) => async () => { try { await fn(); } catch (e) { explain(e); } };
const bar = (title, back) => el('div', { className: 'bar' }, el('h1', { textContent: title }), Object.assign(button('', back || (() => $('dialog').close()), 'round', icon(back ? 'back' : 'close')), { ariaLabel: back ? L`رجوع` : L`إغلاق` }));
const card = (title, ...parts) => el('section', { className: 'card' }, title && el('h2', { textContent: title }), ...parts);
const hint = (textContent) => el('p', { className: 'hint', textContent });
async function showSettings() {
  const parts = [bar(L`الإعدادات`)]; const manager = ['owner', 'admin'].includes(me.role) && !me.suspended;
  const sub = me.pushKey ? await device().catch(() => null) : null; const bells = L`الإشعارات على هذا الجهاز`;
  if (!me.pushKey) parts.push(card(bells, hint(L`الإشعارات غير مشغّلة في هذه المنصة بعد.`)));
  else if (!canNotify()) parts.push(card(bells, hint(onApple ? L`على آيفون: اضغط زر المشاركة، ثم «إضافة إلى الشاشة الرئيسية»، وافتح الرسائل من أيقونتها.` : L`هذا المتصفح لا يدعم الإشعارات.`)));
  else if (Notification.permission === 'denied') parts.push(card(bells, hint(L`الإشعارات ممنوعة لهذه الصفحة. اسمح بها من إعدادات المتصفح.`)));
  else if (sub) parts.push(card(bells, hint(L`تصلك إشارة عند كل رسالة جديدة، بلا نصها.`), button(L`أوقفها على هذا الجهاز`, attempt(async () => { await turnOff(); await showSettings(); }), 'quiet')));
  else parts.push(card(bells, hint(L`تصلك إشارة عند كل رسالة جديدة والصفحة مغلقة. لا يظهر نص الرسالة.`), button(L`شغّل الإشعارات`, attempt(async () => { await turnOn(); await showSettings(); }))));
  parts.push(languageCard((language) => api('api/me', { method: 'PATCH', body: { language } })));
  if (me.mail) { const m = switchBox(me.mail.on, L`البريد`); m.onchange = attempt(async () => { await api('api/me', { method: 'PATCH', body: { mail: m.checked } }); me.mail.on = m.checked; say(L`حُفظ`); }); parts.push(card(L`البريد`, el('div', { className: 'row' }, el('div', { className: 'grow' }, L`بريد عن رسالة لم أقرأها`), m), hint(L`يصلك بعد نصف ساعة، وفيه اسم المرسل دون نص الرسالة.`))); }
  if (manager) {
    const [{ hours, defaultAwayText }, { readyTexts, variables }] = [await api('api/hours'), await api('api/ready-texts')];
    if (me.side === 'member') {
      const box = switchBox(Boolean(hours), L`للمتجر ساعات دوام`);
      const rows = DAYS.map((name, i) => {
        const d = hours ? hours.days[i] : ['09:00', '22:00']; const on = switchBox(Boolean(d), name); const [a, b] = [0, 1].map((k) => el('input', { type: 'time', value: d?.[k] || ['09:00', '22:00'][k], ariaLabel: L`${name}، ${k ? L`إلى` : L`من`}` }));
        const row = el('div', { className: `day${d ? '' : ' off'}` }, el('b', { textContent: name }), on, a, b); on.onchange = () => row.classList.toggle('off', !on.checked); return { row, read: () => (on.checked ? [a.value, b.value] : null) };
      });
      const away = el('textarea', { maxLength: 500, rows: 3, value: hours?.awayText || '', placeholder: defaultAwayText, ariaLabel: L`الرد خارج الدوام` });
      const more = el('div', { className: hours ? 'go' : 'go hidden' }, el('div', { className: 'lines' }, ...rows.map((r) => r.row)), hint(L`رد واحد يصل الزبون خارج الدوام`), away); box.onchange = () => more.classList.toggle('hidden', !box.checked);
      parts.push(card(L`ساعات الدوام`, el('div', { className: 'row' }, el('span', { className: 'grow', textContent: L`للمتجر ساعات دوام` }), box), more, button(L`احفظ الدوام`, attempt(async () => {
        await api('api/hours', { method: 'PUT', body: { hours: box.checked ? { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, days: rows.map((r) => r.read()), awayText: away.value } : null } }); say(L`حُفظ`);
      }), 'quiet')));
    }
    if (me.side === 'member') parts.push(await helperCard(), await orderNewsCard());
    parts.push(card(L`الردود الجاهزة`, el('div', { className: 'lines' }, ...readyTexts.map((r) => el('div', { className: 'line' }, el('div', {}, el('b', { textContent: r.title })), button(L`عدّله`, () => editReply(r, variables), 'link')))), button(L`رد جديد`, () => editReply(null, variables), 'quiet')));
  }
  if (me.side === 'member' && !me.suspended) { const { blocked } = await api('api/blocked'); if (blocked.length) parts.push(card(L`الزبائن المحظورون`, el('div', { className: 'lines' }, ...blocked.map((b) => el('div', { className: 'line' }, el('div', {}, el('b', { textContent: b.customerName || L`زبون` }), el('div', { className: 'sub', textContent: [b.reason, L`حظره ${b.by}`, dayName(b.at)].filter(Boolean).join(' · ') })),
    manager && button(L`ارفع الحظر`, attempt(async () => { await api('api/blocked/remove', { method: 'POST', body: { customerRef: b.customerRef } }); await showSettings(); }), 'link')))))); }
  $('dialogForm').replaceChildren(...parts); $('dialog').onclose = null; if (!$('dialog').open) $('dialog').showModal(); document.activeElement?.blur();
}
const unblockCurrent = async () => { try { await api('api/blocked/remove', { method: 'POST', body: { conversationId: current.id } }); await loadList(); say(L`رُفع الحظر`); } catch (e) { explain(e); } };
// Which changes of an order are written to the customer's chat by themselves.
async function orderNewsCard() {
  const { states } = await api('api/order-messages');
  return card(L`رسائل حالة الطلب`, hint(L`تُكتب وحدها في محادثة الزبون حين تتغير حالة طلبه.`), el('div', { className: 'lines' }, ...states.map((x) => {
    const box = switchBox(x.on, STATES[x.state]); box.onchange = attempt(async () => { try { await api('api/order-messages', { method: 'PUT', body: { [x.state]: box.checked } }); say(L`حُفظ`); } catch (e) { box.checked = !box.checked; throw e; } });
    return el('div', { className: 'line' }, el('div', {}, el('b', { textContent: STATES[x.state] }), el('div', { className: 'sub', textContent: x.text.replace('\n', ' ') })), box); })));
}
// The assistant before a person: its switch, what it says about delivery, and the answers it knows.
async function helperCard() {
  const [{ on, deliveryText }, { articles }] = [await api('api/assistant'), await api('api/knowledge')]; const box = switchBox(on, L`المساعد الآلي`);
  const text = el('textarea', { maxLength: 1000, rows: 3, value: deliveryText || '', ariaLabel: L`جواب التوصيل`, placeholder: L`مثال: التوصيل إلى كل المدن خلال يومين، وأجرته ثابتة.` });
  const more = el('div', { className: on ? 'go' : 'go hidden' }, el('label', {}, L`ماذا يقول عن التوصيل؟`, text), hint(L`إن تركته فارغاً، حوّل السؤال إلى شخص.`), button(L`احفظ`, attempt(async () => { await api('api/assistant', { method: 'PUT', body: { deliveryText: text.value } }); say(L`حُفظ`); }), 'quiet'),
    el('h2', { textContent: L`أجوبة يعرفها` }), hint(L`سؤال يتكرر وجوابه، مثل الاستبدال أو طرق الدفع. يجده المساعد من كلمات السؤال.`), articles.length > 0 && el('div', { className: 'lines' }, ...articles.map((a) => el('div', { className: 'line' }, el('div', {}, el('b', { textContent: a.title }), a.status !== 'published' && el('div', { className: 'sub', textContent: L`لا يستعمله المساعد الآن` })), button(L`عدّله`, () => editAnswer(a), 'link')))),
    button(L`جواب جديد`, () => editAnswer(null), 'quiet'));
  box.onchange = attempt(async () => { await api('api/assistant', { method: 'PUT', body: { on: box.checked } }); more.classList.toggle('hidden', !box.checked); say(box.checked ? L`المساعد يجيب الآن` : L`توقف المساعد`); });
  return card(L`المساعد الآلي`, el('div', { className: 'row' }, el('div', { className: 'grow' }, L`يجيب الزبون قبل الموظف`), box), hint(L`يعرض للزبون طلباته وأجوبتكم، ويحوّله إلى شخص متى طلب أو لم يفهم سؤاله.`), more);
}
function editAnswer(a) {
  const title = el('input', { maxLength: 200, value: a?.title || '', ariaLabel: L`السؤال`, placeholder: L`مثال: كيف أستبدل القطعة؟` }); const body = el('textarea', { maxLength: 2000, className: 'write', value: a?.body || '', ariaLabel: L`الجواب` });
  const publish = (id, status) => api(`api/knowledge/${id}`, { method: 'PATCH', body: { status } }); const live = !a || a.status === 'published';
  $('dialogForm').replaceChildren(bar(a ? L`عدّل الجواب` : L`جواب جديد`, attempt(showSettings)), card(null, el('label', {}, L`السؤال`, title), el('label', {}, L`الجواب`, body)),
    button(L`احفظ`, attempt(async () => { const { articleId } = await api(a ? `api/knowledge/${a.id}` : 'api/knowledge', { method: a ? 'PUT' : 'POST', body: { title: title.value, body: body.value } }); await publish(articleId, 'published'); await showSettings(); say(L`حُفظ`); })),
    ...(a && live ? [button(L`أوقف استعماله`, attempt(async () => { await publish(a.id, 'archived'); await showSettings(); }), 'quiet')] : []));
}
function editReply(r, variables) {
  const title = el('input', { maxLength: 100, value: r?.title || '', ariaLabel: L`العنوان` }); const body = el('textarea', { maxLength: 1000, className: 'write', value: r?.body || '', ariaLabel: L`النص` });
  const save = attempt(async () => { await api(r ? `api/ready-texts/${r.key || r.id}` : 'api/ready-texts', { method: r ? 'PUT' : 'POST', body: { title: title.value, body: body.value } }); await showSettings(); say(L`حُفظ`); });
  const remove = attempt(async () => { await api(`api/ready-texts/${r.id}`, { method: 'DELETE' }); await showSettings(); });
  $('dialogForm').replaceChildren(bar(r ? L`عدّل الرد` : L`رد جديد`, attempt(showSettings)), card(null, el('label', {}, L`العنوان`, title), el('label', {}, L`النص`, body),
    hint(L`اضغط كلمة لتضيفها. تمتلئ وحدها من المحادثة.`), el('div', { className: 'chips' }, ...variables.map((v) => button(v.replaceAll('_', ' '), () => { body.setRangeText(`{{${v}}}`, body.selectionStart, body.selectionEnd, 'end'); body.focus(); }, 'chip')))),
  button(L`احفظ`, save), r?.changed && button(r.builtIn ? L`ارجع إلى النص الأصلي` : L`احذف الرد`, remove, 'quiet'));
}

$('newBtn').onclick = async () => {
  const fields = []; let read; const title = el('input', { maxLength: 200, ariaLabel: L`العنوان` });
  if (kind === 'team') {
    const people = members.filter((m) => m.id !== me.userId).map((m) => { const i = switchBox(false, m.name); i.value = m.id; fields.push(el('label', { className: 'line' }, icon('person'), el('div', { textContent: m.name }), i)); return i; });
    fields.splice(0, fields.length, el('div', { className: 'lines' }, ...fields), el('label', {}, L`اسم الغرفة، واتركه فارغاً لمحادثة مباشرة`, title));
    read = () => ({ kind: 'team', title: title.value, participantIds: people.filter((b) => b.checked).map((b) => b.value) });
  } else if (kind === 'support') {
    const topic = el('select', {}, ...Object.entries(topics).filter(([k]) => k !== 'account' || me.role === 'owner' || (me.side === 'platform' && me.role === 'admin')).map(([value, textContent]) => el('option', { value, textContent })));
    let store;
    if (me.side === 'platform') { const { tenants } = await api('api/admin/tenants').catch(() => ({ tenants: [] })); store = el('select', {}, ...tenants.filter((t) => t.type === 'store').map((t) => el('option', { value: t.id, textContent: t.name }))); fields.push(el('label', {}, L`المتجر`, store)); }
    fields.push(el('label', {}, L`الموضوع`, topic), el('label', {}, L`العنوان`, title));
    read = () => ({ kind: 'support', topic: topic.value, title: title.value, tenantId: store?.value });
  } else fields.push(notice('info', L`محادثة الزبون تبدأ من صفحة المتجر أو من الطلب.`));
  $('dialogForm').replaceChildren(bar(L`محادثة جديدة`), card(null, ...fields), ...(read ? [el('button', { value: 'ok', textContent: L`ابدأ` })] : []));
  $('dialog').returnValue = ''; $('dialog').showModal(); document.activeElement?.blur();
  $('dialog').onclose = async () => { if ($('dialog').returnValue !== 'ok') return; try { const { conversationId } = await api('api/conversations', { method: 'POST', body: read() }); await loadList(); const all = (await api(`api/conversations?kind=${kind}&limit=50`)).conversations; open(all.find((c) => c.id === conversationId)); } catch (e) { explain(e); } };
};
if (sessionStorage.getItem('staffToken')) begin().catch(() => signIn()); else signIn();
