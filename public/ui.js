// Small pieces both sections share. What they look like comes from styles.css and the theme folder.
import { L, lang, counted, follow, LANGUAGES } from './lang.js';
export { L, lang, counted, clock, dayName, moment, follow, LANGUAGES } from './lang.js';
export const $ = (id) => document.getElementById(id);
// Text from people always goes in as text, never as HTML.
export function el(tag, props = {}, ...children) { const e = Object.assign(document.createElement(tag), props); e.append(...children.filter((c) => c !== null && c !== undefined && c !== false)); return e; }
export function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('class', 'ic'); svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use'); use.setAttribute('href', `./theme/icons.svg#${name}`); svg.append(use); return svg;
}
export const button = (label, onclick, className = '', ...before) => el('button', { type: 'button', onclick, className }, ...before, label);
export const switchBox = (checked, label) => el('input', { type: 'checkbox', className: 'switch', checked, ariaLabel: label || '' });
export const notice = (kind, text, ...more) => el('div', { className: `notice ${kind}` }, icon(kind === 'good' ? 'check' : kind === 'info' ? 'info' : 'alert'), el('div', {}, text, ...more));


// Over an open window too: a window sits above everything outside it.
export function say(text) {
  document.querySelector('.toast')?.remove(); const t = el('div', { className: 'toast', role: 'status' }); (document.querySelector('dialog[open]') || document.body).append(t); t.textContent = text; // filled after it is in the page, so it is read out
  t.onclick = () => t.remove(); setTimeout(() => t.remove(), Math.max(4000, text.length * 90));
}
export function sure(question, yes, danger = false) {
  return new Promise((done) => {
    const d = el('dialog', { className: 'ask' }, el('div', { className: 'page' }, el('p', { textContent: question }), button(yes, () => d.close('yes'), danger ? 'danger' : ''), button(L`رجوع`, () => d.close(''), 'quiet')));
    d.onclose = () => { d.remove(); done(d.returnValue === 'yes'); }; document.body.append(d); d.showModal();
  });
}
// The phone's own bar takes the colour of the header.
export function paintBar() { const at = matchMedia('(min-width:900px)').matches ? '--ground' : '--accent'; document.querySelector('meta[name=theme-color]')?.setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue(at).trim()); }
export const initial = (name) => [...String(name || '').replace(/^(متجر|شركة)\s+/, '').trim()][0] || '';

// Reports of messages are for whoever runs the platform.
export const reviews = (me) => me.side === 'platform' && ['owner', 'admin'].includes(me.role);
// Every screen of the staff has the same side menu on a computer.
export function rail(me, here) {
  const outside = me.sections.externalManual || me.sections.externalAuto; const home = me.sections.internal ? './' : './external';
  const go = (id, name, label, href) => { const a = el('a', { href }, icon(name), label); if (id === here) a.setAttribute('aria-current', 'page'); return a; };
  $('rail').replaceChildren(el('img', { className: 'logo', src: './theme/logo.svg', alt: '' }),
    ...[me.sections.internal && go('internal', 'chat', L`الداخلية`, './'), outside && !me.suspended && go('external', 'outside', L`الخارجية`, './external'),
      ...(me.suspended ? [] : [go('ratings', 'star', L`التقييمات`, './ratings'), go('complaints', 'complaint', L`الشكاوى`, './complaints'), go('numbers', 'numbers', L`الأرقام`, './numbers'), reviews(me) && go('reports', 'report', L`البلاغات`, './reports'), go('announcements', 'announce', L`الإعلانات`, './announcements')]),
      ['internal', 'external'].includes(here) ? button(L`الإعدادات`, null, 'openSettings', icon('settings')) : go('settings', 'settings', L`الإعدادات`, `${home}#settings=1`)].filter(Boolean),
    el('div', { className: 'who' }, el('span', { className: 'letter', textContent: initial(me.tenantName) }), el('b', { textContent: me.tenantName })));
  for (const a of document.querySelectorAll('.toService')) a.classList.toggle('hidden', me.suspended);
}
// Each person reads the screens in the language they choose. The names stay in their own language, so anyone can find theirs.
export function languageCard(save) {
  return el('section', { className: 'card' }, el('h2', { textContent: L`لغة الشاشات` }), el('div', { className: 'chips' }, ...Object.entries(LANGUAGES).map(([id, name]) => { const b = button(name, async () => { try { await save(id); follow(id); } catch { say(L`تعذر إكمال الخطوة. حاول مرة ثانية.`); } }, 'chip'); b.lang = id; b.setAttribute('aria-pressed', id === lang); return b; })));
}
// Five stars, some of them full.
export function stars(score) { const s = el('span', { className: 'stars', role: 'img', ariaLabel: L`${score} من 5` }); for (let i = 1; i <= 5; i++) { const x = icon('starfull'); if (i > Math.round(score)) x.classList.add('off'); s.append(x); } return s; }
export const SCORES = ['', L`سيئة`, L`ضعيفة`, L`مقبولة`, L`جيدة`, L`ممتازة`];
// The question itself: five stars to press, then a word if they wish. The same on the rating page and in the inbox.
export function askStars(send, label = L`أرسل التقييم`) {
  let score = 0; const said = el('p', { className: 'hint' }); said.setAttribute('role', 'status'); const comment = el('textarea', { maxLength: 500, rows: 3, placeholder: L`تريد أن تضيف شيئاً؟ (اختياري)`, ariaLabel: L`تعليقك` });
  const row = el('div', { className: 'stars press' }); const more = el('div', { className: 'go hidden' }, comment, button(label, async (e) => { const b = e.currentTarget; b.disabled = true; try { await send({ score, comment: comment.value }); } finally { b.disabled = false; } }));
  for (let i = 1; i <= 5; i++) { const b = button('', () => { score = i; [...row.children].forEach((x, n) => { x.classList.toggle('off', n >= i); x.setAttribute('aria-pressed', n + 1 === i); }); said.textContent = SCORES[i]; more.classList.remove('hidden'); }, 'star off', icon('starfull')); b.ariaLabel = L`${i} من 5، ${SCORES[i]}`; row.append(b); }
  return [row, said, more];
}
const MIN = ['دقيقة', 'دقيقتان', 'دقائق', 'دقيقة']; const HOUR = ['ساعة', 'ساعتان', 'ساعات', 'ساعة']; const DAY = ['يوم', 'يومان', 'أيام', 'يوماً'];
export function lasted(m) {
  if (m === null || m === undefined) return L`لا يوجد بعد`; if (m < 1) return L`أقل من دقيقة`; const two = (a, A, b, B) => counted(a, A) + (b ? L` و${counted(b, B)}` : '');
  return m < 60 ? counted(m, MIN) : m < 1440 ? two(Math.floor(m / 60), HOUR, m % 60, MIN) : two(Math.floor(m / 1440), DAY, Math.floor((m % 1440) / 60), HOUR);
}
// A store's own colour in place of the main one, dark enough to read white on or light enough for dark text.
export function readable(hex) {
  let rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)); const light = (c) => { const [r, g, b] = c.map((n) => { const v = n / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  if (1.05 / (light(rgb) + 0.05) < 4.5 && (light(rgb) + 0.05) / (light([11, 16, 32]) + 0.05) >= 4.5) return [hex, '#0b1020', false];
  while (1.05 / (light(rgb) + 0.05) < 4.5) rgb = rgb.map((n) => Math.floor(n * 0.96));
  return [`rgb(${rgb})`, '#fff', true];
}
