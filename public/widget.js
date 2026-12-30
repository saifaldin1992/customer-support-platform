// Customer chat bubble. On any page: <script src="https://YOUR-SERVICE/widget.js" defer></script> then
//   SupportChat.open({ token, language, name, color, logo })   token and language come from the store's own server (POST /api/integration/customer-sessions)
// language is ar, en or ckb. name, color and logo are the store's own and optional.
// getToken, when given, is called for a fresh token once the old one expires.
(() => {
  const service = new URL('.', document.currentScript.src).href;
  // The look is the theme's (theme/theme.css). A store's own colour, when given, takes the place of the main one.
  const css = `:host{all:initial;display:block;font:400 14px/1.6 var(--font-text);color:var(--ink)}*{box-sizing:border-box;min-width:0}[hidden]{display:none!important}
.ic{width:20px;height:20px;display:block;flex:none;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round;--live:var(--live-icon)}
button{font:600 14px/1.4 var(--font-text);min-height:44px;padding:0 12px;border:0;border-radius:var(--r-2);background:var(--fill);color:var(--ink);cursor:pointer}:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.b{position:fixed;bottom:20px;inset-inline-end:20px;width:60px;height:60px;padding:0;border-radius:50%;background:var(--accent);color:var(--on-accent);box-shadow:var(--shadow-3);display:grid;place-items:center;z-index:2147483000}.b .ic{width:28px;height:28px}
.n{position:absolute;top:-2px;inset-inline-end:-2px;min-width:22px;padding:0 6px;border-radius:11px;background:var(--bad);color:#fff;font-size:12px;line-height:22px}
.p{position:fixed;bottom:92px;inset-inline-end:20px;width:380px;height:560px;max-height:calc(100dvh - 112px);background:var(--ground);border-radius:var(--r-4);display:flex;flex-direction:column;overflow:hidden;box-shadow:var(--shadow-3);z-index:2147483001}
.h{display:flex;align-items:center;gap:12px;min-height:64px;padding:10px 16px}.h div{flex:1}.h b,.h span{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.h b{font:800 20px/1.3 var(--font-head)}.h span{font-size:12px;color:var(--ink-2)}
.h .l{width:40px;height:40px;flex:none;border-radius:var(--r-2);display:grid;place-items:center;background:var(--accent);color:var(--on-accent);font:800 20px/1 var(--font-head);object-fit:cover}.h button{width:44px;padding:0;border-radius:50%;display:grid;place-items:center;flex:none}
.m{flex:1;overflow:auto;padding:4px 16px 12px;display:flex;flex-direction:column;gap:8px}.d{align-self:center;color:var(--ink-2);font-size:12px}
.x{max-width:82%;padding:10px 14px;border-radius:var(--r-3);background:var(--surface);box-shadow:var(--shadow-1);align-self:flex-end;white-space:pre-wrap;overflow-wrap:anywhere}.x.me{background:var(--accent);color:var(--on-accent);box-shadow:none;align-self:flex-start}.x small{display:block;font-size:12px;opacity:.85}.x{unicode-bidi:plaintext}.p:dir(ltr) .x{align-self:flex-start}.p:dir(ltr) .x.me{align-self:flex-end}:host(:lang(ckb)){--font-head:var(--font-text)}
.t{display:flex;gap:8px;padding:0 16px 12px;overflow:auto;scrollbar-width:none;flex:none}.t button,.o button,.o a{background:var(--surface);box-shadow:var(--shadow-1);white-space:nowrap;flex:none}
.o{display:grid;gap:8px;margin-top:8px}.o>div{padding:10px 12px;border-radius:var(--r-2);background:var(--fill)}.o b{font-weight:600}.o span{display:block;font-size:12px;color:var(--ink-2)}.o button,.o a{display:flex;align-items:center;justify-content:center;width:100%;min-height:44px;margin-top:8px;padding:0 12px;border-radius:var(--r-2);color:var(--ink);font-weight:600;text-decoration:none;white-space:normal}.o>button{margin:0}
.x .e{display:flex;align-items:center;gap:8px}.m.off .o button{display:none}.x .k{position:relative;display:grid;place-items:center;width:28px;height:20px;min-height:0;padding:0;background:none;color:var(--ink-2)}.x .k::after{content:'';position:absolute;inset:-12px}.x .k .ic{width:18px;height:18px}
.r{position:absolute;inset:0;background:var(--ground);padding:16px;display:flex;flex-direction:column;gap:8px;overflow:auto;z-index:1}.r b{font:800 20px/1.4 var(--font-head)}.r button{background:var(--surface);box-shadow:var(--shadow-1);min-height:48px;flex:none}.r button[aria-pressed=true]{box-shadow:inset 0 0 0 2px var(--accent)}.r .g{background:var(--accent);color:var(--on-accent)}.r .x{align-self:stretch;max-width:none}.r input{min-height:48px;padding:0 12px;flex:none}
.s{margin:0 16px 8px;padding:10px 12px;border-radius:var(--r-2);background:var(--warn-0);color:var(--warn)}
form{display:flex;gap:8px;padding:0 16px max(16px,env(safe-area-inset-bottom));align-items:end}textarea,input{font:400 16px/1.5 var(--font-text);color:var(--ink);background:var(--surface);border:0;border-radius:var(--r-2)}textarea{flex:1;height:48px;padding:12px;resize:none}textarea:focus,input:focus{outline:0;box-shadow:inset 0 0 0 2px var(--accent)}::placeholder{color:var(--ink-2);opacity:.85}
form .g{min-height:48px;padding:0 20px;background:var(--accent);color:var(--on-accent);font:800 16px/1 var(--font-head)}form .c{width:48px;min-height:48px;padding:0;display:grid;place-items:center;background:var(--surface);flex:none}
.i{display:block;width:210px;max-width:100%;min-height:0;padding:0;margin:4px 0;background:var(--fill);border-radius:var(--r-1);overflow:hidden}.i img{display:block;width:100%;height:100%;object-fit:cover}
.z{position:fixed;inset:0;border-radius:0;background:rgba(0,0,0,.88);display:flex;align-items:center;justify-content:center;padding:12px;z-index:2147483002}.z img{max-width:100%;max-height:100%}
.a{display:flex;gap:12px;align-items:center;padding:0 16px 8px}.a img{height:56px;border-radius:var(--r-1)}
.q{margin:0 16px 12px;padding:16px;border-radius:var(--r-3);background:var(--surface);box-shadow:var(--shadow-1);text-align:center}.q div{display:flex;gap:4px;justify-content:center;margin-top:12px}.q button:not(.g){width:48px;padding:0;background:none;color:var(--line);display:grid;place-items:center}.q button .ic{width:34px;height:34px;stroke-width:1}.q button.on:not(.g){color:var(--accent)}.q .g{background:var(--accent);color:var(--on-accent)}.q input{width:100%;min-height:48px;padding:0 12px;margin-top:12px;background:var(--fill)}
@media(max-width:480px){.p{inset:auto 0 0 0;width:auto;height:88dvh;max-height:88dvh;border-radius:var(--r-4) var(--r-4) 0 0}}`;
  const el = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  // Icons are drawn from the theme's file, kept in memory: a page on another address cannot point into it.
  let drawings; const icon = (name) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('class', 'ic'); s.setAttribute('aria-hidden', 'true');
    (drawings ||= fetch(`${service}theme/icons.svg`).then((x) => x.text()).then((t) => new DOMParser().parseFromString(t, 'image/svg+xml'))).then((d) => { const from = d.getElementById(name); if (!from) return; s.setAttribute('viewBox', from.getAttribute('viewBox')); s.append(...[...from.childNodes].map((n) => document.importNode(n, true))); }).catch(() => {}); return s; };
  // Text on the store's colour must stay easy to read: white, or dark, or the colour a little darker until white works.
  function readable(color) {
    const c = document.createElement('canvas').getContext('2d'); c.fillStyle = '#000'; c.fillStyle = color; const first = c.fillStyle; c.fillStyle = '#fff'; c.fillStyle = color; if (c.fillStyle !== first || !/^#/.test(first)) return null; // not a plain colour
    let rgb = [1, 3, 5].map((k) => parseInt(first.slice(k, k + 2), 16)); const light = (v) => { const [a, b, d] = v.map((n) => { const x = n / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * a + 0.7152 * b + 0.0722 * d; };
    if (1.05 / (light(rgb) + 0.05) < 4.5 && (light(rgb) + 0.05) / (light([11, 16, 32]) + 0.05) >= 4.5) return [first, '#0b1020'];
    while (1.05 / (light(rgb) + 0.05) < 4.5) rgb = rgb.map((n) => Math.floor(n * 0.98)); return [`rgb(${rgb})`, '#fff'];
  }
  // The bubble's own words: the Arabic in the code, then English and Central Kurdish (the Kurdish was written without a native reader so far).
  const WORDS = {
    'راسل المتجر': ['Message the store', 'نامە بۆ فرۆشگا'], 'يجيبك المتجر هنا': ['The store answers you here', 'فرۆشگا لێرە وەڵامت دەداتەوە'], 'اكتب رسالتك': ['Write your message', 'نامەکەت بنووسە'], 'رسالتك': ['Your message', 'نامەکەت'], 'أرسل': ['Send', 'بنێرە'], 'صورة': ['Picture', 'وێنە'], 'إغلاق': ['Close', 'داخستن'],
    'الصورة التي سترسلها': ['The picture you will send', 'ئەو وێنەیەی دەینێریت'], 'أزل الصورة': ['Remove the picture', 'وێنەکە لاببە'], 'كبّر الصورة': ['Enlarge the picture', 'وێنەکە گەورە بکە'], 'لم تُفتح الصورة. اضغط لتحاول.': ['The picture did not open. Press to try again.', 'وێنەکە نەکرایەوە. دایبگرە بۆ هەوڵدانەوە.'], 'تعذر فتح هذه الصورة. جرّب صورة أخرى.': ['This picture did not open. Try another one.', 'ئەم وێنەیە نەکرایەوە. وێنەیەکی تر تاقی بکەرەوە.'],
    'صباحاً': ['AM', 'پ.ن'], 'مساءً': ['PM', 'د.ن'], 'اليوم': ['Today', 'ئەمڕۆ'], 'أمس': ['Yesterday', 'دوێنێ'], '{0}، رد تلقائي': ['{0}, automatic reply', '{0}، وەڵامی خۆکار'], '{0} من 5': ['{0} out of 5', '{0} لە 5'],
    'طلب {0}': ['Order {0}', 'داواکاری {0}'], 'المبلغ {0}': ['Total {0}', 'کۆی گشتی {0}'], 'موعد التوصيل {0}': ['Delivery {0}', 'کاتی گەیاندن {0}'], 'المندوب {0}': ['Courier {0}', 'گەیەنەر {0}'], 'هذا الطلب': ['This order', 'ئەم داواکارییە'], 'تتبّع الطلب': ['Track the order', 'شوێن داواکارییەکە بکەوە'],
    'كيف كانت خدمتنا؟': ['How was our service?', 'خزمەتگوزارییەکەمان چۆن بوو؟'], 'وكيف كان فريق {0} معك؟': ["And how was {0}'s team with you?", 'ئەی تیمی {0} لەگەڵت چۆن بوو؟'], 'تعليقك': ['Your comment', 'سەرنجەکەت'], 'تريد أن تضيف شيئاً؟ (اختياري)': ['Anything to add? (optional)', 'دەتەوێت شتێک زیاد بکەیت؟ (ئارەزوومەندانە)'], 'أرسل التقييم': ['Send the rating', 'هەڵسەنگاندن بنێرە'], 'شكراً لك.': ['Thank you.', 'سوپاس.'], 'لم يصل تقييمك. حاول مرة ثانية.': ['We did not get your rating. Try again.', 'هەڵسەنگاندنەکەت نەگەیشت. دووبارە هەوڵ بدەرەوە.'],
    'أبلغ عن هذه الرسالة': ['Report this message', 'ڕاپۆرتی ئەم نامەیە بکە'], 'أبلغتَ عنها': ['You reported it', 'ڕاپۆرتت کردووە'], 'لماذا تبلغ عن الرسالة؟': ['Why are you reporting the message?', 'بۆچی ڕاپۆرتی نامەکە دەکەیت؟'], 'إساءة أو تهديد': ['Abuse or threat', 'سووکایەتی یان هەڕەشە'], 'احتيال': ['Fraud', 'فێڵ'], 'إعلان مزعج': ['Unwanted advertising', 'ڕیکلامی بێزارکەر'], 'معلومات خاصة': ['Private information', 'زانیاری تایبەت'], 'سبب آخر': ['Another reason', 'هۆکارێکی تر'], 'ملاحظة': ['Note', 'تێبینی'], 'رجوع': ['Back', 'گەڕانەوە'], 'أرسل البلاغ': ['Send the report', 'ڕاپۆرتەکە بنێرە'],
    'وصل بلاغك': ['We got your report', 'ڕاپۆرتەکەت گەیشت'], 'تراجع إدارة المنصة هذه الرسالة وحدها، وتحذفها إن خالفت.': ['The platform reviews this message alone, and removes it if it breaks the rules.', 'بەڕێوەبەرایەتی پلاتفۆرم تەنها پێداچوونەوە بەم نامەیەدا دەکات، و ئەگەر یاسا بشکێنێت دەیسڕێتەوە.'], 'لم يصل بلاغك. حاول مرة ثانية.': ['We did not get your report. Try again.', 'ڕاپۆرتەکەت نەگەیشت. دووبارە هەوڵ بدەرەوە.'],
    'حُذفت هذه الرسالة بعد مراجعة المنصة.': ['This message was removed after the platform reviewed it.', 'ئەم نامەیە دوای پێداچوونەوەی پلاتفۆرم سڕایەوە.'], 'لا يستقبل المتجر رسائل منك الآن.': ['The store does not take messages from you now.', 'فرۆشگا ئێستا نامەت لێ وەرناگرێت.'], 'انتهت هذه المحادثة. حدّث الصفحة لتكملها.': ['This chat has ended. Refresh the page to go on.', 'ئەم گفتوگۆیە کۆتایی هات. پەڕەکە نوێ بکەرەوە بۆ بەردەوامبوون.'],
    'أرسلت رسائل كثيرة. انتظر دقيقة ثم أرسل.': ['You sent many messages. Wait a minute, then send.', 'نامەی زۆرت نارد. خولەکێک چاوەڕێ بکە، پاشان بنێرە.'], 'لم تصل رسالتك. حاول مرة ثانية.': ['Your message did not arrive. Try again.', 'نامەکەت نەگەیشت. دووبارە هەوڵ بدەرەوە.'] };
  let speaks = 'ar'; const L = (parts, ...values) => { const key = parts.reduce((all, p, i) => `${all}{${i - 1}}${p}`); return (WORDS[key]?.[{ en: 0, ckb: 1 }[speaks]] ?? key).replace(/\{(\d)\}/g, (_, i) => values[i]); };
  const MONTHS = ['کانوونی دووەم', 'شوبات', 'ئازار', 'نیسان', 'ئایار', 'حوزەیران', 'تەمووز', 'ئاب', 'ئەیلوول', 'تشرینی یەکەم', 'تشرینی دووەم', 'کانوونی یەکەم'];
  const where = () => (speaks === 'ar' ? 'ar-IQ-u-nu-latn' : 'en-GB'); const clock = (d) => new Intl.DateTimeFormat(where(), { hour: 'numeric', minute: '2-digit', hour12: true }).formatToParts(new Date(d)).map((p) => (p.type === 'dayPeriod' ? (/^(ص|am)$/i.test(p.value) ? L`صباحاً` : L`مساءً`) : p.value)).join('');
  const dayName = (d) => { const n = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 864e5); return n === 0 ? L`اليوم` : n === 1 ? L`أمس` : speaks === 'ckb' ? `${new Date(d).getDate()}ی ${MONTHS[new Date(d).getMonth()]}` : new Date(d).toLocaleDateString(where(), { day: 'numeric', month: 'long' }); };
  window.SupportChat = { open({ token, getToken, language = 'ar', title, name = '', color, logo, dir, expanded = false }) {
    speaks = ['ar', 'en', 'ckb'].includes(language) ? language : 'ar'; title ||= L`راسل المتجر`;
    const host = el('div', { dir: dir || (speaks === 'en' ? 'ltr' : 'rtl'), lang: speaks }); const root = host.attachShadow({ mode: 'open' });
    const own = color && readable(color); if (own) { host.style.setProperty('--accent', own[0]); host.style.setProperty('--on-accent', own[1]); host.style.setProperty('--live-icon', 'currentColor'); }
    if (!document.querySelector('link[data-support-chat]')) { const f = el('link', { rel: 'stylesheet', href: `${service}theme/fonts.css` }); f.dataset.supportChat = ''; document.head.append(f); } // typefaces only work from the page itself
    const badge = el('span', { className: 'n', hidden: true }); const bubble = el('button', { className: 'b', ariaLabel: title }, icon('chat'), badge);
    const list = el('div', { className: 'm' }); list.setAttribute('aria-live', 'polite'); const state = el('div', { className: 's', hidden: true }); state.setAttribute('role', 'status');
    const text = el('textarea', { maxLength: 5000, placeholder: L`اكتب رسالتك`, ariaLabel: L`رسالتك` }); const file = el('input', { type: 'file', accept: 'image/*', hidden: true }); const add = el('button', { type: 'button', className: 'c', ariaLabel: L`صورة`, onclick: () => file.click() }, icon('photo'));
    const form = el('form', {}, add, file, text, el('button', { className: 'g' }, L`أرسل`)); const thumb = el('img', { alt: L`الصورة التي سترسلها` }); const strip = el('div', { className: 'a', hidden: true }, thumb, el('button', { type: 'button', onclick: () => attach(null) }, L`أزل الصورة`)); const ask = el('div', { className: 'q', hidden: true }); const tray = el('div', { className: 't', hidden: true });
    const letter = [...name.replace(/^(متجر|شركة)\s+/, '').trim()][0];
    const panel = el('div', { className: 'p', hidden: !expanded }, el('div', { className: 'h' }, ...(logo ? [el('img', { className: 'l', src: logo, alt: '' })] : letter ? [el('span', { className: 'l' }, letter)] : []), el('div', {}, el('b', {}, name || title), ...(name ? [el('span', {}, L`يجيبك المتجر هنا`)] : [])), el('button', { type: 'button', ariaLabel: L`إغلاق`, onclick: () => bubble.click() }, icon('close'))), list, ask, state, tray, strip, form);
    root.append(el('link', { rel: 'stylesheet', href: `${service}theme/theme.css` }), el('style', {}, css), panel, bubble); document.body.append(host);
    let day = '', last = 0, unread = 0, pending = null, picture = null, asking = '', thanked = false, timer, busy = false, stopped = false;
    const say = (t) => { state.textContent = t || ''; state.hidden = !t; };
    async function call(path, body, key, retried) {
      const res = await fetch(service + path, { method: body ? 'POST' : 'GET', body: body instanceof Blob ? body : body && JSON.stringify(body), headers: { 'content-type': body instanceof Blob ? body.type : 'application/json', 'x-widget-token': token, ...(key && { 'idempotency-key': key }) } });
      if (res.status === 401 && getToken && !retried) { token = await getToken(); return call(path, body, key, true); }
      const data = await res.json(); if (!res.ok) throw Object.assign(new Error(data.error), { status: res.status }); return data;
    }
    function attach(blob) { if (thumb.src) URL.revokeObjectURL(thumb.src); picture = blob; strip.hidden = !blob; if (blob) thumb.src = URL.createObjectURL(blob); else thumb.removeAttribute('src'); }
    file.onchange = async () => { const [f] = file.files; file.value = ''; if (!f) return; try { attach(await (await import(`${service}picture.js`)).toJpeg(f)); say(''); } catch { say(L`تعذر فتح هذه الصورة. جرّب صورة أخرى.`); } };
    function photo({ id, width, height }) { // the token travels in a header, so the picture is fetched and shown from memory
      const img = el('img', { alt: L`صورة` }); const b = el('button', { type: 'button', className: 'i', ariaLabel: L`كبّر الصورة` }, img); b.style.aspectRatio = `${width} / ${Math.min(height, width * 1.4)}`;
      const get = async (again) => { const res = await fetch(`${service}api/widget/pictures/${id}`, { headers: { 'x-widget-token': token } }); if (res.status === 401 && getToken && !again) { token = await getToken(); return get(true); } if (!res.ok) throw new Error(); return res.blob(); };
      const show = () => { const z = el('button', { type: 'button', className: 'z', ariaLabel: L`إغلاق` }, el('img', { alt: L`صورة`, src: img.src })); z.onclick = () => z.remove(); root.append(z); z.focus(); };
      const start = () => get().then((blob) => { img.src = URL.createObjectURL(blob); b.onclick = show; }, () => { img.alt = L`لم تُفتح الصورة. اضغط لتحاول.`; b.onclick = start; }); start(); return b;
    }
    function question(q) { // once, after the store closes the chat; then about the platform's team, if it answered too
      const now = q ? q.about : ''; if (now === asking) return; asking = now; thanked = false; ask.hidden = !q; if (!q) return;
      let score = 0; const words = el('input', { maxLength: 500, placeholder: L`تريد أن تضيف شيئاً؟ (اختياري)`, ariaLabel: L`تعليقك`, hidden: true }); const done = el('button', { type: 'button', className: 'g', hidden: true }, L`أرسل التقييم`);
      const marks = [1, 2, 3, 4, 5].map((n) => el('button', { type: 'button', ariaLabel: L`${n} من 5`, onclick: () => { score = n; marks.forEach((m, i) => m.classList.toggle('on', i < n)); words.hidden = done.hidden = false; } }, icon('starfull')));
      done.onclick = async () => { try { const { next } = await call('api/widget/rating', { about: q.about, score, comment: words.value }); if (next) question(next); else { thanked = true; ask.replaceChildren(L`شكراً لك.`); } } catch { say(L`لم يصل تقييمك. حاول مرة ثانية.`); } };
      ask.replaceChildren(q.about === 'platform' ? L`وكيف كان فريق ${q.name} معك؟` : L`كيف كانت خدمتنا؟`, el('div', {}, ...marks), words, el('div', {}, done));
    }
    // The assistant's part: its buttons above the box while it answers, and what it shows under its words.
    let hello = null;
    function helping(a) {
      tray.hidden = !a; list.classList.toggle('off', !a); if (!a) return; if (!last && !hello) { hello = el('div', { className: 'x' }, a.hello); list.append(hello); }
      if (!tray.children.length) tray.append(...a.buttons.map((b) => el('button', { type: 'button', onclick: () => send({ body: b.label, choice: b.id }) }, b.label)));
    }
    const REASONS = { abuse: L`إساءة أو تهديد`, fraud: L`احتيال`, spam: L`إعلان مزعج`, privacy: L`معلومات خاصة`, other: L`سبب آخر` };
    function report(m, dots) { // one message of the store, to whoever runs the platform; the rest of the chat is not shown to them
      let reason = null; const note = el('input', { maxLength: 500, placeholder: L`تريد أن تضيف شيئاً؟ (اختياري)`, ariaLabel: L`ملاحظة` }); const back = el('button', { type: 'button', onclick: () => sheet.remove() }, L`رجوع`);
      const marks = Object.entries(REASONS).map(([k, label]) => { const b = el('button', { type: 'button', onclick: () => { reason = k; for (const x of marks) x.setAttribute('aria-pressed', x === b); go.hidden = false; } }, label); b.setAttribute('aria-pressed', 'false'); return b; });
      const go = el('button', { type: 'button', className: 'g', hidden: true, onclick: async () => { try { await call(`api/widget/messages/${m.id}/report`, { reason, note: note.value }); dots.replaceWith(el('small', {}, L`أبلغتَ عنها`)); sheet.replaceChildren(el('b', {}, L`وصل بلاغك`), L`تراجع إدارة المنصة هذه الرسالة وحدها، وتحذفها إن خالفت.`, back); } catch { say(L`لم يصل بلاغك. حاول مرة ثانية.`); sheet.remove(); } } }, L`أرسل البلاغ`);
      const sheet = el('div', { className: 'r' }, el('b', {}, L`لماذا تبلغ عن الرسالة؟`), el('div', { className: 'x' }, m.body || L`صورة`), ...marks, note, go, back); panel.append(sheet);
    }
    const dotsFor = (m) => { const b = el('button', { type: 'button', className: 'k', ariaLabel: L`أبلغ عن هذه الرسالة` }, icon('more')); b.onclick = () => report(m, b); return b; };
    function shown({ cards = [], choices = [], pick }) {
      return el('div', { className: 'o' }, ...cards.map((c) => el('div', {}, el('b', {}, L`طلب ${c.number}`), ...[c.status, c.total && L`المبلغ ${c.total}`, c.date && L`موعد التوصيل ${c.date}`, c.courier && L`المندوب ${c.courier}`].filter(Boolean).map((x) => el('span', {}, x)),
        ...(pick ? [el('button', { type: 'button', onclick: () => send({ body: L`طلب ${c.number}`, choice: pick, order: c.ref }) }, L`هذا الطلب`)] : c.link ? [el('a', { href: c.link, target: '_blank', rel: 'noopener noreferrer' }, L`تتبّع الطلب`)] : []))),
      ...choices.map((c) => el('button', { type: 'button', onclick: () => send({ body: c.label, choice: c.id }) }, c.label)));
    }
    async function load() {
      if (busy) return; busy = true;
      try {
        const { messages, question: q, assistant, blocked } = await call(`api/widget/messages?limit=100${last ? `&after=${last}` : ''}`); const fresh = messages.filter((m) => m.sequenceNumber > last);
        for (const m of fresh) { last = m.sequenceNumber; if (!m.mine && panel.hidden) unread++; const on = dayName(m.createdAt); if (on !== day) { day = on; list.append(el('span', { className: 'd' }, on)); } list.append(el('div', { className: `x${m.mine ? ' me' : ''}` }, ...(m.mine ? [] : [el('small', {}, m.senderSide === 'system' ? L`${m.senderName}، رد تلقائي` : m.senderName)]), ...(m.picture ? [photo(m.picture)] : []), m.removed ? L`حُذفت هذه الرسالة بعد مراجعة المنصة.` : m.body, ...(m.extra ? [shown(m.extra)] : []), el('div', { className: 'e' }, el('small', {}, clock(m.createdAt)), ...(m.senderSide === 'store' && !m.removed ? [m.reported ? el('small', {}, L`أبلغتَ عنها`) : dotsFor(m)] : [])))); }
        if (q || !thanked) question(q); if (fresh.some((m) => m.mine)) question(null); helping(q ? null : assistant);
        if (fresh.length) { list.scrollTop = list.scrollHeight; if (!panel.hidden) call('api/widget/read', { seq: last }).catch(() => {}); }
        badge.textContent = unread; badge.hidden = !unread; form.hidden = Boolean(blocked); if (blocked) say(L`لا يستقبل المتجر رسائل منك الآن.`); else if (!pending) say('');
      } catch (e) { if (e.status === 401 || e.status === 403) { stopped = true; say(L`انتهت هذه المحادثة. حدّث الصفحة لتكملها.`); } } finally { busy = false; }
    }
    const loop = async () => { if (!document.hidden) await load(); if (!stopped) timer = setTimeout(loop, panel.hidden ? 15000 : 4000); }; loop();
    bubble.onclick = () => { panel.hidden = !panel.hidden; if (!panel.hidden) { unread = 0; badge.hidden = true; list.scrollTop = list.scrollHeight; text.focus(); if (last) call('api/widget/read', { seq: last }).catch(() => {}); clearTimeout(timer); loop(); } };
    form.onsubmit = (e) => { e.preventDefault(); const body = text.value.trim(); if (body || picture) send({ body, picture }); };
    async function send(what) { // a try that failed keeps its key, so sending it again cannot write it twice
      if (form.busy) return; if (!pending || ['body', 'picture', 'choice', 'order'].some((k) => pending[k] !== what[k])) pending = { ...what, key: crypto.randomUUID() }; form.busy = true;
      try {
        const { body, choice, order, key } = pending; if (pending.picture && !pending.pictureId) pending.pictureId = (await call('api/widget/pictures', pending.picture)).pictureId;
        await call('api/widget/messages', { body, pictureId: pending.pictureId, choice, order }, key); pending = null; if (!choice) { text.value = ''; attach(null); } say(''); await load(); }
      catch (err) { say(err.status === 429 ? L`أرسلت رسائل كثيرة. انتظر دقيقة ثم أرسل.` : L`لم تصل رسالتك. حاول مرة ثانية.`); } finally { form.busy = false; }
    }
    return { close() { stopped = true; clearTimeout(timer); host.remove(); } };
  } };
})();
