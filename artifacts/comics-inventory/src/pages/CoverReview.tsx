import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { VolumeSection } from "@/components/Fold";
import { DATA, type Comic } from "@/data/data";
import { comicId, loadFlags, saveFlags, type FlaggedCover } from "./CoverCatalog";
import { clearAllFlags, exportFlags as exportFlagsLib } from "@/lib/coverFlags";
import { CoverModal } from "@/components/CoverImage";
import { splitCreators } from "@/utils/creators";
import flaggedBaseline from "@/data/flaggedCoversBaseline.json";
import { getCoverSvgUrl } from "@/utils/coverThumbnails";
import { arcOf, eventOf, arcIssueRange, partsElsewhere, fandomGuess, loadFandomLinks, CONF, type ArcInfo } from "@/lib/arc";

const BASELINE_FLAGGED_IDS = new Set((flaggedBaseline as { id: string }[]).map(f => f.id));

const BASE = import.meta.env.BASE_URL?.replace(/\/$/, "") ?? "";
const BATCH_SIZE = 24;   // Dec 1: 20 -> 24 (Robert: 4 more per batch)
const DAY_KEY = "brbCoverReviewDay_v1";
const todayStr = () => new Date().toISOString().slice(0, 10);
function readDay(): { day: string; n: number; flagged: number } {
  try { const v = JSON.parse(localStorage.getItem(DAY_KEY) || "null"); if (v && v.day === todayStr()) return v; } catch { /* ignore */ }
  return { day: todayStr(), n: 0, flagged: 0 };
}
function writeDay(v: { day: string; n: number; flagged: number }) { try { localStorage.setItem(DAY_KEY, JSON.stringify(v)); } catch { /* ignore */ } }
const yearOf = (c: Comic) => parseInt(String(c.Year), 10) || 0;
const topOf = (l: string[]) => { const m: Record<string, number> = {}; for (const x of l) if (x && !/^(various|n\/a|unknown)$/i.test(x)) m[x] = (m[x] || 0) + 1; return Object.entries(m).sort((a, b) => b[1] - a[1])[0]; };

/** True facts about the covers on screen (never invented). */
function batchFacts(items: { comic: Comic }[]): string[] {
  const f: string[] = [];
  const cs = items.map(p => p.comic);
  const ys = cs.map(yearOf).filter(Boolean);
  if (ys.length > 1) {
    const old = cs.filter(c => yearOf(c)).sort((a, b) => yearOf(a) - yearOf(b))[0];
    f.push(`🕰️ These covers span ${Math.max(...ys) - Math.min(...ys)} years — the oldest is ${old.Title} #${old.Issue} (${old.Year}).`);
  }
  const ca = topOf(cs.map(c => String(c.Cover_Artist || "").split(/,|&/)[0].trim()));
  if (ca && ca[1] >= 2) f.push(`🎨 ${ca[0]} drew ${ca[1]} of these covers.`);
  const k = cs.filter(c => (c.Key || "").toUpperCase() === "YES").length;
  if (k) f.push(`🔑 ${k} key issue${k === 1 ? "" : "s"} on screen — keys get the most scrutiny, look twice.`);
  const pubs = topOf(cs.map(c => /marvel/i.test(c.Publisher) ? "Marvel" : /^dc/i.test(c.Publisher) ? "DC" : c.Publisher || ""));
  if (pubs) f.push(`🏷️ ${pubs[0]} has ${pubs[1]} of the ${cs.length} covers here.`);
  const ev = topOf(cs.map(c => eventOf(c) || ""));
  if (ev && ev[1] >= 2) f.push(`💥 ${ev[1]} of these are ${ev[0]} tie-ins.`);
  const signed = cs.filter(c => (c.Signed || "").toUpperCase() === "YES").length;
  if (signed) f.push(`✒️ ${signed} signed book${signed === 1 ? "" : "s"} in this batch.`);
  f.push("🔍 Wrong-cover tells: a different issue number, another volume's trade dress, or a reprint logo.");
  return f;
}
const CYCLE_MS = 30_000;

interface Pooled {
  comic: Comic;
  url: string;
}

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export default function CoverReview({ initTitle, initCreative, initArc, initVol }: { initTitle?: string; initCreative?: string; initArc?: string; initVol?: string }) {
  const [pool, setPool]         = useState<Pooled[] | null>(null);
  const [coversMap, setCoversMap] = useState<Record<string, { url: string | null }>>({});
  const [batchStart, setBatchStart] = useState(0);
  const [flags, setFlags]       = useState<Map<string, FlaggedCover>>(() => loadFlags());
  const [msLeft, setMsLeft]     = useState(CYCLE_MS);
  const [paused, setPaused]     = useState(false);
  const [titleFilter, setTitleFilter] = useState<string | null>(initTitle || null);
  const [creativeFilter, setCreativeFilter] = useState<string | null>(initCreative || null);
  const [modal, setModal] = useState<{ comic: Comic; url: string } | null>(null);
  const [showMissing, setShowMissing] = useState(false);
  // (a) arc view: the title page limited to ONE story arc (name + volume)
  const [arcFilter, setArcFilter] = useState<{ name: string; vol: string } | null>(initArc ? { name: initArc, vol: initVol || "1" } : null);
  const [links, setLinks] = useState<Record<string, string>>({});
  useEffect(() => { loadFandomLinks().then(setLinks); }, []);
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [day, setDay] = useState(readDay);
  const [factI, setFactI] = useState(0);

  // Title and creative filters are mutually exclusive — picking one clears the other.
  const pickTitle = useCallback((t: string | null) => { setCreativeFilter(null); setArcFilter(null); setTitleFilter(t); }, []);
  const pickCreative = useCallback((c: string | null) => { setTitleFilter(null); setCreativeFilter(c); }, []);

  // Build the review pool once: every comic that has a real (non-placeholder) cover,
  // excluding anything already flagged as an incorrect cover (baseline export or this
  // browser's live flags) - once it's confirmed wrong, no point re-showing it.
  useEffect(() => {
    let cancelled = false;
    const liveFlagged = loadFlags();
    fetch(`${BASE}/covers.json`)
      .then(r => r.json())
      .then((coversMap: Record<string, { url: string | null }>) => {
        if (cancelled) return;
        setCoversMap(coversMap);
        const seen = new Set<string>();
        const found: Pooled[] = [];
        for (const c of DATA.comics as Comic[]) {
          const vol = String(c.Volume || "1").trim();
          const key = `${c.Title}|||${c.Issue}|||${vol}`;
          if (seen.has(key)) continue;
          const flagId = comicId({ Title: c.Title, Issue: c.Issue, Volume: c.Volume, Box: c.Box });
          if (BASELINE_FLAGGED_IDS.has(flagId) || liveFlagged.has(flagId)) continue;
          const entry = coversMap[key] ?? coversMap[`${c.Title}|||${c.Issue}`];
          if (entry?.url) {
            seen.add(key);
            found.push({ comic: c, url: entry.url });
          }
        }
        setPool(shuffle(found));
      })
      .catch(() => setPool([]));
    return () => { cancelled = true; };
  }, []);

  // Deep-link from the homepage: a cover title opens this page already filtered
  // to that title ("Cover by Title"). Re-applies whenever the incoming title changes.
  useEffect(() => {
    if (initTitle) pickTitle(initTitle);
    else if (!initCreative) setTitleFilter(null);      // Back to the unfiltered page (Nov 26)
    setArcFilter(initTitle && initArc ? { name: initArc, vol: initVol || "1" } : null);
  }, [initTitle, initArc, initVol, initCreative, pickTitle]);
  // Deep-link from the Creative Credits page: open filtered to one creator's books.
  useEffect(() => { if (initCreative) pickCreative(initCreative); }, [initCreative, pickCreative]);

  // 30s auto-advance cycle — paused when the timer is stopped or a filter is pinned.
  useEffect(() => {
    if (!pool || pool.length === 0 || paused || titleFilter || creativeFilter) return;
    setMsLeft(CYCLE_MS);
    const startedAt = Date.now();
    tickRef.current = setInterval(() => {
      const left = CYCLE_MS - (Date.now() - startedAt);
      if (left <= 0) {
        setBatchStart(s => (s + BATCH_SIZE) % pool.length);
      } else {
        setMsLeft(left);
      }
    }, 250);
    return () => { if (tickRef.current) clearInterval(tickRef.current); };
  }, [pool, batchStart, paused, titleFilter, creativeFilter]);

  // Every covered issue of the pinned title, grouped by volume (ascending) and
  // then sorted by issue number within each volume, so the run reads straight
  // through volume by volume.
  const titleView = useMemo(() => {
    if (!titleFilter) return { groups: [] as { vol: string; items: Pooled[] }[], volCount: 0, total: 0 };
    const seen = new Set<string>();
    const byVol = new Map<string, Pooled[]>();
    for (const c of DATA.comics as Comic[]) {
      if (c.Title !== titleFilter) continue;
      const vol = String(c.Volume || "1").trim();
      if (arcFilter && (arcOf(c)?.name !== arcFilter.name || vol !== arcFilter.vol)) continue;
      const key = `${c.Title}|||${c.Issue}|||${vol}`;
      if (seen.has(key)) continue;
      seen.add(key);
      // Books with NO cover image are included too (placeholder + Try Fandom link) —
      // they used to be silently dropped from the title view.
      const entry = coversMap[key] ?? coversMap[`${c.Title}|||${c.Issue}`];
      if (!byVol.has(vol)) byVol.set(vol, []);
      byVol.get(vol)!.push({ comic: c, url: entry?.url || "" });
    }
    const groups = [...byVol.entries()]
      .map(([vol, items]) => ({
        vol,
        items: items.sort((a, b) =>
          (parseFloat(String(a.comic.Issue)) || 0) - (parseFloat(String(b.comic.Issue)) || 0)),
      }))
      .sort((a, b) => (parseInt(a.vol) || 0) - (parseInt(b.vol) || 0));
    const total = groups.reduce((s, g) => s + g.items.length, 0);
    return { groups, volCount: byVol.size, total };
  }, [titleFilter, coversMap, arcFilter]);

  const titleCount = titleView.total;

  // Every covered book this creator worked on (writer, artist OR cover artist),
  // grouped by Title (A–Z) and sorted by issue within — same treatment as the
  // title view, just one level up (title headers instead of volume headers).
  const creativeView = useMemo(() => {
    if (!creativeFilter) return { groups: [] as { title: string; items: Pooled[] }[], titleCount: 0, total: 0 };
    const seen = new Set<string>();
    const byTitle = new Map<string, Pooled[]>();
    for (const c of DATA.comics as Comic[]) {
      const credited =
        splitCreators(c.Writer).includes(creativeFilter) ||
        splitCreators(c.Artist).includes(creativeFilter) ||
        splitCreators(c.Cover_Artist).includes(creativeFilter);
      if (!credited) continue;
      const vol = String(c.Volume || "1").trim();
      const key = `${c.Title}|||${c.Issue}|||${vol}`;
      if (seen.has(key)) continue;
      const entry = coversMap[key] ?? coversMap[`${c.Title}|||${c.Issue}`];
      if (entry?.url) {
        seen.add(key);
        if (!byTitle.has(c.Title)) byTitle.set(c.Title, []);
        byTitle.get(c.Title)!.push({ comic: c, url: entry.url });
      }
    }
    const groups = [...byTitle.entries()]
      .map(([title, items]) => ({
        title,
        items: items.sort((a, b) =>
          (parseFloat(String(a.comic.Issue)) || 0) - (parseFloat(String(b.comic.Issue)) || 0)),
      }))
      .sort((a, b) => a.title.localeCompare(b.title));
    const total = groups.reduce((s, g) => s + g.items.length, 0);
    return { groups, titleCount: byTitle.size, total };
  }, [creativeFilter, coversMap]);

  const batch = useMemo(() => {
    if (!pool || pool.length === 0) return [] as Pooled[];
    const out: Pooled[] = [];
    for (let i = 0; i < BATCH_SIZE && i < pool.length; i++) {
      out.push(pool[(batchStart + i) % pool.length]);
    }
    return out;
  }, [pool, batchStart]);

  useEffect(() => {
    if (!pool || titleFilter || creativeFilter || batchStart === 0) return;
    setDay(d => { const n = { ...readDay(), n: (d.day === todayStr() ? d.n : 0) + BATCH_SIZE }; writeDay(n); return n; });
  }, [batchStart]);   // eslint-disable-line react-hooks/exhaustive-deps
  const toggleFlag = useCallback((p: Pooled) => {
    const id0 = comicId({ Title: p.comic.Title, Issue: p.comic.Issue, Volume: p.comic.Volume, Box: p.comic.Box });
    setDay(d => { const cur = readDay(); const n = { ...cur, flagged: Math.max(0, cur.flagged + (flags.has(id0) ? -1 : 1)) }; writeDay(n); return d.day ? n : n; });
    setFlags(prev => {
      const next = new Map(prev);
      const id = comicId({ Title: p.comic.Title, Issue: p.comic.Issue, Volume: p.comic.Volume, Box: p.comic.Box });
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.set(id, {
          id,
          Title: p.comic.Title,
          Issue: p.comic.Issue,
          Box: p.comic.Box,
          Cover_Artist: p.comic.Cover_Artist,
          Publisher: p.comic.Publisher,
          Year: p.comic.Year,
          flaggedAt: new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
        });
      }
      saveFlags(next);
      return next;
    });
  }, [flags]);

  const exportFlags = useCallback(() => { exportFlagsLib(); }, []);

  const clearFlags = useCallback(() => {
    if (!window.confirm(`Clear all ${flags.size} flagged covers? This resets the count to 0 and cannot be undone (export first if you haven't).`)) return;
    clearAllFlags();
    setFlags(new Map());
  }, [flags.size]);

  const nextNow = useCallback(() => {
    if (!pool || pool.length === 0) return;
    setBatchStart(s => (s + BATCH_SIZE) % pool.length);
  }, [pool]);

  const facts = useMemo(() => batchFacts(titleFilter || creativeFilter ? [] : batch), [batch, titleFilter, creativeFilter]);
  useEffect(() => { setFactI(0); }, [facts]);
  useEffect(() => {
    if (facts.length < 2) return;
    const t = setInterval(() => setFactI(i => (i + 1) % facts.length), 6500);
    return () => clearInterval(t);
  }, [facts]);

  if (pool === null) {
    return <div style={{ padding: 40, fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", color: "var(--muted)" }}>Loading cover pool…</div>;
  }
  if (pool.length === 0) {
    return <div style={{ padding: 40, fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", color: "var(--muted)" }}>No covers found in covers.json.</div>;
  }

  const pct = Math.max(0, Math.min(100, 100 - (msLeft / CYCLE_MS) * 100));

  // Small overlay tags on a tile (top = status, bottom-right = arc part).
  // Nov 30: covers are the star — status/part tags are chips UNDER the art, never on it.
  const tag = (text: string, bg: string, _pos?: React.CSSProperties) => (
    <span className="cr-tag" style={{ background: bg }}>{text}</span>
  );
  const tryFandom = (c: { Title: string; Issue: string | number; Volume?: string; Publisher?: string }) => {
    const g = fandomGuess(c, links, (DATA.comics as Comic[]).filter(x => x.Title === c.Title));
    if (!g) return null;
    return (
      <a href={g.url} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}
        title={g.basis === "guess" ? "Assumed page — built from title + volume; may need adjusting" : `Built from ${g.basis === "your link" ? "a Fandom link you pasted for this title" : "this arc's Fandom source"}`}
        style={{ display: "inline-block", marginTop: 4, fontSize: "0.78rem", fontWeight: 600, color: "#4f46e5", textDecoration: "none" }}>
        Try Fandom ↗{g.basis === "guess" && <span style={{ color: "var(--muted)", fontWeight: 400 }}> (guess)</span>}
      </a>
    );
  };
  const partTags = (c: Comic) => {
    const a = arcOf(c);
    if (!a || !a.part) return null;
    const iss = String(c.Issue).replace(/^#/, "");
    const finale = (a.finale && a.finale === iss) || (a.length && a.part === a.length);
    return <>
      {finale && tag("FINALE", "var(--red)", { left: 5, bottom: 5 })}
      {tag(a.length ? `${a.part}/${a.length}` : `pt ${a.part}`, "rgba(0,0,0,0.78)", { right: 5, bottom: 5 })}
    </>;
  };

  const card = (p: Pooled, k: string, showVol = false, issueOnly = false) => {
    const id = comicId({ Title: p.comic.Title, Issue: p.comic.Issue, Volume: p.comic.Volume, Box: p.comic.Box });
    const flagged = flags.has(id);
    const noCover = !p.url;
    const ev = eventOf(p.comic);
    return (
      <div key={k} style={{ width: "100%", textAlign: "center" }}>
        <div
          onClick={() => setModal({ comic: p.comic, url: p.url })}
          title={noCover ? "No cover image yet — open to paste a Fandom link" : "Open to mark incorrect / variant / dupe"}
          className={`cr-cover${flagged ? " flagged" : ""}`}
        >
          <img src={noCover ? getCoverSvgUrl(p.comic, { width: 150, height: 225 }) : p.url} alt={`${p.comic.Title} ${p.comic.Issue}`} style={{ width: "100%", height: "100%", objectFit: "contain", display: "block" }} loading="lazy" />
        </div>
        {(noCover || arcOf(p.comic)?.part) && <div className="cr-tags">{noCover && tag("NO COVER", "#4f46e5")}{partTags(p.comic)}</div>}
        {issueOnly ? (
          <div style={{ fontSize: "0.95rem", fontWeight: 600, color: "var(--text)", marginTop: 6, lineHeight: 1.3, width: "100%" }}>
            #{p.comic.Issue}
          </div>
        ) : (
          <button
            className="cr-tl"
            onClick={() => pickTitle(p.comic.Title)}
            title={`Show all ${p.comic.Title} issues`}
            style={{ background: "none", border: "none", padding: 0, cursor: "pointer", fontSize: "0.82rem", color: "var(--red)", marginTop: 6, lineHeight: 1.25, whiteSpace: "normal", wordBreak: "break-word", textDecoration: "underline", width: "100%" }}
          >
            {p.comic.Title} #{p.comic.Issue}
          </button>
        )}
        {showVol && <div style={{ fontSize: "0.8rem", color: "var(--muted)", marginTop: 2 }}>Vol {p.comic.Volume || "1"}</div>}
        {ev && <div style={{ marginTop: 3 }}><span style={{ fontSize: "0.7rem", fontWeight: 600, color: "#1d4ed8", background: "rgba(29,78,216,0.1)", border: "1px solid rgba(29,78,216,0.3)", borderRadius: 999, padding: "1px 7px" }}>{ev}</span></div>}
        {noCover && tryFandom(p.comic)}
        {!noCover && (
          <button className={`cr-wrong${flagged ? " on" : ""}`} onClick={() => toggleFlag(p)} aria-pressed={flagged}
            title={flagged ? "Flagged as the wrong cover - tap to undo" : "Flag: this is not the right cover for this book"}>
            {flagged ? "🚩 Flagged wrong" : "🚩 Wrong?"}
          </button>
        )}
      </div>
    );
  };

  // Tile for an issue you DON'T own (a gap in the run or in an arc): the app's own
  // placeholder cover, faded, red dashed, MISSING tag, and an assumed Fandom link.
  const gapCard = (n: number, k: string, ref?: Comic, partLabel?: string) => {
    const ghost = { Title: ref?.Title || titleFilter || "", Issue: String(n), Volume: ref?.Volume, Publisher: ref?.Publisher || "", Year: ref?.Year || "" };
    return (
      <div key={k} style={{ width: "100%", textAlign: "center" }}>
        <div className="cr-cover gap">
          <img src={getCoverSvgUrl(ghost, { width: 150, height: 225 })} alt={`${ghost.Title} ${n} (not owned)`} style={{ width: "100%", height: "100%", objectFit: "contain", display: "block", opacity: 0.5, filter: "grayscale(0.6)" }} />
        </div>
        <div className="cr-tags">{tag("MISSING", "var(--red)")}{partLabel && tag(partLabel, "rgba(0,0,0,0.78)")}</div>
        <div style={{ fontSize: "0.95rem", fontWeight: 700, color: "var(--red)", marginTop: 6, lineHeight: 1.3, width: "100%" }}>#{n}</div>
        {tryFandom(ghost)}
      </div>
    );
  };

  // Split a volume's issues into contiguous story-arc sections (issue order).
  const arcSections = (items: Pooled[]) => {
    const out: { arc: ArcInfo | null; items: Pooled[] }[] = [];
    for (const p of items) {
      const a = arcOf(p.comic);
      const last = out[out.length - 1];
      if (last && (last.arc?.name ?? null) === (a?.name ?? null)) last.items.push(p);
      else out.push({ arc: a, items: [p] });
    }
    return out;
  };

  // An arc section always shows its gaps: the full part range when part numbers +
  // length are known, otherwise first..last owned issue.
  const arcTiles = (items: Pooled[], keyp: string) => {
    const range = arcIssueRange(items.map(p => p.comic));
    const owned = new Map<number, Pooled>();
    const extras: Pooled[] = [];
    for (const p of items) {
      const n = parseFloat(String(p.comic.Issue));
      if (Number.isInteger(n)) owned.set(n, p); else extras.push(p);
    }
    const nums = range ?? (() => { const k = [...owned.keys()]; if (!k.length) return []; const lo = Math.min(...k), hi = Math.max(...k); return Array.from({ length: hi - lo + 1 }, (_, i) => lo + i); })();
    const len = range?.length;
    const ref = items[0]?.comic;
    return [
      ...nums.map((n, i) => owned.get(n) ? card(owned.get(n)!, `${keyp}-${n}`, false, true) : gapCard(n, `${keyp}-gap-${n}`, ref, len ? `${i + 1}/${len}` : undefined)),
      ...extras.map((p, i) => card(p, `${keyp}-x-${i}`, false, true)),
    ];
  };

  const arcHeader = (a: ArcInfo, items: Pooled[], vol: string, clickable: boolean) => {
    const range = arcIssueRange(items.map(p => p.comic));
    const ownedN = new Set(items.map(p => parseFloat(String(p.comic.Issue))));
    const missing = range ? range.filter(n => !ownedN.has(n)) : [];
    const span = range ? `#${range[0]}–${range[range.length - 1]}` : `#${items[0].comic.Issue}${items.length > 1 ? `–${items[items.length - 1].comic.Issue}` : ""}`;
    const c = a.conf ? CONF[a.conf] : null;
    return (
      <div role={clickable ? "button" : undefined} tabIndex={clickable ? 0 : undefined}
        onClick={clickable ? () => setArcFilter({ name: a.name, vol }) : undefined}
        onKeyDown={clickable ? e => { if (e.key === "Enter") setArcFilter({ name: a.name, vol }); } : undefined}
        title={clickable ? `Show only the "${a.name}" arc` : undefined}
        style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: "6px 12px", borderLeft: "4px solid #4f46e5", padding: "2px 0 2px 10px", margin: "6px 0 12px", cursor: clickable ? "pointer" : "default" }}>
        <span style={{ fontSize: "1.1rem", fontWeight: 700, color: "var(--text)" }}>{a.name}{clickable && <span style={{ color: "#4f46e5" }}> ›</span>}</span>
        <span style={{ fontSize: "0.85rem", color: "var(--muted)" }}>
          {span}{range ? ` · ${range.length} parts · you own ${range.length - missing.length}` : ""}
          {missing.length > 0 && <span style={{ color: "var(--red)", fontWeight: 700 }}> · missing {missing.map(n => `#${n}`).join(", ")}</span>}
          {(() => { const x = partsElsewhere(items.map(p => p.comic)); return x ? <span> · {x.length} parts · you own {x.length - x.parts.length} here · part{x.parts.length > 1 ? "s" : ""} {x.parts.join(", ")} {x.parts.length > 1 ? "are" : "is"} in another title (crossover)</span> : null; })()}
        </span>
        {c && <span title={c.help} style={{ fontSize: "0.8rem", display: "inline-flex", alignItems: "center", gap: 5, color: "var(--text)" }}><span style={{ width: 8, height: 8, borderRadius: "50%", background: c.color, display: "inline-block" }} />{c.label}</span>}
        {a.source && <a href={a.source} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()} style={{ fontSize: "0.8rem", color: "#4f46e5" }}>Fandom ↗</a>}
      </div>
    );
  };

  // Interleave a volume's owned covers with placeholders for the integer gaps
  // between its lowest and highest issue, so a run reads #1..#N with holes shown.
  const withGaps = (items: Pooled[]) => {
    const owned = new Map<number, Pooled>();
    for (const p of items) {
      const n = parseFloat(String(p.comic.Issue));
      if (Number.isInteger(n)) owned.set(n, p);
    }
    const nums = [...owned.keys()];
    if (nums.length === 0) return items.map(p => ({ kind: "have" as const, p }));
    const lo = Math.min(...nums), hi = Math.max(...nums);
    const out: ({ kind: "have"; p: Pooled } | { kind: "gap"; n: number })[] = [];
    for (let n = lo; n <= hi; n++) {
      const p = owned.get(n);
      out.push(p ? { kind: "have", p } : { kind: "gap", n });
    }
    // keep any non-integer issues (e.g. #0, annuals) after the integer run
    for (const p of items) {
      if (!Number.isInteger(parseFloat(String(p.comic.Issue)))) out.push({ kind: "have", p });
    }
    return out;
  };

  return (
    <div className="cr-wrap" style={{ padding: "22px 24px 60px" }}>
      <style>{`
        .cr-wrap{--text:#1d1d1f;--muted:#86868b;--muted2:#3a3a3c;--border:rgba(0,0,0,.08);--surface2:#fff;background:#f5f5f7;color:#1d1d1f;
          font-family:-apple-system,BlinkMacSystemFont,"SF Pro Display","Segoe UI",Roboto,sans-serif;min-height:calc(100vh - 120px);box-sizing:border-box}
        .cr-eyebrow{font-size:.78rem;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:#86868b}
        .cr-h1{font-size:clamp(1.7rem,4vw,2.6rem);font-weight:700;letter-spacing:-.02em;margin:4px 0 4px;line-height:1.08;overflow-wrap:anywhere}
        .cr-lede{font-size:.92rem;color:#6e6e73;max-width:720px}
        .cr-tiles{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin-bottom:12px}
        .cr-tile{background:#fff;border-radius:18px;padding:14px 16px;box-shadow:0 1px 2px rgba(0,0,0,.04),0 8px 24px rgba(0,0,0,.05)}
        .cr-tile b{display:block;font-size:1.6rem;font-weight:800;letter-spacing:-.02em}
        .cr-tile b em{font-style:normal;font-size:.9rem;color:#86868b;font-weight:600}
        .cr-tile span{font-size:.78rem;color:#86868b}
        .cr-fact{all:unset;cursor:pointer;box-sizing:border-box;display:flex;gap:10px;align-items:baseline;flex-wrap:wrap;width:100%;padding:11px 16px;border-radius:16px;
          background:linear-gradient(100deg,#1d1d1f,#3a3a5a);color:#fff;margin-bottom:10px}
        .cr-fact-eye{font-size:.66rem;font-weight:800;letter-spacing:2px;text-transform:uppercase;color:#fde68a}
        .cr-fact-t{flex:1;min-width:0;font-size:.92rem;animation:cr-rise .5s cubic-bezier(.2,.8,.2,1)}
        @keyframes cr-rise{from{transform:translateY(8px);opacity:0}to{transform:none;opacity:1}}
        .cr-timer{height:4px;background:#e5e5ea;border-radius:999px;margin-bottom:20px;overflow:hidden}
        .cr-timer div{height:100%;border-radius:999px;transition:width .25s linear}
        .cr-cover{position:relative;width:100%;aspect-ratio:2/3;border-radius:10px;overflow:hidden;background:#e8e8ed;cursor:pointer;
          box-shadow:0 8px 20px rgba(0,0,0,.14);transition:transform .2s cubic-bezier(.2,.8,.2,1),box-shadow .2s}
        .cr-cover:hover{transform:translateY(-4px);box-shadow:0 14px 28px rgba(0,0,0,.2)}
        .cr-cover.flagged{outline:3px solid #c8102e;outline-offset:2px}
        .cr-cover.gap{border:2px dashed #c8102e;box-shadow:none;cursor:default}
        .cr-tags{display:flex;flex-wrap:wrap;gap:4px;justify-content:center;margin-top:7px}
        .cr-tag{color:#fff;font-weight:800;font-size:.64rem;letter-spacing:.5px;border-radius:999px;padding:2px 8px}
        .cr-wrong{border:1px solid rgba(0,0,0,.1);background:#fff;color:#6e6e73;border-radius:999px;padding:4px 12px;font:inherit;font-size:.78rem;font-weight:600;cursor:pointer;margin-top:8px;transition:all .15s}
        .cr-wrong:hover{border-color:#c8102e;color:#c8102e}
        .cr-wrong.on{background:#c8102e;border-color:#c8102e;color:#fff}
        .cr-wrap button[style]{border-radius:999px!important}
        @media(max-width:640px){.cr-tiles{grid-template-columns:repeat(2,minmax(0,1fr))}}
        @media(prefers-reduced-motion:reduce){.cr-fact-t{animation:none}.cr-cover{transition:none}}
        .cr-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:14px;align-items:start}
        .cr-bottom{display:flex;justify-content:center;margin:26px 0 10px}
        .cr-tl{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;min-height:2.3em}
        @media(max-width:480px){
          .cr-wrap{padding:16px 16px 60px}
          .cr-grid{grid-template-columns:repeat(auto-fill,minmax(104px,1fr));gap:10px}
        }
      `}</style>
      <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", flexWrap: "wrap", gap: 12, marginBottom: 14 }}>
        <div style={{ minWidth: 0 }}>
          <div className="cr-eyebrow">{arcFilter ? "Cover Review · arc" : titleFilter ? "Cover Review · title" : creativeFilter ? "Cover Review · creator" : "Cover Review"}</div>
          <h1 className="cr-h1">
            {arcFilter ? arcFilter.name : titleFilter ? titleFilter : creativeFilter ? creativeFilter : "Is every cover the right one?"}
          </h1>
          <div className="cr-lede">
            {arcFilter
              ? `${titleFilter} · Vol ${arcFilter.vol} · ${titleCount} issue${titleCount === 1 ? "" : "s"} you own in this arc · missing parts shown with a Try Fandom link`
              : titleFilter
              ? `${titleFilter} · ${titleCount} issue${titleCount === 1 ? "" : "s"}${titleView.volCount > 1 ? ` · ${titleView.volCount} volumes` : ""} · click "wrong" on any incorrect cover`
              : creativeFilter
              ? `${creativeFilter} · ${creativeView.total} book${creativeView.total === 1 ? "" : "s"} across ${creativeView.titleCount} title${creativeView.titleCount === 1 ? "" : "s"} · click "wrong" on any incorrect cover`
              : `${BATCH_SIZE} covers at a time, a fresh batch every ${CYCLE_MS / 1000}s. Spot one that doesn't belong? Flag it — the next run clears it and refetches.`}
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          {titleFilter && !arcFilter && (
            <button onClick={() => setShowMissing(m => !m)} style={btnStyle(showMissing)} title="Show placeholder tiles for issues missing from the run">
              {showMissing ? "✓ Missing issues" : "Show missing issues"}
            </button>
          )}
          {arcFilter ? (
            <button onClick={() => setArcFilter(null)} style={btnStyle(false)}>← All {titleFilter}</button>
          ) : titleFilter || creativeFilter ? (
            <button onClick={() => { setTitleFilter(null); setCreativeFilter(null); }} style={btnStyle(false)}>← All covers</button>
          ) : (
            <>
              <button onClick={() => setPaused(p => !p)} style={btnStyle(false)}>{paused ? "▶ Resume" : "⏸ Pause"}</button>
              <button onClick={nextNow} style={btnStyle(false)}>Skip batch →</button>
            </>
          )}
          <button onClick={exportFlags} style={btnStyle(true)}>Export flagged ({flags.size})</button>
          {flags.size > 0 && (
            <button onClick={clearFlags} style={{ ...btnStyle(false), color: "var(--red)", borderColor: "var(--red)" }}>Clear flags</button>
          )}
        </div>
      </div>

      {!titleFilter && !creativeFilter && (
        <>
          <div className="cr-tiles">
            <div className="cr-tile"><b>{pool.length.toLocaleString()}</b><span>covers in the pool</span></div>
            <div className="cr-tile"><b>{Math.floor(batchStart / BATCH_SIZE) + 1}<em>/{Math.ceil(pool.length / BATCH_SIZE)}</em></b><span>batch</span></div>
            <div className="cr-tile"><b>{day.n.toLocaleString()}</b><span>checked today{day.n >= 200 ? " 🔥" : ""}</span></div>
            <div className="cr-tile"><b style={{ color: flags.size ? "#c8102e" : undefined }}>{flags.size}</b><span>flagged{day.flagged ? ` · ${day.flagged} today` : ""}</span></div>
          </div>
          {facts.length > 0 && (
            <button className="cr-fact" onClick={() => setFactI(i => (i + 1) % facts.length)} title="Next fact">
              <span className="cr-fact-eye">This batch</span>
              <span className="cr-fact-t" key={`${batchStart}-${factI}`}>{facts[factI % facts.length]}</span>
            </button>
          )}
          <div className="cr-timer"><div style={{ width: `${paused ? 0 : pct}%`, background: paused ? "#c7c7cc" : "#1d1d1f" }} /></div>
        </>
      )}

      {creativeFilter ? (
        creativeView.total === 0 ? (
          <div style={{ color: "var(--muted)", marginTop: 20 }}>No covered books found for {creativeFilter}.</div>
        ) : (
          <div style={{ marginTop: 20 }}>
            {creativeView.groups.map(g => (
              <div key={g.title} style={{ marginBottom: 24 }}>
                <button
                  onClick={() => pickTitle(g.title)}
                  title={`Show all ${g.title} issues`}
                  style={{ background: "none", border: "none", padding: 0, cursor: "pointer", textAlign: "left", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize: "0.95rem", letterSpacing: "1.5px", color: "var(--text)", marginBottom: 10, borderBottom: "1px solid var(--border)", paddingBottom: 5, width: "100%", display: "block" }}
                >
                  {g.title.toUpperCase()} · {g.items.length} book{g.items.length === 1 ? "" : "s"}
                </button>
                <div className="cr-grid">
                  {g.items.map((p, i) => card(p, `cr-${g.title}-${i}`, false, true))}
                </div>
              </div>
            ))}
          </div>
        )
      ) : titleFilter ? (
        titleCount === 0 ? (
          <div style={{ color: "var(--muted)", marginTop: 20 }}>{arcFilter ? `No issues found for the "${arcFilter.name}" arc.` : "No issues found for this title."}</div>
        ) : (
          <div style={{ marginTop: 20 }}>
            {titleView.groups.map(g => (
              <VolumeSection key={g.vol} id={`cr-vol:${titleFilter}|${g.vol}`} vol={g.vol} show={titleView.volCount > 1}
                years={(() => { const ys = g.items.map(p => parseInt(String(p.comic.Year)) || 0).filter(Boolean); return ys.length ? (Math.min(...ys) === Math.max(...ys) ? String(ys[0]) : `${Math.min(...ys)}–${Math.max(...ys)}`) : undefined; })()}
                meta={<span>{g.items.length} issue{g.items.length === 1 ? "" : "s"}</span>}>
                {g.items.some(p => arcOf(p.comic))
                  // Arc data present: one section per story arc (gaps always shown inside
                  // an arc); issues with no arc data keep the old behaviour.
                  ? arcSections(g.items).map((sec, si) => sec.arc ? (
                      <div key={`s-${g.vol}-${si}`} style={{ marginBottom: 18 }}>
                        {arcHeader(sec.arc, sec.items, g.vol, !arcFilter)}
                        <div className="cr-grid">{arcTiles(sec.items, `a-${g.vol}-${si}`)}</div>
                      </div>
                    ) : (
                      <div key={`s-${g.vol}-${si}`} style={{ marginBottom: 18 }}>
                        <div style={{ fontSize: "0.85rem", color: "var(--muted)", margin: "6px 0 10px", borderLeft: "4px solid var(--border)", paddingLeft: 10 }}>No arc data yet</div>
                        <div className="cr-grid">
                          {(showMissing ? withGaps(sec.items) : sec.items.map(p => ({ kind: "have" as const, p }))).map((e, i) =>
                            e.kind === "have" ? card(e.p, `n-${g.vol}-${si}-${i}`, false, true)
                              : gapCard(e.n, `n-${g.vol}-${si}-gap-${i}`, sec.items[0]?.comic))}
                        </div>
                      </div>
                    ))
                  : (
                    <div className="cr-grid">
                      {showMissing
                        ? withGaps(g.items).map((e, i) =>
                            e.kind === "have"
                              ? card(e.p, `t-${g.vol}-${i}`, false, true)
                              : gapCard(e.n, `t-${g.vol}-gap-${i}`, g.items[0]?.comic))
                        : g.items.map((p, i) => card(p, `t-${g.vol}-${i}`, false, true))}
                    </div>
                  )}
              </VolumeSection>
            ))}
          </div>
        )
      ) : (
        <>
          <div className="cr-grid" id="cr-batch-top" style={{ scrollMarginTop: 90 }}>
            {batch.map((p, i) => card(p, `${comicId({ Title: p.comic.Title, Issue: p.comic.Issue, Volume: p.comic.Volume, Box: p.comic.Box })}-${i}`))}
          </div>
          {/* Dec 1: a second Skip at the bottom, so a full batch can be skipped without scrolling back up */}
          <div className="cr-bottom">
            <button onClick={() => { nextNow(); document.getElementById("cr-batch-top")?.scrollIntoView({ behavior: "smooth", block: "start" }); }}
              style={{ ...btnStyle(true), padding: "12px 26px", fontSize: "0.95rem" }}>Skip batch →</button>
          </div>
        </>
      )}

      {modal && (
        <CoverModal
          comic={modal.comic}
          largeUrl={modal.url}
          onClose={() => { setModal(null); setFlags(loadFlags()); }}
        />
      )}
    </div>
  );
}

function btnStyle(primary: boolean): React.CSSProperties {
  return {
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize: "0.875rem", letterSpacing: 0,
    padding: "8px 16px", borderRadius: 999, cursor: "pointer", fontWeight: 600,
    background: primary ? "#1d1d1f" : "rgba(0,0,0,.06)",
    color: primary ? "#fff" : "#1d1d1f",
    border: "none",
  };
}
