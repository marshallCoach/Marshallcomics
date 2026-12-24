// Not in GCD (Dec 14, Robert: "a rapid page for the Marvel / DC not-in-GCD errors with Fandom guesses").
// public/gcd_notfound.json (brb_gcd_notfound.py, rebuilt every brb.py run) lists the books the Grand Comics Database
// has no match for. For Marvel / DC the fix is the right Fandom page: one book at a time, the live Fandom matches
// (Vol 1-12 of that issue, cover + year), a "best guess" link and a search on the words your sheet uses.
// Tapping a match (or pasting a link) saves a Fandom-link answer in the SAME store Data Fix uses, stamped with the
// book's entry # - Data Fix -> Export carries it to the Mac, where brb_fandom_override.py applies it (rule 9).
import { useEffect, useMemo, useState } from "react";
import BoxDayTick from "@/components/BoxDayTick";
import { DATA } from "@/data/data";
import { loadFixes, saveFixes, exportFixes, type FixRecord } from "@/lib/fixStore";

type Book = { id: string; title: string; issue: string; box: string; year: string; vol: string; entry: string; publisher: string; disambig: string };
type Cand = { wiki: "marvel" | "dc"; page: string; vol: string; year: string; thumb?: string };

const BASE = import.meta.env.BASE_URL?.replace(/\/$/, "") ?? "";
const PROBLEM = "not-in-gcd";
const clean = (t: string) => t.replace(/\s*\([^)]*\)\s*/g, " ").replace(/\s+/g, " ").trim();
const variantsOf = (t: string) => [...new Set([clean(t), clean(t).replace(/ and /g, " & "), clean(t).replace(/ & /g, " and "),
  clean(t).replace(/^The /, ""), clean(t).replace(/\//g, " "), clean(t).split(/ [—–-] /)[0]])].filter(Boolean);
const wikiOf = (p: string): "marvel" | "dc" => (/^dc|vertigo|wildstorm/i.test(p) ? "dc" : "marvel");
const pageUrl = (wiki: string, page: string) => `https://${wiki}.fandom.com/wiki/${encodeURIComponent(page.replace(/ /g, "_"))}`;

async function candidates(b: Book): Promise<Cand[]> {
  const out: Cand[] = [];
  const n = b.issue.replace(/^#/, "").match(/[\d.]+/)?.[0];
  if (!n) return out;
  const first = wikiOf(b.publisher);
  for (const wiki of [first, first === "dc" ? "marvel" : "dc"] as ("marvel" | "dc")[]) {
    for (const t of variantsOf(b.title)) {
      const titles = Array.from({ length: 12 }, (_, k) => `${t} Vol ${k + 1} ${n}`);
      const u = `https://${wiki}.fandom.com/api.php?action=query&prop=revisions|pageimages&rvprop=content&rvslots=main&piprop=thumbnail&pithumbsize=240` +
                `&redirects=1&format=json&formatversion=2&origin=*&titles=${encodeURIComponent(titles.join("|"))}`;
      try {
        const j = await (await fetch(u)).json();
        for (const p of j?.query?.pages ?? []) {
          if (p.missing) continue;
          const wt: string = p?.revisions?.[0]?.slots?.main?.content || "";
          const y = wt.match(/\|\s*Year[ \t]*=[ \t]*(\d{4})/)?.[1] || "";
          const v = String(p.title).match(/ Vol (\d+) [\d.]+$/)?.[1] || "";
          if (v && !out.some(c => c.page === p.title)) out.push({ wiki, page: p.title, vol: v, year: y, thumb: p?.thumbnail?.source });
        }
      } catch { /* offline - the links below still work */ }
    }
    if (out.length) break;     // found on the book's own wiki - don't mix in the other publisher's namesakes
  }
  // closest year first: the volume whose year is nearest the sheet's year is the likely one
  const y0 = +b.year || 0;
  return out.sort((a, c) => Math.abs((+a.year || 0) - y0) - Math.abs((+c.year || 0) - y0));
}

export default function NotInGcd() {
  const [keys, setKeys] = useState<string[] | null>(null);
  const [fixes, setFixes] = useState<Map<string, FixRecord>>(loadFixes);
  const [i, setI] = useState(0);
  const [cands, setCands] = useState<Cand[] | null>(null);
  const [paste, setPaste] = useState("");
  const [showDone, setShowDone] = useState(false);
  useEffect(() => { fetch(`${BASE}/gcd_notfound.json`).then(r => (r.ok ? r.json() : [])).then(j => setKeys(Array.isArray(j) ? j : [])).catch(() => setKeys([])); }, []);
  useEffect(() => { saveFixes(fixes); }, [fixes]);

  // the list holds "Title|||Issue|||Box" - join to the inventory for year / volume / publisher / entry; Marvel + DC only
  const books = useMemo<Book[]>(() => {
    if (!keys) return [];
    const want = new Set(keys);
    const out: Book[] = [];
    for (const c of DATA.comics as unknown as Record<string, unknown>[]) {
      const s = (k: string) => String(c[k] ?? "").trim();
      const id = `${s("Title")}|||${s("Issue")}|||${s("Box")}`;
      if (!want.has(id) || !/marvel|dc|vertigo|wildstorm/i.test(s("Publisher"))) continue;
      out.push({ id, title: s("Title"), issue: s("Issue"), box: s("Box"), year: s("Year").slice(0, 4), vol: s("Volume") || "1", entry: s("Entry"),
        publisher: s("Publisher"), disambig: s("Disambig") });
    }
    return out.sort((a, b) => a.title.localeCompare(b.title) || parseFloat(a.issue) - parseFloat(b.issue));
  }, [keys]);
  const answered = (b: Book) => fixes.has(b.id) && fixes.get(b.id)!.problem === PROBLEM;
  const todo = useMemo(() => books.filter(b => showDone || !answered(b)), [books, fixes, showDone]);
  const cur = todo[Math.min(i, Math.max(0, todo.length - 1))];
  useEffect(() => { setCands(null); setPaste(""); if (cur) candidates(cur).then(setCands); }, [cur?.id]);
  const done = books.filter(answered).length;

  function save(link: string) {
    if (!cur) return;
    const rec: FixRecord = { id: cur.id, title: cur.title, issue: cur.issue, box: cur.box, problem: PROBLEM, kind: "fandom", value: link,
      at: new Date().toISOString(), year: cur.year, vol: cur.vol, entry: cur.entry || undefined };
    setFixes(m => new Map(m).set(cur.id, rec));
    if (showDone) setI(n => n + 1);
  }
  const wiki = cur ? wikiOf(cur.publisher) : "marvel";
  const n = cur ? cur.issue.replace(/^#/, "") : "";
  const guess = cur ? `${clean(cur.title)} Vol ${cur.vol || 1} ${n.match(/[\d.]+/)?.[0] || n}` : "";
  const words = cur ? [cur.title, cur.disambig, `#${n}`, cur.year].filter(Boolean).join(" ").replace(/[()]/g, " ").replace(/\s+/g, " ").trim() : "";
  const okPaste = /^https?:\/\/(marvel|dc)\.fandom\.com\/wiki\/\S+/i.test(paste.trim());

  return (
    <div className="ng">
      <style>{CSS}</style>
      <header className="ng-top">
        <div className="ng-eye">Data Fix · Not in GCD</div>
        <h1>Find these on Fandom.</h1>
        <p>Marvel and DC books the Grand Comics Database can't match. Tap the right Fandom page (closest year first), or paste one. Answers join your Data Fix list - Export, then run the usual Mac block.</p>
        <div className="ng-bar"><span style={{ width: `${books.length ? (100 * done) / books.length : 0}%` }} /></div>
        <div className="ng-meta"><b>{done}</b> of {books.length} linked
          <button className="ng-btn ghost" onClick={() => { setShowDone(s => !s); setI(0); }}>{showDone ? "Hide linked" : "Show linked"}</button>
          <button className="ng-btn" onClick={() => exportFixes(fixes)} disabled={!done}>⬇ Export Data Fix answers</button>
        </div>
      </header>

      {keys === null ? <div className="ng-card">Loading…</div> : !cur ? (
        <div className="ng-card ng-win">🎉 Every Marvel / DC book here has a Fandom link. Export, then run the Mac block.</div>
      ) : (
        <section className="ng-card" key={cur.id}>
          <div className="ng-from">{cur.publisher} · Box {cur.box.split(" — ")[0]} · {Math.min(i, todo.length - 1) + 1} of {todo.length}</div>
          <h2>{cur.title} <span>#{n}</span></h2>
          <div className="ng-facts">{cur.year || "no year"} · Vol {cur.vol}{cur.disambig ? ` · ${cur.disambig}` : ""}{cur.entry ? ` · entry ${cur.entry}` : ""}</div>
          {answered(cur) && <div className="ng-had">Linked: <a href={fixes.get(cur.id)!.value} target="_blank" rel="noopener noreferrer">{decodeURIComponent(fixes.get(cur.id)!.value.split("/wiki/")[1] || "").replace(/_/g, " ")}</a></div>}

          <div className="ng-cands">
            {cands === null ? <div className="ng-load">Looking on Fandom…</div>
              : cands.length === 0 ? <div className="ng-load">No Fandom page under this name - try the links below.</div>
              : cands.map(c => (
                <button key={c.page} className="ng-cand" onClick={() => save(pageUrl(c.wiki, c.page))} title={`Use ${c.page}`}>
                  {c.thumb ? <img src={c.thumb} alt="" loading="lazy" /> : <span className="ng-noimg">#{n}</span>}
                  <b>{c.year || "?"}</b><span>Vol {c.vol}</span><em>{c.page}</em>
                </button>
              ))}
          </div>

          <div className="ng-links">
            <a href={pageUrl(wiki, guess)} target="_blank" rel="noopener noreferrer" title="The page this book would have with the volume on your sheet - edit the Vol number in the address if it's wrong">🔮 Fandom guess: {guess} ↗</a>
            <a href={`https://${wiki}.fandom.com/wiki/Special:Search?query=${encodeURIComponent(words)}&scope=internal&navigationSearch=true`} target="_blank" rel="noopener noreferrer"
              title="Searches the wiki for the words on your sheet">🔎 Search Fandom for "{words}" ↗</a>
          </div>

          <div className="ng-row">
            <input className="ng-in" placeholder="…or paste the Fandom link" value={paste} onChange={e => setPaste(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter" && okPaste) save(paste.trim()); }} aria-label="Fandom link" />
            <button className="ng-btn" disabled={!okPaste} onClick={() => save(paste.trim())}>Save link</button>
          </div>
          <BoxDayTick key={cur.id} comic={{ Title: cur.title, Issue: cur.issue, Box: cur.box, Year: cur.year, Volume: cur.vol, Entry: cur.entry }} problem="not-in-gcd" page="Not in GCD"
            why="not in GCD - read the title, volume and issue off the indicia" fixes={fixes} setFixes={setFixes} />
          <div className="ng-nav">
            <button className="ng-btn ghost" disabled={i === 0} onClick={() => setI(k => Math.max(0, k - 1))}>← Back</button>
            <button className="ng-btn ghost" onClick={() => setI(k => Math.min(todo.length - 1, k + 1))}>Skip for now →</button>
          </div>
        </section>
      )}
    </div>
  );
}

const CSS = `
.ng{max-width:860px;margin:0 auto;padding:22px 16px 80px;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Display","Segoe UI",Roboto,sans-serif;color:#1d1d1f;background:#f5f5f7;min-height:calc(100vh - 120px);box-sizing:border-box}
.ng-top h1{font-size:clamp(1.6rem,4vw,2.3rem);font-weight:700;letter-spacing:-.02em;margin:4px 0 6px}
.ng-top p{color:#6e6e73;margin:0 0 12px}
.ng-eye{font-size:.75rem;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#86868b}
.ng-bar{height:8px;border-radius:99px;background:#e5e5ea;overflow:hidden}.ng-bar span{display:block;height:100%;background:linear-gradient(90deg,#34c759,#30d158)}
.ng-meta{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:10px 0 16px;color:#6e6e73}
.ng-card{background:#fff;border-radius:20px;padding:18px;box-shadow:0 1px 2px rgba(0,0,0,.04),0 8px 28px rgba(0,0,0,.06)}
.ng-win{text-align:center;font-weight:600}
.ng-from{font-size:.78rem;color:#86868b;font-weight:600}
.ng-card h2{font-size:1.5rem;margin:4px 0;overflow-wrap:anywhere}.ng-card h2 span{color:#86868b}
.ng-facts{color:#6e6e73;font-size:.9rem;margin-bottom:10px;overflow-wrap:anywhere}
.ng-had{background:#e8f8ee;color:#1b7a3a;border-radius:10px;padding:6px 10px;font-size:.85rem;margin-bottom:10px;overflow-wrap:anywhere}
.ng-cands{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:10px;margin:8px 0 12px}
.ng-cand{all:unset;cursor:pointer;box-sizing:border-box;display:flex;flex-direction:column;gap:2px;padding:8px;border-radius:14px;background:#f5f5f7;box-shadow:0 0 0 1px rgba(0,0,0,.06)}
.ng-cand:hover,.ng-cand:focus{box-shadow:0 0 0 2px #0071e3}
.ng-cand img,.ng-noimg{width:100%;aspect-ratio:2/3;object-fit:contain;border-radius:8px;background:#e5e5ea;display:flex;align-items:center;justify-content:center;color:#86868b;font-weight:700}
.ng-cand b{font-size:1rem}.ng-cand span{font-size:.8rem;color:#6e6e73}.ng-cand em{font-size:.72rem;color:#86868b;font-style:normal;overflow-wrap:anywhere}
.ng-load{color:#86868b;font-size:.9rem;padding:10px 0}
.ng-links{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 12px}
.ng-links a{font-size:.82rem;font-weight:600;padding:6px 11px;border-radius:999px;background:#eef3ff;color:#1d4ed8;text-decoration:none;overflow-wrap:anywhere;max-width:100%;box-sizing:border-box}
.ng-row,.ng-nav{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}.ng-nav{justify-content:space-between}
.ng-in{flex:1 1 220px;min-width:0;font:inherit;padding:10px 14px;border-radius:12px;border:1px solid rgba(0,0,0,.12)}
.ng-btn{font:inherit;font-weight:600;padding:9px 14px;border-radius:12px;border:none;background:#0071e3;color:#fff;cursor:pointer}
.ng-btn:disabled{opacity:.4;cursor:default}.ng-btn.ghost{background:#fff;color:#1d1d1f;box-shadow:0 0 0 1px rgba(0,0,0,.12)}
`;
