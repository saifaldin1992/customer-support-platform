// Frontend v3 - CANONICAL (Round 2+3). Use with frontend/index.html by loading app_v3.js instead of app.js.
// JWT Bearer only. No x-user-id / x-role headers. API base from window.__CONFIG__ / meta / same-origin.
const API = () => (window.APP_CONFIG?.API_BASE ?? '');
function authHeaders(extra={}) {
  const t = localStorage.getItem('jwt');
  return { 'Content-Type':'application/json', ...(t ? { 'Authorization': 'Bearer '+t } : {}), ...extra };
}
function toast(msg){ const t=document.getElementById('toast'); if(!t) return; t.textContent=msg; setTimeout(()=>t.textContent='',3000); }
async function loadConversations(){
  const list=document.getElementById('convList'); if(!list) return; list.textContent='Loading...';
  try{
    const r=await fetch(API()+'/api/conversations',{headers:authHeaders()});
    const data=await r.json(); if(!r.ok) throw new Error(data.error||'LOAD_FAILED');
    const convs=data.conversations||[];
    if(!convs.length){ list.innerHTML='<div class="card">No conversations yet. Create one via Widget or DB.</div>'; return; }
    list.innerHTML=convs.map(c=>`<div class="card"><b>${c.id}</b><div>Status: ${c.status} | Channel: ${c.channel} | SLA Breached: ${c.sla_breached}</div></div>`).join('');
  }catch(e){ list.innerHTML='<div class="card">Error: '+String(e.message)+' - Token present: '+(!!localStorage.getItem('jwt'))+'</div>'; }
}
async function issueWidgetToken(){
  // Staff action: mint a widget token for a conversation (or new conversation)
  try{
    const r=await fetch(API()+'/api/widget/token',{method:'POST',headers:authHeaders(),body:JSON.stringify({})});
    const d=await r.json(); if(!r.ok) throw new Error(d.error||'WIDGET_TOKEN_FAILED');
    localStorage.setItem('widgetToken', d.token);
    toast('Widget token issued for conversation '+d.conversationId);
    return d;
  }catch(e){ toast('Widget token error: '+String(e.message)); throw e; }
}
document.getElementById('loginBtn')?.addEventListener('click', async ()=>{
  const tenantId=document.getElementById('tenantId').value.trim();
  const role=document.getElementById('role').value;
  try{
    const r=await fetch(API()+'/api/auth/demo-login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({tenantId,role})});
    const d=await r.json(); if(!r.ok) throw new Error(d.error||'LOGIN_FAILED');
    localStorage.setItem('jwt', d.token); toast('Logged in (JWT demo)');
    loadConversations();
  }catch(e){ toast('Login error: '+e.message); }
});
document.getElementById('loadBtn')?.addEventListener('click', loadConversations);
document.getElementById('sendBtn')?.addEventListener('click', async ()=>{
  const body=document.getElementById('msgBody').value.trim();
  const conversationId=document.getElementById('convId').value.trim();
  if(!body||!conversationId){ toast('Conversation ID + body required'); return; }
  try{
    const r=await fetch(API()+'/api/messages',{method:'POST',headers:authHeaders({'idempotency-key':crypto.randomUUID()}),body:JSON.stringify({conversationId,body,senderType:'agent'})});
    const data=await r.json(); if(!r.ok) throw new Error(data.error||'SEND_FAILED');
    toast(data.deduped?'Deduped - already sent':'Sent - seq '+data.sequenceNumber);
    document.getElementById('msgBody').value=''; loadConversations();
  }catch(e){ toast('Error: '+String(e.message)); }
});
document.getElementById('createTicketBtn')?.addEventListener('click', async ()=>{
  const title=document.getElementById('ticketTitle').value.trim();
  if(!title){ toast('Title required'); return; }
  try{
    const r=await fetch(API()+'/api/tickets',{method:'POST',headers:authHeaders(),body:JSON.stringify({title})});
    const data=await r.json(); if(!r.ok) throw new Error(data.error||'TICKET_FAILED');
    document.getElementById('ticketResult').textContent='Ticket created: '+data.ticketId; toast('Ticket created');
  }catch(e){ toast('Error: '+String(e.message)); }
});
document.getElementById('issueWidgetBtn')?.addEventListener('click', issueWidgetToken);
document.querySelectorAll('.nav').forEach(btn=>{ btn.addEventListener('click',()=>{ document.querySelectorAll('.nav').forEach(b=>b.classList.remove('active')); btn.classList.add('active'); document.querySelectorAll('.view').forEach(v=>v.classList.add('hidden')); document.getElementById('view-'+btn.dataset.view).classList.remove('hidden'); document.getElementById('title').textContent=btn.textContent; }); });
document.getElementById('langBtn')?.addEventListener('click',()=>{ const html=document.documentElement; const isAr=html.lang==='ar'; html.lang=isAr?'en':'ar'; html.dir=isAr?'ltr':'rtl'; document.getElementById('langBtn').textContent=isAr?'عربي':'EN'; });
loadConversations();
