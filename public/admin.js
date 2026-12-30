// Stores list for the platform owner. Uses the same staff token as the inbox.
import { L } from './lang.js';
const $ = (id) => document.getElementById(id); const base = new URL('.', location.href).href;
const states = { active: L`يعمل`, suspended: L`موقوف`, archived: L`مؤرشف` };
const messages = { FORBIDDEN: L`هذه الصفحة لمالك المنصة فقط.`, ALREADY_EXISTS: L`هذا المعرّف مستعمل.`, INVALID_SLUG: L`المعرّف غير صالح.` };
async function api(body) {
  const res = await fetch(new URL('api/admin/tenants', base), { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { 'content-type': 'application/json', authorization: `Bearer ${sessionStorage.getItem('staffToken') || ''}` } });
  const data = await res.json(); if (!res.ok) throw new Error(res.status === 401 ? L`سجّل الدخول من صفحة الرسائل أولاً.` : messages[data.error] || L`تعذر إكمال الخطوة.`); return data;
}
async function load() {
  const { tenants } = await api();
  $('tenants').replaceChildren(...tenants.map((t) => { const d = document.createElement('div'); d.className = 'item'; const w = document.createElement('div'); const b = document.createElement('b'); b.textContent = t.name; const s = document.createElement('div'); s.className = 'sub'; s.textContent = `${t.type === 'platform' ? L`المنصة` : L`متجر`} · ${states[t.status]}`; w.append(b, s); d.append(w); return d; }));
}
$('form').onsubmit = async (e) => { e.preventDefault(); try { await api({ name: $('name').value, slug: $('slug').value }); e.target.reset(); $('state').textContent = L`أُضيف المتجر.`; await load(); } catch (err) { $('state').textContent = err.message; } };
load().catch((e) => { $('state').textContent = e.message; $('form').classList.add('hidden'); });
