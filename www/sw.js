const CACHE = 'exir-farma-v116.0';
const ASSETS = ['./', './index.html', './manifest.json', './icon.svg', './egypt-shortages.csv', './exir-medical-feed.json', './egypt-master-catalog.json', './customer-display.html', './med-data.js', './egypt-starter-drugs.csv'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  // Network-First for HTML navigation so PWA/Web users receive fresh releases immediately while staying 100% offline-capable
  if (e.request.mode === 'navigate' || url.pathname.endsWith('/index.html') || url.pathname === '/') {
    e.respondWith(
      fetch(e.request).then(res => {
        if (res && res.ok) {
          const clone = res.clone();
          caches.open(CACHE).then(c => c.put('./index.html', clone));
        }
        return res;
      }).catch(() => caches.match('./index.html', { ignoreSearch: true }))
    );
    return;
  }
  // Network-First for live medical feeds (egypt-shortages.csv, exir-medical-feed.json & egypt-master-catalog.json)
  if (url.pathname.endsWith('/egypt-shortages.csv') || url.pathname.endsWith('/exir-medical-feed.json') || url.pathname.endsWith('/egypt-master-catalog.json')) {
    const cacheKey = url.pathname.endsWith('/egypt-master-catalog.json') ? './egypt-master-catalog.json' : (url.pathname.endsWith('/exir-medical-feed.json') ? './exir-medical-feed.json' : './egypt-shortages.csv');
    e.respondWith(
      fetch(e.request).then(res => {
        if (res && res.ok) {
          const clone = res.clone();
          caches.open(CACHE).then(c => c.put(cacheKey, clone));
        }
        return res;
      }).catch(() => caches.match(cacheKey))
    );
    return;
  }
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(r => r || fetch(e.request).catch(() => caches.match('./index.html'))));
});
