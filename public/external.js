// The external section. By hand: pick a customer, pick a text, and their app opens on this device.
// Automatic, when the store has connected a number: read and answer here, and the service sends.
const $ = (id) => document.getElementById(id);
const fragment = new URLSearchParams(location.hash.slice(1));
if (fragment.get('token')) { sessionStorage.setItem('staffToken', fragment.get('token')); history.replaceState(null, '', location.pathname + location.search); }
if (fragment.get('contact')) { sessionStorage.setItem('openNextContact', fragment.get('contact')); history.replaceState(null, '', location.pathname + location.search); }
const base = new URL('.', location.href).href;
let auto = null, timer; // the automatic side's settings, when the store uses it
let me, apps = [], texts = [], variables = [], current = null, chosen = { text: null, context: null }, unsure = null;

async function api(path, { method = 'GET', body, key } = {}) {
  const res = await fetch(new URL(`api/${path}`, base), { method, body: body && JSON.stringify(body), headers: { 'content-type': 'application/json', authorization: `Bearer ${sessionStorage.getItem('staffToken') || ''}`, ...(key && { 'idempotency-key': key }) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'FAILED'), { status: res.status });
  return data;
}
function el(tag, props = {}, ...children) { const e = Object.assign(document.createElement(tag), props); e.append(...children.filter((c) => c !== null && c !== undefined && c !== false)); return e; }
const words = { INVALID_ADDRESS: 'الرقم أو اسم الحساب غير صحيح.', INVALID_NAME: 'اكتب اسم الزبون.', BLANK_LEFT: 'أكمل الفراغ الباقي في النص أولاً.', EMPTY_BODY: 'اكتب الرسالة أولاً.', FORBIDDEN: 'هذه الخطوة لصاحب المتجر أو مديره.', VIEWER_CANNOT_WRITE: 'صلاحيتك للمشاهدة فقط.',
  UNKNOWN_VARIABLE: 'في النص فراغ لا نعرفه. استعمل الفراغات الظاهرة فقط.', INVALID_READY_TEXT: 'اكتب عنواناً ونصاً لا يزيد عن 1000 حرف.', BOTH_KNOWN_TO_PLATFORM: 'البطاقتان لحسابين مختلفين في المنصة، فلا تُدمجان.', NO_NUMBER: 'لم يظهر رقم هذا الزبون. أجبه من هنا.',
  WINDOW_CLOSED: 'مر أكثر من 24 ساعة على آخر رسالة من الزبون. اختر نصاً وافق عليه واتساب، أو راسله من هاتفك.', ASKED_TO_STOP: 'طلب الزبون إيقاف الرسائل. لا نراسله حتى يكتب لك من جديد.', NO_CONSENT: 'لم يوافق الزبون على رسائلك بعد.', TEMPLATE_NOT_APPROVED: 'لم يوافق واتساب على هذا النص بعد.', NO_CHANNEL: 'لم يُربط رقم واتساب للمتجر.',
  CHANNEL_STOPPED: 'توقف الإرسال التلقائي. راسله من هاتفك حتى يُصلح.', DAILY_LIMIT: 'بلغتم الحد اليومي للرسائل. راسله من هاتفك أو ارفع الحد من الإعدادات.', BLANK_AT_EDGE: 'لا يقبل واتساب نصاً يبدأ بفراغ أو ينتهي به. أضف كلمة قبله أو بعده.', ALREADY_SUBMITTED: 'هذا النص عند واتساب بالفعل.', INVALID_LIMIT: 'اكتب حداً يومياً من 1 إلى 100000.' };
// Why a message did not go, in a few words. The numbers are the app's own answers.
const why = { WINDOW_CLOSED: 'مرت 24 ساعة على آخر رسالة منه', ASKED_TO_STOP: 'طلب الزبون إيقاف الرسائل', NO_CONSENT: 'لم يوافق الزبون على رسائلك', TEMPLATE_NOT_APPROVED: 'لم يوافق واتساب على النص', BLANK_LEFT: 'في النص فراغ بلا معلومة', NO_CHANNEL: 'لا رقم مربوط', CHANNEL_STOPPED: 'توقف الإرسال التلقائي', DAILY_LIMIT: 'بلغتم الحد اليومي', SECTION_OFF: 'القسم التلقائي مغلق', TOO_LATE: 'تأخرت كثيراً', NO_ADDRESS: 'لا رقم للزبون',
  131026: 'هذا الرقم لا يستقبل واتساب', 131047: 'مرت 24 ساعة على آخر رسالة منه', 131049: 'منعها واتساب كي لا تكثر الرسائل عليه', 131042: 'مشكلة في الدفع عند ميتا', 131031: 'حساب واتساب موقوف', 368: 'حساب واتساب موقوف', 131048: 'قيّد واتساب الرقم بسبب بلاغات', 190: 'انتهى ربط الرقم', 0: 'انتهى ربط الرقم', 133010: 'الرقم غير مسجل' };
const because = (r) => why[r] || (r ? `رمز ${r}` : 'بلا سبب معروف');
const explain = (e) => alert(words[e.message] || 'تعذر إكمال الخطوة. حاول مرة ثانية.');
const run = (fn) => async (...a) => { try { await fn(...a); } catch (e) { explain(e); } };
const app = (id) => apps.find((a) => a.id === id) || { id, label: id };
const time = (d) => new Date(d).toLocaleString('ar-u-nu-latn', { day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' });
const canWrite = () => me.role !== 'viewer'; const manages = () => ['owner', 'admin'].includes(me.role);

async function begin() {
  me = await api('me');
  if (!me.sections.externalManual && !me.sections.externalAuto) throw Object.assign(new Error('SECTION_OFF'), { status: 403 });
  if (me.suspended) throw Object.assign(new Error('SUSPENDED'), { status: 403 });
  ({ apps } = await api('external/apps')); await loadTexts(); if (me.sections.externalAuto) auto = await api('external/automatic');
  $('app').classList.remove('hidden'); $('toInternal').classList.toggle('hidden', !me.sections.internal);
  $('addBtn').classList.toggle('hidden', !canWrite()); $('settingsBtn').classList.toggle('hidden', !manages());
  await loadList(); openNext();
  if (auto) { clearInterval(timer); timer = setInterval(() => { if (!document.hidden) refresh().catch(() => {}); }, 5000); }
}
if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.contact) { sessionStorage.setItem('openNextContact', e.data.contact); openNext(); } });
function openNext() { const id = sessionStorage.getItem('openNextContact'); if (!id || !me) return; sessionStorage.removeItem('openNextContact'); open(id).catch(() => {}); }
const loadTexts = async () => { ({ readyTexts: texts, variables } = await api('external/ready-texts')); };

async function loadList() {
  const { contacts } = await api(`external/contacts?limit=50&q=${encodeURIComponent($('q').value.trim())}`);
  $('list').replaceChildren(...(contacts.length ? contacts.map((c) => el('button', { className: `item${c.id === current?.id ? ' on' : ''}`, onclick: run(() => open(c.id)) },
    el('div', { className: 'row' }, el('b', { textContent: c.name }), ...[...new Set(c.apps)].map((a) => el('span', { className: 'tag', textContent: app(a).label })), c.held > 0 && el('span', { className: 'tag late', textContent: 'أرسلها بيدك' }), c.unread > 0 && el('span', { className: 'badge', textContent: c.unread })),
    el('div', { className: 'sub', textContent: c.message ? `${c.message.direction === 'out' ? 'المتجر: ' : ''}${c.message.body || (c.message.kind === 'picture' ? 'صورة' : 'رسالة')}` : c.last ? `${c.last.actorName} فتح ${app(c.last.app).label} · ${time(c.last.openedAt)}` : 'لم تُفتح له رسالة بعد' })))
    : [el('div', { className: 'empty', textContent: $('q').value ? 'لا نتيجة' : 'لا زبائن بعد. أضف أول زبون بزر +' })]));
}
$('q').oninput = () => { clearTimeout($('q').t); $('q').t = setTimeout(run(loadList), 300); };
$('back').onclick = () => { $('app').classList.remove('open'); current = null; };
async function refresh() { // while a person is writing, only the messages change under them
  await loadList(); const id = current?.id; if (!id) return; const next = await api(`external/contacts/${id}`); if (current?.id !== id) return;
  const changed = JSON.stringify([next.messages, next.accounts]) !== JSON.stringify([current.messages, current.accounts]); current = next; if (!changed) return; drawThread(); drawSend(); if (auto) await api(`external/contacts/${id}/read`, { method: 'POST' });
}

async function open(id, keep = false) {
  const draft = keep && $('text')?.value; current = await api(`external/contacts/${id}`);
  if (!keep) { chosen = { text: null, context: current.contexts[0]?.ref || null }; unsure = null; }
  $('title').textContent = current.name; $('moreBtn').classList.toggle('hidden', !canWrite()); $('app').classList.add('open'); draw();
  if (draft) { $('text').value = draft; checkBlanks(); }
  if (auto && current.messages.length) api(`external/contacts/${id}/read`, { method: 'POST' }).then(loadList).catch(() => {});
}
function draw() {
  const list = [el('div', { id: 'thread', className: 'thread', ariaLive: 'polite' })];
  if (unsure) list.push(el('div', { className: 'warn' }, el('b', { textContent: 'هل أرسلتها؟' }), el('div', { className: 'chips' },
    ...[['نعم، أرسلتها', true], ['لا', false]].map(([label, sent]) => el('button', { className: 'mini', textContent: label, onclick: run(async () => { await api(`external/log/${unsure.logId}`, { method: 'PATCH', body: { sent } }); unsure = null; await open(current.id, sent === false); }) }))),
    unsure.profileUrl && el('p', {}, 'لم تفتح المحادثة؟ ', el('a', { href: unsure.profileUrl, target: '_blank', rel: 'noopener', textContent: 'افتح حسابه' }))));
  if (canWrite()) {
    if (current.contexts.length) list.push(el('h2', { textContent: 'عن أي طلب؟' }), el('div', { className: 'chips' }, ...current.contexts.map((x) => el('button', { className: `plain${x.ref === chosen.context ? ' on' : ''}`, textContent: x.orderNumber, onclick: run(async () => { chosen.context = x.ref; if (chosen.text) await useText(chosen.text); else draw(); }) }))));
    list.push(el('h2', { textContent: 'ماذا تريد أن تقول؟' }), el('div', { className: 'chips' }, ...texts.map((t) => el('button', { className: `plain${t.id === chosen.text ? ' on' : ''}`, textContent: t.title, onclick: run(() => useText(t.id)) }))),
      el('p', {}, el('textarea', { id: 'text', className: 'write', maxLength: 1500, placeholder: 'اختر نصاً جاهزاً أو اكتب رسالتك', ariaLabel: 'نص الرسالة', oninput: checkBlanks })), el('div', { id: 'blank', className: 'warn hidden', role: 'status' }),
      el('div', { id: 'send' }), el('div', { className: 'go' }, ...(me.sections.externalManual ? current.accounts : []).filter((a) => a.address).map((a) => el('button', { className: ready(a) ? 'plain' : '', onclick: () => go(a), textContent: `${app(a.app).carriesText ? 'افتح' : 'انسخ النص وافتح'} ${app(a.app).label}${ready(a) ? ' على هاتفي' : ''}` })),
        !current.accounts.length && el('div', { className: 'warn', textContent: 'أضف رقمه أو حسابه لتراسله.' }), el('button', { className: 'plain', textContent: 'أضف رقماً أو حساباً', onclick: () => accountDialog() })));
  }
  if (current.log.length || !current.messages.length) list.push(el('h2', { textContent: 'ما فُتح له' }), ...(current.log.length ? current.log.map((l) => el('div', { className: 'line' }, el('div', { className: 'sub', textContent: [`${l.actorName} فتح ${app(l.app).label}`, time(l.openedAt), l.saidSent === true ? 'قال إنه أرسلها' : l.saidSent === false ? 'لم يرسلها' : null].filter(Boolean).join(' · ') }), el('p', { textContent: l.body })))
    : [el('div', { className: 'sub', textContent: 'لا شيء بعد' })]));
  $('card').replaceChildren(...list); drawThread(); drawSend();
}
// --- the automatic side ---
const ready = (a) => Boolean(auto?.channel && !auto.channel.stoppedReason && a.automatic);
const inWindow = (a) => a.replyUntil && new Date(a.replyUntil) > new Date();
const marks = { queued: 'تُرسل الآن', sending: 'تُرسل الآن', accepted: 'أُرسلت', sent: 'أُرسلت', delivered: 'وصلت', read: 'قُرئت', unknown: 'لا نعرف هل أُرسلت. اسأله قبل أن تعيدها' };
function drawThread() {
  $('thread')?.replaceChildren(...current.messages.map((m) => {
    const held = m.status === 'held'; const lost = m.status === 'failed';
    const b = el('div', { className: `msg${m.mine ? ' mine' : ''}${held || lost ? ' note' : ''}` }, el('small', { textContent: [m.mine ? m.actorName || 'تلقائي' : null, m.contextRef && `طلب ${current.contexts.find((x) => x.ref === m.contextRef)?.orderNumber || m.contextRef}`, time(m.createdAt)].filter(Boolean).join(' · ') }),
      m.picture && photo(m), m.body || (!m.picture && (m.loading ? 'صورة تصل الآن' : m.kind === 'picture' ? 'صورة لم تُفتح هنا. اطلبها مرة ثانية.' : m.kind === 'other' ? 'أرسل شيئاً لا يظهر هنا، مثل صوت أو ملف.' : '')),
      m.mine && el('small', { className: 'mark', textContent: held ? (m.reason === 'HANDLED' ? 'أُرسلت باليد أو تُركت' : `لم تُرسل: ${because(m.reason)}`) : lost ? `لم تصل: ${because(m.reason)}` : marks[m.status] }));
    if (held && m.reason !== 'HANDLED' && canWrite()) b.append(el('div', { className: 'chips' }, me.sections.externalManual && el('button', { className: 'mini', textContent: 'أرسلها بيدك', onclick: () => { $('text').value = m.body; chosen = { text: null, context: m.contextRef, held: m.id }; checkBlanks(); $('text').scrollIntoView({ block: 'center' }); } }),
      el('button', { className: 'mini plain', textContent: 'اتركها', onclick: run(async () => { await api(`external/messages/${m.id}/handled`, { method: 'POST' }); await refresh(); }) })));
    return b;
  }));
}
function photo(m) {
  const img = el('img', { alt: 'صورة من الزبون' }); const b = el('button', { type: 'button', className: 'photo', ariaLabel: 'كبّر الصورة' }, img); b.style.aspectRatio = `${m.picture.width} / ${Math.min(m.picture.height, m.picture.width * 1.4)}`;
  const load = async () => { try { let url = pictures.get(m.id); if (!url) { const res = await fetch(new URL(`api/external/pictures/${m.id}`, base), { headers: { authorization: `Bearer ${sessionStorage.getItem('staffToken') || ''}` } }); if (!res.ok) throw new Error(); url = URL.createObjectURL(await res.blob()); pictures.set(m.id, url); } img.src = url; b.onclick = () => { $('viewer').firstChild.src = url; $('viewer').showModal(); }; } catch { b.classList.add('lost'); b.textContent = 'لم تُفتح الصورة. اضغط لتحاول.'; b.onclick = () => { b.classList.remove('lost'); b.replaceChildren(img); load(); }; } };
  load(); return b;
}
const pictures = new Map(); $('viewer').onclick = () => $('viewer').close();
function drawSend() {
  if (!$('send') || !auto) return; const parts = [];
  if (auto.channel?.pretend) parts.push(el('p', { className: 'hint', textContent: 'تجربة وهمية: لا تصل أي رسالة إلى أحد.' }));
  if (auto.channel?.stoppedReason) parts.push(el('div', { className: 'warn', textContent: `توقف الإرسال التلقائي: ${because(auto.channel.stoppedReason)}. راسل زبائنك من هاتفك حتى يُصلح.` }));
  for (const a of current.accounts.filter(ready)) {
    const stopped = a.consent === false && !inWindow(a); const label = app(a.app).label;
    if (a.stoppedByCustomer) parts.push(el('div', { className: 'warn', textContent: 'طلب الزبون إيقاف الرسائل. لا تُرسل له إلا رداً على رسالة جديدة منه.' }));
    else if (inWindow(a)) parts.push(el('p', { className: 'hint', textContent: `تستطيع الرد بأي نص حتى ${time(a.replyUntil)}.` }));
    else if (a.consent !== true) parts.push(el('div', { className: 'warn' }, 'لا تُرسل له رسالة أولاً إلا إذا وافق. ', el('button', { className: 'mini', textContent: 'وافق الزبون', onclick: run(async () => { if (!confirm('هل قال لك الزبون إنه يوافق أن يراسله المتجر على واتساب؟')) return; await api(`external/contacts/${current.id}/accounts/${a.id}/consent`, { method: 'PUT', body: { consent: true } }); await refresh(); }) })));
    else parts.push(el('p', { className: 'hint', textContent: 'مرت 24 ساعة على آخر رسالة منه، أو لم يكتب لك بعد. اختر نصاً وافق عليه واتساب.' }));
    if (!stopped) parts.push(el('button', { className: 'wide', textContent: `أرسل على ${label}`, onclick: (e) => sendHere(a, e.currentTarget) }));
  }
  $('send').replaceChildren(...parts);
}
let sending = null;
async function sendHere(a, button) {
  const text = $('text').value.trim(); if (!text || /\{\{.*?\}\}/s.test(text)) { alert(words[text ? 'BLANK_LEFT' : 'EMPTY_BODY']); return; }
  const template = !inWindow(a); if (template && !(chosen.text && text === chosen.filled)) { alert('مرت 24 ساعة على آخر رسالة منه، فلا يُرسل الآن إلا نص جاهز كما هو. اختر واحداً ولا تغيره.'); return; }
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
  $('blank').classList.toggle('hidden', !left.length); $('blank').textContent = `اكتب بدل الفراغ: ${left.join('، ')}`;
}
function copy(text) { // must start inside the tap, before anything is awaited
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text).then(() => true, () => false);
  $('text').select(); return Promise.resolve(document.execCommand('copy'));
}
let attempt = null; // the same tap tried again after a lost connection is one line in the log
async function go(account) {
  const text = $('text').value.trim();
  if (!text || /\{\{.*?\}\}/s.test(text)) { alert(words[text ? 'BLANK_LEFT' : 'EMPTY_BODY']); $('text').focus(); return; }
  const same = attempt && attempt.text === text && attempt.account === account.id && attempt.context === chosen.context; if (!same) attempt = { text, account: account.id, context: chosen.context, key: crypto.randomUUID() };
  const copied = app(account.app).carriesText ? null : copy(text);
  const tab = window.open('', '_blank'); // opened now, inside the tap, or the browser blocks it
  try {
    const r = await api(`external/contacts/${current.id}/open`, { method: 'POST', key: attempt.key, body: { accountId: account.id, text, contextRef: chosen.context, heldId: chosen.held } });
    attempt = null; chosen.held = null; if (copied && !(await copied)) alert('لم يُنسخ النص وحده. انسخه بنفسك قبل أن تفتح المحادثة.');
    unsure = { logId: r.logId, profileUrl: r.profileUrl };
    if (tab) { tab.opener = null; tab.location.replace(r.url); } else location.assign(r.url);
    await open(current.id, true); loadList().catch(() => {});
  } catch (e) { tab?.close(); explain(e); }
}

function dialog(title, ...content) { $('dialogBody').replaceChildren(el('h1', { textContent: title, style: 'font-size:20px' }), ...content, el('p', {}, el('button', { className: 'plain', textContent: 'إغلاق', onclick: () => $('dialog').close() }))); if (!$('dialog').open) $('dialog').showModal(); }
function accountFields() {
  const pickApp = el('select', { ariaLabel: 'التطبيق' }, ...apps.map((a) => el('option', { value: a.id, textContent: a.label })));
  const label = el('label'); const address = el('input', { dir: 'ltr', autocomplete: 'off' }); const show = () => { const a = app(pickApp.value); label.textContent = `${a.addressLabel}، ${a.addressHint}`; address.ariaLabel = a.addressLabel; address.inputMode = a.id === 'whatsapp' ? 'tel' : 'text'; }; pickApp.onchange = show; show();
  return { nodes: [el('label', { textContent: 'التطبيق' }), pickApp, label, address], value: () => ({ app: pickApp.value, address: address.value }) };
}
$('addBtn').onclick = () => {
  const name = el('input', { maxLength: 200, ariaLabel: 'اسم الزبون' }); const f = accountFields();
  dialog('زبون جديد', el('label', { textContent: 'الاسم' }), name, ...f.nodes, el('p', {}, el('button', { textContent: 'حفظ', onclick: run(async () => {
    const r = await api('external/contacts', { method: 'POST', body: { name: name.value, ...f.value() } }); $('dialog').close(); if (r.existing) alert('هذا الرقم أو الحساب عنده بطاقة، وهذه هي.'); await loadList(); await open(r.contactId); }) })));
};
function accountDialog() {
  const f = accountFields(); const id = current.id;
  dialog('أضف رقماً أو حساباً', ...f.nodes, el('p', {}, el('button', { textContent: 'حفظ', onclick: run(async () => {
    const r = await api(`external/contacts/${id}/accounts`, { method: 'POST', body: f.value() });
    if (!r.heldBy) { $('dialog').close(); await open(id, true); await loadList(); return; }
    dialog('موجود على بطاقة أخرى', el('p', { textContent: `هذا الرقم أو الحساب على بطاقة «${r.heldBy.name}». هل هو الزبون نفسه؟` }), el('p', {}, el('button', { textContent: 'نعم، ادمج البطاقتين', onclick: run(async () => { await api(`external/contacts/${id}/merge`, { method: 'POST', body: { from: r.heldBy.contactId } }); $('dialog').close(); await open(id, true); await loadList(); }) })));
  }) })));
}
$('moreBtn').onclick = () => {
  const id = current.id; const name = el('input', { value: current.name, maxLength: 200, ariaLabel: 'الاسم' });
  dialog('البطاقة', el('label', { textContent: 'الاسم' }), name, el('p', {}, el('button', { textContent: 'حفظ الاسم', onclick: run(async () => { await api(`external/contacts/${id}`, { method: 'PATCH', body: { name: name.value } }); $('dialog').close(); await open(id, true); await loadList(); }) })),
    ...current.accounts.map((a) => el('div', { className: 'row line' }, el('b', {}, `${app(a.app).label}: `, el('bdi', { textContent: a.address })), el('button', { className: 'plain mini', textContent: 'إزالة', onclick: run(async () => { if (!confirm(`إزالة ${app(a.app).label} من البطاقة؟`)) return; await api(`external/contacts/${id}/accounts/${a.id}`, { method: 'DELETE' }); $('dialog').close(); await open(id, true); await loadList(); }) }))),
    manages() && el('p', {}, el('button', { className: 'plain', textContent: 'احذف الزبون وكل ما سُجل له', onclick: run(async () => { if (!confirm('تُحذف البطاقة وأرقامها وسجلها نهائياً. هل تحذفها؟')) return; await api(`external/contacts/${id}`, { method: 'DELETE' }); $('dialog').close(); $('back').click(); $('card').replaceChildren(); $('title').textContent = 'اختر زبوناً'; $('moreBtn').classList.add('hidden'); await loadList(); }) })));
};
$('settingsBtn').onclick = run(async () => {
  const { accounts } = await api('external/store-accounts'); if (auto) auto = await api('external/automatic');
  dialog('الإعدادات', el('h2', { textContent: 'النصوص الجاهزة' }), ...texts.map((t) => el('div', { className: 'row line' }, el('b', { textContent: t.title }), el('button', { className: 'plain mini', textContent: 'تعديل', onclick: () => textDialog(t) }))), el('p', {}, el('button', { className: 'plain', textContent: 'نص جديد', onclick: () => textDialog(null) })), ...(auto ? automaticSettings() : []),
    el('h2', { textContent: 'حسابات متجرك' }), el('p', { className: 'sub', style: 'white-space:normal', textContent: 'تظهر لزبائنك في صفحة المتجر ليكتبوا لك أولاً.' }), ...apps.flatMap((a) => { const i = el('input', { dir: 'ltr', value: accounts.find((x) => x.app === a.id)?.address || '', ariaLabel: a.label });
      return [el('label', { textContent: `${a.label}، ${a.addressHint}` }), el('div', { className: 'row' }, i, el('button', { className: 'mini', textContent: 'حفظ', onclick: run(async () => { i.value = (await api(`external/store-accounts/${a.id}`, { method: 'PUT', body: { address: i.value } })).address || ''; }) }))]; }));
});
const states = { none: 'لم يُرسل إلى واتساب بعد', pending: 'ينتظر موافقة واتساب', approved: 'وافق عليه واتساب', rejected: 'رفضه واتساب', paused: 'أوقفه واتساب مؤقتاً', changed: 'تغيّر بعد الموافقة، ويحتاج موافقة جديدة', advertising: 'عدّه واتساب إعلاناً وأجره أعلى، فلا يُرسل. غيّر النص' };
function automaticSettings() {
  const c = auto.channel; const again = async (next) => { auto = next; if (current) { drawThread(); drawSend(); } $('settingsBtn').click(); }; const out = [el('h2', { textContent: 'واتساب التلقائي' })];
  if (!c) return [...out, el('p', { className: 'hint', textContent: 'لم يُربط رقم واتساب لمتجرك بعد. يُربط من منصتك.' })];
  if (c.pretend) out.push(el('p', { className: 'hint', textContent: 'تجربة وهمية: لا تصل أي رسالة إلى أحد.' }));
  if (c.stoppedReason) out.push(el('div', { className: 'warn' }, `توقف الإرسال: ${because(c.stoppedReason)}. `, el('button', { className: 'mini', textContent: 'أصلحته، شغّله', onclick: run(async () => again(await api('external/automatic', { method: 'PUT', body: { resume: true } }))) })));
  const limit = el('input', { type: 'number', min: 1, max: 100000, value: c.dailyLimit, dir: 'ltr', ariaLabel: 'الحد اليومي' });
  out.push(el('p', { className: 'hint', textContent: `آخر 24 ساعة: ${auto.usedToday} من ${c.dailyLimit}. هذا الشهر: ${auto.month.charged} بأجر، و${auto.month.free} مجاناً.` }), el('label', { textContent: 'أكثر عدد يُرسل في 24 ساعة' }), el('div', { className: 'row' }, limit, el('button', { className: 'mini', textContent: 'حفظ', onclick: run(async () => again(await api('external/automatic', { method: 'PUT', body: { dailyLimit: Number(limit.value) } }))) })),
    el('label', { textContent: 'ما يُرسل وحده عند حدوثه' }), ...auto.texts.map((t) => { const box = el('input', { type: 'checkbox', checked: t.automatic === true, className: 'tick' }); box.onchange = run(async () => { try { auto = await api('external/automatic', { method: 'PUT', body: { automatic: { [texts.find((x) => x.id === t.id).key]: box.checked } } }); } catch (e) { box.checked = !box.checked; throw e; } });
      return el('div', { className: 'line' }, el('div', { className: 'row' }, el('b', { textContent: t.title }), t.automatic !== null && el('label', { className: 'switch' }, box, ' تلقائي'), ['none', 'rejected', 'changed', 'advertising'].includes(t.status) && el('button', { className: 'mini plain', textContent: 'أرسله للموافقة', onclick: run(async () => again(await api(`external/automatic/templates/${t.id}`, { method: 'POST' }))) })), el('div', { className: 'sub', style: 'white-space:normal', textContent: states[t.status] + (t.reason ? ` (${t.reason})` : '') })); }));
  return out;
}
function textDialog(t) {
  const title = el('input', { value: t?.title || '', maxLength: 100, ariaLabel: 'العنوان' }); const body = el('textarea', { value: t?.body || '', maxLength: 1000, className: 'write', ariaLabel: 'النص' });
  const done = async () => { await loadTexts(); if (current) draw(); $('settingsBtn').click(); };
  dialog(t ? 'تعديل النص' : 'نص جديد', el('label', { textContent: 'العنوان' }), title, el('label', { textContent: 'النص' }), body, el('p', { className: 'sub', textContent: 'اضغط لإضافة فراغ يمتلئ وحده' }),
    el('div', { className: 'chips' }, ...variables.map((v) => el('button', { className: 'plain mini', textContent: v.replaceAll('_', ' '), onclick: () => { body.setRangeText(`{{${v}}}`, body.selectionStart, body.selectionEnd, 'end'); body.focus(); } }))),
    el('p', { className: 'chips' }, el('button', { textContent: 'حفظ', onclick: run(async () => { await api(t ? `external/ready-texts/${t.builtIn ? t.key : t.id}` : 'external/ready-texts', { method: t ? 'PUT' : 'POST', body: { title: title.value, body: body.value } }); await done(); }) }),
      t?.changed && el('button', { className: 'plain', textContent: t.builtIn ? 'أعد النص الأصلي' : 'احذف النص', onclick: run(async () => { await api(`external/ready-texts/${t.id}`, { method: 'DELETE' }); await done(); }) })));
}
begin().catch((e) => { $('gate').classList.remove('hidden'); $('gate').textContent = e.status === 401 ? 'سجّل الدخول من منصتك ثم افتح الخارجية.' : e.status === 403 ? 'قسم الخارجية غير مفعّل لهذا المتجر.' : 'تعذر فتح الخارجية. حدّث الصفحة.'; });
