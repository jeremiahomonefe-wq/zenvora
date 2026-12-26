// Deliberately caches nothing: balances and account data must never be served stale or left on the device.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  if (e.request.mode === 'navigate') e.respondWith(fetch(e.request).catch(() => new Response('<meta name="viewport" content="width=device-width"><body style="font-family:sans-serif;text-align:center;padding:3rem"><h2>You are offline</h2><p>Check your connection and try again.</p>', { headers: { 'content-type': 'text/html' } })));
});
self.addEventListener('push', (e) => {
  const d = e.data ? e.data.json() : {};
  e.waitUntil(self.registration.showNotification(d.title || 'Zenvora', { body: d.body || '', icon: '/icon-192.png', badge: '/icon-192.png' }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((w) => (w[0] ? w[0].focus() : self.clients.openWindow('/#/notifications'))));
});
