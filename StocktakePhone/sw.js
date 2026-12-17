const CACHE = 'stocktake-phone-v3';
const SHELL = ['./', './index.html', './style.css', './app.mjs', './core.mjs', './data.mjs', './firebase-config.js', './manifest.webmanifest', './logo.svg', './logo.png', './icon-192.png', './icon-512.png'];
const SDK = ['firebase-app-compat.js', 'firebase-auth-compat.js', 'firebase-database-compat.js'].map(name => `https://www.gstatic.com/firebasejs/10.12.2/${name}`);
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(async cache => {
    await cache.addAll(SHELL);
    await Promise.allSettled(SDK.map(url => cache.add(url)));
  }));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('stocktake-phone-') && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || !(url.href.startsWith(self.registration.scope) || SDK.includes(url.href))) return;
  if (url.searchParams.has('demo')) return;
  if (url.origin === self.location.origin && url.pathname.endsWith('/logo.png')) { event.respondWith(fetch(event.request).catch(async () => await caches.match(event.request) || caches.match(new URL('./logo.svg', self.registration.scope)))); return; }
  if (event.request.mode === 'navigate') {
    event.respondWith(fetch(event.request).catch(() => caches.match(new URL('./index.html', self.registration.scope)))); return;
  }
  event.respondWith(caches.open(CACHE).then(async cache => {
    const saved = await cache.match(event.request);
    const fresh = fetch(event.request).then(response => { if (response.ok || response.type === 'opaque') return cache.put(event.request, response.clone()).then(() => response); return response; });
    if (saved) { event.waitUntil(fresh.catch(() => {})); return saved; }
    return fresh;
  }));
});
