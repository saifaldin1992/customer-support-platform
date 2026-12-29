// Small pieces both sections share. What they look like comes from styles.css and the theme folder.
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

const WHERE = 'ar-IQ-u-nu-latn';
export const clock = (d) => new Intl.DateTimeFormat(WHERE, { hour: 'numeric', minute: '2-digit', hour12: true }).formatToParts(new Date(d)).map((p) => (p.type === 'dayPeriod' ? { ص: 'صباحاً', م: 'مساءً' }[p.value] || p.value : p.value)).join('');
export function dayName(d) {
  const at = new Date(d); const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 864e5);
  return days === 0 ? 'اليوم' : days === 1 ? 'أمس' : days === -1 ? 'غداً' : at.toLocaleDateString(WHERE, { day: 'numeric', month: 'long', ...(at.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) });
}
export const moment = (d) => `${dayName(d)} ${clock(d)}`;

// Over an open window too: a window sits above everything outside it.
export function say(text) {
  document.querySelector('.toast')?.remove(); const t = el('div', { className: 'toast', role: 'status' }); (document.querySelector('dialog[open]') || document.body).append(t); t.textContent = text; // filled after it is in the page, so it is read out
  t.onclick = () => t.remove(); setTimeout(() => t.remove(), Math.max(4000, text.length * 90));
}
export function sure(question, yes, danger = false) {
  return new Promise((done) => {
    const d = el('dialog', { className: 'ask' }, el('div', { className: 'page' }, el('p', { textContent: question }), button(yes, () => d.close('yes'), danger ? 'danger' : ''), button('رجوع', () => d.close(''), 'quiet')));
    d.onclose = () => { d.remove(); done(d.returnValue === 'yes'); }; document.body.append(d); d.showModal();
  });
}
// The phone's own bar takes the colour of the header.
export function paintBar() { const at = matchMedia('(min-width:900px)').matches ? '--ground' : '--accent'; document.querySelector('meta[name=theme-color]')?.setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue(at).trim()); }
export const initial = (name) => [...String(name || '').replace(/^(متجر|شركة)\s+/, '').trim()][0] || '';
