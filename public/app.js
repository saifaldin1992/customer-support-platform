// Staff inbox. The host platform opens this page with a staff token in the address fragment (#token=...),
// which browsers never send to a server; it is moved to this tab's memory at once.
import { toJpeg } from './picture.js';
const $ = (id) => document.getElementById(id);
const fragment = new URLSearchParams(location.hash.slice(1));
if (fragment.get('token')) { sessionStorage.setItem('staffToken', fragment.get('token')); history.replaceState(null, '', location.pathname + location.search); }
if (fragment.get('conversation')) { sessionStorage.setItem('openNext', fragment.get('conversation')); history.replaceState(null, '', location.pathname + location.search); }
const base = new URL('.', location.href).href;
let picture = null; // the picture waiting to be sent, and its id once it is uploaded
let me, members = [], kind, current = null, lastSeq = 0, note = false, timer;

const bearer = () => ({ authorization: `Bearer ${sessionStorage.getItem('staffToken') || ''}` });
async function api(path, { method = 'GET', body, key } = {}) {
  const res = await fetch(new URL(path, base), { method, body: body instanceof Blob ? body : body && JSON.stringify(body), headers: { 'content-type': body instanceof Blob ? body.type : 'application/json', ...bearer(), ...(key && { 'idempotency-key': key }) } });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { signIn(); throw new Error('SIGNED_OUT'); }
  if (!res.ok) throw Object.assign(new Error(data.error || 'FAILED'), { status: res.status });
  return data;
}
// Text from people always goes in as text, never as HTML.
function el(tag, props = {}, ...children) { const e = Object.assign(document.createElement(tag), props); e.append(...children.filter((c) => c !== null && c !== undefined && c !== false)); return e; }
const errors = { VIEWER_CANNOT_WRITE: 'صلاحيتك للمشاهدة فقط', FORBIDDEN: 'هذه الخطوة ليست ضمن صلاحيتك', CONVERSATION_NOT_FOUND: 'لم تعد هذه المحادثة متاحة لك', BODY_TOO_LARGE: 'الصورة كبيرة جداً. اختر صورة أصغر.', INVALID_HOURS: 'اختر يوماً واحداً على الأقل، ووقت البداية والنهاية لكل يوم.', AWAY_TEXT_TOO_LONG: 'اجعل الرد التلقائي أقصر من 500 حرف.',
  UNKNOWN_VARIABLE: 'في النص فراغ لا نعرفه. استعمل الفراغات الظاهرة فقط.', INVALID_READY_TEXT: 'اكتب عنواناً ونصاً لا يزيد عن 1000 حرف.' };
const explain = (e) => { if (e.message !== 'SIGNED_OUT') alert(errors[e.message] || 'تعذر إكمال الخطوة. حاول مرة ثانية.'); };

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

const TABS = { member: [['customer', 'الزبائن'], ['support', 'المنصة'], ['team', 'الفريق']], platform: [['support', 'المتاجر'], ['customer', 'مُصعّدة'], ['team', 'الفريق']] };
async function begin() {
  me = await api('api/me');
  if (!me.sections.internal) { location.replace(new URL('external', base)); return; }
  $('toExternal').classList.toggle('hidden', !(me.sections.externalManual || me.sections.externalAuto) || me.suspended); members = (await api('api/members')).members;
  $('signin').classList.add('hidden'); $('app').classList.remove('hidden'); $('tenant').textContent = me.tenantName;
  const tabs = me.suspended ? TABS.member.slice(1, 2) : TABS[me.side];
  $('tabs').replaceChildren(...tabs.map(([k, label]) => el('button', { textContent: label, onclick: () => pick(k), id: `tab-${k}` })));
  pick(tabs[0][0]); keepNotifications(); openNext();
  clearInterval(timer); timer = setInterval(() => { if (!document.hidden) refresh().catch(() => {}); }, 5000);
}
function pick(k) { kind = k; for (const b of $('tabs').children) b.classList.toggle('plain', b.id !== `tab-${k}`); loadList().catch(explain); }
const refresh = async () => { await loadList(); if (current) await loadMessages(); };

const topics = { account: 'الحساب والمال', operations: 'تشغيل المتجر' };
const titleOf = (c) => c.customerName || c.title || (c.kind === 'support' ? [topics[c.topic], c.store].filter(Boolean).join(' · ') : c.kind === 'team' ? 'محادثة مباشرة' : 'زبون');
async function loadList() {
  const wanted = kind; const { conversations } = await api(`api/conversations?kind=${kind}&limit=50&q=${encodeURIComponent($('q').value.trim())}`);
  if (wanted !== kind) return;
  $('list').replaceChildren(...(conversations.length ? conversations.map((c) => el('button', { className: `item${c.id === current?.id ? ' on' : ''}`, onclick: () => open(c) },
    el('div', { className: 'row' }, el('b', { textContent: titleOf(c) }), c.slaBreached && c.status !== 'closed' && el('span', { className: 'tag late', textContent: 'متأخر' }), c.escalated && el('span', { className: 'tag', textContent: 'مُصعّدة' }),
      c.status === 'closed' && el('span', { className: 'tag', textContent: 'مغلقة' }), c.rating && el('span', { className: 'tag', textContent: `${c.rating.score} من 5` }), c.unread > 0 && el('span', { className: 'badge', textContent: c.unread })),
    el('div', { className: 'sub', textContent: [c.store, c.contextRef && `طلب ${c.contextRef}`, c.lastMessage && `${c.lastMessage.senderName}: ${c.lastMessage.body || 'صورة'}`].filter(Boolean).join(' · ') || 'لا رسائل بعد' })))
    : [el('div', { className: 'empty', textContent: 'لا محادثات هنا بعد' })]));
  if (current) { const c = conversations.find((x) => x.id === current.id); if (c) { current = c; tools(); } }
}
$('q').oninput = () => { clearTimeout($('q').t); $('q').t = setTimeout(() => loadList().catch(explain), 300); };

async function open(c) {
  current = c; lastSeq = 0; note = false; dropPicture(); showReplies(false); forget(); $('text').value = ''; $('readyBtn').classList.toggle('hidden', c.kind !== 'customer'); $('msgs').replaceChildren(); $('title').textContent = titleOf(c);
  $('app').classList.add('open'); $('form').classList.toggle('hidden', me.role === 'viewer' && c.kind !== 'team'); $('noteBtn').classList.toggle('hidden', c.kind === 'team'); showNote(); tools();
  await loadMessages().catch(explain); loadList().catch(() => {});
}
$('back').onclick = () => { $('app').classList.remove('open'); current = null; };
function tools() {
  const own = !current.store; const customer = current.kind === 'customer';
  $('tools').classList.toggle('hidden', current.kind === 'team' || me.role === 'viewer' || (customer && !own));
  $('assign').classList.toggle('hidden', !own || !customer);
  $('assign').replaceChildren(el('option', { value: '', textContent: 'بلا مسؤول' }), ...members.map((m) => el('option', { value: m.id, textContent: m.name, selected: m.id === current.assignedTo })));
  $('rating')?.remove(); if (current.rating) $('tools').append(el('span', { id: 'rating', className: 'tag', textContent: [`قيّم الزبون: ${current.rating.score} من 5`, current.rating.comment].filter(Boolean).join(' · ') }));
  $('closeBtn').textContent = current.status === 'closed' ? 'إعادة فتح' : 'إغلاق';
  $('escalateBtn').classList.toggle('hidden', !own || !customer || me.side !== 'member' || (current.escalated && !['owner', 'admin'].includes(me.role)));
  $('escalateBtn').textContent = current.escalated ? 'إلغاء التصعيد' : 'تصعيد للمنصة';
}
const change = async (body) => { try { await api(`api/conversations/${current.id}`, { method: 'PATCH', body }); await loadList(); } catch (e) { explain(e); tools(); } };
$('assign').onchange = () => change({ assignedTo: $('assign').value || null });
$('closeBtn').onclick = () => change({ status: current.status === 'closed' ? 'open' : 'closed' });
$('escalateBtn').onclick = () => { if (current.escalated || confirm('سيقرأ فريق المنصة هذه المحادثة كلها ما عدا ملاحظاتكم الداخلية. هل تصعّدها؟')) change({ escalated: !current.escalated }); };

async function loadMessages() {
  const id = current.id; const { messages } = await api(`api/conversations/${id}/messages?limit=100${lastSeq ? `&after=${lastSeq}` : ''}`);
  if (current?.id !== id) return;
  const fresh = messages.filter((m) => m.sequenceNumber > lastSeq); if (!fresh.length) return;
  lastSeq = fresh.at(-1).sequenceNumber;
  $('msgs').append(...fresh.map((m) => el('div', { className: `msg${m.mine ? ' mine' : ''}${m.note ? ' note' : ''}` },
    el('small', { textContent: [m.note && 'ملاحظة داخلية', m.senderSide === 'system' ? 'رد تلقائي' : m.mine ? null : m.senderName, new Date(m.createdAt).toLocaleTimeString('ar-u-nu-latn', { hour: 'numeric', minute: '2-digit' })].filter(Boolean).join(' · ') }), m.picture && photo(m.picture), m.body)));
  $('msgs').scrollTop = $('msgs').scrollHeight;
  if (!document.hidden) await api(`api/conversations/${id}/read`, { method: 'POST', body: { seq: lastSeq } });
}
function showNote() { $('noteBtn').classList.toggle('plain', !note); $('noteBtn').setAttribute('aria-pressed', note); $('text').placeholder = note ? 'ملاحظة يراها فريقك فقط' : 'اكتب رسالتك'; }
$('noteBtn').onclick = () => { note = !note; showNote(); $('text').focus(); };
$('text').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(min-width:769px)').matches) { e.preventDefault(); $('form').requestSubmit(); } };
let pending = null; // keeps the key of a try that failed, so sending it again cannot create it twice
$('form').onsubmit = async (e) => {
  e.preventDefault(); const body = $('text').value.trim(); if ((!body && !picture) || $('form').busy) return;
  if (!note && LEFT.test(body)) { alert('أكمل الفراغ الباقي بين القوسين {{ }} أولاً.'); return; }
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
  const img = el('img', { alt: 'صورة' }); const b = el('button', { className: 'photo', type: 'button', ariaLabel: 'كبّر الصورة' }, img);
  b.style.aspectRatio = `${width} / ${Math.min(height, width * 1.4)}`;
  b.load = async () => {
    try { const res = await fetch(new URL(`api/pictures/${id}`, base), { headers: bearer() }); if (!res.ok) throw new Error(); img.src = URL.createObjectURL(await res.blob()); shown.push(img.src); b.classList.remove('lost'); b.replaceChildren(img); b.onclick = () => { $('viewer').firstChild.src = img.src; $('viewer').showModal(); }; }
    catch { b.classList.add('lost'); b.textContent = 'لم تُفتح الصورة. اضغط لتحاول.'; b.onclick = b.load; }
  };
  near.observe(b); return b;
}
$('viewer').onclick = () => $('viewer').close();
$('pictureBtn').onclick = () => $('file').click();
$('file').onchange = async () => {
  const [file] = $('file').files; $('file').value = ''; if (!file) return; const id = current?.id;
  try { const blob = await toJpeg(file); if (current?.id !== id) return; dropPicture(); picture = blob; $('attachedImg').src = URL.createObjectURL(blob); $('attached').classList.remove('hidden'); }
  catch (e) { alert(errors[e.message] || 'لا يستطيع هذا الجهاز فتح هذه الصورة. جرّب صورة أخرى.'); }
};
function dropPicture() { picture = null; if ($('attachedImg').src) URL.revokeObjectURL($('attachedImg').src); $('attachedImg').removeAttribute('src'); $('attached').classList.add('hidden'); }
$('dropPicture').onclick = dropPicture;

// Ready replies: a tap writes one in the box, and nothing is sent until the person sends it.
const LEFT = /\{\{\s*[^{}]*?\s*\}\}/;
function showReplies(on) { $('replies').classList.toggle('hidden', !on); $('readyBtn').setAttribute('aria-expanded', on); $('readyBtn').classList.toggle('plain', !on); }
$('readyBtn').onclick = async () => {
  if (!$('replies').classList.contains('hidden')) return showReplies(false);
  const { id } = current;
  try {
    const { readyTexts } = await api(`api/conversations/${id}/replies`); if (current?.id !== id) return;
    $('replies').replaceChildren(...readyTexts.map((r) => el('button', { type: 'button', className: 'plain mini', textContent: r.title, onclick: () => { const t = $('text'); t.value = [t.value.trim(), r.text].filter(Boolean).join('\n'); grow(); showReplies(false); t.focus(); } })));
    showReplies(true);
  } catch (e) { explain(e); }
};
const grow = () => { const t = $('text'); t.style.height = '44px'; t.style.height = `${Math.min(t.scrollHeight + 2, 160)}px`; };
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
if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.conversation) { sessionStorage.setItem('openNext', e.data.conversation); openNext(); } });
async function openNext() {
  const id = sessionStorage.getItem('openNext'); if (!id || !me) return; sessionStorage.removeItem('openNext');
  try { const [c] = (await api(`api/conversations?id=${encodeURIComponent(id)}`)).conversations; if (!c) return; if ($(`tab-${c.kind}`)) pick(c.kind); await open(c); } catch { /* the inbox stays open */ }
}

// Settings: this device for everyone, hours and ready replies for managers.
const DAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const attempt = (fn) => async () => { try { await fn(); } catch (e) { explain(e); } };
$('settingsBtn').onclick = attempt(showSettings);
async function showSettings() {
  const f = $('dialogForm'); const parts = [el('h1', { textContent: 'الإعدادات' })]; const manager = ['owner', 'admin'].includes(me.role) && !me.suspended;
  const button = (textContent, onclick, className = '') => el('button', { type: 'button', textContent, onclick, className });
  parts.push(el('h2', { textContent: 'الإشعارات على هذا الجهاز' }));
  const sub = me.pushKey ? await device().catch(() => null) : null;
  if (!me.pushKey) parts.push(el('p', { className: 'hint', textContent: 'الإشعارات غير مشغّلة في هذه المنصة بعد.' }));
  else if (!canNotify()) parts.push(el('p', { className: 'hint', textContent: onApple ? 'على آيفون: اضغط زر المشاركة، ثم «إضافة إلى الشاشة الرئيسية»، وافتح الرسائل من أيقونتها.' : 'هذا المتصفح لا يدعم الإشعارات.' }));
  else if (Notification.permission === 'denied') parts.push(el('p', { className: 'hint', textContent: 'الإشعارات ممنوعة لهذه الصفحة. اسمح بها من إعدادات المتصفح.' }));
  else if (sub) parts.push(el('p', { className: 'hint', textContent: 'تصلك إشارة عند كل رسالة جديدة، بلا نصها.' }), button('أوقفها على هذا الجهاز', attempt(async () => { await turnOff(); await showSettings(); }), 'plain'));
  else parts.push(el('p', { className: 'hint', textContent: 'تصلك إشارة عند كل رسالة جديدة والصفحة مغلقة. لا يظهر نص الرسالة.' }), button('شغّل الإشعارات', attempt(async () => { await turnOn(); await showSettings(); })));
  if (manager) {
    const [{ hours, defaultAwayText }, { readyTexts, variables }] = [await api('api/hours'), await api('api/ready-texts')];
    if (me.side === 'member') {
      const box = el('input', { type: 'checkbox', checked: Boolean(hours), style: 'width:20px;height:20px;min-height:0;vertical-align:middle' });
      const rows = DAYS.map((name, i) => { const d = hours ? hours.days[i] : ['09:00', '22:00']; const on = el('input', { type: 'checkbox', checked: Boolean(d) }); const [a, b] = [0, 1].map((k) => el('input', { type: 'time', value: d?.[k] || ['09:00', '22:00'][k], ariaLabel: `${name}: ${k ? 'إلى' : 'من'}` })); const show = () => { a.disabled = b.disabled = !on.checked; }; on.onchange = show; show(); return { row: el('div', { className: 'day' }, el('label', {}, on, ` ${name}`), a, b), read: () => (on.checked ? [a.value, b.value] : null) }; });
      const away = el('textarea', { maxLength: 500, style: 'height:88px', value: hours?.awayText || '', placeholder: defaultAwayText, ariaLabel: 'الرد خارج الدوام' });
      const more = el('div', { className: hours ? '' : 'hidden' }, ...rows.map((r) => r.row), el('label', { textContent: 'رد واحد يصل الزبون خارج الدوام' }), away); box.onchange = () => more.classList.toggle('hidden', !box.checked);
      const saved = el('span', { className: 'hint', role: 'status' });
      parts.push(el('h2', { textContent: 'ساعات الدوام' }), el('label', {}, box, ' للمتجر ساعات دوام'), more, el('p', { className: 'row' }, button('احفظ الدوام', attempt(async () => {
        await api('api/hours', { method: 'PUT', body: { hours: box.checked ? { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, days: rows.map((r) => r.read()), awayText: away.value } : null } }); saved.textContent = 'حُفظ';
      })), saved));
    }
    parts.push(el('h2', { textContent: 'الردود الجاهزة' }), ...readyTexts.map((r) => el('div', { className: 'line row' }, el('b', { textContent: r.title }), button('تعديل', () => editReply(r, variables), 'plain mini'))), el('p', {}, button('رد جديد', () => editReply(null, variables), 'plain')));
  }
  f.replaceChildren(...parts, el('p', {}, el('button', { value: '', className: 'plain', textContent: 'رجوع' })));
  $('dialog').onclose = null; if (!$('dialog').open) $('dialog').showModal();
}
function editReply(r, variables) {
  const title = el('input', { maxLength: 100, value: r?.title || '', ariaLabel: 'العنوان' }); const body = el('textarea', { maxLength: 1000, className: 'write', value: r?.body || '', ariaLabel: 'النص' });
  const save = attempt(async () => { await api(r ? `api/ready-texts/${r.key || r.id}` : 'api/ready-texts', { method: r ? 'PUT' : 'POST', body: { title: title.value, body: body.value } }); await showSettings(); });
  const remove = attempt(async () => { await api(`api/ready-texts/${r.id}`, { method: 'DELETE' }); await showSettings(); });
  const button = (textContent, onclick, className = '') => el('button', { type: 'button', textContent, onclick, className });
  $('dialogForm').replaceChildren(el('h1', { textContent: r ? 'تعديل الرد' : 'رد جديد' }), el('label', { textContent: 'العنوان' }), title, el('label', { textContent: 'النص' }), body,
    el('p', { className: 'hint', textContent: 'اضغط كلمة لتمتلئ وحدها من المحادثة:' }), el('div', { className: 'chips' }, ...variables.map((v) => button(v.replaceAll('_', ' '), () => { body.setRangeText(`{{${v}}}`, body.selectionStart, body.selectionEnd, 'end'); body.focus(); }, 'plain mini'))),
    el('p', { className: 'row' }, button('حفظ', save), r?.changed && button(r.builtIn ? 'أعد النص الأصلي' : 'حذف', remove, 'plain'), button('رجوع', attempt(showSettings), 'plain')));
}

$('newBtn').onclick = async () => {
  const f = $('dialogForm'); const add = (...n) => f.append(...n); f.replaceChildren();
  let read;
  const title = el('input', { maxLength: 200, ariaLabel: 'العنوان' });
  if (kind === 'team') {
    const boxes = members.filter((m) => m.id !== me.userId).map((m) => { const i = el('input', { type: 'checkbox', value: m.id, style: 'width:auto;min-height:0' }); add(el('label', {}, i, ` ${m.name}`)); return i; });
    add(el('label', { textContent: 'اسم الغرفة، واتركه فارغاً لمحادثة مباشرة' }), title);
    read = () => ({ kind: 'team', title: title.value, participantIds: boxes.filter((b) => b.checked).map((b) => b.value) });
  } else if (kind === 'support') {
    const topic = el('select', {}, ...Object.entries(topics).filter(([k]) => k !== 'account' || me.role === 'owner' || (me.side === 'platform' && me.role === 'admin')).map(([value, textContent]) => el('option', { value, textContent })));
    let store;
    if (me.side === 'platform') { const { tenants } = await api('api/admin/tenants').catch(() => ({ tenants: [] })); store = el('select', {}, ...tenants.filter((t) => t.type === 'store').map((t) => el('option', { value: t.id, textContent: t.name }))); add(el('label', { textContent: 'المتجر' }), store); }
    add(el('label', { textContent: 'الموضوع' }), topic, el('label', { textContent: 'العنوان' }), title);
    read = () => ({ kind: 'support', topic: topic.value, title: title.value, tenantId: store?.value });
  } else { add(el('p', { textContent: 'محادثة الزبون تبدأ من صفحة المتجر أو من الطلب.' })); }
  add(el('p', { className: 'row' }, read && el('button', { value: 'ok', textContent: 'ابدأ' }), el('button', { value: '', className: 'plain', textContent: 'رجوع' })));
  $('dialog').returnValue = ''; $('dialog').showModal();
  $('dialog').onclose = async () => { if ($('dialog').returnValue !== 'ok') return; try { const { conversationId } = await api('api/conversations', { method: 'POST', body: read() }); await loadList(); const all = (await api(`api/conversations?kind=${kind}&limit=50`)).conversations; open(all.find((c) => c.id === conversationId)); } catch (e) { explain(e); } };
};
if (sessionStorage.getItem('staffToken')) begin().catch(() => signIn()); else signIn();
