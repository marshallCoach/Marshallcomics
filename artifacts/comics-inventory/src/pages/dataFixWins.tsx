import { useEffect, useMemo, useRef, useState } from "react";
import type { Comic } from "@/data/data";
import { CoverImage } from "@/components/CoverImage";
import { PROBLEM_MAP, INFO_PROBLEMS, comicId, type ProblemId } from "@/lib/problems";
import { deliverNow } from "@/lib/fixStore";
import FandomLinks from "@/components/FandomLinks";

// Data Fix "wins" (Nov 28): make every solved problem visible.
//  · WinsBanner - on page load, what got solved since your last visit (pipeline runs + your
//    fixes), with the covers of the books that left the list. First visit on a browser falls
//    back to the counts from the previous deploy, so there is something to see from day one.
//  · QuickHits  - the 10 Marvel/DC series where ONE Fandom link clears the most open problems: the link
//    is copied to every open issue of that title + volume (issue number swapped), and the Mac
//    re-checks each page, so a wrong guess just skips.
//  · SessionCheer - a small toast on every fix, louder at 5 / 10 / 25 / 50.

type Row = { c: Comic; id: string; problems: ProblemId[] };
type Snap = { at: string; ids: Record<string, string[]>; total: number };
const SNAP_KEY = "brbDataFixSnap_v1";
const LIFE_KEY = "brbDataFixLifetime_v1";
const normTitle = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const plainIssue = (i: unknown) => /^[\d.]+$/.test(String(i ?? "").replace(/^#/, "").trim());
const FANDOM_FIXABLE = new Set<ProblemId>(["no-cover", "cover-no-data", "no-date", "no-volume", "date-conflict"]);
const when = (iso: string) => {
  const d = new Date(iso), days = Math.round((Date.now() - d.getTime()) / 86400000);
  return days <= 0 ? "earlier today" : days === 1 ? "yesterday" : `${days} days ago (${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })})`;
};

export function WinsBanner({ rows, ready, comics, prevTotal, nowTotal }: {
  rows: Row[]; ready: boolean; comics: Comic[]; prevTotal?: number; nowTotal: number;
}) {
  const [win, setWin] = useState<null | { n: number; since: string; by: [string, number][]; books: Comic[]; life: number; first: boolean }>(null);
  const [closed, setClosed] = useState(false);
  useEffect(() => {
    if (!ready || !rows.length || win) return;
    // wait until the list settles (covers, triage memory and GCD lists load at different times)
    const timer = setTimeout(() => {
    const now: Record<string, string[]> = {};
    for (const r of rows) {
      const ps = r.problems.filter(p => !INFO_PROBLEMS.has(p));
      if (ps.length) now[r.id] = ps;
    }
    let prev: Snap | null = null;
    try { prev = JSON.parse(localStorage.getItem(SNAP_KEY) || "null"); } catch { /* none */ }
    let life = 0;
    try { life = Number(localStorage.getItem(LIFE_KEY) || 0) || 0; } catch { /* none */ }
    const byId = new Map(comics.map(c => [comicId(c), c]));
    let n = 0; const by: Record<string, number> = {}; const books: Comic[] = [];
    if (prev && prev.ids) {
      for (const [id, ps] of Object.entries(prev.ids)) {
        const left = now[id] || [];
        const gone = ps.filter(p => !left.includes(p));
        if (!gone.length) continue;
        n += gone.length;
        gone.forEach(p => { by[p] = (by[p] || 0) + 1; });
        if (!left.length && books.length < 12) { const c = byId.get(id); if (c) books.push(c); }
      }
    } else if (prevTotal != null && prevTotal > nowTotal) {
      n = prevTotal - nowTotal;
    }
    life += n;
    try {
      localStorage.setItem(SNAP_KEY, JSON.stringify({ at: new Date().toISOString(), ids: now, total: Object.keys(now).length }));
      localStorage.setItem(LIFE_KEY, String(life));
    } catch { /* private mode */ }
    setWin({ n, since: prev?.at || "", by: Object.entries(by).sort((a, b) => b[1] - a[1]), books, life, first: !prev });
    }, 1200);
    return () => clearTimeout(timer);
  }, [ready, rows, comics, prevTotal, nowTotal, win]);

  if (!win || closed) return null;
  if (win.n === 0) {
    return (
      <div className="dfw-banner dfw-quiet">
        <span className="dfw-quiet-ic">{win.first ? "📍" : "🌱"}</span>
        <span>{win.first ? "Baseline saved - from your next visit this banner counts every problem that disappears." : `No new solves since ${when(win.since)} - one Quick Hit below clears a whole run.`}{win.life ? <> · <b>{win.life.toLocaleString()}</b> solved all-time</> : null}</span>
      </div>
    );
  }
  const big = win.n >= 100 ? "🏆" : win.n >= 25 ? "🎉" : "✨";
  return (
    <div className="dfw-banner">
      <div className="dfw-confetti" aria-hidden>{Array.from({ length: 18 }, (_, i) => <i key={i} style={{ left: `${(i * 53) % 100}%`, animationDelay: `${(i % 6) * 0.12}s`, background: ["#22c55e", "#f59e0b", "#ec4899", "#3b82f6", "#a855f7", "#14b8a6"][i % 6] }} />)}</div>
      <button className="dfw-x" onClick={() => setClosed(true)} aria-label="Close">×</button>
      <div className="dfw-top">
        <div className="dfw-emoji">{big}</div>
        <div style={{ minWidth: 0 }}>
          <div className="dfw-n"><CountUp to={win.n} /> problem{win.n === 1 ? "" : "s"} solved</div>
          <div className="dfw-since">{win.since ? `since your last visit, ${when(win.since)}` : "since the previous deploy"} · <b>{win.life.toLocaleString()}</b> all-time</div>
        </div>
      </div>
      {win.by.length > 0 && (
        <div className="dfw-chips">
          {win.by.map(([p, k]) => {
            const m = PROBLEM_MAP[p as ProblemId];
            return <span key={p} className="dfw-chip" style={{ borderColor: m?.color, color: m?.color }}>−{k} {m?.label || p}</span>;
          })}
        </div>
      )}
      {win.books.length > 0 && (
        <div className="dfw-books">
          {win.books.map((c, i) => (
            <div key={i} className="dfw-book" style={{ animationDelay: `${0.25 + i * 0.06}s` }} title={`${c.Title} #${c.Issue}`}>
              <CoverImage comic={c} width={46} height={69} style={{ borderRadius: 4 }} />
              <span className="dfw-tick">✓</span>
            </div>
          ))}
          {win.n > win.books.length && <div className="dfw-more">+{(win.n - win.books.length).toLocaleString()} more</div>}
        </div>
      )}
    </div>
  );
}

function CountUp({ to }: { to: number }) {
  const [v, setV] = useState(0);
  useEffect(() => {
    let raf = 0; const t0 = performance.now();
    const step = (t: number) => { const p = Math.min(1, (t - t0) / 900); setV(Math.round(to * (1 - Math.pow(1 - p, 3)))); if (p < 1) raf = requestAnimationFrame(step); };
    raf = requestAnimationFrame(step); return () => cancelAnimationFrame(raf);
  }, [to]);
  return <>{v.toLocaleString()}</>;
}

// ── Best Fandom page guess for one book (Nov 29) ──
// Searches the Marvel/DC wiki, keeps "<Series> Vol N <issue>" pages for this issue number,
// reads each candidate's Year from the page, and ranks by: year match, title likeness, volume.
export type Guess = { url: string; page: string; year: string; vol: string; volMatch: boolean; score: number; why: string; strong: boolean };
const tokens = (s: string) => new Set(s.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").split(" ").filter(w => w && !["the", "of", "a"].includes(w)));
const likeness = (a: string, b: string) => { const A = tokens(a), B = tokens(b); let n = 0; A.forEach(w => { if (B.has(w)) n++; }); return n / Math.max(1, A.size + B.size - n); };
export async function guessFandom(c: Comic): Promise<Guess | null> {
  const host = /marvel/i.test(c.Publisher || "") ? "marvel.fandom.com" : "dc.fandom.com";
  const iss = String(c.Issue ?? "").replace(/^#/, "").trim();
  const year = parseInt(String(c.Year || ""), 10);
  const api = `https://${host}/api.php?format=json&formatversion=2&origin=*`;
  const found = new Map<string, { series: string; vol: string }>();
  for (const q of [`${c.Title} ${iss}`, `${c.Title} Vol ${c.Volume || 1} ${iss}`]) {
    try {
      const j = await (await fetch(`${api}&action=query&list=search&srnamespace=0&srlimit=20&srsearch=${encodeURIComponent(q)}`)).json();
      for (const r of j?.query?.search ?? []) {
        const m = String(r.title).match(/^(.*) Vol (\d+) (\S+)$/);
        if (m && m[3] === iss) found.set(r.title, { series: m[1], vol: m[2] });
      }
    } catch { /* offline */ }
  }
  if (!found.size) return null;
  const titles = [...found.keys()].slice(0, 12);
  const years: Record<string, string> = {};
  try {
    const j = await (await fetch(`${api}&action=query&prop=revisions&rvprop=content&rvslots=main&titles=${encodeURIComponent(titles.join("|"))}`)).json();
    for (const p of j?.query?.pages ?? []) {
      const w = p?.revisions?.[0]?.slots?.main?.content || "";
      const y = w.match(/\|\s*Year\s*=\s*(\d{4})/);
      if (y) years[p.title] = y[1];
    }
  } catch { /* years optional */ }
  let best: Guess | null = null;
  for (const t of titles) {
    const f = found.get(t)!, y = parseInt(years[t] || "", 10);
    const yScore = Number.isFinite(year) && Number.isFinite(y) ? (Math.abs(y - year) <= 1 ? 3 : Math.abs(y - year) <= 2 ? 1.5 : -2) : 0;
    const tScore = likeness(c.Title, f.series) * 4;
    const vScore = f.vol === String(c.Volume || "1") ? 0.5 : 0;
    const score = yScore + tScore + vScore;
    const volMatch = f.vol === String(c.Volume || "1");
    const why = [volMatch ? `Vol ${f.vol} ✓` : `Vol ${f.vol} - sheet says Vol ${c.Volume || "1"}`,
                 Number.isFinite(y) ? (Math.abs(y - year) <= 1 ? `year ${y} ✓` : `year ${y} (sheet ${year || "?"})`) : "year unknown",
                 tScore >= 3 ? "title ✓" : "title differs"].join(" · ");
    if (!best || score > best.score) best = { url: `https://${host}/wiki/${encodeURIComponent(t.replace(/ /g, "_")).replace(/%3A/g, ":").replace(/%2F/g, "/").replace(/%27/g, "'")}`, page: t, year: years[t] || "", vol: f.vol, volMatch, score, why,
      strong: tScore >= 3 && Number.isFinite(y) && Math.abs(y - year) <= 1 };
  }
  return best;
}

export function QuickHits({ rows, fixes, fandomLinks, onLink, onBoxDay, ready }: {
  rows: Row[]; fixes: Map<string, unknown>; fandomLinks: Record<string, string>; ready: boolean;
  onLink: (c: Comic, id: string, problem: ProblemId, value: string) => void;
  onBoxDay?: (c: Comic, id: string, problem: ProblemId) => void;   // Dec 21: every book on the card -> Box Day
}) {
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [open, setOpen] = useState(false);
  const [guesses, setGuesses] = useState<Record<string, Guess | null | "…">>({});
  // Dec 6: "Refill" parks the current 10 (this browser) so the next 10 runs come up; "bring back" un-parks.
  const SKIP_KEY = "brbQuickHitsSkipped_v1";
  const [skipped, setSkipped] = useState<Set<string>>(() => { try { return new Set(JSON.parse(localStorage.getItem(SKIP_KEY) || "[]")); } catch { return new Set(); } });
  const saveSkipped = (next: Set<string>) => { setSkipped(next); try { localStorage.setItem(SKIP_KEY, JSON.stringify([...next])); } catch { /* private mode */ } };
  const hits = useMemo(() => {
    if (!ready) return [];
    // Dec 6: "already linked" is per Title + VOLUME (CLAUDE.md) - a link to Vol 1 doesn't cover your Vol 3 run
    const linked = new Set(Object.entries(fandomLinks).map(([k, u]) =>
      `${normTitle(k.split("|||")[0] || "")}|||${(/_Vol_(\d+)_/.exec(u || "") || [])[1] || "?"}`));
    const g = new Map<string, { title: string; vol: string; rows: Row[]; problems: number }>();
    for (const r of rows) {
      if (fixes.has(r.id)) continue;
      const ps = r.problems.filter(p => FANDOM_FIXABLE.has(p));
      if (!ps.length || !plainIssue(r.c.Issue)) continue;
      // Only Marvel / DC wikis name pages "<Title>_Vol_N_<issue>", which is what lets one link
      // be copied across a run. Tardis / Memory Alpha / indie pages don't follow it.
      if (!/marvel|^dc\b|dc comics/i.test(r.c.Publisher || "")) continue;
      const t = normTitle(r.c.Title || "");
      const k = `${t}|||${r.c.Volume || "1"}`;
      if (!t || linked.has(k) || skipped.has(k)) continue;   // already linked (the pipeline extrapolates it) or parked
      if (!g.has(k)) g.set(k, { title: r.c.Title, vol: String(r.c.Volume || "1"), rows: [], problems: 0 });
      const e = g.get(k)!; e.rows.push(r); e.problems += ps.length;
    }
    // runs (2+ books, one link fixes them all) first; Dec 6: topped up with single books once runs run out
    const byImpact = (a: { problems: number; rows: Row[] }, b: { problems: number; rows: Row[] }) => b.problems - a.problems || b.rows.length - a.rows.length;
    const all = [...g.values()];
    return [...all.filter(e => e.rows.length >= 2).sort(byImpact), ...all.filter(e => e.rows.length < 2).sort(byImpact)].slice(0, 10)
      .map(e => ({ ...e, key: `${normTitle(e.title)}|||${e.vol}` }))
      .map(e => {
        const sorted = [...e.rows].sort((a, b) => parseFloat(String(a.c.Issue).replace(/^#/, "")) - parseFloat(String(b.c.Issue).replace(/^#/, "")));
        const kinds: Record<string, number> = {};
        for (const r of e.rows) for (const p of r.problems) if (FANDOM_FIXABLE.has(p)) kinds[p] = (kinds[p] || 0) + 1;
        return { ...e, rep: sorted[0], kinds: Object.entries(kinds).sort((a, b) => b[1] - a[1]) };
      });
  }, [rows, fixes, fandomLinks, ready, skipped]);
  const total = hits.reduce((n, h) => n + h.problems, 0);
  const refill = () => saveSkipped(new Set([...skipped, ...hits.map(h => h.key)]));
  // Find the best page for each hit (one at a time, gentle on the wiki).
  const hitKeys = hits.map(h => h.rep.id).join("§");
  // Each book is searched once per page visit; a re-render never cancels or repeats a search.
  const started = useRef(new Set<string>());
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  useEffect(() => {
    mounted.current = true;
    const todo = hits.filter(h => !started.current.has(h.rep.id));
    todo.forEach(h => started.current.add(h.rep.id));
    if (!todo.length) return;
    setGuesses(g => ({ ...g, ...Object.fromEntries(todo.map(h => [h.rep.id, "…"])) }));
    todo.forEach(async h => {
      const g = await guessFandom(h.rep.c);
      if (!mounted.current) return;
      setGuesses(x => ({ ...x, [h.rep.id]: g }));
      // only a strong match (title AND year agree) is pre-filled; weaker ones wait for your eyes
      if (g && g.strong) setDraft(d => (d[h.rep.id] ? d : { ...d, [h.rep.id]: g.url }));
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hitKeys]);
  const openAll = () => {
    const urls = hits.map(h => guesses[h.rep.id]).filter((g): g is Guess => !!g && g !== "…").map(g => g.url);
    let blocked = 0;
    // "noopener" would make window.open return null (looks blocked), so drop the opener by hand.
    urls.forEach(u => { const w = window.open(u, "_blank"); if (!w) blocked++; else { try { w.opener = null; } catch { /* ignore */ } } });
    if (blocked) alert(`Your browser blocked ${blocked} pop-up${blocked === 1 ? "" : "s"} - allow pop-ups for this site, then click again.`);
  };
  if (!hits.length || total === 0) return null;   // Dec 28 (Robert): a 0 section never shows
  const search = (c: Comic) => `https://www.google.com/search?q=${encodeURIComponent(`${c.Title} ${c.Publisher || ""} Vol ${c.Volume || 1} #${String(c.Issue).replace(/^#/, "")} ${String(c.Year || "").slice(0, 4)} fandom comic`)}`;
  return (
    <section className="dfw-qh">
      <button className="dfw-qh-hd" onClick={() => setOpen(o => !o)}>
        <span className="dfw-qh-bolt">⚡</span>
        <span style={{ minWidth: 0 }}>
          <span className="dfw-qh-title">10 Quick Hits</span>
          <span className="dfw-qh-sub">one Fandom link each → up to <b>{total.toLocaleString()}</b> problems cleared</span>
        </span>
        <span className="dfw-qh-chev">{open ? "▾" : "▸"}</span>
      </button>
      {open && (
        <div className="dfw-qh-list">
          <div className="dfw-qh-bar">
            <button className="dfw-qh-openall" onClick={openAll}>Open all {hits.filter(h => { const g = guesses[h.rep.id]; return g && g !== "…"; }).length} best guesses ↗</button>
            <button className="dfw-qh-openall" style={{ background: "#0e7490" }} onClick={refill} title="Park these 10 and show the next 10 runs">🔄 Refill with 10 new</button>
            {skipped.size > 0 && <button className="dfw-qh-openall" style={{ background: "transparent", color: "inherit", border: "1px solid currentColor" }}
              onClick={() => saveSkipped(new Set())} title="Show the parked runs again">↺ Bring back {skipped.size} parked</button>}
            <span>Opens one new tab per guess. Strong matches (title + year agree) are pre-filled; "check this one" guesses are not - open, confirm, then use the link. An amber volume means your sheet's volume is probably wrong - the Mac fixes it from the page. Check the page, then hit Clear.</span>
          </div>
          {hits.map((h, i) => {
            const c = h.rep.c, key = h.rep.id, v = (draft[key] || "").trim();
            const first = h.rep.problems.find(p => FANDOM_FIXABLE.has(p)) as ProblemId;
            return (
              <div key={key} className="dfw-qh-row">
                <div className="dfw-qh-rank">{i + 1}</div>
                <CoverImage comic={c} width={44} height={66} style={{ borderRadius: 4, flexShrink: 0 }} />
                <div className="dfw-qh-body">
                  <div className="dfw-qh-name">{h.title} <span className="dfw-qh-vol">Vol {h.vol}</span></div>
                  <div className="dfw-qh-impact"><b>{h.problems}</b> problems across <b>{h.rows.length}</b> books · {h.kinds.map(([p, k]) => `${k} ${PROBLEM_MAP[p as ProblemId]?.label.toLowerCase() || p}`).join(", ")}</div>
                  <div className="dfw-qh-guess">{(() => {
                    const g = guesses[key];
                    if (g === undefined || g === "…") return <span className="dfw-qh-wait">🔎 finding the best page…</span>;
                    if (!g) return <span className="dfw-qh-wait">No page found on the wiki - try Find ↗</span>;
                    return <><span style={{ fontWeight: 800, color: g.strong ? "#16a34a" : "#f59e0b" }}>{g.strong ? "✓ Strong match: " : "? Check this one: "}</span><a href={g.url} target="_blank" rel="noreferrer">{g.page} ↗</a>{!g.strong && <button className="dfw-qh-use" onClick={() => setDraft(d => ({ ...d, [key]: g.url }))}>Use</button>} <span className="dfw-qh-why" style={g.volMatch ? undefined : { color: "#f59e0b", fontWeight: 700 }}>{g.why}</span></>;
                  })()}</div>
                  <div className="dfw-qh-in">
                    <input value={draft[key] || ""} onChange={e => setDraft(d => ({ ...d, [key]: e.target.value }))}
                      onKeyDown={e => { if (e.key === "Enter" && v) onLink(c, key, first, v); }}
                      placeholder={`Fandom link for #${String(c.Issue).replace(/^#/, "")} (or Vol_${h.vol}_${String(c.Issue).replace(/^#/, "")})`} />
                    <button disabled={!v} onClick={() => onLink(c, key, first, v)}>Clear {h.rows.length}</button>
                    <a href={search(c)} target="_blank" rel="noreferrer">Find ↗</a> <FandomLinks comic={c} small />
                  </div>
                  {onBoxDay && <label className="dfw-qh-boxday" title="Can't settle it online - every book on this card goes to the Box Day list and off Data Fix">
                    <input type="checkbox" onChange={e => { if (e.target.checked) for (const r of h.rows) onBoxDay(r.c, r.id, (r.problems.find(p => FANDOM_FIXABLE.has(p)) || r.problems[0]) as ProblemId); }} />
                    📦 Box Day{h.rows.length > 1 ? ` - all ${h.rows.length}` : ""} - check with the book in hand</label>}
                </div>
              </div>
            );
          })}
          <div className="dfw-qh-foot">Paste the page for the issue shown: the link is copied to every open issue of that title + volume (issue number swapped). The next run checks each page; a wrong guess just skips.</div>
        </div>
      )}
    </section>
  );
}

// Dec 7: "Stuck under a link" - Quick Hits hides any title + volume that already has a Fandom link (the
// pipeline copies it to the other issues). When that copy finds no page (#0, #3.5, a wrong volume or
// year) the book is stuck: still flagged, never shown. This card lists those books one by one -
// each needs its OWN exact link (or the book in hand, see BOX_DAY.md).
export function StuckLinked({ rows, fixes, fandomLinks, onLink, onBoxDay, ready }: {
  rows: Row[]; fixes: Map<string, unknown>; fandomLinks: Record<string, string>; ready: boolean;
  onLink: (c: Comic, id: string, problem: ProblemId, value: string) => void;
  onBoxDay?: (c: Comic, id: string, problem: ProblemId) => void;   // Dec 24: every comic on Data Fix has a Box Day tick
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const groups = useMemo(() => {
    if (!ready) return [];
    // series (Title + VOLUME) that have a link, and an example link to show
    const linked = new Map<string, string>();
    for (const [k, u] of Object.entries(fandomLinks)) {
      const v = (/_Vol_(\d+)_/.exec(u || "") || [])[1];
      if (v) linked.set(`${normTitle(k.split("|||")[0] || "")}|||${v}`, u);
    }
    const g = new Map<string, { title: string; vol: string; link: string; rows: { r: Row; ps: ProblemId[] }[] }>();
    for (const r of rows) {
      if (fixes.has(r.id)) continue;
      const ps = r.problems.filter(p => FANDOM_FIXABLE.has(p));
      if (!ps.length || !/marvel|^dc\b|dc comics/i.test(r.c.Publisher || "")) continue;
      const k = `${normTitle(r.c.Title || "")}|||${r.c.Volume || "1"}`;
      const link = linked.get(k);
      if (!link) continue;
      if (!g.has(k)) g.set(k, { title: r.c.Title, vol: String(r.c.Volume || "1"), link, rows: [] });
      g.get(k)!.rows.push({ r, ps });
    }
    return [...g.values()].sort((a, b) => b.rows.length - a.rows.length || a.title.localeCompare(b.title));
  }, [rows, fixes, fandomLinks, ready]);
  const n = groups.reduce((t, x) => t + x.rows.length, 0);
  if (!n) return null;
  const iss = (c: Comic) => String(c.Issue).replace(/^#/, "");
  const search = (c: Comic) => `https://www.google.com/search?q=${encodeURIComponent(`${c.Title} ${c.Publisher || ""} Vol ${c.Volume || 1} #${iss(c)} ${String(c.Year || "").slice(0, 4)} fandom comic`)}`;
  return (
    <section className="dfw-qh dfw-st">
      <button className="dfw-qh-hd" onClick={() => setOpen(o => !o)}>
        <span className="dfw-qh-bolt">🧷</span>
        <span style={{ minWidth: 0 }}>
          <span className="dfw-qh-title">Stuck under a link</span>
          <span className="dfw-qh-sub"><b>{n}</b> book{n === 1 ? "" : "s"} in <b>{groups.length}</b> series - the series is linked, but the copy found no page for these issues</span>
        </span>
        <span className="dfw-qh-chev">{open ? "▾" : "▸"}</span>
      </button>
      {open && (
        <div className="dfw-qh-list">
          <div className="dfw-qh-bar"><span>Usually an odd issue (#0, #½, #3.5), a wrong volume or a wrong year. Paste the exact page for each book - or, if the wiki has no page, it goes on Box Day.</span></div>
          {groups.map(gr => (
            <div key={`${gr.title}|${gr.vol}`} className="dfw-st-grp">
              <div className="dfw-st-ghd">{gr.title} <span className="dfw-qh-vol">Vol {gr.vol}</span> · {gr.rows.length} stuck · <a href={gr.link} target="_blank" rel="noreferrer">series link ↗</a></div>
              {gr.rows.map(({ r, ps }) => {
                const c = r.c, key = r.id, v = (draft[key] || "").trim();
                return (
                  <div key={key} className="dfw-qh-row">
                    <CoverImage comic={c} width={40} height={60} style={{ borderRadius: 4, flexShrink: 0 }} />
                    <div className="dfw-qh-body">
                      <div className="dfw-qh-name">#{iss(c)} <span className="dfw-qh-vol">{String(c.Year || "?").slice(0, 4)} · Box {c.Box || "?"}</span></div>
                      <div className="dfw-qh-impact">{ps.map(p => PROBLEM_MAP[p]?.label.toLowerCase() || p).join(" · ")}</div>
                      <div className="dfw-qh-in">
                        <input value={draft[key] || ""} onChange={e => setDraft(d => ({ ...d, [key]: e.target.value }))}
                          onKeyDown={e => { if (e.key === "Enter" && v) onLink(c, key, ps[0], v); }}
                          placeholder={`Fandom page for #${iss(c)} (${String(c.Year || "").slice(0, 4)})`} />
                        <button disabled={!v} onClick={() => onLink(c, key, ps[0], v)}>Save</button>
                        <a href={search(c)} target="_blank" rel="noreferrer">Find ↗</a> <FandomLinks comic={c} small />
                      </div>
                      {onBoxDay && <label className="dfw-qh-boxday"><input type="checkbox" onChange={e => { if (e.target.checked) onBoxDay(c, key, ps[0]); }} /> 📦 Box Day - check with the book in hand</label>}
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

const CHEERS = ["Nice.", "Clean.", "Boom.", "Sorted.", "Another one.", "Smooth.", "Got it."];
export function SessionCheer({ session }: { session: number }) {
  const [shown, setShown] = useState<{ n: number; text: string } | null>(null);
  useEffect(() => {
    if (!session) return;
    const milestone = session === 50 ? "🏆 50 this session. Legendary." : session === 25 ? "🎉 25 this session!" : session === 10 ? "🔥 10 down!" : session === 5 ? "⚡ 5 in a row!" : null;
    setShown({ n: session, text: milestone || `✓ ${CHEERS[session % CHEERS.length]} ${session} this session` });
    const t = setTimeout(() => setShown(null), milestone ? 2600 : 1400);
    return () => clearTimeout(t);
  }, [session]);
  if (!shown) return null;
  return <div key={shown.n} className={`dfw-toast${shown.text.startsWith("✓") ? "" : " dfw-toast-big"}`}>{shown.text}</div>;
}

export const WINS_CSS = `
.dfw-banner{position:relative;overflow:hidden;border-radius:16px;padding:16px 18px;margin-bottom:16px;background:linear-gradient(135deg,rgba(34,197,94,.16),rgba(59,130,246,.12) 55%,rgba(236,72,153,.12));border:1px solid rgba(34,197,94,.45);animation:dfw-in .5s cubic-bezier(.2,.8,.2,1) both}
.dfw-quiet{display:flex;gap:10px;align-items:center;font-size:.86rem;color:var(--muted2,#bbb);background:var(--surface,#1a1a22);border-color:var(--border,#2c2c38)}
.dfw-quiet-ic{font-size:1.2rem}
.dfw-x{position:absolute;top:8px;right:10px;background:none;border:none;color:var(--muted,#888);font-size:1.1rem;cursor:pointer;z-index:2}
.dfw-top{display:flex;gap:14px;align-items:center;position:relative;z-index:1}
.dfw-emoji{font-size:2.6rem;line-height:1;animation:dfw-bounce 1s ease .2s both}
.dfw-n{font-size:clamp(1.4rem,4vw,2rem);font-weight:900;letter-spacing:-.02em;line-height:1.05;background:linear-gradient(90deg,#22c55e,#06b6d4,#a855f7);-webkit-background-clip:text;background-clip:text;color:transparent;font-variant-numeric:tabular-nums}
.dfw-since{font-size:.82rem;color:var(--muted2,#bbb);margin-top:3px}
.dfw-chips{display:flex;gap:6px;flex-wrap:wrap;margin-top:12px;position:relative;z-index:1}
.dfw-chip{font-size:.76rem;font-weight:700;border:1.5px solid;border-radius:999px;padding:2px 10px;background:rgba(255,255,255,.06)}
.dfw-books{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;align-items:center;position:relative;z-index:1}
.dfw-book{position:relative;animation:dfw-pop .45s cubic-bezier(.2,1.4,.4,1) both}
.dfw-tick{position:absolute;right:-5px;bottom:-5px;background:#22c55e;color:#fff;border-radius:50%;width:18px;height:18px;font-size:.7rem;font-weight:900;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 6px rgba(0,0,0,.3)}
.dfw-more{font-size:.8rem;font-weight:700;color:var(--muted2,#bbb)}
.dfw-confetti{position:absolute;inset:0;pointer-events:none}
.dfw-confetti i{position:absolute;top:-10px;width:7px;height:12px;border-radius:2px;opacity:0;animation:dfw-fall 1.8s ease-in forwards}
.dfw-qh{border-radius:14px;border:1.5px solid #f59e0b;background:linear-gradient(135deg,rgba(245,158,11,.12),rgba(236,72,153,.06));margin-bottom:16px;overflow:hidden}
.dfw-qh-hd{width:100%;display:flex;gap:12px;align-items:center;padding:12px 14px;background:none;border:none;cursor:pointer;text-align:left;color:inherit;font:inherit}
.dfw-qh-bolt{font-size:1.6rem}
.dfw-qh-title{display:block;font-weight:900;font-size:1.1rem}
.dfw-qh-sub{display:block;font-size:.8rem;color:var(--muted2,#bbb)}
.dfw-qh-chev{margin-left:auto;color:var(--muted,#888)}
.dfw-qh-list{display:flex;flex-direction:column;border-top:1px solid rgba(245,158,11,.35)}
.dfw-qh-row{display:flex;gap:10px;align-items:flex-start;padding:10px 14px;border-bottom:1px solid var(--border,#2c2c38)}
.dfw-qh-rank{width:22px;height:22px;border-radius:50%;background:#f59e0b;color:#1a1200;font-weight:900;font-size:.78rem;display:flex;align-items:center;justify-content:center;flex-shrink:0;margin-top:2px}
.dfw-qh-body{flex:1;min-width:0}
.dfw-qh-name{font-weight:800;overflow-wrap:anywhere}
.dfw-qh-vol{font-size:.74rem;font-weight:700;color:var(--muted,#888)}
.dfw-qh-impact{font-size:.78rem;color:var(--muted2,#bbb);margin:2px 0 6px}
.dfw-qh-impact b{color:#f59e0b}
.dfw-qh-in{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.dfw-qh-in input{flex:1 1 200px;min-width:0;padding:6px 9px;border-radius:7px;border:1px solid var(--border,#2c2c38);background:var(--bg,#111);color:inherit;font:inherit;font-size:.82rem}
.dfw-qh-in button{padding:6px 12px;border-radius:7px;border:none;background:#22c55e;color:#04210f;font-weight:800;cursor:pointer}
.dfw-qh-in button:disabled{opacity:.4;cursor:default}
.dfw-qh-in a{font-size:.8rem}
.dfw-qh-bar{display:flex;gap:10px;align-items:center;flex-wrap:wrap;padding:10px 14px;border-bottom:1px solid var(--border,#2c2c38);font-size:.78rem;color:var(--muted2,#bbb)}
.dfw-qh-openall{padding:7px 14px;border-radius:999px;border:none;background:#f59e0b;color:#1a1200;font-weight:800;cursor:pointer}
.dfw-qh-guess{font-size:.8rem;margin:-2px 0 6px;overflow-wrap:anywhere}
.dfw-qh-guess a{font-weight:700}
.dfw-qh-use{margin-left:6px;padding:1px 8px;border-radius:999px;border:1px solid #f59e0b;background:none;color:#f59e0b;font-weight:700;font-size:.72rem;cursor:pointer}
.dfw-qh-why{color:var(--muted,#888);font-size:.74rem}
.dfw-qh-wait{color:var(--muted,#888)}
.dfw-st{margin-top:12px}
.dfw-st-grp{border-bottom:1px solid var(--border,#2c2c38)}
.dfw-st-ghd{padding:8px 14px 0;font-weight:800;font-size:.86rem;overflow-wrap:anywhere}
.dfw-st-ghd a{font-weight:600;font-size:.78rem}
.dfw-st .dfw-qh-row{border-bottom:none;padding:8px 14px}
.dfw-qh-foot{font-size:.74rem;color:var(--muted,#888);padding:8px 14px}
.dfw-toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:#16a34a;color:#fff;font-weight:800;padding:9px 18px;border-radius:999px;box-shadow:0 10px 30px rgba(0,0,0,.35);z-index:9999;animation:dfw-toast 1.4s ease both;max-width:calc(100vw - 32px);text-align:center}
.dfw-toast-big{background:linear-gradient(90deg,#f59e0b,#ec4899,#a855f7);font-size:1.05rem;padding:12px 22px;animation-duration:2.6s}
@keyframes dfw-in{from{opacity:0;transform:translateY(-8px) scale(.98)}to{opacity:1;transform:none}}
@keyframes dfw-bounce{0%{transform:scale(.3) rotate(-20deg)}60%{transform:scale(1.25) rotate(8deg)}100%{transform:none}}
@keyframes dfw-pop{from{opacity:0;transform:scale(.4) translateY(10px)}to{opacity:1;transform:none}}
@keyframes dfw-fall{0%{opacity:1;transform:translateY(0) rotate(0)}100%{opacity:0;transform:translateY(160px) rotate(540deg)}}
@keyframes dfw-toast{0%{opacity:0;transform:translate(-50%,16px) scale(.9)}12%{opacity:1;transform:translate(-50%,0) scale(1.05)}20%{transform:translate(-50%,0) scale(1)}85%{opacity:1}100%{opacity:0;transform:translate(-50%,-8px)}}
@media (prefers-reduced-motion:reduce){.dfw-banner,.dfw-book,.dfw-emoji,.dfw-toast,.dfw-confetti i{animation:none!important}.dfw-confetti{display:none}}
`;

// Dec 21 (Robert): the "Foil Cover (verify issue)" books get their own section - they came from one foil-cover haul
// (entries #13620-#13629), the issue number was never written down, and the neighbours in the transcription are the best
// clue to what they are. A Fandom link (issue page) fixes title / issue / volume / year in one go; Box Day if it can't.
export const isFoilCover = (c: Comic) => /foil cover/i.test(String(c.Issue ?? ""));
export function FoilCovers({ rows, all, fixes, onLink, onBoxDay }: {
  rows: Row[]; all: Comic[]; fixes: Map<string, unknown>;
  onLink: (c: Comic, id: string, problem: ProblemId, value: string) => void;
  onBoxDay: (c: Comic, id: string, problem: ProblemId) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const byEntry = useMemo(() => {
    const m = new Map<number, Comic>();
    for (const c of all) { const e = parseInt(String((c as { Entry?: string }).Entry ?? ""), 10); if (e) m.set(e, c); }
    return m;
  }, [all]);
  const left = rows.filter(r => !fixes.has(r.id));
  if (!left.length) return null;
  const ent = (c: Comic) => parseInt(String((c as { Entry?: string }).Entry ?? ""), 10);
  const label = (c?: Comic) => c ? `${c.Title} #${String(c.Issue).replace(/^#/, "")} (${String(c.Year || "?").slice(0, 4)})` : "-";
  const near = (e: number, step: number) => { for (let k = 1; k <= 3; k++) { const c = byEntry.get(e + step * k); if (c && !isFoilCover(c)) return c; } return undefined; };
  return (
    <section className="dfw-qh dfw-foil">
      <button className="dfw-qh-hd" onClick={() => setOpen(o => !o)}>
        <span className="dfw-qh-bolt">✨</span>
        <span style={{ minWidth: 0 }}>
          <span className="dfw-qh-title">Foil covers - which issue?</span>
          <span className="dfw-qh-sub"><b>{left.length}</b> books from one foil haul with no issue number</span>
        </span>
        <span className="dfw-qh-chev">{open ? "▾" : "▸"}</span>
      </button>
      {open && (
        <div className="dfw-qh-list">
          <div className="dfw-qh-bar"><span>These were typed in one block (entries #13620-#13629, the Dec 14 cover-box scrub). Three books in the same
            block were already identified as <b>2026</b> foils (Fury of Firestorm #1, Absolute Wonder Woman #16 Zatanna foil, World's Finest #49),
            so these are most likely 2026 foil variants - the "2024" year is suspect, and the cover artists marked "/ Various" look guessed.
            Paste the Fandom <b>issue</b> page once you know it, or tick Box Day to read it off the book.</span></div>
          {left.map(r => {
            const c = r.c, e = ent(c), v = (draft[r.id] || "").trim();
            const first = (r.problems[0] || "no-cover") as ProblemId;
            const q = `https://www.google.com/search?q=${encodeURIComponent(`${c.Title} foil variant 2026 ${c.Publisher || ""} comic`)}`;
            const fandom = `https://${/marvel/i.test(c.Publisher || "") ? "marvel" : "dc"}.fandom.com/wiki/Special:Search?query=${encodeURIComponent(`${c.Title} 2026 foil`)}`;
            return (
              <div key={r.id} className="dfw-qh-row">
                <CoverImage comic={c} width={44} height={66} style={{ borderRadius: 4, flexShrink: 0 }} />
                <div className="dfw-qh-body">
                  <div className="dfw-qh-name">{c.Title} <span className="dfw-qh-vol">#{e || "?"} · {c.Publisher} · sheet says {String(c.Year || "?").slice(0, 4)} Vol {c.Volume || "?"}</span></div>
                  <div className="dfw-qh-impact">Typed after <b>{label(near(e, -1))}</b> · before <b>{label(near(e, 1))}</b>
                    {c.Cover_Artist ? <> · cover artist on file: {c.Cover_Artist}</> : null}</div>
                  <div className="dfw-qh-in">
                    <input value={draft[r.id] || ""} onChange={ev => setDraft(d => ({ ...d, [r.id]: ev.target.value }))}
                      onKeyDown={ev => { if (ev.key === "Enter" && v) onLink(c, r.id, first, v); }}
                      placeholder="Fandom issue page, e.g. ..._Vol_7_12" />
                    <button disabled={!v} onClick={() => onLink(c, r.id, first, v)}>Save</button>
                    <a href={fandom} target="_blank" rel="noreferrer">Fandom ↗</a>
                    <a href={q} target="_blank" rel="noreferrer">Google ↗</a>
                  </div>
                  <label className="dfw-qh-boxday"><input type="checkbox" onChange={ev => { if (ev.target.checked) onBoxDay(c, r.id, first); }} /> 📦 Box Day - read the issue off the book</label>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

// Dec 21 (Robert, "get Data Fix under 100"): every "Likely variant" book as a cover grid - tick the ones whose shown cover
// is right and save them in one go (the same "✓ Cover's right" answer as the one-by-one button). Untouched books stay.
type VChoice = { artist: string; label: string; image: string; link: string };
export function VariantGrid({ rows, fixes, onConfirm, onPick, onNotThis }: {
  rows: Row[]; fixes: Map<string, unknown>; onConfirm: (c: Comic, id: string) => void;
  onPick?: (c: Comic, id: string, link: string) => void; onNotThis?: (c: Comic, id: string) => void;
}) {
  // Dec 29 (Robert): alternate covers by Ross / Greene / Aja / Nakayama (DNA) / Momoko, from each book's own Fandom page
  // (tools/variant_choices.py -> public/variant_choices.json, keyed by entry #) - tap one to say "my copy is this one"
  const [choices, setChoices] = useState<Record<string, VChoice[]>>({});
  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}variant_choices.json`).then(r => (r.ok ? r.json() : null)).then(j => {
      const m: Record<string, VChoice[]> = {};
      for (const b of (j?.books || []) as { entry: string; variants: VChoice[] }[]) if (b.variants?.length) m[String(b.entry)] = b.variants;
      setChoices(m);
    }).catch(() => {});
  }, []);
  const [open, setOpen] = useState(false);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const left = rows.filter(r => r.problems.includes("likely-variant") && !fixes.has(r.id));
  const flip = (id: string) => setTicked(t => { const n = new Set(t); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  // Dec 28: ticks are only a selection until Save - warn before leaving the page with unsaved ones
  useEffect(() => {
    if (!ticked.size) return;
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", h); return () => window.removeEventListener("beforeunload", h);
  }, [ticked.size]);
  // Dec 29: the "nothing left" exit sits AFTER every hook - "not this cover" clears the whole grid, and an early return
  // above a hook made React run one hook fewer and blank the whole site
  if (!left.length) return null;
  const unticked = left.filter(r => !ticked.has(r.id));
  const notThis = () => {
    if (!onNotThis || !unticked.length) return;
    if (!window.confirm(`Mark the ${unticked.length} UNticked cover${unticked.length === 1 ? "" : "s"} as "not this cover"? They go to Box Day to read the cover in hand${ticked.size ? `, and your ${ticked.size} ticked one${ticked.size === 1 ? " is" : "s are"} saved as "Cover's right"` : ""}.`)) return;
    deliverNow();
    for (const r of left) if (ticked.has(r.id)) onConfirm(r.c, r.id); else onNotThis(r.c, r.id);
    setTicked(new Set());
  };
  const save = () => { deliverNow(); for (const r of left) if (ticked.has(r.id)) onConfirm(r.c, r.id); setTicked(new Set()); };
  return (
    <section className="dfw-qh dfw-vg">
      <button className="dfw-qh-hd" onClick={() => setOpen(o => !o)}>
        <span className="dfw-qh-bolt">🎨</span>
        <span style={{ minWidth: 0 }}>
          <span className="dfw-qh-title">Likely variants - tick the right covers</span>
          <span className="dfw-qh-sub"><b>{left.length}</b> books · tick every cover that matches your copy, then save once</span>
        </span>
        <span className="dfw-qh-chev">{open ? "▾" : "▸"}</span>
      </button>
      {open && (
        <div className="dfw-qh-list">
          <div className="dfw-qh-bar">
            <button className="dfw-qh-openall" disabled={!ticked.size} onClick={save} style={ticked.size ? { animation: "dfw-pulse 1.6s ease-in-out infinite" } : undefined}>💾 Save {ticked.size} &amp; download</button>
            {ticked.size > 0 && <span style={{ fontWeight: 700, color: "#b45309" }}>⚠ {ticked.size} ticked but NOT saved yet - press 💾 Save</span>}
            <button className="dfw-qh-openall" style={{ background: "transparent", color: "inherit", border: "1px solid currentColor" }}
              onClick={() => setTicked(new Set(left.map(r => r.id)))}>Tick all {left.length}</button>
            {onNotThis && unticked.length > 0 && <button className="dfw-qh-openall" style={{ background: "#475569" }} onClick={notThis}>✗ Set {unticked.length} unticked as "not this cover"</button>}
            <span>Wrong cover? Leave it unticked and fix it below with a Fandom link (…?file=&lt;variant&gt;.jpg picks the exact variant).</span>
          </div>
          {/* Dec 29 (Robert): "where is the save button - make it 10 times its size" - a huge bar pinned to the bottom
              of the screen whenever a cover is ticked, so it is always in reach while you scroll the grid */}
          {ticked.size > 0 && (
            <div className="dfw-vg-savebar">
              <button onClick={save}>💾 SAVE {ticked.size} COVER{ticked.size === 1 ? "" : "S"}</button>
              {onNotThis && unticked.length > 0 && <button className="alt" onClick={notThis}>💾 Save + set the other {unticked.length} as "not this cover"</button>}
              <span>ticked but not saved yet - one press saves &amp; downloads them</span>
            </div>
          )}
          <div className="dfw-vg-grid">
            {left.map((r, k) => (
              <button key={`${r.id}|${k}`} className={`dfw-vg-cell${ticked.has(r.id) ? " on" : ""}`} onClick={() => flip(r.id)} title={`${r.c.Title} #${r.c.Issue} - box ${r.c.Box}`}>
                <CoverImage comic={r.c} width={150} height={225} objectFit="contain" style={{ borderRadius: 6 }} titleLink={false} />
                <span className="dfw-vg-t">{ticked.has(r.id) ? "✓ " : ""}{r.c.Title} #{String(r.c.Issue).replace(/^#/, "")}</span>
                <span className="dfw-vg-m">{String(r.c.Year || "").slice(0, 4)} · box {r.c.Box}</span>
                {onPick && (choices[String((r.c as { Entry?: string }).Entry ?? "")] || []).length > 0 && (
                  <span className="dfw-vg-pick" onClick={e => e.stopPropagation()}>
                    {choices[String((r.c as { Entry?: string }).Entry ?? "")].map(v => (
                      <button key={v.link} title={`My copy is the ${v.label} - saves this cover`} onClick={() => { deliverNow(); onPick(r.c, r.id, v.link); }}>
                        <img src={v.image} alt="" loading="lazy" referrerPolicy="no-referrer" />{v.artist.split(" ").pop()}
                      </button>
                    ))}
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

// Dec 21 (Robert): 2025-26 books of yours that Fandom lists with a David Aja / David Nakayama / Alex Ross / Sanford Greene
// VARIANT (public/artist_variants.json, built from the Fandom issue pages). Do you have that variant? One tap saves the
// Fandom link with ?file=<that variant> (the next run sets the cover); "Regular cover" closes it for good.
type ArtistVariant = { artist: string; label: string; image: string; link: string };
type ArtistBook = { id: string; entry: string; title: string; issue: string; vol: string; year: string; box: string; cover_artist: string; page: string; variants: ArtistVariant[] };
export function ArtistVariants({ all, fixes, resolved, onLink, onRegular, onBoxDay }: {
  all: Comic[]; fixes: Map<string, unknown>; resolved: Record<string, string[]>;
  onLink: (c: Comic, id: string, problem: ProblemId, value: string) => void;
  onRegular: (c: Comic, id: string) => void;
  onBoxDay?: (c: Comic, id: string, problem: ProblemId) => void;
}) {
  const [open, setOpen] = useState(false);
  const [books, setBooks] = useState<ArtistBook[]>([]);
  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}artist_variants.json`).then(r => (r.ok ? r.json() : null))
      .then(j => setBooks(Array.isArray(j?.books) ? j.books : [])).catch(() => {});
  }, []);
  const byEntry = useMemo(() => new Map(all.map(c => [String((c as { Entry?: string }).Entry ?? ""), c])), [all]);
  const byId = useMemo(() => new Map(all.map(c => [comicId(c), c])), [all]);
  const left = books.map(b => ({ b, c: (b.entry && byEntry.get(b.entry)) || byId.get(b.id) }))
    .filter((x): x is { b: ArtistBook; c: Comic } => !!x.c)
    .filter(({ b, c }) => { const id = comicId(c); return !fixes.has(id) && ![...(resolved[id] || []), ...(resolved[`#${b.entry}`] || [])].includes("likely-variant"); });
  if (!left.length) return null;
  return (
    <section className="dfw-qh dfw-av">
      <button className="dfw-qh-hd" onClick={() => setOpen(o => !o)}>
        <span className="dfw-qh-bolt">🖌️</span>
        <span style={{ minWidth: 0 }}>
          <span className="dfw-qh-title">Artist variants - Ross · Greene · Aja · Nakayama · Momoko · Clarke · Besch · Finch</span>
          <span className="dfw-qh-sub"><b>{left.length}</b> of your books (2024+, or noted as a variant) also came as one of their variants - which one do you have?</span>
        </span>
        <span className="dfw-qh-chev">{open ? "▾" : "▸"}</span>
      </button>
      {open && (
        <div className="dfw-qh-list">
          {left.map(({ b, c }) => {
            const id = comicId(c);
            return (
              <div key={id} className="dfw-av-row">
                <div className="dfw-av-mine">
                  <CoverImage comic={c} width={70} height={105} style={{ borderRadius: 6 }} titleLink={false} />
                  <span className="dfw-vg-t">{b.title} #{b.issue}</span>
                  <span className="dfw-vg-m">{b.year} · box {b.box}</span>
                  <button className="dfw-av-reg" onClick={() => onRegular(c, id)}>Regular cover</button>
                  {onBoxDay && <label className="dfw-qh-boxday"><input type="checkbox" onChange={e => { if (e.target.checked) onBoxDay(c, id, "likely-variant"); }} /> 📦 Box Day</label>}
                </div>
                <div className="dfw-av-vars">
                  {b.variants.map(v => (
                    <button key={v.link} className="dfw-av-var" onClick={() => onLink(c, id, "likely-variant", v.link)} title={`Use ${v.label} as this book's cover`}>
                      {v.image ? <img src={v.image} alt="" loading="lazy" /> : <span className="dfw-av-noimg">no image</span>}
                      <span className="dfw-vg-t">{v.artist}</span>
                      <span className="dfw-vg-m">{v.label}</span>
                      <span className="dfw-av-have">I have this one</span>
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

// Dec 21 (Robert, P1): "fake dupes" - two DIFFERENT books under one Title + Issue + Year (a link or a fill copied one book's
// data onto another: 1984 Transformers #1 onto the 2023 Skybound #1). public/fake_dupes.json lists every duplicate group
// whose copies contradict themselves. Per copy: paste the right Fandom page (it becomes that book), or "Both are real".
type FDCopy = { entry: string; box: string; vol: string; pub: string; cover: string; cond: string; notes: string; signals: string[] };
type FDGroup = { title: string; issue: string; year: string; tier: string; why: string[]; copies: FDCopy[] };
export function FakeDupes({ all, fixes, resolved, onLink, onReal }: {
  all: Comic[]; fixes: Map<string, unknown>; resolved: Record<string, string[]>;
  onLink: (c: Comic, id: string, problem: ProblemId, value: string) => void;
  onReal: (c: Comic, id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [groups, setGroups] = useState<FDGroup[]>([]);
  const [draft, setDraft] = useState<Record<string, string>>({});
  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}fake_dupes.json`).then(r => (r.ok ? r.json() : null))
      .then(j => setGroups(Array.isArray(j?.groups) ? j.groups : [])).catch(() => {});
  }, []);
  const byEntry = useMemo(() => new Map(all.map(c => [String((c as { Entry?: string }).Entry ?? ""), c])), [all]);
  const done = (c: Comic) => { const id = comicId(c), e = String((c as { Entry?: string }).Entry ?? "");
    return fixes.has(id) || [...(resolved[id] || []), ...(resolved[`#${e}`] || [])].includes("fake-dupe"); };
  const left = groups.map(g => ({ g, cs: g.copies.map(x => ({ x, c: byEntry.get(String(x.entry)) })).filter(y => y.c) as { x: FDCopy; c: Comic }[] }))
    .filter(({ cs }) => cs.length >= 2 && cs.some(({ c }) => !done(c)));
  if (!left.length) return null;
  const strong = left.filter(({ g }) => g.tier === "strong").length;
  return (
    <section className="dfw-qh dfw-fd">
      <button className="dfw-qh-hd" onClick={() => setOpen(o => !o)}>
        <span className="dfw-qh-bolt">⚠️</span>
        <span style={{ minWidth: 0 }}>
          <span className="dfw-qh-title">Fake duplicates? Two different books under one number</span>
          <span className="dfw-qh-sub"><b>{left.length}</b> groups ({strong} strong) - their copies' own notes / box / publisher disagree. Sell nothing here until checked.</span>
        </span>
        <span className="dfw-qh-chev">{open ? "▾" : "▸"}</span>
      </button>
      {open && (
        <div className="dfw-qh-list">
          {left.map(({ g, cs }) => (
            <div key={`${g.title}|${g.issue}|${g.year}`} className="dfw-fd-g">
              <div className="dfw-qh-name">{cs[0].c.Title} #{g.issue} <span className="dfw-qh-vol">{g.year}{g.tier === "strong" ? " · strong" : ""}</span></div>
              {cs.map(({ x, c }) => {
                const id = comicId(c), v = (draft[id] || "").trim();
                return (
                  <div key={x.entry} className={`dfw-fd-c${done(c) ? " ok" : ""}`}>
                    <CoverImage comic={c} width={40} height={60} style={{ borderRadius: 4, flexShrink: 0 }} titleLink={false} />
                    <div className="dfw-qh-body">
                      <div className="dfw-qh-impact"><b>#{x.entry}</b> · box {x.box} · Vol {x.vol} · {x.pub} · cover {x.cover || "?"} · {x.cond || "no grade"}</div>
                      {x.notes && <div className="dfw-fd-n">“{x.notes}”</div>}
                      {x.signals.length > 0 && <div className="dfw-fd-s">⚠ {x.signals.join(" · ")}</div>}
                      {!done(c) && <div className="dfw-qh-in">
                        <input value={draft[id] || ""} onChange={e => setDraft(d => ({ ...d, [id]: e.target.value }))} placeholder="Fandom page for THIS copy" />
                        <button disabled={!v} onClick={() => onLink(c, id, "cover-no-data", v)}>Save</button>
                      </div>}
                    </div>
                  </div>
                );
              })}
              <button className="dfw-av-reg" onClick={() => cs.forEach(({ c }) => onReal(c, comicId(c)))}>✓ Both are the same book - I really have {cs.length}</button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
