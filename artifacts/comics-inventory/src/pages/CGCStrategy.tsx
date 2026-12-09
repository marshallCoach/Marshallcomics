// CGC (rebuilt Dec 9). Was a hand-typed mid-2026 plan: 28 books with box numbers from the May import, assumed
// fees, "projected" graded values and a Terrificon countdown. Now it is computed from the live inventory:
//   at CGC now   - books whose Box # is a CGC / pressing status (BOX_STATUS_ALLOWLIST, e.g. "AT CGC — Roy Thomas SS")
//   slabbed      - books whose Condition / notes say CGC / CBCS / PGX
//   next to send - the sheet's CGC-worthy flag, on a shelf, not yet slabbed, most valuable first
//   signed       - signed books on the shelf that are not slabbed yet
// Prices are today's market price (eBay sold first, sheet NM fallback). Fees are YOUR inputs; the page shows the
// graded sale you need to break even - it never invents a graded value.
import { useMemo, useState } from "react";
import { DATA, type Comic } from "@/data/data";
import { CoverImage } from "@/components/CoverImage";
import ComicDrawer from "@/components/ComicDrawer";
import { priceOf, money } from "@/lib/priceTrend";
import { ebaySoldUrl } from "@/lib/ebayLink";
import { bookLabel, cgcCandidates, inHand, isSigned, isSlabbed, priceSource, sellReason, signersOf } from "@/lib/selling";

const CSS = `
.cg{max-width:1100px;margin:0 auto;padding:0 16px 56px}
.cg-hero{padding:22px 0 6px}.cg-hero h2{margin:0}.cg-hero p{margin:4px 0 0;color:var(--muted2);font-size:.88rem}
.cg-stats{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,160px),1fr));gap:10px;margin:14px 0}
.cg-stat{background:var(--surface);border:1.5px solid var(--border);border-radius:12px;padding:12px 14px;cursor:pointer;text-align:left;color:var(--text)}
.cg-stat b{display:block;font-size:1.45rem;font-variant-numeric:tabular-nums}.cg-stat span{font-size:.76rem;color:var(--muted2)}
.cg-stat.on{border-color:var(--text);box-shadow:0 0 0 1px var(--text)}
.cg-tools{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin:4px 0 10px;font-size:.84rem;color:var(--muted2)}
.cg-tools input{border:1.5px solid var(--border);border-radius:8px;padding:7px 10px;background:var(--surface);color:var(--text);max-width:100%}
.cg-tools input[type=number]{width:80px}
.cg-note{font-size:.8rem;color:var(--muted2);margin:0 0 12px;line-height:1.5}
.cg-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,250px),1fr));gap:10px}
.cg-card{display:flex;gap:10px;padding:10px;border:1.5px solid var(--border);border-radius:12px;background:var(--surface);cursor:pointer;min-width:0}
.cg-mid{min-width:0;flex:1}.cg-t{font-weight:700;overflow-wrap:anywhere}
.cg-sub{font-size:.76rem;color:var(--muted2);overflow-wrap:anywhere}.cg-p{font-weight:700;font-variant-numeric:tabular-nums}
.cg-be{font-size:.74rem;color:#15803d;font-weight:600}.cg-card a{font-size:.74rem}
.cg-group{margin:6px 0 4px;font-weight:700}
.cg-empty{color:var(--muted2);padding:20px 0}
`;

type View = "next" | "signed" | "atcgc" | "slabbed";

export default function CGCStrategy() {
  const all = DATA.comics as Comic[];
  const [view, setView] = useState<View>("next");
  const [q, setQ] = useState("");
  const [fee, setFee] = useState(() => Number(localStorage.getItem("sd_cgc_fee") || 0) || 0);
  const [press, setPress] = useState(() => Number(localStorage.getItem("sd_press_fee") || 0) || 0);
  const [drawer, setDrawer] = useState<Comic | null>(null);

  const lists = useMemo(() => {
    const atcgc = all.filter(c => /^AT\b/i.test(String(c.Box || "")));
    const slabbed = all.filter(isSlabbed);
    const signed = all.filter(c => inHand(c) && isSigned(c) && !isSlabbed(c)).sort((a, b) => priceOf(b) - priceOf(a));
    return { next: cgcCandidates(all, 100000), signed, atcgc, slabbed: [...slabbed].sort((a, b) => priceOf(b) - priceOf(a)) };
  }, [all]);
  const val = (xs: Comic[]) => xs.reduce((n, c) => n + priceOf(c), 0);
  const ql = q.trim().toLowerCase();
  const shown = lists[view].filter(c => !ql || `${c.Title} ${c.Issue} ${c.Writer} ${c.Signed_By} ${c.Box}`.toLowerCase().includes(ql));
  const groups = useMemo(() => {   // At CGC: one group per submission (the status box names it)
    const m = new Map<string, Comic[]>();
    for (const c of shown) { const k = view === "atcgc" ? String(c.Box) : ""; (m.get(k) ?? m.set(k, []).get(k)!).push(c); }
    return [...m.entries()];
  }, [shown, view]);
  const setNum = (k: string, v: string, f: (n: number) => void) => { const n = Math.max(0, Number(v) || 0); f(n); try { localStorage.setItem(k, String(n)); } catch { /* ignore */ } };

  const tiles: [View, string, Comic[]][] = [
    ["next", "CGC-worthy, ready to send", lists.next], ["signed", "signed, not slabbed", lists.signed],
    ["atcgc", "at CGC / pressing now", lists.atcgc], ["slabbed", "already slabbed", lists.slabbed]];

  return (
    <div className="cg">
      <style>{CSS}</style>
      <div className="cg-hero">
        <h2>CGC</h2>
        <p>Live from your inventory: what to send next, what's out at CGC, and what's already slabbed - at today's market prices.</p>
      </div>
      <div className="cg-stats">
        {tiles.map(([id, l, xs]) => (
          <button key={id} className={`cg-stat${view === id ? " on" : ""}`} onClick={() => setView(id)}>
            <b>{xs.length.toLocaleString()}</b><span>{l} · {money(val(xs))}</span>
          </button>
        ))}
      </div>
      <div className="cg-tools">
        <input placeholder="Search title, writer, signer, box" value={q} onChange={e => setQ(e.target.value)} />
        {(view === "next" || view === "signed") && <>
          <label>CGC fee $<input type="number" value={fee || ""} placeholder="0" onChange={e => setNum("sd_cgc_fee", e.target.value, setFee)} /></label>
          <label>Pressing $<input type="number" value={press || ""} placeholder="0" onChange={e => setNum("sd_press_fee", e.target.value, setPress)} /></label>
        </>}
      </div>
      {(view === "next" || view === "signed") && <p className="cg-note">Enter your CGC tier fee and pressing cost (shared with the Seller
        Dashboard): each book then shows the graded sale price you need just to break even.</p>}

      {groups.map(([g, xs]) => (
        <div key={g || "all"}>
          {g && <div className="cg-group">{g} · {xs.length} books · {money(val(xs))}</div>}
          <div className="cg-grid">
            {xs.slice(0, 120).map(c => (
              <div key={(c.Entry || "") + bookLabel(c) + c.Box} className="cg-card" onClick={() => setDrawer(c)}>
                <CoverImage comic={c} width={50} height={75} style={{ borderRadius: 4, flexShrink: 0 }} titleLink={false} />
                <div className="cg-mid">
                  <div className="cg-t">{bookLabel(c)} <span className="cg-sub">({c.Year})</span></div>
                  <div className="cg-sub">{(view === "signed" ? `Signed by ${signersOf(c).join(" & ")}` : sellReason(c)) || c.Writer}</div>
                  <div className="cg-sub">Box {c.Box}{c.Condition ? ` · ${c.Condition}` : ""}</div>
                  <div><span className="cg-p">{money(priceOf(c))}</span> <span className="cg-sub">{priceSource(c)}</span></div>
                  {(view === "next" || view === "signed") && (fee + press) > 0 && <div className="cg-be">break-even graded: {money(priceOf(c) + fee + press)}</div>}
                  <a href={ebaySoldUrl(c)} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()}>eBay sold ↗</a>
                </div>
              </div>
            ))}
          </div>
          {xs.length > 120 && <p className="cg-note">+ {xs.length - 120} more - search to narrow.</p>}
        </div>
      ))}
      {!shown.length && <div className="cg-empty">{view === "atcgc" ? "No books are marked as out at CGC or pressing right now." : "No books match."}</div>}
      {drawer && <ComicDrawer comic={drawer as never} onClose={() => setDrawer(null)} />}
    </div>
  );
}
