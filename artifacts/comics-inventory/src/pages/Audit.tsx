// 🧭 Audit (Dec 12) - one conclusive list of every audit finding, built by tools/audit_build.py
// (public/audit_findings.json). Robert: "one conclusive list on another data fix page" and "prioritize at the top
// actions where multiple books can be cleared at once". Read-only: fixes still go through y-gated fix lists.
import { useEffect, useMemo, useState } from "react";
import { DATA, type Comic } from "@/data/data";
import ComicDrawer, { type DrawerComic } from "@/components/ComicDrawer";
import { navTo } from "@/lib/nav";

const BASE = import.meta.env.BASE_URL?.replace(/\/$/, "") ?? "";
type Row = { sec: string; title: string; issue: string; vol: string; year: string; box: string; entry: string;
  finding: string; answer: string; conf: number; action: string; group: string; priority?: number };
type Summary = { built: string; counts: Record<string, number>; actions: [string, number, number][];
  gaps: { isolated_short: number; explained: number; filled_by_fix_lists: number; open: number };
  hot_months: [string, number][]; boxes: [string, number][] };

const SECS: [string, string, string][] = [
  ["ready", "✅ Fix list ready", "Written and waiting for your y - one command applies them"],
  ["missing", "🕳️ Missing from a run", "A hole in a run you pulled - likely never transcribed. Look in the box first, then buy"],
  ["datafix", "🧩 Data Fix: why + best guess", "Each stuck book's root cause and the most likely real book"],
  ["boxday", "📦 Box Day: likely answers", "Every open Box Day question with what the data says"],
  ["tabs", "📑 Sheet tabs", "Your side tabs vs the inventory: same book twice in one box, cover-project books never typed, forced duplicates"],
    ["fastfix", "⚡ New in Fix mode", "Fandom-checked - One-key in Fix mode"],
];
const pct = (c: number) => `${Math.round(c * 100)}%`;
const tone = (c: number) => (c >= 0.8 ? "hi" : c >= 0.6 ? "mid" : "lo");

export default function Audit() {
  const [data, setData] = useState<{ summary: Summary; items: Row[] } | null>(null);
  const [sec, setSec] = useState<string>(() => sessionStorage.getItem("brbAuditSec") || "all");
  const [q, setQ] = useState("");
  const [shown, setShown] = useState(60);
  const [drawer, setDrawer] = useState<DrawerComic | null>(null);
  useEffect(() => { fetch(`${BASE}/audit_findings.json`).then(r => (r.ok ? r.json() : null)).then(setData).catch(() => setData(null)); }, []);
  useEffect(() => { try { sessionStorage.setItem("brbAuditSec", sec); } catch { /* */ } setShown(60); }, [sec, q]);

  const rows = useMemo(() => {
    if (!data) return [];
    const s = q.trim().toLowerCase();
    return data.items
      .filter(r => sec === "all" || r.sec === sec)
      .filter(r => !s || `${r.title} ${r.issue} ${r.box} ${r.finding} ${r.answer} ${r.group}`.toLowerCase().includes(s))
      .sort((a, b) => SECS.findIndex(x => x[0] === a.sec) - SECS.findIndex(x => x[0] === b.sec) || (b.priority ?? 0) - (a.priority ?? 0) || b.conf - a.conf);
  }, [data, sec, q]);

  const open = (r: Row) => {
    const e = (r.entry || "").split(" / ")[0].trim();      // missing issues carry their run neighbours' entries
    const c = (DATA.comics as Comic[]).find(x => (e && String((x as { Entry?: string }).Entry) === e)
      || (x.Title === r.title && String(x.Issue) === r.issue && String(x.Volume || "1") === (r.vol || "1")));
    if (c) setDrawer(c as unknown as DrawerComic);
  };

  if (!data) return <div className="au"><style>{CSS}</style><h1 className="au-h">🧭 Audit</h1><p className="au-sub">Loading…</p></div>;
  const S = data.summary;
  return (
    <div className="au">
      <style>{CSS}</style>
      <h1 className="au-h">🧭 Audit</h1>
      <p className="au-sub">Every check from {S.built} in one list: pattern breaks, missed transcriptions, Data Fix root causes and Box Day odds.
        Nothing here changes your sheet - fixes still go through y-gated fix lists.</p>

      <section className="au-card">
        <h2>Do these first - one action clears many books</h2>
        <ol className="au-acts">
          {S.actions.slice(0, 12).map(([label, n, c]) => (
            <li key={label}><b>{n}</b><span>{label}</span><em className={`au-c ${tone(c)}`}>{pct(c)}</em></li>
          ))}
        </ol>
        <p className="au-note">Ranked by books cleared × confidence. Fix lists run from the command Claude gives you; Box Day items need the book in hand.</p>
      </section>

      <section className="au-card">
        <h2>Did a whole week go untyped?</h2>
        <p className="au-note">{S.gaps.isolated_short} one-to-three-issue holes in runs you pulled · {S.gaps.explained} explained (typo / other spelling / mis-titled) ·
          {" "}{S.gaps.filled_by_fix_lists} filled by today's fix lists · <b>{S.gaps.open} open</b>. Months where many titles miss an issue at once:</p>
        <div className="au-months">
          {S.hot_months.map(([m, n]) => <button key={m} className="au-m" onClick={() => { setSec("missing"); setQ(m); }}><b>{m}</b><span>{n} holes</span></button>)}
        </div>
        <p className="au-note">Boxes with the most holes: {S.boxes.slice(0, 6).map(([b, n]) => `${b.startsWith("UNKNOWN") ? "UNKNOWN" : `Box ${b}`} (${n})`).join(" · ")}</p>
      </section>

      <div className="au-chips">
        <button className={`au-chip${sec === "all" ? " on" : ""}`} onClick={() => setSec("all")}>All {data.items.length}</button>
        {SECS.map(([id, label]) => <button key={id} className={`au-chip${sec === id ? " on" : ""}`} onClick={() => setSec(id)}>{label} {S.counts[id] || 0}</button>)}
      </div>
      {sec !== "all" && <p className="au-note">{SECS.find(x => x[0] === sec)?.[2]}{sec === "fastfix" && <> · <button className="au-link" onClick={() => navTo("fixmode")}>open Fix mode →</button></>}</p>}
      <input className="au-q" value={q} onChange={e => setQ(e.target.value)} placeholder="Search title, box, month (2026-07)…" />
      <p className="au-note">{rows.length} rows</p>

      <ul className="au-list">
        {rows.slice(0, shown).map((r, i) => (
          <li key={`${r.sec}-${r.title}-${r.issue}-${r.box}-${i}`} className="au-row" onClick={() => open(r)}>
            <div className="au-top">
              <span className="au-t">{r.title}{r.issue ? ` #${r.issue}` : ""}{r.vol ? <small> Vol {r.vol}</small> : null}</span>
              <em className={`au-c ${tone(r.conf)}`}>{pct(r.conf)}</em>
            </div>
            <div className="au-meta">{[r.year, r.box && (r.box.startsWith("UNKNOWN") ? "UNKNOWN" : `Box ${r.box}`), r.entry && `entry ${r.entry}`].filter(Boolean).join(" · ")}</div>
            <div className="au-f">{r.finding}</div>
            <div className="au-a">→ {r.answer}</div>
            <div className="au-do">{r.action}</div>
          </li>
        ))}
      </ul>
      {rows.length > shown && <button className="au-more" onClick={() => setShown(n => n + 120)}>Show more ({rows.length - shown} left)</button>}
      <ComicDrawer comic={drawer} onClose={() => setDrawer(null)} />
    </div>
  );
}

const CSS = `
.au{max-width:860px;margin:0 auto;padding:16px;box-sizing:border-box}
.au-h{margin:0;font-size:1.5rem;font-weight:800}
.au-sub,.au-note{font-size:.84rem;color:var(--muted,#6e6e73);margin:6px 0;overflow-wrap:anywhere}
.au-card{border:1px solid var(--border,#e5e5e5);border-radius:14px;padding:12px 14px;margin:12px 0;background:var(--card,#fff)}
.au-card h2{margin:0 0 8px;font-size:1rem;font-weight:800}
.au-acts{margin:0;padding:0;list-style:none;display:grid;gap:6px}
.au-acts li{display:grid;grid-template-columns:44px 1fr auto;gap:8px;align-items:center;font-size:.86rem}
.au-acts b{font-size:1.1rem;font-weight:800;text-align:right}
.au-acts span{overflow-wrap:anywhere}
.au-c{font-style:normal;font-weight:800;font-size:.75rem;border-radius:999px;padding:2px 8px;white-space:nowrap}
.au-c.hi{background:#dcfce7;color:#166534}.au-c.mid{background:#fef3c7;color:#92400e}.au-c.lo{background:#fee2e2;color:#991b1b}
.au-months{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0}
.au-m{border:1px solid var(--border,#ddd);background:transparent;border-radius:10px;padding:6px 10px;font:inherit;cursor:pointer;display:flex;flex-direction:column;align-items:flex-start}
.au-m b{font-size:.85rem}.au-m span{font-size:.72rem;color:var(--muted,#6e6e73)}
.au-chips{display:flex;flex-wrap:wrap;gap:6px;margin:12px 0 6px}
.au-chip{border:1px solid var(--border,#ddd);background:transparent;border-radius:999px;padding:6px 12px;font:inherit;font-size:.8rem;cursor:pointer}
.au-chip.on{background:#111;color:#fff;border-color:#111}
.au-q{width:100%;box-sizing:border-box;border:1px solid var(--border,#ddd);border-radius:10px;padding:9px 12px;font:inherit;margin:6px 0}
.au-list{list-style:none;margin:0;padding:0;display:grid;gap:8px}
.au-row{border:1px solid var(--border,#e5e5e5);border-radius:12px;padding:10px 12px;cursor:pointer;background:var(--card,#fff);min-width:0}
.au-top{display:flex;justify-content:space-between;gap:8px;align-items:flex-start}
.au-t{font-weight:800;font-size:.95rem;overflow-wrap:anywhere;min-width:0}.au-t small{font-weight:500;color:var(--muted,#6e6e73)}
.au-meta{font-size:.75rem;color:var(--muted,#6e6e73);margin-top:2px}
.au-f{font-size:.82rem;margin-top:4px;overflow-wrap:anywhere}
.au-a{font-size:.84rem;font-weight:700;margin-top:4px;overflow-wrap:anywhere}
.au-do{font-size:.74rem;color:#0e7490;font-weight:700;margin-top:4px;overflow-wrap:anywhere}
.au-more{margin:12px 0;border:0;border-radius:999px;padding:9px 16px;font:inherit;font-weight:700;background:#111;color:#fff;cursor:pointer}
.au-link{border:0;background:none;color:#0e7490;font:inherit;font-weight:700;cursor:pointer;padding:0}
`;
