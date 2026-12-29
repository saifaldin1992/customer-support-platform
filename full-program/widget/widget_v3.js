// Widget v3 - CANONICAL client logic. Include after widget panel HTML.
// Real POST to /api/widget/messages with X-Widget-Token. Customer cannot set tenant/role.
// Token must be injected: window.__WIDGET_TOKEN__ (server-issued via POST /api/widget/token) or localStorage widgetToken.
(function(){
  const sendBtn = document.getElementById('send');
  if (!sendBtn) return;
  sendBtn.addEventListener('click', async ()=>{
    const inp = document.getElementById('input');
    const v = inp.value.trim();
    if (!v) return;
    const d = document.createElement('div'); d.className='msg me'; d.textContent=v;
    document.getElementById('msgs').appendChild(d);
    inp.value='';
    try {
      const api = window.__WIDGET_API_BASE__ || '';
      const token = window.__WIDGET_TOKEN__ || localStorage.getItem('widgetToken') || '';
      if (!token) throw new Error('NO_WIDGET_TOKEN - ask store backend to issue one via POST /api/widget/token');
      const res = await fetch(api + '/api/widget/messages', { method:'POST', headers:{ 'Content-Type':'application/json', 'X-Widget-Token': token, 'idempotency-key': crypto.randomUUID() }, body: JSON.stringify({ conversationId: window.__WIDGET_CONVERSATION_ID__ || '', body: v }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'WIDGET_SEND_FAILED');
      const r=document.createElement('div'); r.className='msg'; r.textContent='تم استلام رسالتك (seq '+data.sequenceNumber+')، سيرد عليك موظف قريبا.'; document.getElementById('msgs').appendChild(r);
    } catch(e) {
      const r=document.createElement('div'); r.className='msg'; r.textContent='خطأ في الإرسال: '+String(e.message); document.getElementById('msgs').appendChild(r);
    }
  });
})();
