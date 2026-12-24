// "⚡ Fast covers" (Dec 17, Robert): every book with no cover on one screen, built for speed.
// 1. Books that ALREADY have a Fandom link (the override that owns it, your saved link, or an issue link in the data)
//    come first, with that link checked live - so you never hunt for a link you already gave.
// 2. Marvel / DC books get their "Title Vol N Issue" page checked live on Fandom; when it exists, its year fits the
//    book (within a year) and it has a cover, the cover shows here - one click (or "Accept all") saves it.
// 3. Everything else gets one paste box: a Marvel / DC Fandom link, or a direct image link.
// Saves are ordinary Data Fix answers (lib/fixStore) - Export here = the Data Fix export the Mac applies
// (Fandom links: brb_apply_fandom_pages + brb_fandom_override, which now honour ?file=; image links: kind "image").
import { useMacLink, exportLabel } from "@/components/MacLink";
import { useEffect, useMemo, useRef, useState } from "react";
import { DATA, type Comic } from "@/data/data";
import { coverUrlSync, coversReady, fandomGuesses } from "@/components/CoverImage";
import { comicId } from "@/lib/problems";
import { loadFixes, saveFixes, exportFixes, type FixRecord } from "@/lib/fixStore";
import { loadFandomLinks } from "@/lib/fandomFor";
import { linkFor } from "@/lib/fandomLinks";
import { loadOverrides, entryOf } from "@/lib/overrides";

const comics = DATA.comics as Comic[];
const SS_START = "fcv_start_v1", SS_ADDED = "fcv_added_v1";
const ssGet = <T,>(k: string, d: T): T => { try { const v = sessionStorage.getItem(k); return v ? JSON.parse(v) as T : d; } catch { return d; } };
const ssSet = (k: string, v: unknown) => { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };

type Wiki = "marvel" | "dc";
type Known = { url: string; from: "override" | "saved" | "data" };
type Check = { state: "checking" | "ok" | "nopage" | "year" | "nocover" | "offline" | "na"; page?: string; year?: number; file?: string; img?: string };
type Book = { c: Comic; id: string; key: string; wiki: Wiki | ""; known?: Known; guess?: string; locked: boolean };

const iss = (c: Comic) => String(c.Issue ?? "").replace(/^#/, "").trim();
const vol = (c: Comic) => String(c.Volume ?? "").trim() || "1";
const wikiOf = (c: Comic): Wiki | "" => { const p = String(c.Publisher || "").toLowerCase(); return /marvel|timely|atlas|epic/.test(p) ? "marvel" : /^dc\b|vertigo|wildstorm/.test(p) ? "dc" : ""; };
const FANDOM_RE = /^https?:\/\/(marvel|dc)\.fandom\.com\/wiki\/([^?#]+)(?:\?([^#]*))?/i;
const pageOf = (u: string) => { const m = u.match(FANDOM_RE); return m ? { wiki: m[1].toLowerCase() as Wiki, page: decodeURIComponent(m[2]).replace(/_/g, " ").trim(), file: new URLSearchParams(m[3] || "").get("file") || "" } : null; };
const pageUrl = (wiki: Wiki, page: string, file = "") =>
  `https://${wiki}.fandom.com/wiki/${encodeURIComponent(page.replace(/ /g, "_")).replace(/%3A/g, ":").replace(/%2F/g, "/").replace(/%27/g, "'")}` +
  (file ? `?file=${encodeURIComponent(file.replace(/ /g, "_"))}` : "");
const squash = (t: string) => t.toLowerCase().replace(/&/g, "and").replace(/^the\s+/, "").replace(/[^a-z0-9]+/g, "");
const sameSeries = (u: string, title: string) => { const p = pageOf(u); return !!p && squash(p.page.replace(/ Vol \d+ [^ ]+$/, "")) === squash(title); };
const OTHER_WIKI_RE = /^https?:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)?)\.fandom\.com\/(?:[a-z-]{2,5}\/)?wiki\/([^?#]+)(?:\?([^#]*))?/i;
/** Dec 19: the main image of a page on any Fandom wiki (or the ?file= one), as a bare image address. */
async function otherWikiImage(wiki: string, page: string, file: string): Promise<string> {
  const api = `https://${wiki}.fandom.com/api.php?format=json&formatversion=2&origin=*`;
  try {
    const j = await (await fetch(file
      ? `${api}&action=query&prop=imageinfo&iiprop=url&titles=${encodeURIComponent("File:" + file.replace(/_/g, " "))}`
      : `${api}&action=query&prop=pageimages&piprop=original&redirects=1&titles=${encodeURIComponent(page.replace(/_/g, " "))}`)).json();
    const pg = j?.query?.pages?.[0];
    const u: string = file ? pg?.imageinfo?.[0]?.url || "" : pg?.original?.source || "";
    return u.split("/revision/")[0];
  } catch { return ""; }
}
const IMG_RE = /^https?:\/\/\S+\.(?:jpe?g|png|webp|gif)(?:[/?#]\S*)?$|^https?:\/\/\S*(?:static\.wikia|\/uploads\/|images?\.)\S+$/i;

// Batch Fandom reads (origin=* = no key, CORS-open): page wikitext -> Year + cover file, then file -> image address.
async function readPages(wiki: Wiki, names: string[]) {
  const out = new Map<string, { title: string; year: number; file: string }>();
  for (let i = 0; i < names.length; i += 40) {
    const titles = names.slice(i, i + 40).join("|");
    const j = await (await fetch(`https://${wiki}.fandom.com/api.php?action=query&prop=revisions&rvprop=content&rvslots=main&redirects=1&format=json&formatversion=2&origin=*&titles=${encodeURIComponent(titles)}`)).json();
    const back: Record<string, string[]> = {};
    for (const r of [...(j?.query?.normalized || []), ...(j?.query?.redirects || [])]) (back[r.to] ||= []).push(r.from, ...(back[r.from] || []));
    for (const p of j?.query?.pages || []) {
      if (p.missing) continue;
      const wt: string = p?.revisions?.[0]?.slots?.main?.content || "";
      const v = { title: p.title, year: parseInt(wt.match(/\|\s*Year[ \t]*=[ \t]*(\d{4})/)?.[1] || "0", 10),
                  file: (wt.match(/\|\s*Image1?[ \t]*=[ \t]*([^\n|]+?\.(?:jpe?g|png|gif|webp))/i)?.[1] || "").trim() };
      for (const n of [p.title, ...(back[p.title] || [])]) out.set(n, v);
    }
  }
  return out;
}
async function readImages(wiki: Wiki, files: string[]) {
  const out = new Map<string, string>();
  for (let i = 0; i < files.length; i += 40) {
    const titles = files.slice(i, i + 40).map(f => `File:${f}`).join("|");
    const j = await (await fetch(`https://${wiki}.fandom.com/api.php?action=query&prop=imageinfo&iiprop=url&format=json&formatversion=2&origin=*&titles=${encodeURIComponent(titles)}`)).json();
    const back: Record<string, string> = {};
    for (const r of j?.query?.normalized || []) back[r.to] = r.from;
    for (const p of j?.query?.pages || []) {
      const u: string = p?.imageinfo?.[0]?.url || "";
      if (u) out.set((back[p.title] || p.title).replace(/^File:/, "").replace(/_/g, " "), u.split("/revision/")[0]);
    }
  }
  return out;
}

export default function FastCovers() {
  const [ready, setReady] = useState(false);
  const [src, setSrc] = useState<{ links: Record<string, string>; ovr: Record<string, string> }>({ links: {}, ovr: {} });
  const [fixes, setFixes] = useState<Map<string, FixRecord>>(loadFixes);
  const macOn = useMacLink();
  const [added, setAdded] = useState<string[]>(() => ssGet<string[]>(SS_ADDED, []));
  const [checks, setChecks] = useState<Record<string, Check>>({});
  const [paste, setPaste] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<Record<string, string>>({});
  const [pv, setPv] = useState<Record<string, string>>({});
  const [show, setShow] = useState<Record<string, number>>({ known: 60, found: 60, nf: 40, other: 40 });
  const [q, setQ] = useState("");
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    Promise.all([loadFandomLinks(), loadOverrides(), coversReady()]).then(([links, ovr]) => { setSrc({ links, ovr }); setReady(true); });
  }, []);

  // one row per book (Title + Issue + Volume) - a cover fills every copy of it
  const [resolved, setResolved] = useState<Record<string, string[]>>({});
  useEffect(() => { fetch(`${import.meta.env.BASE_URL}resolved_flags.json`).then(r => (r.ok ? r.json() : {})).then(j => setResolved(j && typeof j === "object" ? (j as Record<string, string[]>) : {})).catch(() => {}); }, []);
  const missing: Book[] = useMemo(() => {
    if (!ready) return [];
    const seen = new Set<string>(), out: Book[] = [];
    for (const c of comics) {
      if (coverUrlSync(c) !== null) continue;
      const key = `${String(c.Title).trim().toLowerCase()}|||${iss(c)}|||${vol(c)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const wiki = wikiOf(c), e = entryOf(c), locked = !!(e && src.ovr[e]);
      let known: Known | undefined;
      if (locked) known = { url: src.ovr[e], from: "override" };
      else {
        const s = linkFor(src.links, c.Title, c.Issue, c.Volume);
        if (s) known = { url: s.replace(/^link:/, ""), from: "saved" };
        else {
          const urls = Object.values(c).join(" ").match(/https?:\/\/(?:marvel|dc)\.fandom\.com\/wiki\/[^\s`"',]+/g) || [];
          // Dec 17: only a link for THIS title counts - an Arc_Source link names the arc's book (Original Sin #3 on
          // "Original Sin: Hulk vs. Iron Man #3"), and accepting it would retitle the book.
          const hit = urls.find(u => new RegExp(`_${iss(c).replace(/\./g, "\\.")}(?:\\?|$)`).test(u) && sameSeries(u, String(c.Title)));
          if (hit) known = { url: hit, from: "data" };
        }
      }
      const guess = wiki && /^[\d.]+$/.test(iss(c)) ? `${(wiki === "marvel" ? String(c.Title).replace(/^The\s+/i, "") : String(c.Title)).trim()} Vol ${vol(c)} ${iss(c)}` : undefined;
      out.push({ c, id: comicId(c), key, wiki, known, guess, locked });
    }
    return out.sort((a, b) => String(a.c.Title).localeCompare(String(b.c.Title)) || vol(a.c).localeCompare(vol(b.c), undefined, { numeric: true }) ||
      iss(a.c).localeCompare(iss(b.c), undefined, { numeric: true }));
  }, [ready, src]);

  const [start, setStart] = useState<number | null>(() => ssGet<number | null>(SS_START, null));
  useEffect(() => { if (ready && start === null) { setStart(missing.length); ssSet(SS_START, missing.length); } }, [ready, start, missing.length]);

  // live check: the known link (if any) or the guessed page, per wiki, batched
  useEffect(() => {
    if (!ready) return;
    const jobs: Record<Wiki, { b: Book; page: string; file: string }[]> = { marvel: [], dc: [] };
    const init: Record<string, Check> = {};
    for (const b of missing) {
      const k = b.known ? pageOf(b.known.url) : null;
      if (k) { jobs[k.wiki].push({ b, page: k.page, file: k.file }); init[b.key] = { state: "checking" }; }
      else if (!b.known && b.wiki && b.guess) { jobs[b.wiki].push({ b, page: b.guess, file: "" }); init[b.key] = { state: "checking" }; }
      else init[b.key] = { state: "na" };
    }
    setChecks(init);
    (["marvel", "dc"] as Wiki[]).forEach(async wiki => {
      const list = jobs[wiki];
      if (!list.length) return;
      try {
        const pages = await readPages(wiki, [...new Set(list.map(j => j.page))]);
        const files = [...new Set(list.map(j => j.file || pages.get(j.page)?.file || "").filter(Boolean).map(f => f.replace(/_/g, " ")))];
        const imgs = await readImages(wiki, files);
        const res: Record<string, Check> = {};
        for (const { b, page, file } of list) {
          const p = pages.get(page);
          if (!p) { res[b.key] = { state: "nopage", page }; continue; }
          const by = parseInt(String(b.c.Year), 10);
          const f = (file || p.file).replace(/_/g, " "), img = f ? imgs.get(f) : "";
          const base = { page: p.title, year: p.year, file: f, img };
          res[b.key] = by && p.year && Math.abs(p.year - by) > 1 ? { state: "year", ...base } : img ? { state: "ok", ...base } : { state: "nocover", ...base };
        }
        setChecks(o => ({ ...o, ...res }));
      } catch {
        setChecks(o => { const n = { ...o }; for (const { b } of list) n[b.key] = { state: "offline" }; return n; });
      }
    });
  }, [ready, missing]);

  function commit(recs: { b: Book; kind: "fandom" | "image"; value: string }[]) {
    if (!recs.length) return;
    const n = new Map(fixes), at = new Date().toISOString();
    for (const { b, kind, value } of recs)
      n.set(b.id, { id: b.id, title: b.c.Title, issue: String(b.c.Issue ?? ""), box: b.c.Box ?? "", problem: "no-cover", kind, value, at,
        year: String(b.c.Year ?? "").slice(0, 4), vol: String(b.c.Volume ?? ""), entry: entryOf(b.c) || undefined });
    saveFixes(n); setFixes(n);
    const nx = [...new Set([...added, ...recs.map(r => r.b.id)])]; setAdded(nx); ssSet(SS_ADDED, nx);
  }
  // Dec 19 (Robert): "set the book to Box Day" - the book leaves this page and brb_all (brb_box_day.py) adds it to BOX_DAY.md
  function boxDay(b: Book, why: string) {
    const n = new Map(fixes);
    n.set(b.id, { id: b.id, title: b.c.Title, issue: String(b.c.Issue ?? ""), box: b.c.Box ?? "", problem: "box-day", kind: "solution",
      value: `box-day: ${why} (Fast covers)`, at: new Date().toISOString(), year: String(b.c.Year ?? "").slice(0, 4),
      vol: String(b.c.Volume ?? ""), entry: entryOf(b.c) || undefined });
    saveFixes(n); setFixes(n);
  }
  const acceptFound = (b: Book) => { const ch = checks[b.key]; if (ch?.page && ch.state === "ok") commit([{ b, kind: "fandom", value: pageUrl(b.wiki as Wiki || "marvel", ch.page, ch.file) }]); };

  async function savePaste(b: Book) {
    const raw = (paste[b.key] || "").trim();
    let rec: { b: Book; kind: "fandom" | "image"; value: string } | null = null;
    const f = pageOf(raw);
    const other = raw.match(OTHER_WIKI_RE);
    if (f && f.page) rec = { b, kind: "fandom", value: raw };
    else if (b.locked) { setMsg(o => ({ ...o, [b.key]: "A Fandom link owns this book - paste the RIGHT Marvel / DC Fandom link (newest wins)" })); return; }
    else if (other) {
      // Dec 19 (Robert): any other Fandom wiki (Gargoyles, Memory Alpha, Transformers, TARDIS ...). The Mac's Fandom steps
      // only read the Marvel / DC wikis, so the page's main image (or the ?file= one) is looked up here and saved as an
      // image link - it lands like a pasted image.
      setMsg(o => ({ ...o, [b.key]: "Looking up the page's image…" }));
      const img = await otherWikiImage(other[1], decodeURIComponent(other[2]), new URLSearchParams(other[3] || "").get("file") || "");
      if (!img) { setMsg(o => ({ ...o, [b.key]: "That page has no image Fandom will give out - open it, right-click the cover → Copy image address, paste that" })); return; }
      rec = { b, kind: "image", value: img };
      setPv(o => ({ ...o, [b.key]: img }));
    }
    else if (IMG_RE.test(raw) && !/\/wiki\//i.test(raw)) rec = { b, kind: "image", value: raw };   // a wiki PAGE is never an image
    if (!rec) { setMsg(o => ({ ...o, [b.key]: "Paste a Fandom link (any wiki) or a direct image link (right-click the cover → Copy image address)" })); return; }
    commit([rec]); setMsg(o => ({ ...o, [b.key]: other ? "✓ Saved this page's image as the cover" : "" }));
    // speed: jump to the next paste box
    const boxes = [...(root.current?.querySelectorAll<HTMLInputElement>("input[data-fc]") || [])];
    const i = boxes.findIndex(x => x.dataset.fc === b.key);
    setTimeout(() => boxes[i + 1]?.focus(), 0);
  }

  const qs = q.trim().toLowerCase();
  // Dec 20: a Box Day tick from ANY browser / earlier export (resolved_flags.json, rebuilt each run) keeps the book off
  const boxed = (b: Book) => [...(resolved[b.id] || []), ...(resolved[`#${entryOf(b.c)}`] || [])].includes("no-cover");
  const open = missing.filter(b => !fixes.has(b.id) && !boxed(b) && (!qs || String(b.c.Title).toLowerCase().includes(qs)));
  const sec = {
    known: open.filter(b => b.known),
    found: open.filter(b => !b.known && checks[b.key]?.state === "ok"),
    nf: open.filter(b => !b.known && b.wiki && checks[b.key]?.state !== "ok"),
    other: open.filter(b => !b.known && !b.wiki),
  };
  const checking = Object.values(checks).filter(c => c.state === "checking").length;
  const startN = start ?? missing.length;
  const label = (b: Book) => `${b.c.Title} #${iss(b.c)}`;
  const meta = (b: Book) => `Vol ${vol(b.c)} · ${b.c.Year || "year?"} · ${b.c.Publisher || "?"} · Box ${b.c.Box || "?"}`;

  const why = (ch?: Check) => !ch ? "" : ch.state === "checking" ? "Checking Fandom…" : ch.state === "ok" ? `✓ Page found · ${ch.year || "?"} · has a cover`
    : ch.state === "nopage" ? "✗ No Fandom page by that name" : ch.state === "year" ? `✗ Page is ${ch.year} - not this book's year`
    : ch.state === "nocover" ? "✗ Page exists but has no cover image" : ch.state === "offline" ? "Couldn't reach Fandom" : "Not a Marvel / DC wiki link - not checked";

  const pasteRow = (b: Book, why = "no cover found - check the book") => (<>
    <div className="fc-paste">
      <input data-fc={b.key} value={paste[b.key] || ""} aria-label={`Cover link for ${label(b)}`}
        placeholder={b.locked ? "Paste the right Fandom link" : "Paste a Fandom link (any wiki) or image link, Enter"}
        onChange={e => setPaste(o => ({ ...o, [b.key]: e.target.value }))}
        onKeyDown={e => { if (e.key === "Enter") savePaste(b); }} />
      <button onClick={() => savePaste(b)} disabled={!(paste[b.key] || "").trim()}>Save</button>
    </div>
    <label className="fc-bd" title="Can't settle it online - add it to the Box Day list (BOX_DAY.md) and take it off this page">
      <input type="checkbox" onChange={e => { if (e.target.checked) boxDay(b, why); }} /> 📦 Box Day - check it with the book in hand</label>
  </>);
  const searches = (b: Book) => {
    const g = fandomGuesses(String(b.c.Title), iss(b.c), String(b.c.Year || ""), String(b.c.Publisher || "")).slice(0, 2);
    const gi = `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(`${b.c.Title} ${iss(b.c)} ${b.c.Year || ""} ${b.c.Publisher || ""} comic cover`)}`;
    return <div className="fc-links">{g.map(x => <a key={x.url} href={x.url} target="_blank" rel="noopener noreferrer">{x.label}</a>)}
      <a href={gi} target="_blank" rel="noopener noreferrer">Google Images ↗</a></div>;
  };

  return (
    <div className="fc" ref={root}>
      <style>{CSS}</style>
      <h1>⚡ Fast covers</h1>
      <p className="fc-sub">Every book with no cover. Links you already gave come first (checked live), then Marvel / DC covers found on Fandom -
        one click each - then a paste box for the rest. Enter saves and jumps to the next book. Export, then run brb_all on the Mac.</p>
      <div className="fc-stats">
        <div><b>{startN.toLocaleString()}</b><span>missing covers when you started</span></div>
        <div className="add"><b>+{added.length.toLocaleString()}</b><span>covers queued this session</span></div>
        <div className="end"><b>{Math.max(0, startN - added.length).toLocaleString()}</b><span>expected after export + a successful run</span></div>
        <button className="fc-exp" onClick={() => exportFixes(fixes)} disabled={!fixes.size}>{exportLabel(macOn, fixes.size)}</button>
      </div>
      <input className="fc-q" placeholder="Filter titles…" value={q} onChange={e => setQ(e.target.value)} aria-label="Filter titles" />
      {!ready && <p className="fc-sub">Loading…</p>}
      {checking > 0 && <p className="fc-sub">Checking {checking} books on Fandom…</p>}

      {sec.known.length > 0 && <section>
        <h2>🔁 Already linked - still no cover <span>{sec.known.length}</span></h2>
        <p className="fc-sub">You (or the data) already gave these a Fandom link. Don't search again: the verdict says why it gave no cover.
          ✓ = the link is good, accept its cover; ✗ = paste the right link.</p>
        <div className="fc-list">{sec.known.slice(0, show.known).map(b => { const ch = checks[b.key]; return (
          <div key={b.key} className="fc-row">
            {ch?.img ? <img src={ch.img} alt="" loading="lazy" /> : <div className="fc-ph">?</div>}
            <div className="fc-main">
              <b>{label(b)}</b> <span className="fc-meta">{meta(b)}</span>
              <div className="fc-known"><span className={`fc-tag ${b.known!.from}`}>{b.known!.from === "override" ? "Owns this book" : b.known!.from === "saved" ? "Your saved link" : "Link in the data"}</span>
                <a href={b.known!.url} target="_blank" rel="noopener noreferrer">{decodeURIComponent(b.known!.url.replace(/^https?:\/\/[^/]+\/wiki\//, "")).replace(/_/g, " ")}</a></div>
              <div className={`fc-why ${ch?.state}`}>{why(ch)}</div>
              {ch?.state === "ok" ? <button className="fc-ok" onClick={() => acceptFound(b)}>✓ Use this cover</button> : pasteRow(b, `its Fandom link gives no cover (${why(ch).replace(/^✗ /, "")}) - check title / volume / issue on the book`)}
              {msg[b.key] && <div className="fc-msg">{pv[b.key] && <img className="fc-pvimg" src={pv[b.key]} alt="" />}{msg[b.key]}</div>}
            </div>
          </div>); })}</div>
        {sec.known.length > show.known && <button className="fc-more" onClick={() => setShow(s => ({ ...s, known: s.known + 60 }))}>Show more · {sec.known.length - show.known} to go</button>}
      </section>}

      {sec.found.length > 0 && <section>
        <h2>✅ Found on Fandom <span>{sec.found.length}</span></h2>
        <p className="fc-sub">The page exists, its year fits the book and it has a cover. Tap a cover to accept it, or accept them all.</p>
        <button className="fc-all" onClick={() => commit(sec.found.map(b => ({ b, kind: "fandom" as const, value: pageUrl(b.wiki as Wiki, checks[b.key].page!, checks[b.key].file) })))}>
          ✓ Accept all {sec.found.length}</button>
        <div className="fc-grid">{sec.found.slice(0, show.found).map(b => { const ch = checks[b.key]; return (
          <button key={b.key} className="fc-card" onClick={() => acceptFound(b)} title={`Use ${ch.page}`}>
            <img src={ch.img} alt="" loading="lazy" />
            <b>{label(b)}</b><span>{meta(b)}</span><span className="fc-pg">{ch.page} · {ch.year || "?"}</span>
          </button>); })}</div>
        {sec.found.length > show.found && <button className="fc-more" onClick={() => setShow(s => ({ ...s, found: s.found + 60 }))}>Show more · {sec.found.length - show.found} to go</button>}
      </section>}

      {sec.nf.length > 0 && <section>
        <h2>🔎 Marvel / DC - no match on Fandom <span>{sec.nf.length}</span></h2>
        <p className="fc-sub">The guessed page ("Title Vol N Issue") wasn't right. Find the page and paste it - a link with ?file= sets that exact variant.</p>
        <div className="fc-list">{sec.nf.slice(0, show.nf).map(b => { const ch = checks[b.key]; return (
          <div key={b.key} className="fc-row">
            {ch?.img ? <img src={ch.img} alt="" loading="lazy" /> : <div className="fc-ph">?</div>}
            <div className="fc-main">
              <b>{label(b)}</b> <span className="fc-meta">{meta(b)}</span>
              <div className={`fc-why ${ch?.state}`}>{b.guess ? `${b.guess}: ` : ""}{why(ch)}</div>
              {pasteRow(b, "no Fandom page matches - read the title, volume and issue off the indicia")}{searches(b)}
              {msg[b.key] && <div className="fc-msg">{pv[b.key] && <img className="fc-pvimg" src={pv[b.key]} alt="" />}{msg[b.key]}</div>}
            </div>
          </div>); })}</div>
        {sec.nf.length > show.nf && <button className="fc-more" onClick={() => setShow(s => ({ ...s, nf: s.nf + 40 }))}>Show more · {sec.nf.length - show.nf} to go</button>}
      </section>}

      {sec.other.length > 0 && <section>
        <h2>📚 Other publishers <span>{sec.other.length}</span></h2>
        <p className="fc-sub">Not on the Marvel / DC wikis. Find the cover (Google Images, Comic Vine, League of Comic Geeks), right-click it →
          Copy image address, paste, Enter.</p>
        <div className="fc-list">{sec.other.slice(0, show.other).map(b => (
          <div key={b.key} className="fc-row">
            <div className="fc-ph">?</div>
            <div className="fc-main">
              <b>{label(b)}</b> <span className="fc-meta">{meta(b)}</span>
              {pasteRow(b, "no cover found online (not a Marvel / DC book) - check the book")}{searches(b)}
              {msg[b.key] && <div className="fc-msg">{pv[b.key] && <img className="fc-pvimg" src={pv[b.key]} alt="" />}{msg[b.key]}</div>}
            </div>
          </div>))}</div>
        {sec.other.length > show.other && <button className="fc-more" onClick={() => setShow(s => ({ ...s, other: s.other + 40 }))}>Show more · {sec.other.length - show.other} to go</button>}
      </section>}

      {(() => {
        // Dec 19: every answer saved here and not applied yet, with ✕ to take one back (e.g. a link to the wrong book) -
        // Export only ever sends what is still on this list.
        const saved = missing.filter(b => fixes.has(b.id) && ["no-cover", "box-day"].includes(String(fixes.get(b.id)!.problem)));
        if (!saved.length) return null;
        const drop = (id: string) => { const n = new Map(fixes); n.delete(id); saveFixes(n); setFixes(n);
          const nx = added.filter(x => x !== id); setAdded(nx); ssSet(SS_ADDED, nx); };
        return <details className="fc-saved">
          <summary>🧾 Saved, not applied yet ({saved.length}) - ✕ takes one back</summary>
          <div className="fc-list">{saved.map(b => { const f = fixes.get(b.id)!; return (
            <div key={b.key} className="fc-srow">
              <span className="fc-t"><b>{label(b)}</b> <span className="fc-meta">{meta(b)}</span>
                <span className="fc-sv">{f.problem === "box-day" ? "📦 Box Day" : f.kind === "image" ? "🖼 image" : "🔗 Fandom"}: {String(f.value).replace(/^box-day: /, "").slice(0, 120)}</span></span>
              <button onClick={() => drop(b.id)} aria-label={`Take back ${label(b)}`}>✕</button>
            </div>); })}</div>
        </details>;
      })()}

      {ready && !open.length && <p className="fc-sub">Every missing cover is queued or done. 🎉 Export, then run brb_all.</p>}
    </div>
  );
}

const CSS = `
.fc{max-width:1100px;margin:0 auto;padding:20px 16px 80px}
.fc h1{margin:0 0 4px;font-size:1.6rem}
.fc h2{font-size:1.1rem;margin:22px 0 4px;display:flex;gap:8px;align-items:center}
.fc h2 span{font-size:.75rem;background:var(--surface2,#f2f2f7);border-radius:999px;padding:2px 9px}
.fc-sub{color:var(--muted,#6e6e73);font-size:.86rem;max-width:72ch;margin:0 0 12px}
.fc-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,170px),1fr));gap:10px;margin:0 0 14px}
.fc-stats>div{background:var(--surface,#fff);border:1px solid var(--border,#e5e5ea);border-radius:12px;padding:10px 14px;display:flex;flex-direction:column}
.fc-stats b{font-size:1.5rem;font-variant-numeric:tabular-nums}
.fc-stats span{font-size:.74rem;color:var(--muted,#6e6e73)}
.fc-stats .add b{color:#16a34a}.fc-stats .end b{color:#2563eb}
.fc-exp{border:0;border-radius:12px;background:#1d1d1f;color:#fff;font-weight:700;font-size:.95rem;cursor:pointer;padding:10px 14px}
.fc-exp:disabled{opacity:.4;cursor:default}
.fc-q{width:100%;box-sizing:border-box;padding:9px 12px;border-radius:10px;border:1px solid var(--border,#d2d2d7);margin:0 0 6px;font-size:.9rem;background:var(--surface,#fff);color:inherit}
.fc-list{display:flex;flex-direction:column;gap:8px}
.fc-row{display:flex;gap:12px;background:var(--surface,#fff);border:1px solid var(--border,#e5e5ea);border-radius:12px;padding:10px;min-width:0}
.fc-row>img,.fc-ph{flex:none;width:60px;height:90px;border-radius:6px;object-fit:contain;background:var(--surface2,#f2f2f7)}
.fc-ph{display:flex;align-items:center;justify-content:center;color:var(--muted,#6e6e73);font-weight:800}
.fc-main{min-width:0;flex:1;overflow-wrap:anywhere}
.fc-meta{font-size:.78rem;color:var(--muted,#6e6e73)}
.fc-known{display:flex;flex-wrap:wrap;gap:6px;align-items:center;font-size:.8rem;margin-top:4px;min-width:0}
.fc-known a{overflow-wrap:anywhere;min-width:0}
.fc-tag{font-size:.66rem;font-weight:800;border-radius:999px;padding:2px 8px;background:#e0e7ff;color:#3730a3;white-space:nowrap}
.fc-tag.override{background:#fef3c7;color:#92400e}.fc-tag.data{background:#f3e8ff;color:#6b21a8}
.fc-why{font-size:.78rem;margin-top:4px;color:#b91c1c}.fc-why.ok{color:#15803d}.fc-why.checking,.fc-why.na,.fc-why.offline{color:var(--muted,#6e6e73)}
.fc-paste{display:flex;gap:6px;margin-top:6px;min-width:0}
.fc-paste input{flex:1 1 auto;min-width:0;padding:8px 10px;border-radius:8px;border:1px solid var(--border,#d2d2d7);font-size:.85rem;background:var(--surface,#fff);color:inherit}
.fc-paste button,.fc-ok,.fc-all{border:0;border-radius:8px;background:#16a34a;color:#fff;font-weight:700;padding:8px 14px;cursor:pointer}
.fc-paste button:disabled{opacity:.4;cursor:default}
.fc-ok{margin-top:6px}.fc-all{margin:0 0 10px}
.fc-links{display:flex;flex-wrap:wrap;gap:4px 12px;font-size:.76rem;margin-top:5px}
.fc-msg{font-size:.78rem;color:#b45309;margin-top:4px;display:flex;gap:8px;align-items:center}
.fc-pvimg{width:40px;height:60px;object-fit:contain;border-radius:4px;flex:none}
.fc-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,130px),1fr));gap:10px}
.fc-card{display:flex;flex-direction:column;gap:3px;text-align:left;background:var(--surface,#fff);border:2px solid var(--border,#e5e5ea);border-radius:12px;padding:8px;cursor:pointer;color:inherit;min-width:0;overflow-wrap:anywhere;font:inherit}
.fc-card:hover{border-color:#16a34a}
.fc-card img{width:100%;aspect-ratio:2/3;object-fit:contain;border-radius:6px;background:var(--surface2,#f2f2f7)}
.fc-card b{font-size:.82rem}.fc-card span{font-size:.7rem;color:var(--muted,#6e6e73)}.fc-card .fc-pg{color:#15803d}
.fc-bd{display:flex;align-items:center;gap:6px;font-size:.76rem;color:var(--muted,#6e6e73);margin-top:6px;cursor:pointer}
.fc-saved{margin-top:22px;background:var(--surface,#fff);border:1px solid var(--border,#e5e5ea);border-radius:12px;padding:10px 12px}
.fc-saved summary{cursor:pointer;font-weight:700}
.fc-srow{display:flex;gap:10px;align-items:center;justify-content:space-between;padding:6px 0;border-top:1px solid var(--border,#e5e5ea);min-width:0}
.fc-srow .fc-t{display:flex;flex-direction:column;min-width:0;overflow-wrap:anywhere}
.fc-sv{font-size:.74rem;color:var(--muted,#6e6e73)}
.fc-srow button{flex:none;border:1px solid var(--border,#d2d2d7);background:transparent;color:inherit;border-radius:8px;padding:4px 10px;cursor:pointer}
.fc-more{margin-top:10px;width:100%;padding:10px;border-radius:10px;border:1px solid var(--border,#d2d2d7);background:transparent;color:inherit;cursor:pointer;font-weight:600}
`;
