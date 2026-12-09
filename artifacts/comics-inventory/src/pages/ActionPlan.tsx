// Action Plan (rebuilt Dec 9). Was "Action Plan v6" from July: hand-typed next steps ("List eBay Phase 1 - photos
// tomorrow AM", "Check Aug 4", a Roy Thomas SS shipped "ahead of Jul 10"). Now it is the live to-do board:
//   - every OPEN ask in public/asks_log.json (the pipeline re-counts the ones with a check on every brb.py run)
//   - the guard reports brb_all writes: creator clashes (7d), pitch flags (7e), stale pages (7f)
// Each card says how many are left and opens the page that clears it. Your status picks are kept (same key).
import { useEffect, useMemo, useState } from "react";
import { navTo } from "@/lib/nav";

export type Status = "not_started" | "started" | "stalled" | "delayed" | "done";
export const STATUS_OPTIONS: { value: Status; label: string; color: string }[] = [
  { value: "not_started", label: "Not started", color: "#6b7280" },
  { value: "started", label: "Started", color: "#1d6fa4" },
  { value: "stalled", label: "Stalled", color: "#d97706" },
  { value: "delayed", label: "Delayed", color: "#c2410c" },
  { value: "done", label: "Done ✓", color: "#16a34a" },
];
export const LS_KEY = "brbActionStatus";
export function loadStatuses(): Record<string, Status> { try { return JSON.parse(localStorage.getItem(LS_KEY) || "{}"); } catch { return {}; } }
export function saveStatuses(s: Record<string, Status>) { try { localStorage.setItem(LS_KEY, JSON.stringify(s)); } catch { /* ignore */ } }

type Ask = { ask: string; status: string; note?: string; live?: string; tab?: string; date?: string };
type Card = { id: string; title: string; detail: string; count: number | null; tab: string; source: string; date?: string };
const BASE = import.meta.env.BASE_URL?.replace(/\/$/, "") ?? "";
const get = (f: string) => fetch(`${BASE}/${f}`).then(r => (r.ok ? r.json() : null)).catch(() => null);

const CSS = `
.ap{max-width:1000px;margin:0 auto;padding:0 16px 56px}
.ap-hero{padding:22px 0 6px}.ap-hero h2{margin:0}.ap-hero p{margin:4px 0 0;color:var(--muted2);font-size:.88rem}
.ap-bar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:14px 0 10px}
.ap-pill{border:1.5px solid var(--border);background:var(--surface);border-radius:999px;padding:6px 12px;cursor:pointer;font-weight:600;color:var(--muted2)}
.ap-pill.on{background:var(--text);color:var(--surface);border-color:var(--text)}
.ap-prog{flex:1 1 160px;height:8px;border-radius:999px;background:var(--border);overflow:hidden}.ap-prog i{display:block;height:100%;background:#16a34a}
.ap-list{display:grid;gap:10px}
.ap-card{background:var(--surface);border:1.5px solid var(--border);border-left:5px solid var(--sc);border-radius:12px;padding:12px 14px;min-width:0}
.ap-top{display:flex;gap:10px;align-items:baseline;flex-wrap:wrap}
.ap-top b{font-size:1rem;flex:1 1 220px;overflow-wrap:anywhere}
.ap-n{font-weight:800;font-size:1.2rem;font-variant-numeric:tabular-nums}
.ap-d{font-size:.8rem;color:var(--muted2);margin:4px 0 8px;overflow-wrap:anywhere}
.ap-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center;font-size:.8rem}
.ap-row select{border:1.5px solid var(--border);border-radius:8px;padding:4px 6px;background:var(--surface);color:var(--text)}
.ap-go{border:0;border-radius:999px;padding:6px 12px;font-weight:600;cursor:pointer;background:var(--red);color:#fff;margin-left:auto}
.ap-src{color:var(--muted2)}
`;

export default function ActionPlan() {
  const [asks, setAsks] = useState<Ask[] | null>(null);
  const [rep, setRep] = useState<Record<string, unknown>>({});
  const [st, setSt] = useState<Record<string, Status>>(loadStatuses);
  const [filter, setFilter] = useState<"open" | "all">("open");
  useEffect(() => saveStatuses(st), [st]);
  useEffect(() => {
    get("asks_log.json").then(d => setAsks(Array.isArray(d?.items) ? d.items : []));
    Promise.all(["creator_clashes.json", "pitch_flags.json", "page_freshness.json"].map(get))
      .then(([cc, pf, fr]) => setRep({ cc, pf, fr }));
  }, []);

  const cards = useMemo<Card[]>(() => {
    const out: Card[] = [];
    const items = (x: unknown) => (Array.isArray(x) ? x : Array.isArray((x as { items?: unknown[] })?.items) ? (x as { items: unknown[] }).items : null);
    const cc = items(rep.cc) as { kind: string }[] | null, pf = items(rep.pf), fr = items(rep.fr);
    if (cc) out.push({ id: "g:cc", title: "Creators that belong to another book", source: "creator guard · brb_all 7d", tab: "datafix",
      count: cc.filter(x => x.kind === "both").length, detail: `${cc.length} flagged (${cc.filter(x => x.kind === "both").length} with both writer and artist wrong) - Claude turns these into fix lists.` });
    if (pf) out.push({ id: "g:pf", title: "Whatnot pitches that describe another book", source: "pitch guard · brb_all 7e", tab: "datafix",
      count: pf.length, detail: "Copied first-appearance claims, series that started after the book, creators not on the book." });
    if (fr) out.push({ id: "g:fr", title: "Pages still holding hand-typed data", source: "page freshness · brb_all 7f", tab: "sitemap",
      count: fr.length, detail: (fr as { page: string }[]).map(x => x.page.replace(".tsx", "")).join(", ") || "None - every page is live." });
    for (const a of asks || []) if (a.status === "open")
      out.push({ id: `a:${a.ask}`, title: a.ask, detail: [a.live, a.note].filter(Boolean).join(" · "), source: `asks log${a.date ? " · " + a.date : ""}`,
                 tab: a.tab || "datafix", count: a.live ? Number((a.live.match(/^(\d+)/) || [])[1] ?? NaN) : null, date: a.date });
    return out.map(c => ({ ...c, count: c.count != null && isNaN(c.count) ? null : c.count }));
  }, [asks, rep]);
  const statusOf = (c: Card): Status => (c.count === 0 ? "done" : st[c.id] ?? "not_started");
  const shown = cards.filter(c => filter === "all" || statusOf(c) !== "done")
    .sort((a, b) => (b.count ?? -1) - (a.count ?? -1));
  const done = cards.filter(c => statusOf(c) === "done").length;

  return (
    <div className="ap">
      <style>{CSS}</style>
      <div className="ap-hero">
        <h2>Action Plan</h2>
        <p>Live to-do board: every open ask plus what the pipeline's guards found on the last run. Counts update on every deploy; a card at 0 ticks itself off.</p>
      </div>
      <div className="ap-bar">
        <button className={`ap-pill${filter === "open" ? " on" : ""}`} onClick={() => setFilter("open")}>Open</button>
        <button className={`ap-pill${filter === "all" ? " on" : ""}`} onClick={() => setFilter("all")}>All</button>
        <span className="ap-src">{done} / {cards.length} done</span>
        <span className="ap-prog"><i style={{ width: `${(100 * done) / (cards.length || 1)}%` }} /></span>
      </div>
      {asks === null && <p className="ap-src">Loading…</p>}
      <div className="ap-list">
        {shown.map(c => {
          const s = statusOf(c), col = STATUS_OPTIONS.find(o => o.value === s)!.color;
          return (
            <div key={c.id} className="ap-card" style={{ ["--sc" as string]: col }}>
              <div className="ap-top"><b>{c.title}</b>{c.count != null && <span className="ap-n">{c.count.toLocaleString()}</span>}</div>
              {c.detail && <div className="ap-d">{c.detail}</div>}
              <div className="ap-row">
                <select value={s} disabled={c.count === 0} onChange={e => setSt(x => ({ ...x, [c.id]: e.target.value as Status }))} aria-label="Status">
                  {STATUS_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
                <span className="ap-src">{c.source}</span>
                <button className="ap-go" onClick={() => navTo(c.tab)}>Open →</button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
