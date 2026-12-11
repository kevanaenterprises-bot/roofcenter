// Service worker: shows Dent Center notifications even when the app is closed, and opens the right screen when one is tapped.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

self.addEventListener('push', e => {
  let m = {};
  try { m = e.data ? e.data.json() : {}; } catch { m = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(m.title || 'Dent Center', {
    body: m.body || '',
    tag: m.tag || undefined,
    renotify: !!m.tag,
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    data: { url: m.url || '/driver' },
    requireInteraction: !!m.urgent,
  }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const target = new URL(e.notification.data?.url || '/driver', self.location.origin).href;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const samePage = wins.find(w => w.url.split('#')[0] === target.split('#')[0]);
    if (samePage) { await samePage.focus(); return samePage.navigate ? samePage.navigate(target).catch(() => samePage.postMessage({ open: target })) : samePage.postMessage({ open: target }); }
    return self.clients.openWindow(target);
  })());
});
