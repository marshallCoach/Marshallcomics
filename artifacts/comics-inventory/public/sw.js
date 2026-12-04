// Marshall Comics — offline service worker.
// Caches the app shell + cover images so the site works with no connection
// (e.g. on a plane). Covers auto-cache as you view them; a bulk "Save covers
// offline" action pre-caches every cover before you go offline.
const APP = "mc-app-v5";   // bump purges the old app cache (v5 Dec 4: no-store page loads)
const IMG = "mc-covers-v3";
const IMG_HOSTS = ["comicvine.gamespot.com", "static.wikia.nocookie.net"];
const startUrl = () => self.registration.scope + "index.html";

// Dec 4: fetch a cover CORS-first. A readable response is stored at its real size; an opaque
// (no-cors) one is charged ~7 MB of storage each in Chrome (measured: 137 covers = 1,048 MB),
// so 13.5k covers could never fit. Hosts that refuse CORS are remembered and go straight to no-cors.
const NO_CORS_HOSTS = new Set();
async function fetchCover(u) {
  const host = new URL(u).hostname;
  if (!NO_CORS_HOSTS.has(host)) {
    try { const r = await fetch(u, { mode: "cors" }); if (r.ok) return r; }
    catch { NO_CORS_HOSTS.add(host); }
  }
  return fetch(u, { mode: "no-cors" });
}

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
      try { const res = await fetchCover(req.url); if (res.ok || res.type === "opaque") c.put(req.url, res.clone()); return res; }
      catch {
        // Dec 4: offline + no large copy saved -> show the saved medium cover instead of a blank
        const med = req.url.includes("/scale_large/") ? await c.match(req.url.replace("/scale_large/", "/scale_medium/")) : null;
        return med || Response.error();
      }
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

// Bulk pre-cache (Dec 4 rewrite). The page sends BATCHES of covers it hasn't saved yet and waits for
// each one, so no single job runs long enough for the browser to kill the worker, and a second
// click resumes where it stopped. Each image is fetched CORS-first: a readable (non-opaque) response
// counts its real size against storage, while an opaque no-cors one is counted as ~7 MB in Chrome
// and filled the quota after a few thousand covers. no-cors stays as the fallback for hosts without CORS.
self.addEventListener("message", (e) => {
  const d = e.data || {};
  if (d.type !== "PRECACHE_COVERS") return;
  e.waitUntil((async () => {
    const c = await caches.open(IMG);
    const urls = d.urls || [];
    let done = 0, added = 0, failed = 0, opaque = 0;
    const post = (type) => e.source && e.source.postMessage({ type, batch: d.batch, done, added, failed, opaque, total: urls.length });
    let i = 0;
    async function worker() {
      while (i < urls.length) {
        const u = urls[i++];
        try {
          const r = await fetchCover(u);
          if (r.type === "opaque") opaque++;
          if (r.type === "opaque" || r.ok) { await c.put(u, r.clone()); added++; } else failed++;
        } catch { failed++; }
        done++;
        if (done % 25 === 0) post("PRECACHE_PROGRESS");
      }
    }
    await Promise.all(Array.from({ length: Math.min(16, urls.length) }, worker));
    post("PRECACHE_DONE");
  })());
});
