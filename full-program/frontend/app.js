// Frontend - Connected to real Backend APIs
// No mock data. All data from /api/* with tenant headers.
// Sidebar SIDE ONLY, no bottom bar.

const API = localStorage.getItem('apiBase') || 'http://localhost:3000';
document.getElementById('apiBase').textContent = API;

function headers() {
  return {
    'Content-Type': 'application/json',
    'x-user-id': '00000000-0000-0000-0000-000000000001',
    'x-tenant-id': document.getElementById('tenantId').value,
    'x-role': document.getElementById('role').value,
    'x-scope': 'store',
  };
}
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  setTimeout(() => t.textContent = '', 3000);
}

async function loadConversations() {
  const list = document.getElementById('convList');
  list.textContent = 'Loading...';
  try {
    const r = await fetch(API + '/api/conversations', { headers: headers() });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || 'LOAD_FAILED');
    const convs = data.conversations || [];
    if (convs.length === 0) { list.innerHTML = '<div class="card">No conversations yet. Create one via Widget or DB.</div>'; return; }
    list.innerHTML = convs.map(c => `<div class="card"><b>${c.id}</b><div>Status: ${c.status} | Channel: ${c.channel} | SLA Breached: ${c.sla_breached}</div></div>`).join('');
  } catch (e) { list.innerHTML = '<div class="card">Error: ' + String(e.message) + ' - Is backend running on ' + API + '?</div>'; }
}

document.getElementById('loadBtn').addEventListener('click', loadConversations);

document.getElementById('sendBtn').addEventListener('click', async () => {
  const body = document.getElementById('msgBody').value.trim();
  const conversationId = document.getElementById('convId').value.trim();
  if (!body || !conversationId) { toast('Conversation ID + body required'); return; }
  const idempotencyKey = crypto.randomUUID();
  try {
    const r = await fetch(API + '/api/messages', {
      method: 'POST',
      headers: { ...headers(), 'idempotency-key': idempotencyKey },
      body: JSON.stringify({ conversationId, body, senderType: 'agent' }),
    });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || 'SEND_FAILED');
    toast(data.deduped ? 'Deduped - already sent' : 'Sent - seq ' + data.sequenceNumber);
    document.getElementById('msgBody').value = '';
    loadConversations();
  } catch (e) { toast('Error: ' + String(e.message)); }
});

document.getElementById('createTicketBtn').addEventListener('click', async () => {
  const title = document.getElementById('ticketTitle').value.trim();
  if (!title) { toast('Title required'); return; }
  try {
    const r = await fetch(API + '/api/tickets', { method: 'POST', headers: headers(), body: JSON.stringify({ title }) });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || 'TICKET_FAILED');
    document.getElementById('ticketResult').textContent = 'Ticket created: ' + data.ticketId;
    toast('Ticket created');
  } catch (e) { toast('Error: ' + String(e.message)); }
});

document.querySelectorAll('.nav').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.nav').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    document.querySelectorAll('.view').forEach(v => v.classList.add('hidden'));
    document.getElementById('view-' + btn.dataset.view).classList.remove('hidden');
    document.getElementById('title').textContent = btn.textContent;
  });
});

document.getElementById('langBtn').addEventListener('click', () => {
  const html = document.documentElement;
  const isAr = html.lang === 'ar';
  html.lang = isAr ? 'en' : 'ar';
  html.dir = isAr ? 'ltr' : 'rtl';
  document.getElementById('langBtn').textContent = isAr ? 'عربي' : 'EN';
});

loadConversations();
