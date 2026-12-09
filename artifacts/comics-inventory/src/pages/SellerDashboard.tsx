// Seller Dashboard (rebuilt Dec 9). The old page was hand-typed in June: an action plan around Terrificon
// (Aug 7), a CGC queue and a "Top 30" with box numbers from the May import and projected graded returns nobody
// could source. Now every number comes from the live inventory: today's market price (eBay sold comps first,
// sheet NM fallback), the sheet's CGC-worthy flag, and the sellable-duplicates list brb.py rebuilds each deploy.
// CGC math uses only YOUR fee + pressing inputs: it shows the graded sale you need to break even - no guesses.
import { useMemo, useState } from "react";
import { DATA, type Comic } from "@/data/data";
import { CoverImage } from "@/components/CoverImage";
import ComicDrawer from "@/components/ComicDrawer";
import sellDupes from "@/data/ebaySellDupes.json";
import { priceOf, money } from "@/lib/priceTrend";
import { navTo } from "@/lib/nav";
import { ebaySoldUrl } from "@/lib/ebayLink";
import { bookLabel, cgcCandidates, inHand, isSigned, priceSource, sellReason, topSellers } from "@/lib/selling";

const CSS = `
.sd-wrap{max-width:1100px;margin:0 auto;padding:0 16px 56px}
.sd-hero{padding:22px 0 6px}.sd-hero h2{margin:0}.sd-hero p{margin:4px 0 0;color:var(--muted2);font-size:.88rem}
.sd-stats{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,150px),1fr));gap:10px;margin:14px 0}
.sd-stat{background:var(--surface);border:1.5px solid var(--border);border-radius:12px;padding:12px 14px;min-width:0}
.sd-stat b{display:block;font-size:1.45rem;font-variant-numeric:tabular-nums}.sd-stat span{font-size:.75rem;color:var(--muted2)}
.sd-tabs{display:flex;gap:6px;flex-wrap:wrap;margin:6px 0 12px}
.sd-tab{border:1.5px solid var(--border);background:var(--surface);border-radius:999px;padding:7px 14px;cursor:pointer;font-weight:600;color:var(--muted2)}
.sd-tab.on{background:var(--text);color:var(--surface);border-color:var(--text)}
.sd-tools{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px;font-size:.84rem;color:var(--muted2)}
.sd-tools input{border:1.5px solid var(--border);border-radius:8px;padding:7px 10px;background:var(--surface);color:var(--text);min-width:0;max-width:100%}
.sd-tools input[type=number]{width:80px}
.sd-row{display:flex;gap:12px;align-items:center;padding:10px;border:1.5px solid var(--border);border-radius:12px;
  background:var(--surface);margin-bottom:8px;cursor:pointer;min-width:0}
.sd-rank{width:26px;text-align:center;font-weight:700;color:var(--muted2);flex-shrink:0}
.sd-mid{flex:1;min-width:0}.sd-t{font-weight:700;overflow-wrap:anywhere}.sd-sub{font-size:.78rem;color:var(--muted2);overflow-wrap:anywhere}
.sd-r{text-align:right;flex-shrink:0}.sd-p{font-weight:700;font-variant-numeric:tabular-nums}
.sd-r a{font-size:.74rem}.sd-be{font-size:.74rem;color:var(--muted2)}
.sd-note{font-size:.8rem;color:var(--muted2);margin:6px 0 12px;line-height:1.5}
.sd-dup{background:var(--surface);border:1.5px solid var(--border);border-radius:12px;padding:16px}
.sd-dup button{margin:10px 8px 0 0;border:0;border-radius:999px;padding:8px 14px;font-weight:600;cursor:pointer;background:var(--red);color:#fff}
@media (max-width:420px){.sd-rank{display:none}}
`;

type Tab = "sell" | "cgc" | "dupes";

export default function SellerDashboard() {
  const all = DATA.comics as Comic[];
  const [tab, setTab] = useState<Tab>("sell");
  const [q, setQ] = useState("");
  const [fee, setFee] = useState(() => Number(localStorage.getItem("sd_cgc_fee") || 0) || 0);
  const [press, setPress] = useState(() => Number(localStorage.getItem("sd_press_fee") || 0) || 0);
  const [drawer, setDrawer] = useState<Comic | null>(null);

  const top = useMemo(() => topSellers(all, 200), [all]);
  const cgc = useMemo(() => cgcCandidates(all), [all]);
  const stats = useMemo(() => {
    const shelf = all.filter(c => inHand(c) && priceOf(c) > 0);
    return { shelf: shelf.length, value: shelf.reduce((n, c) => n + priceOf(c), 0),
             top30: top.slice(0, 30).reduce((n, c) => n + priceOf(c), 0),
             signed: shelf.filter(isSigned).length };
  }, [all, top]);
  const ql = q.trim().toLowerCase();
  const list = (tab === "sell" ? top : cgc).filter(c => !ql || `${c.Title} ${c.Issue} ${c.Writer} ${c.Signed_By} ${c.Box}`.toLowerCase().includes(ql));
  const shown = tab === "sell" && !ql ? list.slice(0, 30) : list;
  const setNum = (k: string, v: string, f: (n: number) => void) => { const n = Math.max(0, Number(v) || 0); f(n); try { localStorage.setItem(k, String(n)); } catch { /* ignore */ } };
  const d = sellDupes as { sellableCount?: number; groupCount?: number; estValue?: number };

  return (
    <div className="sd-wrap">
      <style>{CSS}</style>
      <div className="sd-hero">
        <h2>Seller Dashboard</h2>
        <p>Live from your inventory - today's market prices, nothing hand-typed. Tap a book for its drawer.</p>
      </div>
      <div className="sd-stats">
        <div className="sd-stat"><b>{money(stats.value)}</b><span>on your shelves ({stats.shelf.toLocaleString()} priced books)</span></div>
        <div className="sd-stat"><b>{money(stats.top30)}</b><span>in your top 30 books</span></div>
        <div className="sd-stat"><b>{cgc.length}</b><span>CGC-worthy, not yet slabbed</span></div>
        <div className="sd-stat"><b>{stats.signed}</b><span>signed books on the shelf</span></div>
        <div className="sd-stat"><b>{(d.sellableCount ?? 0).toLocaleString()}</b><span>spare duplicate copies (~{money(d.estValue ?? 0)} NM)</span></div>
      </div>

      <div className="sd-tabs">
        {([["sell", "💰 Top sellers"], ["cgc", "📋 CGC candidates"], ["dupes", "📦 Duplicates"]] as [Tab, string][]).map(([id, l]) => (
          <button key={id} className={`sd-tab${tab === id ? " on" : ""}`} onClick={() => setTab(id)}>{l}</button>
        ))}
      </div>

      {tab !== "dupes" && (
        <div className="sd-tools">
          <input placeholder="Search title, writer, signer, box" value={q} onChange={e => setQ(e.target.value)} />
          {tab === "cgc" && <>
            <label>CGC fee $<input type="number" value={fee || ""} placeholder="0" onChange={e => setNum("sd_cgc_fee", e.target.value, setFee)} /></label>
            <label>Pressing $<input type="number" value={press || ""} placeholder="0" onChange={e => setNum("sd_press_fee", e.target.value, setPress)} /></label>
          </>}
        </div>
      )}
      {tab === "cgc" && <div className="sd-note">Books the sheet marks CGC-worthy that are on a shelf and not already slabbed. Enter your
        CGC tier fee and pressing cost: each book shows the graded sale price you'd need just to break even.</div>}

      {tab !== "dupes" && shown.map((c, i) => (
        <div key={(c.Entry || "") + bookLabel(c) + c.Box} className="sd-row" onClick={() => setDrawer(c)}>
          <span className="sd-rank">{i + 1}</span>
          <CoverImage comic={c} width={44} height={66} style={{ borderRadius: 4, flexShrink: 0 }} titleLink={false} />
          <div className="sd-mid">
            <div className="sd-t">{bookLabel(c)} <span className="sd-sub">({c.Year})</span></div>
            <div className="sd-sub">{sellReason(c) || c.Writer} · Box {c.Box}</div>
          </div>
          <div className="sd-r">
            <div className="sd-p">{money(priceOf(c))}</div>
            <div className="sd-be">{priceSource(c)}</div>
            {tab === "cgc" && (fee + press) > 0 && <div className="sd-be">break-even graded: {money(priceOf(c) + fee + press)}</div>}
            <a href={ebaySoldUrl(c)} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()}>eBay sold ↗</a>
          </div>
        </div>
      ))}
      {tab !== "dupes" && !shown.length && <div className="sd-note">No books match.</div>}
      {tab === "sell" && !ql && top.length > 30 && <div className="sd-note">Showing your top 30 - search to reach the other {top.length - 30}.</div>}

      {tab === "dupes" && (
        <div className="sd-dup">
          <b>{(d.sellableCount ?? 0).toLocaleString()} spare copies in {(d.groupCount ?? 0).toLocaleString()} duplicate groups</b>
          <div className="sd-note">Rebuilt every deploy from the duplicates list (CC cover boxes are never counted). The listing guide
            walks each one onto eBay.</div>
          <button onClick={() => navTo("ebaylistingguide")}>Open the listing guide →</button>
          <button onClick={() => navTo("duplicates")}>See the duplicates →</button>
        </div>
      )}
      {drawer && <ComicDrawer comic={drawer as never} onClose={() => setDrawer(null)} />}
    </div>
  );
}
