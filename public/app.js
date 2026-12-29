// Staff inbox. The host platform opens this page with a staff token in the address fragment (#token=...),
// which browsers never send to a server; it is moved to this tab's memory at once.
const $ = (id) => document.getElementById(id);
const fragment = new URLSearchParams(location.hash.slice(1));
if (fragment.get('token')) { sessionStorage.setItem('staffToken', fragment.get('token')); history.replaceState(null, '', location.pathname + location.search); }
const base = new URL('.', location.href).href;
let me, members = [], kind, current = null, lastSeq = 0, note = false, timer;

async function api(path, { method = 'GET', body, key } = {}) {
  const res = await fetch(new URL(path, base), { method, body: body && JSON.stringify(body), headers: { 'content-type': 'application/json', authorization: `Bearer ${sessionStorage.getItem('staffToken') || ''}`, ...(key && { 'idempotency-key': key }) } });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { signIn(); throw new Error('SIGNED_OUT'); }
  if (!res.ok) throw Object.assign(new Error(data.error || 'FAILED'), { status: res.status });
  return data;
}
// Text from people always goes in as text, never as HTML.
function el(tag, props = {}, ...children) { const e = Object.assign(document.createElement(tag), props); e.append(...children.filter((c) => c !== null && c !== undefined && c !== false)); return e; }
const errors = { VIEWER_CANNOT_WRITE: 'صلاحيتك للمشاهدة فقط', FORBIDDEN: 'هذه الخطوة ليست ضمن صلاحيتك', CONVERSATION_NOT_FOUND: 'لم تعد هذه المحادثة متاحة لك' };
const explain = (e) => { if (e.message !== 'SIGNED_OUT') alert(errors[e.message] || 'تعذر إكمال الخطوة. حاول مرة ثانية.'); };

async function signIn() {
  clearInterval(timer); $('app').classList.add('hidden'); $('signin').classList.remove('hidden');
  const { allowDemoLogin } = await fetch(new URL('api/config', base)).then((r) => r.json()).catch(() => ({}));
  $('demo').classList.toggle('hidden', !allowDemoLogin);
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
  $('toExternal').classList.toggle('hidden', !me.sections.externalManual || me.suspended); members = (await api('api/members')).members;
  $('signin').classList.add('hidden'); $('app').classList.remove('hidden'); $('tenant').textContent = me.tenantName;
  const tabs = me.suspended ? TABS.member.slice(1, 2) : TABS[me.side];
  $('tabs').replaceChildren(...tabs.map(([k, label]) => el('button', { textContent: label, onclick: () => pick(k), id: `tab-${k}` })));
  pick(tabs[0][0]);
  clearInterval(timer); timer = setInterval(() => { if (!document.hidden) refresh().catch(() => {}); }, 5000);
}
function pick(k) { kind = k; for (const b of $('tabs').children) b.classList.toggle('plain', b.id !== `tab-${k}`); loadList().catch(explain); }
const refresh = async () => { await loadList(); if (current) await loadMessages(); };

const nameOf = (id) => members.find((m) => m.id === id)?.name;
const topics = { account: 'الحساب والمال', operations: 'تشغيل المتجر' };
const titleOf = (c) => c.customerName || c.title || (c.kind === 'support' ? [topics[c.topic], c.store].filter(Boolean).join(' · ') : c.kind === 'team' ? 'محادثة مباشرة' : 'زبون');
async function loadList() {
  const wanted = kind; const { conversations } = await api(`api/conversations?kind=${kind}&limit=50&q=${encodeURIComponent($('q').value.trim())}`);
  if (wanted !== kind) return;
  $('list').replaceChildren(...(conversations.length ? conversations.map((c) => el('button', { className: `item${c.id === current?.id ? ' on' : ''}`, onclick: () => open(c) },
    el('div', { className: 'row' }, el('b', { textContent: titleOf(c) }), c.slaBreached && c.status !== 'closed' && el('span', { className: 'tag late', textContent: 'متأخر' }), c.escalated && el('span', { className: 'tag', textContent: 'مُصعّدة' }),
      c.status === 'closed' && el('span', { className: 'tag', textContent: 'مغلقة' }), c.unread > 0 && el('span', { className: 'badge', textContent: c.unread })),
    el('div', { className: 'sub', textContent: [c.store, c.contextRef && `طلب ${c.contextRef}`, c.lastMessage && `${c.lastMessage.senderName}: ${c.lastMessage.body}`].filter(Boolean).join(' · ') || 'لا رسائل بعد' })))
    : [el('div', { className: 'empty', textContent: 'لا محادثات هنا بعد' })]));
  if (current) { const c = conversations.find((x) => x.id === current.id); if (c) { current = c; tools(); } }
}
$('q').oninput = () => { clearTimeout($('q').t); $('q').t = setTimeout(() => loadList().catch(explain), 300); };

async function open(c) {
  current = c; lastSeq = 0; note = false; $('msgs').replaceChildren(); $('title').textContent = titleOf(c);
  $('app').classList.add('open'); $('form').classList.toggle('hidden', me.role === 'viewer' && c.kind !== 'team'); $('noteBtn').classList.toggle('hidden', c.kind === 'team'); showNote(); tools();
  await loadMessages().catch(explain); loadList().catch(() => {});
}
$('back').onclick = () => { $('app').classList.remove('open'); current = null; };
function tools() {
  const own = !current.store; const customer = current.kind === 'customer';
  $('tools').classList.toggle('hidden', current.kind === 'team' || me.role === 'viewer' || (customer && !own));
  $('assign').classList.toggle('hidden', !own || !customer);
  $('assign').replaceChildren(el('option', { value: '', textContent: 'بلا مسؤول' }), ...members.map((m) => el('option', { value: m.id, textContent: m.name, selected: m.id === current.assignedTo })));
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
    el('small', { textContent: [m.note && 'ملاحظة داخلية', m.mine ? null : m.senderName, new Date(m.createdAt).toLocaleTimeString('ar-u-nu-latn', { hour: 'numeric', minute: '2-digit' })].filter(Boolean).join(' · ') }), m.body)));
  $('msgs').scrollTop = $('msgs').scrollHeight;
  if (!document.hidden) await api(`api/conversations/${id}/read`, { method: 'POST', body: { seq: lastSeq } });
}
function showNote() { $('noteBtn').classList.toggle('plain', !note); $('noteBtn').setAttribute('aria-pressed', note); $('text').placeholder = note ? 'ملاحظة يراها فريقك فقط' : 'اكتب رسالتك'; }
$('noteBtn').onclick = () => { note = !note; showNote(); $('text').focus(); };
$('text').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(min-width:769px)').matches) { e.preventDefault(); $('form').requestSubmit(); } };
let pending = null; // keeps the key of a try that failed, so sending it again cannot create it twice
$('form').onsubmit = async (e) => {
  e.preventDefault(); const body = $('text').value.trim(); if (!body || $('form').busy) return;
  const same = pending && pending.body === body && pending.id === current.id && pending.note === note; if (!same) pending = { body, id: current.id, note, key: crypto.randomUUID() };
  $('form').busy = true;
  try { await api('api/messages', { method: 'POST', key: pending.key, body: { conversationId: pending.id, body, note } }); pending = null; $('text').value = ''; await refresh(); } catch (err) { explain(err); } finally { $('form').busy = false; }
};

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
