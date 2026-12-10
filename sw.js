// Stockfish Arrow app — offline cache.
// Pages and files load from the network first (so updates show up straight away) and fall back
// to the copy saved last time, so the app still opens without internet.
const CACHE = 'sfa-app-v1';
const CORE = ['./', './index.html', './manifest.webmanifest', './app/icon-192.png', './app/icon-512.png',
  './lib/chess.js', './lib/grade.js', './lib/openings.js',
  './ext/lib/vision.js', './ext/lib/pieces.js', './ext/lib/explain.js', './ext/lib/openings.js'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all(CORE.map((u) => c.add(u).catch(() => {})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const r = e.request;
  if (r.method !== 'GET' || new URL(r.url).origin !== location.origin) return;
  e.respondWith(
    fetch(r).then((res) => {
      if (res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(r, copy)); }
      return res;
    }).catch(() => caches.match(r, { ignoreSearch: r.mode === 'navigate' }).then((m) => m || caches.match('./index.html')))
  );
});
