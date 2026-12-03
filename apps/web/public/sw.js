const CACHE = 'form-shell-v1';
const ASSETS = __FORM_PRECACHE__;
const CATALOG_CACHE = 'form-catalog-v1';
const CATALOG_ASSETS = new Set(__FORM_CATALOG_PRECACHE__);

async function precacheCatalog() {
  const cache = await caches.open(CATALOG_CACHE);
  const assets = [...CATALOG_ASSETS];
  const present = await Promise.all(assets.map((asset) => cache.match(asset)));
  const missing = assets.filter((_, index) => !present[index]);
  if (missing.length) await cache.addAll(missing);
}

self.addEventListener('install', (event) => {
  event.waitUntil(Promise.all([
    caches.open(CACHE).then((cache) => cache.addAll(ASSETS)),
    precacheCatalog()
  ]).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys
    .filter((key) => key.startsWith('form-shell-') ? key !== CACHE : key.startsWith('form-catalog-') && key !== CATALOG_CACHE)
    .map((key) => caches.delete(key)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;
  if (!url.search && CATALOG_ASSETS.has(url.pathname)) {
    event.respondWith(caches.open(CATALOG_CACHE).then(async (cache) => {
      const cached = await cache.match(event.request);
      if (cached) return cached;
      const response = await fetch(event.request);
      if (response.ok) await cache.put(event.request, response.clone()).catch(() => {});
      return response;
    }));
    return;
  }
  if (event.request.mode === 'navigate') {
    event.respondWith(fetch(event.request).then((response) => {
      if (response.ok) {
        const copy = response.clone();
        caches.open(CACHE).then((cache) => cache.put('/', copy));
      }
      return response;
    }).catch(() => caches.match('/')));
    return;
  }
  event.respondWith(caches.match(event.request).then((cached) => cached || fetch(event.request).then((response) => {
    if (response.ok && (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/') || url.pathname.startsWith('/catalog/'))) {
      const copy = response.clone();
      caches.open(CACHE).then((cache) => cache.put(event.request, copy));
    }
    return response;
  })));
});
