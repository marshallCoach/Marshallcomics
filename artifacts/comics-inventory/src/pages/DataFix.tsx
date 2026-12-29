import MacLink, { useMacLink, exportLabel } from "@/components/MacLink";
import FandomLinks from "@/components/FandomLinks";
import BoxDayRoute from "@/components/BoxDayRoute";
import { saveFile } from "@/lib/inbox";
import { loadOverrides, isOverridden } from "@/lib/overrides";
import { useState, useMemo, useCallback, useEffect, useRef } from "react";
import { useMixedFacts } from "@/lib/freshFacts";
import { DATA, type Comic } from "@/data/data";
import { CoverImage, CoverModal, fmtPubDate, coverUrlSync, coverSourceSync, coversReady, hasVariantCover } from "@/components/CoverImage";
import { setFlagKind as setCoverFlagKind } from "@/lib/coverFlags";
import { Guide, FLOW } from "./dataFixGuides";
import { openFocus, fandomGuess, type FocusItem } from "@/lib/focusQueue";
import { Trend, deployPrev } from "@/lib/trend";
import BoxDayTick from "@/components/BoxDayTick";
import { PROBLEMS, PROBLEM_MAP, INFO_PROBLEMS, missingData, needsDataFix, comicId, issueNum, problemsFor, type ProblemId } from "@/lib/problems";
import { WinsBanner, QuickHits, StuckLinked, SessionCheer, WINS_CSS, guessFandom, type Guess, FoilCovers, isFoilCover, VariantGrid, ArtistVariants, FakeDupes } from "./dataFixWins";
import { navTo } from "@/lib/nav";
import { LS_FIXES, loadFixes, saveFixes, stampEntry, type FixKind, type FixRecord } from "@/lib/fixStore";
import { loadOldFlags, saveOldFlags, type OldFlag } from "@/lib/oldFlags";
import { verifyFlags } from "@/lib/flags";
import { variantSignal, copiedSignals } from "@/lib/variantSignals";

type OpenItems = { items: (FocusItem & { id: string })[]; tasks: { id: string; title: string; problem: string; action: string }[] };

// ── Data-cleanup spot-check ──────────────────────────────────────────────────
// Surfaces every comic with a fixable data problem, grouped by problem →
// publisher → year. Each card offers a Fandom link or a one-tap suggested fix;
// resolving hides the comic and feeds an export the pipeline consumes. Built to
// be a daily driver — progress ring, category chips, and a streak for momentum.
const comics = DATA.comics;
// Sections that need the physical book sort below the "📖 Needs the book in hand" band (order 1,000,000).
const BOOK_ORDER = (n: number) => 2000000 - n;
import boxDayMd from "../../../../BOX_DAY.md?raw";

// Dec 21: BOX_DAY.md (the physical-task list brb_all keeps) shown section by section; open items first.
function BoxDayList() {
  const sections = useMemo(() => {
    const out: { title: string; items: { text: string; done: boolean }[] }[] = [];
    let cur: { title: string; items: { text: string; done: boolean }[] } | null = null;
    for (const line of String(boxDayMd).split("\n")) {
      const h = /^#{2,3}\s+(.*)$/.exec(line);
      if (h) { cur = { title: h[1].trim(), items: [] }; out.push(cur); continue; }
      const it = /^\s*-\s+\[( |x|X)\]\s+(.*)$/.exec(line);
      if (it && cur) cur.items.push({ text: it[2].replace(/<!--.*?-->/g, "").replace(/\*\*/g, "").trim(), done: it[1] !== " " });
    }
    return out.filter(x => x.items.length && !/^done$/i.test(x.title));
  }, []);
  const open = sections.reduce((n, x) => n + x.items.filter(i => !i.done).length, 0);
  return (
    <section className="df-bd">
      <h3>📦 Your Box Day list</h3>
      <div className="df-bd-sub"><b>{open.toLocaleString()}</b> open checks across {sections.length} lists - from BOX_DAY.md, updated every run. Tell Claude what you find; it turns your answers into fixes.</div>
      {sections.map(x => {
        const left = x.items.filter(i => !i.done);
        return (
          <details key={x.title}>
            <summary>{x.title}<span>{left.length ? `${left.length} open` : "all done ✓"}</span></summary>
            <ul>{[...left, ...x.items.filter(i => i.done)].map((i, k) => <li key={k} className={i.done ? "done" : ""}>{i.text}</li>)}</ul>
          </details>
        );
      })}
    </section>
  );
}
const ARC_CONFLICTS_ASK = false;   // Dec 29: Fandom wins every Fandom-vs-Comic Vine arc conflict
const BOOK_PIDS = new Set<string>(["likely-variant", "not-in-gcd"]);
const BASE = import.meta.env.BASE_URL?.replace(/\/$/, "") ?? "";

// Title consistency — same normalization as brb_validate.py Check 12, so the
// on-page list matches the validator's "split by punctuation/case" output.
const normTitleKey = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
function simRatio(a: string, b: string): number {
  const m = a.length, n = b.length;
  if (!m && !n) return 1;
  const d: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) d[i][0] = i;
  for (let j = 0; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return 1 - d[m][n] / Math.max(m, n);
}
// Canonical title from a Fandom URL ("link is truth"): strip /wiki/, decode, drop
// the _Vol_N_ISSUE tail, underscores -> spaces. No fetch needed — the page title
// is in the path. e.g. .../wiki/Batman/Superman:_World%27s_Finest_Vol_1_33
function canonicalFromFandom(url: string): string {
  const m = (url || "").match(/\/wiki\/(.+)$/);
  if (!m) return "";
  let p = m[1].split(/[?#]/)[0];
  try { p = decodeURIComponent(p); } catch { /* keep raw */ }
  return p.replace(/_Vol_\d+.*$/i, "").replace(/,?_Issue_.*$/i, "").replace(/_/g, " ").trim();
}

const LS_META  = "brbDataFixMeta_v1";   // { lastDate, streak, todayCount }

type ArcSide = { name: string; part: string; length: string; source?: string; finale?: string; url?: string };
type ArcConflict = { id: string; title: string; issue: string; box: string; vol: string; year: number | null; fandom: ArcSide; cv: ArcSide };
const cleanArc = (n: string) => (n || "").replace(/^\s*["\u201c][^"\u201d]{1,60}["\u201d]\s+/, "").trim() || (n || "").trim();
const partTxt = (a: ArcSide) => a.part ? ` · part ${a.part}${a.length ? ` of ${a.length}` : ""}` : (a.length ? ` · ${a.length} parts` : "");

type SMCand = { base: string; url: string; verified: number; of: number; years: number[]; sim: number };
type SeriesMatch = { key: string; wiki: string; title: string; vol: string; count: number; years: number[]; issues: string[]; reason: string; best: SMCand | null; conf: "high" | "medium" | "none"; cands: SMCand[] };
type Reclaim = { id: string; tier: 1 | 2; today: string; title: string; issue: string; year: string; box: string; pub: string; vol: string; dropped: string; commit: string; why: string };
type Restored = {
  restored: { entry: string; old: string; dropped: string }[];
  noIssue: { title: string; vol: string; year: string; box: string; pub: string }[];
  alreadyThere: { title: string; issue: string; vol: string; year: string; box: string }[];
};
type SeriesHeld = { key: string; title: string; vol: string; fandom: string; wiki: string; fit: number };
const SM_COLOR = { high: "#16a34a", medium: "#d97706", none: "#dc2626" } as const;

interface Meta { lastDate: string; streak: number; todayCount: number; }
function loadMeta(): Meta {
  try { return JSON.parse(localStorage.getItem(LS_META) || "") as Meta; }
  catch { return { lastDate: "", streak: 0, todayCount: 0 }; }
}
function todayStr() { return new Date().toISOString().slice(0, 10); }
function bumpStreak(): Meta {
  const m = loadMeta(); const today = todayStr();
  if (m.lastDate !== today) {
    const y = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    m.streak = m.lastDate === y ? m.streak + 1 : 1;
    m.todayCount = 0; m.lastDate = today;
  }
  m.todayCount += 1;
  localStorage.setItem(LS_META, JSON.stringify(m));
  return m;
}
const yearOf = (c: Comic) => {
  const pd = (c as { Pub_Date?: string }).Pub_Date || "";
  const pdY = /^(\d{4})/.exec(pd)?.[1];
  return pdY || (/^\d{4}$/.test((c.Year || "").trim()) ? c.Year.trim() : "—");
};

// Dec 21 (Robert): "Box Day" is its own page in the nav - the SAME page in mode "boxday" shows only the problems that
// need the book in hand (and the BOX_DAY.md checklist); Data Fix keeps the ones you can fix at the desk.
export default function DataFix({ onNavigate, mode = "desk" }: { onNavigate?: (tab: string, params?: { query?: string }) => void; mode?: "desk" | "boxday" } = {}) {
  const boxday = mode === "boxday";
  const macOn = useMacLink();
  const [fixes, setFixes] = useState<Map<string, FixRecord>>(() => loadFixes());
  const [leaving, setLeaving] = useState<Set<string>>(new Set());
  const [linkDraft, setLinkDraft] = useState<Record<string, string>>({});
  const [volDraft, setVolDraft] = useState<Record<string, string>>({});
  const [yearDraft, setYearDraft] = useState<Record<string, string>>({});
  const [activeProblem, setActiveProblem] = useState<ProblemId | "all">("all");
  const [sortByCount, setSortByCount] = useState(true);    // most-issues-first (default, Nov 20) vs title A→Z
  const [spreadNote, setSpreadNote] = useState("");
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  const [coverModal, setCoverModal] = useState<{ comic: Comic; large: string | null } | null>(null);
  const [meta, setMeta] = useState<Meta>(() => loadMeta());
  const [session, setSession] = useState(0);
  const [pop, setPop] = useState(0);
  const [notInGcd, setNotInGcd] = useState<Set<string>>(new Set());
  const [variantDone, setVariantDone] = useState<Set<string>>(new Set());
  const [resolvedFlags, setResolvedFlags] = useState<Record<string, string[]>>({});
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [coversLoaded, setCoversLoaded] = useState(false);
  const [flOpen, setFlOpen] = useState(false);
  const [flDupOk, setFlDupOk] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem("brbFandomDupOk_v1") || "[]")); } catch { return new Set(); }
  });
  useEffect(() => { try { localStorage.setItem("brbFandomDupOk_v1", JSON.stringify([...flDupOk])); } catch { /* ignore */ } }, [flDupOk]);
  const [unresolved, setUnresolved] = useState<{ title: string; issue: string; reason: string }[]>([]);
  const [urOpen, setUrOpen] = useState(false);
  const [fandomLinks, setFandomLinks] = useState<Record<string, string>>({});
  const [cgOpen, setCgOpen] = useState(false);
  // Year looks wrong (Nov 30): brb_cover_yeargate.py writes public/year_conflicts.json — books
  // whose Fandom page exists but whose year is 3+ off the sheet's. Accept = queue that page link.
  type YC = { title: string; issue: string; vol: string; sheet_year: number;
    candidates: { vol: string; wiki_year: number; wiki: string; url: string }[] };
  const [ycRaw, setYcRaw] = useState<YC[]>([]);
  const [ycOpen, setYcOpen] = useState(false);
  // Dec 7: Volume clashes - your saved Fandom link names another volume of the series (brb_volume_clash.py)
  type VC = { title: string; issue: string; vol: string; year: number | null; box: string; kind: "fandom" | "check";
              linkVol: string; url: string; page: string; linkYear: number | null; ownPage: string; ownYear: number | null };
  const [vcRaw, setVcRaw] = useState<VC[]>([]);
  const [vcOpen, setVcOpen] = useState(false);
  // Dec 8: Volume collisions - copies that share Title + Issue + VOLUME but are 3+ years apart (Transformers #1
  // 1984 Marvel vs 2023 Skybound, both "Vol 1"). One of them has the wrong Volume, so both show ONE cover.
  const [ccOpen, setCcOpen] = useState(false);
  // Dec 8: books flagged on the Oldest books page
  const [oldFlags, setOldFlags] = useState<Record<string, OldFlag>>(loadOldFlags);
  const [ofOpen, setOfOpen] = useState(false);
  useEffect(() => { const on = () => setOldFlags(loadOldFlags()); window.addEventListener("brb:oldflags", on); return () => window.removeEventListener("brb:oldflags", on); }, []);
  const [ccGuess, setCcGuess] = useState<Record<string, Guess | null | "…">>({});
  const [ccDismiss, setCcDismiss] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem("brbVolumeCollideDismiss_v1") || "[]")); } catch { return new Set(); }
  });
  useEffect(() => { try { localStorage.setItem("brbVolumeCollideDismiss_v1", JSON.stringify([...ccDismiss])); } catch { /* ignore */ } }, [ccDismiss]);
  const [vcDismiss, setVcDismiss] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem("brbVolumeClashDismiss_v1") || "[]")); } catch { return new Set(); }
  });
  useEffect(() => { try { localStorage.setItem("brbVolumeClashDismiss_v1", JSON.stringify([...vcDismiss])); } catch { /* ignore */ } }, [vcDismiss]);
  const [ycDismiss, setYcDismiss] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem("brbYearConflictDismiss_v1") || "[]")); } catch { return new Set(); }
  });
  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}year_conflicts.json`).then(r => r.ok ? r.json() : null)
      .then(d => setYcRaw(Array.isArray(d?.conflicts) ? d.conflicts : [])).catch(() => {});
  }, []);
  useEffect(() => { try { localStorage.setItem("brbYearConflictDismiss_v1", JSON.stringify([...ycDismiss])); } catch { /* ignore */ } }, [ycDismiss]);
  // LoCG couldn't find (Nov 30): tools/locg_suspects.py cross-checks League of Comic Geeks'
  // "Not Found" import results against the inventory. kind "data" = a real signal on our side.
  type LocgSuspect = { title: string; issue: string; date: string; kind: "data" | "naming" | "lookup" | "gone";
    reasons: string[]; vol?: string; year?: string; box?: string; key?: boolean };
  const [locg, setLocg] = useState<LocgSuspect[]>([]);
  const [lgOpen, setLgOpen] = useState(false);
  const [lgAll, setLgAll] = useState(false);
  const [lgDismiss, setLgDismiss] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem("brbLocgDismiss_v1") || "[]")); } catch { return new Set(); }
  });
  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}locg_suspects.json`).then(r => r.ok ? r.json() : null)
      .then(d => setLocg(Array.isArray(d?.items) ? d.items : [])).catch(() => {});
  }, []);
  useEffect(() => { try { localStorage.setItem("brbLocgDismiss_v1", JSON.stringify([...lgDismiss])); } catch { /* ignore */ } }, [lgDismiss]);
  // Dec 10: a Fandom link saved for the book (here or in Fix mode) proves it exists - it leaves this list too
  const locgOpen = useMemo(() => {
    const linked = new Set<string>();
    fixes.forEach(f => { if (f.kind === "fandom") linked.add(`${normTitleKey(f.title || "")}|||${String(f.issue || "").replace(/^#/, "").trim()}`); });
    return locg.filter(x => !lgDismiss.has(`${x.title}|${x.issue}`)
      && !linked.has(`${normTitleKey(x.title || "")}|||${String(x.issue || "").replace(/^#/, "").trim()}`));
  }, [locg, lgDismiss, fixes]);
  const locgData = locgOpen.filter(x => x.kind === "data");
  // Year looks impossible (Nov 30): tools/era_suspects.py - a writer credited decades before their
  // career (World's Finest #5 "1942" by Paul Levitz), an old year in a new-pull box, or a year far
  // from the rest of its own run. Check the wiki link, then fix on Edit.
  type EraSuspect = { title: string; issue: string; year: string; vol: string; box: string; writer: string; key?: boolean; kinds: string[]; reasons: string[] };
  const [era, setEra] = useState<EraSuspect[]>([]);
  const [erOpen, setErOpen] = useState(false);
  const [erAll, setErAll] = useState(false);
  const [erDismiss, setErDismiss] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem("brbEraDismiss_v1") || "[]")); } catch { return new Set(); }
  });
  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}era_suspects.json`).then(r => r.ok ? r.json() : null)
      .then(d => setEra(Array.isArray(d?.items) ? d.items : [])).catch(() => {});
  }, []);
  useEffect(() => { try { localStorage.setItem("brbEraDismiss_v1", JSON.stringify([...erDismiss])); } catch { /* ignore */ } }, [erDismiss]);
  const eraOpen = useMemo(() => era.filter(x => !erDismiss.has(`${x.title}|${x.issue}|${x.vol}|${x.box}`)), [era, erDismiss]);
  // the sharp ones: 2+ signals, a creator out of era, or an old book in a new-pull box
  const eraSharp = eraOpen.filter(x => x.kinds.length >= 2 || x.kinds.includes("creator") || x.kinds.includes("newbox"));
  const [arcConflicts, setArcConflicts] = useState<ArcConflict[]>([]);
  const [seriesMatch, setSeriesMatch] = useState<SeriesMatch[]>([]);
  const [seriesMapped, setSeriesMapped] = useState<Record<string, unknown>>({});
  const [seriesHeld, setSeriesHeld] = useState<SeriesHeld[]>([]);
  const [heldHints, setHeldHints] = useState<Record<string, { hint: "better" | "stale"; fandom?: string; why: string }>>({});
  const [reclaim, setReclaim] = useState<Reclaim[]>([]);
  const [rcOpen, setRcOpen] = useState(false);
  const [vfOpen, setVfOpen] = useState(false);
  const copiedVariants = useMemo(() => copiedSignals(comics as never), []);
  const [vfField, setVfField] = useState<string>("all");
  // Dec 4: every row carrying a "verify" / "⚠ NOT IN COLLECTION" style note (lib/flags), one list.
  const verifyRows = useMemo(() => comics.map(c => ({ c, flags: verifyFlags(c) })).filter(x => x.flags.length)
    .sort((a, b) => a.c.Title.localeCompare(b.c.Title) || issueNum(a.c.Issue) - issueNum(b.c.Issue)), []);
  const [rcTitle, setRcTitle] = useState<string | null>(null);
  const [rcTier, setRcTier] = useState<1 | 2>(2);     // Tier 1 was restored Nov 19 -> 📦 Restored books
  const [restoredData, setRestoredData] = useState<Restored | null>(null);
  const [rsOpen, setRsOpen] = useState(false);
  const [openItems, setOpenItems] = useState<OpenItems | null>(null);
  const [oiOpen, setOiOpen] = useState(false);
  const [rsTab, setRsTab] = useState<"box" | "copy" | "placed" | "noissue" | "skipped">("box");
  const [rsTitle, setRsTitle] = useState<string | null>(null);
  const [flowOpen, setFlowOpen] = useState(false);
  const [rcCovers, setRcCovers] = useState<Record<string, { url: string; large: string }>>({});
  const [rcUndo, setRcUndo] = useState<string[][]>([]);
  const [smOpen, setSmOpen] = useState(false);
  const [smPick, setSmPick] = useState<Record<string, string>>({});
  const [acOpen, setAcOpen] = useState(false);
  const [cgDismiss, setCgDismiss] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem("brbCoverGuessDismiss_v1") || "[]")); } catch { return new Set(); }
  });
  const [tcOpen, setTcOpen] = useState(false);
  const [titleMerges, setTitleMerges] = useState<Record<string, string>>(() => {
    try { return JSON.parse(localStorage.getItem("brbTitleMerges_v1") || "{}"); } catch { return {}; }
  });
  useEffect(() => { try { localStorage.setItem("brbTitleMerges_v1", JSON.stringify(titleMerges)); } catch { /* ignore */ } }, [titleMerges]);
  const [titleLinks, setTitleLinks] = useState<Record<string, string>>(() => {
    try { return JSON.parse(localStorage.getItem("brbTitleLinks_v1") || "{}"); } catch { return {}; }
  });
  useEffect(() => { try { localStorage.setItem("brbTitleLinks_v1", JSON.stringify(titleLinks)); } catch { /* ignore */ } }, [titleLinks]);

  useEffect(() => {
    fetch(`${BASE}/gcd_notfound.json`).then(r => r.ok ? r.json() : [])
      .then((a: string[]) => setNotInGcd(new Set(a))).catch(() => {});
    fetch(`${BASE}/fandom_unresolved.json`).then(r => r.ok ? r.json() : [])
      .then((a: { title: string; issue: string; reason: string }[]) => setUnresolved(Array.isArray(a) ? a : [])).catch(() => {});
    fetch(`${BASE}/fandom_links.json`).then(r => r.ok ? r.json() : {})
      .then((o: Record<string, string>) => setFandomLinks(o && typeof o === "object" ? o : {})).catch(() => {});
    fetch(`${BASE}/volume_clashes.json`).then(r => r.ok ? r.json() : [])
      .then((a: VC[]) => setVcRaw(Array.isArray(a) ? a : [])).catch(() => {});
    fetch(`${BASE}/confirmed_variants.json`).then(r => r.ok ? r.json() : [])
      .then((a: string[]) => setVariantDone(new Set(Array.isArray(a) ? a : []))).catch(() => {});
    // Dec 6: + series the name lookup (brb_series_resolve.py) found several wiki matches for
    Promise.all([`${BASE}/series_match.json`, `${BASE}/series_resolve_ambiguous.json`]
      .map(u => fetch(u).then(r => r.ok ? r.json() : []).catch(() => [])))
      .then(([a, b]: SeriesMatch[][]) => {
        const main = Array.isArray(a) ? a : [];
        const seen = new Set(main.map(m => m.key));
        setSeriesMatch([...main, ...(Array.isArray(b) ? b : []).filter(m => !seen.has(m.key))]);
      }).catch(() => {});
    fetch(`${BASE}/reclaim_covers.json`).then(r => r.ok ? r.json() : {})
      .then((o: Record<string, { url: string; large: string }>) => setRcCovers(o && typeof o === "object" ? o : {})).catch(() => {});
    fetch(`${BASE}/open_items.json`).then(r => r.ok ? r.json() : null)
      .then((o: OpenItems | null) => setOpenItems(o && Array.isArray(o.items) ? { items: o.items, tasks: o.tasks || [] } : null)).catch(() => {});
    fetch(`${BASE}/reclaim_restored.json`).then(r => r.ok ? r.json() : null)
      .then((o: Restored | null) => setRestoredData(o && Array.isArray(o.restored) ? o : null)).catch(() => {});
    fetch(`${BASE}/reclaim_candidates.json`).then(r => r.ok ? r.json() : [])
      .then((a: Reclaim[]) => setReclaim(Array.isArray(a) ? a : [])).catch(() => {});
    fetch(`${BASE}/series_held_hints.json`).then(r => r.ok ? r.json() : {})
      .then((o: Record<string, { hint: "better" | "stale"; fandom?: string; why: string }>) => setHeldHints(o && typeof o === "object" ? o : {})).catch(() => {});
    fetch(`${BASE}/series_held.json`).then(r => r.ok ? r.json() : [])
      .then((a: SeriesHeld[]) => setSeriesHeld(Array.isArray(a) ? a : [])).catch(() => {});
    fetch(`${BASE}/series_map.json`).then(r => r.ok ? r.json() : {})
      .then((o: Record<string, unknown>) => setSeriesMapped(o && typeof o === "object" ? o : {})).catch(() => {});
    fetch(`${BASE}/arc_conflicts.json`).then(r => r.ok ? r.json() : [])
      .then((a: ArcConflict[]) => setArcConflicts(Array.isArray(a) ? a : [])).catch(() => {});
    loadOverrides().then(setOverrides);
    fetch(`${BASE}/resolved_flags.json`).then(r => r.ok ? r.json() : {})
      .then((o: Record<string, string[]>) => setResolvedFlags(o && typeof o === "object" ? o : {})).catch(() => {});
    coversReady().then(() => setCoversLoaded(true));
  }, []);
  useEffect(() => { try { localStorage.setItem("brbCoverGuessDismiss_v1", JSON.stringify([...cgDismiss])); } catch { /* ignore */ } }, [cgDismiss]);

  // All comics that have ≥1 problem (computed once).
  const flaggedAll = useMemo(() => {
    const rows: { c: Comic; id: string; problems: ProblemId[] }[] = [];
    for (const c of comics) {
      if (isOverridden(overrides, c)) continue;   // Dec 13: a Fandom link owns this book - off Data Fix for good
      const id = comicId(c);
      let ps = problemsFor(c, x => hasVariantCover(x as never));
      if (notInGcd.has(id)) ps.push("not-in-gcd");
      if (coversLoaded && coverUrlSync(c) === null) ps.push("no-cover");
      else if (coversLoaded && needsDataFix(c)) ps.push("cover-no-data");
      // Triage memory: any problem you've already resolved on this book (from the
      // committed resolved_flags.json, rebuilt from all your exports) is dropped so
      // it never re-asks. variantDone covers legacy CC1 confirmations too.
      const rf = [...(resolvedFlags[id] || []), ...(resolvedFlags[`#${String((c as { Entry?: string }).Entry ?? "").trim()}`] || [])];
      if (rf.length) ps = ps.filter(p => !rf.includes(p));   // Dec 13: matched by entry # too (survives renames)
      if (variantDone.has(id)) ps = ps.filter(p => p !== "likely-variant");
      if (ps.length) rows.push({ c, id, problems: ps });
    }
    return rows;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notInGcd, coversLoaded, variantDone, resolvedFlags, overrides]);
  // Dec 21 (Robert): the "Foil Cover (verify issue)" books live in their own section, not in the problem lists
  const foilRows = useMemo(() => flaggedAll.filter(r => isFoilCover(r.c)), [flaggedAll]);
  const flagged = useMemo(() => flaggedAll.filter(r => !isFoilCover(r.c)), [flaggedAll]);

  const flaggedRef = useRef(flagged);
  flaggedRef.current = flagged;
  // Books per title on the page — sections list the biggest runs first (Nov 20), so one
  // link on a big run extrapolates across the most issues.
  const titleCount = useMemo(() => {
    const m = new Map<string, number>();
    for (const f of flagged) { const t = (f.c.Title || "").trim(); m.set(t, (m.get(t) || 0) + 1); }
    return m;
  }, [flagged]);
  const byRun = useCallback((a: Comic, b: Comic) =>
    (titleCount.get((b.Title || "").trim()) || 0) - (titleCount.get((a.Title || "").trim()) || 0) ||
    (a.Title || "").localeCompare(b.Title || "") || issueNum(a.Issue) - issueNum(b.Issue), [titleCount]);

  // Books that are flagged AND already carry a Fandom-sourced cover — a Fandom
  // link resolved their image, yet they still read as a problem. Those are the
  // most likely duplication / mislabel errors (like the Wildcats V3.0 dupes), so
  // gather them into one collapsible section for a focused review.
  const fandomLinked = useMemo(() => {
    void coversLoaded; // recompute once covers.json has loaded
    return flagged.filter(f =>
      /fandom/i.test(coverSourceSync(f.c) || "") && coverUrlSync(f.c) !== null &&
      // Only keep books with a REAL (non-informational) problem. A book whose only
      // flag is "not-in-gcd" (info) isn't a dup/mislabel — it just isn't catalogued,
      // and a Fandom link never clears it, so it used to live here forever.
      f.problems.some(p => !INFO_PROBLEMS.has(p)) &&
      // Once you've queued a fix for it, it's handled — drop it from the review.
      !fixes.has(f.id)).sort((a, b) => byRun(a.c, b.c));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flagged, coversLoaded, fixes, byRun]);

  // ── Title consistency (client-side, mirrors validator Check 12) ──────────────
  const titleGroups = useMemo(() => {
    const g: Record<string, Map<string, number>> = {};
    for (const c of comics) {
      const t = (c.Title || "").trim(); if (!t) continue;
      const k = normTitleKey(t);
      (g[k] ||= new Map()).set(t, (g[k].get(t) || 0) + 1);
    }
    return g;
  }, []);
  // Exact titles that already carry a Fandom-sourced cover (exact-key match, no
  // normalized fallback) — so each split spelling shows whether IT holds the link.
  const fandomTitles = useMemo(() => {
    void coversLoaded;
    const s = new Set<string>();
    for (const c of comics) {
      const src = coverSourceSync(c);
      if (src && /fandom|wikia/i.test(src)) s.add((c.Title || "").trim());
    }
    return s;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coversLoaded]);
  // Same series, split spellings → mergeable. `linked` = this exact spelling
  // already has a Fandom cover (keep it, or let a pasted link override).
  const collisions = useMemo(() =>
    Object.entries(titleGroups).filter(([, m]) => m.size > 1)
      .map(([key, m]) => ({ key, spellings: [...m.entries()].map(([t, n]) => ({ t, n, linked: fandomTitles.has(t) })).sort((a, b) => b.n - a.n) }))
      .sort((a, b) => a.spellings[0].t.localeCompare(b.spellings[0].t)),
    [titleGroups, fandomTitles]);
  // Near-identical (may be distinct series) → review only.
  const fuzzy = useMemo(() => {
    const keys = Object.keys(titleGroups).sort();
    const stripTail = (s: string) => s.replace(/\s*\d+$/, "").trim();
    const out: { a: string; b: string }[] = [];
    for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) {
      const a = keys[i], b = keys[j];
      if (Math.abs(a.length - b.length) > 4) continue;
      if ((stripTail(a) !== a || stripTail(b) !== b) && stripTail(a) === stripTail(b)) continue;
      if (simRatio(a, b) >= 0.94) out.push({ a: [...titleGroups[a].keys()][0], b: [...titleGroups[b].keys()][0] });
    }
    return out;
  }, [titleGroups]);
  // Match a Fandom-fill-unresolved record (title/issue) back to its inventory row,
  // so the user can still paste a link for it and it saves through the pipeline.
  // Covers to jog the memory: a series' own books, ones with a cover first, lowest issue first.
  const byTitle = useMemo(() => {
    const g = new Map<string, Comic[]>();
    for (const c of comics) { const t = (c.Title || "").trim(); if (!g.has(t)) g.set(t, []); g.get(t)!.push(c); }
    const n = (x: unknown) => { const v = parseFloat(String(x ?? "").replace(/^#/, "")); return Number.isFinite(v) ? v : 1e9; };
    for (const list of g.values()) list.sort((a, b) => n(a.Issue) - n(b.Issue));
    return g;
  }, []);
  const coversFor = useCallback((title: string, vol?: string, max = 4) => {
    const all = byTitle.get((title || "").trim()) || [];
    const pool = vol ? all.filter(c => String(c.Volume || "1") === String(vol)) : all;
    const list = pool.length ? pool : all;
    return [...list.filter(c => coverUrlSync(c)), ...list.filter(c => !coverUrlSync(c))].slice(0, max);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [byTitle, coversLoaded]);
  const strip = (list: Comic[], w = 54) => list.length > 0 && (
    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
      {list.map((c, i) => (
        <div key={i} style={{ textAlign: "center", width: w }}>
          <CoverImage comic={c} width={w} height={Math.round(w * 1.5)} style={{ borderRadius: 3 }} onClick={large => setCoverModal({ comic: c, large })} />
          <div style={{ fontSize: "0.68rem", color: "var(--muted2,#aaa)" }}>#{c.Issue}</div>
        </div>
      ))}
    </div>
  );
  const comicByKey = useMemo(() => {
    const m = new Map<string, Comic>();
    for (const c of comics) {
      const k = normTitleKey(c.Title || "") + "|||" + String(c.Issue ?? "").replace(/^#/, "");
      if (!m.has(k)) m.set(k, c);
    }
    return m;
  }, []);
  // Index previously-found Fandom links by exact lowercase title → the single
  // confirmed volume + page stem + wiki base, but ONLY for titles that map to one
  // volume (a title spanning several volumes can't be extrapolated safely — that's
  // the Avengers-clobber trap). Parsed straight from the URL path, no fetch.
  const linkIndex = useMemo(() => {
    const vols: Record<string, Set<string>> = {};
    const stem: Record<string, { base: string; stem: string }> = {};
    for (const [k, url] of Object.entries(fandomLinks)) {
      const t = (k.split("|||")[0] || "").trim().toLowerCase();
      const m = (url || "").match(/\/wiki\/(.+?)_Vol_(\d+)(?:_|$)/);
      if (!t || !m) continue;
      (vols[t] ||= new Set()).add(m[2]);
      stem[t] = { base: (url.split("/wiki/")[0] || ""), stem: m[1] };
    }
    const out: Record<string, { vol: string; base: string; stem: string }> = {};
    for (const t of Object.keys(vols)) {
      if (vols[t].size === 1) out[t] = { vol: [...vols[t]][0], ...stem[t] };
    }
    return out;
  }, [fandomLinks]);

  // Cover guesses: every no-cover book whose title has a single-volume sibling
  // link → construct a candidate Fandom URL. `confident` = the page stem matches
  // the inventory title (low risk); otherwise it's a different-named page (the
  // "skipped" tier — e.g. a Mighty Thor row pointing at a Mortal Thor page), shown
  // with a warning so you verify before accepting.
  const coverGuesses = useMemo(() => {
    const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    const rows: { c: Comic; id: string; url: string; pageName: string; confident: boolean }[] = [];
    for (const f of flagged) {
      if (!f.problems.includes("no-cover")) continue;
      if (cgDismiss.has(f.id) || fixes.has(f.id)) continue;     // linked anywhere on the page -> gone
      const idx = linkIndex[(f.c.Title || "").trim().toLowerCase()];
      if (!idx) continue;
      const iss = String(f.c.Issue ?? "").replace(/^#/, "").trim();
      if (!iss) continue;
      const url = `${idx.base}/wiki/${idx.stem}_Vol_${idx.vol}_${encodeURIComponent(iss)}`;
      const pageName = idx.stem.replace(/_/g, " ");
      const it = norm(f.c.Title || ""), st = norm(pageName);
      const confident = it === st || it.includes(st) || st.includes(it);
      rows.push({ c: f.c, id: f.id, url, pageName, confident });
    }
    rows.sort((a, b) => Number(b.confident) - Number(a.confident) || byRun(a.c, b.c));
    return rows;
  }, [flagged, linkIndex, cgDismiss, fixes, byRun]);
  const yearConflicts = useMemo(() => {
    const out: { c: Comic; id: string; y: YC }[] = [];
    for (const y of ycRaw) {
      for (const c of comics) {
        if ((c.Title || "").trim() !== y.title || String(c.Issue ?? "").replace(/^#/, "").trim() !== String(y.issue)) continue;
        if (String(c.Volume || "1") !== String(y.vol) || parseInt(String(c.Year || ""), 10) !== y.sheet_year) continue;
        const id = comicId(c);
        if (fixes.has(id) || ycDismiss.has(id)) continue;
        out.push({ c, id, y });
      }
    }
    return out;
  }, [ycRaw, ycDismiss, fixes]);
  const volClashes = useMemo(() => {
    const out: { c: Comic; id: string; v: VC }[] = [];
    for (const v of vcRaw) {
      const c = comics.find(k => (k.Title || "").trim() === v.title && String(k.Issue ?? "").replace(/^#/, "").trim() === String(v.issue)
        && String(k.Volume || "1") === String(v.vol) && String(k.Box ?? "") === v.box);
      if (!c) continue;
      const id = comicId(c);
      if (fixes.has(id) || vcDismiss.has(id)) continue;
      out.push({ c, id, v });
    }
    return out;
  }, [vcRaw, vcDismiss, fixes]);
  const volCollisions = useMemo(() => {
    const g = new Map<string, Comic[]>();
    for (const c of comics) {
      const k = `${(c.Title || "").trim()}|||${String(c.Issue ?? "").replace(/^#/, "").trim()}|||${String(c.Volume || "1")}`;
      (g.get(k) || g.set(k, []).get(k)!).push(c);
    }
    const out: { key: string; title: string; issue: string; vol: string; span: number; books: Comic[] }[] = [];
    for (const [k, books] of g) {
      if (books.length < 2 || ccDismiss.has(k)) continue;
      const ys = books.map(b => parseInt(String(b.Year || ""), 10)).filter(y => !isNaN(y));
      if (ys.length < 2 || Math.max(...ys) - Math.min(...ys) < 3) continue;
      if (books.every(b => fixes.has(comicId(b)))) continue;
      const [title, issue, vol] = k.split("|||");
      out.push({ key: k, title, issue, vol, span: Math.max(...ys) - Math.min(...ys),
                 books: [...books].sort((a, b) => parseInt(String(a.Year), 10) - parseInt(String(b.Year), 10)) });
    }
    return out.sort((a, b) => b.span - a.span || a.title.localeCompare(b.title));
  }, [ccDismiss, fixes]);
  const ccFind = (c: Comic) => {
    const id = comicId(c);
    setCcGuess(g => ({ ...g, [id]: "…" }));
    return guessFandom(c).then(r => setCcGuess(g => ({ ...g, [id]: r }))).catch(() => setCcGuess(g => ({ ...g, [id]: null })));
  };
  // Dec 8: "Find all" - every Marvel/DC copy on the card not yet asked or queued, 3 at a time (gentle on the wiki)
  const [ccBusy, setCcBusy] = useState<{ done: number; of: number } | null>(null);
  const ccFindAll = async () => {
    const todo = volCollisions.flatMap(g => g.books).filter(c => /marvel|^dc\b|dc comics/i.test(c.Publisher || "")
      && !fixes.has(comicId(c)) && ccGuess[comicId(c)] === undefined);
    if (!todo.length) return;
    setCcBusy({ done: 0, of: todo.length });
    for (let i = 0; i < todo.length; i += 3) {
      await Promise.all(todo.slice(i, i + 3).map(ccFind));
      setCcBusy({ done: Math.min(i + 3, todo.length), of: todo.length });
    }
    setCcBusy(null);
  };
  // Fandom-fill unresolved, minus books already linked anywhere on the page; biggest runs first.
  const openUnresolved = useMemo(() => {
    const withC = unresolved.map(u => ({ u, c: comicByKey.get(normTitleKey(u.title) + "|||" + String(u.issue).replace(/^#/, "")) }));
    return withC.filter(x => !x.c || !fixes.has(comicId(x.c)))
      .sort((a, b) => (a.c && b.c) ? byRun(a.c, b.c) : a.u.title.localeCompare(b.u.title)).map(x => x.u);
  }, [unresolved, comicByKey, fixes, byRun]);

  const mergeQueuedCount = Object.keys(titleMerges).filter(k => titleMerges[k]).length;
  // Export a persistent title_aliases map (normKey -> {canonical, source}). The
  // pipeline merges it into title_aliases.json and re-applies it every brb_all,
  // so the merge is permanent — a later intake that re-splits self-heals.
  const exportTitleAliases = useCallback(() => {
    const out: Record<string, { canonical: string; source: string }> = {};
    for (const [k, canonical] of Object.entries(titleMerges)) {
      if (!canonical) continue;
      out[k] = { canonical, source: titleLinks[k] || "" };
    }
    if (!Object.keys(out).length) { alert("Nothing chosen — paste a Fandom link or click a spelling to keep first."); return; }
    const blob = new Blob([JSON.stringify(out, null, 2)], { type: "application/json" });
    void saveFile(blob, `title_aliases_${todayStr().replace(/-/g, "")}.json`);
  }, [titleMerges, titleLinks]);
  const setLink = useCallback((key: string, url: string) => {
    setTitleLinks(prev => ({ ...prev, [key]: url }));
    const canon = canonicalFromFandom(url);
    if (canon) setTitleMerges(prev => ({ ...prev, [key]: canon }));  // link is truth
  }, []);

  // Self-prune: once a resolution has been applied + reingested, its comic no
  // longer has that problem, so it drops out of `flagged`. Remove those stale
  // records so the counters and the export reflect only outstanding work.
  useEffect(() => {
    const ids = new Set(flagged.map(f => f.id));
    setFixes(prev => {
      let changed = false;
      const next = new Map(prev);
      // Keep link records (fandom/image) even for non-flagged books — the user
      // pasted them to apply (unresolved / too-new rows). Only prune stale
      // 'solution' records whose underlying problem is gone.
      for (const [id, rec] of [...next]) if (!ids.has(id) && rec.kind === "solution" && !["arc-conflict", "series-match", "reclaim"].includes(rec.problem as string)) { next.delete(id); changed = true; }
      if (changed) saveFixes(next);
      return changed ? next : prev;
    });
  }, [flagged]);

  // Actionable = rows with at least one non-informational problem. The header
  // progress, the "to go" number and the "all" view all track actionable work;
  // informational flags (not-in-gcd) are browsable via their chip but never
  // inflate the count.
  const actionableRows = useMemo(
    () => flagged.filter(f => f.problems.some(p => !INFO_PROBLEMS.has(p))), [flagged]);
  const totalProblems = actionableRows.length;
  const resolvedCount = useMemo(() => actionableRows.filter(f => fixes.has(f.id)).length, [actionableRows, fixes]);
  const remaining = totalProblems - resolvedCount;
  // share of the WHOLE collection still needing a fix - green under 3%, amber under 10%
  const share = comics.length ? (remaining / comics.length) * 100 : 0;
  const sharePct = share < 10 ? share.toFixed(1) : Math.round(share).toString();
  const shareGrad = share < 3 ? "linear-gradient(135deg,#22c55e,#06b6d4)"
    : share < 10 ? "linear-gradient(135deg,#f59e0b,#ec4899)" : "linear-gradient(135deg,#ef4444,#a855f7)";
  // Dec 24 (Robert): "Health by problem" pies - every book, per field: correct / suspect (needs a look) / wrong (open fix)
  const [hpOpen, setHpOpen] = useState(false);
  const healthPies = useMemo(() => {
    const open = new Map<ProblemId, number>();
    for (const f of flagged) if (!fixes.has(f.id)) for (const p of f.problems) open.set(p, (open.get(p) || 0) + 1);
    const g = (p: ProblemId) => open.get(p) || 0;
    const caOnly = coversLoaded ? comics.filter(c => !needsDataFix(c) && missingData(c).includes("cover artist")).length : 0;
    const total = comics.length;
    return [
      { name: "Publication date", wrong: g("no-date"), suspect: g("date-conflict"), w: "no date", s: "date disagrees with year" },
      { name: "Year", wrong: g("no-year"), suspect: eraOpen.length, w: "blank / bad year", s: "year looks impossible" },
      { name: "Volume", wrong: g("no-volume"), suspect: g("not-in-gcd"), w: "no volume", s: "not in GCD (unverified)" },
      { name: "Cover", wrong: g("no-cover"), suspect: g("likely-variant"), w: "no cover", s: "likely the wrong variant" },
      { name: "Credits & data", wrong: g("cover-no-data"), suspect: caOnly, w: "credits / date blank", s: "only cover artist blank" },
    ].map(x => ({ ...x, correct: Math.max(0, total - x.wrong - x.suspect), total }));
  }, [flagged, fixes, eraOpen, coversLoaded]);
  const pct = totalProblems ? Math.round((resolvedCount / totalProblems) * 100) : 100;

  // Per-problem remaining counts.
  const counts = useMemo(() => {
    const m: Record<string, number> = {};
    for (const f of flagged) {
      if (fixes.has(f.id)) continue;
      for (const p of f.problems) m[p] = (m[p] || 0) + 1;
    }
    return m;
  }, [flagged, fixes]);
  // ▲▼– per category vs the previous deploy (same store as the homepage; Nov 24).
  // Recorded only once covers have loaded, so a half-loaded page never becomes the baseline.
  const [dfPrev, setDfPrev] = useState<Record<string, number>>({});
  const [dfPrevReady, setDfPrevReady] = useState(false);
  useEffect(() => {
    if (!coversLoaded) return;
    const now: Record<string, number> = { dfTotal: remaining };
    PROBLEMS.forEach(p => { if (!p.info) now[`df:${p.id}`] = counts[p.id] || 0; });
    setDfPrev(deployPrev(now));
    setDfPrevReady(true);
  }, [coversLoaded, counts, remaining]);

  // Groups: problem → TITLE → [issues], only unresolved & matching filter.
  // Grouped by title (series) so you can clear one book at a time — fix one
  // issue and its siblings are right there; the back-end extrapolation fills
  // the rest of the run from the confirmed series+volume.
  const groups = useMemo(() => {
    const visibleProblems = activeProblem === "all"
      ? PROBLEMS.filter(p => !p.info).map(p => p.id)   // info groups only when their chip is picked
      : [activeProblem];
    // Dec 28 (Robert): "collapse together any books where one link solves multiple problems" - in the All view a book
    // shows ONCE (its first section), tagged with every problem its one link clears. Keyed by the book's own id
    // + volume + year, so two volumes of the same #N in one box stay separate; one answer already clears every section.
    const seen = new Set<string>();
    const dedupe = activeProblem === "all";
    return visibleProblems.map(pid => {
      const bk = (f: { id: string; c: Comic }) => `${f.id}|${f.c.Volume || "1"}|${String(f.c.Year || "").slice(0, 4)}`;
      const rows = flagged.filter(f => f.problems.includes(pid) && !fixes.has(f.id) && !(dedupe && seen.has(bk(f))));
      const byTitle = new Map<string, { c: Comic; id: string; also: ProblemId[] }[]>();
      for (const r of rows) {
        if (dedupe) seen.add(bk(r));
        const key = (r.c.Title || "—").trim() || "—";
        const also = dedupe ? r.problems.filter(p => p !== pid && LINK_FIXES.has(p)) : [];
        (byTitle.get(key) ?? byTitle.set(key, []).get(key)!).push({ c: r.c, id: r.id, also });
      }
      // Alphabetical by title so you move top-to-bottom; issues ascending within.
      const pubs = [...byTitle.entries()].sort((a, b) =>
        sortByCount ? (b[1].length - a[1].length || a[0].localeCompare(b[0])) : a[0].localeCompare(b[0])
      ).map(([pub, items]) => {
        items.sort((a, b) => issueNum(a.c.Issue) - issueNum(b.c.Issue));
        return { pub, items };
      });
      return { pid, problem: PROBLEM_MAP[pid], count: rows.length, pubs };
    }).filter(g => g.count > 0);
  }, [flagged, fixes, activeProblem, sortByCount]);

  // Arc-name conflicts still open: not decided here, not remembered as "keep", and
  // not already changed in the data (Comic Vine name applied / a new Fandom source).
  const comicIndex = useMemo(() => new Map(comics.map(c => [comicId(c), c])), []);
  const openArcConflicts = useMemo(() => arcConflicts.map(a => ({ a, c: comicIndex.get(a.id) })).filter(({ a, c }) => {
    if (fixes.has(`${a.id}|||arc`)) return false;
    if ((resolvedFlags[a.id] || []).includes("arc-conflict")) return false;
    const cur = c as (Comic & { Story_Arc?: string; Arc_Source?: string }) | undefined;
    if (cur?.Story_Arc && cur.Story_Arc === cleanArc(a.cv.name)) return false;
    if (cur?.Arc_Source && a.fandom.source && cur.Arc_Source !== a.fandom.source) return false;
    return true;
  }), [arcConflicts, comicIndex, fixes, resolvedFlags]);

  // Held: a bulk "map all green" pick whose Fandom name doesn't fit your title - needs a
  // one-by-one yes/no. A fresh decision other than a bulk "map:" clears it.
  const openHeld = useMemo(() => seriesHeld.filter(h => heldHints[h.key]?.hint !== "stale").filter(h => {
    const f = fixes.get(`${h.key}|||series`) as unknown as { value?: string } | undefined;
    const v = String(f?.value || ""); return !v || v.startsWith("map:");
  }), [seriesHeld, fixes, heldHints]);
  // Reclaim: books that dropped out of the inventory (history scan, Nov 19). A click
  // records Still own / Sold and the book leaves the list; Export carries the answers.
  // Restored books (Nov 19 reclaim): looked up LIVE by entry number, so a book leaves
  // "Needs a box" as soon as its Box # is no longer UNKNOWN in the deployed data.
  const restored = useMemo(() => {
    if (!restoredData) return null;
    const byEntry = new Map(comics.map(c => [String((c as { Entry?: string }).Entry ?? ""), c]));
    const rows = restoredData.restored.map(r => ({ ...r, c: byEntry.get(String(r.entry)) }))
      .filter((r): r is { entry: string; old: string; dropped: string; c: Comic } => !!r.c);
    const k = (c: Comic) => `${c.Title}|||${String(c.Issue).replace(/^#/, "")}|||${c.Volume || "1"}`;
    const n = new Map<string, number>();
    rows.forEach(r => n.set(k(r.c), (n.get(k(r.c)) || 0) + 1));
    const isUnknown = (c: Comic) => /^UNKNOWN/i.test(String(c.Box || ""));
    return { rows, unknown: rows.filter(r => isUnknown(r.c)), copies: rows.filter(r => (n.get(k(r.c)) || 0) > 1),
             placed: rows.filter(r => !isUnknown(r.c)) };
  }, [restoredData]);
  const openReclaim = useMemo(() => reclaim.filter(r => !fixes.has(`reclaim|||${r.id}`)), [reclaim, fixes]);
  const reclaimDone = useMemo(() => {
    let own = 0, sold = 0;
    for (const r of reclaim) { const f = fixes.get(`reclaim|||${r.id}`) as unknown as { value?: string } | undefined; if (f?.value === "own") own++; else if (f?.value === "sold" || f?.value === "same") sold++; }
    return { own, sold, t1: openReclaim.filter(r => r.tier !== 2).length, t2: openReclaim.filter(r => r.tier === 2).length };
  }, [reclaim, fixes, openReclaim]);
  const reclaimGroups = useMemo(() => {
    const g = new Map<string, Reclaim[]>();
    for (const r of openReclaim) { if ((r.tier === 2 ? 2 : 1) !== rcTier) continue; if (!g.has(r.title)) g.set(r.title, []); g.get(r.title)!.push(r); }
    const num = (x: string) => { const n = parseFloat(x); return Number.isFinite(n) ? n : 1e9; };
    return [...g.entries()].map(([t, rows]) => [t, rows.sort((a, b) => num(a.issue) - num(b.issue))] as const)
      .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  }, [openReclaim, rcTier]);
  const rcComic = (r: Reclaim) => ({ Title: r.title, Issue: r.issue, Year: r.year, Publisher: r.pub, Volume: r.vol, Box: r.box } as unknown as Comic);
  const rcCover = (r: Reclaim, w: number) => {
    const rec = rcCovers[r.id];
    return rec
      ? <img src={rec.url} alt={`${r.title} #${r.issue}`} loading="lazy" width={w} height={Math.round(w * 1.5)}
          style={{ width: w, height: Math.round(w * 1.5), display: "block", overflow: "hidden", flexShrink: 0, fontSize: 0, objectFit: "contain", borderRadius: 4, cursor: "zoom-in", background: "#0d0d12" }}
          onClick={() => setCoverModal({ comic: rcComic(r), large: rec.large })} />
      : <CoverImage comic={rcComic(r)} width={w} height={Math.round(w * 1.5)} style={{ borderRadius: 4 }}
          onClick={large => setCoverModal({ comic: rcComic(r), large })} />;
  };
  const decideReclaim = useCallback((list: Reclaim[], value: "own" | "sold" | "same") => {
    const at = new Date().toISOString();
    setFixes(prev => {
      const n = new Map(prev);
      for (const r of list) {
        const id = `reclaim|||${r.id}`;
        n.set(id, { id, title: r.title, issue: r.issue, box: r.box, problem: "reclaim", kind: "solution", value, at,
                    year: r.year, vol: r.vol, pub: r.pub, entry: r.id, dropped: r.dropped, tier: r.tier } as unknown as FixRecord);
      }
      saveFixes(n); return n;
    });
    setRcUndo(u => [...u.slice(-19), list.map(r => `reclaim|||${r.id}`)]);
    setMeta(bumpStreak()); setPop(p => p + 1);
  }, []);
  const undoReclaim = useCallback(() => {
    setRcUndo(u => {
      const last = u[u.length - 1]; if (!last) return u;
      setFixes(prev => { const n = new Map(prev); for (const id of last) n.delete(id); saveFixes(n); return n; });
      return u.slice(0, -1);
    });
  }, []);
  const openSeries = useMemo(() => seriesMatch.filter(m => !fixes.has(`${m.key}|||series`) && !(m.key in seriesMapped)), [seriesMatch, fixes, seriesMapped]);
  const decideSeries = useCallback((list: SeriesMatch[], valueFor: (m: SeriesMatch) => string | null) => {
    const at = new Date().toISOString();
    setFixes(prev => {
      const n = new Map(prev);
      for (const m of list) {
        const value = valueFor(m); if (!value) continue;
        const id = `${m.key}|||series`;
        n.set(id, { id, title: m.title, issue: m.vol, box: "", problem: "series-match", kind: "solution", value, at, vol: m.vol, wiki: m.wiki } as unknown as FixRecord);
      }
      saveFixes(n); return n;
    });
    setMeta(bumpStreak()); setPop(p => p + 1);
  }, []);

  const resolve = useCallback((c: Comic, id: string, problem: ProblemId, kind: FixKind, value: string) => {
    // Shorthand in the link box ("Vol_8_18" or "Vol 8 18") -> the full Marvel/DC Fandom URL
    // for this book's title, so a typed volume+issue isn't silently ignored.
    if (kind === "fandom" && !/^https?:\/\//i.test(value)) {
      const sm = value.trim().match(/^Vol[_\s]*(\d+)[_\s]+(\S+)$/i);
      const pub = (c.Publisher || "").toLowerCase();
      const host = pub.includes("marvel") ? "marvel.fandom.com" : (pub === "dc" || pub.startsWith("dc ") || pub.includes("dc comics")) ? "dc.fandom.com" : "";
      if (sm && host) {
        const t = (c.Title || "").trim().replace(host.startsWith("marvel") ? /^The\s+/i : /^$/, "");
        value = `https://${host}/wiki/${encodeURIComponent(t.replace(/ /g, "_")).replace(/%3A/g, ":").replace(/%2F/g, "/").replace(/%27/g, "'")}_Vol_${sm[1]}_${sm[2]}`;
      }
    }
    // A confirmed cover-buy variant also sets the cover flag (kind "variant")
    // so it shows in the cover audit / export, not just the data-fix export.
    if (value === "confirm-variant") {
      setCoverFlagKind({ Title: c.Title, Issue: c.Issue, Box: c.Box,
        Cover_Artist: c.Cover_Artist, Publisher: c.Publisher, Year: c.Year }, "variant");
    }
    const at = new Date().toISOString();
    const rec: FixRecord = { id, title: c.Title, issue: String(c.Issue ?? ""), box: c.Box ?? "", problem, kind, value, at,
                             year: String(c.Year ?? "").slice(0, 4), vol: String(c.Volume ?? "") };
    // One Fandom link clears the book EVERYWHERE on the page (Nov 20):
    //  · other copies of the same book (same title + issue + volume, other boxes) get the same
    //    link - it is the same book, so it applies to them too;
    //  · the other open issues of the same title + volume get the link with the issue number
    //    swapped ("auto": the Mac treats it as a guess - never changes Volume, stays year-checked,
    //    a dead page just skips). Everything they touch leaves the page.
    const extra: FixRecord[] = [];
    if (kind === "fandom" && /^https?:\/\//i.test(value)) {
      const iss = String(c.Issue ?? "").replace(/^#/, "").trim();
      const vol = String(c.Volume || "1");
      const tk = normTitleKey(c.Title || "");
      for (const o of comics) {
        const oid = comicId(o);
        if (oid === id || normTitleKey(o.Title || "") !== tk || String(o.Volume || "1") !== vol) continue;
        // Dec 21: a "?file=<variant>" link is about THIS copy's cover - your other copy may be the regular one.
        // Dec 21 (P1, fake dupes): "same Title + Issue + Vol" is NOT the same book - the 1984 Transformers #1 link was
        // copied onto the 2023 Skybound #1 (both said Vol 1) and turned it into a fake duplicate. Only a copy with the
        // same year (+-1) and the same publisher family gets the link too.
        const yr = (x: Comic) => parseInt(String(x.Year || "").slice(0, 4), 10);
        const pubFam = (x: Comic) => (/marvel/i.test(x.Publisher || "") ? "marvel" : /^dc|vertigo|wildstorm/i.test(x.Publisher || "") ? "dc"
          : /image|skybound/i.test(x.Publisher || "") ? "image" : String(x.Publisher || "").toLowerCase().split(/\s/)[0]);
        const sameBook = Math.abs(yr(o) - yr(c)) <= 1 && pubFam(o) === pubFam(c);
        if (String(o.Issue ?? "").replace(/^#/, "").trim() === iss && !/[?&]file=/i.test(value) && sameBook)
          extra.push({ id: oid, title: o.Title, issue: String(o.Issue ?? ""), box: o.Box ?? "", problem, kind, value, at,
                       year: String(o.Year ?? "").slice(0, 4), vol: String(o.Volume ?? "") });
      }
      const m = value.match(/^(https?:\/\/[^?#]+?_Vol_\d+)_([^?#/]+)$/);
      if (m && decodeURIComponent(m[2]) === iss) {
        for (const f of flaggedRef.current) {
          const o = f.c, oi = String(o.Issue ?? "").replace(/^#/, "").trim();
          if (f.id === id || !oi || oi === iss || normTitleKey(o.Title || "") !== tk || String(o.Volume || "1") !== vol) continue;
          if (!/^[\d.]+$/.test(oi)) continue;               // only plain issue numbers extrapolate
          extra.push({ id: f.id, title: o.Title, issue: String(o.Issue ?? ""), box: o.Box ?? "", problem: "extrapolated",
                       kind, value: `${m[1]}_${encodeURIComponent(oi)}`, at, auto: true,
                       year: String(o.Year ?? "").slice(0, 4), vol: String(o.Volume ?? "") });
        }
      }
    }
    const ids = [id, ...extra.map(e => e.id)];
    setLeaving(prev => { const n = new Set(prev); ids.forEach(x => n.add(x)); return n; });
    if (extra.length) setSpreadNote(`🔗 ${c.Title} #${String(c.Issue).replace(/^#/, "")}: link also queued for ${extra.length} more issue${extra.length === 1 ? "" : "s"} / copies — they left the page`);
    setTimeout(() => {
      setFixes(prev => {
        const n = new Map(prev); n.set(id, rec);
        for (const e of extra) if (!n.has(e.id)) n.set(e.id, e);   // never overwrite something you chose
        saveFixes(n); return n;
      });
      setLeaving(prev => { const n = new Set(prev); ids.forEach(x => n.delete(x)); return n; });
    }, 340);
    setMeta(bumpStreak());
    setSession(s => s + 1);
    setPop(p => p + 1);
  }, []);

  const undoAll = useCallback(() => {
    if (!confirm("Clear ALL your data-fix resolutions and show every problem again?")) return;
    localStorage.removeItem(LS_FIXES); setFixes(new Map());
  }, []);

  const exportFixes = useCallback(() => {
    const all = [...fixes.values()].map(stampEntry);   // Dec 13: entry # on every answer
    const blob = new Blob([JSON.stringify(all, null, 2)], { type: "application/json" });
    void saveFile(blob, `data-fixes-${todayStr()}.json`);
  }, [fixes]);

  const fandomSearch = (c: Comic) => {
    const yr = ((c as { Pub_Date?: string }).Pub_Date || "").slice(0, 4) || (c.Year || "").trim();
    const q = `${c.Title} ${c.Publisher || ""} #${c.Issue} ${yr} fandom comic book issue`.replace(/\s+/g, " ").trim();
    return `https://www.google.com/search?q=${encodeURIComponent(q)}`;
  };
  // Series-level Fandom guess for the Title cleanup rows (no issue — it's a whole
  // series), same idea as the per-book "Find on Fandom" link elsewhere.
  const fandomTitleSearch = (title: string) =>
    `https://www.google.com/search?q=${encodeURIComponent(`${title} fandom comic series wiki`)}`;

  // ── v2 (Nov 30): homepage look — rotating true facts + a "where to start" jump bar ──
  const ownFacts = useMemo(() => {
    const out: string[] = [];
    const open = PROBLEMS.filter(p => !p.info).map(p => ({ p, n: counts[p.id] || 0 })).filter(x => x.n > 0).sort((a, b) => b.n - a.n);
    if (open[0]) out.push(`The biggest job is "${open[0].p.label}" — ${open[0].n.toLocaleString()} books.`);
    if (open.length > 1) out.push(`${open.length} kinds of problem are open right now.`);
    out.push(`${(comics.length - remaining).toLocaleString()} of ${comics.length.toLocaleString()} books have nothing to fix.`);
    if (resolvedCount) out.push(`You've resolved ${resolvedCount.toLocaleString()} so far — ${pct}% of the list.`);
    if (meta.streak > 1) out.push(`🔥 ${meta.streak}-day streak. Keep it alive with one fix today.`);
    if (yearConflicts.length) out.push(`${yearConflicts.length} year conflicts are one click each — the wiki already has the right page.`);
    if (eraSharp.length) out.push(`${eraSharp.length} books have a year that can't be right (a creator or box says otherwise).`);
    if (locgData.length) out.push(`${locgData.length} books League of Comic Geeks couldn't find — usually a title or issue typo.`);
    return out.length ? out : ["Every flagged book is handled."];
  }, [counts, comics.length, remaining, resolvedCount, pct, meta.streak, yearConflicts.length, eraSharp.length, locgData.length]);
  const facts = useMixedFacts(ownFacts);   // Dec 14: + fresh comic facts
  const [factIdx, setFactIdx] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setFactIdx(i => i + 1), 6500);
    return () => clearInterval(t);
  }, []);
  const colRef = useRef<HTMLDivElement>(null);
  const [jumps, setJumps] = useState<{ name: string; n: string; i: number }[]>([]);
  useEffect(() => {
    const el = colRef.current; if (!el) return;
    const read = () => {
      const hds = [...el.querySelectorAll<HTMLElement>(":scope > section.df-group > .df-group-hd")];
      let list = hds.map((h, i) => ({
        name: (h.querySelector(".df-group-name")?.textContent || "").replace(/^[▾▸]\s*/, "").split(" — ")[0].trim(),
        n: (h.querySelector(".df-chip-n, .df-group-count")?.textContent || "").trim(),
        i, order: Number(getComputedStyle(h.parentElement as HTMLElement).order) || 0,
      }));
      // Dec 28 (Robert): "any 0 sections shouldn't appear" - a section whose count reads 0 is hidden, and comes back
      // by itself when its count rises (attribute writes don't retrigger this observer: it watches childList / text)
      hds.forEach((h, i) => {
        const sec = h.parentElement as HTMLElement;
        if (/^0(\D|$)/.test(list[i].n)) sec.setAttribute("data-empty", "1"); else sec.removeAttribute("data-empty");
      });
      list = list.filter(x => x.name && !/^0(\D|$)/.test(x.n)).sort((a, b) => a.order - b.order);
      setJumps(prev => JSON.stringify(prev) === JSON.stringify(list.map(({ name, n, i }) => ({ name, n, i }))) ? prev : list.map(({ name, n, i }) => ({ name, n, i })));
    };
    read();
    const mo = new MutationObserver(read);
    mo.observe(el, { childList: true, subtree: true, characterData: true });
    return () => mo.disconnect();
  }, []);
  const jumpTo = (i: number) => {
    const hd = colRef.current?.querySelectorAll<HTMLElement>(":scope > section.df-group > .df-group-hd")[i];
    if (!hd) return;
    if (hd.querySelector(".df-chev")?.textContent?.includes("▸")) hd.click();
    setTimeout(() => hd.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
  };

  return (
    <div className="df-v2">
      {boxday && <BoxDayRoute />}
      <style>{CSS}{WINS_CSS}{V2_CSS}</style>
      <div className="df-top">
        <div className="df-eyebrow">Data Fix · {new Date().toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" })}</div>
        <h1 className="df-big">Make the data honest.</h1>
        <p className="df-lede">Every book with a fixable problem, biggest job first. Fix one, it disappears and feeds the next pipeline run.</p>
        <button className="df-fixmode" onClick={() => navTo("fixmode")}>⚡ Fix mode — one book at a time, answers pre-filled, Y / N / S keys →</button>
      </div>
      <details className="df-hp" open={hpOpen} onToggle={e => setHpOpen((e.target as HTMLDetailsElement).open)}>
        <summary>🥧 Health by problem <span>correct · suspect · wrong, every book</span></summary>
        <div className="df-hp-legend">
          <span><i style={{ background: "#0aac23" }} />✓ Correct</span>
          <span><i style={{ background: "#fbb315" }} />? Suspect - needs a look</span>
          <span><i style={{ background: "#dc3c3d" }} />✗ Wrong - open on Data Fix</span>
        </div>
        <div className="df-hp-grid">
          {healthPies.map(x => {
            const a = x.total ? x.correct / x.total * 360 : 360, b = x.total ? (x.correct + x.suspect) / x.total * 360 : 360;
            const bg = `conic-gradient(#0aac23 0deg ${a}deg, #fbb315 ${a}deg ${b}deg, #dc3c3d ${b}deg 360deg)`;
            const pct = x.total ? (x.correct / x.total * 100).toFixed(1) : "100";
            return (
              <div className="df-hp-card" key={x.name}>
                <div className="df-hp-pie" style={{ background: bg }}
                  title={`${x.name}: ${x.correct.toLocaleString()} correct · ${x.suspect.toLocaleString()} suspect (${x.s}) · ${x.wrong.toLocaleString()} wrong (${x.w})`}>
                  <div className="df-hp-in">{pct}%</div>
                </div>
                <div className="df-hp-name">{x.name}</div>
                <table className="df-hp-t"><tbody>
                  <tr><td>✓ Correct</td><td>{x.correct.toLocaleString()}</td></tr>
                  <tr title={x.s}><td>? Suspect</td><td>{x.suspect.toLocaleString()}</td></tr>
                  <tr title={x.w}><td>✗ Wrong</td><td>{x.wrong.toLocaleString()}</td></tr>
                </tbody></table>
                <div className="df-hp-why">? {x.s} · ✗ {x.w}</div>
              </div>
            );
          })}
        </div>
      </details>
      <button className="df-fact" onClick={() => setFactIdx(i => i + 1)} title="Next fact">
        <span className="df-fact-eye">Did you know</span>
        <span className="df-fact-t" key={factIdx}>{facts[factIdx % facts.length]}</span>
        <span className="df-fact-n">tap for another</span>
      </button>
      <SessionCheer session={session} />

      {/* Hero: progress + streak */}
      <div className="df-hero">
        <div className="df-ring" style={{ background: `conic-gradient(#22c55e ${pct * 3.6}deg, var(--surface2) 0deg)` }}>
          <div className="df-ring-in"><span className="df-ring-pct">{pct}%</span><span className="df-ring-lbl">clean</span></div>
        </div>
        <div className="df-hero-mid">
          <div className="df-h1">Progress</div>
          <div className="df-bar"><div className="df-bar-fill" style={{ width: `${pct}%` }} /></div>
          <div className="df-counts-line">{resolvedCount.toLocaleString()} resolved · <b>{remaining.toLocaleString()}</b> to go</div>
        </div>
        <div className="df-streak">
          <div key={pop} className="df-streak-flame">🔥</div>
          <div className="df-streak-n">{meta.streak}</div>
          <div className="df-streak-lbl">day streak</div>
          <div className="df-today">{meta.todayCount} today{session ? ` · ${session} this session` : ""}</div>
        </div>
        {/* Perspective: the open problems as a share of the whole collection (Nov 26) */}
        <div className="df-share" title={`${remaining.toLocaleString()} of ${comics.length.toLocaleString()} books still need a fix`}>
          <div className="df-share-n" style={{ backgroundImage: shareGrad }}>{sharePct}%</div>
          <div className="df-streak-lbl">of the collection</div>
          <div className="df-today">{remaining.toLocaleString()} of {comics.length.toLocaleString()} books</div>
        </div>
      </div>

      {/* Wins since your last visit (Nov 28) */}
      <WinsBanner rows={flagged} ready={coversLoaded && dfPrevReady} comics={comics} prevTotal={dfPrev.dfTotal} nowTotal={remaining} />

      {/* How the page works — the loop, so the "where does this go?" is always on screen */}
      <details className="df-guide df-flow" open={flowOpen} onToggle={e => setFlowOpen((e.target as HTMLDetailsElement).open)}>
        <summary>🔁 How Data Fix works (the 4-step loop)</summary>
        <ol>{FLOW.map((f, i) => <li key={i}>{f}</li>)}</ol>
        <p>Each section below starts closed and is sorted biggest job first (most to solve at the top). Open one, and its 📘 guide explains what the problem is, why it happens, and exactly how to clear it.</p>
      </details>

      {spreadNote && (
        <div onClick={() => setSpreadNote("")} style={{ margin: "0 0 12px", padding: "8px 12px", borderRadius: 8, background: "rgba(22,163,74,0.12)", border: "1px solid #16a34a", fontSize: "0.85rem", cursor: "pointer" }}>
          {spreadNote} <span style={{ color: "var(--muted,#888)" }}>· tap to dismiss</span>
        </div>
      )}

      {/* Category chips */}
      <div className="df-chips">
        <button className={`df-chip${activeProblem === "all" ? " on" : ""}`} onClick={() => setActiveProblem("all")}>
          All problems <span className="df-chip-n">{remaining.toLocaleString()}</span> <Trend now={remaining} prev={dfPrev.dfTotal} goodUp={false} />
        </button>
        {PROBLEMS.filter(p => (counts[p.id] || 0) > 0 || activeProblem === p.id).map(p => (   /* Dec 19: a type at 0 is hidden */
          <button key={p.id} className={`df-chip${activeProblem === p.id ? " on" : ""}${p.info ? " info" : ""}`}
            style={{ ["--pc" as string]: p.color }} onClick={() => setActiveProblem(p.id)}
            title={p.info ? "Informational — not counted toward work to do" : undefined}>
            {p.info ? "ⓘ " : ""}{p.label} <span className="df-chip-n" style={{ background: p.color }}>{counts[p.id] || 0}</span>
            {!p.info && <> <Trend now={counts[p.id] || 0} prev={dfPrev[`df:${p.id}`]} goodUp={false} /></>}
          </button>
        ))}
        {verifyRows.length > 0 && (
          <button className="df-chip info" style={{ ["--pc" as string]: "#f59e0b" }}
            title="Rows whose own notes say verify / not in collection - open the list"
            onClick={() => { setVfOpen(true); setTimeout(() => document.getElementById("df-verify")?.scrollIntoView({ behavior: "smooth", block: "start" }), 60); }}>
            ⚠️ Needs verify <span className="df-chip-n" style={{ background: "#f59e0b" }}>{verifyRows.length}</span>
          </button>
        )}
        {openUnresolved.length > 0 && (
          <button className="df-chip info" style={{ ["--pc" as string]: "#0e7490" }}
            title="Books the Fandom fill step looked up on the wiki and found no page for - open the list"
            onClick={() => { setUrOpen(true); setTimeout(() => document.getElementById("df-unresolved")?.scrollIntoView({ behavior: "smooth", block: "start" }), 60); }}>
            🔍 Wiki misses (Fandom fill) <span className="df-chip-n" style={{ background: "#0e7490" }}>{openUnresolved.length}</span>
          </button>
        )}
        <div className="df-actions">
          <button className={`df-reset${sortByCount ? " on" : ""}`} onClick={() => setSortByCount(s => !s)}
            title="Toggle title order">{sortByCount ? "↕ Most issues" : "↕ Title A–Z"}</button>
          <button className="df-export" onClick={exportFixes} disabled={!fixes.size}>{exportLabel(macOn, fixes.size)}</button>
          <button className="df-reset" onClick={undoAll} disabled={!fixes.size}>Reset</button>
        </div>
      </div>

      {boxday && <BoxDayList />}
      {boxday && <FakeDupes all={comics} fixes={fixes} resolved={resolvedFlags}
        onLink={(c, id, problem, value) => resolve(c, id, problem, "fandom", value)}
        onReal={(c, id) => resolve(c, id, "fake-dupe" as ProblemId, "solution", "real-dupe")} />}
      <MacLink />
      {!boxday && <div className="df-to-bd" role="link" tabIndex={0} onClick={() => onNavigate?.("boxday")}>📦 Problems that need the book in hand now live on the <b>Box Day</b> page →</div>}
      {/* ⚡ 10 Quick Hits: one Fandom link clears a whole run (Nov 28) */}
      {!boxday && <QuickHits rows={flagged} fixes={fixes} fandomLinks={fandomLinks} ready={coversLoaded}
        onLink={(c, id, problem, value) => resolve(c, id, problem, "fandom", value)}
        onBoxDay={(c, id, problem) => resolve(c, id, problem, "solution",
          `box-day: no Fandom link fits - read the title, volume and issue off the indicia (Data Fix Quick Hits)`)} />}
      {/* ✨ Foil covers - which issue? (Dec 21) */}
      {boxday && <FoilCovers rows={foilRows} all={comics} fixes={fixes}
        onLink={(c, id, problem, value) => resolve(c, id, problem, "fandom", value)}
        onBoxDay={(c, id, problem) => resolve(c, id, problem, "solution",
          "box-day: Foil Cover - read the issue number, volume and year off the book (Data Fix foil section)")} />}
      {/* 🎨 Likely variants as a tick grid (Dec 21) */}
      <VariantGrid rows={flagged} fixes={fixes} onConfirm={(c, id) => resolve(c, id, "likely-variant", "solution", "confirm-variant")}
        onPick={(c, id, link) => resolve(c, id, "likely-variant", "fandom", link)}
        onNotThis={(c, id) => resolve(c, id, "likely-variant", "solution", "box-day: not this cover - which variant is my copy? read the cover in hand (Likely variants)")} />
      {/* 🖌️ Artist variants: Aja / Nakayama / Ross / Greene (Dec 21) */}
      <ArtistVariants all={comics} fixes={fixes} resolved={resolvedFlags}
        onLink={(c, id, problem, value) => resolve(c, id, problem, "fandom", value)}
        onRegular={(c, id) => resolve(c, id, "likely-variant", "solution", "not-variant")}
        onBoxDay={(c, id, problem) => resolve(c, id, problem, "solution", `box-day: ${PROBLEM_MAP[problem]?.label || problem} - check it with the book in hand (Data Fix)`)} />
      {/* 🧷 Stuck under a link: linked series whose copy found no page for these issues (Dec 7) */}
      {!boxday && <StuckLinked rows={flagged} fixes={fixes} fandomLinks={fandomLinks} ready={coversLoaded}
        onLink={(c, id, problem, value) => resolve(c, id, problem, "fandom", value)}
        onBoxDay={(c, id, problem) => resolve(c, id, problem, "solution", `box-day: ${PROBLEM_MAP[problem]?.label || problem} - check it with the book in hand (Data Fix)`)} />}

      {remaining === 0 && (
        <div className="df-clear">🎉 Inbox zero. Every flagged book has been handled. Come back after the next pipeline run.</div>
      )}

      {jumps.length > 1 && (
        <div className="df-jump">
          <span>Start here:</span>
          {jumps.map((j, k) => (
            <button key={j.i} className={`df-jump-b${k === 0 ? " first" : ""}`} onClick={() => jumpTo(j.i)}>
              {j.name}{j.n ? <b>{j.n}</b> : null}
            </button>
          ))}
        </div>
      )}

      {/* Every section below sits in one column ordered by its count: biggest job first (Nov 26). */}
      <div ref={colRef} style={{ display: "flex", flexDirection: "column" }}>
      {/* Dec 4 (Robert): two bands. TOP = fixable from Fandom / the wiki at the desk.
          BOTTOM = needs the physical book in hand (copy counts, boxes, verify notes, variants). */}
      {!boxday && <div className="df-band" style={{ order: -10000000 }}>🔗 Fix from Fandom — no book needed</div>}
      {boxday && <div className="df-band book" style={{ order: 1000000 }}>📖 Needs the book in hand</div>}
      {/* Fandom linked — flagged books that already have a Fandom-sourced cover.
          Collapsed by default; these are the likely duplication / mislabel cases. */}
      {fandomLinked.length > 0 && (
        <section className="df-group" style={{ marginBottom: 14, order: -(fandomLinked.length) }}>
          <button className="df-group-hd" onClick={() => setFlOpen(o => !o)} style={{ borderLeft: "4px solid #7c3aed" }}>
            <span className="df-group-name">
              <span className="df-chev">{flOpen ? "▾" : "▸"}</span> 🔗 Fandom linked — likely duplication/mislabel
            </span>
            <span className="df-chip-n">{fandomLinked.filter(f => !flDupOk.has(f.id)).length}</span>
          </button>
          {flOpen && (
            <div style={{ padding: "10px 14px", display: "flex", flexDirection: "column", gap: 10 }}>
              <Guide id="fandom-linked" />
              <div style={{ fontSize: "0.78rem", color: "var(--muted2,#aaa)" }}>
                Already carry a Fandom cover, so likely a dup or mislabel. If the cover is for the <b>wrong</b> issue/volume, paste the correct Fandom page link — it overwrites the row's volume next run. If the cover is <b>right</b>, tick <b>Cover's correct</b> to clear it from the queue.
                {flDupOk.size > 0 && <> · <button className="df-find" style={{ border: "none", background: "none", cursor: "pointer", padding: 0 }} onClick={() => setFlDupOk(new Set())}>{flDupOk.size} confirmed — show again</button></>}
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
              {fandomLinked.filter(f => !flDupOk.has(f.id)).map((f, i) => {
                const saved = fixes.has(f.id);
                return (
                  <div key={f.id + i} style={{ display: "flex", flexDirection: "column", gap: 6, width: 170, border: "1px solid var(--border,#2c2c38)", borderRadius: 8, padding: 8, fontSize: "0.8rem" }}>
                    <CoverImage comic={f.c} width={150} height={225} objectFit="contain" style={{ borderRadius: 4, background: "#0d0d12", border: "1px solid var(--border,#2c2c38)" }} onClick={(large) => setCoverModal({ comic: f.c, large })} />
                    <div style={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      <a href={`https://www.google.com/search?q=${encodeURIComponent(`${f.c.Title} #${f.c.Issue} fandom comic`)}`} target="_blank" rel="noopener noreferrer" style={{ color: "inherit", textDecoration: "none" }}>{f.c.Title} #{f.c.Issue} 🔍↗</a>
                    </div>
                    <FandomLinks comic={f.c} small />
                    <div style={{ color: "var(--muted2,#aaa)", fontSize: "0.72rem" }}>Box {f.c.Box || "—"} · {f.problems.join(", ")}</div>
                    <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: "0.75rem", cursor: "pointer", color: "#16a34a" }}>
                      <input type="checkbox" checked={false} onChange={() => setFlDupOk(s => new Set(s).add(f.id))} /> Cover's correct
                    </label>
                    {saved ? <span style={{ color: "#16a34a", fontWeight: 700 }}>✓ link queued</span> : (
                      <div className="df-linkrow" style={{ display: "flex", gap: 4 }}>
                        <input className="df-link-in" style={{ flex: 1, minWidth: 0 }} placeholder="Wrong? paste link…"
                          value={linkDraft[f.id] || ""} onChange={e => setLinkDraft(d => ({ ...d, [f.id]: e.target.value }))}
                          onKeyDown={e => { if (e.key === "Enter" && (linkDraft[f.id] || "").trim()) resolve(f.c, f.id, f.problems[0] || "no-date", "fandom", linkDraft[f.id].trim()); }} />
                        <button className="df-link-save" disabled={!(linkDraft[f.id] || "").trim()}
                          onClick={() => resolve(f.c, f.id, f.problems[0] || "no-date", "fandom", (linkDraft[f.id] || "").trim())}>Save</button>
                      </div>
                    )}
                  </div>
                );
              })}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Cover guesses — no-cover books where a previously-found sibling link lets
          us CONSTRUCT a candidate Fandom URL. Confident (page name matches title)
          first, then the "skipped" tier (different-named page) with a warning. You
          Use / paste / dismiss each; accepted ones queue like any Fandom fix. */}
      {coverGuesses.length > 0 && (
        <section className="df-group" style={{ marginBottom: 14, order: -(coverGuesses.length) }}>
          <button className="df-group-hd" onClick={() => setCgOpen(o => !o)} style={{ borderLeft: "4px solid #0d9488" }}>
            <span className="df-group-name">
              <span className="df-chev">{cgOpen ? "▾" : "▸"}</span> 🧩 Cover guesses — verify &amp; apply
            </span>
            <span className="df-chip-n">{coverGuesses.length}</span>
          </button>
          {cgOpen && (
            <div style={{ padding: "10px 14px", display: "flex", flexDirection: "column", gap: 8 }}>
              <Guide id="cover-guesses" />
              {/* Dec 27 (Robert): "move everything in Cover guesses to Box Day" - one tap, every book on the list */}
              <button className="df-link-save" style={{ alignSelf: "flex-start", background: "#0d9488", color: "#fff" }}
                onClick={() => { if (!confirm(`Send all ${coverGuesses.length} cover-guess books to Box Day? They leave Data Fix until you check them with the book in hand.`)) return;
                  for (const g of coverGuesses) resolve(g.c, g.id, "no-cover", "solution", "box-day: cover guess not verified - check the cover and issue with the book in hand (Cover guesses)"); }}>
                📦 All {coverGuesses.length} to Box Day</button>
              <div style={{ fontSize: "0.78rem", color: "var(--muted2,#aaa)" }}>
                Built from a sibling issue's confirmed link. <b style={{ color: "#16a34a" }}>✓</b> = page name matches the title (safe). <b style={{ color: "#d97706" }}>⚠</b> = a <i>different-named</i> page (could be the wrong book) — open it first. <b>Use this</b> queues it; the Mac run fetches it and a dead page self-skips.
              </div>
              {coverGuesses.map(g => {
                const saved = fixes.has(g.id);
                return (
                  <div key={g.id} data-cg={g.id} style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", border: "1px solid var(--border,#2c2c38)", borderRadius: 6, padding: "6px 9px", fontSize: "0.82rem" }}>
                    <CoverImage comic={g.c} width={34} height={51} />
                    <div style={{ minWidth: 150, flex: "0 1 auto" }}>
                      <div style={{ fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                        <span style={{ color: g.confident ? "#16a34a" : "#d97706" }}>{g.confident ? "✓" : "⚠"}</span> {g.c.Title} #{g.c.Issue}
                      </div>
                      <div style={{ color: "var(--muted2,#aaa)" }}>Box {g.c.Box || "—"} · page: {g.pageName}</div>
                    </div>
                    {saved ? <span style={{ color: "#16a34a", fontWeight: 700 }}>✓ queued</span> : (
                      <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", flex: 1, minWidth: 260 }}>
                        <a className="df-find" href={g.url} target="_blank" rel="noopener noreferrer">Check guess ↗</a>
                        <button className="df-link-save" onClick={() => resolve(g.c, g.id, "no-cover", "fandom", g.url)}>Use this</button>
                        <input className="df-link-in" style={{ flex: 1, minWidth: 140 }} placeholder="…or paste the right link"
                          value={linkDraft[g.id] || ""} onChange={e => setLinkDraft(d => ({ ...d, [g.id]: e.target.value }))}
                          onKeyDown={e => { if (e.key === "Enter" && (linkDraft[g.id] || "").trim()) resolve(g.c, g.id, "no-cover", "fandom", linkDraft[g.id].trim()); }} />
                        <button className="df-link-save" style={{ background: "transparent", color: "var(--muted,#888)" }}
                          title="Not this book — hide this guess"
                          onClick={() => setCgDismiss(s => new Set(s).add(g.id))}>✕</button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Year looks wrong — the wiki page for this exact title + issue exists, but its year is
          3+ off the sheet (from the cover year-gate run). "Use" queues the page link: on the
          next run it sets the year (user links are truth), then the cover fills. */}
      {yearConflicts.length > 0 && (
        <section className="df-group" style={{ marginBottom: 14, order: -(yearConflicts.length) }}>
          <button className="df-group-hd" onClick={() => setYcOpen(o => !o)} style={{ borderLeft: "4px solid #b45309" }}>
            <span className="df-group-name"><span className="df-chev">{ycOpen ? "▾" : "▸"}</span> 📅 Year looks wrong — one click</span>
            <span className="df-chip-n">{yearConflicts.length}</span>
          </button>
          {ycOpen && (
            <div style={{ padding: "10px 14px", display: "flex", flexDirection: "column", gap: 8 }}>
              <div style={{ fontSize: "0.78rem", color: "var(--muted2,#aaa)" }}>
                The wiki has this exact title + issue, but in a different year. <b>Use</b> queues that page: the next run sets the year from it and pulls the cover. If the sheet is right, ✕ hides it.
              </div>
              {yearConflicts.map(({ c, id, y }) => (
                <div key={id} style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", border: "1px solid var(--border,#2c2c38)", borderRadius: 6, padding: "6px 9px", fontSize: "0.82rem" }}>
                  <CoverImage comic={c} width={34} height={51} />
                  <div style={{ minWidth: 150, flex: "1 1 180px" }}>
                    <div style={{ fontWeight: 600, overflowWrap: "anywhere" }}>{c.Title} #{c.Issue}{y.vol !== "1" ? ` · Vol ${y.vol}` : ""}</div>
                    <div style={{ color: "var(--muted2,#aaa)" }}>Box {c.Box || "—"} · sheet says <b style={{ color: "#c8102e" }}>{y.sheet_year}</b></div>
                  </div>
                  <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                    {y.candidates.map(k => (
                      <span key={k.url} style={{ display: "inline-flex", gap: 4, alignItems: "center" }}>
                        <a className="df-find" href={k.url} target="_blank" rel="noopener noreferrer">Vol {k.vol} · {k.wiki_year} ↗</a>
                        <button className="df-link-save" onClick={() => resolve(c, id, "date-conflict", "fandom", k.url)}>Use {k.wiki_year}</button>
                      </span>
                    ))}
                    <button className="df-link-save" style={{ background: "transparent", color: "var(--muted,#888)" }} title="The sheet's year is right — hide"
                      onClick={() => setYcDismiss(s => new Set(s).add(id))}>✕</button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Volume clashes (Dec 7) - brb_volume_clash.py: your saved link names ANOTHER volume. The year decides:
          "Fandom fits" = the sheet's year matches only the linked page (sheet Volume likely wrong) -> one click;
          "check" = the year fits neither / both. Copies where the sheet fits were left out (733 of 858). */}
      {volClashes.length > 0 && (
        <section className="df-group" style={{ marginBottom: 14, order: -(volClashes.length) }}>
          <button className="df-group-hd" onClick={() => setVcOpen(o => !o)} style={{ borderLeft: "4px solid #7c3aed" }}>
            <span className="df-group-name"><span className="df-chev">{vcOpen ? "▾" : "▸"}</span> 🔀 Volume clash — Fandom vs sheet · {volClashes.filter(x => x.v.kind === "fandom").length} one click, {volClashes.filter(x => x.v.kind === "check").length} to check</span>
            <span className="df-chip-n">{volClashes.length}</span>
          </button>
          {vcOpen && (
            <div style={{ padding: "10px 14px", display: "flex", flexDirection: "column", gap: 8 }}>
              <div style={{ fontSize: "0.78rem", color: "var(--muted2,#aaa)" }}>
                Your saved Fandom link is for a different volume than the sheet. The <b>year decides</b>: <b style={{ color: "#16a34a" }}>Fandom fits</b> = your Year matches only the linked page, so <b>Use Vol N</b> queues it and the next run fixes the Volume (and cover / date). <b style={{ color: "#d97706" }}>Check</b> = the year fits neither page — open both. ✕ = the sheet is right.
              </div>
              {volClashes.map(({ c, id, v }) => (
                <div key={id} style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", border: "1px solid var(--border,#2c2c38)", borderRadius: 6, padding: "6px 9px", fontSize: "0.82rem" }}>
                  <CoverImage comic={c} width={34} height={51} />
                  <BoxDayTick comic={c} page="Data Fix" problem="volume-clash" why="volume clash - check it with the book in hand" fixes={fixes} setFixes={setFixes} />
                  <div style={{ minWidth: 150, flex: "1 1 200px" }}>
                    <div style={{ fontWeight: 600, overflowWrap: "anywhere" }}>{c.Title} #{c.Issue} <span style={{ fontWeight: 800, fontSize: ".7rem", color: v.kind === "fandom" ? "#16a34a" : "#d97706" }}>{v.kind === "fandom" ? "FANDOM FITS" : "CHECK"}</span></div>
                    <div style={{ color: "var(--muted2,#aaa)" }}>Box {c.Box || "—"} · sheet <b>Vol {v.vol} · {v.year ?? "?"}</b> → link <b>Vol {v.linkVol} · {v.linkYear ?? "?"}</b>{v.ownYear ? ` · Vol ${v.vol} #${v.issue} came out ${v.ownYear}` : ` · no Vol ${v.vol} #${v.issue} on the wiki`}</div>
                  </div>
                  <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                    <a className="df-find" href={v.url} target="_blank" rel="noopener noreferrer">Vol {v.linkVol} ↗</a>
                    {v.ownYear != null && <a className="df-find" href={`${v.url.split("/wiki/")[0]}/wiki/${encodeURIComponent(v.ownPage.replace(/ /g, "_")).replace(/%3A/g, ":").replace(/%2F/g, "/")}`} target="_blank" rel="noopener noreferrer">Vol {v.vol} ↗</a>}
                    <button className="df-link-save" onClick={() => resolve(c, id, "date-conflict", "fandom", v.url)} title="Queue the linked page - the next run sets Volume, date and cover from it">Use Vol {v.linkVol}</button>
                    <button className="df-link-save" style={{ background: "transparent", color: "var(--muted,#888)" }} title="The sheet's volume is right - hide"
                      onClick={() => setVcDismiss(s => new Set(s).add(id))}>✕</button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Flagged from Oldest books (Dec 8) - Robert's own "this looks wrong" marks on pre-2000 books */}
      {Object.keys(oldFlags).length > 0 && (   /* Dec 19: hidden at 0 */
      <section className="df-group" style={{ marginBottom: 14, order: Object.keys(oldFlags).length ? -1000 : 50 }}>
        <button className="df-group-hd" onClick={() => setOfOpen(o => !o)} style={{ borderLeft: "4px solid #b45309" }}>
          <span className="df-group-name"><span className="df-chev">{ofOpen ? "▾" : "▸"}</span> 🕰️ Flagged from Oldest books</span>
          <span className="df-chip-n">{Object.keys(oldFlags).length}</span>
        </button>
        {ofOpen && (
          <div style={{ padding: "10px 14px", display: "flex", flexDirection: "column", gap: 8 }}>
            <div style={{ fontSize: "0.78rem", color: "var(--muted2,#aaa)" }}>
              Books you marked ⚑ on <a style={{ cursor: "pointer" }} onClick={() => navTo("oldest")}>Oldest books →</a>. Fix each one on <b>Edit</b> (title, issue, volume, year - or delete it), then <b>✓ Done</b>.
            </div>
            {Object.values(oldFlags).length === 0 && <div style={{ fontSize: ".82rem", color: "var(--muted,#888)" }}>Nothing flagged yet - open <a style={{ cursor: "pointer" }} onClick={() => navTo("oldest")}>Oldest books</a> and tap ⚑ on anything that looks wrong.</div>}
            {Object.values(oldFlags).sort((a, b) => a.year.localeCompare(b.year)).map(f => {
              const c = comics.find(k => comicId(k) === f.id);
              return (
                <div key={f.id} style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", border: "1px solid var(--border,#2c2c38)", borderRadius: 6, padding: "6px 9px", fontSize: "0.82rem" }}>
                  {c && <CoverImage comic={c} width={34} height={51} />}
                  {c && <BoxDayTick comic={c} page="Data Fix" problem="old-flag" why="flagged on Oldest - check it with the book in hand" fixes={fixes} setFixes={setFixes} />}
                  <div style={{ minWidth: 150, flex: "1 1 200px" }}>
                    <div style={{ fontWeight: 600, overflowWrap: "anywhere" }}>{f.title} #{f.issue} · {f.year || "no year"} · Vol {f.vol}{f.kinds?.length ? ` · wrong ${f.kinds.join(" + ")}` : ""}</div>
                    <div style={{ color: "var(--muted2,#aaa)", overflowWrap: "anywhere" }}>Box {f.box || "—"}{f.note ? ` · “${f.note}”` : ""}{!c ? " · no longer in the sheet (fixed)" : ""}</div>
                  </div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <button className="df-link-save" onClick={() => navTo("editcomic", { query: `${f.title} #${f.issue}` })}>Edit</button>
                    <button className="df-link-save" style={{ background: "transparent", color: "inherit", border: "1px solid var(--border,#2c2c38)" }}
                      onClick={() => { const n = { ...oldFlags }; delete n[f.id]; setOldFlags(n); saveOldFlags(n); }}>✓ Done</button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
      )}

      {/* Volume collisions (Dec 8) - same Title + Issue + Volume, 3+ years apart: one copy has the wrong Volume. */}
      {volCollisions.length > 0 && (
        <section className="df-group" style={{ marginBottom: 14, order: -(volCollisions.length) }}>
          <button className="df-group-hd" onClick={() => setCcOpen(o => !o)} style={{ borderLeft: "4px solid #0891b2" }}>
            <span className="df-group-name"><span className="df-chev">{ccOpen ? "▾" : "▸"}</span> 🪢 Same volume, years apart — {volCollisions.reduce((n, x) => n + x.books.length, 0)} copies share one cover</span>
            <span className="df-chip-n">{volCollisions.length}</span>
          </button>
          {ccOpen && (
            <div style={{ padding: "10px 14px", display: "flex", flexDirection: "column", gap: 10 }}>
              <div style={{ fontSize: "0.78rem", color: "var(--muted2,#aaa)" }}>
                These copies have the same Title + Issue + <b>Volume</b> but were published years apart, so one of them has the wrong Volume — and both show the same cover and the same Fandom page.
                <b> Find</b> asks the wiki which volume fits that copy's year; <b>Use</b> queues that page and the next run sets the copy's Volume (and cover). Non-Marvel/DC: <b>Edit</b> the Volume by hand. ✕ = they really are one volume.
              </div>
              <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                <button className="df-link-save" disabled={!!ccBusy} onClick={ccFindAll}>
                  {ccBusy ? `🔍 Finding… ${ccBusy.done}/${ccBusy.of}` : "🔍 Find all"}</button>
                <span style={{ fontSize: ".76rem", color: "var(--muted,#888)" }}>asks the wiki for every Marvel/DC copy below - then pick <b>Use</b> on the copy whose volume changes (a copy marked "same" is already right)</span>
              </div>
              {volCollisions.map(g => (
                <div key={g.key} style={{ border: "1px solid var(--border,#2c2c38)", borderRadius: 8, padding: "8px 10px" }}>
                  <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", fontWeight: 700, fontSize: ".86rem" }}>
                    <span style={{ overflowWrap: "anywhere" }}>{g.title} #{g.issue} · Vol {g.vol}</span>
                    <span style={{ fontWeight: 600, color: "#0891b2", fontSize: ".76rem" }}>{g.span} years apart</span>
                    <button className="df-link-save" style={{ marginLeft: "auto", background: "transparent", color: "var(--muted,#888)" }} title="They really are one volume - hide"
                      onClick={() => setCcDismiss(s => new Set(s).add(g.key))}>✕</button>
                  </div>
                  {g.books.map(c => {
                    const id = comicId(c), gu = ccGuess[id], md = /marvel|^dc\b|dc comics/i.test(c.Publisher || "");
                    return (
                      <div key={id} style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginTop: 6, fontSize: "0.8rem", opacity: fixes.has(id) ? .5 : 1 }}>
                        <CoverImage comic={c} width={30} height={45} />
                        <BoxDayTick comic={c} page="Data Fix" problem="volume-collision" why="volume collision - check it with the book in hand" fixes={fixes} setFixes={setFixes} />
                        <div style={{ minWidth: 140, flex: "1 1 160px", color: "var(--muted2,#aaa)" }}>
                          <b style={{ color: "inherit" }}>{c.Year || "?"}</b> · {c.Publisher || "?"} · Box {c.Box || "—"}{fixes.has(id) ? " · queued ✓" : ""}
                        </div>
                        <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                          {md && !fixes.has(id) && (gu === undefined
                            ? <button className="df-link-save" onClick={() => ccFind(c)}>🔍 Find</button>
                            : gu === "…" ? <span style={{ color: "var(--muted,#888)" }}>asking the wiki…</span>
                            : !gu ? <span style={{ color: "var(--muted,#888)" }}>no page fits {c.Year}</span>
                            : <>
                                <a className="df-find" href={gu.url} target="_blank" rel="noopener noreferrer">{gu.page} ↗</a>
                                <button className="df-link-save" onClick={() => resolve(c, id, "date-conflict", "fandom", gu.url)}
                                  title={gu.why}>Use Vol {gu.vol}{gu.vol === String(c.Volume || "1") ? " (same)" : ""}</button>
                              </>)}
                          <button className="df-link-save" style={{ background: "transparent", color: "inherit", border: "1px solid var(--border,#2c2c38)" }}
                            onClick={() => navTo("editcomic", { query: `${c.Title} #${String(c.Issue).replace(/^#/, "")}` })}>Edit</button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Year looks impossible (Nov 30) — see tools/era_suspects.py */}
      {eraOpen.length > 0 && (
        <section className="df-group" style={{ marginBottom: 14, order: -(eraSharp.length) }}>
          <button className="df-group-hd" onClick={() => setErOpen(o => !o)} style={{ borderLeft: "4px solid #0f766e" }}>
            <span className="df-group-name"><span className="df-chev">{erOpen ? "▾" : "▸"}</span> 🕰️ Year looks impossible — {eraSharp.length} sharp, {eraOpen.length - eraSharp.length} run mix-ups</span>
            <span className="df-chip-n">{eraSharp.length}</span>
          </button>
          {erOpen && (
            <div style={{ padding: "10px 14px", display: "flex", flexDirection: "column", gap: 8 }}>
              <div style={{ fontSize: "0.78rem", color: "var(--muted2,#aaa)" }}>
                Like World's Finest #5 "1942" written by Paul Levitz. Each row says why. Open the wiki to confirm, then fix the Year (or Title/Volume) on <b>Edit</b>.
                Veteran writers can trip the check when your sheet has none of their older work, so ✕ hides a row that's right.
              </div>
              {(erAll ? eraOpen : eraSharp).slice(0, erAll ? 400 : 120).map(x => {
                const id = `${x.title}|${x.issue}|${x.vol}|${x.box}`;
                const c = comics.find(k => k.Title === x.title && String(k.Issue) === x.issue && String(k.Box) === x.box && String(k.Volume || "1") === x.vol);
                const wiki = c ? fandomGuess(c) : "";
                return (
                  <div key={id} style={{ display: "flex", gap: 10, alignItems: "flex-start", flexWrap: "wrap", border: "1px solid var(--border,#2c2c38)",
                    borderLeft: `3px solid ${x.kinds.length >= 2 ? "#0f766e" : "var(--border,#2c2c38)"}`, borderRadius: 6, padding: "7px 10px", fontSize: "0.82rem" }}>
                    {c && <CoverImage comic={c} width={34} height={51} />}
                    <BoxDayTick comic={{ Title: x.title, Issue: x.issue, Box: x.box, Year: x.year, Volume: x.vol }} page="Data Fix" problem="era" why="year looks impossible - check it with the book in hand" fixes={fixes} setFixes={setFixes} />
                    <div style={{ minWidth: 160, flex: "1 1 220px" }}>
                      <div style={{ fontWeight: 600, overflowWrap: "anywhere" }}>{x.title} #{x.issue}{x.vol !== "1" ? ` · Vol ${x.vol}` : ""}{x.key ? " · ★" : ""}</div>
                      <div style={{ color: "var(--muted2,#aaa)" }}>Sheet says <b style={{ color: "#c8102e" }}>{x.year}</b> · Box {x.box}{x.writer ? ` · ${x.writer}` : ""}</div>
                      <ul style={{ margin: "4px 0 0", paddingLeft: 18, color: "#5eead4" }}>
                        {x.reasons.map(r => <li key={r} style={{ overflowWrap: "anywhere" }}>{r}</li>)}
                      </ul>
                    </div>
                    <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                      {wiki && <a className="df-find" href={wiki} target="_blank" rel="noopener noreferrer">Check wiki ↗</a>}
                      <button className="df-link-save" onClick={() => navTo("editcomic", { query: `${x.title} #${x.issue}` })}>Edit</button>
                      <button className="df-link-save" style={{ background: "transparent", color: "var(--muted,#888)" }} title="The year is right — hide" onClick={() => setErDismiss(s => new Set(s).add(id))}>✕</button>
                    </div>
                  </div>
                );
              })}
              {eraOpen.length > eraSharp.length && (
                <button className="df-link-save" style={{ alignSelf: "flex-start", background: "transparent" }} onClick={() => setErAll(a => !a)}>
                  {erAll ? "Show only the sharp ones" : `Show all ${eraOpen.length} (incl. ${eraOpen.length - eraSharp.length} run mix-ups — usually a Volume problem)`}
                </button>
              )}
            </div>
          )}
        </section>
      )}

      {/* LoCG couldn't find these (Nov 30) — League of Comic Geeks' bulk import missed them.
          "data" rows have a real signal on our side (mixed volumes, odd issue numbers, a title
          filed two ways, a note in the title); the rest are LoCG naming/date differences. */}
      {locgOpen.length > 0 && (
        <section className="df-group" style={{ marginBottom: 14, order: -(locgData.length) }}>
          <button className="df-group-hd" onClick={() => setLgOpen(o => !o)} style={{ borderLeft: "4px solid #7c3aed" }}>
            <span className="df-group-name"><span className="df-chev">{lgOpen ? "▾" : "▸"}</span> 🔎 LoCG couldn't find these — {locgData.length} look like our data</span>
            <span className="df-chip-n">{locgData.length}</span>
          </button>
          {lgOpen && (
            <div style={{ padding: "10px 14px", display: "flex", flexDirection: "column", gap: 8 }}>
              <div style={{ fontSize: "0.78rem", color: "var(--muted2,#aaa)" }}>
                League of Comic Geeks' import couldn't match these books. Purple rows have a problem on <b>our</b> side — fix them on Edit (or the Title page), then they'll import next time.
                Grey rows are just LoCG naming or a Jan-1 date. ✕ hides one.
              </div>
              {(lgAll ? locgOpen : locgData).map(x => {
                const id = `${x.title}|${x.issue}`;
                const isData = x.kind === "data";
                const lc = comics.find(k => k.Title === x.title && String(k.Issue) === x.issue);
                return (
                  <div key={id} style={{ display: "flex", gap: 10, alignItems: "flex-start", flexWrap: "wrap", border: "1px solid var(--border,#2c2c38)",
                    borderLeft: `3px solid ${isData ? "#7c3aed" : "var(--border,#2c2c38)"}`, borderRadius: 6, padding: "7px 10px", fontSize: "0.82rem" }}>
                    {lc && <BoxDayTick comic={lc} page="Data Fix" problem="locg" why="LoCG couldn't find it - check it with the book in hand" fixes={fixes} setFixes={setFixes} />}
                    <div style={{ minWidth: 160, flex: "1 1 220px" }}>
                      <div style={{ fontWeight: 600, overflowWrap: "anywhere" }}>{x.title} #{x.issue}{x.vol && x.vol !== "1" ? ` · Vol ${x.vol}` : ""}{x.key ? " · ★" : ""}</div>
                      <div style={{ color: "var(--muted2,#aaa)" }}>{x.year || x.date.slice(0, 4)}{x.box ? ` · Box ${x.box}` : ""} · sent to LoCG as {x.date}</div>
                      <ul style={{ margin: "4px 0 0", paddingLeft: 18, color: isData ? "#a78bfa" : "var(--muted2,#aaa)" }}>
                        {x.reasons.map(r => <li key={r} style={{ overflowWrap: "anywhere" }}>{r}</li>)}
                      </ul>
                    </div>
                    <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                      {x.kind !== "gone" && <button className="df-link-save" onClick={() => navTo("editcomic", { query: `${x.title} #${x.issue}` })}>Edit</button>}
                      {x.kind !== "gone" && <button className="df-link-save" style={{ background: "transparent" }} onClick={() => navTo("title", { title: x.title })}>Title page</button>}
                      <a className="df-find" href={`https://leagueofcomicgeeks.com/search?keyword=${encodeURIComponent(`${x.title} ${x.issue}`)}`} target="_blank" rel="noopener noreferrer">Find on LoCG ↗</a>
                      <button className="df-link-save" style={{ background: "transparent", color: "var(--muted,#888)" }} title="Fine as is — hide" onClick={() => setLgDismiss(s => new Set(s).add(id))}>✕</button>
                    </div>
                  </div>
                );
              })}
              {locgOpen.length > locgData.length && (
                <button className="df-link-save" style={{ alignSelf: "flex-start", background: "transparent" }} onClick={() => setLgAll(a => !a)}>
                  {lgAll ? "Show only our data problems" : `Show all ${locgOpen.length} (incl. ${locgOpen.length - locgData.length} LoCG naming / lookup)`}
                </button>
              )}
            </div>
          )}
        </section>
      )}

      {/* Series match — series our arc fetch couldn't find on Fandom. A candidate page is
          proposed (verified = your issue exists there with the right year). Map = lookup only,
          your title stays; Map + rename only for genuine title errors (covers follow). */}
      {(openSeries.length > 0 || openHeld.length > 0) && (
        <section className="df-group" style={{ marginBottom: 14, order: -(openSeries.length + openHeld.length) }}>
          <button className="df-group-hd" onClick={() => setSmOpen(o => !o)} style={{ borderLeft: "4px solid #0891b2" }}>
            <span className="df-group-name"><span className="df-chev">{smOpen ? "▾" : "▸"}</span> 🧭 Series match — line your titles up with Fandom</span>
            <span className="df-chip-n">{openSeries.length + openHeld.length}</span>
          </button>
          {smOpen && (
            <div style={{ padding: "10px 14px", display: "flex", flexDirection: "column", gap: 8 }}>
              <Guide id="series-match" />
              <div style={{ fontSize: "0.78rem", color: "var(--muted2,#aaa)" }}>
                <b>Map</b> = lookup only, your title stays (the default). <b>Map + rename</b> only when your title is actually wrong — covers follow the rename.
                <b style={{ color: SM_COLOR.high }}> ●</b> both test issues found with the right year · <b style={{ color: SM_COLOR.medium }}>●</b> one found · <b style={{ color: SM_COLOR.none }}>●</b> nothing verified — paste the right page.
              </div>
              {openHeld.length > 0 && (
                <div style={{ border: "1px solid #d97706", borderRadius: 6, padding: "8px 10px", display: "flex", flexDirection: "column", gap: 6 }}>
                  <div style={{ fontSize: "0.82rem" }}><b style={{ color: "#d97706" }}>⚠ {openHeld.length} held — the Fandom name doesn't match your title.</b> A year match alone isn't proof (e.g. "Low Slain" → Crime Syndicate). Confirm each one, paste the right page, or mark it not on Fandom.</div>
                  {openHeld.map(h => {
                    const m = { key: h.key, title: h.title, vol: h.vol, wiki: h.wiki } as unknown as SeriesMatch;
                    const draftId = `${h.key}|||series`;
                    const url = `https://${h.wiki === "DC" ? "dc" : "marvel"}.fandom.com/wiki/${encodeURIComponent(h.fandom.replace(/ /g, "_"))}`;
                    return (
                      <div key={h.key} style={{ borderTop: "1px solid var(--border,#2c2c38)", paddingTop: 6, fontSize: "0.82rem", display: "flex", flexDirection: "column", gap: 4 }}>
                        <div><b>{h.title}</b> <span style={{ color: "var(--muted2,#aaa)" }}>v{h.vol}</span> → {h.fandom} <span style={{ color: "var(--muted2,#aaa)" }}>· fit {Math.round(h.fit * 100)}%</span></div>
                        {heldHints[h.key]?.hint === "better" && heldHints[h.key].fandom && (
                          <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", color: "#16a34a" }}>
                            <span>✓ Checked on Fandom: <b>{heldHints[h.key].fandom}</b> — {heldHints[h.key].why}</span>
                            <button className="df-link-save" onClick={() => decideSeries([m], () => `map!:${heldHints[h.key].fandom}`)}>Use this one</button>
                          </div>
                        )}
                        {strip(coversFor(h.title, h.vol))}
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                          <a className="df-find" href={url} target="_blank" rel="noopener noreferrer">open ↗</a>
                          <button className="df-link-save" onClick={() => decideSeries([m], () => `map!:${h.fandom}`)}>Yes, it's this</button>
                          <input className="df-link-in" style={{ flex: 1, minWidth: 160 }} placeholder="…or paste the right Fandom page"
                            value={linkDraft[draftId] || ""} onChange={e => setLinkDraft(d => ({ ...d, [draftId]: e.target.value }))}
                            onKeyDown={e => { if (e.key === "Enter" && (linkDraft[draftId] || "").trim()) decideSeries([m], () => `link:${linkDraft[draftId].trim()}`); }} />
                          <button className="df-link-save" disabled={!(linkDraft[draftId] || "").trim()} onClick={() => decideSeries([m], () => `link:${(linkDraft[draftId] || "").trim()}`)}>Save link</button>
                          <button className="df-link-save" style={{ background: "transparent", color: "var(--muted,#888)" }} onClick={() => decideSeries([m], () => "skip-series")}>Not on Fandom</button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              {openSeries.some(m => m.conf === "high") && (
                <div><button className="df-link-save" onClick={() => {
                  const hi = openSeries.filter(m => m.conf === "high");
                  if (confirm(`Map all ${hi.length} green (fully verified) series to their proposed Fandom page? Titles are NOT renamed.`))
                    decideSeries(hi, m => m.best ? `map:${m.best.base}` : null);
                }}>✓ Map all {openSeries.filter(m => m.conf === "high").length} green matches</button></div>
              )}
              {openSeries.map(m => {
                const chosen = smPick[m.key] || m.best?.base || "";
                const cand = m.cands.find(c => c.base === chosen);
                const draftId = `${m.key}|||series`;
                return (
                  <div key={m.key} style={{ border: "1px solid var(--border,#2c2c38)", borderRadius: 6, padding: "8px 10px", fontSize: "0.82rem", display: "flex", flexDirection: "column", gap: 6 }}>
                    <div><b>{m.title}</b> <span style={{ color: "var(--muted2,#aaa)" }}>v{m.vol} · {m.wiki} · {m.years.join("–")} · {m.count} book{m.count === 1 ? "" : "s"} (#{m.issues.slice(0, 6).join(", #")}{m.issues.length > 6 ? "…" : ""})</span>
                      <span style={{ marginLeft: 8, color: SM_COLOR[m.conf], fontWeight: 700 }}>● {m.conf === "none" ? "no verified match" : m.conf}</span></div>
                    {strip(coversFor(m.title, m.vol))}
                    {m.cands.length > 0 && (
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        {m.cands.map(c => (
                          <button key={c.base} onClick={() => setSmPick(p => ({ ...p, [m.key]: c.base }))}
                            style={{ border: `1px solid ${c.base === chosen ? "#0891b2" : "var(--border,#2c2c38)"}`, background: c.base === chosen ? "rgba(8,145,178,0.15)" : "transparent",
                              borderRadius: 999, padding: "3px 9px", cursor: "pointer", fontSize: "0.78rem", color: "inherit" }}>
                            {c.base} <span style={{ color: c.verified ? SM_COLOR.high : "var(--muted2,#aaa)" }}>{c.verified}/{c.of}{c.years.length ? ` · ${c.years.join(",")}` : ""}</span>
                          </button>
                        ))}
                      </div>
                    )}
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                      {cand && <a className="df-find" href={cand.url} target="_blank" rel="noopener noreferrer">open ↗</a>}
                      <button className="df-link-save" disabled={!chosen} onClick={() => decideSeries([m], () => `map!:${chosen}`)}>Map</button>
                      <button className="df-link-save" style={{ background: "#b45309" }} disabled={!chosen}
                        onClick={() => { const t = chosen.replace(/\s+Vol \d+$/, ""); if (confirm(`Rename "${m.title}" to "${t}" everywhere? (covers follow)`)) decideSeries([m], () => `maprename:${chosen}`); }}>Map + rename</button>
                      <input className="df-link-in" style={{ flex: 1, minWidth: 160 }} placeholder="…or paste the right Fandom page"
                        value={linkDraft[draftId] || ""} onChange={e => setLinkDraft(d => ({ ...d, [draftId]: e.target.value }))}
                        onKeyDown={e => { if (e.key === "Enter" && (linkDraft[draftId] || "").trim()) decideSeries([m], () => `link:${linkDraft[draftId].trim()}`); }} />
                      <button className="df-link-save" disabled={!(linkDraft[draftId] || "").trim()} onClick={() => decideSeries([m], () => `link:${(linkDraft[draftId] || "").trim()}`)}>Save link</button>
                      <button className="df-link-save" style={{ background: "transparent", color: "var(--muted,#888)" }} onClick={() => decideSeries([m], () => "skip-series")}>Not on Fandom</button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* 📋 Open items — the open crosses from Claude's review (public/open_items.json). Each has
          the problem, a best-guess page, and ✏️ Edit, which starts a ‹ Prev / Next › session on Edit Comic. */}
      {openItems && (openItems.items.length + openItems.tasks.length) > 0 && (() => {
        const live = openItems.items.filter(it => comics.some(c => c.Title === it.title && String(c.Issue).replace(/^#/, "") === String(it.issue).replace(/^#/, "")));
        const pubOf = (it: FocusItem) => comics.find(c => c.Title === it.title && String(c.Issue).replace(/^#/, "") === String(it.issue).replace(/^#/, ""));
        const withLinks: FocusItem[] = live.map(it => {
          const c = pubOf(it);
          return it.link ? it : { ...it, link: c ? fandomGuess({ ...c, Volume: it.volume || c.Volume }) : undefined, linkLabel: "Fandom guess" };
        });
        return (
          <section className="df-group" style={{ marginBottom: 14, order: -1000000 }}>
            <button className="df-group-hd" onClick={() => setOiOpen(o => !o)} style={{ borderLeft: "4px solid #e0a21b" }}>
              <span className="df-group-name"><span className="df-chev">{oiOpen ? "▾" : "▸"}</span> 📋 Open items — each with its next move</span>
              <span className="df-chip-n">{live.length + openItems.tasks.length}</span>
            </button>
            {oiOpen && (
              <div style={{ padding: "10px 14px", display: "flex", flexDirection: "column", gap: 8 }}>
                {withLinks.length > 0 && (
                  <button className="df-link-save" style={{ alignSelf: "flex-start", background: "#e0a21b", color: "#111" }}
                    onClick={() => openFocus("Open items", withLinks, 0)}>▶ Work through all {withLinks.length} on Edit Comic (‹ Prev / Next ›)</button>
                )}
                {withLinks.map((it, i) => (
                  <div key={i} className="df-oi">
                    <div className="df-oi-hd"><b>{it.title} #{String(it.issue).replace(/^#/, "")}</b> <span>📦 {String(it.box || "").replace(/^UNKNOWN.*/, "UNKNOWN")}</span></div>
                    <div className="df-oi-p">{it.problem}</div>
                    {it.next && <div className="df-oi-p df-oi-next">→ <b>Next:</b> {it.next}</div>}
                    <div className="df-oi-btns">
                      {it.link && <a className="df-find" href={it.link} target="_blank" rel="noopener noreferrer">🔗 {it.linkLabel || "Check page"} ↗</a>}
                      <button className="df-solve" onClick={() => openFocus("Open items", withLinks, i)}>✏️ Edit</button>
                    </div>
                    {(() => {
                      // Nov 24: paste the fixing link right here (Fandom or Image Comics) - saved like any
                      // Data Fix link; Export + brb_all applies it (Image links via step 2a).
                      const c = pubOf(it);
                      if (!c) return null;
                      const fid = comicId(c);
                      const done = fixes.get(fid);
                      return done ? (
                        <div className="df-oi-p" style={{ color: "#16a34a" }}>✓ Link saved — ⬇ Export (top right), then run brb_all. <span style={{ color: "var(--muted2,#aaa)" }}>{String(done.value).slice(0, 80)}</span></div>
                      ) : (
                        <div className="df-linkrow">
                          <input className="df-link-in" placeholder="Paste the Fandom or Image Comics page that fixes it…"
                            value={linkDraft[fid] || ""} onChange={e => setLinkDraft(d => ({ ...d, [fid]: e.target.value }))}
                            onKeyDown={e => { if (e.key === "Enter" && (linkDraft[fid] || "").trim()) resolve(c, fid, problemsFor(c)[0] || "no-cover", "fandom", linkDraft[fid].trim()); }} />
                          <button className="df-link-save" disabled={!(linkDraft[fid] || "").trim()}
                            onClick={() => resolve(c, fid, problemsFor(c)[0] || "no-cover", "fandom", (linkDraft[fid] || "").trim())}>Save link</button>
                        </div>
                      );
                    })()}
                  </div>
                ))}
                {openItems.tasks.map(t => (
                  <div key={t.id} className="df-oi" style={{ borderStyle: "dashed" }}>
                    <div className="df-oi-hd"><b>{t.title}</b></div>
                    <div className="df-oi-p">{t.problem}</div>
                    <div className="df-oi-p" style={{ color: "#b45309" }}>→ {t.action}</div>
                  </div>
                ))}
              </div>
            )}
          </section>
        );
      })()}

      {/* 📦 Restored books — the 744 put back on Nov 19 (brb_reclaim_restore.py). Live: a book
          leaves "Needs a box" once its Box # stops being UNKNOWN in the deployed data. */}
      {boxday && restored && restoredData && (restored.unknown.length + restored.copies.length + restoredData.noIssue.length) > 0 && (
        <section className="df-group" style={{ marginBottom: 14, order: BOOK_ORDER(restored.unknown.length + restored.copies.length + restoredData.noIssue.length) }}>
          <button className="df-group-hd" onClick={() => setRsOpen(o => !o)} style={{ borderLeft: "4px solid #16a34a" }}>
            <span className="df-group-name"><span className="df-chev">{rsOpen ? "▾" : "▸"}</span> 📦 Restored books — {restored.rows.length} put back Nov 19</span>
            <span className="df-chip-n">{restored.unknown.length + restored.copies.length + restoredData.noIssue.length}</span>
          </button>
          {rsOpen && (
            <div style={{ padding: "10px 14px", display: "flex", flexDirection: "column", gap: 8 }}>
              <Guide id="restored" />
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {([["box", `📍 Needs a box (${restored.unknown.length})`], ["copy", `⚠ Copies to verify (${restored.copies.length})`],
                   ["noissue", `✋ Not restored — no issue # (${restoredData.noIssue.length})`], ["placed", `✓ Back in their box (${restored.placed.length})`],
                   ["skipped", `↷ Already in your data (${restoredData.alreadyThere.length})`]] as const).map(([t, label]) => (
                  <button key={t} onClick={() => { setRsTab(t); setRsTitle(null); }}
                    style={{ border: `1px solid ${rsTab === t ? "#16a34a" : "var(--border,#2c2c38)"}`, background: rsTab === t ? "rgba(22,163,74,0.12)" : "transparent", color: "inherit", borderRadius: 999, padding: "4px 10px", cursor: "pointer", fontSize: "0.78rem" }}>{label}</button>
                ))}
              </div>
              {(rsTab === "box" || rsTab === "copy" || rsTab === "placed") && (() => {
                const list = rsTab === "box" ? restored.unknown : rsTab === "copy" ? restored.copies : restored.placed;
                const g = new Map<string, typeof list>();
                for (const r of list) { const t = r.c.Title; if (!g.has(t)) g.set(t, []); g.get(t)!.push(r); }
                const num = (x: string) => { const v = parseFloat(String(x).replace(/^#/, "")); return Number.isFinite(v) ? v : 1e9; };
                const groups = [...g.entries()].map(([t, rows]) => [t, rows.sort((a, b) => num(a.c.Issue) - num(b.c.Issue))] as const)
                  .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
                if (!groups.length) return <div style={{ fontSize: "0.85rem", color: "#16a34a", fontWeight: 600 }}>🎉 Nothing left here.</div>;
                return groups.map(([title, rows]) => {
                  const open = rsTitle === title;
                  return (
                    <div key={title} style={{ border: "1px solid var(--border,#2c2c38)", borderRadius: 8 }}>
                      <button onClick={() => setRsTitle(open ? null : title)}
                        style={{ width: "100%", textAlign: "left", background: "none", border: "none", color: "inherit", cursor: "pointer", padding: "7px 10px", fontSize: "0.85rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        <span className="df-chev">{open ? "▾" : "▸"}</span> <b>{title}</b> <span style={{ color: "var(--muted2,#aaa)" }}>· {rows.length} · #{rows.slice(0, 8).map(r => String(r.c.Issue).replace(/^#/, "")).join(", #")}{rows.length > 8 ? "…" : ""}</span>
                      </button>
                      {open && (
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 10, padding: "4px 10px 10px" }}>
                          {rows.map(r => (
                            <div key={r.entry} style={{ width: 120, display: "flex", flexDirection: "column", gap: 4, fontSize: "0.74rem" }}>
                              <CoverImage comic={r.c} width={120} height={180} style={{ borderRadius: 4 }} onClick={large => setCoverModal({ comic: r.c, large })} />
                              <div style={{ fontWeight: 700 }}>#{String(r.c.Issue).replace(/^#/, "")} <span style={{ color: "var(--muted2,#aaa)", fontWeight: 400 }}>v{r.c.Volume || "1"} · {r.c.Year}</span></div>
                              <div style={{ color: "var(--muted2,#aaa)" }}>was Box {r.old.replace(/^UNKNOWN.*/, "unknown")} → {/^UNKNOWN/i.test(String(r.c.Box)) ? <b style={{ color: "#d97706" }}>needs a box</b> : <b style={{ color: "#16a34a" }}>Box {r.c.Box}</b>}</div>
                              {onNavigate && (
                                <button className="df-solve" onClick={() => {
                                  const all = groups.flatMap(([, rs]) => rs);
                                  const why = (x: typeof r) => rsTab === "copy" ? `Restored Nov 19 as an extra copy (⚠ Verify Duplicate) — confirm you really own two, else tick Delete.`
                                    : rsTab === "box" ? `Restored Nov 19; its old box (${x.old.replace(/^UNKNOWN.*/, "unknown")}) is gone or full — find it and set its real Box #.`
                                    : `Restored Nov 19 into Box ${x.c.Box} (was ${x.old}).`;
                                  openFocus(rsTab === "copy" ? "Restored copies to verify" : rsTab === "box" ? "Restored books needing a box" : "Restored books",
                                    all.map(x => ({ title: x.c.Title, issue: String(x.c.Issue), box: String(x.c.Box), volume: String(x.c.Volume || "1"), problem: why(x), link: fandomGuess(x.c), linkLabel: "Fandom guess" })),
                                    all.indexOf(r));
                                }}>
                                  ✏️ {rsTab === "copy" ? "Check / delete copy" : "Set box"}
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                });
              })()}
              {rsTab === "box" && onNavigate && (
                <button className="df-link-save" style={{ alignSelf: "flex-start" }} onClick={() => onNavigate("locationcheck")}>🗺️ Open “Where Is It?” to walk your boxes</button>
              )}
              {rsTab === "noissue" && (
                <div style={{ fontSize: "0.82rem", display: "flex", flexDirection: "column", gap: 4 }}>
                  {restoredData.noIssue.map((r, i) => (
                    <div key={i}>• <b>{r.title}</b> <span style={{ color: "var(--muted2,#aaa)" }}>· vol {r.vol || "?"} · {r.year} · was Box {r.box} · {r.pub}</span> — <i>no issue number on the old row; find the book and add it via weekly intake</i></div>
                  ))}
                </div>
              )}
              {rsTab === "skipped" && (
                <div style={{ fontSize: "0.82rem", display: "flex", flexDirection: "column", gap: 4 }}>
                  {restoredData.alreadyThere.map((r, i) => (
                    <div key={i}>• <b>{r.title}</b> #{r.issue} <span style={{ color: "var(--muted2,#aaa)" }}>· vol {r.vol || "?"} · {r.year} · was Box {r.box}</span> — already in your data, not added twice</div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Reclaim missing books — dropped out of the inventory in past deploys (mostly the
          Jun 15 one). Still own -> restored to its old box after you confirm; Sold -> left out. */}
      {boxday && openReclaim.length > 0 && (
        <section className="df-group" style={{ marginBottom: 14, order: BOOK_ORDER(openReclaim.length) }}>
          <button className="df-group-hd" onClick={() => setRcOpen(o => !o)} style={{ borderLeft: "4px solid #dc2626" }}>
            <span className="df-group-name"><span className="df-chev">{rcOpen ? "▾" : "▸"}</span> 🛟 Reclaim missing books — do you still own these?</span>
            <span className="df-chip-n">{openReclaim.length}</span>
          </button>
          {rcOpen && (
            <div style={{ padding: "10px 14px", display: "flex", flexDirection: "column", gap: 8 }}>
              <Guide id="reclaim" />
              <div style={{ fontSize: "0.78rem", color: "var(--muted2,#aaa)" }}>
                These books were in your inventory and dropped out during a past update (most on Jun 15). Nothing is restored until you confirm the list.
                <b> Still own</b> = put it back in its old box · <b>Sold / gone</b> = leave it out. A click removes the book from this list; <b>Export</b> saves your answers.
              </div>
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", fontSize: "0.82rem" }}>
                <span>✓ restore <b>{reclaimDone.own}</b> · ✗ leave out <b>{reclaimDone.sold}</b> · left <b>{openReclaim.length}</b></span>
                <button className="df-link-save" disabled={!rcUndo.length} style={{ background: "transparent", color: "var(--muted,#888)" }} onClick={undoReclaim}>↶ Undo last</button>
              </div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {([[1, `Tier 1 · not in your data in ANY volume (${reclaimDone.t1})`, reclaimDone.t1], [2, `Tier 2 · same title+issue exists in another volume/year (${reclaimDone.t2})`, reclaimDone.t2]] as const).filter(x => x[2] > 0).map(([t, label]) => (
                  <button key={t} onClick={() => { setRcTier(t); setRcTitle(null); }}
                    style={{ border: `1px solid ${rcTier === t ? "#dc2626" : "var(--border,#2c2c38)"}`, background: rcTier === t ? "rgba(220,38,38,0.12)" : "transparent", color: "inherit", borderRadius: 999, padding: "4px 10px", cursor: "pointer", fontSize: "0.78rem" }}>{label}</button>
                ))}
              </div>
              <div style={{ fontSize: "0.78rem", color: "var(--muted2,#aaa)" }}>
                {rcTier === 1 ? <>Title + issue + volume checked: no copy of these exists today in any volume or the CC catalogs. <b>✓</b> = still own, restore it · <b>✗</b> = sold / gone.</>
                  : <>Your data still has this title + issue but in a <b>different volume or year</b> (shown under each book). <b>✓ Separate copy</b> = a second book that got lost, restore it · <b>✗ Same book</b> = it's the one already listed (its volume/year was just corrected).</>}
              </div>
              {reclaimGroups.map(([title, rows]) => {
                const open = rcTitle === title;
                return (
                  <div key={title} style={{ border: "1px solid var(--border,#2c2c38)", borderRadius: 6, fontSize: "0.82rem" }}>
                    <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", padding: "6px 10px" }}>
                      <button onClick={() => setRcTitle(open ? null : title)} style={{ background: "none", border: "none", color: "inherit", cursor: "pointer", padding: 0, textAlign: "left", flex: 1, minWidth: 160 }}>
                        <span className="df-chev">{open ? "▾" : "▸"}</span> <b>{title}</b> <span style={{ color: "var(--muted2,#aaa)" }}>· {rows.length} · #{rows.slice(0, 8).map(r => r.issue).join(", #")}{rows.length > 8 ? "…" : ""}</span>
                      </button>
                      {!open && (
                        <div style={{ display: "flex", gap: 4, width: "100%", overflow: "hidden" }} onClick={() => setRcTitle(title)}>
                          {[...rows.filter(r => rcCovers[r.id]), ...rows.filter(r => !rcCovers[r.id])].slice(0, 6).map(r => (
                            <div key={r.id} style={{ flexShrink: 0 }}>{rcCover(r, 44)}</div>
                          ))}
                        </div>
                      )}
                      <button className="df-link-save" onClick={() => decideReclaim(rows, "own")}>{rcTier === 1 ? "✓ All still own" : "✓ All separate copies"}</button>
                      <button className="df-link-save" style={{ background: "#6b7280" }} onClick={() => decideReclaim(rows, rcTier === 1 ? "sold" : "same")}>{rcTier === 1 ? "✗ All sold" : "✗ All same book"}</button>
                    </div>
                    {open && (
                      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", padding: "4px 10px 10px" }}>
                        {rows.map(r => (
                          <div key={r.id} style={{ width: 112, display: "flex", flexDirection: "column", gap: 4, alignItems: "center", textAlign: "center" }}>
                            {rcCover(r, 90)}
                            <FandomLinks comic={rcComic(r)} small />
                            <div><b>#{r.issue}</b> · Vol {r.vol || "?"} · {r.year}<br /><span style={{ color: "var(--muted2,#aaa)" }}>was Box {r.box} · {r.dropped.slice(5)}</span>
                              {r.tier === 2 && r.today && <><br /><span style={{ color: "#d97706" }}>today: {r.today}</span></>}</div>
                            <div style={{ display: "flex", gap: 4 }}>
                              <button className="df-link-save" style={{ padding: "3px 8px" }} title="Still own - restore it" onClick={() => decideReclaim([r], "own")}>✓</button>
                              <button className="df-link-save" style={{ padding: "3px 8px", background: "#6b7280" }} title={r.tier === 2 ? "Same book - already listed" : "Sold / gone"} onClick={() => decideReclaim([r], r.tier === 2 ? "same" : "sold")}>✗</button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Needs verify (Dec 4) — rows whose own data carries a doubt note: "[NEEDS VERIFY]",
          "Foil Cover (verify issue)", "(verify specific key)", "⚠️ NOT IN COLLECTION". These stay off the homepage until cleared. */}
      {verifyRows.length > 0 && (() => {
        const fieldsN: Record<string, number> = {};
        for (const x of verifyRows) for (const f of new Set(x.flags.map(g => g.field))) fieldsN[f] = (fieldsN[f] || 0) + 1;
        const shown = vfField === "all" ? verifyRows : verifyRows.filter(x => x.flags.some(g => g.field === vfField));
        const items: FocusItem[] = shown.map(({ c, flags }) => ({ title: c.Title, issue: String(c.Issue), box: String(c.Box || ""), volume: c.Volume ? String(c.Volume) : undefined,
          problem: flags.map(g => `${g.field.replace(/_/g, " ")}: ${g.text}`).join(" · "), link: fandomGuess(c), linkLabel: "Fandom guess" }));
        if (!boxday) return null;
        return (
          <section id="df-verify" className="df-group" style={{ marginBottom: 14, order: BOOK_ORDER(verifyRows.length), scrollMarginTop: 70 }}>
            <button className="df-group-hd" onClick={() => setVfOpen(o => !o)} style={{ borderLeft: "4px solid #f59e0b" }}>
              <span className="df-group-name"><span className="df-chev">{vfOpen ? "▾" : "▸"}</span> ⚠️ Needs verify — notes that doubt the row's own data</span>
              <span className="df-chip-n">{verifyRows.length}</span>
            </button>
            {vfOpen && (
              <div style={{ padding: "10px 14px", display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ fontSize: "0.78rem", color: "var(--muted2,#aaa)" }}>
                  Fix the value (or delete the note) on Edit Comic and the row drops off this list on the next deploy. These books are hidden from the homepage until then.
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {[["all", verifyRows.length] as [string, number], ...Object.entries(fieldsN).sort((a, b) => b[1] - a[1])].map(([f, n]) => (
                    <button key={f} onClick={() => setVfField(f)}
                      style={{ border: `1px solid ${vfField === f ? "#f59e0b" : "var(--border,#2c2c38)"}`, background: vfField === f ? "rgba(245,158,11,0.14)" : "transparent", color: "inherit", borderRadius: 999, padding: "4px 10px", cursor: "pointer", fontSize: "0.78rem" }}>
                      {f === "all" ? "All" : f.replace(/_/g, " ")} ({n})</button>
                  ))}
                </div>
                <button className="df-link-save" style={{ alignSelf: "flex-start", background: "#f59e0b", color: "#111" }}
                  onClick={() => openFocus("Needs verify", items, 0)}>▶ Work through all {items.length} on Edit Comic (‹ Prev / Next ›)</button>
                {items.map((it, i) => (
                  <div key={i} className="df-oi">
                    <div className="df-oi-hd"><b>{it.title} #{String(it.issue).replace(/^#/, "")}</b> <span>📦 {String(it.box || "").replace(/^UNKNOWN.*/, "UNKNOWN")}</span></div>
                    <div className="df-oi-p" style={{ overflowWrap: "anywhere" }}>{it.problem}</div>
                    <BoxDayTick comic={{ Title: String(it.title), Issue: String(it.issue).replace(/^#/, ""), Box: String(it.box || "") }} page="Data Fix" problem="needs-verify" why="needs verify - check it with the book in hand" fixes={fixes} setFixes={setFixes} />
                    <div className="df-oi-btns">
                      {it.link && <a className="df-find" href={it.link} target="_blank" rel="noopener noreferrer">🔗 Fandom guess ↗</a>}
                      <button className="df-solve" onClick={() => openFocus("Needs verify", items, i)}>✏️ Edit</button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        );
      })()}

      {/* Arc-name conflicts — Fandom and Comic Vine name a different story arc for
          the same book. Keep Fandom, take Comic Vine, or paste the right Fandom page
          (the Mac run reads the arc off that page). */}
      {/* Dec 29 (Robert): "Fandom arc data should over-rule Comic Vine arc data" - no per-book choice needed any more:
          the sheet keeps the Fandom arc (brb_apply_arcs never lets Comic Vine replace it), so this section is retired */}
      {ARC_CONFLICTS_ASK && openArcConflicts.length > 0 && (
        <section className="df-group" style={{ marginBottom: 14, order: -(openArcConflicts.length) }}>
          <button className="df-group-hd" onClick={() => setAcOpen(o => !o)} style={{ borderLeft: "4px solid #4f46e5" }}>
            <span className="df-group-name">
              <span className="df-chev">{acOpen ? "▾" : "▸"}</span> 🧭 Arc conflicts — Fandom vs Comic Vine
            </span>
            <span className="df-chip-n">{openArcConflicts.length}</span>
          </button>
          {acOpen && (
            <div style={{ padding: "10px 14px", display: "flex", flexDirection: "column", gap: 8 }}>
              <Guide id="arc-conflict" />
              <div style={{ fontSize: "0.78rem", color: "var(--muted2,#aaa)" }}>
                The two sources call this book's story arc different things. Open either page to check, then <b>Keep Fandom</b>, <b>Use Comic Vine</b>,
                or paste the correct Fandom issue page — the next <code>brb_all</code> reads the arc off that page (and fixes the volume from the link).
              </div>
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <button className="df-link-save" onClick={() => {
                  if (!confirm(`Keep Fandom's arc for all ${openArcConflicts.length} remaining conflicts? (Each is remembered and never re-asked.)`)) return;
                  const at = new Date().toISOString();
                  setFixes(prev => {
                    const n = new Map(prev);
                    for (const { a } of openArcConflicts) n.set(`${a.id}|||arc`, { id: `${a.id}|||arc`, title: a.title, issue: a.issue, box: a.box,
                      problem: "arc-conflict", kind: "solution", value: "keep-fandom", at } as FixRecord);
                    saveFixes(n); return n;
                  });
                  setMeta(bumpStreak()); setPop(p => p + 1);
                }}>✓ Keep Fandom for all {openArcConflicts.length}</button>
                <span style={{ fontSize: "0.78rem", color: "var(--muted2,#aaa)" }}>Pick Comic Vine / paste a link on the exceptions first — then sweep the rest.</span>
              </div>
              {openArcConflicts.map(({ a, c }) => {
                const aid = `${a.id}|||arc`;
                const book = c ?? ({ Title: a.title, Issue: a.issue, Box: a.box, Volume: a.vol, Year: String(a.year ?? "") } as unknown as Comic);
                return (
                  <div key={aid} style={{ display: "flex", gap: 10, alignItems: "flex-start", flexWrap: "wrap", border: "1px solid var(--border,#2c2c38)", borderRadius: 6, padding: "8px 10px", fontSize: "0.82rem" }}>
                    <CoverImage comic={book} width={44} height={66} />
                    <div style={{ flex: "1 1 260px", minWidth: 0 }}>
                      <div style={{ fontWeight: 700 }}>{a.title} #{a.issue} <span style={{ fontWeight: 400, color: "var(--muted2,#aaa)" }}>· Vol {a.vol || "1"} · {a.year ?? "—"} · Box {a.box || "—"}</span></div>
                      <div style={{ marginTop: 4 }}>
                        <span style={{ color: "#16a34a", fontWeight: 700 }}>Fandom:</span> {a.fandom.name || "—"}{partTxt(a.fandom)}
                        {a.fandom.source && <> · <a className="df-find" href={a.fandom.source} target="_blank" rel="noopener noreferrer">open ↗</a></>}
                      </div>
                      <div>
                        <span style={{ color: "#c2410c", fontWeight: 700 }}>Comic Vine:</span> {cleanArc(a.cv.name)}{partTxt(a.cv)}
                        {a.cv.url && <> · <a className="df-find" href={a.cv.url} target="_blank" rel="noopener noreferrer">open ↗</a></>}
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", flex: "1 1 300px" }}>
                      <button className="df-link-save" onClick={() => resolve(book, aid, "arc-conflict", "solution", "keep-fandom")}>Keep Fandom</button>
                      <button className="df-link-save" style={{ background: "#c2410c" }} onClick={() => resolve(book, aid, "arc-conflict", "solution", "use-cv")}>Use Comic Vine</button>
                      <input className="df-link-in" style={{ flex: 1, minWidth: 150 }} placeholder="…or paste the right Fandom page"
                        value={linkDraft[aid] || ""} onChange={e => setLinkDraft(d => ({ ...d, [aid]: e.target.value }))}
                        onKeyDown={e => { if (e.key === "Enter" && (linkDraft[aid] || "").trim()) resolve(book, aid, "arc-conflict", "fandom", linkDraft[aid].trim()); }} />
                      <button className="df-link-save" disabled={!(linkDraft[aid] || "").trim()}
                        onClick={() => resolve(book, aid, "arc-conflict", "fandom", (linkDraft[aid] || "").trim())}>Save link</button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Fandom fill — unresolved: books with a Fandom cover still missing a
          creator/date that the wiki lookup couldn't fill (too new, no mapped
          wiki, or a volume mismatch). Surfaced for manual investigation. */}
      {openUnresolved.length > 0 && (
        <section id="df-unresolved" className="df-group" style={{ marginBottom: 14, order: -(openUnresolved.length), scrollMarginTop: 70 }}>
          <button className="df-group-hd" onClick={() => setUrOpen(o => !o)} style={{ borderLeft: "4px solid #0e7490" }}>
            <span className="df-group-name">
              <span className="df-chev">{urOpen ? "▾" : "▸"}</span> 🔍 Fandom fill — unresolved (investigate)
            </span>
            <span className="df-chip-n">{openUnresolved.length}</span>
          </button>
          {urOpen && (
            <div style={{ padding: "10px 14px", display: "flex", flexDirection: "column", gap: 8 }}>
              <Guide id="unresolved" />
              <div style={{ fontSize: "0.78rem", color: "var(--muted2,#aaa)" }}>
                The wiki page didn't exist at run time — but if you find a working one, paste it and it applies next run (exactly like the other cards).
              </div>
              {openUnresolved.map((u, i) => {
                const c = comicByKey.get(normTitleKey(u.title) + "|||" + String(u.issue).replace(/^#/, ""));
                const id = c ? comicId(c) : "";
                const saved = !!id && fixes.has(id);
                return (
                  <div key={u.title + u.issue + i} style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap", alignItems: "center", padding: "6px 9px", borderBottom: "1px solid var(--border,#2c2c38)", fontSize: "0.82rem" }}>
                    {c && <CoverImage comic={c} width={60} height={90} style={{ borderRadius: 3, flexShrink: 0 }} onClick={large => setCoverModal({ comic: c, large })} />}
                    <div style={{ minWidth: 200, flex: 1 }}>
                      <a href={`https://www.google.com/search?q=${encodeURIComponent(`${u.title} #${u.issue} fandom comic`)}`} target="_blank" rel="noopener noreferrer" style={{ fontWeight: 600, color: "inherit", textDecoration: "none" }}>{u.title} <b>#{u.issue}</b> 🔍↗</a>
                      <div style={{ color: "var(--muted2,#aaa)", fontSize: "0.72rem" }}>{u.reason}</div>
                      <FandomLinks comic={{ Title: u.title, Issue: u.issue, Volume: (u as { volume?: string }).volume, Publisher: (u as { publisher?: string }).publisher }} small />
                    </div>
                    {c ? (
                      saved ? <span style={{ color: "#16a34a", fontWeight: 700 }}>✓ link queued</span> : (
                        <div className="df-linkrow" style={{ flex: 1, minWidth: 220, maxWidth: 420 }}>
                          <input className="df-link-in" placeholder="Paste Fandom or Image Comics link that fixes it…"
                            value={linkDraft[id] || ""} onChange={e => setLinkDraft(d => ({ ...d, [id]: e.target.value }))}
                            onKeyDown={e => { if (e.key === "Enter" && (linkDraft[id] || "").trim()) resolve(c, id, "no-date", "fandom", linkDraft[id].trim()); }} />
                          <button className="df-link-save" disabled={!(linkDraft[id] || "").trim()}
                            onClick={() => resolve(c, id, "no-date", "fandom", (linkDraft[id] || "").trim())}>Save link</button>
                        </div>
                      )
                    ) : <span style={{ color: "var(--muted,#888)", fontSize: "0.72rem" }}>no inventory row match</span>}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Title cleanup — merge split spellings (same series), review near-identical. */}
      {(collisions.length > 0 || fuzzy.length > 0) && (
        <section className="df-group" style={{ marginBottom: 14, order: -(collisions.length + fuzzy.length) }}>
          <button className="df-group-hd" onClick={() => setTcOpen(o => !o)} style={{ borderLeft: "4px solid #b45309" }}>
            <span className="df-group-name"><span className="df-chev">{tcOpen ? "▾" : "▸"}</span> 🔤 Title cleanup — merge split spellings</span>
            <span className="df-chip-n">{collisions.length + fuzzy.length}</span>
          </button>
          {tcOpen && (
            <div style={{ padding: "10px 14px" }}>
              <Guide id="title-cleanup" />
              {collisions.length > 0 && (
                <>
                  <div style={{ fontSize: "0.8rem", color: "var(--muted2,#aaa)", marginBottom: 8 }}>
                    Same series, different spelling. Click the spelling to <b>keep</b> — the others rename to it. <b style={{ color: "#7c3aed" }}>🔗</b> = that spelling already has a Fandom cover, so prefer it (the merge keeps the cover either way). Then Export and run <code>brb_all</code>.
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", margin: "0 0 12px", position: "sticky", top: 0, background: "var(--surface,#1a1a22)", padding: "6px 0", zIndex: 5 }}>
                    <button onClick={exportTitleAliases} disabled={!mergeQueuedCount}
                      style={{ fontSize: "0.82rem", fontWeight: 700, border: "none", borderRadius: 7, padding: "7px 14px",
                        cursor: mergeQueuedCount ? "pointer" : "default",
                        background: mergeQueuedCount ? "#16a34a" : "var(--surface2,#26262f)", color: mergeQueuedCount ? "#04220f" : "var(--muted,#888)" }}>
                      ⬇ Export {mergeQueuedCount || ""} title alias{mergeQueuedCount === 1 ? "" : "es"}
                    </button>
                    <span style={{ fontSize: "0.72rem", color: "var(--muted,#888)" }}>Drop in ~/Downloads → run brb_all. Applied every run, so it sticks for good.</span>
                  </div>
                  {collisions.map(g => {
                    const chosenT = titleMerges[g.key];
                    const fromLink = !!canonicalFromFandom(titleLinks[g.key] || "");
                    return (
                      <div key={g.key} style={{ display: "flex", flexDirection: "column", gap: 6, padding: "8px 0", borderBottom: "1px solid var(--border,#2c2c38)" }}>
                        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                          {g.spellings.map(s => {
                            const chosen = chosenT === s.t;
                            return (
                              <button key={s.t} onClick={() => setTitleMerges(prev => ({ ...prev, [g.key]: s.t }))}
                                title={s.linked ? "This spelling already has a Fandom cover" : undefined}
                                style={{ fontSize: "0.82rem", padding: "4px 10px", borderRadius: 6, cursor: "pointer",
                                  border: `1.5px solid ${chosen ? "#16a34a" : s.linked ? "#7c3aed" : "var(--border,#2c2c38)"}`,
                                  background: chosen ? "#16653420" : "var(--surface2,#26262f)",
                                  color: chosen ? "#16a34a" : "var(--text,#eee)", fontWeight: chosen ? 700 : 400 }}>
                                {chosen ? "✓ keep " : ""}{s.linked ? "🔗 " : ""}{s.t} <span style={{ opacity: 0.6 }}>×{s.n}</span>
                              </button>
                            );
                          })}
                          {chosenT && (
                            <button onClick={() => { setTitleMerges(prev => { const n = { ...prev }; delete n[g.key]; return n; }); setTitleLinks(prev => { const n = { ...prev }; delete n[g.key]; return n; }); }}
                              style={{ fontSize: "0.72rem", background: "none", border: "none", color: "var(--muted,#888)", cursor: "pointer" }}>clear</button>
                          )}
                        </div>
                        <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
                          {g.spellings.map(sp => (
                            <div key={sp.t}>
                              <div style={{ fontSize: "0.68rem", color: "var(--muted2,#aaa)", marginBottom: 2, maxWidth: 240, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{sp.t}</div>
                              {strip(coversFor(sp.t, undefined, 3), 46)}
                            </div>
                          ))}
                        </div>
                        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                          <a className="df-find" href={fandomTitleSearch(g.spellings[0].t)} target="_blank" rel="noopener noreferrer"
                            style={{ fontSize: "0.78rem", color: "#5ab0e0", textDecoration: "none", whiteSpace: "nowrap" }}>🔍 Find on Fandom ↗</a>
                          <input value={titleLinks[g.key] || ""} onChange={e => setLink(g.key, e.target.value)}
                            placeholder="…then paste the Fandom link here (its title wins)"
                            style={{ flex: 1, minWidth: 220, fontSize: "0.78rem", padding: "5px 9px", borderRadius: 5, border: "1.5px solid var(--border,#2c2c38)", background: "var(--bg,#141419)", color: "var(--text,#eee)" }} />
                          {fromLink && <span style={{ fontSize: "0.78rem", color: "#16a34a", fontWeight: 700 }}>→ {chosenT}</span>}
                        </div>
                      </div>
                    );
                  })}
                </>
              )}
              {fuzzy.length > 0 && (
                <div style={{ marginTop: 14 }}>
                  <div style={{ fontSize: "0.8rem", color: "var(--muted2,#aaa)", marginBottom: 6 }}>
                    Near-identical — may be <b>distinct</b> series (e.g. “Year One” vs “Year Two”). Review; rename via the Edit page only if truly the same.
                  </div>
                  {fuzzy.map((p, i) => (
                    <div key={i} style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap", padding: "6px 0", fontSize: "0.8rem", borderBottom: "1px solid var(--border,#2c2c38)" }}>
                      <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
                        {[p.a, p.b].map(t => (
                          <div key={t}>
                            <div style={{ fontSize: "0.72rem", marginBottom: 2, maxWidth: 240 }}>{t}</div>
                            {strip(coversFor(t, undefined, 3), 46)}
                          </div>
                        ))}
                      </div>
                      <a href={`https://www.google.com/search?q=${encodeURIComponent(p.a + " vs " + p.b + " comic series")}`} target="_blank" rel="noopener noreferrer" style={{ color: "#1d6fa4", textDecoration: "none" }}>check ↗</a>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Groups */}
      {groups.map(g => {
        if (boxday !== BOOK_PIDS.has(g.pid)) return null;   // Dec 21: book-in-hand groups live on the Box Day page
        const gopen = openGroups[g.pid] ?? false;          // every section starts closed
        return (
          <section key={g.pid} className="df-group" style={{ order: BOOK_PIDS.has(g.pid) ? BOOK_ORDER(g.count) : -(g.count) }}>
            <button className="df-group-hd" onClick={() => setOpenGroups(o => ({ ...o, [g.pid]: !gopen }))}
              style={{ borderLeft: `4px solid ${g.problem.color}` }}>
              <span className="df-group-name"><span className="df-chev">{gopen ? "▾" : "▸"}</span> {g.problem.label}</span>
              <span className="df-group-meta"><span className="df-group-blurb">{g.problem.blurb}</span> <b className="df-group-count" style={{ color: g.problem.color }}>{g.count.toLocaleString()}</b>{!g.problem.info && <> <Trend now={counts[g.pid] || 0} prev={dfPrev[`df:${g.pid}`]} goodUp={false} /></>}</span>
            </button>
            {gopen && <Guide id={g.pid} />}
            {gopen && g.pubs.map(pg => (
              <div key={pg.pub} className="df-pub">
                <div className="df-pub-hd">{pg.pub} <span className="df-pub-n">{pg.items.length}</span></div>
                <div className="df-grid">
                  {pg.items.map(({ c, id, also }, k) => (
                    <div key={`${id}|${k}`} className={`df-card${leaving.has(id) ? " leaving" : ""}`}>
                      <CoverImage comic={c} width={210} height={315} objectFit="contain"
                        style={{ background: "#0d0d12", border: "1px solid var(--border)" }}
                        onClick={(large) => setCoverModal({ comic: c, large })} />
                      <div className="df-info">
                        <div className="df-title">{c.Title} <span className="df-iss">#{c.Issue}</span></div>
                        <div className="df-metaline">
                          <span className="df-year">{yearOf(c)}</span>
                          {(c as { Pub_Date?: string }).Pub_Date && <span className="df-pd">📅 {fmtPubDate((c as { Pub_Date?: string }).Pub_Date)}</span>}
                          {c.Box && <span className="df-box">📦{c.Box}</span>}
                          {(c.Volume || "").trim() && <span className="df-vol">Vol {c.Volume}</span>}
                        </div>
                        {also.length > 0 && (
                          <div className="df-one-link">🔗 One link fixes {also.length + 1}: <b>{[g.pid, ...also].map(p => PROBLEM_MAP[p]?.label || p).join(" · ")}</b></div>
                        )}
                        <div className="df-solutions">
                          {g.problem.solutions.map(s => (
                            <button key={s.key} className="df-solve" onClick={() => resolve(c, id, g.pid, "solution", s.key)}>{s.label}</button>
                          ))}
                          <FandomLinks comic={c} />
                          <button className="df-solve" onClick={() => {
                            const all = g.pubs.flatMap(pg => pg.items.map(x => x.c));
                            openFocus(g.problem.label, all.map(x => ({
                              title: x.Title, issue: String(x.Issue), box: String(x.Box), volume: String(x.Volume || "1"),
                              problem: `${g.problem.label} — ${g.problem.blurb}`, link: fandomGuess(x), linkLabel: "Fandom guess",
                            })), all.indexOf(c));
                          }}>✏️ Edit</button>
                        </div>
                        {g.problem.vol && (
                          <div className="df-linkrow">
                            <input className="df-link-in" style={{ maxWidth: 120 }} inputMode="numeric" placeholder="Set volume → e.g. 3"
                              value={volDraft[id] || ""} onChange={e => setVolDraft(d => ({ ...d, [id]: e.target.value.replace(/[^0-9]/g, "") }))}
                              onKeyDown={e => { if (e.key === "Enter" && (volDraft[id] || "").trim()) resolve(c, id, g.pid, "solution", `vol:${volDraft[id].trim()}`); }} />
                            <button className="df-link-save" style={{ background: "#7c3aed" }} disabled={!(volDraft[id] || "").trim()}
                              onClick={() => resolve(c, id, g.pid, "solution", `vol:${(volDraft[id] || "").trim()}`)}>Set volume</button>
                          </div>
                        )}
                        {g.problem.yr && (
                          <div className="df-linkrow">
                            <input className="df-link-in" style={{ maxWidth: 120 }} inputMode="numeric" maxLength={4} placeholder="Set year → e.g. 2012"
                              value={yearDraft[id] || ""} onChange={e => setYearDraft(d => ({ ...d, [id]: e.target.value.replace(/[^0-9]/g, "").slice(0, 4) }))}
                              onKeyDown={e => { if (e.key === "Enter" && /^\d{4}$/.test(yearDraft[id] || "")) resolve(c, id, g.pid, "solution", `year:${yearDraft[id].trim()}`); }} />
                            <button className="df-link-save" style={{ background: "#0e7490" }} disabled={!/^\d{4}$/.test(yearDraft[id] || "")}
                              onClick={() => resolve(c, id, g.pid, "solution", `year:${(yearDraft[id] || "").trim()}`)}>Set year</button>
                          </div>
                        )}
                        {g.pid === "cover-no-data" && (
                          <div style={{ fontSize: ".75rem", color: "#059669", margin: "2px 0" }}>
                            Missing: <b>{missingData(c).join(" · ")}</b>
                          </div>
                        )}
                        {g.pid === "likely-variant" && (() => {
                          // Dec 6: what the notes say, whether that note sits on other volumes (copied), and the
                          // book's own Fandom page (its covers list shows every variant)
                          const sig = variantSignal(c as never);
                          const vols = sig ? copiedVariants.get(`${c.Title}|${String(c.Issue)}|${sig.key}`) : undefined;
                          const page = fandomGuess(c);
                          return (
                            <div style={{ fontSize: ".74rem", margin: "2px 0 -2px", display: "flex", flexDirection: "column", gap: 3 }}>
                              {sig ? <span>🎨 Notes say: <b>{sig.label}</b></span> : <span>🎨 CC1 cover-buy (no variant named in the notes)</span>}
                              {vols && vols.size > 1 && (
                                <span style={{ color: "#b45309" }}>⚠️ The same note is on {vols.size} volumes of #{String(c.Issue)} ({[...vols].join(", ")}) - it was copied; only the book in hand says which is the variant (Box Day).</span>
                              )}
                              {page && !page.includes("google.com") && <a className="df-find" style={{ alignSelf: "flex-start" }} href={page} target="_blank" rel="noopener noreferrer">🔗 This issue's Fandom page (all its covers) ↗</a>}
                              <span style={{ color: "var(--muted,#888)" }}>Cover right? Hit <b>✓ Cover's right</b> above. The next variant-cover run fills the rest from that page; paste a link only for a wrong cover.</span>
                            </div>
                          );
                        })()}
                        <div className="df-linkrow">
                          <input className="df-link-in" placeholder="Paste Fandom or Image Comics link that fixes it…"
                            value={linkDraft[id] || ""} onChange={e => setLinkDraft(d => ({ ...d, [id]: e.target.value }))}
                            onKeyDown={e => { if (e.key === "Enter" && (linkDraft[id] || "").trim()) resolve(c, id, g.pid, "fandom", linkDraft[id].trim()); }} />
                          <button className="df-link-save" disabled={!(linkDraft[id] || "").trim()}
                            onClick={() => resolve(c, id, g.pid, "fandom", (linkDraft[id] || "").trim())}>Save link</button>
                        </div>
                        {/* Dec 19 (Robert): settle it with the book in hand - brb_all (brb_box_day.py) lists it in BOX_DAY.md */}
                        <label className="df-boxday" title="Can't settle it online - add it to the Box Day list and take it off Data Fix">
                          <input type="checkbox" onChange={e => { if (e.target.checked) resolve(c, id, g.pid, "solution",
                            `box-day: ${PROBLEM_MAP[g.pid]?.label || g.pid} - check it with the book in hand (Data Fix)`); }} /> 📦 Box Day</label>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </section>
        );
      })}
      </div>

      {coverModal && <CoverModal comic={coverModal.comic} largeUrl={coverModal.large} onClose={() => setCoverModal(null)} />}
    </div>
  );
}

// problems one pasted Fandom link clears together (the page fills date, volume, credits and cover at once)
const LINK_FIXES = new Set<ProblemId>(["no-cover", "cover-no-data", "no-date", "no-volume", "date-conflict", "no-year", "likely-variant"]);

const V2_CSS = `
.df-one-link{font-size:.74rem;margin:2px 0 4px;padding:4px 8px;border-radius:8px;background:#ecfeff;color:#0e7490;overflow-wrap:anywhere}
.df-v2{--surface:#fff;--surface2:#f5f5f7;--bg:#fff;--border:rgba(0,0,0,.08);--muted:#86868b;--muted2:#6e6e73;--text:#1d1d1f;
  max-width:1100px;margin:0 auto;padding:22px 16px 90px;background:#f5f5f7;color:#1d1d1f;min-height:100%;box-sizing:border-box}
.df-top{margin-bottom:14px}
.df-fixmode{margin-top:10px;border:0;border-radius:999px;padding:10px 16px;font:inherit;font-weight:700;font-size:.88rem;background:linear-gradient(90deg,#0891b2,#15803d);color:#fff;cursor:pointer;max-width:100%;text-align:left}
.df-eyebrow{font-size:.72rem;font-weight:800;letter-spacing:2px;text-transform:uppercase;color:#86868b}
.df-big{margin:4px 0 6px;font-size:clamp(1.8rem,5vw,2.6rem);font-weight:800;letter-spacing:-.03em;line-height:1.05}
.df-lede{margin:0;max-width:640px;color:#6e6e73;font-size:.95rem;line-height:1.5}
.df-fact{all:unset;cursor:pointer;box-sizing:border-box;display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;width:100%;padding:12px 16px;margin-bottom:16px;border-radius:16px;background:linear-gradient(100deg,#1d1d1f,#3a3a5a);color:#fff}
.df-fact-eye{font-size:.66rem;font-weight:800;letter-spacing:2px;text-transform:uppercase;color:#fde68a}
.df-fact-t{flex:1;min-width:0;font-size:.95rem;overflow-wrap:anywhere;animation:df-rise .5s cubic-bezier(.2,.8,.2,1)}
.df-fact-n{font-size:.72rem;color:#a1a1aa}
@keyframes df-rise{from{transform:translateY(8px);opacity:0}to{transform:none;opacity:1}}
.df-v2 .df-hero{border:none;border-radius:20px;box-shadow:0 4px 16px rgba(0,0,0,.05);padding:18px 20px}
.df-v2 .df-h1{font-size:.72rem;font-weight:800;letter-spacing:2px;text-transform:uppercase;color:#86868b;margin-bottom:6px}
.df-v2 .df-streak,.df-v2 .df-share{border:none;border-radius:16px;background:#f5f5f7}
.df-v2 .df-ring-in{background:#fff}
.df-v2 .df-chip{background:#fff;border-color:rgba(0,0,0,.08);color:#3a3a3c;border-radius:999px;padding:6px 13px}
.df-v2 .df-chip-n{background:#1d1d1f}
.df-v2 .df-export,.df-v2 .df-reset{border-radius:999px;background:#fff}
.df-v2 .df-reset.on{background:#1d4ed8;border-color:#1d4ed8;color:#fff}   /* Dec 28: was white-on-white */
.df-v2 .df-guide{background:#fff;border-color:rgba(0,0,0,.06);border-radius:14px}
section.df-group[data-empty="1"]{display:none!important}
.df-jump{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:0 0 16px}
.df-jump>span{font-size:.78rem;color:#86868b;font-weight:700}
.df-jump-b{display:inline-flex;align-items:center;gap:6px;border:1px solid rgba(0,0,0,.08);background:#fff;color:#1d1d1f;border-radius:999px;padding:5px 6px 5px 12px;font:inherit;font-size:.8rem;font-weight:600;cursor:pointer;max-width:100%;overflow-wrap:anywhere;text-align:left}
.df-jump-b b{background:#f5f5f7;border-radius:999px;padding:1px 8px;font-size:.72rem}
.df-jump-b:hover{background:#1d1d1f;color:#fff}
.df-jump-b:hover b{background:rgba(255,255,255,.2)}
.df-jump-b.first{background:#1d1d1f;color:#fff}
.df-jump-b.first b{background:#fde68a;color:#1d1d1f}
.df-v2 .df-group{background:#fff;border-radius:20px;box-shadow:0 4px 16px rgba(0,0,0,.05);overflow:hidden}
.df-v2 .df-group-hd{background:#fff;border-radius:0;margin:0;padding:14px 16px;scroll-margin-top:100px}
.df-v2 .df-group-hd:hover{background:#fafafa}
.df-v2 .df-group-name{font-size:1.02rem;font-weight:700;overflow-wrap:anywhere}
.df-v2 .df-card{border-radius:14px;box-shadow:0 2px 8px rgba(0,0,0,.04)}
.df-v2 .df-solve{border-radius:999px;background:#f5f5f7}
.df-v2 .df-link-save{border-radius:999px}
.df-v2 .df-link-in{border-radius:999px;background:#f5f5f7}
.df-v2 .df-clear{background:#ecfdf3;border-color:#bbf7d0;color:#15803d;border-radius:20px}
.df-v2 .df-pd,.df-v2 .df-box{color:#0066cc}
`;

const CSS = `
.df-hp{background:var(--surface,#1a1a22);border:1px solid var(--border,#2c2c38);border-radius:14px;padding:10px 16px;margin:0 0 14px}
.df-hp summary{cursor:pointer;font-weight:700;font-size:15px}
.df-hp summary span{font-weight:400;opacity:.65;font-size:13px;margin-left:8px}
.df-hp-legend{display:flex;flex-wrap:wrap;gap:14px;font-size:12px;margin:10px 0 4px;opacity:.85}
.df-hp-legend i{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:5px;vertical-align:-1px}
.df-hp-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:12px;margin-top:8px}
.df-hp-card{display:flex;flex-direction:column;align-items:center;gap:6px;padding:10px;border-radius:12px;background:var(--surface2,#22222c)}
.df-hp-pie{width:110px;height:110px;border-radius:50%;display:grid;place-items:center}
.df-hp-in{width:66px;height:66px;border-radius:50%;background:var(--surface2,#22222c);display:grid;place-items:center;font-weight:700;font-size:14px}
.df-hp-name{font-weight:700;font-size:13px}
.df-hp-t{font-size:12px;border-collapse:collapse;width:100%}
.df-hp-t td{padding:1px 4px}.df-hp-t td:last-child{text-align:right;font-variant-numeric:tabular-nums;font-weight:600}
.df-hp-why{font-size:11px;opacity:.6;text-align:center}
.df-hero{display:flex;gap:18px;align-items:center;background:var(--surface,#1a1a22);border:1px solid var(--border,#2c2c38);border-radius:14px;padding:16px 18px;margin-bottom:16px;flex-wrap:wrap}
.df-ring{width:96px;height:96px;border-radius:50%;display:flex;align-items:center;justify-content:center;flex-shrink:0;transition:background .5s ease}
.df-ring-in{width:74px;height:74px;border-radius:50%;background:var(--bg,#111);display:flex;flex-direction:column;align-items:center;justify-content:center}
.df-ring-pct{font-size:1.4rem;font-weight:800;color:var(--text,#eee);font-variant-numeric:tabular-nums;line-height:1}
.df-ring-lbl{font-size:.62rem;letter-spacing:1px;color:var(--muted,#888);text-transform:uppercase}
.df-hero-mid{flex:1;min-width:240px}
.df-h1{margin:0 0 4px;font-size:1.6rem}
.df-sub{color:var(--muted,#888);margin:0 0 10px;font-size:.84rem;line-height:1.45;max-width:60ch}
.df-bar{height:8px;background:var(--surface2,#26262f);border-radius:5px;overflow:hidden}
.df-bar-fill{height:100%;background:linear-gradient(90deg,#22c55e,#16a34a);border-radius:5px;transition:width .5s ease}
.df-counts-line{font-size:.8rem;color:var(--muted2,#bbb);margin-top:6px;font-variant-numeric:tabular-nums}
.df-counts-line b{color:var(--text,#eee)}
.df-streak{display:flex;flex-direction:column;align-items:center;justify-content:center;background:var(--surface2,#26262f);border:1px solid var(--border,#2c2c38);border-radius:12px;padding:10px 16px;min-width:96px}
.df-streak-flame{font-size:1.5rem;line-height:1;animation:df-pop .4s ease}
.df-streak-n{font-size:1.5rem;font-weight:800;color:#f59e0b;line-height:1.1;font-variant-numeric:tabular-nums}
.df-share{display:flex;flex-direction:column;align-items:center;justify-content:center;background:var(--surface2,#26262f);border:1px solid var(--border,#2c2c38);border-radius:12px;padding:10px 16px;min-width:96px;text-align:center}
.df-share-n{font-size:1.5rem;font-weight:800;line-height:1.1;font-variant-numeric:tabular-nums;-webkit-background-clip:text;background-clip:text;color:transparent}
.df-streak-lbl{font-size:.62rem;letter-spacing:1px;color:var(--muted,#888);text-transform:uppercase}
.df-today{font-size:.66rem;color:var(--muted2,#bbb);margin-top:4px;text-align:center}
@keyframes df-pop{0%{transform:scale(.4);opacity:.3}60%{transform:scale(1.3)}100%{transform:scale(1)}}
.dfw-fd-g{padding:10px 0;border-bottom:1px solid rgba(0,0,0,.06)}
.dfw-fd-c{display:flex;gap:10px;align-items:flex-start;margin:8px 0}
.dfw-fd-c.ok{opacity:.5}
.dfw-fd-n{font-size:.76rem;color:#3a3a3c;font-style:italic;overflow-wrap:anywhere}
.dfw-fd-s{font-size:.74rem;color:#b45309;font-weight:600;overflow-wrap:anywhere}
.df-to-bd{margin:0 0 14px;padding:10px 14px;border-radius:12px;background:rgba(180,83,9,.08);color:#b45309;font-size:.86rem;cursor:pointer}
.df-bd{margin:0 0 18px;border:1px solid rgba(0,0,0,.08);border-radius:14px;background:#fff;padding:12px 14px}
.df-bd h3{margin:0 0 4px;font-size:1.05rem}
.df-bd-sub{font-size:.8rem;color:#6e6e73;margin-bottom:8px}
.df-bd details{border-top:1px solid rgba(0,0,0,.06);padding:6px 0}
.df-bd summary{cursor:pointer;font-weight:700;font-size:.88rem}
.df-bd summary span{font-weight:600;color:#b45309;margin-left:6px}
.df-bd ul{margin:6px 0 4px;padding-left:18px}
.df-bd li{font-size:.82rem;margin:3px 0;overflow-wrap:anywhere}
.df-bd li.done{color:#86868b;text-decoration:line-through}
.df-band{margin:6px 0 10px;padding:8px 12px;border-radius:10px;font-weight:800;font-size:.8rem;letter-spacing:.06em;text-transform:uppercase;background:rgba(14,116,144,.1);color:#0e7490}
.df-band.book{margin-top:22px;background:rgba(180,83,9,.1);color:#b45309}
.df-chips{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:18px}
.df-chip{display:inline-flex;align-items:center;gap:7px;font-size:.78rem;font-weight:600;border:1px solid var(--border,#2c2c38);background:var(--surface,#1a1a22);color:var(--muted2,#bbb);border-radius:20px;padding:5px 12px;cursor:pointer;transition:all .15s}
.df-chip:hover{border-color:var(--pc,#888)}
.df-chip.on{background:var(--pc,#333);color:#fff;border-color:var(--pc,#333)}
.df-chip.info{opacity:.62;border-style:dashed}
.df-chip.info.on{opacity:1}
.df-chip-n{font-size:.68rem;font-weight:800;background:var(--surface2,#26262f);color:#fff;border-radius:10px;padding:1px 7px;font-variant-numeric:tabular-nums}
.df-chip.on .df-chip-n{background:rgba(0,0,0,.25)}
.df-actions{margin-left:auto;display:flex;gap:8px}
.df-export,.df-reset{font-size:.75rem;font-weight:600;border-radius:8px;padding:5px 12px;cursor:pointer;border:1px solid var(--border,#2c2c38);background:var(--surface2,#26262f);color:var(--muted2,#bbb)}
.df-reset.on{background:#1d4ed8;border-color:#1d4ed8;color:#fff}
.df-export:disabled,.df-reset:disabled{opacity:.4;cursor:default}
.df-clear{background:#14351f;border:1.5px solid #2f9e6e;color:#7fd0a6;border-radius:12px;padding:26px;text-align:center;font-size:1rem;font-weight:600}
.df-group{margin-bottom:22px}
.df-group-hd{display:flex;justify-content:space-between;align-items:center;width:100%;border:none;background:var(--surface,#1a1a22);color:inherit;font:inherit;text-align:left;cursor:pointer;padding:11px 14px;border-radius:9px;margin-bottom:8px}
.df-group-name{font-size:1.1rem;font-weight:800}
.df-chev{color:var(--muted,#888);font-size:.9rem}
.df-group-meta{font-size:.78rem;color:var(--muted,#888);display:flex;gap:8px;align-items:center}
.df-group-blurb{font-style:italic}
.df-pub{margin:0 0 12px}
.df-pub-hd{font-size:.82rem;font-weight:700;color:var(--muted2,#bbb);margin:8px 0 6px;letter-spacing:.3px}
.df-pub-n{font-size:.68rem;color:var(--muted,#888);background:var(--surface2,#26262f);border-radius:9px;padding:1px 7px;margin-left:5px}
.df-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,460px),1fr));gap:12px}
@media (max-width:560px){.df-card{flex-direction:column;align-items:center}.df-card .df-info{width:100%}}
/* Dec 28 (Robert): minimal Data Fix - the rotating fact and the 'Start here' row (it repeats the section list) are hidden */
.df-v2 .df-fact,.df-v2 .df-jump{display:none}
.df-card{display:flex;gap:10px;background:var(--surface,#1a1a22);border:1px solid var(--border,#2c2c38);border-radius:10px;padding:9px;overflow:hidden;transition:opacity .32s ease,transform .32s ease,max-height .32s ease;max-height:1200px}
.df-card.leaving{opacity:0;transform:translateX(30px) scale(.96);max-height:0;padding-top:0;padding-bottom:0;margin:0;border-width:0}
.df-info{flex:1;min-width:0;display:flex;flex-direction:column;gap:6px}
.df-title{font-weight:700;font-size:.9rem;line-height:1.25}
.df-iss{color:var(--red,#e05a4a)}
.df-metaline{display:flex;flex-wrap:wrap;gap:6px;align-items:center;font-size:.66rem}
.df-year{font-weight:700;color:var(--muted2,#bbb);background:var(--surface2,#26262f);border-radius:4px;padding:1px 6px}
.df-pd{color:#8fd0ff}.df-box{color:#8fd0ff}.df-vol{color:#c9a35a}
.df-solutions{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.df-solve{font-size:.72rem;font-weight:600;border:1px solid var(--border,#2c2c38);background:var(--surface2,#26262f);color:var(--text,#eee);border-radius:7px;padding:4px 10px;cursor:pointer;transition:all .12s}
.df-solve:hover{background:#22c55e;border-color:#22c55e;color:#04220f}
.df-find{font-size:.72rem;color:var(--muted2,#bbb);text-decoration:none;border-bottom:1px dashed var(--border,#444)}
.df-find:hover{color:#8fd0ff}
.df-linkrow{display:flex;gap:6px;flex-wrap:wrap}
.df-link-in{flex:1 1 150px;min-width:0;font-size:.75rem;background:var(--bg,#111);border:1px solid var(--border,#2c2c38);border-radius:7px;padding:5px 9px;color:var(--text,#eee)}
.df-link-in:focus{outline:none;border-color:#7c3aed}
.dfw-vg-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:10px;padding:4px 0}
.dfw-vg-cell{display:flex;flex-direction:column;align-items:center;gap:3px;padding:6px;border-radius:10px;border:2px solid transparent;background:transparent;cursor:pointer;font:inherit;min-width:0}
.dfw-vg-cell.on{border-color:#16a34a;background:#f0fdf4}
.dfw-vg-pick{display:flex;flex-wrap:wrap;gap:4px;justify-content:center;margin-top:4px}
.dfw-vg-pick button{all:unset;cursor:pointer;display:flex;flex-direction:column;align-items:center;gap:2px;font-size:.66rem;font-weight:700;color:#7c3aed;max-width:70px;text-align:center}
.dfw-vg-pick img{width:60px;height:90px;object-fit:contain;border-radius:4px;border:2px solid #c4b5fd;background:#f5f3ff}
.dfw-vg-savebar .alt{background:linear-gradient(135deg,#64748b,#334155)!important;animation:none!important}
.dfw-vg-savebar{position:fixed;left:0;right:0;bottom:0;z-index:9999;display:flex;flex-direction:column;align-items:center;gap:6px;padding:8px 16px calc(8px + env(safe-area-inset-bottom));background:rgba(17,24,39,.94);box-shadow:0 -10px 30px rgba(0,0,0,.3)}
.dfw-vg-savebar button{all:unset;box-sizing:border-box;cursor:pointer;width:min(100%,420px);text-align:center;padding:9px 14px;border-radius:12px;background:linear-gradient(135deg,#f59e0b,#ea580c);color:#fff;font-size:1.05rem;font-weight:800;letter-spacing:.02em;animation:dfw-pulse 1.6s ease-in-out infinite}
.dfw-vg-savebar span{color:#fde68a;font-size:.75rem;font-weight:600;text-align:center}
@keyframes dfw-pulse{0%,100%{box-shadow:0 0 0 0 rgba(245,158,11,.55)}50%{box-shadow:0 0 0 8px rgba(245,158,11,0)}}
.dfw-vg-t{font-size:.72rem;font-weight:700;text-align:center;overflow-wrap:anywhere;line-height:1.2}
.dfw-vg-m{font-size:.66rem;color:var(--muted,#6e6e73)}
.dfw-av-row{display:flex;gap:14px;align-items:flex-start;padding:10px 0;border-bottom:1px solid rgba(0,0,0,.06);flex-wrap:wrap}
.dfw-av-mine{display:flex;flex-direction:column;align-items:center;gap:3px;width:96px;flex-shrink:0}
.dfw-av-reg{margin-top:4px;font:inherit;font-size:.72rem;border:1px solid rgba(0,0,0,.15);background:#fff;border-radius:999px;padding:3px 9px;cursor:pointer}
.dfw-av-vars{display:flex;gap:10px;flex-wrap:wrap;flex:1;min-width:0}
.dfw-av-var{display:flex;flex-direction:column;align-items:center;gap:3px;width:104px;padding:6px;border-radius:10px;border:2px solid transparent;background:transparent;cursor:pointer;font:inherit}
.dfw-av-var:hover{border-color:#16a34a;background:#f0fdf4}
.dfw-av-var img{width:84px;height:126px;object-fit:contain;border-radius:6px;background:#eee}
.dfw-av-noimg{width:84px;height:126px;display:flex;align-items:center;justify-content:center;font-size:.7rem;color:#999;background:#eee;border-radius:6px}
.dfw-av-have{font-size:.7rem;font-weight:700;color:#15803d}
.dfw-qh-boxday{display:inline-flex;align-items:center;gap:5px;font-size:.74rem;color:var(--muted,#6e6e73);margin-top:6px;cursor:pointer}
.df-boxday{display:inline-flex;align-items:center;gap:5px;font-size:.72rem;color:var(--muted,#6e6e73);margin-top:5px;cursor:pointer}
.df-link-save{font-size:.72rem;font-weight:700;border:none;border-radius:7px;padding:5px 12px;cursor:pointer;background:#7c3aed;color:#fff;white-space:nowrap}
.df-link-save:disabled{opacity:.4;cursor:default}
.df-guide{margin:0 0 10px;padding:8px 12px;border:1px solid var(--border,#2c2c38);border-left:3px solid #2563eb;border-radius:8px;background:var(--surface2,rgba(127,127,127,.06));font-size:.82rem;line-height:1.5;overflow-wrap:anywhere}
.df-guide summary{cursor:pointer;font-weight:700}
.df-guide p{margin:6px 0}
.df-guide ol{margin:4px 0 4px 20px;padding:0}
.df-guide li{margin:2px 0}
.df-flow{margin:0 0 14px}
`;
