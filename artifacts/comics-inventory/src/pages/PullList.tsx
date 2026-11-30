import { useState, useMemo, useEffect, type ReactNode } from "react";
import { loadConf, saveConf, fetchRows, setStatus, SHEET_STATUSES, type LiveRow, type SheetConf, type SheetStatus } from "@/lib/pullSheet";
import { loadSolicits, loadNextIssues, nextMonth, solKey, wikiUrl, type Solicit } from "@/lib/solicits";
import { pubColors } from "@/utils/coverThumbnails";
import { CoverImage, coverUrlSync, coversReady } from "@/components/CoverImage";
import { useFlags, coverId, setFlagKind } from "@/lib/coverFlags";
import { navTo, openTitle } from "@/lib/nav";
import { StatExplain, type StatFocus } from "./PullListStats";
import { currentRun, runCover, savePullTitles, type CurrentRun } from "@/lib/pullTitles";

// ── Your actual pull list ────────────────────────────────────────────────────
// Rebuilt from Robert's primary Google Sheet (full replace). The sheet is the
// source of truth for WHICH titles are pulled + their grade/status; it has no
// per-issue number, price, or URL, so those are intentionally not shown here —
// nothing is fabricated. Cover art is the LATEST issue of each title that exists
// in the inventory (covers.json), resolved live below.
type SeriesType = "ongoing" | "mini";
type Cadence    = "new" | "existing";

interface Series {
  publisher: string;
  title:     string;
  type:      SeriesType;
  cadence:   Cadence;
  grade:     string;   // A / B / C (priority grade from the sheet), or ""
  status:    string;   // "Lovin' it" / "Good for now" / "On the bubble" / "Not reading / At risk" / ""
  row?:      LiveRow;  // set when the list came live from the sheet
}

// Fallback when the live sheet is not connected (snapshot of the sheet).
const STATIC_SERIES: Series[] = [
  { publisher:"DC",     title:"Absolute Batman",                                              type:"ongoing", cadence:"existing", grade:"",  status:"" },
  { publisher:"DC",     title:"Absolute Catwoman",                                            type:"ongoing", cadence:"existing", grade:"",  status:"" },
  { publisher:"DC",     title:"Absolute Flash",                                               type:"ongoing", cadence:"existing", grade:"A", status:"Good for now" },
  { publisher:"DC",     title:"Absolute Green Arrow",                                         type:"ongoing", cadence:"existing", grade:"",  status:"" },
  { publisher:"DC",     title:"Absolute Green Lantern",                                       type:"ongoing", cadence:"existing", grade:"A", status:"Good for now" },
  { publisher:"DC",     title:"Absolute Wonder Woman",                                        type:"ongoing", cadence:"existing", grade:"",  status:"Not reading / At risk" },
  { publisher:"Marvel", title:"Alex Ross covers",                                             type:"ongoing", cadence:"existing", grade:"",  status:"" },
  { publisher:"Marvel", title:"Alien vs. X-Men",                                              type:"mini",    cadence:"existing", grade:"",  status:"" },
  { publisher:"Marvel", title:"Avengers",                                                     type:"ongoing", cadence:"new",      grade:"",  status:"" },
  { publisher:"DC",     title:"Barbara Gordon: Breakout",                                     type:"ongoing", cadence:"existing", grade:"",  status:"" },
  { publisher:"DC",     title:"Batgirl",                                                      type:"ongoing", cadence:"existing", grade:"A", status:"Lovin' it" },
  { publisher:"DC",     title:"Batman and Robin: Year One – Dynamic Duos",                    type:"mini",    cadence:"existing", grade:"",  status:"" },
  { publisher:"DC",     title:"Batman/Superman: World's Finest",                              type:"ongoing", cadence:"existing", grade:"A", status:"Good for now" },
  { publisher:"DC",     title:"Batwoman",                                                     type:"ongoing", cadence:"existing", grade:"",  status:"" },
  { publisher:"Marvel", title:"Bishop",                                                       type:"mini",    cadence:"existing", grade:"",  status:"" },
  { publisher:"Marvel", title:"Black Panther/Namor: Doomed",                                  type:"mini",    cadence:"existing", grade:"",  status:"" },
  { publisher:"Marvel", title:"Captain America",                                              type:"ongoing", cadence:"existing", grade:"",  status:"" },
  { publisher:"DC",     title:"Dark Knights of Steel II",                                     type:"mini",    cadence:"existing", grade:"",  status:"" },
  { publisher:"Marvel", title:"DNX #1-5 Connecting Variant Covers by Federico Vicentini",     type:"mini",    cadence:"existing", grade:"",  status:"" },
  { publisher:"DC",     title:"Doom Patrol",                                                  type:"ongoing", cadence:"existing", grade:"",  status:"" },
  { publisher:"Marvel", title:"Fantastic Four",                                               type:"ongoing", cadence:"existing", grade:"C", status:"Not reading / At risk" },
  { publisher:"DC",     title:"Fury of Firestorm",                                            type:"ongoing", cadence:"existing", grade:"",  status:"" },
  { publisher:"Image",  title:"G.I. Joe",                                                     type:"ongoing", cadence:"existing", grade:"",  status:"Good for now" },
  { publisher:"Marvel", title:"Inglorious X-Force",                                           type:"mini",    cadence:"existing", grade:"",  status:"" },
  { publisher:"Marvel", title:"Jean Grey",                                                    type:"ongoing", cadence:"new",      grade:"",  status:"" },
  { publisher:"DC",     title:"Justice League Unlimited",                                     type:"ongoing", cadence:"existing", grade:"C", status:"Good for now" },
  { publisher:"DC",     title:"Legion of Super-Heroes",                                       type:"ongoing", cadence:"existing", grade:"",  status:"" },
  { publisher:"Image",  title:"M.A.S.K.",                                                     type:"ongoing", cadence:"existing", grade:"",  status:"" },
  { publisher:"Marvel", title:"Midnight Fantastic Four",                                      type:"ongoing", cadence:"existing", grade:"",  status:"" },
  { publisher:"Marvel", title:"Midnight Spider-Man",                                          type:"ongoing", cadence:"existing", grade:"",  status:"" },
  { publisher:"Marvel", title:"Midnight X-Men",                                               type:"ongoing", cadence:"existing", grade:"",  status:"" },
  { publisher:"Marvel", title:"Miles Morales: Spider-Man",                                    type:"ongoing", cadence:"existing", grade:"B", status:"Good for now" },
  { publisher:"Marvel", title:"Moon Knight: Fist of Khonshu",                                 type:"ongoing", cadence:"existing", grade:"",  status:"" },
  { publisher:"Marvel", title:"Moonstar",                                                     type:"mini",    cadence:"existing", grade:"",  status:"" },
  { publisher:"DC",     title:"New Titans",                                                   type:"ongoing", cadence:"existing", grade:"",  status:"" },
  { publisher:"Other",  title:"Powers 25",                                                    type:"ongoing", cadence:"existing", grade:"",  status:"" },
  { publisher:"DC",     title:"Supergirl: Survive",                                           type:"mini",    cadence:"existing", grade:"",  status:"" },
  { publisher:"DC",     title:"Tales of the Green Lantern Corps: Training Day 1 (Kilowog) Aja cover", type:"mini", cadence:"new",  grade:"",  status:"" },
  { publisher:"Image",  title:"Terminal - Any Finch cover",                                   type:"ongoing", cadence:"existing", grade:"",  status:"" },
  { publisher:"DC",     title:"The Deadman",                                                  type:"ongoing", cadence:"existing", grade:"",  status:"" },
  { publisher:"Image",  title:"Transformers",                                                 type:"ongoing", cadence:"existing", grade:"B", status:"Good for now" },
  { publisher:"DC",     title:"Vixen",                                                        type:"ongoing", cadence:"new",      grade:"",  status:"" },
  { publisher:"Image",  title:"Void Rivals",                                                  type:"ongoing", cadence:"existing", grade:"A", status:"Lovin' it" },
  { publisher:"DC",     title:"X-Men: Incursions",                                            type:"ongoing", cadence:"new",      grade:"",  status:"" },
  { publisher:"DC",     title:"X-Orcists",                                                    type:"ongoing", cadence:"new",      grade:"",  status:"" },
  { publisher:"DC",     title:"Zatanna",                                                      type:"ongoing", cadence:"existing", grade:"",  status:"" },
];

// Marked "Z - Finished" on the sheet — wrapped, shown as an appendix below.
const STATIC_FINISHED: Series[] = [
  { publisher:"DC",     title:"Adventures of Superman: Book of El", type:"mini", cadence:"existing", grade:"", status:"" },
  { publisher:"DC",     title:"Darkseid vs the World",              type:"mini", cadence:"existing", grade:"", status:"" },
  { publisher:"Marvel", title:"Ultimate Impact",                    type:"mini", cadence:"existing", grade:"", status:"" },
];

// ── Current-run cover ────────────────────────────────────────────────────────
// Each card shows the newest cover of the title's CURRENT run (the volume with the
// latest year — see lib/pullTitles), skipping any cover you flagged as wrong.
type CoverComic = { Title: string; Issue: string; Volume: string; Publisher: string; Box?: string; Cover_Artist?: string; Year?: string };

const PUB_ORDER = ["Marvel","DC","Image","Other"];

function normPub(p: string): string {
  const u = p.toUpperCase();
  if (u === "MARVEL") return "Marvel";
  if (u === "DC")     return "DC";
  if (u === "IMAGE")  return "Image";
  return "Other";
}
function pubBadgeStyle(pub: string) {
  const pc = pubColors(pub);
  return { background: pc.bg, color: pc.text, border: `none` };
}

// ── Live sheet → Series ──────────────────────────────────────────────────────
// Column F drives where a title sits: New / Existing (or blank) = active; Z - Finished /
// Z - Dropped = the wrapped appendix. Column E: Mini / One shot = mini, else ongoing.
const isDone = (st: string) => /^z\s*-\s*(finished|dropped)/i.test(st.trim());
function toSeries(r: LiveRow): Series {
  return {
    publisher: (r.publisher || "Other").trim(),
    title:     r.title,
    type:      /mini|one\s*shot/i.test(r.type) ? "mini" : "ongoing",
    cadence:   /^new$/i.test(r.status.trim()) ? "new" : "existing",
    grade:     (r.grade || "").trim().toUpperCase(),
    status:    (r.mood || "").trim(),
    row:       r,
  };
}
const SHORT: Record<SheetStatus, string> = { "New":"New", "Existing":"Existing", "Z - Finished":"Finished", "Z - Dropped":"Dropped" };
const UI_FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";

function SheetStatusSelect({ row, onSet, busy }: { row: LiveRow; onSet: (st: SheetStatus) => void; busy: boolean }) {
  const cur = (SHEET_STATUSES as readonly string[]).includes(row.status.trim()) ? row.status.trim() : "Existing";
  return (
    <select value={cur} disabled={busy} onClick={e => e.stopPropagation()}
      onChange={e => { e.stopPropagation(); onSet(e.target.value as SheetStatus); }}
      title="Sets column F on your Google Sheet"
      style={{ marginTop:6, maxWidth:"100%", padding:"3px 6px", border:"1.5px solid var(--border)", borderRadius:4, fontSize:"0.78rem", fontFamily:UI_FONT, background:"#fff", cursor: busy ? "wait" : "pointer" }}>
      {SHEET_STATUSES.map(st => <option key={st} value={st}>{SHORT[st]}</option>)}
    </select>
  );
}

function NextUp({ sol, month }: { sol: Solicit[] | undefined; month: string }) {
  if (!sol?.length) return null;
  return (
    <div style={{ marginTop:6, display:"flex", gap:6, alignItems:"center", flexWrap:"wrap" }} onClick={e => e.stopPropagation()}>
      {sol[0].thumb && <img src={sol[0].thumb} referrerPolicy="no-referrer" alt="" loading="lazy" style={{ width:30, height:45, objectFit:"cover", borderRadius:2, border:"1px solid var(--border)" }} />}
      <a href={wikiUrl(sol[0])} target="_blank" rel="noreferrer" style={{ fontSize:"0.76rem", fontWeight:700, color:"#5b4fc8", textDecoration:"none" }}>
        {month.split(" ")[0].slice(0,3).toUpperCase()}: {sol.map(x => "#" + x.issue).join(", ")} ↗
      </a>
    </div>
  );
}

// ── Component ────────────────────────────────────────────────────────────────
export default function PullList() {
  const [view,       setView]       = useState<"card"|"list">("card");
  const [query,      setQuery]      = useState("");
  const [filterPub,  setFilterPub]  = useState<string>("All");
  const [filterType, setFilterType] = useState<"all"|"ongoing"|"mini">("all");
  const [filterNew,  setFilterNew]  = useState<"all"|"new"|"existing">("all");
  const [expandedId, setExpandedId] = useState<string|null>(null);
  const [statFocus, setStatFocus] = useState<StatFocus>(null);
  // Sort (Nov 30): by publisher (grouped, A–Z inside) or one A–Z list by title. Remembered per browser.
  const [sortBy, setSortBy] = useState<"publisher" | "title">(() => {
    try { return localStorage.getItem("brbPullSort_v1") === "title" ? "title" : "publisher"; } catch { return "publisher"; }
  });
  useEffect(() => { try { localStorage.setItem("brbPullSort_v1", sortBy); } catch { /* ignore */ } }, [sortBy]);
  const [coversLoaded, setCoversLoaded] = useState(false);

  // Live Google Sheet link (URL + passphrase stay in this browser only).
  const [conf,     setConf]     = useState<SheetConf | null>(loadConf);
  const [rows,     setRows]     = useState<LiveRow[] | null>(null);
  const [liveErr,  setLiveErr]  = useState("");
  const [busyRow,  setBusyRow]  = useState<number | null>(null);
  const [showConn, setShowConn] = useState(false);
  const [connUrl,  setConnUrl]  = useState(conf?.url ?? "");
  const [connTok,  setConnTok]  = useState("");
  const [sol,      setSol]      = useState<Record<string, Solicit[]>>({});
  const nm = nextMonth();
  const solMonth = `${nm.name} ${nm.year}`;

  const refresh = (c: SheetConf | null = conf) => {
    if (!c) return;
    fetchRows(c).then(r => { setRows(r); setLiveErr(""); }).catch(e => setLiveErr(String(e.message || e)));
  };
  useEffect(() => { refresh(); }, [conf]);

  const SERIES   = useMemo(() => rows ? rows.filter(r => !isDone(r.status)).map(toSeries) : STATIC_SERIES, [rows]);
  const FINISHED = useMemo(() => rows ? rows.filter(r =>  isDone(r.status)).map(toSeries) : STATIC_FINISHED, [rows]);

  // Next month's solicitations for the active titles (Marvel + DC wikis).
  useEffect(() => {
    let live = true;
    loadSolicits(SERIES).then(r => { if (live) setSol(r); }).catch(() => {});
    return () => { live = false; };
  }, [SERIES]);
  // Image / Skybound solicits come from brb_image_solicits.py (imagecomics.com) — no wiki feed.
  // DC solicits (dc.com + comixnow) come from brb_dc_solicits.py — the DC wiki lags by two months.
  type PubSol = { month: string; items: { series: string; issue: string; date: string; cover: string; url: string }[] };
  const [imgSol, setImgSol] = useState<PubSol | null>(null);
  useEffect(() => {
    const get = (f: string) => fetch(`${import.meta.env.BASE_URL}${f}`).then(r => r.ok ? r.json() : null).catch(() => null);
    Promise.all([get("image_solicits.json"), get("dc_solicits.json")]).then(([a, b]: (PubSol | null)[]) => {
      const parts = [a, b].filter((x): x is PubSol => !!x);
      if (parts.length) setImgSol({ month: parts[0].month, items: parts.filter(p => p.month === parts[0].month).flatMap(p => p.items) });
    });
  }, []);
  const solFor = (s: Series): Solicit[] | undefined => {
    const wiki = sol[solKey(s.title)];
    if (wiki?.length) return wiki;
    const want = `${nm.year}-${String(["January","February","March","April","May","June","July","August","September","October","November","December"].indexOf(nm.name) + 1).padStart(2, "0")}`;
    if (imgSol?.month !== want) return undefined;
    const hits = imgSol.items.filter(x => x.series === s.title);
    return hits.length ? hits.map(x => ({ series: x.series, issue: x.issue, page: x.url, wiki: "image" as const, thumb: x.cover, month: x.date })) : undefined;
  };
  const solCount = SERIES.filter(s => solFor(s)?.length).length;


  async function changeStatus(s: Series, st: SheetStatus) {
    if (!conf || !s.row) return;
    const row = s.row;
    setBusyRow(row.row);
    setRows(prev => prev && prev.map(r => r.row === row.row ? { ...r, status: st } : r));   // optimistic
    try { await setStatus(conf, row, st); setLiveErr(""); }
    catch (e) { setLiveErr(String((e as Error).message || e)); }
    finally { setBusyRow(null); refresh(); }
  }
  const statusCtl = (s: Series): ReactNode =>
    s.row ? <SheetStatusSelect row={s.row} busy={busyRow === s.row.row} onSet={st => changeStatus(s, st)} /> : null;

  useEffect(() => { coversReady().then(() => setCoversLoaded(true)); }, []);
  useEffect(() => { savePullTitles(SERIES.map(s => s.title)); }, [SERIES]);   // Timeline cross-reference

  // Current run per title + its newest cover that you haven't flagged wrong.
  const flags = useFlags();
  const isWrong = (c: { Title: string; Issue: string | number; Volume?: string | number; Box?: string }) => {
    const box = String(c.Box ?? "");
    // The cover modal flags without a Volume, so check both ids.
    return [coverId({ ...c, Box: box }), coverId({ Title: c.Title, Issue: c.Issue, Box: box })]
      .some(id => flags.get(id)?.kind === "incorrect");
  };
  const runMap = useMemo(() => {
    const m: Record<string, CurrentRun | null> = {};
    for (const s of [...SERIES, ...FINISHED]) m[s.title] = currentRun(s.title);
    return m;
  }, [SERIES, FINISHED]);
  const coverMap = useMemo(() => {
    const m: Record<string, CoverComic | null> = {};
    for (const s of [...SERIES, ...FINISHED]) {
      const c = runCover(runMap[s.title], coversLoaded, isWrong);
      m[s.title] = c ? { Title: c.Title, Issue: String(c.Issue), Volume: String((c as { Volume?: string }).Volume || "1"), Publisher: String(c.Publisher || ""),
        Box: String(c.Box || ""), Cover_Artist: String(c.Cover_Artist || ""), Year: String(c.Year || "") } : null;
    }
    return m;
  }, [coversLoaded, runMap, flags]);
  const coverFor = (s: Series): CoverComic =>
    coverMap[s.title] || { Title: s.title, Issue: "1", Volume: runMap[s.title]?.volume || "1", Publisher: s.publisher };
  function flagCover(s: Series) {
    const c = coverMap[s.title];
    if (c) setFlagKind(c, "incorrect");
  }

  // Every active title gets a "coming" tile (Nov 30). No solicit yet (DC files by cover month,
  // so its wiki lags) -> look up the NEXT issue's own wiki page by name.
  const [nextSol, setNextSol] = useState<Record<string, Solicit>>({});
  const nextNum = (s: Series) => {
    const r = runMap[s.title]; if (!r) return "";
    const whole = r.issues.map(i => i.n).filter(n => n >= 0 && Number.isInteger(n));
    return whole.length ? String(Math.max(...whole) + 1) : "";
  };
  useEffect(() => {
    const items = SERIES.filter(s => !solFor(s)?.length && nextNum(s)).flatMap(s => {
      const pub = normPub(s.publisher);
      if (pub !== "Marvel" && pub !== "DC") return [];
      const r = runMap[s.title]!;
      return [{ key: s.title, title: r.issues[0].comic.Title, vol: r.volume, next: nextNum(s), wiki: (pub === "DC" ? "dc" : "marvel") as "marvel" | "dc" }];
    });
    if (!items.length) return;
    let live = true;
    loadNextIssues(items).then(r => { if (live) setNextSol(r); }).catch(() => {});
    return () => { live = false; };
  }, [SERIES, runMap, sol, imgSol]);
  const coming = SERIES.map(s => {
    const x = solFor(s);
    if (x?.length) return x.map(y => ({ s, x: y as Solicit | null, kind: "sol" as const, next: y.issue }));
    if (nextSol[s.title]) return [{ s, x: nextSol[s.title] as Solicit | null, kind: "next" as const, next: nextSol[s.title].issue }];
    return [{ s, x: null, kind: "none" as const, next: nextNum(s) }];
  }).flat();

  const publishers = ["All", ...PUB_ORDER];

  const matchesFilters = (s: Series) => {
    if (filterPub !== "All" && normPub(s.publisher) !== filterPub) return false;
    if (filterType !== "all" && s.type !== filterType) return false;
    if (filterNew  !== "all" && s.cadence !== filterNew) return false;
    if (query.trim()) {
      const q = query.toLowerCase();
      if (!s.title.toLowerCase().includes(q) && !s.publisher.toLowerCase().includes(q)) return false;
    }
    return true;
  };

  const filtered     = useMemo(() => SERIES.filter(matchesFilters), [SERIES, query, filterPub, filterType, filterNew]);
  const filteredDone = useMemo(() => FINISHED.filter(s => {
    if (filterPub !== "All" && normPub(s.publisher) !== filterPub) return false;
    if (filterType !== "all" && s.type !== filterType) return false;
    if (query.trim()) {
      const q = query.toLowerCase();
      if (!s.title.toLowerCase().includes(q) && !s.publisher.toLowerCase().includes(q)) return false;
    }
    return true;
  }), [FINISHED, query, filterPub, filterType]);

  const ownedCount = SERIES.reduce((n, s) => n + (runMap[s.title]?.issues.length ?? 0), 0);
  const gapCount   = SERIES.reduce((n, s) => n + (runMap[s.title]?.gaps.length ?? 0), 0);
  const noneCount  = SERIES.filter(s => !runMap[s.title]).length;

  function exportTxt() {
    const lines = [
      "BLACKREADBROWN — ACTIVE PULL LIST",
      `${SERIES.length} titles · ${ownedCount} issues owned in current runs`,
      "",
      ...PUB_ORDER.flatMap(pub => {
        const s = SERIES.filter(s => normPub(s.publisher) === pub);
        if (!s.length) return [];
        return [
          `── ${pub.toUpperCase()} ──`,
          ...s.map(s => `  ${s.title}${s.grade ? ` [${s.grade}]` : ""}${s.status ? ` — ${s.status}` : ""}`),
          "",
        ];
      }),
      "── FINISHED / WRAPPED ──",
      ...FINISHED.map(s => `  ${s.title} [${s.publisher}] — completed`),
    ].join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([lines], { type:"text/plain" }));
    a.download = "blackreadbrown_pull_list.txt";
    a.click();
  }

  // A–Z ignoring a leading "The" and punctuation, so "The Deadman" files under D.
  const sortKey = (t: string) => t.toLowerCase().replace(/^the\s+/, "").replace(/[^a-z0-9 ]/g, "");
  const sorted = useMemo(() => [...filtered].sort((a, b) =>
    (sortBy === "publisher" ? PUB_ORDER.indexOf(normPub(a.publisher)) - PUB_ORDER.indexOf(normPub(b.publisher)) : 0)
    || sortKey(a.title).localeCompare(sortKey(b.title))), [filtered, sortBy]);
  const byPub = useMemo(() => {
    const groups: Record<string, Series[]> = {};
    for (const s of sorted) { const p = normPub(s.publisher); groups[p] = [...(groups[p] || []), s]; }
    return groups;
  }, [sorted]);

  const issueProps = (s: Series): SeriesProps => ({
    series: s,
    cover: coverFor(s),
    coverIsReal: !!coverMap[s.title],
    run: runMap[s.title],
    sol: solFor(s),
    solMonth,
    expanded: expandedId === s.title,
    onToggle: () => setExpandedId(id => id === s.title ? null : s.title),
    onFlagCover: () => flagCover(s),
    extra: <>{statusCtl(s)}<NextUp sol={solFor(s)} month={solMonth} /></>,
  });

  return (
    <div style={{ maxWidth: "calc(1100px + var(--wide))", margin: "0 auto", padding: "18px 16px 80px" }}>
      {/* Page header */}
      <div style={{ marginBottom: 20 }}>
        <div style={{ display:"flex", alignItems:"baseline", gap:14, flexWrap:"wrap", marginBottom:12 }}>
          <div style={{ fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize:"1.75rem", letterSpacing:"3px", color:"var(--red)", lineHeight:1 }}>
            PULL LIST
          </div>
          <div style={{ fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", color:"var(--muted2)", fontSize:"0.875rem", marginTop:2 }}>
            {SERIES.length} titles · {SERIES.filter(s=>s.cadence==="new").length} new · {SERIES.filter(s=>s.type==="mini").length} minis · {FINISHED.length} wrapped
          </div>
          <div style={{ display:"flex", gap:6, alignItems:"center", flexWrap:"wrap", fontFamily:UI_FONT, fontSize:"0.78rem" }}>
            <span style={{ color: rows ? "#16a34a" : "var(--muted)", fontWeight:700 }}>{rows ? "● LIVE SHEET" : "○ snapshot"}</span>
            <span style={{ color:"#5b4fc8" }}>{solCount} with {solMonth} solicits</span>
            {rows && <button onClick={() => refresh()} style={{ background:"none", border:"1px solid var(--border)", borderRadius:4, padding:"1px 8px", cursor:"pointer", fontSize:"0.75rem" }}>↻</button>}
            <button onClick={() => setShowConn(v => !v)} style={{ background:"none", border:"1px solid var(--border)", borderRadius:4, padding:"1px 8px", cursor:"pointer", fontSize:"0.75rem" }}>{conf ? "sheet link" : "Connect live sheet"}</button>
          </div>
        </div>

        {liveErr && <div style={{ background:"#fef2f2", border:"1px solid #fca5a5", color:"#b91c1c", borderRadius:6, padding:"6px 10px", marginBottom:10, fontSize:"0.82rem", fontFamily:UI_FONT }}>Sheet: {liveErr}</div>}
        {showConn && (
          <div style={{ background:"var(--surface)", border:"1.5px solid var(--border)", borderRadius:6, padding:10, marginBottom:12, display:"flex", gap:6, flexWrap:"wrap", alignItems:"center", fontFamily:UI_FONT, fontSize:"0.82rem" }}>
            <input placeholder="Apps Script web-app URL (…/exec)" value={connUrl} onChange={e => setConnUrl(e.target.value)}
              style={{ flex:"1 1 220px", minWidth:0, padding:"6px 8px", border:"1.5px solid var(--border)", borderRadius:5 }} />
            <input placeholder="passphrase" type="password" value={connTok} onChange={e => setConnTok(e.target.value)}
              style={{ flex:"1 1 120px", minWidth:0, padding:"6px 8px", border:"1.5px solid var(--border)", borderRadius:5 }} />
            <button onClick={() => { const c = { url: connUrl.trim(), token: connTok }; if (!c.url || !c.token) return; saveConf(c); setConf(c); setShowConn(false); }}
              style={{ background:"var(--red)", color:"#fff", border:"none", borderRadius:5, padding:"6px 12px", cursor:"pointer" }}>Connect</button>
            {conf && <button onClick={() => { saveConf(null); setConf(null); setRows(null); setShowConn(false); }}
              style={{ background:"none", border:"1px solid var(--border)", borderRadius:5, padding:"6px 10px", cursor:"pointer" }}>Disconnect</button>}
            <div style={{ flexBasis:"100%", color:"var(--muted)" }}>Saved in this browser only. Setup: tools/pull_list_apps_script.gs</div>
          </div>
        )}

        {/* Stats bar — each tile says what it counts; tap one for the list + where to fix it */}
        <div style={{ display:"flex", gap:8, flexWrap:"wrap", marginBottom:16 }}>
          {([
            { k: null,     n: SERIES.length, l:"TITLES",  sub:"on your pull list", c:"var(--red)" },
            { k: "owned",  n: ownedCount,    l:"OWNED",   sub:"issues of the current runs in your boxes", c:"#1d6fa4" },
            { k: "gaps",   n: gapCount,      l:"GAPS",    sub:"issues missing inside those runs", c:"#b45309" },
            { k: "none",   n: noneCount,     l:"NOT IN INVENTORY", sub:"pull titles with no copy in the sheet", c:"var(--muted)" },
          ] as { k: StatFocus; n: number; l: string; sub: string; c: string }[]).map(t => {
            const on = t.k !== null && statFocus === t.k;
            return (
              <button key={t.l} onClick={() => t.k && setStatFocus(f => f === t.k ? null : t.k)} disabled={!t.k}
                title={t.k ? "Show the list" : undefined}
                style={{ background: on ? "#fff8e6" : "var(--surface)", border: `1.5px solid ${on ? t.c : "var(--border)"}`, borderRadius:8, padding:"6px 12px", textAlign:"center",
                  minWidth:90, maxWidth:180, cursor: t.k ? "pointer" : "default", font:"inherit", color:"inherit" }}>
                <div style={{ fontFamily:UI_FONT, fontSize:"1.75rem", color:t.c, lineHeight:1 }}>{t.n}</div>
                <div style={{ fontFamily:UI_FONT, fontSize:"0.8rem", letterSpacing:"1.5px", color:"var(--muted)", marginTop:2 }}>{t.l}</div>
                <div style={{ fontFamily:UI_FONT, fontSize:"0.7rem", color:"var(--muted2)", marginTop:2, lineHeight:1.25 }}>{t.sub}{t.k ? <b style={{ color:t.c }}> · {on ? "hide" : "see list"}</b> : null}</div>
              </button>
            );
          })}
          <div style={{ marginLeft:"auto", display:"flex", gap:6, alignItems:"center" }}>
            <button onClick={exportTxt} style={{ background:"var(--surface)", border:"1.5px solid var(--border)", borderRadius:5, padding:"6px 14px", cursor:"pointer", fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize:"0.875rem", letterSpacing:"1.5px", color:"var(--muted2)" }}
              onMouseEnter={e=>{(e.currentTarget as HTMLButtonElement).style.borderColor="var(--red)";(e.currentTarget as HTMLButtonElement).style.color="var(--red)";}}
              onMouseLeave={e=>{(e.currentTarget as HTMLButtonElement).style.borderColor="var(--border)";(e.currentTarget as HTMLButtonElement).style.color="var(--muted2)";}}
            >EXPORT TXT ↓</button>
          </div>
        </div>

        {statFocus && <StatExplain focus={statFocus} series={SERIES} runMap={runMap} onClose={() => setStatFocus(null)} />}

        {/* Filters */}
        <div style={{ display:"flex", gap:6, flexWrap:"wrap", alignItems:"center" }}>
          <input placeholder="Search titles…" value={query} onChange={e=>setQuery(e.target.value)}
            style={{ padding:"7px 12px", border:"1.5px solid var(--border)", borderRadius:5, fontSize:"0.875rem", fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", outline:"none", background:"#fff", minWidth:180 }} />
          <div style={{ display:"flex", gap:4 }}>
            {publishers.map(p => {
              const isActive = filterPub === p;
              const pc = p === "All" ? null : pubColors(p);
              return (
                <button key={p} onClick={()=>setFilterPub(p)} style={{
                  background: isActive ? (pc?.bg ?? "var(--red)") : "var(--surface)",
                  color: isActive ? (pc?.text ?? "#fff") : "var(--muted2)",
                  border: isActive ? `1.5px solid ${pc?.bg ?? "var(--red)"}` : "1.5px solid var(--border)",
                  borderRadius:4, padding:"5px 11px", cursor:"pointer",
                  fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize:"0.875rem", letterSpacing:"1px",
                }}>{p}</button>
              );
            })}
          </div>
          <select value={filterType} onChange={e=>setFilterType(e.target.value as typeof filterType)} style={{ padding:"6px 10px", border:"1.5px solid var(--border)", borderRadius:5, fontSize:"0.875rem", fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", letterSpacing:"1px", background:"#fff", cursor:"pointer" }}>
            <option value="all">ONGOING + MINI</option>
            <option value="ongoing">ONGOING ONLY</option>
            <option value="mini">MINI ONLY</option>
          </select>
          <select value={filterNew} onChange={e=>setFilterNew(e.target.value as typeof filterNew)} style={{ padding:"6px 10px", border:"1.5px solid var(--border)", borderRadius:5, fontSize:"0.875rem", fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", letterSpacing:"1px", background:"#fff", cursor:"pointer" }}>
            <option value="all">NEW + EXISTING</option>
            <option value="new">NEW TITLES</option>
            <option value="existing">EXISTING</option>
          </select>
          <select value={sortBy} onChange={e => setSortBy(e.target.value as typeof sortBy)} title="Sort the titles"
            style={{ padding:"6px 10px", border:"1.5px solid var(--border)", borderRadius:5, fontSize:"0.875rem", fontFamily:UI_FONT, letterSpacing:"1px", background:"#fff", cursor:"pointer" }}>
            <option value="publisher">SORT: PUBLISHER, TITLE</option>
            <option value="title">SORT: TITLE A–Z</option>
          </select>
          <div style={{ display:"flex", gap:4, marginLeft:"auto" }}>
            {(["card","list"] as const).map(v => (
              <button key={v} onClick={()=>setView(v)} style={{
                background: view===v ? "var(--red)" : "var(--surface)",
                color: view===v ? "#fff" : "var(--muted2)",
                border: view===v ? "1.5px solid var(--red)" : "1.5px solid var(--border)",
                borderRadius:5, padding:"6px 12px", cursor:"pointer",
                fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize:"0.875rem", letterSpacing:"1px",
              }}>{v==="card" ? "⊞ CARD" : "≡ LIST"}</button>
            ))}
          </div>
        </div>
      </div>

      {/* ── COMING NEXT MONTH: solicited covers for your active pull titles ── */}
      <ComingNext items={coming} month={solMonth} />

      {/* ── CARD VIEW ── */}
      {view === "card" && sortBy === "title" && (
        <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fill,minmax(186px,1fr))", gap:10 }}>
          {sorted.map(s => <SeriesCard key={s.title} {...issueProps(s)} />)}
        </div>
      )}
      {view === "card" && sortBy === "publisher" && (
        <div>
          {PUB_ORDER.filter(p => byPub[p]?.length).map(pub => (
            <div key={pub} style={{ marginBottom:28 }}>
              <div style={{ display:"flex", alignItems:"center", gap:10, marginBottom:10 }}>
                <div style={{ fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize:"0.875rem", letterSpacing:"3px", color: pubColors(pub).bg }}>
                  {pub.toUpperCase()}
                </div>
                <div style={{ flex:1, height:1, background:"var(--border)" }}/>
                <div style={{ fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize:"0.875rem", letterSpacing:"1.5px", color:"var(--muted)" }}>
                  {byPub[pub].length} TITLE{byPub[pub].length!==1?"S":""}
                </div>
              </div>
              <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fill,minmax(186px,1fr))", gap:10 }}>
                {byPub[pub].map(s => <SeriesCard key={s.title} {...issueProps(s)} />)}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ── LIST VIEW ── */}
      {view === "list" && (
        <div style={{ display:"flex", flexDirection:"column", gap:4 }}>
          {sorted.map(s => <SeriesRow key={s.title} {...issueProps(s)} />)}
        </div>
      )}

      {filtered.length === 0 && (
        <div style={{ padding:"48px 20px", textAlign:"center", fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize:"0.875rem", letterSpacing:"2px", color:"var(--muted)", border:"1.5px dashed var(--border)", borderRadius:8 }}>NO TITLES MATCH THIS FILTER</div>
      )}

      {/* ── FINISHED / WRAPPED APPENDIX ── */}
      {filteredDone.length > 0 && (
        <div style={{ marginTop:44, paddingTop:20, borderTop:"2px solid var(--border)" }}>
          <div style={{ display:"flex", alignItems:"center", gap:10, marginBottom:12 }}>
            <div style={{ fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize:"0.95rem", letterSpacing:"3px", color:"var(--muted)" }}>FINISHED / WRAPPED</div>
            <div style={{ flex:1, height:1, background:"var(--border)" }}/>
            <div style={{ fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize:"0.8rem", letterSpacing:"1.5px", color:"var(--muted)" }}>{filteredDone.length} · wrapped</div>
          </div>
          <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fill,minmax(186px,1fr))", gap:8, opacity:0.85 }}>
            {filteredDone.map(s => <FinishedCard key={s.title} series={s} cover={coverFor(s)} extra={statusCtl(s)} />)}
          </div>
        </div>
      )}
    </div>
  );
}

// ── Coming next month ────────────────────────────────────────────────────────
// Cover strip of every solicited issue for an active pull title (Marvel + DC wikis).
// Image / Skybound / indie titles have no wiki source, so they don't appear here.
type ComingItem = { s: Series; x: Solicit | null; kind: "sol" | "next" | "none"; next: string };
function ComingNext({ items, month }: { items: ComingItem[]; month: string }) {
  const [open, setOpen] = useState(true);
  if (!items.length) return null;
  const rank = { sol: 0, next: 1, none: 2 };
  const sorted = [...items].sort((a, b) => rank[a.kind] - rank[b.kind] || a.s.title.localeCompare(b.s.title) || parseFloat(a.next) - parseFloat(b.next));
  const nSol = items.filter(i => i.kind === "sol").length, nNext = items.filter(i => i.kind === "next").length, nNone = items.filter(i => i.kind === "none").length;
  const mon = month.split(" ")[0];
  return (
    <section style={{ background:"linear-gradient(160deg,#fff 0%,#f6f3ff 100%)", border:"1px solid #e4defc", borderRadius:18, padding:"14px 16px 16px", marginBottom:22, fontFamily:UI_FONT }}>
      <button onClick={() => setOpen(o => !o)} style={{ all:"unset", cursor:"pointer", display:"flex", justifyContent:"space-between", alignItems:"baseline", gap:10, width:"100%", flexWrap:"wrap" }}>
        <span>
          <span style={{ fontSize:"0.72rem", fontWeight:700, letterSpacing:"0.09em", textTransform:"uppercase", color:"#7c6fd6" }}>Coming in {month}</span>
          <span style={{ display:"block", fontSize:"1.25rem", fontWeight:700, letterSpacing:"-0.01em", color:"#1d1d1f" }}>Every active title on your pull</span>
          <span style={{ display:"block", fontSize:"0.78rem", color:"#6e6e73", marginTop:2 }}>
            {nSol} solicited for {mon} · {nNext} next issue found on the wiki (date not posted yet) · {nNone} not solicited yet
          </span>
        </span>
        <span style={{ fontSize:"0.8rem", color:"#86868b" }}>{open ? "Hide ▲" : "Show ▼"}</span>
      </button>
      {open && (
        <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fill,minmax(104px,1fr))", gap:12, marginTop:12 }}>
          {sorted.map(({ s, x, kind, next }) => {
            const href = x ? wikiUrl(x) : `https://www.google.com/search?q=${encodeURIComponent(`${s.title}${next ? " #" + next : ""} ${s.publisher} comic solicitation`)}`;
            const tag = kind === "sol" ? null : kind === "next" ? "Next · date TBC" : "Not solicited yet";
            return (
              <a key={s.title + (x?.page || next)} href={href} target="_blank" rel="noreferrer"
                title={kind === "sol" ? `${x!.page} — open the page` : kind === "next" ? `${x!.page} — the wiki has the page, ${mon} date not confirmed` : "No solicit found yet — search the web"}
                style={{ textDecoration:"none", color:"inherit", minWidth:0, display:"flex", flexDirection:"column", gap:5, opacity: kind === "none" ? 0.75 : 1 }}>
                <span style={{ position:"relative", display:"block" }}>
                  {x?.thumb
                    ? <img src={x.thumb} referrerPolicy="no-referrer" alt={`${s.title} #${x.issue}`} loading="lazy" style={{ width:"100%", aspectRatio:"2/3", objectFit:"cover", borderRadius:10, boxShadow:"0 6px 16px rgba(0,0,0,.18)", background:"#eee", display:"block" }} />
                    : <span style={{ width:"100%", aspectRatio:"2/3", borderRadius:10, background: kind === "none" ? "#ececf0" : pubColors(s.publisher).bg, color: kind === "none" ? "#86868b" : "#fff", display:"flex", alignItems:"center", justifyContent:"center", fontWeight:800, fontSize:"1.3rem", border: kind === "none" ? "1.5px dashed #c7c7cc" : "none" }}>{next ? "#" + next : "?"}</span>}
                  {tag && <span style={{ position:"absolute", left:6, bottom:6, right:6, background:"rgba(29,29,31,.82)", color:"#fff", fontSize:"0.62rem", fontWeight:700, borderRadius:6, padding:"2px 5px", textAlign:"center" }}>{tag}</span>}
                </span>
                <span style={{ fontSize:"0.78rem", fontWeight:700, lineHeight:1.2, overflowWrap:"anywhere" }}>{s.title}{next ? <span style={{ color:"#c8102e" }}> #{next}</span> : null}</span>
              </a>
            );
          })}
        </div>
      )}
    </section>
  );
}

// ── Shared props ─────────────────────────────────────────────────────────────
interface SeriesProps {
  series:      Series;
  cover:       CoverComic;
  coverIsReal: boolean;          // false = placeholder (no owned issue has a cover)
  run:         CurrentRun | null;
  sol:         Solicit[] | undefined;
  solMonth:    string;
  expanded:    boolean;
  onToggle:    () => void;
  onFlagCover: () => void;
  extra?:      ReactNode;        // sheet-status select + next month's solicits
}

const chipBtn: React.CSSProperties = {
  background:"var(--surface)", border:"1.5px solid var(--border)", borderRadius:5, padding:"4px 9px",
  cursor:"pointer", fontFamily:UI_FONT, fontSize:"0.78rem", fontWeight:600, color:"var(--brown-light)",
};

// One-line run summary shown on the collapsed card / row.
function runLine(run: CurrentRun | null): string {
  if (!run) return "Not in inventory yet";
  const top = run.issues[run.issues.length - 1];
  return `Vol ${run.volume} · ${run.issues.length} owned · up to #${top.issue}${run.gaps.length ? ` · ${run.gaps.length} missing` : ""}`;
}

// The expanded panel: what you own of the CURRENT run, gaps, next solicit, links.
function RunPanel({ series: s, run, cover, coverIsReal, sol, solMonth, onFlagCover }: SeriesProps) {
  const owned = new Set(run?.issues.map(i => i.n) ?? []);
  const items: { n: number; label: string; owned: boolean; boxes?: string[]; copies?: number }[] = [];
  if (run) {
    for (const i of run.issues) items.push({ n: i.n, label: i.issue, owned: true, boxes: i.boxes, copies: i.copies });
    for (const g of run.gaps) items.push({ n: g, label: String(g), owned: false });
    items.sort((a, b) => a.n - b.n);
  }
  const nextOwned = sol?.filter(x => owned.has(parseFloat(x.issue))) ?? [];
  const linkTitle = run?.issues[0]?.comic.Title || s.title;
  return (
    <div style={{ padding:"8px 12px 12px", borderTop:"1px solid var(--border)", fontFamily:UI_FONT }} onClick={e => e.stopPropagation()}>
      {run ? (
        <>
          <div style={{ fontSize:"0.8rem", letterSpacing:"1px", color:"var(--muted)", marginBottom:6 }}>
            CURRENT RUN — VOL {run.volume}{run.yearFrom ? ` · ${run.yearFrom === run.yearTo ? run.yearFrom : `${run.yearFrom}–${run.yearTo}`}` : ""} · {run.issues.length} OWNED
            {run.otherVolumes > 0 && <span> · {run.otherVolumes} older vol{run.otherVolumes > 1 ? "s" : ""}</span>}
          </div>
          <div style={{ display:"flex", flexWrap:"wrap", gap:4 }}>
            {items.map(it => (
              <span key={(it.owned ? "o" : "g") + it.n + it.label}
                title={it.owned ? `#${it.label} — box ${it.boxes?.join(", ") || "?"}${(it.copies ?? 1) > 1 ? ` · ${it.copies} copies` : ""}` : `#${it.label} — not in the inventory`}
                style={{ fontSize:"0.76rem", fontWeight:700, padding:"2px 7px", borderRadius:4,
                  background: it.owned ? "#f0faf0" : "transparent", color: it.owned ? "#16a34a" : "#c8102e",
                  border: it.owned ? "1px solid #bbe5c4" : "1px dashed #f3a5ae" }}>
                #{it.label}{it.owned && it.boxes?.length ? <span style={{ fontWeight:400, color:"var(--muted)" }}> 📦{it.boxes[0]}</span> : null}
                {(it.copies ?? 1) > 1 && <span style={{ fontWeight:400 }}> ×{it.copies}</span>}
              </span>
            ))}
          </div>
          {run.gaps.length > 0 && <div style={{ fontSize:"0.74rem", color:"#c8102e", marginTop:5 }}>Dashed = missing from this run</div>}
        </>
      ) : (
        <div style={{ fontSize:"0.82rem", color:"var(--muted)" }}>No copies of this title in the inventory yet — the run starts tracking once an issue is added to the sheet.</div>
      )}
      {sol?.length ? (
        <div style={{ fontSize:"0.78rem", color:"#5b4fc8", marginTop:6 }}>
          Next ({solMonth}): {sol.map(x => "#" + x.issue).join(", ")}{nextOwned.length ? " — already owned" : ""}
        </div>
      ) : null}
      <div style={{ display:"flex", flexWrap:"wrap", gap:6, marginTop:10 }}>
        <button style={chipBtn} onClick={() => openTitle(linkTitle)}>Title page →</button>
        <button style={chipBtn} onClick={() => navTo("releasetimeline", run ? { title: linkTitle, vol: run.volume } : { title: linkTitle })}>Timeline →</button>
        {coverIsReal && (
          <button style={{ ...chipBtn, color:"#c8102e" }} onClick={onFlagCover}
            title={`Flags ${cover.Title} #${cover.Issue} (Vol ${cover.Volume}) as the wrong cover — it goes to Cover Review for a re-fetch, and this card falls back to the next issue's cover`}>
            🚩 Wrong cover (#{cover.Issue}, Vol {cover.Volume})
          </button>
        )}
      </div>
    </div>
  );
}

// ── Card ──────────────────────────────────────────────────────────────────────
function SeriesCard(p: SeriesProps) {
  const { series: s, cover, run, expanded } = p;
  const pc     = pubColors(s.publisher);
  const isNew  = s.cadence === "new";

  return (
    <div style={{ background:"#fff", border:"1.5px solid var(--border)", borderTop:`3px solid ${pc.bg}`, borderRadius:8, overflow:"hidden", position:"relative", display:"flex", flexDirection:"column", transition:"box-shadow 0.12s" }}>
      <div style={{ display:"flex", flexDirection:"column", gap:10, padding:"12px 12px 10px", cursor:"pointer" }} onClick={p.onToggle}>
        {!p.coverIsReal && p.sol?.[0]?.thumb
          ? <img src={p.sol[0].thumb} referrerPolicy="no-referrer" alt={`${s.title} #${p.sol[0].issue} (next month)`} title={`No owned cover yet — showing ${p.solMonth.split(" ")[0]}'s #${p.sol[0].issue}`}
              style={{ width:150, height:225, objectFit:"cover", borderRadius:4, border:"1px solid var(--border)", alignSelf:"center" }} />
          : <CoverImage comic={cover} width={150} height={225} style={{ borderRadius:4, flexShrink:0, border:"1px solid var(--border)", alignSelf:"center" }} />}
        <div style={{ minWidth:0 }}>
          <div style={{ display:"flex", gap:4, marginBottom:5, flexWrap:"wrap" }}>
            <span style={{ fontFamily:UI_FONT, fontSize:"0.72rem", letterSpacing:"1px", padding:"1px 6px", borderRadius:3, ...pubBadgeStyle(s.publisher) }}>{s.publisher.toUpperCase()}</span>
            <span style={{ fontFamily:UI_FONT, fontSize:"0.72rem", letterSpacing:"1px", padding:"1px 6px", borderRadius:3, background: s.type==="mini" ? "#f3f0ff" : "#f0faf0", color: s.type==="mini" ? "#5b4fc8" : "#16a34a" }}>{s.type==="mini" ? "MINI" : "ONGOING"}</span>
            {isNew && <span style={{ fontFamily:UI_FONT, fontSize:"0.72rem", letterSpacing:"1px", padding:"1px 6px", borderRadius:3, background:"#fef3c7", color:"#b45309" }}>NEW</span>}
          </div>
          <div style={{ fontSize:"0.95rem", fontWeight:700, color:"var(--brown-light)", lineHeight:1.25 }}>{s.title}</div>
          {p.extra}
          <div style={{ fontSize:"0.78rem", color: run ? "#1d6fa4" : "var(--muted)", marginTop:5, fontFamily:UI_FONT }}>{runLine(run)}</div>
        </div>
      </div>
      <div style={{ position:"absolute", top:8, right:10, color:"var(--muted)", fontSize:"0.875rem", pointerEvents:"none" }}>{expanded ? "▲" : "▼"}</div>
      {expanded && <RunPanel {...p} />}
    </div>
  );
}

// ── Row ───────────────────────────────────────────────────────────────────────
function SeriesRow(p: SeriesProps) {
  const { series: s, cover, run, expanded } = p;
  const pc     = pubColors(s.publisher);
  const isNew  = s.cadence === "new";

  return (
    <div style={{ background:"#fff", border:"1.5px solid var(--border)", borderLeft:`3px solid ${pc.bg}`, borderRadius:6 }}>
      <div style={{ display:"flex", alignItems:"center", gap:10, padding:"8px 12px", cursor:"pointer" }} onClick={p.onToggle}>
        <CoverImage comic={cover} width={40} height={60} style={{ borderRadius:3, flexShrink:0, border:"1px solid var(--border)" }} />
        <div style={{ flex:1, minWidth:0 }}>
          <div style={{ display:"flex", gap:5, alignItems:"baseline", flexWrap:"wrap" }}>
            <span style={{ fontSize:"0.9rem", fontWeight:700, color:"var(--brown-light)" }}>{s.title}</span>
            <span style={{ fontFamily:UI_FONT, fontSize:"0.72rem", letterSpacing:"1px", color:pc.bg }}>{s.publisher.toUpperCase()}</span>
            <span style={{ fontFamily:UI_FONT, fontSize:"0.72rem", letterSpacing:"1px", color: s.type==="mini" ? "#5b4fc8" : "#16a34a" }}>{s.type==="mini" ? "MINI" : "ONGOING"}</span>
            {isNew && <span style={{ fontFamily:UI_FONT, fontSize:"0.72rem", letterSpacing:"1px", color:"#b45309" }}>NEW</span>}
          </div>
          <div style={{ fontSize:"0.76rem", color: run ? "#1d6fa4" : "var(--muted)", fontFamily:UI_FONT }}>{runLine(run)}</div>
          {p.extra}
        </div>
        <div style={{ color:"var(--muted)", fontSize:"0.875rem" }}>{expanded ? "▲" : "▼"}</div>
      </div>
      {expanded && <RunPanel {...p} />}
    </div>
  );
}

// ── Finished / wrapped appendix card ─────────────────────────────────────────
function FinishedCard({ series: s, cover, extra }: { series: Series; cover: CoverComic; extra?: ReactNode }) {
  const pc = pubColors(s.publisher);
  return (
    <div style={{ background:"var(--surface)", border:"1.5px solid var(--border)", borderLeft:`3px solid ${pc.bg}`, borderRadius:6, display:"flex", gap:9, alignItems:"center", padding:"8px 10px" }}>
      <CoverImage comic={cover} width={34} height={51} style={{ borderRadius:3, flexShrink:0, border:"1px solid var(--border)", filter:"grayscale(0.4)" }} />
      <div style={{ flex:1, minWidth:0 }}>
        <div style={{ fontSize:"0.82rem", fontWeight:700, color:"var(--brown-light)", lineHeight:1.2, cursor:"pointer" }} onClick={() => openTitle(s.title)}>{s.title}</div>
        <div style={{ display:"flex", gap:5, alignItems:"baseline", marginTop:2 }}>
          <span style={{ fontFamily:UI_FONT, fontSize:"0.68rem", letterSpacing:"1px", color:pc.bg }}>{s.publisher.toUpperCase()}</span>
          <span style={{ fontFamily:UI_FONT, fontSize:"0.64rem", letterSpacing:"1px", color: /dropped/i.test(s.row?.status ?? "") ? "#9ca3af" : "#16a34a" }}>{/dropped/i.test(s.row?.status ?? "") ? "DROPPED" : "COMPLETE"}</span>
        </div>
        {extra}
      </div>
    </div>
  );
}
