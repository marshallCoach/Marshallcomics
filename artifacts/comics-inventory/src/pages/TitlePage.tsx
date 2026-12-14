// Titles (v2, Nov 30) — the homepage's calm cards + the Showcase's sense of fun.
// No title picked: a landing page — search, the collection's runs in numbers, a rotating
// "did you know", your biggest runs as cover tiles, a 🎲 surprise button and the last one viewed.
// A title picked: a hero (its best cover, value, keys, years), true facts about the run,
// then each volume with a completeness bar, the missing issues (each a buy link on eBay),
// and every issue you own as a cover tile. The (t) pill on every cover opens this page.
import { useEffect, useMemo, useState } from "react";
import { useMixedFacts } from "@/lib/freshFacts";
import { DATA, type Comic } from "@/data/data";
import { CoverImage, coverUrlSync, coversReady } from "@/components/CoverImage";
import ComicDrawer, { type DrawerComic } from "@/components/ComicDrawer";
import { navTo } from "@/lib/nav";
import { titleBreakdown } from "@/lib/titleCount";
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
const span = (a: number, b: number) => (!b ? "" : a === b ? String(a) : `${a}–${b}`);

type TitleInfo = { title: string; n: number; publisher: string; minY: number; maxY: number; key: string; keys: number; vols: number };

const TITLES: TitleInfo[] = (() => {
  const m = new Map<string, TitleInfo & { vs: Set<string> }>();
  for (const c of comics) {
    const t = (c.Title || "").trim();
    if (!t) continue;
    const y = yearOf(c);
    const e = m.get(t) || { title: t, n: 0, publisher: c.Publisher || "", minY: 9999, maxY: 0, key: norm(t), keys: 0, vols: 0, vs: new Set<string>() };
    e.n++; if (yes(c.Key)) e.keys++; e.vs.add(String(c.Volume || "1"));
    if (y) { e.minY = Math.min(e.minY, y); e.maxY = Math.max(e.maxY, y); }
    m.set(t, e);
  }
  return [...m.values()].map(({ vs, ...e }) => ({ ...e, vols: vs.size })).sort((a, b) => a.title.localeCompare(b.title));
})();
const BY_SIZE = [...TITLES].sort((a, b) => b.n - a.n);
// Dec 14: A-Z menu ("#" = titles starting with a digit or symbol)
const letterOf = (t: string) => { const ch = t.trim().charAt(0).toUpperCase(); return /[A-Z]/.test(ch) ? ch : "#"; };
const LETTERS = ["#", ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
const BY_LETTER = (() => { const m = new Map<string, TitleInfo[]>(); for (const t of TITLES) { const l = letterOf(t.title); (m.get(l) ?? m.set(l, []).get(l)!).push(t); } return m; })();
// Dec 13 (Robert): counts use the site-wide title rule - annuals fold into their title, one-shots / specials don't count
const TB = titleBreakdown(comics);
const N_TITLES = TB.counted.length;
// Dec 13: first appearances get their own place on Titles too
const FIRSTS = comics.filter(c => firstAppOf(c));
const FIRST_TITLES = (() => { const m = new Map<string, number>(); for (const c of FIRSTS) m.set(c.Title, (m.get(c.Title) || 0) + 1);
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

function readLast(): string { try { return localStorage.getItem(LAST_KEY) || ""; } catch { return ""; } }
function saveLast(t: string) { try { localStorage.setItem(LAST_KEY, t); } catch { /* private mode: fine */ } }

function Facts({ facts }: { facts: string[] }) {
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
      <span className="tp-fact-eye">Did you know</span>
      <span className="tp-fact-t" key={i}>{facts[i % facts.length]}</span>
      <span className="tp-fact-n">{(i % facts.length) + 1}/{facts.length}</span>
    </button>
  );
}

export default function TitlePage({ initTitle }: { initTitle?: string }) {
  const [title, setTitle] = useState<string>(() => initTitle || "");
  const [q, setQ] = useState("");
  const [letter, setLetter] = useState("");
  const [drawer, setDrawer] = useState<DrawerComic | null>(null);
  const [ready, setReady] = useState(false);
  const flags = useFlags();
  // Nov 30: show the run's missing issues as placeholder tiles in their place (remembered per device)
  const [showGaps, setShowGaps] = useState<boolean>(() => { try { return localStorage.getItem("brbTitleGaps_v1") === "1"; } catch { return false; } });
  useEffect(() => { try { localStorage.setItem("brbTitleGaps_v1", showGaps ? "1" : "0"); } catch { /* ignore */ } }, [showGaps]);
  useEffect(() => { coversReady().then(() => setReady(true)); }, []);

  // A (t) click (or any deep link) always wins over what's on screen.
  useEffect(() => { setTitle(initTitle || ""); setQ(""); }, [initTitle]);
  useEffect(() => { if (title) saveLast(title); }, [title]);

  const matches = useMemo(() => {
    const k = norm(q);
    if (!k) return [];
    const starts = TITLES.filter(t => t.key.startsWith(k));
    const has = TITLES.filter(t => !t.key.startsWith(k) && t.key.includes(k));
    return [...starts, ...has].slice(0, 40);
  }, [q]);

  const onPull = useMemo(() => new Set(loadPullTitles().map(titleKey)), []);

  const view = useMemo(() => {
    if (!title) return null;
    const rows = comics.filter(c => c.Title === title);
    const byVol = new Map<string, Comic[]>();
    for (const c of rows) {
      const v = String(c.Volume || "1").trim() || "1";
      (byVol.get(v) ?? byVol.set(v, []).get(v)!).push(c);
    }
    const vols = [...byVol.entries()].map(([vol, list]) => {
      const per = new Map<string, Comic[]>();
      for (const c of list) { const k = String(c.Issue).replace(/^#/, ""); (per.get(k) ?? per.set(k, []).get(k)!).push(c); }
      const issues = [...per.entries()].sort((a, b) => issueNum(a[0]) - issueNum(b[0]) || a[0].localeCompare(b[0]));
      const ys = list.map(yearOf).filter(Boolean);
      const nums = issues.map(([i]) => issueNum(i)).filter(n => Number.isInteger(n) && n >= 1 && n < 2000);
      const lo = nums.length ? Math.min(...nums) : 0, hi = nums.length ? Math.max(...nums) : 0;
      const gaps: number[] = [];
      if (nums.length > 1) { const have = new Set(nums); for (let n = lo; n <= hi && gaps.length <= 60; n++) if (!have.has(n)) gaps.push(n); }
      const rangeLen = nums.length > 1 ? hi - lo + 1 : nums.length;
      // Scattered, not a run: few issues over a huge span (legacy renumbering, e.g. Cap #12 + #695-704).
      const scattered = rangeLen > 50 && new Set(nums).size / rangeLen < 0.25;
      return { vol, issues, copies: list.length, years: span(Math.min(...(ys.length ? ys : [0])), Math.max(...(ys.length ? ys : [0]))),
        firstY: ys.length ? Math.min(...ys) : 0, gaps: scattered ? [] : gaps, scattered, lo, hi, pct: rangeLen ? Math.round((100 * new Set(nums).size) / rangeLen) : 100,
        value: list.reduce((a, c) => a + priceOf(c), 0) };
    }).sort((a, b) => (parseInt(a.vol) || 0) - (parseInt(b.vol) || 0) || a.firstY - b.firstY);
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
  }, [title, ready]);

  // Dec 14: every fact strip mixes in fresh comic facts (on this day, next week's solicit, history)
  const landingFacts = useMixedFacts(LANDING_FACTS);
  const viewFacts = useMixedFacts(view ? view.facts.slice(4) : NO_FACTS);

  // Picking a title goes through the site's history, so Back returns to the previous title.
  const pick = (t: string) => { setQ(""); if (t === title) return; navTo("title", { title: t }); };
  const surprise = () => { const pool = TITLES.filter(t => t.n >= 3); pick(pool[Math.floor(Math.random() * pool.length)].title); };
  const last = readLast();
  const biggest = useMemo(() => BY_SIZE.slice(0, 12).map(t => {
    const rows = comics.filter(c => c.Title === t.title);
    const c = (ready ? rows.filter(x => coverUrlSync(x)) : rows).sort((a, b) => Number(yes(b.Key)) - Number(yes(a.Key)) || priceOf(b) - priceOf(a))[0] ?? rows[0];
    return { t, c };
  }), [ready]);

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
              <span className="tp-res-t">{t.title}</span>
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
                <span className="tp-tile"><b>{TB.oneShots.length.toLocaleString()}</b> one-shots &amp; specials</span>
                <button className="tp-tile tp-tile-go" onClick={() => FIRST_TITLES[0] && pick(FIRST_TITLES[0][0])} title="First appearances in your boxes - opens the title with the most"><b>⚡ {FIRSTS.length.toLocaleString()}</b> first appearances</button>
              </div>
              <nav className="tp-az" aria-label="Titles A to Z">
                {LETTERS.map(l => {
                  const n = BY_LETTER.get(l)?.length || 0;
                  return <button key={l} className={`tp-az-l${letter === l ? " on" : ""}`} disabled={!n} onClick={() => setLetter(x => (x === l ? "" : l))}
                    title={n ? `${n} title${n === 1 ? "" : "s"} starting with ${l}` : `No titles starting with ${l}`}>{l}</button>;
                })}
              </nav>
              {letter && (
                <section className="tp-sec tp-azlist">
                  <div className="tp-sec-hd"><h3>{letter === "#" ? "0–9 and symbols" : letter} · {(BY_LETTER.get(letter) || []).length} titles</h3>
                    <button className="tp-btn tp-ghost tp-az-x" onClick={() => setLetter("")}>✕ Close</button></div>
                  <div className="tp-azgrid">
                    {(BY_LETTER.get(letter) || []).map(t => (
                      <button key={t.title} className="tp-res" onClick={() => pick(t.title)}>
                        <span className="tp-res-t">{t.title}</span>
                        <span className="tp-res-m">{t.publisher} · {span(t.minY, t.maxY)} · {t.n} book{t.n === 1 ? "" : "s"}{t.keys ? ` · ★ ${t.keys}` : ""}</span>
                      </button>
                    ))}
                  </div>
                </section>
              )}
              <Facts facts={landingFacts} />
              <div className="tp-jump">
                <button className="tp-btn tp-primary" onClick={surprise}>🎲 Surprise me</button>
                {last && <button className="tp-btn tp-ghost" onClick={() => pick(last)}>↺ Last viewed: {last}</button>}
              </div>
              <section className="tp-sec">
                <div className="tp-sec-hd"><h3>Your biggest runs</h3><span>tap one to open it</span></div>
                <div className="tp-big">
                  {biggest.map(({ t, c }, i) => (
                    <button key={t.title} className="tp-bigcard" onClick={() => pick(t.title)} style={{ animationDelay: `${i * 0.04}s` }}>
                      {c && <CoverImage comic={c} width={120} height={180} titleLink={false} style={{ borderRadius: 12, width: "100%", height: "auto", aspectRatio: "2 / 3" }} />}
                      <span className="tp-big-t"><b className="tp-rank">{i + 1}</b> {t.title}</span>
                      <span className="tp-big-s">{t.n} books · {span(t.minY, t.maxY)}{t.keys ? ` · ★ ${t.keys}` : ""}</span>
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
              <section className="tp-card tp-hero">
                <div className="tp-hero-cover" onClick={() => view.hero && setDrawer(view.hero as unknown as DrawerComic)} role="button" title="Open this book">
                  {view.hero && <CoverImage comic={view.hero} width={220} height={330} titleLink={false} style={{ borderRadius: 14, width: "100%", height: "auto", aspectRatio: "2 / 3" }} />}
                  {view.hero && <span className="tp-hero-tag">#{String(view.hero.Issue).replace(/^#/, "")}{yes(view.hero.Key) ? " · KEY" : ""}{view.hero.Key_Reason ? ` — ${view.hero.Key_Reason}` : ""}</span>}
                </div>
                <div className="tp-hero-body">
                  <div className="tp-eyebrow">{[view.publisher, view.years].filter(Boolean).join(" · ")}{onPull.has(titleKey(title)) && <span className="tp-pull">📋 On your pull</span>}</div>
                  <h1 className="tp-h1">{title}</h1>
                  <div className="tp-stats">
                    <div><b>{view.rows.length}</b><span>book{view.rows.length === 1 ? "" : "s"}</span></div>
                    <div><b>{view.vols.length}</b><span>volume{view.vols.length === 1 ? "" : "s"}</span></div>
                    <div><b>{view.keys}</b><span>keys</span></div>
                    {view.signed > 0 && <div><b>{view.signed}</b><span>signed</span></div>}
                    {view.value > 0 && <div><b>{money(view.value)}</b><span>est. value</span></div>}
                  </div>
                  <div className="tp-factchips">{view.facts.slice(0, 4).map(f => <span key={f}>{f}</span>)}</div>
                  <div className="tp-actions">
                    <button className="tp-btn tp-primary" onClick={() => navTo("coverreview", { title })}>🖼 Cover Review</button>
                    <button className="tp-btn tp-ghost" onClick={() => navTo("releasetimeline", { title })}>🗓 Timeline</button>
                    <button className="tp-btn tp-ghost" onClick={() => navTo("everything", { query: title })}>📋 Every Book</button>
                    {view.vols.some(v => v.gaps.length > 0) && (
                      <button className={`tp-btn ${showGaps ? "tp-primary" : "tp-ghost"}`} onClick={() => setShowGaps(g => !g)} aria-pressed={showGaps}
                        title="Show each missing issue as a placeholder in its place in the run">{showGaps ? "◻︎ Hide gaps" : "▦ Show gaps"}</button>
                    )}
                  </div>
                  <div className="tp-boxes">
                    {view.boxes.map(([b, n]) => (
                      <button key={b} className="tp-chip" onClick={() => navTo("boxvisual", { box: b })} title={`Open ${boxName(b)}`}>📦 {boxName(b)} · {n}</button>
                    ))}
                  </div>
                </div>
              </section>

              {viewFacts.length > 0 && <Facts facts={viewFacts} />}

              {view.related.length > 0 && (
                <section className="tp-sec tp-related">
                  <div className="tp-sec-hd"><h3>More {title} titles · {view.related.length}</h3><span>{view.relatedBooks.toLocaleString()} more books — tap one to open it</span></div>
                  <div className="tp-boxes">
                    {view.related.map(t => (
                      <button key={t.title} className="tp-chip" onClick={() => pick(t.title)} title={span(t.minY, t.maxY)}>
                        {t.title} · {t.n}{t.minY < 9999 ? <span className="tp-rel-y"> · {span(t.minY, t.maxY)}</span> : null}
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {view.vols.map(v => (
                <section key={v.vol} className="tp-sec">
                  <div className="tp-vol-hd">
                    <div>
                      <span className="tp-vol-name">Vol {v.vol}</span>
                      <span className="tp-vol-meta">{v.years}{v.lo ? ` · #${v.lo}–#${v.hi}` : ""} · {v.issues.length} issue{v.issues.length === 1 ? "" : "s"}{v.copies > v.issues.length ? ` · ${v.copies} copies` : ""}{v.value > 0 ? ` · ${money(v.value)}` : ""}</span>
                    </div>
                    {v.issues.length > 1 && v.scattered && <span className="tp-scatter" title="Too few issues over too wide a span to count as one run (often legacy renumbering)">scattered issues, not one run</span>}
                    {v.issues.length > 1 && !v.scattered && (
                      <div className="tp-meter" title={`${v.pct}% of #${v.lo}–#${v.hi} owned`}>
                        <span style={{ width: `${v.pct}%` }} /><em>{v.pct === 100 ? "complete ✓" : `${v.pct}% of the run`}</em>
                      </div>
                    )}
                  </div>
                  {v.gaps.length > 0 && !showGaps && (
                    <div className="tp-gaps"><span>Missing:</span>
                      {v.gaps.slice(0, 40).map(n => (
                        <a key={n} href={ebayLiveUrl({ Title: title, Issue: String(n), Year: String(v.firstY || "") })} target="_blank" rel="noopener noreferrer" title={`Find #${n} on eBay (cheapest first)`}>#{n} ↗</a>
                      ))}
                      {v.gaps.length > 40 && <em>+{v.gaps.length - 40} more</em>}
                    </div>
                  )}
                  {v.gaps.length > 0 && (
                    <button className="tp-gaptoggle" onClick={() => setShowGaps(g => !g)} aria-pressed={showGaps}>
                      {showGaps ? `Hide the ${v.gaps.length} gap${v.gaps.length === 1 ? "" : "s"}` : `Show the ${v.gaps.length} gap${v.gaps.length === 1 ? "" : "s"} in the run`}
                    </button>
                  )}
                  <div className="tp-grid">
                    {(showGaps && v.gaps.length
                      ? [...v.issues.map(e => ({ n: issueNum(e[0]), e })), ...v.gaps.map(n => ({ n, e: null }))].sort((a, b) => a.n - b.n || (a.e ? 0 : 1))
                      : v.issues.map(e => ({ n: issueNum(e[0]), e }))
                    ).map(({ n, e }) => {
                      if (!e) return (
                        <a key={`gap-${n}`} className="tp-issue tp-gap" href={ebayLiveUrl({ Title: title, Issue: String(n), Year: String(v.firstY || "") })}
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
                        <button className="tp-issue-open" onClick={() => setDrawer(c as unknown as DrawerComic)} title={`${title} #${iss}${c.Key_Reason ? ` — ${c.Key_Reason}` : ""}`}>
                          <span className="tp-issue-cover">
                            <CoverImage comic={c} width={110} height={165} titleLink={false} style={{ borderRadius: 10, width: "100%", height: "auto", aspectRatio: "2 / 3" }} />
                          </span>
                          <span className="tp-issue-n">#{iss}
                            {copies.some(x => yes(x.Key)) && <span className="tp-badge key">★ KEY</span>}
                            {copies.some(x => yes(x.Signed)) && <span className="tp-badge sig">✍</span>}
                            {copies.length > 1 && <span className="tp-badge x">×{copies.length}</span>}
                          </span>
                          <span className="tp-issue-s">{[c.Year, [...new Set(copies.map(x => boxName(x.Box)))].join(", ")].filter(Boolean).join(" · ")}</span>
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
                </section>
              ))}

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
.tp-az{display:flex;flex-wrap:wrap;gap:4px;margin:0 0 14px}
.tp-az-l{all:unset;cursor:pointer;box-sizing:border-box;min-width:30px;height:30px;display:inline-flex;align-items:center;justify-content:center;border-radius:8px;font-weight:800;font-size:.85rem;background:#fff;box-shadow:0 0 0 1px rgba(0,0,0,.08);color:#1d1d1f}
.tp-az-l:hover{box-shadow:0 0 0 1.5px #1d1d1f}
.tp-az-l.on{background:#1d1d1f;color:#fff}
.tp-az-l:disabled{opacity:.3;cursor:default;box-shadow:none}
.tp-azgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:6px}
.tp-azgrid .tp-res{border-radius:10px;background:#fff;box-shadow:0 0 0 1px rgba(0,0,0,.06)}
.tp-az-x{padding:4px 10px;font-size:.78rem}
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
.tp-big{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:16px}
.tp-bigcard{all:unset;position:relative;cursor:pointer;display:flex;flex-direction:column;gap:4px;min-width:0;animation:tp-rise .5s both;transition:transform .2s}
.tp-bigcard:hover{transform:translateY(-5px) rotate(-1deg)}
.tp-bigcard>div,.tp-bigcard img{box-shadow:0 10px 24px rgba(0,0,0,.16)}
.tp-rank{display:inline-flex;width:20px;height:20px;border-radius:50%;background:#1d1d1f;color:#fde68a;font-size:.68rem;align-items:center;justify-content:center;margin-right:4px;vertical-align:1px}
.tp-big-t{font-weight:700;font-size:.88rem;margin-top:6px;overflow-wrap:anywhere}
.tp-big-s{font-size:.75rem;color:#86868b}
.tp-hero{display:grid;grid-template-columns:220px minmax(0,1fr);gap:24px;padding:20px;margin-bottom:16px}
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
.tp-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(110px,1fr));gap:14px}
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
