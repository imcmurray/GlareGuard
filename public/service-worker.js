const CACHE_NAME = 'glareguard-v2';

// Resolved against the service worker script URL, so these follow the
// deploy base path (e.g. /GlareGuard/).
const PRECACHE_URLS = [
  './',
  './index.html',
];

// Install: precache app shell
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting())
  );
});

// Activate: clean old caches
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys
          .filter(key => key !== CACHE_NAME)
          .map(key => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

function isCacheable(response) {
  return !!response && response.status === 200 && response.type === 'basic';
}

function cachePut(event, request, response) {
  const write = caches.open(CACHE_NAME)
    .then(cache => cache.put(request, response))
    .catch(() => {});
  if (typeof event.waitUntil === 'function') event.waitUntil(write);
}

// Cache-first: hashed build assets under /assets/
function cacheFirst(event, request) {
  return caches.match(request).then(cached => {
    if (cached) return cached;
    return fetch(request).then(response => {
      if (isCacheable(response)) cachePut(event, request, response.clone());
      return response;
    });
  });
}

// Network-first: everything else, with offline fallback to the cache
function networkFirst(event, request) {
  return fetch(request).then(
    response => {
      if (isCacheable(response)) cachePut(event, request, response.clone());
      return response;
    },
    async (err) => {
      let cached = await caches.match(request);
      if (!cached && request.mode === 'navigate') {
        cached = await caches.match(request, { ignoreSearch: true })
          || await caches.match('./index.html');
      }
      if (cached) return cached;
      throw err;
    }
  );
}

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Skip non-GET requests
  if (request.method !== 'GET') return;

  // Only handle same-origin requests
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.includes('/assets/')) {
    event.respondWith(cacheFirst(event, request));
  } else {
    event.respondWith(networkFirst(event, request));
  }
});
