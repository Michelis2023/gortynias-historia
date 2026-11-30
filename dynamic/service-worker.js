'use strict';
const version = 'gortynia-offline-v1';
self.addEventListener('install', event => event.waitUntil(caches.open(version).then(cache => cache.add('/offline.html'))));
self.addEventListener('activate', event => event.waitUntil(caches.keys().then(keys =>
  Promise.all(keys.filter(key => key.startsWith('gortynia-offline-') && key !== version).map(key => caches.delete(key)))
)));
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.mode !== 'navigate' || url.origin !== self.location.origin || url.pathname.startsWith('/admin')) return;
  event.respondWith(fetch(event.request).catch(() => caches.match('/offline.html')));
});
