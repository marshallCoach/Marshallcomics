// Calendar (rebuilt Dec 9). Was ~30 hand-typed mid-2026 events (Whatnot shows built from the May import, a Priest
// "Tales of Suspense mini" show, Terrificon prep). Now every entry comes from data that updates itself:
//   new      - upcoming issues of your pull titles (public/dc_solicits.json + image_solicits.json, refreshed by
//              brb_dc_solicits.py / brb_image_solicits.py)
//   on sale  - books you own, on the day they hit shelves (Pub_Date in the inventory)
//   show     - SUGGESTED Whatnot Wednesdays, each paired with a live show concept (lib/selling.ts)
//   event    - NYCC 2026: Robert attends Friday Oct 9 + Saturday Oct 10 (CLAUDE.md, confirmed)
import { useEffect, useMemo, useState } from "react";
import { DATA, type Comic } from "@/data/data";
import { navTo } from "@/lib/nav";
import { money } from "@/lib/priceTrend";
import { buildShows, bookLabel } from "@/lib/selling";

type Kind = "new" | "onsale" | "show" | "event";
type Item = { date: string; kind: Kind; title: string; sub?: string; url?: string; cover?: string; tab?: string };
interface CalEvent { Type: string; Date: string; Theme: string; Books: string; Revenue: string; Prep: string; sortDate: number; }

const KIND: Record<Kind, { label: string; icon: string; color: string }> = {
  new:    { label: "New release",          icon: "🆕", color: "#6d5dfc" },
  onsale: { label: "Your book hit shelves", icon: "📚", color: "#0ea5e9" },
  show:   { label: "Whatnot (suggested)",  icon: "📺", color: "#16a34a" },
  event:  { label: "Event",                icon: "🎤", color: "#db2777" },
};
const BASE = import.meta.env.BASE_URL?.replace(/\/$/, "") ?? "";
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const TODAY = iso(new Date());
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** The next `n` Wednesdays from today, each with a live show concept (rotating through the list). */
function suggestedShows(n = 6): Item[] {
  const shows = buildShows(DATA.comics as Comic[]);
  if (!shows.length) return [];
  const d = new Date(); d.setDate(d.getDate() + ((3 - d.getDay() + 7) % 7 || 7));
  return Array.from({ length: n }, (_, i) => {
    const s = shows[i % shows.length], day = new Date(d); day.setDate(d.getDate() + i * 7);
    return { date: iso(day), kind: "show" as const, title: `${s.emoji} ${s.title}`, tab: "showplanner",
             sub: `Anchor: ${bookLabel(s.anchor)} · ${s.books.length} books · ${money(s.total)} at today's prices` };
  });
}
const EVENTS: Item[] = [
  { date: "2026-10-09", kind: "event", title: "NYCC - Friday", sub: "Miller / Ewing / Snyder-Dragotta-Martin signings", tab: "nycc" },
  { date: "2026-10-10", kind: "event", title: "NYCC - Saturday", sub: "Jim Lee signing; CGC submission before leaving", tab: "nycc" },
];

/** Upcoming schedule for the home page (Summary): the suggested Whatnot shows, in its CalEvent shape. */
export const CALENDAR_EVENTS: CalEvent[] = suggestedShows().map(s => {
  const [y, m, d] = s.date.split("-").map(Number);
  return { Type: "🟢 WHATNOT SHOW", Date: `${MONTHS[m - 1].slice(0, 3)} ${d}, ${y}`, Theme: `Suggested: ${s.title.replace(/^\S+\s/, "")}`,
           Books: s.sub || "", Revenue: "", Prep: "Built from today's shelves - see Whatnot Shows", sortDate: y * 10000 + m * 100 + d };
});

const CSS = `
.cl{max-width:1100px;margin:0 auto;padding:0 16px 56px}
.cl-hero{padding:22px 0 8px}.cl-hero h2{margin:0}.cl-hero p{margin:4px 0 0;color:var(--muted2);font-size:.88rem}
.cl-legend{display:flex;gap:8px;flex-wrap:wrap;margin:10px 0}
.cl-leg{font-size:.78rem;border-radius:999px;padding:4px 10px;border:1.5px solid var(--border);background:var(--surface);cursor:pointer;color:var(--text)}
.cl-leg.off{opacity:.4}
.cl-nav{display:flex;align-items:center;gap:10px;margin:8px 0}
.cl-nav b{font-size:1.3rem;letter-spacing:-.02em;flex:1}
.cl-nav button{border:1.5px solid var(--border);background:var(--surface);border-radius:999px;padding:6px 12px;cursor:pointer;color:var(--text)}
.cl-grid{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:4px}
.cl-dow{font-size:.72rem;color:var(--muted2);text-align:center;padding:4px 0;font-weight:600}
.cl-day{min-height:84px;border:1.5px solid var(--border);border-radius:10px;background:var(--surface);padding:5px;cursor:pointer;min-width:0;
  text-align:left;color:var(--text);display:flex;flex-direction:column;gap:3px}
.cl-day.out{opacity:.35}.cl-day.today{border-color:var(--red)}.cl-day.sel{box-shadow:0 0 0 2px var(--text)}
.cl-n{font-size:.78rem;font-weight:700}.cl-day.today .cl-n{color:var(--red)}
.cl-chip{font-size:.66rem;border-radius:5px;padding:1px 4px;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cl-dots{display:none;gap:3px;flex-wrap:wrap}.cl-dot{width:7px;height:7px;border-radius:50%}
.cl-panel{margin-top:16px;background:var(--surface);border:1.5px solid var(--border);border-radius:14px;padding:14px}
.cl-panel h3{margin:0 0 8px;font-size:1rem}
.cl-it{display:flex;gap:10px;align-items:flex-start;padding:8px 0;border-top:1px solid var(--border);min-width:0}
.cl-it img{width:40px;height:60px;object-fit:contain;border-radius:4px;flex-shrink:0}
.cl-ic{font-size:1.2rem;width:40px;text-align:center;flex-shrink:0}
.cl-it div{min-width:0}.cl-it b{overflow-wrap:anywhere}.cl-it small{display:block;color:var(--muted2);overflow-wrap:anywhere}
.cl-it a,.cl-it button{font-size:.78rem}.cl-it button{background:none;border:0;padding:0;color:var(--red);cursor:pointer;text-decoration:underline}
@media (max-width:620px){.cl-day{min-height:52px;padding:4px}.cl-chip{display:none}.cl-dots{display:flex}}
`;

export default function Calendar() {
  const [sol, setSol] = useState<Item[]>([]);
  const [off, setOff] = useState<Set<Kind>>(new Set());
  const now = new Date();
  const [ym, setYm] = useState({ y: now.getFullYear(), m: now.getMonth() });
  const [sel, setSel] = useState<string>(TODAY);

  useEffect(() => {   // pull-title releases (DC + Image solicits the pipeline refreshes)
    Promise.all(["dc_solicits.json", "image_solicits.json"].map(f => fetch(`${BASE}/${f}`).then(r => (r.ok ? r.json() : null)).catch(() => null)))
      .then(ds => setSol(ds.flatMap(d => [...(d?.items || []), ...(d?.ahead || [])])
        .filter((x: { date?: string }) => /^\d{4}-\d\d-\d\d$/.test(x.date || ""))
        .map((x: { date: string; series: string; issue: string; url?: string; cover?: string; blurb?: string }) =>
          ({ date: x.date, kind: "new" as const, title: `${x.series} #${x.issue}`, url: x.url, cover: x.cover, sub: x.blurb?.slice(0, 160) }))));
  }, []);

  const all = useMemo(() => {
    const own: Item[] = [];
    for (const c of DATA.comics as Comic[]) {
      const p = String(c.Pub_Date || "");
      if (/^\d{4}-\d\d-\d\d$/.test(p) && !p.endsWith("-00")) own.push({ date: p, kind: "onsale", title: bookLabel(c), sub: `Box ${c.Box}` });
    }
    return [...sol, ...own, ...suggestedShows(), ...EVENTS].filter(i => !off.has(i.kind));
  }, [sol, off]);
  const byDay = useMemo(() => {
    const m = new Map<string, Item[]>();
    for (const i of all) (m.get(i.date) ?? m.set(i.date, []).get(i.date)!).push(i);
    return m;
  }, [all]);

  const first = new Date(ym.y, ym.m, 1), start = new Date(first); start.setDate(1 - first.getDay());
  const cells = Array.from({ length: 42 }, (_, i) => { const d = new Date(start); d.setDate(start.getDate() + i); return d; });
  const shift = (k: number) => setYm(({ y, m }) => { const d = new Date(y, m + k, 1); return { y: d.getFullYear(), m: d.getMonth() }; });
  const upcoming = all.filter(i => i.date >= TODAY).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 12);
  const dayItems = byDay.get(sel) || [];
  const fmt = (s: string) => { const [y, m, d] = s.split("-").map(Number); return `${MONTHS[m - 1]} ${d}, ${y}`; };

  const Row = ({ i }: { i: Item }) => (
    <div className="cl-it">
      {i.cover ? <img src={i.cover} alt="" loading="lazy" onError={e => ((e.target as HTMLImageElement).style.display = "none")} />
               : <span className="cl-ic">{KIND[i.kind].icon}</span>}
      <div>
        <b>{i.title}</b>
        <small>{KIND[i.kind].label}{i.date !== sel ? ` · ${fmt(i.date)}` : ""}{i.sub ? ` · ${i.sub}` : ""}</small>
        {i.url && <a href={i.url} target="_blank" rel="noreferrer">Solicit ↗</a>}
        {i.tab && <button onClick={() => navTo(i.tab!)}>Open →</button>}
      </div>
    </div>
  );

  return (
    <div className="cl">
      <style>{CSS}</style>
      <div className="cl-hero">
        <h2>Calendar</h2>
        <p>Live: new issues of your pull titles, the days your books hit shelves, NYCC, and suggested Whatnot Wednesdays
          built from today's shelves. Tap a day.</p>
      </div>
      <div className="cl-legend">
        {(Object.keys(KIND) as Kind[]).map(k => (
          <button key={k} className={`cl-leg${off.has(k) ? " off" : ""}`} style={{ borderColor: KIND[k].color }}
            onClick={() => setOff(o => { const n = new Set(o); n.has(k) ? n.delete(k) : n.add(k); return n; })}>
            {KIND[k].icon} {KIND[k].label}
          </button>
        ))}
      </div>
      <div className="cl-nav">
        <button onClick={() => shift(-1)} aria-label="Previous month">‹</button>
        <b>{MONTHS[ym.m]} {ym.y}</b>
        <button onClick={() => { setYm({ y: now.getFullYear(), m: now.getMonth() }); setSel(TODAY); }}>Today</button>
        <button onClick={() => shift(1)} aria-label="Next month">›</button>
      </div>
      <div className="cl-grid">
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map(d => <div key={d} className="cl-dow">{d}</div>)}
        {cells.map(d => {
          const k = iso(d), its = byDay.get(k) || [];
          const kinds = [...new Set(its.map(i => i.kind))];
          return (
            <button key={k} className={`cl-day${d.getMonth() !== ym.m ? " out" : ""}${k === TODAY ? " today" : ""}${k === sel ? " sel" : ""}`}
              onClick={() => setSel(k)} aria-label={`${fmt(k)}: ${its.length} items`}>
              <span className="cl-n">{d.getDate()}</span>
              {kinds.slice(0, 3).map(kd => {
                const n = its.filter(i => i.kind === kd).length;
                return <span key={kd} className="cl-chip" style={{ background: KIND[kd].color }}>
                  {KIND[kd].icon} {n > 1 ? `${n}` : its.find(i => i.kind === kd)!.title}</span>;
              })}
              <span className="cl-dots">{kinds.map(kd => <span key={kd} className="cl-dot" style={{ background: KIND[kd].color }} />)}</span>
            </button>
          );
        })}
      </div>
      <div className="cl-panel">
        <h3>{fmt(sel)}{sel === TODAY ? " · today" : ""}</h3>
        {dayItems.length ? dayItems.slice(0, 60).map((i, n) => <Row key={n} i={i} />) : <small style={{ color: "var(--muted2)" }}>Nothing on this day.</small>}
        {dayItems.length > 60 && <small>+ {dayItems.length - 60} more</small>}
      </div>
      <div className="cl-panel">
        <h3>Up next</h3>
        {upcoming.length ? upcoming.map((i, n) => <Row key={n} i={i} />) : <small style={{ color: "var(--muted2)" }}>Nothing scheduled yet.</small>}
      </div>
    </div>
  );
}
