// Whatnot Show Planner (rebuilt Dec 9). Was 12 hand-typed 2026 show concepts (box numbers, dates and books from
// the May import - e.g. "Box 34 = 246 books", a Priest "Tales of Suspense mini"). Now every show is built from
// the live inventory: best-of + one per signer + one per comic family, anchored on the most valuable book on
// the shelf, priced at today's market price (eBay sold comps first, sheet NM fallback).
import { useMemo, useState } from "react";
import { DATA, type Comic } from "@/data/data";
import { CoverImage } from "@/components/CoverImage";
import ComicDrawer from "@/components/ComicDrawer";
import { priceOf, money } from "@/lib/priceTrend";
import { buildShows, bookLabel, priceSource, sellReason } from "@/lib/selling";

const CSS = `
.sp-wrap{max-width:1100px;margin:0 auto;padding:0 16px 48px}
.sp-head{padding:20px 0 8px}.sp-head h2{margin:0 0 4px}.sp-head p{margin:0;color:var(--muted2);font-size:.9rem}
.sp-list{display:grid;gap:14px;grid-template-columns:repeat(auto-fill,minmax(min(100%,330px),1fr));margin-top:14px}
.sp-card{background:var(--surface);border:1.5px solid var(--border);border-radius:12px;padding:14px;min-width:0}
.sp-top{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}.sp-top b{font-size:1.02rem}
.sp-tot{margin-left:auto;font-weight:700;color:#15803d;font-variant-numeric:tabular-nums}
.sp-why{font-size:.8rem;color:var(--muted2);margin:2px 0 10px}
.sp-anchor{display:flex;gap:12px;cursor:pointer;min-width:0}.sp-anchor > div{min-width:0}
.sp-tag{font-size:.68rem;letter-spacing:.08em;color:var(--red);font-weight:700}
.sp-at{font-weight:700;overflow-wrap:anywhere}.sp-price{font-weight:700;font-variant-numeric:tabular-nums}
.sp-src{font-size:.72rem;color:var(--muted2)}.sp-pitch{font-size:.8rem;color:var(--text2);margin-top:4px;line-height:1.45;overflow-wrap:anywhere}
.sp-sup{list-style:none;margin:10px 0 0;padding:0;border-top:1px solid var(--border)}
.sp-sup li{display:flex;gap:8px;padding:6px 0;font-size:.84rem;border-bottom:1px dashed var(--border);cursor:pointer;min-width:0}
.sp-sup li span:first-child{flex:1;min-width:0;overflow-wrap:anywhere}.sp-sup li span:last-child{font-variant-numeric:tabular-nums}
.sp-more{font-size:.78rem;color:var(--muted2);margin-top:6px;background:none;border:0;padding:0;cursor:pointer;text-decoration:underline}
.sp-tips{display:grid;gap:12px;grid-template-columns:repeat(auto-fill,minmax(min(100%,220px),1fr));margin-top:26px;
  padding:16px;background:var(--surface);border:1.5px solid var(--border);border-radius:10px;font-size:.84rem;color:var(--muted2)}
.sp-tips b{display:block;color:var(--text);margin-bottom:2px}
`;

export default function ShowPlanner() {
  const shows = useMemo(() => buildShows(DATA.comics as Comic[]), []);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [drawer, setDrawer] = useState<Comic | null>(null);
  const priced = shows.reduce((n, s) => n + s.books.length, 0);

  return (
    <div className="sp-wrap">
      <style>{CSS}</style>
      <div className="sp-head">
        <h2>Whatnot Show Planner</h2>
        <p>{shows.length} show concepts built from what's on your shelves today - each anchored on its most valuable
          book. Totals are today's market prices (eBay asking price first, sheet NM otherwise), not graded guesses.
          {priced ? "" : " No priced books found."}</p>
      </div>

      <div className="sp-list">
        {shows.map(s => {
          const all = open.has(s.id);
          const rest = all ? s.books.slice(1) : s.support;
          return (
            <div key={s.id} className="sp-card">
              <div className="sp-top"><span>{s.emoji}</span><b>{s.title}</b><span className="sp-tot">{money(s.total)}</span></div>
              <div className="sp-why">{s.why}</div>
              <div className="sp-anchor" onClick={() => setDrawer(s.anchor)}>
                <CoverImage comic={s.anchor} width={74} height={111} style={{ borderRadius: 6, flexShrink: 0 }} titleLink={false} />
                <div>
                  <div className="sp-tag">ANCHOR</div>
                  <div className="sp-at">{bookLabel(s.anchor)} <span className="sp-src">({s.anchor.Year})</span></div>
                  <div><span className="sp-price">{money(priceOf(s.anchor))}</span> <span className="sp-src">{priceSource(s.anchor)} · Box {s.anchor.Box}</span></div>
                  <div className="sp-pitch">{s.anchor.Story_Pitch || sellReason(s.anchor)}</div>
                </div>
              </div>
              <ul className="sp-sup">
                {rest.map(c => (
                  <li key={(c.Entry || "") + bookLabel(c) + c.Box} onClick={() => setDrawer(c)}>
                    <span>{bookLabel(c)} <span className="sp-src">· Box {c.Box}</span></span><span>{money(priceOf(c))}</span>
                  </li>
                ))}
              </ul>
              {s.books.length > 5 && (
                <button className="sp-more" onClick={() => setOpen(o => { const n = new Set(o); n.has(s.id) ? n.delete(s.id) : n.add(s.id); return n; })}>
                  {all ? "Show less" : `+ ${s.books.length - 5} more books in this show`}
                </button>
              )}
            </div>
          );
        })}
      </div>

      <div className="sp-tips">
        <div><b>Anchor + fillers</b>1-2 anchor books that carry a story, plus fillers to keep the room moving. Don't open with the best book.</div>
        <div><b>Signed books</b>Lead with the story of the signing, not just the book.</div>
        <div><b>Price architecture</b>Start fillers low and build toward the anchor; end-of-show reveals draw the biggest bids.</div>
        <div><b>Check before you go live</b>Tap any book: the drawer shows its pitch, price source and eBay sold link.</div>
      </div>
      {drawer && <ComicDrawer comic={drawer as never} onClose={() => setDrawer(null)} />}
    </div>
  );
}
