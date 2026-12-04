// Bump when the caching strategy changes: activation deletes every other cache.
const CACHE_NAME = "fillright-v2";

// Pages that must work offline after a single visit: the calculator itself and
// the fallback shown for any page that was never cached.
const PRECACHE_URLS = ["/", "/offline"];

// Build assets a page's HTML refers to. Their names are content-hashed, so
// they are found by reading the HTML rather than listed here.
const STATIC_ASSET_PATTERN = /\/_next\/static\/[^"'\\\s<>)]+/g;

/**
 * Cache each precached page together with the scripts, styles and fonts it
 * loads. The worker installs after the first page load has already fetched
 * those assets, so they never pass through the fetch handler below — without
 * this, a cached page has no JavaScript to hydrate with when offline.
 */
async function precache() {
  const cache = await caches.open(CACHE_NAME);
  const assets = new Set();

  await Promise.all(
    PRECACHE_URLS.map(async (url) => {
      const response = await fetch(url, { cache: "no-cache" });
      if (!response.ok) throw new Error(`Precache failed for ${url}: ${response.status}`);
      const html = await response.clone().text();
      for (const asset of html.match(STATIC_ASSET_PATTERN) ?? []) assets.add(asset);
      await cache.put(url, response);
    })
  );

  // Best effort: the pattern may match a path that is not a real file, and one
  // missing asset should not stop the worker from installing at all.
  await Promise.all([...assets].map((asset) => cache.add(asset).catch(() => {})));
}

self.addEventListener("install", (event) => {
  event.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Cache-first for Next.js static assets (content-hashed filenames)
  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response.ok) {
            const clone = response.clone();
            event.waitUntil(
              caches
                .open(CACHE_NAME)
                .then((cache) => cache.put(request, clone))
                .catch(() => {})
            );
          }
          return response;
        });
      })
    );
    return;
  }

  // Network-first for navigations, so an online visitor always gets the latest
  // page. Each page is saved as it is served and replayed when the network is
  // gone; a page never visited falls back to /offline.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          // Keyed by path alone: every page is static, so the query string
          // (a shared calculation) is read by the client and never changes
          // the HTML. A redirected response cannot answer a navigation.
          if (response.ok && !response.redirected) {
            const clone = response.clone();
            event.waitUntil(
              caches
                .open(CACHE_NAME)
                .then((cache) => cache.put(url.pathname, clone))
                .catch(() => {})
            );
          }
          return response;
        })
        .catch(async () => {
          const cache = await caches.open(CACHE_NAME);
          return (
            (await cache.match(url.pathname)) ??
            (await cache.match("/offline")) ??
            new Response("<h1>Offline</h1>", {
              headers: { "Content-Type": "text/html" },
            })
          );
        })
    );
    return;
  }
});
