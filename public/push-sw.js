/* Web Push for the ZC Chess Club site.
 *
 * This is a second service worker, registered with its own narrow scope so it never touches
 * the app's caching worker. Its only jobs are to show a notification when a push arrives and
 * to open the right page when the notification is clicked.
 */

self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch (error) {
    payload = { title: 'ZC Chess Club', body: event.data ? event.data.text() : '' };
  }

  const title = payload.title || 'ZC Chess Club';
  const options = {
    body: payload.body || '',
    // The club's own icon: /logo192.png was never in public/, so the notification
    // fell back to a grey placeholder.
    icon: '/Icons/pwa-192.png',
    badge: '/Icons/pwa-192.png',
    tag: payload.tag || 'zc-push',
    data: { url: payload.url || '/' },
    renotify: false
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || '/';

  event.waitUntil((async () => {
    const all = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of all) {
      const url = new URL(client.url);
      if (url.origin === self.location.origin) {
        await client.focus();
        if ('navigate' in client) {
          try { await client.navigate(target); } catch (error) { /* older browsers */ }
        }
        return;
      }
    }
    await clients.openWindow(target);
  })());
});
