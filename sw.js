/*
  sw.js — PoE2 Build Calc service worker (installable app, offline after one visit; house scheme, cache-and-pwa.md).
  Requests stamped with ?v= (scripts, styles, data/*.json, icons) are cache-first: a new build is a new URL.
  Everything else (the page, assets/* art kept under stable names) is network-first, cached for offline.
  BUILD is stamped by ../tools/app/stamp_cache.py, so each deploy replaces the cache.
*/
const BUILD = "572ce2fd";
const SHELL = `poe2bc-${BUILD}`;

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (e) => {
  e.waitUntil(
    (async () => {
      for (const n of await caches.keys()) if (n !== SHELL) await caches.delete(n);
      await self.clients.claim();
    })()
  );
});

async function networkFirst(request) {
  const cache = await caches.open(SHELL);
  try {
    const fresh = await fetch(request);
    if (fresh.ok) cache.put(request, fresh.clone());
    return fresh;
  } catch {
    return (await cache.match(request, { ignoreSearch: true })) || (await cache.match("./")) || Response.error();
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(SHELL);
  const hit = await cache.match(request);
  if (hit) return hit;
  const fresh = await fetch(request);
  if (fresh.ok) cache.put(request, fresh.clone());
  return fresh;
}

self.addEventListener("fetch", (e) => {
  const { request } = e;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  e.respondWith(request.mode !== "navigate" && url.searchParams.has("v") ? cacheFirst(request) : networkFirst(request));
});
