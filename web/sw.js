// Caches the voice clips (local files or Amazon Polly via the API) and road data so warnings still play on a weak signal.
// App code is always fetched fresh (network first) so updates show up immediately.
const CACHE = 'kavach-v1';

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['data/corridor-yex.json']).catch(() => {})));
});

self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  const same = url.origin === location.origin;
  // Same-origin clips and road data, plus the Polly clips served by the HTTP API (/voice/).
  if ((same && (url.pathname.includes('/audio/') || url.pathname.includes('/data/'))) || url.pathname.includes('/voice/')) {
    e.respondWith(
      caches.match(e.request).then(
        (hit) =>
          hit ||
          fetch(e.request).then((res) => {
            if (res.ok) caches.open(CACHE).then((c) => c.put(e.request, res.clone()));
            return res;
          })
      )
    );
  }
});
