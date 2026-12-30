// Customer service over both sections: ratings, complaints and the numbers. One page, three addresses.
import { L, follow, $, el, icon, button, notice, moment, dayName, say, sure, paintBar, rail, reviews, stars, counted, lasted } from './ui.js';
const fragment = new URLSearchParams(location.hash.slice(1));
if (fragment.get('token')) sessionStorage.setItem('staffToken', fragment.get('token'));
let openTicket = fragment.get('ticket'); if (location.hash) history.replaceState(null, '', location.pathname);
const base = new URL('.', location.href).href; const here = location.pathname.split('/').at(-1);
let me, members = [], timer;
async function api(path, { method = 'GET', body, key } = {}) {
  const res = await fetch(new URL(`api/${path}`, base), { method, body: body && JSON.stringify(body), headers: { 'content-type': 'application/json', authorization: `Bearer ${sessionStorage.getItem('staffToken') || ''}`, ...(key && { 'idempotency-key': key }) } });
  const data = await res.json().catch(() => ({})); if (!res.ok) throw Object.assign(new Error(data.error || 'FAILED'), { status: res.status }); return data;
}
const words = { ALREADY_DECIDED: L`راجع زميلك هذا البلاغ قبلك.`, NO_STORES: L`لا متاجر في هذه الفئة.`, FORBIDDEN: L`هذه الخطوة ليست ضمن صلاحيتك.`, VIEWER_CANNOT_WRITE: L`صلاحيتك للمشاهدة فقط.`, RESULT_NEEDED: L`اكتب النتيجة التي ستقولها للزبون أولاً.`, EMPTY_BODY: L`اكتب النص أولاً.`, EMPTY_TITLE: L`اكتب عنوان الشكوى.`, ALREADY_ANSWERED: L`رد زميلك على هذا التقييم قبلك.`, RATING_LINKS_OFF: L`روابط التقييم غير مشغّلة في هذه المنصة بعد.`, INVALID_DATE: L`اختر موعداً صحيحاً.` };
const explain = (e) => say(words[e.message] || L`تعذر إكمال الخطوة. حاول مرة ثانية.`);
const run = (fn) => async (...a) => { try { await fn(...a); } catch (e) { explain(e); } };
const canWrite = () => me.role !== 'viewer'; const manager = () => ['owner', 'admin'].includes(me.role); const platform = () => me.side === 'platform';
const card = (title, ...parts) => el('section', { className: 'card' }, title && el('h2', { textContent: title }), ...parts);
const hint = (textContent) => el('p', { className: 'hint', textContent });
const empty = (textContent) => el('div', { className: 'empty', textContent });
const chips = (list, on, pick) => el('div', { className: 'chips' }, ...list.map(([id, label]) => { const b = button(label, () => pick(id), 'chip'); b.setAttribute('aria-pressed', id === on); return b; }));
function dialog(title, back, ...content) {
  $('dialogBody').replaceChildren(el('div', { className: 'bar' }, el('h1', { textContent: title }), Object.assign(button('', back || (() => $('dialog').close()), 'round', icon(back ? 'back' : 'close')), { ariaLabel: back ? L`رجوع` : L`إغلاق` })), ...content.filter(Boolean));
  if (!$('dialog').open) $('dialog').showModal(); document.activeElement?.blur();
}
const copy = async (text) => { try { await navigator.clipboard.writeText(text); say(L`نُسخ الرابط`); } catch { say(L`لم يُنسخ وحده. انسخه بنفسك.`); } };
const toChat = (id, label = L`افتح المحادثة`) => me.sections.internal && id && el('a', { className: 'link', href: `./#conversation=${id}`, textContent: label });
const toCard = (id, text) => (me.sections.externalManual || me.sections.externalAuto) && id && el('a', { className: 'link', href: `./external#contact=${id}`, textContent: text ? L`افتح بطاقته والنص مكتوب` : L`افتح بطاقته`, onclick: () => { if (text) sessionStorage.setItem('textFor', JSON.stringify({ id, text })); } });

const PAGES = { ratings: [L`التقييمات`, showRatings], complaints: [L`الشكاوى`, showComplaints], numbers: [L`الأرقام`, showNumbers], reports: [L`البلاغات`, showReports], announcements: [L`الإعلانات`, showAnnouncements] };
async function begin() {
  me = await api('me'); if (follow(me.language)) return new Promise(() => {}); if (me.suspended) throw Object.assign(new Error(), { status: 403 }); ({ members } = await api('members'));
  const [title] = PAGES[here]; document.title = title; $('title').textContent = title; $('app').classList.remove('hidden'); $('tenant').textContent = me.tenantName; $('meName').textContent = me.name; $('home').href = me.sections.internal ? './' : './external'; rail(me, here); paintBar();
  $('tabs').replaceChildren(...Object.entries(PAGES).filter(([id]) => id !== 'reports' || reviews(me)).map(([id, [label]]) => { const a = el('a', { href: `./${id}`, textContent: label }); if (id === here) a.setAttribute('aria-current', 'page'); return a; })); $('tabs').querySelector('[aria-current]').scrollIntoView({ block: 'nearest', inline: 'center' });
  await PAGES[here][1](); clearInterval(timer); if (here === 'complaints') timer = setInterval(() => { if (!document.hidden && !$('dialog').open && document.activeElement !== $('q')) showComplaints().catch(() => {}); }, 20000);
}

// --- ratings ---
let filter = ''; let place = null; // place: a store the platform is looking at
const EMPTY = { '': L`لا تقييمات بعد. أرسل لزبونك رابط التقييم بعد أن يستلم طلبه.`, weak: L`لا تقييمات ضعيفة. أحسنتم.`, comment: L`لا تعليقات بعد.`, waiting: L`رددتم على كل التعليقات.` };
async function showRatings() {
  if (platform() && !manager()) { $('body').replaceChildren(empty(L`التقييمات لمالك المنصة ومديريها.`)); return; }
  const stores = platform() && place === 'stores'; const top = platform() && chips([['own', L`خدمة فريقنا`], ['stores', L`المتاجر`]], place ? 'stores' : 'own', run(async (id) => { place = id === 'stores' ? 'stores' : null; filter = ''; await showRatings(); }));
  $('addBtn').classList.toggle('hidden', !canWrite() || !me.ratingLinks || Boolean(place)); $('addBtn').ariaLabel = L`رابط تقييم جديد`; $('addBtn').onclick = newLink;
  if (stores) return showStores(top);
  const find = `ratings?${new URLSearchParams({ ...(filter && { filter }), ...(place && { store: place.id }) })}`; const first = await api(find); const list = el('div', { className: 'cards' }); const s = first.summary;
  const add = ({ ratings, nextCursor }) => { list.append(...ratings.map(oneRating)); if (nextCursor) { const more = button(L`أظهر المزيد`, run(async () => { const next = await api(`${find}&cursor=${encodeURIComponent(nextCursor)}`); more.remove(); add(next); }), 'quiet'); list.append(more); } };
  add(first); const most = Math.max(...s.counts, 1);
  $('body').replaceChildren(...[top, place && el('div', { className: 'bar' }, Object.assign(button('', run(async () => { place = 'stores'; await showRatings(); }), 'round', icon('back')), { ariaLabel: L`رجوع إلى المتاجر` }), el('h1', { textContent: place.name })),
    s.count > 0 && el('section', { className: 'card score' }, el('div', {}, el('span', { className: 'big', textContent: s.average }), stars(s.average), hint(L`${counted(s.count, ['تقييم واحد', 'تقييمان', 'تقييمات', 'تقييماً'])} في آخر 12 شهراً`)),
      el('div', { className: 'bars' }, ...[5, 4, 3, 2, 1].map((n) => { const b = el('i'); b.style.width = `${(s.counts[n - 1] / most) * 100}%`; return el('div', {}, el('span', { textContent: n }), el('span', { className: 'track' }, b), el('span', { textContent: s.counts[n - 1] })); }))),
    (s.count > 0 || filter) && chips([['', L`الكل`], ['weak', L`الضعيفة`], ['comment', L`فيها تعليق`], ...(place ? [] : [['waiting', L`تنتظر ردكم`]])], filter, run(async (id) => { filter = id; await showRatings(); })),
    first.ratings.length ? list : empty(place ? L`لا تقييمات هنا بعد.` : EMPTY[filter])].filter(Boolean));
}
const OPEN = { open: L`جديدة`, in_progress: L`قيد العمل`, waiting: L`بانتظار الزبون` }; const STATES = { ...OPEN, resolved: L`حُلّت`, closed: L`أُغلقت` };
function oneRating(r) {
  const who = [r.customerName, r.rater === 'merchant' ? r.store && L`تاجر من ${r.store}` : r.store && L`زبون من ${r.store}`, r.contextRef && L`طلب ${r.contextRef}`, dayName(r.createdAt)].filter(Boolean).join(' · ');
  const acts = [!place && canWrite() && !r.reply && (r.comment || r.score <= 3) && button(L`رد عليه`, () => replyTo(r), 'link'), !place && toChat(r.conversationId), !place && !r.conversationId && toCard(r.contactId), !place && canWrite() && !r.ticket && r.score < 5 && button(L`افتح شكوى`, run(async () => { const t = await api('tickets', { method: 'POST', body: { title: L`تقييم ${r.score} من 5`, details: r.comment, ratingId: r.id } }); location.href = `./complaints#ticket=${t.ticketId}`; }), 'link')].filter(Boolean);
  return card(null, el('div', { className: 'row' }, stars(r.score), el('span', { className: 'grow' }), r.ticket && el('a', { className: `tag ${OPEN[r.ticket.status] ? 'warn' : 'good'}`, href: `./complaints#ticket=${r.ticket.id}`, textContent: L`شكوى ${r.ticket.number}، ${STATES[r.ticket.status]}` })),
    r.comment && el('p', { className: 'said', textContent: r.comment }), el('div', { className: 'sub', textContent: who }), r.reply && el('div', { className: 'notice' }, icon('reply'), el('div', {}, r.reply, el('div', { className: 'sub', textContent: r.repliedBy ? L`رد ${r.repliedBy}` : L`رد المتجر` }))), acts.length > 0 && el('div', { className: 'acts' }, ...acts));
}
function replyTo(r) {
  const text = el('textarea', { className: 'write', maxLength: 500, ariaLabel: L`الرد`, placeholder: r.score <= 2 ? L`اعتذر بجملة، وقل ماذا ستفعل` : L`اشكره بجملة` }); const chat = r.conversationId && me.sections.internal;
  dialog(L`الرد على التقييم`, null, card(null, stars(r.score), r.comment && el('p', { className: 'said', textContent: r.comment }), text, hint(chat ? L`يصله الرد في محادثته، ويبقى الرد كما ترسله.` : L`يراه حين يفتح رابط تقييمه من جديد. لا تكتب فيه شيئاً خاصاً به.`)),
    button(L`أرسل الرد`, run(async () => { await api(`ratings/${r.id}/reply`, { method: 'POST', body: { text: text.value } }); $('dialog').close(); await showRatings(); say(L`أُرسل الرد`); })));
}
function newLink() {
  const name = el('input', { maxLength: 200, ariaLabel: L`اسم الزبون` }); const order = el('input', { maxLength: 200, dir: 'ltr', ariaLabel: L`رقم الطلب` });
  dialog(L`رابط تقييم جديد`, null, card(null, hint(L`رابط لزبون واحد، يفتحه بلا حساب ويقيّم مرة واحدة خلال 30 يوماً.`), el('label', {}, L`اسم الزبون، وتراه أنت فقط (اختياري)`, name), !platform() && el('label', {}, L`رقم الطلب، وتراه أنت فقط (اختياري)`, order)),
    button(L`اصنع الرابط`, run(async () => { const r = await api('rating-links', { method: 'POST', body: { customerName: name.value, contextRef: order.value } }); await copy(r.url); const show = el('input', { value: r.url, readOnly: true, dir: 'ltr', ariaLabel: L`الرابط` }); dialog(L`الرابط جاهز`, null, card(null, show, hint(L`أرسله لزبونك بالطريقة التي تناسبك.`)), button(L`انسخ الرابط`, () => copy(r.url))); })));
}
async function showStores(top) {
  const { stores } = await api('ratings/stores');
  $('body').replaceChildren(top, stores.length ? el('div', { className: 'rows' }, ...stores.map((t) => button('', run(async () => { place = t; await showRatings(); }), 'item', icon('store'), el('div', {}, el('div', { className: 'row' }, el('b', { textContent: t.name }), t.weak > 0 && el('span', { className: 'tag bad', textContent: L`${counted(t.weak, ['تقييم ضعيف', 'تقييمان ضعيفان', 'تقييمات ضعيفة', 'تقييماً ضعيفاً'])} هذا الشهر` })), el('div', { className: 'sub', textContent: t.count ? counted(t.count, ['تقييم واحد', 'تقييمان', 'تقييمات', 'تقييماً']) : L`لا تقييمات بعد` })), t.count > 0 && el('b', { className: 'value', textContent: t.average })))) : empty(L`لا متاجر بعد.`));
}

// --- complaints ---
let view = 'open';
const PRESSING = { urgent: L`عاجلة`, high: L`مهمة`, medium: L`عادية`, low: L`تنتظر` };
async function showComplaints() {
  $('find').classList.remove('hidden'); $('addBtn').classList.toggle('hidden', !canWrite()); $('addBtn').ariaLabel = L`شكوى جديدة`; $('addBtn').onclick = () => newComplaint();
  const q = $('q').value.trim(); const { tickets, counts } = await api(`tickets?${new URLSearchParams({ ...(q ? { q } : { view: view === 'done' ? 'done' : 'open' }), ...(view === 'mine' && !q && { assigned: 'me' }) })}`);
  $('body').replaceChildren(...[!q && chips([['open', counts.open ? L`مفتوحة، ${counts.open}` : L`مفتوحة`], ['mine', L`المسندة إليّ`], ['done', L`انتهت`]], view, run(async (id) => { view = id; await showComplaints(); })), !q && counts.late > 0 && view !== 'done' && notice('bad', L`${counted(counts.late, ['شكوى واحدة تجاوزت', 'شكويان تجاوزتا', 'شكاوى تجاوزت', 'شكوى تجاوزت'])} موعدها.`),
    tickets.length ? el('div', { className: 'rows' }, ...tickets.map((t) => button('', run(() => openComplaint(t.id)), 'item', icon('complaint'), el('div', {}, el('div', { className: 'row' }, el('b', { textContent: `${t.number}. ${t.title}` }), t.late && el('span', { className: 'tag bad', textContent: L`متأخرة` }), t.priority === 'urgent' && OPEN[t.status] && el('span', { className: 'tag warn', textContent: L`عاجلة` }), el('span', { className: `tag${OPEN[t.status] ? '' : ' good'}`, textContent: STATES[t.status] })),
      el('div', { className: 'sub', textContent: [t.customerName, OPEN[t.status] ? t.dueAt && L`الموعد ${moment(t.dueAt)}` : L`انتهت ${dayName(t.resolvedAt || t.updatedAt)}`, members.find((m) => m.id === t.assignedTo)?.name || L`بلا مسؤول`, t.contextRef && L`طلب ${t.contextRef}`].filter(Boolean).join(' · ') }))))) : empty(q ? L`لا نتيجة` : view === 'done' ? L`لم تنتهِ أي شكوى بعد.` : L`لا شكاوى مفتوحة. التقييم الضعيف يفتح شكوى وحده.`)].filter(Boolean));
  if (openTicket) { const id = openTicket; openTicket = null; await openComplaint(id); }
}
$('q').oninput = () => { clearTimeout($('q').t); $('q').t = setTimeout(run(showComplaints), 300); };
const localTime = (d) => { const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 16); };
const STEP = { opened: () => L`فُتحت الشكوى`, note: (s) => s.body, status: (s) => L`صارت: ${STATES[s.body]}`, assigned: (s) => (s.body ? L`المسؤول: ${s.body}` : L`تغيّر المسؤول`), due: (s) => L`الموعد الجديد: ${moment(s.body)}`, result: (s) => L`النتيجة: ${s.body}`, told: (s) => (s.body === 'chat' ? L`أُرسلت النتيجة للزبون في محادثته` : L`أُخبر الزبون بالنتيجة`) };
async function openComplaint(id) {
  const t = await api(`tickets/${id}`); const over = !OPEN[t.status]; const write = canWrite(); const again = async () => { await openComplaint(id); showComplaints().catch(() => {}); };
  const change = (body) => run(async () => { await api(`tickets/${id}`, { method: 'PATCH', body }); await again(); });
  const person = el('select', { ariaLabel: L`المسؤول`, disabled: !write }, el('option', { value: '', textContent: L`بلا مسؤول` }), ...members.filter((m) => m.role !== 'viewer').map((m) => el('option', { value: m.id, textContent: m.name, selected: m.id === t.assignedTo }))); person.onchange = () => change({ assignedTo: person.value || null, assignedName: person.selectedOptions[0].textContent })();
  const due = el('input', { type: 'datetime-local', value: t.dueAt ? localTime(t.dueAt) : '', ariaLabel: L`الموعد`, disabled: !write }); due.onchange = () => due.value && change({ dueAt: new Date(due.value).toISOString() })();
  const result = el('textarea', { className: 'write', maxLength: 1000, value: t.result || '', ariaLabel: L`النتيجة`, placeholder: L`مثال: نعتذر منك. نرسل لك بديلاً غداً بلا أجور توصيل.` }); const note = el('textarea', { rows: 2, maxLength: 1000, ariaLabel: L`ملاحظة`, placeholder: L`ماذا حدث؟ يراه فريقك فقط` });
  const links = [toChat(t.conversationId), toCard(t.contactId)].filter(Boolean);
  dialog(L`الشكوى ${t.number}`, null,
    card(null, el('h2', { textContent: t.title }), t.rating && stars(t.rating.score), t.details && el('p', { className: 'said', textContent: t.details }), el('div', { className: 'row' }, el('div', { className: 'grow sub', textContent: [t.customerName, t.contextRef && L`طلب ${t.contextRef}`, L`فُتحت ${moment(t.createdAt)}`].filter(Boolean).join(' · ') }), t.late && el('span', { className: 'tag bad', textContent: L`متأخرة` })), links.length > 0 && el('div', { className: 'acts' }, ...links)),
    over ? card(L`النتيجة`, el('p', { className: 'said', textContent: t.result || STATES[t.status] }), t.toldAt ? notice('good', L`عرف الزبون بها ${moment(t.toldAt)}.`) : t.result && write && notice('warn', L`لم يعرف الزبون بها بعد.`, el('div', { className: 'chips' },
      t.conversationId && me.sections.internal && button(L`أرسلها في محادثته`, run(async () => { await api(`tickets/${id}/tell`, { method: 'POST', body: {} }); await again(); say(L`أُرسلت للزبون`); }), 'quiet'), toCard(t.contactId, t.result), button(L`أخبرته بنفسي`, run(async () => { await api(`tickets/${id}/tell`, { method: 'POST', body: { byHand: true } }); await again(); }), 'quiet'))), write && button(L`أعد فتحها`, change({ status: 'in_progress' }), 'quiet'))
      : card(null, el('div', {}, el('label', { textContent: L`المسؤول` }), person), el('div', {}, el('label', { textContent: t.dueAt ? L`الموعد: ${moment(t.dueAt)}` : L`الموعد` }), due), write ? chips(Object.entries(OPEN), t.status, (status) => change({ status })()) : hint(STATES[t.status])),
    !over && write && card(L`النتيجة التي تقولها للزبون`, result, button(L`أنهِ الشكوى`, run(async () => { await api(`tickets/${id}`, { method: 'PATCH', body: { status: 'resolved', result: result.value } }); await again(); }))),
    card(L`ما حدث`, write && note, write && button(L`أضف ملاحظة`, run(async () => { await api(`tickets/${id}/notes`, { method: 'POST', body: { text: note.value } }); await again(); }), 'quiet'), el('div', { className: 'lines' }, ...t.steps.map((s) => el('div', { className: 'line' }, el('div', {}, el('p', { textContent: STEP[s.kind](s) }), el('div', { className: 'sub', textContent: `${s.by || L`تلقائياً`} · ${moment(s.at)}` })))))));
}
function newComplaint() {
  const title = el('input', { maxLength: 200, ariaLabel: L`العنوان` }); const details = el('textarea', { className: 'write', maxLength: 2000, ariaLabel: L`التفاصيل` }); const name = el('input', { maxLength: 200, ariaLabel: L`اسم الزبون` }); const order = el('input', { maxLength: 200, dir: 'ltr', ariaLabel: L`رقم الطلب` });
  const priority = el('select', { ariaLabel: L`الأهمية` }, ...Object.entries({ urgent: L`عاجلة، خلال 4 ساعات`, high: L`مهمة، خلال يوم`, medium: L`عادية، خلال يومين`, low: L`تنتظر، خلال 5 أيام` }).map(([value, textContent]) => el('option', { value, textContent, selected: value === 'medium' })));
  dialog(L`شكوى جديدة`, null, card(null, el('label', {}, L`ما المشكلة؟`, title), el('label', {}, L`التفاصيل (اختياري)`, details), el('label', {}, L`اسم الزبون (اختياري)`, name), el('label', {}, L`رقم الطلب (اختياري)`, order), el('label', {}, L`الأهمية`, priority)),
    button(L`افتح الشكوى`, run(async () => { const r = await api('tickets', { method: 'POST', body: { title: title.value, details: details.value, customerName: name.value, contextRef: order.value, priority: priority.value } }); await openComplaint(r.ticketId); showComplaints().catch(() => {}); })));
}

// --- the numbers ---
let days = 30;
const tile = (label, value, ...under) => el('section', { className: 'card tile' }, el('h2', { textContent: label }), el('div', { className: 'big', textContent: value }), ...under.filter(Boolean).map((t) => el('div', { className: 'sub', textContent: t })));
const percent = (part, all) => (all ? `\u200e${Math.round((part / all) * 100)}%` : L`لا يوجد بعد`);
async function showNumbers() {
  if (platform() && !manager()) { $('body').replaceChildren(empty(L`الأرقام لمالك المنصة ومديريها.`)); return; }
  const n = await api(`numbers?days=${days}`); const period = chips([[7, L`7 أيام`], [30, L`30 يوماً`], [90, L`90 يوماً`]], days, run(async (d) => { days = d; await showNumbers(); }));
  const pair = (label, value) => el('div', { className: 'line' }, el('div', { textContent: label }), el('b', { textContent: value })); const goal = counted(n.goalMinutes, ['دقيقة', 'دقيقتين', 'دقائق', 'دقيقة']);
  if (platform()) {
    $('body').replaceChildren(period, n.stores.length ? card(L`سرعة رد المتاجر`, el('div', { className: 'lines' }, ...n.stores.map((s) => el('div', { className: 'line' }, el('div', {}, el('b', { textContent: s.name }), el('div', { className: 'sub', textContent: s.asked ? L`${counted(s.asked, ['سؤال واحد', 'سؤالان', 'أسئلة', 'سؤالاً'])} · الرد في الوقت ${percent(s.inTime, s.asked)}` : L`لم يكتب له زبون` })), s.lateComplaints > 0 && el('span', { className: 'tag bad', textContent: counted(s.lateComplaints, ['شكوى متأخرة', 'شكويان متأخرتان', 'شكاوى متأخرة', 'شكوى متأخرة']) }), s.asked > 0 && el('b', { textContent: lasted(s.replyMinutes) }))))) : empty(L`لا متاجر بعد.`)); return;
  }
  const { now, before } = n; const was = (v, text) => v !== null && v !== undefined && L`كان ${text}`; const last = { 7: L`في الأيام السبعة التي قبلها`, 30: L`في الثلاثين يوماً التي قبلها`, 90: L`في التسعين يوماً التي قبلها` }[days]; const outside = me.sections.externalManual || me.sections.externalAuto;
  $('body').replaceChildren(...[period, me.sections.internal && (n.waiting.unanswered > 0 || n.waiting.late > 0) && notice(n.waiting.late ? 'bad' : 'warn', [n.waiting.unanswered > 0 && L`${counted(n.waiting.unanswered, ['زبون واحد ينتظر', 'زبونان ينتظران', 'زبائن ينتظرون', 'زبوناً ينتظر'])} أول رد الآن`, n.waiting.late > 0 && L`و${counted(n.waiting.late, ['محادثة متأخرة', 'محادثتان متأخرتان', 'محادثات متأخرة', 'محادثة متأخرة'])}`].filter(Boolean).join(L`، `) + '.', el('div', {}, el('a', { className: 'link', href: './', textContent: L`افتح المحادثات` }))),
    el('div', { className: 'tiles' }, ...(me.sections.internal ? [tile(L`أول رد`, lasted(now.replyMinutes), now.answered > 0 && L`نصف الزبائن وصلهم الرد خلالها`, was(before.replyMinutes, lasted(before.replyMinutes))), tile(L`الرد في الوقت`, percent(now.inTime, now.asked), L`خلال ${goal}`, before.asked > 0 && was(1, percent(before.inTime, before.asked))),
      tile(L`وقت الحل`, lasted(now.closeMinutes), now.closed > 0 && L`من سؤال الزبون إلى الإغلاق`, was(before.closeMinutes, lasted(before.closeMinutes)))] : []), tile(L`الرضا`, now.rating.count ? L`${now.rating.average} من 5` : L`لا يوجد بعد`, now.rating.count > 0 && counted(now.rating.count, ['تقييم واحد', 'تقييمان', 'تقييمات', 'تقييماً']), before.rating.count > 0 && was(1, before.rating.average)),
    ...(me.sections.internal ? [tile(L`أسئلة الزبائن`, now.asked, L`أُغلق منها ${now.closed}`, before.asked > 0 && was(1, before.asked)), tile(L`عاد يسأل`, now.cameBack, L`كتب من جديد بعد الإغلاق`, before.asked > 0 && was(1, before.cameBack))] : []), tile(L`الشكاوى`, now.complaints.opened, L`حُلّ منها ${now.complaints.resolved}`, now.complaints.resolved > 0 && L`في ${lasted(now.complaints.minutes)}`)),
    hint(L`تُحسب الدقائق في ساعات الدوام فقط. «كان» تعني ${last}.`),
    outside && card(L`الخارجية`, el('div', { className: 'lines' }, me.sections.externalManual && pair(L`رسائل فُتحت باليد`, now.external.openedByHand), ...(me.sections.externalAuto ? [pair(L`وصلتكم من الزبائن`, now.external.received), pair(L`أرسلتها الخدمة`, now.external.sent), pair(L`وصلت إلى الزبون`, now.external.arrived), pair(L`لم تُرسل أو لم تصل`, now.external.stuck)] : []))),
    n.people.length > 0 && card(L`من رد أولاً`, el('div', { className: 'lines' }, ...n.people.map((p) => el('div', { className: 'line' }, el('div', {}, el('b', { textContent: p.name }), el('div', { className: 'sub', textContent: counted(p.answered, ['زبون واحد', 'زبونان', 'زبائن', 'زبوناً']) })), el('b', { textContent: lasted(p.replyMinutes) })))))].filter(Boolean));
}

// --- reports of messages, for the platform's managers ---
let decided = false; const REASON = { abuse: L`إساءة أو تهديد`, fraud: L`احتيال`, spam: L`إعلان مزعج`, privacy: L`معلومات خاصة`, other: L`سبب آخر` }; const SIDE = { customer: L`زبون`, store: L`المتجر` };
async function picture(id) { const res = await fetch(new URL(`api/reports/${id}/picture`, base), { headers: { authorization: `Bearer ${sessionStorage.getItem('staffToken') || ''}` } }); if (!res.ok) throw new Error(); return URL.createObjectURL(await res.blob()); }
async function showReports() {
  if (!reviews(me)) { $('body').replaceChildren(empty(L`البلاغات لمالك المنصة ومديريها.`)); return; }
  const { reports } = await api(`reports?view=${decided ? 'done' : 'open'}`);
  $('body').replaceChildren(chips([['open', L`تنتظر المراجعة`], ['done', L`انتهت`]], decided ? 'done' : 'open', run(async (id) => { decided = id === 'done'; await showReports(); })), reports.length ? el('div', { className: 'cards' }, ...reports.map(oneReport)) : empty(decided ? L`لم تراجع بلاغاً بعد.` : L`لا بلاغات تنتظر المراجعة.`));
}
function oneReport(r) {
  const who = (x) => (x.side === 'customer' ? L`الزبون ${x.name}` : L`${x.name} من ${r.store}`);
  const decide = (decision, question, yes) => run(async () => { if (!(await sure(question, yes, decision === 'remove'))) return; await api(`reports/${r.id}`, { method: 'POST', body: { decision } }); await showReports(); say(decision === 'remove' ? L`حُذفت الرسالة عند الطرفين` : L`بقيت الرسالة كما هي`); });
  const seen = r.hasPicture && el('div', {}, button(L`اعرض الصورة`, run(async (e) => { const b = e.currentTarget; const src = await picture(r.id); b.replaceWith(el('img', { src, alt: L`الصورة المبلّغ عنها`, className: 'evidence' })); }), 'quiet'));
  return card(null, el('div', { className: 'row' }, el('span', { className: 'grow' }, el('span', { className: 'tag warn', textContent: REASON[r.reason] })), r.status !== 'open' && el('span', { className: `tag ${r.status === 'removed' ? 'bad' : 'good'}`, textContent: r.status === 'removed' ? L`حُذفت` : L`بقيت` })),
    el('div', { className: 'thread' }, el('div', { className: 'msg' }, el('small', { textContent: who(r.about) }), r.body, seen, el('small', { textContent: moment(r.writtenAt) }))),
    el('div', { className: 'sub', textContent: [L`أبلغ عنها ${who(r.reporter)}`, dayName(r.reportedAt), r.decidedBy && L`راجعها ${r.decidedBy}`].filter(Boolean).join(' · ') }), r.note && el('p', { textContent: r.note }),
    r.status === 'open' && el('div', { className: 'go two' }, button(L`احذف الرسالة`, decide('remove', L`تختفي الرسالة عند الزبون والمتجر، ولا ترجع. هل تحذفها؟`, L`احذفها`), 'danger'), button(L`اتركها`, decide('keep', L`تبقى الرسالة كما هي وينتهي البلاغ. هل تتركها؟`, L`اتركها`), 'quiet')));
}

// --- announcements: written by the platform, read by its stores ---
const STORE = ['متجر واحد', 'متجران', 'متاجر', 'متجراً'];
async function showAnnouncements() {
  const { announcements } = await api('announcements'); $('addBtn').classList.toggle('hidden', !reviews(me)); $('addBtn').ariaLabel = L`إعلان جديد`; $('addBtn').onclick = run(newAnnouncement);
  if (platform()) { $('body').replaceChildren(announcements.length ? el('div', { className: 'cards' }, ...announcements.map(oneSent)) : empty(L`لا إعلانات بعد. اكتب أول إعلان لمتاجرك.`)); return; }
  $('body').replaceChildren(announcements.length ? el('div', { className: 'rows' }, ...announcements.map((a) => button('', run(() => openAnnouncement(a)), 'item', icon('announce'), el('div', {}, el('div', { className: 'row' }, el('b', { textContent: a.title }), !a.read && el('span', { className: 'tag warn', textContent: L`جديد` })), el('div', { className: 'sub', textContent: dayName(a.at) }))))) : empty(L`لا إعلانات من المنصة بعد.`));
}
async function openAnnouncement(a) { dialog(a.title, null, card(null, el('p', { className: 'said', textContent: a.body }), el('div', { className: 'sub', textContent: moment(a.at) }))); if (!a.read) { await api(`announcements/${a.id}/read`, { method: 'POST', body: {} }); await showAnnouncements(); } }
function oneSent(a) {
  const part = el('i'); part.style.width = `${(a.read / Math.max(a.sent, 1)) * 100}%`;
  return card(null, el('div', { className: 'row' }, el('b', { textContent: a.title }), a.withdrawn && el('span', { className: 'tag', textContent: L`سُحب` })), el('p', { className: 'said', textContent: a.body }), el('div', {}, el('b', { textContent: L`قرأه ${a.read} من ${a.sent}` }), el('div', { className: 'meter' }, part)),
    el('div', { className: 'sub', textContent: [a.segments.length ? a.segments.join(L`، `) : L`كل المتاجر`, moment(a.at), a.by].join(' · ') }),
    el('div', { className: 'acts' }, button(L`من قرأه`, run(async () => { const { stores } = await api(`announcements/${a.id}/stores`); dialog(L`من قرأه`, null, card(null, el('div', { className: 'lines' }, ...stores.map((s) => el('div', { className: 'line' }, el('div', {}, el('b', { textContent: s.name }), s.readAt && el('div', { className: 'sub', textContent: `${s.by} · ${moment(s.readAt)}` })), el('span', { className: `tag${s.readAt ? ' good' : ''}`, textContent: s.readAt ? L`قرأه` : L`لم يقرأه بعد` })))))); }), 'link'),
      reviews(me) && !a.withdrawn && button(L`اسحبه`, run(async () => { if (!(await sure(L`يختفي الإعلان من كل المتاجر. هل تسحبه؟`, L`اسحبه`, true))) return; await api(`announcements/${a.id}/withdraw`, { method: 'POST', body: {} }); await showAnnouncements(); }), 'link')));
}
async function newAnnouncement() {
  const { all, segments } = await api('announcements/segments'); const picked = new Set(); const title = el('input', { maxLength: 120, ariaLabel: L`العنوان` }); const body = el('textarea', { className: 'write', maxLength: 3000, ariaLabel: L`النص` }); const key = crypto.randomUUID(); const row = el('div', { className: 'chips' });
  const draw = () => row.replaceChildren(...[[null, L`كل المتاجر، ${all}`], ...segments.map((s) => [s.name, L`${s.name}، ${s.stores}`])].map(([id, label]) => { const b = button(label, () => { if (id === null) picked.clear(); else if (!picked.delete(id)) picked.add(id); draw(); }, 'chip'); b.setAttribute('aria-pressed', id === null ? !picked.size : picked.has(id)); return b; })); draw();
  dialog(L`إعلان جديد`, null, card(null, el('label', {}, L`العنوان`, title), el('label', {}, L`النص`, body)), card(L`لمن؟`, row, segments.length > 0 && hint(L`إن اخترت أكثر من فئة، وصل إلى كل متجر في أي واحدة منها.`)),
    button(L`أرسل الإعلان`, run(async () => {
      if (!title.value.trim() || !body.value.trim()) return say(L`اكتب العنوان والنص أولاً.`);
      if (!(await sure(picked.size ? L`يصل الإعلان إلى متاجر: ${[...picked].join(L`، `)}. لا يُعدّل بعد الإرسال. هل ترسله؟` : L`يصل الإعلان إلى كل المتاجر، وعددها ${all}. لا يُعدّل بعد الإرسال. هل ترسله؟`, L`أرسله`))) return;
      const r = await api('announcements', { method: 'POST', key, body: { title: title.value, body: body.value, segments: [...picked] } }); $('dialog').close(); await showAnnouncements(); say(L`وصل إلى ${counted(r.stores ?? 0, STORE)}`);
    })));
}
if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.page) { location.href = `./${e.data.page}`; return; } if (e.data?.ticket) { if (here === 'complaints') run(openComplaint)(e.data.ticket); else location.href = `./complaints#ticket=${e.data.ticket}`; } });
begin().catch((e) => { $('gate').classList.remove('hidden'); $('gate').textContent = e.status === 401 ? L`سجّل الدخول من منصتك ثم افتح هذه الصفحة.` : e.status === 403 ? L`هذه الصفحة غير متاحة لهذا المتجر الآن.` : L`تعذر فتح الصفحة. حدّثها.`; });
