import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

// Data Health (Dec 7) - the feel-good page: how clean the collection's data is, how far it has come, what got
// done, and what is still open (each open item one tap from the page that clears it).
//   public/data_history.json - one snapshot per deploy day (tools/data_history.py, from git history)
//   public/asks_log.json     - Robert's asks + to-dos, done / open (kept by Claude)
//   public/open_items.json   - open tasks logged by the pipeline
// Calm, big type, one accent; every section opens and closes (remembered in this browser).

const BASE = import.meta.env.BASE_URL?.replace(/\/$/, "") ?? "";
type Snap = { date: string; books: number; writer: number; artist: number; coverArtist: number; pubDate: number; volume: number;
  arc: number; condition: number; year: number; covers: number | null; keys: number; signed: number; unknown: number; priced: number;
  fixed?: number; fixedBooks?: number; datafix?: number };   // Dec 24: books open on Data Fix that day   // Dec 9: fields corrected that day (changed values on existing books)
type Ask = { date: string; status: "done" | "open" | "held"; ask: string; note?: string; tab?: string; live?: string };
type Task = { id: string; title: string; problem?: string; action?: string };

const METRICS: { k: keyof Snap; label: string; icon: string; tab: string }[] = [
  { k: "covers", label: "Real covers", icon: "🖼", tab: "missingcovers" },
  { k: "writer", label: "Writers", icon: "✍️", tab: "datafix" },
  { k: "artist", label: "Artists", icon: "🎨", tab: "datafix" },
  { k: "coverArtist", label: "Cover artists", icon: "🖌", tab: "datafix" },
  { k: "pubDate", label: "On-sale dates", icon: "📅", tab: "datafix" },
  { k: "volume", label: "Volumes", icon: "📚", tab: "datafix" },
  { k: "condition", label: "Condition", icon: "🔍", tab: "conditionentry" },
  { k: "priced", label: "Priced", icon: "💲", tab: "sellerdash" },
  { k: "arc", label: "Story arcs", icon: "🧵", tab: "arcs" },
];
const nav = (tab: string) => window.dispatchEvent(new CustomEvent("brb:navigate", { detail: { tab } }));
const score = (s: Snap) => {
  const vals = METRICS.map(m => s[m.k]).filter((v): v is number => typeof v === "number");
  return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
};
const fmtDay = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const fmtLong = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { month: "long", day: "numeric" });

function useCount(target: number, ms = 1100, dp = 0) {
  const [v, setV] = useState(0);
  useEffect(() => {
    let raf = 0; const t0 = performance.now();
    const step = (t: number) => { const p = Math.min(1, (t - t0) / ms); setV(+(target * (1 - Math.pow(1 - p, 3))).toFixed(dp)); if (p < 1) raf = requestAnimationFrame(step); };
    raf = requestAnimationFrame(step); return () => cancelAnimationFrame(raf);
  }, [target, ms, dp]);
  return v;
}

function Section({ id, title, sub, children, defaultOpen = true }: { id: string; title: string; sub?: ReactNode; children: ReactNode; defaultOpen?: boolean }) {
  const key = `brbDataHealthOpen_${id}`;
  const [open, setOpen] = useState(() => { try { const v = localStorage.getItem(key); return v == null ? defaultOpen : v === "1"; } catch { return defaultOpen; } });
  const toggle = () => setOpen(o => { try { localStorage.setItem(key, o ? "0" : "1"); } catch { /* private mode */ } return !o; });
  return (
    <section className={`dh-sec${open ? " open" : ""}`}>
      <button className="dh-sec-hd" onClick={toggle} aria-expanded={open}>
        <span><span className="dh-sec-t">{title}</span>{sub && <span className="dh-sec-s">{sub}</span>}</span>
        <span className="dh-chev" aria-hidden="true">⌄</span>
      </button>
      {open && <div className="dh-sec-body">{children}</div>}
    </section>
  );
}

/** Corrections per day - simple bars, value on hover/tap. */
function Bars({ hist }: { hist: Snap[] }) {
  const max = Math.max(1, ...hist.map(s => s.fixed || 0));
  return (
    <div className="dh-bars" role="img" aria-label="Corrections per day">
      {hist.map(s => (
        <div key={s.date} className="dh-bar" title={`${fmtDay(s.date)}: ${(s.fixed || 0).toLocaleString()} fields on ${(s.fixedBooks || 0).toLocaleString()} books`}>
          <i style={{ height: `${Math.max(2, ((s.fixed || 0) / max) * 100)}%`, opacity: s.fixed ? 1 : 0.25 }} />
          {(s.fixed || 0) === max && <b>{max.toLocaleString()}</b>}
        </div>
      ))}
    </div>
  );
}

/** Dec 24 (Robert): books open on Data Fix per deploy day - lower is better; the change vs the day before on hover. */
function DfBars({ hist }: { hist: Snap[] }) {
  const h = hist.filter(s => typeof s.datafix === "number");
  const max = Math.max(1, ...h.map(s => s.datafix || 0));
  return (
    <div className="dh-bars" role="img" aria-label="Books on Data Fix per day">
      {h.map((s, i) => {
        const d = i ? (s.datafix || 0) - (h[i - 1].datafix || 0) : 0;
        return (
          <div key={s.date} className="dh-bar" title={`${fmtDay(s.date)}: ${(s.datafix || 0).toLocaleString()} books on Data Fix${i ? ` (${d > 0 ? "+" : ""}${d} vs the day before)` : ""}`}>
            <i style={{ height: `${Math.max(2, ((s.datafix || 0) / max) * 100)}%` }} />
            {i === h.length - 1 && <b>{(s.datafix || 0).toLocaleString()}</b>}
          </div>
        );
      })}
    </div>
  );
}

/** Overall health over time - one series, so no legend; crosshair + tooltip on hover/touch. */
function ScoreChart({ hist }: { hist: Snap[] }) {
  const W = 760, H = 220, P = { l: 36, r: 14, t: 14, b: 26 };
  const pts = hist.map(s => score(s));
  const lo = Math.max(0, Math.floor((Math.min(...pts) - 3) / 5) * 5), hi = 100;
  const x = (i: number) => P.l + (i * (W - P.l - P.r)) / Math.max(1, pts.length - 1);
  const y = (v: number) => P.t + ((hi - v) * (H - P.t - P.b)) / (hi - lo);
  const line = pts.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const area = `${line}L${x(pts.length - 1)},${H - P.b}L${x(0)},${H - P.b}Z`;
  const [hov, setHov] = useState<number | null>(null);
  const ref = useRef<SVGSVGElement>(null);
  const pick = (clientX: number) => {
    const r = ref.current?.getBoundingClientRect(); if (!r) return;
    const fx = ((clientX - r.left) / r.width) * W;
    setHov(Math.max(0, Math.min(pts.length - 1, Math.round(((fx - P.l) / (W - P.l - P.r)) * (pts.length - 1)))));
  };
  const ticks = [lo, Math.round((lo + hi) / 2), hi];
  const months = hist.map((s, i) => ({ i, m: s.date.slice(0, 7) })).filter((o, i, a) => !i || a[i - 1].m !== o.m);
  return (
    <div className="dh-chart">
      <svg ref={ref} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Data health score over time"
        onMouseMove={e => pick(e.clientX)} onMouseLeave={() => setHov(null)} onTouchMove={e => pick(e.touches[0].clientX)} onTouchEnd={() => setHov(null)}>
        <defs><linearGradient id="dhFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--dh-accent)" stopOpacity=".28" /><stop offset="100%" stopColor="var(--dh-accent)" stopOpacity="0" /></linearGradient></defs>
        {ticks.map(t => <g key={t}><line x1={P.l} x2={W - P.r} y1={y(t)} y2={y(t)} className="dh-grid" /><text x={P.l - 8} y={y(t) + 4} className="dh-axis" textAnchor="end">{t}</text></g>)}
        {months.map(o => <text key={o.m} x={x(o.i)} y={H - 6} className="dh-axis" textAnchor={o.i ? "middle" : "start"}>{new Date(`${o.m}-15T12:00:00`).toLocaleDateString(undefined, { month: "short" })}</text>)}
        <path d={area} fill="url(#dhFill)" />
        <path d={line} className="dh-line" />
        <circle cx={x(pts.length - 1)} cy={y(pts[pts.length - 1])} r="5" className="dh-dot" />
        {hov != null && <g>
          <line x1={x(hov)} x2={x(hov)} y1={P.t} y2={H - P.b} className="dh-cross" />
          <circle cx={x(hov)} cy={y(pts[hov])} r="5" className="dh-dot" />
        </g>}
      </svg>
      {hov != null && (
        <div className="dh-tip" style={{ left: `${(x(hov) / W) * 100}%` }}>
          <b>{pts[hov].toFixed(1)}</b> health · {fmtDay(hist[hov].date)}<span>{hist[hov].books.toLocaleString()} books</span>
        </div>
      )}
    </div>
  );
}

function Spark({ vals }: { vals: number[] }) {
  if (vals.length < 2) return null;
  const lo = Math.min(...vals), hi = Math.max(...vals), W = 120, H = 30;
  const d = vals.map((v, i) => `${i ? "L" : "M"}${((i * W) / (vals.length - 1)).toFixed(1)},${(hi === lo ? H / 2 : H - 3 - ((v - lo) * (H - 6)) / (hi - lo)).toFixed(1)}`).join("");
  return <svg viewBox={`0 0 ${W} ${H}`} className="dh-spark" aria-hidden="true"><path d={d} /></svg>;
}

function Ring({ pct }: { pct: number }) {
  const r = 70, c = 2 * Math.PI * r;
  const [go, setGo] = useState(false);
  useEffect(() => { const t = setTimeout(() => setGo(true), 60); return () => clearTimeout(t); }, []);
  return (
    <svg viewBox="0 0 160 160" className="dh-ring" aria-hidden="true">
      <circle cx="80" cy="80" r={r} className="dh-ring-bg" />
      <circle cx="80" cy="80" r={r} className="dh-ring-fg" strokeDasharray={`${go ? (c * pct) / 100 : 0} ${c}`} transform="rotate(-90 80 80)" />
    </svg>
  );
}

export default function DataHealth() {
  const [hist, setHist] = useState<Snap[] | null>(null);
  const [asks, setAsks] = useState<Ask[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  useEffect(() => {
    fetch(`${BASE}/data_history.json`).then(r => r.ok ? r.json() : []).then((a: Snap[]) => setHist(Array.isArray(a) ? a.filter(s => s.books > 0) : [])).catch(() => setHist([]));
    fetch(`${BASE}/asks_log.json`).then(r => r.ok ? r.json() : null).then(d => setAsks(Array.isArray(d?.items) ? d.items : [])).catch(() => {});
    fetch(`${BASE}/open_items.json`).then(r => r.ok ? r.json() : null).then(d => setTasks(Array.isArray(d?.tasks) ? d.tasks : [])).catch(() => {});
  }, []);

  const now = hist && hist.length ? hist[hist.length - 1] : null;
  const first = hist && hist.length ? hist[0] : null;
  const sc = now ? score(now) : 0;
  const shown = useCount(sc, 1300, 1);
  const weekAgo = useMemo(() => {
    if (!hist || !now) return null;
    const cut = new Date(`${now.date}T12:00:00`); cut.setDate(cut.getDate() - 7);
    return [...hist].reverse().find(s => new Date(`${s.date}T12:00:00`) <= cut) || hist[0];
  }, [hist, now]);

  const facts = useMemo(() => {
    if (!hist || !now || !first) return [] as { big: string; small: string }[];
    const out: { big: string; small: string }[] = [];
    const gained = (k: keyof Snap) => Math.round(((now[k] as number) * now.books - (first[k] as number) * first.books) / 100);
    const w = gained("writer"); if (w > 0) out.push({ big: `+${w.toLocaleString()}`, small: `books gained a writer since ${fmtLong(first.date)}` });
    if (now.covers != null && first.covers != null) { const cv = gained("covers"); if (cv > 0) out.push({ big: `+${cv.toLocaleString()}`, small: "books now show their real cover" }); }
    const full = METRICS.filter(m => typeof now[m.k] === "number" && (now[m.k] as number) >= 99.995);
    for (const m of full) {
      // the start of the CURRENT run at 100% (it may have dipped before)
      let i = hist.length - 1;
      while (i > 0 && typeof hist[i - 1][m.k] === "number" && (hist[i - 1][m.k] as number) >= 99.995) i--;
      out.push({ big: "100%", small: `${m.label} - complete since ${fmtLong(hist[i].date)}` });
    }
    let best = { d: 0, i: 0 };
    hist.forEach((s, i) => { if (i) { const d = score(s) - score(hist[i - 1]); if (d > best.d) best = { d, i }; } });
    if (best.d > 0.2) out.push({ big: `+${best.d.toFixed(1)}`, small: `biggest single-day jump - ${fmtLong(hist[best.i].date)}` });
    const ar = gained("arc"); if (ar > 0) out.push({ big: `+${ar.toLocaleString()}`, small: "books placed in a story arc" });
    if (now.books > first.books) out.push({ big: `+${(now.books - first.books).toLocaleString()}`, small: `books added since ${fmtLong(first.date)}` });
    let streak = 0; for (let i = hist.length - 1; i > 0 && score(hist[i]) >= score(hist[i - 1]) - 0.05; i--) streak++;
    if (streak >= 3) out.push({ big: `${streak}`, small: "deploys in a row without the score slipping" });
    // Dec 9: corrections - wrong values put right (years, volumes, creators, ...), which fill rates can't show
    const fixedAll = hist.reduce((a, s) => a + (s.fixed || 0), 0);
    const cutWk = new Date(`${now.date}T12:00:00`); cutWk.setDate(cutWk.getDate() - 7);
    const fixedWk = hist.filter(s => new Date(`${s.date}T12:00:00`) > cutWk).reduce((a, s) => a + (s.fixed || 0), 0);
    if (fixedAll > 0) out.unshift({ big: fixedAll.toLocaleString(), small: `fields corrected${fixedWk ? ` - ${fixedWk.toLocaleString()} this week` : ""} (years, volumes, creators…)` });
    const unk0 = first.unknown, unk = now.unknown; if (unk0 > unk) out.push({ big: `−${(unk0 - unk).toLocaleString()}`, small: "books found a home box" });
    return out;
  }, [hist, now, first]);

  if (hist === null) return <div className="dh"><style>{CSS}</style><div className="dh-loading">Reading the history…</div></div>;
  if (!now || !first) return <div className="dh"><style>{CSS}</style><div className="dh-loading">No history yet - it fills in on the next deploy.</div></div>;

  const delta = sc - score(first), wk = weekAgo ? sc - score(weekAgo) : 0;
  const done = asks.filter(a => a.status === "done"), open = asks.filter(a => a.status === "open"), held = asks.filter(a => a.status === "held");
  const lacking = METRICS.filter(m => typeof now[m.k] === "number" && (now[m.k] as number) < 97)
    .map(m => ({ ...m, pct: now[m.k] as number, missing: Math.round(now.books * (1 - (now[m.k] as number) / 100)) }));
  const headline = sc >= 95 ? "Your data is in great shape." : sc >= 90 ? "Your data is in really good shape." : "Your data is getting cleaner every day.";

  return (
    <div className="dh">
      <style>{CSS}</style>

      <header className="dh-hero">
        <div className="dh-hero-ring">
          <Ring pct={sc} />
          <div className="dh-hero-n"><span>{shown.toFixed(1)}</span><small>health</small></div>
        </div>
        <div className="dh-hero-copy">
          <div className="dh-eyebrow">Data health · {fmtLong(now.date)}</div>
          <h1>{headline}</h1>
          <p>{now.books.toLocaleString()} books, {METRICS.length} things tracked on each.
            {delta > 0 && <> Up <b className="dh-up">+{delta.toFixed(1)} points</b> since {fmtLong(first.date)}</>}
            {wk > 0.05 && <>, <b className="dh-up">+{wk.toFixed(1)}</b> this week</>}.</p>
          <div className="dh-pills">
            <span className="dh-pill ok">✓ {done.length} done</span>
            <button className="dh-pill open" onClick={() => document.getElementById("dh-open")?.scrollIntoView({ behavior: "smooth" })}>{open.length + tasks.length} open →</button>
          </div>
        </div>
      </header>

      <Section id="journey" title="The journey" sub={`${hist.length} deploys since ${fmtLong(first.date)}`}>
        <ScoreChart hist={hist} />
        <div className="dh-chart-note">Health = the average of the {METRICS.length} fill rates below. Hover the line for any day.</div>
      </Section>

      <Section id="wins" title="Wins" sub="what all that work added up to">
        <div className="dh-facts">
          {facts.map((f, i) => <div key={i} className="dh-fact" style={{ animationDelay: `${i * 0.07}s` }}><b>{f.big}</b><span>{f.small}</span></div>)}
        </div>
      </Section>

      {hist.filter(s => typeof s.datafix === "number").length > 1 && (() => {
        const h = hist.filter(s => typeof s.datafix === "number"), now = h[h.length - 1].datafix || 0, before = h[h.length - 2].datafix || 0;
        const d = now - before;
        return (
          <Section id="dfcount" title="On Data Fix" sub={`${now.toLocaleString()} books now · ${d <= 0 ? "▼" : "▲"} ${Math.abs(d)} since the deploy before`}>
            <DfBars hist={hist.slice(-30)} />
            <div className="dh-chart-note">Books with an open problem on Data Fix (date, volume, year, cover, credits), per deploy day - lower is better. Counted from the site data each deploy; the Data Fix page itself also subtracts answers saved in this browser, so it can differ by a few.</div>
          </Section>
        );
      })()}

      {hist.some(s => (s.fixed || 0) > 0) && (
        <Section id="fixes" title="Corrections" sub="wrong values put right, per deploy day - last 30 days">
          <Bars hist={hist.slice(-30)} />
          <div className="dh-chart-note">A correction = a year, volume, creator, date, arc, title or box that changed on a book you already had. Fill rates can't show these, so they're counted here.</div>
        </Section>
      )}

      <Section id="metrics" title="Every field" sub="tap one to work on it">
        <div className="dh-metrics">
          {METRICS.filter(m => typeof now[m.k] === "number").map(m => {
            const v = now[m.k] as number, f0 = first[m.k] as number | null, d = typeof f0 === "number" ? v - f0 : 0;
            return (
              <button key={m.k} className={`dh-metric${v >= 99 ? " full" : v < 90 ? " low" : ""}`} onClick={() => nav(m.tab)} title={`Open ${m.label}`}>
                <span className="dh-m-top"><span className="dh-m-ic" aria-hidden="true">{m.icon}</span>{m.label}{v >= 99.995 && <span className="dh-m-done">✓</span>}</span>
                <span className="dh-m-v">{v >= 99.995 ? "100" : v.toFixed(v >= 99 ? 1 : 0)}<small>%</small></span>
                <span className="dh-m-bar"><i style={{ width: `${v}%` }} /></span>
                <span className="dh-m-foot"><Spark vals={hist.map(s => s[m.k]).filter((x): x is number => typeof x === "number")} />
                  {Math.abs(d) >= 0.05 && <em className={d > 0 ? "dh-up" : "dh-down"}>{d > 0 ? "▲" : "▼"} {Math.abs(d).toFixed(1)}</em>}</span>
              </button>
            );
          })}
        </div>
      </Section>

      <Section id="done" title="Done" sub={`${done.length} asks ticked off`}>
        <ul className="dh-list">
          {done.map((a, i) => (
            <li key={i} className="dh-item done"><span className="dh-tick" aria-label="Done">✓</span>
              <span className="dh-item-b"><b>{a.ask}</b>{a.note && <span>{a.note}</span>}{a.live && <span className="dh-live">↻ {a.live}</span>}</span><time>{fmtDay(a.date)}</time></li>
          ))}
        </ul>
      </Section>

      <div id="dh-open" />
      <Section id="open" title="Still open" sub={`${open.length + tasks.length} to go - each one opens where you fix it`}>
        <ul className="dh-list">
          {open.map((a, i) => (
            <li key={i} className="dh-item open"><span className="dh-cross-ic" aria-label="Open">○</span>
              <span className="dh-item-b"><b>{a.ask}</b>{a.note && <span>{a.note}</span>}{a.live && <span className="dh-live">↻ {a.live}</span>}</span>
              <button className="dh-go" onClick={() => nav(a.tab || "datafix")}>{a.tab === "datafix" || !a.tab ? "Data Fix" : "Open"} →</button></li>
          ))}
          {tasks.map(t => (
            <li key={t.id} className="dh-item open"><span className="dh-cross-ic" aria-label="Open">○</span>
              <span className="dh-item-b"><b>{t.title}</b>{t.action && <span>{t.action}</span>}</span>
              <button className="dh-go" onClick={() => nav("datafix")}>Data Fix →</button></li>
          ))}
        </ul>
        {lacking.length > 0 && <>
          <div className="dh-sub-h">Fields still filling in</div>
          <div className="dh-lack">
            {lacking.map(m => (
              <button key={m.k} className="dh-lack-i" onClick={() => nav(m.tab)}>
                <span>{m.icon} {m.label}</span><b>{m.missing.toLocaleString()}</b><small>books to go · {m.pct.toFixed(0)}% there</small>
              </button>
            ))}
            {now.unknown > 0 && <button className="dh-lack-i" onClick={() => nav("unknownboxes")}><span>📦 Unknown box</span><b>{now.unknown.toLocaleString()}</b><small>books to re-home</small></button>}
          </div>
        </>}
      </Section>
      {held.length > 0 && (
        <Section id="held" title="On hold" sub={`${held.length} parked by you - not counted as open`}>
          <ul className="dh-list">
            {held.map((a, i) => (
              <li key={i} className="dh-item open"><span className="dh-cross-ic" aria-label="On hold">⏸</span>
                <span className="dh-item-b"><b>{a.ask}</b>{a.note && <span>{a.note}</span>}</span></li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}

const CSS = `
.dh-bars{display:flex;align-items:flex-end;gap:3px;height:120px;padding-top:18px}
.dh-bar{flex:1 1 0;min-width:0;height:100%;display:flex;align-items:flex-end;position:relative}
.dh-bar i{display:block;width:100%;border-radius:3px 3px 0 0;background:var(--accent,#16a34a)}
.dh-bar b{position:absolute;top:-16px;left:50%;transform:translateX(-50%);font-size:.7rem;white-space:nowrap}

.dh{--dh-accent:#16a34a;--dh-ink:var(--text,#1d1d1f);--dh-muted:var(--muted,#6e6e73);--dh-card:var(--surface,#fff);--dh-line:var(--border,#e5e5ea);
  max-width:1080px;margin:0 auto;padding:28px 16px 64px;color:var(--dh-ink);font-family:-apple-system,BlinkMacSystemFont,"SF Pro Display","Segoe UI",Roboto,sans-serif}
.dh-loading{padding:80px 0;text-align:center;color:var(--dh-muted)}
.dh-hero{display:grid;grid-template-columns:auto minmax(0,1fr);gap:36px;align-items:center;padding:28px 8px 40px;animation:dh-rise .7s cubic-bezier(.2,.8,.2,1) both}
.dh-hero-ring{position:relative;width:200px;height:200px}
.dh-ring{width:100%;height:100%}
.dh-ring-bg{fill:none;stroke:var(--dh-line);stroke-width:12}
.dh-ring-fg{fill:none;stroke:var(--dh-accent);stroke-width:12;stroke-linecap:round;transition:stroke-dasharray 1.4s cubic-bezier(.2,.8,.2,1)}
.dh-hero-n{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center}
.dh-hero-n span{font-size:3rem;font-weight:800;letter-spacing:-.04em;font-variant-numeric:tabular-nums;line-height:1}
.dh-hero-n small{font-size:.8rem;color:var(--dh-muted);text-transform:uppercase;letter-spacing:.14em;margin-top:6px}
.dh-eyebrow{font-size:.78rem;font-weight:700;text-transform:uppercase;letter-spacing:.14em;color:var(--dh-accent)}
.dh-hero h1{font-size:clamp(1.9rem,4.4vw,3.2rem);line-height:1.05;letter-spacing:-.035em;margin:10px 0 12px;font-weight:800}
.dh-hero p{font-size:1.08rem;color:var(--dh-muted);margin:0;max-width:560px;line-height:1.5}
.dh-up{color:var(--dh-accent);font-weight:700}.dh-down{color:#d97706;font-weight:700}
.dh-pills{display:flex;gap:10px;margin-top:20px;flex-wrap:wrap}
.dh-pill{font:inherit;font-size:.9rem;font-weight:700;padding:9px 16px;border-radius:999px;border:none}
.dh-pill.ok{background:#16a34a1a;color:var(--dh-accent)}
.dh-pill.open{background:var(--dh-ink);color:var(--dh-card);cursor:pointer}
.dh-sec{border-top:1px solid var(--dh-line)}
.dh-sec-hd{all:unset;box-sizing:border-box;width:100%;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:22px 4px;cursor:pointer}
.dh-sec-hd:focus-visible{outline:2px solid var(--dh-accent);outline-offset:2px;border-radius:8px}
.dh-sec-t{display:block;font-size:1.45rem;font-weight:800;letter-spacing:-.02em}
.dh-sec-s{display:block;font-size:.88rem;color:var(--dh-muted);margin-top:3px}
.dh-chev{font-size:1.4rem;color:var(--dh-muted);transition:transform .3s;transform:rotate(-90deg)}
.dh-sec.open .dh-chev{transform:rotate(0)}
.dh-sec-body{padding:0 4px 30px;animation:dh-rise .45s cubic-bezier(.2,.8,.2,1) both}
.dh-chart{position:relative}
.dh-chart svg{width:100%;height:auto;display:block;touch-action:pan-y}
.dh-grid{stroke:var(--dh-line);stroke-width:1}
.dh-axis{font-size:11px;fill:var(--dh-muted)}
.dh-line{fill:none;stroke:var(--dh-accent);stroke-width:2.5;stroke-linejoin:round;stroke-linecap:round}
.dh-dot{fill:var(--dh-accent);stroke:var(--dh-card);stroke-width:2}
.dh-cross{stroke:var(--dh-muted);stroke-width:1;stroke-dasharray:3 3}
.dh-tip{position:absolute;top:0;transform:translateX(-50%);background:var(--dh-ink);color:var(--dh-card);font-size:.8rem;padding:6px 10px;border-radius:10px;white-space:nowrap;pointer-events:none}
.dh-tip span{display:block;opacity:.7;font-size:.72rem}
.dh-chart-note{font-size:.78rem;color:var(--dh-muted);margin-top:6px}
.dh-facts{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:14px}
.dh-fact{background:var(--dh-card);border:1px solid var(--dh-line);border-radius:20px;padding:20px;animation:dh-rise .6s cubic-bezier(.2,.8,.2,1) both}
.dh-fact b{display:block;font-size:2.2rem;font-weight:800;letter-spacing:-.04em;color:var(--dh-accent);line-height:1}
.dh-fact span{display:block;margin-top:8px;font-size:.88rem;color:var(--dh-muted);line-height:1.4}
.dh-metrics{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:14px}
.dh-metric{font:inherit;color:inherit;text-align:left;background:var(--dh-card);border:1px solid var(--dh-line);border-radius:20px;padding:16px;cursor:pointer;display:flex;flex-direction:column;gap:8px;transition:transform .25s cubic-bezier(.2,.8,.2,1),box-shadow .25s}
.dh-metric:hover{transform:translateY(-3px);box-shadow:0 12px 28px rgba(0,0,0,.08)}
.dh-m-top{font-size:.86rem;font-weight:600;display:flex;align-items:center;gap:6px}
.dh-m-done{margin-left:auto;color:var(--dh-accent);font-weight:800}
.dh-m-v{font-size:2rem;font-weight:800;letter-spacing:-.03em;line-height:1;font-variant-numeric:tabular-nums}
.dh-m-v small{font-size:1rem;color:var(--dh-muted);margin-left:1px}
.dh-m-bar{height:6px;border-radius:99px;background:var(--dh-line);overflow:hidden}
.dh-m-bar i{display:block;height:100%;border-radius:99px;background:var(--dh-accent);animation:dh-grow 1.2s cubic-bezier(.2,.8,.2,1) both;transform-origin:left}
.dh-metric.low .dh-m-bar i{background:#d97706}
.dh-m-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:30px}
.dh-m-foot em{font-style:normal;font-size:.78rem}
.dh-spark{width:96px;height:26px}
.dh-spark path{fill:none;stroke:var(--dh-muted);stroke-width:1.6;stroke-linejoin:round}
.dh-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column}
.dh-item{display:flex;align-items:center;gap:14px;padding:13px 2px;border-bottom:1px solid var(--dh-line)}
.dh-item:last-child{border-bottom:none}
.dh-tick{width:26px;height:26px;border-radius:50%;background:var(--dh-accent);color:#fff;font-weight:800;font-size:.85rem;display:flex;align-items:center;justify-content:center;flex-shrink:0}
.dh-cross-ic{width:26px;height:26px;border-radius:50%;border:2px solid #d97706;color:#d97706;font-size:.7rem;display:flex;align-items:center;justify-content:center;flex-shrink:0;box-sizing:border-box}
.dh-item-b{flex:1;min-width:0}
.dh-item-b b{display:block;font-weight:600;font-size:.95rem;overflow-wrap:anywhere}
.dh-item-b span{display:block;font-size:.82rem;color:var(--dh-muted);margin-top:2px;overflow-wrap:anywhere}
.dh-item-b .dh-live{font-size:.74rem;font-variant-numeric:tabular-nums}
.dh-item time{font-size:.78rem;color:var(--dh-muted);white-space:nowrap}
.dh-go{font:inherit;font-size:.82rem;font-weight:700;padding:7px 14px;border-radius:999px;border:none;background:var(--dh-ink);color:var(--dh-card);cursor:pointer;white-space:nowrap}
.dh-sub-h{font-size:.78rem;font-weight:700;text-transform:uppercase;letter-spacing:.12em;color:var(--dh-muted);margin:26px 0 12px}
.dh-lack{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:12px}
.dh-lack-i{font:inherit;color:inherit;text-align:left;border:1px dashed var(--dh-line);background:transparent;border-radius:16px;padding:14px;cursor:pointer;display:flex;flex-direction:column;gap:2px}
.dh-lack-i span{font-size:.85rem;font-weight:600}
.dh-lack-i b{font-size:1.6rem;font-weight:800;letter-spacing:-.03em}
.dh-lack-i small{font-size:.76rem;color:var(--dh-muted)}
@keyframes dh-rise{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}
@keyframes dh-grow{from{transform:scaleX(0)}to{transform:scaleX(1)}}
@media (max-width:700px){
  .dh-hero{grid-template-columns:minmax(0,1fr);justify-items:center;text-align:center;gap:20px;padding-top:12px}
  .dh-hero-ring{width:170px;height:170px}
  .dh-pills{justify-content:center}
  .dh-item{flex-wrap:wrap}
  .dh-item time{order:3}
  .dh-axis{font-size:22px}
  .dh-facts{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
  .dh-fact{padding:16px;border-radius:16px}.dh-fact b{font-size:1.7rem}
  .dh-metrics,.dh-lack{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
}
@media (prefers-reduced-motion:reduce){.dh *{animation:none!important;transition:none!important}}
`;
