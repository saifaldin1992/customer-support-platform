// Customer chat bubble. On any page: <script src="https://YOUR-SERVICE/widget.js" defer></script> then
//   SupportChat.open({ token, title })   token comes from the store's own server (POST /api/integration/customer-sessions)
// getToken, when given, is called for a fresh token once the old one expires.
(() => {
  const service = new URL('.', document.currentScript.src).href;
  const css = `:host{all:initial}*{box-sizing:border-box;font-family:system-ui,sans-serif}.b{position:fixed;bottom:20px;inset-inline-end:20px;width:60px;height:60px;border-radius:50%;background:#111827;color:#fff;border:0;font-size:24px;cursor:pointer;z-index:2147483000}
.n{position:absolute;top:-2px;inset-inline-end:-2px;background:#dc2626;border-radius:99px;font-size:13px;min-width:22px;padding:2px 6px}.p{position:fixed;bottom:92px;inset-inline-end:20px;width:360px;max-width:calc(100vw - 24px);height:480px;max-height:calc(100dvh - 110px);background:#fff;border:1px solid #e5e7eb;border-radius:16px;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 10px 30px rgba(0,0,0,.15);z-index:2147483000;color:#111827}
[hidden]{display:none!important}.h{background:#111827;color:#fff;padding:14px;font-weight:700}.m{flex:1;overflow:auto;padding:12px;display:flex;flex-direction:column;gap:8px}.x{background:#f3f4f6;padding:8px 12px;border-radius:12px;max-width:85%;align-self:flex-start;white-space:pre-wrap;overflow-wrap:anywhere}.x.me{background:#111827;color:#fff;align-self:flex-end}.x small{display:block;opacity:.7;font-size:12px}
.s{padding:4px 12px;font-size:13px;color:#991b1b}form{display:flex;gap:8px;padding:10px;border-top:1px solid #e5e7eb}textarea{flex:1;height:44px;padding:10px;border:1px solid #d1d5db;border-radius:10px;resize:none;font-size:16px}form button{padding:0 14px;min-height:44px;background:#111827;color:#fff;border:0;border-radius:10px;font-size:16px}`;
  const el = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  window.SupportChat = { open({ token, getToken, title = 'راسل المتجر', dir = 'rtl', expanded = false }) {
    const host = el('div', { dir }); const root = host.attachShadow({ mode: 'open' });
    const badge = el('span', { className: 'n', hidden: true }); const bubble = el('button', { className: 'b', ariaLabel: title }, '💬', badge);
    const list = el('div', { className: 'm' }); list.setAttribute('aria-live', 'polite'); const state = el('div', { className: 's', hidden: true }); state.setAttribute('role', 'status');
    const text = el('textarea', { maxLength: 5000, placeholder: 'اكتب رسالتك', ariaLabel: 'رسالتك' }); const form = el('form', {}, text, el('button', {}, 'إرسال'));
    const panel = el('div', { className: 'p', hidden: !expanded }, el('div', { className: 'h' }, title), list, state, form);
    root.append(el('style', {}, css), panel, bubble); document.body.append(host);
    let last = 0, unread = 0, pending = null, timer, busy = false, stopped = false;
    const say = (t) => { state.textContent = t || ''; state.hidden = !t; };
    async function call(path, body, key, retried) {
      const res = await fetch(service + path, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { 'content-type': 'application/json', 'x-widget-token': token, ...(key && { 'idempotency-key': key }) } });
      if (res.status === 401 && getToken && !retried) { token = await getToken(); return call(path, body, key, true); }
      const data = await res.json(); if (!res.ok) throw Object.assign(new Error(data.error), { status: res.status }); return data;
    }
    async function load() {
      if (busy) return; busy = true;
      try {
        const { messages } = await call(`api/widget/messages?limit=100${last ? `&after=${last}` : ''}`); const fresh = messages.filter((m) => m.sequenceNumber > last);
        for (const m of fresh) { last = m.sequenceNumber; if (!m.mine && panel.hidden) unread++; list.append(el('div', { className: `x${m.mine ? ' me' : ''}` }, ...(m.mine ? [] : [el('small', {}, m.senderName)]), m.body)); }
        if (fresh.length) { list.scrollTop = list.scrollHeight; if (!panel.hidden) call('api/widget/read', { seq: last }).catch(() => {}); }
        badge.textContent = unread; badge.hidden = !unread; if (!pending) say('');
      } catch (e) { if (e.status === 401 || e.status === 403) { stopped = true; say('انتهت هذه المحادثة. حدّث الصفحة لتكملها.'); } } finally { busy = false; }
    }
    const loop = async () => { if (!document.hidden) await load(); if (!stopped) timer = setTimeout(loop, panel.hidden ? 15000 : 4000); }; loop();
    bubble.onclick = () => { panel.hidden = !panel.hidden; if (!panel.hidden) { unread = 0; badge.hidden = true; list.scrollTop = list.scrollHeight; text.focus(); if (last) call('api/widget/read', { seq: last }).catch(() => {}); clearTimeout(timer); loop(); } };
    form.onsubmit = async (e) => {
      e.preventDefault(); const body = text.value.trim(); if (!body || form.busy) return; if (pending?.body !== body) pending = { body, key: crypto.randomUUID() }; form.busy = true;
      try { await call('api/widget/messages', { body }, pending.key); pending = null; text.value = ''; say(''); await load(); }
      catch (err) { say(err.status === 429 ? 'أرسلت رسائل كثيرة. انتظر دقيقة ثم أرسل.' : 'لم تصل رسالتك. اضغط إرسال مرة ثانية.'); } finally { form.busy = false; }
    };
    return { close() { stopped = true; clearTimeout(timer); host.remove(); } };
  } };
})();
