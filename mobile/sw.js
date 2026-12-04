// Offline support: cache the app shell and the sample data so the app keeps working on a weak or lost connection.
const CACHE = 'taptruth-app-v1';
const SHELL = ['./', 'index.html', 'app.css?v=1', 'app.js?v=1', 'data/sample-records.json', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// Network first (fresh when online), falling back to the cache when offline.
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok && res.status === 200) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() =>
        caches.match(e.request, {ignoreSearch: false}).then((hit) => {
          if (hit) return hit;
          return e.request.mode === 'navigate' ? caches.match('index.html') : Response.error();
        })
      )
  );
});
