// The external section. By hand: pick a customer, pick a text, and their app opens on this device.
// Automatic, when the store has connected a number: read and answer here, and the service sends.
import { $, el, icon, button, switchBox, notice, clock, dayName, moment, say, sure, paintBar, initial, rail } from './ui.js';
const fragment = new URLSearchParams(location.hash.slice(1));
if (fragment.get('token')) { sessionStorage.setItem('staffToken', fragment.get('token')); history.replaceState(null, '', location.pathname + location.search); }
const settingsNext = fragment.get('settings'); if (settingsNext) history.replaceState(null, '', location.pathname + location.search);
if (fragment.get('contact')) { sessionStorage.setItem('openNextContact', fragment.get('contact')); history.replaceState(null, '', location.pathname + location.search); }
const base = new URL('.', location.href).href;
let autos = [], timer, only = ''; // the automatic side's settings for each app, when the store uses it; the app the list shows
const autoOf = (id) => autos.find((x) => x.app === id);
let me, apps = [], texts = [], variables = [], current = null, chosen = { text: null, context: null }, unsure = null;

async function api(path, { method = 'GET', body, key } = {}) {
  const res = await fetch(new URL(`api/${path}`, base), { method, body: body && JSON.stringify(body), headers: { 'content-type': 'application/json', authorization: `Bearer ${sessionStorage.getItem('staffToken') || ''}`, ...(key && { 'idempotency-key': key }) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'FAILED'), { status: res.status });
  return data;
}
const words = { ALREADY_RATED: 'قُيّم هذا الطلب من قبل، فلا حاجة لطلب التقييم.', EMPTY_TITLE: 'اكتب عنوان الشكوى.', INVALID_ADDRESS: 'الرقم أو اسم الحساب غير صحيح.', INVALID_NAME: 'اكتب اسم الزبون.', BLANK_LEFT: 'أكمل الفراغ الباقي في النص أولاً.', EMPTY_BODY: 'اكتب الرسالة أولاً.', FORBIDDEN: 'هذه الخطوة لصاحب المتجر أو مديره.', VIEWER_CANNOT_WRITE: 'صلاحيتك للمشاهدة فقط.',
  UNKNOWN_VARIABLE: 'في النص فراغ لا نعرفه. استعمل الفراغات الظاهرة فقط.', INVALID_READY_TEXT: 'اكتب عنواناً ونصاً لا يزيد عن 1000 حرف.', BOTH_KNOWN_TO_PLATFORM: 'البطاقتان لحسابين مختلفين في المنصة، فلا تُدمجان.', NO_NUMBER: 'لم يظهر رقم هذا الزبون. أجبه من هنا.',
  WINDOW_CLOSED: 'مر أكثر من 24 ساعة على آخر رسالة من الزبون. راسله من هاتفك، أو انتظر أن يكتب لك.', TOO_LONG: 'النص أطول مما يقبله هذا التطبيق. اختصره أو أرسله على رسالتين.', NO_STORE_ACCOUNT: 'اكتب حساب متجرك على هذا التطبيق أولاً من الإعدادات.', ASKED_TO_STOP: 'طلب الزبون إيقاف الرسائل. لا نراسله حتى يكتب لك من جديد.', NO_CONSENT: 'لم يوافق الزبون على رسائلك بعد.', TEMPLATE_NOT_APPROVED: 'لم يوافق واتساب على هذا النص بعد.', NO_CHANNEL: 'لم يُربط حساب المتجر على هذا التطبيق.',
  CHANNEL_STOPPED: 'توقف الإرسال التلقائي. راسله من هاتفك حتى يُصلح.', DAILY_LIMIT: 'بلغتم الحد اليومي للرسائل. راسله من هاتفك أو ارفع الحد من الإعدادات.', BLANK_AT_EDGE: 'لا يقبل واتساب نصاً يبدأ بفراغ أو ينتهي به. أضف كلمة قبله أو بعده.', ALREADY_SUBMITTED: 'هذا النص عند واتساب بالفعل.', INVALID_LIMIT: 'اكتب حداً يومياً من 1 إلى 100000.' };
// Why a message did not go, in a few words. The numbers are the app's own answers.
const why = { WINDOW_CLOSED: 'مرت 24 ساعة على آخر رسالة منه', ASKED_TO_STOP: 'طلب الزبون إيقاف الرسائل', NO_CONSENT: 'لم يوافق الزبون على رسائلك', TEMPLATE_NOT_APPROVED: 'لم يوافق واتساب على النص', BLANK_LEFT: 'في النص فراغ بلا معلومة', NO_CHANNEL: 'لا حساب مربوط', CHANNEL_STOPPED: 'توقف الإرسال التلقائي', DAILY_LIMIT: 'بلغتم الحد اليومي', SECTION_OFF: 'القسم التلقائي مغلق', TOO_LATE: 'تأخرت كثيراً', NO_ADDRESS: 'لا رقم للزبون',
  131026: 'هذا الرقم لا يستقبل واتساب', 131047: 'مرت 24 ساعة على آخر رسالة منه', 131049: 'منعها واتساب كي لا تكثر الرسائل عليه', 131042: 'مشكلة في الدفع عند ميتا', 131031: 'حساب واتساب موقوف', 368: 'حساب واتساب موقوف', 131048: 'قيّد واتساب الرقم بسبب بلاغات', 190: 'انتهى ربط الحساب', 0: 'انتهى ربط الحساب', 10: 'تنقص الربط صلاحية عند ميتا', 200: 'تنقص الربط صلاحية عند ميتا', 551: 'لا يستقبل هذا الزبون رسائلك الآن', 1545041: 'لا يستقبل هذا الزبون رسائلك الآن', 2018108: 'لا يستقبل هذا الزبون رسائلك الآن', 2018278: 'مرت 24 ساعة على آخر رسالة منه', 133010: 'الرقم غير مسجل' };
const because = (r) => why[r] || (r ? `رمز ${r}` : 'بلا سبب معروف');
const explain = (e) => say(words[e.message] || 'تعذر إكمال الخطوة. حاول مرة ثانية.');
const run = (fn) => async (...a) => { try { await fn(...a); } catch (e) { explain(e); } };
const app = (id) => apps.find((a) => a.id === id) || { id, label: id };
const time = moment;
const canWrite = () => me.role !== 'viewer'; const manages = () => ['owner', 'admin'].includes(me.role);

async function begin() {
  me = await api('me');
  if (!me.sections.externalManual && !me.sections.externalAuto) throw Object.assign(new Error('SECTION_OFF'), { status: 403 });
  if (me.suspended) throw Object.assign(new Error('SUSPENDED'), { status: 403 });
  ({ apps } = await api('external/apps')); await loadTexts(); if (me.sections.externalAuto) await loadAutos();
  rail(me, 'external'); for (const b of document.querySelectorAll('.openSettings')) b.onclick = showSettings;
  $('app').classList.remove('hidden'); for (const a of document.querySelectorAll('.toInternal')) a.classList.toggle('hidden', !me.sections.internal);
  $('meName').textContent = me.name; for (const x of document.querySelectorAll('#tenant,.who b')) x.textContent = me.tenantName; for (const x of document.querySelectorAll('.letter')) x.textContent = initial(me.tenantName); paintBar();
  $('addBtn').classList.toggle('hidden', !canWrite()); for (const b of document.querySelectorAll('.openSettings')) b.classList.toggle('hidden', !manages());
  await loadList(); openNext(); if (settingsNext && manages()) showSettings();
  if (autos.length) { clearInterval(timer); timer = setInterval(() => { if (!document.hidden) refresh().catch(() => {}); }, 5000); }
}
if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.contact) { sessionStorage.setItem('openNextContact', e.data.contact); openNext(); } });
function openNext() { const id = sessionStorage.getItem('openNextContact'); if (!id || !me) return; sessionStorage.removeItem('openNextContact'); open(id).catch(() => {}); }
const loadAutos = async () => { ({ apps: autos } = await api('external/automatic/apps')); };
const loadTexts = async () => { ({ readyTexts: texts, variables } = await api('external/ready-texts')); if (!me.ratingLinks) texts = texts.filter((t) => !t.body.includes('رابط_التقييم')); };

async function loadList() {
  const { contacts } = await api(`external/contacts?limit=50&app=${only}&q=${encodeURIComponent($('q').value.trim())}`);
  const linked = autos.filter((x) => x.channel); const pick = (id, label) => choice(label, only === id, run(async () => { only = id; await loadList(); }));
  $('apps').classList.toggle('hidden', linked.length < 2); $('apps').replaceChildren(pick('', 'الكل'), ...linked.map((x) => pick(x.app, x.label)));
  $('list').replaceChildren(contacts.length ? el('div', { className: 'rows' }, ...contacts.map((c) => button('', run(() => open(c.id)), `item${c.id === current?.id ? ' on' : ''}`, icon('person'), el('div', {},
    el('div', { className: 'row' }, el('b', { textContent: c.name }), c.held > 0 && el('span', { className: 'tag warn', textContent: 'أرسلها بيدك' }), ...[...new Set(c.apps)].map((a) => el('span', { className: 'tag', textContent: app(a).label })), c.unread > 0 && el('span', { className: 'badge', textContent: c.unread })),
    el('div', { className: 'sub', textContent: c.message ? `${c.message.direction === 'out' ? 'المتجر: ' : ''}${c.message.body || (c.message.kind === 'picture' ? 'صورة' : 'رسالة')}` : c.last ? `${c.last.actorName} فتح ${app(c.last.app).label} · ${time(c.last.openedAt)}` : 'لم تُفتح له رسالة بعد' })))))
    : el('div', { className: 'empty', textContent: $('q').value || only ? 'لا نتيجة' : 'لا زبائن بعد. أضف أول زبون بزر +' }));
}
$('q').oninput = () => { clearTimeout($('q').t); $('q').t = setTimeout(run(loadList), 300); };
$('back').onclick = () => { $('app').classList.remove('open'); current = null; };
async function refresh() { // while a person is writing, only the messages change under them
  await loadList(); const id = current?.id; if (!id) return; const next = await api(`external/contacts/${id}`); if (current?.id !== id) return;
  const changed = JSON.stringify([next.messages, next.accounts]) !== JSON.stringify([current.messages, current.accounts]); current = next; if (!changed) return; drawThread(); drawSend(); if (autos.length) await api(`external/contacts/${id}/read`, { method: 'POST' });
}

async function open(id, keep = false) {
  const draft = keep && $('text')?.value; current = await api(`external/contacts/${id}`);
  if (!keep) { chosen = { text: null, context: current.contexts[0]?.ref || null }; unsure = null; }
  $('title').textContent = current.name; $('moreBtn').classList.toggle('hidden', !canWrite()); $('app').classList.add('open'); draw();
  if (draft) { $('text').value = draft; checkBlanks(); }
  const left = JSON.parse(sessionStorage.getItem('textFor') || 'null'); if (left?.id === id && $('text')) { sessionStorage.removeItem('textFor'); $('text').value = left.text; checkBlanks(); $('text').scrollIntoView({ block: 'center' }); } // an outcome to tell, from a complaint
  if (autos.length && current.messages.length) api(`external/contacts/${id}/read`, { method: 'POST' }).then(loadList).catch(() => {});
}
const card = (title, ...parts) => el('section', { className: 'card' }, title && el('h2', { textContent: title }), ...parts);
const hint = (textContent) => el('p', { className: 'hint', textContent });
const choice = (label, on, onclick) => { const b = button(label, onclick, 'chip'); b.setAttribute('aria-pressed', on); return b; };
function draw() {
  const list = [el('div', { id: 'thread', className: 'thread', ariaLive: 'polite' })];
  if (unsure) list.push(notice('warn', el('b', { textContent: 'هل أرسلتها؟' }), el('div', { className: 'chips' },
    ...[['نعم، أرسلتها', true], ['لا', false]].map(([label, sent]) => button(label, run(async () => { await api(`external/log/${unsure.logId}`, { method: 'PATCH', body: { sent } }); unsure = null; await open(current.id, sent === false); }), 'quiet'))),
    unsure.profileUrl && el('p', {}, 'لم تفتح المحادثة؟ ', el('a', { href: unsure.profileUrl, target: '_blank', rel: 'noopener', textContent: 'افتح حسابه' }))));
  if (canWrite()) {
    if (current.contexts.length) list.push(card('عن أي طلب؟', el('div', { className: 'chips' }, ...current.contexts.map((x) => choice(x.orderNumber, x.ref === chosen.context, run(async () => { chosen.context = x.ref; if (chosen.text) await useText(chosen.text); else draw(); }))))));
    list.push(card('ماذا تريد أن تقول؟', el('div', { className: 'chips' }, ...texts.map((t) => choice(t.title, t.id === chosen.text, run(() => useText(t.id))))),
      el('textarea', { id: 'text', className: 'write', maxLength: 1500, placeholder: 'اختر نصاً جاهزاً أو اكتب رسالتك', ariaLabel: 'نص الرسالة', oninput: checkBlanks }), el('div', { id: 'blank', className: 'notice warn hidden', role: 'status' }),
      el('div', { id: 'send', className: 'go' }), el('div', { className: 'go' }, ...(me.sections.externalManual ? current.accounts : []).filter((a) => a.address).map((a, i) => button(`${app(a.app).carriesText ? 'افتح' : 'انسخ النص وافتح'} ${app(a.app).label}${ready(a) ? ' على هاتفي' : ''}`, () => go(a), i || current.accounts.some(ready) ? 'quiet' : '')),
        !current.accounts.length && notice('warn', 'أضف رقمه أو حسابه لتراسله.'), button('أضف رقماً أو حساباً', () => accountDialog(), 'quiet'))));
  }
  if (current.log.length || !current.messages.length) list.push(card('ما فُتح له', current.log.length ? el('div', { className: 'lines' }, ...current.log.map((l) => el('div', { className: 'line' }, el('div', {}, el('p', { textContent: l.body }), el('div', { className: 'sub', textContent: [`${l.actorName} فتح ${app(l.app).label}`, time(l.openedAt)].join(' · ') })), l.saidSent !== null && l.saidSent !== undefined && el('span', { className: `tag${l.saidSent ? ' good' : ''}`, textContent: l.saidSent ? 'قال إنه أرسلها' : 'لم يرسلها' }))))
    : hint('لا شيء بعد')));
  $('card').replaceChildren(...list); drawThread(); drawSend();
}
// --- the automatic side ---
const ready = (a) => { const c = autoOf(a.app)?.channel; return Boolean(c && !c.stoppedReason && a.automatic); };
const inWindow = (a) => a.replyUntil && new Date(a.replyUntil) > new Date();
const marks = { queued: 'تُرسل الآن', sending: 'تُرسل الآن', accepted: 'أُرسلت', sent: 'أُرسلت', delivered: 'وصلت', read: 'قُرئت', unknown: 'لا نعرف هل أُرسلت. اسأله قبل أن تعيدها' };
function drawThread() {
  let day = null; const several = new Set(current.messages.map((m) => m.app)).size > 1;
  $('thread')?.replaceChildren(...current.messages.flatMap((m) => {
    const held = m.status === 'held'; const lost = m.status === 'failed'; const open = held && m.reason !== 'HANDLED';
    const by = [several && app(m.app).label, m.mine ? m.actorName || (m.elsewhere ? 'رد من التطبيق نفسه' : 'تلقائي') : null, m.contextRef && `طلب ${current.contexts.find((x) => x.ref === m.contextRef)?.orderNumber || m.contextRef}`].filter(Boolean).join(' · ');
    const b = el('div', { className: `msg${m.mine ? ' mine' : ''}${held ? ' note' : lost ? ' lost' : ''}` }, by && el('small', { textContent: by }),
      m.picture && photo(m), m.body || (!m.picture && (m.loading ? 'صورة تصل الآن' : m.kind === 'picture' ? 'صورة لم تُفتح هنا. اطلبها مرة ثانية.' : m.reason === 'DELETED' ? 'حذف الزبون هذه الرسالة.' : m.kind === 'other' ? 'أرسل شيئاً لا يظهر هنا، مثل صوت أو ملف.' : '')),
      el('small', { className: 'mark', textContent: [clock(m.createdAt), m.mine && (held ? (open ? `لم تُرسل: ${because(m.reason)}` : 'أُرسلت باليد أو تُركت') : lost ? `لم تصل: ${because(m.reason)}` : marks[m.status])].filter(Boolean).join(' · ') }));
    if (open && canWrite()) b.append(el('div', { className: 'chips' }, me.sections.externalManual && button('أرسلها بيدك', () => { $('text').value = m.body; chosen = { text: null, context: m.contextRef, held: m.id }; checkBlanks(); $('text').scrollIntoView({ block: 'center' }); }, 'quiet'),
      button('اتركها', run(async () => { await api(`external/messages/${m.id}/handled`, { method: 'POST' }); await refresh(); }), 'quiet')));
    const name = dayName(m.createdAt); const first = name !== day; day = name; return first ? [el('span', { className: 'date', textContent: name }), b] : [b];
  }));
}
function photo(m) {
  const img = el('img', { alt: 'صورة من الزبون' }); const b = el('button', { type: 'button', className: 'photo', ariaLabel: 'كبّر الصورة' }, img); b.style.aspectRatio = `${m.picture.width} / ${Math.min(m.picture.height, m.picture.width * 1.4)}`;
  const load = async () => { try { let url = pictures.get(m.id); if (!url) { const res = await fetch(new URL(`api/external/pictures/${m.id}`, base), { headers: { authorization: `Bearer ${sessionStorage.getItem('staffToken') || ''}` } }); if (!res.ok) throw new Error(); url = URL.createObjectURL(await res.blob()); pictures.set(m.id, url); } img.src = url; b.onclick = () => { $('viewer').firstChild.src = url; $('viewer').showModal(); }; } catch { b.classList.add('lost'); b.textContent = 'لم تُفتح الصورة. اضغط لتحاول.'; b.onclick = () => { b.classList.remove('lost'); b.replaceChildren(img); load(); }; } };
  load(); return b;
}
const pictures = new Map(); $('viewer').onclick = () => $('viewer').close();
function drawSend() {
  if (!$('send') || !autos.length) return; const parts = []; const linked = autos.filter((x) => x.channel && current.accounts.some((a) => a.app === x.app));
  if (linked.some((x) => x.channel.pretend)) parts.push(notice('info', 'تجربة وهمية: لا تصل أي رسالة إلى أحد.'));
  for (const x of linked.filter((y) => y.channel.stoppedReason)) parts.push(notice('warn', el('b', { textContent: `توقف ${x.label} التلقائي` }), ` ${because(x.channel.stoppedReason)}. راسل زبائنك من هاتفك حتى يُصلح.`));
  for (const a of current.accounts.filter(ready).sort((x, y) => new Date(y.replyUntil || 0) - new Date(x.replyUntil || 0))) {
    const { label, templates } = autoOf(a.app); const wrote = Boolean(a.replyUntil); let may = inWindow(a);
    if (a.stoppedByCustomer) parts.push(notice('bad', 'طلب الزبون إيقاف الرسائل. لا تُرسل له إلا رداً على رسالة جديدة منه.'));
    else if (may) parts.push(hint(`${label}: تستطيع الرد بأي نص حتى ${time(a.replyUntil)}.`));
    else if (!templates) parts.push(hint(wrote ? `${label}: مرت 24 ساعة على آخر رسالة منه. راسله من هاتفك، أو انتظر أن يكتب لك.` : `${label}: لم يكتب لك بعد. هنا يبدأ الزبون أولاً.`));
    else if (a.consent !== true) parts.push(notice('warn', 'لا تُرسل له رسالة أولاً إلا إذا وافق.', el('div', { className: 'chips' }, button('وافق الزبون', run(async () => { if (!await sure(`هل قال لك الزبون إنه يوافق أن يراسله المتجر على ${label}؟`, 'نعم، وافق')) return; await api(`external/contacts/${current.id}/accounts/${a.id}/consent`, { method: 'PUT', body: { consent: true } }); await refresh(); }), 'quiet'))));
    else parts.push(hint(`${label}: ${wrote ? 'مرت 24 ساعة على آخر رسالة منه.' : 'لم يكتب لك بعد.'} اختر نصاً وافق عليه التطبيق.`));
    if (may || (templates && a.consent !== false)) parts.push(button(`أرسل على ${label}`, (e) => sendHere(a, e.currentTarget)));
  }
  $('send').replaceChildren(...parts); $('send').classList.toggle('hidden', !parts.length);
}
let sending = null;
async function sendHere(a, button) {
  const text = $('text').value.trim(); if (!text || /\{\{.*?\}\}/s.test(text)) { say(words[text ? 'BLANK_LEFT' : 'EMPTY_BODY']); return; }
  const template = !inWindow(a); if (template && !(chosen.text && text === chosen.filled)) { say('مرت 24 ساعة على آخر رسالة منه، فلا يُرسل الآن إلا نص جاهز كما هو. اختر واحداً ولا تغيره.'); return; }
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
  $('blank').classList.toggle('hidden', !left.length); $('blank').replaceChildren(icon('alert'), el('div', { textContent: `اكتب بدل الفراغ: ${left.join('، ')}` }));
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
    attempt = null; chosen.held = null; if (copied && !(await copied)) say('لم يُنسخ النص وحده. انسخه بنفسك قبل أن تفتح المحادثة.');
    unsure = { logId: r.logId, profileUrl: r.profileUrl };
    if (tab) { tab.opener = null; tab.location.replace(r.url); } else location.assign(r.url);
    await open(current.id, true); loadList().catch(() => {});
  } catch (e) { tab?.close(); explain(e); }
}

// A window: its name, a way out of it, and its cards.
function dialog(title, back, ...content) {
  $('dialogBody').replaceChildren(el('div', { className: 'bar' }, el('h1', { textContent: title }), Object.assign(button('', back || (() => $('dialog').close()), 'round', icon(back ? 'back' : 'close')), { ariaLabel: back ? 'رجوع' : 'إغلاق' })), ...content.filter(Boolean));
  if (!$('dialog').open) $('dialog').showModal(); document.activeElement?.blur();
}
function accountFields() {
  const pickApp = el('select', { ariaLabel: 'التطبيق' }, ...apps.map((a) => el('option', { value: a.id, textContent: a.label })));
  const label = el('span'); const address = el('input', { dir: 'ltr', autocomplete: 'off' }); const show = () => { const a = app(pickApp.value); label.textContent = `${a.addressLabel}، ${a.addressHint}`; address.ariaLabel = a.addressLabel; address.inputMode = a.id === 'whatsapp' ? 'tel' : 'text'; }; pickApp.onchange = show; show();
  return { nodes: [el('label', {}, 'التطبيق', pickApp), el('label', {}, label, address)], value: () => ({ app: pickApp.value, address: address.value }) };
}
$('addBtn').onclick = () => {
  const name = el('input', { maxLength: 200, ariaLabel: 'اسم الزبون' }); const f = accountFields();
  dialog('زبون جديد', null, card(null, el('label', {}, 'الاسم', name), ...f.nodes), button('احفظ', run(async () => {
    const r = await api('external/contacts', { method: 'POST', body: { name: name.value, ...f.value() } }); $('dialog').close(); if (r.existing) say('هذا الرقم أو الحساب عنده بطاقة، وهذه هي.'); await loadList(); await open(r.contactId); })));
};
function accountDialog() {
  const f = accountFields(); const id = current.id;
  // Instagram and Messenger show the store no phone number, so a link tells whose account it is.
  const linkable = autos.filter((x) => x.channel && app(x.app).comesBack && !current.accounts.some((a) => a.app === x.app && a.known));
  const byLink = linkable.length > 0 && card('أو اترك الزبون يربطه', hint('أرسل له الرابط. حين يفتحه ويكتب لك تصل رسالته إلى هذه البطاقة. يعمل مرة واحدة خلال 7 أيام.'),
    el('div', { className: 'chips' }, ...linkable.map((x) => button(`انسخ رابط ${x.label}`, run(async () => { const { url } = await api(`external/contacts/${id}/links/${x.app}`, { method: 'POST' }); say(await navigator.clipboard?.writeText(url).then(() => true, () => false) ? 'نُسخ الرابط' : url); }), 'quiet'))));
  dialog('أضف رقماً أو حساباً', null, card(null, ...f.nodes), button('احفظ', run(async () => {
    const r = await api(`external/contacts/${id}/accounts`, { method: 'POST', body: f.value() });
    if (!r.heldBy) { $('dialog').close(); await open(id, true); await loadList(); return; }
    dialog('موجود على بطاقة أخرى', null, card(null, el('p', { textContent: `هذا الرقم أو الحساب على بطاقة «${r.heldBy.name}». هل هو الزبون نفسه؟` })), button('نعم، ادمج البطاقتين', run(async () => { await api(`external/contacts/${id}/merge`, { method: 'POST', body: { from: r.heldBy.contactId } }); $('dialog').close(); await open(id, true); await loadList(); })));
  })), byLink);
}
$('moreBtn').onclick = () => {
  const id = current.id; const name = el('input', { value: current.name, maxLength: 200, ariaLabel: 'الاسم' });
  dialog('البطاقة', null, card(null, el('label', {}, 'الاسم', name), button('احفظ الاسم', run(async () => { await api(`external/contacts/${id}`, { method: 'PATCH', body: { name: name.value } }); $('dialog').close(); await open(id, true); await loadList(); }), 'quiet')),
    current.accounts.length > 0 && card('أرقامه وحساباته', el('div', { className: 'lines' }, ...current.accounts.map((a) => el('div', { className: 'line' }, el('div', {}, el('b', { textContent: app(a.app).label }), el('div', { className: 'sub' }, el('bdi', { textContent: a.address || 'لا يظهر رقمه ولا اسمه' }))), button('أزله', run(async () => { if (!await sure(`هل تزيل ${app(a.app).label} من البطاقة؟`, 'أزله')) return; await api(`external/contacts/${id}/accounts/${a.id}`, { method: 'DELETE' }); $('dialog').close(); await open(id, true); await loadList(); }), 'link'))))),
    button('افتح شكوى', () => { const what = el('input', { maxLength: 200, ariaLabel: 'ما المشكلة؟' }); dialog('شكوى جديدة', null, card(null, el('label', {}, 'ما المشكلة؟', what)), button('افتح الشكوى', run(async () => { const r = await api('tickets', { method: 'POST', body: { title: what.value, contactId: id, contextRef: chosen.context, priority: 'high' } }); location.href = `./complaints#ticket=${r.ticketId}`; }))); }, 'quiet'),
    manages() && button('احذف الزبون وكل ما سُجل له', run(async () => { if (!await sure('تُحذف البطاقة وأرقامها وسجلها نهائياً. هل تحذفها؟', 'احذفها', true)) return; await api(`external/contacts/${id}`, { method: 'DELETE' }); $('dialog').close(); $('back').click(); $('card').replaceChildren(); $('title').textContent = 'اختر زبوناً'; $('moreBtn').classList.add('hidden'); await loadList(); }), 'quiet'));
};
const showSettings = run(async () => {
  const { accounts } = await api('external/store-accounts'); if (autos.length) await loadAutos();
  dialog('الإعدادات', null, ...automaticSettings(),
    card('النصوص الجاهزة', el('div', { className: 'lines' }, ...texts.map((t) => el('div', { className: 'line' }, el('div', {}, el('b', { textContent: t.title })), button('عدّله', () => textDialog(t), 'link')))), button('نص جديد', () => textDialog(null), 'quiet')),
    card('حسابات متجرك', hint('تظهر لزبائنك في صفحة المتجر ليكتبوا لك أولاً.'), ...apps.map((a) => { const i = el('input', { dir: 'ltr', value: accounts.find((x) => x.app === a.id)?.address || '', ariaLabel: a.label });
      return el('div', {}, el('label', { textContent: `${a.label}، ${a.addressHint}` }), el('div', { className: 'row' }, i, button('احفظ', run(async () => { i.value = (await api(`external/store-accounts/${a.id}`, { method: 'PUT', body: { address: i.value } })).address || ''; say('حُفظ'); }), 'link'))); })));
});
const states = { none: 'لم يُرسل إلى واتساب بعد', pending: 'ينتظر موافقة واتساب', approved: 'وافق عليه واتساب', rejected: 'رفضه واتساب', paused: 'أوقفه واتساب مؤقتاً', changed: 'تغيّر بعد الموافقة، ويحتاج موافقة جديدة', advertising: 'عدّه واتساب إعلاناً وأجره أعلى، فلا يُرسل. غيّر النص' };
let shownApp = null; // whose settings are open
function automaticSettings() {
  if (!autos.length) return []; const linked = autos.filter((x) => x.channel); const rest = autos.filter((x) => !x.channel).map((x) => x.label);
  if (!linked.length) return [card('التلقائي', hint(`لم يُربط أي حساب لمتجرك بعد (${rest.join('، ')}). يُربط من منصتك.`))];
  const auto = linked.find((x) => x.app === shownApp) || linked[0]; const c = auto.channel;
  const change = async (body) => { const next = await api(`external/automatic?app=${auto.app}`, { method: 'PUT', body }); autos = autos.map((x) => (x.app === next.app ? next : x)); };
  const again = async (body) => { if (body) await change(body); if (current) { drawThread(); drawSend(); } await showSettings(); };
  const limit = el('input', { type: 'number', min: 1, max: 100000, value: c.dailyLimit, dir: 'ltr', ariaLabel: 'الحد اليومي' });
  return [linked.length > 1 && el('div', { className: 'chips' }, ...linked.map((x) => choice(x.label, x === auto, () => { shownApp = x.app; showSettings(); }))),
  card(null, el('div', { className: 'row' }, el('h2', { className: 'grow', textContent: `${auto.label} التلقائي` }), el('span', { className: `tag ${c.stoppedReason ? 'warn' : 'good'}`, textContent: c.stoppedReason ? 'متوقف' : 'يعمل' })),
    c.pretend && notice('info', 'تجربة وهمية: لا تصل أي رسالة إلى أحد.'),
    c.stoppedReason && notice('warn', `توقف الإرسال: ${because(c.stoppedReason)}.`, el('div', { className: 'chips' }, button('أصلحته، شغّله', run(() => again({ resume: true })), 'quiet'))),
    el('div', { className: 'row' }, el('span', { className: 'big', textContent: auto.usedToday }), el('span', { className: 'grow hint', textContent: `من ${c.dailyLimit} في آخر 24 ساعة` })), auto.cost ? hint(`هذا الشهر: ${auto.month.charged} بأجر، و${auto.month.free} مجاناً.`) : hint('يكتب الزبون أولاً، ثم تردون خلال 24 ساعة بلا أجر من التطبيق.'),
    el('div', {}, el('label', { textContent: 'أكثر عدد يُرسل في 24 ساعة' }), el('div', { className: 'row' }, limit, button('احفظ', run(() => again({ dailyLimit: Number(limit.value) })), 'link')))),
  card('ما يُرسل وحده', !auto.templates && hint('يخرج فقط إذا كتب لك الزبون هنا خلال آخر 24 ساعة. ولا يصله الخبر نفسه على تطبيقين.'), el('div', { className: 'lines' }, ...auto.texts.filter((t) => texts.some((x) => x.id === t.id) && (auto.templates || t.automatic !== null)).map((t) => {
    const box = switchBox(t.automatic === true, `${t.title}، يُرسل وحده`); box.onchange = run(async () => { try { await change({ automatic: { [texts.find((x) => x.id === t.id).key]: box.checked } }); } catch (e) { box.checked = !box.checked; throw e; } });
    const ask = auto.templates && ['none', 'rejected', 'changed', 'advertising'].includes(t.status);
    return el('div', { className: 'line' }, el('div', {}, el('b', { textContent: t.title }), t.id === 'ask_rating' && el('div', { className: 'sub', textContent: 'بعد التسليم بثلاث ساعات، في وقت الدوام' }), auto.templates && el('div', { className: 'sub', textContent: states[t.status] + (t.reason ? ` (${t.reason})` : '') }), ask && button('أرسله للموافقة', run(async () => { await api(`external/automatic/templates/${t.id}?app=${auto.app}`, { method: 'POST' }); await again(); }), 'link')), t.automatic !== null && box); }))),
  rest.length > 0 && hint(`لم يُربط بعد: ${rest.join('، ')}. يُربط من منصتك.`)];
}
function textDialog(t) {
  const title = el('input', { value: t?.title || '', maxLength: 100, ariaLabel: 'العنوان' }); const body = el('textarea', { value: t?.body || '', maxLength: 1000, className: 'write', ariaLabel: 'النص' });
  const done = async () => { await loadTexts(); if (current) draw(); await showSettings(); };
  dialog(t ? 'عدّل النص' : 'نص جديد', showSettings, card(null, el('label', {}, 'العنوان', title), el('label', {}, 'النص', body), hint('اضغط كلمة لتضيفها. تمتلئ وحدها.'),
    el('div', { className: 'chips' }, ...variables.map((v) => button(v.replaceAll('_', ' '), () => { body.setRangeText(`{{${v}}}`, body.selectionStart, body.selectionEnd, 'end'); body.focus(); }, 'chip')))),
  button('احفظ', run(async () => { await api(t ? `external/ready-texts/${t.builtIn ? t.key : t.id}` : 'external/ready-texts', { method: t ? 'PUT' : 'POST', body: { title: title.value, body: body.value } }); await done(); })),
  t?.changed && button(t.builtIn ? 'ارجع إلى النص الأصلي' : 'احذف النص', run(async () => { await api(`external/ready-texts/${t.id}`, { method: 'DELETE' }); await done(); }), 'quiet'));
}
begin().catch((e) => { $('gate').classList.remove('hidden'); $('gate').textContent = e.status === 401 ? 'سجّل الدخول من منصتك ثم افتح الخارجية.' : e.status === 403 ? 'قسم الخارجية غير مفعّل لهذا المتجر.' : 'تعذر فتح الخارجية. حدّث الصفحة.'; });
