import { useState, useMemo, useCallback, useEffect, useRef } from "react";
import { DATA } from "@/data/data";
import { getCoverSvgUrl, type ComicLike } from "@/utils/coverThumbnails";
import { CoverImage, CoverModal } from "@/components/CoverImage";
import { SortableTable, ColDef } from "@/components/SortableTable";
import { NavPills } from "@/components/NavPills";
import { arcOf, eventOf, arcOwnership, CONF, type ArcComic } from "@/lib/arc";
import { Paginator } from "@/components/Paginator";
import ComicDrawer, { type DrawerComic } from "@/components/ComicDrawer";
import { isSlab, SlabThumb, SlabBadge } from "@/components/Slab";
import { comicFlagKey, loadAllFlags } from "@/lib/comicFlags";
import { downloadClaudeNotes } from "@/lib/exportForClaude";
import { dupeGroups } from "@/lib/dupes";
import { realBoxCount } from "@/lib/boxes";

const CARD_PAGE = 80;
const ALL = DATA.comics;

function parseIssueParts(issue: string): { main: string; legacy: string | null } {
  const m = String(issue || "").match(/^(.*?)\s*\[Legacy\s*#?(\d+)\]\s*$/i);
  if (m) return { main: m[1].trim() || issue, legacy: `Legacy #${m[2]}` };
  return { main: issue, legacy: null };
}
type Comic = (typeof ALL)[number];

const HAS_ARC = ALL.some(c => !!arcOf(c));
const PUBLISHERS = [...new Set(ALL.map(c => c.Publisher).filter(Boolean))].sort();
const ERAS       = [...new Set(ALL.map(c => c.Era).filter(Boolean))].sort();
const PLATFORMS  = [...new Set(ALL.map(c => c.Platform).filter(Boolean))].sort();
const BOXES      = [...new Set(ALL.map(c => c.Box).filter(Boolean))].sort((a,b)=>Number(a)-Number(b));

const CHAR_FAMILIES = [
  { name:"Batman Family",   kw:["Batman","Nightwing","Robin","Batgirl","Red Hood","Batwoman","Catwoman","Joker","Harley Quinn","Gotham","Batwing"], emoji:"🦇" },
  { name:"Superman Family", kw:["Superman","Supergirl","Superboy","Action Comics","Lois Lane","Man of Steel"], emoji:"🦸" },
  { name:"Spider-Man",      kw:["Spider-Man","Spider Man","Amazing Spider","Spectacular Spider","Venom","Carnage","Miles Morales","Spider-Gwen","Silk"], emoji:"🕷️" },
  { name:"X-Men/Mutants",   kw:["X-Men","Uncanny X","New Mutants","X-Force","X-Factor","Excalibur","Wolverine","Deadpool","Cable","Gambit","Krakoa","HoX","PoX"], emoji:"⚡" },
  { name:"Avengers",        kw:["Avengers","Captain America","Iron Man","Thor","Hulk","Black Widow","Hawkeye","Ant-Man","Vision","Scarlet Witch","West Coast"], emoji:"🛡️" },
  { name:"Black Panther",   kw:["Black Panther","Wakanda","Jungle Action","Shuri"], emoji:"🐾" },
  { name:"Justice League",  kw:["Justice League","JLA","Justice Society","JSA"], emoji:"⚖️" },
  { name:"Green Lantern",   kw:["Green Lantern","GL Corps"], emoji:"💚" },
  { name:"Flash Family",    kw:["The Flash","Kid Flash","Impulse"], emoji:"💨" },
  { name:"Titans",          kw:["Teen Titans","Titans","Young Justice"], emoji:"🌟" },
  { name:"Captain America", kw:["Captain America","Sam Wilson: Cap","Steve Rogers"], emoji:"🗡️" },
  { name:"Fantastic Four",  kw:["Fantastic Four","Silver Surfer"], emoji:"4️⃣" },
];

function getFamily(c: Comic): string {
  const hay = `${c.Title} ${c.Arc} ${c.First_App}`.toLowerCase();
  for (const f of CHAR_FAMILIES) {
    if (f.kw.some(k => hay.includes(k.toLowerCase()))) return f.name;
  }
  return "";
}

function normPub(p: string) {
  const u = (p || "").toUpperCase();
  if (u === "DC" || u === "DC COMICS") return "DC";
  if (u === "MARVEL") return "Marvel";
  return p || "Other";
}

function pubColor(p: string) {
  const n = normPub(p);
  if (n === "DC")    return "#1d6fa4";
  if (n === "Marvel") return "#c8102e";
  const u = (p || "").toUpperCase();
  if (u === "IMAGE") return "#f97316";
  if (u === "IDW")   return "#22c55e";
  if (u.includes("DARK HORSE")) return "#7c3aed";
  if (u === "VALIANT") return "#8b2be2";
  return "#6b7280";
}

// Forgiving title match for search: ignores case, spacing, punctuation, "&" vs
// "and", a leading "The", and anything in (parentheses) the user adds — so
// "Batman / Superman: World's Finest #56", "Aliens vs. X-Men (AVX) #2" and
// "The Fury of Firestorm #6" find "Batman/Superman…", "Aliens vs. X-Men" and
// "Fury of Firestorm…" respectively.
function normSearch(s: string) {
  return (s || "").toLowerCase().replace(/\([^)]*\)/g, " ").replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ").trim().replace(/^the /, "");
}

function parseVal(v: string | undefined | null) {
  if (!v || v === "nan") return 0;
  const m = String(v).match(/(\d+(?:\.\d+)?)/);
  return m ? parseFloat(m[1]) : 0;
}

function extractVol(title: string): string {
  const m = title.match(/\(Vol\.?\s*(\d+)[^)]*\)/i);
  return m ? `Vol ${m[1]}` : "";
}

function platClass(p: string) {
  const u = (p || "").toUpperCase();
  if (u.includes("WHATNOT")) return "bwn";
  if (u === "EBAY")    return "beb";
  if (u.includes("HERITAGE")) return "bhe";
  return "bb";
}

function BoxBadge({ box }: { box: string }) {
  return (
    <span style={{ fontSize:"0.875rem", fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", letterSpacing:"1px",
      background:"#7a5c3a18", border:"1.5px solid #7a5c3a", color:"#7a5c3a",
      borderRadius:3, padding:"1px 7px", whiteSpace:"nowrap" }}>Box {box}</span>
  );
}

function CoverThumb({ c, onCoverClick }: { c: Comic; onCoverClick: (comic: Comic, large: string | null) => void }) {
  return (
    <CoverImage
      comic={c}
      width={200}
      height={300}
      titleLink={false}  // the [t|a] capsule sits by the title on this page — one per row
      onClick={(largeUrl) => onCoverClick(c, largeUrl)}
      style={{ width: "100%", height: "auto", aspectRatio: "2 / 3", display: "block", boxShadow: "0 3px 10px rgba(0,0,0,0.18)" }}
    />
  );
}

export default function Everything({
  initBox, initQuery, initPublisher, initKeysOnly, initSignedOnly, initDupesOnly, onNavigate,
}: {
  initBox?: string; initQuery?: string; initPublisher?: string;
  initKeysOnly?: boolean; initSignedOnly?: boolean; initDupesOnly?: boolean;
  onNavigate?: (tab: string, params?: Record<string, string>) => void;
}) {
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [query,       setQuery]      = useState(initQuery    || "");
  const [publisher,   setPub]        = useState(initPublisher || "");
  const [era,         setEra]        = useState("");
  const [platform,    setPlat]       = useState("");
  const [boxFilter,   setBoxFilter]  = useState(initBox      || "");
  const [keysOnly,    setKeysOnly]   = useState(!!initKeysOnly);
  const [signedOnly,  setSignedOnly] = useState(!!initSignedOnly);
  const [slabbedOnly, setSlabbedOnly] = useState(false);
  const [dupesOnly,   setDupesOnly]   = useState(!!initDupesOnly);   // Dec 9: home "Duplicates" card lands here
  const DUPES = useMemo(() => dupeGroups(ALL).rows, []);
  const [yearParenOnly,    setYearParen]   = useState(false);
  const [creatorParenOnly, setCreatorParen] = useState(false);
  const [annualOnly,       setAnnualOnly]   = useState(false);
  const [familyFilter,setFamily]     = useState("");
  const [view,        setView]       = useState<"list"|"card">("list");
  const [searched,    setSearched]   = useState(true);
  const [cardPage,    setCardPage]   = useState(1);
  const [exactTitle,  setExactTitle] = useState("");

  const [drawerComic, setDrawerComic] = useState<DrawerComic | null>(null);
  const [drawerKey,   setDrawerKey]   = useState<string | undefined>(undefined);
  const [flagVersion, setFlagVersion] = useState(0);
  const [coverModal,  setCoverModal]  = useState<{ comic: Comic; large: string | null } | null>(null);

  const flaggedKeys = useMemo(() => {
    const all = loadAllFlags();
    return new Set(Object.keys(all));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flagVersion]);

  const openDrawer = useCallback((c: DrawerComic & { Box?: string }) => {
    setDrawerComic(c);
    setDrawerKey(comicFlagKey(c.Title, c.Issue || "", c.Box || ""));
  }, []);

  // Jump to the Edit Comic page pre-loaded with this exact book.
  const editComic = useCallback((c: Comic) => {
    if (!onNavigate) return;
    const issue = String(c.Issue || "").replace(/^#/, "");
    onNavigate("editcomic", { query: `${c.Title}${issue ? ` #${issue}` : ""}` });
  }, [onNavigate]);

  const cols = useMemo<ColDef<Comic>[]>(() => [
    { key:"cover", label:"", defaultWidth:124, cell: r => (
      <div style={{ padding:"3px 0", display:"flex", flexDirection:"column", alignItems:"center", gap:6 }}>
        <CoverImage
          comic={r}
          width={112}
          height={168}
          titleLink={false}  // the [t|a] capsule sits by the title on this page — one per row
          onClick={largeUrl => setCoverModal({ comic: r, large: largeUrl })}
          style={{ boxShadow:"0 2px 8px rgba(0,0,0,0.18)", borderRadius:4 }}
        />
        {isSlab(r) && <SlabThumb comic={r} size={46} />}
      </div>
    )},
    { key:"title",     label:"Title",     defaultWidth:240, sort:(a,b)=>a.Title.localeCompare(b.Title) || parseVal(a.Issue)-parseVal(b.Issue), cell:r=>{
      const fk = comicFlagKey(r.Title, r.Issue || "", r.Box || "");
      return (
        <span style={{ display:"flex", alignItems:"center", gap:5 }}>
          <span style={{ display:"flex", flexDirection:"column", gap:1 }}>
            <span style={{ display:"flex", alignItems:"center", gap:4 }}>
              <button className="title-link" style={{ fontSize:"1.05rem", fontWeight:700, lineHeight:1.25 }} onClick={e=>{e.stopPropagation();setExactTitle(r.Title||"");setQuery("");setSearched(true);setCardPage(1);}}>
                {r.Title||"Untitled"}
              </button>
              {r.Title && <NavPills comic={r} size="sm" />}
              {onNavigate && r.Title && (
                <button
                  onClick={e=>{e.stopPropagation();editComic(r);}}
                  title="Edit this book's details"
                  style={{ all:"unset", cursor:"pointer", flexShrink:0,
                    fontSize:"0.75rem", fontWeight:700, lineHeight:1,
                    color:"var(--brown)", border:"1px solid var(--brown)", borderRadius:4,
                    padding:"1px 5px" }}
                >e</button>
              )}
            </span>
            {r.Disambig && <span style={{ fontSize:"0.875rem", color:"var(--muted2)", lineHeight:1.2 }}>{r.Disambig}</span>}
          </span>
          {flaggedKeys.has(fk) && <span style={{ fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize:"0.875rem", letterSpacing:"1px", color:"#92400e", background:"#fef3c7", border:"1px solid #fcd34d", borderRadius:3, padding:"1px 5px", flexShrink:0 }}>UPDATE</span>}
        </span>
      );
    }},
    { key:"issue",     label:"Issue #",   defaultWidth:80,  sort:(a,b)=>parseVal(a.Issue)-parseVal(b.Issue), cell:r=>{ const ip=parseIssueParts(r.Issue); return (
      <span className="lt-sub">
        {ip.main}
        {ip.legacy && <span style={{display:"block",fontSize:"0.875rem",color:"var(--muted)",lineHeight:1.2,marginTop:1}}>{ip.legacy}</span>}
      </span>
    ); } },
    { key:"volume",    label:"Vol",       defaultWidth:58,  sort:(a,b)=>Number(a.Volume||0)-Number(b.Volume||0), cell:r=><span className="lt-sub">{r.Volume||"—"}</span> },
    { key:"publisher", label:"Publisher", defaultWidth:100, sort:(a,b)=>a.Publisher.localeCompare(b.Publisher), cell:r=><span className="lt-sub">{r.Publisher}</span> },
    { key:"box",       label:"Box",       defaultWidth:70,  sort:(a,b)=>Number(a.Box)-Number(b.Box), cell:r=>(
      onNavigate
        ? <button onClick={e=>{e.stopPropagation();onNavigate("boxvisual",{box:r.Box});}} style={{all:"unset",cursor:"pointer"}}><BoxBadge box={r.Box} /></button>
        : <BoxBadge box={r.Box} />
    )},
    // Story arc + Fandom crossover event — only when arc data exists in the sheet
    ...(HAS_ARC ? [
      { key:"storyarc", label:"Story Arc", defaultWidth:190, sort:(a: Comic,b: Comic)=>(arcOf(a)?.name||"~").localeCompare(arcOf(b)?.name||"~") || parseVal(a.Issue)-parseVal(b.Issue), cell:(r: Comic)=>{
        const a=arcOf(r); if(!a) return <span style={{color:"var(--muted)"}}>—</span>;
        const c=a.conf?CONF[a.conf]:null; const iss=String(r.Issue).replace(/^#/,"");
        const fin=(a.finale&&a.finale===iss)||(a.length&&a.part===a.length);
        return <span title={c?`${c.label}: ${c.help}`:undefined} style={{display:"inline-flex",alignItems:"center",gap:5,borderRadius:999,padding:"2px 9px",fontSize:"0.78rem",fontWeight:600,background:"var(--surface2)",border:"1px solid var(--border)",whiteSpace:"nowrap",maxWidth:"100%",overflow:"hidden",textOverflow:"ellipsis"}}>
          {c&&<span style={{width:8,height:8,borderRadius:"50%",background:c.color,flexShrink:0}}/>}
          {a.name}{a.part?` · ${a.part}${a.length?`/${a.length}`:""}`:""}{fin?" · finale":""}
        </span>;
      }},
      { key:"event", label:"Event", defaultWidth:150, sort:(a: Comic,b: Comic)=>(eventOf(a)||"~").localeCompare(eventOf(b)||"~"), cell:(r: Comic)=> eventOf(r)
        ? <span style={{borderRadius:999,padding:"2px 9px",fontSize:"0.78rem",fontWeight:600,color:"#1d4ed8",background:"rgba(29,78,216,0.1)",border:"1px solid rgba(29,78,216,0.3)",whiteSpace:"nowrap"}}>{eventOf(r)}</span>
        : <span style={{color:"var(--muted)"}}>—</span> },
    ] as ColDef<Comic>[] : []),
    { key:"writer",    label:"Writer",    defaultWidth:130, sort:(a,b)=>a.Writer.localeCompare(b.Writer), cell:r=> r.Writer && r.Writer!=="nan"
      ? <button className="title-link" onClick={e=>{e.stopPropagation();setQuery(r.Writer);setExactTitle("");setSearched(true);setCardPage(1);}}>{r.Writer}</button>
      : <span className="lt-sub">—</span> },
    { key:"artist",    label:"Artist",    defaultWidth:130, sort:(a,b)=>a.Artist.localeCompare(b.Artist), cell:r=> r.Artist && r.Artist!=="nan"
      ? <button className="title-link" onClick={e=>{e.stopPropagation();setQuery(r.Artist);setExactTitle("");setSearched(true);setCardPage(1);}}>{r.Artist}</button>
      : <span className="lt-sub">—</span> },
    { key:"key",       label:"Key",       defaultWidth:55,  sort:(a,b)=>a.Key.localeCompare(b.Key), cell:r=>r.Key?.toUpperCase()==="YES"?<span className="badge bkey" style={{fontSize:"0.875rem"}}>KEY</span>:null },
    { key:"nm",        label:"NM Value",  defaultWidth:90,  sort:(a,b)=>parseVal(a.Value_NM)-parseVal(b.Value_NM), cell:r=><span className="lt-val">{r.Value_NM && r.Value_NM!=="nan" ? `$${r.Value_NM}` : "—"}</span> },
    { key:"vf",        label:"VF Value",  defaultWidth:90,  sort:(a,b)=>parseVal(a.Value_VF)-parseVal(b.Value_VF), cell:r=>{ const v=r.Value_VF&&r.Value_VF!=="nan"?r.Value_VF.match(/(\d+(?:\.\d+)?)/)?.[1]:""; return <span className="lt-vf">{v?`$${v}`:"—"}</span>; }},
    { key:"platform",  label:"Platform",  defaultWidth:90,  sort:(a,b)=>a.Platform.localeCompare(b.Platform), cell:r=>r.Platform?<span className={`badge ${platClass(r.Platform)}`} style={{fontSize:"0.875rem"}}>{r.Platform}</span>:null },
    { key:"year",      label:"Year",      defaultWidth:65,  sort:(a,b)=>parseVal(a.Year)-parseVal(b.Year), cell:r=><span className="lt-sub">{r.Year}</span> },
    { key:"signed",    label:"Signed",    defaultWidth:90,  sort:(a,b)=>a.Signed.localeCompare(b.Signed), cell:r=>r.Signed?.toUpperCase()==="YES"?<span className="lt-sub" style={{color:"var(--gold)"}}>✍ {r.Signed_By||"Yes"}</span>:null },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [flaggedKeys, editComic]);

  // When parent re-navigates with new params, re-init
  useEffect(() => {
    if (initQuery !== undefined)    setQuery(initQuery || "");
    if (initPublisher !== undefined) setPub(initPublisher || "");
    if (initBox !== undefined)      setBoxFilter(initBox || "");
    setKeysOnly(!!initKeysOnly);
    setSignedOnly(!!initSignedOnly);
    setDupesOnly(!!initDupesOnly);
    setSearched(true); setCardPage(1);
  }, [initBox, initQuery, initPublisher, initKeysOnly, initSignedOnly, initDupesOnly]);

  const results = useMemo(() => {
    if (!searched) return [];
    const q = query.trim().toLowerCase();
    return ALL.filter(c => {
      if (keysOnly   && (c.Key    || "").toUpperCase() !== "YES") return false;
      if (signedOnly && (c.Signed || "").toUpperCase() !== "YES") return false;
      if (slabbedOnly && !isSlab(c)) return false;
      if (dupesOnly && !DUPES.has(c)) return false;
      if (yearParenOnly    && !/\(\d{4}(-\d{4})?\)/.test(c.Title)) return false;
      if (creatorParenOnly && !c.Disambig) return false;
      if (annualOnly && !c.Title.toLowerCase().includes("annual")) return false;
      if (publisher  && c.Publisher !== publisher)  return false;
      if (era        && c.Era !== era)              return false;
      if (platform   && c.Platform !== platform)    return false;
      if (boxFilter  && c.Box !== boxFilter)        return false;
      if (familyFilter && getFamily(c) !== familyFilter) return false;
      if (exactTitle && c.Title !== exactTitle)     return false;
      if (!q) return true;
      // Parse "Title #N" pattern (e.g. "Batman #656", "Wolverine #1")
      const issuePat = q.match(/^(.*?)\s*#(\d+(?:\.\d+)?)\s*$/);
      if (issuePat) {
        const tp = issuePat[1].trim();
        const ip = issuePat[2];
        const tOk = !tp || c.Title.toLowerCase().includes(tp) || normSearch(c.Title).includes(normSearch(tp));
        const iOk = c.Issue.replace(/^#/, "") === ip || c.Issue === ip || String(parseFloat(c.Issue)) === ip;
        return tOk && iOk;
      }
      return [
        c.Title, c.Issue, c.Publisher, c.Writer, c.Artist,
        c.Cover_Artist, c.Signed_By, c.Key_Reason, c.First_App,
        c.Arc, c.Seller_Notes, c.Era, c.Universe, `box ${c.Box}`,
        c.Story_Pitch, c.Imprint, c.Terrificon,
        (c as ArcComic).Story_Arc, (c as ArcComic).Crossover_Event,
      ].join(" ").toLowerCase().includes(q) || (!!normSearch(q) && normSearch(c.Title).includes(normSearch(q)));
    });
  }, [searched, query, publisher, era, platform, boxFilter, keysOnly, signedOnly, slabbedOnly, dupesOnly, DUPES, yearParenOnly, creatorParenOnly, annualOnly, familyFilter, exactTitle]);

  const cardSlice = useMemo(() => {
    const sorted = [...results].sort((a, b) => {
      const t = a.Title.localeCompare(b.Title);
      if (t !== 0) return t;
      return parseVal(a.Issue) - parseVal(b.Issue);
    });
    const start = (cardPage - 1) * CARD_PAGE;
    return sorted.slice(start, start + CARD_PAGE);
  }, [results, cardPage]);

  const handleSearch = useCallback(() => { setSearched(true); setCardPage(1); }, []);
  const handleClear  = useCallback(() => {
    setQuery(""); setPub(""); setEra(""); setPlat(""); setBoxFilter("");
    setKeysOnly(false); setSignedOnly(false); setSlabbedOnly(false); setYearParen(false); setCreatorParen(false); setAnnualOnly(false); setFamily(""); setExactTitle("");
    setCardPage(1);
    setTimeout(() => searchInputRef.current?.focus(), 0);
  }, []);

  const topWriters = useMemo(() => {
    if (results.length === 0) return [];
    const counts: Record<string,number> = {};
    results.forEach(c => { if (c.Writer) counts[c.Writer] = (counts[c.Writer]||0)+1; });
    return Object.entries(counts).sort((a,b)=>b[1]-a[1]).slice(0,8).map(([w])=>w);
  }, [results]);

  const topArtists = useMemo(() => {
    if (results.length === 0) return [];
    const counts: Record<string,number> = {};
    results.forEach(c => { if (c.Artist) counts[c.Artist] = (counts[c.Artist]||0)+1; });
    return Object.entries(counts).sort((a,b)=>b[1]-a[1]).slice(0,8).map(([a])=>a);
  }, [results]);

  const isCreatorSearch = searched && query && results.some(c =>
    c.Writer?.toLowerCase().includes(query.toLowerCase()) ||
    c.Artist?.toLowerCase().includes(query.toLowerCase())
  );

  return (
    <div style={{ maxWidth: "calc(1400px + var(--wide))", margin:"0 auto", padding:"16px 14px 60px" }}>

      {/* ─── Search bar ─── */}
      <div className="filters" style={{ borderRadius:8, marginBottom:10, padding:"9px 14px" }}>
        <div style={{ display:"flex", gap:8, rowGap:6, flexWrap:"wrap", alignItems:"flex-end" }}>

          <div style={{ flex:"1 1 240px", display:"flex", flexDirection:"column", gap:4 }}>
            <label className="filter-label">Search — title, writer, artist, signer, key reason, 1st appearance, arc, notes</label>
            <div style={{ position:"relative" }}>
              <input
                ref={searchInputRef}
                className="search-input"
                value={query}
                onChange={e=>setQuery(e.target.value)}
                onKeyDown={e=>e.key==="Enter"&&handleSearch()}
                placeholder="e.g. Tom King, Damian Wayne, Jim Lee, Wolverine, Carnage, Krakoa…"
                style={{ width:"100%", paddingRight:32 }}
              />
              {query && (
                <button onClick={()=>{setQuery("");searchInputRef.current?.focus();}} style={{ position:"absolute", right:8, top:"50%", transform:"translateY(-50%)", background:"none", border:"none", cursor:"pointer", color:"var(--muted)", fontSize:"0.875rem" }}>×</button>
              )}
            </div>
          </div>

          <div style={{ display:"flex", gap:6, flexWrap:"wrap", alignItems:"flex-end" }}>
            {[
              { label:"Box",       val:boxFilter,   set:setBoxFilter, opts:BOXES },
              { label:"Publisher", val:publisher,   set:setPub,       opts:PUBLISHERS },
              { label:"Character Family", val:familyFilter, set:setFamily, opts:CHAR_FAMILIES.map(cf=>cf.name) },
              { label:"Platform",  val:platform,    set:setPlat,      opts:PLATFORMS },
              { label:"Era",       val:era,         set:setEra,       opts:ERAS },
            ].map(f=>(
              <div key={f.label} style={{ display:"flex", flexDirection:"column", gap:4 }}>
                <label className="filter-label">{f.label}</label>
                <select className="filter-select" value={f.val}
                  onChange={e=>{ f.set(e.target.value); if(f.label==="Character Family"){ setSearched(true); setCardPage(1); } }}
                  style={{ minWidth:90 }}>
                  <option value="">All</option>
                  {f.opts.map(o=><option key={o} value={o}>{f.label==="Box"?`Box ${o}`:o}</option>)}
                </select>
              </div>
            ))}
          </div>

          <div style={{ display:"flex", flexDirection:"column", gap:4 }}>
            <label className="filter-label">Filter</label>
            <div style={{ display:"flex", gap:8 }}>
              <label className="toggle-pill">
                <input type="checkbox" checked={keysOnly} onChange={e=>setKeysOnly(e.target.checked)} />⭐ Keys
              </label>
              <label className="toggle-pill">
                <input type="checkbox" checked={signedOnly} onChange={e=>setSignedOnly(e.target.checked)} />✍ Signed
              </label>
              <label className="toggle-pill">
                <input type="checkbox" checked={slabbedOnly} onChange={e=>{setSlabbedOnly(e.target.checked);setSearched(true);setCardPage(1);}} />🏷️ Slabbed
              </label>
              <label className="toggle-pill" title="Same Title + Issue + Volume + Year in 2+ numbered boxes (CC cover boxes never count)">
                <input type="checkbox" checked={dupesOnly} onChange={e=>{setDupesOnly(e.target.checked);setSearched(true);setCardPage(1);}} />👯 Duplicates
              </label>
              <label className="toggle-pill">
                <input type="checkbox" checked={yearParenOnly} onChange={e=>setYearParen(e.target.checked)} />(YYYY) Year
              </label>
              <label className="toggle-pill">
                <input type="checkbox" checked={creatorParenOnly} onChange={e=>setCreatorParen(e.target.checked)} />(Creator/Arc)
              </label>
              <label className="toggle-pill">
                <input type="checkbox" checked={annualOnly} onChange={e=>setAnnualOnly(e.target.checked)} />📅 Annuals
              </label>
            </div>
          </div>

          <div style={{ display:"flex", flexDirection:"column", gap:4 }}>
            <label className="filter-label" style={{ color:"transparent" }}>.</label>
            <div style={{ display:"flex", gap:8 }}>
              <button className="btn-search" onClick={handleSearch}>Search</button>
              {searched && <button className="btn-clear" onClick={handleClear}>Clear</button>}
            </div>
          </div>
        </div>

      </div>

      {/* Creator chips after search */}
      {searched && isCreatorSearch && (topWriters.length > 0 || topArtists.length > 0) && (
        <div style={{ marginBottom:12, display:"flex", gap:6, flexWrap:"wrap", alignItems:"center" }}>
          {topWriters.length > 0 && <>
            <span style={{ fontSize:"0.875rem", fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", letterSpacing:"1px", color:"var(--muted2)" }}>Writers:</span>
            {topWriters.map(w=>(
              <button key={w} onClick={()=>{ setQuery(w); handleSearch(); }}
                style={{ background:"var(--surface)", border:"1px solid var(--border)", borderRadius:20, padding:"2px 10px", fontSize:"0.875rem", cursor:"pointer", color:"var(--text2)" }}>{w}</button>
            ))}
          </>}
          {topArtists.length > 0 && <>
            <span style={{ fontSize:"0.875rem", fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", letterSpacing:"1px", color:"var(--muted2)", marginLeft:8 }}>Artists:</span>
            {topArtists.map(a=>(
              <button key={a} onClick={()=>{ setQuery(a); handleSearch(); }}
                style={{ background:"var(--surface)", border:"1px solid var(--border)", borderRadius:20, padding:"2px 10px", fontSize:"0.875rem", cursor:"pointer", color:"var(--text2)" }}>{a}</button>
            ))}
          </>}
        </div>
      )}

      {/* Exact title mode badge */}
      {exactTitle && (
        <div style={{ display:"flex", alignItems:"center", gap:8, marginBottom:10,
          background:"#fef2f2", border:"1.5px solid var(--red)", borderRadius:6, padding:"8px 14px" }}>
          <span style={{ fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize:"0.875rem", letterSpacing:"2px", color:"var(--red)" }}>
            TITLE FILTER — EXACT MATCH
          </span>
          <span style={{ fontWeight:700, color:"var(--brown-light)", fontSize:"0.875rem" }}>{exactTitle}</span>
          <button onClick={() => { setExactTitle(""); setSearched(true); }}
            style={{ marginLeft:"auto", background:"none", border:"1px solid var(--red)", borderRadius:4,
              padding:"2px 10px", cursor:"pointer", fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
              fontSize:"0.875rem", letterSpacing:"1.5px", color:"var(--red)" }}>
            CLEAR ✕
          </button>
        </div>
      )}

      {/* Results header */}
      {searched && (
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:12, flexWrap:"wrap", gap:8 }}>
          <div style={{ fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", letterSpacing:"1.5px", fontSize:"0.875rem", color:"var(--muted2)" }}>
            {results.length === 0
              ? "No results — try a different search"
              : <><span style={{ color:"var(--red)", fontSize:"0.875rem" }}>{results.length.toLocaleString()}</span> {results.length===1?"book":"books"} {familyFilter && `· ${familyFilter}`} {exactTitle && `· "${exactTitle}" only`} — {ALL.length.toLocaleString()} total, {realBoxCount(DATA.boxes)} boxes</>
            }
          </div>
          <div style={{ display:"flex", gap:6 }}>
            <button
              onClick={() => downloadClaudeNotes()}
              title="Download all flagged notes as a .txt file for Claude"
              style={{
                fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize:"0.875rem", letterSpacing:"1.5px",
                padding:"5px 13px", border:"1.5px solid #7c3aed",
                background:"none", color:"#7c3aed",
                borderRadius:4, cursor:"pointer",
              }}
            >
              ↓ Export Notes for Claude
            </button>
            {(["list","card"] as const).map(v=>(
              <button key={v} onClick={()=>setView(v)}
                style={{
                  fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize:"0.875rem", letterSpacing:"1.5px",
                  padding:"5px 14px", border:`1.5px solid ${view===v?"var(--red)":"var(--border)"}`,
                  background:view===v?"var(--red)":"var(--surface)", color:view===v?"#fff":"var(--muted2)",
                  borderRadius:4, cursor:"pointer",
                }}>
                {v==="list"?"≡ List":"⊞ Cards"}
              </button>
            ))}
          </div>
        </div>
      )}


      {/* Results — list */}
      {searched && results.length > 0 && view === "list" && (
        <SortableTable rows={results} cols={cols} rowKey={(_r,i)=>String(i)} pageSize={100} defaultSortKey="title" expandCell={c => (
          <div style={{ display:"flex", gap:16, alignItems:"flex-start" }}>
            <CoverImage
              comic={c}
              width={80}
              height={120}
              titleLink={false}  // the [t|a] capsule sits by the title on this page — one per row
              onClick={largeUrl => setCoverModal({ comic: c, large: largeUrl })}
              style={{ flexShrink:0, boxShadow:"0 4px 14px rgba(0,0,0,0.18)", borderRadius:5 }}
            />
            <div style={{ flex:1, minWidth:0 }}>
              <div style={{ display:"flex", gap:20, flexWrap:"wrap" }}>
                {c.Arc       && <div className="dr"><span className="dl">Run / era</span><span className="dv">{c.Arc}</span></div>}
                {(() => { const a = arcOf(c); if (!a) return null; const own = arcOwnership(c, ALL); const cf = a.conf ? CONF[a.conf] : null;
                  return <div className="dr" style={{ flexBasis:"100%" }}><span className="dl">Story arc</span><span className="dv">
                    <b>{a.name}</b>{a.part ? ` · part ${a.part}${a.length ? ` of ${a.length}` : ""}` : ""}{a.finale ? ` · finale #${a.finale}` : ""}
                    {own && own.length ? <> · you own {own.ownedCount} of {own.length}{own.missing.length > 0 && <span style={{ color:"var(--red)", fontWeight:700 }}> · missing {own.missing.map(n => `#${n}`).join(", ")}</span>}</> : null}
                    {cf && <span title={cf.help} style={{ marginLeft:8, display:"inline-flex", alignItems:"center", gap:4, fontSize:"0.8rem" }}><span style={{ width:8, height:8, borderRadius:"50%", background:cf.color }} />{cf.label}</span>}
                    {a.source && <> · <a href={a.source} target="_blank" rel="noopener noreferrer" onClick={e=>e.stopPropagation()} style={{ color:"#4f46e5" }}>Fandom ↗</a></>}
                  </span></div>; })()}
                {eventOf(c) && <div className="dr"><span className="dl">Event</span><span className="dv" style={{ color:"#1d4ed8" }}>{eventOf(c)}</span></div>}
                {(c.Key||"").toUpperCase()==="YES" && c.Key_Reason && <div className="dr"><span className="dl">Key</span><span className="dv" style={{color:"var(--gold)"}}>{c.Key_Reason}</span></div>}
                {c.First_App && <div className="dr"><span className="dl">1st App</span><span className="dv">{c.First_App}</span></div>}
                {(c.Signed||"").toUpperCase()==="YES" && c.Signed_By && <div className="dr"><span className="dl">Signed By</span><span className="dv">{c.Signed_By}</span></div>}
                {c.Terrificon && <div className="dr"><span className="dl">Terrificon</span><span className="dv" style={{color:"#f59e0b"}}>{c.Terrificon}</span></div>}
                {c.Condition && <div className="dr"><span className="dl">Condition</span><span className="dv">{c.Condition}</span></div>}
                {c.Imprint   && <div className="dr"><span className="dl">Imprint</span><span className="dv">{c.Imprint}</span></div>}
              </div>
              {c.Story_Pitch && (
                <div style={{ marginTop:6, color:"var(--muted2)", fontSize:"0.875rem", lineHeight:1.5 }}>{c.Story_Pitch.substring(0,220)}</div>
              )}
              <div style={{ marginTop:10, display:"flex", gap:10, alignItems:"center", flexWrap:"wrap" }}>
                <a href={`https://comicvine.gamespot.com/search/?q=${encodeURIComponent(c.Title + " " + c.Issue)}`} target="_blank" rel="noopener noreferrer"
                  style={{ fontSize:"0.875rem", color:"var(--muted2)", textDecoration:"underline" }}>
                  🔎 Comic Vine
                </a>
                <button
                  onClick={e => { e.stopPropagation(); openDrawer(c); }}
                  style={{ fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize:"0.875rem", letterSpacing:"1.5px", padding:"5px 12px", background:"var(--surface2)", border:"1px solid var(--border)", borderRadius:4, cursor:"pointer", color:"var(--text)" }}
                >
                  Full Details →
                </button>
                {flaggedKeys.has(comicFlagKey(c.Title, c.Issue || "", c.Box || "")) && (
                  <span style={{ fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize:"0.875rem", letterSpacing:"1px", color:"#92400e", background:"#fef3c7", border:"1px solid #fcd34d", borderRadius:3, padding:"2px 8px" }}>
                    UPDATE NEEDED
                  </span>
                )}
              </div>
            </div>
          </div>
        )} />
      )}

      {/* Results — cards */}
      {searched && results.length > 0 && view === "card" && (
        <>
          <div className="ev-card-grid">
            {cardSlice.map((c,i)=>(
              <EverythingCard key={i} comic={c}
                onTitleClick={t=>{setExactTitle(t);setQuery("");setSearched(true);setCardPage(1);}}
                onTitleCovers={onNavigate ? (t=>onNavigate("coverreview",{title:t})) : undefined}
                onEdit={onNavigate ? (()=>editComic(c)) : undefined}
                flagged={flaggedKeys.has(comicFlagKey(c.Title, c.Issue || "", c.Box || ""))}
                onOpenDrawer={() => openDrawer(c)}
                onCoverClick={(comic, large) => setCoverModal({ comic, large })} />
            ))}
          </div>
          <Paginator
            total={results.length} page={cardPage} pageSize={CARD_PAGE}
            pageCount={Math.ceil(results.length/CARD_PAGE)}
            onChange={p=>{ setCardPage(p); window.scrollTo({top:0,behavior:"smooth"}); }}
          />
        </>
      )}

      {searched && results.length === 0 && (
        <div style={{ textAlign:"center", padding:"48px 20px", color:"var(--muted2)", fontSize:"0.875rem" }}>
          <div style={{ fontSize:"1.75rem", marginBottom:8, opacity:0.4 }}>🔍</div>
          No comics found matching those criteria. Try a broader search.
        </div>
      )}

      <ComicDrawer
        comic={drawerComic}
        comicKey={drawerKey}
        onClose={() => setDrawerComic(null)}
        onFlagChange={() => setFlagVersion(v => v + 1)}
      />
      {coverModal && (
        <CoverModal
          comic={coverModal.comic}
          largeUrl={coverModal.large}
          onClose={() => setCoverModal(null)}
        />
      )}
    </div>
  );
}

function EverythingCard({ comic: c, onTitleClick, onTitleCovers, onEdit, flagged, onOpenDrawer, onCoverClick }: {
  comic: Comic;
  onTitleClick?: (title: string) => void;
  onTitleCovers?: (title: string) => void;
  onEdit?: () => void;
  flagged?: boolean;
  onOpenDrawer?: () => void;
  onCoverClick?: (comic: Comic, large: string | null) => void;
}) {
  const isKey    = (c.Key    || "").toUpperCase() === "YES";
  const isSigned = (c.Signed || "").toUpperCase() === "YES";

  return (
    <div className="ev-card" style={{ borderTop: flagged ? "3px solid #d97706" : isKey ? "3px solid #d4a800" : undefined }}>
      <CoverThumb c={c} onCoverClick={onCoverClick ?? ((_c, _l) => {})} />
      <div style={{ marginTop:10 }}>
          <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", marginBottom:4, gap:4 }}>
            <BoxBadge box={c.Box} />
            <div style={{ display:"flex", gap:3, flexWrap:"wrap", justifyContent:"flex-end" }}>
              {flagged  && <span style={{ fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize:"0.875rem", letterSpacing:"1px", color:"#92400e", background:"#fef3c7", border:"1px solid #fcd34d", borderRadius:3, padding:"1px 5px" }}>UPDATE</span>}
              {isKey    && <span className="badge bkey"  style={{fontSize:"0.875rem"}}>KEY</span>}
              {isSigned && <span className="badge bgold" style={{fontSize:"0.875rem"}}>SIGNED</span>}
              {isSlab(c) && <SlabBadge comic={c} />}
              {c.Platform && <span className={`badge ${platClass(c.Platform)}`} style={{fontSize:"0.875rem"}}>{c.Platform}</span>}
            </div>
          </div>
          <span style={{ display:"inline-flex", alignItems:"center", gap:4 }}>
            {onTitleClick
              ? <button className="title-link" style={{fontSize:"inherit",fontWeight:600,lineHeight:1.3}} onClick={e=>{e.stopPropagation();onTitleClick(c.Title);}} title="Click to show only this title">{c.Title}</button>
              : <div className="card-title">{c.Title}</div>
            }
            {c.Title && <NavPills comic={c} size="sm" />}
            {onEdit && c.Title && (
              <button
                onClick={e=>{e.stopPropagation();onEdit();}}
                title="Edit this book's details"
                style={{ all:"unset", cursor:"pointer", flexShrink:0,
                  fontSize:"0.75rem", fontWeight:700, lineHeight:1,
                  color:"var(--brown)", border:"1px solid var(--brown)", borderRadius:4,
                  padding:"1px 5px" }}
              >e</button>
            )}
          </span>
          <div className="card-issue">
            {(()=>{const ip=parseIssueParts(c.Issue);return<>{ip.main}{ip.legacy&&<span style={{fontSize:"0.875rem",fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",letterSpacing:"1px",background:"#e8f0fe",color:"#1d4ed8",borderRadius:3,padding:"1px 5px",marginLeft:4}}>{ip.legacy}</span>}</>; })()}
            {c.Volume && c.Volume !== "1" ? ` · Vol ${c.Volume}` : ""}{c.Year ? ` · ${c.Year}` : ""}
          </div>
          {c.Publisher && <div className="card-pub">{c.Publisher}{c.Era?` · ${c.Era}`:""}</div>}
          {isSlab(c) && <div style={{ marginTop:8, display:"flex", justifyContent:"center" }}><SlabThumb comic={c} /></div>}
      </div>

      {(c.Writer || c.Artist) && (
        <div style={{ fontSize:"0.875rem", color:"var(--muted2)", lineHeight:1.4, marginBottom:4 }}>
          {c.Writer && <div><span style={{color:"var(--muted)"}}>W:</span> {c.Writer}</div>}
          {c.Artist && c.Artist !== c.Writer && <div><span style={{color:"var(--muted)"}}>A:</span> {c.Artist}</div>}
        </div>
      )}

      {isKey && c.Key_Reason && (
        <div style={{ fontSize:"0.875rem", color:"#8a6000", marginTop:4, lineHeight:1.4, background:"#fff8e0", borderRadius:3, padding:"3px 8px" }}>
          {c.Key_Reason.substring(0, 110)}
        </div>
      )}

      {isSigned && c.Signed_By && (() => {
        const lower = c.Signed_By.toLowerCase();
        const verify = lower.includes("verify") || lower.includes("unconfirmed");
        return <div style={{ fontSize:"0.875rem", color: verify ? "#92400e" : "var(--brown)", marginTop:4, background: verify ? "#fef3c7" : "transparent", borderRadius:3, padding: verify ? "2px 6px" : "0" }}>
          ✍ {c.Signed_By}{c.Personal ? ` — "${c.Personal}"` : ""}{verify ? " ⚠" : ""}
        </div>;
      })()}

      {(c.Value_NM || c.Value_VF) && (
        <div style={{ display:"flex", gap:10, marginTop:6, fontSize:"0.875rem" }}>
          {c.Value_NM && c.Value_NM!=="nan" && <span style={{color:"var(--green-text)"}}>NM <strong>${c.Value_NM}</strong></span>}
          {(()=>{ const v=c.Value_VF&&c.Value_VF!=="nan"?c.Value_VF.match(/(\d+(?:\.\d+)?)/)?.[1]:""; return v?<span style={{color:"var(--muted)"}}>VF <strong>${v}</strong></span>:null; })()}
        </div>
      )}

      {onOpenDrawer && (
        <button
          onClick={e => { e.stopPropagation(); onOpenDrawer(); }}
          style={{
            marginTop:10, width:"100%", padding:"7px 0",
            fontFamily:"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize:"0.875rem", letterSpacing:"1.5px",
            background: flagged ? "#fef3c7" : "var(--surface2)",
            border: `1px solid ${flagged ? "#fcd34d" : "var(--border)"}`,
            borderRadius:4, cursor:"pointer",
            color: flagged ? "#92400e" : "var(--muted2)",
          }}
        >
          {flagged ? "UPDATE NEEDED · Full Details →" : "Full Details →"}
        </button>
      )}
    </div>
  );
}
