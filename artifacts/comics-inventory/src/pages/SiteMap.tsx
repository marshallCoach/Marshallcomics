// Site Map (rebuilt Dec 9) - a visual map of every page: a mini wireframe of its layout, what it's for, a live
// number where the data has one, and a tap that opens it. Grouped as the journey the site supports:
// Explore -> Find it -> Fix it -> Sell it (+ deep dives and the archive). Numbers are live (data3.ts, the
// duplicates list, the asks log) so the map never drifts from the collection.
import { countTitles } from "@/lib/titleCount";
import React, { useEffect, useMemo, useRef, useState } from "react";
import type { NavParams } from "../App";
import { DATA, type Comic } from "@/data/data";
import sellDupes from "@/data/ebaySellDupes.json";
import { FAMILIES } from "@/lib/families";
import { priceOf, money } from "@/lib/priceTrend";
import { inHand, isSlabbed } from "@/lib/selling";

type NavFn = (page: string, params?: NavParams) => void;
type Wf = "hero" | "carousel" | "grid" | "list" | "dash" | "boxes" | "timeline" | "form" | "chart" | "board" | "story" | "map";
type Page = { id: string; name: string; wf: Wf; purpose: string; stat?: string };
type Zone = { id: string; name: string; emoji: string; tag: string; color: string; pages: Page[] };

const C = DATA.comics as Comic[];
const yes = (v?: string) => /^yes/i.test(v || "");
const n = (x: number) => x.toLocaleString();
const LIVE = {
  books: C.length, boxes: DATA.boxes.length, keys: C.filter(c => yes(c.Key)).length,
  signed: C.filter(c => yes(c.Signed)).length,
  unknown: C.filter(c => /UNKNOWN/i.test(c.Box || "")).length,
  old: C.filter(c => { const y = parseInt(String(c.Year), 10); return y > 0 && y < 1993; }).length,
  slabbed: C.filter(isSlabbed).length,
  value: C.filter(c => inHand(c)).reduce((s, c) => s + priceOf(c), 0),
  titles: countTitles(C as never),   // Dec 13: the site-wide title rule (lib/titleCount)
  dupes: (sellDupes as { sellableCount?: number }).sellableCount ?? 0,
};

const ZONES: Zone[] = [
  { id: "explore", name: "Explore", emoji: "✨", tag: "Enjoy the collection", color: "#6d5dfc", pages: [
    { id: "summary", name: "Home", wf: "hero", purpose: "Your front door: headline stats, prices with ▲▼ trends, what's new and what to do next." },
    { id: "showcase", name: "Showcase", wf: "carousel", purpose: "A lean-back carousel of the best books - keys, firsts and slabs, one at a time.", stat: `${n(LIVE.keys)} keys` },
    { id: "families", name: "Families", wf: "grid", purpose: "Pick a family - Batman, X-Men, Avengers - and see every title and volume you own in it.", stat: `${FAMILIES.length} families` },
    { id: "creators", name: "Creators", wf: "chart", purpose: "Every writer, artist and cover artist - counted once per book so it adds up to the whole collection." },
    { id: "title", name: "Titles", wf: "list", purpose: "One page per series: the whole run, gaps, volumes and which box each issue is in.", stat: `${n(LIVE.titles)} titles` },
    { id: "arcs", name: "Arcs", wf: "story", purpose: "11k loose issues turned into stories - every arc, its parts and what you're missing." },
    { id: "releasetimeline", name: "Timeline", wf: "timeline", purpose: "Your books on the week they hit shelves - plus a Back issues band for pre-1993 buys." },
    { id: "keycatalog", name: "Key Issues", wf: "grid", purpose: "Every key and first appearance, with an era bar and a rotating 'did you know'.", stat: `${n(LIVE.keys)} keys` },
    { id: "covercatalog", name: "Cover Art", wf: "grid", purpose: "Browse by cover - artists, variants and signed covers." },
    { id: "coverchar", name: "Cover by character", wf: "grid", purpose: "Search a character - every cover that features them, oldest first." },
    { id: "oldest", name: "Oldest", wf: "list", purpose: "Pre-2000 books by year, with Cover / Year / Volume flags and a Fandom check.", stat: `${n(LIVE.old)} pre-1993` },
    { id: "roulette", name: "Comic Roulette", wf: "carousel", purpose: "Can't pick what to read? Spin three drums - every pull is from your boxes." },
    { id: "pulllist", name: "Pull List", wf: "list", purpose: "Your weekly pull - what's coming, what's new, what's finished." },
    { id: "everything", name: "Every Book", wf: "list", purpose: "The full inventory, searchable and sortable.", stat: `${n(LIVE.books)} books` },
    { id: "runsvolumes", name: "Runs & Volumes", wf: "chart", purpose: "Every title + volume as a run: missing issues and which box to raid first." },
    { id: "stats", name: "Stats", wf: "dash", purpose: "How the publishers, eras and creators stack up across the collection." },
    { id: "credits", name: "Creative Credits", wf: "list", purpose: "Every writer, artist and cover artist, counted individually - tap a name for their books." },
  ]},
  { id: "find", name: "Find it", emoji: "📦", tag: "Know where every book lives", color: "#0ea5e9", pages: [
    { id: "hunting", name: "Box Hunt", wf: "boxes", purpose: "Search a book, get the box - with the cover so you know it on sight.", stat: `${n(LIVE.boxes)} boxes` },
    { id: "boxvisual", name: "Box View", wf: "boxes", purpose: "Every box as a tile: fill level, keys inside, over-capacity warnings." },
    { id: "boxkeys", name: "Box Keys", wf: "list", purpose: "The key and signed books in each box - your CGC short list by box." },
    { id: "boxlabels", name: "Box Labels", wf: "board", purpose: "Printable box labels; tap a card when the box is labelled." },
    { id: "boxquest", name: "Box Quest", wf: "board", purpose: "The consolidation plan: which books move where so each series lives together." },
    { id: "orgpath", name: "Org Path", wf: "boxes", purpose: "Every box live: fill, keys, value - bag and label the most valuable first; supplies counted for you." },
    { id: "boxmap", name: "Box Map", wf: "map", purpose: "Where the boxes physically sit - zones and shelves." },
    { id: "locationcheck", name: "Where Is It?", wf: "form", purpose: "Books whose box is a placeholder - confirm where they really are." },
    { id: "unknownboxes", name: "Unknown → Box", wf: "boxes", purpose: "Re-home the books marked UNKNOWN, with a best-guess box for each.", stat: `${n(LIVE.unknown)} to re-home` },
  ]},
  { id: "fix", name: "Fix it", emoji: "🛠️", tag: "Keep the data true", color: "#f59e0b", pages: [
    { id: "datahealth", name: "Data Health", wf: "dash", purpose: "How clean the data is, how far it's come, and every ask - done or open." },
    { id: "actionplan", name: "Action Plan", wf: "board", purpose: "The live to-do board: open asks + what the guards found, each with a count and a link." },
    { id: "datafix", name: "Data Fix", wf: "board", purpose: "The fix queue: volume clashes, wrong covers, flagged books - one tap each." },
    { id: "coverreview", name: "Cover Review", wf: "grid", purpose: "Check covers in bulk and flag the wrong ones." },
    { id: "missingcovers", name: "Missing Covers", wf: "list", purpose: "Every book with no cover, in title order - work straight down it." },
    { id: "editcomic", name: "Edit Comic", wf: "form", purpose: "Edit any field of any book; Save & export sends it to the pipeline." },
    { id: "conditionentry", name: "Condition Entry", wf: "form", purpose: "Fast grading flow - one book at a time for the books with no condition." },
    { id: "eraaudit", name: "Condition Audit", wf: "chart", purpose: "Condition by age-block, to spot books that need a second look." },
    { id: "typocheck", name: "Typo Check", wf: "list", purpose: "Issue numbers that look like a typing slip." },
    { id: "duplicates", name: "Duplicates", wf: "list", purpose: "Real duplicates vs false alarms - CC cover boxes are never counted." },
    { id: "dupchecklist", name: "Dup Hunt", wf: "board", purpose: "A checklist for pulling duplicates out of the boxes." },
  ]},
  { id: "sell", name: "Sell it", emoji: "💰", tag: "Turn books into income", color: "#16a34a", pages: [
    { id: "sellerdash", name: "Seller Dashboard", wf: "dash", purpose: "Live top sellers, CGC candidates with break-even math, and spare duplicates.", stat: `${money(LIVE.value)} on shelves` },
    { id: "showplanner", name: "Whatnot Shows", wf: "grid", purpose: "Show concepts built from your shelves - each with an anchor book and today's prices." },
    { id: "storepreview", name: "Store Preview", wf: "hero", purpose: "BlackReadBrown storefront preview, built from the live inventory." },
    { id: "slabbed", name: "Slabbed", wf: "grid", purpose: "Your graded books in one place.", stat: `${n(LIVE.slabbed)} slabs` },
    { id: "ebaylistingguide", name: "Listing Guide", wf: "list", purpose: "Walks each spare duplicate onto eBay, step by step.", stat: `${n(LIVE.dupes)} spares` },
    { id: "ebaypipeline", name: "eBay Prices", wf: "dash", purpose: "Every eBay asking price: coverage, how far to trust it, what moved, what to price next." },
    { id: "cgc", name: "CGC", wf: "grid", purpose: "What to send next (break-even with your fees), what's out at CGC, what's slabbed." },
    { id: "signings", name: "Signings", wf: "list", purpose: "Whose signature adds the most, who has signed, and a bring-list for every signing you plan." },
    { id: "calendar", name: "Calendar", wf: "timeline", purpose: "Pull-title releases, the days your books hit shelves, NYCC and suggested Whatnot Wednesdays." },
    { id: "collection", name: "Sales", wf: "list", purpose: "The original collection list - search by title, writer, character or signer." },
  ]},
  { id: "deep", name: "Deep dives", emoji: "🔎", tag: "One subject, all the way down", color: "#db2777", pages: [
    { id: "absbatman", name: "Absolute Batman", wf: "chart", purpose: "The full run #1-#24: Cover A prices side by side, variants apart." },
    { id: "granov", name: "Adi Granov", wf: "grid", purpose: "Granov cover checklist - what you own, highlighted with your real cover." },
    { id: "capfalcon", name: "Cap & Falcon", wf: "list", purpose: "A Captain America & Falcon run checklist." },
  ]},
  { id: "archive", name: "Archive", emoji: "🗄️", tag: "Earlier tools, kept for reference", color: "#64748b", pages: [
    { id: "nycc", name: "NYCC Hunt", wf: "list", purpose: "The NYCC signing plan - Friday and Saturday targets." },
    { id: "volumeconfirm", name: "Volume Confirm", wf: "form", purpose: "Titles whose issues span more than one volume - confirm each." },
    { id: "titlefixes", name: "Title Fixes", wf: "form", purpose: "Approve or reject Fandom title renames, then export." },
    { id: "dataview", name: "Data View", wf: "list", purpose: "The raw data, with an override loader." },
    { id: "timeline", name: "Box Timeline", wf: "timeline", purpose: "Boxes in the order they were built." },
    { id: "opsreference", name: "Ops Reference", wf: "list", purpose: "Command reference and fixes for the scripts." },
  ]},
];
const PAGE_COUNT = ZONES.reduce((s, z) => s + z.pages.length, 0);

/** Mini wireframe of a page layout - drawn, not screenshotted, so it never goes stale. */
function Wire({ kind, color }: { kind: Wf; color: string }) {
  const f = { fill: color, opacity: 0.85 }, s = { fill: color, opacity: 0.28 }, t = { fill: "currentColor", opacity: 0.14 };
  const r = (x: number, y: number, w: number, h: number, st: object, k?: string, rx = 2) =>
    <rect key={k ?? `${x}-${y}-${w}`} x={x} y={y} width={w} height={h} rx={rx} {...st} />;
  const body: Record<Wf, React.ReactElement[]> = {
    hero: [r(8, 16, 144, 30, s, "a", 4), r(14, 24, 70, 6, f, "b"), r(14, 34, 46, 4, t, "c"),
      ...[0, 1, 2, 3].map(i => r(8 + i * 37, 52, 33, 18, t, `d${i}`, 3)), ...[0, 1, 2].map(i => r(8 + i * 49, 74, 45, 20, s, `e${i}`, 3))],
    carousel: [r(42, 16, 76, 72, f, "a", 4), r(10, 26, 26, 52, s, "b", 3), r(124, 26, 26, 52, s, "c", 3),
      ...[0, 1, 2].map(i => r(70 + i * 8, 92, 4, 4, i === 0 ? f : t, `d${i}`, 2))],
    grid: [...Array.from({ length: 12 }, (_, i) => r(8 + (i % 6) * 24.5, 16 + Math.floor(i / 6) * 40, 20, 34, i % 5 === 0 ? f : s, `g${i}`, 2))],
    list: [...Array.from({ length: 6 }, (_, i) => [r(8, 16 + i * 13, 9, 10, s, `a${i}`), r(21, 18 + i * 13, 70 + (i * 17) % 40, 4, t, `b${i}`),
      r(136, 18 + i * 13, 16, 4, i === 0 ? f : t, `c${i}`)]).flat()],
    dash: [...[0, 1, 2].map(i => r(8 + i * 49, 16, 45, 22, i === 0 ? f : s, `a${i}`, 3)),
      ...Array.from({ length: 9 }, (_, i) => r(12 + i * 15, 92 - (12 + ((i * 23) % 40)), 9, 12 + ((i * 23) % 40), i === 6 ? f : t, `b${i}`, 1))],
    boxes: [...Array.from({ length: 15 }, (_, i) => r(8 + (i % 5) * 29.5, 16 + Math.floor(i / 5) * 26, 25, 22, i === 7 ? f : s, `x${i}`, 3))],
    timeline: [r(8, 52, 144, 2, t, "l"), ...Array.from({ length: 7 }, (_, i) => [r(12 + i * 20, 46, 6, 14, i === 4 ? f : s, `a${i}`, 3),
      r(10 + i * 20, i % 2 ? 66 : 24, 12, 16, t, `b${i}`, 2)]).flat()],
    form: [...[0, 1, 2, 3].map(i => [r(8, 16 + i * 18, 34, 4, t, `l${i}`), r(8, 22 + i * 18, 144, 8, s, `f${i}`, 3)]).flat(), r(104, 88, 48, 8, f, "b", 4)],
    chart: [r(8, 16, 60, 5, t, "h"), ...Array.from({ length: 6 }, (_, i) => r(8, 28 + i * 11, 40 + ((i * 37) % 100), 7, i === 1 ? f : s, `b${i}`, 2))],
    board: [...[0, 1, 2].map(c => [r(8 + c * 49, 16, 45, 6, t, `h${c}`),
      ...Array.from({ length: 3 - (c % 2) }, (_, i) => r(8 + c * 49, 26 + i * 22, 45, 18, c === 0 && i === 0 ? f : s, `k${c}${i}`, 3))]).flat()],
    story: [r(8, 16, 144, 4, t, "t"), ...[0, 1, 2, 3].map(i => r(8 + i * 37, 26, 33, 46, i === 1 ? f : s, `p${i}`, 3)), r(8, 80, 100, 4, t, "u"), r(8, 88, 70, 4, t, "v")],
    map: [r(8, 16, 144, 78, s, "bg", 4), ...Array.from({ length: 8 }, (_, i) => r(16 + (i % 4) * 34, 24 + Math.floor(i / 4) * 34, 26, 26, i === 5 ? f : t, `z${i}`, 3))],
  };
  return (
    <svg viewBox="0 0 160 100" className="sm-wire" aria-hidden="true">
      <rect x="0.5" y="0.5" width="159" height="99" rx="7" className="sm-wire-frame" />
      <circle cx="8" cy="7" r="1.8" fill="#ff5f57" /><circle cx="14" cy="7" r="1.8" fill="#febc2e" /><circle cx="20" cy="7" r="1.8" fill="#28c840" />
      <g className="sm-wire-body">{body[kind]}</g>
    </svg>
  );
}

function CountUp({ to, fmt = n }: { to: number; fmt?: (x: number) => string }) {
  const [v, setV] = useState(0);
  useEffect(() => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) { setV(to); return; }
    let raf = 0; const t0 = performance.now();
    const step = (t: number) => { const p = Math.min(1, (t - t0) / 1200); setV(Math.round(to * (1 - Math.pow(1 - p, 3)))); if (p < 1) raf = requestAnimationFrame(step); };
    raf = requestAnimationFrame(step); return () => cancelAnimationFrame(raf);
  }, [to]);
  return <>{fmt(v)}</>;
}

const CSS = `
.sm{max-width:1180px;margin:0 auto;padding:0 16px 80px;color:var(--text)}
.sm-hero{text-align:center;padding:56px 0 28px}
.sm-eyebrow{font-size:.78rem;letter-spacing:.18em;text-transform:uppercase;color:var(--muted2);font-weight:600}
.sm-h1{display:inline-block;font-size:clamp(2.1rem,6.5vw,4.2rem);line-height:1.02;letter-spacing:-.035em;font-weight:800;margin:10px 0 12px;
  background:linear-gradient(100deg,#6d5dfc 0%,#0ea5e9 35%,#16a34a 65%,#f59e0b 100%);-webkit-background-clip:text;background-clip:text;color:transparent}
.sm-sub{font-size:clamp(1rem,2.4vw,1.25rem);color:var(--muted2);max-width:640px;margin:0 auto}
.sm-nums{display:flex;justify-content:center;flex-wrap:wrap;gap:10px 34px;margin:30px 0 8px}
.sm-num b{display:block;font-size:clamp(1.6rem,4.4vw,2.4rem);font-weight:800;letter-spacing:-.03em;font-variant-numeric:tabular-nums}
.sm-num span{font-size:.78rem;color:var(--muted2)}
.sm-flow{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,150px),1fr));gap:12px;margin:34px 0 10px;position:relative}
.sm-step{border-radius:18px;padding:16px;color:#fff;cursor:pointer;border:0;text-align:left;position:relative;overflow:hidden;
  transition:transform .25s cubic-bezier(.2,.8,.2,1),box-shadow .25s}
.sm-step:hover{transform:translateY(-3px);box-shadow:0 14px 30px -14px rgba(0,0,0,.45)}
.sm-step .e{font-size:1.5rem}.sm-step b{display:block;font-size:1.1rem;margin-top:6px}.sm-step small{opacity:.85;font-size:.78rem}
.sm-step i{position:absolute;right:12px;top:12px;font-style:normal;font-size:.72rem;background:rgba(255,255,255,.22);border-radius:999px;padding:2px 8px}
.sm-step::after{content:"";position:absolute;inset:0;background:linear-gradient(120deg,transparent 30%,rgba(255,255,255,.25) 50%,transparent 70%);
  transform:translateX(-100%);animation:sm-sheen 5s ease-in-out infinite}
.sm-step:nth-child(2)::after{animation-delay:1.2s}.sm-step:nth-child(3)::after{animation-delay:2.4s}.sm-step:nth-child(4)::after{animation-delay:3.6s}
@keyframes sm-sheen{0%,70%{transform:translateX(-100%)}100%{transform:translateX(100%)}}
.sm-bar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;padding:12px 0;margin-top:18px}
.sm-bar input{flex:1 1 200px;min-width:0;border:1.5px solid var(--border);border-radius:999px;padding:9px 16px;background:var(--surface);color:var(--text);font-size:.95rem}
.sm-pill{border:1.5px solid var(--border);background:var(--surface);color:var(--muted2);border-radius:999px;padding:7px 13px;font-weight:600;cursor:pointer;font-size:.84rem}
.sm-pill.on{color:#fff;border-color:transparent}
.sm-zone{margin-top:44px}
.sm-zh{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;margin-bottom:16px}
.sm-zh h2{margin:0;font-size:clamp(1.5rem,3.6vw,2.1rem);letter-spacing:-.03em;font-weight:800}
.sm-zh span{color:var(--muted2)}.sm-zh .dot{width:12px;height:12px;border-radius:50%;display:inline-block;transform:translateY(-2px)}
.sm-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,232px),1fr));gap:14px}
.sm-card{position:relative;text-align:left;border:1.5px solid var(--border);background:var(--surface);border-radius:18px;padding:12px 12px 14px;
  cursor:pointer;color:var(--text);min-width:0;opacity:0;transform:translateY(14px);
  transition:opacity .6s ease,transform .6s cubic-bezier(.2,.8,.2,1),box-shadow .25s,border-color .25s}
.sm-card.in{opacity:1;transform:none}
.sm-card:hover,.sm-card:focus-visible{transform:translateY(-4px) scale(1.01);box-shadow:0 18px 36px -18px rgba(0,0,0,.4);border-color:var(--zc)}
.sm-wire{width:100%;height:auto;display:block;color:var(--text)}
.sm-wire-frame{fill:none;stroke:currentColor;stroke-opacity:.18}
.sm-wire-body rect{transition:opacity .35s,transform .35s;transform-origin:center;transform-box:fill-box}
.sm-card:hover .sm-wire-body rect:nth-child(3n){transform:scaleX(1.12)}
.sm-card:hover .sm-wire-body rect:nth-child(4n+1){opacity:1}
.sm-card h3{margin:10px 0 3px;font-size:1.02rem;letter-spacing:-.01em;display:flex;align-items:center;gap:6px}
.sm-card h3 .go{margin-left:auto;color:var(--zc);transition:transform .25s}.sm-card:hover h3 .go{transform:translateX(4px)}
.sm-card p{margin:0;font-size:.83rem;line-height:1.45;color:var(--muted2)}
.sm-chip{display:inline-block;margin-top:8px;font-size:.74rem;font-weight:700;border-radius:999px;padding:3px 9px;color:var(--zc);
  background:color-mix(in srgb,var(--zc) 13%,transparent);font-variant-numeric:tabular-nums}
.sm-archive .sm-card{filter:saturate(.35)}.sm-archive .sm-card:hover{filter:none}
.sm-empty{color:var(--muted2);text-align:center;padding:40px 0}
@media (max-width:560px){.sm-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.sm-card{padding:8px 8px 10px;border-radius:14px}
  .sm-card h3{font-size:.9rem}.sm-card p{font-size:.76rem}.sm-flow{grid-template-columns:repeat(2,minmax(0,1fr))}.sm-hero{padding-top:32px}}
@media (prefers-reduced-motion:reduce){.sm-card{opacity:1;transform:none;transition:none}.sm-step::after{animation:none}}
`;

export default function SiteMap({ onNavigate }: { onNavigate: NavFn }) {
  const [q, setQ] = useState("");
  const [zone, setZone] = useState<string>("all");
  const [open, setOpen] = useState<number | null>(null);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {   // live: open asks from the asks log -> chips on Data Health / Data Fix
    fetch(`${import.meta.env.BASE_URL}asks_log.json`).then(r => (r.ok ? r.json() : null))
      .then(d => setOpen(Array.isArray(d?.items) ? d.items.filter((i: { status: string }) => i.status === "open").length : null)).catch(() => {});
  }, []);

  const zones = useMemo(() => {
    const ql = q.trim().toLowerCase();
    return ZONES.filter(z => zone === "all" || z.id === zone).map(z => ({ ...z, pages: z.pages
      .map(p => (open != null && (p.id === "datahealth" || p.id === "datafix") ? { ...p, stat: `${open} open asks` } : p))
      .filter(p => !ql || `${p.name} ${p.purpose} ${z.name}`.toLowerCase().includes(ql)) })).filter(z => z.pages.length);
  }, [q, zone, open]);

  useEffect(() => {   // cards rise in as they scroll into view
    const els = root.current?.querySelectorAll<HTMLElement>(".sm-card:not(.in)") ?? [];
    if (!("IntersectionObserver" in window)) { els.forEach(e => e.classList.add("in")); return; }
    const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) {
      const el = e.target as HTMLElement; setTimeout(() => el.classList.add("in"), Number(el.dataset.i || 0) * 45); io.unobserve(el); } }), { rootMargin: "0px 0px -6% 0px" });
    els.forEach(e => io.observe(e)); return () => io.disconnect();
  }, [zones]);

  const go = (id: string) => onNavigate(id);
  const jump = (id: string) => document.getElementById(`sm-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });

  return (
    <div className="sm" ref={root}>
      <style>{CSS}</style>
      <header className="sm-hero">
        <div className="sm-eyebrow">Site map · {PAGE_COUNT} pages · live</div>
        <h1 className="sm-h1">Every page.<br />One collection.</h1>
        <p className="sm-sub">Explore it, find it, fix it, sell it. Tap any page to open it.</p>
        <div className="sm-nums">
          <div className="sm-num"><b><CountUp to={LIVE.books} /></b><span>books</span></div>
          <div className="sm-num"><b><CountUp to={LIVE.boxes} /></b><span>boxes</span></div>
          <div className="sm-num"><b><CountUp to={LIVE.keys} /></b><span>keys</span></div>
          <div className="sm-num"><b><CountUp to={LIVE.signed} /></b><span>signed</span></div>
          <div className="sm-num"><b><CountUp to={Math.round(LIVE.value)} fmt={money} /></b><span>on the shelves</span></div>
        </div>
      </header>

      <nav className="sm-flow" aria-label="Journey">
        {ZONES.slice(0, 4).map(z => (
          <button key={z.id} className="sm-step" style={{ background: `linear-gradient(135deg, ${z.color}, color-mix(in srgb, ${z.color} 62%, #000))` }}
            onClick={() => { setZone("all"); setTimeout(() => jump(z.id), 30); }}>
            <i>{z.pages.length} pages</i><span className="e">{z.emoji}</span><b>{z.name}</b><small>{z.tag}</small>
          </button>
        ))}
      </nav>

      <div className="sm-bar">
        <input placeholder={`Search ${PAGE_COUNT} pages - "covers", "box", "eBay"…`} value={q} onChange={e => setQ(e.target.value)} aria-label="Search pages" />
        <button className={`sm-pill${zone === "all" ? " on" : ""}`} style={zone === "all" ? { background: "var(--text)", color: "var(--surface)" } : undefined} onClick={() => setZone("all")}>All</button>
        {ZONES.map(z => (
          <button key={z.id} className={`sm-pill${zone === z.id ? " on" : ""}`} style={zone === z.id ? { background: z.color } : undefined}
            onClick={() => setZone(zone === z.id ? "all" : z.id)}>{z.emoji} {z.name}</button>
        ))}
      </div>

      {zones.map(z => (
        <section key={z.id} id={`sm-${z.id}`} className={`sm-zone${z.id === "archive" ? " sm-archive" : ""}`}>
          <div className="sm-zh"><span className="dot" style={{ background: z.color }} /><h2>{z.name}</h2><span>{z.tag} · {z.pages.length}</span></div>
          <div className="sm-grid">
            {z.pages.map((p, i) => (
              <button key={p.id} className="sm-card" data-i={i} style={{ ["--zc" as string]: z.color }} onClick={() => go(p.id)} aria-label={`Open ${p.name}: ${p.purpose}`}>
                <Wire kind={p.wf} color={z.color} />
                <h3>{p.name}<span className="go">→</span></h3>
                <p>{p.purpose}</p>
                {p.stat && <span className="sm-chip">{p.stat}</span>}
              </button>
            ))}
          </div>
        </section>
      ))}
      {!zones.length && <div className="sm-empty">No page matches "{q}".</div>}
    </div>
  );
}
