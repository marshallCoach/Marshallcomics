// Titles (v2, Nov 30) — the homepage's calm cards + the Showcase's sense of fun.
// No title picked: a landing page — search, the collection's runs in numbers, a rotating
// "did you know", your biggest runs as cover tiles, a 🎲 surprise button and the last one viewed.
// A title picked: a hero (its best cover, value, keys, years), true facts about the run,
// then each volume with a completeness bar, the missing issues (each a buy link on eBay),
// and every issue you own as a cover tile. The (t) pill on every cover opens this page.
import PubMark from "@/components/PubMark";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Fold, useFold, Chevron, VolumeDivider } from "@/components/Fold";
import { useMixedFacts } from "@/lib/freshFacts";
import { DATA, type Comic } from "@/data/data";
import { CoverImage, coverUrlSync, coversReady } from "@/components/CoverImage";
import ComicDrawer, { type DrawerComic } from "@/components/ComicDrawer";
import { navTo } from "@/lib/nav";
import { titleBreakdown, homeTitle, canonMap, satelliteOf, singleIssueTitles, SAME_RUN } from "@/lib/titleCount";
import { firstAppOf } from "@/lib/pickRules";
import { ebayLiveUrl } from "@/lib/ebayLink";
import { priceOf, money } from "@/lib/priceTrend";
import { loadPullTitles, titleKey } from "@/lib/pullTitles";
import { useFlags, toggleFlag, coverId } from "@/lib/coverFlags";

const comics = DATA.comics as Comic[];
const LAST_KEY = "brbTitlePageLast_v1";
const NO_FACTS: string[] = [];

// "&" vs "and", punctuation and case never stop a search ("cap wolf and" finds "Capwolf &").
const norm = (s: string) => s.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "");
const issueNum = (i: string) => { const n = parseFloat(String(i).replace(/^#/, "")); return Number.isFinite(n) ? n : Infinity; };
const yes = (v?: string) => (v || "").toUpperCase() === "YES";
const yearOf = (c: Comic) => parseInt(c.Year) || 0;
const boxName = (b: string) => (/^\d+$/.test(b) ? `Box ${b}` : (b || "—").split(" — ")[0]);
const firstName = (s?: string) => String(s || "").split(/,|&/)[0].trim();
const topOf = (l: string[]) => { const m: Record<string, number> = {}; for (const x of l) if (x && !/^(various|n\/a|unknown)$/i.test(x)) m[x] = (m[x] || 0) + 1; return Object.entries(m).sort((a, b) => b[1] - a[1])[0]; };
// Dec 14 (Robert): each comic shows its month, and a volume lists in date order. The cover month (Pub_Date "2024-07-00"),
// else the on-sale date; a book with no date keeps its place by issue number (it takes the date of the issue before it).
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dateOf = (c: Comic): string => {
  const d = String((c as { Pub_Date?: string }).Pub_Date || (c as { On_Sale?: string }).On_Sale || "");
  return /^\d{4}-\d{2}/.test(d) && d.slice(5, 7) !== "00" ? d.slice(0, 7) : "";
};
const monthOf = (c: Comic) => { const d = dateOf(c); return d ? `${MON[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}` : ""; };
function byDate<T extends [string, Comic[]]>(issues: T[]): T[] {
  let last = "";
  const keyed = issues.map((e, i) => { const d = e[1].map(dateOf).filter(Boolean).sort()[0] || ""; if (d) last = d; return { e, d: d || last, i }; });
  return keyed.sort((a, b) => (a.d && b.d && a.d !== b.d ? a.d.localeCompare(b.d) : a.i - b.i)).map(x => x.e);
}
const span = (a: number, b: number) => (!b ? "" : a === b ? String(a) : `${a}–${b}`);

type TitleInfo = { title: string; n: number; publisher: string; minY: number; maxY: number; key: string; keys: number; vols: number; alts: string[]; members: string[] };

// Dec 14 (Robert): a title's page holds its annuals ("Batman Annual" -> Batman) and its event family
// ("Absolute Power: Task Force VII" -> Absolute Power). Search still finds the member names.
// Dec 14: spelling variants ("The Doom Patrol") first collapse to the title's main spelling
const CANON = canonMap(comics);
const canonOf = (t: string) => CANON.get((t || "").trim()) || (t || "").trim();
const ALL_T = new Set(comics.map(c => canonOf(c.Title)).filter(Boolean));
const SINGLES = singleIssueTitles(comics);
const HOME = new Map([...CANON.keys()].map(t => [t, homeTitle(canonOf(t), ALL_T, SINGLES)]));
const homeOf = (t: string) => HOME.get((t || "").trim()) || (t || "").trim();
const TITLES: TitleInfo[] = (() => {
  const m = new Map<string, TitleInfo & { vs: Set<string>; ms: Set<string> }>();
  for (const c of comics) {
    const raw = (c.Title || "").trim();
    if (!raw) continue;
    const t = homeOf(raw);
    const y = yearOf(c);
    const e = m.get(t) || { title: t, n: 0, publisher: c.Publisher || "", minY: 9999, maxY: 0, key: norm(t), keys: 0, vols: 0, alts: [], members: [], vs: new Set<string>(), ms: new Set<string>() };
    e.n++; if (yes(c.Key)) e.keys++; if (canonOf(raw) === t) e.vs.add(String(c.Volume || "1"));   // volumes = the title's own runs (not its annuals / family)
    if (raw !== t) e.ms.add(raw);   // annuals, family members and other spellings stay searchable
    if (y) { e.minY = Math.min(e.minY, y); e.maxY = Math.max(e.maxY, y); }
    m.set(t, e);
  }
  return [...m.values()].map(({ vs, ms, ...e }) => ({ ...e, vols: vs.size, members: [...ms].sort(), alts: [...ms].map(norm) })).sort((a, b) => a.title.localeCompare(b.title));
})();
// Dec 14: A-Z list categories - publisher, type (series vs one-shot), decade
const MAIN_PUBS = ["Marvel", "DC", "Image", "IDW", "Dark Horse", "BOOM! Studios", "Dynamite"];
const pubCat = (p: string) => { const x = (p || "").trim(); const hit = MAIN_PUBS.find(m => m.toLowerCase() === x.toLowerCase()); return hit || (x ? "Other" : "Unknown"); };
const decadeOf = (t: TitleInfo) => (t.minY && t.minY < 9999 ? `${Math.floor(t.minY / 10) * 10}s` : "Year unknown");
const sizeOf = (t: TitleInfo) => (t.n >= 50 ? "50+ books" : t.n >= 10 ? "10–49 books" : t.n >= 2 ? "2–9 books" : "1 book");
type AzGroup = "none" | "publisher" | "decade" | "size";
/** "3 vols" - a title relaunched into several volumes (Dec 14) */
const VolBadge = ({ n }: { n: number }) => (n > 1 ? <em className="tp-vols" title={`${n} volumes in your boxes`}>{n} vols</em> : null);
// the annuals and one-shots, selectable from the landing (Dec 14)
type Pickable = { label: string; open: string; sub: string };
const BY_SIZE = [...TITLES].sort((a, b) => b.n - a.n);
// Dec 14: A-Z menu ("#" = titles starting with a digit or symbol)
// "Aa", "Ab" ... - the first two letters of the title (punctuation skipped), matching the A-Z letter it sits under
const pfxOf = (t: string) => { const s = t.trim().replace(/[^A-Za-z0-9]/g, ""); return s.length ? s.charAt(0).toUpperCase() + (s.charAt(1) || "").toLowerCase() : ""; };
const letterOf = (t: string) => { const ch = t.trim().charAt(0).toUpperCase(); return /[A-Z]/.test(ch) ? ch : "#"; };
const LETTERS = ["#", ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
const BY_LETTER = (() => { const m = new Map<string, TitleInfo[]>(); for (const t of TITLES) { const l = letterOf(t.title); (m.get(l) ?? m.set(l, []).get(l)!).push(t); } return m; })();
// Dec 13 (Robert): counts use the site-wide title rule - annuals fold into their title, one-shots / specials don't count
const TB = titleBreakdown(comics);
const N_TITLES = TB.counted.length;
const COUNTED = new Set(TB.counted);
const metaOf = (t: string) => { const l = comics.filter(c => canonOf(c.Title) === t); const ys = l.map(yearOf).filter(Boolean);
  return `${l[0]?.Publisher || ""}${ys.length ? ` · ${span(Math.min(...ys), Math.max(...ys))}` : ""} · ${l.length} book${l.length === 1 ? "" : "s"}`; };
const ANNUAL_LIST: Pickable[] = [...TB.annuals].sort().map(t => ({ label: t, open: homeOf(t), sub: `${metaOf(t)} · on the ${homeOf(t)} page` }));
const ONESHOT_LIST: Pickable[] = [...TB.oneShots].sort().map(t => ({ label: t, open: homeOf(t), sub: metaOf(t) }));
// Dec 13: first appearances get their own place on Titles too
const FIRSTS = comics.filter(c => firstAppOf(c));
const FIRST_TITLES = (() => { const m = new Map<string, number>(); for (const c of FIRSTS) m.set(homeOf(c.Title), (m.get(homeOf(c.Title)) || 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1]); })();

/** Longest unbroken stretch of whole-number issues in one list. */
function streak(nums: number[]): [number, number] | null {
  const s = [...new Set(nums.filter(n => Number.isInteger(n) && n >= 0 && n < 2000))].sort((a, b) => a - b);
  if (!s.length) return null;
  let best: [number, number] = [s[0], s[0]], cur: [number, number] = [s[0], s[0]];
  for (let i = 1; i < s.length; i++) {
    cur = s[i] === cur[1] + 1 ? [cur[0], s[i]] : [s[i], s[i]];
    if (cur[1] - cur[0] > best[1] - best[0]) best = [...cur] as [number, number];
  }
  return best;
}

// Collection-wide facts for the landing page (computed once, all true).
const LANDING_FACTS = (() => {
  const f: string[] = [];
  const big = BY_SIZE[0];
  if (big) f.push(`📚 ${big.title} is your biggest title: ${big.n.toLocaleString()} books${big.vols > 1 ? ` across ${big.vols} volumes` : ""}.`);
  const mostVols = [...TITLES].sort((a, b) => b.vols - a.vols)[0];
  if (mostVols && mostVols.vols > 2) f.push(`🔁 ${mostVols.title} has been relaunched the most in your boxes: ${mostVols.vols} volumes.`);
  const mostKeys = [...TITLES].sort((a, b) => b.keys - a.keys)[0];
  if (mostKeys?.keys) f.push(`🔑 ${mostKeys.title} holds the most keys: ${mostKeys.keys}.`);
  let bestRun: { t: string; v: string; r: [number, number] } | null = null;
  const runs = new Map<string, number[]>();
  for (const c of comics) { const k = `${c.Title}|||${c.Volume || "1"}`; (runs.get(k) ?? runs.set(k, []).get(k)!).push(issueNum(String(c.Issue))); }
  for (const [k, nums] of runs) { const r = streak(nums); if (r && (!bestRun || r[1] - r[0] > bestRun.r[1] - bestRun.r[0])) { const [t, v] = k.split("|||"); bestRun = { t, v, r }; } }
  if (bestRun) f.push(`🧱 Your longest unbroken run: ${bestRun.t}${bestRun.v !== "1" ? ` Vol ${bestRun.v}` : ""} #${bestRun.r[0]}–#${bestRun.r[1]} — ${bestRun.r[1] - bestRun.r[0] + 1} issues in a row.`);
  f.push(`🎯 ${TB.oneShots.length.toLocaleString()} one-shots, specials and lone first issues, and ${TB.annuals.length} annuals, sit outside the title count.`);
  if (FIRST_TITLES[0]) f.push(`⚡ ${FIRSTS.length.toLocaleString()} first appearances in your boxes - ${FIRST_TITLES[0][0]} has the most (${FIRST_TITLES[0][1]}).`);
  const old = [...TITLES].filter(t => t.minY > 1900).sort((a, b) => a.minY - b.minY)[0];
  if (old) f.push(`🕰️ Your oldest title is ${old.title}, from ${old.minY}.`);
  return f;
})();

// ── Dec 14 (Robert): the landing showcase spins like the homepage's Today's picks - every theme ranks TITLES ──
type TStat = { value: number; firsts: number; signed: number; streak: number; best: Comic | null };
const TSTAT: Map<string, TStat> = (() => {
  const m = new Map<string, TStat>(); const runs = new Map<string, number[]>();
  for (const c of comics) {
    const h = homeOf(c.Title); const e = m.get(h) || { value: 0, firsts: 0, signed: 0, streak: 0, best: null };
    e.value += priceOf(c); if (firstAppOf(c)) e.firsts++; if (yes(c.Signed)) e.signed++;
    m.set(h, e);
    if (canonOf(c.Title) === h) { const k = `${h}|||${c.Volume || "1"}`; (runs.get(k) ?? runs.set(k, []).get(k)!).push(issueNum(String(c.Issue))); }
  }
  for (const [k, nums] of runs) { const r = streak(nums); const h = k.split("|||")[0]; const e = m.get(h)!; if (r) e.streak = Math.max(e.streak, r[1] - r[0] + 1); }
  return m;
})();
type TTheme = { id: string; emoji: string; title: string; blurb: string; pick: () => TitleInfo[]; sub: (t: TitleInfo) => string };
const YEAR_NOW = new Date().getFullYear();
const st = (t: TitleInfo) => TSTAT.get(t.title) || { value: 0, firsts: 0, signed: 0, streak: 0, best: null };
const top12 = (l: TitleInfo[], by: (t: TitleInfo) => number) => [...l].filter(t => by(t) > 0).sort((a, b) => by(b) - by(a) || b.n - a.n).slice(0, 12);
const TITLE_THEMES: TTheme[] = [
  { id: "big", emoji: "📚", title: "Your biggest runs", blurb: "the titles with the most books", pick: () => top12(TITLES, t => t.n), sub: t => `${t.n} books · ${span(t.minY, t.maxY)}` },
  { id: "keys", emoji: "🔑", title: "Key-heavy titles", blurb: "the most key issues in one title", pick: () => top12(TITLES, t => t.keys), sub: t => `★ ${t.keys} keys of ${t.n}` },
  { id: "value", emoji: "💰", title: "The money titles", blurb: "the highest est. value across a title", pick: () => top12(TITLES, t => st(t).value), sub: t => `${money(st(t).value)} · ${t.n} books` },
  { id: "firsts", emoji: "⚡", title: "First-appearance factories", blurb: "the most debuts in one title", pick: () => top12(TITLES, t => st(t).firsts), sub: t => `⚡ ${st(t).firsts} first appearance${st(t).firsts === 1 ? "" : "s"}` },
  { id: "vols", emoji: "🔁", title: "Relaunched the most", blurb: "volume after volume in your boxes", pick: () => top12(TITLES, t => (t.vols > 1 ? t.vols : 0)), sub: t => `${t.vols} volumes · ${span(t.minY, t.maxY)}` },
  { id: "streak", emoji: "🧱", title: "Longest unbroken streaks", blurb: "the most issues in a row, no gaps", pick: () => top12(TITLES, t => (st(t).streak >= 5 ? st(t).streak : 0)), sub: t => `${st(t).streak} in a row` },
  { id: "old", emoji: "🕰️", title: "Vintage titles", blurb: "the oldest runs in the boxes", pick: () => [...TITLES].filter(t => t.minY > 1900 && t.minY < 9999 && COUNTED.has(t.title)).sort((a, b) => a.minY - b.minY || b.n - a.n).slice(0, 12), sub: t => `since ${t.minY} · ${t.n} books` },
  { id: "new", emoji: "🆕", title: "New this year", blurb: `series that started in ${YEAR_NOW - 1}–${YEAR_NOW}`, pick: () => top12(TITLES.filter(t => t.minY >= YEAR_NOW - 1 && t.minY < 9999), t => t.n), sub: t => `from ${t.minY} · ${t.n} books` },
  { id: "signed", emoji: "✒️", title: "Signed titles", blurb: "where the autographs are", pick: () => top12(TITLES, t => st(t).signed), sub: t => `✒️ ${st(t).signed} signed` },
  ...["Image", "IDW", "Dark Horse", "BOOM! Studios"].map(p => ({ id: `pub-${p}`, emoji: "🏴", title: `${p} spotlight`, blurb: `your biggest ${p} titles`,
    pick: () => top12(TITLES.filter(t => pubCat(t.publisher) === p), t => t.n), sub: (t: TitleInfo) => `${t.n} books · ${span(t.minY, t.maxY)}` })),
  ...[1960, 1970, 1980, 1990, 2000].map(d => ({ id: `dec-${d}`, emoji: "📆", title: `Born in the ${d}s`, blurb: `titles that started ${d}–${d + 9}`,
    pick: () => top12(TITLES.filter(t => t.minY >= d && t.minY <= d + 9 && COUNTED.has(t.title)), t => t.n), sub: (t: TitleInfo) => `from ${t.minY} · ${t.n} books` })),
];
const THEME_NAMES = TITLE_THEMES.map(t => `${t.emoji} ${t.title}`);

function readLast(): string { try { return localStorage.getItem(LAST_KEY) || ""; } catch { return ""; } }
function saveLast(t: string) { try { localStorage.setItem(LAST_KEY, t); } catch { /* private mode: fine */ } }

function Facts({ facts, bare }: { facts: string[]; bare?: boolean }) {
  const [i, setI] = useState(0);
  useEffect(() => { setI(0); }, [facts]);
  useEffect(() => {
    if (facts.length < 2) return;
    const t = setInterval(() => setI(n => (n + 1) % facts.length), 6500);
    return () => clearInterval(t);
  }, [facts]);
  if (!facts.length) return null;
  return (
    <button className="tp-fact" onClick={() => setI(n => (n + 1) % facts.length)} title="Next fact">
      {!bare && <span className="tp-fact-eye">Did you know</span>}
      <span className="tp-fact-t" key={i}>{facts[i % facts.length]}</span>
      <span className="tp-fact-n">{(i % facts.length) + 1}/{facts.length}</span>
    </button>
  );
}

/** Dec 14: a cover on rotation for the A-Z list (the homepage hero, smaller): the best-looking book of each title
 *  in the current list - keys and the most valuable first - crossfading every few seconds. Tap to open the title. */
function CoverSpot({ titles, ready, onOpen }: { titles: TitleInfo[]; ready: boolean; onOpen: (t: string) => void }) {
  const picks = useMemo(() => {
    if (!ready) return [] as { t: TitleInfo; c: Comic }[];
    const want = new Set(titles.map(t => t.title));
    const best = new Map<string, Comic>();
    for (const c of comics) {
      const h = homeOf(c.Title); if (!want.has(h) || !coverUrlSync(c)) continue;
      const cur = best.get(h);
      if (!cur || Number(yes(c.Key)) - Number(yes(cur.Key)) > 0 || (yes(c.Key) === yes(cur.Key) && priceOf(c) > priceOf(cur))) best.set(h, c);
    }
    const out = titles.filter(t => best.has(t.title)).map(t => ({ t, c: best.get(t.title)! }));
    return out.sort((a, b) => Number(yes(b.c.Key)) - Number(yes(a.c.Key)) || priceOf(b.c) - priceOf(a.c)).slice(0, 30);
  }, [titles, ready]);
  const [i, setI] = useState(0);
  const [hold, setHold] = useState(false);
  useEffect(() => { setI(0); }, [picks]);
  useEffect(() => {
    if (picks.length < 2 || hold || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const id = setInterval(() => setI(n => (n + 1) % picks.length), 4200);
    return () => clearInterval(id);
  }, [picks, hold]);
  if (!picks.length) return null;
  const { t, c } = picks[i % picks.length];
  return (
    <div className="tp-spot" onMouseEnter={() => setHold(true)} onMouseLeave={() => setHold(false)}>
      <button className="tp-spot-cover" key={t.title} onClick={() => onOpen(t.title)} title={`Open ${t.title}`}>
        <CoverImage comic={c} width={170} height={255} titleLink={false} style={{ borderRadius: 12, width: "100%", height: "auto", aspectRatio: "2 / 3" }} />
      </button>
      <div className="tp-spot-body" key={`b-${t.title}`}>
        <span className="tp-spot-eye">From this list · {(i % picks.length) + 1} of {picks.length}</span>
        <button className="tp-spot-t" onClick={() => onOpen(t.title)}>{t.title}<VolBadge n={t.vols} /></button>
        <span className="tp-spot-m">{[t.publisher, span(t.minY, t.maxY), `${t.n} book${t.n === 1 ? "" : "s"}`, t.keys ? `★ ${t.keys} keys` : ""].filter(Boolean).join(" · ")}</span>
        <span className="tp-spot-c">#{String(c.Issue).replace(/^#/, "")}{c.Year ? ` (${c.Year})` : ""}{c.Key_Reason ? ` — ${c.Key_Reason}` : ""}</span>
        <span className="tp-spot-nav">
          <button onClick={() => setI(n => (n - 1 + picks.length) % picks.length)} aria-label="Previous cover">‹</button>
          <button onClick={() => setHold(h => !h)} aria-label={hold ? "Play" : "Pause"}>{hold ? "▶" : "❚❚"}</button>
          <button onClick={() => setI(n => (n + 1) % picks.length)} aria-label="Next cover">›</button>
        </span>
      </div>
    </div>
  );
}

type SeriesLen = { page: string; wiki: string; issues: number[]; max: number; owned?: string[]; not_in_series?: string[] };
type Vol = { fandomUrl: string; seriesLen: number; seriesPage: string; notInSeries: Set<string>; vol: string; series: string; own: boolean; label: string; kind: string; years: string; lo: number; hi: number; issues: [string, Comic[]][]; copies: number; value: number; scattered: boolean; pct: number; gaps: number[] };
/** One volume: the site-wide divider, then its issues (fold away from the divider). */
function VolumeBlock({ id, v, children }: { id: string; v: Vol; children: ReactNode }) {
  const [open, toggle] = useFold(id);
  return (
    <section className="tp-sec tp-vol">
      <VolumeDivider vol={v.vol} years={v.years} open={open} onToggle={toggle} label={v.own ? undefined : v.label} kind={v.kind}
        pct={v.issues.length > 1 && !v.scattered ? v.pct : undefined}
        meta={<>{v.lo ? <span>#{v.lo}–#{v.hi}</span> : null}<span>{v.issues.length} issue{v.issues.length === 1 ? "" : "s"}{v.seriesLen ? <> of {v.seriesLen}</> : ""}</span>
          {v.fandomUrl && <a className="vd-fandom" href={v.fandomUrl} target="_blank" rel="noopener noreferrer" title="This volume on the Fandom wiki">Fandom ↗</a>}
          {v.copies > v.issues.length && <span>{v.copies} copies</span>}{v.value > 0 && <span className="vd-val">{money(v.value)}</span>}</>}
        note={v.issues.length > 1 && v.scattered ? <span className="tp-scatter" title="Too few issues over too wide a span to count as one run (often legacy renumbering)">scattered issues, not one run</span> : null} />
      {open && <div className="fold-inner">{children}</div>}
    </section>
  );
}

/** The title hero: luxurious when open, a slim bar (thumb + title + numbers) when folded. */
function HeroFold({ id, title, cover, closedLine, children }: { id: string; title: string; cover: string; closedLine: string; children: ReactNode }) {
  const [open, toggle] = useFold(id);
  return (
    <section className={`tp-lux${open ? "" : " closed"}`}>
      {cover && <div className="tp-lux-bg" style={{ backgroundImage: `url("${cover}")` }} aria-hidden="true" />}
      <span className="tp-lux-chev"><Chevron open={open} onClick={toggle} label="the title header" /></span>
      {open ? <div className="tp-lux-in">{children}</div> : (
        <button className="tp-lux-bar" onClick={toggle} aria-expanded={false}>
          {cover && <img src={cover} alt="" onError={e => { (e.currentTarget as HTMLImageElement).style.visibility = "hidden"; }} />}<b>{title}</b><span>{closedLine}</span>
        </button>
      )}
    </section>
  );
}

export default function TitlePage({ initTitle }: { initTitle?: string }) {
  const [title, setTitle] = useState<string>(() => (initTitle ? homeOf(initTitle) : ""));
  const [special, setSpecial] = useState<"" | "annuals" | "oneshots">("");
  const [q, setQ] = useState("");
  const [letter, setLetter] = useState("");
  const [azPub, setAzPub] = useState("All");
  const [azType, setAzType] = useState<"all" | "series" | "multi" | "single">("all");
  const [azGroup, setAzGroup] = useState<AzGroup>(() => { try { return (localStorage.getItem("brbTitleAzGroup_v1") as AzGroup) || "publisher"; } catch { return "publisher"; } });
  useEffect(() => { try { localStorage.setItem("brbTitleAzGroup_v1", azGroup); } catch { /* ignore */ } }, [azGroup]);
  const [drawer, setDrawer] = useState<DrawerComic | null>(null);
  const [ready, setReady] = useState(false);
  const flags = useFlags();
  // Nov 30: show the run's missing issues as placeholder tiles in their place (remembered per device)
  const [showGaps, setShowGaps] = useState<boolean>(() => { try { return localStorage.getItem("brbTitleGaps_v1") === "1"; } catch { return false; } });
  useEffect(() => { try { localStorage.setItem("brbTitleGaps_v1", showGaps ? "1" : "0"); } catch { /* ignore */ } }, [showGaps]);
  // Dec 29 (Robert): "a toggle for arc view vs number view" - arc view groups every issue of an arc together; number
  // view is the plain #1 -> #N run with no headers. Remembered on this device.
  const [arcView, setArcView] = useState<boolean>(() => { try { return localStorage.getItem("brbTitleArcView_v1") !== "0"; } catch { return true; } });
  useEffect(() => { try { localStorage.setItem("brbTitleArcView_v1", arcView ? "1" : "0"); } catch { /* ignore */ } }, [arcView]);
  useEffect(() => { coversReady().then(() => setReady(true)); }, []);
  // Dec 14: the real issue list of short runs, from the Fandom series page (tools/series_lengths.py)
  const [lens, setLens] = useState<Record<string, SeriesLen>>({});
  useEffect(() => { fetch(`${import.meta.env.BASE_URL}series_lengths.json`).then(r => (r.ok ? r.json() : {})).then((j: Record<string, SeriesLen>) => {
    const m: Record<string, SeriesLen> = {}; for (const [k, v] of Object.entries(j || {})) { const [t, vol] = k.split("|||"); if (v && v.max) m[`${canonOf(t)}|||${vol}`] = v; } setLens(m);
  }).catch(() => { /* optional */ }); }, []);

  // A (t) click (or any deep link) always wins over what's on screen.
  useEffect(() => { setTitle(initTitle ? homeOf(initTitle) : ""); setQ(""); }, [initTitle]);
  useEffect(() => { if (title) saveLast(title); }, [title]);

  const matches = useMemo(() => {
    const k = norm(q);
    if (!k) return [];
    const starts = TITLES.filter(t => t.key.startsWith(k) || t.alts.some(a => a.startsWith(k)));
    const has = TITLES.filter(t => !starts.includes(t) && (t.key.includes(k) || t.alts.some(a => a.includes(k))));
    return [...starts, ...has].slice(0, 40);
  }, [q]);

  const onPull = useMemo(() => new Set(loadPullTitles().map(titleKey)), []);

  const view = useMemo(() => {
    if (!title) return null;
    const rows = comics.filter(c => homeOf(c.Title) === title);
    // Dec 14: one section per series + volume - the title's own volumes first, then its annuals / family members
    const byVol = new Map<string, Comic[]>();
    for (const c of rows) {
      const v = String(c.Volume || "1").trim() || "1";
      const k = `${SAME_RUN.has(title) ? title : canonOf(c.Title)}|||${v}`;   // Dec 14: a renamed run stays one section
      (byVol.get(k) ?? byVol.set(k, []).get(k)!).push(c);
    }
    const vols = [...byVol.entries()].map(([key, list]) => {
      const [series, vol] = key.split("|||");
      const per = new Map<string, Comic[]>();
      for (const c of list) { const k = String(c.Issue).replace(/^#/, ""); (per.get(k) ?? per.set(k, []).get(k)!).push(c); }
      const issues = [...per.entries()].sort((a, b) => issueNum(a[0]) - issueNum(b[0]) || a[0].localeCompare(b[0]));
      const ys = list.map(yearOf).filter(Boolean);
      const nums = issues.map(([i]) => issueNum(i)).filter(n => Number.isInteger(n) && n >= 0 && n < 2000);   // Dec 14: #0 counts (Birds of Prey #0)
      // a short run checked against its Fandom page: gaps = the series' real issues you don't have,
      // and an issue number the series never had is flagged (Age of Apocalypse Vol 1 ran #1-14; the sheet had #20 + #26)
      // trusted only for short series (2-60 issues): long / legacy-numbered pages and one-page one-shots are too noisy
      const L0 = lens[`${series}|||${vol}`];
      // Dec 14 (Robert, Captain America: Sam Wilson): the page is only trusted when it fits the books - if half or more
      // of your issues aren't on it (Sam Wilson 2015 matched to the 2021 "Sam Wilson, Captain America" 5-issue mini), or it
      // is a trade (TPB) page, it's the wrong series: no "not in series" flags and no Fandom-based gaps.
      const nis0 = L0 ? (L0.not_in_series ?? []).filter(i => +i > L0.max) : [];
      const L = L0 && L0.max > 1 && L0.max <= 60 && !/\bTPB\b/i.test(L0.page) && nis0.length * 2 < (L0.owned?.length || 1)
        ? { ...L0, not_in_series: nis0 } : undefined;
      const real = L ? new Set(L.issues) : null;
      const notInSeries = new Set(L?.not_in_series ?? []);
      const inNums = real ? nums.filter(n => real.has(n)) : nums;
      const lo = inNums.length ? Math.min(...inNums) : 0, hi = inNums.length ? Math.max(...inNums) : 0;
      const gaps: number[] = [];
      if (real) { const have = new Set(inNums); for (const n of L!.issues) if (!have.has(n) && gaps.length <= 60) gaps.push(n); }
      // Dec 14 (Robert): a run starts at #1 - owning #4-#15 means #1-#3 are gaps too. Only when the first owned issue
      // is #25 or lower: a much higher start is legacy numbering / a back-issue stretch, not a missing beginning.
      const first = lo > 1 && lo <= 25 ? 1 : lo;
      if (!real && (nums.length > 1 || first < lo)) { const have = new Set(nums); for (let n = first; n <= hi && gaps.length <= 60; n++) if (!have.has(n)) gaps.push(n); }
      const rangeLen = real ? L!.issues.length : inNums.length > 1 || first < lo ? hi - first + 1 : inNums.length;
      // Scattered, not a run: few issues over a huge span (legacy renumbering, e.g. Cap #12 + #695-704).
      const scattered = rangeLen > 50 && new Set(nums).size / rangeLen < 0.25;
      const own = series === title;
      const label = own ? "" : series.replace(new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*[:\\-–—]?\\s*`, "i"), "").trim() || series;
      const kind = own ? "" : /\bAnnual\b/i.test(series) ? "Annual" : satelliteOf(series)?.kind
        || (new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*(and\\s|&|/)`, "i").test(series) ? "Team-up" : "Tie-in");
      return { vol, series, own, label, kind, issues, copies: list.length, years: span(Math.min(...(ys.length ? ys : [0])), Math.max(...(ys.length ? ys : [0]))),
        firstY: ys.length ? Math.min(...ys) : 0, gaps: scattered ? [] : gaps, scattered, lo, hi, pct: rangeLen ? Math.round((100 * new Set(inNums).size) / rangeLen) : 100,
        // Dec 14 (Robert): every volume links to its Fandom page (the series map's page when it has one)
        fandomUrl: L ? `https://${L.wiki}.fandom.com/wiki/${encodeURIComponent(L.page.replace(/ /g, "_"))}`
          : /^(marvel|dc)/i.test(list[0]?.Publisher || "") ? `https://${/^dc/i.test(list[0]?.Publisher || "") ? "dc" : "marvel"}.fandom.com/wiki/${encodeURIComponent(`${series} Vol ${vol}`.replace(/ /g, "_"))}` : "",
        seriesLen: L ? L.issues.length : 0, seriesPage: L ? `https://${L.wiki}.fandom.com/wiki/${encodeURIComponent(L.page.replace(/ /g, "_"))}` : "", notInSeries,
        value: list.reduce((a, c) => a + priceOf(c), 0) };
    }).sort((a, b) => Number(b.own) - Number(a.own) || (a.own ? (parseInt(a.vol) || 0) - (parseInt(b.vol) || 0) : 0) || a.firstY - b.firstY || a.series.localeCompare(b.series));
    const boxes = new Map<string, number>();
    for (const c of rows) boxes.set(c.Box || "—", (boxes.get(c.Box || "—") || 0) + 1);
    const ys = rows.map(yearOf).filter(Boolean);
    const base = norm(title);
    // Every other title carrying this name: spin-offs/minis that start with it ("Captain America and
    // Bucky", "Captain America: Reborn") first, then ones that feature it ("Sam Wilson: Captain America",
    // "Alien vs. Captain America"). Word-boundary match on the raw title so "Thor" never pulls "Author".
    const nameRe = new RegExp(`(^|[^a-z0-9])${title.toLowerCase().replace(/&/g, "and").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`);
    const related = TITLES.filter(t => t.title !== title && (t.key.startsWith(base) || nameRe.test(t.title.toLowerCase().replace(/&/g, "and"))))
      .sort((a, b) => Number(b.key.startsWith(base)) - Number(a.key.startsWith(base)) || b.n - a.n || a.title.localeCompare(b.title));
    const relatedBooks = related.reduce((n, t) => n + t.n, 0);
    const value = rows.reduce((a, c) => a + priceOf(c), 0);
    const priced = rows.filter(c => priceOf(c) > 0).sort((a, b) => priceOf(b) - priceOf(a));
    // hero: a key with a cover, else #1, else the most valuable, else the first
    const withCover = (l: Comic[]) => (ready ? l.filter(c => coverUrlSync(c)) : l);
    const hero = withCover(rows.filter(c => yes(c.Key)).sort((a, b) => priceOf(b) - priceOf(a)))[0]
      ?? withCover(rows.filter(c => String(c.Issue).replace(/^#/, "") === "1"))[0] ?? withCover(priced)[0] ?? withCover(rows)[0] ?? rows[0];
    // true facts about this title
    const facts: string[] = [];
    let best: { v: string; r: [number, number] } | null = null;
    for (const v of vols) {
      const r = streak(v.issues.map(([i]) => issueNum(i)));
      if (r && (!best || r[1] - r[0] > best.r[1] - best.r[0])) best = { v: v.vol, r };
    }
    if (best && best.r[1] - best.r[0] >= 4) facts.push(`🧱 ${vols.length > 1 ? `Vol ${best.v}: ` : ""}#${best.r[0]}–#${best.r[1]} unbroken — ${best.r[1] - best.r[0] + 1} issues in a row.`);
    if (priced[0]) facts.push(`💰 The most valuable is #${String(priced[0].Issue).replace(/^#/, "")}${priced[0].Year ? ` (${priced[0].Year})` : ""} at about ${money(priceOf(priced[0]))}.`);
    const w = topOf(rows.map(c => firstName(c.Writer))); if (w && w[1] >= 2) facts.push(`✍️ ${w[0]} wrote ${w[1]} of your ${rows.length} books here.`);
    const ca = topOf(rows.map(c => firstName(c.Cover_Artist))); if (ca && ca[1] >= 2) facts.push(`🎨 ${ca[0]} drew ${ca[1]} of these covers.`);
    const bx = [...boxes.entries()].sort((a, b) => b[1] - a[1]);
    if (bx.length > 1) facts.push(`📦 Spread across ${bx.length} boxes — ${boxName(bx[0][0])} holds the most (${bx[0][1]}).`);
    else if (bx[0]) facts.push(`📦 The whole title lives in ${boxName(bx[0][0])}.`);
    if (ys.length && Math.max(...ys) - Math.min(...ys) >= 10) facts.push(`🕰️ Your copies span ${Math.max(...ys) - Math.min(...ys)} years, ${Math.min(...ys)} to ${Math.max(...ys)}.`);
    const dup = rows.length - vols.reduce((a, v) => a + v.issues.length, 0);
    if (dup > 0) facts.push(`👯 ${dup} extra cop${dup === 1 ? "y" : "ies"} of issues you already have.`);
    const fa = rows.filter(c => c.First_App).length; if (fa) facts.push(`🌟 ${fa} first appearance${fa === 1 ? "" : "s"} in this title.`);
    return {
      rows, vols, related, relatedBooks, hero, value, facts,
      boxes: bx,
      keys: rows.filter(c => yes(c.Key)).length,
      signed: rows.filter(c => yes(c.Signed)).length,
      years: ys.length ? span(Math.min(...ys), Math.max(...ys)) : "",
      publisher: rows[0]?.Publisher || "",
    };
  }, [title, ready, lens]);

  // Dec 14: every fact strip mixes in fresh comic facts (on this day, next week's solicit, history)
  const landingFacts = useMixedFacts(LANDING_FACTS);
  const viewFacts = useMixedFacts(view ? view.facts.slice(4) : NO_FACTS);

  // Picking a title goes through the site's history, so Back returns to the previous title.
  const pick = (t: string) => { setQ(""); if (t === title) return; navTo("title", { title: t }); };
  const surprise = () => { const pool = TITLES.filter(t => t.n >= 3); pick(pool[Math.floor(Math.random() * pool.length)].title); };
  const last = readLast();
  // the landing showcase: Your biggest runs first, then 🎰 Spin for another title theme (jackpot)
  const [themeId, setThemeId] = useState("big");
  const [reel, setReel] = useState<string | null>(null);
  const [jackpot, setJackpot] = useState(0);
  const theme = TITLE_THEMES.find(t => t.id === themeId) || TITLE_THEMES[0];
  const spin = () => {
    if (reel) return;
    const ok = TITLE_THEMES.filter(t => t.id !== themeId && t.pick().length >= 6);
    const next = ok[Math.floor(Math.random() * ok.length)];
    if (!next) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) { setThemeId(next.id); setJackpot(j => j + 1); return; }
    let k = 0; const id = setInterval(() => { setReel(THEME_NAMES[(k++) % THEME_NAMES.length]); }, 70);
    setTimeout(() => { clearInterval(id); setReel(null); setThemeId(next.id); setJackpot(j => j + 1); }, 1200);
  };
  const biggest = useMemo(() => theme.pick().map(t => {
    const rows = comics.filter(c => homeOf(c.Title) === t.title);
    const c = (ready ? rows.filter(x => coverUrlSync(x)) : rows).sort((a, b) => Number(yes(b.Key)) - Number(yes(a.Key)) || priceOf(b) - priceOf(a))[0] ?? rows[0];
    return { t, c };
  }), [ready, theme]);

  const searchBox = (
    <div className="tp-search">
      <input className="tp-in" type="search" autoFocus={!initTitle}
        placeholder={`Search ${N_TITLES.toLocaleString()} titles — e.g. Moon Knight, Capwolf, X-Force`}
        value={q} onChange={e => setQ(e.target.value)}
        onKeyDown={e => { if (e.key === "Enter" && matches[0]) pick(matches[0].title); }}
        aria-label="Search titles" />
      {q && (
        <div className="tp-results" role="listbox">
          {matches.length === 0 && <div className="tp-none">No title matches "{q}".</div>}
          {matches.map(t => (
            <button key={t.title} className="tp-res" onClick={() => pick(t.title)}>
              <span className="tp-res-t">{t.title}<VolBadge n={t.vols} /></span>
              <span className="tp-res-m">{t.publisher} · {span(t.minY, t.maxY)} · {t.n} book{t.n === 1 ? "" : "s"}{t.keys ? ` · ★ ${t.keys}` : ""}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <div className="tp">
      <style>{CSS}</style>

      {!view && (
        <>
          <header className="tp-top">
            <div className="tp-eyebrow">Titles</div>
            <h1 className="tp-h1">Every run in your boxes.</h1>
            <div className="tp-lede">{N_TITLES.toLocaleString()} titles, {comics.length.toLocaleString()} books (one-shots, specials and annuals aren't counted as titles). Pick one to see the whole run, the gaps and what it's worth.</div>
          </header>
          {searchBox}
          {!q && (
            <>
              <div className="tp-tiles">
                <span className="tp-tile"><b>{N_TITLES.toLocaleString()}</b> titles</span>
                <span className="tp-tile"><b>{TITLES.filter(t => t.n >= 10).length.toLocaleString()}</b> runs of 10+</span>
                <span className="tp-tile"><b>{TITLES.filter(t => t.vols > 1).length.toLocaleString()}</b> relaunched</span>
                <button className={`tp-tile tp-tile-go${special === "oneshots" ? " on" : ""}`} aria-pressed={special === "oneshots"} onClick={() => { setLetter(""); setSpecial(x => (x === "oneshots" ? "" : "oneshots")); }}
                  title="One-shots, specials and lone #1s - not counted as titles. Tap to list them"><b>{TB.oneShots.length.toLocaleString()}</b> one-shots &amp; specials</button>
                <button className={`tp-tile tp-tile-go${special === "annuals" ? " on" : ""}`} aria-pressed={special === "annuals"} onClick={() => { setLetter(""); setSpecial(x => (x === "annuals" ? "" : "annuals")); }}
                  title="Annuals live on their title's page and count with it. Tap to list them"><b>{TB.annuals.length.toLocaleString()}</b> annuals</button>
                <button className="tp-tile tp-tile-go" onClick={() => FIRST_TITLES[0] && pick(FIRST_TITLES[0][0])} title="First appearances in your boxes - opens the title with the most"><b>⚡ {FIRSTS.length.toLocaleString()}</b> first appearances</button>
              </div>
              <nav className="tp-az" aria-label="Titles A to Z">
                <button className={`tp-az-l tp-az-all${letter === "*" ? " on" : ""}`} onClick={() => { setSpecial(""); setLetter(x => (x === "*" ? "" : "*")); }} title="Every title, sorted and grouped">All</button>
                {LETTERS.map(l => {
                  const n = BY_LETTER.get(l)?.length || 0;
                  return <button key={l} className={`tp-az-l${letter === l ? " on" : ""}`} disabled={!n} onClick={() => { setSpecial(""); setLetter(x => (x === l ? "" : l)); }}
                    title={n ? `${n} title${n === 1 ? "" : "s"} starting with ${l}` : `No titles starting with ${l}`}>{l}</button>;
                })}
              </nav>
              {special && (() => {
                const list = special === "annuals" ? ANNUAL_LIST : ONESHOT_LIST;
                return (
                  <section className="tp-sec tp-azlist" data-nofold>
                    <div className="tp-sec-hd"><h3>{special === "annuals" ? "Annuals" : "One-shots & specials"} · {list.length}</h3>
                      <button className="tp-btn tp-ghost tp-az-x" onClick={() => setSpecial("")}>✕ Close</button></div>
                    <div className="tp-azgrid">
                      {list.map(x => (
                        <button key={x.label} className="tp-res" onClick={() => pick(x.open)}>
                          <span className="tp-res-t">{x.label}</span>
                          <span className="tp-res-m">{x.sub}</span>
                        </button>
                      ))}
                    </div>
                  </section>
                );
              })()}
              {letter && (() => {
                const base = letter === "*" ? TITLES : (BY_LETTER.get(letter) || []);
                const typed = base.filter(t => azType === "all" || (azType === "series" ? COUNTED.has(t.title) : azType === "multi" ? t.vols > 1 : !COUNTED.has(t.title)));
                const pubs = MAIN_PUBS.concat(["Other", "Unknown"]).map(p => [p, typed.filter(t => pubCat(t.publisher) === p).length] as [string, number]).filter(x => x[1] > 0);
                const list = typed.filter(t => azPub === "All" || pubCat(t.publisher) === azPub);
                const keyOf = (t: TitleInfo) => azGroup === "publisher" ? pubCat(t.publisher) : azGroup === "decade" ? decadeOf(t) : azGroup === "size" ? sizeOf(t) : "";
                const groups = new Map<string, TitleInfo[]>();
                for (const t of list) { const k = keyOf(t); (groups.get(k) ?? groups.set(k, []).get(k)!).push(t); }
                const order = [...groups.keys()].sort((a, b) => azGroup === "publisher" ? (MAIN_PUBS.concat(["Other", "Unknown"]).indexOf(a) - MAIN_PUBS.concat(["Other", "Unknown"]).indexOf(b))
                  : azGroup === "size" ? ["50+ books", "10–49 books", "2–9 books", "1 book"].indexOf(a) - ["50+ books", "10–49 books", "2–9 books", "1 book"].indexOf(b) : a.localeCompare(b));
                return (
                  <section className="tp-sec tp-azlist" data-nofold>
                    <div className="tp-sec-hd"><h3>{letter === "*" ? "All titles" : letter === "#" ? "0–9 and symbols" : letter} · {list.length.toLocaleString()} title{list.length === 1 ? "" : "s"}</h3>
                      <button className="tp-btn tp-ghost tp-az-x" onClick={() => setLetter("")}>✕ Close</button></div>
                    <div className="tp-azbar">
                      <div className="tp-seg" role="group" aria-label="Group by">
                        <span>Group</span>
                        {([["none", "A–Z"], ["publisher", "Publisher"], ["decade", "Decade"], ["size", "Size"]] as [AzGroup, string][]).map(([k, l]) => (
                          <button key={k} className={azGroup === k ? "on" : ""} aria-pressed={azGroup === k} onClick={() => setAzGroup(k)}>{l}</button>))}
                      </div>
                      <div className="tp-seg" role="group" aria-label="Type">
                        <span>Type</span>
                        {([["all", "All"], ["series", "Series"], ["multi", "2+ volumes"], ["single", "One-shots"]] as ["all" | "series" | "multi" | "single", string][]).map(([k, l]) => (
                          <button key={k} className={azType === k ? "on" : ""} aria-pressed={azType === k} onClick={() => setAzType(k)}>{l}</button>))}
                      </div>
                      <div className="tp-pubs" role="group" aria-label="Publisher">
                        <button className={azPub === "All" ? "on" : ""} onClick={() => setAzPub("All")}>All · {typed.length}</button>
                        {pubs.map(([p, n]) => <button key={p} className={azPub === p ? "on" : ""} onClick={() => setAzPub(x => (x === p ? "All" : p))}>{p} · {n}</button>)}
                      </div>
                    </div>
                    {/* Dec 29 (Robert): "aa, ab, ac ... to jump to a section, for each letter" - only pairs that have titles */}
                    {letter !== "*" && (() => {
                      const pf = [...new Set(list.map(x => pfxOf(x.title)))].filter(Boolean).sort();
                      return pf.length > 1 && (
                        <div className="tp-pfx" role="navigation" aria-label="Jump to">
                          {pf.map(x => <button key={x} onClick={() => document.querySelector(`.tp-azlist [data-pfx="${x}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" })}>{x}</button>)}
                        </div>
                      );
                    })()}
                    <CoverSpot titles={list} ready={ready} onOpen={pick} />
                    {list.length === 0 && <div className="tp-none">No titles match these filters.</div>}
                    {order.map(g => (
                      <div key={g || "all"} className="tp-azgroup">
                        {g && <div className="tp-azgroup-hd"><b>{g}</b><span>{groups.get(g)!.length}</span></div>}
                        <div className="tp-azgrid">
                          {groups.get(g)!.map(t => (
                            <button key={t.title} className="tp-res tp-res-pm" data-pfx={pfxOf(t.title)} onClick={() => pick(t.title)}>
                              <PubMark publisher={t.publisher} />
                              <span className="tp-res-body">
                              <span className="tp-res-t">{t.title}<VolBadge n={t.vols} />{!COUNTED.has(t.title) && <em className="tp-res-tag">one-shot</em>}</span>
                              <span className="tp-res-m">{t.publisher} · {span(t.minY, t.maxY)} · {t.n} book{t.n === 1 ? "" : "s"}{t.keys ? ` · ★ ${t.keys}` : ""}{t.members.length ? ` · incl. ${t.members.length} annual / tie-in` : ""}</span>
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </section>
                );
              })()}
              <Facts facts={landingFacts} />
              <div className="tp-jump">
                <button className="tp-btn tp-primary" onClick={surprise}>🎲 Surprise me</button>
                {last && <button className="tp-btn tp-ghost" onClick={() => pick(last)}>↺ Last viewed: {last}</button>}
              </div>
              <section className={`tp-sec tp-jack${jackpot && !reel ? " glow" : ""}`}>
                <div className="tp-sec-hd tp-jack-hd">
                  <h3>{reel ? <span className="tp-reel">{reel}</span>
                    : <>{jackpot > 0 && <span key={jackpot} className="tp-jackpot">🎰 JACKPOT</span>} {theme.emoji} {theme.title}</>}</h3>
                  <span className="tp-jack-r">{!reel && <span className="tp-jack-b">{theme.blurb} · tap one to open it</span>}
                    {themeId !== "big" && !reel && <button className="tp-btn tp-ghost tp-jack-btn" onClick={() => setThemeId("big")}>Biggest runs</button>}
                    <button className="tp-btn tp-primary tp-jack-btn" onClick={spin} disabled={!!reel} title="Spin for another title theme">🎰 Spin</button></span>
                </div>
                {jackpot > 0 && !reel && <div key={jackpot} className="tp-confetti" aria-hidden="true">{Array.from({ length: 18 }, (_, k) => <i key={k} style={{ ["--k" as string]: k }} />)}</div>}
                <div className="tp-big" key={themeId}>
                  {biggest.map(({ t, c }, i) => (
                    <button key={t.title} className="tp-bigcard" onClick={() => pick(t.title)} style={{ animationDelay: `${i * 0.04}s` }}>
                      {c && <CoverImage comic={c} width={120} height={180} titleLink={false} style={{ borderRadius: 12, width: "100%", height: "auto", aspectRatio: "2 / 3" }} />}
                      <span className="tp-big-t"><b className="tp-rank">{i + 1}</b> {t.title}<VolBadge n={t.vols} /></span>
                      <span className="tp-big-s">{theme.sub(t)}</span>
                    </button>
                  ))}
                </div>
              </section>
            </>
          )}
        </>
      )}

      {view && (
        <>
          {(() => {
            const i = TITLES.findIndex(t => t.title === title);
            const pv = i > 0 ? TITLES[i - 1] : null, nx = i >= 0 && i < TITLES.length - 1 ? TITLES[i + 1] : null;
            return (i >= 0) && (
              <nav className="tp-pn" aria-label="Previous and next title">
                {pv ? <button className="tp-pn-b" onClick={() => pick(pv.title)} title={`Previous title (A–Z): ${pv.title}`}><span className="tp-pn-a">←</span><span className="tp-pn-t">{pv.title}</span></button> : <span />}
                <button className="tp-pn-az" onClick={() => { setLetter(letterOf(title)); navTo("title", {}); }} title="All titles under this letter">{letterOf(title)}</button>
                {nx ? <button className="tp-pn-b tp-pn-n" onClick={() => pick(nx.title)} title={`Next title (A–Z): ${nx.title}`}><span className="tp-pn-t">{nx.title}</span><span className="tp-pn-a">→</span></button> : <span />}
              </nav>
            );
          })()}
          {searchBox}
          {!q && (
            <>
              {/* Dec 14: the hero - the run's best cover over a soft blur of itself; folds down to a slim bar */}
              <HeroFold id={`tp-hero`} title={title} cover={(view.hero && coverUrlSync(view.hero)) || ""} closedLine={`${view.rows.length} books · ${view.vols.length} vol${view.vols.length === 1 ? "" : "s"} · ${view.keys} keys${view.value > 0 ? ` · ${money(view.value)}` : ""}`}>
                <div className="tp-hero-cover" onClick={() => view.hero && setDrawer(view.hero as unknown as DrawerComic)} role="button" title="Open this book">
                  {view.hero && <CoverImage comic={view.hero} width={260} height={390} titleLink={false} style={{ borderRadius: 14, width: "100%", height: "auto", aspectRatio: "2 / 3" }} />}
                  {view.hero && <span className="tp-hero-tag"><b>#{String(view.hero.Issue).replace(/^#/, "")}</b>{yes(view.hero.Key) ? <i>Key</i> : null}{yes(view.hero.Signed) ? <i className="sig">✍ Signed{view.hero.Signed_By ? ` · ${view.hero.Signed_By}` : ""}</i> : null}{view.hero.Key_Reason ? <span>{view.hero.Key_Reason}</span> : null}</span>}
                </div>
                <div className="tp-hero-body">
                  <div className="tp-eyebrow">{[view.publisher, view.years].filter(Boolean).join(" · ")}{onPull.has(titleKey(title)) && <span className="tp-pull">📋 On your pull</span>}</div>
                  <h1 className="tp-h1 tp-h1-lux">{title}</h1>
                  <dl className="tp-lux-stats">
                    <div><dt>Books</dt><dd>{view.rows.length}</dd></div>
                    <div><dt>Volume{view.vols.length === 1 ? "" : "s"}</dt><dd>{view.vols.length}</dd></div>
                    <div><dt>Keys</dt><dd>{view.keys}</dd></div>
                    {view.signed > 0 && <div><dt>Signed</dt><dd>{view.signed}</dd></div>}
                    {view.value > 0 && <div><dt>Est. value</dt><dd>{money(view.value)}</dd></div>}
                  </dl>
                  <ul className="tp-notes">{view.facts.slice(0, 4).map(f => { const m = f.match(/^(\S+)\s+(.*)$/); return <li key={f}><span>{m ? m[1] : "•"}</span>{m ? m[2] : f}</li>; })}</ul>
                  <div className="tp-actions">
                    <button className="tp-btn tp-primary" onClick={() => navTo("coverreview", { title })}>🖼 Cover Review</button>
                    <button className="tp-btn tp-ghost" onClick={() => navTo("releasetimeline", { title })}>🗓 Timeline</button>
                    <button className="tp-btn tp-ghost" onClick={() => navTo("everything", { query: title })}>📋 Every Book</button>
                    {view.vols.some(v => v.gaps.length > 0) && (
                      <button className={`tp-btn ${showGaps ? "tp-primary" : "tp-ghost"}`} onClick={() => setShowGaps(g => !g)} aria-pressed={showGaps}
                        title="Show each missing issue as a placeholder in its place in the run">{showGaps ? "◻︎ Hide gaps" : "▦ Show gaps"}</button>
                    )}
                  </div>
                </div>
              </HeroFold>


              {viewFacts.length > 0 && <Fold id="tp-facts" title="Did you know" meta={`${viewFacts.length} facts`}><Facts facts={viewFacts} bare /></Fold>}

              {view.related.length > 0 && (
                <Fold id="tp-related" title={`More ${title} titles · ${view.related.length}`} meta={`${view.relatedBooks.toLocaleString()} more books — tap one to open it`} className="tp-fold-card">
                  <div className="tp-boxes">
                    {view.related.map(t => (
                      <button key={t.title} className="tp-chip" onClick={() => pick(t.title)} title={span(t.minY, t.maxY)}>
                        {t.title} · {t.n}{t.minY < 9999 ? <span className="tp-rel-y"> · {span(t.minY, t.maxY)}</span> : null}
                      </button>
                    ))}
                  </div>
                </Fold>
              )}

              {view.vols.map(v => (
                <VolumeBlock key={`${v.series}|${v.vol}`} id={`tp-vol:${v.series}|${v.vol}`} v={v}>
                  {v.gaps.length > 0 && !showGaps && (
                    <div className="tp-gaps"><span>Missing:</span>
                      {v.gaps.slice(0, 40).map(n => (
                        <a key={n} href={ebayLiveUrl({ Title: v.series, Issue: String(n), Year: String(v.firstY || "") })} target="_blank" rel="noopener noreferrer" title={`Find #${n} on eBay (cheapest first)`}>#{n} ↗</a>
                      ))}
                      {v.gaps.length > 40 && <em>+{v.gaps.length - 40} more</em>}
                    </div>
                  )}
                  {v.gaps.length > 0 && (
                    <button className="tp-gaptoggle" onClick={() => setShowGaps(g => !g)} aria-pressed={showGaps}>
                      {showGaps ? `Hide the ${v.gaps.length} gap${v.gaps.length === 1 ? "" : "s"}` : `Show the ${v.gaps.length} gap${v.gaps.length === 1 ? "" : "s"} in the run`}
                    </button>
                  )}
                  {(() => {
                    // Dec 28 (Robert): "group by arc when known" + "the title still flows by number, even when there's
                    // an arc" - issues run in number order; each run of consecutive issues sharing an arc gets a header,
                    // books with no arc keep their own number spot between the arcs.
                    const seq = (showGaps && v.gaps.length
                      ? [...v.issues.map(e => ({ n: issueNum(e[0]), e })), ...v.gaps.map(n => ({ n, e: null }))]
                      : v.issues.map(e => ({ n: issueNum(e[0]), e }))
                    ).sort((a, b) => a.n - b.n || (a.e ? 0 : 1) || (a.e && b.e ? a.e[0].localeCompare(b.e[0]) : 0));
                    const arcOf = (e: (typeof seq)[number]["e"]) => {
                      const raw = e ? String((e[1].find(x => (x as { Story_Arc?: string }).Story_Arc) as { Story_Arc?: string } | undefined)?.Story_Arc || "").trim() : "";   // Story_Arc = the real arc (Arc holds run notes)
                      return /^(standalone|n\/a|none|-|mini-series \(whole run\))$/i.test(raw) ? "" : raw;
                    };
                    const segs: { arc: string; items: typeof seq }[] = [];
                    for (const it of seq) {
                      const a = it.e ? arcOf(it.e) : (segs[segs.length - 1]?.arc ?? "");   // a gap stays inside the run it sits in
                      if (!segs.length || segs[segs.length - 1].arc !== a) segs.push({ arc: a, items: [] });
                      segs[segs.length - 1].items.push(it);
                    }
                    const hasArcs = segs.some(s => s.arc);
                    let shown = segs;
                    if (!arcView || !hasArcs) shown = [{ arc: "", items: seq }];
                    else {                                   // arc view: every issue of an arc in one group, placed at its first issue
                      const out: typeof segs = []; const at = new Map<string, number>();
                      for (const sg of segs) {
                        if (sg.arc && at.has(sg.arc)) { out[at.get(sg.arc)!].items.push(...sg.items); continue; }
                        if (sg.arc) at.set(sg.arc, out.length);
                        out.push({ arc: sg.arc, items: [...sg.items] });
                      }
                      shown = out;
                    }
                    const anyArc = arcView && hasArcs;
                    return <>
                    {hasArcs && (
                      <div className="tp-viewtoggle" role="group" aria-label="Order issues by">
                        <button className={arcView ? "on" : ""} aria-pressed={arcView} onClick={() => setArcView(true)}>📖 Arc view</button>
                        <button className={!arcView ? "on" : ""} aria-pressed={!arcView} onClick={() => setArcView(false)}># Number view</button>
                      </div>
                    )}
                    {shown.map((sg, si) => (
                  <div key={si}>
                  {anyArc && <div className={`tp-arc-h${sg.arc ? "" : " none"}`}>{sg.arc
                    ? <>📖 {sg.arc} <span>#{sg.items[0].e ? sg.items[0].e[0] : sg.items[0].n}{sg.items.length > 1 ? `–${sg.items[sg.items.length - 1].e ? sg.items[sg.items.length - 1].e![0] : sg.items[sg.items.length - 1].n}` : ""}</span></>
                    : <>No arc listed <span>#{sg.items[0].e ? sg.items[0].e[0] : sg.items[0].n}{sg.items.length > 1 ? `–${sg.items[sg.items.length - 1].e ? sg.items[sg.items.length - 1].e![0] : sg.items[sg.items.length - 1].n}` : ""}</span></>}</div>}
                  <div className="tp-grid">
                    {sg.items.map(({ n, e }) => {
                      if (!e) return (
                        <a key={`gap-${n}`} className="tp-issue tp-gap" href={ebayLiveUrl({ Title: v.series, Issue: String(n), Year: String(v.firstY || "") })}
                          target="_blank" rel="noopener noreferrer" title={`#${n} isn't in your boxes - find it on eBay (cheapest first)`}>
                          <span className="tp-gap-box"><b>#{n}</b><span>not in your boxes</span></span>
                          <span className="tp-issue-n tp-gap-n">#{n}</span>
                          <span className="tp-issue-s">Find on eBay ↗</span>
                        </a>
                      );
                      const [iss, copies] = e;
                      const c = copies[0];
                      const p = Math.max(...copies.map(priceOf));
                      return (
                        <div key={iss} className="tp-issue">
                        <button className="tp-issue-open" onClick={() => setDrawer(c as unknown as DrawerComic)} title={`${v.series} #${iss}${c.Key_Reason ? ` — ${c.Key_Reason}` : ""}`}>
                          <span className="tp-issue-cover">
                            <CoverImage comic={c} width={180} height={270} titleLink={false} style={{ borderRadius: 10, width: "100%", height: "auto", aspectRatio: "2 / 3" }} />
                          </span>
                          <span className="tp-issue-n">#{iss}
                            {copies.some(x => yes(x.Key)) && <span className="tp-badge key">★ KEY</span>}
                            {copies.some(x => yes(x.Signed)) && <span className="tp-badge sig" title={`Signed${copies.find(x => yes(x.Signed))?.Signed_By ? ` by ${copies.find(x => yes(x.Signed))?.Signed_By}` : ""}`}>✍ Signed{copies.find(x => yes(x.Signed))?.Signed_By ? ` · ${String(copies.find(x => yes(x.Signed))?.Signed_By).split(/,|&/)[0].trim()}` : ""}</span>}
                            {copies.length > 1 && <span className="tp-badge x">×{copies.length}</span>}
                            {v.notInSeries.has(iss) && <span className="tp-badge bad" title={`Not in series: the Fandom page for this series (${v.seriesPage.split("/wiki/")[1]?.replace(/_/g, " ") ? decodeURIComponent(v.seriesPage.split("/wiki/")[1]).replace(/_/g, " ") : "its series"}) lists ${v.seriesLen} issues and #${iss} isn't one of them - so this book is probably a different series or volume, or the issue number is mistyped. Check the cover/indicia (Box Day).`}>⚠ not in series</span>}
                          </span>
                          <span className="tp-issue-s">{[monthOf(c) || c.Year, [...new Set(copies.map(x => boxName(x.Box)))].join(", ")].filter(Boolean).join(" · ")}</span>
                          {p >= 10 && <span className="tp-issue-v">{money(p)}</span>}
                        </button>
                        {(() => {
                          const on = flags.has(coverId(c));
                          return <button className={`tp-wrong${on ? " on" : ""}`} aria-pressed={on} onClick={() => toggleFlag(c)}
                            title={on ? "Flagged as the wrong cover - tap to undo" : "Flag: this is not the right cover for this book (same list as Cover Review)"}>{on ? "🚩 Flagged wrong" : "🚩 Wrong?"}</button>;
                        })()}
                        </div>
                      );
                    })}
                  </div>
                  </div>
                    ))}
                    </>;
                  })()}
                </VolumeBlock>
              ))}

              {/* Dec 14 (Robert): where the books live sits at the bottom, after the issues */}
              <Fold id="tp-where" title="Where it lives" meta={`${view.boxes.length} box${view.boxes.length === 1 ? "" : "es"}`} className="tp-fold-card">
                <div className="tp-boxes">
                  {view.boxes.map(([b, n]) => (
                    <button key={b} className="tp-chip" onClick={() => navTo("boxvisual", { box: b })} title={`Open ${boxName(b)}`}>📦 {boxName(b)} · {n}</button>
                  ))}
                </div>
              </Fold>

            </>
          )}
        </>
      )}

      <ComicDrawer comic={drawer} onClose={() => setDrawer(null)} />
    </div>
  );
}

const CSS = `
.tp{max-width:1160px;margin:0 auto;padding:22px 16px 80px;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Display","Segoe UI",Roboto,sans-serif;color:#1d1d1f;background:#f5f5f7;min-height:calc(100vh - 120px);box-sizing:border-box}
.tp-card{background:#fff;border-radius:20px;box-shadow:0 1px 2px rgba(0,0,0,.04),0 8px 28px rgba(0,0,0,.06);border:1px solid rgba(0,0,0,.05)}
.tp-eyebrow{font-size:.78rem;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:#86868b;display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.tp-h1{font-size:clamp(1.8rem,4.4vw,2.7rem);font-weight:700;letter-spacing:-.02em;margin:4px 0 6px;line-height:1.08;overflow-wrap:anywhere}
.tp-lede{color:#6e6e73;font-size:1.02rem;max-width:640px}
.tp-top{margin-bottom:16px}
.tp-search{position:relative;margin-bottom:16px}
.tp-in{width:100%;box-sizing:border-box;font:inherit;font-size:1rem;padding:13px 18px;border-radius:999px;border:1px solid rgba(0,0,0,.08);background:#fff;color:#1d1d1f;box-shadow:0 4px 16px rgba(0,0,0,.05)}
.tp-in:focus{outline:none;border-color:#1d1d1f}
.tp-results{position:absolute;left:0;right:0;top:calc(100% + 6px);z-index:20;border-radius:16px;background:#fff;box-shadow:0 18px 40px rgba(0,0,0,.14);max-height:60vh;overflow-y:auto}
.tp-res{display:flex;flex-direction:column;gap:2px;width:100%;text-align:left;background:none;border:none;border-bottom:1px solid #f0f0f2;padding:10px 16px;color:inherit;font:inherit;cursor:pointer}
.tp-res:hover,.tp-res:focus{background:#f5f5f7}
.tp-res-t{font-weight:700;overflow-wrap:anywhere}
.tp-res-m{font-size:.76rem;color:#86868b}
.tp-none{color:#86868b;padding:14px 16px}
.tp-tiles{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px}
.tp-tile{all:unset;box-sizing:border-box;font-size:.8rem;color:#6e6e73;padding:5px 11px;border-radius:999px;background:#fff;box-shadow:0 0 0 1px rgba(0,0,0,.08);white-space:nowrap}
.tp-tile b{font-size:.9rem;font-weight:800;color:#1d1d1f;margin-right:2px}
.tp-tile-go{cursor:pointer}.tp-tile-go:hover{box-shadow:0 0 0 1.5px #f59e0b}
.tp-tile-go.on{background:#1d1d1f;color:#d4d4d8}.tp-tile-go.on b{color:#fff}
.tp-az{display:flex;flex-wrap:wrap;gap:4px;margin:0 0 14px}
.tp-az-l{all:unset;cursor:pointer;box-sizing:border-box;min-width:30px;height:30px;display:inline-flex;align-items:center;justify-content:center;border-radius:8px;font-weight:800;font-size:.85rem;background:#fff;box-shadow:0 0 0 1px rgba(0,0,0,.08);color:#1d1d1f}
.tp-az-l:hover{box-shadow:0 0 0 1.5px #1d1d1f}
.tp-az-l.on{background:#1d1d1f;color:#fff}
.tp-az-l:disabled{opacity:.3;cursor:default;box-shadow:none}
.tp-azgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:6px}
.tp-azgrid .tp-res{border-radius:10px;background:#fff;box-shadow:0 0 0 1px rgba(0,0,0,.06)}
.tp-az-x{padding:4px 10px;font-size:.78rem}
.tp-az-all{padding:0 10px;font-size:.78rem}
.tp-vols{font-style:normal;font-size:.62rem;font-weight:800;letter-spacing:.04em;color:#8a6a12;background:linear-gradient(135deg,#fdf3d3,#f3dc95);border-radius:999px;padding:1px 7px;margin-left:6px;vertical-align:2px;white-space:nowrap}
.tp-spot{display:grid;grid-template-columns:170px minmax(0,1fr);gap:22px;align-items:center;margin:0 0 18px;padding:18px;border-radius:22px;
  background:linear-gradient(150deg,#fffdf8,#f5efe0);border:1px solid rgba(180,140,40,.2);box-shadow:0 14px 40px rgba(60,40,0,.10)}
.tp-spot-cover{all:unset;cursor:pointer;display:block;animation:tp-spot .6s cubic-bezier(.2,.8,.2,1)}
.tp-spot-cover>div,.tp-spot-cover img{box-shadow:0 22px 44px -10px rgba(40,25,0,.45)}
.tp-spot-body{min-width:0;display:flex;flex-direction:column;gap:6px;animation:tp-rise .5s cubic-bezier(.2,.8,.2,1)}
.tp-spot-eye{font-size:.64rem;font-weight:700;letter-spacing:.2em;text-transform:uppercase;color:#a8862b}
.tp-spot-t{all:unset;cursor:pointer;font-size:clamp(1.3rem,3vw,1.9rem);font-weight:700;letter-spacing:-.02em;line-height:1.1;overflow-wrap:anywhere}
.tp-spot-t:hover{text-decoration:underline;text-underline-offset:3px}
.tp-spot-m{font-size:.85rem;color:#6e6e73}
.tp-spot-c{font-size:.82rem;color:#3a3a3c;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.tp-spot-nav{display:flex;gap:6px;margin-top:4px}
.tp-spot-nav button{all:unset;cursor:pointer;width:32px;height:32px;display:inline-flex;align-items:center;justify-content:center;border-radius:50%;background:rgba(0,0,0,.06);font-size:.9rem}
.tp-spot-nav button:hover{background:#1d1d1f;color:#fff}
@keyframes tp-spot{from{opacity:0;transform:translateX(18px) rotate(1.5deg)}to{opacity:1;transform:none}}
@media (max-width:520px){.tp-spot{grid-template-columns:110px minmax(0,1fr);gap:14px;padding:12px}}
@media (prefers-reduced-motion:reduce){.tp-spot-cover,.tp-spot-body{animation:none}}
.tp-azbar{display:flex;flex-direction:column;gap:8px;margin:0 0 14px}
.tp-seg{display:inline-flex;flex-wrap:wrap;align-items:center;gap:4px}
.tp-seg span{font-size:.66rem;font-weight:700;letter-spacing:.16em;text-transform:uppercase;color:#a8862b;margin-right:6px}
.tp-seg button,.tp-pubs button{all:unset;cursor:pointer;font-size:.78rem;font-weight:600;padding:5px 11px;border-radius:999px;background:#fff;box-shadow:0 0 0 1px rgba(0,0,0,.08);color:#3a3a3c;white-space:nowrap}
.tp-seg button.on,.tp-pubs button.on{background:#1d1d1f;color:#fff;box-shadow:none}
.tp-pubs{display:flex;flex-wrap:wrap;gap:5px}
.tp-azgroup{margin-bottom:16px}
.tp-azgroup-hd{display:flex;align-items:baseline;gap:8px;margin:4px 0 8px;padding-bottom:6px;border-bottom:1px solid rgba(168,134,43,.28)}
.tp-azgroup-hd b{font-family:ui-serif,"New York",Georgia,serif;font-size:1.15rem;font-weight:600}
.tp-azgroup-hd span{font-size:.78rem;color:#86868b}
.tp-res-tag{font-style:normal;font-size:.62rem;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#6e6e73;background:#f0f0f2;border-radius:999px;padding:1px 7px;margin-left:6px;vertical-align:2px}
.tp-pn{display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);gap:8px;align-items:center;margin-bottom:10px}
.tp-pn-b{all:unset;cursor:pointer;box-sizing:border-box;display:flex;align-items:center;gap:8px;min-width:0;padding:8px 12px;border-radius:12px;background:#fff;box-shadow:0 0 0 1px rgba(0,0,0,.08);font-size:.85rem;font-weight:700;color:#1d1d1f}
.tp-pn-b:hover{box-shadow:0 0 0 1.5px #1d1d1f}
.tp-pn-n{justify-content:flex-end;text-align:right}
.tp-pn-t{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tp-pn-a{flex-shrink:0;font-size:1rem}
.tp-pn-az{all:unset;cursor:pointer;width:34px;height:34px;display:inline-flex;align-items:center;justify-content:center;border-radius:50%;background:#1d1d1f;color:#fff;font-weight:800;font-size:.85rem}
.tp-fact{all:unset;cursor:pointer;box-sizing:border-box;display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;width:100%;padding:12px 16px;margin-bottom:16px;border-radius:16px;
  background:linear-gradient(100deg,#1d1d1f,#3a3a5a);color:#fff}
.tp-fact-eye{font-size:.66rem;font-weight:800;letter-spacing:2px;text-transform:uppercase;color:#fde68a}
.tp-fact-t{flex:1;min-width:0;font-size:.95rem;animation:tp-rise .5s cubic-bezier(.2,.8,.2,1)}
.tp-fact-n{font-size:.72rem;color:#a1a1aa}
@keyframes tp-rise{from{transform:translateY(8px);opacity:0}to{transform:none;opacity:1}}
.tp-jump{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:22px}
.tp-btn{border:none;border-radius:999px;padding:9px 16px;font:inherit;font-weight:600;font-size:.88rem;cursor:pointer;transition:transform .15s,box-shadow .15s,background .15s;max-width:100%;overflow-wrap:anywhere;text-align:left}
.tp-btn:hover{transform:translateY(-1px)}
.tp-primary{background:#1d1d1f;color:#fff}
.tp-ghost{background:rgba(0,0,0,.06);color:#1d1d1f}
.tp-sec{margin-bottom:26px}
.tp-rel-y{color:#86868b}
.tp-related{background:#fff;border-radius:18px;padding:14px 16px;box-shadow:0 4px 16px rgba(0,0,0,.05)}
.tp-sec-hd{display:flex;justify-content:space-between;align-items:baseline;gap:8px;margin-bottom:12px}
.tp-sec-hd h3{margin:0;font-size:1.15rem;font-weight:700}
.tp-sec-hd span{font-size:.8rem;color:#86868b}
.tp-jack{border-radius:20px;padding:4px 0;transition:box-shadow .4s}
.tp-jack.glow{box-shadow:0 0 0 2px rgba(245,197,24,.35),0 0 30px rgba(245,197,24,.18);padding:12px}
.tp-jack-hd{flex-wrap:wrap;align-items:center}
.tp-jack-r{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.tp-sec-hd .tp-jack-r .tp-jack-b{font-size:.8rem;color:#86868b}
.tp-jack-btn{padding:6px 14px;font-size:.82rem}
.tp-reel{display:inline-block;filter:blur(.4px);animation:tpReel .06s linear infinite}
@keyframes tpReel{0%{transform:translateY(-3px)}100%{transform:translateY(3px)}}
.tp-jackpot{display:inline-block;padding:2px 10px;border-radius:999px;font-size:.7rem;font-weight:900;letter-spacing:.12em;color:#3b2a00;vertical-align:3px;
  background:linear-gradient(135deg,#ffe066,#f5c518 45%,#fff3b0 55%,#d4a017);background-size:200% 100%;box-shadow:0 0 0 2px rgba(245,197,24,.35),0 0 18px rgba(245,197,24,.55);animation:tpJack 1.2s ease-out 1,tpShine 2.4s linear infinite}
@keyframes tpJack{0%{transform:scale(.4) rotate(-8deg);opacity:0}55%{transform:scale(1.25) rotate(3deg);opacity:1}100%{transform:none}}
@keyframes tpShine{0%{background-position:0 0}100%{background-position:200% 0}}
.tp-confetti{position:relative;height:0;pointer-events:none;z-index:2}
.tp-confetti i{position:absolute;left:calc(6% + var(--k) * 5%);top:-6px;width:7px;height:11px;border-radius:2px;opacity:0;background:hsl(calc(var(--k) * 37deg),90%,58%);animation:tpConf 1.4s cubic-bezier(.2,.7,.4,1) calc(var(--k) * 25ms) 1 forwards}
@keyframes tpConf{0%{opacity:1;transform:translateY(0) rotate(0)}100%{opacity:0;transform:translateY(120px) rotate(calc(var(--k) * 47deg))}}
@media (prefers-reduced-motion:reduce){.tp-reel,.tp-jackpot,.tp-confetti{animation:none;display:inline}}
.tp-big{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:16px}
.tp-bigcard{all:unset;position:relative;cursor:pointer;display:flex;flex-direction:column;gap:4px;min-width:0;animation:tp-rise .5s both;transition:transform .2s}
.tp-bigcard:hover{transform:translateY(-5px) rotate(-1deg)}
.tp-bigcard>div,.tp-bigcard img{box-shadow:0 10px 24px rgba(0,0,0,.16)}
.tp-rank{display:inline-flex;width:20px;height:20px;border-radius:50%;background:#1d1d1f;color:#fde68a;font-size:.68rem;align-items:center;justify-content:center;margin-right:4px;vertical-align:1px}
.tp-big-t{font-weight:700;font-size:.88rem;margin-top:6px;overflow-wrap:anywhere}
.tp-big-s{font-size:.75rem;color:#86868b}
.tp-hero{display:grid;grid-template-columns:220px minmax(0,1fr);gap:24px;padding:20px;margin-bottom:16px}
/* Dec 14: luxury hero - ivory card, the cover blurred behind it, serif numbers on hairlines, gold accents */
.tp-lux{position:relative;overflow:hidden;border-radius:28px;margin-bottom:18px;background:linear-gradient(160deg,#fffdf8,#f7f3ea);
  box-shadow:0 1px 1px rgba(0,0,0,.03),0 20px 60px rgba(60,40,0,.10);border:1px solid rgba(180,140,40,.18)}
.tp-lux-bg{position:absolute;inset:-40px;background-size:cover;background-position:center;filter:blur(60px) saturate(1.3);opacity:.28;transform:scale(1.1);pointer-events:none}
.tp-lux::after{content:"";position:absolute;inset:0;background:linear-gradient(180deg,rgba(255,253,248,.35),rgba(255,253,248,.85) 70%);pointer-events:none}
.tp-lux-in{position:relative;z-index:1;display:grid;grid-template-columns:minmax(0,300px) minmax(0,1fr);gap:40px;padding:36px 40px 34px}
.tp-lux-chev{position:absolute;top:14px;right:14px;z-index:2}
.tp-lux .tp-hero-cover{position:relative;cursor:pointer;align-self:start;transition:transform .4s cubic-bezier(.2,.8,.2,1)}
.tp-lux .tp-hero-cover:hover{transform:translateY(-4px) rotate(-.6deg)}
.tp-lux .tp-hero-cover>div,.tp-lux .tp-hero-cover img{box-shadow:0 30px 60px -12px rgba(40,25,0,.45),0 0 0 1px rgba(0,0,0,.06)}
.tp-lux .tp-hero-tag{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 8px;margin-top:16px;font-size:.82rem;color:#6e6e73;line-height:1.45}
.tp-lux .tp-hero-tag b{font-family:ui-serif,"New York",Georgia,serif;font-size:1.1rem;color:#1d1d1f}
.tp-lux .tp-hero-tag i{font-style:normal;font-size:.62rem;font-weight:800;letter-spacing:.18em;text-transform:uppercase;color:#8a6a12;background:linear-gradient(135deg,#fbe7a8,#e9c46a);padding:2px 8px;border-radius:999px}
.tp-lux .tp-hero-tag span{flex-basis:100%}
.tp-lux .tp-hero-tag i.sig{background:linear-gradient(135deg,#dbeafe,#93c5fd);color:#1e3a8a}
.tp-lux .tp-hero-body{min-width:0;display:flex;flex-direction:column;gap:16px;padding-top:4px}
.tp-h1-lux{font-size:clamp(2.1rem,5vw,3.6rem);font-weight:700;letter-spacing:-.035em;margin:0;line-height:1}
.tp-lux-stats{display:flex;flex-wrap:wrap;margin:4px 0 0;padding:14px 0;border-top:1px solid rgba(168,134,43,.28);border-bottom:1px solid rgba(168,134,43,.28)}
.tp-lux-stats div{padding:0 22px;border-left:1px solid rgba(168,134,43,.22);min-width:0}
.tp-lux-stats div:first-child{padding-left:0;border-left:none}
.tp-lux-stats dt{font-size:.64rem;font-weight:700;letter-spacing:.2em;text-transform:uppercase;color:#a8862b}
.tp-lux-stats dd{margin:4px 0 0;font-family:ui-serif,"New York","Iowan Old Style",Georgia,serif;font-size:1.9rem;font-weight:600;letter-spacing:-.01em;line-height:1;color:#1d1d1f;font-variant-numeric:lining-nums tabular-nums}
.tp-notes{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr));gap:8px 22px}
.tp-notes li{display:flex;gap:10px;font-size:.9rem;line-height:1.45;color:#3a3a3c}
.tp-notes li span{flex-shrink:0;width:24px}
.tp-lux .tp-btn{padding:10px 18px}
.tp-lux .tp-primary{background:linear-gradient(180deg,#2a2a2c,#111);box-shadow:0 6px 16px rgba(0,0,0,.18)}
.tp-lux .tp-ghost{background:rgba(255,255,255,.7);box-shadow:inset 0 0 0 1px rgba(0,0,0,.08)}
.tp-lux.closed{border-radius:18px}
.tp-lux-bar{all:unset;cursor:pointer;position:relative;z-index:1;box-sizing:border-box;display:flex;align-items:center;gap:12px;width:100%;padding:10px 56px 10px 12px;min-width:0}
.tp-lux-bar img{width:34px;height:51px;object-fit:contain;border-radius:5px;box-shadow:0 4px 10px rgba(0,0,0,.2);flex-shrink:0}
.tp-lux-bar b{font-size:1.05rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.tp-lux-bar span{font-size:.8rem;color:#6e6e73;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
@media (max-width:520px){.tp-lux-bar{display:grid;grid-template-columns:auto minmax(0,1fr);column-gap:12px}.tp-lux-bar img{grid-row:span 2}.tp-lux-bar span{white-space:normal}}
.tp-fold-card{background:#fff;border-radius:18px;padding:14px 16px;box-shadow:0 4px 16px rgba(0,0,0,.05)}
.tp-fold-card.closed{padding:10px 16px}
.vd-val{font-family:ui-serif,"New York",Georgia,serif;font-weight:600;color:#1d1d1f}
@media (max-width:720px){.tp-lux-in{grid-template-columns:1fr;gap:22px;padding:22px 18px}.tp-lux .tp-hero-cover{max-width:240px;margin:0 auto}
  .tp-lux-stats div{padding:0 12px}.tp-lux-stats dd{font-size:1.45rem}}
.tp-hero-cover{position:relative;cursor:pointer;align-self:start}
.tp-hero-cover>div,.tp-hero-cover img{box-shadow:0 18px 40px rgba(0,0,0,.22)}
.tp-hero-tag{display:block;margin-top:10px;font-weight:700;font-size:.8rem;color:#6e6e73;line-height:1.4}
.tp-hero-body{min-width:0;display:flex;flex-direction:column;gap:10px}
.tp-pull{background:#ede9fe;color:#6d28d9;padding:2px 9px;border-radius:999px;letter-spacing:0;text-transform:none;font-weight:700}
.tp-stats{display:flex;flex-wrap:wrap;gap:8px}
.tp-stats div{background:#f5f5f7;border-radius:14px;padding:8px 14px;min-width:70px}
.tp-stats b{display:block;font-size:1.3rem;font-weight:800;letter-spacing:-.01em}
.tp-stats span{font-size:.72rem;color:#86868b}
.tp-factchips{display:flex;flex-wrap:wrap;gap:6px}
.tp-factchips span{font-size:.8rem;background:#fff8e6;color:#7c5a00;border:1px solid #fde68a;border-radius:999px;padding:4px 10px;overflow-wrap:anywhere}
.tp-actions{display:flex;flex-wrap:wrap;gap:8px}
.tp-boxes{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.tp-chip{border:1px solid rgba(0,0,0,.08);background:#fff;color:#1d1d1f;border-radius:999px;padding:4px 11px;font:inherit;font-size:.78rem;cursor:pointer;max-width:100%;overflow-wrap:anywhere;text-align:left}
.tp-chip:hover{background:#1d1d1f;color:#fff}
.tp-vol-hd{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px 16px;margin-bottom:10px}
.tp-vol-name{font-size:1.25rem;font-weight:800;margin-right:10px}
.tp-vol-meta{font-size:.84rem;color:#6e6e73}
.tp-meter{position:relative;width:220px;max-width:100%;height:22px;border-radius:999px;background:#e8e8ed;overflow:hidden}
.tp-meter span{position:absolute;inset:0 auto 0 0;background:linear-gradient(90deg,#34c759,#30d158);border-radius:999px;transition:width .8s cubic-bezier(.2,.8,.2,1)}
.tp-meter em{position:relative;display:block;text-align:center;font-style:normal;font-size:.72rem;font-weight:700;line-height:22px;color:#1d1d1f}
.tp-scatter{font-size:.75rem;color:#86868b;background:#f0f0f2;border-radius:999px;padding:4px 10px}
.tp-gaptoggle{border:none;background:none;padding:0;margin:0 0 12px;font:inherit;font-size:.8rem;font-weight:600;color:#0066cc;cursor:pointer}
.tp-gap{text-decoration:none;color:inherit}
.tp-gap-box{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;width:100%;aspect-ratio:2/3;border:2px dashed #fdba74;border-radius:10px;background:#fff7ed;box-sizing:border-box;color:#b45309;text-align:center;padding:6px}
.tp-gap-box b{font-size:1.4rem;font-weight:800}
.tp-gap-box span{font-size:.7rem;color:#c2410c}
.tp-gap:hover .tp-gap-box{background:#ffedd5}
.tp-gap-n{color:#b45309}
.tp-gaps{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:0 0 12px;font-size:.8rem}
.tp-gaps>span{color:#b45309;font-weight:700}
.tp-gaps a{color:#b45309;background:#fff7ed;border:1px solid #fed7aa;border-radius:999px;padding:2px 9px;text-decoration:none;font-weight:600}
.tp-gaps a:hover{background:#b45309;color:#fff}
.tp-gaps em{color:#86868b;font-style:normal}
.tp-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:22px 18px}
.tp-viewtoggle{display:inline-flex;gap:4px;padding:3px;border-radius:999px;background:#f0f0f3;margin:4px 0 8px}
.tp-viewtoggle button{border:0;background:none;padding:6px 14px;border-radius:999px;font:inherit;font-size:.8rem;font-weight:700;color:#6e6e73;cursor:pointer}
.tp-viewtoggle button.on{background:#fff;color:#1d1d1f;box-shadow:0 1px 3px rgba(0,0,0,.12)}
.tp-res-pm{display:flex!important;flex-direction:row!important;align-items:center;gap:10px}
.tp-res-body{display:flex;flex-direction:column;min-width:0}
.tp-pfx{display:flex;flex-wrap:wrap;gap:6px;margin:4px 0 14px}
.tp-pfx button{border:1px solid rgba(0,0,0,.1);background:#fff;border-radius:8px;padding:5px 9px;font:inherit;font-size:.8rem;font-weight:700;cursor:pointer;min-width:38px}
.tp-pfx button:hover{background:#1d1d1f;color:#fff}
.tp-arc-h{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;margin:18px 0 10px;padding:6px 12px;border-radius:10px;background:linear-gradient(90deg,#eef2ff,transparent);font-weight:800;font-size:.9rem;color:#3730a3;overflow-wrap:anywhere}
.tp-arc-h span{font-weight:600;font-size:.76rem;color:#6e6e73}
.tp-arc-h.none{background:none;color:#86868b;font-weight:700;font-size:.78rem;padding-left:2px}
@media (max-width:400px){.tp-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:16px 12px}}
.tp-issue{display:flex;flex-direction:column;gap:2px;min-width:0;text-decoration:none;color:inherit;transition:transform .2s}
.tp-issue-open{all:unset;cursor:pointer;display:flex;flex-direction:column;gap:2px;min-width:0}
.tp-issue:hover{transform:translateY(-4px)}
.tp-wrong{align-self:flex-start;border:1px solid rgba(0,0,0,.1);background:#fff;color:#6e6e73;border-radius:999px;padding:3px 10px;font:inherit;font-size:.72rem;font-weight:600;cursor:pointer;margin-top:4px}
.tp-wrong:hover{border-color:#c8102e;color:#c8102e}
.tp-wrong.on{background:#c8102e;border-color:#c8102e;color:#fff}
.tp-issue-cover{position:relative;display:block}
.tp-issue-cover>div,.tp-issue-cover img{box-shadow:0 8px 20px rgba(0,0,0,.14)}
.tp-badge{display:inline-block;margin-left:5px;font-size:.62rem;font-weight:800;padding:1px 6px;border-radius:999px;vertical-align:2px}
.tp-badge.key{background:linear-gradient(135deg,#fde68a,#f59e0b);color:#111}
.tp-badge.sig{background:#dbeafe;color:#1e3a8a}
.tp-badge.x{background:#1d1d1f;color:#fff}
.tp-badge.bad{background:#fee2e2;color:#991b1b}
.vd-fandom{font-size:.76rem;font-weight:700;color:#0066cc;text-decoration:none;padding:2px 9px;border-radius:999px;background:rgba(0,102,204,.08)}
.vd-fandom:hover{background:#0066cc;color:#fff}
.tp-issue-n{font-weight:800;font-size:.95rem;margin-top:6px}
.tp-issue-s{font-size:.72rem;color:#86868b;overflow-wrap:anywhere}
.tp-issue-v{font-size:.72rem;font-weight:700;color:#15803d}
@media (max-width:700px){
  .tp-hero{grid-template-columns:1fr;padding:16px}
  .tp-hero-cover{max-width:200px}
  .tp-tiles{grid-template-columns:repeat(2,minmax(0,1fr))}
  .tp-grid{grid-template-columns:repeat(auto-fill,minmax(92px,1fr));gap:10px}
  .tp-big{grid-template-columns:repeat(auto-fill,minmax(110px,1fr))}
}
@media (prefers-reduced-motion:reduce){.tp *{animation:none!important;transition:none!important}}
`;
