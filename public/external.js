// The external section by hand: pick a customer, pick a text, and their app opens on this device.
const $ = (id) => document.getElementById(id);
const fragment = new URLSearchParams(location.hash.slice(1));
if (fragment.get('token')) { sessionStorage.setItem('staffToken', fragment.get('token')); history.replaceState(null, '', location.pathname + location.search); }
const base = new URL('.', location.href).href;
let me, apps = [], texts = [], variables = [], current = null, chosen = { text: null, context: null }, unsure = null;

async function api(path, { method = 'GET', body, key } = {}) {
  const res = await fetch(new URL(`api/${path}`, base), { method, body: body && JSON.stringify(body), headers: { 'content-type': 'application/json', authorization: `Bearer ${sessionStorage.getItem('staffToken') || ''}`, ...(key && { 'idempotency-key': key }) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'FAILED'), { status: res.status });
  return data;
}
function el(tag, props = {}, ...children) { const e = Object.assign(document.createElement(tag), props); e.append(...children.filter((c) => c !== null && c !== undefined && c !== false)); return e; }
const words = { INVALID_ADDRESS: 'الرقم أو اسم الحساب غير صحيح.', INVALID_NAME: 'اكتب اسم الزبون.', BLANK_LEFT: 'أكمل الفراغ الباقي في النص أولاً.', EMPTY_BODY: 'اكتب الرسالة أولاً.', FORBIDDEN: 'هذه الخطوة لصاحب المتجر أو مديره.', VIEWER_CANNOT_WRITE: 'صلاحيتك للمشاهدة فقط.',
  UNKNOWN_VARIABLE: 'في النص فراغ لا نعرفه. استعمل الفراغات الظاهرة فقط.', INVALID_READY_TEXT: 'اكتب عنواناً ونصاً لا يزيد عن 1000 حرف.', BOTH_KNOWN_TO_PLATFORM: 'البطاقتان لحسابين مختلفين في المنصة، فلا تُدمجان.' };
const explain = (e) => alert(words[e.message] || 'تعذر إكمال الخطوة. حاول مرة ثانية.');
const run = (fn) => async (...a) => { try { await fn(...a); } catch (e) { explain(e); } };
const app = (id) => apps.find((a) => a.id === id) || { id, label: id };
const time = (d) => new Date(d).toLocaleString('ar-u-nu-latn', { day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' });
const canWrite = () => me.role !== 'viewer'; const manages = () => ['owner', 'admin'].includes(me.role);

async function begin() {
  me = await api('me');
  if (!me.sections.externalManual) throw Object.assign(new Error('SECTION_OFF'), { status: 403 });
  if (me.suspended) throw Object.assign(new Error('SUSPENDED'), { status: 403 });
  ({ apps } = await api('external/apps')); await loadTexts();
  $('app').classList.remove('hidden'); $('toInternal').classList.toggle('hidden', !me.sections.internal);
  $('addBtn').classList.toggle('hidden', !canWrite()); $('settingsBtn').classList.toggle('hidden', !manages());
  await loadList();
}
const loadTexts = async () => { ({ readyTexts: texts, variables } = await api('external/ready-texts')); };

async function loadList() {
  const { contacts } = await api(`external/contacts?limit=50&q=${encodeURIComponent($('q').value.trim())}`);
  $('list').replaceChildren(...(contacts.length ? contacts.map((c) => el('button', { className: `item${c.id === current?.id ? ' on' : ''}`, onclick: run(() => open(c.id)) },
    el('div', { className: 'row' }, el('b', { textContent: c.name }), ...[...new Set(c.apps)].map((a) => el('span', { className: 'tag', textContent: app(a).label }))),
    el('div', { className: 'sub', textContent: c.last ? `${c.last.actorName} فتح ${app(c.last.app).label} · ${time(c.last.openedAt)}` : 'لم تُفتح له رسالة بعد' })))
    : [el('div', { className: 'empty', textContent: $('q').value ? 'لا نتيجة' : 'لا زبائن بعد. أضف أول زبون بزر +' })]));
}
$('q').oninput = () => { clearTimeout($('q').t); $('q').t = setTimeout(run(loadList), 300); };
$('back').onclick = () => { $('app').classList.remove('open'); current = null; };

async function open(id, keep = false) {
  const draft = keep && $('text')?.value; current = await api(`external/contacts/${id}`);
  if (!keep) { chosen = { text: null, context: current.contexts[0]?.ref || null }; unsure = null; }
  $('title').textContent = current.name; $('moreBtn').classList.toggle('hidden', !canWrite()); $('app').classList.add('open'); draw();
  if (draft) { $('text').value = draft; checkBlanks(); }
}
function draw() {
  const list = [];
  if (unsure) list.push(el('div', { className: 'warn' }, el('b', { textContent: 'هل أرسلتها؟' }), el('div', { className: 'chips' },
    ...[['نعم، أرسلتها', true], ['لا', false]].map(([label, sent]) => el('button', { className: 'mini', textContent: label, onclick: run(async () => { await api(`external/log/${unsure.logId}`, { method: 'PATCH', body: { sent } }); unsure = null; await open(current.id, sent === false); }) }))),
    unsure.profileUrl && el('p', {}, 'لم تفتح المحادثة؟ ', el('a', { href: unsure.profileUrl, target: '_blank', rel: 'noopener', textContent: 'افتح حسابه' }))));
  if (canWrite()) {
    if (current.contexts.length) list.push(el('h2', { textContent: 'عن أي طلب؟' }), el('div', { className: 'chips' }, ...current.contexts.map((x) => el('button', { className: `plain${x.ref === chosen.context ? ' on' : ''}`, textContent: x.orderNumber, onclick: run(async () => { chosen.context = x.ref; if (chosen.text) await useText(chosen.text); else draw(); }) }))));
    list.push(el('h2', { textContent: 'ماذا تريد أن تقول؟' }), el('div', { className: 'chips' }, ...texts.map((t) => el('button', { className: `plain${t.id === chosen.text ? ' on' : ''}`, textContent: t.title, onclick: run(() => useText(t.id)) }))),
      el('p', {}, el('textarea', { id: 'text', className: 'write', maxLength: 1500, placeholder: 'اختر نصاً جاهزاً أو اكتب رسالتك', ariaLabel: 'نص الرسالة', oninput: checkBlanks })), el('div', { id: 'blank', className: 'warn hidden', role: 'status' }),
      el('div', { className: 'go' }, ...current.accounts.map((a) => el('button', { onclick: () => go(a), textContent: `${app(a.app).carriesText ? 'افتح' : 'انسخ النص وافتح'} ${app(a.app).label}` })),
        !current.accounts.length && el('div', { className: 'warn', textContent: 'أضف رقمه أو حسابه لتراسله.' }), el('button', { className: 'plain', textContent: 'أضف رقماً أو حساباً', onclick: () => accountDialog() })));
  }
  list.push(el('h2', { textContent: 'ما فُتح له' }), ...(current.log.length ? current.log.map((l) => el('div', { className: 'line' }, el('div', { className: 'sub', textContent: [`${l.actorName} فتح ${app(l.app).label}`, time(l.openedAt), l.saidSent === true ? 'قال إنه أرسلها' : l.saidSent === false ? 'لم يرسلها' : null].filter(Boolean).join(' · ') }), el('p', { textContent: l.body })))
    : [el('div', { className: 'sub', textContent: 'لا شيء بعد' })]));
  $('card').replaceChildren(...list);
}
async function useText(id) {
  const { text } = await api(`external/contacts/${current.id}/preview`, { method: 'POST', body: { readyTextId: id, contextRef: chosen.context } });
  chosen.text = id; draw(); $('text').value = text; checkBlanks();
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
    const r = await api(`external/contacts/${current.id}/open`, { method: 'POST', key: attempt.key, body: { accountId: account.id, text, contextRef: chosen.context } });
    attempt = null; if (copied && !(await copied)) alert('لم يُنسخ النص وحده. انسخه بنفسك قبل أن تفتح المحادثة.');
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
  const { accounts } = await api('external/store-accounts');
  dialog('الإعدادات', el('h2', { textContent: 'النصوص الجاهزة' }), ...texts.map((t) => el('div', { className: 'row line' }, el('b', { textContent: t.title }), el('button', { className: 'plain mini', textContent: 'تعديل', onclick: () => textDialog(t) }))), el('p', {}, el('button', { className: 'plain', textContent: 'نص جديد', onclick: () => textDialog(null) })),
    el('h2', { textContent: 'حسابات متجرك' }), el('p', { className: 'sub', style: 'white-space:normal', textContent: 'تظهر لزبائنك في صفحة المتجر ليكتبوا لك أولاً.' }), ...apps.flatMap((a) => { const i = el('input', { dir: 'ltr', value: accounts.find((x) => x.app === a.id)?.address || '', ariaLabel: a.label });
      return [el('label', { textContent: `${a.label}، ${a.addressHint}` }), el('div', { className: 'row' }, i, el('button', { className: 'mini', textContent: 'حفظ', onclick: run(async () => { i.value = (await api(`external/store-accounts/${a.id}`, { method: 'PUT', body: { address: i.value } })).address || ''; }) }))]; }));
});
function textDialog(t) {
  const title = el('input', { value: t?.title || '', maxLength: 100, ariaLabel: 'العنوان' }); const body = el('textarea', { value: t?.body || '', maxLength: 1000, className: 'write', ariaLabel: 'النص' });
  const done = async () => { await loadTexts(); if (current) draw(); $('settingsBtn').click(); };
  dialog(t ? 'تعديل النص' : 'نص جديد', el('label', { textContent: 'العنوان' }), title, el('label', { textContent: 'النص' }), body, el('p', { className: 'sub', textContent: 'اضغط لإضافة فراغ يمتلئ وحده' }),
    el('div', { className: 'chips' }, ...variables.map((v) => el('button', { className: 'plain mini', textContent: v.replaceAll('_', ' '), onclick: () => { body.setRangeText(`{{${v}}}`, body.selectionStart, body.selectionEnd, 'end'); body.focus(); } }))),
    el('p', { className: 'chips' }, el('button', { textContent: 'حفظ', onclick: run(async () => { await api(t ? `external/ready-texts/${t.builtIn ? t.key : t.id}` : 'external/ready-texts', { method: t ? 'PUT' : 'POST', body: { title: title.value, body: body.value } }); await done(); }) }),
      t?.changed && el('button', { className: 'plain', textContent: t.builtIn ? 'أعد النص الأصلي' : 'احذف النص', onclick: run(async () => { await api(`external/ready-texts/${t.id}`, { method: 'DELETE' }); await done(); }) })));
}
begin().catch((e) => { $('gate').classList.remove('hidden'); $('gate').textContent = e.status === 401 ? 'سجّل الدخول من منصتك ثم افتح الخارجية.' : e.status === 403 ? 'قسم الخارجية غير مفعّل لهذا المتجر.' : 'تعذر فتح الخارجية. حدّث الصفحة.'; });
