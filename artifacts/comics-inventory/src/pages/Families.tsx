import { useEffect, useMemo, useState } from "react";
import { DATA, type Comic } from "@/data/data";
import { CoverImage, coversReady, coverUrlSync } from "@/components/CoverImage";
import { openTitle } from "@/lib/nav";
import { FAMILIES, familiesOf } from "@/lib/families";

// Dec 9: pick a comic-book family (Batman Family, X-Men, Avengers ...) and see every title + volume you own in it,
// each with a cover. A book is Title + Volume here (never Title alone). Clicking a card opens that title's page.
type Run = { key: string; title: string; vol: string; books: Comic[]; first: Comic; y0: number; y1: number; keys: number };

const num = (c: Comic) => { const n = parseFloat(String(c.Issue ?? "").replace(/^#/, "")); return isNaN(n) ? 1e9 : n; };
const yr = (c: Comic) => { const y = parseInt(String(c.Year || ""), 10); return isNaN(y) ? 0 : y; };
const SAVE = "brbFamily_v1";

export default function Families() {
  const [fam, setFam] = useState<string>(() => { try { return localStorage.getItem(SAVE) || "batman"; } catch { return "batman"; } });
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<"books" | "az" | "year">("books");
  const [ready, setReady] = useState(false);
  useEffect(() => { let on = true; coversReady().then(() => on && setReady(true)).catch(() => {}); return () => { on = false; }; }, []);
  // the card shows the lowest issue that HAS a real cover (a placeholder only when none of the volume's books has one)
  const coverOf = (r: Run) => (ready && [...r.books].sort((a, b) => num(a) - num(b)).find(c => coverUrlSync(c))) || r.first;

  const byFam = useMemo(() => {
    const m = new Map<string, Map<string, Run>>();
    for (const f of FAMILIES) m.set(f.id, new Map());
    for (const c of DATA.comics) {
      const fs = familiesOf(c.Title, c.Publisher);
      if (!fs.length) continue;
      const vol = String(c.Volume || "1"), key = `${c.Title}|||${vol}`;
      for (const f of fs) {
        const runs = m.get(f.id)!;
        let r = runs.get(key);
        if (!r) runs.set(key, r = { key, title: c.Title, vol, books: [], first: c, y0: 9999, y1: 0, keys: 0 });
        r.books.push(c);
        if (num(c) < num(r.first)) r.first = c;
        const y = yr(c); if (y) { r.y0 = Math.min(r.y0, y); r.y1 = Math.max(r.y1, y); }
        if (String(c.Key || "").toUpperCase() === "YES") r.keys++;
      }
    }
    return m;
  }, []);

  const pick = (id: string) => { setFam(id); setQ(""); try { localStorage.setItem(SAVE, id); } catch { /* private mode */ } };
  const f = FAMILIES.find(x => x.id === fam) || FAMILIES[0];
  const runs = useMemo(() => {
    const all = [...(byFam.get(f.id)?.values() || [])].filter(r => !q || r.title.toLowerCase().includes(q.toLowerCase()));
    return all.sort(sort === "az" ? (a, b) => a.title.localeCompare(b.title) || +a.vol - +b.vol
      : sort === "year" ? (a, b) => (a.y0 || 9999) - (b.y0 || 9999) || a.title.localeCompare(b.title)
      : (a, b) => b.books.length - a.books.length || a.title.localeCompare(b.title));
  }, [byFam, f.id, q, sort]);
  const books = runs.reduce((n, r) => n + r.books.length, 0);
  const titles = new Set(runs.map(r => r.title)).size;

  return (
    <div className="fm" style={{ ["--fc" as string]: f.color }}>
      <style>{CSS}</style>
      <header className="fm-hd">
        <div className="fm-eyebrow">Families</div>
        <h1><span aria-hidden>{f.emoji}</span> {f.name}</h1>
        <p>{books.toLocaleString()} books · {titles} titles · {runs.length} volumes. Tap a cover to open that title.</p>
      </header>
      <div className="fm-chips" role="tablist">
        {FAMILIES.map(x => {
          const n = [...(byFam.get(x.id)?.values() || [])].reduce((s, r) => s + r.books.length, 0);
          return (
            <button key={x.id} role="tab" aria-selected={x.id === f.id} className={`fm-chip${x.id === f.id ? " on" : ""}`}
                    style={{ ["--cc" as string]: x.color }} onClick={() => pick(x.id)}>
              <span aria-hidden>{x.emoji}</span> {x.name} <b>{n}</b>
            </button>
          );
        })}
      </div>
      <div className="fm-ctl">
        <input type="search" placeholder={`Search ${f.name}…`} value={q} onChange={e => setQ(e.target.value)} />
        <label>Sort <select value={sort} onChange={e => setSort(e.target.value as typeof sort)}>
          <option value="books">Most books</option><option value="az">A–Z</option><option value="year">Oldest first</option>
        </select></label>
      </div>
      {runs.length === 0 ? <p className="fm-empty">No titles match.</p> : (
        <div className="fm-grid">
          {runs.map(r => (
            <button key={r.key} className="fm-card" onClick={() => openTitle(r.title)} title={`Open ${r.title}`}>
              <CoverImage key={`${r.key}-${ready}`} comic={coverOf(r)} width={130} height={195} titleLink={false} style={{ borderRadius: 8 }} />
              <span className="fm-t">{r.title}</span>
              <span className="fm-s">Vol {r.vol} · {r.y0 === 9999 ? "?" : r.y0 === r.y1 ? r.y0 : `${r.y0}–${r.y1}`}</span>
              <span className="fm-n">{r.books.length} book{r.books.length === 1 ? "" : "s"}{r.keys ? ` · ${r.keys} key${r.keys === 1 ? "" : "s"}` : ""}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const CSS = `
.fm{max-width:1180px;margin:0 auto;padding:24px 16px 60px}
.fm-eyebrow{font-size:.75rem;font-weight:800;letter-spacing:.14em;text-transform:uppercase;color:var(--fc)}
.fm-hd h1{font-size:clamp(1.5rem,3.4vw,2.3rem);margin:6px 0;letter-spacing:-.02em}
.fm-hd p{margin:0 0 14px;color:var(--muted,#6e6e73);font-size:.92rem}
.fm-chips{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px}
.fm-chip{font:inherit;font-size:.82rem;font-weight:700;padding:7px 12px;border-radius:999px;border:1px solid var(--border,#d2d2d7);background:var(--surface,#fff);color:inherit;cursor:pointer;display:inline-flex;gap:6px;align-items:center}
.fm-chip b{font-weight:600;color:var(--muted,#888)}
.fm-chip.on{background:var(--cc);border-color:var(--cc);color:#fff}
.fm-chip.on b{color:#ffffffcc}
.fm-ctl{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:16px;font-size:.85rem}
.fm-ctl input{font:inherit;flex:1 1 200px;min-width:0;padding:8px 12px;border-radius:10px;border:1px solid var(--border,#d2d2d7);background:var(--surface,#fff);color:inherit}
.fm-ctl select{font:inherit;padding:6px 8px;border-radius:8px;border:1px solid var(--border,#d2d2d7);background:var(--surface,#fff);color:inherit}
.fm-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:16px}
.fm-card{all:unset;box-sizing:border-box;display:flex;flex-direction:column;gap:4px;padding:8px;border-radius:12px;cursor:pointer;min-width:0;transition:background .2s,transform .2s}
.fm-card:hover,.fm-card:focus-visible{background:var(--surface2,#f2f2f5);transform:translateY(-2px)}
.fm-card:focus-visible{outline:2px solid var(--fc)}
.fm-t{font-weight:700;font-size:.86rem;overflow-wrap:anywhere}
.fm-s{font-size:.76rem;color:var(--muted,#888)}
.fm-n{font-size:.76rem;font-weight:700;color:var(--fc)}
.fm-empty{color:var(--muted,#888)}
@media (max-width:600px){.fm-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
`;
