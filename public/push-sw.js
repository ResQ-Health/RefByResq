/* Push handling, imported into the generated service worker.
   Lock screens are not private: notifications never name a patient or a finding. */
const SAFE = /^\/(results|referrals|payments|appointments|notifications)(\/[A-Za-z0-9_-]{1,64}){0,2}$/;
const TEXT = {
  critical_result: 'An urgent result needs your review.',
  result_ready: 'A new result is ready.',
  paid: 'A patient has paid.',
  booked: 'A booking is confirmed.',
  booking_changed: 'A centre changed a booking.',
};

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) { data = {}; }
  const kind = typeof data.kind === 'string' ? data.kind : 'system';
  const path = typeof data.path === 'string' && SAFE.test(data.path) ? data.path : '/notifications';
  event.waitUntil(self.registration.showNotification(kind === 'critical_result' ? 'Urgent result' : 'RefByResQ', {
    body: TEXT[kind] || 'You have a new update.',
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag: kind === 'critical_result' ? 'critical' : kind,
    renotify: kind === 'critical_result',
    requireInteraction: kind === 'critical_result',
    data: { path },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const path = (event.notification.data && SAFE.test(event.notification.data.path)) ? event.notification.data.path : '/notifications';
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) {
      if (new URL(c.url).origin === self.location.origin) {
        await c.focus();
        if ('navigate' in c) return c.navigate(path);
      }
    }
    return self.clients.openWindow(path);
  })());
});
