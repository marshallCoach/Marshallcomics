// "Fandom will fix" (Dec 17, Robert): the Data Fix books grouped by series, biggest groups first. Paste ONE Fandom
// link per series (the series page or any issue page) - every book in the group gets its own issue page, checked live
// on Fandom (page exists + year fits the book within a year) before it is saved. Saved links are ordinary Data Fix
// answers (lib/fixStore), so Export here = the same export the Mac's brb_fandom_override.py applies.
import { useEffect, useMemo, useState } from "react";
import { DATA, type Comic } from "@/data/data";
import { coverUrlSync, coversReady, hasVariantCover } from "@/components/CoverImage";
import { problemsFor, needsDataFix, comicId, INFO_PROBLEMS, PROBLEM_MAP, type ProblemId } from "@/lib/problems";
import { loadFixes, saveFixes, exportFixes, type FixRecord } from "@/lib/fixStore";

const comics = DATA.comics as Comic[];
const BASE = import.meta.env.BASE_URL?.replace(/\/$/, "") ?? "";
const SS_START = "fwf_start_v1", SS_ADDED = "fwf_added_v1";
const ssGet = <T,>(k: string, d: T): T => { try { const v = sessionStorage.getItem(k); return v ? JSON.parse(v) as T : d; } catch { return d; } };
const ssSet = (k: string, v: unknown) => { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };

type Book = { c: Comic; id: string; ps: ProblemId[] };
type Group = { key: string; title: string; vol: string; wiki: "marvel" | "dc" | ""; books: Book[]; y0: number; y1: number; per: Record<string, number> };
const wikiOf = (c: Comic): Group["wiki"] => { const p = String(c.Publisher || "").toLowerCase(); return p.includes("marvel") ? "marvel" : /\bdc\b/.test(p) ? "dc" : ""; };
const pageName = (t: string, wiki: string) => (wiki === "marvel" ? t.replace(/^The\s+/i, "") : t).replace(/ /g, "_");
const iss = (c: Comic) => String(c.Issue ?? "").replace(/^#/, "").trim();

export default function FandomFix() {
  const [ready, setReady] = useState(false);
  const [extra, setExtra] = useState<{ resolved: Record<string, string[]>; variants: Set<string>; overridden: Set<string> }>({ resolved: {}, variants: new Set(), overridden: new Set() });
  const [fixes, setFixes] = useState<Map<string, FixRecord>>(loadFixes);
  const [added, setAdded] = useState<string[]>(() => ssGet<string[]>(SS_ADDED, []));
  const [links, setLinks] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");
  const [last, setLast] = useState("");          // the group card leaves once every book is linked - keep its result here
  const [show, setShow] = useState(30);
  const [q, setQ] = useState("");

  useEffect(() => {
    const j = (u: string) => fetch(`${BASE}/${u}`).then(r => (r.ok ? r.json() : null)).catch(() => null);
    Promise.all([j("resolved_flags.json"), j("confirmed_variants.json"), j("overrides.json"), coversReady()]).then(([rf, cv, ovr]) => {
      setExtra({ resolved: rf && typeof rf === "object" ? rf : {}, variants: new Set(Array.isArray(cv) ? cv : []),
        overridden: new Set(Object.keys(ovr && typeof ovr === "object" ? ovr : {})) });
      setReady(true);
    });
  }, []);

  // Every book still on Data Fix (same rule as the Data Fix count), BEFORE this browser's answers are taken off
  const open: Book[] = useMemo(() => {
    if (!ready) return [];
    const out: Book[] = [];
    for (const c of comics) {
      const id = comicId(c), entry = String((c as { Entry?: string }).Entry ?? "").trim();
      if (extra.overridden.has(entry)) continue;
      let ps = problemsFor(c, x => hasVariantCover(x as never));
      if (coverUrlSync(c) === null) ps.push("no-cover"); else if (needsDataFix(c)) ps.push("cover-no-data");
      const done = [...(extra.resolved[id] || []), ...(extra.resolved[`#${entry}`] || [])];
      ps = ps.filter(p => !done.includes(p) && !(p === "likely-variant" && extra.variants.has(id)) && !INFO_PROBLEMS.has(p));
      if (ps.length) out.push({ c, id, ps });
    }
    return out;
  }, [ready, extra]);
  const remaining = open.filter(b => !fixes.has(b.id)).length;

  // the session counter starts at the count you saw when you first opened the page this session
  const [start, setStart] = useState<number | null>(() => ssGet<number | null>(SS_START, null));
  useEffect(() => { if (ready && start === null) { setStart(remaining); ssSet(SS_START, remaining); } }, [ready, start, remaining]);

  const groups: Group[] = useMemo(() => {
    const m = new Map<string, Group>();
    for (const b of open) {
      if (fixes.has(b.id)) continue;
      const wiki = wikiOf(b.c);
      if (!wiki || !/^[\d.]+$/.test(iss(b.c))) continue;           // Fandom pages exist for Marvel / DC numbered issues
      const vol = String(b.c.Volume || "").trim() || "1";
      const key = `${b.c.Title}|||${vol}`;
      const g = m.get(key) ?? m.set(key, { key, title: b.c.Title, vol, wiki, books: [], y0: 9999, y1: 0, per: {} }).get(key)!;
      g.books.push(b);
      const y = parseInt(String(b.c.Year), 10); if (y) { g.y0 = Math.min(g.y0, y); g.y1 = Math.max(g.y1, y); }
      for (const p of b.ps) g.per[p] = (g.per[p] || 0) + 1;
    }
    const s = q.trim().toLowerCase();
    return [...m.values()].filter(g => !s || g.title.toLowerCase().includes(s))
      .sort((a, b) => b.books.length - a.books.length || a.title.localeCompare(b.title));
  }, [open, fixes, q]);

  async function apply(g: Group) {
    const raw = (links[g.key] || "").trim();
    const mm = raw.match(/^https?:\/\/(marvel|dc)\.fandom\.com\/wiki\/([^?#]+)/i);
    if (!mm) { setMsg(o => ({ ...o, [g.key]: "Paste a marvel.fandom.com or dc.fandom.com link" })); return; }
    const wiki = mm[1].toLowerCase();
    let series = decodeURIComponent(mm[2]).replace(/_/g, " ").trim();
    series = series.replace(/ Vol (\d+) [\d.]+$/, " Vol $1");                         // an issue page -> its series
    if (!/ Vol \d+$/.test(series)) series += " Vol 1";
    setBusy(g.key); setMsg(o => ({ ...o, [g.key]: "Checking each issue on Fandom…" }));
    const want = g.books.map(b => ({ b, page: `${series} ${iss(b.c)}` }));
    const found = new Map<string, { title: string; year: number }>();
    try {
      for (let i = 0; i < want.length; i += 40) {
        const titles = want.slice(i, i + 40).map(w => w.page).join("|");
        const j = await (await fetch(`https://${wiki}.fandom.com/api.php?action=query&prop=revisions&rvprop=content&rvslots=main&redirects=1&format=json&formatversion=2&origin=*&titles=${encodeURIComponent(titles)}`)).json();
        const red: Record<string, string> = {};
        for (const r of j?.query?.redirects || []) red[r.to] = r.from;
        for (const p of j?.query?.pages || []) {
          if (p.missing) continue;
          const wt: string = p?.revisions?.[0]?.slots?.main?.content || "";
          found.set(red[p.title] || p.title, { title: p.title, year: parseInt(wt.match(/\|\s*Year[ \t]*=[ \t]*(\d{4})/)?.[1] || "0", 10) });
        }
      }
    } catch { setBusy(""); setMsg(o => ({ ...o, [g.key]: "Couldn't reach Fandom - try again" })); return; }
    const at = new Date().toISOString(), n = new Map(fixes), ok: string[] = [];
    let missing = 0, wrongYear = 0;
    for (const { b, page } of want) {
      const f = found.get(page);
      if (!f) { missing++; continue; }
      const by = parseInt(String(b.c.Year), 10);
      if (by && f.year && Math.abs(f.year - by) > 1) { wrongYear++; continue; }    // another era's book - not this one
      n.set(b.id, { id: b.id, title: b.c.Title, issue: String(b.c.Issue ?? ""), box: b.c.Box ?? "", problem: b.ps[0], kind: "fandom",
        value: `https://${wiki}.fandom.com/wiki/${encodeURIComponent(f.title.replace(/ /g, "_")).replace(/%3A/g, ":").replace(/%2F/g, "/").replace(/%27/g, "'")}`,
        at, year: String(b.c.Year ?? "").slice(0, 4), vol: String(b.c.Volume ?? "") });
      ok.push(b.id);
    }
    saveFixes(n); setFixes(n);
    const nextAdded = [...new Set([...added, ...ok])]; setAdded(nextAdded); ssSet(SS_ADDED, nextAdded);
    setBusy("");
    const res = `✓ ${ok.length} linked` + (missing ? ` · ${missing} not on Fandom` : "") + (wrongYear ? ` · ${wrongYear} year doesn't fit - left` : "");
    setMsg(o => ({ ...o, [g.key]: res })); setLast(`${g.title} Vol ${g.vol}: ${res}`);
  }

  // Dec 19 (Robert): "set the book to Box Day" - every book on the card leaves the page; brb_all (brb_box_day.py) adds
  // them to BOX_DAY.md. Saved like any Data Fix answer, so Export carries it.
  function boxDay(g: Group) {
    const n = new Map(fixes), at = new Date().toISOString();
    for (const b of g.books)
      n.set(b.id, { id: b.id, title: b.c.Title, issue: String(b.c.Issue ?? ""), box: b.c.Box ?? "", problem: "box-day", kind: "solution",
        value: "box-day: no Fandom link fits - read the title, volume and issue off the indicia (Fandom will fix)", at,
        year: String(b.c.Year ?? "").slice(0, 4), vol: String(b.c.Volume ?? "") });
    saveFixes(n); setFixes(n);
    setLast(`📦 ${g.title} Vol ${g.vol}: ${g.books.length} book${g.books.length === 1 ? "" : "s"} sent to Box Day`);
  }

  const startN = start ?? remaining;
  return (
    <div className="fwf">
      <style>{CSS}</style>
      <h1>🔗 Fandom will fix</h1>
      <p className="fwf-sub">Data Fix books by series, most books first. Paste one Fandom link (the series page or any issue) and every book in the
        series gets its own page - checked live: the page must exist and its year must fit the book. Then Export, and the Mac's Fandom override fills them.</p>
      <div className="fwf-stats">
        <div><b>{startN.toLocaleString()}</b><span>on Data Fix when you started</span></div>
        <div className="add"><b>+{added.length.toLocaleString()}</b><span>Fandom links added this session</span></div>
        <div className="end"><b>{Math.max(0, startN - added.length).toLocaleString()}</b><span>expected after export + a successful run</span></div>
        <button className="fwf-exp" onClick={() => exportFixes(fixes)} disabled={!fixes.size}>⬇ Export ({fixes.size})</button>
      </div>
      {last && <div className="fwf-last">{last}</div>}
      <input className="fwf-q" placeholder="Filter series…" value={q} onChange={e => setQ(e.target.value)} aria-label="Filter series" />
      {!ready && <p className="fwf-sub">Loading…</p>}
      {ready && !groups.length && <p className="fwf-sub">Nothing left that a Fandom link can fix. 🎉</p>}
      <div className="fwf-list">
        {groups.slice(0, show).map(g => {
          const guess = `https://${g.wiki}.fandom.com/wiki/${encodeURIComponent(pageName(g.title, g.wiki)).replace(/%3A/g, ":")}_Vol_${g.vol}`;
          const issues = g.books.map(b => iss(b.c)).sort((a, b) => parseFloat(a) - parseFloat(b));
          return (
            <div key={g.key} className="fwf-card">
              <div className="fwf-hd">
                <span className="fwf-n">{g.books.length}</span>
                <div className="fwf-t">
                  <b>{g.title}</b> <span>Vol {g.vol} · {g.wiki === "dc" ? "DC" : "Marvel"}{g.y1 ? ` · ${g.y0 === g.y1 ? g.y0 : `${g.y0}-${g.y1}`}` : ""}</span>
                  <div className="fwf-iss">#{[...new Set(issues)].slice(0, 24).join(", #")}{issues.length > 24 ? " …" : ""}</div>
                  <div className="fwf-chips">{Object.entries(g.per).map(([p, n]) => <span key={p}>{PROBLEM_MAP[p]?.label || p} {n}</span>)}</div>
                </div>
              </div>
              <div className="fwf-row">
                <a className="fwf-open" href={guess} target="_blank" rel="noopener noreferrer">Open on Fandom ↗</a>
                <input value={links[g.key] || ""} placeholder="Paste the Fandom link" aria-label={`Fandom link for ${g.title}`}
                  onChange={e => setLinks(o => ({ ...o, [g.key]: e.target.value }))}
                  onKeyDown={e => { if (e.key === "Enter") apply(g); }} />
                <button disabled={busy === g.key} onClick={() => apply(g)}>{busy === g.key ? "…" : "Fix these"}</button>
              </div>
              {msg[g.key] && <div className="fwf-msg">{msg[g.key]}</div>}
              <label className="fwf-bd" title="Can't settle it online - add these books to the Box Day list (BOX_DAY.md)">
                <input type="checkbox" onChange={e => { if (e.target.checked) boxDay(g); }} /> 📦 Box Day - check {g.books.length === 1 ? "it" : `all ${g.books.length}`} with the book in hand</label>
            </div>
          );
        })}
      </div>
      {groups.length > show && <button className="fwf-more" onClick={() => setShow(n => n + 30)}>Show 30 more · {groups.length - show} series to go</button>}
    </div>
  );
}

const CSS = `
.fwf{max-width:1000px;margin:0 auto;padding:20px 16px 80px}
.fwf h1{margin:0 0 4px;font-size:1.6rem}
.fwf-sub{color:var(--muted,#6e6e73);font-size:.86rem;max-width:70ch;margin:0 0 14px}
.fwf-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,170px),1fr));gap:10px;margin:0 0 14px;align-items:stretch}
.fwf-stats>div{background:var(--surface,#fff);border:1px solid var(--border,#e5e5ea);border-radius:12px;padding:10px 14px;display:flex;flex-direction:column}
.fwf-stats b{font-size:1.5rem;font-variant-numeric:tabular-nums}
.fwf-stats span{font-size:.74rem;color:var(--muted,#6e6e73)}
.fwf-stats .add b{color:#16a34a}.fwf-stats .end b{color:#2563eb}
.fwf-exp{border:0;border-radius:12px;background:#1d1d1f;color:#fff;font-weight:700;font-size:.95rem;cursor:pointer;padding:10px 14px}
.fwf-exp:disabled{opacity:.4;cursor:default}
.fwf-q{width:100%;box-sizing:border-box;padding:9px 12px;border-radius:10px;border:1px solid var(--border,#d2d2d7);margin:0 0 12px;font-size:.9rem;background:var(--surface,#fff);color:inherit}
.fwf-list{display:flex;flex-direction:column;gap:10px}
.fwf-card{background:var(--surface,#fff);border:1px solid var(--border,#e5e5ea);border-radius:12px;padding:12px;min-width:0}
.fwf-hd{display:flex;gap:12px;align-items:flex-start;min-width:0}
.fwf-n{flex:none;min-width:42px;height:42px;border-radius:10px;background:#fee2e2;color:#b91c1c;font-weight:800;font-size:1.1rem;display:flex;align-items:center;justify-content:center}
.fwf-t{min-width:0;overflow-wrap:anywhere}.fwf-t>span{color:var(--muted,#6e6e73);font-size:.8rem}
.fwf-iss{font-size:.76rem;color:var(--muted,#6e6e73);margin-top:2px}
.fwf-chips{display:flex;flex-wrap:wrap;gap:4px;margin-top:5px}
.fwf-chips span{font-size:.66rem;font-weight:700;background:var(--surface2,#f2f2f7);border-radius:999px;padding:2px 8px;color:var(--muted2,#3a3a3c)}
.fwf-row{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px;align-items:center}
.fwf-open{font-size:.8rem;font-weight:700;white-space:nowrap}
.fwf-row input{flex:1 1 220px;min-width:0;padding:8px 10px;border-radius:8px;border:1px solid var(--border,#d2d2d7);font-size:.85rem;background:var(--surface,#fff);color:inherit}
.fwf-row button{border:0;border-radius:8px;background:#16a34a;color:#fff;font-weight:700;padding:8px 14px;cursor:pointer}
.fwf-last{background:#dcfce7;color:#166534;border-radius:10px;padding:8px 12px;font-weight:700;font-size:.85rem;margin:0 0 12px;overflow-wrap:anywhere}
.fwf-msg{font-size:.8rem;margin-top:6px;color:#15803d}
.fwf-bd{display:flex;align-items:center;gap:6px;font-size:.76rem;color:var(--muted,#6e6e73);margin-top:8px;cursor:pointer}
.fwf-more{margin-top:12px;width:100%;padding:10px;border-radius:10px;border:1px solid var(--border,#d2d2d7);background:transparent;color:inherit;cursor:pointer;font-weight:600}
`;
