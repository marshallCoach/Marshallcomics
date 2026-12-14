import { useEffect, useMemo, useState } from "react";
import { useMixedFacts } from "@/lib/freshFacts";
import guesses from "@/data/unknownGuesses.json";
import { CoverImage } from "@/components/CoverImage";
import { openTitle } from "@/lib/nav";

// Unknown → Box (v2, Nov 30): the homepage's calm cards + the Showcase's sense of fun.
// Every book whose Box # is "UNKNOWN - needs physical reassignment", with a guessed box from
// tools/unknown_location_guess.py (daily snapshots of the deployed data + where the series'
// other issues sit today). Read-only: when a book turns up, set its real box in the sheet.
// "Found it" ticks live in this browser only, to track a dig session.

interface Row {
  tier: "HIGH" | "MEDIUM" | "LOW" | "NONE"; guess_box: string; box_exists: string;
  title: string; issue: string; volume: string; year: string; entry: string;
  key: string; signed: string; evidence: string;
}
interface Dissolved { box: string; last_seen: string; books_then: number; peak: number; now_unknown: number;
  now_other_box: number; not_in_sheet: number; guessed_back: number; top_destinations: [string, number][]; }
interface Jump { box: string; day: string; before: number; after: number; change: number; }
const DATA = guesses as { generated: string; snapshots: number; from: string; to: string; rows: Row[];
  dissolved: Dissolved[]; jumps: Jump[]; unknown_size: { day: string; n: number }[] };
const DISSOLVED: Record<string, Dissolved> = Object.fromEntries(DATA.dissolved.map(d => [d.box, d]));
const fmtDay = (d: string) => new Date(d + "T12:00").toLocaleDateString(undefined, { month: "short", day: "numeric" });
const dest = (d: Dissolved) => d.top_destinations.slice(0, 3).map(([b, n]) => `${b} (${n})`).join(", ");
const TIERS = ["HIGH", "MEDIUM", "LOW", "NONE"] as const;
const TIER_STYLE: Record<string, { bg: string; fg: string; label: string }> = {
  HIGH:   { bg: "#dcfce7", fg: "#15803d", label: "High" },
  MEDIUM: { bg: "#fef3c7", fg: "#b45309", label: "Medium" },
  LOW:    { bg: "#f3f4f6", fg: "#6b7280", label: "Low" },
  NONE:   { bg: "#fee2e2", fg: "#b91c1c", label: "No guess" },
};
const boxSort = (a: string, b: string) => {
  const na = Number(a), nb = Number(b);
  if (!a) return 1; if (!b) return -1;
  if (!isNaN(na) && !isNaN(nb)) return na - nb;
  return a.localeCompare(b, undefined, { numeric: true });
};
const rowId = (r: Row) => `${r.entry}|${r.title}|${r.issue}|${r.year}`;
const boxLabel = (b: string) => (b ? (/^\d+$/.test(b) ? `Box ${b}` : b) : "No guess");
const LS_FOUND = "brbUnknownFound_v1";
const loadFound = (): Set<string> => { try { return new Set(JSON.parse(localStorage.getItem(LS_FOUND) || "[]")); } catch { return new Set(); } };

// Confident guesses (HIGH + MEDIUM) per box, biggest first: the boxes worth opening.
const CONFIDENT = DATA.rows.filter(r => (r.tier === "HIGH" || r.tier === "MEDIUM") && r.guess_box);
const RANKED = (() => {
  const m: Record<string, Row[]> = {};
  for (const r of CONFIDENT) (m[r.guess_box] ||= []).push(r);
  return Object.entries(m).sort((a, b) => b[1].length - a[1].length);
})();
const KEYS = DATA.rows.filter(r => r.key === "YES").length;
const SIGNED = DATA.rows.filter(r => r.signed === "YES").length;
const BIGGEST_DIS = [...DATA.dissolved].sort((a, b) => b.books_then - a.books_then)[0];
const BIGGEST_JUMP = [...DATA.jumps].sort((a, b) => b.change - a.change)[0];
const BASE_FACTS: string[] = [
  RANKED[0] && `${boxLabel(RANKED[0][0])} probably holds ${RANKED[0][1].length} of the missing books — open it first.`,
  `${CONFIDENT.length} of ${DATA.rows.length} UNKNOWN books have a confident guess.`,
  RANKED.length && `Opening the top 3 boxes could place ${RANKED.slice(0, 3).reduce((n, [, r]) => n + r.length, 0)} books.`,
  KEYS > 0 && `${KEYS} key issue${KEYS === 1 ? " is" : "s are"} hiding in UNKNOWN.`,
  SIGNED > 0 && `${SIGNED} signed book${SIGNED === 1 ? " is" : "s are"} hiding in UNKNOWN.`,
  BIGGEST_DIS && `${boxLabel(BIGGEST_DIS.box)} held ${BIGGEST_DIS.books_then} books on ${fmtDay(BIGGEST_DIS.last_seen)} — it's empty in the sheet today.`,
  BIGGEST_JUMP && `The biggest one-day jump: ${boxLabel(BIGGEST_JUMP.box)} went ${BIGGEST_JUMP.before} → ${BIGGEST_JUMP.after} on ${fmtDay(BIGGEST_JUMP.day)}.`,
  `Guesses come from ${DATA.snapshots} daily snapshots, ${DATA.from} → ${DATA.to}.`,
].filter(Boolean) as string[];

function Badge({ tier }: { tier: string }) {
  const t = TIER_STYLE[tier];
  return <span className="ub-tier" style={{ background: t.bg, color: t.fg }}>{t.label}</span>;
}

export default function UnknownBoxes() {
  const FACTS = useMixedFacts(BASE_FACTS);   // Dec 14: + fresh comic facts
  const [tiers, setTiers] = useState<Set<string>>(new Set(["HIGH", "MEDIUM"]));
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [found, setFound] = useState<Set<string>>(() => loadFound());
  const [factIdx, setFactIdx] = useState(0);
  const [showDis, setShowDis] = useState(false);
  const [showJumps, setShowJumps] = useState(false);

  useEffect(() => { const t = setInterval(() => setFactIdx(i => (i + 1) % FACTS.length), 6500); return () => clearInterval(t); }, []);
  useEffect(() => { try { localStorage.setItem(LS_FOUND, JSON.stringify([...found])); } catch { /* private mode */ } }, [found]);

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const r of DATA.rows) c[r.tier] = (c[r.tier] || 0) + 1;
    return c;
  }, []);
  const retired = useMemo(() => {
    const m: Record<string, number> = {};
    for (const r of CONFIDENT) if (r.box_exists === "no") m[r.guess_box] = (m[r.guess_box] || 0) + 1;
    return Object.entries(m).sort((a, b) => b[1] - a[1]);
  }, []);
  const retiredTotal = retired.reduce((n, [, k]) => n + k, 0);

  const groups = useMemo(() => {
    const s = q.trim().toLowerCase();
    const g: Record<string, Row[]> = {};
    for (const r of DATA.rows) {
      if (!tiers.has(r.tier)) continue;
      if (s && !`${r.title} #${r.issue} ${r.year} box ${r.guess_box}`.toLowerCase().includes(s)) continue;
      (g[r.guess_box] ||= []).push(r);
    }
    return Object.entries(g).sort((a, b) => boxSort(a[0], b[0]));
  }, [tiers, q]);
  const shown = groups.reduce((n, [, rs]) => n + rs.length, 0);
  const foundCount = DATA.rows.filter(r => found.has(rowId(r))).length;

  const jumpDays = useMemo(() => {
    const m: Record<string, Jump[]> = {};
    for (const j of DATA.jumps) (m[j.day] ||= []).push(j);
    return Object.entries(m).sort((a, b) => b[1].length - a[1].length);
  }, []);
  const unkMoments = useMemo(() => {
    const out: { day: string; n: number }[] = [];
    let prev = -1;
    for (const x of DATA.unknown_size) { if (Math.abs(x.n - prev) >= 40 || prev < 0) out.push(x); prev = x.n; }
    return out;
  }, []);
  const toggleTier = (t: string) => setTiers(prev => { const n = new Set(prev); n.has(t) ? n.delete(t) : n.add(t); return n; });
  const toggleBox = (b: string) => setOpen(prev => { const n = new Set(prev); n.has(b) ? n.delete(b) : n.add(b); return n; });
  const toggleFound = (id: string) => setFound(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const openBox = (b: string) => {
    setOpen(prev => new Set(prev).add(b));
    setTimeout(() => document.getElementById(`ub-box-${b || "none"}`)?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  };

  return (
    <div className="ub-wrap">
      <style>{CSS}</style>

      <div className="ub-top">
        <div className="ub-eyebrow">Unknown → Box</div>
        <h1 className="ub-h1">Where did these books go?</h1>
        <p className="ub-lede">{DATA.rows.length} books are marked UNKNOWN. Each has a best guess at its box from {DATA.snapshots} daily snapshots and where the rest of its series sits today. Nothing here changes the sheet.</p>
      </div>

      <div className="ub-tiles">
        <div className="ub-card ub-tile"><b>{DATA.rows.length}</b><span>UNKNOWN books</span></div>
        <div className="ub-card ub-tile"><b>{CONFIDENT.length}</b><span>confident guesses</span></div>
        <div className="ub-card ub-tile"><b>{RANKED.length}</b><span>boxes to check</span></div>
        <div className="ub-card ub-tile"><b>{foundCount}</b><span>found so far</span></div>
      </div>

      <button className="ub-fact" onClick={() => setFactIdx(i => (i + 1) % FACTS.length)} title="Next fact">
        <span className="ub-fact-eye">Did you know</span>
        <span className="ub-fact-t" key={factIdx}>{FACTS[factIdx % FACTS.length]}</span>
        <span className="ub-fact-n">tap for another</span>
      </button>

      {/* ── Open these boxes first ── */}
      {RANKED.length > 0 && (
        <section className="ub-sec">
          <div className="ub-sec-hd"><h3>Open these boxes first</h3><span>most confident guesses</span></div>
          <div className="ub-first">
            {RANKED.slice(0, 6).map(([b, rs], i) => {
              const fan = rs.slice(0, 4);
              const done = rs.filter(r => found.has(rowId(r))).length;
              return (
                <button key={b} className="ub-card ub-firstcard" onClick={() => openBox(b)}>
                  <div className="ub-fan">
                    {fan.map((r, k) => (
                      <div key={k} style={{ transform: `translateX(${k * 26}px) rotate(${(k - 1.5) * 6}deg)`, zIndex: k }}>
                        <CoverImage comic={{ Title: r.title, Issue: r.issue, Volume: r.volume || "1" }} width={84} height={126} titleLink={false} style={{ borderRadius: 6 }} />
                      </div>
                    ))}
                  </div>
                  <div className="ub-first-b">
                    <span className="ub-rank">{i + 1}</span>
                    <b>{boxLabel(b)}</b>
                    <span className={rs[0].box_exists === "yes" ? "ub-inuse" : "ub-retired"}>{rs[0].box_exists === "yes" ? "in use" : "retired label"}</span>
                  </div>
                  <div className="ub-first-s">{rs.length} book{rs.length === 1 ? "" : "s"}{done ? ` · ${done} found` : ""}</div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {retiredTotal > 0 && (
        <div className="ub-note">
          <b>{retiredTotal} confident guesses point to boxes with no books in the sheet today</b> (emptied in the data around June). If a physical box still carries one of these labels, the books are probably inside:{" "}
          {retired.slice(0, 10).map(([b, n], i) => <span key={b}>{i ? ", " : ""}<b>{b}</b> ({n})</span>)}{retired.length > 10 ? ", …" : ""}
        </div>
      )}

      {/* ── Filters ── */}
      <div className="ub-card ub-filters">
        <div className="ub-row">
          {TIERS.map(t => {
            const on = tiers.has(t), st = TIER_STYLE[t];
            return (
              <button key={t} className="ub-pill" onClick={() => toggleTier(t)}
                style={on ? { background: st.bg, color: st.fg, borderColor: st.fg } : undefined}>
                {st.label} · {counts[t] || 0}
              </button>
            );
          })}
          <button className="ub-pill" onClick={() => setOpen(open.size ? new Set() : new Set(groups.map(([b]) => b)))}>
            {open.size ? "Collapse all" : "Expand all"}
          </button>
          {foundCount > 0 && <button className="ub-pill" onClick={() => setFound(new Set())}>Reset found</button>}
        </div>
        <input className="ub-in" value={q} onChange={e => setQ(e.target.value)} placeholder="Search title, issue, box…" />
        <div className="ub-muted">{shown} books in {groups.length} guessed boxes</div>
      </div>

      {/* ── Every guessed box ── */}
      <div className="ub-boxes">
        {groups.map(([box, rows]) => {
          const isOpen = open.has(box);
          const tc: Record<string, number> = {};
          for (const r of rows) tc[r.tier] = (tc[r.tier] || 0) + 1;
          const exists = rows[0].box_exists;
          const done = rows.filter(r => found.has(rowId(r))).length;
          return (
            <div key={box || "none"} id={`ub-box-${box || "none"}`} className="ub-card ub-box">
              <button className="ub-box-hd" onClick={() => toggleBox(box)}>
                <b>{boxLabel(box)}</b>
                {box && <span className={exists === "yes" ? "ub-inuse" : "ub-retired"}>{exists === "yes" ? "in use" : "retired label"}</span>}
                <span className="ub-muted">{rows.length} book{rows.length === 1 ? "" : "s"}{done ? ` · ${done} found` : ""}</span>
                <span className="ub-tc">{TIERS.filter(t => tc[t]).map(t => <span key={t} style={{ color: TIER_STYLE[t].fg }}>{TIER_STYLE[t].label} {tc[t]}</span>)}</span>
                <span className="ub-chev">{isOpen ? "▲" : "▼"}</span>
              </button>
              {isOpen && DISSOLVED[box] && (
                <div className="ub-dis">
                  Box {box} held <b>{DISSOLVED[box].books_then}</b> books on {fmtDay(DISSOLVED[box].last_seen)}. Today: <b>{DISSOLVED[box].now_unknown}</b> UNKNOWN,{" "}
                  <b>{DISSOLVED[box].now_other_box}</b> in other boxes{DISSOLVED[box].now_other_box ? ` (${dest(DISSOLVED[box])})` : ""}, {DISSOLVED[box].not_in_sheet} not in the sheet.
                  {DISSOLVED[box].now_other_box > DISSOLVED[box].now_unknown ? " Most of its box-mates moved — check those boxes first." : " Most of it never got a new box — look for a physical box still labelled " + box + "."}
                </div>
              )}
              {isOpen && (
                <div className="ub-grid">
                  {rows.map(r => {
                    const id = rowId(r), isFound = found.has(id);
                    return (
                      <div key={id} className={`ub-book${isFound ? " found" : ""}`}>
                        <CoverImage comic={{ Title: r.title, Issue: r.issue, Volume: r.volume || "1" }} width={130} height={195} titleLink={false} style={{ borderRadius: 10, width: "100%", height: "auto", aspectRatio: "2 / 3" }} />
                        <button className="ub-book-t" onClick={() => openTitle(r.title)} title="Open the Title page">{r.title} <span>#{r.issue}</span></button>
                        <div className="ub-book-s">{r.year}{r.volume && r.volume !== "1" ? ` · Vol ${r.volume}` : ""}{r.entry ? ` · entry ${r.entry}` : ""}</div>
                        <div className="ub-chips">
                          <Badge tier={r.tier} />
                          {r.key === "YES" && <span className="ub-chip key">★ Key</span>}
                          {r.signed === "YES" && <span className="ub-chip sgd">✍ Signed</span>}
                        </div>
                        <div className="ub-why">{r.evidence || "no evidence in any snapshot or sibling"}</div>
                        <button className={`ub-found${isFound ? " on" : ""}`} onClick={() => toggleFound(id)}>{isFound ? "✓ Found" : "Found it?"}</button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* ── The history behind the guesses ── */}
      <div className="ub-sec-hd" style={{ marginTop: 26 }}><h3>The history behind the guesses</h3></div>
      <div className="ub-card ub-box">
        <button className="ub-box-hd" onClick={() => setShowDis(v => !v)}>
          <b>Dissolved boxes</b>
          <span className="ub-muted">{DATA.dissolved.length} boxes that held books and are empty today: their last contents, and where each book is now</span>
          <span className="ub-chev">{showDis ? "▲" : "▼"}</span>
        </button>
        {showDis && (
          <div className="ub-tablewrap">
            <table className="ub-table">
              <thead><tr>{["Box", "Last held", "Books then", "UNKNOWN now", "In other boxes", "Not in sheet"].map(h => <th key={h}>{h}</th>)}</tr></thead>
              <tbody>
                {DATA.dissolved.filter(d => d.books_then >= 5).map(d => (
                  <tr key={d.box}>
                    <td><b>{d.box}</b></td>
                    <td style={{ whiteSpace: "nowrap" }}>{fmtDay(d.last_seen)}</td>
                    <td>{d.books_then}</td>
                    <td style={{ color: d.now_unknown ? "#b45309" : "#86868b", fontWeight: d.now_unknown ? 700 : 400 }}>{d.now_unknown}</td>
                    <td>{d.now_other_box}{d.now_other_box ? <span className="ub-muted"> → {dest(d)}</span> : null}</td>
                    <td className="ub-muted">{d.not_in_sheet}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="ub-muted" style={{ padding: "8px 14px 12px" }}>
              Read a row as: the box's last day with books, how many it held, then where those same books are today. "Not in sheet" = sold, merged into another row, or renamed since.
              {" "}UNKNOWN over time: {unkMoments.map((x, i) => <span key={x.day}>{i ? " → " : ""}{fmtDay(x.day)} <b>{x.n}</b></span>)}.
            </div>
          </div>
        )}
      </div>

      <div className="ub-card ub-box">
        <button className="ub-box-hd" onClick={() => setShowJumps(v => !v)}>
          <b>Boxes that jumped in size</b>
          <span className="ub-muted">{DATA.jumps.length} jumps of +15 or more books in one day, across {jumpDays.length} days</span>
          <span className="ub-chev">{showJumps ? "▲" : "▼"}</span>
        </button>
        {showJumps && (
          <div className="ub-jumps">
            {jumpDays.map(([day, js]) => (
              <div key={day}>
                <b>{fmtDay(day)}</b> <span className="ub-muted">· {js.length} box{js.length === 1 ? "" : "es"}</span>
                <div className="ub-row" style={{ marginTop: 4 }}>
                  {[...js].sort((a, b) => b.change - a.change).map(j => (
                    <span key={j.box} className="ub-jump">{j.box}: {j.before}→{j.after} <b>+{j.change}</b></span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

const CSS = `
.ub-wrap{max-width:1100px;margin:0 auto;padding:22px 16px 80px;background:#f5f5f7;color:#1d1d1f;min-height:100%;box-sizing:border-box}
.ub-top{margin-bottom:16px}
.ub-eyebrow{font-size:.72rem;font-weight:800;letter-spacing:2px;text-transform:uppercase;color:#86868b}
.ub-h1{margin:4px 0 6px;font-size:clamp(1.8rem,5vw,2.6rem);font-weight:800;letter-spacing:-.03em;line-height:1.05}
.ub-lede{margin:0;max-width:660px;color:#6e6e73;font-size:.95rem;line-height:1.5}
.ub-muted{color:#86868b;font-size:.8rem;line-height:1.45}
.ub-card{background:#fff;border-radius:18px;box-shadow:0 4px 16px rgba(0,0,0,.05)}
.ub-tiles{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin-bottom:14px}
.ub-tile{padding:16px 14px;min-width:0}
.ub-tile b{display:block;font-size:1.7rem;font-weight:800;letter-spacing:-.02em}
.ub-tile span{font-size:.8rem;color:#86868b}
.ub-fact{all:unset;cursor:pointer;box-sizing:border-box;display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;width:100%;padding:12px 16px;margin-bottom:18px;border-radius:16px;background:linear-gradient(100deg,#1d1d1f,#3a3a5a);color:#fff}
.ub-fact-eye{font-size:.66rem;font-weight:800;letter-spacing:2px;text-transform:uppercase;color:#fde68a}
.ub-fact-t{flex:1;min-width:0;font-size:.95rem;overflow-wrap:anywhere;animation:ub-rise .5s cubic-bezier(.2,.8,.2,1)}
.ub-fact-n{font-size:.72rem;color:#a1a1aa}
@keyframes ub-rise{from{transform:translateY(8px);opacity:0}to{transform:none;opacity:1}}
.ub-sec{margin-bottom:18px}
.ub-sec-hd{display:flex;justify-content:space-between;align-items:baseline;gap:8px;flex-wrap:wrap;margin-bottom:10px}
.ub-sec-hd h3{margin:0;font-size:1.15rem;font-weight:700}
.ub-sec-hd span{font-size:.8rem;color:#86868b}
.ub-first{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,230px),1fr));gap:12px}
.ub-firstcard{all:unset;box-sizing:border-box;cursor:pointer;padding:16px;display:flex;flex-direction:column;gap:6px;transition:transform .2s;min-width:0}
.ub-firstcard:hover{transform:translateY(-4px)}
.ub-fan{position:relative;height:140px}
.ub-fan>div{position:absolute;left:0;top:0;filter:drop-shadow(0 6px 10px rgba(0,0,0,.25))}
.ub-first-b{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.ub-first-b b{font-size:1.15rem;font-weight:800}
.ub-first-s{font-size:.8rem;color:#86868b}
.ub-rank{display:inline-flex;width:22px;height:22px;border-radius:50%;background:#1d1d1f;color:#fde68a;font-size:.72rem;font-weight:800;align-items:center;justify-content:center}
.ub-inuse,.ub-retired{font-size:.68rem;font-weight:700;border-radius:999px;padding:2px 8px}
.ub-inuse{background:#ecfdf3;color:#15803d}
.ub-retired{background:#eff6ff;color:#1d4ed8}
.ub-note{background:#eff6ff;border-radius:16px;padding:12px 16px;margin-bottom:16px;font-size:.86rem;line-height:1.5;color:#1e3a8a;overflow-wrap:anywhere}
.ub-filters{padding:14px 16px;margin-bottom:14px;display:flex;flex-direction:column;gap:10px}
.ub-row{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.ub-pill{border:1px solid rgba(0,0,0,.08);background:#fff;color:#3a3a3c;border-radius:999px;padding:6px 13px;font:inherit;font-size:.82rem;font-weight:700;cursor:pointer}
.ub-pill:hover{border-color:#1d1d1f}
.ub-in{font:inherit;font-size:.95rem;padding:11px 16px;border-radius:999px;border:1px solid rgba(0,0,0,.1);background:#f5f5f7;color:#1d1d1f;min-width:0;width:100%;box-sizing:border-box}
.ub-in:focus{outline:none;border-color:#1d1d1f;background:#fff}
.ub-boxes{display:flex;flex-direction:column;gap:10px}
.ub-box{overflow:hidden;margin-bottom:10px;scroll-margin-top:100px}
.ub-box-hd{all:unset;box-sizing:border-box;cursor:pointer;width:100%;display:flex;gap:8px 10px;align-items:center;flex-wrap:wrap;padding:14px 16px}
.ub-box-hd:hover{background:#fafafa}
.ub-box-hd b{font-size:1.05rem;font-weight:800}
.ub-tc{display:flex;gap:8px;flex-wrap:wrap;font-size:.74rem;font-weight:600}
.ub-chev{margin-left:auto;color:#86868b}
.ub-dis{padding:10px 16px;font-size:.8rem;color:#1d4ed8;background:#eff6ff;line-height:1.5;overflow-wrap:anywhere}
.ub-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:16px;padding:14px 16px 18px}
.ub-book{display:flex;flex-direction:column;gap:4px;min-width:0;transition:opacity .2s}
.ub-book>div:first-child,.ub-book>img:first-child{box-shadow:0 8px 20px rgba(0,0,0,.14)}
.ub-book.found{opacity:.55}
.ub-book-t{all:unset;cursor:pointer;font-weight:700;font-size:.86rem;line-height:1.25;margin-top:6px;overflow-wrap:anywhere}
.ub-book-t span{color:#ff3b30}
.ub-book-t:hover{text-decoration:underline}
.ub-book-s{font-size:.74rem;color:#86868b}
.ub-chips{display:flex;flex-wrap:wrap;gap:4px}
.ub-tier,.ub-chip{font-size:.68rem;font-weight:700;border-radius:999px;padding:2px 8px;white-space:nowrap}
.ub-chip.key{background:#fff8e6;color:#7c5a00}
.ub-chip.sgd{background:#f3e8ff;color:#7c3aed}
.ub-why{font-size:.72rem;color:#6e6e73;line-height:1.35;overflow-wrap:anywhere}
.ub-found{align-self:flex-start;border:1px solid rgba(0,0,0,.1);background:#fff;color:#3a3a3c;border-radius:999px;padding:4px 11px;font:inherit;font-size:.74rem;font-weight:700;cursor:pointer;margin-top:2px}
.ub-found.on{background:#34c759;border-color:#34c759;color:#fff}
.ub-tablewrap{overflow-x:auto;border-top:1px solid #f0f0f2}
.ub-table{width:100%;border-collapse:collapse;font-size:.8rem}
.ub-table th{text-align:left;padding:8px 12px;font-weight:700;white-space:nowrap;background:#fafafa}
.ub-table td{padding:7px 12px;border-top:1px solid #f0f0f2}
.ub-jumps{border-top:1px solid #f0f0f2;padding:10px 16px 14px;display:flex;flex-direction:column;gap:10px;font-size:.8rem}
.ub-jump{background:#f5f5f7;border-radius:999px;padding:2px 9px;white-space:nowrap}
.ub-jump b{color:#15803d}
@media (max-width:640px){
  .ub-tiles{grid-template-columns:repeat(2,minmax(0,1fr))}
  .ub-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
}
`;
