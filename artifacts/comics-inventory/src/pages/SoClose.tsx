// 🎯 So close (Dec 14, Robert: "for the stories missing just 1 or 2 issues, are there any close guesses anywhere in the
// data worth reviewing? add them to the Data Fix nav in a quick page with Fandom link").
// The same "so close" stories the Arcs page counts (arc length >= 3, 1-2 issues missing from the run). For each missing
// issue this page looks everywhere in the data for a book that might BE it:
//   🔁 the same issue number filed under another volume of the title     (a mis-volumed copy - Batman Vol 2 #31 / Vol 3)
//   👯 a doubled issue right next door in the same run                     (two #4s while #5 is missing - one may be #5)
//   🗂️ the issue on a catalog tab (Pulled Covers / Cover Box / CC boxes)    (owned, but never typed into the inventory)
//   📦 a Box UNKNOWN book of the same title                                (needs re-homing anyway - check its number)
// "This is it" on an inventory book saves a Fandom-link answer (the missing issue's page) in the Data Fix store: Export
// it and the Mac's Fandom override turns that book into the missing issue - title, volume, issue, year, creators, cover.
import { useMemo, useState } from "react";
import BoxDayTick from "@/components/BoxDayTick";
import { DATA, type Comic } from "@/data/data";
import { arcOf, arcIssueRange } from "@/lib/arc";
import { titleNorm } from "@/lib/titleCount";
import { openArc } from "@/lib/nav";
import { ebayLiveUrl } from "@/lib/ebayLink";
import { loadFixes, saveFixes, exportFixes, type FixRecord } from "@/lib/fixStore";
import ComicDrawer, { type DrawerComic } from "@/components/ComicDrawer";
import CbrBadge from "@/components/CbrBadge";

const ALL: Comic[] = DATA.comics;
const n0 = (v?: string) => { const n = parseFloat(String(v ?? "").replace(/^#/, "")); return Number.isFinite(n) ? n : null; };
const vol = (c: Comic) => String(c.Volume || "1").trim() || "1";
const wikiOf = (p?: string) => (/^dc|vertigo|wildstorm/i.test(p || "") ? "dc" : "marvel");
const fandom = (wiki: string, title: string, v: string, n: number) => `https://${wiki}.fandom.com/wiki/${encodeURIComponent(`${title} Vol ${v} ${n}`.replace(/ /g, "_"))}`;
const PROBLEM = "so-close";

type Cand = { kind: "vol" | "double" | "catalog" | "unknown"; label: string; c?: Comic; why: string; score: number };
type Miss = { key: string; title: string; vol: string; arc: string; n: number; years: string; publisher: string; length: number; owned: number; cands: Cand[]; books: Comic[] };

export default function SoClose() {
  const [fixes, setFixes] = useState<Map<string, FixRecord>>(loadFixes);
  const [onlyCands, setOnlyCands] = useState(true);
  const [shown, setShown] = useState(40);
  const [drawer, setDrawer] = useState<DrawerComic | null>(null);

  const rows = useMemo<Miss[]>(() => {
    // the stories (same grouping as the Arcs page)
    const groups = new Map<string, { title: string; vol: string; name: string; books: Comic[]; length: number }>();
    for (const c of ALL) {
      const a = arcOf(c); if (!a) continue;
      const k = `${c.Title}|${vol(c)}|${a.name}`;
      const g = groups.get(k) ?? { title: c.Title, vol: vol(c), name: a.name, books: [], length: 0 };
      g.books.push(c); if (a.length) g.length = Math.max(g.length, a.length);
      groups.set(k, g);
    }
    // indexes for the guesses
    const byTitle = new Map<string, Comic[]>();
    for (const c of ALL) { const k = titleNorm(c.Title); (byTitle.get(k) ?? byTitle.set(k, []).get(k)!).push(c); }
    const cats: { tab: string; c: Record<string, unknown> }[] = [];
    const C = (DATA as unknown as { catalogs?: Record<string, unknown[]> }).catalogs || {};
    const TAB: Record<string, string> = { pulled: "Pulled Covers", box2: "Cover Box 2", box3: "Cover Box 3", ccBoxes: "CC boxes", signed: "Signed", keys: "Keys", cc: "CC catalog" };
    // only the cover tabs list books that may never have been typed in - Keys / Signed / CC catalogs mirror inventory books
    for (const [k, arr] of Object.entries(C)) if (["pulled", "box2", "box3", "ccBoxes"].includes(k))
      for (const c of (arr || []) as Record<string, unknown>[]) cats.push({ tab: TAB[k] || k, c });
    const out: Miss[] = [];
    for (const g of groups.values()) {
      if (g.length < 3) continue;
      const range = arcIssueRange(g.books); if (!range) continue;
      const owned = new Set(g.books.map(b => n0(String(b.Issue))));
      const missing = range.filter(i => !owned.has(i));
      if (!missing.length || missing.length > 2) continue;
      const ys = g.books.map(b => parseInt(String(b.Year)) || 0).filter(Boolean);
      const y0 = Math.min(...ys), y1 = Math.max(...ys);
      const same = byTitle.get(titleNorm(g.title)) || [];
      for (const n of missing) {
        const cands: Cand[] = [];
        // 🔁 same issue, another volume of the title (closer year = likelier)
        for (const c of same) if (n0(String(c.Issue)) === n && vol(c) !== g.vol) {
          const y = parseInt(String(c.Year)) || 0, near = y && y >= y0 - 1 && y <= y1 + 1;
          cands.push({ kind: "vol", c, label: `${c.Title} Vol ${vol(c)} #${n}`, why: `filed as Vol ${vol(c)} (${c.Year || "no year"}, Box ${c.Box})${near ? " - same years as this story" : ""}`, score: near ? 90 : 55 });
        }
        // 👯 a doubled issue next door in the same run
        const run = same.filter(c => vol(c) === g.vol);
        for (const d of [-2, -1, 1, 2]) {
          const twins = run.filter(c => n0(String(c.Issue)) === n + d && !/^CC/i.test(String(c.Box)));
          if (twins.length >= 2) cands.push({ kind: "double", c: twins[1], label: `${g.title} #${n + d} ×${twins.length}`, why: `you have ${twins.length} copies of #${n + d} (Boxes ${twins.map(t => t.Box).join(", ")}) - one may really be #${n}`, score: Math.abs(d) === 1 ? 70 : 50 });
        }
        // 🗂️ on a catalog tab
        if (!cands.some(x => x.kind === "vol")) for (const { tab, c } of cats) if (titleNorm(String(c.Title || "")) === titleNorm(g.title) && n0(String(c.Issue)) === n)
          cands.push({ kind: "catalog", label: `${c.Title} #${n}`, why: `on your ${tab} tab${c.Year ? ` (${c.Year})` : ""}${c.Box ? `, Box ${c.Box}` : ""} - not typed into the inventory`, score: 80 });
        // 📦 Box UNKNOWN books of the title
        const unk = same.filter(c => /^UNKNOWN/i.test(String(c.Box)) && n0(String(c.Issue)) !== n);
        if (unk.length) cands.push({ kind: "unknown", c: unk[0], label: `${unk.length} ${g.title} book${unk.length > 1 ? "s" : ""} in Box UNKNOWN`, why: `#${unk.map(u => String(u.Issue).replace(/^#/, "")).slice(0, 6).join(", #")} - worth a look while re-homing`, score: 20 });
        cands.sort((a, b) => b.score - a.score);
        out.push({ key: `${g.title}|${g.vol}|${g.name}|${n}`, title: g.title, vol: g.vol, arc: g.name, n, years: y0 === y1 ? `${y0}` : `${y0}-${y1}`,
          publisher: String(g.books[0].Publisher || ""), length: g.length, owned: g.books.length, cands, books: g.books });
      }
    }
    return out.sort((a, b) => (b.cands[0]?.score ?? 0) - (a.cands[0]?.score ?? 0) || a.title.localeCompare(b.title) || a.n - b.n);
  }, []);
  const list = rows.filter(r => !onlyCands || r.cands.some(c => c.score >= 50));
  const stories = new Set(rows.map(r => r.key.split("|").slice(0, 3).join("|"))).size;
  const withGuess = rows.filter(r => r.cands.some(c => c.score >= 50)).length;

  function itIs(r: Miss, c: Comic) {
    const id = `${c.Title}|||${c.Issue}|||${c.Box}`;
    const rec: FixRecord = { id, title: c.Title, issue: String(c.Issue), box: String(c.Box), problem: PROBLEM, kind: "fandom",
      value: fandom(wikiOf(r.publisher), r.title, r.vol, r.n), at: new Date().toISOString(), year: String(c.Year || ""), vol: vol(c),
      entry: String((c as unknown as { Entry?: string }).Entry || "") || undefined };
    setFixes(m => { const x = new Map(m).set(id, rec); saveFixes(x); return x; });
  }
  const done = rows.reduce((n, r) => n + (r.cands.some(c => c.c && fixes.get(`${c.c.Title}|||${c.c.Issue}|||${c.c.Box}`)?.problem === PROBLEM) ? 1 : 0), 0);

  return (
    <div className="sc">
      <style>{CSS}</style>
      <header className="sc-top">
        <div className="sc-eye">Data Fix · So close</div>
        <h1>{stories} stories, {rows.length} missing issues.</h1>
        <p>Before you buy: <b>{withGuess}</b> of the missing issues have a book in your data that might already be it - a copy under the wrong volume, a doubled issue next door, or a catalog-tab book never typed in. Tap <b>This is it</b> and the Fandom override turns that book into the missing issue.</p>
        <div className="sc-meta">
          <label><input type="checkbox" checked={onlyCands} onChange={e => setOnlyCands(e.target.checked)} /> Only issues with a good guess ({withGuess})</label>
          <button className="sc-btn" onClick={() => exportFixes(fixes)} disabled={!done}>⬇ Export Data Fix answers ({done})</button>
        </div>
      </header>
      <div className="sc-list">
        {list.slice(0, shown).map(r => {
          const wiki = wikiOf(r.publisher);
          return (
            <section className="sc-card" key={r.key}>
              <div className="sc-head">
                <div className="sc-name">
                  <b>{r.title}{r.vol !== "1" ? ` Vol ${r.vol}` : ""} #{r.n}</b>
                  <span>missing from <a onClick={() => openArc(r.title, r.arc, r.vol)}>{r.arc}</a><CbrBadge books={r.books} /> · {r.owned} of {r.length} owned · {r.years}</span>
                </div>
                <div className="sc-links">
                  <a href={fandom(wiki, r.title, r.vol, r.n)} target="_blank" rel="noopener noreferrer">Fandom ↗</a>
                  <a href={ebayLiveUrl({ Title: r.title, Issue: String(r.n), Year: r.years.slice(0, 4) })} target="_blank" rel="noopener noreferrer">eBay ↗</a>
                </div>
              </div>
              {r.cands.length === 0 ? <div className="sc-none">Nothing in your data looks like it - likely never bought (or never typed in).</div> : (
                <ul className="sc-cands">{r.cands.slice(0, 4).map((c, i) => {
                  const id = c.c ? `${c.c.Title}|||${c.c.Issue}|||${c.c.Box}` : "";
                  const picked = c.c && fixes.get(id)?.problem === PROBLEM;
                  return (
                    <li key={i} className={`sc-cand k-${c.kind}`}>
                      <span className="sc-ico">{c.kind === "vol" ? "🔁" : c.kind === "double" ? "👯" : c.kind === "catalog" ? "🗂️" : "📦"}</span>
                      <span className="sc-txt"><b>{c.label}</b> <em>{c.why}</em></span>
                      <span className="sc-pct">{c.score}%</span>
                      {c.c && <BoxDayTick comic={c.c} problem="so-close" page="So close" fixes={fixes} setFixes={setFixes}
                        why={`might be ${r.title}${r.vol !== "1" ? ` Vol ${r.vol}` : ""} #${r.n} - check the indicia`} />}
                      {c.c && <button className="sc-btn ghost" onClick={() => setDrawer(c.c as DrawerComic)}>Open</button>}
                      {c.c && c.kind !== "unknown" && <button className={`sc-btn${picked ? " on" : ""}`} onClick={() => itIs(r, c.c!)}>{picked ? "✓ Linked" : "This is it"}</button>}
                    </li>
                  );
                })}</ul>
              )}
            </section>
          );
        })}
        {list.length > shown && <button className="sc-btn ghost sc-more" onClick={() => setShown(n => n + 40)}>Show 40 more · {list.length - shown} to go</button>}
      </div>
      <ComicDrawer comic={drawer} onClose={() => setDrawer(null)} />
    </div>
  );
}

const CSS = `
.sc{max-width:980px;margin:0 auto;padding:22px 16px 80px;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Display","Segoe UI",Roboto,sans-serif;color:#1d1d1f;background:#f5f5f7;min-height:calc(100vh - 120px);box-sizing:border-box}
.sc-eye{font-size:.75rem;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#86868b}
.sc-top h1{font-size:clamp(1.5rem,4vw,2.2rem);font-weight:700;letter-spacing:-.02em;margin:4px 0 6px}
.sc-top p{color:#6e6e73;margin:0 0 10px;max-width:720px}
.sc-meta{display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin-bottom:14px;font-size:.88rem;color:#3a3a3c}
.sc-list{display:flex;flex-direction:column;gap:10px}
.sc-card{background:#fff;border-radius:16px;padding:12px 14px;box-shadow:0 1px 2px rgba(0,0,0,.04),0 6px 20px rgba(0,0,0,.05)}
.sc-head{display:flex;flex-wrap:wrap;gap:8px;justify-content:space-between;align-items:flex-start}
.sc-name{display:flex;flex-direction:column;gap:2px;min-width:0}.sc-name b{font-size:1.02rem;overflow-wrap:anywhere}
.sc-name span{font-size:.8rem;color:#6e6e73;overflow-wrap:anywhere}.sc-name a{color:#0071e3;cursor:pointer}
.sc-links{display:flex;gap:6px;flex-wrap:wrap}.sc-links a{font-size:.8rem;font-weight:600;padding:5px 10px;border-radius:999px;background:#eef3ff;color:#1d4ed8;text-decoration:none}
.sc-none{font-size:.82rem;color:#86868b;margin-top:6px}
.sc-cands{list-style:none;margin:8px 0 0;padding:0;display:flex;flex-direction:column;gap:6px}
.sc-cand{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:7px 10px;border-radius:12px;background:#f7f7f9}
.sc-cand.k-vol{background:#eefaf1}.sc-cand.k-catalog{background:#fff7e6}
.sc-ico{font-size:1.05rem}.sc-txt{flex:1 1 220px;min-width:0;font-size:.85rem;overflow-wrap:anywhere}.sc-txt em{font-style:normal;color:#6e6e73}
.sc-pct{font-size:.75rem;font-weight:800;color:#3a3a3c;background:#fff;border-radius:999px;padding:2px 8px}
.sc-btn{font:inherit;font-size:.8rem;font-weight:700;padding:6px 12px;border-radius:999px;border:none;background:#0071e3;color:#fff;cursor:pointer}
.sc-btn.ghost{background:#fff;color:#1d1d1f;box-shadow:0 0 0 1px rgba(0,0,0,.12)}.sc-btn.on{background:#15803d}.sc-btn:disabled{opacity:.4;cursor:default}
.sc-more{align-self:center;margin-top:8px}
`;
