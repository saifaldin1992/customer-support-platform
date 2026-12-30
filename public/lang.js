// The words of the staff screens. They are written in Arabic in the code itself; public/lang holds them in the other languages,
// keyed by the Arabic. L`...` gives a text in the reader's language, with its values in the places marked {0}, {1}.
export const LANGUAGES = { ar: 'العربية', en: 'English', ckb: 'کوردی' };
const read = (store, key) => { try { return window[store].getItem(key); } catch { return null; } };
const wanted = read('sessionStorage', 'pageLanguage') || read('localStorage', 'supportLanguage');
export const lang = Object.hasOwn(LANGUAGES, wanted ?? '') ? wanted : 'ar';
const words = lang === 'ar' ? {} : (await import(`./lang/${lang}.js`)).default;

export function L(text, ...values) {
  const key = typeof text === 'string' ? text : text.reduce((all, part, i) => `${all}{${i - 1}}${part}`);
  return (words[key] ?? key).replace(/\{(\d)\}/g, (_, i) => values[i]);
}
// Arabic counts have four forms: one, two, 3 to 10, and more. Other languages give one or two forms here, as "1 order|{n} orders".
export function counted(n, forms) {
  if (lang === 'ar') { const [one, two, few, many] = forms; return n === 1 ? one : n === 2 ? two : `${n} ${n % 100 >= 3 && n % 100 <= 10 ? few : many}`; }
  const [one, other = one] = L(forms.join('|')).split('|'); return (n === 1 ? one : other).replace('{n}', n);
}
const MONTHS = ['کانوونی دووەم', 'شوبات', 'ئازار', 'نیسان', 'ئایار', 'حوزەیران', 'تەمووز', 'ئاب', 'ئەیلوول', 'تشرینی یەکەم', 'تشرینی دووەم', 'کانوونی یەکەم']; // browsers do not all know them
const LOCALE = { ar: 'ar-IQ-u-nu-latn', en: 'en-GB', ckb: 'en-GB' }[lang];
export const clock = (d) => new Intl.DateTimeFormat(LOCALE, { hour: 'numeric', minute: '2-digit', hour12: true }).formatToParts(new Date(d))
  .map((p) => (p.type === 'dayPeriod' ? { ص: 'صباحاً', م: 'مساءً', am: lang === 'ckb' ? 'پ.ن' : 'AM', pm: lang === 'ckb' ? 'د.ن' : 'PM' }[p.value.toLowerCase()] || p.value : p.value)).join('');
export function dayName(d) {
  const at = new Date(d); const now = new Date(); const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 864e5);
  if (days >= -1 && days <= 1) return [L`غداً`, L`اليوم`, L`أمس`][days + 1]; const year = at.getFullYear() !== now.getFullYear();
  if (lang === 'ckb') return `${at.getDate()}ی ${MONTHS[at.getMonth()]}${year ? ` ${at.getFullYear()}` : ''}`;
  return at.toLocaleDateString(LOCALE, { day: 'numeric', month: 'long', ...(year && { year: 'numeric' }) });
}
export const moment = (d) => L`${dayName(d)} ${clock(d)}`;

// The page itself: its direction, and the words that stand in its HTML.
document.documentElement.lang = lang; document.documentElement.dir = lang === 'en' ? 'ltr' : 'rtl';
if (lang !== 'ar') {
  document.title = L(document.title.trim());
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n.data.trim()) n.data = n.data.replace(n.data.trim(), () => L(n.data.trim()));
  for (const e of document.querySelectorAll('[aria-label],[placeholder],[alt]')) for (const a of ['aria-label', 'placeholder', 'alt']) if (e.getAttribute(a)) e.setAttribute(a, L(e.getAttribute(a)));
}
// The person's own language, kept with their account, wins over what this browser remembered. True when the page is on its way to open again in it.
export function follow(theirs, store = 'localStorage', key = 'supportLanguage') {
  if (!Object.hasOwn(LANGUAGES, theirs ?? '') || theirs === lang) return false;
  try { window[store].setItem(key, theirs); if (window[store].getItem(key) !== theirs) return false; } catch { return false; }
  location.reload(); return true;
}
