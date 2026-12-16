// Key Issues (v2, Nov 30) — homepage look: tiles, a rotating "did you know", an era bar you can
// tap to filter, and a cover-first grid (nothing on the art). Tap a book for the full drawer
// (prices, eBay links, slab). Keys whose Year looks impossible (tools/era_suspects.py — e.g. a
// "1942" book written by Paul Levitz) carry a "⚠ year?" note so a bad date can't pose as a
// Golden Age key. Filters, sort, signed / 1st-app toggles and the Cover Boxes view are kept.
import { isCoverBuy } from "@/lib/coverBuy";
import { useEffect, useMemo, useState } from "react";
import { Fold } from "@/components/Fold";
import { useMixedFacts } from "@/lib/freshFacts";
import { DATA, type Comic } from "@/data/data";
import { CoverImage } from "@/components/CoverImage";
import ComicDrawer, { type DrawerComic } from "@/components/ComicDrawer";
import { priceOf, money } from "@/lib/priceTrend";
import { navTo } from "@/lib/nav";

const yes = (v?: string) => (v || "").toUpperCase() === "YES";
const real = (v?: string) => !!v && v.trim() !== "" && v !== "nan";
const ALL_KEYS = (DATA.comics as Comic[]).filter(c => yes(c.Key));
// Cover-box books: anything in a CC (cool-covers) box — CC1..CC6 incl. the weekly cover-buys.
const ALL_COVERS = (DATA.comics as Comic[]).filter(c => isCoverBuy(c));   // Dec 16: + cover-buys stored in 101/102
const PAGE_SIZE = 24;
const ERAS = ["Golden", "Silver", "Bronze", "Copper", "Modern"] as const;
const ERA_COL: Record<string, string> = { Golden: "#d4a017", Silver: "#9ca3af", Bronze: "#b45309", Copper: "#c2410c", Modern: "#2563eb" };
const PUB_PILLS = ["All", "Marvel", "DC", "Image", "IDW", "Dark Horse", "Other"];
// Era: the sheet's Era with "Modern Age" / "Modern" etc. folded together; blank -> from the Year
// (Golden <1956, Silver -1969, Bronze -1984, Copper -1991, Modern 1992+).
const eraOf = (c: Comic): string => {
  const e = String(c.Era || "").replace(/\s*age$/i, "").trim();
  const hit = ERAS.find(x => x.toLowerCase() === e.toLowerCase());
  if (hit) return hit;
  const y = parseInt(String(c.Year), 10);
  if (!y) return "";
  return y < 1956 ? "Golden" : y < 1970 ? "Silver" : y < 1985 ? "Bronze" : y < 1992 ? "Copper" : "Modern";
};
const boxName = (b: string) => (/^\d+$/.test(b) ? `Box ${b}` : (b || "—").split(" — ")[0]);
const idKey = (c: Comic) => `${c.Title}|${c.Issue}|${c.Volume || "1"}|${c.Box}`;

const BASE_FACTS = (() => {
  const f: string[] = [];
  const priced = [...ALL_KEYS].filter(c => priceOf(c) > 0).sort((a, b) => priceOf(b) - priceOf(a));
  if (priced[0]) f.push(`💰 Your most valuable key: ${priced[0].Title} #${priced[0].Issue} at about ${money(priceOf(priced[0]))}.`);
  const fa = ALL_KEYS.filter(c => real(c.First_App)).length;
  f.push(`🌟 ${fa.toLocaleString()} of your ${ALL_KEYS.length.toLocaleString()} keys are first appearances.`);
  const lost = ALL_KEYS.filter(c => /unknown/i.test(c.Box || "")).length;
  if (lost) f.push(`📦 ${lost} keys have no box yet — they're on Unknown → Box.`);
  const era: Record<string, number> = {};
  for (const c of ALL_KEYS) { const e = eraOf(c); if (e) era[e] = (era[e] || 0) + 1; }
  const top = Object.entries(era).sort((a, b) => b[1] - a[1])[0];
  if (top) f.push(`🕰️ ${Math.round((100 * top[1]) / ALL_KEYS.length)}% of your keys are ${top[0]} Age.`);
  const w: Record<string, number> = {};
  for (const c of ALL_KEYS) { const n = String(c.Writer || "").split(/,|&/)[0].trim(); if (n && !/various/i.test(n)) w[n] = (w[n] || 0) + 1; }
  const tw = Object.entries(w).sort((a, b) => b[1] - a[1])[0];
  if (tw) f.push(`✍️ ${tw[0]} wrote more of your keys than anyone: ${tw[1]}.`);
  const signed = ALL_KEYS.filter(c => yes(c.Signed)).length;
  if (signed) f.push(`✒️ ${signed} of your keys are signed.`);
  return f;
})();

export default function KeyCatalog() {
  const FACTS = useMixedFacts(BASE_FACTS);   // Dec 14: + fresh comic facts
  const [pub, setPub] = useState("All");
  const [era, setEra] = useState("All");
  const [search, setSearch] = useState("");
  const [signedOnly, setSignedOnly] = useState(false);
  const [firstOnly, setFirstOnly] = useState(false);
  const [sort, setSort] = useState("value");
  const [page, setPage] = useState(1);
  const [view, setView] = useState<"keys" | "covers">("keys");
  const [drawer, setDrawer] = useState<DrawerComic | null>(null);
  const [factI, setFactI] = useState(0);
  const [suspect, setSuspect] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}era_suspects.json`).then(r => (r.ok ? r.json() : null)).then(d => {
      const m = new Map<string, string>();
      for (const x of d?.items ?? []) if (x.kinds.length >= 2 || x.kinds.includes("creator") || x.kinds.includes("newbox")) m.set(`${x.title}|${x.issue}|${x.vol}|${x.box}`, x.reasons[0]);
      setSuspect(m);
    }).catch(() => {});
  }, []);
  useEffect(() => { const t = setInterval(() => setFactI(i => (i + 1) % FACTS.length), 6500); return () => clearInterval(t); }, []);

  const base = view === "keys" ? ALL_KEYS : ALL_COVERS;
  const eraCounts = useMemo(() => { const m: Record<string, number> = {}; for (const c of base) { const e = eraOf(c); if (e) m[e] = (m[e] || 0) + 1; } return m; }, [base]);
  const filtered = useMemo(() => {
    let r = base;
    if (pub !== "All") {
      if (pub === "Other") r = r.filter(c => !["MARVEL", "DC", "IMAGE", "IDW", "DARK HORSE"].some(p => (c.Publisher || "").toUpperCase().includes(p)));
      else r = r.filter(c => (c.Publisher || "").toUpperCase().includes(pub.toUpperCase()));
    }
    if (era !== "All") r = r.filter(c => eraOf(c) === era);
    if (signedOnly) r = r.filter(c => yes(c.Signed));
    if (firstOnly) r = r.filter(c => real(c.First_App));
    if (search.trim()) {
      const q = search.toLowerCase();
      r = r.filter(c => [c.Title, c.Key_Reason, c.First_App, c.Writer].some(v => String(v || "").toLowerCase().includes(q)));
    }
    const s = [...r];
    if (sort === "value") s.sort((a, b) => priceOf(b) - priceOf(a));
    else if (sort === "title") s.sort((a, b) => a.Title.localeCompare(b.Title));
    else if (sort === "era") s.sort((a, b) => ERAS.indexOf(eraOf(a) as typeof ERAS[number]) - ERAS.indexOf(eraOf(b) as typeof ERAS[number]) || (parseInt(a.Year) || 0) - (parseInt(b.Year) || 0));
    else if (sort === "box") s.sort((a, b) => (parseInt(a.Box) || 9999) - (parseInt(b.Box) || 9999));
    return s;
  }, [base, pub, era, search, signedOnly, firstOnly, sort]);

  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const slice = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const value = useMemo(() => ALL_KEYS.reduce((a, c) => a + priceOf(c), 0), []);
  const go = (p: number) => { setPage(p); window.scrollTo({ top: 0, behavior: "smooth" }); };
  const reset = () => setPage(1);
  const totalEra = Object.values(eraCounts).reduce((a, b) => a + b, 0) || 1;

  return (
    <div className="kc">
      <style>{CSS}</style>
      <header className="kc-top">
        <div className="kc-eyebrow">Key Issues</div>
        <h1 className="kc-h1">The books that carry the collection.</h1>
        <div className="kc-lede">First appearances, landmark issues and signed keys — {ALL_KEYS.length.toLocaleString()} of them, ranked by what they're worth today.</div>
      </header>

      <Fold id="kc-overview" title="Overview" meta={`${ALL_KEYS.length.toLocaleString()} keys · ${money(value)}`}>
      <div className="kc-tiles">
        <div className="kc-tile"><b>{ALL_KEYS.length.toLocaleString()}</b><span>key issues</span></div>
        <div className="kc-tile"><b>{ALL_KEYS.filter(c => real(c.First_App)).length.toLocaleString()}</b><span>first appearances</span></div>
        <div className="kc-tile"><b>{ALL_KEYS.filter(c => yes(c.Signed)).length}</b><span>signed keys</span></div>
        <div className="kc-tile"><b>{money(value)}</b><span>est. value (eBay first)</span></div>
      </div>

      <button className="kc-fact" onClick={() => setFactI(i => (i + 1) % FACTS.length)} title="Next fact">
        <span className="kc-fact-eye">Did you know</span><span className="kc-fact-t" key={factI}>{FACTS[factI % FACTS.length]}</span>
      </button>
      </Fold>

      <Fold id="kc-filters" title="Filters" meta={[view === "keys" ? "Key issues" : "Cover boxes", era !== "All" ? `${era} Age` : "", pub !== PUB_PILLS[0] ? pub : "", signedOnly ? "signed" : "", firstOnly ? "1st app" : ""].filter(Boolean).join(" · ")}>

      <div className="kc-view">
        <button className={view === "keys" ? "on" : ""} onClick={() => { setView("keys"); setEra("All"); reset(); }}>★ Key issues · {ALL_KEYS.length.toLocaleString()}</button>
        <button className={view === "covers" ? "on" : ""} onClick={() => { setView("covers"); setEra("All"); reset(); }}>🖼 Cover boxes · {ALL_COVERS.length.toLocaleString()}</button>
      </div>

      {/* era bar — tap a band to filter */}
      <div className="kc-era" role="group" aria-label="Filter by era">
        {ERAS.filter(e => eraCounts[e]).map(e => (
          <button key={e} className={era === e ? "on" : ""} style={{ flex: Math.max(eraCounts[e], totalEra * 0.06), background: ERA_COL[e] }}
            onClick={() => { setEra(era === e ? "All" : e); reset(); }} title={`${e}: ${eraCounts[e]} — tap to ${era === e ? "clear" : "filter"}`}>
            <span>{e}</span><em>{eraCounts[e]}</em>
          </button>
        ))}
      </div>

      <div className="kc-filters">
        <div className="kc-pills">{PUB_PILLS.map(p => <button key={p} className={pub === p ? "on" : ""} onClick={() => { setPub(p); reset(); }}>{p}</button>)}</div>
        <div className="kc-row">
          <input value={search} onChange={e => { setSearch(e.target.value); reset(); }} placeholder="Search title, key reason, first appearance, writer…" aria-label="Search keys" />
          <select value={sort} onChange={e => { setSort(e.target.value); reset(); }} aria-label="Sort">
            <option value="value">Most valuable</option>
            <option value="title">Title A–Z</option>
            <option value="era">Oldest first</option>
            <option value="box">Box #</option>
          </select>
          <button className={`kc-tog${signedOnly ? " on" : ""}`} onClick={() => { setSignedOnly(s => !s); reset(); }}>✒️ Signed</button>
          <button className={`kc-tog${firstOnly ? " on" : ""}`} onClick={() => { setFirstOnly(s => !s); reset(); }}>🌟 1st app</button>
        </div>
      </div>

      </Fold>

      <Fold id="kc-list" title={view === "keys" ? "The keys" : "Cover-box books"} meta={`${filtered.length.toLocaleString()} shown`}>
      <div className="kc-count">
        {filtered.length.toLocaleString()} {view === "keys" ? "keys" : "cover-box books"}{era !== "All" ? ` · ${era} Age` : ""}{search ? ` · "${search}"` : ""} · page {page} of {pages}
      </div>

      {slice.length === 0 ? <div className="kc-none">Nothing matches these filters.</div> : (
        <div className="kc-grid">
          {slice.map((c, i) => {
            const p = priceOf(c);
            const sus = suspect.get(idKey(c));
            return (
              <button key={idKey(c) + i} className="kc-card" onClick={() => setDrawer(c as unknown as DrawerComic)} style={{ animationDelay: `${(i % PAGE_SIZE) * 0.02}s` }}>
                <CoverImage comic={c} width={150} height={225} titleLink={false} style={{ borderRadius: 12, width: "100%", height: "auto", aspectRatio: "2 / 3" }} />
                <span className="kc-t">{c.Title} <b>#{String(c.Issue).replace(/^#/, "")}</b></span>
                <span className="kc-s">{[c.Year, boxName(c.Box)].filter(Boolean).join(" · ")}{p > 0 && <> · <i>{money(p)}</i></>}</span>
                {real(c.Key_Reason) && <span className="kc-why">{c.Key_Reason}</span>}
                <span className="kc-chips">
                  {eraOf(c) && <em style={{ background: ERA_COL[eraOf(c)] || "#6b7280" }}>{eraOf(c)}</em>}
                  {yes(c.Signed) && <em className="sig">✒️ {c.Signed_By ? c.Signed_By.split(/,|&/)[0] : "signed"}</em>}
                  {real(c.First_App) && <em className="fa">🌟 1st app</em>}
                  {sus && <em className="sus" title={sus}>⚠ year?</em>}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {pages > 1 && (
        <div className="kc-pages">
          <button disabled={page === 1} onClick={() => go(page - 1)}>← Prev</button>
          {Array.from({ length: Math.min(pages, 7) }, (_, i) => {
            const p = pages <= 7 ? i + 1 : Math.min(Math.max(1, page - 3), pages - 6) + i;
            return <button key={p} className={p === page ? "on" : ""} onClick={() => go(p)}>{p}</button>;
          })}
          <button disabled={page === pages} onClick={() => go(page + 1)}>Next →</button>
        </div>
      )}
      </Fold>
      <div className="kc-foot">
        Spot a key with the wrong year? <button onClick={() => navTo("datafix")}>Data Fix → 🕰️ Year looks impossible</button>
      </div>

      <ComicDrawer comic={drawer} onClose={() => setDrawer(null)} />
    </div>
  );
}

const CSS = `
.kc{max-width:1160px;margin:0 auto;padding:22px 16px 80px;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Display","Segoe UI",Roboto,sans-serif;color:#1d1d1f;background:#f5f5f7;min-height:calc(100vh - 120px);box-sizing:border-box}
.kc-eyebrow{font-size:.78rem;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:#86868b}
.kc-h1{font-size:clamp(1.8rem,4.4vw,2.7rem);font-weight:700;letter-spacing:-.02em;margin:4px 0 6px;line-height:1.08}
.kc-lede{color:#6e6e73;font-size:1rem;max-width:680px;margin-bottom:16px}
.kc-tiles{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin-bottom:12px}
.kc-tile{background:#fff;border-radius:18px;padding:14px 16px;box-shadow:0 1px 2px rgba(0,0,0,.04),0 8px 24px rgba(0,0,0,.05);min-width:0}
.kc-tile b{display:block;font-size:1.6rem;font-weight:800;letter-spacing:-.02em;overflow-wrap:anywhere}
.kc-tile span{font-size:.78rem;color:#86868b}
.kc-fact{all:unset;cursor:pointer;box-sizing:border-box;display:flex;gap:10px;align-items:baseline;flex-wrap:wrap;width:100%;padding:11px 16px;border-radius:16px;background:linear-gradient(100deg,#3b2a00,#7c5a00);color:#fff;margin-bottom:16px}
.kc-fact-eye{font-size:.66rem;font-weight:800;letter-spacing:2px;text-transform:uppercase;color:#fde68a}
.kc-fact-t{flex:1;min-width:0;font-size:.95rem;animation:kc-rise .5s cubic-bezier(.2,.8,.2,1)}
@keyframes kc-rise{from{transform:translateY(8px);opacity:0}to{transform:none;opacity:1}}
.kc-view{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px}
.kc-view button,.kc-pills button,.kc-tog,.kc-pages button,.kc-foot button{border:none;border-radius:999px;padding:8px 14px;font:inherit;font-size:.85rem;font-weight:600;cursor:pointer;background:rgba(0,0,0,.06);color:#1d1d1f}
.kc-view button.on,.kc-pills button.on,.kc-tog.on,.kc-pages button.on{background:#1d1d1f;color:#fff}
.kc-era{display:flex;gap:3px;height:38px;border-radius:12px;overflow:hidden;margin-bottom:14px}
.kc-era button{border:none;min-width:0;cursor:pointer;color:#fff;display:flex;align-items:center;justify-content:center;gap:5px;font:inherit;font-size:.74rem;font-weight:700;padding:0 4px;opacity:.82;transition:opacity .15s,transform .15s}
.kc-era button:hover{opacity:1}
.kc-era button.on{opacity:1;box-shadow:inset 0 -4px 0 rgba(0,0,0,.35)}
.kc-era button span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.kc-era button em{font-style:normal;opacity:.85}
.kc-filters{background:#fff;border-radius:18px;padding:12px 14px;margin-bottom:14px;display:flex;flex-direction:column;gap:10px;box-shadow:0 1px 2px rgba(0,0,0,.04)}
.kc-pills{display:flex;flex-wrap:wrap;gap:6px}
.kc-pills button{padding:5px 12px;font-size:.8rem}
.kc-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.kc-row input{flex:1 1 220px;min-width:0;border:1px solid rgba(0,0,0,.1);border-radius:999px;padding:9px 16px;font:inherit;font-size:.9rem;background:#f5f5f7;outline:none}
.kc-row input:focus{border-color:#1d1d1f;background:#fff}
.kc-row select{border:1px solid rgba(0,0,0,.1);border-radius:999px;padding:8px 12px;font:inherit;font-size:.85rem;background:#fff}
.kc-count{font-size:.82rem;color:#86868b;margin:0 0 12px}
.kc-none{text-align:center;color:#86868b;padding:50px 0}
.kc-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:18px}
.kc-card{all:unset;cursor:pointer;display:flex;flex-direction:column;gap:3px;min-width:0;animation:kc-rise .4s both;transition:transform .2s}
.kc-card:hover{transform:translateY(-5px)}
.kc-card>div,.kc-card>img{box-shadow:0 10px 24px rgba(0,0,0,.16)}
.kc-t{font-size:.88rem;font-weight:600;margin-top:8px;overflow-wrap:anywhere;line-height:1.25}
.kc-t b{font-weight:800}
.kc-s{font-size:.74rem;color:#86868b}
.kc-s i{font-style:normal;font-weight:700;color:#15803d}
.kc-why{font-size:.76rem;color:#3a3a3c;line-height:1.35;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.kc-chips{display:flex;flex-wrap:wrap;gap:4px;margin-top:3px}
.kc-chips em{font-style:normal;font-size:.64rem;font-weight:700;color:#fff;border-radius:999px;padding:2px 7px;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.kc-chips em.sig{background:#166534}.kc-chips em.fa{background:#1d4ed8}.kc-chips em.sus{background:#fff7ed;color:#b45309;border:1px solid #fdba74}
.kc-pages{display:flex;justify-content:center;flex-wrap:wrap;gap:6px;margin-top:28px}
.kc-pages button:disabled{opacity:.4;cursor:default}
.kc-foot{margin-top:24px;font-size:.82rem;color:#86868b;text-align:center}
.kc-foot button{background:none;color:#0066cc;padding:0 0 0 4px;font-size:.82rem}
@media(max-width:640px){.kc-tiles{grid-template-columns:repeat(2,minmax(0,1fr))}.kc-grid{grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:14px}.kc-era button span{display:none}}
@media(prefers-reduced-motion:reduce){.kc *{animation:none!important;transition:none!important}}
`;
