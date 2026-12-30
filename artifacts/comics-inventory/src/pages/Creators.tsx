// Creators (Dec 9): every writer / artist / cover artist, with numbers that ADD UP. Each book is counted ONCE, under
// its lead creator for the chosen role (the first name in the cell), plus two honest buckets - "Various" and
// "Not listed" - so the column sums to exactly the inventory total (e.g. 11,904). A second number shows every
// book the person is credited on at all (co-credits included), which is why those do not add up. Names link to
// their Fandom page (Marvel / DC) or a Comic Vine search; tap a row for the books.
import { useMemo, useState } from "react";
import { DATA, type Comic } from "@/data/data";
import ComicDrawer from "@/components/ComicDrawer";
import { CoverImage } from "@/components/CoverImage";
import { splitCreators, isVarious } from "@/utils/creators";
import { creatorUrl, wikiFor, type Wiki } from "@/lib/creatorLinks";
import { priceOf, money } from "@/lib/priceTrend";
import { bookLabel } from "@/lib/selling";

type Role = "Writer" | "Artist" | "Cover_Artist";
const ROLES: [Role, string, string][] = [["Writer", "Writers", "#6d5dfc"], ["Artist", "Artists", "#0ea5e9"], ["Cover_Artist", "Cover artists", "#16a34a"]];
const VARIOUS = "Various / anthology", NONE = "Not listed";
type Row = { name: string; lead: Comic[]; all: number; value: number; wiki: Wiki };

function ledger(all: Comic[], role: Role): Row[] {
  const lead = new Map<string, Comic[]>(), cred = new Map<string, number>(), pubs = new Map<string, Map<Wiki, number>>();
  for (const c of all) {
    const cell = String(c[role] ?? "");
    const names = splitCreators(cell);
    const k = names[0] ?? (isVarious(cell) || /various/i.test(cell) ? VARIOUS : NONE);
    (lead.get(k) ?? lead.set(k, []).get(k)!).push(c);
    for (const n of names) {
      cred.set(n, (cred.get(n) || 0) + 1);
      const w = wikiFor(c.Publisher), m = pubs.get(n) ?? pubs.set(n, new Map()).get(n)!;
      m.set(w, (m.get(w) || 0) + 1);
    }
  }
  const out: Row[] = [];
  for (const [name, books] of lead) {
    const pm = pubs.get(name);
    const wiki = pm ? [...pm.entries()].sort((a, b) => b[1] - a[1])[0][0] : null;
    out.push({ name, lead: books, all: cred.get(name) ?? books.length, value: books.reduce((n, c) => n + priceOf(c), 0), wiki });
  }
  return out.sort((a, b) => b.lead.length - a.lead.length || a.name.localeCompare(b.name));
}

// Dec 30 (Robert): a creator's name opens their own page, like Titles - every book in the collection they're credited
// on for that role (co-credits included), oldest first, as cover tiles grouped by year.
const dateKey = (c: Comic) => { const d = String(c.Pub_Date || ""); const y = String(c.Year || "").slice(0, 4);
  return /^\d{4}-\d{2}/.test(d) && d.slice(0, 4) === y ? d.slice(0, 10) : `${y || "9999"}-99`; };
function creditedOn(all: Comic[], role: Role, name: string): Comic[] {
  return all.filter(c => splitCreators(String(c[role] ?? "")).includes(name))
    .sort((a, b) => dateKey(a).localeCompare(dateKey(b)) || String(a.Title).localeCompare(String(b.Title)) || (parseFloat(String(a.Issue).replace(/^#/, "")) || 0) - (parseFloat(String(b.Issue).replace(/^#/, "")) || 0));
}

function CreatorPage({ name, role, wiki, all, onBack, onOpen }: { name: string; role: Role; wiki: Wiki; all: Comic[]; onBack: () => void; onOpen: (c: Comic) => void }) {
  const books = useMemo(() => creditedOn(all, role, name), [all, role, name]);
  const years = books.map(c => parseInt(String(c.Year))).filter(y => y > 1900 && y < 3000);
  const byYear = new Map<string, Comic[]>();
  for (const c of books) { const y = String(c.Year || "").slice(0, 4) || "Year unknown"; (byYear.get(y) ?? byYear.set(y, []).get(y)!).push(c); }
  const titles = new Set(books.map(c => c.Title)).size;
  const value = books.reduce((n, c) => n + priceOf(c), 0);
  const label = ROLES.find(r => r[0] === role)![1].replace(/s$/, "").toLowerCase();
  return (
    <div className="cp">
      <button className="cr-tab cp-back" onClick={onBack}>← All {ROLES.find(r => r[0] === role)![1].toLowerCase()}</button>
      <div className="cr-hero">
        <h2>{name}</h2>
        <p>{books.length.toLocaleString()} book{books.length === 1 ? "" : "s"} in your collection as {label} · {titles} title{titles === 1 ? "" : "s"}
          {years.length ? ` · ${Math.min(...years)}–${Math.max(...years)}` : ""} · {money(value)}
          {" · "}<a href={creatorUrl(name, wiki)} target="_blank" rel="noopener noreferrer">{wiki ? "Fandom ↗" : "Comic Vine ↗"}</a></p>
      </div>
      <nav className="cp-years" aria-label="Jump to a year">
        {[...byYear.keys()].map(y => <a key={y} href={`#cp-${y}`} onClick={e => { e.preventDefault(); document.getElementById(`cp-${y}`)?.scrollIntoView({ behavior: "smooth", block: "start" }); }}>{y}</a>)}
      </nav>
      {[...byYear.entries()].map(([y, list]) => (
        <section key={y} id={`cp-${y}`} className="cp-sec">
          <h3>{y} <small>{list.length}</small></h3>
          <div className="cp-grid">
            {list.map((c, i) => (
              <button key={(c.Entry || "") + bookLabel(c) + c.Box + i} className="cp-card" onClick={() => onOpen(c)} title={`${bookLabel(c)} (${c.Year}) · Box ${c.Box}`}>
                <CoverImage comic={c} width={150} height={225} titleLink={false} style={{ borderRadius: 10, width: "100%", height: "auto", aspectRatio: "2 / 3" }} />
                <b>{bookLabel(c)}</b>
                <small>{[c.Pub_Date && /^\d{4}-\d{2}/.test(String(c.Pub_Date)) ? String(c.Pub_Date).slice(0, 7) : c.Year, c.Volume && c.Volume !== "1" ? `Vol ${c.Volume}` : "", `Box ${c.Box}`].filter(Boolean).join(" · ")}</small>
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

const CSS = `
.cr{max-width:1100px;margin:0 auto;padding:0 16px 64px}
.cr-hero{padding:26px 0 8px}.cr-hero h2{margin:0;font-size:clamp(1.6rem,4vw,2.2rem);letter-spacing:-.03em}
.cr-hero p{margin:6px 0 0;color:var(--muted2);font-size:.9rem;max-width:720px}
.cr-tabs{display:flex;gap:6px;flex-wrap:wrap;margin:14px 0}
.cr-tab{border:1.5px solid var(--border);background:var(--surface);border-radius:999px;padding:7px 14px;cursor:pointer;font-weight:700;color:var(--muted2)}
.cr-tab.on{color:#fff;border-color:transparent}
.cr-sum{background:var(--surface);border:1.5px solid var(--border);border-radius:16px;padding:16px}
.cr-eq{display:flex;flex-wrap:wrap;align-items:baseline;gap:6px 10px;font-size:clamp(1rem,2.6vw,1.25rem);font-variant-numeric:tabular-nums}
.cr-eq b{font-size:clamp(1.4rem,4vw,2rem);letter-spacing:-.02em}.cr-eq .ok{color:#15803d;font-weight:800}
.cr-bar{display:flex;height:22px;border-radius:999px;overflow:hidden;margin:12px 0 6px;border:1.5px solid var(--border)}
.cr-bar div{min-width:0}
.cr-leg{display:flex;flex-wrap:wrap;gap:4px 12px;font-size:.76rem;color:var(--muted2)}
.cr-leg i{display:inline-block;width:9px;height:9px;border-radius:2px;margin-right:4px;vertical-align:middle}
.cr-tools{display:flex;gap:8px;flex-wrap:wrap;margin:16px 0 10px}
.cr-tools input{flex:1 1 200px;min-width:0;border:1.5px solid var(--border);border-radius:999px;padding:8px 14px;background:var(--surface);color:var(--text)}
.cr-list{display:grid;gap:6px}
.cr-row{background:var(--surface);border:1.5px solid var(--border);border-radius:12px;padding:9px 12px;min-width:0}
.cr-head{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 12px;align-items:center;cursor:pointer}
.cr-name{font-weight:700;overflow-wrap:anywhere}.cr-name a{font-size:.74rem;font-weight:600;margin-left:6px}
.cr-n{text-align:right;font-variant-numeric:tabular-nums}.cr-n b{font-size:1.05rem}.cr-n small{display:block;color:var(--muted2);font-size:.72rem}
.cr-mini{grid-column:1/-1;height:5px;border-radius:999px;background:var(--border);overflow:hidden}.cr-mini i{display:block;height:100%}
.cr-books{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,200px),1fr));gap:8px;margin-top:10px}
.cr-book{display:flex;gap:8px;align-items:center;cursor:pointer;min-width:0;font-size:.8rem}
.cr-book .m{min-width:0}.cr-book b{display:block;overflow-wrap:anywhere}.cr-book small{color:var(--muted2)}
.cr-more{font-size:.78rem;color:var(--muted2);margin-top:6px}
.cr-name .cr-go{all:unset;cursor:pointer;font-weight:700;text-decoration:underline;text-decoration-color:color-mix(in srgb,currentColor 30%,transparent);text-underline-offset:3px}
.cr-name .cr-go:hover{text-decoration-color:currentColor}
.cp-back{margin-top:16px}
.cp-years{display:flex;flex-wrap:wrap;gap:4px;margin:6px 0 14px}
.cp-years a{font-size:.74rem;font-weight:700;padding:3px 9px;border-radius:999px;background:var(--surface);border:1.5px solid var(--border);color:var(--text);text-decoration:none}
.cp-sec{scroll-margin-top:72px;margin-bottom:18px}
.cp-sec h3{margin:0 0 8px;font-size:1.1rem}.cp-sec h3 small{color:var(--muted2);font-weight:600;font-size:.8rem}
.cp-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,140px),1fr));gap:14px}
.cp-card{all:unset;cursor:pointer;display:flex;flex-direction:column;gap:4px;min-width:0;font-size:.82rem}
.cp-card b{overflow-wrap:anywhere}.cp-card small{color:var(--muted2);font-size:.72rem}
@media (max-width:420px){.cp-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
`;

export default function Creators() {
  const all = DATA.comics as Comic[];
  const [role, setRole] = useState<Role>("Writer");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [drawer, setDrawer] = useState<Comic | null>(null);
  const [page, setPage] = useState<{ name: string; wiki: Wiki } | null>(null);
  const rows = useMemo(() => ledger(all, role), [all, role]);
  const color = ROLES.find(r => r[0] === role)![2];
  const total = rows.reduce((n, r) => n + r.lead.length, 0);
  const people = rows.filter(r => r.name !== VARIOUS && r.name !== NONE);
  const varN = rows.find(r => r.name === VARIOUS)?.lead.length ?? 0, noneN = rows.find(r => r.name === NONE)?.lead.length ?? 0;
  const top = people.slice(0, 8), topSum = top.reduce((n, r) => n + r.lead.length, 0);
  const restSum = total - topSum - varN - noneN;
  const max = people[0]?.lead.length || 1;
  const ql = q.trim().toLowerCase();
  const shown = (ql ? rows.filter(r => r.name.toLowerCase().includes(ql)) : rows).slice(0, ql ? 200 : 120);
  const shade = (i: number) => `color-mix(in srgb, ${color} ${92 - i * 9}%, #fff)`;

  if (page) return (
    <div className="cr">
      <style>{CSS}</style>
      <CreatorPage name={page.name} role={role} wiki={page.wiki} all={all} onBack={() => setPage(null)} onOpen={c => setDrawer(c)} />
      {drawer && <ComicDrawer comic={drawer as never} onClose={() => setDrawer(null)} />}
    </div>
  );

  return (
    <div className="cr">
      <style>{CSS}</style>
      <div className="cr-hero">
        <h2>Creators</h2>
        <p>Every book counted once, under its lead {ROLES.find(r => r[0] === role)![1].toLowerCase().replace(/s$/, "")} - so the
          numbers add up to the whole collection. "Credited on" counts co-credits too. Names link to their wiki page.</p>
      </div>
      <div className="cr-tabs">
        {ROLES.map(([id, l, c]) => <button key={id} className={`cr-tab${role === id ? " on" : ""}`} style={role === id ? { background: c } : undefined}
          onClick={() => { setRole(id); setOpen(null); }}>{l}</button>)}
      </div>

      <div className="cr-sum">
        <div className="cr-eq">
          <span><b>{people.length.toLocaleString()}</b> {ROLES.find(r => r[0] === role)![1].toLowerCase()}</span><span>→</span>
          <span><b>{(total - varN - noneN).toLocaleString()}</b> books</span><span>+</span>
          <span><b>{varN.toLocaleString()}</b> various</span><span>+</span>
          <span><b>{noneN.toLocaleString()}</b> not listed</span><span>=</span>
          <span><b>{total.toLocaleString()}</b></span>
          <span className="ok">{total === all.length ? `✓ every one of the ${all.length.toLocaleString()} books` : `≠ ${all.length.toLocaleString()} books`}</span>
        </div>
        <div className="cr-bar" role="img" aria-label="Share of books by lead creator">
          {top.map((r, i) => <div key={r.name} title={`${r.name}: ${r.lead.length}`} style={{ width: `${(100 * r.lead.length) / total}%`, background: shade(i) }} />)}
          <div title={`Everyone else: ${restSum}`} style={{ width: `${(100 * restSum) / total}%`, background: "color-mix(in srgb, var(--muted2) 35%, transparent)" }} />
          <div title={`Various: ${varN}`} style={{ width: `${(100 * varN) / total}%`, background: "#f59e0b" }} />
          <div title={`Not listed: ${noneN}`} style={{ width: `${(100 * noneN) / total}%`, background: "#dc2626" }} />
        </div>
        <div className="cr-leg">
          {top.map((r, i) => <span key={r.name}><i style={{ background: shade(i) }} />{r.name} {r.lead.length}</span>)}
          <span><i style={{ background: "color-mix(in srgb, var(--muted2) 35%, transparent)" }} />everyone else {restSum.toLocaleString()}</span>
          <span><i style={{ background: "#f59e0b" }} />various {varN}</span><span><i style={{ background: "#dc2626" }} />not listed {noneN}</span>
        </div>
      </div>

      <div className="cr-tools"><input placeholder={`Search ${people.length.toLocaleString()} names`} value={q} onChange={e => setQ(e.target.value)} /></div>
      <div className="cr-list">
        {shown.map(r => {
          const person = r.name !== VARIOUS && r.name !== NONE;
          return (
            <div key={r.name} className="cr-row">
              <div className="cr-head" onClick={() => setOpen(open === r.name ? null : r.name)}>
                <div className="cr-name">{person
                  ? <button className="cr-go" onClick={e => { e.stopPropagation(); setPage({ name: r.name, wiki: r.wiki }); window.scrollTo(0, 0); }}
                      title={`Open ${r.name}'s page - every book in your collection, oldest first`}>{r.name}</button>
                  : r.name}
                  {person && <a href={creatorUrl(r.name, r.wiki)} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}>
                    {r.wiki ? "Fandom ↗" : "Comic Vine ↗"}</a>}</div>
                <div className="cr-n"><b>{r.lead.length.toLocaleString()}</b>
                  <small>{person && r.all !== r.lead.length ? `credited on ${r.all.toLocaleString()} · ` : ""}{money(r.value)}</small></div>
                <div className="cr-mini"><i style={{ width: `${Math.min(100, (100 * r.lead.length) / max)}%`, background: person ? color : "#f59e0b" }} /></div>
              </div>
              {open === r.name && (
                <div className="cr-books">
                  {[...r.lead].sort((a, b) => priceOf(b) - priceOf(a)).slice(0, 30).map(c => (
                    <div key={(c.Entry || "") + bookLabel(c) + c.Box} className="cr-book" onClick={() => setDrawer(c)}>
                      <CoverImage comic={c} width={32} height={48} style={{ borderRadius: 3, flexShrink: 0 }} titleLink={false} />
                      <div className="m"><b>{bookLabel(c)}</b><small>{c.Year} · Box {c.Box} · {money(priceOf(c))}</small></div>
                    </div>
                  ))}
                  {r.lead.length > 30 && <div className="cr-more">+ {r.lead.length - 30} more</div>}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {!ql && rows.length > 120 && <p className="cr-more">Showing the top 120 - search to find anyone else.</p>}
      {drawer && <ComicDrawer comic={drawer as never} onClose={() => setDrawer(null)} />}
    </div>
  );
}
