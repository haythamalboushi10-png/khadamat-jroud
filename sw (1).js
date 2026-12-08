'use strict';
const CACHE_VERSION = 'jeroud-shell-v13';
const SHELL = [
  './',
  './index.html',
  './styles.css',
  './data.js',
  './app.js',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  'https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800&display=swap'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_VERSION)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_VERSION).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  const isSameOrigin = url.origin === self.location.origin;
  const isGoogleFont = url.origin === 'https://fonts.googleapis.com' || url.origin === 'https://fonts.gstatic.com';

  if (!isSameOrigin && !isGoogleFont) return;
  if (isSameOrigin && url.pathname.endsWith('/sw.js')) return;

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_VERSION);
      if (isGoogleFont) {
        const cachedFont = await cache.match(request);
        if (cachedFont) return cachedFont;
        try {
          const fontResponse = await fetch(request);
          if (fontResponse && (fontResponse.ok || fontResponse.type === 'opaque')) {
            cache.put(request, fontResponse.clone()).catch(() => {});
          }
          return fontResponse;
        } catch {
          return new Response('', { status: 504 });
        }
      }

      try {
        const networkResponse = await fetch(request, { cache: 'no-cache' });
        if (networkResponse && networkResponse.ok && networkResponse.type === 'basic') {
          cache.put(request, networkResponse.clone()).catch(() => {});
        }
        return networkResponse;
      } catch {
        const cached = await cache.match(request);
        if (cached) return cached;
        if (request.mode === 'navigate') {
          return (
            (await cache.match('./index.html')) ||
            new Response('يبدو أنك غير متصل بالإنترنت حالياً، يرجى التحقق من الشبكة والمحاولة مجدداً.', {
              status: 503,
              headers: { 'Content-Type': 'text/plain;charset=utf-8' }
            })
          );
        }
        return new Response('', { status: 504 });
      }
    })()
  );
});
