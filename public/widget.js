// Customer chat bubble. On any page: <script src="https://YOUR-SERVICE/widget.js" defer></script> then
//   SupportChat.open({ token, title })   token comes from the store's own server (POST /api/integration/customer-sessions)
// getToken, when given, is called for a fresh token once the old one expires.
(() => {
  const service = new URL('.', document.currentScript.src).href;
  const css = `:host{all:initial}*{box-sizing:border-box;font-family:system-ui,sans-serif}.b{position:fixed;bottom:20px;inset-inline-end:20px;width:60px;height:60px;border-radius:50%;background:#111827;color:#fff;border:0;font-size:24px;cursor:pointer;z-index:2147483000}
.n{position:absolute;top:-2px;inset-inline-end:-2px;background:#dc2626;border-radius:99px;font-size:13px;min-width:22px;padding:2px 6px}.p{position:fixed;bottom:92px;inset-inline-end:20px;width:360px;max-width:calc(100vw - 24px);height:480px;max-height:calc(100dvh - 110px);background:#fff;border:1px solid #e5e7eb;border-radius:16px;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 10px 30px rgba(0,0,0,.15);z-index:2147483000;color:#111827}
[hidden]{display:none!important}.h{background:#111827;color:#fff;padding:14px;font-weight:700}.m{flex:1;overflow:auto;padding:12px;display:flex;flex-direction:column;gap:8px}.x{background:#f3f4f6;padding:8px 12px;border-radius:12px;max-width:85%;align-self:flex-start;white-space:pre-wrap;overflow-wrap:anywhere}.x.me{background:#111827;color:#fff;align-self:flex-end}.x small{display:block;opacity:.7;font-size:12px}
.s{padding:4px 12px;font-size:13px;color:#991b1b}form{display:flex;gap:8px;padding:10px;border-top:1px solid #e5e7eb}textarea{flex:1;height:44px;padding:10px;border:1px solid #d1d5db;border-radius:10px;resize:none;font-size:16px}.i{padding:0;border:0;background:none;display:block;margin:4px 0;width:200px;cursor:pointer}.i img{display:block;width:100%;height:100%;object-fit:cover;border-radius:10px;background:#e5e7eb}.z{position:fixed;inset:0;background:rgba(0,0,0,.88);display:flex;align-items:center;justify-content:center;border:0;padding:12px;z-index:2147483001;cursor:pointer}.z img{max-width:100%;max-height:100%}
.a{display:flex;gap:10px;align-items:center;padding:8px 12px 0}.a img{height:56px;border-radius:8px}.a button,.q button{background:#f3f4f6;color:#111827;border:0;border-radius:10px;min-height:40px;padding:0 12px;font-size:15px;cursor:pointer}.q{border-top:1px solid #e5e7eb;padding:12px;text-align:center}.q div{display:flex;gap:6px;justify-content:center;margin-top:8px}.q button{min-width:44px;min-height:44px}.q button.on{background:#111827;color:#fff}.q input{width:100%;min-height:44px;border:1px solid #d1d5db;border-radius:10px;padding:10px;margin-top:8px;font-size:16px}form .c{background:#f3f4f6;color:#111827;font-size:15px}
form button{padding:0 14px;min-height:44px;background:#111827;color:#fff;border:0;border-radius:10px;font-size:16px}`;
  const el = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  window.SupportChat = { open({ token, getToken, title = 'راسل المتجر', dir = 'rtl', expanded = false }) {
    const host = el('div', { dir }); const root = host.attachShadow({ mode: 'open' });
    const badge = el('span', { className: 'n', hidden: true }); const bubble = el('button', { className: 'b', ariaLabel: title }, '💬', badge);
    const list = el('div', { className: 'm' }); list.setAttribute('aria-live', 'polite'); const state = el('div', { className: 's', hidden: true }); state.setAttribute('role', 'status');
    const text = el('textarea', { maxLength: 5000, placeholder: 'اكتب رسالتك', ariaLabel: 'رسالتك' }); const file = el('input', { type: 'file', accept: 'image/*', hidden: true }); const add = el('button', { type: 'button', className: 'c', onclick: () => file.click() }, 'صورة');
    const form = el('form', {}, add, file, text, el('button', {}, 'إرسال')); const thumb = el('img', { alt: 'الصورة التي سترسلها' }); const strip = el('div', { className: 'a', hidden: true }, thumb, el('button', { type: 'button', onclick: () => attach(null) }, 'أزل الصورة')); const ask = el('div', { className: 'q', hidden: true });
    const panel = el('div', { className: 'p', hidden: !expanded }, el('div', { className: 'h' }, title), list, ask, state, strip, form);
    root.append(el('style', {}, css), panel, bubble); document.body.append(host);
    let last = 0, unread = 0, pending = null, picture = null, asking = false, timer, busy = false, stopped = false;
    const say = (t) => { state.textContent = t || ''; state.hidden = !t; };
    async function call(path, body, key, retried) {
      const res = await fetch(service + path, { method: body ? 'POST' : 'GET', body: body instanceof Blob ? body : body && JSON.stringify(body), headers: { 'content-type': body instanceof Blob ? body.type : 'application/json', 'x-widget-token': token, ...(key && { 'idempotency-key': key }) } });
      if (res.status === 401 && getToken && !retried) { token = await getToken(); return call(path, body, key, true); }
      const data = await res.json(); if (!res.ok) throw Object.assign(new Error(data.error), { status: res.status }); return data;
    }
    function attach(blob) { if (thumb.src) URL.revokeObjectURL(thumb.src); picture = blob; strip.hidden = !blob; if (blob) thumb.src = URL.createObjectURL(blob); else thumb.removeAttribute('src'); }
    file.onchange = async () => { const [f] = file.files; file.value = ''; if (!f) return; try { attach(await (await import(`${service}picture.js`)).toJpeg(f)); say(''); } catch { say('تعذر فتح هذه الصورة. جرّب صورة أخرى.'); } };
    function photo({ id, width, height }) { // the token travels in a header, so the picture is fetched and shown from memory
      const img = el('img', { alt: 'صورة' }); const b = el('button', { type: 'button', className: 'i', ariaLabel: 'كبّر الصورة' }, img); b.style.aspectRatio = `${width} / ${Math.min(height, width * 1.4)}`;
      const get = async (again) => { const res = await fetch(`${service}api/widget/pictures/${id}`, { headers: { 'x-widget-token': token } }); if (res.status === 401 && getToken && !again) { token = await getToken(); return get(true); } if (!res.ok) throw new Error(); return res.blob(); };
      const show = () => { const z = el('button', { type: 'button', className: 'z', ariaLabel: 'إغلاق' }, el('img', { alt: 'صورة', src: img.src })); z.onclick = () => z.remove(); root.append(z); z.focus(); };
      const start = () => get().then((blob) => { img.src = URL.createObjectURL(blob); b.onclick = show; }, () => { img.alt = 'لم تُفتح الصورة. اضغط لتحاول.'; b.onclick = start; }); start(); return b;
    }
    function question(on) { // once, after the store closes the chat
      if (on === asking) return; asking = on; ask.hidden = !on; if (!on) return;
      let score = 0; const words = el('input', { maxLength: 500, placeholder: 'تريد أن تضيف شيئاً؟ (اختياري)', ariaLabel: 'تعليقك', hidden: true }); const done = el('button', { type: 'button', hidden: true }, 'أرسل التقييم');
      const marks = [1, 2, 3, 4, 5].map((n) => el('button', { type: 'button', ariaLabel: `${n} من 5`, onclick: () => { score = n; marks.forEach((m, i) => m.classList.toggle('on', i + 1 === n)); words.hidden = done.hidden = false; } }, String(n)));
      done.onclick = async () => { try { await call('api/widget/rating', { score, comment: words.value }); ask.replaceChildren('شكراً لك.'); } catch { say('لم يصل تقييمك. حاول مرة ثانية.'); } };
      ask.replaceChildren('كيف كانت خدمتنا؟ 5 تعني ممتازة.', el('div', {}, ...marks), words, el('div', {}, done));
    }
    async function load() {
      if (busy) return; busy = true;
      try {
        const { messages, askRating } = await call(`api/widget/messages?limit=100${last ? `&after=${last}` : ''}`); const fresh = messages.filter((m) => m.sequenceNumber > last);
        for (const m of fresh) { last = m.sequenceNumber; if (!m.mine && panel.hidden) unread++; list.append(el('div', { className: `x${m.mine ? ' me' : ''}` }, ...(m.mine ? [] : [el('small', {}, m.senderName)]), ...(m.picture ? [photo(m.picture)] : []), m.body)); }
        if (askRating || !ask.textContent.startsWith('شكراً')) question(askRating); if (fresh.some((m) => m.mine)) question(false);
        if (fresh.length) { list.scrollTop = list.scrollHeight; if (!panel.hidden) call('api/widget/read', { seq: last }).catch(() => {}); }
        badge.textContent = unread; badge.hidden = !unread; if (!pending) say('');
      } catch (e) { if (e.status === 401 || e.status === 403) { stopped = true; say('انتهت هذه المحادثة. حدّث الصفحة لتكملها.'); } } finally { busy = false; }
    }
    const loop = async () => { if (!document.hidden) await load(); if (!stopped) timer = setTimeout(loop, panel.hidden ? 15000 : 4000); }; loop();
    bubble.onclick = () => { panel.hidden = !panel.hidden; if (!panel.hidden) { unread = 0; badge.hidden = true; list.scrollTop = list.scrollHeight; text.focus(); if (last) call('api/widget/read', { seq: last }).catch(() => {}); clearTimeout(timer); loop(); } };
    form.onsubmit = async (e) => {
      e.preventDefault(); const body = text.value.trim(); if ((!body && !picture) || form.busy) return; if (!pending || pending.body !== body || pending.picture !== picture) pending = { body, picture, key: crypto.randomUUID() }; form.busy = true;
      try { 
        if (pending.picture && !pending.pictureId) pending.pictureId = (await call('api/widget/pictures', pending.picture)).pictureId;
        await call('api/widget/messages', { body, pictureId: pending.pictureId }, pending.key); pending = null; text.value = ''; attach(null); say(''); await load(); }
      catch (err) { say(err.status === 429 ? 'أرسلت رسائل كثيرة. انتظر دقيقة ثم أرسل.' : 'لم تصل رسالتك. اضغط إرسال مرة ثانية.'); } finally { form.busy = false; }
    };
    return { close() { stopped = true; clearTimeout(timer); host.remove(); } };
  } };
})();
