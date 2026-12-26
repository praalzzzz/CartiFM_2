/*
 * CartiFM service worker.
 *
 * Scope of caching is deliberately narrow and honest:
 *   - static build assets and artwork: cache-first (fast repeat loads, offline shell)
 *   - navigations: network-first with a cached shell fallback when offline
 *   - /api/*, /media/*, /socket.io/*: never cached. Audio is NOT silently stored by
 *     the service worker. Deliberate offline downloads go through the app's own
 *     Cache API storage ("Music" cache) so the Downloads page can list and clear them.
 */
const VERSION = 'cartifm-v1';
const SHELL = `${VERSION}-shell`;
const ART = `${VERSION}-art`;

const SHELL_ASSETS = ['/', '/manifest.webmanifest', '/brand/icon.svg', '/brand/icon-192.png', '/favicon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL).then((cache) => cache.addAll(SHELL_ASSETS).catch(() => {})).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => !key.startsWith(VERSION) && key !== 'cartifm-offline-audio').map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Real-time + API + audio streaming stay on the network.
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/socket.io/') || url.pathname.startsWith('/media/')) return;

  // Artwork and brand assets: cache-first.
  if (url.pathname.startsWith('/art/') || url.pathname.startsWith('/brand/') || /\.(png|svg|jpg|jpeg|webp|woff2)$/.test(url.pathname)) {
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ||
          fetch(request).then((response) => {
            if (response.ok) {
              const copy = response.clone();
              caches.open(ART).then((cache) => cache.put(request, copy));
            }
            return response;
          }).catch(() => cached),
      ),
    );
    return;
  }

  // Navigations: network-first, cached shell when offline.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(SHELL).then((cache) => cache.put('/', copy));
          return response;
        })
        .catch(() => caches.match('/').then((cached) => cached || new Response('Offline', { status: 503 }))),
    );
    return;
  }

  // Other same-origin assets: stale-while-revalidate.
  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request)
        .then((response) => {
          if (response.ok) caches.open(ART).then((cache) => cache.put(request, response.clone()));
          return response;
        })
        .catch(() => cached);
      return cached || network;
    }),
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'skip-waiting') self.skipWaiting();
});
