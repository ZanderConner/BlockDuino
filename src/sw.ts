/// <reference lib="webworker" />
// Service worker. For now it caches the compiler (public/avr/, ~25 MB)
// cache-first, keyed by the compiler package version, so each Chromebook
// downloads it once and compiling works offline afterwards. App-shell
// caching comes with build step 10 (hardening).

const sw = self as unknown as ServiceWorkerGlobalScope;
const version = new URL(sw.location.href).searchParams.get('avr') ?? 'dev';
const CACHE = `avr-${version}`;
const avrPrefix = new URL('avr/', sw.registration.scope).pathname;

sw.addEventListener('install', () => {
  void sw.skipWaiting();
});

sw.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith('avr-') && key !== CACHE) await caches.delete(key);
      }
      await sw.clients.claim();
    })(),
  );
});

sw.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== sw.location.origin || !url.pathname.startsWith(avrPrefix)) return;
  event.respondWith(
    (async () => {
      // The cache is only an optimisation: if it misbehaves, use the network.
      const cache = await caches.open(CACHE).catch(() => undefined);
      const hit = await cache?.match(event.request).catch(() => undefined);
      if (hit) return hit;
      const res = await fetch(event.request);
      if (res.ok && cache) event.waitUntil(cache.put(event.request, res.clone()).catch(() => {}));
      return res;
    })(),
  );
});
