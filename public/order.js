// The page behind an order's link. It shows how far the order is and what it holds, never whose it is, and can ring this phone when it changes.
import { L, lang, LANGUAGES, follow, $, el, button, notice, readable, initial, paintBar } from './ui.js';
import { road, ended, goods, stateTag } from './orders.js';
const [code, ...wishes] = location.hash.slice(1).split('&'); let about = {}; let on = false; // from the bubble: what they came for, and the language they were reading
async function api(path, body) {
  const res = await fetch(new URL(`./api/${path}`, location.href), { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { 'content-type': 'application/json', 'x-order-code': code } });
  const data = await res.json().catch(() => ({})); if (!res.ok) throw Object.assign(new Error(data.error || 'FAILED'), { status: res.status }); return data;
}
const show = (...nodes) => $('box').replaceChildren(...nodes.filter(Boolean));
const card = (...parts) => el('section', { className: 'card' }, ...parts);
const hint = (textContent) => el('p', { className: 'hint', textContent });
const fact = (name, value) => value && el('div', { className: 'pair' }, el('span', { textContent: name }), el('b', { textContent: value }));

const canRing = () => Boolean(about.pushKey) && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const onApple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const bytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const device = async () => (await navigator.serviceWorker.getRegistration('./'))?.pushManager.getSubscription();
async function ring() {
  if (await Notification.requestPermission() !== 'granted') return draw(L`لم يسمح المتصفح بالإشعارات. اسمح بها من إعداداته.`);
  await navigator.serviceWorker.register('./sw.js'); const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription() || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(about.pushKey) });
  await api('order/device', { ...sub.toJSON(), language: lang }); localStorage.setItem(`ring:${code}`, '1'); on = true; return draw();
}
async function quiet() { const sub = await device(); if (sub) await api('order/device', { endpoint: sub.endpoint, on: false }); localStorage.removeItem(`ring:${code}`); on = false; draw(); }
const tried = (fn) => async () => { try { await fn(); } catch { draw(L`لم تكتمل الخطوة. حاول مرة ثانية.`); } };
function bell() {
  if (!about.pushKey || !['new', 'preparing', 'on_the_way'].includes(about.order.state)) return null; // nothing more will change
  if (!canRing()) return onApple ? card(hint(L`على آيفون: اضغط زر المشاركة، ثم «إضافة إلى الشاشة الرئيسية»، وافتح الصفحة من أيقونتها لتصلك الإشعارات.`)) : null;
  return card(on ? hint(L`يصلك إشعار على هذا الجهاز حين تتغير حالة طلباتك من هذا المتجر.`) : null, on ? button(L`أوقف الإشعارات`, tried(quiet), 'quiet') : button(L`نبّهني حين تتغير حالته`, tried(ring)));
}
function draw(problem) {
  const o = about.order; const moving = ['new', 'preparing', 'on_the_way'].includes(o.state);
  show(card(el('div', { className: 'row' }, el('h1', { className: 'grow', textContent: L`طلب ${o.number}` }), stateTag(o)), road(o), ended(o), moving && fact(L`موعد التوصيل`, o.date), moving && fact(L`المندوب`, o.courier)), problem && notice('warn', problem), bell(), goods(o),
    o.link && moving && el('a', { className: 'button quiet', href: o.link, target: '_blank', rel: 'noopener noreferrer', textContent: L`تتبع الشحنة عند شركة التوصيل` }));
}
async function begin(first = true) {
  try { about = await api('order'); } catch (e) { if (!first) return; show(card(el('h1', { textContent: e.status === 404 ? L`هذا الرابط غير صحيح أو انتهى` : L`تعذر فتح الصفحة` }), e.status === 404 ? hint(L`اطلب من المتجر رابطاً جديداً.`) : button(L`حاول مرة ثانية`, () => begin()))); return; }
  if (follow(wishes.find((x) => Object.hasOwn(LANGUAGES, x)) || about.language, 'sessionStorage', 'pageLanguage')) return; $('name').textContent = about.name; $('letter').textContent = initial(about.name); document.title = L`طلب ${about.order.number}`;
  if (first && about.color) { const [ground, ink, dark] = readable(about.color); const root = document.documentElement.style; root.setProperty('--accent', ground); root.setProperty('--on-accent', ink); root.setProperty('--live-icon', 'currentColor'); document.body.classList.add(dark ? 'own' : 'own-light'); }
  if (first && about.logo) { const img = el('img', { src: about.logo, alt: '', referrerPolicy: 'no-referrer' }); img.onload = () => $('letter').replaceChildren(img); }
  try { on = canRing() && Notification.permission === 'granted' && localStorage.getItem(`ring:${code}`) === '1' && Boolean(await device()); } catch { on = false; }
  paintBar(); draw(); if (first && wishes.includes('ring')) $('box').querySelector('.card button')?.focus();
}
begin(); setInterval(() => { if (!document.hidden && about.order && ['new', 'preparing', 'on_the_way'].includes(about.order.state)) begin(false); }, 30000);
