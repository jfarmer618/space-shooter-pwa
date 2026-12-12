const PREFIX = 'space-shooter-' + self.registration.scope + '-';
const CACHE = PREFIX + '__CACHE_ID__';
const FILES = __PRECACHE__;
self.addEventListener('install', event => event.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  await cache.addAll(FILES.map(path => new Request(new URL(path, self.registration.scope), {cache: 'reload'})));
})()));
// Keep older build assets available to tabs still running an earlier build.
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('message', event => { if (event.data === 'SKIP_WAITING') event.waitUntil(self.skipWaiting()); });
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || !url.href.startsWith(self.registration.scope)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    if (event.request.mode === 'navigate') return (await cache.match(new URL('index.html', self.registration.scope))) || fetch(event.request);
    const current = await cache.match(event.request);
    if (current) return current;
    // Only fall back to old caches for Vite's content-hashed build assets.
    if (url.pathname.startsWith(new URL('assets/', self.registration.scope).pathname) && /-[\w-]{8,}\.(js|css)$/.test(url.pathname)) {
      for (const key of await caches.keys()) {
        if (key !== CACHE && key.startsWith(PREFIX)) {
          const previous = await (await caches.open(key)).match(event.request);
          if (previous) return previous;
        }
      }
    }
    return fetch(event.request);
  })());
});
