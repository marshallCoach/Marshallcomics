import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useFreshFacts } from "@/lib/freshFacts";
import { homeSafe } from "@/lib/flags";
import { rollPickTheme, PICK_RULE_COUNT, REEL_NAMES, type PickTheme } from "@/lib/pickRules";
import { DATA } from "@/data/data";
import { CoverImage, coverUrlSync, coversReady } from "@/components/CoverImage";
import ComicDrawer from "@/components/ComicDrawer";
import { arcOf, arcIssueRange, fandomGuess, loadFandomLinks } from "@/lib/arc";
import { cbrFacts } from "@/lib/cbrTop100";
import CbrBadge from "@/components/CbrBadge";
import { ebayHeadline } from "@/utils/ebay";
import { navTo, openTitle, openArc } from "@/lib/nav";
import { ebayQuery, ebaySoldUrl, ebayLiveUrl } from "@/lib/ebayLink";
import { pubColors } from "@/utils/coverThumbnails";
import { slabPhoto, slabFileUrl, isSlab, isCgc, slabGrade, type SlabPhoto } from "@/components/Slab";
import DeployBanner from "@/components/DeployBanner";
import { loadWeekBooks, weekBounds, loadIssueInfo, type WeekBook, type IssueInfo } from "@/lib/solicits";
import { loadPullTitles } from "@/lib/pullTitles";
import { STATIC_SERIES } from "@/pages/PullList";
import { CreditLinks } from "@/lib/creatorLinks";
import { dupeGroups } from "@/lib/dupes";
import { isSigned, signersOf } from "@/lib/selling";
import { loadOverrides, loadOverridesLog, kindOf, type OverrideLog } from "@/lib/overrides";
import { countTitles, titleBreakdown } from "@/lib/titleCount";

// Home β (Nov 28) - a redesign of the home page. Hero: one expensive KEY at full cover size
// with every detail, and its story arc stacked beside it. Below: the existing home features
// (search, numbers, value, completeness, flagship books, creators, publishers, boxes) as
// calm, tactile cards. "Make live homepage" swaps the Home tab to this page (this browser).

type Comic = (typeof DATA.comics)[number];
// Dec 4: everything on show uses only homeSafe books (no ⚠ / verify / NOT IN COLLECTION rows);
// the headline numbers still count the whole collection.
const ALL = DATA.comics as Comic[];
const comics = ALL.filter(homeSafe);
export const HOME_BETA_KEY = "brbHomeBetaLive";
// Dec 1: the new homepage is the default on every device (phone included); only an explicit
// "Back to classic home" ("0") keeps the old one.
export const homeBetaLive = () => { try { return localStorage.getItem(HOME_BETA_KEY) !== "0"; } catch { return true; } };

const money = (n: number) => "$" + Math.round(n).toLocaleString();
const firstNum = (s?: string) => { const m = String(s ?? "").match(/\$?(\d+(?:\.\d+)?)/); return m ? parseFloat(m[1]) : 0; };
const yes = (s?: string) => /^(y|true)/i.test(String(s ?? "").trim());
const priceOf = (c: Comic) => {
  const eb = ebayHeadline(c as { eBay_Median?: number | null; eBay_Avg?: number | null });
  return eb != null && eb > 0 ? eb : firstNum(c.Value_NM);
};
const largeOf = (u: string | null) => u ? u.replace("/scale_medium/", "/scale_large/") : null;
const issNum = (s: string) => { const v = parseFloat(String(s).replace(/^#/, "")); return Number.isFinite(v) ? v : 1e9; };

// ── numbers (same rules as the classic home) ──
const STATS = (() => {
  const keys = ALL.filter(c => yes(c.Key)).length;
  const signed = ALL.filter(c => yes(c.Signed)).length;
  const boxes = new Set(ALL.map(c => String(c.Box || "")).filter(b => /^\d+$|^CC\d+$/i.test(b))).size;
  let value = 0, priced = 0;
  for (const c of ALL) { const p = priceOf(c); if (p > 0) { value += p; priced++; } }
  // Dec 6: slabbed (CC10 slab box or a CGC grade), graded (a CGC grade on record), and books out at CGC now
  const slabbed = ALL.filter(c => isSlab(c)).length;
  const graded = ALL.filter(c => isCgc(c)).length;
  const atCgc = ALL.filter(c => /^AT (CGC|MAGIC PRESSING)/i.test(String(c.Box || "").trim())).length;
  return { total: ALL.length, keys, signed, boxes, value, priced, slabbed, graded, atCgc };
})();
const FILL = ([
  ["Writer", "Writers"], ["Artist", "Artists"], ["Cover_Artist", "Cover art"], ["Pub_Date", "Pub dates"],
  ["Volume", "Volumes"], ["Story_Arc", "Story arcs"], ["Condition", "Condition"],
] as [keyof Comic, string][]).map(([k, label]) => {
  const n = ALL.reduce((a, c) => a + (String(c[k] ?? "").trim() && !/^(n\/a|unknown|\?|tbd|none)$/i.test(String(c[k]).trim()) ? 1 : 0), 0);
  return { label, pct: n >= ALL.length ? 100 : Math.min(99.9, Math.floor((1000 * n) / ALL.length) / 10) };
});
const TOP = (k: keyof Comic) => {
  const m: Record<string, number> = {};
  for (const c of comics) for (const n of String(c[k] ?? "").split(/,|&|\band\b/).map(s => s.trim()).filter(s => s && s.length > 2 && !/^(various|n\/a|unknown)$/i.test(s))) m[n] = (m[n] || 0) + 1;
  return Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, 5);
};
const CREATORS = { Writers: TOP("Writer"), Artists: TOP("Artist"), "Cover artists": TOP("Cover_Artist") };
// the publisher a creator appears under most - picks Marvel or DC Fandom (or Comic Vine) for their link
const TOP_PUB: Record<string, string> = (() => {
  const m: Record<string, Record<string, number>> = {};
  for (const c of comics) for (const k of ["Writer", "Artist", "Cover_Artist"] as const)
    for (const n of String(c[k] ?? "").split(/,|&|\band\b/).map(x => x.trim()).filter(Boolean)) { const p = (m[n] ??= {}); p[c.Publisher] = (p[c.Publisher] || 0) + 1; }
  return Object.fromEntries(Object.entries(m).map(([n, p]) => [n, Object.entries(p).sort((a, b) => b[1] - a[1])[0][0]]));
})();
// Dec 9: "Signed by" card - every signer and their signed books (on the shelves the home page shows), biggest first
const SIGNERS = (() => {
  const m = new Map<string, Comic[]>();
  for (const c of comics) if (isSigned(c)) for (const n of signersOf(c)) (m.get(n) ?? m.set(n, []).get(n)!).push(c);
  return [...m.entries()].map(([name, books]) => ({ name, books: [...books].sort((a, b) => priceOf(b) - priceOf(a)),
    value: books.reduce((n, c) => n + priceOf(c), 0), pub: books[0]?.Publisher || "" }))
    .sort((a, b) => b.books.length - a.books.length || b.value - a.value);
})();
const DUPES = dupeGroups(ALL);
const ALL_ENTRY = new Map<string, Comic>(ALL.map(c => [String((c as { Entry?: string }).Entry ?? "").trim(), c] as [string, Comic]));
// Dec 28 (Robert): "show the count minus the box to verify books as well as duplicates" - confirmed = not a spare copy
// and not sitting in the UNKNOWN box waiting to be verified
const IS_UNKNOWN = (c: Comic) => /^UNKNOWN/i.test(String(c.Box || ""));
const SPARES = new Set<Comic>(DUPES.groups.flatMap(g => g.slice(1)));
const TO_VERIFY = ALL.filter(IS_UNKNOWN).length;
const OFF_COUNT = ALL.filter(c => SPARES.has(c) || IS_UNKNOWN(c)).length;   // Dec 9: home Duplicates card -> Every Book filtered to them
// Dec 21 (Robert): comics and keys also shown without the spare copies - "(11,6xx without duplicates)"
const KEY_SPARES = DUPES.groups.reduce((n, g) => n + Math.max(0, g.filter(c => yes(c.Key)).length - 1), 0);
const SIGNED_BOOKS = new Set(SIGNERS.flatMap(s => s.books)).size;
const PUBS = (() => {
  const m: Record<string, number> = {};
  for (const c of comics) { const p = /marvel/i.test(c.Publisher) ? "Marvel" : /^dc/i.test(c.Publisher) ? "DC" : /image|skybound/i.test(c.Publisher) ? "Image" : "Other"; m[p] = (m[p] || 0) + 1; }
  return Object.entries(m).sort((a, b) => b[1] - a[1]);
})();
const FLAGSHIP = (() => {
  const seen = new Set<string>();
  return [...comics].filter(c => priceOf(c) > 0).sort((a, b) => priceOf(b) - priceOf(a))
    .filter(c => { const k = `${c.Title}|${c.Issue}|${c.Signed_By || ""}`; if (seen.has(k)) return false; seen.add(k); return true; })
    ;                            // every priced book, priciest first (deduped)
})();
// Dec 6: MVPs deal 12 at random from your TOP 100 by value (Top 12 still one tap away). Each Shuffle deals a
// fresh set - none of the 12 you were just looking at - and only books with a cover (home never shows placeholders).
const MVP_POOL = FLAGSHIP.slice(0, 100);
const dealMvps = (prev: Comic[] = [], ok: (c: Comic) => boolean = () => true) => {
  const covered = MVP_POOL.filter(ok);
  const shown = new Set(prev.map(c => `${c.Title}|${c.Issue}|${c.Box}`));
  const fresh = covered.filter(c => !shown.has(`${c.Title}|${c.Issue}|${c.Box}`));
  const a = [...(fresh.length >= 12 ? fresh : covered)];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a.slice(0, 12).sort((x, y) => priceOf(y) - priceOf(x));
};
// Dec 20 (Robert): "Recently added" = the NEWEST PURCHASES, not Date Added (that holds catalogue/import days).
// No purchase-date column exists; weekly pulls are bought on their on-sale day, so the full on-sale date
// (YYYY-MM-DD, not in the future) is the purchase date. Newest first, no random draw.
const RECENT_POOL = (() => {
  const today = new Date().toISOString().slice(0, 10);
  const exact = (v: unknown) => { const x = String(v || "").slice(0, 10); return /^\d{4}-\d{2}-(0[1-9]|[12]\d|3[01])$/.test(x) ? x : ""; };
  const addedDay = (c: Comic) => { const t = Date.parse(String(c.Date_Added || "").split("(")[0].trim()); return Number.isFinite(t) ? new Date(t + 12 * 3600e3).toISOString().slice(0, 10) : ""; };
  // Dec 21: the weekly intake stamps Publication Date with the DAY YOU ENTERED it when the real date is unknown, so
  // catch-up issues (Batwoman #2, #3) looked brand new. Use the real on-sale day; a Pub Date equal to the intake day is
  // only a stamp and doesn't count.
  const d = (c: Comic) => {
    const o = exact((c as { On_Sale?: string }).On_Sale), p = exact(c.Pub_Date);
    // no on-sale day: a cover month (YYYY-MM-00) is ~2 months after the book hit the shelf
    const cm = /^(\d{4})-(\d{2})-00/.exec(String(c.Pub_Date || ""));
    const approx = cm && +cm[1] >= 2000 ? new Date(Date.UTC(+cm[1], +cm[2] - 3, 15)).toISOString().slice(0, 10) : "";
    const v = o || (p && p !== addedDay(c) ? p : "") || approx;
    return v && v <= today ? v : "";
  };
  return [...comics].filter(c => d(c)).sort((a, b) => d(b).localeCompare(d(a)) || String(a.Title).localeCompare(String(b.Title))).slice(0, 60);
})();
const BOXFILL = (() => {
  const cap: Record<string, number> = { "15": 150, "23": 155, "40": 80, "44": 200, "72": 100, "85": 155 };
  const n: Record<string, number> = {};
  for (const c of comics) { const b = String(c.Box || ""); if (/^\d+$/.test(b)) n[b] = (n[b] || 0) + 1; }
  // where each box lives (Box Locations tab -> DATA.boxes: "BOX 03" -> code + room)
  const loc: Record<string, { code: string; where: string }> = {};
  for (const x of DATA.boxes as { Num: string; Code?: string; Location?: string }[]) {
    const m = String(x.Num).match(/^BOX\s+(\d+)$/i);
    if (m) loc[String(parseInt(m[1], 10))] = { code: x.Code || "", where: String(x.Location || "").split("—")[0].trim() };
  }
  return Object.entries(n).map(([b, k]) => ({ b, k, cap: cap[b] ?? 240, code: loc[b]?.code || "", where: loc[b]?.where || "" })).sort((a, b) => b.k / b.cap - a.k / a.cap).slice(0, 10);
})();
// Pool for the hero: priced KEY books, most valuable first (one per title+issue).
const KEY_POOL = (() => {
  const seen = new Set<string>();
  return [...comics].filter(c => yes(c.Key) && priceOf(c) > 0).sort((a, b) => priceOf(b) - priceOf(a))
    .filter(c => { const k = `${c.Title}|${c.Issue}`; if (seen.has(k)) return false; seen.add(k); return true; })
    .slice(0, 40);
})();

// Slabbed books: every CGC-graded or CC10 book, those with a slab photo first.
const SLAB_POOL = (() => {
  const seen = new Set<string>();
  const photo = (c: Comic) => slabPhoto({ Title: c.Title, Issue: String(c.Issue), Year: c.Year, Box: c.Box });
  return comics.filter(c => isSlab(c))
    .filter(c => { const k = `${c.Title}|${c.Issue}`; if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => Number(!!photo(b)) - Number(!!photo(a)) || priceOf(b) - priceOf(a));
})();
// Dec 6: first appearances join the showcase. The sheet's First App field also holds notes ("David
// Nakayama cover", "1st Cable solo ongoing"), so only a real debut counts: "1st/First (full) <Name>" or
// "1st appearance", in First App or the Key reason.
const FIRST_OK = /\b(1st|first)(\s+full)?\s+(appearance|app\b|[A-Z])/;
const FIRST_NOT = /\b(cover|variant|verify|print(ing)?|ongoing|solo|series|run|sampler|tie-in|event|title|comic)\b/i;
export const firstAppOf = (c: Comic): string => {
  for (const v of [c.First_App, c.Key_Reason]) { const t = String(v || "").trim(); if (FIRST_OK.test(t) && !FIRST_NOT.test(t)) return t; }
  return "";
};
const FIRST_POOL = (() => {
  const seen = new Set<string>();
  return comics.filter(c => firstAppOf(c))
    .filter(c => { const k = `${c.Title}|${c.Issue}`; if (seen.has(k)) return false; seen.add(k); return true; });
})();
// Dec 14: titles count every owned book (UNKNOWN-box / ⚠ rows are still owned) - same number as the Titles page
const TITLE_SPLIT = titleBreakdown(ALL);
const ENTRY_MAP = new Map<string, Comic>(comics.map(c => [String((c as { Entry?: string }).Entry ?? ""), c] as [string, Comic]));   // Dec 13: titles / one-shots & specials / annuals (lib/titleCount)
const FIRST_TOP = [...FIRST_POOL].sort((a, b) => priceOf(b) - priceOf(a)).slice(0, 40);   // Dec 13: home "First appearances" row
// The showcase rotation: top keys with a slab in every 3rd slot — frequent, never constant.
// Dec 4: re-dealt on EVERY load (both pools shuffled) — it used to start inside the same top 12
// in a fixed order, so the home page looked stale.
const rshuffle = <T,>(a: T[]): T[] => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };
// Dec 6 pattern: key, ⚡ first appearance, slab, key, ⚡ first appearance, slab ...
const dealShowcase = (): Comic[] => {
  const id = (c: Comic) => `${c.Title}|${c.Issue}`;
  const slabbed = new Set(SLAB_POOL.map(id));
  const firsts = rshuffle(FIRST_POOL.filter(c => !slabbed.has(id(c))));
  const firstIds = new Set(firsts.map(id));
  const keys = rshuffle(KEY_POOL.filter(c => !slabbed.has(id(c)) && !firstIds.has(id(c))));
  const slabs = rshuffle(SLAB_POOL);
  const lanes = [keys, firsts, slabs], at = [0, 0, 0];
  const out: Comic[] = [];
  for (let slot = 0; at.some((n, i) => n < lanes[i].length); slot++) {
    for (let t = 0; t < 3; t++) { const l = (slot + t) % 3; if (at[l] < lanes[l].length) { out.push(lanes[l][at[l]++]); break; } }
  }
  return out;
};

// ── Factoids (Nov 30): both come from the sheet itself, never invented. ──
// Comic factoid = a key book's own "why it matters" / first appearance. Collection factoid =
// a number computed from the inventory. A fresh pair each visit; tap to shuffle.
// Dec 3: some Key reasons only repeat the book's own name ("DCKO Night Fight #1" on Dc K.O.
// Knightfight #1) - that's not a fact, so it never shows as one.
const squash = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, "");
function lev(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 4) return 99;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
function justTheName(why: string, c: Comic): boolean {
  const iss = String(c.Issue || "").replace(/^#/, "").trim();
  const bare = why.replace(new RegExp(`\\s*#?\\s*${iss.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\.?$`), "");
  const r = squash(bare), t = squash(String(c.Title || "").replace(/^the\s+/i, ""));
  if (!r || r.length < 4) return true;
  if (t.includes(r) || lev(r, t) <= 3) return true;
  return why.split(/\s+/).length <= 5 && new RegExp(`#\\s*${iss.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(why);
}
const COMIC_FACTS = (() => {
  const seen = new Set<string>(); const out: { c: Comic; text: string }[] = [];
  for (const c of comics) {
    const why = String(c.First_App || "").trim() ? `First appearance of ${String(c.First_App).trim()}` : String(c.Key_Reason || "").trim();
    if (!why || why.length < 12 || !yes(c.Key) || justTheName(why, c)) continue;
    const k = `${c.Title}|${c.Issue}`; if (seen.has(k)) continue; seen.add(k);
    out.push({ c, text: why.replace(/\.$/, "") });
  }
  return out;
})();
const COLLECTION_FACTS = (() => {
  const f: string[] = [];
  const dated = comics.filter(c => parseInt(String(c.Year), 10) > 1900);
  const oldest = [...dated].sort((a, b) => parseInt(String(a.Year), 10) - parseInt(String(b.Year), 10))[0];
  if (oldest) f.push(`Your oldest book is ${oldest.Title} #${oldest.Issue} from ${oldest.Year}, living in ${/^\d+$/.test(oldest.Box) ? `Box ${oldest.Box}` : oldest.Box}.`);
  const runs: Record<string, number> = {};
  for (const c of comics) runs[`${c.Title}|${c.Volume || "1"}`] = (runs[`${c.Title}|${c.Volume || "1"}`] || 0) + 1;
  const [bigRun, bigN] = Object.entries(runs).sort((a, b) => b[1] - a[1])[0] ?? ["", 0];
  if (bigN) f.push(`Your deepest run is ${bigRun.split("|")[0]}${bigRun.split("|")[1] !== "1" ? ` Vol ${bigRun.split("|")[1]}` : ""}: ${bigN} copies.`);
  const titles = countTitles(ALL);   // Dec 13: annuals fold into their title; one-shots / specials don't count
  f.push(`${titles.toLocaleString()} different titles across ${STATS.boxes} boxes (not counting one-shots, specials and annuals).`);
  const w = CREATORS.Writers[0]; if (w) f.push(`${w[0]} is your most-collected writer: ${w[1].toLocaleString()} books.`);
  const a = CREATORS["Cover artists"][0]; if (a) f.push(`${a[0]} drew more of your covers than anyone else: ${a[1].toLocaleString()}.`);
  const decades: Record<string, number> = {};
  for (const c of dated) { const d = `${Math.floor(parseInt(String(c.Year), 10) / 10) * 10}s`; decades[d] = (decades[d] || 0) + 1; }
  const [dd, dn] = Object.entries(decades).sort((x, y) => y[1] - x[1])[0] ?? ["", 0];
  if (dn) f.push(`The ${dd} are your biggest decade: ${dn.toLocaleString()} books.`);
  if (STATS.signed) f.push(`${STATS.signed.toLocaleString()} of your books are signed.`);
  const pct = Math.round((100 * STATS.keys) / Math.max(1, STATS.total));
  f.push(`${pct}% of the collection is key issues (${STATS.keys.toLocaleString()} books).`);
  f.push(...cbrFacts(comics));   // Dec 15: CBR's 100 greatest storylines, ownership computed from the sheet
  return f;
})();
const pick = <T,>(l: T[]) => l[Math.floor(Math.random() * l.length)];

// ── Price trend vs the frozen baseline (tools/price_baseline.py) ──
type Baseline = { date: string; prices: Record<string, number> };
const baseKey = (c: Comic) => {
  const e = String((c as { Entry?: string }).Entry ?? "").trim();
  return e ? "#" + e : [c.Title, c.Issue, c.Volume, c.Box].map(v => String(v ?? "").trim()).join("|");
};
const shortDate = (d: string) => { const x = new Date(`${d}T00:00:00Z`); return isNaN(+x) ? d : x.toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" }); };
function trendOf(now: number, was: number | undefined) {
  if (!was || was <= 0 || now <= 0) return null;
  const pct = (100 * (now - was)) / was;
  return { pct, dir: pct >= 5 ? "up" : pct <= -5 ? "down" : "flat" } as const;
}
function Trend({ now, was, since, compact }: { now: number; was: number | undefined; since?: string; compact?: boolean }) {
  const t = trendOf(now, was);
  if (!since) return null;
  if (!t) return <span className="hb-trend new" title="No earlier price to compare">● new price</span>;
  const arrow = t.dir === "up" ? "▲" : t.dir === "down" ? "▼" : "●";
  const txt = t.dir === "flat" ? "steady" : `${t.pct > 0 ? "+" : ""}${t.pct.toFixed(0)}%`;
  return (
    <span className={`hb-trend ${t.dir}`} title={`Was $${was!.toFixed(2)} on ${shortDate(since)} · now $${now.toFixed(2)}`}>
      {arrow} {txt}{compact ? "" : ` since ${shortDate(since)}`}
    </span>
  );
}

function useCount(target: number, ms = 900) {
  const [v, setV] = useState(0);
  useEffect(() => {
    let raf = 0; const t0 = performance.now();
    const step = (t: number) => { const p = Math.min(1, (t - t0) / ms); setV(Math.round(target * (1 - Math.pow(1 - p, 3)))); if (p < 1) raf = requestAnimationFrame(step); };
    raf = requestAnimationFrame(step); return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return v;
}

// Dec 21 (Robert): MVPs show a $ - $$$$ tier while prices are hidden
const tier = (v: number) => (v >= 500 ? "$$$$" : v >= 100 ? "$$$" : v >= 25 ? "$$" : "$");

function Stat({ n, label, sub, money: isMoney, accent, extra, to, params, aside }: { n: number; label: string; sub?: string; money?: boolean; accent: string; extra?: ReactNode; to?: string; params?: Record<string, string>; aside?: string }) {
  const v = useCount(n);
  // Dec 7: every number opens the page behind it
  return (
    <div className={`hb-card hb-stat${to ? " hb-stat-link" : ""}${isMoney ? " hb-pricey" : ""}`} role={to ? "link" : undefined} tabIndex={to ? 0 : undefined}
      onClick={to ? () => navTo(to, params) : undefined} onKeyDown={to ? e => { if (e.key === "Enter") navTo(to, params); } : undefined}
      title={to ? `Open ${label}${sub ? ` - ${sub}` : ""}` : sub}>
      <div className="hb-stat-n" style={{ color: accent }}>{isMoney ? money(v) : v.toLocaleString()}{aside && <span className="hb-stat-a" title="without duplicates"> ({aside})</span>}</div>
      <div className="hb-stat-l">{label}</div>
      {sub && <div className="hb-stat-s">{sub}</div>}
      {extra}
    </div>
  );
}

const dayLabel = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
/** Dec 1: each cover carousel can be stopped (tap works on phones, where hover can't pause it).
 *  The choice is remembered per carousel in this browser. */
function useMarqueePause(id: string): [boolean, () => void] {
  const k = `brbHomeMarqueePaused_${id}`;
  const [p, setP] = useState(() => { try { return localStorage.getItem(k) === "1"; } catch { return false; } });
  const toggle = () => setP(v => { try { localStorage.setItem(k, v ? "0" : "1"); } catch { /* private mode */ } return !v; });
  return [p, toggle];
}
function PauseBtn({ paused, onToggle }: { paused: boolean; onToggle: () => void }) {
  return <button className="hb-btn hb-ghost hb-mv-btn hb-pause" onClick={onToggle} aria-pressed={paused}
    title={paused ? "Start the carousel" : "Stop the carousel"}>{paused ? "▶ Play" : "⏸ Pause"}</button>;
}

// Dec 4: once this week's Wednesday (new-comic day) is over — Thursday through Sunday — the rail
// moves on and shows ONLY next week's books. Weeks run Monday–Sunday.
export const pastNcbd = (d = new Date()) => ((d.getDay() + 6) % 7) >= 3;
const WEEK_HIDE = "brbHomeWeekRailClosed_v1";
// ── Dec 24 (Robert): ONE way every home section opens and closes. Closed = the same slim, aligned bar for every
// section (accent, icon, title, chevron); open = the section as it was, in a matching frame with a soft reveal.
// Remembered on this device; "Collapse all / Expand all" in the bar above. The site-wide AutoFold skips .fold.
const HB_FOLD = "hbFold_v1";
const foldGet = (): Record<string, boolean> => { try { return JSON.parse(localStorage.getItem(HB_FOLD) || "{}"); } catch { return {}; } };
const foldSet = (m: Record<string, boolean>) => { try { localStorage.setItem(HB_FOLD, JSON.stringify(m)); } catch { /* private mode */ } window.dispatchEvent(new Event("hb:fold")); };
const HB_FOLD_IDS = ["week", "hero", "picks", "stats", "mvps", "moves", "firsts", "signed", "health", "creators", "recent", "boxes"];
function useFoldOpen(id: string): [boolean, () => void] {
  const [closed, setClosed] = useState(() => !!foldGet()[id]);
  useEffect(() => { const h = () => setClosed(!!foldGet()[id]); window.addEventListener("hb:fold", h); return () => window.removeEventListener("hb:fold", h); }, [id]);
  return [!closed, () => { const m = foldGet(); if (m[id]) delete m[id]; else m[id] = true; foldSet(m); }];
}
/** Dec 26 (Robert: "looks better, but not engaging"): a closed bar still shows what's inside - a live headline and a
 *  fan of tiny covers that spreads on hover, so every bar invites a tap. */
function Peek({ list }: { list: Comic[] }) {
  return <span className="hb-peek" aria-hidden="true">{list.slice(0, 5).map((c, i) => (
    <span key={i} className="hb-peek-c" style={{ ["--i" as string]: i }}>
      <CoverImage comic={c} width={30} height={45} titleLink={false} style={{ borderRadius: 5, background: "#eee" }} />
    </span>))}</span>;
}
function HbFold({ id, title, icon, accent, sub, peek, children }: { id: string; title: string; icon: string; accent: string; sub?: string; peek?: Comic[]; children: ReactNode }) {
  const [open, toggle] = useFoldOpen(id);
  const ref = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {                                   // soft reveal the first time a section scrolls into view
    const el = ref.current; if (!el || seen) return;
    if (typeof IntersectionObserver === "undefined") { setSeen(true); return; }
    const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { setSeen(true); io.disconnect(); } }, { rootMargin: "0px 0px -8% 0px" });
    io.observe(el); return () => io.disconnect();
  }, [seen]);
  const kids = Array.isArray(children) ? children.filter(Boolean) : children;
  if (!kids || (Array.isArray(kids) && !kids.length)) return null;
  return (
    <div ref={ref} className={`hb-fold fold${open ? " is-open" : " is-closed"}${seen ? " is-seen" : ""}`} style={{ ["--acc" as string]: accent }} data-nofold>
      <button className="hb-fold-bar" onClick={toggle} aria-expanded={open} title={open ? `Close ${title}` : `Open ${title}`}>
        <span className="hb-fold-ico" aria-hidden="true">{icon}</span>
        <span className="hb-fold-t">{title}</span>
        {!open && sub && <span className="hb-fold-sub">{sub}</span>}
        {!open && peek && peek.length > 0 && <Peek list={peek} />}
        <span className="hb-fold-chev" aria-hidden="true"><svg viewBox="0 0 20 20" width="14" height="14"><path d="M5 7.5l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg></span>
      </button>
      <div className="hb-fold-body" aria-hidden={!open}><div className="hb-fold-in">{children}</div></div>
    </div>
  );
}
function HbFoldBar() {
  const [, force] = useState(0);
  useEffect(() => { const h = () => force(n => n + 1); window.addEventListener("hb:fold", h); return () => window.removeEventListener("hb:fold", h); }, []);
  const m = foldGet(), shut = HB_FOLD_IDS.filter(i => m[i]).length;
  return (
    <div className="hb-foldbar">
      <span>{shut ? `${shut} of ${HB_FOLD_IDS.length} sections closed` : "All sections open"}</span>
      <button onClick={() => foldSet(Object.fromEntries(HB_FOLD_IDS.map(i => [i, true])))}>Collapse all</button>
      <button onClick={() => foldSet({})}>Expand all</button>
    </div>
  );
}

function WeekRail({ week }: { week: { books: WeekBook[]; next: WeekBook[]; ahead?: boolean } | null }) {
  const [bad, setBad] = useState<Set<string>>(new Set());
  const [paused, togglePause] = useMarqueePause("week");
  // Dec 7: closable - remembered in this browser; a slim bar brings it back
  const ahead = !!week?.ahead;
  const [from] = weekBounds(new Date(), ahead ? 1 : 0);
  const [, to] = weekBounds(new Date(), ahead ? 3 : 2);
  const [w2] = weekBounds(new Date(), ahead ? 2 : 1), [w3] = weekBounds(new Date(), ahead ? 3 : 2);
  // Dec 29 (Robert): 3 Wednesday drops - each card says which week it lands in
  const wkOf = (b: WeekBook) => { const d = String(b.date || "").slice(0, 10); return d >= w3 ? 3 : d >= w2 ? 2 : 1; };   // ISO strings compare in date order
  const label = "Coming up · next 3 weeks";
  const thisN = week?.books.length ?? 0, nextN = week?.next.length ?? 0;
  // all 3 weeks, in date order; later weeks' cards are tagged "Wk 2" / "Wk 3"
  const books = week ? [...week.books, ...week.next] : [];
  const firstNext = thisN;
  const loop = books.length >= 6;
  const card = (b: WeekBook, i: number, hidden = false) => (
    <a key={`${b.series}-${b.issue}-${i}`} className="hb-pick hb-week" href={b.url} target="_blank" rel="noopener noreferrer"
      aria-hidden={hidden} tabIndex={hidden ? -1 : 0} title={b.blurb || `${b.series} #${b.issue}`}>
      {b.cover && !bad.has(b.cover)
        ? <img src={b.cover} alt={`${b.series} #${b.issue}`} referrerPolicy="no-referrer" loading="lazy"
            onError={() => setBad(s => new Set(s).add(b.cover!))} className="hb-week-img" />
        : <div className="hb-week-img hb-week-ph"><b>{b.series}</b><span>#{b.issue}</span></div>}
      <span className={`hb-week-day${i % Math.max(1, books.length) >= firstNext ? " next" : ""}`}>{i % Math.max(1, books.length) >= firstNext ? `Wk ${Math.max(2, wkOf(b))} · ` : ""}{dayLabel(b.date)}</span>
      <span className="hb-pick-t">{b.series} #{b.issue}</span>
      <span className="hb-pick-s">{b.source}</span>
    </a>
  );
  return (
    <section className="hb-section">
      <div className="hb-sec-head">
        <h3><a className="hb-h-link" onClick={() => navTo("pulllist")} title="Open the Pull List">{label} →</a> <span className="hb-sec-note">{week ? `${thisN + nextN} on your pull ${dayLabel(from)} – ${dayLabel(to)}${nextN ? ` · ${thisN} this week, ${nextN} in the 2 weeks after` : ""}` : "checking the solicits…"}</span></h3>
        <span className="hb-mv-actions">
          {loop && <PauseBtn paused={paused} onToggle={togglePause} />}
          <a onClick={() => navTo("pulllist")}>Pull List →</a>
        </span>
      </div>
      {week && !books.length && <div className="hb-week-empty">Nothing on your pull is dated for the next 3 weeks yet. Release dates fill in as the wikis and publishers post them.</div>}
      {books.length > 0 && (loop
        ? <div className={`hb-marquee${paused ? " paused" : ""}`}><div className="hb-marquee-track hb-week-track">{books.map((b, i) => card(b, i))}{books.map((b, i) => card(b, i + books.length, true))}</div></div>
        : <div className="hb-week-row">{books.map((b, i) => card(b, i))}</div>)}
    </section>
  );
}

/** Facts about the arc on the home card: release window, creators, and the wiki's solicitation
 *  (or, when the wiki has none — common on the DC Database — the issue's pull quote). */
function ArcInfo({ arc }: { arc: { title: string; vol: string; name: string; books: Comic[]; length: number } }) {
  const first = arc.books[0], last = arc.books[arc.books.length - 1];
  const [info, setInfo] = useState<{ first?: IssueInfo | null; last?: IssueInfo | null; url?: string } | null>(null);
  useEffect(() => {
    let on = true; setInfo(null);
    loadFandomLinks().then(async links => {
      const sib = comics.filter(c => c.Title === arc.title);
      const u1 = first ? fandomGuess(first, links, sib)?.url : undefined;
      const u2 = last && last !== first ? fandomGuess(last, links, sib)?.url : undefined;
      const got = await loadIssueInfo([u1, u2].filter((x): x is string => !!x));
      if (on) setInfo({ first: u1 ? got[u1] : null, last: u2 ? got[u2] : null, url: u1 });
    }).catch(() => on && setInfo({}));
    return () => { on = false; };
  }, [arc.title, arc.vol, arc.name]);   // eslint-disable-line react-hooks/exhaustive-deps
  const sheetDate = (c?: Comic) => { const d = String(c?.Pub_Date || ""); const m = d.match(/^(\d{4})-(\d{2})/); return m ? new Date(+m[1], +m[2] - 1, 1).toLocaleDateString(undefined, { month: "short", year: "numeric" }) : String(c?.Year || ""); };
  const d1 = info?.first?.date || sheetDate(first), d2 = info?.last?.date || sheetDate(last);
  const writer = info?.first?.writer || firstName(first?.Writer), artist = info?.first?.artist || firstName(first?.Artist);
  const text = info?.first?.solicit;
  // Dec 24 (Robert): the solicitation is cut to the height of the card beside it; "More" expands it downward
  const [solOpen, setSolOpen] = useState(false);
  const long = (text || "").length > 260;
  return (
    <div className="hb-arc-info">
      <div className="hb-arc-meta">
        <span>🗓 {d1 && d2 && d1 !== d2 ? `${d1} – ${d2}` : d1 || "date unknown"}</span>
        <span>📖 {arc.length} parts</span>
        {(writer || artist) && <span>✍️ {[writer, artist].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).join(" & ")}</span>}
      </div>
      {info === null ? <div className="hb-arc-load">Reading the wiki…</div>
        : text ? <blockquote className="hb-arc-sol"><span className="hb-arc-sol-l">Solicitation</span>
            <span className={long && !solOpen ? "hb-arc-sol-t hb-clamp" : "hb-arc-sol-t"}>{text}</span>
            {long && <button className="hb-arc-more" onClick={() => setSolOpen(o => !o)}>{solOpen ? "Less ▴" : "More ▾"}</button>}
            {info.url && <a href={info.url} target="_blank" rel="noopener noreferrer"> Fandom ↗</a>}</blockquote>
        : info.first?.quote ? <blockquote className="hb-arc-quote">“{info.first.quote}”{info.first.speaker && <span> — {info.first.speaker}</span>}
            <cite>{info.first.story || `Part 1`} · no solicitation on the wiki yet{info.url && <> · <a href={info.url} target="_blank" rel="noopener noreferrer">Fandom ↗</a></>}</cite></blockquote>
        : info.url ? <div className="hb-arc-load">No solicitation on the wiki yet · <a href={info.url} target="_blank" rel="noopener noreferrer">Fandom ↗</a></div> : null}
    </div>
  );
}
const firstName = (s?: string) => String(s || "").split(/,|&/)[0].trim();

/** Dec 14 (Robert): the Arc of the day covers fill the card - on wide screens the card is as tall as the showcase
 *  beside it, so pick the column count that makes the covers as big as the space allows (no gap underneath). */
function FitStack({ n, children }: { n: number; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<{ cols: number; w: number } | null>(null);
  useEffect(() => {
    const el = ref.current; if (!el || typeof ResizeObserver === "undefined") return;
    const calc = () => {
      if (window.innerWidth <= 900) { setFit(null); return; }   // stacked layout: normal grid
      const W = el.clientWidth, H = el.clientHeight, gap = 12, cap = 26;
      if (W < 50 || H < 50) { setFit(null); return; }
      let best: { cols: number; w: number } | null = null;
      for (let cols = 1; cols <= n; cols++) {
        const rows = Math.ceil(n / cols);
        const wByW = (W - gap * (cols - 1)) / cols;
        const wByH = ((H - gap * (rows - 1)) / rows - cap) / 1.5;
        const w = Math.floor(Math.min(wByW, wByH, 220));
        if (w > 40 && (!best || w > best.w)) best = { cols, w };
      }
      setFit(best);
    };
    const ro = new ResizeObserver(calc); ro.observe(el); calc();
    return () => ro.disconnect();
  }, [n]);
  return (
    <div className="hb-stack-fit" ref={ref}>
      <div className="hb-stack" style={fit ? { gridTemplateColumns: `repeat(${fit.cols}, ${fit.w}px)`, justifyContent: "center", alignContent: "center" } : undefined}>{children}</div>
    </div>
  );
}

function Ring({ pct, label }: { pct: number; label: string }) {
  const r = 26, c = 2 * Math.PI * r;
  const col = pct >= 99 ? "#16a34a" : pct >= 90 ? "#2563eb" : pct >= 70 ? "#d97706" : "#dc2626";
  return (
    <div className="hb-ring">
      <svg width="64" height="64" viewBox="0 0 64 64" aria-hidden>
        <circle cx="32" cy="32" r={r} fill="none" stroke="var(--border, #e5e7eb)" strokeWidth="6" />
        <circle cx="32" cy="32" r={r} fill="none" stroke={col} strokeWidth="6" strokeLinecap="round"
          strokeDasharray={`${(c * pct) / 100} ${c}`} transform="rotate(-90 32 32)" className="hb-ring-arc" />
      </svg>
      <div className="hb-ring-n">{pct >= 100 ? "100" : pct.toFixed(pct >= 99 ? 1 : 0)}%</div>
      <div className="hb-ring-l">{label}</div>
    </div>
  );
}

export default function HomeBeta() {
  const [ready, setReady] = useState(false);
  const [ovrN, setOvrN] = useState<number | null>(null);   // Dec 13: books a Fandom link owns
  const [ovrLog, setOvrLog] = useState<OverrideLog>({});
  useEffect(() => { loadOverridesLog().then(setOvrLog); }, []);
  useEffect(() => { loadOverrides().then(o => setOvrN(Object.keys(o).length)); }, []);
  const [SHOWCASE] = useState(dealShowcase);          // fresh deal per load
  const RECENT = RECENT_POOL;
  const [idx, setIdx] = useState(() => Math.floor(Math.random() * 1e6));   // Dec 17: a new hero book every load
  const [slabView, setSlabView] = useState(true);
  const [base, setBase] = useState<Baseline | null>(null);
  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}price_baseline.json`).then(r => r.ok ? r.json() : null).then(setBase).catch(() => {});
  }, []);
  const was = (c: Comic) => base?.prices[baseKey(c)];
  const valueWas = useMemo(() => {
    if (!base) return 0;
    let now = 0, then = 0;
    for (const c of comics) { const b = base.prices[baseKey(c)]; const p = priceOf(c); if (b && p > 0) { now += p; then += b; } }
    return then > 0 ? STATS.value * (then / now) : 0;   // same-books ratio, scaled to the headline value
  }, [base]);
  const [drawer, setDrawer] = useState<Comic | null>(null);
  const [q, setQ] = useState("");
  const [live, setLive] = useState(homeBetaLive);
  // Dec 14 (Robert): pick the homepage version - "Cards" (big number cards) or "Compact" (slim ribbon, same links)
  const [compact, setCompact] = useState<boolean>(() => { try { return localStorage.getItem("brbHomeLayout_v1") === "compact"; } catch { return false; } });
  const pickLayout = (c: boolean) => { setCompact(c); try { localStorage.setItem("brbHomeLayout_v1", c ? "compact" : "cards"); } catch { /* private mode */ } };
  const [imgFailed, setImgFailed] = useState<Set<string>>(new Set());   // large cover failed -> normal cover
  useEffect(() => { coversReady().then(() => setReady(true)); window.scrollTo(0, 0); }, []);

  // Dec 7: home never shows a placeholder - once covers are known, the showcase skips books with no cover
  // (a slab photo counts as a cover)
  const SHOW = useMemo(() => {
    if (!ready) return SHOWCASE;
    const ok = SHOWCASE.filter(c => coverUrlSync(c as never) != null || !!slabPhoto({ Title: c.Title, Issue: String(c.Issue), Year: c.Year, Box: c.Box }));
    return ok.length ? ok : SHOWCASE;
  }, [ready, SHOWCASE]);
  const hero = SHOW.length ? SHOW[idx % SHOW.length] : null;
  const heroFirst = hero ? firstAppOf(hero) : "";
  const heroSlab: SlabPhoto | null = hero ? slabPhoto({ Title: hero.Title, Issue: String(hero.Issue), Year: hero.Year, Box: hero.Box }) : null;
  const heroIsSlab = !!hero && isSlab(hero);
  useEffect(() => { setSlabView(true); }, [idx]);
  const heroCover = useMemo(() => (ready && hero ? largeOf(coverUrlSync(hero)) : null), [ready, hero]);

  // The hero's own arc, or (if it has none) a complete owned arc so the stack is never empty.
  // "Next arc" (Nov 30) steps through the complete arcs on its own, without changing the hero.
  const [arcStep, setArcStep] = useState(0);
  // Dec 6: a random starting point per page load - the pick used to be (idx * 7919 + step) with idx = 0
  // on every visit, so the same arc came back each load (like the showcase before its re-deal fix)
  const [arcSeed] = useState(() => Math.floor(Math.random() * 1e6));
  useEffect(() => { setArcStep(0); }, [idx]);
  const arc = useMemo(() => {
    const group = (title: string, vol: string, name: string) => {
      const books = comics.filter(c => c.Title === title && String(c.Volume || "1") === vol && arcOf(c)?.name === name);
      const seen = new Set<number>();
      const uniq = books.filter(b => { const i = issNum(b.Issue); if (seen.has(i)) return false; seen.add(i); return true; })
        .sort((a, b) => (arcOf(a)?.part ?? issNum(a.Issue)) - (arcOf(b)?.part ?? issNum(b.Issue)) || issNum(a.Issue) - issNum(b.Issue));
      const range = arcIssueRange(books);
      const owned = new Set(uniq.map(b => issNum(b.Issue)));
      const missing = range ? range.filter(i => !owned.has(i)) : [];
      // only issues inside the arc's own run, in reading order
      const inRun = range ? uniq.filter(b => range.includes(issNum(b.Issue))) : uniq;
      const parts = new Set(inRun.map(b => arcOf(b)?.part).filter(Boolean));
      const len = range?.length ?? 0;
      // COMPLETE = the arc's length is known, every part is owned, every issue in its run is owned
      const complete = len >= 3 && !missing.length && Array.from({ length: len }, (_, i) => i + 1).every(p => parts.has(p));
      return { title, vol, name, books: inRun, missing, length: len || inRun.length, complete };
    };
    const a = hero && arcOf(hero);
    if (hero && a && arcStep === 0) {
      const g = group(hero.Title, String(hero.Volume || "1"), a.name);
      if (g.complete) return { own: true, ...g };
    }
    // otherwise a complete arc from the collection (changes with "Next key")
    const keys = new Set<string>();
    for (const c of comics) { const x = arcOf(c); if (x && x.length && x.length >= 3) keys.add(`${c.Title}|||${c.Volume || "1"}|||${x.name}`); }
    const pool = [...keys].map(k => { const [t, v, n] = k.split("|||"); return group(t, v, n); }).filter(g => g.complete);
    if (!pool.length) return null;
    return { own: false, count: pool.length, ...pool[(arcSeed + idx * 7919 + arcStep) % pool.length] };
  }, [hero, idx, arcStep, arcSeed]);

  // New this week (Nov 30): the pull list's titles, dated by the Fandom wikis + DC/Image solicit
  // files. If nothing is dated this week yet, show next week (labelled).
  const [week, setWeek] = useState<{ books: WeekBook[]; next: WeekBook[]; ahead?: boolean } | null>(null);
  useEffect(() => {
    let on = true;
    const saved = loadPullTitles();
    const titles = saved.length ? saved : STATIC_SERIES.map(x => x.title);
    // Dec 29 (Robert): the next 3 Wednesday releases - weekBounds(0) is already the next Wednesday on/after today
    // (Wed -> Tue weeks), so no extra skip once Wednesday's books are out
    const o = 0;
    Promise.all([loadWeekBooks(titles, o).catch(() => []), loadWeekBooks(titles, o + 1).catch(() => []), loadWeekBooks(titles, o + 2).catch(() => [])])
      .then(([b, n, n3]) => { if (on) setWeek({ books: b, next: [...n, ...n3], ahead: false }); });
    return () => { on = false; };
  }, []);

  // Today's picks (Dec 6): usually the classic SHUFFLE (12 random keys). Every spin has a JACKPOT_ODDS
  // chance of landing a THEME instead (lib/pickRules: first appearances, families, #1s, years,
  // publishers, deaths, colours, creators, events...) - the header spins like a slot reel, then a gold
  // "🎰 JACKPOT" flash. Home never shows placeholders: only books with a cover URL, and a card whose
  // image fails to load is dropped and refilled from the same pool.
  const JACKPOT_ODDS = 0.4;
  const hasCover = (c: Comic) => coverUrlSync(c as never) != null;
  const [pickMode, setPickMode] = useState<{ theme: PickTheme | null; pool: Comic[] } | null>(null);
  const [reel, setReel] = useState<string | null>(null);
  const [jackpot, setJackpot] = useState(0);
  const [dead, setDead] = useState<Set<string>>(new Set());
  const bookId = (c: Comic) => `${c.Title}|${c.Issue}|${c.Box}`;
  const [sigIdx, setSigIdx] = useState(() => Math.floor(Math.random() * Math.max(1, SIGNERS.length)));   // Dec 17: a different signer every load
  const shufflePool = () => [...comics.filter(c => yes(c.Key) && hasCover(c))].sort(() => Math.random() - 0.5).slice(0, 40);
  const spin = (first = false) => {
    const t = Math.random() < JACKPOT_ODDS ? rollPickTheme(comics, hasCover, 8, pickMode?.theme?.title) : null;
    const land = () => { setReel(null); setPickMode(t ? { theme: t, pool: t.pool } : { theme: null, pool: shufflePool() }); if (t) setJackpot(j => j + 1); };
    if (first && !t) { land(); return; }
    const reduce = typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) { land(); return; }
    let n = 0;
    const tick = () => {
      setReel(t && n >= 9 ? `${t.emoji} ${t.title}` : REEL_NAMES[Math.floor(Math.random() * REEL_NAMES.length)]);
      if (++n < 11) setTimeout(tick, 60 + n * 14); else setTimeout(land, 220);
    };
    tick();
  };
  useEffect(() => { let on = true; coversReady().then(() => { if (on) spin(true); }); return () => { on = false; }; }, []);
  const theme = pickMode?.theme ?? null;
  // Home never shows a placeholder: a card is on show only once covers are loaded, its book has a
  // cover URL, and its image hasn't failed (markDead) - used by picks, MVPs and Recently added.
  const markDead = (c: Comic) => setDead(d => (d.has(bookId(c)) ? d : new Set(d).add(bookId(c))));
  const onHome = (c: Comic) => ready && hasCover(c) && !dead.has(bookId(c));
  const picks = (pickMode?.pool ?? []).filter(c => !dead.has(bookId(c))).slice(0, 12);
  const go = () => { if (q.trim()) navTo("everything", { query: q.trim() }); };
  const makeLive = () => { try { localStorage.setItem(HOME_BETA_KEY, "1"); } catch { /* private mode */ } setLive(true); navTo("summary"); };
  const backToClassic = () => {
    try { localStorage.setItem(HOME_BETA_KEY, "0"); } catch { /* ignore */ }
    setLive(false);
    try { history.replaceState(null, "", "#summary"); location.reload(); } catch { navTo("summary"); }
  };
  const [facts, setFacts] = useState(() => ({ comic: COMIC_FACTS.length ? pick(COMIC_FACTS) : null, coll: pick(COLLECTION_FACTS) }));
  const shuffleFacts = () => { setFacts({ comic: COMIC_FACTS.length ? pick(COMIC_FACTS) : null, coll: pick(COLLECTION_FACTS) }); setFreshI(i => i + 1); };
  // Dec 14: a third factoid from the wider comics world - on this day, next week's solicit, comic history
  const fresh = useFreshFacts();
  const [freshI, setFreshI] = useState(() => Math.floor(Math.random() * 1e6));   // Dec 17: new on every load
  const fx = fresh.length ? fresh[freshI % fresh.length] : null;
  // MVPs: opens on a random deal of 12 from every $50+ book; Shuffle re-deals, Top 12 shows the priciest.
  const [mvShuffled, setMvShuffled] = useState<Comic[] | null>(() => dealMvps());
  const [picksPaused, togglePicks] = useMarqueePause("picks");
  const [mvPaused, toggleMv] = useMarqueePause("mvp");
  const [firstPaused, toggleFirst] = useMarqueePause("first");
  // Dec 14 (Robert): the "fixed for good" banner can be closed - it comes back when more books get fixed
  const [ffgHidden, setFfgHidden] = useState<string>(() => { try { return localStorage.getItem("brbHomeFfgClosed_v1") || ""; } catch { return ""; } });
  const shuffleMv = () => setMvShuffled(prev => dealMvps(prev ?? FLAGSHIP.slice(0, 12), c => coverUrlSync(c as never) != null));
  const mvBooks = mvShuffled ?? FLAGSHIP.slice(0, 12);
  const hour = new Date().getHours();
  const greet = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  // Dec 21 (Robert): the home page works WITHOUT prices; opening "Prices" on the hero turns every price on the page on
  const [prices, setPrices] = useState(false);
  const price = hero ? priceOf(hero) : 0;
  const ebay = hero ? ebayHeadline(hero as { eBay_Median?: number | null; eBay_Avg?: number | null }) : null;
  const pc = hero ? pubColors(hero.Publisher) : null;

  return (
    <div className={`hb${compact ? " hb-compact" : ""}${prices ? "" : " hb-noprice"}`}>
      <style>{CSS}</style>

      <header className="hb-top">
        <div style={{ minWidth: 0 }}>
          <div className="hb-eyebrow">{new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}</div>
          <h1 className="hb-h1">{greet}, BestInShow.</h1>
          <div className="hb-lede" title={`${STATS.total.toLocaleString()} rows, minus ${DUPES.extra.toLocaleString()} spare copies and ${TO_VERIFY.toLocaleString()} books in the UNKNOWN box to verify`}><b>{(STATS.total - OFF_COUNT).toLocaleString()}</b> confirmed comics, {STATS.keys.toLocaleString()} keys, one collection.</div>
          {/* Dec 14 (Robert): search moved up - right under the greeting */}
          <div className="hb-search hb-search-top">
            <input value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => e.key === "Enter" && go()} placeholder="Search 11,000+ comics: title, creator, character…" aria-label="Search comics" />
            <button className="hb-btn hb-primary" onClick={go}>Search</button>
          </div>
          <div className="hb-factoids">
            {facts.comic && (
              <button className="hb-factoid" onClick={() => setDrawer(facts.comic!.c)} title="Open this book">
                <span className="hb-factoid-eye">📖 Comic factoid</span>
                <span className="hb-factoid-t"><b>{facts.comic.c.Title} #{facts.comic.c.Issue}</b> ({facts.comic.c.Year}): {facts.comic.text}.</span>
              </button>
            )}
            <button className="hb-factoid" onClick={shuffleFacts} title="Shuffle both">
              <span className="hb-factoid-eye">📦 Collection factoid</span>
              <span className="hb-factoid-t">{facts.coll}</span>
            </button>
            {fx && (
              <button className="hb-factoid" onClick={() => setFreshI(i => i + 1)} title="Tap for another">
                <span className="hb-factoid-eye">{fx.kind === "today" ? "📅 On this day" : fx.kind === "nextweek" ? "🗓️ Coming next week" : "📜 Comics history"}</span>
                <span className="hb-factoid-t">{fx.icon} {fx.text}{fx.url && <> <a href={fx.url} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}>source ↗</a></>}</span>
              </button>
            )}
          </div>
        </div>
        <div className="hb-top-actions">
          {/* Dec 6: "Back to classic home" moved to the footer at the bottom of the page */}
          <div className="hb-layout" role="group" aria-label="Homepage version">
            <button className={!compact ? "on" : ""} onClick={() => pickLayout(false)} aria-pressed={!compact}>Cards</button>
            <button className={compact ? "on" : ""} onClick={() => pickLayout(true)} aria-pressed={compact}>Compact</button>
          </div>
          {!live && <><span className="hb-beta">BETA</span><button className="hb-btn hb-primary" onClick={makeLive}>Make live homepage</button></>}
        </div>
      </header>

      <HbFoldBar />
      <HbFold id="week" sub={week ? `${week.books.length + week.next.length} on your pull in the next 3 weeks` : undefined} title="Coming up · next 3 weeks" icon="📅" accent="#1f3a5f">
      {/* ── new this week, from the pull list — first carousel, right under the factoids ── */}
      <WeekRail week={week} />
      </HbFold>

      <HbFold id="hero" sub={hero ? `${hero.Title} #${String(hero.Issue).replace(/^#/, "")} · today's showcase key` : undefined} peek={hero ? [hero] : undefined} title="Showcase & arc of the day" icon="★" accent="#8c1d18">
      {/* ── HERO: showcase key + its arc ── */}
      {hero && (
        <section className="hb-hero">
          <article className="hb-card hb-key">
            <div className="hb-key-left">
            <div className="hb-key-cover" onClick={() => setDrawer(hero)} role="button" title="Full details">
              {heroSlab && slabView
                ? <img src={slabFileUrl(heroSlab.file)} alt={`${hero.Title} #${hero.Issue} CGC slab`} className="hb-key-img" />
                : heroCover && !imgFailed.has(heroCover)
                ? <img src={heroCover} alt={`${hero.Title} #${hero.Issue}`} className="hb-key-img"
                    onError={() => setImgFailed(s => new Set(s).add(heroCover))} />
                : <CoverImage comic={hero} width={320} height={490} objectFit="contain" titleLink={false} style={{ width: "100%", height: "auto", aspectRatio: "2 / 3", borderRadius: 14 }} />}
            </div>
            {heroSlab && (
              <div className="hb-viewtog">
                <button className={slabView ? "on" : ""} onClick={() => setSlabView(true)}>🏅 Slab</button>
                <button className={!slabView ? "on" : ""} onClick={() => setSlabView(false)}>Cover</button>
              </div>
            )}
            </div>
            <div className="hb-key-body">
              <div className="hb-chips">
                <span className={`hb-chip hb-chip-tier${heroIsSlab ? " slab" : ""}`}>{heroIsSlab ? `CGC ${heroSlab?.grade || slabGrade(hero) || ""}`.trim() : "KEY"}</span>
                {heroFirst && <span className="hb-chip hb-chip-first" title="First appearance">⚡ 1st appearance</span>}
                <span className="hb-chip" style={{ background: pc?.bg, color: pc?.text }}>{hero.Publisher || "—"}</span>
                <span className="hb-chip hb-chip-soft">{hero.Year}{hero.Volume && hero.Volume !== "1" ? ` · Vol ${hero.Volume}` : ""}</span>
                {yes(hero.Signed) && <span className="hb-chip hb-chip-sig">Signed{hero.Signed_By ? ` · ${hero.Signed_By}` : ""}</span>}
              </div>
              <h2 className="hb-key-title"><a onClick={() => openTitle(hero.Title)}>{hero.Title}</a> <span className="hb-key-iss">#{hero.Issue}</span></h2>
              {heroFirst && heroFirst !== hero.Key_Reason && <p className="hb-first-line">⚡ {heroFirst}</p>}
              {hero.Key_Reason && <p className="hb-key-why">{hero.Key_Reason}</p>}
              {/* Dec 21 (Robert): prices tucked away - closed on every load, open with a tap */}
              <details className="hb-price-box" open={prices} onToggle={e => setPrices((e.currentTarget as HTMLDetailsElement).open)}>
              <summary>{prices ? "💵 Hide prices" : "💵 Show prices"}</summary>
              <div className="hb-price">
                <div><div className="hb-price-n">{money(price)}</div><div className="hb-price-l">{ebay != null && ebay > 0 ? "eBay asking" : "Est. NM"}</div>
                  <Trend now={price} was={was(hero)} since={base?.date} /></div>
                {hero.Value_NM && <div><div className="hb-price-m">{hero.Value_NM.startsWith("$") ? hero.Value_NM : `$${hero.Value_NM}`}</div><div className="hb-price-l">Sheet NM</div></div>}
                {hero.Value_VF && <div><div className="hb-price-m">{hero.Value_VF.startsWith("$") ? hero.Value_VF : `$${hero.Value_VF}`}</div><div className="hb-price-l">VF</div></div>}
              </div>
              {/* Dec 21 (Robert): check the market right under the numbers */}
              <div className="hb-price-links">
                <a href={ebaySoldUrl(hero)} target="_blank" rel="noopener noreferrer" title={ebayQuery(hero)}>
                  <span className="hb-pl-i">✅</span><span><b>Sold on eBay</b><small>what it really went for</small></span><span className="hb-pl-go">↗</span></a>
                <a href={ebayLiveUrl(hero)} target="_blank" rel="noopener noreferrer" title={ebayQuery(hero)}>
                  <span className="hb-pl-i">🛒</span><span><b>For sale now</b><small>cheapest listings first</small></span><span className="hb-pl-go">↗</span></a>
              </div>
              </details>
              {heroIsSlab && (
                <div className="hb-grade">
                  <div className="hb-grade-n">{heroSlab?.grade || slabGrade(hero) || "—"}</div>
                  <div className="hb-grade-body">
                    <div className="hb-grade-hd">CGC{heroSlab?.label ? ` ${heroSlab.label}` : ""}{!heroSlab?.grade && !slabGrade(hero) ? " · grade not recorded" : ""}</div>
                    {!heroSlab?.label && <div className="hb-grade-muted">Label (Universal / Signature Series) not recorded</div>}
                    {heroSlab?.signed && <div>Signed by {heroSlab.signed}</div>}
                    {heroSlab?.pages && <div>{heroSlab.pages} pages</div>}
                    {heroSlab?.notes && <div>{heroSlab.notes}</div>}
                    {heroSlab?.cert
                      ? <div>Cert #{heroSlab.cert} · <a href={`https://www.cgccomics.com/certlookup/${heroSlab.cert}/`} target="_blank" rel="noopener noreferrer">verify ↗</a></div>
                      : <div className="hb-grade-muted">{heroSlab ? "Cert # not recorded" : "No slab photo yet — showing the cover"}</div>}
                  </div>
                </div>
              )}
              <dl className="hb-facts">
                {([["First appearance", hero.First_App], ["Writer", hero.Writer], ["Artist", hero.Artist], ["Cover", hero.Cover_Artist],
                   ["Condition", hero.Condition], ["CGC-worthy", hero.CGC_Worth], ["Story arc", arcOf(hero)?.name], ["Box", hero.Box]] as [string, string | undefined][])
                  .filter(([, v]) => v && String(v).trim()).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>
                    {k === "Writer" || k === "Artist" || k === "Cover" ? <CreditLinks names={v} publisher={hero.Publisher} /> : v}</dd></div>)}
              </dl>
              <div className="hb-key-actions">
                <button className="hb-btn hb-primary" onClick={() => setDrawer(hero)}>Full details</button>
                <button className="hb-btn hb-ghost" onClick={() => setIdx(i => (i + 1) % SHOW.length)}>Next ↻</button>
                <span className="hb-count">{(idx % SHOW.length) + 1} of {SHOW.length} · keys, ⚡ first appearances + slabs</span>
              </div>
            </div>
          </article>

          <aside className="hb-card hb-arc">
            <div className="hb-eyebrow"><a className="hb-h-link" onClick={() => navTo("arcs")} title="Open the Arcs page">{arc?.own ? "From the same story" : "Arc of the day"} →</a></div>
            {arc ? (
              <>
                <h3 className="hb-arc-name"><a onClick={() => openArc(arc.title, arc.name, arc.vol)}>{arc.name}</a><CbrBadge books={arc.books} /></h3>
                <div className="hb-arc-sub hb-arc-subrow">
                  <span>{arc.title}{arc.vol !== "1" ? ` · Vol ${arc.vol}` : ""}</span>
                  <button className="hb-btn hb-ghost hb-arc-next" onClick={() => setArcStep(n => n + 1)} title="Load another complete arc">Next arc ↻</button>
                </div>
                <ArcInfo arc={arc} />
                <FitStack n={arc.books.length}>
                  {arc.books.map((b, i) => (
                    <div key={`${b.Issue}-${i}`} className={`hb-stack-item${b === hero ? " is-hero" : ""}`} style={{ animationDelay: `${i * 0.06}s` }} onClick={() => setDrawer(b)} title={`${b.Title} #${b.Issue}`}>
                      <CoverImage objectFit="contain" comic={b} width={120} height={180} titleLink={false} style={{ background: "transparent", borderRadius: 10, width: "100%", height: "auto", aspectRatio: "2 / 3" }} />
                      <span className="hb-stack-cap">{arcOf(b)?.part ? <>Part {arcOf(b)?.part} <em>#{String(b.Issue).replace(/^#/, "")}</em></> : `#${b.Issue}`}</span>
                    </div>
                  ))}
                </FitStack>
              </>
            ) : <div className="hb-arc-sub">No story arcs on file yet.</div>}
          </aside>
        </section>
      )}
      </HbFold>

      {/* ── "Now fixed for good!" banner (Dec 13, Robert) - books your Fandom links fixed, locked for good ── */}
      {(() => {
        const fixed = Object.entries(ovrLog).map(([e, v]) => ({ v, c: ALL_ENTRY.get(e) }))   // Dec 28: every book (was home-safe only: 1,103 vs the page's 1,385)
          .filter(x => x.c) as { v: OverrideLog[string]; c: Comic }[];
        const ident = fixed.filter(x => x.v.changes.some(([f]) => kindOf(f) === "identity")).length;
        const fields = fixed.reduce((n, x) => n + x.v.changes.length, 0);
        const faces = fixed.filter(x => onHome(x.c)).slice(0, 5);
        if (ffgHidden && fixed.length < (parseInt(ffgHidden, 10) || 0) + 100) return null;   // Dec 17: closed until 100 more are fixed
        const closeFfg = (e: React.MouseEvent) => { e.stopPropagation(); const v = String(fixed.length); setFfgHidden(v); try { localStorage.setItem("brbHomeFfgClosed_v1", v); } catch { /* private mode */ } };
        return (
          <section className="hb-ffg" role="link" tabIndex={0} onClick={() => navTo("fixedforgood")} onKeyDown={e => { if (e.key === "Enter") navTo("fixedforgood"); }}>
            <button className="hb-ffg-x" onClick={closeFfg} aria-label="Close this banner" title="Close - it comes back after 100 more books are fixed">×</button>
            <div className="hb-ffg-confetti" aria-hidden="true">{Array.from({ length: 16 }, (_, k) => <i key={k} style={{ ["--k" as string]: k }} />)}</div>
            <div className="hb-ffg-text">
              <div className="hb-ffg-eye">🎉 Fandom links · overrides</div>
              <h2>{fixed.length ? <>{fixed.length.toLocaleString()} books <em>fixed for good!</em></> : <>Fixed for good - <em>coming right up</em></>}</h2>
              <p>{fixed.length
                ? `Straight from each book's own Fandom page: ${ident.toLocaleString()} now the right book, ${fields.toLocaleString()} fields corrected. Locked - they never come back to Data Fix.`
                : "Every book a Fandom link fixes lands here - right title, year, creators and cover, locked so it never comes back to Data Fix."}</p>
              <span className="hb-ffg-go">See the celebration →</span>
            </div>
            {faces.length > 0 && <div className="hb-ffg-stack" aria-hidden="true">{faces.map((x, i) => (
              <div key={i} style={{ ["--i" as string]: i }}><CoverImage objectFit="contain" comic={x.c} titleLink={false} width={90} height={135} style={{ background: "transparent", borderRadius: 8 }} /></div>))}</div>}
          </section>
        );
      })()}

      <HbFold id="picks" sub="12 random keys · spin for a jackpot" peek={picks} title="Today's picks" icon="🔀" accent="#5b3a6b">
      {/* ── today's picks: endless cover carousel (pauses on hover) ── */}
      <section className="hb-section">
        <div className="hb-sec-head">
          <h3 className={`hb-picks-h${reel ? " spinning" : ""}`}>
            {reel ? <span className="hb-reel">🎰 {reel}</span>
              : theme ? <><span key={jackpot} className="hb-jackpot">🎰 JACKPOT</span> {theme.emoji} {theme.title}</>
              : "🔀 Today's picks"}
            {!reel && <span className="hb-sec-note">{theme ? theme.blurb : `12 random keys · spin for a jackpot theme (${PICK_RULE_COUNT} kinds)`}</span>}
          </h3>
          <span className="hb-mv-actions">
            <button className="hb-btn hb-ghost hb-roll" onClick={() => !reel && spin()} disabled={!!reel} title="Spin - sometimes a themed jackpot">🎰 Spin</button>
            <PauseBtn paused={picksPaused} onToggle={togglePicks} />
            <a onClick={() => navTo("showcase")}>Open Showcase →</a>
          </span>
        </div>
        {theme && !reel && <div key={jackpot} className="hb-confetti" aria-hidden="true">{Array.from({ length: 18 }, (_, k) => <i key={k} style={{ ["--k" as string]: k }} />)}</div>}
        <div className={`hb-marquee hb-rev${picksPaused ? " paused" : ""}${theme && !reel ? " hb-jackpot-glow" : ""}`}>
          <div className="hb-marquee-track">
            {[...picks, ...picks].map((c, i) => (
              <button key={`${theme?.title ?? "keys"}|${bookId(c)}|${i}`} className="hb-pick" onClick={() => setDrawer(c)} aria-hidden={i >= picks.length} tabIndex={i >= picks.length ? -1 : 0}>
                <CoverImage objectFit="contain" comic={c} titleLink={false} width={150} height={225} style={{ background: "transparent", borderRadius: 12 }}
                  onMissing={() => markDead(c)} />
                <span className="hb-pick-t">{c.Title}</span>
                <span className="hb-pick-s">#{String(c.Issue).replace(/^#/, "")} · {/^\d+$/.test(String(c.Box)) ? `Box ${c.Box}` : String(c.Box).split(" ")[0]}</span>
              </button>
            ))}
          </div>
        </div>
      </section>
      </HbFold>

      <HbFold id="stats" sub={`${STATS.total.toLocaleString()} comics · ${STATS.keys.toLocaleString()} keys · ${money(STATS.value)}`} title="The numbers" icon="📊" accent="#44546a">
      {/* ── numbers ── */}
      <section className="hb-stats">
        <Stat to="everything" n={STATS.total - OFF_COUNT} label="Confirmed comics" accent="var(--red, #c8102e)" sub={`of ${STATS.total.toLocaleString()} · −${DUPES.extra.toLocaleString()} spares · −${TO_VERIFY.toLocaleString()} to verify`} />
        <Stat to="keycatalog" n={STATS.keys} label="Key issues" aside={`${(STATS.keys - KEY_SPARES).toLocaleString()}` + " w/d"} sub={`${((100 * STATS.keys) / STATS.total).toFixed(1)}% of the collection`} accent="#b45309" />
        <Stat to="signings" n={STATS.signed} label="Signed" accent="#7c3aed" />
        <Stat to="boxvisual" n={STATS.boxes} label="Boxes" accent="#2563eb" />
        <Stat to="everything" params={{ dupes: "true" }} n={DUPES.extra} label="Duplicates" sub={`spare copies of ${DUPES.books} books`} accent="#0891b2" />
        <Stat to="slabbed" n={STATS.slabbed} label="Slabbed" sub={`${STATS.graded} CGC-graded${STATS.atCgc ? ` · ${STATS.atCgc} at CGC now` : ""}`} accent="#d4a017" />
        <Stat to="sellerdash" n={STATS.value} money label="Collection value" sub={`${STATS.priced.toLocaleString()} books priced`} accent="#15803d"
          extra={valueWas > 0 ? <Trend now={STATS.value} was={valueWas} since={base?.date} /> : null} />
        {/* titles, one-shots, annuals (Dec 13) - on the same row as the other numbers (Dec 14, Robert) */}
        <Stat to="title" n={TITLE_SPLIT.counted.length} label="Titles" sub="runs and series" accent="#7c3aed" />
        <Stat to="title" n={TITLE_SPLIT.oneShots.length} label="One-shots" sub="& specials, lone #1s" accent="#0891b2" />
        <Stat to="title" n={TITLE_SPLIT.annuals.length} label="Annuals" sub="in their title" accent="#b45309" />
      </section>
      </HbFold>

      <HbFold id="mvps" sub={MVP_POOL[0] ? `top book ${money(priceOf(MVP_POOL[0]))} · ${MVP_POOL[0].Title} #${MVP_POOL[0].Issue}` : undefined} peek={mvBooks} title="MVPs" icon="🏆" accent="#a67c1f">
      {/* ── flagship strip ── */}
      <section className="hb-section">
        <div className="hb-sec-head">
          <h3><span className="hb-mvp-ico" aria-hidden="true">🏆</span> MVPs <span className="hb-sec-note">{mvShuffled ? <>12 from your top {MVP_POOL.length} by value<span className="hb-pricey"> · {money(priceOf(MVP_POOL[MVP_POOL.length - 1]))}+</span></> : "your top 12"}</span></h3>
          <span className="hb-mv-actions">
            <button className="hb-btn hb-ghost hb-mv-btn" onClick={shuffleMv} title={`Deal a fresh 12 from your top ${MVP_POOL.length} most valuable books`}>🔀 Shuffle</button>
            {mvShuffled && <button className="hb-btn hb-ghost hb-mv-btn" onClick={() => setMvShuffled(null)}>Top 12</button>}
            <PauseBtn paused={mvPaused} onToggle={toggleMv} />
            <a onClick={() => navTo("keycatalog")}>All keys →</a>
            <a onClick={() => navTo("toslab")} title="Grade a book and add its slab photo">🛡 To slab →</a>
          </span>
        </div>
        {/* Dec 7: a carousel like the others (it was a static strip) */}
        <div className={`hb-marquee${mvPaused ? " paused" : ""}`} key={mvBooks.map(c => c.Title + c.Issue).join("|").slice(0, 80)}>
          <div className="hb-marquee-track hb-mvp-track">
            {(() => { const l = mvBooks.filter(onHome); return [...l, ...l]; })().map((c, i, all) => (
              <button key={`${bookId(c)}|${i}`} className="hb-strip-item hb-cover150" onClick={() => setDrawer(c)}
                aria-hidden={i >= all.length / 2} tabIndex={i >= all.length / 2 ? -1 : 0}>
                <CoverImage objectFit="contain" comic={c} titleLink={false} width={150} height={225} style={{ background: "transparent", borderRadius: 12 }} onMissing={() => markDead(c)} />
                <span className="hb-strip-v hb-pricey">{money(priceOf(c))} <Trend now={priceOf(c)} was={was(c)} since={base?.date} compact /></span>
                <span className="hb-strip-v hb-tier" title="Value tier - open 💵 Prices on the hero for the dollars">{tier(priceOf(c))}</span>
                <span className="hb-strip-t">{c.Title} #{c.Issue}</span>
              </button>
            ))}
          </div>
        </div>
      </section>
      </HbFold>

      <HbFold id="moves" sub="Data Fix · Pull List · Unknown → Box · Cover Review · Box Hunt" title="Quick moves" icon="➜" accent="#2f5d50">
      {/* ── quick moves (Dec 14, Robert: under the MVPs, for spacing) ── */}
      <section className="hb-moves">
        {[["datafix", "Data Fix", "Clear today's problems", "#c8102e"], ["pulllist", "Pull List", "This month + next month", "#7c3aed"],
          ["unknownboxes", "Unknown → Box", `${TO_VERIFY.toLocaleString()} books to re-home`, "#2563eb"]   /* Dec 28: was a hand-typed 509 */, ["coverreview", "Cover Review", "Spot the wrong covers", "#b45309"],
          ["hunting", "Box Hunt", "Find any book fast", "#15803d"]].map(([tab, t, s, col]) => (
          <button key={tab} className="hb-card hb-move" onClick={() => navTo(tab)} style={{ ["--accent" as string]: col }}>
            <span className="hb-move-t">{t}</span><span className="hb-move-s">{s}</span><span className="hb-move-go">→</span>
          </button>
        ))}
      </section>
      </HbFold>

      {/* ── what changed since you last looked (Dec 21, Robert: in the middle, not on top) ── */}
      <DeployBanner />

      <HbFold id="firsts" sub={`${FIRST_POOL.length.toLocaleString()} debuts in your boxes`} peek={FIRST_TOP} title="First appearances" icon="⚡" accent="#1f6f78">
      {/* ── First appearances (Dec 13, Robert): its own home row - debuts, most valuable first ── */}
      {FIRST_POOL.length > 0 && (
        <section className="hb-section">
          <div className="hb-sec-head">
            <h3><span aria-hidden="true">⚡</span> First appearances <span className="hb-sec-note">{FIRST_POOL.length.toLocaleString()} debuts in your boxes · most valuable first</span></h3>
            <span className="hb-mv-actions"><PauseBtn paused={firstPaused} onToggle={toggleFirst} /><a onClick={() => navTo("keycatalog")}>All keys →</a></span>
          </div>
          {/* Dec 14 (Robert): every carousel runs the opposite way to the one above it */}
          <div className={`hb-marquee hb-rev${firstPaused ? " paused" : ""}`}>
            <div className="hb-marquee-track hb-mvp-track">
              {(() => { const l = FIRST_TOP.filter(onHome).slice(0, 16); return [...l, ...l]; })().map((c, i, all) => (
                <button key={`first|${bookId(c)}|${i}`} className="hb-strip-item hb-cover150" onClick={() => setDrawer(c)}
                  aria-hidden={i >= all.length / 2} tabIndex={i >= all.length / 2 ? -1 : 0} title={firstAppOf(c)}>
                  <CoverImage objectFit="contain" comic={c} titleLink={false} width={150} height={225} style={{ background: "transparent", borderRadius: 12 }} onMissing={() => markDead(c)} />
                  <span className={`hb-strip-v${priceOf(c) ? " hb-pricey" : ""}`}>{priceOf(c) ? money(priceOf(c)) : "⚡"}</span>
                  <span className="hb-strip-t">{c.Title} #{c.Issue}</span>
                  <span className="hb-first-who">{firstAppOf(c).replace(/^(1st|first)(\s+full)?\s+(appearance\s+(of\s+)?)?/i, "1st ")}</span>
                </button>
              ))}
            </div>
          </div>
        </section>
      )}
      </HbFold>

      <HbFold id="signed" sub={`${SIGNED_BOOKS} of ${STATS.signed} signed books on show · ${SIGNERS.length} signers${STATS.signed > SIGNED_BOOKS ? ` · ${STATS.signed - SIGNED_BOOKS} held for a ⚠ / verify flag` : ""}`} peek={SIGNERS[0]?.books} title="Signed by" icon="✍️" accent="#7a2e4d">
      {/* ── Signed by (Dec 9) ── */}
      {SIGNERS.length > 0 && (() => {
        const sg = SIGNERS[sigIdx % SIGNERS.length];
        return (
          <section className="hb-card hb-pad hb-sig">
            <div className="hb-sec-head">
              <h3><span aria-hidden="true">✍️</span> Signed by <span className="hb-sec-note">{SIGNED_BOOKS} signed books · {SIGNERS.length} signers</span></h3>
              <span className="hb-mv-actions">
                <button className="hb-btn hb-ghost hb-mv-btn" onClick={() => setSigIdx(i => (i + 1) % SIGNERS.length)}>Next signer ↻</button>
                <a onClick={() => navTo("signings")}>All signings →</a>
              </span>
            </div>
            <div className="hb-sig-who">
              <span className="hb-sig-name"><CreditLinks names={sg.name} publisher={sg.pub} /></span>
              <span className="hb-sig-meta">{sg.books.length} signed book{sg.books.length === 1 ? "" : "s"}<span className="hb-pricey"> · {money(sg.value)}</span></span>
            </div>
            <div className="hb-strip">
              {sg.books.slice(0, 10).map((c, i) => {
                // Dec 14 (Robert): a slabbed signed book says so and shows its slab photo (the raw cover is one tap away)
                const sp = slabPhoto({ Title: c.Title, Issue: String(c.Issue), Year: c.Year, Box: c.Box });
                const slabbed = !!sp || isSlab(c);
                const grade = sp?.grade || slabGrade(c) || "";
                return (
                  <button key={`${bookId(c)}|${i}`} className={`hb-strip-item${slabbed ? " hb-slabbed" : ""}${sp ? " hb-slab-pair" : ""}`} onClick={() => setDrawer(c)}
                    title={slabbed ? `CGC${grade ? " " + grade : ""}${sp?.label ? " · " + sp.label : ""} - slabbed` : undefined}>
                    {/* Dec 17 (Robert): a slabbed book shows its cover AND its slab photo, side by side */}
                    {sp ? <span className="hb-slab-two">
                        <CoverImage objectFit="contain" comic={c} titleLink={false} width={130} height={195} style={{ background: "transparent", borderRadius: 10 }} />
                        <img src={slabFileUrl(sp.file)} alt={`${c.Title} #${c.Issue} CGC slab`} loading="lazy" className="hb-slab-img" />
                      </span>
                      : <CoverImage objectFit="contain" comic={c} titleLink={false} width={130} height={195} style={{ background: "transparent", borderRadius: 10 }} />}
                    {slabbed && <span className="hb-slab-tag">🛡️ CGC{grade ? ` ${grade}` : ""}{sp?.label ? ` · ${sp.label}` : ""}</span>}
                    <span className="hb-strip-v hb-pricey">{money(priceOf(c))}</span>
                    <span className="hb-strip-t">{c.Title} #{c.Issue}</span>
                    {slabbed && <span className="hb-slab-note">Slabbed{sp ? "" : " - no slab photo yet"}</span>}
                  </button>
                );
              })}
            </div>
            <div className="hb-sig-chips">
              {SIGNERS.slice(0, 14).map((x, i) => (
                <button key={x.name} className={`hb-sig-chip${i === sigIdx % SIGNERS.length ? " on" : ""}`} onClick={() => setSigIdx(i)}>
                  {x.name} <b>{x.books.length}</b></button>
              ))}
            </div>
          </section>
        );
      })()}
      </HbFold>

      <HbFold id="health" sub={FILL.slice(0, 4).map(f => `${f.label} ${f.pct}%`).join(" · ")} title="Data & publishers" icon="📈" accent="#1f3a5f">
      {/* ── completeness + publishers ── */}
      <section className="hb-two">
        <div className="hb-card hb-pad">
          <div className="hb-sec-head"><h3>Data completeness</h3><a onClick={() => navTo("datafix")}>Fix →</a></div>
          <div className="hb-rings">{FILL.map(f => <Ring key={f.label} pct={f.pct} label={f.label} />)}</div>
          <div className="hb-ovr" title="Books whose data now comes from the Fandom link you pasted - off Data Fix for good">
            🔒 <b>{ovrN == null ? "…" : ovrN.toLocaleString()}</b> overrides · Fandom links that own a book's data</div>
        </div>
        <div className="hb-card hb-pad">
          <div className="hb-sec-head"><h3>Publishers</h3><a onClick={() => navTo("stats")}>Stats →</a></div>
          {PUBS.map(([p, n]) => (
            <div key={p} className="hb-bar">
              <span className="hb-bar-l">{p}</span>
              <span className="hb-bar-t"><span className="hb-bar-f" style={{ width: `${(100 * n) / STATS.total}%`, background: pubColors(p).bg }} /></span>
              <span className="hb-bar-n">{n.toLocaleString()}</span>
            </div>
          ))}
        </div>
      </section>
      </HbFold>

      <HbFold id="creators" sub={CREATORS.Writers[0] ? `#1 writer ${CREATORS.Writers[0][0]} · #1 artist ${CREATORS.Artists[0]?.[0] ?? ""}` : undefined} title="Top creators" icon="🎨" accent="#2f5d50">
      {/* ── creators ── */}
      <section className="hb-three">
        {Object.entries(CREATORS).map(([h, list]) => (
          <div key={h} className="hb-card hb-pad">
            <div className="hb-sec-head"><h3>Top {h.toLowerCase()}</h3><a onClick={() => navTo("creators")}>All →</a></div>
            <ol className="hb-list">{list.map(([n, k], i) => <li key={n}><span className="hb-rank">{i + 1}</span><span className="hb-name"><CreditLinks names={n} publisher={TOP_PUB[n]} /></span><span className="hb-num">{k}</span></li>)}</ol>
          </div>
        ))}
      </section>
      </HbFold>

      <HbFold id="recent" sub="your newest arrivals" peek={RECENT.filter(onHome).slice(0, 5)} title="Recently added" icon="🆕" accent="#1f6f78">
      {/* ── recent + boxes ── */}
      {RECENT.filter(onHome).length > 0 && <section className="hb-section">
        <div className="hb-sec-head"><h3>Recently added</h3><a onClick={() => navTo("recent")}>All →</a></div>
        <div className="hb-strip">
          {RECENT.filter(onHome).slice(0, 12).map((c, i) => (
            <button key={`${bookId(c)}|${i}`} className="hb-strip-item hb-cover150" onClick={() => setDrawer(c)}>
              <CoverImage objectFit="contain" comic={c} titleLink={false} width={150} height={225} style={{ background: "transparent", borderRadius: 12 }} onMissing={() => markDead(c)} />
              <span className="hb-strip-t">{c.Title} #{c.Issue}</span>
            </button>
          ))}
        </div>
      </section>}
      </HbFold>

      <HbFold id="boxes" sub={BOXFILL[0] ? `fullest: Box ${BOXFILL[0].b} · ${BOXFILL[0].k}/${BOXFILL[0].cap}` : undefined} title="Fullest boxes" icon="📦" accent="#44546a">
            <section className="hb-card hb-pad">
        <div className="hb-sec-head"><h3>Fullest boxes</h3><a onClick={() => navTo("boxvisual")}>Box view →</a></div>
        <div className="hb-boxes">
          {BOXFILL.map(x => {
            const p = Math.min(130, (100 * x.k) / x.cap);
            return (
              <div key={x.b} className="hb-box" onClick={() => navTo("boxvisual", { box: x.b })}>
                <div className="hb-box-fill" style={{ height: `${Math.min(100, p)}%`, background: x.k > x.cap ? "#dc2626" : p > 90 ? "#d97706" : "#2563eb" }} />
                <div className="hb-box-n">{x.b}</div>
                <div className="hb-box-k">{x.k}/{x.cap}</div>
                <div className="hb-box-loc" title={x.where}>{x.code || x.where || "no location"}</div>
              </div>
            );
          })}
        </div>
      </section>
      </HbFold>

            <footer className="hb-foot">
        Anything missing from the classic home (update banner, schedule, platform split) is one tap away: <a onClick={() => navTo("summary")}>{live ? "" : "Classic home →"}</a>
        {live && <a onClick={backToClassic}>Back to classic home →</a>}
      </footer>

      {drawer && <ComicDrawer comic={drawer as never} onClose={() => setDrawer(null)} />}
    </div>
  );
}

const CSS = `
.hb{max-width:calc(1160px + var(--wide, 0px));margin:0 auto;padding:28px 16px 90px;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Display","Segoe UI",Roboto,sans-serif;color:#1d1d1f}
.hb a{cursor:pointer;color:#0066cc;text-decoration:none}.hb a:hover{text-decoration:underline}
.hb-card{background:#fff;border-radius:20px;box-shadow:0 1px 2px rgba(0,0,0,.04),0 8px 28px rgba(0,0,0,.06);border:1px solid rgba(0,0,0,.05)}
.hb-pad{padding:20px}
.hb-top{display:flex;justify-content:space-between;align-items:flex-end;gap:16px;flex-wrap:wrap;margin-bottom:22px}
.hb-eyebrow{font-size:.78rem;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:#86868b}
.hb-h1{font-size:clamp(1.9rem,4.4vw,2.9rem);font-weight:700;letter-spacing:-.02em;margin:4px 0 2px;line-height:1.05}
.hb-lede{color:#6e6e73;font-size:1.05rem}
.hb-factoids{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr));gap:10px;margin-top:14px;max-width:1180px}
.hb-factoid{all:unset;cursor:pointer;box-sizing:border-box;display:flex;flex-direction:column;gap:4px;padding:12px 14px;border-radius:16px;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.04),0 6px 20px rgba(0,0,0,.06);min-width:0;transition:transform .15s}
.hb-factoid:hover{transform:translateY(-2px)}
.hb-factoid-eye{font-size:.68rem;font-weight:800;letter-spacing:1.5px;text-transform:uppercase;color:#a1a1aa}
.hb-factoid-t{font-size:.92rem;line-height:1.45;color:#1d1d1f;overflow-wrap:anywhere}
.hb-top-actions{display:flex;gap:8px;align-items:center}
.hb-beta{font-size:.7rem;font-weight:800;letter-spacing:.1em;color:#7c3aed;background:#f3e8ff;border-radius:999px;padding:4px 10px}
.hb-btn{border:none;border-radius:999px;padding:9px 18px;font:inherit;font-weight:600;font-size:.9rem;cursor:pointer;transition:transform .15s ease,box-shadow .15s ease,background .15s}
.hb-btn:active{transform:scale(.97)}
.hb-primary{background:#1d1d1f;color:#fff}.hb-primary:hover{background:#000;box-shadow:0 6px 16px rgba(0,0,0,.18)}
a.hb-btn{text-decoration:none;display:inline-block}
.hb-ghost{background:rgba(0,0,0,.05);color:#1d1d1f}.hb-ghost:hover{background:rgba(0,0,0,.09)}
.hb-hero{display:grid;grid-template-columns:minmax(0,1.55fr) minmax(0,1fr);gap:18px;margin-bottom:22px;align-items:stretch}
.hb-key{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:22px;padding:22px;overflow:hidden;position:relative;background:linear-gradient(160deg,#fff 0%,#fffaf0 100%)}
.hb-key-cover{position:relative;cursor:zoom-in;animation:hb-rise .6s cubic-bezier(.2,.8,.2,1) both}
.hb-key-img{width:100%;height:auto;display:block;border-radius:14px;box-shadow:0 18px 40px rgba(0,0,0,.28);transition:transform .35s cubic-bezier(.2,.8,.2,1)}
.hb-key-cover:hover .hb-key-img{transform:translateY(-4px) rotate(-.6deg)}
.hb-ribbon{position:absolute;top:12px;left:-6px;background:linear-gradient(135deg,#f5c542,#d4a017);color:#3b2a00;font-weight:800;font-size:.72rem;letter-spacing:.12em;padding:5px 12px;border-radius:0 6px 6px 0;box-shadow:0 4px 10px rgba(180,130,0,.35)}
.hb-key-body{min-width:0;display:flex;flex-direction:column;gap:12px;animation:hb-fade .7s .1s ease both}
.hb-key-left{min-width:0}   /* Dec 8: cover + Slab/Cover toggle share the left column (the toggle was its own grid cell) */
.hb-chips{display:flex;gap:6px;flex-wrap:wrap}
.hb-chip{font-size:.72rem;font-weight:700;letter-spacing:.04em;padding:4px 10px;border-radius:999px}
.hb-chip-soft{background:#f2f2f7;color:#3a3a3c}.hb-chip-sig{background:#f3e8ff;color:#6d28d9}
.hb-key-title{font-size:clamp(1.5rem,2.6vw,2.1rem);font-weight:700;letter-spacing:-.02em;line-height:1.1;margin:0;overflow-wrap:anywhere}
.hb-key-title a{color:inherit}.hb-key-iss{color:#c8102e}
.hb-key-why{margin:0;font-size:1rem;line-height:1.45;color:#3a3a3c;border-left:3px solid #f5c542;padding-left:12px}
.hb-trend{display:inline-block;font-size:.74rem;font-weight:700;border-radius:999px;padding:2px 8px;margin-top:5px;white-space:nowrap;letter-spacing:0}
.hb-stats .hb-trend{white-space:normal;border-radius:10px}
.hb-trend.up{background:#e8f7ee;color:#15803d}.hb-trend.down{background:#fdecec;color:#c8102e}.hb-trend.flat,.hb-trend.new{background:#f2f2f4;color:#6e6e73}
.hb-strip-v .hb-trend{margin-top:0;font-size:.66rem;padding:1px 6px}
.hb-h-link{color:inherit;text-decoration:none;cursor:pointer}.hb-h-link:hover{text-decoration:underline;text-underline-offset:3px}
.hb-picks-h{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 10px;min-height:1.6em}
.hb-reel{font-weight:800;filter:blur(.4px);animation:hbReel .06s linear infinite}
@keyframes hbReel{0%{transform:translateY(-3px)}100%{transform:translateY(3px)}}
.hb-jackpot{display:inline-block;padding:2px 10px;border-radius:999px;font-size:.72rem;font-weight:900;letter-spacing:.12em;color:#3b2a00;background:linear-gradient(135deg,#ffe066,#f5c518 45%,#fff3b0 55%,#d4a017);background-size:200% 100%;box-shadow:0 0 0 2px rgba(245,197,24,.35),0 0 18px rgba(245,197,24,.55);animation:hbJack 1.2s ease-out 1,hbShine 2.4s linear infinite}
@keyframes hbJack{0%{transform:scale(.4) rotate(-8deg);opacity:0}55%{transform:scale(1.25) rotate(3deg);opacity:1}100%{transform:none}}
@keyframes hbShine{0%{background-position:0 0}100%{background-position:200% 0}}
.hb-jackpot-glow{border-radius:16px;box-shadow:inset 0 0 0 2px rgba(245,197,24,.45),0 0 26px rgba(245,197,24,.25)}
.hb-confetti{position:relative;height:0;pointer-events:none;z-index:2}
.hb-confetti i{position:absolute;left:calc(6% + var(--k) * 5%);top:-6px;width:7px;height:11px;border-radius:2px;opacity:0;background:hsl(calc(var(--k) * 37deg),90%,58%);animation:hbConf 1.4s cubic-bezier(.2,.7,.4,1) calc(var(--k) * 25ms) 1 forwards}
@keyframes hbConf{0%{opacity:1;transform:translateY(0) rotate(0)}100%{opacity:0;transform:translateY(120px) rotate(calc(var(--k) * 47deg))}}
@media (prefers-reduced-motion:reduce){.hb-jackpot,.hb-reel{animation:none}.hb-confetti{display:none}}
.hb-chip-first{background:linear-gradient(135deg,#7c3aed,#ec4899);color:#fff;box-shadow:0 0 0 0 rgba(236,72,153,.5);animation:hbFirst 2.4s ease-out infinite}
@keyframes hbFirst{0%{box-shadow:0 0 0 0 rgba(236,72,153,.45)}70%{box-shadow:0 0 0 9px rgba(236,72,153,0)}100%{box-shadow:0 0 0 0 rgba(236,72,153,0)}}
@media (prefers-reduced-motion:reduce){.hb-chip-first{animation:none}}
.hb-first-line{margin:6px 0 2px;font-weight:700;color:#7c3aed;overflow-wrap:anywhere}
.hb-chip-tier{background:linear-gradient(135deg,#f5c542,#d4a017);color:#3b2a00}.hb-chip-tier.slab{background:linear-gradient(135deg,#1e3a8a,#2563eb);color:#fff}
.hb-ribbon.slab{background:linear-gradient(135deg,#1e3a8a,#2563eb);color:#fff;box-shadow:0 4px 10px rgba(37,99,235,.35)}
.hb-viewtog{display:flex;width:max-content;margin:12px auto 0;background:rgba(255,255,255,.92);border-radius:999px;padding:3px;box-shadow:0 4px 12px rgba(0,0,0,.15)}
.hb-viewtog button{border:none;background:none;border-radius:999px;padding:5px 12px;font:inherit;font-size:.78rem;font-weight:600;cursor:pointer;color:#3a3a3c}
.hb-viewtog button.on{background:#1d1d1f;color:#fff}
.hb-grade{display:flex;gap:14px;align-items:center;background:linear-gradient(135deg,#eff4ff,#e0e9ff);border:1px solid #c7d6fb;border-radius:14px;padding:12px 14px;font-size:.86rem;color:#1e293b;min-width:0}
.hb-grade-n{font-size:2.1rem;font-weight:800;color:#1e3a8a;letter-spacing:-.02em;line-height:1;flex-shrink:0}
.hb-grade-body{min-width:0;display:flex;flex-direction:column;gap:2px;overflow-wrap:anywhere}
.hb-grade-hd{font-weight:700;color:#1e3a8a}.hb-grade-muted{color:#64748b;font-size:.8rem}
.hb-price{display:flex;gap:22px;flex-wrap:wrap;align-items:flex-end}
.hb-price-links{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,170px),1fr));gap:8px;margin-top:12px}
.hb-price-links a{display:flex;align-items:center;gap:10px;padding:9px 12px;border-radius:12px;border:1px solid rgba(0,0,0,.08);background:#fff;color:inherit;text-decoration:none;min-width:0}
.hb-price-links a:hover{border-color:#15803d;box-shadow:0 2px 10px rgba(21,128,61,.12)}
.hb-price-links b{display:block;font-size:.86rem}
.hb-price-links small{display:block;font-size:.72rem;color:#86868b}
.hb-pl-i{font-size:1.1rem}
.hb-pl-go{margin-left:auto;color:#86868b}
.hb-noprice .hb-pricey{display:none!important}
.hb-tier{display:none!important}
.hb-noprice .hb-tier{display:inline-block!important;color:#15803d;font-weight:800;letter-spacing:.04em}
.hb-price-box{margin:10px 0 4px}
.hb-price-box>summary{cursor:pointer;font-size:.82rem;font-weight:700;color:#6e6e73;list-style:none;display:inline-flex;align-items:center;gap:6px;padding:5px 12px;border-radius:999px;border:1px solid rgba(0,0,0,.1)}
.hb-price-box>summary::-webkit-details-marker{display:none}
.hb-price-box>summary::after{content:"▸";font-size:.75rem}
.hb-price-box[open]>summary::after{content:"▾"}
.hb-price-box[open]>summary{margin-bottom:8px}
.hb-price-n{font-size:2rem;font-weight:800;letter-spacing:-.02em;color:#15803d;line-height:1}
.hb-price-m{font-size:1.1rem;font-weight:700;color:#3a3a3c}
.hb-price-l{font-size:.72rem;color:#86868b;text-transform:uppercase;letter-spacing:.06em;margin-top:3px}
.hb-facts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 16px;margin:0}
.hb-facts dt{font-size:.7rem;color:#86868b;text-transform:uppercase;letter-spacing:.06em}
.hb-facts dd{margin:2px 0 0;font-size:.9rem;font-weight:500;overflow-wrap:anywhere}
.hb-key-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:auto}
.hb-count{font-size:.78rem;color:#86868b}
.hb-arc{padding:20px;min-width:0;display:flex;flex-direction:column}
.hb-stack-fit{flex:1 1 0;min-height:0;position:relative}
@media (min-width:901px){.hb-stack-fit{min-height:220px}.hb-stack-fit > .hb-stack{position:absolute;inset:0}}
/* Dec 21 (Robert, phone): flex-basis 0 collapsed the arc's cover row to 0 px when the hero stacks, so the covers spilled
   out over the sections below - on a phone the row takes its own height */
@media (max-width:900px){.hb-stack-fit{flex:none}}
/* Dec 14: covers are sized to fill the card (FitStack) instead of sinking to the bottom */
.hb-stat-link{cursor:pointer}.hb-stat-link:hover .hb-stat-l{text-decoration:underline}
.hb-cover150,.hb-strip-item.hb-cover150{width:150px}   /* Dec 13: .hb-strip-item (130px, later in this sheet) was winning - 150px covers overflowed their 130px slot, so MVPs sat tighter than Today's picks */
.hb-mvp-track{animation-duration:60s}
.hb-week-closed{display:flex;align-items:center;gap:10px;width:100%;margin-bottom:18px;padding:10px 16px;border-radius:14px;border:1px dashed #c7c7cc;background:#fff;font:inherit;font-size:.88rem;color:#3a3a3c;cursor:pointer;text-align:left}
.hb-week-closed b{margin-left:auto;color:#0066cc}
.hb-week-x{padding:4px 10px}
.hb-arc-name{font-size:1.35rem;font-weight:700;letter-spacing:-.01em;margin:6px 0 2px}.hb-arc-name a{color:inherit}
.hb-arc-sub{font-size:.85rem;color:#6e6e73;margin-bottom:14px}
.hb-arc-subrow{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.hb-arc-next{padding:6px 12px!important;font-size:.8rem!important}
.hb-stack{display:grid;grid-template-columns:repeat(auto-fill,minmax(92px,1fr));gap:12px;padding:6px 0 0}
.hb-stack-item{position:relative;cursor:pointer;filter:drop-shadow(0 6px 12px rgba(0,0,0,.18));transition:transform .25s cubic-bezier(.2,.8,.2,1);animation:hb-rise .5s cubic-bezier(.2,.8,.2,1) both}
.hb-stack-item:hover{transform:translateY(-4px) scale(1.03)}
.hb-stack-item.is-hero{outline:3px solid #f5c542;border-radius:12px}
.hb-stack-cap{display:block;margin-top:7px;font-size:.74rem;font-weight:700;color:#1d1d1f;text-align:center}
.hb-stack-cap em{font-style:normal;font-weight:500;color:#86868b;margin-left:2px}
.hb-arc-info{margin:0 0 14px;display:flex;flex-direction:column;gap:10px}
.hb-arc-meta{display:flex;flex-wrap:wrap;gap:6px}
.hb-arc-meta span{font-size:.78rem;background:#f5f5f7;border-radius:999px;padding:4px 10px;color:#3a3a3c;overflow-wrap:anywhere}
.hb-arc-sol,.hb-arc-quote{margin:0;padding:12px 14px;border-radius:14px;background:#fafafa;border-left:3px solid #f5c542;font-size:.88rem;line-height:1.5;color:#3a3a3c;overflow-wrap:anywhere}
.hb-arc-quote{font-style:italic;font-size:.95rem}
.hb-arc-quote span{font-style:normal;color:#6e6e73}
.hb-arc-sol-t{display:block}
.hb-clamp{display:-webkit-box;-webkit-line-clamp:5;-webkit-box-orient:vertical;overflow:hidden}
.hb-arc-more{background:none;border:0;padding:4px 0 0;margin-right:8px;color:#0066cc;font-weight:600;font-size:.82rem;cursor:pointer}
.hb-arc-sol-l{display:block;font-size:.66rem;font-weight:800;letter-spacing:.12em;text-transform:uppercase;color:#86868b;margin-bottom:4px}
.hb-arc-quote cite{display:block;margin-top:6px;font-style:normal;font-size:.74rem;color:#86868b}
.hb-arc-sol a,.hb-arc-quote a,.hb-arc-load a{color:#0066cc}
.hb-arc-load{font-size:.8rem;color:#86868b}
.hb-search{display:flex;gap:8px;margin:0 0 22px}
.hb-search-top{margin:12px 0 4px;max-width:640px}
.hb-search input{flex:1;min-width:0;border:1px solid rgba(0,0,0,.1);border-radius:999px;padding:13px 20px;font:inherit;font-size:1rem;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.04);outline:none;transition:box-shadow .2s,border-color .2s}
.hb-search input:focus{border-color:#0066cc;box-shadow:0 0 0 4px rgba(0,102,204,.15)}
.hb-stats{display:grid;grid-template-columns:repeat(10,minmax(0,1fr));gap:10px;margin-bottom:22px}
.hb-stats .hb-stat{padding:16px 12px}
.hb-stats .hb-stat-n{font-size:clamp(1.05rem,1.55vw,1.55rem)}
@media (max-width:1200px){.hb-stats{grid-template-columns:repeat(5,minmax(0,1fr))}}
.hb-stat{padding:18px 14px;min-width:0;transition:transform .2s}.hb-stat:hover{transform:translateY(-2px)}
.hb-stat-a{font-size:.7rem;font-weight:600;color:#86868b;letter-spacing:0;white-space:nowrap}
.hb-stat-n{font-size:clamp(1.3rem,2.1vw,1.8rem);font-weight:800;letter-spacing:-.02em;font-variant-numeric:tabular-nums;line-height:1}
.hb-stat-l{font-size:.85rem;font-weight:600;margin-top:6px}.hb-stat-s{font-size:.74rem;color:#86868b;margin-top:2px}
.hb-moves{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:12px;margin-bottom:26px}
/* Dec 14: homepage version picker + the "Compact" version (same numbers and links, slim ribbon instead of big cards) */
.hb-layout{display:inline-flex;padding:3px;border-radius:999px;background:rgba(0,0,0,.06)}
.hb-layout button{all:unset;cursor:pointer;padding:5px 12px;border-radius:999px;font-size:.78rem;font-weight:700;color:#6e6e73}
.hb-layout button.on{background:#fff;color:#1d1d1f;box-shadow:0 1px 3px rgba(0,0,0,.12)}
.hb-compact .hb-stats,.hb-compact .hb-stats.hb-stats2{display:flex;flex-wrap:wrap;gap:0;margin-bottom:12px;padding:6px 4px;border-radius:14px;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.04)}
.hb-compact .hb-stats > .hb-stat{all:unset;box-sizing:border-box;cursor:pointer;display:flex;align-items:baseline;gap:6px;padding:6px 12px;border-right:1px solid rgba(0,0,0,.07);grid-column:auto;min-width:0}
.hb-compact .hb-stats > .hb-stat:last-child{border-right:none}
.hb-compact .hb-stats > .hb-stat:hover{background:rgba(0,0,0,.03);border-radius:10px}
.hb-compact .hb-stat-n{font-size:1.05rem}
.hb-compact .hb-stat-l{font-size:.78rem;margin:0;color:#6e6e73;font-weight:600;white-space:nowrap}
.hb-compact .hb-stat-s{display:none}
.hb-compact .hb-stats .hb-trend{font-size:.7rem;padding:1px 7px;margin:0;align-self:center;white-space:nowrap}
.hb-compact .hb-moves{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:20px}
/* Dec 14 (Robert: "Compact doesn't work" - it only changed the numbers row). Compact now = same sections, half the height */
.hb-compact .hb-section{margin-bottom:14px}
.hb-compact .hb-factoid{padding:8px 12px}
.hb-compact .hb-factoid-t{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.hb-compact .hb-pick,.hb-compact .hb-cover150,.hb-compact .hb-strip-item.hb-cover150{width:100px}
.hb-compact .hb-pick img,.hb-compact .hb-cover150 img,.hb-compact .hb-pick > div,.hb-compact .hb-cover150 > div:first-child{width:100px!important;height:150px!important;max-width:100px}
.hb-compact .hb-pick-t,.hb-compact .hb-strip-t{font-size:.72rem}
.hb-compact .hb-first-who{display:none}
.hb-compact .hb-pick.hb-week{width:100px}.hb-compact .hb-week-img{width:100px!important;height:150px!important}
.hb-compact .hb-week-img b,.hb-compact .hb-week-img span{font-size:.8rem}
.hb-compact .hb-marquee-track{gap:10px}
.hb-compact .hb-key{grid-template-columns:200px minmax(0,1fr);padding:14px;gap:16px}
.hb-compact .hb-key-img{max-width:200px}
.hb-compact .hb-ffg{padding:12px 50px 12px 18px;border-radius:16px;margin-bottom:14px}
.hb-compact .hb-ffg h2{font-size:1.25rem;margin:2px 0}
.hb-compact .hb-ffg p,.hb-compact .hb-ffg-stack{display:none}
.hb-compact .hb-ffg-go{padding:4px 12px;font-size:.8rem}
.hb-compact .hb-pad{padding:14px}
@media (max-width:700px){.hb-compact .hb-key{grid-template-columns:minmax(0,1fr)}.hb-compact .hb-key-img{margin:0 auto}}
.hb-compact .hb-move{flex-direction:row;align-items:baseline;gap:6px;padding:7px 36px 7px 14px;border-radius:999px;border-left:3px solid var(--accent)}
.hb-compact .hb-move::before{display:none}
.hb-compact .hb-move-t{font-size:.85rem}.hb-compact .hb-move-s{font-size:.72rem}
.hb-compact .hb-move-go{top:50%;right:11px;transform:translateY(-50%)}.hb-compact .hb-move:hover .hb-move-go{transform:translate(3px,-50%)}
.hb-move{position:relative;text-align:left;padding:16px 16px 16px 18px;cursor:pointer;font:inherit;display:flex;flex-direction:column;gap:3px;overflow:hidden;transition:transform .2s,box-shadow .2s}
.hb-move::before{content:"";position:absolute;left:0;top:0;bottom:0;width:4px;background:var(--accent)}
.hb-move:hover{transform:translateY(-3px);box-shadow:0 12px 30px rgba(0,0,0,.1)}
.hb-move-t{font-weight:700}.hb-move-s{font-size:.78rem;color:#6e6e73}
.hb-move-go{position:absolute;right:14px;top:14px;color:var(--accent);font-weight:800;transition:transform .2s}.hb-move:hover .hb-move-go{transform:translateX(3px)}
.hb-section{margin-bottom:26px}
.hb-sec-head{display:flex;justify-content:space-between;align-items:baseline;gap:8px;margin-bottom:12px}
.hb-sig{margin-top:22px}.hb-sig-who{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 12px;margin:-2px 0 10px}
.hb-sig-name{font-size:clamp(1.3rem,3.4vw,1.8rem);font-weight:800;letter-spacing:-.02em}.hb-sig-name a{color:inherit;text-decoration:none;border-bottom:2px solid color-mix(in srgb,var(--red) 45%,transparent)}
.hb-sig-meta{color:var(--muted2);font-size:.9rem}
.hb-sig-chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:4px}
.hb-sig-chip{border:1.5px solid var(--border);background:var(--surface);border-radius:999px;padding:4px 10px;font-size:.78rem;cursor:pointer;color:var(--text)}
.hb-sig-chip b{color:var(--muted2);margin-left:3px}.hb-sig-chip.on{background:var(--text);color:var(--surface);border-color:var(--text)}.hb-sig-chip.on b{color:inherit}
.hb-sec-head h3{margin:0;font-size:1.15rem;font-weight:700;letter-spacing:-.01em}.hb-sec-head a{font-size:.85rem}
.hb-mv-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.hb-mv-btn{padding:6px 12px!important;font-size:.8rem!important}
.hb-mvp-ico{display:inline-block;animation:hb-mvp-bob 2.6s ease-in-out infinite}
@keyframes hb-mvp-bob{0%,100%{transform:translateY(0) rotate(-6deg)}50%{transform:translateY(-3px) rotate(6deg)}}
.hb-sec-note{font-size:.78rem;font-weight:500;color:#86868b;margin-left:6px}
.hb-marquee{overflow:hidden;margin:0 -16px;padding:6px 0 4px;-webkit-mask-image:linear-gradient(90deg,transparent,#000 4%,#000 96%,transparent);mask-image:linear-gradient(90deg,transparent,#000 4%,#000 96%,transparent)}
.hb-marquee-track{display:flex;align-items:flex-start;gap:16px;width:max-content;padding:0 16px;animation:hb-scroll 70s linear infinite}
.hb-marquee:hover .hb-marquee-track,.hb-marquee.paused .hb-marquee-track{animation-play-state:paused}
.hb-rev .hb-marquee-track{animation-direction:reverse}   /* Today's picks runs the other way to New this week */
.hb-pause{min-width:84px}
.hb-pick{width:150px;flex:0 0 auto;background:none;border:none;padding:0;cursor:pointer;text-align:left;font:inherit;transition:transform .25s cubic-bezier(.2,.8,.2,1)}
.hb-pick:hover{transform:translateY(-6px) rotate(-1deg)}
.hb-pick img,.hb-pick>div{box-shadow:0 10px 24px rgba(0,0,0,.18)}
.hb-pick-t{display:block;font-size:.82rem;font-weight:600;margin-top:8px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.hb-pick-s{display:block;font-size:.74rem;color:#86868b}
.hb-week{position:relative;text-decoration:none;color:inherit;display:block}
.hb-week-img{width:150px;height:225px;object-fit:contain;border-radius:12px;display:block;background:#e8e8ed}
.hb-week-ph{display:flex;flex-direction:column;justify-content:center;align-items:center;gap:6px;padding:10px;box-sizing:border-box;text-align:center;
  background:linear-gradient(160deg,#1d1d1f,#3a3a5a);color:#fff;font-size:.85rem}
.hb-week-ph span{font-size:1.6rem;font-weight:800;color:#fde68a}
.hb-week-day{display:inline-block;margin-top:8px;font-size:.7rem;font-weight:800;padding:3px 8px;border-radius:999px;background:#f0f0f2;color:#1d1d1f}
.hb-week-row{display:flex;gap:16px;overflow-x:auto;padding:6px 2px 8px;scrollbar-width:thin}
.hb-week-track{animation-duration:50s}
.hb-week-day.next{background:#1d1d1f;color:#fde68a}
.hb-week .hb-pick-t{color:#1d1d1f}
.hb-week-empty{font-size:.9rem;color:#6e6e73;padding:14px 16px;border-radius:14px;background:#fff}
@keyframes hb-scroll{from{transform:translateX(0)}to{transform:translateX(-50%)}}
.hb-strip{display:flex;align-items:flex-start;gap:14px;overflow-x:auto;padding:4px 2px 12px;scroll-snap-type:x mandatory;-webkit-overflow-scrolling:touch}
.hb-strip-item{flex:0 0 auto;width:130px;scroll-snap-align:start;background:none;border:none;padding:0;text-align:left;cursor:pointer;font:inherit;transition:transform .2s}
.hb-strip-item:hover{transform:translateY(-4px)}
.hb-slabbed{position:relative}
.hb-slab-pair{width:268px}
.hb-slab-two{display:flex;gap:8px}
.hb-slab-img{flex:none;width:130px;height:195px;object-fit:contain;border-radius:10px;background:#111;display:block;box-shadow:0 6px 16px rgba(0,0,0,.25)}
.hb-slab-tag{position:absolute;top:6px;left:6px;font-size:.62rem;font-weight:800;color:#3b2a00;background:linear-gradient(135deg,#ffe066,#f5c518);border-radius:999px;padding:2px 7px;box-shadow:0 1px 4px rgba(0,0,0,.25)}
.hb-slab-note{display:block;font-size:.68rem;font-weight:700;color:#b45309}
.hb-strip-v{display:block;font-weight:800;color:#15803d;margin-top:8px;font-size:.95rem}
.hb-strip-t{display:block;font-size:.78rem;color:#3a3a3c;line-height:1.3;margin-top:2px;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.hb-two{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr);gap:18px;margin-bottom:22px}
.hb-three{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:18px;margin-bottom:26px}
.hb-stats.hb-stats2{grid-template-columns:repeat(3,minmax(0,1fr))}
.hb-stats.hb-stats2 > :last-child{grid-column:auto}
@media (max-width:600px){.hb-stats.hb-stats2{grid-template-columns:1fr}}
.hb-ffg{position:relative;overflow:hidden;display:flex;align-items:center;gap:18px;border-radius:22px;padding:24px 24px;margin:0 0 22px;cursor:pointer;color:#fff;
  background:radial-gradient(circle at 12% 0%,#f59e0b 0,transparent 42%),radial-gradient(circle at 95% 30%,#ec4899 0,transparent 45%),linear-gradient(135deg,#0f766e,#1d4ed8 55%,#7c3aed);
  box-shadow:0 14px 40px rgba(29,78,216,.25);transition:transform .2s}
.hb-ffg:hover{transform:translateY(-2px)}
.hb-ffg-text{position:relative;flex:1;min-width:0}
.hb-ffg-x{all:unset;cursor:pointer;position:absolute;top:10px;right:12px;z-index:2;width:30px;height:30px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:1.3rem;line-height:1;color:#fff;background:rgba(0,0,0,.22)}
.hb-ffg-x:hover{background:rgba(0,0,0,.38)}
.hb-ffg-eye{font-size:.74rem;letter-spacing:2px;text-transform:uppercase;font-weight:700;opacity:.9}
.hb-ffg h2{font-size:clamp(1.5rem,4.2vw,2.5rem);font-weight:900;line-height:1.05;margin:6px 0 8px;letter-spacing:-.5px;color:#fff}
.hb-ffg h2 em{font-style:normal;background:linear-gradient(90deg,#fde68a,#fff);-webkit-background-clip:text;background-clip:text;color:transparent}
.hb-ffg p{margin:0 0 12px;font-size:.95rem;line-height:1.45;opacity:.95;max-width:640px;color:#fff}
.hb-ffg-go{display:inline-block;background:#fff;color:#1d4ed8;font-weight:800;border-radius:999px;padding:8px 16px;font-size:.9rem}
.hb-ffg-stack{position:relative;display:flex;flex:0 0 auto}
.hb-ffg-stack div{margin-left:-38px;transform:rotate(calc((var(--i) - 2) * 6deg));box-shadow:0 10px 24px rgba(0,0,0,.3);border-radius:8px}
.hb-ffg-stack div:first-child{margin-left:0}
.hb-ffg-confetti{position:absolute;inset:0;pointer-events:none}
.hb-ffg-confetti i{position:absolute;top:-12px;left:calc(var(--k) * 6.2%);width:7px;height:12px;border-radius:2px;opacity:.8;background:hsl(calc(var(--k) * 41) 90% 65%);
  animation:hbFfg calc(3.2s + var(--k) * .15s) linear infinite;animation-delay:calc(var(--k) * -.45s)}
@keyframes hbFfg{to{transform:translateY(260px) rotate(540deg)}}
@media (prefers-reduced-motion:reduce){.hb-ffg-confetti{display:none}}
@media (max-width:700px){.hb-ffg{flex-direction:column;align-items:flex-start;padding:20px 18px}.hb-ffg-stack{display:none}}
.hb-first-who{display:block;font-size:.72rem;color:#b45309;font-weight:600;line-height:1.25;margin-top:2px;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.hb-ovr{margin-top:12px;font-size:.82rem;color:var(--muted2,#999)}
.hb-rings{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:18px 6px;padding-top:6px;justify-items:center}   /* Dec 7: one even row of 7 (was 6 + 1 orphan) */
.hb-ring{position:relative;display:flex;flex-direction:column;align-items:center;text-align:center}
.hb-ring-arc{transition:stroke-dasharray 1.2s cubic-bezier(.2,.8,.2,1)}
.hb-ring-n{position:absolute;top:22px;font-size:.78rem;font-weight:800}
.hb-ring-l{font-size:.74rem;color:#6e6e73;margin-top:4px}
.hb-bar{display:grid;grid-template-columns:62px minmax(0,1fr) 56px;gap:10px;align-items:center;margin:10px 0}
.hb-bar-l{font-size:.85rem;font-weight:600}.hb-bar-n{font-size:.85rem;text-align:right;font-variant-numeric:tabular-nums;color:#3a3a3c}
.hb-bar-t{height:10px;background:#f2f2f7;border-radius:999px;overflow:hidden}
.hb-bar-f{display:block;height:100%;border-radius:999px;animation:hb-grow 1.1s cubic-bezier(.2,.8,.2,1) both}
.hb-list{list-style:none;margin:0;padding:0}
.hb-list li{display:grid;grid-template-columns:22px minmax(0,1fr) auto;gap:8px;align-items:center;padding:7px 0;border-top:1px solid #f2f2f7}
.hb-list li:first-child{border-top:none}
.hb-rank{font-size:.78rem;font-weight:800;color:#86868b}.hb-name{font-size:.9rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.hb-num{font-size:.82rem;color:#6e6e73;font-variant-numeric:tabular-nums}
.hb-boxes{display:grid;grid-template-columns:repeat(auto-fill,minmax(70px,1fr));gap:10px}
.hb-box{position:relative;height:110px;background:#f2f2f7;border-radius:12px;overflow:hidden;cursor:pointer;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;padding-bottom:8px;transition:transform .2s}
.hb-box:hover{transform:translateY(-2px)}
.hb-box-fill{position:absolute;left:0;right:0;bottom:0;opacity:.22;animation:hb-grow-y 1s cubic-bezier(.2,.8,.2,1) both}
.hb-box-loc{position:relative;font-size:.66rem;font-weight:700;color:#6e6e73;max-width:100%;padding:0 4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.hb-box-n{position:relative;font-weight:800;font-size:1.1rem}.hb-box-k{position:relative;font-size:.7rem;color:#3a3a3c}
.hb-foot{margin-top:30px;text-align:center;font-size:.82rem;color:#86868b;display:flex;gap:10px;justify-content:center;flex-wrap:wrap}
@keyframes hb-rise{from{opacity:0;transform:translateY(16px) scale(.98)}to{opacity:1;transform:none}}
@keyframes hb-fade{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
@keyframes hb-grow{from{width:0!important}}
@keyframes hb-grow-y{from{height:0!important}}
@media (max-width:900px){
  .hb-rings{grid-template-columns:repeat(4,minmax(0,1fr))}
  .hb-hero{grid-template-columns:minmax(0,1fr)}
  .hb-stats{grid-template-columns:repeat(2,minmax(0,1fr))}   /* 7 numbers: value card spans the last row */
  .hb-stats > :last-child{grid-column:auto}
  .hb-moves{grid-template-columns:repeat(2,minmax(0,1fr))}
  .hb-two,.hb-three{grid-template-columns:minmax(0,1fr)}
  .hb-stack{grid-template-columns:repeat(auto-fill,minmax(84px,1fr))}
}
@media (max-width:600px){
  .hb-key{grid-template-columns:minmax(0,1fr);padding:16px}
  .hb-facts{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}
  .hb-search .hb-btn{padding:9px 14px}
}
@media (prefers-reduced-motion:reduce){.hb *{animation:none!important;transition:none!important}.hb-marquee{overflow-x:auto}}

/* ── Dec 24: one section frame for the whole home page ── */
.hb-foldbar{display:flex;align-items:center;gap:8px;justify-content:flex-end;margin:2px 0 14px;font-size:.78rem;color:#86868b}
.hb-foldbar span{margin-right:auto}
.hb-foldbar button{border:1px solid rgba(0,0,0,.08);background:#fff;border-radius:999px;padding:6px 13px;font:inherit;font-weight:600;color:#1d1d1f;cursor:pointer;transition:background .2s,transform .2s}
.hb-foldbar button:hover{background:#f5f5f7;transform:translateY(-1px)}
.hb-fold{position:relative;margin-bottom:16px;border-radius:22px;background:#fff;border:1px solid rgba(0,0,0,.05);
  box-shadow:0 1px 2px rgba(0,0,0,.04),0 10px 30px rgba(0,0,0,.05);overflow:hidden;
  opacity:0;transform:translateY(14px);transition:opacity .6s cubic-bezier(.2,.7,.2,1),transform .6s cubic-bezier(.2,.7,.2,1),box-shadow .3s}
.hb-fold.is-seen,.hb-fold.is-closed{opacity:1;transform:none}
/* open: the section keeps its own header; the bar shrinks to a floating chevron top-right (no doubled title) */
.hb-fold.is-open .hb-fold-bar{position:absolute;top:12px;right:12px;width:auto;height:auto;padding:0;background:none;z-index:2}
.hb-fold.is-open .hb-fold-ico,.hb-fold.is-open .hb-fold-t{display:none}
.hb-fold.is-open .hb-fold-in{padding-top:16px}
.hb-fold-in .hb-sec-head{padding-right:44px}
/* Dec 28: an open section's close button sat on top of its content - sections that don't open with a header row get room for it */
.hb-fold.is-open .hb-fold-in:not(:has(> .hb-section:first-child > .hb-sec-head:first-child)){padding-top:50px}
.hb-stat-a{display:block;white-space:normal;margin-top:2px}
.hb-fold::before{content:"";position:absolute;left:0;top:0;bottom:0;width:4px;background:linear-gradient(180deg,var(--acc),color-mix(in srgb,var(--acc) 55%,#fff))}
.hb-fold:hover{box-shadow:0 1px 2px rgba(0,0,0,.05),0 16px 40px rgba(0,0,0,.08)}
.hb-fold-bar{display:flex;align-items:center;gap:12px;width:100%;height:52px;padding:0 18px 0 22px;border:0;cursor:pointer;font:inherit;text-align:left;
  background:linear-gradient(90deg,color-mix(in srgb,var(--acc) 9%,#fff),#fff 60%);color:#1d1d1f}
.hb-fold-ico{display:grid;place-items:center;width:30px;height:30px;border-radius:10px;font-size:.95rem;flex:none;
  background:color-mix(in srgb,var(--acc) 14%,#fff);color:var(--acc);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--acc) 22%,transparent)}
.hb-fold-t{font-size:.8rem;font-weight:800;letter-spacing:.12em;text-transform:uppercase;color:var(--acc)}
.hb-fold-chev{margin-left:auto;display:grid;place-items:center;width:30px;height:30px;border-radius:50%;background:rgba(0,0,0,.04);color:#3a3a3c;transition:transform .35s cubic-bezier(.2,.7,.2,1),background .2s}
.hb-fold-bar:hover .hb-fold-chev{background:color-mix(in srgb,var(--acc) 14%,#fff);color:var(--acc)}
.hb-fold.is-closed .hb-fold-chev{transform:rotate(-90deg)}
.hb-fold-body{display:grid;grid-template-rows:1fr;transition:grid-template-rows .45s cubic-bezier(.2,.7,.2,1)}
.hb-fold.is-closed .hb-fold-body{grid-template-rows:0fr}
.hb-fold-in{min-height:0;overflow:hidden;padding:4px 20px 20px 22px}
.hb-fold.is-closed .hb-fold-in{padding-top:0;padding-bottom:0}
/* sections inside the frame drop their own card / margins so every frame lines up */
.hb-fold-in > section,.hb-fold-in > .hb-card,.hb-fold-in > section.hb-card{margin-bottom:0 !important;box-shadow:none;border:0;background:transparent}
.hb-fold-in > .hb-hero,.hb-fold-in > .hb-two,.hb-fold-in > .hb-three,.hb-fold-in > .hb-stats,.hb-fold-in > .hb-moves{margin-bottom:0}
.hb-fold-in > .hb-card.hb-pad{padding:0}
.hb-fold-in .hb-two > .hb-card,.hb-fold-in .hb-three > .hb-card{background:#fafafa;box-shadow:none;border:1px solid rgba(0,0,0,.04)}
@media (max-width:640px){.hb-fold-in{padding:2px 12px 14px 14px}.hb-fold-bar{padding:0 12px 0 16px}}
@media (prefers-reduced-motion:reduce){.hb-fold,.hb-fold-body,.hb-fold-chev{transition:none}.hb-fold{opacity:1;transform:none}}

/* Dec 26: closed bars that invite a tap - headline + cover fan */
.hb-fold-sub{font-size:.86rem;color:#6e6e73;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;flex:1 1 auto}
.hb-peek{display:flex;align-items:center;margin-left:auto;padding-right:6px;flex:none}
.hb-peek-c{display:block;margin-left:-14px;transform:rotate(calc((var(--i) - 2) * 4deg));transition:transform .45s cubic-bezier(.2,.7,.2,1),margin .45s cubic-bezier(.2,.7,.2,1);
  box-shadow:0 2px 8px rgba(0,0,0,.18);border-radius:5px;background:#fff}
.hb-peek-c:first-child{margin-left:0}
.hb-fold-bar:hover .hb-peek-c{margin-left:4px;transform:translateY(-3px) rotate(0)}
.hb-fold.is-closed .hb-fold-bar{height:64px}
.hb-fold.is-closed:hover{transform:translateY(-2px);box-shadow:0 2px 4px rgba(0,0,0,.05),0 18px 44px color-mix(in srgb,var(--acc) 22%,transparent)}
.hb-fold.is-closed .hb-fold-bar:hover .hb-fold-ico{transform:scale(1.08) rotate(-4deg)}
.hb-fold-ico{transition:transform .35s cubic-bezier(.2,.7,.2,1)}
.hb-fold.is-closed .hb-fold-t{flex:none}
@media (max-width:640px){.hb-fold-sub{display:none}.hb-peek-c:nth-child(n+4){display:none}}
`;
