import { useState, useMemo, useEffect, type ReactNode } from "react";
import { useFreshFacts, mixFacts } from "@/lib/freshFacts";
import { loadConf, saveConf, fetchRows, setStatus, loadRowsCache, saveRowsCache, SHEET_STATUSES, type LiveRow, type SheetConf, type SheetStatus } from "@/lib/pullSheet";
import { preferredCovers, type Preferred } from "@/lib/preferredCovers";
import { loadSolicits, loadNextIssues, nextMonth, solKey, solicitCover, wikiUrl, type Solicit } from "@/lib/solicits";
import { pubColors } from "@/utils/coverThumbnails";
import { CoverImage, coverUrlSync, coversReady } from "@/components/CoverImage";
import { useFlags, coverId, setFlagKind } from "@/lib/coverFlags";
import { navTo, openTitle } from "@/lib/nav";
import { StatExplain, type StatFocus } from "./PullListStats";
import { buildFacts, FactStrip, cardNotes, isoDay, PL_CSS } from "./PullListFun";
import { currentRun, runCover, savePullTitles, savePullDone, type CurrentRun } from "@/lib/pullTitles";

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
  dropped?:  boolean;  // snapshot only: "Z - Dropped" on the sheet (live rows carry it in row.status)
}

// Snapshot of the 'Magnus comics list' tab (Dec 30, from the sheet Robert shared) - used when the live sheet is not
// connected in this browser. Titles use the inventory's own spelling (brb_keys match) so covers + runs line up.
export const STATIC_SERIES: Series[] = [
  { publisher:"DC", title:"Absolute Batman", type:"ongoing", cadence:"existing", grade:"", status:"" },
  { publisher:"DC", title:"Absolute Catwoman", type:"ongoing", cadence:"existing", grade:"", status:"" },
  { publisher:"DC", title:"Absolute Flash", type:"ongoing", cadence:"existing", grade:"A", status:"Good for now" },
  { publisher:"DC", title:"Absolute Green Arrow", type:"ongoing", cadence:"existing", grade:"", status:"" },
  { publisher:"DC", title:"Absolute Green Lantern", type:"ongoing", cadence:"existing", grade:"A", status:"Good for now" },
  { publisher:"DC", title:"Absolute Justice League", type:"mini", cadence:"new", grade:"", status:"" },
  { publisher:"DC", title:"Absolute Wonder Woman", type:"ongoing", cadence:"existing", grade:"", status:"Not reading / At risk" },
  { publisher:"Other", title:"Alex Ross covers", type:"ongoing", cadence:"existing", grade:"", status:"" },
  { publisher:"Marvel", title:"Alien vs. X-Men", type:"mini", cadence:"existing", grade:"", status:"" },
  { publisher:"Marvel", title:"Avengers", type:"ongoing", cadence:"existing", grade:"", status:"" },
  { publisher:"DC", title:"Barbara Gordon: Breakout", type:"ongoing", cadence:"existing", grade:"", status:"" },
  { publisher:"DC", title:"Batgirl", type:"ongoing", cadence:"existing", grade:"A", status:"Lovin' it" },
  { publisher:"DC", title:"Batman and Robin: Year One – Dynamic Duos", type:"mini", cadence:"existing", grade:"", status:"" },
  { publisher:"DC", title:"Batman/Superman: World's Finest", type:"ongoing", cadence:"existing", grade:"A", status:"Good for now" },
  { publisher:"DC", title:"Batman: Reign of Assassins", type:"mini", cadence:"new", grade:"", status:"" },
  { publisher:"DC", title:"Batwoman", type:"ongoing", cadence:"existing", grade:"", status:"" },
  { publisher:"Marvel", title:"Black Panther/Namor: Doomed", type:"mini", cadence:"existing", grade:"", status:"" },
  { publisher:"Marvel", title:"Black Widow: Black, White & Red Room", type:"mini", cadence:"new", grade:"", status:"" },
  { publisher:"Marvel", title:"Captain America", type:"ongoing", cadence:"existing", grade:"", status:"" },
  { publisher:"DC", title:"Dark Knights of Steel II", type:"mini", cadence:"existing", grade:"", status:"" },
  { publisher:"Marvel", title:"David Nakayama Black Color Blocks (Spider-Man, Miles Morales, Avengers etc.)", type:"ongoing", cadence:"existing", grade:"", status:"" },
  { publisher:"DC", title:"Doom Patrol", type:"ongoing", cadence:"existing", grade:"", status:"" },
  { publisher:"Marvel", title:"Fantastic Four", type:"ongoing", cadence:"existing", grade:"C", status:"Not reading / At risk" },
  { publisher:"Marvel", title:"Fugitive X-Force", type:"mini", cadence:"existing", grade:"", status:"" },
  { publisher:"DC", title:"Fury of Firestorm", type:"ongoing", cadence:"existing", grade:"", status:"" },
  { publisher:"Image", title:"G.I. Joe", type:"ongoing", cadence:"existing", grade:"", status:"Good for now" },
  { publisher:"Marvel", title:"Jean Grey", type:"ongoing", cadence:"existing", grade:"", status:"" },
  { publisher:"DC", title:"Justice League Unlimited", type:"ongoing", cadence:"existing", grade:"C", status:"Good for now" },
  { publisher:"DC", title:"Legion of Super-Heroes", type:"ongoing", cadence:"existing", grade:"", status:"" },
  { publisher:"Image", title:"M.A.S.K.", type:"ongoing", cadence:"existing", grade:"", status:"" },
  { publisher:"Marvel", title:"Maximum X-Men", type:"ongoing", cadence:"new", grade:"", status:"" },
  { publisher:"Marvel", title:"Midnight Fantastic Four", type:"ongoing", cadence:"existing", grade:"", status:"" },
  { publisher:"Marvel", title:"Midnight Spider-Man", type:"ongoing", cadence:"existing", grade:"", status:"" },
  { publisher:"Marvel", title:"Midnight X-Men", type:"ongoing", cadence:"existing", grade:"", status:"" },
  { publisher:"Marvel", title:"Miles Morales: Spider-Man", type:"ongoing", cadence:"existing", grade:"B", status:"Good for now" },
  { publisher:"Marvel", title:"Moon Knight: Fist of Khonshu", type:"ongoing", cadence:"existing", grade:"", status:"" },
  { publisher:"DC", title:"New Titans", type:"ongoing", cadence:"existing", grade:"", status:"" },
  { publisher:"Other", title:"Powers 25", type:"ongoing", cadence:"existing", grade:"", status:"" },
  { publisher:"Other", title:"Star Trek", type:"ongoing", cadence:"existing", grade:"", status:"" },
  { publisher:"Other", title:"Star Trek: Zero Point", type:"ongoing", cadence:"existing", grade:"", status:"" },
  { publisher:"DC", title:"Static", type:"ongoing", cadence:"new", grade:"", status:"" },
  { publisher:"DC", title:"Steel", type:"ongoing", cadence:"new", grade:"", status:"" },
  { publisher:"DC", title:"Supergirl: Survive", type:"mini", cadence:"existing", grade:"", status:"" },
  { publisher:"DC", title:"Superman", type:"ongoing", cadence:"existing", grade:"", status:"" },
  { publisher:"Image", title:"Terminal - Any Finch cover", type:"ongoing", cadence:"existing", grade:"", status:"" },
  { publisher:"DC", title:"The Deadman", type:"ongoing", cadence:"existing", grade:"", status:"" },
  { publisher:"Marvel", title:"Tomb of Apocalypse", type:"mini", cadence:"existing", grade:"", status:"" },
  { publisher:"Image", title:"Transformers", type:"ongoing", cadence:"existing", grade:"B", status:"Good for now" },
  { publisher:"DC", title:"Vixen", type:"ongoing", cadence:"new", grade:"", status:"" },
  { publisher:"Image", title:"Void Rivals", type:"ongoing", cadence:"existing", grade:"A", status:"Lovin' it" },
  { publisher:"Marvel", title:"X-Orcists", type:"ongoing", cadence:"existing", grade:"", status:"" },
  { publisher:"DC", title:"Zatanna", type:"ongoing", cadence:"existing", grade:"", status:"" },
];

// Marked "Z - Finished" / "Z - Dropped" on the sheet - wrapped, shown as two appendix sections below.
export const STATIC_FINISHED: Series[] = [
  { publisher:"Marvel", title:"X-Men: Incursions", type:"mini", cadence:"existing", grade:"", status:"" },   // Dec 30 (Robert): a one-shot - finished
  { publisher:"DC", title:"Adventures of Superman: Book of El", type:"mini", cadence:"existing", grade:"", status:"" },
  { publisher:"Marvel", title:"Alien vs. Captain America", type:"mini", cadence:"existing", grade:"", status:"Good for now" },
  { publisher:"Marvel", title:"Avengers", type:"ongoing", cadence:"existing", grade:"", status:"Good for now" },
  { publisher:"DC", title:"Batman and Robin: Year One", type:"mini", cadence:"existing", grade:"A", status:"Lovin' it" },
  { publisher:"DC", title:"Batman/Static Beyond", type:"mini", cadence:"existing", grade:"B", status:"Good for now" },
  { publisher:"DC", title:"Batman/Wonder Woman: Truth", type:"mini", cadence:"existing", grade:"", status:"" },
  { publisher:"Marvel", title:"Battleworld", type:"mini", cadence:"existing", grade:"A", status:"Lovin' it" },
  { publisher:"Other", title:"Beneath the Trees: Halloween", type:"ongoing", cadence:"existing", grade:"", status:"" },
  { publisher:"DC", title:"Birds of Prey", type:"ongoing", cadence:"existing", grade:"A", status:"Lovin' it" },
  { publisher:"Marvel", title:"Bishop", type:"mini", cadence:"existing", grade:"", status:"" },
  { publisher:"Marvel", title:"Black Panther: Intergalactic", type:"mini", cadence:"existing", grade:"", status:"" },
  { publisher:"DC", title:"Darkseid vs the World", type:"mini", cadence:"existing", grade:"", status:"" },
  { publisher:"DC", title:"DC K.O.", type:"mini", cadence:"existing", grade:"", status:"" },
  { publisher:"Marvel", title:"Death of the Silver Surfer", type:"mini", cadence:"existing", grade:"B", status:"Good for now" },
  { publisher:"Marvel", title:"DNX #1-5 Connecting Variant Covers by Federico Vicentini", type:"mini", cadence:"existing", grade:"", status:"" },
  { publisher:"Marvel", title:"Godzilla Destroys the Marvel Universe", type:"mini", cadence:"existing", grade:"", status:"Good for now" },
  { publisher:"Marvel", title:"Imperial", type:"mini", cadence:"existing", grade:"", status:"Good for now" },
  { publisher:"DC", title:"Justice League vs. Godzilla vs. Kong 2", type:"mini", cadence:"existing", grade:"", status:"Good for now" },
  { publisher:"Marvel", title:"Marvel Knights: The World to Come", type:"mini", cadence:"existing", grade:"A", status:"Lovin' it" },
  { publisher:"Marvel", title:"Marvel Zombies: Red Band", type:"mini", cadence:"existing", grade:"A", status:"Good for now" },
  { publisher:"Marvel", title:"Moonstar", type:"mini", cadence:"existing", grade:"", status:"" },
  { publisher:"DC", title:"Mr. Terrific: Year One", type:"mini", cadence:"existing", grade:"", status:"" },
  { publisher:"Marvel", title:"New Avengers", type:"ongoing", cadence:"existing", grade:"", status:"Good for now" },
  { publisher:"DC", title:"New History of the DC Universe: The Dakota Incident", type:"mini", cadence:"existing", grade:"B", status:"Good for now" },
  { publisher:"Marvel", title:"Nova: Centurion", type:"mini", cadence:"existing", grade:"", status:"" },
  { publisher:"Marvel", title:"One World Under Doom", type:"mini", cadence:"existing", grade:"B", status:"Good for now" },
  { publisher:"Marvel", title:"Planet of the Apes vs. Fantastic Four", type:"mini", cadence:"existing", grade:"", status:"" },
  { publisher:"Marvel", title:"Rogue Storm", type:"mini", cadence:"existing", grade:"A", status:"Good for now" },
  { publisher:"Marvel", title:"Spider-Woman", type:"mini", cadence:"existing", grade:"", status:"" },
  { publisher:"DC", title:"Tales of the Green Lantern Corps: Training Day 1 (Kilowog) Aja cover", type:"mini", cadence:"existing", grade:"", status:"" },
  { publisher:"Marvel", title:"Ultimate Black Panther", type:"ongoing", cadence:"existing", grade:"", status:"Good for now" },
  { publisher:"Marvel", title:"Ultimate Endgame", type:"mini", cadence:"existing", grade:"", status:"" },
  { publisher:"Marvel", title:"Ultimate Impact", type:"mini", cadence:"existing", grade:"", status:"" },
  { publisher:"Marvel", title:"Ultimate Spider-Man", type:"ongoing", cadence:"existing", grade:"A", status:"Good for now" },
  { publisher:"Marvel", title:"Ultimate Spider-Man: Incursion", type:"mini", cadence:"existing", grade:"A", status:"Lovin' it" },
  { publisher:"Marvel", title:"Ultimates", type:"ongoing", cadence:"existing", grade:"", status:"" },
  { publisher:"Marvel", title:"X-Men of Apocalypse", type:"mini", cadence:"existing", grade:"", status:"" },
  { publisher:"DC", title:"JSA", type:"ongoing", cadence:"existing", grade:"", status:"", dropped: true },
  { publisher:"Marvel", title:"Red Hulk", type:"mini", cadence:"existing", grade:"A", status:"Lovin' it", dropped: true },
  { publisher:"Marvel", title:"X-Men United", type:"ongoing", cadence:"existing", grade:"", status:"", dropped: true },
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
      {sol[0].thumb && <img src={sol[0].thumb} referrerPolicy="no-referrer" alt="" loading="lazy" style={{ width:30, height:45, objectFit: "contain", borderRadius:2, border:"1px solid var(--border)" }} />}
      <a href={wikiUrl(sol[0])} target="_blank" rel="noreferrer" style={{ fontSize:"0.76rem", fontWeight:700, color:"#5b4fc8", textDecoration:"none" }}>
        {month.split(" ")[0].slice(0,3).toUpperCase()}: {sol.map(x => "#" + x.issue).join(", ")} ↗
      </a>
    </div>
  );
}

// ── Component ────────────────────────────────────────────────────────────────
// Dec 3: guest = the public (no sign-in) copy — no dollar amounts anywhere.
export default function PullList({ guest }: { guest?: boolean } = {}) {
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
  const [rows,     setRows]     = useState<LiveRow[] | null>(() => (loadConf() ? loadRowsCache()?.rows ?? null : null));
  const [cachedAt, setCachedAt] = useState<number | null>(() => (loadConf() ? loadRowsCache()?.at ?? null : null));
  const [syncing,  setSyncing]  = useState(false);
  const [synced,   setSynced]   = useState(false);   // brief "up to date" after a successful sync
  const [liveErr,  setLiveErr]  = useState("");
  const [busyRow,  setBusyRow]  = useState<number | null>(null);
  const [showConn, setShowConn] = useState(false);
  const [connUrl,  setConnUrl]  = useState(conf?.url ?? "");
  const [connTok,  setConnTok]  = useState("");
  const [sol,      setSol]      = useState<Record<string, Solicit[]>>({});
  // Dec 29 (Robert): a variant by one of the preferred artists (Ross, Greene, Aja, Nakayama, Momoko, Clarke, Besch, Finch)
  // is shown instead of the regular solicit cover - read live from each issue's own Fandom page
  const [pref, setPref] = useState<Record<string, Preferred | null>>({});
  useEffect(() => {
    let live = true;
    const by: Record<"marvel" | "dc", string[]> = { marvel: [], dc: [] };
    for (const list of Object.values(sol)) for (const x of list) if ((x.wiki === "marvel" || x.wiki === "dc") && x.page) by[x.wiki].push(x.page);
    Promise.all((["marvel", "dc"] as const).map(w => by[w].length ? preferredCovers(w, by[w]).then(r => [w, r] as const) : Promise.resolve([w, {} as Record<string, Preferred | null>] as const)))
      .then(rs => { if (!live) return; const m: Record<string, Preferred | null> = {}; for (const [w, r] of rs) for (const [k, v] of Object.entries(r)) m[`${w}|${k}`] = v; setPref(m); });
    return () => { live = false; };
  }, [sol]);
  // Dec 1: the "Coming" section shows THIS month's books by default; one tap switches to next month.
  const [monthAhead, setMonthAhead] = useState<0 | 1>(0);
  const nm = nextMonth(new Date(), monthAhead);
  const solMonth = `${nm.name} ${nm.year}`;
  const monthNames = { now: nextMonth(new Date(), 0).name, next: nextMonth(new Date(), 1).name };

  // Dec 1 (no reload jump): the page draws its data sections ONCE, when every source is in -
  // the live sheet (if connected), wiki solicits, Image/DC files and next-issue lookups.
  // Until then fixed-size placeholders hold the space. 8 s fallback so nothing waits forever.
  const [solDone, setSolDone] = useState(false);
  const [imgDone, setImgDone] = useState(false);
  const [nextDone, setNextDone] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  useEffect(() => { const t = setTimeout(() => setTimedOut(true), 8000); return () => clearTimeout(t); }, []);

  const refresh = (c: SheetConf | null = conf) => {
    if (!c) return;
    setSyncing(true);
    fetchRows(c).then(r => {
      // Only re-render when the sheet actually changed - an identical copy must not move the page.
      setRows(prev => (prev && JSON.stringify(prev) === JSON.stringify(r) ? prev : r));
      saveRowsCache(r); setCachedAt(Date.now()); setLiveErr("");
      setSynced(true); setTimeout(() => setSynced(false), 2500);
    }).catch(e => setLiveErr(String(e.message || e))).finally(() => setSyncing(false));
  };
  useEffect(() => { refresh(); }, [conf]);

  const SERIES   = useMemo(() => rows ? rows.filter(r => !isDone(r.status)).map(toSeries) : STATIC_SERIES, [rows]);
  const FINISHED = useMemo(() => rows ? rows.filter(r =>  isDone(r.status)).map(toSeries) : STATIC_FINISHED, [rows]);

  // Next month's solicitations for the active titles (Marvel + DC wikis).
  useEffect(() => {
    let live = true;
    setSolDone(false); setNextDone(false);
    loadSolicits(SERIES, monthAhead).then(r => { if (live) setSol(r); }).catch(() => {}).finally(() => { if (live) setSolDone(true); });
    return () => { live = false; };
  }, [SERIES, monthAhead]);
  // Image / Skybound solicits come from brb_image_solicits.py (imagecomics.com) — no wiki feed.
  // DC solicits (dc.com + comixnow) come from brb_dc_solicits.py — the DC wiki lags by two months.
  type PubItem = { series: string; issue: string; date: string; cover: string; url: string; blurb?: string };
  type PubSol = { month: string; items: PubItem[]; ahead?: PubItem[] };
  const [imgSol, setImgSol] = useState<PubSol | null>(null);
  useEffect(() => {
    const get = (f: string) => fetch(`${import.meta.env.BASE_URL}${f}`).then(r => r.ok ? r.json() : null).catch(() => null);
    Promise.all([get("image_solicits.json"), get("dc_solicits.json")]).then(([a, b]: (PubSol | null)[]) => {
      const parts = [a, b].filter((x): x is PubSol => !!x);
      // Dec 30: every file's items (DC and Image can cover different / several months) - solFor picks by on-sale date
      if (parts.length) setImgSol({ month: parts[0].month, items: parts.flatMap(p => p.items ?? []),
                                    ahead: parts.flatMap(p => p.ahead ?? []) });
    }).finally(() => setImgDone(true));
  }, []);
  const solFor = (s: Series): Solicit[] | undefined => {
    const wiki = sol[solKey(s.title)];
    if (wiki?.length) return wiki.map(x => { const pc = pref[`${x.wiki}|${x.page}`];
      return { ...x, thumb: solicitCover(x.series, x.issue) ?? pc?.url ?? x.thumb, blurb: pc ? `🎨 ${pc.artist} variant${x.blurb ? " · " + x.blurb : ""}` : x.blurb }; });
    const want = `${nm.year}-${String(["January","February","March","April","May","June","July","August","September","October","November","December"].indexOf(nm.name) + 1).padStart(2, "0")}`;
    // DC / Image files carry each book's on-sale date - keep the ones in the picked month.
    const hits = [...(imgSol?.items ?? []), ...(imgSol?.ahead ?? [])].filter(x => x.series === s.title && (x.date || "").startsWith(want));
    return hits.length ? hits.map(x => ({ series: x.series, issue: x.issue, page: x.url, wiki: "image" as const, thumb: solicitCover(x.series, x.issue) ?? x.cover, month: x.date, blurb: x.blurb })) : undefined;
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
  useEffect(() => { savePullDone(FINISHED.map(s => s.title)); }, [FINISHED]);  // finished/dropped = were on the pull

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
  // Never fall back to the built-in snapshot while a live sheet is connected: the saved copy (or
  // the loading placeholder) holds until the sheet answers or errors.
  const liveReady = !conf || rows !== null || !!liveErr;
  useEffect(() => {
    if (!(solDone && imgDone && liveReady)) return;      // wait for the solicits so this runs once
    const items = SERIES.filter(s => !solFor(s)?.length && nextNum(s)).flatMap(s => {
      const pub = normPub(s.publisher);
      if (pub !== "Marvel" && pub !== "DC") return [];
      const r = runMap[s.title]!;
      return [{ key: s.title, title: r.issues[0].comic.Title, vol: r.volume, next: nextNum(s), wiki: (pub === "DC" ? "dc" : "marvel") as "marvel" | "dc" }];
    });
    if (!items.length) { setNextDone(true); return; }
    let live = true;
    loadNextIssues(items).then(r => { if (live) setNextSol(r); }).catch(() => {}).finally(() => { if (live) setNextDone(true); });
    return () => { live = false; };
  }, [SERIES, runMap, sol, imgSol, solDone, imgDone, liveReady]);
  const comingReady = (liveReady && solDone && imgDone && nextDone) || timedOut;
  const coming = SERIES.map(s => {
    const x = solFor(s);
    if (x?.length) return x.map(y => ({ s, x: y as Solicit | null, kind: "sol" as const, next: y.issue }));
    // Look-ahead: the next solicited issue in a LATER month (dc/image steps) — show its cover, dated.
    // Dec 30 (Robert's screenshot: Absolute Batman #26 'Not solicited yet' while dc_solicits.json had it for Jan 20):
    // the next solicited issue from EITHER list, dated after the picked month, earliest first.
    const wantM = `${nm.year}-${String(["January","February","March","April","May","June","July","August","September","October","November","December"].indexOf(nm.name) + 1).padStart(2, "0")}`;
    const later = [...(imgSol?.items ?? []), ...(imgSol?.ahead ?? [])].filter(a => a.series === s.title && (a.date || "").slice(0, 7) > wantM)
      .sort((a, b) => (a.date || "").localeCompare(b.date || ""))[0];
    if (later) return [{ s, x: { series: later.series, issue: later.issue, page: later.url, wiki: "image", thumb: later.cover, month: later.date, blurb: later.blurb } as Solicit | null,
                         kind: "next" as const, next: later.issue }];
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

  const fresh = useFreshFacts();   // Dec 14: + fresh comic facts
  const facts = useMemo(() => comingReady ? buildFacts(SERIES, runMap, coming, FINISHED.length, solMonth).filter(f => !(guest && /\$\d/.test(f.text))) : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [comingReady, SERIES, runMap, FINISHED.length, solMonth]);
  const newN = SERIES.filter(s => s.cadence === "new").length, miniN = SERIES.filter(s => s.type === "mini").length;
  const comingSol = coming.filter(c => c.kind === "sol").length;
  const segBtn = (on: boolean) => on ? "on" : "";

  return (
    <div className={`pl${guest ? " pl-guest" : ""}`}>
      <style>{PL_CSS}{".pl-guest .pl-note.val{display:none}"}</style>

      {/* Dec 1: sync banner - your saved copy shows at once; this says when the live sheet is being read */}
      {conf && (syncing || synced || liveErr) && (
        <div className={`pl-sync${liveErr && !syncing ? " err" : synced && !syncing ? " ok" : ""}`} role="status">
          {syncing
            ? <><span className="pl-spin" /> Updating from your live sheet…{rows && cachedAt ? <em> showing your copy from {new Date(cachedAt).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })}</em> : null}</>
            : liveErr
              ? <>Couldn't reach the sheet ({liveErr}).{rows && cachedAt ? <em> Showing your copy from {new Date(cachedAt).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })}.</em> : null} <button onClick={() => refresh()}>Try again</button></>
              : <>✓ Up to date with your sheet</>}
        </div>
      )}

      {/* ── HERO ── */}
      <header className="pl-hero">
        <div className="pl-hero-text">
          <div className="pl-eyebrow">
            <span>Pull List</span>
            <span className={`pl-live${rows ? "" : " off"}`}>{rows ? "● Live sheet" : "○ Snapshot"}</span>
          </div>
          <h1 className="pl-h1">Your pull, <em>{nm.name}</em> edition.</h1>
          <p className="pl-lede">
            {SERIES.length} titles on the go — {newN} brand new, {miniN} minis. <b>{comingSol}</b> already solicited for {nm.name}; {FINISHED.length} wrapped or dropped.
          </p>
          <div className="pl-actions">
            {rows && <button className="pl-btn" onClick={() => refresh()}>↻ Refresh sheet</button>}
            <button className="pl-btn" onClick={() => setShowConn(v => !v)}>{conf ? "Sheet link" : "Connect live sheet"}</button>
            <button className="pl-btn" onClick={exportTxt}>Export .txt ↓</button>
            <button className="pl-btn" onClick={() => navTo("releasetimeline")}>Timeline →</button>
          </div>
        </div>
        <div className="pl-tiles">
          <div className="pl-tile dark"><div className="pl-tile-n">{SERIES.length}</div><div className="pl-tile-l">titles on your pull</div></div>
          {([
            { k: "owned" as StatFocus, n: ownedCount, l: "issues of the current runs in your boxes" },
            { k: "gaps" as StatFocus,  n: gapCount,   l: "missing inside those runs" },
            { k: "none" as StatFocus,  n: noneCount,  l: "pull titles not in the inventory yet" },
          ]).map(t => (
            <button key={String(t.k)} className={`pl-tile${statFocus === t.k ? " on" : ""}`} onClick={() => setStatFocus(f => f === t.k ? null : t.k)}>
              <div className="pl-tile-n">{t.n}</div>
              <div className="pl-tile-l">{t.l} · <b>{statFocus === t.k ? "hide" : "see list"}</b></div>
            </button>
          ))}
        </div>
      </header>

      {!conf && liveErr && <div style={{ background:"#fef2f2", border:"1px solid #fca5a5", color:"#b91c1c", borderRadius:12, padding:"8px 12px", marginBottom:12, fontSize:"0.84rem" }}>Sheet: {liveErr}</div>}
      {showConn && (
        <div className="pl-bar" style={{ fontSize:"0.82rem" }}>
          <input className="pl-search" placeholder="Apps Script web-app URL (…/exec)" value={connUrl} onChange={e => setConnUrl(e.target.value)} />
          <input className="pl-search" style={{ flex:"1 1 120px" }} placeholder="passphrase" type="password" value={connTok} onChange={e => setConnTok(e.target.value)} />
          <button className="pl-btn primary" onClick={() => { const c = { url: connUrl.trim(), token: connTok }; if (!c.url || !c.token) return; saveConf(c); setConf(c); setShowConn(false); }}>Connect</button>
          {conf && <button className="pl-btn" onClick={() => { saveConf(null); saveRowsCache(null); setConf(null); setRows(null); setShowConn(false); }}>Disconnect</button>}
          <span style={{ flexBasis:"100%", color:"#86868b", padding:"0 6px" }}>Saved in this browser only. Setup: tools/pull_list_apps_script.gs</span>
        </div>
      )}
      {statFocus && <StatExplain focus={statFocus} series={SERIES} runMap={runMap} onClose={() => setStatFocus(null)} />}

      {facts.length ? <FactStrip facts={mixFacts(facts, fresh.map(f => ({ icon: f.icon, text: f.text })))} /> : <div className="pl-fact pl-hold" aria-hidden="true" />}

      {/* ── COMING NEXT MONTH ── */}
      <ComingNext items={coming} month={solMonth} ready={comingReady} monthAhead={monthAhead} onMonth={setMonthAhead} names={monthNames} />

      {/* ── FILTER BAR ── */}
      <div className="pl-bar">
        <input className="pl-search" placeholder="Search your pull…" value={query} onChange={e => setQuery(e.target.value)} />
        <div className="pl-seg">
          {publishers.map(p => <button key={p} className={segBtn(filterPub === p)} onClick={() => setFilterPub(p)}>{p}</button>)}
        </div>
        <select className="pl-sel" value={filterType} onChange={e => setFilterType(e.target.value as typeof filterType)}>
          <option value="all">Ongoing + mini</option><option value="ongoing">Ongoing only</option><option value="mini">Minis only</option>
        </select>
        <select className="pl-sel" value={filterNew} onChange={e => setFilterNew(e.target.value as typeof filterNew)}>
          <option value="all">New + existing</option><option value="new">New titles</option><option value="existing">Existing</option>
        </select>
        <select className="pl-sel" value={sortBy} onChange={e => setSortBy(e.target.value as typeof sortBy)} title="Sort the titles">
          <option value="publisher">Sort: publisher, title</option><option value="title">Sort: title A–Z</option>
        </select>
        <div className="pl-seg">
          {(["card", "list"] as const).map(v => <button key={v} className={segBtn(view === v)} onClick={() => setView(v)}>{v === "card" ? "⊞ Cards" : "≡ List"}</button>)}
        </div>
      </div>

      {!liveReady && <div className="pl-hold pl-hold-list" aria-label="Loading your live sheet">Loading your live sheet…</div>}
      {/* ── CARD VIEW ── */}
      {liveReady && view === "card" && sortBy === "title" && (
        <div className="pl-grid">{sorted.map((s, k) => <SeriesCard key={s.title} {...issueProps(s)} delay={k} />)}</div>
      )}
      {liveReady && view === "card" && sortBy === "publisher" && PUB_ORDER.filter(p => byPub[p]?.length).map(pub => (
        <section key={pub}>
          <div className="pl-sec"><h3 style={{ color: pubColors(pub).bg }}>{pub}</h3><span className="n">{byPub[pub].length} title{byPub[pub].length !== 1 ? "s" : ""}</span><span className="line" /></div>
          <div className="pl-grid">{byPub[pub].map((s, k) => <SeriesCard key={s.title} {...issueProps(s)} delay={k} />)}</div>
        </section>
      ))}

      {/* ── LIST VIEW ── */}
      {liveReady && view === "list" && <div className="pl-rows">{sorted.map(s => <SeriesRow key={s.title} {...issueProps(s)} />)}</div>}

      {liveReady && filtered.length === 0 && <div className="pl-empty">No titles match — try clearing the search or filters.</div>}

      {/* ── FINISHED, then DROPPED (Dec 4: two sections) ── */}
      {liveReady && ([["Finished", "runs you saw to the end", false], ["Dropped", "runs you stopped buying", true]] as const).map(([h, sub, drop]) => {
        const list = filteredDone.filter(s => (s.dropped || /dropped/i.test(s.row?.status ?? "")) === drop);
        return list.length > 0 && (
          <section key={h}>
            <div className="pl-sec"><h3>{h}</h3><span className="n">{list.length} · {sub}</span><span className="line" /></div>
            <div className="pl-done">{list.map(s => <FinishedCard key={s.title} series={s} cover={coverFor(s)} extra={statusCtl(s)} />)}</div>
          </section>
        );
      })}
    </div>
  );
}

// ── Coming next month ────────────────────────────────────────────────────────
// Cover strip of every solicited issue for an active pull title (Marvel + DC wikis).
// Image / Skybound / indie titles have no wiki source, so they don't appear here.
type ComingItem = { s: Series; x: Solicit | null; kind: "sol" | "next" | "none"; next: string };
function MonthPick({ monthAhead, onMonth, names }: { monthAhead: 0 | 1; onMonth: (m: 0 | 1) => void; names: { now: string; next: string } }) {
  return (
    <span className="pl-mpick" onClick={e => e.stopPropagation()}>
      <button className={monthAhead === 0 ? "on" : ""} onClick={() => onMonth(0)}>This month · {names.now}</button>
      <button className={monthAhead === 1 ? "on" : ""} onClick={() => onMonth(1)}>Next month · {names.next}</button>
    </span>
  );
}

function ComingNext({ items, month, ready, monthAhead, onMonth, names }: { items: ComingItem[]; month: string; ready: boolean;
  monthAhead: 0 | 1; onMonth: (m: 0 | 1) => void; names: { now: string; next: string } }) {
  const [open, setOpen] = useState(true);
  const [bad, setBad] = useState<Set<string>>(new Set());   // covers that failed to load -> "#N" tile
  if (!ready) return (
    <section className="pl-coming-hold" aria-label="Checking solicitations">
      <span className="pl-coming-hold-t">{monthAhead === 0 ? "New in" : "Coming in"} {month} · checking solicitations…</span>
      <MonthPick monthAhead={monthAhead} onMonth={onMonth} names={names} />
      <div className="pl-coming-hold-grid">{Array.from({ length: Math.max(6, items.length) }, (_, k) => <span key={k} />)}</div>
    </section>
  );
  if (!items.length) return null;
  const bare = (t: string) => t.replace(/^the\s+/i, "");
  const az = (a: ComingItem, b: ComingItem) => bare(a.s.title).localeCompare(bare(b.s.title)) || parseFloat(a.next) - parseFloat(b.next);
  const pubRank = (p: string) => { const i = PUB_ORDER.indexOf(normPub(p)); return i < 0 ? 99 : i; };
  // Dec 14 (Robert): the titles with something out sit on top, "nothing out this month" below; each part is split
  // into a section per publisher (Marvel, DC, Image, Other) and A to Z inside it
  const pubSections = (list: ComingItem[]) => {
    const by = new Map<string, ComingItem[]>();
    for (const it of list) { const p = normPub(it.s.publisher); (by.get(p) ?? by.set(p, []).get(p)!).push(it); }
    return [...by.entries()].sort((a, b) => pubRank(a[0]) - pubRank(b[0]) || a[0].localeCompare(b[0])).map(([p, l]) => [p, l.sort(az)] as [string, ComingItem[]]);
  };
  const live = items.filter(i => i.kind !== "none"), quiet = items.filter(i => i.kind === "none");
  const nSol = items.filter(i => i.kind === "sol").length, nNext = items.filter(i => i.kind === "next").length, nNone = items.filter(i => i.kind === "none").length;
  const mon = month.split(" ")[0];
  return (
    <section style={{ background:"linear-gradient(160deg,#fff 0%,#f6f3ff 100%)", border:"1px solid #e4defc", borderRadius:18, padding:"14px 16px 16px", marginBottom:22, fontFamily:UI_FONT }}>
      <button onClick={() => setOpen(o => !o)} style={{ all:"unset", cursor:"pointer", display:"flex", justifyContent:"space-between", alignItems:"baseline", gap:10, width:"100%", flexWrap:"wrap" }}>
        <span>
          <span style={{ fontSize:"0.72rem", fontWeight:700, letterSpacing:"0.09em", textTransform:"uppercase", color:"#7c6fd6" }}>{monthAhead === 0 ? "New in" : "Coming in"} {month}</span>
          <span style={{ display:"block", fontSize:"1.25rem", fontWeight:700, letterSpacing:"-0.01em", color:"#1d1d1f" }}>Every active title on your pull</span>
          <span style={{ display:"block", fontSize:"0.78rem", color:"#6e6e73", marginTop:2 }}>
            {nSol} {monthAhead === 0 ? "out" : "solicited"} in {mon} · {nNext} with a later issue already announced · {nNone} {monthAhead === 0 ? "with nothing out this month" : "not solicited yet"}
          </span>
        </span>
        <span style={{ fontSize:"0.8rem", color:"#86868b" }}>{open ? "Hide ▲" : "Show ▼"}</span>
      </button>
      <MonthPick monthAhead={monthAhead} onMonth={onMonth} names={names} />
      {open && [[live, ""], [quiet, monthAhead === 0 ? `Nothing out this month · ${quiet.length}` : `Not solicited yet · ${quiet.length}`]].map(([part, head]) => (part as ComingItem[]).length > 0 && (
        <div key={String(head) || "live"} style={{ marginTop: head ? 22 : 12 }}>
          {head && <div style={{ fontSize:"0.95rem", fontWeight:700, color:"#6e6e73", borderTop:"1px solid #e4defc", paddingTop:12, marginBottom:4 }}>{head as string}</div>}
          {pubSections(part as ComingItem[]).map(([pub, list]) => (
        <div key={pub} style={{ marginTop:10 }}>
        <div style={{ fontSize:"0.72rem", fontWeight:800, letterSpacing:"0.08em", textTransform:"uppercase", color: pubColors(list[0].s.publisher).bg, marginBottom:6 }}>{pub} · {list.length}</div>
        <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fill,minmax(150px,1fr))", gap:12 }}>
          {list.map(({ s, x, kind, next }) => {
            const href = x ? wikiUrl(x) : `https://www.google.com/search?q=${encodeURIComponent(`${s.title}${next ? " #" + next : ""} ${s.publisher} comic solicitation`)}`;
            const dated = kind === "next" && x && /^\d{4}-\d{2}-\d{2}$/.test(x.month);
            const tag = kind === "sol" ? null : kind === "next" ? (dated ? `Next · ${isoDay(x!.month)}` : "Next · date TBC") : "Not solicited yet";
            return (
              <a key={s.title + (x?.page || next)} href={href} target="_blank" rel="noreferrer"
                title={kind === "sol" ? `${x!.page}${x!.blurb ? "\n\n" + x!.blurb : ""}` : kind === "next" ? `${dated ? `Next issue, on sale ${isoDay(x!.month)}` : `${x!.page} — no ${mon} date yet`}${x!.blurb ? "\n\n" + x!.blurb : ""}` : "No solicit found yet — search the web"}
                style={{ textDecoration:"none", color:"inherit", minWidth:0, display:"flex", flexDirection:"column", gap:5, opacity: kind === "none" ? 0.75 : 1 }}>
                <span style={{ position:"relative", display:"block" }}>
                  {x?.thumb && !bad.has(x.thumb)
                    ? <img src={x.thumb} referrerPolicy="no-referrer" alt="" loading="lazy" onError={() => setBad(b => new Set(b).add(x.thumb!))}
                        style={{ width:"100%", aspectRatio:"2/3", objectFit: "contain", borderRadius:10, boxShadow:"0 6px 16px rgba(0,0,0,.18)", background:"#eee", display:"block" }} />
                    : <span style={{ width:"100%", aspectRatio:"2/3", borderRadius:10, background: kind === "none" ? "#ececf0" : pubColors(s.publisher).bg, color: kind === "none" ? "#86868b" : "#fff", display:"flex", alignItems:"center", justifyContent:"center", fontWeight:800, fontSize:"1.3rem", border: kind === "none" ? "1.5px dashed #c7c7cc" : "none" }}>{next ? "#" + next : "?"}</span>}
                  {tag && <span style={{ position:"absolute", left:6, bottom:6, right:6, background:"rgba(29,29,31,.82)", color:"#fff", fontSize:"0.62rem", fontWeight:700, borderRadius:6, padding:"2px 5px", textAlign:"center" }}>{tag}</span>}
                </span>
                <span style={{ fontSize:"0.78rem", fontWeight:700, lineHeight:1.2, overflowWrap:"anywhere" }}>{s.title}{next ? <span style={{ color:"#c8102e" }}> #{next}</span> : null}</span>
              </a>
            );
          })}
        </div>
        </div>
          ))}
        </div>
      ))}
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
      {sol?.filter(x => x.blurb).map(x => (
        <blockquote key={x.page} style={{ margin:"8px 0 0", padding:"8px 10px", background:"#f6f3ff", borderLeft:"3px solid #7c6fd6", borderRadius:"0 8px 8px 0", fontSize:"0.8rem", lineHeight:1.45, color:"#3a3a3c" }}>
          <div style={{ fontSize:"0.66rem", fontWeight:800, letterSpacing:"0.08em", color:"#7c6fd6", marginBottom:3 }}>SOLICITATION · #{x.issue}</div>
          {x.blurb}
          <div style={{ marginTop:4 }}><a href={wikiUrl(x)} target="_blank" rel="noreferrer" style={{ fontSize:"0.74rem" }}>Source ↗</a></div>
        </blockquote>
      ))}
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
function nextDateOf(p: SeriesProps) {
  const d = p.sol?.[0]?.month || "";
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? isoDay(d) : "";
}
function CardCover({ p, w, h }: { p: SeriesProps; w: number; h: number }) {
  const { series: s, cover } = p;
  const [failed, setFailed] = useState(false);
  return !p.coverIsReal && p.sol?.[0]?.thumb && !failed
    ? <img src={p.sol[0].thumb} referrerPolicy="no-referrer" alt="" onError={() => setFailed(true)} title={`No owned cover yet — showing ${p.solMonth.split(" ")[0]}'s #${p.sol[0].issue}`}
        style={{ width:w, height:h, objectFit: "contain", borderRadius:8, display:"block" }} />
    : <CoverImage comic={cover} width={w} height={h} style={{ borderRadius:8, flexShrink:0 }} />;
}
function SeriesCard(p: SeriesProps & { delay?: number }) {
  const { series: s, run, expanded } = p;
  const pc = pubColors(s.publisher);
  const notes = cardNotes(run, nextDateOf(p));
  return (
    <article className="pl-card" style={{ animationDelay: `${Math.min(p.delay ?? 0, 12) * 0.03}s` }}>
      <div className="pl-card-top" onClick={p.onToggle}>
        <div className="pl-cover" style={{ ["--glow" as string]: pc.bg + "33" }}>
          <CardCover p={p} w={210} h={315} />
          {s.cadence === "new" ? <span className="pl-ribbon">NEW</span> : s.type === "mini" ? <span className="pl-ribbon mini">MINI</span> : null}
        </div>
        <div className="pl-chips">
          <span className="pl-chip" style={pubBadgeStyle(s.publisher)}>{s.publisher}</span>
          <span className="pl-chip">{s.type === "mini" ? "Mini" : "Ongoing"}</span>
        </div>
        <div className="pl-title">{s.title}</div>
        <div className={`pl-run${run ? "" : " none"}`}>{runLine(run)}</div>
        {notes.length > 0 && <div className="pl-notes">{notes.map(n => <span key={n.text} className={`pl-note ${n.cls}`} title={n.title}>{n.text}</span>)}</div>}
        {p.sol?.[0]?.blurb && <p className="pl-teaser" title={p.sol[0].blurb}><b>#{p.sol[0].issue}:</b> {p.sol[0].blurb}</p>}
        <div onClick={e => e.stopPropagation()}>{p.extra}</div>
      </div>
      <span className="pl-chev">{expanded ? "▲" : "▼"}</span>
      {expanded && <RunPanel {...p} />}
    </article>
  );
}

// ── Row ───────────────────────────────────────────────────────────────────────
function SeriesRow(p: SeriesProps) {
  const { series: s, run, expanded } = p;
  const notes = cardNotes(run, nextDateOf(p));
  return (
    <div className="pl-row">
      <div className="pl-row-top" onClick={p.onToggle}>
        <CardCover p={p} w={44} h={66} />
        <div style={{ flex:1, minWidth:0, display:"flex", flexDirection:"column", gap:4 }}>
          <div style={{ display:"flex", gap:6, alignItems:"baseline", flexWrap:"wrap" }}>
            <span className="pl-title" style={{ fontSize:"0.95rem" }}>{s.title}</span>
            <span className="pl-chip" style={pubBadgeStyle(s.publisher)}>{s.publisher}</span>
            {s.cadence === "new" && <span className="pl-chip" style={{ background:"#fff4d6", color:"#8a5a00" }}>NEW</span>}
            {s.type === "mini" && <span className="pl-chip" style={{ background:"#f3e8ff", color:"#6d28d9" }}>MINI</span>}
          </div>
          <div className={`pl-run${run ? "" : " none"}`}>{runLine(run)}</div>
          {notes.length > 0 && <div className="pl-notes">{notes.map(n => <span key={n.text} className={`pl-note ${n.cls}`} title={n.title}>{n.text}</span>)}</div>}
          <div onClick={e => e.stopPropagation()}>{p.extra}</div>
        </div>
        <span style={{ color:"#86868b", fontSize:"0.8rem" }}>{expanded ? "▲" : "▼"}</span>
      </div>
      {expanded && <RunPanel {...p} />}
    </div>
  );
}

// ── Finished / wrapped ───────────────────────────────────────────────────────
function FinishedCard({ series: s, cover, extra }: { series: Series; cover: CoverComic; extra?: ReactNode }) {
  const dropped = !!s.dropped || /dropped/i.test(s.row?.status ?? "");
  return (
    <div className="pl-donecard">
      <CoverImage comic={cover} width={36} height={54} style={{ borderRadius:6, flexShrink:0, filter:"grayscale(0.5)" }} />
      <div style={{ flex:1, minWidth:0 }}>
        <div style={{ fontSize:"0.84rem", fontWeight:700, lineHeight:1.2, cursor:"pointer", overflowWrap:"anywhere" }} onClick={() => openTitle(s.title)}>{s.title}</div>
        <div style={{ display:"flex", gap:5, alignItems:"center", marginTop:3 }}>
          <span className="pl-chip" style={pubBadgeStyle(s.publisher)}>{s.publisher}</span>
          <span className="pl-chip" style={{ background: dropped ? "#f2f2f4" : "#e8f7ee", color: dropped ? "#86868b" : "#15803d" }}>{dropped ? "Dropped" : "Complete"}</span>
        </div>
        {extra}
      </div>
    </div>
  );
}
