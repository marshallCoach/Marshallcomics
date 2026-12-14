// Box Hunt (v2, Nov 30) — the homepage's calm cards + the Showcase's sense of fun.
// Landing: "Which box is it in?", tiles about the boxes, a rotating true fact, the search,
// quick pills, a 🎲 random hunt and your recent hunts. Results: every box lights up with its
// hit count, a tapped box opens the spine view, and the books show as list, cover cards
// (cover first, nothing on the art) or Hunt Mode (tick each one off as you pull it).
import { useState, useMemo, useEffect, useRef, Fragment } from "react";
import { Fold } from "@/components/Fold";
import { useMixedFacts } from "@/lib/freshFacts";
import { DATA } from "@/data/data";
import { SortableTable, ColDef } from "@/components/SortableTable";
import { Paginator } from "@/components/Paginator";
import { CoverImage } from "@/components/CoverImage";
import { openTitle } from "@/lib/nav";

const LS_HUNT_FOUND = "brbHuntFound";
const LS_RECENT = "brbBoxHuntRecent_v1";
const LS_DAY = "brbBoxHuntDay_v1";
function loadHuntLS(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(LS_HUNT_FOUND) || "[]")); }
  catch { return new Set(); }
}
type Recent = { field: string; val: string; box: string; pub: string };
function loadRecent(): Recent[] {
  try { const r = JSON.parse(localStorage.getItem(LS_RECENT) || "[]"); return Array.isArray(r) ? r : []; } catch { return []; }
}
const today = () => new Date().toISOString().slice(0, 10);
function loadDay(): number {
  try { const d = JSON.parse(localStorage.getItem(LS_DAY) || "{}"); return d.day === today() ? d.n || 0 : 0; } catch { return 0; }
}

const ALL   = DATA.comics;
const BOXES = DATA.boxes;
type Comic  = (typeof ALL)[number];

const CARD_PAGE = 60;

// ── Helpers ──────────────────────────────────────────────────────────────────
function parseVal(v: string | undefined | null) {
  if (!v || v === "nan") return 0;
  const m = String(v).match(/(\d+(?:\.\d+)?)/);
  return m ? parseFloat(m[1]) : 0;
}
const money = (v: string | undefined | null) => { const n = parseVal(v); return n > 0 ? `$${n % 1 ? n.toFixed(2) : n}` : ""; };
const yes = (v?: string) => (v || "").toUpperCase() === "YES";

function extractVol(title: string): string {
  const m = title.match(/\(Vol\.?\s*(\d+)[^)]*\)/i);
  return m ? `Vol ${m[1]}` : "";
}

function nb(s: string | number): string {
  return String(s || "").trim().replace(/^BOX\s*/i, "").replace(/^0+/, "") || "0";
}

// Deterministic spine color per title (matches BoxVisual)
const ALL_TITLES = Array.from(new Set(ALL.map(c => c.Title))).sort();
const TITLE_COLOR: Record<string, string> = {};
ALL_TITLES.forEach((t, i) => {
  const hue = (i * 137.508) % 360;
  TITLE_COLOR[t] = `hsl(${Math.round(hue)},${60 + (i % 3) * 10}%,${48 + (i % 4) * 5}%)`;
});

// ── Search config ─────────────────────────────────────────────────────────────
const PUBLISHERS_LIST = [...new Set(ALL.map(c => c.Publisher).filter(Boolean))].sort();
const BOXES_LIST      = [...new Set(ALL.map(c => c.Box).filter(Boolean))].sort((a, b) => Number(a) - Number(b));
const SEARCH_FIELDS   = [
  { value:"everything", label:"Anything" },
  { value:"title",      label:"Title" },
  { value:"writer",     label:"Writer" },
  { value:"artist",     label:"Artist" },
  { value:"character",  label:"Character / 1st App" },
  { value:"arc",        label:"Arc / Story" },
  { value:"signer",     label:"Signer" },
  { value:"publisher",  label:"Publisher" },
  { value:"box",        label:"Box #" },
  { value:"keysonly",   label:"⭐ Keys Only" },
  { value:"signedonly", label:"✍ Signed Only" },
];
const QUICK_PILLS = ["Steranko","Falcon","X-Men","Miller","Punisher","Brubaker","Kirby","Denny O'Neil"];

// ── True facts about the boxes (all computed from the data) ──────────────────
const NUM_BOXES = BOXES.filter(b => /\d/.test(b.Num) && b.Comics > 0);
const BIGGEST   = [...NUM_BOXES].sort((a, b) => b.Comics - a.Comics)[0];
const KEYIEST   = [...NUM_BOXES].sort((a, b) => b.Keys - a.Keys)[0];
const SIGNEDEST = [...NUM_BOXES].sort((a, b) => b.Signed - a.Signed)[0];
const SPREAD = (() => {
  const m: Record<string, Set<string>> = {};
  for (const c of ALL) { if (!c.Box) continue; (m[c.Title] ||= new Set()).add(nb(c.Box)); }
  return Object.entries(m).map(([t, s]) => ({ t, n: s.size })).sort((a, b) => b.n - a.n);
})();
const HUNT_TITLES = SPREAD.filter(s => s.n >= 3);
const avgPerBox = NUM_BOXES.length ? Math.round(NUM_BOXES.reduce((s, b) => s + b.Comics, 0) / NUM_BOXES.length) : 0;
const BASE_FACTS: string[] = [
  BIGGEST && `${BIGGEST.Num.replace(/^BOX\s*0*/i, "Box ")} is the fullest box — ${BIGGEST.Comics} books.`,
  KEYIEST && KEYIEST.Keys > 0 && `${KEYIEST.Num.replace(/^BOX\s*0*/i, "Box ")} holds the most keys: ${KEYIEST.Keys}.`,
  SIGNEDEST && SIGNEDEST.Signed > 0 && `${SIGNEDEST.Num.replace(/^BOX\s*0*/i, "Box ")} has the most signed books: ${SIGNEDEST.Signed}.`,
  SPREAD[0] && `${SPREAD[0].t} is scattered across ${SPREAD[0].n} different boxes — the hardest hunt in the house.`,
  SPREAD[1] && `${SPREAD[1].t} lives in ${SPREAD[1].n} boxes.`,
  `The average box holds ${avgPerBox} books.`,
  `${HUNT_TITLES.length.toLocaleString()} titles are split across 3 or more boxes.`,
].filter(Boolean) as string[];

// ── Sub-components ────────────────────────────────────────────────────────────
function BoxBadge({ box }: { box: string }) {
  return <span className="bh-boxbadge">{/^\d+$/.test(box) ? `Box ${box}` : (box || "—").split(" — ")[0]}</span>;
}

function HuntCard({ comic: c, onTitleClick }: { comic: Comic; onTitleClick?: (t: string) => void }) {
  const isKey = yes(c.Key), isSigned = yes(c.Signed);
  const nm = money(c.Value_NM);
  return (
    <div className="bh-card">
      <div className="bh-card-cover"><CoverImage comic={c} width={150} height={225} titleLink={false} style={{ borderRadius: 12, width: "100%", height: "auto", aspectRatio: "2 / 3" }} /></div>
      <div className="bh-card-row"><BoxBadge box={c.Box} />{nm && <span className="bh-nm">{nm}</span>}</div>
      <button className="bh-card-t" onClick={() => onTitleClick?.(c.Title)} title="Show only this title">{c.Title} <span>{c.Issue}</span></button>
      <div className="bh-card-s">{[extractVol(c.Title), c.Year, c.Publisher].filter(Boolean).join(" · ")}</div>
      {(isKey || isSigned) && (
        <div className="bh-chips">
          {isKey && <span className="bh-chip key">★ Key</span>}
          {isSigned && <span className="bh-chip sgd">✍ {c.Signed_By || "Signed"}</span>}
        </div>
      )}
      {isKey && c.Key_Reason && <div className="bh-why">{c.Key_Reason.substring(0, 110)}</div>}
    </div>
  );
}

// ── Main Component ────────────────────────────────────────────────────────────
export default function BoxHunt() {
  const FACTS = useMixedFacts(BASE_FACTS);   // Dec 14: + fresh comic facts
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [searchField, setSearchField] = useState("everything");
  const [searchVal,   setSearchVal]   = useState("");
  const [searchBox,   setSearchBox]   = useState("");
  const [searchPub,   setSearchPub]   = useState("");
  const [searched,    setSearched]    = useState(false);
  const [view,        setView]        = useState<"list"|"card"|"hunt">("card");
  const [cardPage,    setCardPage]    = useState(1);
  const [huntFound,   setHuntFound]   = useState<Set<string>>(() => loadHuntLS());
  const [recent,      setRecent]      = useState<Recent[]>(() => loadRecent());
  const [huntsToday,  setHuntsToday]  = useState<number>(() => loadDay());
  const [factIdx,     setFactIdx]     = useState(() => Math.floor(Math.random() * FACTS.length));

  const [exactTitle,  setExactTitle]   = useState("");
  const [allBoxes,    setAllBoxes]     = useState(false);

  const [selectedBox,  setSelectedBox]  = useState<string | null>(null);
  const [hoveredSpine, setHoveredSpine] = useState<{title:string;issue:string;hit:boolean;isKey:boolean;isSigned:boolean;x:number;y:number}|null>(null);

  const noTextFields = ["keysonly", "signedonly", "publisher", "box"];
  const showTextInput = !noTextFields.includes(searchField);

  useEffect(() => {
    const t = setInterval(() => setFactIdx(i => (i + 1) % FACTS.length), 6500);
    return () => clearInterval(t);
  }, []);

  // ── Filtering ──────────────────────────────────────────────────────────────
  const results = useMemo(() => {
    if (!searched) return [];
    return ALL.filter(c => {
      if (exactTitle && c.Title !== exactTitle) return false;
      if (searchField === "keysonly")   return yes(c.Key);
      if (searchField === "signedonly") return yes(c.Signed);
      if (searchField === "publisher")  return searchPub ? c.Publisher === searchPub : true;
      if (searchField === "box")        return searchBox ? c.Box === searchBox : true;
      const q = searchVal.trim().toLowerCase();
      if (!q) return true;
      if (searchField === "title")     return c.Title.toLowerCase().includes(q);
      if (searchField === "writer")    return (c.Writer || "").toLowerCase().includes(q);
      if (searchField === "artist")    return (c.Artist || "").toLowerCase().includes(q);
      if (searchField === "character") return (c.First_App || "").toLowerCase().includes(q);
      if (searchField === "arc")       return (c.Arc || "").toLowerCase().includes(q);
      if (searchField === "signer")    return (c.Signed_By || "").toLowerCase().includes(q);
      return [c.Title, c.Issue, c.Publisher, c.Writer, c.Artist,
              c.Cover_Artist, c.Signed_By, c.Key_Reason, c.First_App,
              c.Arc, c.Seller_Notes, c.Era, `box ${c.Box}`, c.Terrificon,
             ].join(" ").toLowerCase().includes(q);
    });
  }, [searched, searchField, searchVal, searchBox, searchPub, exactTitle]);

  const matchesByBox = useMemo(() => {
    const m: Record<string, Comic[]> = {};
    for (const c of results) {
      const k = nb(String(c.Box));
      (m[k] ||= []).push(c);
    }
    return m;
  }, [results]);

  // Smallest set of boxes to open: the boxes ranked by hits.
  const topBoxes = useMemo(() => Object.entries(matchesByBox).sort((a, b) => b[1].length - a[1].length), [matchesByBox]);

  const boxComics = useMemo(() => {
    if (!selectedBox) return [];
    const target = nb(selectedBox);
    return ALL.filter(c => nb(String(c.Box)) === target);
  }, [selectedBox]);

  const matchSet = useMemo(() => {
    if (!selectedBox) return new Set<string>();
    return new Set((matchesByBox[nb(selectedBox)] || []).map(c => `${c.Title}|${c.Issue}`));
  }, [selectedBox, matchesByBox]);

  const selectedBoxData    = BOXES.find(b => b.Num === selectedBox);
  const selectedBoxMatches = useMemo(() => {
    if (!selectedBox) return [];
    return (matchesByBox[nb(selectedBox)] || []).slice().sort((a, b) => parseVal(a.Issue) - parseVal(b.Issue));
  }, [selectedBox, matchesByBox]);

  const cardSlice = useMemo(() => {
    const start = (cardPage - 1) * CARD_PAGE;
    return results.slice(start, start + CARD_PAGE);
  }, [results, cardPage]);

  const resultValue = useMemo(() => results.reduce((s, c) => s + parseVal(c.Value_NM), 0), [results]);
  const resultKeys = useMemo(() => results.filter(c => yes(c.Key)).length, [results]);
  const foundCount = useMemo(() => results.filter(c => huntFound.has(`${c.Title}|||${c.Issue}|||${c.Box}`)).length, [results, huntFound]);

  const cols = useMemo<ColDef<Comic>[]>(() => [
    { key:"box",    label:"Box",       defaultWidth:70,  sort:(a,b)=>Number(a.Box)-Number(b.Box),          cell:r=><BoxBadge box={r.Box} /> },
    { key:"title",  label:"Title",     defaultWidth:220, sort:(a,b)=>a.Title.localeCompare(b.Title),
      cell:r=><button className="title-link" onClick={e=>{e.stopPropagation();setExactTitle(r.Title);}}>{r.Title}</button> },
    { key:"issue",  label:"#",         defaultWidth:55,  sort:(a,b)=>parseVal(a.Issue)-parseVal(b.Issue),  cell:r=><span className="lt-sub">{r.Issue}</span> },
    { key:"vol",    label:"Vol",       defaultWidth:58,  sort:(a,b)=>extractVol(a.Title).localeCompare(extractVol(b.Title)), cell:r=><span className="lt-sub">{extractVol(r.Title)||"—"}</span> },
    { key:"pub",    label:"Publisher", defaultWidth:100, sort:(a,b)=>a.Publisher.localeCompare(b.Publisher), cell:r=><span className="lt-sub">{r.Publisher}</span> },
    { key:"writer", label:"Writer",    defaultWidth:130, sort:(a,b)=>a.Writer.localeCompare(b.Writer),     cell:r=><span className="lt-sub">{r.Writer||"—"}</span> },
    { key:"key",    label:"Key",       defaultWidth:55,  sort:(a,b)=>a.Key.localeCompare(b.Key),           cell:r=>yes(r.Key)?<span className="badge bkey" style={{fontSize:"0.875rem"}}>KEY</span>:null },
    { key:"nm",     label:"NM Value",  defaultWidth:90,  sort:(a,b)=>parseVal(a.Value_NM)-parseVal(b.Value_NM), cell:r=><span className="lt-val">{money(r.Value_NM) || "—"}</span> },
    { key:"vf",     label:"VF Value",  defaultWidth:90,  sort:(a,b)=>parseVal(a.Value_VF)-parseVal(b.Value_VF), cell:r=><span className="lt-vf">{money(r.Value_VF) || "—"}</span> },
    { key:"year",   label:"Year",      defaultWidth:65,  sort:(a,b)=>parseVal(a.Year)-parseVal(b.Year),   cell:r=><span className="lt-sub">{r.Year}</span> },
    { key:"signed", label:"Signed",    defaultWidth:90,  sort:(a,b)=>a.Signed.localeCompare(b.Signed),    cell:r=>yes(r.Signed)?<span className="lt-sub" style={{color:"var(--gold)"}}>✍ {r.Signed_By||"Yes"}</span>:null },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], []);

  useEffect(() => {
    try { localStorage.setItem(LS_HUNT_FOUND, JSON.stringify([...huntFound])); } catch { /* private mode */ }
  }, [huntFound]);

  function toggleHuntFound(key: string) {
    setHuntFound(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }

  function remember(r: Recent) {
    const label = describe(r);
    if (!label) return;
    setRecent(prev => {
      const next = [r, ...prev.filter(p => describe(p) !== label)].slice(0, 6);
      try { localStorage.setItem(LS_RECENT, JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
    setHuntsToday(n => {
      const v = n + 1;
      try { localStorage.setItem(LS_DAY, JSON.stringify({ day: today(), n: v })); } catch { /* ignore */ }
      return v;
    });
  }

  function run(r: Recent) {
    setSearchField(r.field); setSearchVal(r.val); setSearchBox(r.box); setSearchPub(r.pub);
    setSearched(true); setCardPage(1); setSelectedBox(null); setExactTitle("");
    remember(r);
  }

  const doSearch = () => run({ field: searchField, val: searchVal, box: searchBox, pub: searchPub });
  const doQuickPill = (term: string) => run({ field: "everything", val: term, box: "", pub: "" });
  function randomHunt() {
    const pick = HUNT_TITLES[Math.floor(Math.random() * HUNT_TITLES.length)];
    if (!pick) return;
    run({ field: "title", val: pick.t, box: "", pub: "" });
    setExactTitle(pick.t);
  }

  function clearSearch() {
    setSearchField("everything"); setSearchVal(""); setSearchPub(""); setSearchBox("");
    setSearched(false); setCardPage(1); setSelectedBox(null); setExactTitle("");
    setTimeout(() => searchInputRef.current?.focus(), 0);
  }

  return (
    <div className="bh-wrap">
      <style>{CSS}</style>

      {/* ── Header ── */}
      <div className="bh-top">
        <div className="bh-eyebrow">Box Hunt</div>
        <h1 className="bh-h1">Which box is it in?</h1>
        <p className="bh-lede">Search the collection and every box lights up with its hits — open the busiest box first, then tick books off in Hunt Mode as you pull them.</p>
      </div>

      <Fold id="bh-overview" title="Overview" meta={`${ALL.length.toLocaleString()} books · ${NUM_BOXES.length} boxes`}>
      <div className="bh-tiles">
        <div className="bh-card-plain bh-tile"><b>{ALL.length.toLocaleString()}</b><span>books</span></div>
        <div className="bh-card-plain bh-tile"><b>{NUM_BOXES.length}</b><span>boxes</span></div>
        <div className="bh-card-plain bh-tile"><b>{avgPerBox}</b><span>books per box</span></div>
        <div className="bh-card-plain bh-tile"><b>{huntsToday}</b><span>hunts today</span></div>
      </div>

      <button className="bh-fact" onClick={() => setFactIdx(i => (i + 1) % FACTS.length)} title="Next fact">
        <span className="bh-fact-eye">Did you know</span>
        <span className="bh-fact-t" key={factIdx}>{FACTS[factIdx % FACTS.length]}</span>
        <span className="bh-fact-n">tap for another</span>
      </button>
      </Fold>

      {/* ── Search ── */}
      <section className="bh-card-plain bh-search">
        <div className="bh-row">
          <select className="bh-select" value={searchField}
            onChange={e => { setSearchField(e.target.value); setSearchVal(""); setSearchBox(""); setSearchPub(""); }}>
            {SEARCH_FIELDS.map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
          </select>

          {showTextInput && (
            <input
              ref={searchInputRef}
              className="bh-in"
              autoFocus
              placeholder={
                searchField === "writer"    ? "e.g. Tom King, Grant Morrison…" :
                searchField === "artist"    ? "e.g. Jim Lee, Andy Kubert…" :
                searchField === "character" ? "e.g. Miles Morales, Storm…" :
                searchField === "arc"       ? "e.g. Batman and Son, Krakoa…" :
                searchField === "signer"    ? "e.g. Skottie Young, Tom King…" :
                searchField === "title"     ? "e.g. Batman, Black Panther…" :
                "title, writer, artist, character, arc, signer…"
              }
              value={searchVal}
              onChange={e => setSearchVal(e.target.value)}
              onKeyDown={e => e.key === "Enter" && doSearch()}
            />
          )}

          {searchField === "publisher" && (
            <select className="bh-select bh-grow" value={searchPub} onChange={e => setSearchPub(e.target.value)}>
              <option value="">Choose publisher…</option>
              {PUBLISHERS_LIST.map(p => <option key={p} value={p}>{p}</option>)}
            </select>
          )}

          {searchField === "box" && (
            <select className="bh-select bh-grow" value={searchBox} onChange={e => setSearchBox(e.target.value)}>
              <option value="">Choose box…</option>
              {BOXES_LIST.map(b => <option key={b} value={b}>{/^\d+$/.test(b) ? `Box ${b}` : b}</option>)}
            </select>
          )}

          <button className="bh-btn bh-primary" onClick={doSearch}>Hunt →</button>
          {searched && <button className="bh-btn bh-ghost" onClick={clearSearch}>Clear</button>}
        </div>

        <div className="bh-pills">
          {QUICK_PILLS.map(term => <button key={term} className="bh-pill" onClick={() => doQuickPill(term)}>{term}</button>)}
          <button className="bh-pill gold" onClick={() => run({ field: "keysonly", val: "", box: "", pub: "" })}>⭐ All keys</button>
          <button className="bh-pill green" onClick={() => run({ field: "signedonly", val: "", box: "", pub: "" })}>✍ All signed</button>
          <button className="bh-pill dark" onClick={randomHunt} title="A title split across 3+ boxes">🎲 Random hunt</button>
        </div>

        {recent.length > 0 && (
          <div className="bh-recent">
            <span>Recent:</span>
            {recent.map(r => <button key={describe(r)} className="bh-pill ghost" onClick={() => run(r)}>{describe(r)}</button>)}
          </div>
        )}
      </section>

      {/* ── Exact title filter ── */}
      {exactTitle && (
        <div className="bh-exact">
          <span>Only: <b>{exactTitle}</b></span>
          <button className="bh-pill ghost" onClick={() => openTitle(exactTitle)}>Title page ↗</button>
          <button className="bh-pill ghost" onClick={() => setExactTitle("")}>✕ Show all results</button>
        </div>
      )}

      {/* ── Results summary + view toggle ── */}
      {searched && (
        <div className="bh-sumrow">
          {results.length === 0 ? <div className="bh-muted">No results — try a different search.</div> : (
            <div className="bh-sumstats">
              <div><b>{results.length.toLocaleString()}</b><span>{results.length === 1 ? "book" : "books"}</span></div>
              <div><b>{topBoxes.length}</b><span>{topBoxes.length === 1 ? "box" : "boxes"} to open</span></div>
              <div><b>{resultKeys}</b><span>keys</span></div>
              {resultValue > 0 && <div><b>${Math.round(resultValue).toLocaleString()}</b><span>NM value</span></div>}
            </div>
          )}
          {results.length > 0 && (
            <div className="bh-seg">
              {([["card","Covers"],["list","List"],["hunt","✓ Hunt Mode"]] as const).map(([v, label]) => (
                <button key={v} className={view === v ? "on" : ""} onClick={() => setView(v)}>{label}</button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ── Open these first ── */}
      {searched && topBoxes.length > 1 && (
        <div className="bh-first">
          <span>Open first:</span>
          {topBoxes.slice(0, 5).map(([k, l]) => {
            const b = BOXES.find(x => nb(x.Num) === k);
            return <button key={k} className="bh-pill" onClick={() => b && setSelectedBox(b.Num)}>{/^\d+$/.test(k) ? `Box ${k}` : k} · {l.length}</button>;
          })}
        </div>
      )}

      {/* ── Box hit grid ── */}
      {searched && results.length > 0 && (
        <div className="bh-sec">
          <div className="bh-sec-hd"><h3>Where they live</h3><button className="bh-link" onClick={() => setAllBoxes(v => !v)}>{allBoxes ? "Only boxes with hits" : `Show all ${BOXES.length} boxes`}</button></div>
          <div className="bh-boxes">
            {BOXES.filter(b => allBoxes || matchesByBox[nb(b.Num)]?.length).map(b => {
              const hitCount = matchesByBox[nb(b.Num)]?.length || 0;
              const isHit = hitCount > 0;
              const isSelected = selectedBox === b.Num;
              return (
                <button key={b.Num}
                  disabled={!isHit}
                  onClick={() => setSelectedBox(isSelected ? null : b.Num)}
                  className={`bh-box${isHit ? " hit" : ""}${isSelected ? " sel" : ""}`}>
                  <b>{isHit ? hitCount : b.Comics}</b>
                  <span>{b.Num.replace(/^BOX\s*0*/i, "Box ")}</span>
                  {isHit && <em>{hitCount === 1 ? "1 hit" : `${hitCount} hits`}</em>}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* ── Selected box dig view ── */}
      {selectedBox && selectedBoxData && (
        <div className="bh-sec">
          <div className="bh-card-plain bh-dig">
            <div className="bh-dig-l">
              <div className="bh-dig-n">{selectedBoxData.Num.replace(/^BOX\s*0*/i, "Box ")}</div>
              <div className="bh-dig-lbl">{selectedBoxData.Label.replace(/^Box \d+ — /i, "")}</div>
              <div className="bh-muted">{selectedBoxData.YearRange}{selectedBoxData.Location ? ` · ${selectedBoxData.Location}` : ""}</div>
            </div>
            <div className="bh-sumstats">
              <div><b>{selectedBoxMatches.length}</b><span>matches</span></div>
              <div><b>{boxComics.length}</b><span>in the box</span></div>
            </div>
            <button className="bh-btn bh-ghost" onClick={() => setSelectedBox(null)}>Close ✕</button>
          </div>

          <div className="bh-spinebox">
            <div className="bh-spines">
              {boxComics.map((c, i) => {
                const hit = matchSet.has(`${c.Title}|${c.Issue}`);
                const isKey = yes(c.Key), isSigned = yes(c.Signed);
                return (
                  <div key={i}
                    onMouseEnter={e => { const r = e.currentTarget.getBoundingClientRect(); setHoveredSpine({title:c.Title,issue:c.Issue,hit,isKey,isSigned,x:r.left+r.width/2,y:r.top}); }}
                    onMouseLeave={() => setHoveredSpine(null)}
                    style={{
                      width: hit ? 7 : 5,
                      height: isKey ? 170 : 140,
                      background: hit ? "#ff3b30" : TITLE_COLOR[c.Title] || "#888",
                      opacity: hit ? 1 : 0.35,
                      borderTop: isKey ? `3px solid ${hit ? "#ff9f9f" : "#d4a800"}` : undefined,
                      boxShadow: isSigned ? "inset 2px 0 0 #22c55e" : undefined,
                      borderRadius: "1px 1px 0 0", flexShrink: 0, cursor: "crosshair",
                    }}
                  />
                );
              })}
            </div>
          </div>
          <div className="bh-legend">
            <span><i style={{ background: "#ff3b30", width: 7 }} />your match (wider)</span>
            <span><i style={{ background: "#888", opacity: .35 }} />rest of the box</span>
            <span><i style={{ background: "#d4a800" }} />key (taller)</span>
            <span>hover a spine for its title</span>
          </div>

          <div className="bh-sec-hd" style={{ marginTop: 18 }}><h3>{selectedBoxMatches.length} in this box</h3><span>in issue order</span></div>
          <div className="bh-grid">
            {selectedBoxMatches.map((c, i) => <HuntCard key={i} comic={c} onTitleClick={setExactTitle} />)}
          </div>
        </div>
      )}

      {/* ── Hunt Mode ── */}
      {searched && results.length > 0 && view === "hunt" && (
        <div className="bh-sec">
          <div className="bh-card-plain bh-progress">
            <div className="bh-progress-hd">
              <span>Hunt progress</span>
              <b>{foundCount} / {results.length} pulled</b>
            </div>
            <div className="bh-bar"><span style={{ width: `${(foundCount / results.length) * 100}%` }} /></div>
            {huntFound.size > 0 && <button className="bh-pill ghost" onClick={() => setHuntFound(new Set())}>Reset</button>}
          </div>

          {topBoxes.map(([boxNum, boxMatches]) => {
            const sorted = [...boxMatches].sort((a, b) => parseVal(a.Issue) - parseVal(b.Issue));
            const doneInBox = sorted.filter(c => huntFound.has(`${c.Title}|||${c.Issue}|||${c.Box}`)).length;
            return (
              <div key={boxNum} className="bh-huntbox">
                <div className="bh-huntbox-hd">
                  <b>{/^\d+$/.test(boxNum) ? `Box ${boxNum}` : boxNum}</b>
                  <span>{doneInBox}/{sorted.length} pulled</span>
                  <div className="bh-bar thin"><span style={{ width: `${(doneInBox / sorted.length) * 100}%` }} /></div>
                </div>
                <div className="bh-huntlist">
                  {sorted.map((c, i) => {
                    const huntKey = `${c.Title}|||${c.Issue}|||${c.Box}`;
                    const found = huntFound.has(huntKey);
                    const isKey = yes(c.Key), isSigned = yes(c.Signed);
                    return (
                      <button key={i} className={`bh-hunt${found ? " done" : ""}${isKey ? " key" : ""}`} onClick={() => toggleHuntFound(huntKey)}>
                        <span className="bh-check">{found ? "✓" : ""}</span>
                        <span className="bh-hunt-cov"><CoverImage comic={c} width={40} height={60} titleLink={false} style={{ borderRadius: 6 }} /></span>
                        <span className="bh-hunt-body">
                          <span className="bh-hunt-t">{c.Title} <em>{c.Issue}</em></span>
                          <span className="bh-hunt-s">{[c.Year, c.Publisher, c.Writer].filter(Boolean).join(" · ")}</span>
                          {isKey && c.Key_Reason && <span className="bh-hunt-k">★ {c.Key_Reason.slice(0, 100)}</span>}
                        </span>
                        <span className="bh-hunt-r">
                          {isKey && <span className="bh-chip key">★ Key</span>}
                          {isSigned && <span className="bh-chip sgd">✍</span>}
                          {money(c.Value_NM) && <span className="bh-nm">{money(c.Value_NM)}</span>}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ── Results — list ── */}
      {searched && results.length > 0 && view === "list" && !selectedBox && (
        <SortableTable rows={results} cols={cols} rowKey={(_r, i) => String(i)}
          pageSize={100} defaultSortKey="box"
          expandCell={c => (
            <div>
              <div style={{ display:"flex", gap:20, flexWrap:"wrap" }}>
                {c.Arc        && <div className="dr"><span className="dl">Arc</span><span className="dv">{c.Arc}</span></div>}
                {c.Key_Reason && <div className="dr"><span className="dl">Key</span><span className="dv" style={{color:"var(--gold)"}}>{c.Key_Reason}</span></div>}
                {c.First_App  && <div className="dr"><span className="dl">1st App</span><span className="dv">{c.First_App}</span></div>}
                {yes(c.Signed) && c.Signed_By && <div className="dr"><span className="dl">Signed By</span><span className="dv">{c.Signed_By}</span></div>}
              </div>
              {c.Story_Pitch && <div style={{ marginTop:6, color:"var(--muted2)", fontSize:"0.875rem", lineHeight:1.5 }}>{c.Story_Pitch.substring(0,200)}</div>}
            </div>
          )}
        />
      )}

      {/* ── Results — covers ── */}
      {searched && results.length > 0 && view === "card" && !selectedBox && (
        <>
          <div className="bh-grid">
            {cardSlice.map((c, i) => <HuntCard key={i} comic={c} onTitleClick={setExactTitle} />)}
          </div>
          <Paginator
            total={results.length} page={cardPage} pageSize={CARD_PAGE}
            pageCount={Math.ceil(results.length / CARD_PAGE)}
            onChange={p => { setCardPage(p); window.scrollTo({top:0,behavior:"smooth"}); }}
          />
        </>
      )}

      {searched && results.length > 0 && selectedBox && view !== "hunt" && (
        <Fragment>
          <div className="bh-muted" style={{ textAlign: "center", marginTop: 8 }}>
            Close the box to see all {results.length.toLocaleString()} results again.
          </div>
        </Fragment>
      )}

      {/* Empty state */}
      {!searched && (
        <div className="bh-empty">
          <div className="bh-empty-ico">📦</div>
          <div className="bh-empty-t">What are you hunting?</div>
          <div className="bh-muted">Type a title, creator or character, tap a quick pill, or roll 🎲 for a title that's scattered across boxes.</div>
        </div>
      )}

      {hoveredSpine && (
        <div className="bh-tip" style={{ left: hoveredSpine.x, top: hoveredSpine.y - 6 }}>
          <div style={{ color: hoveredSpine.hit ? "#ff9f9f" : "#e8e4de" }}>
            {hoveredSpine.hit && <span style={{ marginRight: 6 }}>← match</span>}
            {hoveredSpine.title}
          </div>
          <div style={{ color: "#aaa" }}>
            #{String(hoveredSpine.issue).replace(/^#/, "")}
            {hoveredSpine.isKey    && <span style={{ color: "#fbbf24", marginLeft: 4 }}>★ key</span>}
            {hoveredSpine.isSigned && <span style={{ color: "#22c55e", marginLeft: 4 }}>✍ signed</span>}
          </div>
        </div>
      )}
    </div>
  );
}

function describe(r: Recent): string {
  if (r.field === "keysonly") return "⭐ All keys";
  if (r.field === "signedonly") return "✍ All signed";
  if (r.field === "publisher") return r.pub ? `Publisher: ${r.pub}` : "";
  if (r.field === "box") return r.box ? (/^\d+$/.test(r.box) ? `Box ${r.box}` : r.box) : "";
  const v = r.val.trim();
  if (!v) return "";
  const f = SEARCH_FIELDS.find(x => x.value === r.field);
  return r.field === "everything" || r.field === "title" ? v : `${f?.label}: ${v}`;
}

const CSS = `
.bh-wrap{max-width:1200px;margin:0 auto;padding:22px 16px 60px;color:#1d1d1f;background:#f5f5f7;min-height:100%;box-sizing:border-box}
.bh-top{margin-bottom:16px}
.bh-eyebrow{font-size:.72rem;font-weight:800;letter-spacing:2px;text-transform:uppercase;color:#86868b}
.bh-h1{margin:4px 0 6px;font-size:clamp(1.8rem,5vw,2.6rem);font-weight:800;letter-spacing:-.03em;line-height:1.05}
.bh-lede{margin:0;max-width:640px;color:#6e6e73;font-size:.95rem;line-height:1.5}
.bh-muted{color:#86868b;font-size:.85rem;line-height:1.5}
.bh-card-plain{background:#fff;border-radius:18px;box-shadow:0 4px 16px rgba(0,0,0,.05)}
.bh-tiles{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin-bottom:14px}
.bh-tile{padding:16px 14px;min-width:0}
.bh-tile b{display:block;font-size:1.7rem;font-weight:800;letter-spacing:-.02em}
.bh-tile span{font-size:.8rem;color:#86868b}
.bh-fact{all:unset;cursor:pointer;box-sizing:border-box;display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;width:100%;padding:12px 16px;margin-bottom:16px;border-radius:16px;background:linear-gradient(100deg,#1d1d1f,#3a3a5a);color:#fff}
.bh-fact-eye{font-size:.66rem;font-weight:800;letter-spacing:2px;text-transform:uppercase;color:#fde68a}
.bh-fact-t{flex:1;min-width:0;font-size:.95rem;overflow-wrap:anywhere;animation:bh-rise .5s cubic-bezier(.2,.8,.2,1)}
.bh-fact-n{font-size:.72rem;color:#a1a1aa}
@keyframes bh-rise{from{transform:translateY(8px);opacity:0}to{transform:none;opacity:1}}
.bh-search{padding:16px;margin-bottom:16px}
.bh-row{display:flex;flex-wrap:wrap;gap:8px}
.bh-select,.bh-in{font:inherit;font-size:.95rem;padding:11px 16px;border-radius:999px;border:1px solid rgba(0,0,0,.1);background:#f5f5f7;color:#1d1d1f;min-width:0;max-width:100%;box-sizing:border-box}
.bh-in{flex:1 1 220px}
.bh-grow{flex:1 1 200px}
.bh-in:focus,.bh-select:focus{outline:none;border-color:#1d1d1f;background:#fff}
.bh-btn{border:none;border-radius:999px;padding:11px 18px;font:inherit;font-weight:700;font-size:.9rem;cursor:pointer;transition:transform .15s}
.bh-btn:hover{transform:translateY(-1px)}
.bh-primary{background:#1d1d1f;color:#fff}
.bh-ghost{background:rgba(0,0,0,.06);color:#1d1d1f}
.bh-pills,.bh-recent,.bh-first{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-top:12px}
.bh-recent>span,.bh-first>span{font-size:.78rem;color:#86868b;font-weight:600}
.bh-first{margin:0 0 14px}
.bh-pill{border:1px solid rgba(0,0,0,.08);background:#fff;color:#1d1d1f;border-radius:999px;padding:5px 12px;font:inherit;font-size:.8rem;font-weight:600;cursor:pointer;max-width:100%;overflow-wrap:anywhere;text-align:left}
.bh-pill:hover{background:#1d1d1f;color:#fff}
.bh-pill.gold{background:#fff8e6;border-color:#fde68a;color:#7c5a00}
.bh-pill.green{background:#ecfdf3;border-color:#bbf7d0;color:#15803d}
.bh-pill.dark{background:#1d1d1f;color:#fde68a}
.bh-pill.ghost{background:#f5f5f7}
.bh-exact{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:12px;font-size:.9rem;overflow-wrap:anywhere}
.bh-sumrow{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;margin-bottom:14px}
.bh-sumstats{display:flex;flex-wrap:wrap;gap:8px}
.bh-sumstats div{background:#fff;border-radius:14px;padding:8px 14px;min-width:70px;box-shadow:0 2px 8px rgba(0,0,0,.04)}
.bh-sumstats b{display:block;font-size:1.25rem;font-weight:800;letter-spacing:-.01em}
.bh-sumstats span{font-size:.72rem;color:#86868b}
.bh-seg{display:inline-flex;background:rgba(0,0,0,.06);border-radius:999px;padding:3px;gap:2px;max-width:100%;flex-wrap:wrap}
.bh-seg button{border:none;background:none;border-radius:999px;padding:7px 14px;font:inherit;font-size:.82rem;font-weight:600;color:#6e6e73;cursor:pointer}
.bh-seg button.on{background:#fff;color:#1d1d1f;box-shadow:0 2px 6px rgba(0,0,0,.1)}
.bh-sec{margin-bottom:24px}
.bh-sec-hd{display:flex;justify-content:space-between;align-items:baseline;gap:8px;flex-wrap:wrap;margin-bottom:10px}
.bh-sec-hd h3{margin:0;font-size:1.1rem;font-weight:700}
.bh-sec-hd span{font-size:.8rem;color:#86868b}
.bh-link{border:none;background:none;padding:0;font:inherit;font-size:.8rem;font-weight:600;color:#0066cc;cursor:pointer}
.bh-boxes{display:grid;grid-template-columns:repeat(auto-fill,minmax(78px,1fr));gap:8px}
.bh-box{all:unset;box-sizing:border-box;display:flex;flex-direction:column;align-items:center;gap:1px;padding:10px 4px;border-radius:14px;background:#fff;opacity:.3;text-align:center;min-width:0}
.bh-box b{font-size:1rem;font-weight:800}
.bh-box span{font-size:.7rem;color:#86868b;overflow-wrap:anywhere}
.bh-box em{font-style:normal;font-size:.66rem;font-weight:700;color:#ff3b30}
.bh-box.hit{opacity:1;cursor:pointer;box-shadow:0 0 0 2px #ff3b30 inset;transition:transform .15s}
.bh-box.hit b{color:#ff3b30}
.bh-box.hit:hover{transform:translateY(-3px)}
.bh-box.sel{background:#ff3b30;box-shadow:0 8px 20px rgba(255,59,48,.35)}
.bh-box.sel b,.bh-box.sel span,.bh-box.sel em{color:#fff}
.bh-dig{display:flex;flex-wrap:wrap;gap:14px;align-items:center;padding:16px 18px;margin-bottom:12px}
.bh-dig-l{flex:1 1 220px;min-width:0}
.bh-dig-n{font-size:1.6rem;font-weight:800;letter-spacing:-.02em}
.bh-dig-lbl{font-weight:700;color:#3a3a3c;overflow-wrap:anywhere}
.bh-spinebox{background:#f0ede8;border-radius:14px;padding:16px 14px 0;overflow-x:auto;box-shadow:inset 0 -10px 0 #d4d0c8}
.bh-spines{display:flex;gap:1px;align-items:flex-end;min-width:max-content;padding-bottom:10px}
.bh-legend{display:flex;flex-wrap:wrap;gap:6px 16px;margin-top:8px;font-size:.75rem;color:#86868b}
.bh-legend i{display:inline-block;width:5px;height:12px;margin-right:5px;vertical-align:middle;border-radius:1px}
.bh-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:16px}
.bh-card{display:flex;flex-direction:column;gap:4px;min-width:0;animation:bh-rise .4s both}
.bh-card-cover{transition:transform .2s}
.bh-card-cover:hover{transform:translateY(-4px) rotate(-1deg)}
.bh-card-cover>div,.bh-card-cover img{box-shadow:0 10px 24px rgba(0,0,0,.16)}
.bh-card-row{display:flex;justify-content:space-between;align-items:center;gap:6px;margin-top:6px}
.bh-boxbadge{font-size:.72rem;font-weight:800;background:#1d1d1f;color:#fff;border-radius:999px;padding:2px 9px;white-space:nowrap}
.bh-nm{font-size:.78rem;font-weight:700;color:#15803d}
.bh-card-t{all:unset;cursor:pointer;font-weight:700;font-size:.88rem;line-height:1.25;overflow-wrap:anywhere}
.bh-card-t span{color:#ff3b30}
.bh-card-t:hover{text-decoration:underline}
.bh-card-s{font-size:.74rem;color:#86868b;overflow-wrap:anywhere}
.bh-chips{display:flex;flex-wrap:wrap;gap:4px}
.bh-chip{font-size:.68rem;font-weight:700;border-radius:999px;padding:2px 8px;overflow-wrap:anywhere}
.bh-chip.key{background:#fff8e6;color:#7c5a00;border:1px solid #fde68a}
.bh-chip.sgd{background:#ecfdf3;color:#15803d;border:1px solid #bbf7d0}
.bh-why{font-size:.72rem;color:#7c5a00;line-height:1.35}
.bh-progress{padding:14px 16px;margin-bottom:14px;display:flex;flex-direction:column;gap:8px;align-items:flex-start}
.bh-progress-hd{display:flex;justify-content:space-between;width:100%;gap:8px;font-size:.82rem}
.bh-progress-hd span{color:#86868b;font-weight:600}
.bh-progress-hd b{color:#15803d}
.bh-bar{width:100%;height:8px;border-radius:999px;background:#e8e8ed;overflow:hidden}
.bh-bar span{display:block;height:100%;background:linear-gradient(90deg,#34c759,#30d158);border-radius:999px;transition:width .3s}
.bh-bar.thin{height:4px;flex:1;min-width:40px}
.bh-huntbox{margin-bottom:18px}
.bh-huntbox-hd{display:flex;align-items:center;gap:10px;margin-bottom:8px}
.bh-huntbox-hd b{font-size:1rem;font-weight:800}
.bh-huntbox-hd span{font-size:.78rem;color:#86868b;white-space:nowrap}
.bh-huntlist{display:flex;flex-direction:column;gap:6px}
.bh-hunt{all:unset;box-sizing:border-box;cursor:pointer;display:flex;align-items:center;gap:10px;padding:8px 12px;border-radius:14px;background:#fff;box-shadow:0 2px 8px rgba(0,0,0,.04);transition:background .15s,opacity .15s;min-width:0}
.bh-hunt.key{box-shadow:0 0 0 1.5px #fde68a inset}
.bh-hunt.done{background:#ecfdf3;opacity:.7}
.bh-hunt.done .bh-hunt-t{text-decoration:line-through;color:#86868b}
.bh-check{width:22px;height:22px;flex-shrink:0;border-radius:50%;border:2px solid #d2d2d7;display:flex;align-items:center;justify-content:center;font-size:.8rem;font-weight:800;color:#fff}
.bh-hunt.done .bh-check{background:#34c759;border-color:#34c759}
.bh-hunt-cov{flex-shrink:0}
.bh-hunt-body{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.bh-hunt-t{font-weight:700;font-size:.88rem;overflow-wrap:anywhere}
.bh-hunt-t em{font-style:normal;color:#ff3b30;margin-left:4px}
.bh-hunt-s{font-size:.74rem;color:#86868b;overflow-wrap:anywhere}
.bh-hunt-k{font-size:.72rem;color:#7c5a00;overflow-wrap:anywhere}
.bh-hunt-r{display:flex;flex-direction:column;align-items:flex-end;gap:3px;flex-shrink:0}
.bh-empty{text-align:center;padding:40px 16px 20px}
.bh-empty-ico{font-size:2.6rem;animation:bh-bob 2.4s ease-in-out infinite}
.bh-empty-t{font-size:1.4rem;font-weight:800;margin:6px 0}
@keyframes bh-bob{0%,100%{transform:translateY(0) rotate(-3deg)}50%{transform:translateY(-6px) rotate(3deg)}}
.bh-tip{position:fixed;transform:translateX(-50%) translateY(-100%);background:rgba(18,18,35,.97);color:#fff;border-radius:8px;padding:5px 10px;font-size:.8rem;z-index:900;pointer-events:none;box-shadow:0 2px 10px rgba(0,0,0,.4);line-height:1.4;white-space:nowrap}
@media (max-width:640px){
  .bh-tiles{grid-template-columns:repeat(2,minmax(0,1fr))}
  .bh-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
  .bh-hunt-k{display:none}
  .bh-select{flex:1 1 100%}
}
`;
