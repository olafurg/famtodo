const CACHE = 'famtodo-v4';
const SHELL = ['/', '/icon-192.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});

// Network first so updates show up right away; cached shell when offline.
// The list itself is cached in localStorage by app.js.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then(async (c) => {
            // Keep one version per asset: drop /app.js?v=old when /app.js?v=new arrives.
            if (url.searchParams.has('v')) for (const r of await c.keys()) { const u = new URL(r.url); if (u.pathname === url.pathname && u.search !== url.search) c.delete(r); }
            c.put(url.pathname + url.search, copy);
          });
        }
        return res;
      })
      .catch(() => caches.match(url.pathname + url.search).then((r) => r || caches.match('/')))
  );
});

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data.json(); } catch { d = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Fam Todo', { body: d.body || '', icon: '/icon-192.png', badge: '/icon-192.png', data: { list: d.list } }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(
    // Open the list the notification is about.
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((ws) => {
      const list = e.notification.data && e.notification.data.list;
      if (!ws[0]) return self.clients.openWindow(list ? `/?list=${list}` : '/');
      if (list) ws[0].postMessage({ list });
      return ws[0].focus();
    })
  );
});
