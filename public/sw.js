// Shows notifications while the page is closed: to staff, and to a customer who asked to hear of an order. It keeps no pages and no messages on the device.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('push', (e) => {
  let n = {}; try { n = e.data.json(); } catch { /* shown as a plain notice below */ }
  e.waitUntil(self.registration.showNotification(n.title || 'رسالة جديدة', { body: n.body || '', tag: n.tag || 'message', renotify: true, dir: n.language === 'en' ? 'ltr' : 'rtl', lang: n.language || 'ar', icon: './theme/icon-192.png', data: { conversation: n.conversation || null, contact: n.contact || null, ticket: n.ticket || null, order: /^[a-z2-9]{24}$/.test(n.order) ? n.order : null, page: ['reports', 'announcements'].includes(n.page) ? n.page : null } }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const { conversation, contact, ticket, page, order } = e.notification.data || {}; const home = self.registration.scope;
  if (order) { e.waitUntil(self.clients.openWindow(`${home}order#${order}`)); return; } // a customer's own page, not the staff's
  const place = page ? `${home}${page}` : ticket ? `${home}complaints` : contact ? `${home}external` : home; const what = page ? { page } : ticket ? { ticket } : contact ? { contact } : conversation ? { conversation } : null;
  e.waitUntil((async () => {
    const open = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).find((c) => new URL(c.url).pathname === new URL(place).pathname);
    if (open) { await open.focus(); if (what) open.postMessage(what); return; }
    await self.clients.openWindow(what && !page ? `${place}#${new URLSearchParams(what)}` : place);
  })());
});
