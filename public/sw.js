// The club's service worker.
//
// What it caches: the app shell and the built static files, so a second visit opens from the
// phone instead of the network.
// What it never caches: anything under /api/. A cached tournament result or puzzle answer is a
// wrong result, which is worse than a slow page, so every API call goes to the network and a
// failure shows the offline page rather than an old answer.
//
// VERSION is stamped with the build at build time (scripts/stamp-sw.js). A new deploy therefore
// gets a new cache name, the old caches are deleted on activate, and installed users receive the
// new shell instead of the one they installed.
const VERSION = '__BUILD_VERSION__';
const SHELL_CACHE = 'zc-shell-' + VERSION;
const STATIC_CACHE = 'zc-static-' + VERSION;

const SHELL_FILES = [
  '/',
  '/offline.html',
  '/manifest.json',
  '/Icons/pwa-192.png',
  '/Icons/pwa-512.png',
  '/Icons/pwa-maskable-192.png',
  '/Icons/pwa-maskable-512.png'
];

self.addEventListener('install', (event) => {
  // Take over as soon as the new build is installed. Without this the old worker keeps
  // serving until every tab of the site is closed, which is how a member stays pinned to an
  // older build after a deploy.
  self.skipWaiting();
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL_FILES.map((file) => new Request(file, { cache: 'reload' }))))
      .catch(() => undefined)
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names
      .filter((name) => name !== SHELL_CACHE && name !== STATIC_CACHE)
      .map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

const isApiRequest = (url) => url.pathname.startsWith('/api/');
const isStaticAsset = (url) => (
  url.pathname.startsWith('/static/') ||
  /\.(?:js|css|png|jpe?g|svg|webp|gif|ico|woff2?|ttf)$/i.test(url.pathname)
);

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // The hard rule: results, standings, puzzle answers and member data always come from the
  // network. Nothing under /api/ is ever read from, or written to, a cache.
  if (isApiRequest(url)) return;
  // The worker itself is never cached by the worker, or an update could never be seen.
  if (url.pathname === '/sw.js') return;

  // A page load always goes to the network. If it fails the member gets the offline page, not a
  // cached copy of a page whose results would be stale.
  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        return await fetch(request);
      } catch (error) {
        const offline = await caches.match('/offline.html');
        if (offline) return offline;
        return new Response('You are offline.', { status: 503, headers: { 'Content-Type': 'text/plain' } });
      }
    })());
    return;
  }

  if (isStaticAsset(url)) {
    event.respondWith((async () => {
      const cached = await caches.match(request);
      if (cached) return cached;
      try {
        const fresh = await fetch(request);
        if (fresh && fresh.ok) {
          const cache = await caches.open(STATIC_CACHE);
          cache.put(request, fresh.clone()).catch(() => undefined);
        }
        return fresh;
      } catch (error) {
        const offline = await caches.match('/offline.html');
        if (offline) return offline;
        return new Response('', { status: 504 });
      }
    })());
  }
});
