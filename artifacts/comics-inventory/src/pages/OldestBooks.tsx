import { useEffect, useMemo, useState } from "react";
import { DATA, type Comic } from "@/data/data";
import { CoverImage } from "@/components/CoverImage";
import { comicId } from "@/lib/problems";
import { navTo } from "@/lib/nav";
import { loadOldFlags, saveOldFlags, OLD_KINDS, type OldFlag, type OldKind } from "@/lib/oldFlags";
import { linkFor } from "@/lib/fandomLinks";
import { fandomGuesses, fmtPubDate } from "@/components/CoverImage";

const BASE = import.meta.env.BASE_URL?.replace(/\/$/, "") ?? "";
// Dec 9: the saved Fandom link when there is one, else a best guess - the exact "Title Vol N Issue" page on the
// Marvel / DC wiki, or a wiki search for everything else.
function fandomFor(c: Comic, links: Record<string, string>): { url: string; known: boolean } | null {
  const known = linkFor(links, c.Title, c.Issue, c.Volume);
  if (known) return { url: known, known: true };
  const p = String(c.Publisher || "").toLowerCase(), i = iss(c), v = String(c.Volume || "1");
  const host = /marvel|timely|atlas|epic/.test(p) ? "marvel.fandom.com" : /^dc\b|vertigo/.test(p) ? "dc.fandom.com" : "";
  if (host && i) return { url: `https://${host}/wiki/${encodeURIComponent(`${c.Title} Vol ${v} ${i}`.replace(/ /g, "_"))}`, known: false };
  const g = fandomGuesses(c.Title, i, String(c.Year || ""), String(c.Publisher || ""))[0];
  return g ? { url: g.url, known: false } : null;
}

// Dec 8: every book dated before 2000, sectioned by year (oldest first). Robert found a "1978" Spider-Woman #1 he
// never owned - old years are where wrong-volume data hides. ⚑ flags a book; it then waits on Data Fix
// ("Flagged from Oldest books") until it is fixed (Edit) or marked OK.
const yearOf = (c: Comic) => { const y = parseInt(String(c.Year || ""), 10); return isNaN(y) ? null : y; };
const iss = (c: Comic) => String(c.Issue ?? "").replace(/^#/, "");
// Dec 13: the newest date data, most exact first - On Sale Date (exact day, Fandom) then Publication Date (often the
// cover month). Used to order each year chronologically and to show when a book really hit the shelf.
const onSaleOf = (c: Comic) => { const m = String((c as { On_Sale?: string }).On_Sale || "").match(/^\d{4}-\d{2}-\d{2}/); return m ? m[0] : ""; };
const pubOf = (c: Comic) => { const m = String((c as { Pub_Date?: string }).Pub_Date || "").match(/^\d{4}-\d{2}(-\d{2})?/); return m ? m[0] : ""; };
const dateKey = (c: Comic) => (onSaleOf(c) || pubOf(c) || "9999").replace(/-00$/, "-01");
// An on-sale day more than a year before or any time after the sheet Year points at a wrong Year (cover dates run up to
// ~3 months after the on-sale day, so Year - 1 is normal for books on sale Oct-Dec).
const yearClash = (c: Comic) => { const d = onSaleOf(c), y = yearOf(c); if (!d || y == null) return false; const oy = +d.slice(0, 4); return oy > y || oy < y - 1; };

export default function OldestBooks() {
  const [flags, setFlags] = useState<Record<string, OldFlag>>(loadOldFlags);
  useEffect(() => {
    const on = () => setFlags(loadOldFlags());
    window.addEventListener("brb:oldflags", on);
    return () => window.removeEventListener("brb:oldflags", on);
  }, []);
  const [links, setLinks] = useState<Record<string, string>>({});
  useEffect(() => { fetch(`${BASE}/fandom_links.json`).then(r => (r.ok ? r.json() : {})).then(o => setLinks(o || {})).catch(() => {}); }, []);
  const [cut, setCut] = useState(2000);
  const [open, setOpen] = useState<Set<number>>(new Set());
  const groups = useMemo(() => {
    const m = new Map<number, Comic[]>();
    for (const c of DATA.comics) { const y = yearOf(c); if (y != null && y < cut) (m.get(y) || m.set(y, []).get(y)!).push(c); }
    return [...m.entries()].sort((a, b) => a[0] - b[0])
      .map(([y, l]) => [y, l.sort((a, b) => dateKey(a).localeCompare(dateKey(b)) || a.Title.localeCompare(b.Title) || parseFloat(iss(a)) - parseFloat(iss(b)))] as const);
  }, [cut]);
  const total = groups.reduce((n, [, l]) => n + l.length, 0);
  const exact = groups.reduce((n, [, l]) => n + l.filter(c => onSaleOf(c)).length, 0);
  const clashes = groups.reduce((n, [, l]) => n + l.filter(yearClash).length, 0);
  const nFlag = Object.keys(flags).length;
  // Dec 9: tap Cover / Year / Volume to say what's wrong (no pop-up); 📝 adds an optional note. A book with no
  // kinds and no note is un-flagged.
  const update = (c: Comic, change: (f: OldFlag) => OldFlag) => {
    const id = comicId(c), next = { ...flags };
    const base: OldFlag = next[id] || { id, title: c.Title, issue: iss(c), year: String(c.Year || ""), vol: String(c.Volume || "1"),
                                         box: String(c.Box || ""), note: "", at: new Date().toISOString(), kinds: [] };
    const f = change({ ...base, kinds: [...(base.kinds || [])] });
    if (!(f.kinds || []).length && !f.note) delete next[id]; else next[id] = f;
    setFlags(next); saveOldFlags(next);
  };
  const toggleKind = (c: Comic, k: OldKind) => update(c, f => ({ ...f, kinds: f.kinds!.includes(k) ? f.kinds!.filter(x => x !== k) : [...f.kinds!, k] }));
  const editNote = (c: Comic) => {
    const cur = flags[comicId(c)]?.note || "";
    const note = window.prompt(`Note for ${c.Title} #${iss(c)} (${c.Year}) - e.g. "I don't own a 1978 copy"`, cur);
    if (note !== null) update(c, f => ({ ...f, note: note.trim() }));
  };
  const flip = (y: number) => setOpen(s => { const n = new Set(s); n.has(y) ? n.delete(y) : n.add(y); return n; });
  const decades = [...new Set(groups.map(([y]) => Math.floor(y / 10) * 10))];
  const flagged = groups.flatMap(([, l]) => l).filter(c => flags[comicId(c)]);
  const card = (c: Comic) => {
    const id = comicId(c), fl = flags[id];
    return (
      <div key={id} className={`ob-card${fl ? " flagged" : ""}`}>
        <CoverImage comic={c} width={110} height={165} style={{ borderRadius: 8 }} />
        <div className="ob-t">{c.Title} #{iss(c)}</div>
        <div className="ob-s">{c.Publisher || "?"} · Vol {c.Volume || "1"} · Box {String(c.Box).split(" ")[0]}</div>
        {(onSaleOf(c) || pubOf(c)) && <div className={`ob-d${yearClash(c) ? " clash" : ""}`}
          title={onSaleOf(c) ? (yearClash(c) ? `On sale ${onSaleOf(c).slice(0, 4)} but the sheet Year is ${c.Year} - check the Year` : "Exact on-sale day") : "Publication date (cover month)"}>
          📅 {onSaleOf(c) ? `On sale ${fmtPubDate(onSaleOf(c))}` : fmtPubDate(pubOf(c).length === 7 ? pubOf(c) + "-00" : pubOf(c))}{yearClash(c) ? " ⚠" : ""}</div>}
        {fl?.note && <div className="ob-note">“{fl.note}”</div>}
        <div className="ob-wrong" role="group" aria-label="What's wrong">
          <span>Wrong:</span>
          {OLD_KINDS.map(k => {
            const on = !!fl?.kinds?.includes(k.id);
            return <button key={k.id} className={`ob-k${on ? " on" : ""}`} aria-pressed={on} onClick={() => toggleKind(c, k.id)}>{k.label}</button>;
          })}
        </div>
        <div className="ob-acts">
          {(() => { const fd = fandomFor(c, links); return fd && (
            <a className={`ob-fd${fd.known ? " known" : ""}`} href={fd.url} target="_blank" rel="noopener noreferrer"
               title={fd.known ? "Your saved Fandom link" : "Best guess - check the year and creators match"}>{fd.known ? "Fandom ✓" : "Fandom guess ↗"}</a>); })()}
          <button className="ob-btn" onClick={() => editNote(c)} title="Add a note">📝</button>
          <button className="ob-btn" onClick={() => navTo("editcomic", { query: `${c.Title} #${iss(c)}` })}>Edit</button>
        </div>
      </div>
    );
  };

  return (
    <div className="ob">
      <style>{CSS}</style>
      <header className="ob-hd">
        <div>
          <div className="ob-eyebrow">Oldest books</div>
          <h1>{total.toLocaleString()} books from before {cut}</h1>
          <p>Sectioned by year, oldest first. Tap <b>Cover</b>, <b>Year</b> or <b>Volume</b> when it's wrong - it goes to Data Fix until it's fixed. <b>Fandom</b> opens the book's wiki page to check. Each year is in on-sale order; {exact.toLocaleString()} books show their exact on-sale day{clashes ? <>, and <b>{clashes}</b> with ⚠ were on sale in a different year than the sheet says</> : ""}.</p>
        </div>
        <div className="ob-ctl">
          <label>Before <select value={cut} onChange={e => setCut(+e.target.value)}>{[1970, 1980, 1990, 2000, 2005].map(y => <option key={y} value={y}>{y}</option>)}</select></label>
          <button className="ob-btn" onClick={() => setOpen(new Set(groups.map(([y]) => y)))}>Open all</button>
          <button className="ob-btn" onClick={() => setOpen(new Set())}>Close all</button>
          {nFlag > 0 && <button className="ob-btn" onClick={() => document.getElementById("ob-flagged")?.scrollIntoView({ behavior: "smooth" })}>⚑ {nFlag} flagged ↓</button>}
          {nFlag > 0 && <button className="ob-btn ob-go" onClick={() => navTo("datafix")}>Data Fix →</button>}
        </div>
      </header>
      <nav className="ob-dec">{decades.map(d => (
        <a key={d} onClick={() => { const y = groups.find(([g]) => g >= d)?.[0]; if (y != null) { setOpen(s => new Set(s).add(y)); document.getElementById(`ob-${y}`)?.scrollIntoView({ behavior: "smooth" }); } }}>
          {d}s <span>{groups.filter(([y]) => y >= d && y < d + 10).reduce((n, [, l]) => n + l.length, 0)}</span></a>))}</nav>
      {groups.map(([y, all]) => {
        // Dec 9 (Robert): flagged books leave their year and sit together at the bottom of the page
        const list = all.filter(c => !flags[comicId(c)]);
        if (!list.length) return null;
        return (
          <section key={y} id={`ob-${y}`} className={`ob-year${open.has(y) ? " open" : ""}`}>
            <button className="ob-yhd" onClick={() => flip(y)} aria-expanded={open.has(y)}>
              <span className="ob-y">{y}</span><span className="ob-n">{list.length} book{list.length === 1 ? "" : "s"}</span>
              <span className="ob-chev">⌄</span>
            </button>
            {open.has(y) && <div className="ob-grid">{list.map(card)}</div>}
          </section>
        );
      })}
      {flagged.length > 0 && (
        <section id="ob-flagged" className="ob-year open ob-flagged">
          <div className="ob-yhd" style={{ cursor: "default" }}>
            <span className="ob-y">⚑ Flagged</span><span className="ob-n">{flagged.length} book{flagged.length === 1 ? "" : "s"} · waiting on Data Fix</span>
          </div>
          <div className="ob-grid">{flagged.map(card)}</div>
        </section>
      )}
    </div>
  );
}

const CSS = `
.ob{max-width:1180px;margin:0 auto;padding:24px 16px 60px}
.ob-d{font-size:.72rem;color:var(--muted,#888);margin-top:2px}
.ob-d.clash{color:#d97706;font-weight:600}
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
.ob-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:14px;padding:4px 4px 20px}
.ob-card{display:flex;flex-direction:column;gap:4px;padding:8px;border-radius:12px;border:1px solid transparent;min-width:0}
.ob-flagged{border-top:2px solid #b45309;margin-top:18px}
.ob-card.flagged{border-color:#b45309;background:#b4530912}
.ob-t{font-weight:700;font-size:.84rem;overflow-wrap:anywhere}
.ob-s{font-size:.74rem;color:var(--muted,#888)}
.ob-note{font-size:.74rem;color:#b45309;font-style:italic;overflow-wrap:anywhere}
.ob-acts{display:flex;gap:6px;flex-wrap:wrap;margin-top:4px}
.ob-wrong{display:flex;gap:5px;flex-wrap:wrap;align-items:center;font-size:.72rem;color:var(--muted,#888);margin-top:4px}
.ob-k{font:inherit;font-size:.74rem;font-weight:700;padding:4px 9px;border-radius:999px;border:1px solid #b45309;background:transparent;color:#b45309;cursor:pointer}
.ob-k.on{background:#b45309;color:#fff}
.ob-fd{font-size:.76rem;font-weight:700;padding:5px 10px;border-radius:999px;border:1px solid var(--border,#d2d2d7);color:inherit;text-decoration:none}
.ob-fd.known{border-color:#16a34a;color:#16a34a}
.ob-flag{font:inherit;font-size:.76rem;font-weight:700;padding:5px 10px;border-radius:999px;border:1px solid #b45309;background:transparent;color:#b45309;cursor:pointer}
.ob-flag.on{background:#b45309;color:#fff}
@media (max-width:600px){.ob-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
`;
