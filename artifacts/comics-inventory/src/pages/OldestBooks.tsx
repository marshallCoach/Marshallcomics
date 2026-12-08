import { useEffect, useMemo, useState } from "react";
import { DATA, type Comic } from "@/data/data";
import { CoverImage } from "@/components/CoverImage";
import { comicId } from "@/lib/problems";
import { navTo } from "@/lib/nav";
import { loadOldFlags, saveOldFlags, type OldFlag } from "@/lib/oldFlags";

// Dec 8: every book dated before 2000, sectioned by year (oldest first). Robert found a "1978" Spider-Woman #1 he
// never owned - old years are where wrong-volume data hides. ⚑ flags a book; it then waits on Data Fix
// ("Flagged from Oldest books") until it is fixed (Edit) or marked OK.
const yearOf = (c: Comic) => { const y = parseInt(String(c.Year || ""), 10); return isNaN(y) ? null : y; };
const iss = (c: Comic) => String(c.Issue ?? "").replace(/^#/, "");

export default function OldestBooks() {
  const [flags, setFlags] = useState<Record<string, OldFlag>>(loadOldFlags);
  useEffect(() => {
    const on = () => setFlags(loadOldFlags());
    window.addEventListener("brb:oldflags", on);
    return () => window.removeEventListener("brb:oldflags", on);
  }, []);
  const [cut, setCut] = useState(2000);
  const [open, setOpen] = useState<Set<number>>(new Set());
  const groups = useMemo(() => {
    const m = new Map<number, Comic[]>();
    for (const c of DATA.comics) { const y = yearOf(c); if (y != null && y < cut) (m.get(y) || m.set(y, []).get(y)!).push(c); }
    return [...m.entries()].sort((a, b) => a[0] - b[0])
      .map(([y, l]) => [y, l.sort((a, b) => a.Title.localeCompare(b.Title) || parseFloat(iss(a)) - parseFloat(iss(b)))] as const);
  }, [cut]);
  const total = groups.reduce((n, [, l]) => n + l.length, 0);
  const nFlag = Object.keys(flags).length;
  const toggleFlag = (c: Comic) => {
    const id = comicId(c), next = { ...flags };
    if (next[id]) delete next[id];
    else {
      const note = window.prompt(`What looks wrong with ${c.Title} #${iss(c)} (${c.Year})? (optional - e.g. "I don't own a 1978 copy")`, "") ?? null;
      if (note === null) return;
      next[id] = { id, title: c.Title, issue: iss(c), year: String(c.Year || ""), vol: String(c.Volume || "1"), box: String(c.Box || ""),
                   note: note.trim(), at: new Date().toISOString() };
    }
    setFlags(next); saveOldFlags(next);
  };
  const flip = (y: number) => setOpen(s => { const n = new Set(s); n.has(y) ? n.delete(y) : n.add(y); return n; });
  const decades = [...new Set(groups.map(([y]) => Math.floor(y / 10) * 10))];

  return (
    <div className="ob">
      <style>{CSS}</style>
      <header className="ob-hd">
        <div>
          <div className="ob-eyebrow">Oldest books</div>
          <h1>{total.toLocaleString()} books from before {cut}</h1>
          <p>Sectioned by year, oldest first. If a book or its year looks wrong, tap <b>⚑ Problem</b> - it goes to Data Fix until it's fixed.</p>
        </div>
        <div className="ob-ctl">
          <label>Before <select value={cut} onChange={e => setCut(+e.target.value)}>{[1970, 1980, 1990, 2000, 2005].map(y => <option key={y} value={y}>{y}</option>)}</select></label>
          <button className="ob-btn" onClick={() => setOpen(new Set(groups.map(([y]) => y)))}>Open all</button>
          <button className="ob-btn" onClick={() => setOpen(new Set())}>Close all</button>
          {nFlag > 0 && <button className="ob-btn ob-go" onClick={() => navTo("datafix")}>⚑ {nFlag} flagged → Data Fix</button>}
        </div>
      </header>
      <nav className="ob-dec">{decades.map(d => (
        <a key={d} onClick={() => { const y = groups.find(([g]) => g >= d)?.[0]; if (y != null) { setOpen(s => new Set(s).add(y)); document.getElementById(`ob-${y}`)?.scrollIntoView({ behavior: "smooth" }); } }}>
          {d}s <span>{groups.filter(([y]) => y >= d && y < d + 10).reduce((n, [, l]) => n + l.length, 0)}</span></a>))}</nav>
      {groups.map(([y, list]) => {
        const f = list.filter(c => flags[comicId(c)]).length;
        return (
          <section key={y} id={`ob-${y}`} className={`ob-year${open.has(y) ? " open" : ""}`}>
            <button className="ob-yhd" onClick={() => flip(y)} aria-expanded={open.has(y)}>
              <span className="ob-y">{y}</span><span className="ob-n">{list.length} book{list.length === 1 ? "" : "s"}{f ? ` · ⚑ ${f}` : ""}</span>
              <span className="ob-chev">⌄</span>
            </button>
            {open.has(y) && (
              <div className="ob-grid">
                {list.map(c => {
                  const id = comicId(c), fl = flags[id];
                  return (
                    <div key={id} className={`ob-card${fl ? " flagged" : ""}`}>
                      <CoverImage comic={c} width={110} height={165} style={{ borderRadius: 8 }} />
                      <div className="ob-t">{c.Title} #{iss(c)}</div>
                      <div className="ob-s">{c.Publisher || "?"} · Vol {c.Volume || "1"} · Box {String(c.Box).split(" ")[0]}</div>
                      {fl?.note && <div className="ob-note">“{fl.note}”</div>}
                      <div className="ob-acts">
                        <button className={`ob-flag${fl ? " on" : ""}`} onClick={() => toggleFlag(c)}>{fl ? "⚑ Flagged" : "⚑ Problem"}</button>
                        <button className="ob-btn" onClick={() => navTo("editcomic", { query: `${c.Title} #${iss(c)}` })}>Edit</button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

const CSS = `
.ob{max-width:1180px;margin:0 auto;padding:24px 16px 60px}
.ob-hd{display:flex;justify-content:space-between;gap:18px;align-items:flex-end;flex-wrap:wrap;margin-bottom:14px}
.ob-eyebrow{font-size:.75rem;font-weight:800;letter-spacing:.14em;text-transform:uppercase;color:#b45309}
.ob-hd h1{font-size:clamp(1.5rem,3.4vw,2.3rem);margin:6px 0;letter-spacing:-.02em}
.ob-hd p{margin:0;color:var(--muted,#6e6e73);font-size:.92rem;max-width:560px}
.ob-ctl{display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:.85rem}
.ob-ctl select{font:inherit;padding:5px 8px;border-radius:8px;border:1px solid var(--border,#d2d2d7);background:var(--surface,#fff);color:inherit}
.ob-btn{font:inherit;font-size:.8rem;font-weight:700;padding:6px 12px;border-radius:999px;border:1px solid var(--border,#d2d2d7);background:var(--surface,#fff);color:inherit;cursor:pointer}
.ob-go{background:#b45309;color:#fff;border-color:#b45309}
.ob-dec{display:flex;gap:8px;flex-wrap:wrap;margin:4px 0 16px}
.ob-dec a{cursor:pointer;font-weight:700;font-size:.85rem;padding:6px 12px;border-radius:999px;background:var(--surface2,#f2f2f5)}
.ob-dec a span{color:var(--muted,#888);font-weight:600;margin-left:4px}
.ob-year{border-top:1px solid var(--border,#e5e5ea)}
.ob-yhd{all:unset;box-sizing:border-box;width:100%;display:flex;align-items:baseline;gap:12px;padding:14px 4px;cursor:pointer}
.ob-y{font-size:1.5rem;font-weight:800;letter-spacing:-.02em}
.ob-n{color:var(--muted,#888);font-size:.88rem}
.ob-chev{margin-left:auto;color:var(--muted,#888);transform:rotate(-90deg);transition:transform .25s}
.ob-year.open .ob-chev{transform:none}
.ob-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:14px;padding:4px 4px 20px}
.ob-card{display:flex;flex-direction:column;gap:4px;padding:8px;border-radius:12px;border:1px solid transparent;min-width:0}
.ob-card.flagged{border-color:#b45309;background:#b4530912}
.ob-t{font-weight:700;font-size:.84rem;overflow-wrap:anywhere}
.ob-s{font-size:.74rem;color:var(--muted,#888)}
.ob-note{font-size:.74rem;color:#b45309;font-style:italic;overflow-wrap:anywhere}
.ob-acts{display:flex;gap:6px;flex-wrap:wrap;margin-top:4px}
.ob-flag{font:inherit;font-size:.76rem;font-weight:700;padding:5px 10px;border-radius:999px;border:1px solid #b45309;background:transparent;color:#b45309;cursor:pointer}
.ob-flag.on{background:#b45309;color:#fff}
@media (max-width:600px){.ob-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
`;
