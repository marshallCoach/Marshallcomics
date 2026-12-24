import { useMacLink, exportLabel } from "@/components/MacLink";
import { loadOverrides, isOverridden } from "@/lib/overrides";
// Fix mode (Dec 10): Data Fix, one book at a time, with the answer already filled in where we have one.
// Y = accept the guess · N = the "nothing to find" answer · S / → = skip · ← = back · U = undo.
// It writes the SAME records Data Fix writes (lib/fixStore), so Data Fix -> Export carries them to the Mac.
import { useCallback, useEffect, useRef, useState } from "react";
import { DATA, type Comic } from "@/data/data";
import { CoverImage, coversReady, coverUrlSync } from "@/components/CoverImage";
import BoxDayTick from "@/components/BoxDayTick";
import { comicId, needsDataFix, missingData, PROBLEM_MAP, type ProblemId } from "@/lib/problems";
import { loadFixes, saveFixes, exportFixes, type FixRecord } from "@/lib/fixStore";
import { fandomGuess } from "@/lib/focusQueue";
import { navTo } from "@/lib/nav";
import { previewFandom, previewClashes, type FandomPreview } from "@/lib/fandomPreview";
import ComicDrawer, { type DrawerComic } from "@/components/ComicDrawer";

const BASE = import.meta.env.BASE_URL?.replace(/\/$/, "") ?? "";
type Held = { key: string; title: string; vol: string; fandom: string; wiki: string; fit: number };
type Hint = { hint: "better" | "stale"; fandom?: string; why: string };
type Unverified = { s: "hold" | "volume" | "title"; page?: string; wiki?: string; why: string };
type Item =
  | { kind: "series"; id: string; h: Held; guess: string; why: string }
  | { kind: "book"; id: string; c: Comic; problem: ProblemId; guess: string | null; why: string; search: string };

const wikiOf = (p?: string) => {
  const s = String(p || "").toLowerCase();
  return s.includes("marvel") ? "Marvel" : (s === "dc" || s.startsWith("dc ") || s.includes("dc comics")) ? "DC" : null;
};
const fandomUrl = (wiki: string, page: string) =>
  `https://${wiki === "DC" ? "dc" : "marvel"}.fandom.com/wiki/${encodeURIComponent(page.replace(/ /g, "_")).replace(/%2F/g, "/").replace(/%3A/g, ":").replace(/%27/g, "'")}`;
const iss = (c: Comic) => String(c.Issue ?? "").replace(/^#/, "").trim();
const normTitleKey = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();   // same as Data Fix
const vol = (c: Comic) => String(c.Volume || "1").trim() || "1";
const yr4 = (c: Comic) => String(c.Year || "").slice(0, 4);
// Dec 11 (Robert): series cards show the run's years and open its first book
const runBooks = (title: string, v: string) => DATA.comics.filter(c => c.Title === title && vol(c) === v)
  .sort((a, b) => (parseFloat(String(a.Issue).replace(/[^\d.]/g, "")) || 0) - (parseFloat(String(b.Issue).replace(/[^\d.]/g, "")) || 0));
const yearSpan = (bs: Comic[]) => { const ys = bs.map(yr4).filter(Boolean).sort(); return !ys.length ? "year ?" : ys[0] === ys[ys.length - 1] ? ys[0] : `${ys[0]}–${ys[ys.length - 1]}`; };

type Filter = "ready" | "link" | "series" | "all";
const FILTERS: [Filter, string][] = [["ready", "⚡ One-key"], ["series", "🧭 Series"], ["link", "🔗 Needs a link"], ["all", "All"]];

export default function FixMode() {
  const [fixes, setFixes] = useState<Map<string, FixRecord>>(() => loadFixes());
  const macOn = useMacLink();
  const [detail, setDetail] = useState<Comic | null>(null);   // Dec 11: detail pop-out
  const [ready, setReady] = useState(false);
  const [ovr, setOvr] = useState<Record<string, string>>({});
  const [held, setHeld] = useState<Held[]>([]);
  const [hints, setHints] = useState<Record<string, Hint>>({});
  const [unv, setUnv] = useState<Record<string, Unverified> | null>(null);
  const [ver, setVer] = useState<Record<string, string[]>>({});
  // Dec 12: books whose sheet title isn't Fandom's name, checked on Fandom (one page, year fits, creators match)
  const [sug, setSug] = useState<Record<string, { page: string; wiki: string; why: string }>>({});
  const [smap, setSmap] = useState<Record<string, { fandom?: string; wiki?: string }>>({});
  const [resolved, setResolved] = useState<Record<string, string[]>>({});
  const [filter, setFilter] = useState<Filter>(() => (sessionStorage.getItem("brbFixModeFilter") as Filter) || "ready");
  const [idx, setIdx] = useState(0);
  const [draft, setDraft] = useState("");
  const [undo, setUndo] = useState<string[]>([]);
  const [done, setDone] = useState(0);
  // the queue is built ONCE per filter (snapshot), so a decision doesn't reshuffle the books under you
  const [queue, setQueue] = useState<Item[] | null>(null);
  const booksRef = useRef<Extract<Item, { kind: "book" }>[]>([]);   // every open book, whatever the filter
  const [spread, setSpread] = useState("");

  useEffect(() => {
    const j = (f: string, d: unknown) => fetch(`${BASE}/${f}`).then(r => (r.ok ? r.json() : d)).catch(() => d);
    Promise.all([coversReady(), j("series_held.json", []), j("series_held_hints.json", {}), j("fixmode_hints.json", {}),
                 j("series_map.json", {}), j("resolved_flags.json", {}), loadOverrides()])
      .then(([, h, hi, fm, sm, rf, ov]) => {
        setOvr((ov || {}) as Record<string, string>);
        setHeld(h as Held[]); setHints(hi as Record<string, Hint>);
        setUnv(((fm as { unverified?: Record<string, Unverified> }).unverified) || {});
        setVer(((fm as { verified?: Record<string, string[]> }).verified) || {});
        setSug(((fm as { suggested?: Record<string, { page: string; wiki: string; why: string }> }).suggested) || {});
        setSmap(sm as typeof smap); setResolved((rf || {}) as Record<string, string[]>); setReady(true);
      });
  }, []);

  const build = useCallback((): Item[] => {
    if (!ready || !unv) return [];
    const fx = loadFixes();
    // Dec 13: a series already decided in series_map (confirmed / not on Fandom) is never asked again
    const decided = (k: string) => { const m = (smap as Record<string, { confirmed?: boolean; skip?: boolean }>)[k]; return !!(m && (m.confirmed || m.skip)); };
    const series: Item[] = held.filter(h => hints[h.key]?.hint !== "stale" && !fx.has(`${h.key}|||series`) && !decided(h.key)).map(h => {
      const better = hints[h.key]?.hint === "better" && hints[h.key].fandom;
      return { kind: "series" as const, id: `${h.key}|||series`, h, guess: (better || h.fandom) as string,
               why: better ? `✓ ${hints[h.key].why}` : `Proposed earlier · your title fits ${Math.round(h.fit * 100)}% of the Fandom name` };
    });
    const books: Item[] = [];
    for (const c of DATA.comics as Comic[]) {
      const id = comicId(c);
      if (fx.has(id) || isOverridden(ovr, c)) continue;   // Dec 13: a Fandom link owns it
      const problem: ProblemId | null = coverUrlSync(c) === null ? "no-cover" : needsDataFix(c) ? "cover-no-data" : null;
      if (!problem || (resolved[id] || []).includes(problem) || (resolved[`#${String((c as { Entry?: string }).Entry ?? "").trim()}`] || []).includes(problem)) continue;
      const w = wikiOf(c.Publisher);
      const key = `${(c.Title || "").trim()}|||${iss(c)}|||${vol(c)}`;
      let guess: string | null = null, why = "";
      if (w && (ver[`${(c.Title || "").trim()}|||${vol(c)}`] || []).includes(iss(c))) {
        const sm = smap[`${(c.Title || "").trim()}|||${vol(c)}`];
        guess = fandomUrl(w, `${sm?.fandom || `${(c.Title || "").trim()} Vol ${vol(c)}`} ${iss(c)}`);
        why = "✓ Checked on Fandom: this volume's issue page exists and its year fits yours";
      } else if (sug[key]) {
        guess = fandomUrl(sug[key].wiki as "Marvel" | "DC", sug[key].page);
        why = sug[key].why;
      } else if (unv[key]) {
        const u = unv[key];
        why = u.page ? `Fandom suggests ${u.page} - ${u.why}. Check it, then paste.` : `No verified page: ${u.why}`;
      } else why = w ? "No Fandom check for this book yet" : "Not Marvel/DC - search, then paste the page";
      books.push({ kind: "book", id, c, problem, guess, why, search: fandomGuess(c as never) });
    }
    books.sort((a, b) => (b.kind === "book" && b.guess ? 1 : 0) - (a.kind === "book" && a.guess ? 1 : 0)
      || (a.kind === "book" && b.kind === "book" ? (a.c.Title || "").localeCompare(b.c.Title || "") || parseFloat(iss(a.c)) - parseFloat(iss(b.c)) : 0));
    booksRef.current = books as Extract<Item, { kind: "book" }>[];
    const one = (i: Item) => i.kind === "series" || !!i.guess;
    const all = [...series, ...books];
    return filter === "ready" ? all.filter(one) : filter === "series" ? series : filter === "link" ? books.filter(i => !one(i)) : all;
  }, [ready, unv, ver, sug, held, hints, smap, resolved, filter, ovr]);

  useEffect(() => {
    if (!ready || !unv) return;
    const q = build(); setQueue(q);
    const saved = parseInt(sessionStorage.getItem(`brbFixModeIdx_${filter}`) || "0", 10);
    setIdx(Math.min(isNaN(saved) ? 0 : saved, Math.max(0, q.length - 1)));
  }, [ready, unv, filter, build]);
  useEffect(() => { try { sessionStorage.setItem(`brbFixModeIdx_${filter}`, String(idx)); sessionStorage.setItem("brbFixModeFilter", filter); } catch { /* */ } }, [idx, filter]);
  useEffect(() => setDraft(""), [idx, filter]);

  const cur = queue?.[idx];
  const decided = cur ? fixes.has(cur.id) : false;

  const record = useCallback((it: Item, kind: "fandom" | "solution", value: string) => {
    const at = new Date().toISOString();
    const rec: FixRecord = it.kind === "series"
      ? ({ id: it.id, title: it.h.title, issue: it.h.vol, box: "", problem: "series-match", kind: "solution", value, at, vol: it.h.vol, wiki: it.h.wiki } as unknown as FixRecord)
      : { id: it.id, title: it.c.Title, issue: String(it.c.Issue ?? ""), box: it.c.Box ?? "", problem: it.problem, kind, value, at,
          year: String(it.c.Year ?? "").slice(0, 4), vol: String(it.c.Volume ?? "") };
    // ONE Fandom link clears the whole run, exactly like Data Fix (Nov 20 rule): other copies of the same book get the
    // same link; the other open issues of the same title + volume get it with the issue number swapped ("auto": the Mac
    // treats it as a guess - never changes Volume, stays year-checked, a dead page just skips).
    const extra: FixRecord[] = [];
    if (it.kind === "book" && kind === "fandom" && /^https?:\/\//i.test(value)) {
      const tk = normTitleKey(it.c.Title || ""), v = vol(it.c), i0 = iss(it.c);
      const m = value.match(/^(https?:\/\/[^?#]+?_Vol_\d+)_([^?#/]+)$/);
      const swap = !!m && decodeURIComponent(m[2]) === i0;
      // Dec 10 (Robert): a VOLUME link (no issue) covers the whole title + volume - every open book of the run gets
      // the same volume link (the Mac reads each row's own issue), and the one-time title override renames the run
      const volLink = /^https?:\/\/[^?#]+?_Vol_\d+\/?$/.test(value);
      for (const o of DATA.comics as Comic[]) {                         // other copies: same title + issue + volume
        const oid = comicId(o);
        if (oid !== it.id && normTitleKey(o.Title || "") === tk && vol(o) === v && iss(o) === i0)
          extra.push({ id: oid, title: o.Title, issue: String(o.Issue ?? ""), box: o.Box ?? "", problem: it.problem, kind, value, at,
                       year: String(o.Year ?? "").slice(0, 4), vol: String(o.Volume ?? "") });
      }
      if (volLink) for (const b of booksRef.current) {
        if (b.id === it.id || normTitleKey(b.c.Title || "") !== tk || vol(b.c) !== v) continue;
        extra.push({ id: b.id, title: b.c.Title, issue: String(b.c.Issue ?? ""), box: b.c.Box ?? "", problem: "extrapolated", kind,
                     value, at, auto: true, year: String(b.c.Year ?? "").slice(0, 4), vol: String(b.c.Volume ?? "") });
      }
      if (swap) for (const b of booksRef.current) {                     // the rest of the run
        const oi = iss(b.c);
        if (b.id === it.id || !/^[\d.]+$/.test(oi) || oi === i0 || normTitleKey(b.c.Title || "") !== tk || vol(b.c) !== v) continue;
        extra.push({ id: b.id, title: b.c.Title, issue: String(b.c.Issue ?? ""), box: b.c.Box ?? "", problem: "extrapolated", kind,
                     value: `${m![1]}_${encodeURIComponent(oi)}`, at, auto: true, year: String(b.c.Year ?? "").slice(0, 4), vol: String(b.c.Volume ?? "") });
      }
    }
    const added: string[] = [];
    setFixes(prev => {
      const n = new Map(prev); n.set(it.id, rec);
      for (const e of extra) if (!n.has(e.id)) { n.set(e.id, e); added.push(e.id); }   // never overwrite something you chose
      saveFixes(n); return n;
    });
    setUndo(u => [...u.slice(-49), it.id]); setDone(d => d + 1);
    const gone = new Set(extra.map(e => e.id));
    if (gone.size) {
      setSpread(`🔗 ${it.kind === "book" ? `${it.c.Title} Vol ${vol(it.c)}` : ""}: the link also covered ${gone.size} more cop${gone.size === 1 ? "y" : "ies"} / issue${gone.size === 1 ? "" : "s"} — they left the list`);
      setQueue(q => {
        if (!q) return q;
        const nq = q.filter(x => x.id === it.id || !gone.has(x.id));
        const at2 = nq.findIndex(x => x.id === it.id);
        setIdx(Math.min(at2 + 1, nq.length - 1));
        return nq;
      });
    } else {
      setSpread("");
      setIdx(i => Math.min(i + 1, (queue?.length || 1) - 1));
    }
  }, [queue]);
  const accept = useCallback(() => {
    if (!cur) return;
    if (draft.trim()) { record(cur, "fandom", cur.kind === "series" ? `link:${draft.trim()}` : draft.trim()); return; }
    if (cur.kind === "series") record(cur, "solution", `map!:${cur.guess}`);
    else if (cur.guess) record(cur, "fandom", cur.guess);
  }, [cur, draft, record]);
  const nothing = useCallback(() => {
    if (!cur) return;
    if (cur.kind === "series") record(cur, "solution", "skip-series");
    else record(cur, "solution", PROBLEM_MAP[cur.problem]?.solutions?.[0]?.key || "research");
  }, [cur, record]);
  const doUndo = useCallback(() => {
    setUndo(u => {
      const last = u[u.length - 1]; if (!last) return u;
      setFixes(prev => { const n = new Map(prev); n.delete(last); saveFixes(n); return n; });
      const at = queue?.findIndex(i => i.id === last) ?? -1; if (at >= 0) setIdx(at);
      setDone(d => Math.max(0, d - 1)); return u.slice(0, -1);
    });
  }, [queue]);
  const step = useCallback((d: number) => setIdx(i => Math.max(0, Math.min(i + d, (queue?.length || 1) - 1))), [queue]);

  const detailOpen = useRef(false);
  useEffect(() => { detailOpen.current = !!detail; }, [detail]);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.tagName === "INPUT";
      if (typing && e.key !== "Enter" && e.key !== "Escape") return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (detailOpen.current) return;                       // the pop-out has the keyboard while it's open
      const k = e.key.toLowerCase();
      if (k === "y" || e.key === "Enter") { e.preventDefault(); accept(); }
      else if (k === "n") { e.preventDefault(); nothing(); }
      else if (k === "s" || e.key === "ArrowRight") { e.preventDefault(); step(1); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); step(-1); }
      else if (k === "u") { e.preventDefault(); doUndo(); }
      else if (e.key === "Escape") (e.target as HTMLElement)?.blur?.();
    };
    window.addEventListener("keydown", on); return () => window.removeEventListener("keydown", on);
  }, [accept, nothing, step, doUndo]);

  const total = queue?.length || 0;
  const pct = total ? Math.round((100 * (idx + 1)) / total) : 0;
  const canAccept = !!cur && (!!draft.trim() || cur.kind === "series" || !!(cur.kind === "book" && cur.guess));
  const nothingLabel = cur?.kind === "series" ? "Not on Fandom" : cur ? (PROBLEM_MAP[cur.problem]?.solutions?.[0]?.label || "Nothing to find") : "";

  return (
    <div className="fm">
      <style>{FM_CSS}</style>
      <div className="fm-top">
        <div>
          <h2 className="fm-h">⚡ Fix mode</h2>
          <div className="fm-sub">One book at a time, answer pre-filled where Fandom confirmed it. Saves into Data Fix — export there (or here) as usual.</div>
        </div>
        <div className="fm-top-r">
          <button className="fm-ghost" onClick={() => navTo("datafix")}>← Data Fix</button>
          <button className="fm-ghost" onClick={() => exportFixes(fixes)} title="Same file as Data Fix → Export">{exportLabel(macOn, fixes.size)}</button>
        </div>
      </div>
      <div className="fm-chips">
        {FILTERS.map(([f, l]) => <button key={f} className={`fm-chip${filter === f ? " on" : ""}`} onClick={() => setFilter(f)}>{l}</button>)}
        <span className="fm-done">{done ? `✓ ${done} decided this session` : ""}</span>
      </div>
      {spread && <div className="fm-spread">{spread}</div>}
      {!queue ? <div className="fm-card fm-empty">Loading covers and Fandom checks…</div>
        : !cur ? <div className="fm-card fm-empty">🎉 Nothing left in this list. Pick another list, or Export.</div>
        : (
        <>
          <div className="fm-prog"><div className="fm-bar" style={{ width: `${pct}%` }} /><span>{idx + 1} / {total.toLocaleString()}</span></div>
          <div className={`fm-card${decided ? " fm-decided" : ""}`}>
            {cur.kind === "book" ? (
              <div className="fm-row">
                <CoverImage comic={cur.c} width={120} height={180} style={{ borderRadius: 8 }} />
                <div className="fm-body">
                  <div className="fm-title">{cur.c.Title} #{iss(cur.c)} <span className="fm-yr">{yr4(cur.c) || "year ?"}</span> <span className="fm-muted">Vol {vol(cur.c)}</span></div>
                  <div className="fm-meta">{cur.c.Publisher} · Box {cur.c.Box}{cur.c.Writer ? ` · ${cur.c.Writer}` : ""}</div>
                  <div className="fm-prob">{PROBLEM_MAP[cur.problem]?.label}{cur.problem === "cover-no-data" ? ` — missing ${missingData(cur.c).join(", ")}` : ""}</div>
                  <button className="fm-detail" onClick={() => setDetail(cur.c)}>📖 Details</button>
                  <Guess url={cur.guess} why={cur.why} search={cur.search} words={cur.c.Title} />
                  <BoxDayTick key={cur.id} comic={cur.c} problem={cur.problem} page="Fix mode"
                    why={`${PROBLEM_MAP[cur.problem]?.label || cur.problem} - check it with the book in hand`}
                    fixes={fixes} setFixes={setFixes} onDone={() => step(1)} />
                </div>
              </div>
            ) : (
              <div className="fm-body">
                <div className="fm-title">{cur.h.title} <span className="fm-yr">{yearSpan(runBooks(cur.h.title, cur.h.vol))}</span> <span className="fm-muted">Vol {cur.h.vol} · series match</span></div>
                <div className="fm-meta">Point your title at this Fandom series (lookup only — your title stays as it is)</div>
                {runBooks(cur.h.title, cur.h.vol)[0] && <button className="fm-detail" onClick={() => setDetail(runBooks(cur.h.title, cur.h.vol)[0])}>📖 Details (first issue)</button>}
                <Guess url={fandomUrl(cur.h.wiki, cur.guess)} label={cur.guess} why={cur.why} words={cur.h.title} />
              </div>
            )}
            {cur.kind === "book" && (draft.trim() || cur.guess) && <Preview url={(draft.trim() || cur.guess) as string} c={cur.c} />}
            {decided && <div className="fm-was">✓ Decided: {fixes.get(cur.id)?.value} — U to undo</div>}
            <input className="fm-in" value={draft} onChange={e => setDraft(e.target.value)} placeholder="…or paste the right Fandom page (Enter saves it)" />
            <div className="fm-btns">
              <button className="fm-yes" disabled={!canAccept} onClick={accept}><kbd>Y</kbd> {draft.trim() ? "Save this link" : cur.kind === "series" ? "Yes, it's this" : "Use this page"}</button>
              <button className="fm-no" onClick={nothing}><kbd>N</kbd> {nothingLabel}</button>
              <button className="fm-skip" onClick={() => step(1)}><kbd>S</kbd> Skip</button>
            </div>
            <div className="fm-nav">
              <button onClick={() => step(-1)} disabled={idx === 0}>← Prev</button>
              <button onClick={doUndo} disabled={!undo.length}><kbd>U</kbd> Undo</button>
              <button onClick={() => step(1)} disabled={idx >= total - 1}>Next →</button>
            </div>
          </div>
          <div className="fm-keys">Keys: <kbd>Y</kbd>/<kbd>Enter</kbd> accept · <kbd>N</kbd> nothing to find · <kbd>S</kbd>/<kbd>→</kbd> skip · <kbd>←</kbd> back · <kbd>U</kbd> undo</div>
        </>
      )}
      <ComicDrawer comic={detail as unknown as DrawerComic | null} onClose={() => setDetail(null)} />
    </div>
  );
}

// Dec 21 (Robert): the guessed (or pasted) Fandom page, checked IN the page before you save it - its cover, title,
// volume, year and creators beside your copy, with anything that doesn't line up called out. Nothing saves until Y.
function Preview({ url, c }: { url: string; c: Comic }) {
  const [p, setP] = useState<FandomPreview | null>(null);
  useEffect(() => {
    let live = true; setP(null);
    const t = setTimeout(() => { previewFandom(url).then(r => { if (live) setP(r); }); }, 350);
    return () => { live = false; clearTimeout(t); };
  }, [url]);
  if (!p) return <div className="fm-pv fm-pv-wait">Checking the Fandom page…</div>;
  if (!p.ok) return <div className="fm-pv fm-pv-bad">⚠ {p.why}</div>;
  const clash = previewClashes(p, c as never);
  return (
    <div className={`fm-pv${clash.length ? " fm-pv-warn" : " fm-pv-ok"}`}>
      {p.cover ? <img src={p.cover} alt="" className="fm-pv-img" loading="lazy" /> : <div className="fm-pv-img fm-pv-noimg">no cover</div>}
      <div className="fm-pv-body">
        <div className="fm-pv-t">{p.page}</div>
        <div className="fm-pv-m">{[p.year && `${p.month ? `${p.month}/` : ""}${p.year}`, p.release && `on sale ${p.release}`].filter(Boolean).join(" · ") || "no date on the page"}</div>
        {(p.writer || p.artist) && <div className="fm-pv-m">{[p.writer && `✍ ${p.writer}`, p.artist && `🎨 ${p.artist}`, p.coverArtist && `cover ${p.coverArtist}`].filter(Boolean).join(" · ")}</div>}
        {clash.length ? <ul className="fm-pv-cl">{clash.map(x => <li key={x}>⚠ {x}</li>)}</ul>
                      : <div className="fm-pv-good">✓ Issue, year, volume and title line up with your copy</div>}
      </div>
    </div>
  );
}

function Guess({ url, label, why, search, words }: { url: string | null; label?: string; why: string; search?: string; words: string }) {
  // Dec 10 (Robert): always a second link - Google for the title's words + "comic" + "fandom"
  const g = `https://www.google.com/search?q=${encodeURIComponent(`${(words || "").trim()} comic fandom`)}`;
  return (
    <div className={`fm-guess${url ? " ok" : ""}`}>
      <div className="fm-links">
        {url ? <a href={url} target="_blank" rel="noopener noreferrer" className="fm-url">{label || decodeURIComponent(url.split("/wiki/")[1] || url).replace(/_/g, " ")} ↗</a>
             : <a href={search} target="_blank" rel="noopener noreferrer" className="fm-url">Search Fandom ↗</a>}
        <a href={g} target="_blank" rel="noopener noreferrer" className="fm-g">🔎 {(words || "").trim()} comic fandom ↗</a>
      </div>
      <div className="fm-why">{why}</div>
      <div className="fm-tip">Paste an <b>issue</b> link → just this issue · a <b>volume</b> link (…_Vol_N) → the whole run</div>
    </div>
  );
}

const FM_CSS = `
.fm{max-width:760px;margin:0 auto;padding:16px}
.fm-top{display:flex;justify-content:space-between;gap:12px;align-items:flex-start;flex-wrap:wrap}
.fm-h{margin:0;font-size:1.5rem;font-weight:800;letter-spacing:-.01em}
.fm-sub{font-size:.85rem;color:var(--muted,#6e6e73);margin-top:4px;max-width:520px}
.fm-top-r{display:flex;gap:8px;flex-wrap:wrap}
.fm-ghost{border:1px solid var(--border,#ddd);background:transparent;border-radius:999px;padding:6px 12px;font:inherit;font-size:.82rem;cursor:pointer}
.fm-chips{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin:14px 0 10px}
.fm-chip{border:1px solid var(--border,#ddd);background:#fff;border-radius:999px;padding:6px 12px;font:inherit;font-size:.82rem;cursor:pointer}
.fm-chip.on{background:#111;color:#fff;border-color:#111}
.fm-spread{font-size:.82rem;font-weight:700;color:#0e7490;background:#ecfeff;border:1px solid #a5f3fc;border-radius:10px;padding:8px 12px;margin-bottom:10px}
.fm-done{font-size:.8rem;color:#15803d;font-weight:700;margin-left:auto}
.fm-prog{position:relative;height:22px;border-radius:999px;background:#eee;overflow:hidden;margin-bottom:10px}
.fm-bar{height:100%;background:linear-gradient(90deg,#0891b2,#15803d);transition:width .25s}
.fm-prog span{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:.74rem;font-weight:700}
.fm-card{background:#fff;border:1px solid var(--border,#e5e5e5);border-radius:16px;padding:16px;display:flex;flex-direction:column;gap:12px;box-shadow:0 2px 10px rgba(0,0,0,.04)}
.fm-decided{border-color:#15803d}
.fm-empty{text-align:center;color:var(--muted,#6e6e73)}
.fm-row{display:flex;gap:16px;align-items:flex-start}
.fm-body{flex:1;min-width:0;display:flex;flex-direction:column;gap:6px}
.fm-title{font-size:1.15rem;font-weight:800;overflow-wrap:anywhere}
.fm-yr{font-weight:800;font-size:.85rem;background:#111;color:#fff;border-radius:6px;padding:1px 7px;vertical-align:middle;white-space:nowrap}
.fm-detail{border:1px solid var(--border,#ddd);background:transparent;border-radius:999px;padding:4px 11px;font:inherit;font-size:.8rem;cursor:pointer;margin:6px 0 2px;align-self:flex-start}
.fm-muted{font-weight:500;color:var(--muted,#6e6e73);font-size:.9rem}
.fm-meta{font-size:.82rem;color:var(--muted,#6e6e73);overflow-wrap:anywhere}
.fm-prob{font-size:.82rem;font-weight:700;color:#b45309}
.fm-pv{display:flex;gap:12px;align-items:flex-start;border-radius:12px;padding:10px;border:1px solid var(--border,#e5e5e5);background:#fafafa}
.fm-pv-ok{border-color:#86efac;background:#f0fdf4}
.fm-pv-warn{border-color:#fcd34d;background:#fffbeb}
.fm-pv-bad{border-color:#fca5a5;background:#fef2f2;color:#991b1b;font-size:.85rem;font-weight:600}
.fm-pv-wait{font-size:.82rem;color:var(--muted,#6e6e73)}
.fm-pv-img{width:96px;height:144px;object-fit:contain;border-radius:6px;flex-shrink:0;background:#eee}
.fm-pv-noimg{display:flex;align-items:center;justify-content:center;font-size:.72rem;color:#999}
.fm-pv-body{min-width:0;display:flex;flex-direction:column;gap:4px}
.fm-pv-t{font-weight:800;overflow-wrap:anywhere}
.fm-pv-m{font-size:.8rem;color:var(--muted,#6e6e73);overflow-wrap:anywhere}
.fm-pv-cl{margin:4px 0 0;padding-left:0;list-style:none;font-size:.8rem;font-weight:600;color:#92400e}
.fm-pv-good{font-size:.8rem;font-weight:700;color:#15803d}
@media (max-width:480px){.fm-pv-img{width:72px;height:108px}}
.fm-guess{border-radius:10px;padding:10px 12px;background:#f6f6f8;border:1px dashed #ccc}
.fm-guess.ok{background:#ecfdf3;border:1px solid #86efac}
.fm-url{font-weight:700;color:#0066cc;overflow-wrap:anywhere}
.fm-links{display:flex;flex-wrap:wrap;gap:6px 14px;align-items:baseline}
.fm-g{font-size:.82rem;font-weight:600;color:#0e7490;overflow-wrap:anywhere}
.fm-tip{font-size:.72rem;color:var(--muted,#6e6e73);margin-top:4px}
.fm-why{font-size:.78rem;color:var(--muted,#555);margin-top:3px}
.fm-was{font-size:.8rem;color:#15803d;font-weight:700}
.fm-in{width:100%;box-sizing:border-box;border:1px solid var(--border,#ddd);border-radius:10px;padding:10px 12px;font:inherit;font-size:.88rem}
.fm-btns{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.fm-btns button{border:0;border-radius:12px;padding:12px 8px;font:inherit;font-weight:700;font-size:.88rem;cursor:pointer}
.fm-btns button:disabled{opacity:.4;cursor:default}
.fm-yes{background:#15803d;color:#fff}.fm-no{background:#fdecec;color:#b91c1c}.fm-skip{background:#f2f2f4;color:#333}
.fm-nav{display:flex;justify-content:space-between;gap:8px}
.fm-nav button{border:1px solid var(--border,#ddd);background:transparent;border-radius:999px;padding:6px 12px;font:inherit;font-size:.82rem;cursor:pointer}
.fm-nav button:disabled{opacity:.35;cursor:default}
.fm kbd{font:inherit;font-size:.7rem;border:1px solid currentColor;border-radius:4px;padding:0 4px;opacity:.75}
.fm-keys{font-size:.74rem;color:var(--muted,#6e6e73);margin-top:10px;text-align:center}
@media (max-width:560px){
  .fm{padding:12px}
  .fm-row{flex-direction:column;align-items:center}
  .fm-btns{grid-template-columns:minmax(0,1fr)}
  .fm-keys{display:none}
}
`;
