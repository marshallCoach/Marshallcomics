// Dec 14 (Robert): "all sections should be hidable / closable" on every page.
// Pages built with <Fold> / <VolumeDivider> (components/Fold.tsx) fold natively. Everywhere else this
// one enhancer, mounted once in App, adds the same chevron to each section header it finds:
//   any element whose class ends "-sec-hd" / "-sec-head" / "-section-head" / "-sec", or a plain <h2>/<h3>
//   that opens a <section>. Folding hides what follows the header (up to the next folding header) and is
//   remembered per page + header name on this device. Content rendered later is hidden too (observer).
import { useEffect } from "react";

const KEY = "brbAutoFold_v1";
const HEAD = /(^|\s)[a-z0-9]+-(sec-hd|sec-head|section-head)(\s|$)/;
// "-sec" counts only when it is itself a heading row (starts with an <h2>/<h3>), never a container like Box Hunt's bh-sec
const SEC_ROW = /(^|\s)[a-z0-9]+-sec(\s|$)/;
const SKIP = ".fold, .tp-lux, .tp-vol, .sc-stage, [data-nofold], .fold-hd";
const NOTE = '[class*="note"],[class*="meta"],[class*="sub"],.n,.line,button,a.fold-chev,svg';

function store(): Record<string, boolean> { try { return JSON.parse(localStorage.getItem(KEY) || "{}"); } catch { return {}; } }
function save(k: string, v: boolean) { try { const s = store(); if (v) s[k] = true; else delete s[k]; localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private mode */ } }

const CHEV = '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M5 7.5l5 5 5-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

/** The header's own name: its heading text without counts, notes or buttons (so the key survives data changes). */
function nameOf(hd: HTMLElement): string {
  const h = (hd.matches("h1,h2,h3,h4") ? hd : hd.querySelector("h1,h2,h3,h4")) as HTMLElement | null;
  const el = (h || hd).cloneNode(true) as HTMLElement;
  el.querySelectorAll(NOTE).forEach(n => n.remove());
  return (el.textContent || "").replace(/[\d,.$%·→↗]+/g, "").replace(/\s+/g, " ").trim().slice(0, 40);
}

/** Everything after the header up to the next folding header in the same container. */
function body(hd: HTMLElement): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (let n = hd.nextElementSibling as HTMLElement | null; n && !n.classList.contains("af-head"); n = n.nextElementSibling as HTMLElement | null) out.push(n);
  return out;
}
function apply(hd: HTMLElement) {
  const closed = hd.dataset.afClosed === "1";
  for (const n of body(hd)) {
    if (closed) { if (n.dataset.afHid !== "1") { n.dataset.afHid = "1"; n.style.setProperty("display", "none", "important"); } }
    else if (n.dataset.afHid === "1") { delete n.dataset.afHid; n.style.removeProperty("display"); }
  }
}

function heads(): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (const el of Array.from(document.querySelectorAll<HTMLElement>("[class*=\"sec\"]"))) { if (typeof el.className !== "string") continue; if (HEAD.test(el.className) || (SEC_ROW.test(el.className) && /^H[1-4]$/.test(el.firstElementChild?.tagName || ""))) out.push(el); }
  for (const sec of Array.from(document.querySelectorAll("section"))) { const f = sec.firstElementChild as HTMLElement | null; if (f && /^H[23]$/.test(f.tagName)) out.push(f); }
  return out;
}

function enhance() {
  const page = (location.hash.replace(/^#/, "").split(/[?/]/)[0]) || "home";
  const saved = store();
  for (const hd of heads()) {
    if (hd.dataset.af) { if (hd.dataset.afClosed === "1") apply(hd); continue; }
    if (hd.closest(SKIP) || !hd.nextElementSibling) continue;
    const text = nameOf(hd);
    if (!text) continue;
    const k = `${page}|${text}`;
    hd.dataset.af = "1";
    hd.classList.add("af-head");
    const b = document.createElement("button");
    b.type = "button";
    b.className = "fold-chev af-chev";
    b.innerHTML = CHEV;
    const set = (closed: boolean) => {
      if (closed) hd.dataset.afClosed = "1"; else delete hd.dataset.afClosed;
      b.classList.toggle("open", !closed);
      b.setAttribute("aria-expanded", String(!closed));
      b.setAttribute("aria-label", `${closed ? "Show" : "Hide"} ${text}`);
      b.title = closed ? `Show ${text}` : `Hide ${text}`;
      apply(hd);
    };
    b.addEventListener("click", e => { e.preventDefault(); e.stopPropagation(); const closed = hd.dataset.afClosed !== "1"; set(closed); save(k, closed); });
    hd.appendChild(b);
    set(!!saved[k]);
  }
}

export default function AutoFold() {
  useEffect(() => {
    let raf = 0;
    const run = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(enhance); };
    const mo = new MutationObserver(run);
    mo.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("hashchange", run);
    run();
    return () => { mo.disconnect(); window.removeEventListener("hashchange", run); cancelAnimationFrame(raf); };
  }, []);
  return null;
}
