/* Storefront service worker — app shell only.
 * SECURITY: API traffic (/api/*) and every non-GET request is NEVER cached and never answered from cache,
 * so authenticated data cannot leak across sessions or users through the Cache Storage.
 * Upgrades are user-controlled: a new worker waits until the page sends SKIP_WAITING. */
const VERSION = 'sf-shell-v3';
const SHELL = ['/', '/manifest.webmanifest', '/icon.svg', '/offline.html'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((cache) => cache.addAll(SHELL)));
});
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('sf-shell-') && k !== VERSION).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});
self.addEventListener('message', (event) => { if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting(); });

function cacheable(url, request) {
  if (request.method !== 'GET') return false;
  if (url.origin !== self.location.origin) return false;
  if (url.pathname.startsWith('/api/')) return false;
  return true;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (!cacheable(url, request)) return; // network only, untouched

  if (request.mode === 'navigate') {
    // Network first so deploys are picked up; fall back to the cached shell when offline.
    event.respondWith((async () => {
      try {
        const res = await fetch(request);
        if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put('/', copy)); }
        return res;
      } catch {
        return (await caches.match('/')) || (await caches.match('/offline.html')) || Response.error();
      }
    })());
    return;
  }
  // Hashed build assets and static files: cache-first, populate on first use.
  event.respondWith((async () => {
    const cached = await caches.match(request);
    if (cached) return cached;
    const res = await fetch(request);
    if (res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(request, copy)); }
    return res;
  })());
});
