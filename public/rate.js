// The page behind a rating link. It knows whose service it asks about, and nothing about the order or the person.
import { L, follow, $, el, button, icon, stars, askStars, readable, initial, paintBar } from './ui.js';
const code = location.hash.slice(1); const about = { name: '' };
async function api(body) {
  const res = await fetch(new URL('./api/rate', location.href), { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { 'content-type': 'application/json', 'x-rating-code': code } });
  const data = await res.json().catch(() => ({})); if (!res.ok) throw Object.assign(new Error(data.error || 'FAILED'), { status: res.status }); return data;
}
const show = (...nodes) => $('box').replaceChildren(...nodes.filter(Boolean));
const sayIt = (title, text) => show(el('h1', { textContent: title }), text && el('p', { className: 'hint', textContent: text }));
function thanks(score, reply) {
  show(el('div', { className: 'done' }, icon('check')), el('h1', { textContent: L`وصل تقييمك، شكراً لك` }), stars(score), reply && el('div', { className: 'thread' }, el('div', { className: 'msg' }, el('small', { textContent: L`رد ${about.name}` }), reply)));
}
function question() {
  const error = el('p', { className: 'notice bad hidden' }); error.setAttribute('role', 'alert');
  show(el('h1', { textContent: about.about === 'platform' ? L`كيف كانت خدمة فريق ${about.name} حين تحدثت معه؟` : L`كيف كانت خدمة ${about.name}؟` }),
    ...askStars(async (body) => {
      error.classList.add('hidden');
      try { await api(body); thanks(body.score); } catch (e) { if (['ALREADY_RATED', 'LINK_ENDED'].includes(e.message)) return begin(); error.textContent = L`لم يصل تقييمك. حاول مرة ثانية.`; error.classList.remove('hidden'); }
    }), error, el('p', { className: 'hint small', textContent: about.about === 'platform' ? L`يقرأ تقييمك مدير ${about.name}.` : L`يقرأ تقييمك المتجر ومدير المنصة.` }));
}
async function begin() {
  let r; try { r = await api(); } catch (e) { return e.status === 404 ? sayIt(L`هذا الرابط غير صحيح`, L`افتحه من الرسالة نفسها، أو اطلب رابطاً جديداً.`) : show(el('h1', { textContent: L`تعذر فتح الصفحة` }), button(L`حاول مرة ثانية`, begin)); }
  if (follow(r.language, 'sessionStorage', 'pageLanguage')) return; Object.assign(about, r); $('name').textContent = r.name; $('letter').textContent = initial(r.name); document.title = L`قيّم خدمة ${r.name}`;
  if (r.color) { const [ground, on, dark] = readable(r.color); const root = document.documentElement.style; root.setProperty('--accent', ground); root.setProperty('--on-accent', on); root.setProperty('--live-icon', 'currentColor'); document.body.classList.add(dark ? 'own' : 'own-light'); }
  if (r.logo) { const img = el('img', { src: r.logo, alt: '', referrerPolicy: 'no-referrer' }); img.onload = () => $('letter').replaceChildren(img); }
  paintBar(); return r.state === 'rated' ? thanks(r.score, r.reply) : r.state === 'ended' ? sayIt(L`انتهى هذا الرابط`, L`اطلب من المتجر رابطاً جديداً إن أردت.`) : question();
}
begin();
