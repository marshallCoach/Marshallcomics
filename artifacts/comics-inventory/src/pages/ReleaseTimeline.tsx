import { useState, useMemo, useEffect } from "react";
import { ccBoxOf } from "@/lib/coverBuy";
import { titleKey, loadPullTitles, loadPullDone } from "@/lib/pullTitles";
import { STATIC_SERIES, STATIC_FINISHED } from "./PullList";
import { navTo } from "@/lib/nav";
import { DATA, type Comic } from "@/data/data";
import { CoverImage, CoverModal, fmtPubDate } from "@/components/CoverImage";
import ComicDrawer, { type DrawerComic } from "@/components/ComicDrawer";
import { isBackIssueBuy, BACK_ISSUE_WINDOW, BACK_ISSUE_BEFORE } from "@/lib/acquired";

const comics = DATA.comics;
const BASE = import.meta.env.BASE_URL?.replace(/\/$/, "") ?? "";

// pub_dates.json is built on the Mac by brb_pubdates.py: for every modern
// Marvel/DC/Image book it records the REAL GCD on-sale date (key_date), keyed
// Title|||issue|||volume, only for books published in the last 3 years. This
// page groups the collection by that PUBLISHED week — the working assumption
// (the user's) is that a modern book was bought the week it dropped. Old
// back-issues never enter the file, so they can't distort the timeline.
interface PubRec { date: string; year: number; month: number; week: string; }
type PubMap = Record<string, PubRec>;

function normIssue(v: string): string {
  const s = String(v ?? "").trim().replace(/^#/, "");
  if (/^\d+(\.\d+)?$/.test(s)) {
    const f = parseFloat(s);
    return f === Math.floor(f) ? String(Math.floor(f)) : s;
  }
  return s;
}
const pubKey = (c: Comic) => `${c.Title}|||${normIssue(c.Issue)}|||${c.Volume || "1"}`;

function parseNM(raw?: string): number {
  const m = String(raw || "").match(/\$?\s*(\d+(?:\.\d+)?)/);
  return m ? parseFloat(m[1]) : 0;
}
// Cover-price basis, same rules as Recent Purchases: real Cover Price where we
// captured it at intake, else a modern cover-price estimate. Never $0.
function coverEstimate(c: Comic): number {
  const t = `${c.Title} ${(c as { Seller_Notes?: string }).Seller_Notes || ""}`.toLowerCase();
  if (/anniversary|giant-size|giant size|omnibus|deluxe|60th|50th/.test(t)) return 8.99;
  const iss = parseNM(c.Issue);
  if (iss === 1 || /annual|one-shot|one shot|special|legends|#1\b/.test(t)) return 4.99;
  return 3.99;
}
function priceOf(c: Comic): { val: number; kind: "cover" | "est" } {
  const cp = parseNM((c as { Cover_Price?: string }).Cover_Price);
  if (cp > 0) return { val: cp, kind: "cover" };
  return { val: coverEstimate(c), kind: "est" };
}

const money = (n: number) => "$" + n.toLocaleString(undefined, { maximumFractionDigits: 0 });
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function mondayOfISOWeek(week: string): Date | null {
  const m = week.match(/^(\d{4})-W(\d{2})$/);
  if (!m) return null;
  const [, yy, ww] = m; const simple = new Date(Date.UTC(+yy, 0, 1 + (+ww - 1) * 7));
  const dow = simple.getUTCDay(); const mon = new Date(simple);
  mon.setUTCDate(simple.getUTCDate() - ((dow + 6) % 7));
  return mon;
}

// ISO week string ("YYYY-Www") for a UTC date.
function isoWeekStr(d: Date): string {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7) + 3);
  const firstThu = new Date(Date.UTC(t.getUTCFullYear(), 0, 4));
  const week = 1 + Math.round(((t.getTime() - firstThu.getTime()) / 86400000 - 3 + ((firstThu.getUTCDay() + 6) % 7)) / 7);
  return `${t.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}
// Parse the sheet's Publication Date (GCD key_date, e.g. "2024-05-15" or
// "2024-05-00" when GCD only knows the month — day 0 → the 1st, same
// approximation pub_dates.json used).
function parsePubDate(s?: string): PubRec | null {
  const m = String(s || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  // Clamp month/day to valid ranges — bad data like "2007-13-00" must not yield
  // month 13 (→ MONTHS[12]=undefined label) or an Invalid Date (which slips past
  // the 3-year cutoff). Unknown month/day (00 or out-of-range) falls back to 1.
  const y = +m[1];
  const mo = (+m[2] >= 1 && +m[2] <= 12) ? +m[2] : 1;
  const dd = (+m[3] >= 1 && +m[3] <= 31) ? +m[3] : 1;
  if (y < 1900 || y > 2100) return null;
  const d = new Date(Date.UTC(y, mo - 1, dd));
  return { date: `${y}-${String(mo).padStart(2, "0")}-${String(dd).padStart(2, "0")}`, year: y, month: mo, week: isoWeekStr(d) };
}
// The timeline is the "modern releases" view: Marvel/DC/Image only, last 3 years.
const PUB_RE = /marvel|dc\b|image|skybound/i;

interface WeekGrp { key: string; label: string; total: number; est: boolean; items: Comic[]; }
interface MonthGrp { key: number; label: string; total: number; count: number; weeks: WeekGrp[]; }

export default function ReleaseTimeline({ initTitle, initVol, guest }: { initTitle?: string; initVol?: string; guest?: boolean } = {}) {
  // Dec 3: guest = the public (no sign-in) copy - every $ figure is hidden, links stay public.
  const $m = (n: number) => guest ? null : <> · <b>{money(n)}</b></>;
  const goPull = () => guest ? (window.location.hash = "wrapped-pull") : navTo("pulllist");
  const [only, setOnly] = useState<string>(initTitle || "");
  const [onlyVol, setOnlyVol] = useState<string>(initVol || "");
  useEffect(() => { setOnly(initTitle || ""); setOnlyVol(initVol || ""); }, [initTitle, initVol]);
  // Dec 1: every book is marked ON the pull (active, or a run you finished/dropped) or NOT
  // (likely a cover buy; certain when it sits in a CC cover box). Saved list from the Pull List
  // page first, else the built-in snapshot, so it works before the Pull List is ever opened.
  const pullSet = useMemo(() => { const a = loadPullTitles(); return new Set((a.length ? a : STATIC_SERIES.map(s => s.title)).map(titleKey)); }, []);
  const doneSet = useMemo(() => { const a = loadPullDone(); return new Set((a.length ? a : STATIC_FINISHED.map(s => s.title)).map(titleKey)); }, []);
  // The pull list only describes your buying from 2025 on (pull share of each year's books:
  // ~10% up to 2024, 25% in 2025, 42% in 2026), so an older book that isn't on it is just
  // "before the pull list", not a likely cover buy. CC cover boxes are cover buys in any year.
  const PULL_ERA = 2025;
  type PullKind = "pull" | "done" | "cc" | "cover" | "pre";
  const pullKind = (c: Comic): PullKind => {
    const k = titleKey(c.Title);
    const y = parseInt(String((c as { Pub_Date?: string }).Pub_Date || c.Year || "").slice(0, 4), 10) || 0;
    if (ccBoxOf(c)) return "cc";
    if (y < PULL_ERA) return "pre";               // bought before the pull list existed
    if (pullSet.has(k)) return "pull";
    if (doneSet.has(k)) return "done";
    return "cover";
  };
  const [pullFilter, setPullFilter] = useState<"all" | "pull" | "cover">("all");
  const keepPull = (c: Comic) => { const k = pullKind(c);
    return pullFilter === "all" || (pullFilter === "pull" ? k === "pull" || k === "done" : k === "cc" || k === "cover"); };
  const [pub, setPub] = useState<PubMap | null>(null);
  // Dec 13: exact on-sale days proposed from Fandom (tools/fandom_weeks.py) - used until the sheet's
  // On Sale Date column is filled. entry# -> "YYYY-MM-DD|Title|Issue|Volume" (only used while the book still matches).
  const [proposed, setProposed] = useState<Record<string, string>>({});
  const [drawer, setDrawer] = useState<Comic | null>(null);
  const [coverModal, setCoverModal] = useState<{ comic: Comic; large: string | null } | null>(null);
  const [flagV, setFlagV] = useState(0);
  const [open, setOpen] = useState<Record<number, boolean>>({});
  const THIS_YEAR = new Date().getFullYear();
  const [year, setYear] = useState<number | null>(null);   // null = every year
  const pickYear = (y: number | null) => { setYear(y); setOpen({}); };

  useEffect(() => {
    fetch(`${BASE}/pub_dates.json`).then(r => r.ok ? r.json() : {}).then(setPub).catch(() => setPub({}));
    fetch(`${BASE}/onsale_proposed.json`).then(r => r.ok ? r.json() : {}).then(setProposed).catch(() => setProposed({}));
  }, []);

  // Best date for a book, most exact first (Dec 13): 1) the sheet's On Sale Date (exact day), 2) the Fandom-proposed
  // day for the same Title + Issue + Volume, 3) Publication Date (often the cover month only), 4) pub_dates.json.
  const exactDay = (c: Comic): string => {
    const own = parsePubDate((c as { On_Sale?: string }).On_Sale);
    if (own) return own.date;
    const pr = proposed[String((c as { Entry?: string }).Entry ?? "")];
    if (!pr) return "";
    const [d, t, i, v] = pr.split("|");
    return t === c.Title && normIssue(i) === normIssue(c.Issue) && (v || "1") === (String(c.Volume ?? "").trim() || "1") ? d : "";
  };
  const { months, grand, count, byYear, busiest, pullN, coverN, preN, pullV, coverV, preV, exactN } = useMemo(() => {
    const fallback = pub || {};
    const cutoff = new Date(Date.UTC(2003, 0, 1));   // full collection back to 2003
    // Prefer the real Publication Date column; fall back to pub_dates.json for
    // any modern book the column hasn't been filled for yet.
    const placed: { c: Comic; p: PubRec }[] = [];
    let pullN = 0, coverN = 0, preN = 0, pullV = 0, coverV = 0, preV = 0;
    for (const c of comics) {
      if (!PUB_RE.test(c.Publisher || "")) continue;
      if (only && titleKey(c.Title) !== titleKey(only)) continue;
      if (only && onlyVol && (String((c as { Volume?: string }).Volume ?? "").trim() || "1") !== onlyVol) continue;
      const p = parsePubDate(exactDay(c)) || parsePubDate((c as { Pub_Date?: string }).Pub_Date) || fallback[pubKey(c)] || null;
      if (!p) continue;
      if (new Date(`${p.date}T00:00:00Z`) < cutoff) continue;   // 2003 → now
      if (year == null || p.year === year) {
        const k = pullKind(c), v = priceOf(c).val;
        if (k === "pull" || k === "done") { pullN++; pullV += v; } else if (k === "pre") { preN++; preV += v; } else { coverN++; coverV += v; }
      }
      if (!keepPull(c)) continue;
      placed.push({ c, p });
    }

    // Whole-collection numbers (chart + stat tiles) come from every placed book;
    // the month list below follows the picked year.
    const price = (c: Comic) => priceOf(c).val;
    const yr = new Map<number, { n: number; v: number }>();
    const wk = new Map<string, { n: number; label: string }>();
    for (const { c, p } of placed) {
      const e = yr.get(p.year) ?? { n: 0, v: 0 }; e.n++; e.v += price(c); yr.set(p.year, e);
      const w = wk.get(p.week) ?? { n: 0, label: p.date }; w.n++; wk.set(p.week, w);
    }
    const busiest = [...wk.values()].sort((a, b) => b.n - a.n)[0] ?? null;
    const allTotal = placed.reduce((s, x) => s + price(x.c), 0);
    const exactN = placed.filter(x => exactDay(x.c)).length;

    const mMap = new Map<number, Map<string, Comic[]>>();
    for (const { c, p } of placed) {
      if (year != null && p.year !== year) continue;
      const mk = p.year * 100 + p.month;
      if (!mMap.has(mk)) mMap.set(mk, new Map());
      const wMap = mMap.get(mk)!;
      (wMap.get(p.week) ?? wMap.set(p.week, []).get(p.week)!).push(c);
    }
    const sum = (arr: Comic[]) => arr.reduce((s, c) => s + priceOf(c).val, 0);
    const anyEst = (arr: Comic[]) => arr.some(c => priceOf(c).kind === "est");

    const months: MonthGrp[] = [...mMap.entries()].sort((a, b) => b[0] - a[0]).map(([mk, wMap]) => {
      const weeks: WeekGrp[] = [...wMap.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([wk, items]) => {
        items.sort((a, b) => a.Title.localeCompare(b.Title) || parseNM(a.Issue) - parseNM(b.Issue));
        const mon = mondayOfISOWeek(wk);
        // Clamp to the month's first day so an early-month week whose ISO Monday
        // falls in the previous month isn't labelled with that month (e.g. an
        // October week starting Mon Sep 28 shows "Week of Oct 1", not "Sep 28").
        const mFirst = new Date(Date.UTC(Math.floor(mk / 100), (mk % 100) - 1, 1));
        const d = mon && mon < mFirst ? mFirst : mon;
        const label = d ? "Week of " + `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}` : wk;
        return { key: wk, items, total: sum(items), est: anyEst(items), label };
      });
      const items = weeks.flatMap(w => w.items);
      const label = `${MONTHS[(mk % 100) - 1]} ${Math.floor(mk / 100)}`;
      return { key: mk, label, weeks, count: items.length, total: sum(items) };
    });

    return {
      months, grand: allTotal, count: placed.length, busiest, pullN, coverN, preN, pullV, coverV, preV, exactN,
      byYear: [...yr.entries()].sort((a, b) => a[0] - b[0]),
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pub, proposed, only, onlyVol, year, pullFilter]);

  const maxYear = Math.max(1, ...byYear.map(y => y[1].n));
  const yMap = new Map(byYear);
  const thisYr = yMap.get(THIS_YEAR);
  const peak = byYear.reduce<[number, { n: number; v: number }] | null>((b, y) => (!b || y[1].n > b[1].n ? y : b), null);
  const fmtDay = (d: string) => { const x = new Date(`${d}T00:00:00Z`); return isNaN(+x) ? d : `${MONTHS[x.getUTCMonth()]} ${x.getUTCDate()}, ${x.getUTCFullYear()}`; };

  return (
    <div className="rt-page" style={{ maxWidth: "calc(1000px + var(--wide))", margin: "0 auto", padding: "20px 16px 80px" }}>
      <style>{CSS}</style>
      <header className="rt-hero">
        <div className="rt-hero-text">
          <div className="rt-eyebrow">Timeline · on-sale week</div>
          <h1 className="rt-h1">{year ? `Your ${year} comics.` : "Every week you bought."}</h1>
          <p className="rt-lede">Marvel, DC and Image books from 2003 on, placed on the week they hit the shelf{count ? ` (${Math.round(100 * exactN / count)}% on their exact on-sale day, the rest on the cover month)` : ""}. {guest ? "" : "Price is the cover price — real where captured, otherwise a modern-cover estimate."}</p>
          <div className="rt-actions">
            {year !== THIS_YEAR
              ? <button className="rt-btn rt-primary" onClick={() => pickYear(THIS_YEAR)}>See this year's comics →</button>
              : <button className="rt-btn rt-primary" onClick={() => pickYear(null)}>← All years</button>}
            {year != null && year !== THIS_YEAR && <button className="rt-btn rt-ghost" onClick={() => pickYear(null)}>All years</button>}
            <button className="rt-btn rt-ghost" onClick={goPull}>Pull List</button>
          </div>
        </div>
        <div className="rt-tiles">
          <div className="rt-tile rt-tile-big"><div className="rt-tile-val">{guest ? count.toLocaleString() : money(grand)}</div><div className="rt-tile-lbl">{guest ? "books placed" : `${count.toLocaleString()} books placed`}</div></div>
          <button className="rt-tile rt-tile-now" onClick={() => pickYear(THIS_YEAR)}>
            <div className="rt-tile-val">{(thisYr?.n ?? 0).toLocaleString()}</div><div className="rt-tile-lbl">in {THIS_YEAR}{guest ? "" : ` · ${money(thisYr?.v ?? 0)}`}</div>
          </button>
          {peak && <button className="rt-tile" onClick={() => pickYear(peak[0])}>
            <div className="rt-tile-val">{peak[0]}</div><div className="rt-tile-lbl">peak year · {peak[1].n} books</div>
          </button>}
          {busiest && <div className="rt-tile"><div className="rt-tile-val">{busiest.n}</div><div className="rt-tile-lbl">busiest week · {fmtDay(busiest.label)}</div></div>}
        </div>
      </header>

      {only && (
        <div className="rt-only">
          <span>Showing only <b>{only}</b>{onlyVol ? ` · Vol ${onlyVol}` : ""} · {count} book{count !== 1 ? "s" : ""}</span>
          {onlyVol && <button onClick={() => setOnlyVol("")}>All volumes</button>}
          <button onClick={goPull}>← Pull List</button>
          <button onClick={() => navTo("title", { title: only })}>Title page →</button>
          <button onClick={() => setOnly("")}>Show everything</button>
        </div>
      )}

      {/* Dec 1: pull vs not-on-pull (likely cover buys) */}
      <div className="rt-pf">
        <span>{year ? `${year}:` : "All years:"}</span>
        <button className={pullFilter === "all" ? "on" : ""} onClick={() => setPullFilter("all")}>All<i>{(pullN + coverN + preN).toLocaleString()}{$m(pullV + coverV + preV)}</i></button>
        <button className={pullFilter === "pull" ? "on" : ""} onClick={() => setPullFilter("pull")} title="Active pull titles plus runs you finished or dropped">📋 Pull (incl. finished &amp; dropped)<i>{pullN.toLocaleString()}{$m(pullV)}</i></button>
        <button className={pullFilter === "cover" ? "on" : ""} onClick={() => setPullFilter("cover")}>🎨 Cover buys &amp; other<i>{coverN.toLocaleString()}{$m(coverV)}</i></button>
        {preN > 0 && <span className="rt-pf-note">+ {preN.toLocaleString()} before {PULL_ERA} (before the pull list){guest ? "" : ` · ${money(preV)}`} — not marked</span>}
      </div>

      {!only && <BackIssues guest={guest} onOpen={c => { if (!guest) setDrawer(c); }} />}

      {byYear.length > 0 && (
        <section className="rt-chart">
          <div className="rt-chart-hd">
            <span className="rt-eyebrow">Books per year</span>
            <span className="rt-chart-hint">{year ? <>Showing <b>{year}</b> · <a onClick={() => pickYear(null)}>clear</a></> : "Tap a year to see it"}</span>
          </div>
          <div className="rt-bars">
            {byYear.map(([y, d]) => (
              <button key={y} className={`rt-bar${year === y ? " on" : ""}${y === THIS_YEAR ? " now" : ""}`}
                onClick={() => pickYear(year === y ? null : y)} title={guest ? `${y}: ${d.n} books` : `${y}: ${d.n} books · ${money(d.v)}`}>
                <span className="rt-bar-n">{d.n}</span>
                <span className="rt-bar-col"><span className="rt-bar-fill" style={{ height: `${Math.max(4, Math.round(100 * d.n / maxYear))}%` }} /></span>
                <span className="rt-bar-y"><span className="rt-yfull">{y}</span><span className="rt-yshort">'{String(y).slice(2)}</span></span>
              </button>
            ))}
          </div>
        </section>
      )}

      {months.length === 0 && (
        <div className="rt-empty">No dated modern books yet. Run <code>python3 brb_pubdate_fill.py</code> on the Mac, then <code>brb.py --commit … --yes</code> to fill the Publication Date column.</div>
      )}

      {months.map((m, mi) => {
        const isOpen = open[m.key] ?? (mi === 0 || !!only);
        return (
          <section key={m.key} className="rt-month">
            <button className="rt-month-hd" onClick={() => setOpen(o => ({ ...o, [m.key]: !isOpen }))}>
              <span className="rt-month-name"><span className="rt-chev">{isOpen ? "▾" : "▸"}</span> {m.label}</span>
              <span className="rt-month-meta">{m.count} book{m.count !== 1 ? "s" : ""}{$m(m.total)}</span>
            </button>
            {isOpen && m.weeks.map(w => (
              <div key={w.key} className="rt-week">
                <div className="rt-week-hd">
                  <span className="rt-week-name">{w.label}</span>
                  <span className="rt-week-meta">{w.items.length}{$m(w.total)}{w.est && !guest ? <span className="rt-esttag"> est</span> : null}</span>
                </div>
                <div className="rt-grid">
                  {w.items.map((c, i) => {
                    const p = priceOf(c);
                    const pk = pullKind(c);
                    return (
                      <div className={`rt-card rt-${pk}`} key={c.Title + c.Issue + i}>
                        <CoverImage comic={c} width={150} height={225} objectFit="contain"
                          style={{ background: "#0d0d12", border: "1px solid var(--border)" }}
                          onClick={(large) => setCoverModal({ comic: c, large })} />
                        <div className="rt-info" onClick={() => { if (!guest) setDrawer(c); }}>
                          <div className="rt-title">{c.Title} <span className="rt-iss">#{c.Issue}</span></div>
                          <div className="rt-chips">
                            {c.Publisher && <span className="rt-pub">{c.Publisher}</span>}
                            {exactDay(c)
                              ? <span className="rt-box" title="Exact on-sale day">📅 {fmtPubDate(exactDay(c))}</span>
                              : fmtPubDate((c as { Pub_Date?: string }).Pub_Date) && <span className="rt-box" title="Publication date (cover month unless a day is known)">📅 {fmtPubDate((c as { Pub_Date?: string }).Pub_Date)}</span>}
                            {c.Box && <span className="rt-box">📦{c.Box}</span>}
                            {(c.Key || "").toUpperCase() === "YES" && <span className="rt-key">★</span>}
                            {pk === "pull" && <span className="rt-pull" title="On your pull list — open it" onClick={e => { e.stopPropagation(); goPull(); }}>📋 Pull</span>}
                            {pk === "done" && <span className="rt-pull" title="A run you finished or dropped on the pull list">📋 Was on pull</span>}
                            {pk === "cc" && <span className="rt-cover" title="Not on your pull list and kept in a CC cover box">🎨 Cover buy</span>}
                            {pk === "cover" && <span className="rt-cover maybe" title="Not on your pull list - likely bought for the cover">🎨 Cover buy?</span>}
                          </div>
                          {!guest && <div className="rt-price">
                            {money(p.val)}
                            <span className={`rt-ptag ${p.kind}`}>{p.kind === "cover" ? "cover" : "est"}</span>
                          </div>}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </section>
        );
      })}

      <ComicDrawer comic={drawer as DrawerComic | null} onClose={() => setDrawer(null)} onFlagChange={() => setFlagV(v => v + 1)} />
      {coverModal && <CoverModal comic={coverModal.comic} largeUrl={coverModal.large} onClose={() => setCoverModal(null)} />}
      <span hidden>{flagV}</span>
    </div>
  );
}

// Dec 9 (Robert): every book dated before 1993 was bought in the last 3 years as a back issue. They have no
// on-sale week, so they sit in their own band: the buying window, by decade, with covers.
function BackIssues({ guest, onOpen }: { guest?: boolean; onOpen: (c: Comic) => void }) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const { books, total, decades } = useMemo(() => {
    const books = comics.filter(c => isBackIssueBuy(c))
      .sort((a, b) => parseNM(b.Value_NM) - parseNM(a.Value_NM) || String(a.Year).localeCompare(String(b.Year)));
    const dec = new Map<number, number>();
    for (const c of books) { const d = Math.floor(parseInt(String(c.Year), 10) / 10) * 10; dec.set(d, (dec.get(d) || 0) + 1); }
    return { books, total: books.reduce((s, c) => s + parseNM(c.Value_NM), 0), decades: [...dec.entries()].sort((a, b) => a[0] - b[0]) };
  }, []);
  if (!books.length) return null;
  const shown = all ? books : books.slice(0, 24);
  return (
    <section className="rt-back">
      <button className="rt-back-hd" onClick={() => setOpen(o => !o)} aria-expanded={open}>
        <div>
          <div className="rt-eyebrow">Back issues · bought {BACK_ISSUE_WINDOW}</div>
          <div className="rt-back-title">{books.length.toLocaleString()} books dated before {BACK_ISSUE_BEFORE}{guest ? "" : <> · <b>{money(total)}</b> NM value</>}</div>
          <div className="rt-back-dec">{decades.map(([d, n]) => <span key={d}>{d}s <i>{n}</i></span>)}</div>
        </div>
        <span className="rt-back-chev">{open ? "▾" : "▸"}</span>
      </button>
      {open && (
        <>
          <p className="rt-back-note">Every book printed before {BACK_ISSUE_BEFORE} joined the collection in the last three years. They have no on-sale week, so they live here instead of the weekly timeline. Most valuable first.</p>
          <div className="rt-back-grid">
            {shown.map((c, i) => (
              <button key={i} className="rt-back-card" onClick={() => onOpen(c)}>
                <CoverImage comic={c} width={96} height={144} titleLink={false} style={{ borderRadius: 6 }} />
                <span className="rt-back-t">{c.Title} #{String(c.Issue).replace(/^#/, "")}</span>
                <span className="rt-back-s">{c.Year}{guest || !parseNM(c.Value_NM) ? "" : ` · ${money(parseNM(c.Value_NM))}`}</span>
              </button>
            ))}
          </div>
          {books.length > 24 && <button className="rt-btn rt-ghost" onClick={() => setAll(a => !a)}>{all ? "Show fewer" : `Show all ${books.length}`}</button>}
        </>
      )}
    </section>
  );
}

const CSS = `
.rt-back{margin:18px 0;border:1px solid var(--border,#e5e5ea);border-radius:16px;padding:4px 14px 14px;background:var(--surface,#fff)}
.rt-back-hd{all:unset;box-sizing:border-box;width:100%;display:flex;gap:12px;align-items:flex-start;justify-content:space-between;padding:12px 0;cursor:pointer}
.rt-back-title{font-size:1.15rem;font-weight:800;margin-top:4px}
.rt-back-dec{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
.rt-back-dec span{font-size:.78rem;font-weight:700;padding:3px 9px;border-radius:999px;background:var(--surface2,#f2f2f5)}
.rt-back-dec i{font-style:normal;color:var(--muted,#888);margin-left:3px}
.rt-back-chev{font-size:1.1rem;color:var(--muted,#888)}
.rt-back-note{margin:0 0 12px;color:var(--muted,#6e6e73);font-size:.86rem}
.rt-back-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(110px,1fr));gap:12px;margin-bottom:12px}
.rt-back-card{all:unset;box-sizing:border-box;display:flex;flex-direction:column;gap:3px;cursor:pointer;min-width:0}
.rt-back-t{font-size:.8rem;font-weight:700;overflow-wrap:anywhere}
.rt-back-s{font-size:.74rem;color:var(--muted,#888)}
@media (max-width:600px){.rt-back-grid{grid-template-columns:repeat(3,minmax(0,1fr))}}
.rt-only{display:flex;flex-wrap:wrap;gap:8px;align-items:center;background:#f3f0ff;border:1.5px solid #d9d2ff;border-radius:8px;padding:8px 12px;margin:0 0 14px;font-size:.85rem}
.rt-only button{background:#fff;border:1px solid var(--border);border-radius:5px;padding:3px 9px;cursor:pointer;font-size:.8rem}
.rt-pull{font-size:.7rem;font-weight:700;color:#5b4fc8;background:#f3f0ff;border-radius:4px;padding:1px 6px;cursor:pointer}
.rt-cover{font-size:.7rem;font-weight:700;color:#b45309;background:#fff7ed;border-radius:4px;padding:1px 6px}
.rt-cover.maybe{background:#fffbeb;color:#a16207;border:1px dashed #fcd34d}
.rt-card.rt-pull,.rt-card.rt-done{box-shadow:inset 0 3px 0 #7c6fd6}
.rt-card.rt-cc,.rt-card.rt-cover{box-shadow:inset 0 3px 0 #f59e0b}
.rt-pf{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:0 0 14px}
.rt-pf>span{font-size:.78rem;color:#86868b;font-weight:600}
.rt-pf button{border:1px solid rgba(0,0,0,.1);background:#fff;border-radius:999px;padding:5px 12px;font:inherit;font-size:.8rem;font-weight:600;cursor:pointer;color:#3a3a3c}
.rt-pf button.on{background:#1d1d1f;color:#fff;border-color:#1d1d1f}
.rt-pf i{font-style:normal;opacity:.7;margin-left:4px}
.rt-pf .rt-pf-note{font-weight:500;font-size:.74rem}

.rt-page{font-family:-apple-system,BlinkMacSystemFont,"SF Pro Display","Segoe UI",Roboto,sans-serif}
.rt-hero{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(0,1fr);gap:20px;align-items:stretch;margin-bottom:18px;
  background:linear-gradient(160deg,#fff 0%,#fff6ef 100%);border-radius:22px;padding:24px;border:1px solid rgba(0,0,0,.05);
  box-shadow:0 1px 2px rgba(0,0,0,.04),0 10px 30px rgba(0,0,0,.06);animation:rt-rise .5s cubic-bezier(.2,.8,.2,1) both}
.rt-hero-text{min-width:0;display:flex;flex-direction:column;gap:8px}
.rt-eyebrow{font-size:.74rem;font-weight:700;letter-spacing:.09em;text-transform:uppercase;color:#86868b}
.rt-h1{font-size:clamp(1.8rem,4.2vw,2.7rem);font-weight:700;letter-spacing:-.02em;line-height:1.05;margin:0;color:#1d1d1f}
.rt-lede{margin:0;color:#6e6e73;font-size:.98rem;line-height:1.5;max-width:56ch}
.rt-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:auto;padding-top:6px}
.rt-btn{border:none;border-radius:999px;padding:9px 18px;font:inherit;font-weight:600;font-size:.9rem;cursor:pointer;transition:transform .15s,box-shadow .15s,background .15s}
.rt-btn:active{transform:scale(.97)}
.rt-primary{background:#c8102e;color:#fff;box-shadow:0 6px 16px rgba(200,16,46,.25)}.rt-primary:hover{background:#a50d26}
.rt-ghost{background:rgba(0,0,0,.05);color:#1d1d1f}.rt-ghost:hover{background:rgba(0,0,0,.09)}
.rt-tiles{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;min-width:0;align-content:start}
.rt-tile{background:#fff;border:1px solid rgba(0,0,0,.06);border-radius:16px;padding:14px;text-align:left;font:inherit;color:inherit;min-width:0;
  box-shadow:0 1px 2px rgba(0,0,0,.03);transition:transform .15s,box-shadow .15s}
button.rt-tile{cursor:pointer}button.rt-tile:hover{transform:translateY(-2px);box-shadow:0 8px 20px rgba(0,0,0,.08)}
.rt-tile-big{grid-column:1/-1;background:#1d1d1f;color:#fff;border:none}
.rt-tile-big .rt-tile-val{font-size:clamp(1.8rem,4vw,2.4rem)}.rt-tile-big .rt-tile-lbl{color:#d2d2d7}
.rt-tile-now{background:linear-gradient(135deg,#fff8e1,#ffe9b0);border-color:#f5c542}
.rt-tile-val{font-size:1.45rem;font-weight:800;letter-spacing:-.01em;font-variant-numeric:tabular-nums;line-height:1.1}
.rt-tile-lbl{font-size:.78rem;color:#6e6e73;margin-top:3px;overflow-wrap:anywhere}
.rt-chart{background:#fff;border-radius:20px;border:1px solid rgba(0,0,0,.05);box-shadow:0 1px 2px rgba(0,0,0,.04),0 8px 24px rgba(0,0,0,.05);padding:16px 18px 12px;margin-bottom:24px;min-width:0}
.rt-chart-hd{display:flex;justify-content:space-between;align-items:baseline;gap:10px;flex-wrap:wrap;margin-bottom:10px}
.rt-chart-hint{font-size:.82rem;color:#86868b}.rt-chart-hint a{color:#0066cc;cursor:pointer}
.rt-bars{display:flex;gap:4px;align-items:stretch;height:150px;min-width:0}
.rt-bar{flex:1 1 0;min-width:0;display:flex;flex-direction:column;align-items:center;gap:3px;background:none;border:none;padding:0;cursor:pointer;font:inherit;color:inherit;border-radius:8px}
.rt-bar-col{flex:1;width:100%;display:flex;align-items:flex-end;justify-content:center}
.rt-bar-fill{width:min(100%,34px);border-radius:6px 6px 2px 2px;background:linear-gradient(#f08a7a,#e05a4a);transition:filter .15s,transform .2s;transform-origin:bottom;animation:rt-grow .6s cubic-bezier(.2,.8,.2,1) both}
.rt-bar:hover .rt-bar-fill{filter:brightness(1.08) saturate(1.2)}
.rt-bar.now .rt-bar-fill{background:linear-gradient(#ffd66b,#f5a623)}
.rt-bar.on .rt-bar-fill{background:linear-gradient(#3a3a3c,#1d1d1f)}
.rt-bar-n{font-size:.7rem;font-weight:700;color:#3a3a3c;font-variant-numeric:tabular-nums;white-space:nowrap}
.rt-bar-y{font-size:.7rem;color:#86868b;white-space:nowrap}.rt-bar.on .rt-bar-y,.rt-bar.now .rt-bar-y{color:#1d1d1f;font-weight:700}
.rt-yshort{display:none}
@keyframes rt-rise{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}
@keyframes rt-grow{from{transform:scaleY(0)}to{transform:scaleY(1)}}
@media (max-width:760px){.rt-hero{grid-template-columns:minmax(0,1fr);padding:18px}.rt-tile{padding:11px}.rt-tile-val{font-size:1.15rem}.rt-tile-lbl{font-size:.7rem}.rt-bar:nth-child(even):not(.on):not(.now) .rt-bar-y{visibility:hidden}.rt-bar:has(+ .rt-bar.now):not(.on) .rt-bar-y{visibility:hidden}.rt-yfull{display:none}.rt-yshort{display:inline}.rt-bar-n{font-size:.58rem}.rt-bars{gap:2px}}
@media (max-width:420px){.rt-bar-n{display:none}}
.rt-empty{color:var(--muted,#888);background:var(--surface,#1a1a22);border:1px solid var(--border,#2c2c38);border-radius:10px;padding:24px;text-align:center}
.rt-empty code{color:#e6b95c}
.rt-month{margin-bottom:26px}
.rt-month-hd{display:flex;justify-content:space-between;align-items:baseline;width:100%;border:none;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer;border-bottom:2px solid var(--border,#2c2c38);padding:0 0 6px;margin-bottom:10px}
.rt-month-hd:hover .rt-month-name{color:var(--red,#e05a4a)}
.rt-month-name{font-size:1.25rem;font-weight:800}
.rt-chev{color:var(--muted,#888);font-size:.9rem}
.rt-month-meta{font-size:.85rem;color:var(--muted2,#bbb);font-variant-numeric:tabular-nums}
.rt-month-meta b{color:var(--text,#eee)}
.rt-week{margin:0 0 16px}
.rt-week-hd{display:flex;justify-content:space-between;align-items:baseline;margin:8px 0 8px;padding-left:2px}
.rt-week-name{font-size:.9rem;font-weight:700;color:var(--red,#e05a4a);letter-spacing:.3px}
.rt-week-meta{font-size:.8rem;color:var(--muted2,#bbb);font-variant-numeric:tabular-nums}
.rt-week-meta b{color:var(--text,#eee)}
.rt-esttag{color:#c99a3a;font-size:.7rem}
.rt-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:10px}
@media (max-width:560px){.rt-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.rt-card{padding:7px}}
.rt-card{display:flex;flex-direction:column;gap:8px;background:var(--surface,#1a1a22);border:1px solid var(--border,#2c2c38);border-radius:9px;padding:9px}
.rt-card>:first-child{align-self:center}
.rt-info{flex:1;min-width:0;cursor:pointer;display:flex;flex-direction:column;gap:5px}
.rt-title{font-weight:700;font-size:.86rem;line-height:1.25}
.rt-iss{color:var(--red,#e05a4a)}
.rt-chips{display:flex;flex-wrap:wrap;gap:4px;align-items:center}
.rt-pub{font-size:.62rem;font-weight:700;background:var(--surface2,#26262f);border:1px solid var(--border,#2c2c38);color:var(--muted2,#bbb);border-radius:4px;padding:1px 6px}
.rt-box{font-size:.62rem;color:#8fd0ff}
.rt-key{color:#e6b95c;font-size:.72rem}
.rt-price{margin-top:auto;font-weight:800;font-size:.95rem;color:var(--text,#eee);font-variant-numeric:tabular-nums;display:flex;align-items:center;gap:6px}
.rt-ptag{font-size:.6rem;font-weight:700;border-radius:4px;padding:1px 5px}
.rt-ptag.cover{background:#14351f;color:#7fd0a6;border:1px solid #2f9e6e}
.rt-ptag.est{background:#3a2f14;color:#e6b95c;border:1px dashed #c99a3a}
`;
