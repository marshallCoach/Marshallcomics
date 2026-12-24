// Comics Wrapped (Dec 3 2026) — a public, shareable "year in comics" page.
// Every section is computed from the live inventory; the outside-world facts live in
// lib/wrappedFacts (verified, confidence-tagged). Everything rotates on each load and
// on the shuffle button. Year = the book's publication year (your boxes don't record a
// purchase date for most books — where they do, e.g. Terrificon buys, it is used).
import { isCoverBuy } from "@/lib/coverBuy";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { DATA, type Comic } from "@/data/data";
import { isCountedTitle, canonMap, groupRoot, teamUpRoot } from "@/lib/titleCount";
import { arcOf } from "@/lib/arc";
import { firstAppOf } from "@/lib/pickRules";
import { coverUrlSync, coversReady } from "@/components/CoverImage";
import { isSlab, slabGrade } from "@/components/Slab";
import { STATIC_SERIES, STATIC_FINISHED } from "@/pages/PullList";
import { loadPullTitles, loadPullDone, titleKey } from "@/lib/pullTitles";
import { YEAR_FACTS, WRAPPED_YEARS, type Conf } from "@/lib/wrappedFacts";
import { WRAPPED_DECISIONS } from "@/data/wrappedDecisions";

const ALL = DATA.allComics as Comic[];   // Dec 24: cover-buy stats need the CC copies
const FIRST_YEAR = 1999;          // first year your boxes hold 100+ books of the year
const PULL_ERA = 2025;            // the pull list started in 2025 (same rule as the Timeline)
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// ── small helpers ─────────────────────────────────────────────────────────────
const yr = (c: Comic) => { const n = parseInt(String(c.Year || ""), 10); return Number.isFinite(n) ? n : 0; };
const num = (v: unknown) => { const m = String(v ?? "").match(/\d+(?:\.\d+)?/); return m ? parseFloat(m[0]) : 0; };
const nm = (c: Comic) => num(c.Value_NM);
const isCC = (c: Comic) => isCoverBuy(c);   // Dec 16: + cover-buys stored in 101/102
const yes = (v?: string) => String(v || "").toUpperCase() === "YES";
const month = (c: Comic) => { const m = String(c.Pub_Date || "").match(/^\d{4}-(\d{2})/); const n = m ? +m[1] : 0; return n >= 1 && n <= 12 ? n : 0; };
const pub = (c: Comic) => { const p = String(c.Publisher || "").toUpperCase(); return p === "MARVEL" ? "Marvel" : p === "DC" ? "DC" : "Indie"; };
const vol = (c: Comic) => String((c as { Volume?: string }).Volume || "1");
const runKey = (c: Comic) => `${c.Title}|||${vol(c)}`;
// Dec 4: Wrapped is public — no dollar amounts anywhere on it (counts and multipliers only).
const ordinal = (n: number) => { const s = ["th", "st", "nd", "rd"], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };
function coverPrice(c: Comic): number {
  const cp = num((c as { Cover_Price?: string }).Cover_Price);
  if (cp > 0) return cp;
  const t = `${c.Title}`.toLowerCase();
  if (/annual|giant|special|one-shot/.test(t) || num(c.Issue) === 1) return 4.99;
  return yr(c) >= 2022 ? 4.99 : 3.99;
}
const paid = (c: Comic) => { const p = num((c as { Personal?: string }).Personal); return p > 0 ? p : 0; };
function shuffle<T>(a: T[]): T[] { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; }
const pick = <T,>(a: T[]): T | undefined => a[Math.floor(Math.random() * a.length)];
function topN<K>(m: Map<K, number>, n: number): [K, number][] { return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n); }
function countBy<T>(arr: T[], f: (t: T) => string | string[] | null): Map<string, number> {
  const m = new Map<string, number>();
  for (const x of arr) { const k = f(x); for (const kk of (Array.isArray(k) ? k : [k])) if (kk) m.set(kk, (m.get(kk) || 0) + 1); }
  return m;
}
const people = (s?: string) => String(s || "").split(/\s*(?:&|,| and )\s*/).map(x => x.trim()).filter(x => x && x.length > 2 && !/^(various|n\/a|unknown)$/i.test(x));

const CHARACTERS = ["Batman", "Superman", "Spider-Man", "Wonder Woman", "X-Men", "Wolverine", "Captain America", "Iron Man", "Thor",
  "Hulk", "Avengers", "Flash", "Green Lantern", "Fantastic Four", "Daredevil", "Deadpool", "Venom", "Justice League", "Black Panther",
  "Captain Marvel", "Star Trek", "Doctor Who", "Transformers", "G.I. Joe", "Titans", "Aquaman", "Catwoman", "Harley Quinn", "Nightwing",
  "Robin", "Supergirl", "Guardians of the Galaxy", "Moon Knight", "Doctor Strange", "Storm", "Joker", "Doom", "Miles Morales", "Black Widow", "Green Arrow"];

// pull-list title set (snapshot + whatever the live Pull List last saved on this device)
function pullSet(): Set<string> {
  const s = new Set<string>();
  for (const x of [...STATIC_SERIES, ...STATIC_FINISHED]) s.add(titleKey(x.title));
  for (const t of [...loadPullTitles(), ...loadPullDone()]) s.add(titleKey(t));
  return s;
}

// ── reveal-on-scroll + count-up ───────────────────────────────────────────────
function useInView<T extends HTMLElement>(): [React.RefObject<T>, boolean] {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current; if (!el || seen) return;
    if (!("IntersectionObserver" in window)) { setSeen(true); return; }
    // Dec 11: the hero numbers sat at "0 books from 2026" on load - the observer never reported the spot already on
    // screen. Already visible -> start now; and a 1.5s safety net so a number never stays at 0.
    const r = el.getBoundingClientRect();
    if (r.top < window.innerHeight && r.bottom > 0) { setSeen(true); return; }
    const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { setSeen(true); io.disconnect(); } }, { rootMargin: "0px 0px -8% 0px" });
    io.observe(el);
    const t = window.setTimeout(() => setSeen(true), 1500);
    return () => { io.disconnect(); window.clearTimeout(t); };
  }, [seen]);
  return [ref as React.RefObject<T>, seen];
}
function CountUp({ to, prefix = "", dur = 1400 }: { to: number; prefix?: string; dur?: number }) {
  const [ref, seen] = useInView<HTMLSpanElement>();
  const [v, setV] = useState(0);
  useEffect(() => {
    if (!seen) return;
    let raf = 0; const t0 = performance.now();
    // Dec 11: rAF time can precede t0 - clamp p at 0 (the first frame showed -51)
    const step = (t: number) => { const p = Math.max(0, Math.min(1, (t - t0) / dur)); setV(Math.round(to * (1 - Math.pow(1 - p, 3)))); if (p < 1) raf = requestAnimationFrame(step); };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [seen, to, dur]);
  return <span ref={ref}>{prefix}{v.toLocaleString()}</span>;
}
function Section({ id, kicker, title, children, tone = "ink" }: { id: string; kicker: string; title: ReactNode; children: ReactNode; tone?: string }) {
  const [ref, seen] = useInView<HTMLElement>();
  return (
    <section id={id} ref={ref} className={`wr-sec wr-${tone}${seen ? " in" : ""}`}>
      <div className="wr-kicker">{kicker}</div>
      <h2 className="wr-h2">{title}</h2>
      {seen ? children : <div style={{ minHeight: 220 }} />}
    </section>
  );
}
const ConfTag = ({ c }: { c: Conf }) => <span className={`wr-conf wr-conf-${c.toLowerCase()}`}>{c}</span>;
// Dec 3: real covers only. The page only offers books with a cover on file, and if that
// image still fails to load the whole tile (cover + caption) removes itself — no placeholders.
function Cover({ c, onFail }: { c: Comic; w?: number; onFail?: () => void }) {
  const url = coverUrlSync(c);
  const [bad, setBad] = useState(false);
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => { if (!bad) return; if (onFail) { onFail(); return; } ref.current?.closest(".wr-hide-on-fail")?.setAttribute("hidden", ""); }, [bad]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (!url) return null;
  return <img ref={ref} src={url} alt={`${c.Title} #${c.Issue}`} loading="lazy" decoding="async" onError={() => setBad(true)}
    style={{ borderRadius: 12, width: "100%", height: "auto", aspectRatio: "2 / 3", objectFit: "contain", display: bad ? "none" : "block", background: "#1a1a1d" }} />;
}
function Shelf({ books, label }: { books: Comic[]; label?: (c: Comic) => ReactNode }) {
  if (!books.length) return <p className="wr-empty">Nothing on this shelf for the year.</p>;
  return (
    <div className="wr-shelf">
      {books.map((c, i) => (
        <figure key={`${c.Title}-${c.Issue}-${c.Box}-${i}`} className="wr-book wr-hide-on-fail" style={{ animationDelay: `${Math.min(i, 12) * 60}ms` }}>
          <Cover c={c} />
          <figcaption><b>{c.Title} #{c.Issue}</b>{label ? <span>{label(c)}</span> : null}</figcaption>
        </figure>
      ))}
    </div>
  );
}
function Marquee({ books, reverse }: { books: Comic[]; reverse?: boolean }) {
  const [paused, setPaused] = useState(false);
  if (books.length < 4) return <Shelf books={books} />;
  const row = [...books, ...books];
  return (
    <div className={`wr-marq${paused ? " paused" : ""}`} onClick={() => setPaused(p => !p)} title="Tap to pause">
      <div className={`wr-marq-track${reverse ? " rev" : ""}`} style={{ animationDuration: `${Math.max(30, books.length * 3)}s` }}>
        {row.map((c, i) => <div key={i} className="wr-marq-item wr-hide-on-fail"><Cover c={c} w={120} /></div>)}
      </div>
    </div>
  );
}
function Bars({ rows, unit = "" }: { rows: [string, number][]; unit?: string }) {
  const max = Math.max(1, ...rows.map(r => r[1]));
  return (
    <div className="wr-bars">
      {rows.map(([k, v], i) => (
        <div key={k} className="wr-bar" style={{ animationDelay: `${i * 90}ms` }}>
          <span className="wr-bar-k">{k}</span>
          <span className="wr-bar-track"><span className="wr-bar-fill" style={{ width: `${(v / max) * 100}%` }} /></span>
          <span className="wr-bar-v">{unit}{v.toLocaleString()}</span>
        </div>
      ))}
    </div>
  );
}
function Donut({ parts }: { parts: { label: string; v: number; color: string }[] }) {
  const tot = parts.reduce((s, p) => s + p.v, 0) || 1;
  let acc = 0;
  const R = 70, C = 2 * Math.PI * R;
  return (
    <div className="wr-donut">
      <svg viewBox="0 0 180 180" width="180" height="180" role="img" aria-label="How you bought">
        <circle cx="90" cy="90" r={R} fill="none" stroke="rgba(255,255,255,.08)" strokeWidth="26" />
        {parts.map(p => { const len = (p.v / tot) * C; const el = (
          <circle key={p.label} cx="90" cy="90" r={R} fill="none" stroke={p.color} strokeWidth="26"
            strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-acc} transform="rotate(-90 90 90)" className="wr-donut-seg" />); acc += len; return el; })}
        <text x="90" y="86" textAnchor="middle" className="wr-donut-t">{tot.toLocaleString()}</text>
        <text x="90" y="106" textAnchor="middle" className="wr-donut-s">books</text>
      </svg>
      <ul>{parts.map(p => <li key={p.label}><i style={{ background: p.color }} />{p.label}<b>{p.v.toLocaleString()}</b><em>{Math.round((p.v / tot) * 100)}%</em></li>)}</ul>
    </div>
  );
}

// Dec 3: 5 numbers on screen, the rail steps one card every 3s (left → right), swipeable,
// pauses while touched / hovered. 20 trends, so it keeps rotating.
function TrendRail({ trends }: { trends: Trend[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const hold = useRef(false);
  const [i, setI] = useState(0);
  useEffect(() => {
    const t = setInterval(() => {
      const el = ref.current; if (!el || hold.current) return;
      const card = el.querySelector<HTMLElement>(".wr-tcard"); if (!card) return;
      const step = card.offsetWidth + 12;
      const atEnd = el.scrollLeft + el.clientWidth >= el.scrollWidth - 4;
      el.scrollTo({ left: atEnd ? 0 : el.scrollLeft + step, behavior: "smooth" });
    }, 3000);
    return () => clearInterval(t);
  }, [trends]);
  const onScroll = () => { const el = ref.current; const card = el?.querySelector<HTMLElement>(".wr-tcard"); if (el && card) setI(Math.round(el.scrollLeft / (card.offsetWidth + 12))); };
  return (
    <>
      <div className="wr-rail" ref={ref} onScroll={onScroll}
        onPointerEnter={() => { hold.current = true; }} onPointerLeave={() => { hold.current = false; }}
        onTouchStart={() => { hold.current = true; }} onTouchEnd={() => { setTimeout(() => { hold.current = false; }, 4000); }}>
        {trends.map((t, k) => (
          <div key={k} className="wr-tcard" style={{ animationDelay: `${Math.min(k, 6) * 70}ms` }}>
            <div className="wr-tcard-e">{t.emoji}</div><div className="wr-tcard-b">{t.big}</div><div className="wr-tcard-l">{t.label}</div>
          </div>
        ))}
      </div>
      <div className="wr-dots">{trends.map((_, k) => <span key={k} className={k >= i && k < i + 5 ? "on" : ""} />)}</div>
    </>
  );
}

// ── the year model ────────────────────────────────────────────────────────────
type Trend = { emoji: string; big: string; label: string };
function buildYear(Y: number, has: (c: Comic) => boolean) {
  const books = ALL.filter(c => yr(c) === Y);
  const before = ALL.filter(c => yr(c) > 0 && yr(c) < Y);
  const through = ALL.filter(c => yr(c) > 0 && yr(c) <= Y);
  const pulls = pullSet();
  // Dec 11: Robert's checklist decisions override the box-based guess (cover / pull / ignore, per Title + Volume)
  const DEC = WRAPPED_DECISIONS[Y] || {};
  const dec = (c: Comic) => DEC[`${c.Title}|${vol(c)}`];
  const isCoverBuy = (c: Comic) => dec(c) === "cover" || (isCC(c) && dec(c) !== "pull");
  const isPull = (c: Comic) => Y >= PULL_ERA && !isCoverBuy(c) && pulls.has(titleKey(c.Title));
  const cover = books.filter(isCoverBuy);
  const fresh = books.filter(c => !isCoverBuy(c));
  const pullBooks = books.filter(isPull);
  // real back-issue purchases dated this year (Terrificon buys, intake), else none
  const oldBought = ALL.filter(c => yr(c) > 0 && yr(c) < Y - 1 && new RegExp(`\\b${Y}\\b`).test(String(c.Date_Added || "")) && /purchase|intake/i.test(String(c.Date_Added || "")));
  const anniversaries = [50, 40, 30, 25].map(a => ({ a, books: ALL.filter(c => yr(c) === Y - a && has(c)) })).filter(x => x.books.length);

  // runs this year
  // Dec 11 (Robert): CC cover copies COUNT in runs and arcs - 320 of 395 are your only copy of that issue, so
  // skipping them made holes in runs you own (they stay out of duplicate checks and keep the "cover buys" stat)
  const runs = countBy(books.filter(c => dec(c) !== "cover" && dec(c) !== "ignore"), runKey);
  const runsTop = topN(runs, 8).map(([k, n]) => [k.split("|||")[0] + (k.split("|||")[1] !== "1" ? ` v${k.split("|||")[1]}` : ""), n] as [string, number]);
  // new titles: first time the title shows up in your boxes
  // Dec 14: one title however it is spelled, and an event family as one title
  const ALL_TITLES = new Set(canonMap(ALL).values());
  const cn = (t: string) => { const c = canonMap(ALL).get((t || "").trim()) || (t || "").trim(); return groupRoot(c) || teamUpRoot(c, ALL_TITLES) || c; };
  const seenBefore = new Set(before.map(c => cn(c.Title)));
  // Dec 4: cover buys are their own number — a title only bought for a cover (every 2026 copy in a
  // CC box) is a "new cover buy", not a new title you collect.
  // Dec 13 (Robert): the site-wide title rule - an Annual of a title you collect, a one-shot or a special is not a
  // new title (lib/titleCount)
  const newAll = [...new Set(books.map(c => cn(c.Title)))].filter(t => !seenBefore.has(t) && isCountedTitle(ALL, t));
  // Dec 13: first appearances bought this year - most valuable first
  const firstsY = books.filter(c => firstAppOf(c)).sort((a, b) => (Number(b.Value_NM) || 0) - (Number(a.Value_NM) || 0));
  const tBooks = (t: string) => books.filter(c => c.Title === t);
  const ignored = (t: string) => tBooks(t).every(c => dec(c) === "ignore");
  const newTitles = newAll.filter(t => !ignored(t) && tBooks(t).some(c => !isCoverBuy(c) && dec(c) !== "ignore"));
  const newCoverTitles = newAll.filter(t => !ignored(t) && !newTitles.includes(t));
  const firstOf = (t: string) => books.filter(c => c.Title === t && has(c)).sort((a, b) => num(a.Issue) - num(b.Issue))[0];
  // in memoriam (Dec 3: three kinds). A run "ends" in Y when its last book is from Y, nothing of
  // that run comes later, it is not on the active pull list, and its last book is 90+ days old.
  //   finished 🎉 = you own every issue #1..last (or the pull list marks it finished)
  //   ended 🏁    = the series closed out — a newer volume of the title shows up later
  //   dropped 💀  = you stopped buying (gaps / no relaunch)
  const laterRun = new Set(ALL.filter(c => yr(c) > Y).map(runKey));
  const laterTitleVol = new Map<string, number>();
  for (const c of ALL) if (yr(c) >= Y) { const v = num(vol(c)); laterTitleVol.set(c.Title, Math.max(laterTitleVol.get(c.Title) || 0, v)); }
  const finishedKeys = new Set(STATIC_FINISHED.map(x => titleKey(x.title)));
  const activePull = new Set([...STATIC_SERIES.map(x => titleKey(x.title)), ...loadPullTitles().map(titleKey)]);
  const cutoff = Date.now() - 90 * 864e5;
  const pubTime = (c: Comic) => { const m = String(c.Pub_Date || "").match(/^(\d{4})-(\d{2})/); return m ? Date.UTC(+m[1], Math.max(0, +m[2] - 1), 1) : Date.UTC(yr(c), 11, 31); };
  const ended = [...new Set(books.map(runKey))]
    .filter(k => !laterRun.has(k))
    .map(k => {
      const issues = ALL.filter(c => runKey(c) === k).sort((a, b) => num(b.Issue) - num(a.Issue));
      const nums = new Set(issues.map(c => num(c.Issue)).filter(n => n > 0 && n === Math.floor(n)));
      const max = Math.max(0, ...nums);
      const top = issues[0];
      const last = issues.find(has);                         // newest issue that has a cover
      const complete = max > 0 && nums.has(1) && nums.size >= max;
      const relaunched = (laterTitleVol.get(top.Title) || 0) > num(vol(top));
      const kind: "finished" | "ended" | "dropped" = finishedKeys.has(titleKey(top.Title)) || complete ? "finished" : relaunched ? "ended" : "dropped";
      return { last, n: issues.length, kind, lastNo: top.Issue, recent: pubTime(top) > cutoff, active: activePull.has(titleKey(top.Title)) };
    })
    .filter((x): x is typeof x & { last: Comic } => !!x.last && x.n >= 3 && !x.recent && !(x.active && x.kind !== "finished"));
  // Dec 11: a book's month only counts in Y when its publication date is IN Y (Ultimate Black Panther #10-12 say
  // Year 2024 but are dated Jan-Mar 2025 - they sat in Jan-Mar 2024, before #1)
  const mY = (c: Comic) => (String(c.Pub_Date || "").slice(0, 4) === String(Y) ? month(c) : 0);
  const months = countBy(books, c => (mY(c) ? MONTHS[mY(c) - 1] : null));
  // month by month from one title: titles with the most distinct months
  // Dec 3: only titles where EVERY dated book of the run that year has a cover on file
  const titleMonths = new Map<string, Map<number, Comic>>();
  const missingCover = new Set<string>();
  // Dec 11 (Robert: "don't select a year of issues if there are missing covers"): ANY copy of the run without a
  // cover rules the title out (books with no month on file included), and the months must be unbroken from the
  // first issue to the last - the calendar then shows only those months, never a "—" hole.
  for (const c of books) {
    if (!has(c)) { missingCover.add(runKey(c)); continue; }
    const m = mY(c); if (!m) continue;
    const mm = titleMonths.get(runKey(c)) ?? titleMonths.set(runKey(c), new Map()).get(runKey(c))!; if (!mm.has(m)) mm.set(m, c);
  }
  const unbroken = (m: Map<number, Comic>) => {
    const ks = [...m.keys()].sort((a, b) => a - b);
    if (Math.max(...ks) - Math.min(...ks) + 1 !== ks.length) return false;          // no empty month
    const is = ks.map(k => num(m.get(k)!.Issue));                                     // and no skipped issue (#23 -> #25)
    return is.every((n, i) => Number.isFinite(n) && (i === 0 || n === is[i - 1] + 1));
  };
  const monthTitles = [...titleMonths.entries()].filter(([k, m]) => m.size >= 5 && !missingCover.has(k) && unbroken(m))
    .sort((a, b) => b[1].size - a[1].size).slice(0, 12);
  // creators + characters
  const writers = countBy(books, c => people(c.Writer));
  const artists = countBy(books, c => people(c.Artist));
  const coverArtists = countBy(books, c => people((c as { Cover_Artist?: string }).Cover_Artist));
  const chars = countBy(books, c => CHARACTERS.filter(ch => c.Title.toLowerCase().includes(ch.toLowerCase())));
  // money
  const newV = fresh.reduce((s, c) => s + coverPrice(c), 0);
  const coverV = cover.reduce((s, c) => s + (paid(c) || coverPrice(c)), 0);
  const oldV = oldBought.reduce((s, c) => s + (paid(c) || Math.min(nm(c) || 10, 60)), 0);
  // slabs + signed
  const signed = books.filter(c => yes(c.Signed));
  const signedDated = ALL.filter(c => yes(c.Signed) && new RegExp(`\\b${Y}\\b`).test(`${c.Date_Added} ${(c as { Signed_By?: string }).Signed_By} ${c.Box}`));
  const slabsAll = ALL.filter(isSlab);
  const slabs = (Y === 2026 ? slabsAll : slabsAll.filter(c => yr(c) === Y)).filter(has);
  const worth = (c: Comic) => Math.max(nm(c), num((c as { eBay_Median?: number }).eBay_Median), num((c as { eBay_Avg?: number }).eBay_Avg));
  const jumps = slabs.map(c => ({ c, buy: paid(c) || coverPrice(c), worth: worth(c) })).filter(x => x.worth > x.buy).sort((a, b) => (b.worth - b.buy) - (a.worth - a.buy));
  const sumNM = (arr: Comic[]) => arr.reduce((s, c) => s + nm(c), 0);
  const top = [...books].sort((a, b) => worth(b) - worth(a));
  const shown = { cover: cover.filter(has), oldBought: oldBought.filter(has), signed: [...new Set([...signed, ...signedDated])].filter(has), top: top.filter(has) };
  const facts = YEAR_FACTS[Y];
  const owned = (s: { title: string; issue: string }) => ALL.find(c => titleKey(c.Title) === titleKey(s.title) && String(c.Issue).replace(/^#/, "") === s.issue && Math.abs(yr(c) - Y) <= 1);
  const events = countBy(books, c => String((c as { Crossover_Event?: string }).Crossover_Event || "").trim() || null);

  // 20 rotating trends (picked from ~30 candidates; zero-value ones dropped)
  const pctOf = (n: number) => books.length ? Math.round((n / books.length) * 100) : 0;
  const pubs = countBy(books, pub);
  const [topRun] = runsTop; const [topW] = topN(writers, 1); const [topA] = topN(artists, 1); const [topCA] = topN(coverArtists, 1);
  const [busy] = topN(months, 1); const [topChar] = topN(chars, 1); const [topEv] = topN(events, 1);
  const hottest = [...books].sort((a, b) => num((b as { eBay_Avg?: number }).eBay_Avg) - num((a as { eBay_Avg?: number }).eBay_Avg))[0];
  const boxes = countBy(books, c => String(c.Box || "") || null); const [topBox] = topN(boxes, 1);
  const cand: (Trend | null)[] = [
    { emoji: "📚", big: books.length.toLocaleString(), label: `books from ${Y} in your boxes` },
    pubs.get("DC") || pubs.get("Marvel") ? { emoji: "⚔️", big: `${pctOf(pubs.get("Marvel") || 0)}% / ${pctOf(pubs.get("DC") || 0)}%`, label: "Marvel vs DC — the split" } : null,
    busy ? { emoji: "🔥", big: busy[0], label: `your busiest month — ${busy[1]} books` } : null,
    { emoji: "1️⃣", big: String(books.filter(c => num(c.Issue) === 1).length), label: "brand-new #1 issues" },
    { emoji: "🔑", big: String(books.filter(c => yes(c.Key)).length), label: "key issues landed" },
    signed.length ? { emoji: "✍️", big: String(signed.length), label: "signed books" } : null,
    // Dec 11 (Robert): "190 different titles" read as titles bought - it counted every title with ONE book (one-shots,
    // cover copies). Runs followed = a title + volume with 3+ non-cover-box issues that year.
    { emoji: "🗂️", big: String([...runs.values()].filter(n => n >= 3).length), label: "runs followed (3+ issues)" },
    topRun ? { emoji: "🏃", big: String(topRun[1]), label: `issues of ${topRun[0]} — your deepest run` } : null,
    topCA ? { emoji: "🎨", big: topCA[0], label: `drew the most covers (${topCA[1]})` } : null,
    topW ? { emoji: "🖋️", big: topW[0], label: `wrote the most (${topW[1]} books)` } : null,
    topA ? { emoji: "✏️", big: topA[0], label: `drew the most interiors (${topA[1]})` } : null,
    top[0] && worth(top[0]) ? { emoji: "👑", big: `#${top[0].Issue}`, label: `${top[0].Title} — the crown jewel of the year` } : null,
    pubs.get("Indie") ? { emoji: "🌱", big: `${pctOf(pubs.get("Indie") || 0)}%`, label: "indie & licensed (not Marvel/DC)" } : null,
    topEv ? { emoji: "💥", big: topEv[0], label: `the event you bought most (${topEv[1]} books)` } : null,
    { emoji: "🎁", big: String(books.filter(c => /annual|special|one-shot/i.test(`${c.Title} ${c.Issue}`)).length), label: "annuals, specials & one-shots" },
    cover.length ? { emoji: "🖼️", big: String(cover.length), label: "cover buys — bought for the art" } : null,
    { emoji: "🧭", big: `${pctOf(books.filter(c => arcOf(c)).length)}%`, label: "of the year's books sit inside a named story arc" },
    { emoji: "🐣", big: String(books.filter(c => String(c.First_App || "").trim()).length), label: "first appearances" },
    { emoji: "🌌", big: String(books.filter(c => /^(absolute|ultimate)\b/i.test(c.Title)).length), label: "Absolute & Ultimate line books" },
    newTitles.length ? { emoji: "🆕", big: String(newTitles.length), label: "titles you'd never collected before" } : null,
    newCoverTitles.length ? { emoji: "🖼️", big: String(newCoverTitles.length), label: "new titles bought just for the cover" } : null,
    ended.length ? { emoji: "🕯️", big: String(ended.length), label: "runs wrapped up, ended or dropped" } : null,
    topChar ? { emoji: "🦸", big: topChar[0], label: `your character of the year (${topChar[1]} books)` } : null,
    topBox ? { emoji: "📦", big: /^\d+$/.test(topBox[0]) ? `Box ${topBox[0]}` : topBox[0], label: `holds the most ${Y} books (${topBox[1]})` } : null,
    hottest && num((hottest as { eBay_Avg?: number }).eBay_Avg) ? { emoji: "📈", big: `#${hottest.Issue}`, label: `${hottest.Title} — the hottest book on eBay` } : null,
    { emoji: "🧱", big: (books.length / 240).toFixed(1), label: "long boxes' worth of comics" },
    books.length ? { emoji: "🔢", big: `#${Math.round(books.reduce((s, c) => s + num(c.Issue), 0) / books.length)}`, label: "your average issue number" } : null,
    anniversaries[0] ? { emoji: "🎂", big: String(anniversaries[0].books.length), label: `books in your boxes turned ${anniversaries[0].a} this year` } : null,
    pullBooks.length ? { emoji: "📋", big: String(pullBooks.length), label: "pull-list books" } : null,
  ];
  const trends = shuffle(cand.filter((t): t is Trend => !!t && t.big !== "0")).slice(0, 20);

  return {
    Y, books, before, through, cover, fresh, pullBooks, oldBought, anniversaries, runsTop, newTitles, newCoverTitles, firstOf, ended, months, firstsY,
    monthTitles, writers, artists, coverArtists, chars, newV, coverV, oldV, signed, signedDated, slabs, jumps, sumNM, top,
    facts, owned, events, trends, worth, shown, has,
  };
}

// ── page ──────────────────────────────────────────────────────────────────────
export default function Wrapped({ initYear, onYear }: { initYear?: number; onYear?: (y: number) => void }) {
  const [Y, setY] = useState(() => (initYear && WRAPPED_YEARS.includes(initYear) ? initYear : WRAPPED_YEARS[WRAPPED_YEARS.length - 1]));
  const [seed, setSeed] = useState(0);                      // shuffle button → fresh picks
  const [ready, setReady] = useState(false);
  useEffect(() => { coversReady().then(() => setReady(true)).catch(() => setReady(true)); }, []);
  useEffect(() => { if (initYear && WRAPPED_YEARS.includes(initYear)) setY(initYear); }, [initYear]);
  useEffect(() => { window.scrollTo(0, 0); }, [Y]);
  // Dec 3: a book without a cover never shows on this page (has = a real cover is on file)
  const d = useMemo(() => buildYear(Y, c => ready && !!coverUrlSync(c)), [Y, seed, ready]);   // eslint-disable-line react-hooks/exhaustive-deps
  const choose = (y: number) => { setY(y); onYear?.(y); window.scrollTo({ top: 0, behavior: "smooth" }); };

  // rotating picks (all reshuffle with Y / seed)
  const heroBooks = useMemo(() => shuffle(d.books.filter(d.has)).slice(0, 18), [d]);
  const [mt, setMt] = useState(() => Math.floor(Math.random() * 12));
  const [deadMonthTitles, setDeadMonthTitles] = useState<Set<string>>(() => new Set());
  const liveMonthTitles = d.monthTitles.filter(([k]) => !deadMonthTitles.has(k));
  const monthTitle = liveMonthTitles.length ? liveMonthTitles[mt % liveMonthTitles.length] : null;
  const killMonthTitle = (k: string) => setDeadMonthTitles(s => (s.has(k) ? s : new Set(s).add(k)));
  const top5 = d.shown.top.filter(c => d.worth(c) > 0).slice(0, 10);
  const showTop = useMemo(() => shuffle(top5).slice(0, 6).sort((a, b) => d.worth(b) - d.worth(a)), [top5, d]);   // eslint-disable-line react-hooks/exhaustive-deps
  const yearsIn = Y - FIRST_YEAR + 1;
  const growN = [d.before.length, d.through.length];
  const growV = [d.sumNM(d.before), d.sumNM(d.through)];
  const pullTop = topN(countBy(d.pullBooks, c => c.Title), 5);
  const newShow = useMemo(() => shuffle(d.newTitles).slice(0, 14).map(d.firstOf).filter(Boolean) as Comic[], [d]);
  const finished = useMemo(() => shuffle(d.ended.filter(x => x.kind === "finished")).slice(0, 10), [d]);
  const endedRuns = useMemo(() => shuffle(d.ended.filter(x => x.kind === "ended")).slice(0, 10), [d]);
  const dropped = useMemo(() => shuffle(d.ended.filter(x => x.kind === "dropped")).slice(0, 10), [d]);
  const coverShow = useMemo(() => shuffle(d.shown.cover).slice(0, 30), [d]);
  const keyPool = useMemo(() => {
    const yearKeys = d.books.filter(c => yes(c.Key) && d.has(c));
    return yearKeys.length ? yearKeys : ALL.filter(c => yes(c.Key) && d.has(c));
  }, [d]);
  const [hk, setHk] = useState(() => Math.floor(Math.random() * 1e6));
  const heroKey = keyPool.length ? keyPool[hk % keyPool.length] : null;
  const anniv = useMemo(() => d.anniversaries.map(a => ({ ...a, books: shuffle(a.books).slice(0, 8) })), [d]);
  const charTop = topN(d.chars, 8);
  const share = async () => {
    const url = `${location.origin}${location.pathname}#wrapped/${Y}`;
    try { if (navigator.share) { await navigator.share({ title: `Comics Wrapped ${Y}`, url }); return; } await navigator.clipboard.writeText(url); alert("Link copied — share away!"); }
    catch { /* cancelled */ }
  };

  return (
    <div className="wr" key={`${Y}-${seed}`}>
      <style>{CSS}</style>
      {/* year rail */}
      <nav className="wr-years" aria-label="Pick a year">
        {WRAPPED_YEARS.map(y => <button key={y} className={y === Y ? "on" : ""} onClick={() => choose(y)}>{y}</button>)}
        <button className="wr-shuffle" onClick={() => setSeed(s => s + 1)} title="New picks">🔀 Shuffle</button>
      </nav>

      {/* HERO */}
      <header className="wr-hero">
        <div className="wr-hero-bg" aria-hidden>
          {heroBooks.map((c, i) => <div key={i} className="wr-hero-tile wr-hide-on-fail" style={{ animationDelay: `${(i % 6) * 0.4}s` }}><Cover c={c} w={110} /></div>)}
        </div>
        <div className="wr-hero-in">
          <div className="wr-eyebrow">Comics Wrapped</div>
          <h1 className="wr-h1"><span>{Y}</span></h1>
          <p className="wr-blurb">
            This is your <b>{ordinal(yearsIn)} year</b> collecting. The collection grew from{" "}
            <b>{growN[0].toLocaleString()}</b> to <b><CountUp to={growN[1]} /></b> books this year.
          </p>
          <p className="wr-fine">Counted by publication year (your boxes rarely record a purchase date).</p>
          <div className="wr-hero-stats">
            <div><b><CountUp to={d.books.length} /></b><span>books from {Y}</span></div>
            <div><b><CountUp to={d.newTitles.length} /></b><span>new titles</span></div>
            <div><b><CountUp to={d.newCoverTitles.length} /></b><span>new cover buys</span></div>
            <div><b><CountUp to={d.books.filter(c => yes(c.Key)).length} /></b><span>key issues</span></div>
          </div>
        </div>
      </header>

      {/* HERO ISSUE — a random key from the year, new pick on every load / tap */}
      {heroKey && (
        <Section id="herokey" kicker="Hero issue" title={<>Today's <em>hero issue</em></>} tone="ink2">
          <div className="wr-hk wr-hide-on-fail" key={`${heroKey.Title}-${heroKey.Issue}-${hk}`}>
            <div className="wr-hk-cv"><Cover c={heroKey} w={260} /></div>
            <div className="wr-hk-tx">
              <div className="wr-hk-badge">🔑 Key issue{yr(heroKey) === Y ? ` · ${Y}` : ` · from your boxes (${heroKey.Year})`}</div>
              <div className="wr-hk-t">{heroKey.Title} <span>#{heroKey.Issue}</span></div>
              <p className="wr-hk-why">{String(heroKey.First_App || "").trim() ? `First appearance of ${String(heroKey.First_App).trim()}` : String(heroKey.Key_Reason || "").trim() || "Flagged as a key in your sheet."}</p>
              <div className="wr-hk-meta">
                {heroKey.Writer ? <span>✍️ {heroKey.Writer}</span> : null}
                {(heroKey as { Cover_Artist?: string }).Cover_Artist ? <span>🎨 {(heroKey as { Cover_Artist?: string }).Cover_Artist}</span> : null}
              </div>
              <button className="wr-btn" onClick={() => setHk(x => x + 1 + Math.floor(Math.random() * Math.max(1, keyPool.length - 1)))}>⚡ Another hero issue</button>
            </div>
          </div>
        </Section>
      )}

      {/* 20 TRENDS */}
      <Section id="trends" kicker="20 trends" title={<>Your {Y}, <em>by the numbers</em></>} tone="volt">
        <TrendRail trends={d.trends} />
      </Section>

      {/* TOP COMICS */}
      <Section id="top" kicker="Your top comics" title={<>The <em>heavy hitters</em></>}>
        {showTop.length ? (
          <div className="wr-podium">
            {showTop.map((c, i) => (
              <figure key={i} className={`wr-pod wr-hide-on-fail${i === 0 ? " gold" : ""}`}>
                <div className="wr-rank" />
                <Cover c={c} w={i === 0 ? 220 : 150} />
                <figcaption><b>{c.Title} #{c.Issue}</b><span>{yes(c.Key) ? "🔑 key issue" : c.Publisher}</span></figcaption>
              </figure>
            ))}
          </div>
        ) : <p className="wr-empty">No priced books from {Y} yet.</p>}
      </Section>

      {/* RUNS */}
      <Section id="runs" kicker="Runs" title={<>Titles you <em>couldn't put down</em></>} tone="ink2">
        <Bars rows={d.runsTop} />
      </Section>

      {/* MONTH BY MONTH */}
      {monthTitle && (
        <Section id="months" kicker="Month by month" title={<>{monthTitle[0].split("|||")[0]}, <em>all year</em></>} tone="volt">
          <div className="wr-cal" key={monthTitle[0]}>
            {MONTHS.map((m, i) => ({ m, i })).filter(({ i }) => monthTitle[1].has(i + 1)).map(({ m, i }) => { const c = monthTitle[1].get(i + 1); return (
              <div key={m} className={`wr-cal-m${c ? "" : " empty"}`}>
                <div className="wr-cal-l">{m}</div>
                {c ? <><Cover c={c} w={100} onFail={() => killMonthTitle(monthTitle[0])} /><span>#{c.Issue}</span></> : <div className="wr-cal-x">—</div>}
              </div>); })}
          </div>
          <button className="wr-btn" onClick={() => setMt(x => x + 1)}>🎲 Another title</button>
        </Section>
      )}

      {/* PULL LIST */}
      <Section id="pull" kicker="Pull list highlights" title={Y >= PULL_ERA ? <>Every Wednesday, <em>locked in</em></> : <>Before the pull list: <em>your new-release faves</em></>}>
        {Y >= PULL_ERA ? (
          <>
            <div className="wr-big3">
              <div><b><CountUp to={d.pullBooks.length} /></b><span>pull-list books</span></div>
              <div><b><CountUp to={new Set(d.pullBooks.map(c => c.Title)).size} /></b><span>titles on the pull</span></div>
              <div><b><CountUp to={d.pullBooks.filter(c => num(c.Issue) === 1).length} /></b><span>#1 issues on the pull</span></div>
            </div>
            <Bars rows={pullTop} />
            <a className="wr-link" href="#wrapped-pull">See the full pull list →</a>
          </>
        ) : <Bars rows={topN(countBy(d.fresh, c => c.Title), 5)} />}
      </Section>

      {/* COVER BUYS */}
      <Section id="covers" kicker="Cover buys" title={<>Bought <em>for the art</em></>} tone="ink2">
        <Marquee books={coverShow} />
        <p className="wr-sub">{d.cover.length} cover buys from {Y} — the CC boxes plus the books you marked as bought for the cover{d.shown.cover.length < d.cover.length ? ` (showing the ${d.shown.cover.length} with covers on file)` : ""}.</p>
      </Section>

      {/* MONEY */}
      <Section id="money" kicker="How you bought" title={<>New · Old · <em>Covers</em></>}>
        <Donut parts={[
          { label: "New releases", v: d.fresh.length, color: "#d4ff3a" },
          { label: "Back issues (old)", v: d.oldBought.length, color: "#ff5a36" },
          { label: "Cover buys", v: d.cover.length, color: "#7c5cff" },
        ]} />
        <p className="wr-fine">Book counts. {d.oldBought.length ? "" : `No dated back-issue purchases on file for ${Y}.`}</p>
      </Section>

      {/* NEW TITLES */}
      <Section id="newtitles" kicker="Fresh ink" title={<>New titles <em>added in {Y}</em></>} tone="volt">
        <Shelf books={newShow} label={c => c.Publisher} />
        {d.newTitles.length > newShow.length && <p className="wr-sub">+ {d.newTitles.length - newShow.length} more — shuffle to see others.</p>}
        {d.newCoverTitles.length > 0 && <p className="wr-sub">🖼️ Plus {d.newCoverTitles.length} new title{d.newCoverTitles.length === 1 ? "" : "s"} bought just for the cover: {d.newCoverTitles.join(" · ")}.</p>}
      </Section>

      {/* FIRST APPEARANCES (Dec 13) */}
      {d.firstsY.length > 0 && (
        <Section id="firsts" kicker="First appearances" title={<>Debuts <em>you picked up in {Y}</em></>} tone="ink2">
          <Shelf books={d.firstsY.slice(0, 14)} label={c => firstAppOf(c).replace(/^(1st|first)(\s+full)?\s+(appearance\s+(of\s+)?)?/i, "1st ").slice(0, 60)} />
          <p className="wr-sub">⚡ {d.firstsY.length} first appearance{d.firstsY.length === 1 ? "" : "s"} in {Y}.</p>
        </Section>
      )}

      {/* IN MEMORIAM */}
      <Section id="memoriam" kicker="In memoriam" title={<>Runs that <em>ended</em> this year</>} tone="ink2">
        <div className="wr-three">
          <div>
            <h3 className="wr-h3">🎉 Finished — hooray!</h3>
            <Shelf books={finished.map(x => x.last)} label={c => `${d.ended.find(x => x.last === c)?.n ?? ""} issues · every one`} />
          </div>
          <div>
            <h3 className="wr-h3">🏁 Ended — the series closed out</h3>
            <Shelf books={endedRuns.map(x => x.last)} label={c => `last: #${d.ended.find(x => x.last === c)?.lastNo ?? c.Issue} · relaunched later`} />
          </div>
          <div>
            <h3 className="wr-h3">💀 Dropped — blah</h3>
            <Shelf books={dropped.map(x => x.last)} label={c => `you stopped at #${d.ended.find(x => x.last === c)?.lastNo ?? c.Issue}`} />
          </div>
        </div>
        <p className="wr-fine">Finished = you own every issue from #1 to the last (or the pull list marks it finished). Ended = a newer volume of the title shows up later, so that series closed out. Dropped = you stopped buying with gaps or no relaunch. Runs still on your pull list, or with a book from the last 90 days, aren't listed.</p>
      </Section>

      {/* OLD SCHOOL */}
      <Section id="oldschool" kicker="Old school" title={<>Back issues & <em>birthdays</em></>}>
        {d.shown.oldBought.length > 0 && (<><h3 className="wr-h3">🛍️ Back issues you bought in {Y}</h3><Shelf books={shuffle(d.shown.oldBought).slice(0, 12)} label={c => `${c.Year}${c.Date_Added ? " · " + String(c.Date_Added).replace(/\s*\(.*$/, "") : ""}`} /></>)}
        {anniv.map(a => (<div key={a.a}><h3 className="wr-h3">🎂 Turned {a.a} in {Y} — from {Y - a.a}</h3><Marquee books={a.books} reverse={a.a % 2 === 0} /></div>))}
        {!d.shown.oldBought.length && !anniv.length && <p className="wr-empty">No back issues dated to {Y}.</p>}
      </Section>

      {/* CREATORS + CHARACTERS */}
      <Section id="creators" kicker="Favorite creators" title={<>The people <em>behind the pages</em></>} tone="volt">
        <div className="wr-three">
          {[["🖋️ Writers", d.writers], ["✏️ Artists", d.artists], ["🎨 Cover artists", d.coverArtists]].map(([h, m]) => (
            <div key={h as string}><h3 className="wr-h3">{h as string}</h3><Bars rows={topN(m as Map<string, number>, 5)} /></div>
          ))}
        </div>
      </Section>
      <Section id="chars" kicker="Character highlights" title={<>Your <em>starting lineup</em></>} tone="ink2">
        <div className="wr-lineup">
          {charTop.map(([ch, n], i) => { const c = pick(d.books.filter(b => d.has(b) && b.Title.toLowerCase().includes(ch.toLowerCase()))); return (
            <div key={ch} className="wr-player wr-hide-on-fail" style={{ animationDelay: `${i * 80}ms` }}>
              {c ? <Cover c={c} w={120} /> : null}<div className="wr-player-n">{n}</div><div className="wr-player-k">{ch}</div>
            </div>); })}
        </div>
      </Section>

      {/* CHARTS */}
      <Section id="charts" kicker="The charts" title={<>Top sellers <em>of {Y}</em></>}>
        {d.facts.sellers.length ? (
          <ol className="wr-charts">
            {d.facts.sellers.map((s, i) => { const o = d.owned(s); return (
              <li key={i} className={o ? "own" : ""}>
                <span className="wr-chart-n">{i + 1}</span>
                <span className="wr-chart-t">{s.title} #{s.issue}{s.note ? <em> · {s.note}</em> : null}</span>
                <span className="wr-chart-o">{o ? "✅ you own it" : "—"}</span>
              </li>); })}
          </ol>
        ) : <p className="wr-empty">{Y}'s full-year sales chart: [NEEDS SOURCE] — not published yet.</p>}
        {d.facts.sellersSource && <p className="wr-fine">Source: {d.facts.sellersSource}. The full top 10 is paywalled — only the verified top spots are shown.</p>}
      </Section>

      {/* CONVENTIONS */}
      <Section id="cons" kicker="Conventions" title={<>On the <em>show floor</em></>} tone="ink2">
        {d.facts.cons.length ? (
          <div className="wr-cons">
            {d.facts.cons.map(c => (
              <div key={c.name} className="wr-con">
                <div className="wr-con-n">{c.name}</div><div className="wr-con-w">{c.when}</div>
<p>{c.basis}</p>
              </div>
            ))}
          </div>
        ) : <p className="wr-empty">No convention trips on record for {Y}.</p>}
      </Section>

      {/* SLABS + SIGNED */}
      <Section id="slabs" kicker="Slabbed & signed" title={<>Graded, signed, <em>sealed</em></>}>
        {d.jumps[0] && (
          <div className="wr-jump">
            <div className="wr-jump-cv wr-hide-on-fail"><Cover c={d.jumps[0].c} w={200} /></div>
            <div>
              <div className="wr-kicker">Biggest buy-to-worth jump</div>
              <div className="wr-jump-t">{d.jumps[0].c.Title} #{d.jumps[0].c.Issue}{slabGrade(d.jumps[0].c) ? ` · CGC ${slabGrade(d.jumps[0].c)}` : ""}</div>
              <div className="wr-jump-n"><b>×{(d.jumps[0].worth / Math.max(1, d.jumps[0].buy)).toFixed(0)}</b></div>
              <p className="wr-fine">You turned a cover-price book into a slab worth {(d.jumps[0].worth / Math.max(1, d.jumps[0].buy)).toFixed(0)} times what it cost.</p>
            </div>
          </div>
        )}
        <h3 className="wr-h3">🏷️ Slabs {Y === 2026 ? "in the collection" : `of ${Y} books`}</h3>
        <Shelf books={d.slabs.slice(0, 14)} label={c => slabGrade(c) ? `CGC ${slabGrade(c)}` : "slab"} />
        <h3 className="wr-h3">✍️ Signed</h3>
        <Shelf books={d.shown.signed.slice(0, 14)} label={c => String((c as { Signed_By?: string }).Signed_By || "signed")} />
      </Section>

      {/* NEWS + SCREEN */}
      <Section id="world" kicker="The year in comics" title={<>Headlines & <em>the big screen</em></>} tone="volt">
        {d.facts.news.length ? (
          <ul className="wr-news">{d.facts.news.map((n, i) => <li key={i} style={{ animationDelay: `${i * 90}ms` }}>{n.text} <ConfTag c={n.conf} /></li>)}</ul>
        ) : (
          <ul className="wr-news">
            {topN(d.events, 4).map(([ev, n]) => <li key={ev}>{ev} — {n} of your books <ConfTag c="Certain" /></li>)}
            <li className="dim">Industry headlines for {Y}: [NEEDS SOURCE]</li>
          </ul>
        )}
        <div className="wr-screens">
          {d.facts.screen.map(s => (
            <div key={s.title} className="wr-poster" style={{ ["--h" as string]: s.hue }}>
              <div className="wr-poster-k">{s.kind} · {s.when}</div>
              <div className="wr-poster-t">{s.title}</div>
              <div className="wr-poster-g">{s.tag}</div>
              <ConfTag c={s.conf} />
            </div>
          ))}
        </div>
      </Section>

      <footer className="wr-foot">
        <button className="wr-btn big" onClick={share}>📣 Share my {Y} Wrapped</button>
        <div className="wr-foot-links">
          <a href="#wrapped-pull">Pull List</a><a href="#wrapped-timeline">Timeline</a>
          {WRAPPED_YEARS.filter(y => y !== Y).map(y => <a key={y} href={`#wrapped/${y}`} onClick={() => choose(y)}>{y}</a>)}
        </div>
      </footer>
    </div>
  );
}

const CSS = `
.wr{--ink:#0b0b0c;--ink2:#141416;--volt:#d4ff3a;--paper:#f6f5f1;--mut:#9a9aa2;background:var(--ink);color:var(--paper);font-family:'Inter',system-ui,-apple-system,sans-serif;overflow-x:hidden;min-height:100vh}
.wr *{box-sizing:border-box}
.wr [hidden]{display:none!important}
.wr em{font-style:normal;color:var(--volt)}
.wr-years{position:sticky;top:0;z-index:20;display:flex;gap:6px;overflow-x:auto;padding:10px 16px;background:rgba(11,11,12,.86);backdrop-filter:blur(10px);scrollbar-width:none}
.wr-years button{flex:0 0 auto;border:1px solid rgba(255,255,255,.18);background:transparent;color:var(--paper);border-radius:999px;padding:6px 14px;font:800 .85rem/1 'Anton',Impact,sans-serif;letter-spacing:.06em;cursor:pointer;transition:transform .15s,background .2s}
.wr-years button.on{background:var(--volt);color:#000;border-color:var(--volt);transform:scale(1.06)}
.wr-years .wr-shuffle{margin-left:auto;font-family:inherit;font-weight:700}
@media (max-width:560px){.wr-years{flex-wrap:wrap;overflow:visible;gap:6px 5px;padding:8px 12px}.wr-years button{padding:6px 10px;font-size:.8rem}.wr-years .wr-shuffle{margin-left:0}}
.wr-hk{display:grid;grid-template-columns:minmax(0,300px) minmax(0,1fr);gap:28px;align-items:center;max-width:1000px}
.wr-hk-cv{position:relative;animation:wrRise .7s both}
.wr-hk-cv::after{content:"";position:absolute;inset:-14px;z-index:-1;border-radius:22px;background:radial-gradient(60% 60% at 50% 45%,rgba(212,255,58,.45),transparent 70%);filter:blur(18px);animation:wrPulse 3s ease-in-out infinite alternate}
.wr-hk-badge{display:inline-block;font:800 .72rem/1 'Inter',sans-serif;letter-spacing:.14em;text-transform:uppercase;background:var(--volt);color:#000;padding:7px 10px;border-radius:999px}
.wr-hk-t{font:400 clamp(2rem,7vw,4.2rem)/.95 'Anton',Impact,sans-serif;text-transform:uppercase;margin:12px 0 8px;overflow-wrap:anywhere}
.wr-hk-t span{color:var(--volt)}
.wr-hk-why{font-size:clamp(1rem,2.6vw,1.25rem);line-height:1.4;max-width:620px}
.wr-hk-meta{display:flex;flex-wrap:wrap;gap:8px 16px;margin-top:12px;color:var(--mut);font-size:.88rem}
@keyframes wrPulse{from{opacity:.55;transform:scale(.97)}to{opacity:1;transform:scale(1.03)}}
@media (max-width:560px){.wr-hk{grid-template-columns:1fr;gap:18px}.wr-hk-cv{max-width:240px;margin:0 auto}}
.wr-hero{position:relative;min-height:88vh;display:flex;align-items:flex-end;padding:0 16px 48px;overflow:hidden}
.wr-hero-bg{position:absolute;inset:-6%;display:grid;grid-template-columns:repeat(6,1fr);gap:10px;transform:rotate(-8deg) scale(1.15);opacity:.42;filter:saturate(1.2)}
.wr-hero-tile{animation:wrFloat 7s ease-in-out infinite alternate}
.wr-hero::after{content:"";position:absolute;inset:0;background:linear-gradient(180deg,rgba(11,11,12,.15) 0%,rgba(11,11,12,.7) 55%,var(--ink) 100%)}
.wr-hero-in{position:relative;z-index:2;max-width:980px}
.wr-eyebrow,.wr-kicker{font:800 .78rem/1 'Inter',sans-serif;letter-spacing:.22em;text-transform:uppercase;color:var(--volt);margin-bottom:10px}
.wr-h1{margin:0;font:400 clamp(5rem,26vw,17rem)/.82 'Anton',Impact,'Arial Narrow',sans-serif;letter-spacing:-.01em}
.wr-h1 span{display:inline-block;background:linear-gradient(90deg,var(--volt),#fff,var(--volt));-webkit-background-clip:text;background-clip:text;color:transparent;background-size:200% 100%;animation:wrShine 4s linear infinite}
.wr-blurb{font-size:clamp(1.1rem,3.2vw,1.6rem);line-height:1.35;max-width:760px;margin:14px 0 6px}
.wr-blurb b{color:var(--volt)}
.wr-fine{color:var(--mut);font-size:.78rem;line-height:1.45;max-width:720px}
.wr-hero-stats,.wr-big3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin-top:18px;max-width:720px}
.wr-hero-stats{grid-template-columns:repeat(4,minmax(0,1fr));max-width:900px}
@media (max-width:560px){.wr-hero-stats{grid-template-columns:repeat(2,minmax(0,1fr))}}
.wr-hero-stats div,.wr-big3 div{border-top:3px solid var(--volt);padding-top:8px;min-width:0}
.wr-hero-stats b,.wr-big3 b{display:block;font:400 clamp(1.6rem,6vw,3rem)/1 'Anton',Impact,sans-serif;overflow-wrap:anywhere}
.wr-hero-stats>div>span,.wr-big3>div>span{font-size:.75rem;color:var(--mut);text-transform:uppercase;letter-spacing:.08em}
.wr-sec{padding:64px 16px;opacity:0;transform:translateY(40px);transition:opacity .8s ease,transform .8s cubic-bezier(.2,.8,.2,1)}
.wr-sec.in{opacity:1;transform:none}
.wr-ink2{background:var(--ink2)}
.wr-volt{background:linear-gradient(160deg,#101210 0%,#0b0b0c 60%)}
.wr-h2{margin:0 0 24px;font:400 clamp(2.2rem,9vw,5.2rem)/.92 'Anton',Impact,sans-serif;text-transform:uppercase;max-width:1100px;overflow-wrap:anywhere}
.wr-h3{font:800 1rem/1.2 'Inter',sans-serif;margin:26px 0 12px;text-transform:uppercase;letter-spacing:.06em}
.wr-empty{color:var(--mut)}
.wr-sub{color:var(--mut);margin-top:12px}
.wr-trend-stage{position:relative;height:clamp(220px,42vw,320px);max-width:900px}
.wr-trend{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;opacity:0;transform:translateY(30px) scale(.96);transition:opacity .6s,transform .6s}
.wr-trend.on{opacity:1;transform:none}
.wr-trend-e{font-size:2.6rem}
.wr-trend-b{font:400 clamp(2.4rem,11vw,6.5rem)/1 'Anton',Impact,sans-serif;color:var(--volt);overflow-wrap:anywhere}
.wr-trend-l{font-size:clamp(1rem,3vw,1.4rem);max-width:680px}
.wr-dots{display:flex;flex-wrap:wrap;gap:6px;margin:14px 0 0}
.wr-dots span{width:14px;height:5px;border-radius:3px;background:rgba(255,255,255,.2);transition:background .3s,width .3s}
.wr-dots span.on{background:var(--volt);width:26px}
.wr-rail{display:flex;gap:12px;overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none;padding:4px 0 8px;-webkit-overflow-scrolling:touch}
.wr-rail::-webkit-scrollbar{display:none}
.wr-tcard{flex:0 0 calc((100% - 48px) / 5);min-width:200px;scroll-snap-align:start;border-radius:20px;padding:18px 16px;min-height:210px;display:flex;flex-direction:column;gap:6px;
  background:linear-gradient(160deg,#1b1d14,#111112);border:1px solid rgba(212,255,58,.18);animation:wrPop .5s both}
.wr-tcard-e{font-size:1.8rem}
.wr-tcard-b{font:400 clamp(1.8rem,4.4vw,3rem)/1 'Anton',Impact,sans-serif;color:var(--volt);overflow-wrap:anywhere}
.wr-tcard-l{font-size:.9rem;color:#d7d7dc;line-height:1.3}
@media (max-width:560px){.wr-tcard{flex-basis:72%;min-width:0}}
.wr-trend-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,210px),1fr));gap:10px}
.wr-chip{border:1px solid rgba(255,255,255,.1);border-radius:14px;padding:12px;display:grid;grid-template-columns:auto 1fr;gap:2px 10px;align-items:center;animation:wrPop .5s both;min-width:0}
.wr-chip span{grid-row:span 2;font-size:1.4rem}
.wr-chip b{font:400 1.25rem/1.1 'Anton',Impact,sans-serif;overflow-wrap:anywhere}
.wr-chip em{color:var(--mut);font-size:.78rem}
.wr-podium{display:flex;gap:16px;overflow-x:auto;scroll-snap-type:x mandatory;padding-bottom:10px;align-items:flex-end}
.wr-pod{position:relative;flex:0 0 150px;margin:0;scroll-snap-align:start;animation:wrRise .7s both}
.wr-pod.gold{flex-basis:220px}
.wr-podium{counter-reset:rk}
.wr-pod:not([hidden]){counter-increment:rk}
.wr-rank::before{content:counter(rk)}
.wr-rank{position:absolute;top:-14px;left:-8px;z-index:2;font:400 3rem/1 'Anton',Impact,sans-serif;color:var(--volt);text-shadow:0 2px 12px #000}
.wr-pod figcaption,.wr-book figcaption{display:flex;flex-direction:column;gap:2px;font-size:.8rem;margin-top:6px}
.wr-pod figcaption span,.wr-book figcaption span{color:var(--mut)}
.wr-bars{display:flex;flex-direction:column;gap:9px;max-width:860px}
.wr-bar{display:grid;grid-template-columns:minmax(0,38%) 1fr auto;gap:10px;align-items:center;animation:wrSlide .6s both}
.wr-bar-k{font-weight:700;font-size:.9rem;overflow-wrap:anywhere}
.wr-bar-track{height:12px;border-radius:6px;background:rgba(255,255,255,.08);overflow:hidden}
.wr-bar-fill{display:block;height:100%;border-radius:6px;background:linear-gradient(90deg,var(--volt),#7cff6a);animation:wrGrow 1.1s cubic-bezier(.2,.8,.2,1) both}
.wr-bar-v{font:400 1.1rem/1 'Anton',Impact,sans-serif}
.wr-cal{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,96px),1fr));gap:10px;max-width:1100px}
.wr-cal-m{display:flex;flex-direction:column;gap:4px;align-items:center;animation:wrPop .5s both;font-size:.8rem}
.wr-cal-l{font:400 1rem/1 'Anton',Impact,sans-serif;color:var(--volt);letter-spacing:.06em}
.wr-cal-m.empty{opacity:.35}
.wr-cal-x{aspect-ratio:2/3;width:100%;border:1px dashed rgba(255,255,255,.25);border-radius:12px;display:grid;place-items:center}
.wr-btn{margin-top:18px;border:0;border-radius:999px;background:var(--volt);color:#000;font:800 .9rem/1 'Inter',sans-serif;padding:12px 20px;cursor:pointer;transition:transform .15s}
.wr-btn:hover{transform:translateY(-2px) scale(1.03)}
.wr-btn.big{font-size:1.05rem;padding:16px 26px}
.wr-link{display:inline-block;margin-top:16px;color:var(--volt);font-weight:800}
.wr-marq{overflow:hidden;cursor:pointer;mask-image:linear-gradient(90deg,transparent,#000 6%,#000 94%,transparent)}
.wr-marq-track{display:flex;gap:12px;width:max-content;animation:wrMarq linear infinite}
.wr-marq-track.rev{animation-direction:reverse}
.wr-marq.paused .wr-marq-track{animation-play-state:paused}
.wr-marq-item{width:120px;flex:0 0 120px}
.wr-shelf{display:flex;gap:14px;overflow-x:auto;scroll-snap-type:x proximity;padding-bottom:10px}
.wr-book{flex:0 0 130px;margin:0;scroll-snap-align:start;animation:wrRise .6s both}
.wr-donut{display:flex;flex-wrap:wrap;gap:24px;align-items:center}
.wr-donut ul{list-style:none;padding:0;margin:0;display:flex;flex-direction:column;gap:10px}
.wr-donut li{display:grid;grid-template-columns:14px auto auto auto;gap:10px;align-items:center}
.wr-donut li i{width:14px;height:14px;border-radius:4px}
.wr-donut li b{font:400 1.2rem/1 'Anton',Impact,sans-serif}
.wr-donut li em{color:var(--mut)}
.wr-donut-seg{animation:wrDash 1.4s ease both}
.wr-donut-t{fill:var(--paper);font:400 22px 'Anton',Impact,sans-serif}
.wr-donut-s{fill:var(--mut);font:600 10px 'Inter',sans-serif;text-transform:uppercase;letter-spacing:.1em}
.wr-two,.wr-three{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr));gap:24px}
.wr-lineup{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,120px),1fr));gap:14px}
.wr-player{position:relative;animation:wrRise .6s both}
.wr-player-n{position:absolute;top:6px;right:8px;font:400 2rem/1 'Anton',Impact,sans-serif;color:var(--volt);text-shadow:0 2px 8px #000}
.wr-player-k{font-weight:800;margin-top:6px;text-transform:uppercase;font-size:.85rem}
.wr-charts{list-style:none;padding:0;margin:0;display:flex;flex-direction:column;gap:8px;max-width:820px}
.wr-charts li{display:grid;grid-template-columns:48px 1fr auto;gap:12px;align-items:center;padding:12px 14px;border-radius:14px;background:rgba(255,255,255,.05);animation:wrSlide .6s both}
.wr-charts li.own{background:linear-gradient(90deg,rgba(212,255,58,.22),rgba(212,255,58,.04));box-shadow:inset 0 0 0 1px var(--volt)}
.wr-chart-n{font:400 2rem/1 'Anton',Impact,sans-serif;color:var(--volt)}
.wr-chart-t{font-weight:700;overflow-wrap:anywhere}
.wr-chart-o{font-size:.8rem;font-weight:800}
.wr-cons{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr));gap:14px}
.wr-con{border-radius:18px;padding:18px;background:linear-gradient(140deg,#1d1d22,#121214);border:1px solid rgba(255,255,255,.08)}
.wr-con-n{font:400 1.8rem/1 'Anton',Impact,sans-serif}
.wr-con-w{color:var(--mut);margin:4px 0 10px}
.wr-con-s{font:400 2.4rem/1 'Anton',Impact,sans-serif;color:var(--volt)}
.wr-con-s em{font:700 .7rem 'Inter',sans-serif;color:var(--mut);text-transform:uppercase;letter-spacing:.1em}
.wr-con p{color:var(--mut);font-size:.8rem}
.wr-jump{display:grid;grid-template-columns:minmax(0,200px) 1fr;gap:20px;align-items:center;max-width:820px;margin-bottom:10px}
.wr-jump-t{font:400 1.8rem/1.05 'Anton',Impact,sans-serif;overflow-wrap:anywhere}
.wr-jump-n{font:400 clamp(2rem,8vw,3.6rem)/1 'Anton',Impact,sans-serif;margin:8px 0}
.wr-jump-n span{color:var(--mut);text-decoration:line-through}
.wr-jump-n b{color:var(--volt);font-weight:400}
.wr-news{list-style:none;padding:0;margin:0 0 26px;display:flex;flex-direction:column;gap:10px;max-width:860px}
.wr-news li{padding:12px 14px;border-left:4px solid var(--volt);background:rgba(255,255,255,.04);animation:wrSlide .6s both}
.wr-news li.dim{opacity:.6}
.wr-conf{display:inline-block;margin-left:6px;font:800 .62rem/1 'Inter',sans-serif;text-transform:uppercase;letter-spacing:.08em;padding:3px 6px;border-radius:6px;vertical-align:middle;background:rgba(255,255,255,.12);color:var(--paper)}
.wr-conf-certain{background:rgba(212,255,58,.2);color:var(--volt)}
.wr-conf-guessing{background:rgba(255,90,54,.2);color:#ff8a6a}
.wr-screens{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:14px}
.wr-poster{position:relative;aspect-ratio:2/3;border-radius:18px;padding:18px;display:flex;flex-direction:column;justify-content:flex-end;overflow:hidden;
  background:radial-gradient(120% 80% at 80% 0%,hsl(var(--h) 90% 55% / .9),transparent 60%),linear-gradient(180deg,hsl(var(--h) 60% 18%),#060607);animation:wrRise .7s both;transition:transform .3s}
.wr-poster:hover{transform:translateY(-6px) rotate(-1deg)}
.wr-poster-k{font:800 .7rem/1 'Inter',sans-serif;letter-spacing:.16em;text-transform:uppercase;opacity:.8}
.wr-poster-t{font:400 clamp(1.8rem,7vw,2.6rem)/.95 'Anton',Impact,sans-serif;text-transform:uppercase;margin:8px 0;overflow-wrap:anywhere}
.wr-poster-g{font-size:.9rem;opacity:.85;margin-bottom:8px}
.wr-foot{padding:56px 16px 80px;text-align:center;background:var(--volt);color:#000}
.wr-foot .wr-btn{background:#000;color:var(--volt)}
.wr-foot-links{display:flex;flex-wrap:wrap;gap:14px;justify-content:center;margin-top:20px}
.wr-foot-links a{color:#000;font-weight:800}
@keyframes wrFloat{from{transform:translateY(0)}to{transform:translateY(-22px)}}
@keyframes wrShine{to{background-position:-200% 0}}
@keyframes wrPop{from{opacity:0;transform:scale(.9)}to{opacity:1;transform:none}}
@keyframes wrRise{from{opacity:0;transform:translateY(24px)}to{opacity:1;transform:none}}
@keyframes wrSlide{from{opacity:0;transform:translateX(-20px)}to{opacity:1;transform:none}}
@keyframes wrGrow{from{width:0}}
@keyframes wrDash{from{stroke-dasharray:0 999}}
@keyframes wrMarq{to{transform:translateX(-50%)}}
@media (max-width:560px){.wr-jump{grid-template-columns:1fr}.wr-hero{min-height:auto;padding-top:240px;padding-bottom:36px}.wr-hero-bg{grid-template-columns:repeat(4,1fr);inset:-20% -30% auto -30%}.wr-sec{padding:44px 16px}.wr-bar{grid-template-columns:minmax(0,42%) 1fr auto}}
@media (prefers-reduced-motion:reduce){.wr *{animation:none!important;transition:none!important}.wr-sec{opacity:1;transform:none}}
`;
