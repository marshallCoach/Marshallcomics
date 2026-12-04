import { useEffect, useRef, useState } from "react";

const BASE = import.meta.env.BASE_URL?.replace(/\/$/, "") ?? "";
const IMG_CACHE = "mc-covers-v3";   // keep in sync with sw.js IMG
const BATCH = 200;                  // covers per service-worker job (short jobs never get killed)
const BATCH_TIMEOUT = 90_000;       // a batch that goes quiet this long is skipped; the next click retries it

// Button that pre-downloads every cover into the service-worker cache so they display offline
// (e.g. on a plane). Dec 4 rewrite, for speed and reliability:
//  - saves the cover size the app shows (13.5k "medium" images, not 21.9k medium + large; offline,
//    the big pop-up falls back to the saved medium cover)
//  - skips covers already saved, so a second click RESUMES instead of starting over
//  - sends batches of 200 and waits for each, so the browser never kills one long job half-way
//  - shows saved / total, and how many failed (dead links) at the end
export default function OfflineCovers() {
  const [supported, setSupported] = useState(false);
  const [state, setState] = useState<"idle" | "loading" | "caching" | "done">("idle");
  const [pct, setPct] = useState(0);
  const [total, setTotal] = useState(0);
  const [cachedN, setCachedN] = useState<number | null>(null);
  const [failedN, setFailedN] = useState(0);
  const [usedMB, setUsedMB] = useState<number | null>(null);
  const stop = useRef(false);

  async function coverUrls(): Promise<string[]> {
    const cov = await fetch(`${BASE}/covers.json`).then(r => r.json());
    const set = new Set<string>();
    for (const v of Object.values(cov as Record<string, { url?: string } | null>)) if (v?.url) set.add(v.url);
    return [...set];
  }
  async function savedSet(): Promise<Set<string>> {
    if (!("caches" in self)) return new Set();
    return new Set((await (await caches.open(IMG_CACHE)).keys()).map(r => r.url));
  }
  async function refreshCounts() {
    try {
      const [urls, saved] = await Promise.all([coverUrls(), savedSet()]);
      setTotal(urls.length);
      setCachedN(urls.filter(u => saved.has(u)).length);
      if (navigator.storage?.estimate) setUsedMB(Math.round(((await navigator.storage.estimate()).usage || 0) / 1e6));
    } catch { /* leave counts as-is */ }
  }

  useEffect(() => {
    const ok = "serviceWorker" in navigator;
    setSupported(ok);
    if (ok) refreshCounts();
    return () => { stop.current = true; };
  }, []);
  if (!supported) return null;

  async function save() {
    setState("loading"); setFailedN(0); stop.current = false;
    let urls: string[] = [], saved = new Set<string>();
    try { [urls, saved] = await Promise.all([coverUrls(), savedSet()]); } catch { setState("idle"); return; }
    const reg = await navigator.serviceWorker.ready;
    const todo = urls.filter(u => !saved.has(u));
    const have = urls.length - todo.length;
    setTotal(urls.length); setCachedN(have);
    if (!todo.length || !reg.active) { setState("done"); return; }
    setState("caching"); setPct(Math.floor((100 * have) / urls.length));

    let processed = 0, failed = 0;
    for (let b = 0; b * BATCH < todo.length && !stop.current; b++) {
      const part = todo.slice(b * BATCH, (b + 1) * BATCH);
      await new Promise<void>(resolve => {
        let timer = window.setTimeout(finish, BATCH_TIMEOUT);
        function finish() { window.clearTimeout(timer); navigator.serviceWorker.removeEventListener("message", onMsg); resolve(); }
        function onMsg(e: MessageEvent) {
          const d = e.data || {};
          if (d.batch !== b) return;
          window.clearTimeout(timer); timer = window.setTimeout(finish, BATCH_TIMEOUT);   // still alive
          setPct(Math.floor((100 * (have + processed + (d.done || 0))) / urls.length));
          if (d.type === "PRECACHE_DONE") { processed += part.length; failed += d.failed || 0; finish(); }
        }
        navigator.serviceWorker.addEventListener("message", onMsg);
        (navigator.serviceWorker.controller ?? reg.active)!.postMessage({ type: "PRECACHE_COVERS", urls: part, batch: b });
      });
      setFailedN(failed);
    }
    await refreshCounts();
    setState("done");
  }

  const tally = cachedN != null && total ? ` · ${cachedN.toLocaleString()}/${total.toLocaleString()}` : "";
  const label =
    state === "loading" ? "Reading covers…"
    : state === "caching" ? `Saving ${pct}%`
    : state === "done" ? `✓ saved${tally}${failedN ? ` · ${failedN} failed` : ""}${usedMB != null ? ` · ${usedMB >= 1000 ? (usedMB / 1000).toFixed(1) + " GB" : usedMB + " MB"}` : ""}`
    : `✈ Save covers offline${tally}`;

  return (
    <button
      className="offline-covers-btn"
      onClick={() => (state === "idle" || state === "done") && save()}
      disabled={state === "loading" || state === "caching"}
      title="Download every cover so it shows without a connection (e.g. on a plane). Click again to resume or retry failures."
      style={{
        display: "flex", alignItems: "center", gap: 6,
        background: state === "done" ? "#16653420" : "var(--surface2)",
        border: `1px solid ${state === "done" ? "#16653455" : "var(--border)"}`,
        borderRadius: 6, padding: "5px 10px", cursor: state === "idle" || state === "done" ? "pointer" : "default",
        color: state === "done" ? "#166534" : "var(--muted2)",
        fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
        fontSize: "0.8rem", letterSpacing: "1px", whiteSpace: "nowrap",
      }}
    >
      {label}
    </button>
  );
}
