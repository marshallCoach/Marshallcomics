// Marshall Comics — offline service worker.
// Caches the app shell + cover images so the site works with no connection
// (e.g. on a plane). Covers auto-cache as you view them; a bulk "Save covers
// offline" action pre-caches every cover before you go offline.
const APP = "mc-app-v5";   // bump purges the old app cache (v5 Dec 4: no-store page loads)
const IMG = "mc-covers-v3";
const IMG_HOSTS = ["comicvine.gamespot.com", "static.wikia.nocookie.net"];
const startUrl = () => self.registration.scope + "index.html";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil((async () => {
  // drop old cache versions
  for (const k of await caches.keys()) if (![APP, IMG].includes(k)) await caches.delete(k);
  await self.clients.claim();
})()));

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // Cover images (cross-origin CDNs) — cache-first, opaque no-cors is fine for <img>.
  if (IMG_HOSTS.includes(url.hostname)) {
    e.respondWith((async () => {
      const c = await caches.open(IMG);
      const hit = await c.match(req);
      if (hit) return hit;
      try { const res = await fetch(req, { mode: "no-cors" }); c.put(req, res.clone()); return res; }
      catch { return hit || Response.error(); }
    })());
    return;
  }

  // App navigations — network first, fall back to cached index.html (offline SPA).
  if (req.mode === "navigate") {
    e.respondWith((async () => {
      // Dec 4: bypass the browser's HTTP cache (GitHub Pages sends max-age=600) so every load
      // gets the newest index.html → newest app build; nothing stale after a deploy.
      try { return await fetch(req, { cache: "no-store" }); }
      catch { return (await caches.match(startUrl())) || (await caches.match(req)) || Response.error(); }
    })());
    return;
  }

  // Same-origin assets.
  if (url.origin === location.origin) {
    // Data files (covers.json, gcd_notfound.json, …) change every pipeline run,
    // so they are NETWORK-FIRST — always fetch fresh, fall back to cache only
    // when offline. Serving these stale-while-revalidate showed empty/old covers.
    if (url.pathname.endsWith(".json")) {
      e.respondWith((async () => {
        const c = await caches.open(APP);
        try {
          const res = await fetch(req, { cache: "no-store" });
          if (res && res.ok) c.put(req, res.clone());
          return res;
        } catch {
          return (await c.match(req)) || Response.error();
        }
      })());
      return;
    }
    // Hashed static assets (JS/CSS) — stale-while-revalidate.
    e.respondWith((async () => {
      const c = await caches.open(APP);
      const hit = await c.match(req);
      const net = fetch(req).then((res) => { if (res && res.ok) c.put(req, res.clone()); return res; }).catch(() => null);
      return hit || (await net) || fetch(req);
    })());
  }
});

// Bulk pre-cache: the page sends every cover URL; we fetch+store any missing ones
// and report progress so the user can prepare for offline use.
self.addEventListener("message", (e) => {
  const d = e.data || {};
  if (d.type === "PRECACHE_COVERS") {
    e.waitUntil((async () => {
      const c = await caches.open(IMG);
      const urls = d.urls || [];
      let done = 0, added = 0;
      const post = (type) => e.source && e.source.postMessage({ type, done, added, total: urls.length });
      // Fetch with a bounded worker pool instead of one-at-a-time: ~13k images
      // in series meant 13k network round-trips back to back (tens of minutes).
      // CONCURRENCY workers drain a shared cursor, cutting wall time ~Nx.
      const CONCURRENCY = 12;
      let i = 0;
      async function worker() {
        while (i < urls.length) {
          const u = urls[i++];
          try {
            if (!(await c.match(u))) { const r = await fetch(u, { mode: "no-cors" }); await c.put(u, r.clone()); added++; }
          } catch { /* skip dead/unreachable */ }
          done++;
          if (done % 40 === 0) post("PRECACHE_PROGRESS");
        }
      }
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, urls.length) }, worker));
      post("PRECACHE_DONE");
    })());
  }
});
