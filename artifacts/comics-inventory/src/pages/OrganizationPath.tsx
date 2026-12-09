// Org Path (rebuilt Dec 9). Was a hand-typed mid-2026 plan: 74 box rows with counts from the May import, supply
// prices and a fixed bagging order. Now every box is computed from the live inventory (count, capacity, keys,
// signed, value, books with no condition), ordered "protect the most valuable first", with your bagged / labeled
// ticks kept from before (same localStorage keys). Supplies are counted from the books still in unbagged boxes;
// the price per 1,000 is YOUR input - nothing is quoted.
import { useEffect, useMemo, useState } from "react";
import { DATA, type Comic } from "@/data/data";
import { money } from "@/lib/priceTrend";
import { navTo } from "@/lib/nav";
import { boxStats, boxSort, type BoxStat } from "@/lib/boxes";

const LS_LABELED = "brbBoxLabeled", LS_BAGGED = "brbBoxBagged", LS_PRICE = "brbBagPricePer1000";
const load = (k: string) => { try { return JSON.parse(localStorage.getItem(k) || "{}") as Record<string, boolean>; } catch { return {}; } };
const save = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } };

const CSS = `
.op{max-width:1100px;margin:0 auto;padding:0 16px 56px}
.op-hero{padding:22px 0 6px}.op-hero h2{margin:0}.op-hero p{margin:4px 0 0;color:var(--muted2);font-size:.88rem}
.op-stats{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,170px),1fr));gap:10px;margin:14px 0}
.op-stat{background:var(--surface);border:1.5px solid var(--border);border-radius:12px;padding:12px 14px}
.op-stat b{display:block;font-size:1.4rem;font-variant-numeric:tabular-nums}.op-stat span{font-size:.76rem;color:var(--muted2)}
.op-prog{height:8px;border-radius:999px;background:var(--border);overflow:hidden;margin-top:8px}.op-prog i{display:block;height:100%;background:#16a34a}
.op-sec{margin-top:22px}.op-sec h3{margin:0 0 4px}.op-sec > p{margin:0 0 10px;color:var(--muted2);font-size:.84rem}
.op-tools{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px;font-size:.84rem;color:var(--muted2)}
.op-pill{border:1.5px solid var(--border);background:var(--surface);border-radius:999px;padding:6px 12px;cursor:pointer;font-weight:600;color:var(--muted2)}
.op-pill.on{background:var(--text);color:var(--surface);border-color:var(--text)}
.op-tools input{border:1.5px solid var(--border);border-radius:8px;padding:6px 9px;background:var(--surface);color:var(--text);width:90px}
.op-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,240px),1fr));gap:10px}
.op-box{background:var(--surface);border:1.5px solid var(--border);border-radius:14px;padding:12px;min-width:0}
.op-box.over{border-color:#dc2626}.op-box.done{opacity:.6}
.op-top{display:flex;align-items:baseline;gap:8px}.op-top b{font-size:1.1rem}.op-top span{margin-left:auto;font-weight:700;color:#15803d;font-variant-numeric:tabular-nums}
.op-fill{height:7px;border-radius:999px;background:var(--border);overflow:hidden;margin:8px 0 6px}.op-fill i{display:block;height:100%}
.op-meta{font-size:.76rem;color:var(--muted2);line-height:1.5}
.op-checks{display:flex;gap:12px;margin-top:8px;font-size:.82rem}.op-checks label{display:flex;gap:5px;align-items:center;cursor:pointer}
.op-supply{background:var(--surface);border:1.5px solid var(--border);border-radius:14px;padding:14px;display:grid;gap:6px;font-size:.88rem}
.op-supply b{font-variant-numeric:tabular-nums}
.op-link{background:none;border:0;padding:0;color:var(--red);cursor:pointer;text-decoration:underline;font-size:.84rem}
`;

type Sort = "value" | "box" | "fill";

export default function OrganizationPath() {
  const all = DATA.comics as Comic[];
  const [bagged, setBagged] = useState<Record<string, boolean>>(() => load(LS_BAGGED));
  const [labeled, setLabeled] = useState<Record<string, boolean>>(() => load(LS_LABELED));
  const [price, setPrice] = useState(() => Number(localStorage.getItem(LS_PRICE) || 0) || 0);
  const [sort, setSort] = useState<Sort>("value");
  const [hideDone, setHideDone] = useState(false);
  useEffect(() => save(LS_BAGGED, bagged), [bagged]);
  useEffect(() => save(LS_LABELED, labeled), [labeled]);

  const boxes = useMemo(() => boxStats(all), [all]);
  const unknown = useMemo(() => all.filter(c => /UNKNOWN/i.test(String(c.Box || ""))).length, [all]);
  const sorted = useMemo(() => {
    const b = [...boxes];
    if (sort === "value") b.sort((x, y) => y.value - x.value);
    else if (sort === "fill") b.sort((x, y) => y.count / y.cap - x.count / x.cap);
    else b.sort((x, y) => boxSort(x.box, y.box));
    return hideDone ? b.filter(x => !(bagged[x.box] && labeled[x.box])) : b;
  }, [boxes, sort, hideDone, bagged, labeled]);
  const nBag = boxes.filter(b => bagged[b.box]).length, nLab = boxes.filter(b => labeled[b.box]).length;
  const toBag = boxes.filter(b => !bagged[b.box]).reduce((n, b) => n + b.count, 0);
  const need = Math.ceil(toBag * 1.1);
  const over = boxes.filter(b => b.count > b.cap);
  const pct = (a: number, b: number) => `${Math.round((100 * a) / (b || 1))}%`;
  const toggle = (set: typeof setBagged, box: string) => set(s => ({ ...s, [box]: !s[box] }));

  const Box = ({ b }: { b: BoxStat }) => {
    const fill = b.count / b.cap;
    return (
      <div className={`op-box${b.count > b.cap ? " over" : ""}${bagged[b.box] && labeled[b.box] ? " done" : ""}`}>
        <div className="op-top"><b>Box {b.box}</b><span>{money(b.value)}</span></div>
        <div className="op-fill"><i style={{ width: `${Math.min(100, fill * 100)}%`, background: fill > 1 ? "#dc2626" : fill > .9 ? "#f59e0b" : "#16a34a" }} /></div>
        <div className="op-meta">{b.count} / {b.cap} books{b.count > b.cap ? ` · ${b.count - b.cap} over` : ""} · {b.titles} titles<br />
          {b.keys} keys · {b.signed} signed{b.noCondition ? ` · ${b.noCondition} no condition` : ""}</div>
        <div className="op-checks">
          <label><input type="checkbox" checked={!!bagged[b.box]} onChange={() => toggle(setBagged, b.box)} /> Bagged</label>
          <label><input type="checkbox" checked={!!labeled[b.box]} onChange={() => toggle(setLabeled, b.box)} /> Labeled</label>
        </div>
      </div>
    );
  };

  return (
    <div className="op">
      <style>{CSS}</style>
      <div className="op-hero">
        <h2>Org Path</h2>
        <p>Every box, live: how full it is, what's in it, what it's worth. Protect the most valuable boxes first - tick them off as you bag and label.</p>
      </div>
      <div className="op-stats">
        <div className="op-stat"><b>{nBag} / {boxes.length}</b><span>boxes bagged</span><div className="op-prog"><i style={{ width: pct(nBag, boxes.length) }} /></div></div>
        <div className="op-stat"><b>{nLab} / {boxes.length}</b><span>boxes labeled</span><div className="op-prog"><i style={{ width: pct(nLab, boxes.length) }} /></div></div>
        <div className="op-stat"><b>{over.length}</b><span>boxes over capacity{over.length ? `: ${over.map(b => b.box).join(", ")}` : ""}</span></div>
        <div className="op-stat"><b>{unknown.toLocaleString()}</b><span>books with no box yet</span>
          <div><button className="op-link" onClick={() => navTo("unknownboxes")}>Re-home them →</button></div></div>
      </div>

      <div className="op-sec">
        <h3>Supplies</h3>
        <p>Counted from the books still in boxes you haven't ticked as bagged, plus a 10% buffer.</p>
        <div className="op-supply">
          <div><b>{toBag.toLocaleString()}</b> books still to bag → <b>{need.toLocaleString()}</b> bags + <b>{need.toLocaleString()}</b> boards
            ({Math.ceil(need / 1000)} × 1,000-count of each)</div>
          <div className="op-tools" style={{ margin: 0 }}>
            <label>Your price per 1,000 bags + boards $<input type="number" value={price || ""} placeholder="0"
              onChange={e => { const n = Math.max(0, Number(e.target.value) || 0); setPrice(n); try { localStorage.setItem(LS_PRICE, String(n)); } catch { /* ignore */ } }} /></label>
            {price > 0 && <b>≈ {money(Math.ceil(need / 1000) * price)}</b>}
          </div>
        </div>
      </div>

      <div className="op-sec">
        <h3>Boxes</h3>
        <div className="op-tools">
          {([["value", "Most valuable first"], ["fill", "Fullest first"], ["box", "Box number"]] as [Sort, string][]).map(([id, l]) =>
            <button key={id} className={`op-pill${sort === id ? " on" : ""}`} onClick={() => setSort(id)}>{l}</button>)}
          <label><input type="checkbox" checked={hideDone} onChange={e => setHideDone(e.target.checked)} /> Hide finished boxes</label>
        </div>
        <div className="op-grid">{sorted.map(b => <Box key={b.box} b={b} />)}</div>
      </div>
    </div>
  );
}
