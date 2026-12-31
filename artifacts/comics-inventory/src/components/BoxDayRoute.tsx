// Dec 28 (Robert): the 2-day Box Day route, at the top of Box Day, Box View and Box Quest. One card per box in house
// order (top floor first); open a card for its checks, tick it when that box is done. Ticks stay on this device and
// come back undone if the box gets new checks (the tick remembers how many checks it closed).
import { useMemo, useState } from "react";
import { buildRoute, type Stop } from "@/lib/boxRoute";

const LS = "brbRouteDone_v1";
type Done = Record<string, number>;
const load = (): Done => { try { return JSON.parse(localStorage.getItem(LS) || "{}"); } catch { return {}; } };
// Dec 31 (Robert): the desk pre-pass - checks that name no box, done at the desk with the site open BEFORE the walk,
// so Box Day itself is boxes only. Each tick is keyed by the check's text (a reworded check comes back unticked).
const LS_DESK = "brbDeskDone_v1";
const loadDesk = (): Record<string, 1> => { try { return JSON.parse(localStorage.getItem(LS_DESK) || "{}"); } catch { return {}; } };

export default function BoxDayRoute({ compact = false, quest = false, onBox }: { compact?: boolean; quest?: boolean; onBox?: (box: string) => void }) {
  // quest (Dec 29): the Box Quest walk - Box Day checks + oversize recounts, top of the house first, phone-first
  const route = useMemo(() => buildRoute(undefined, 2, { oversize: quest, dupes: quest }), [quest]);
  const [done, setDone] = useState<Done>(load);
  const [day, setDay] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const [show, setShow] = useState(!compact);
  const [desk, setDesk] = useState<Record<string, 1>>(loadDesk);
  const [deskOpen, setDeskOpen] = useState(true);
  const deskLeft = route.desk.filter(c => !desk[c.text]).length;
  const flipDesk = (t: string) => {
    const next = { ...desk };
    if (next[t]) delete next[t]; else next[t] = 1;
    setDesk(next);
    try { localStorage.setItem(LS_DESK, JSON.stringify(next)); } catch { /* private mode */ }
  };
  const deskGroups = useMemo(() => {
    const m = new Map<string, typeof route.desk>();
    for (const c of route.desk) { const k = c.section || "Other"; if (!m.has(k)) m.set(k, []); m.get(k)!.push(c); }
    return [...m.entries()];
  }, [route]);
  const isDone = (s: Stop) => done[s.box] === s.checks.length;
  const flip = (s: Stop) => {
    const next = { ...done };
    if (isDone(s)) delete next[s.box]; else next[s.box] = s.checks.length;
    setDone(next);
    try { localStorage.setItem(LS, JSON.stringify(next)); } catch { /* private mode */ }
  };
  const dayStats = route.days.map(d => ({ boxes: d.length, checks: d.reduce((n, s) => n + s.checks.length, 0),
    left: d.filter(s => !isDone(s)).reduce((n, s) => n + s.checks.length, 0) }));
  const left = dayStats.reduce((n, d) => n + d.left, 0) + (quest ? deskLeft : route.desk.length);
  const stops = route.days[day] || [];
  let lastPlace = "";
  const next = quest ? route.days.flat().find(s => !isDone(s)) : undefined;
  const nextN = next ? route.days.flat().indexOf(next) + 1 : 0;
  return (
    <section className={`bdr${quest ? " bdr-q" : ""}`}>
      <style>{CSS}</style>
      <div className="bdr-hd">
        <div>
          <div className="bdr-eye">Box Day · 2-day route</div>
          <div className="bdr-big"><b>{left.toLocaleString()}</b> checks left of {route.total.toLocaleString()}</div>
          <div className="bdr-sub">Walk it top floor first. Each card = one box: pull it once, clear every check in it, tick it. Tell Claude what you found.</div>
        </div>
        <div className="bdr-days">
          {dayStats.map((d, i) => (
            <button key={i} className={`bdr-day${day === i && show ? " on" : ""}`} onClick={() => { setDay(i); setShow(true); }}>
              <span>Day {i + 1}</span>
              <b>{d.left ? d.left : "✓"}</b>
              <i>{d.boxes} boxes · {d.checks} checks</i>
              <em style={{ width: `${d.checks ? ((d.checks - d.left) / d.checks) * 100 : 100}%` }} />
            </button>
          ))}
        </div>
      </div>
      {quest && route.desk.length > 0 && (
        <div className={`bdr-pre${deskLeft ? "" : " done"}`}>
          <button className="bdr-pre-hd" onClick={() => setDeskOpen(o => !o)}>
            <span className="bdr-pre-eye">Step 1 · Desk pre-pass · do it the night before</span>
            <span className="bdr-pre-big">{deskLeft ? <><b>{deskLeft}</b> of {route.desk.length} desk checks left</> : <>✓ Desk pre-pass done - go walk the boxes</>}</span>
            <em style={{ width: `${((route.desk.length - deskLeft) / route.desk.length) * 100}%` }} />
            <span className="bdr-chev">{deskOpen ? "▾" : "▸"}</span>
          </button>
          {deskOpen && (
            <div className="bdr-pre-body">
              <p className="bdr-sub">These name no box. Settle them with the site open (or tell Claude), so Box Day is just boxes.</p>
              {deskGroups.map(([sec, cs]) => {
                const l = cs.filter(c => !desk[c.text]).length;
                return (
                  <details key={sec} className="bdr-pre-grp">
                    <summary><span>{sec}</span><b>{l ? `${l} left` : "✓"}</b></summary>
                    <ul className="bdr-checks">
                      {cs.map((c, i) => (
                        <li key={i} className={desk[c.text] ? "ok" : ""}>
                          <label className="bdr-pre-item"><input type="checkbox" checked={!!desk[c.text]} onChange={() => flipDesk(c.text)} /><span>{c.text}</span></label>
                        </li>
                      ))}
                    </ul>
                  </details>
                );
              })}
            </div>
          )}
        </div>
      )}
      {quest && next && (
        <div className="bdr-next">
          <div className="bdr-next-eye">Next stop {nextN} of {route.days.flat().length} · {next.place.floor} · {next.place.name}{next.code ? ` · shelf ${next.code}` : ""}</div>
          <div className="bdr-next-box">{/^\d+$/.test(next.box) ? `Box ${next.box}` : next.box}</div>
          {next.over && <div className="bdr-oversize">📚 OVERSIZE · {next.count}/{next.cap} · re-transcribe the whole box</div>}
          <ul className="bdr-checks bdr-next-list">{next.checks.map((c, i) => <li key={i} className={c.section === "Known duplicates" ? "pull" : ""}><span>{c.text}</span><small>{c.section}</small></li>)}</ul>
          <button className="bdr-next-done" onClick={() => flip(next)}>✓ Box {next.box} done - next stop</button>
        </div>
      )}
      {quest && !next && <div className="bdr-next"><div className="bdr-next-box">🎉 Every stop done</div></div>}
      {show && compact && <button className="bdr-go" style={{ marginTop: 10 }} onClick={() => setShow(false)}>▴ Hide the route</button>}
      {show && (
        <div className="bdr-list">
          {stops.map((s, k) => {
            const head = s.place.name !== lastPlace ? (lastPlace = s.place.name) : "";
            const d = isDone(s);
            return (
              <div key={s.box}>
                {head && <div className="bdr-place">{s.place.floor} · {s.place.name}</div>}
                <div className={`bdr-stop${d ? " done" : ""}`}>
                  <button className="bdr-row" onClick={() => setOpen(o => (o === s.box ? null : s.box))}>
                    <span className="bdr-n">{k + 1}</span>
                    <span className="bdr-box">{/^\d+$/.test(s.box) ? `Box ${s.box}` : s.box}</span>
                    <span className="bdr-code">{s.code || "—"}</span>
                    {s.over && <span className="bdr-over" title="Oversize - re-transcribe the whole box">📚 OVERSIZE {s.count}/{s.cap}</span>}
                    <span className="bdr-c">{s.checks.length} check{s.checks.length === 1 ? "" : "s"}</span>
                    <span className="bdr-chev">{open === s.box ? "▾" : "▸"}</span>
                  </button>
                  <label className="bdr-tick"><input type="checkbox" checked={d} onChange={() => flip(s)} /> done</label>
                </div>
                {open === s.box && (
                  <ul className="bdr-checks">
                    {s.checks.map((c, i) => <li key={i} className={c.section === "Known duplicates" ? "pull" : ""}><span>{c.text}</span><small>{c.section}</small></li>)}
                    {onBox && /^\d+$/.test(s.box) && <li><button className="bdr-go" onClick={() => onBox(s.box)}>Open box {s.box} →</button></li>}
                  </ul>
                )}
              </div>
            );
          })}
          {!quest && day === route.days.length - 1 && route.desk.length > 0 && (
            <details className="bdr-desk">
              <summary>🪑 {route.desk.length} checks name no box - do them at the desk with the site open</summary>
              <ul className="bdr-checks">{route.desk.map((c, i) => <li key={i}><span>{c.text}</span><small>{c.section}</small></li>)}</ul>
            </details>
          )}
        </div>
      )}
    </section>
  );
}

const CSS = `
.bdr{background:linear-gradient(135deg,#0f172a,#1e293b);color:#f8fafc;border-radius:20px;padding:18px 18px 14px;margin:0 0 18px;box-sizing:border-box;max-width:100%}
.bdr-hd{display:flex;gap:16px;flex-wrap:wrap;align-items:flex-end;justify-content:space-between}
.bdr-hd>div:first-child{flex:1 1 260px;min-width:0}
.bdr-eye{font-size:.68rem;font-weight:800;letter-spacing:2px;text-transform:uppercase;color:#fbbf24}
.bdr-big{font-size:1.5rem;font-weight:800;letter-spacing:-.02em;margin:2px 0}
.bdr-big b{color:#fbbf24}
.bdr-sub{font-size:.82rem;color:#cbd5e1;overflow-wrap:anywhere}
.bdr-days{display:flex;gap:8px;flex:1 1 260px;min-width:0}
.bdr-day{all:unset;cursor:pointer;flex:1;min-width:0;position:relative;overflow:hidden;box-sizing:border-box;padding:10px 12px 12px;border-radius:14px;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.12);display:flex;flex-direction:column;gap:1px}
.bdr-day.on{background:#fbbf24;color:#0f172a;border-color:#fbbf24}
.bdr-day span{font-size:.72rem;font-weight:800;text-transform:uppercase;letter-spacing:1px}
.bdr-day b{font-size:1.4rem;line-height:1.1}
.bdr-day i{font-style:normal;font-size:.72rem;opacity:.8}
.bdr-day em{position:absolute;left:0;bottom:0;height:4px;background:#22c55e}
.bdr-list{margin-top:14px;display:flex;flex-direction:column;gap:6px}
.bdr-place{font-size:.7rem;font-weight:800;letter-spacing:1.5px;text-transform:uppercase;color:#94a3b8;margin:10px 0 2px}
.bdr-stop{display:flex;align-items:center;gap:8px;background:rgba(255,255,255,.06);border-radius:12px;padding:2px 10px 2px 2px}
.bdr-stop.done{opacity:.45}
.bdr-row{all:unset;cursor:pointer;flex:1;min-width:0;display:flex;align-items:center;gap:10px;padding:8px}
.bdr-n{flex:none;width:24px;height:24px;border-radius:999px;background:#334155;display:grid;place-items:center;font-size:.72rem;font-weight:800}
.bdr-box{font-weight:800;min-width:0;overflow-wrap:anywhere}
.bdr-code{font-size:.74rem;color:#94a3b8}
.bdr-c{margin-left:auto;font-size:.78rem;font-weight:700;color:#fbbf24;white-space:nowrap}
.bdr-chev{color:#94a3b8}
.bdr-tick{display:flex;align-items:center;gap:4px;font-size:.74rem;color:#cbd5e1;white-space:nowrap;cursor:pointer}
.bdr-checks{list-style:none;margin:4px 0 6px 36px;padding:0;display:flex;flex-direction:column;gap:4px}
.bdr-checks li{font-size:.8rem;background:rgba(255,255,255,.04);border-radius:8px;padding:6px 9px;overflow-wrap:anywhere;display:flex;flex-direction:column;gap:1px}
.bdr-checks small{color:#94a3b8;font-size:.68rem}
.bdr-go{all:unset;cursor:pointer;color:#fbbf24;font-weight:700}
.bdr-desk{margin-top:10px}
/* quest on a phone: the next stop must be on the first screen */
.bdr-q .bdr-sub{display:none}.bdr-q .bdr-big{font-size:1.05rem}.bdr-q .bdr-day{padding:6px 10px 8px}.bdr-q .bdr-day b{font-size:1rem}.bdr-q .bdr-day i{font-size:.66rem}.bdr-q .bdr-next{margin-top:10px}.bdr-q .bdr-next-box{font-size:1.6rem}
.bdr-oversize{margin:0 0 10px;padding:12px 14px;border-radius:12px;background:repeating-linear-gradient(135deg,#7c2d12 0 14px,#9a3412 14px 28px);color:#fff;font-size:1.15rem;font-weight:900;letter-spacing:.04em;text-align:center;box-shadow:inset 0 0 0 3px #fb923c}
.bdr-checks li.pull{background:#7f1d1d!important;color:#fff!important;font-weight:700;box-shadow:inset 4px 0 0 #f87171}
.bdr-checks li.pull small{color:#fecaca!important}
.bdr-over{flex:none;font-size:.74rem;font-weight:900;letter-spacing:.04em;color:#fff;background:#c2410c;box-shadow:0 0 0 2px #fb923c;border-radius:999px;padding:2px 8px;margin-left:6px;white-space:nowrap}
.bdr-next{position:sticky;top:6px;z-index:5;margin:14px 0 4px;padding:14px;border-radius:16px;background:#fbbf24;color:#0f172a;box-shadow:0 8px 24px rgba(0,0,0,.35)}
.bdr-next-eye{font-size:.72rem;font-weight:800;letter-spacing:1px;text-transform:uppercase;overflow-wrap:anywhere}
.bdr-next-box{font-size:2rem;font-weight:900;letter-spacing:-.02em;display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:2px 0 6px}
.bdr-next-list{margin:0 0 10px;max-height:38vh;overflow:auto}
.bdr-next-list li{background:rgba(255,255,255,.55);color:#0f172a}
.bdr-next-list small{color:#475569}
.bdr-next-done{all:unset;box-sizing:border-box;cursor:pointer;display:block;width:100%;text-align:center;padding:16px;border-radius:14px;background:#0f172a;color:#fbbf24;font-size:1.1rem;font-weight:900}
.bdr-pre{margin:14px 0 4px;border-radius:16px;background:rgba(255,255,255,.07);border:1px solid rgba(251,191,36,.5);overflow:hidden}
.bdr-pre.done{border-color:rgba(74,222,128,.5)}
.bdr-pre-hd{all:unset;box-sizing:border-box;cursor:pointer;display:flex;flex-direction:column;gap:2px;width:100%;padding:12px 40px 14px 14px;position:relative}
.bdr-pre-hd em{position:absolute;left:0;bottom:0;height:4px;background:#fbbf24}
.bdr-pre.done .bdr-pre-hd em{background:#4ade80}
.bdr-pre-hd .bdr-chev{position:absolute;right:14px;top:14px}
.bdr-pre-eye{font-size:.72rem;font-weight:800;letter-spacing:.06em;text-transform:uppercase;color:#fbbf24}
.bdr-pre-big{font-size:1.05rem}
.bdr-pre-body{padding:0 12px 12px}
.bdr-pre-grp{margin:8px 0 0;background:rgba(255,255,255,.04);border-radius:10px;padding:6px 10px}
.bdr-pre-grp summary{cursor:pointer;display:flex;justify-content:space-between;gap:8px;font-size:.85rem;font-weight:700;overflow-wrap:anywhere}
.bdr-pre-grp summary b{flex:none;color:#fbbf24}
.bdr-pre-item{display:flex;gap:8px;align-items:flex-start;cursor:pointer;min-width:0}
.bdr-pre-item span{min-width:0;overflow-wrap:anywhere}
.bdr-pre-item input{flex:none;width:20px;height:20px;margin-top:1px}
.bdr-checks li.ok{opacity:.5}
.bdr-checks li.ok span{text-decoration:line-through}
@media (max-width:480px){.bdr{padding:14px 12px 12px;border-radius:16px}.bdr-row{padding:12px 6px}.bdr-tick{font-size:.85rem}.bdr-tick input{width:22px;height:22px}}
.bdr-desk summary{cursor:pointer;font-size:.82rem;color:#cbd5e1}
@media (max-width:480px){.bdr-checks{margin-left:6px}.bdr-code{display:none}}
`;
