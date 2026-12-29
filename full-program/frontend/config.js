// Frontend config - NO hardcoded localhost. Priority: window.__CONFIG__.API_BASE > <meta name="api-base"> > same-origin > localStorage override
(function(){
  const meta = document.querySelector('meta[name="api-base"]')?.content?.trim();
  const win = (window.__CONFIG__ && window.__CONFIG__.API_BASE) || '';
  const stored = localStorage.getItem('apiBase') || '';
  // Same-origin by default: when frontend is served from same host as API, API='' works.
  const api = win || meta || stored || '';
  window.APP_CONFIG = { API_BASE: api, ALLOW_DEMO_LOGIN: false };
  // Fetch /api/config once to learn allowDemoLogin (non-blocking)
  fetch((api || '') + '/api/config').then(r=>r.json()).then(c=>{ window.APP_CONFIG.ALLOW_DEMO_LOGIN = !!c.allowDemoLogin; }).catch(()=>{});
})();
