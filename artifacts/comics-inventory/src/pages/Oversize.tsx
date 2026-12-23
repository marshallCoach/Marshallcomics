// Dec 23 (Robert): Oversize - every box that is over capacity or over 180 books, as big phone-readable cards,
// grouped by where it sits in the house, top floor first. Tick "Checked & verified" and the card drops to the
// bottom; if the box's count changes after you checked it, it comes back up to be looked at again.
import { useMemo, useState } from "react";
import { DATA } from "@/data/data";
import { capOf } from "@/lib/boxes";

const LS = "brbOversizeChecked_v1";
const NEAR = 180;                       // the old Box View "Oversize" line - nearly full, worth a look
type Check = { at: string; count: number };
const load = (): Record<string, Check> => { try { return JSON.parse(localStorage.getItem(LS) || "{}"); } catch { return {}; } };

// Top of the house to the bottom. The Boiler Room sits after the basement front shelves. Unknown = last.
const FLOORS: { key: RegExp; name: string; floor: string }[] = [
  { key: /Top Shelf/i, name: "Bedroom top shelf", floor: "Upstairs" },
  { key: /^Bedroom/i, name: "Bedroom", floor: "Upstairs" },
  { key: /^Basement Front A/i, name: "Front shelf A", floor: "Basement" },
  { key: /^Basement Front B/i, name: "Front shelf B", floor: "Basement" },
  { key: /^Basement Front C/i, name: "Front shelf C", floor: "Basement" },
  { key: /^Boiler Room/i, name: "Boiler room", floor: "Basement" },
];
const placeOf = (loc: string) => {
  const i = FLOORS.findIndex(f => f.key.test(loc || ""));
  return i < 0 ? { i: FLOORS.length, name: "No location yet", floor: "Unknown" } : { i, ...FLOORS[i] };
};

type Row = { num: string; box: string; count: number; cap: number; keys: number; signed: number; years: string;
             label: string; first: string; last: string; loc: string; code: string; place: ReturnType<typeof placeOf> };

export default function Oversize({ onNavigate }: { onNavigate?: (tab: string, params?: { box?: string }) => void } = {}) {
  const [checked, setChecked] = useState<Record<string, Check>>(load);
  const rows = useMemo<Row[]>(() => DATA.boxes.flatMap(b => {
    const box = String(b.Num).replace(/^BOX\s*/i, "").trim().replace(/^0+(?=\d)/, "");
    if (!/^\d+$/.test(box)) return [];
    const count = Number(b.Comics) || 0, cap = capOf(box);
    if (count <= cap && count <= NEAR) return [];
    return [{ num: b.Num, box, count, cap, keys: Number(b.Keys) || 0, signed: Number(b.Signed) || 0, years: b.YearRange || "",
              label: b.Label || "", first: b.FirstBook || "", last: b.LastBook || "", loc: b.Location || "",
              code: b.Code || "", place: placeOf(b.Location || "") }];
  }), []);

  const isDone = (r: Row) => checked[r.box] && checked[r.box].count === r.count;
  const toggle = (r: Row) => {
    const next = { ...checked };
    if (isDone(r)) delete next[r.box]; else next[r.box] = { at: new Date().toISOString().slice(0, 10), count: r.count };
    setChecked(next);
    try { localStorage.setItem(LS, JSON.stringify(next)); } catch { /* private mode - still works this visit */ }
  };

  const order = (a: Row, b: Row) => a.place.i - b.place.i || a.code.localeCompare(b.code, undefined, { numeric: true }) || +a.box - +b.box;
  const open = rows.filter(r => !isDone(r)).sort(order);
  const done = rows.filter(isDone).sort(order);
  const groups: { name: string; floor: string; rows: Row[] }[] = [];
  for (const r of open) {
    const g = groups[groups.length - 1];
    if (g && g.name === r.place.name) g.rows.push(r); else groups.push({ name: r.place.name, floor: r.place.floor, rows: [r] });
  }
  const over = rows.filter(r => r.count > r.cap).length;

  const card = (r: Row) => {
    const pct = Math.min(100, Math.round((r.count / r.cap) * 100));
    const isOver = r.count > r.cap;
    const tick = isDone(r);
    const was = checked[r.box];
    return (
      <div key={r.box} className={`os-card${isOver ? " over" : ""}${tick ? " done" : ""}`}>
        <div className="os-top">
          <div className="os-num">Box {r.box}</div>
          <div className={`os-badge${isOver ? " over" : ""}`}>{isOver ? `${r.count - r.cap} over` : "Nearly full"}</div>
        </div>
        <div className="os-count"><b>{r.count}</b> / {r.cap} books</div>
        <div className="os-bar"><span style={{ width: `${pct}%` }} /></div>
        <div className="os-where">📍 {r.code || "No spot yet"}{r.loc && r.code ? <span> · {r.loc.split(" — ")[0]}</span> : null}</div>
        {r.label && <div className="os-line">🏷 {r.label}</div>}
        {(r.first || r.last) && <div className="os-line">📚 {r.first || "?"} → {r.last || "?"}</div>}
        <div className="os-line os-meta">{r.years && <span>{r.years}</span>}{r.keys > 0 && <span>🔑 {r.keys} keys</span>}
          {r.signed > 0 && <span>✍️ {r.signed} signed</span>}</div>
        {was && !tick && <div className="os-line os-again">Count changed since you checked it ({was.count} → {r.count}) - look again</div>}
        <div className="os-actions">
          <label className="os-check">
            <input type="checkbox" checked={!!tick} onChange={() => toggle(r)} />
            <span>{tick ? `Checked & verified ${checked[r.box].at}` : "Checked & verified"}</span>
          </label>
          {onNavigate && <button className="os-open" onClick={() => onNavigate("boxvisual", { box: r.num })}>Open box →</button>}
        </div>
      </div>
    );
  };

  return (
    <div className="os-page">
      <style>{CSS}</style>
      <h2 className="os-h">📦 Oversize boxes</h2>
      <p className="os-sub">{rows.length} boxes are over capacity or past {NEAR} books - <b>{over}</b> over capacity.
        Top of the house first. Tick a box once you've checked it in person and it moves to the bottom.</p>
      {open.length === 0 && <div className="os-empty">🎉 Every oversize box is checked. Nice work.</div>}
      {groups.map(g => (
        <section key={g.name} className="os-sec">
          <h3 className="os-sec-h"><span className="os-floor">{g.floor}</span> {g.name} <span className="os-n">{g.rows.length}</span></h3>
          <div className="os-grid">{g.rows.map(card)}</div>
        </section>
      ))}
      {done.length > 0 && (
        <section className="os-sec">
          <h3 className="os-sec-h">✅ Checked & verified <span className="os-n">{done.length}</span></h3>
          <div className="os-grid">{done.map(card)}</div>
        </section>
      )}
    </div>
  );
}

const CSS = `
.os-page{max-width:1100px;margin:0 auto;padding:4px 0 32px}
.os-h{margin:4px 0 4px;font-size:1.35rem}
.os-sub{margin:0 0 14px;color:var(--muted2,#666);font-size:.92rem;line-height:1.45}
.os-sec{margin:0 0 20px}
.os-sec-h{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:0 0 10px;font-size:1.05rem;border-bottom:2px solid #d9770633;padding-bottom:6px}
.os-floor{font-size:.7rem;letter-spacing:1.5px;text-transform:uppercase;background:#1e293b;color:#fff;border-radius:6px;padding:2px 7px}
.os-n{margin-left:auto;font-size:.8rem;color:var(--muted,#888)}
.os-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,250px),1fr));gap:12px}
.os-card{border:2px solid #d97706;background:var(--surface,#fffbf0);border-radius:14px;padding:12px 14px;display:flex;flex-direction:column;gap:6px;min-width:0}
.os-card.over{border-color:#dc2626}
.os-card.done{border-color:#16a34a;opacity:.72}
.os-top{display:flex;align-items:center;justify-content:space-between;gap:8px}
.os-num{font-size:1.6rem;font-weight:800;line-height:1}
.os-badge{font-size:.78rem;font-weight:700;color:#b45309;background:#fef3c7;border-radius:999px;padding:3px 9px;white-space:nowrap}
.os-badge.over{color:#fff;background:#dc2626}
.os-count{font-size:1rem}.os-count b{font-size:1.25rem}
.os-bar{height:8px;border-radius:5px;background:var(--surface2,#e5e7eb);overflow:hidden}
.os-bar span{display:block;height:100%;background:#d97706}
.os-card.over .os-bar span{background:#dc2626}.os-card.done .os-bar span{background:#16a34a}
.os-where{font-size:1.05rem;font-weight:700}.os-where span{font-weight:400;color:var(--muted2,#666);font-size:.9rem}
.os-line{font-size:.9rem;line-height:1.35;overflow-wrap:anywhere}
.os-meta{display:flex;flex-wrap:wrap;gap:10px;color:var(--muted2,#666)}
.os-again{color:#b45309;font-weight:600}
.os-actions{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-top:4px}
.os-check{display:flex;align-items:center;gap:8px;font-weight:700;font-size:.95rem;cursor:pointer;min-height:40px}
.os-check input{width:24px;height:24px;accent-color:#16a34a}
.os-open{font-size:.85rem;border:1px solid var(--border,#d4d4d8);background:none;border-radius:8px;padding:6px 10px;cursor:pointer;color:inherit}
.os-empty{padding:14px;border-radius:12px;background:#dcfce7;color:#14532d;font-weight:600;margin-bottom:16px}
`;
