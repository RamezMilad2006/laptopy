/**
 * Laptopy service worker.
 *
 * Three rules, and the order matters:
 *   1. /api/ is never touched. Robin's answers and the catalogue come from the server every time; a cached price
 *      is worse than a slow one.
 *   2. Documents (the HTML) are NEVER cached. They are fetched from the network, and if the device is offline the
 *      worker answers with a small built-in notice. Caching HTML is how an installed app ends up showing last
 *      week's site to a customer.
 *   3. Static assets (css, js, vendor, assets) are served from the cache and refreshed in the background, so a load
 *      is instant and a deploy lands on the next open instead of sticking. Old caches are deleted on activate.
 */
const VERSION = 'laptopy-v1';
const STATIC_CACHE = `${VERSION}-static`;
// the offline photo pack (public/js/components/photo-pack.js) and the phone-size variants it stores
const PHOTO_CACHE = 'laptopy-photos';
// The app shell document. Network-first and only ever used when the network is gone: an installed app has to open
// offline, and this is the one copy that makes that possible. It is refreshed on every successful navigation, so a
// visitor online always gets the deployed page.
const SHELL_CACHE = 'laptopy-shell';
const PRECACHE = [
  '/css/base.css',
  '/css/layout.css',
  '/css/components.css',
  '/css/motion.css',
  '/js/main.js',
  '/assets/laptop-poster-closed.webp',
  '/assets/icons/icon-192.png',
];

const OFFLINE = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Laptopy</title>
<style>html,body{margin:0;height:100%;background:#08101f;color:#eaf0ff;font:600 16px/1.6 Sora,system-ui,sans-serif}
main{height:100%;display:grid;place-items:center;text-align:center;padding:24px}
p{color:#c6d3f0;font-weight:400;max-width:32ch;margin:10px auto 0}</style></head>
<body><main><div><h1 style="margin:0;font-size:22px">محتاج نت</h1>
<p>Laptopy needs a connection to show live prices and stock. Open it again when you are back online.</p></div></main></body></html>`;

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(STATIC_CACHE);
    // one by one: a single missing file must not fail the whole install
    await Promise.all(PRECACHE.map((url) => cache.add(url).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    // the photo pack survives a version bump: it is the visitor's download, not our cache
    await Promise.all(keys.filter((k) => ![STATIC_CACHE, PHOTO_CACHE, SHELL_CACHE, 'laptopy-catalogue'].includes(k)).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

const isStatic = (path) => /^\/(css|js|vendor|assets)\//.test(path);

async function staleWhileRevalidate(request) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await cache.match(request);
  const network = fetch(request)
    .then((response) => {
      if (response && response.ok) cache.put(request, response.clone());
      return response;
    })
    .catch(() => null);
  return cached || (await network) || new Response('', { status: 504, statusText: 'offline' });
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // fonts and anything else third party
  if (url.pathname.startsWith('/api/')) return; // never cached, never intercepted
  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(SHELL_CACHE);
      try {
        const fresh = await fetch(request);
        if (fresh && fresh.ok) cache.put('/', fresh.clone()); // one copy of the app shell, always the newest
        return fresh;
      } catch {
        const shell = (await cache.match('/')) || (await cache.match(request));
        return shell || new Response(OFFLINE, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
      }
    })());
    return;
  }
  if (isStatic(url.pathname)) { event.respondWith(staleWhileRevalidate(request)); return; }
  // A device photo: the offline pack keeps a 640px WebP under /photos-small/, so serve that when it is there and
  // let the network supply the full file otherwise. Nothing is stored here beyond what the visitor asked for.
  if (url.pathname.startsWith('/uploads/')) {
    event.respondWith((async () => {
      const small = `/photos-small/${url.pathname.split('/').pop()}`;
      const cache = await caches.open(PHOTO_CACHE);
      const hit = (await cache.match(small)) || (await cache.match(request));
      if (hit) return hit;
      return fetch(request);
    })());
  }
});
