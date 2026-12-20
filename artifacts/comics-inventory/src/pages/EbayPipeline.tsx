// eBay prices (rebuilt Dec 9). Was the July build log (a "July 4 run", the old claude/upbeat-babbage branch,
// "Step 7 - deploying"). Now a live view of the eBay sold prices in the app: coverage, how much each price can be
// trusted (number of sold comps), what moved since the frozen baseline, what to price next and where comps
// disagree. The 5-step flow at the bottom describes the pipeline as the code runs it today.
import { useMemo, useState } from "react";
import { DATA, type Comic } from "@/data/data";
import ComicDrawer from "@/components/ComicDrawer";
import { CoverImage } from "@/components/CoverImage";
import { priceOf, money, useBaseline, baseKey, trendOf, shortDate } from "@/lib/priceTrend";
import { ebaySoldUrl } from "@/lib/ebayLink";
import { bookLabel } from "@/lib/selling";

const nm = (c: Comic) => { const m = String(c.Value_NM || "").match(/(\d+(?:\.\d+)?)/); return m ? parseFloat(m[1]) : 0; };
const hasEbay = (c: Comic) => (c.eBay_Median ?? c.eBay_Avg ?? 0) > 0;

const CSS = `
.ep{max-width:1100px;margin:0 auto;padding:0 16px 64px}
.ep-hero{padding:22px 0 6px}.ep-hero h2{margin:0}.ep-hero p{margin:4px 0 0;color:var(--muted2);font-size:.88rem}
.ep-stats{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,160px),1fr));gap:10px;margin:14px 0}
.ep-hero .ep-warn{background:#fef3c7;color:#78350f;border:1.5px solid #f59e0b;border-radius:10px;padding:8px 12px;font-size:.84rem;margin:8px 0 0}
.ep-stat{background:var(--surface);border:1.5px solid var(--border);border-radius:12px;padding:12px 14px}
.ep-stat b{display:block;font-size:1.45rem;font-variant-numeric:tabular-nums}.ep-stat span{font-size:.76rem;color:var(--muted2)}
.ep-sec{margin-top:26px}.ep-sec h3{margin:0 0 4px;font-size:1.1rem;letter-spacing:-.01em}.ep-sec > p{margin:0 0 10px;color:var(--muted2);font-size:.84rem}
.ep-bar{display:flex;height:26px;border-radius:999px;overflow:hidden;border:1.5px solid var(--border)}
.ep-bar div{display:flex;align-items:center;justify-content:center;color:#fff;font-size:.72rem;font-weight:700;min-width:0;overflow:hidden;white-space:nowrap}
.ep-leg{display:flex;gap:14px;flex-wrap:wrap;margin-top:6px;font-size:.78rem;color:var(--muted2)}
.ep-leg i{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:5px}
.ep-list{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,300px),1fr));gap:8px}
.ep-row{display:flex;gap:10px;align-items:center;padding:8px;border:1.5px solid var(--border);border-radius:12px;background:var(--surface);cursor:pointer;min-width:0}
.ep-mid{flex:1;min-width:0}.ep-t{font-weight:700;overflow-wrap:anywhere}.ep-s{font-size:.76rem;color:var(--muted2);overflow-wrap:anywhere}
.ep-r{text-align:right;flex-shrink:0;font-variant-numeric:tabular-nums}.ep-r a{font-size:.72rem}
.up{color:#15803d}.down{color:#dc2626}
.ep-flow{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,180px),1fr));gap:10px;counter-reset:s}
.ep-step{background:var(--surface);border:1.5px solid var(--border);border-radius:14px;padding:12px;position:relative}
.ep-step::before{counter-increment:s;content:counter(s);position:absolute;top:10px;right:12px;font-weight:800;color:var(--muted2)}
.ep-step b{display:block;margin-bottom:4px}.ep-step span{font-size:.8rem;color:var(--muted2);line-height:1.45}
.ep-tabs{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px}
.ep-tab{border:1.5px solid var(--border);background:var(--surface);border-radius:999px;padding:6px 12px;cursor:pointer;font-weight:600;color:var(--muted2)}
.ep-tab.on{background:var(--text);color:var(--surface);border-color:var(--text)}
`;

type Tab = "next" | "spread" | "up" | "down";

export default function EbayPipeline() {
  const all = DATA.comics as Comic[];
  const base = useBaseline();
  const [tab, setTab] = useState<Tab>("next");
  const [drawer, setDrawer] = useState<Comic | null>(null);

  const s = useMemo(() => {
    const priced = all.filter(hasEbay);
    const addr = all.filter(c => nm(c) >= 10);
    const conf = { thin: 0, ok: 0, strong: 0 };
    for (const c of priced) { const n = c.eBay_Count || 0; if (n >= 10) conf.strong++; else if (n >= 3) conf.ok++; else conf.thin++; }
    const next = all.filter(c => !hasEbay(c) && nm(c) >= 10).sort((a, b) => nm(b) - nm(a));
    const ratio = (c: Comic) => (c.eBay_High || 0) / (c.eBay_Median || 1);
    const spread = priced.filter(c => (c.eBay_Count || 0) >= 3 && (c.eBay_Median || 0) > 0 && ratio(c) >= 5)
      .sort((a, b) => ratio(b) - ratio(a));
    return { priced, addr, addrPriced: addr.filter(hasEbay).length, conf, next, spread,
             value: priced.reduce((n, c) => n + priceOf(c), 0) };
  }, [all]);
  const moves = useMemo(() => {
    if (!base) return { up: [] as Comic[], down: [] as Comic[] };
    const t = s.priced.map(c => ({ c, tr: trendOf(priceOf(c), base.prices[baseKey(c)]) })).filter(x => x.tr);
    return { up: t.filter(x => x.tr!.dir === "up").sort((a, b) => b.tr!.pct - a.tr!.pct).map(x => x.c),
             down: t.filter(x => x.tr!.dir === "down").sort((a, b) => a.tr!.pct - b.tr!.pct).map(x => x.c) };
  }, [s, base]);
  const total = s.priced.length || 1;
  const list = tab === "next" ? s.next : tab === "spread" ? s.spread : moves[tab];

  return (
    <div className="ep">
      <style>{CSS}</style>
      <div className="ep-hero">
        <h2>eBay prices</h2>
        <p>Live: every eBay price in the app, how far to trust it, what moved, and what to price next.</p>
        <p className="ep-warn">Heads up: these are eBay <b>asking</b> prices (live listings), not sales. eBay's search API does not return sold items; real sold prices need eBay's Marketplace Insights access (application pending).</p>
      </div>
      <div className="ep-stats">
        <div className="ep-stat"><b>{s.priced.length.toLocaleString()}</b><span>books with eBay asking prices (of {all.length.toLocaleString()})</span></div>
        <div className="ep-stat"><b>{Math.round((100 * s.addrPriced) / (s.addr.length || 1))}%</b><span>of $10+ books priced ({s.addrPriced.toLocaleString()} / {s.addr.length.toLocaleString()})</span></div>
        <div className="ep-stat"><b>{money(s.value)}</b><span>eBay value of priced books</span></div>
        <div className="ep-stat"><b>{s.next.length.toLocaleString()}</b><span>$10+ books still unpriced</span></div>
      </div>

      <div className="ep-sec">
        <h3>How much to trust each price</h3>
        <p>By number of listings behind it. Fewer than 3 is held back from the sheet by the write step.</p>
        <div className="ep-bar">
          <div style={{ width: `${(100 * s.conf.strong) / total}%`, background: "#16a34a" }}>{s.conf.strong.toLocaleString()}</div>
          <div style={{ width: `${(100 * s.conf.ok) / total}%`, background: "#0ea5e9" }}>{s.conf.ok.toLocaleString()}</div>
          <div style={{ width: `${(100 * s.conf.thin) / total}%`, background: "#f59e0b" }}>{s.conf.thin.toLocaleString()}</div>
        </div>
        <div className="ep-leg"><span><i style={{ background: "#16a34a" }} />10+ sales</span><span><i style={{ background: "#0ea5e9" }} />3-9 sales</span>
          <span><i style={{ background: "#f59e0b" }} />1-2 sales</span></div>
      </div>

      <div className="ep-sec">
        <h3>Books</h3>
        <div className="ep-tabs">
          {([["next", `Price next (${s.next.length})`], ["spread", `Comps disagree (${s.spread.length})`],
             ["up", `Up since ${base ? shortDate(base.date) : "baseline"} (${moves.up.length})`], ["down", `Down (${moves.down.length})`]] as [Tab, string][])
            .map(([id, l]) => <button key={id} className={`ep-tab${tab === id ? " on" : ""}`} onClick={() => setTab(id)}>{l}</button>)}
        </div>
        <p className="ep-s" style={{ margin: "0 0 10px" }}>
          {tab === "next" ? "Sheet NM $10+ with no eBay price yet - the next eBay run's queue, most valuable first."
            : tab === "spread" ? "Highest sale 5x+ the median - usually a slab, signed copy or variant mixed into the comps. Check before you list."
            : `Moves of 5%+ against the baseline frozen ${base ? shortDate(base.date) : ""} (corrections re-freeze it, so these are market moves).`}</p>
        <div className="ep-list">
          {list.slice(0, 40).map(c => {
            const was = base?.prices[baseKey(c)];
            return (
              <div key={(c.Entry || "") + bookLabel(c) + c.Box} className="ep-row" onClick={() => setDrawer(c)}>
                <CoverImage comic={c} width={36} height={54} style={{ borderRadius: 4, flexShrink: 0 }} titleLink={false} />
                <div className="ep-mid">
                  <div className="ep-t">{bookLabel(c)} <span className="ep-s">({c.Year})</span></div>
                  <div className="ep-s">{tab === "spread" ? `median ${money(c.eBay_Median || 0)}, high ${money(c.eBay_High || 0)} · ${c.eBay_Count} sales`
                    : tab === "next" ? `Sheet NM ${c.Value_NM} · Box ${c.Box}` : `${c.eBay_Count} sales · Box ${c.Box}`}</div>
                </div>
                <div className="ep-r">
                  <b>{money(priceOf(c))}</b>
                  {(tab === "up" || tab === "down") && was ? <div className={tab}>{tab === "up" ? "▲" : "▼"} from {money(was)}</div> : null}
                  <div><a href={ebaySoldUrl(c)} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()}>eBay sold ↗</a></div>
                </div>
              </div>
            );
          })}
        </div>
        {!list.length && <p className="ep-s">{base || tab === "next" || tab === "spread" ? "Nothing here right now." : "Loading the baseline…"}</p>}
      </div>

      <div className="ep-sec">
        <h3>How a price gets here</h3>
        <p>The pipeline as it runs today (brb_all + the eBay scripts on the Mac).</p>
        <div className="ep-flow">
          <div className="ep-step"><b>Search eBay listings</b><span>brb_ebay_pricing.py searches eBay's live listings (asking prices), using each book's eBay title ("1st print" for 2010+ books).</span></div>
          <div className="ep-step"><b>Check the comps</b><span>Title-checked, and comps from another volume (year 2+ off) are refused.</span></div>
          <div className="ep-step"><b>Gate the risky ones</b><span>Fewer than 3 listings and big rises are held back for a look.</span></div>
          <div className="ep-step"><b>Write - with your y</b><span>brb_ebay_write.py writes the sheet only after a report and your y, under a safety limit.</span></div>
          <div className="ep-step"><b>Deploy + baseline</b><span>brb.py ships it; after a correction the ▲▼ baseline is re-frozen so arrows show real moves.</span></div>
        </div>
      </div>
      {drawer && <ComicDrawer comic={drawer as never} onClose={() => setDrawer(null)} />}
    </div>
  );
}
