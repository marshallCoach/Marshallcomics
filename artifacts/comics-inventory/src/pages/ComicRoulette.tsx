import { useEffect, useMemo, useRef, useState } from "react";
import { navTo } from "@/lib/nav";

// comic_roulette.json (built from vision_characters_enriched.xlsx, green rows):
//   { group: { character: [ {url, artist, title, issue}, ... ] } }
// Every cover carries its OWN cover artist + verified characters, so a named
// artist is the one who actually drew the displayed covers (the Replit fix).
const BASE = import.meta.env.BASE_URL?.replace(/\/$/, "") ?? "";

type Cover = { url: string; artist: string | null; title: string; issue: string; n?: number };
type Group = "DC" | "Marvel" | "Image" | "Other";
type Dataset = Record<Group, Record<string, Cover[]>>;
type Data = { all: Dataset; cc: Dataset };
type Scope = "all" | "cc";
type Mode = "character" | "title" | "all";

let dataCache: Data | null = null;
let dataPromise: Promise<Data> | null = null;
function loadData(): Promise<Data> {
  if (dataCache) return Promise.resolve(dataCache);
  if (!dataPromise) dataPromise = fetch(`${BASE}/comic_roulette.json`).then(r => r.json()).then((d: Data) => (dataCache = d));
  return dataPromise;
}

const GROUPS: Group[] = ["DC", "Marvel", "Image", "Other"];
const GROUP_WEIGHTS: [Group, number][] = [["DC", 40], ["Marvel", 40], ["Other", 15], ["Image", 5]];

function pick<T>(a: T[]): T { return a[Math.floor(Math.random() * a.length)]; }
function weightedGroup(data: Dataset): Group {
  const avail = GROUP_WEIGHTS.filter(([g]) => data[g] && Object.keys(data[g]).length);
  const total = avail.reduce((s, [, w]) => s + w, 0);
  let r = Math.random() * total;
  for (const [g, w] of avail) if ((r -= w) <= 0) return g;
  return avail[0][0];
}
function mode2(arr: (string | null)[]): string | null {
  const c = new Map<string, number>();
  for (const v of arr) if (v) c.set(v, (c.get(v) ?? 0) + 1);
  let best: string | null = null, n = 0;
  for (const [v, k] of c) if (k > n) { best = v; n = k; }
  return best;
}
function sample8(all: Cover[]): Cover[] { return [...all].sort(() => Math.random() - 0.5).slice(0, 8); }

// A character can be listed on hundreds of covers, but on most of them it's one
// face in an ensemble/event crowd, not the subject. Prefer the covers with the
// smallest cast (`n`) — solo/duo covers where the character is actually featured
// — falling back to a looser tier only if too few exist.
function prominentPool(covers: Cover[]): Cover[] {
  for (const t of [1, 2, 3, 5]) {
    const p = covers.filter(c => (c.n ?? 99) <= t);
    if (p.length >= 6) return p;
  }
  return covers;
}

// Title index: group → title → deduped covers (derived from the character data).
function buildTitleIndex(data: Dataset) {
  const idx: Record<Group, Record<string, Cover[]>> = { DC: {}, Marvel: {}, Image: {}, Other: {} };
  const seen: Record<string, Set<string>> = {};
  for (const g of GROUPS) for (const covers of Object.values(data[g] || {})) for (const c of covers) {
    if (!c.title) continue;
    const k = `${g}|${c.title}`;
    (seen[k] ||= new Set());
    if (seen[k].has(c.url)) continue;
    seen[k].add(c.url);
    (idx[g][c.title] ||= []).push(c);
  }
  return idx;
}

// Reverse map: cover url -> the characters verified on that cover across the
// active dataset. Lets the result panel show what's really on each cover, so an
// ensemble/wrong match is visible at a glance.
function buildCharsByUrl(data: Dataset): Map<string, string[]> {
  const m = new Map<string, Set<string>>();
  for (const g of GROUPS) for (const [char, covers] of Object.entries(data[g] || {})) for (const c of covers) {
    if (!c.url) continue;
    (m.get(c.url) ?? m.set(c.url, new Set()).get(c.url)!).add(char);
  }
  const out = new Map<string, string[]>();
  for (const [url, set] of m) out.set(url, [...set]);
  return out;
}

type Result = { mode: Mode; group: Group; character: string | null; title: string; artist: string | null; covers: Cover[] };

const SPIN_KEY = "brbRouletteDay_v1";
const today = () => new Date().toISOString().slice(0, 10);
function readSpins(): { day: string; n: number; hist: { label: string; r: Result }[] } {
  try { const v = JSON.parse(localStorage.getItem(SPIN_KEY) || "null"); if (v && v.day === today()) return v; } catch { /* ignore */ }
  return { day: today(), n: 0, hist: [] };
}
function writeSpins(v: unknown) { try { localStorage.setItem(SPIN_KEY, JSON.stringify(v)); } catch { /* ignore */ } }

/** True facts about a spin, from the roulette dataset itself. */
function resultFacts(r: Result, data: Dataset): string[] {
  const f: string[] = [];
  if (r.character) {
    const all = data[r.group]?.[r.character] ?? [];
    const arts = new Set(all.map(c => c.artist).filter(Boolean));
    const titles = new Set(all.map(c => c.title));
    f.push(`${r.character} is on ${all.length} cover${all.length === 1 ? "" : "s"} in your boxes, across ${titles.size} title${titles.size === 1 ? "" : "s"}.`);
    if (arts.size > 1) f.push(`${arts.size} different artists have drawn them on your covers.`);
    const solo = all.filter(c => (c.n ?? 99) === 1).length;
    if (solo) f.push(`${solo} of those are solo covers — ${r.character} alone on the art.`);
  } else {
    const all = Object.values(data[r.group] || {}).flat().filter(c => c.title === r.title);
    const uniq = new Map(all.map(c => [c.url, c]));
    const chars = new Set(Object.entries(data[r.group] || {}).filter(([, cs]) => cs.some(c => c.title === r.title)).map(([k]) => k));
    f.push(`${uniq.size} scanned cover${uniq.size === 1 ? "" : "s"} of ${r.title} in your boxes.`);
    if (chars.size) f.push(`${chars.size} character${chars.size === 1 ? "" : "s"} verified across them.`);
  }
  if (r.artist) {
    const byArtist = new Set(GROUPS.flatMap(g => Object.values(data[g] || {}).flat()).filter(c => c.artist === r.artist).map(c => c.url));
    f.push(`${r.artist} drew ${byArtist.size} cover${byArtist.size === 1 ? "" : "s"} in your collection.`);
  }
  return f;
}

function Confetti({ k }: { k: number }) {
  const bits = useMemo(() => Array.from({ length: 28 }, (_, i) => ({
    x: (Math.random() - 0.5) * 440, y: -(100 + Math.random() * 260), r: Math.random() * 720,
    c: ["#f59e0b", "#ef4444", "#3b82f6", "#10b981", "#a855f7", "#facc15"][i % 6], d: Math.random() * 0.2,
  })), [k]);   // eslint-disable-line react-hooks/exhaustive-deps
  try { if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return null; } catch { /* ignore */ }
  return <div className="rl-confetti" aria-hidden>{bits.map((b, i) => (
    <span key={i} style={{ background: b.c, animationDelay: `${b.d}s`, ["--x" as string]: `${b.x}px`, ["--y" as string]: `${b.y}px`, ["--r" as string]: `${b.r}deg` }} />
  ))}</div>;
}

function spin(data: Dataset, titleIdx: ReturnType<typeof buildTitleIndex>, mode: Mode): Result | null {
  if (mode === "character") {
    const group = weightedGroup(data);
    const all = Object.keys(data[group] || {});
    if (!all.length) return null;
    // Nov 30: draw from characters with 3+ covers (one-cover names are often scan noise,
    // e.g. "Lucas" on a Jorge Lucas cover) - fall back to everyone if a group is thin.
    const strong = all.filter(k => (data[group][k]?.length ?? 0) >= 3);
    const character = pick(strong.length >= 10 ? strong : all);
    const s = sample8(prominentPool(data[group][character]));
    const artist = mode2(s.map(c => c.artist));
    const title = mode2(s.map(c => c.title)) ?? "";
    const coherent = s.filter(c => c.artist === artist);
    return { mode, group, character, title, artist, covers: coherent.length >= 2 ? coherent : s };
  }
  // title / all
  let group: Group, title: string;
  if (mode === "title") {
    group = weightedGroup(data);
    const titles = Object.keys(titleIdx[group] || {});
    if (!titles.length) return null;
    title = pick(titles);
  } else {
    // ✦ All — any publisher, any title
    const pairs = GROUPS.flatMap(g => Object.keys(titleIdx[g] || {}).map(t => [g, t] as [Group, string]));
    if (!pairs.length) return null;
    [group, title] = pick(pairs);
  }
  const s = sample8(titleIdx[group][title]);
  const artist = mode2(s.map(c => c.artist));
  const coherent = s.filter(c => c.artist === artist);
  return { mode, group, character: null, title, artist, covers: coherent.length >= 2 ? coherent : s };
}

function Drum({ label, value, spinning, pool }: { label: string; value: string; spinning: boolean; pool: string[] }) {
  const [d, setD] = useState(value);
  useEffect(() => {
    if (!spinning) { setD(value); return; }
    const t = setInterval(() => setD(pool.length ? pick(pool) : value), 70);
    return () => clearInterval(t);
  }, [spinning, value, pool]);
  return (
    <div className="rl-drum">
      <div className="rl-drum-label">{label}</div>
      <div className={`rl-drum-window${spinning ? " spinning" : ""}`}><span className="rl-drum-value">{d || "—"}</span></div>
    </div>
  );
}

export default function ComicRoulette() {
  const [data, setData] = useState<Data | null>(null);
  const [scope, setScope] = useState<Scope>("all");
  const [mode, setMode] = useState<Mode>("character");
  const [spinning, setSpinning] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [lightbox, setLightbox] = useState<string | null>(null);
  const [qa, setQa] = useState<Result[] | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [spins, setSpins] = useState(readSpins);
  const [burst, setBurst] = useState(0);

  useEffect(() => { loadData().then(setData); return () => { if (timer.current) clearTimeout(timer.current); }; }, []);
  // Active dataset: whole collection ("all") or cover-boxes only ("cc").
  const active = useMemo<Dataset | null>(() => (data ? (data[scope] ?? {} as Dataset) : null), [data, scope]);
  const titleIdx = useMemo(() => (active ? buildTitleIndex(active) : null), [active]);
  const charsByUrl = useMemo(() => (active ? buildCharsByUrl(active) : null), [active]);

  const charPool = useMemo(() => (active ? GROUPS.flatMap(g => Object.keys(active[g] || {})).slice(0, 400) : []), [active]);
  const titlePool = useMemo(() => (titleIdx ? GROUPS.flatMap(g => Object.keys(titleIdx[g] || {})).slice(0, 400) : []), [titleIdx]);
  const artistPool = useMemo(() => (active ? Array.from(new Set(GROUPS.flatMap(g => Object.values(active[g] || {}).flat().map(c => c.artist).filter(Boolean) as string[]))).slice(0, 400) : []), [active]);

  const midLabel = mode === "character" ? "Character" : "Title";
  const midPool = mode === "character" ? charPool : titlePool;

  function doSpin() {
    if (!active || !titleIdx || spinning) return;
    setSpinning(true); setLightbox(null); setQa(null);
    const r = spin(active, titleIdx, mode);
    timer.current = setTimeout(() => {
      setResult(r); setSpinning(false);
      if (r) {
        setBurst(b => b + 1);
        setSpins(s => {
          const cur = s.day === today() ? s : { day: today(), n: 0, hist: [] };
          const label = r.character ? `${r.character}` : r.title;
          const n = { ...cur, n: cur.n + 1, hist: [{ label, r }, ...cur.hist.filter(h => h.label !== label)].slice(0, 8) };
          writeSpins(n); return n;
        });
      }
    }, 1400);
  }
  // Space bar pulls the lever (not while typing)
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key !== " " || (e.target as HTMLElement)?.closest("input,textarea,select,button")) return;
      e.preventDefault(); doSpin();
    };
    window.addEventListener("keydown", h); return () => window.removeEventListener("keydown", h);
  });
  const stats = useMemo(() => {
    if (!active) return null;
    const covers = GROUPS.flatMap(g => Object.values(active[g] || {}).flat());
    return { chars: GROUPS.reduce((n, g) => n + Object.keys(active[g] || {}).length, 0), covers: new Set(covers.map(c => c.url)).size,
      artists: new Set(covers.map(c => c.artist).filter(Boolean)).size, titles: titleIdx ? GROUPS.reduce((n, g) => n + Object.keys(titleIdx[g] || {}).length, 0) : 0 };
  }, [active, titleIdx]);
  const facts = useMemo(() => (result && active ? resultFacts(result, active) : []), [result, active]);

  function runQA() {
    if (!active || !titleIdx) return;
    const rows: Result[] = [];
    for (let i = 0; i < 25; i++) { const r = spin(active, titleIdx, mode); if (r) rows.push(r); }
    setQa(rows); setResult(null);
  }
  function exportQA() {
    if (!qa) return;
    const blob = new Blob([JSON.stringify(qa.map((r, i) => ({
      id: i + 1, mode: r.mode, publisher: r.group, character: r.character, title: r.title,
      artist: r.artist, cover_count: r.covers.length, covers: r.covers.map(c => c.url),
    })), null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = `comic-roulette-qa-${Date.now()}.json`; a.click();
  }

  return (
    <div className="rl-root">
      <style>{CR_CSS}</style>
      <div className="rl-header">
        <div className="rl-eyebrow">Comic Roulette</div>
        <h1>Can't pick what to read? Spin.</h1>
        <p className="rl-sub">Three drums, one pull. Every cover that lands is from your boxes, with its real cover artist and the characters verified on it.</p>
      </div>
      {stats && (
        <div className="rl-tiles">
          <div><b>{stats.chars.toLocaleString()}</b><span>characters</span></div>
          <div><b>{stats.titles.toLocaleString()}</b><span>titles</span></div>
          <div><b>{stats.artists.toLocaleString()}</b><span>cover artists</span></div>
          <div><b>{spins.n}</b><span>spins today{spins.n >= 10 ? " 🔥" : ""}</span></div>
        </div>
      )}

      <div className="rl-scope">
        {([["all", "🗂 Whole collection"], ["cc", "🖼 Cover boxes only"]] as [Scope, string][]).map(([sc, l]) => {
          const empty = sc === "cc" && data && !GROUPS.some(g => Object.keys(data.cc[g] || {}).length);
          return (
            <button key={sc} className={`rl-scope-btn${scope === sc ? " active" : ""}`}
              disabled={!!empty}
              title={empty ? "No cover-box characters yet — run the character enrichment" : ""}
              onClick={() => { setScope(sc); setResult(null); setQa(null); }}>{l}</button>
          );
        })}
      </div>

      <div className="rl-modes">
        {([["character", "Character"], ["title", "Title"], ["all", "✦ All"]] as [Mode, string][]).map(([m, l]) => (
          <button key={m} className={`rl-mode-btn${mode === m ? " active" : ""}`} onClick={() => { setMode(m); setResult(null); setQa(null); }}>{l}</button>
        ))}
      </div>

      <div className={`rl-cabinet${spinning ? " live" : ""}`}>
      <div className="rl-lights" aria-hidden>{Array.from({ length: 14 }, (_, i) => <i key={i} style={{ animationDelay: `${i * 0.09}s` }} />)}</div>
      <div className={`rl-machine${mode === "all" ? " lock" : ""}`}>
        {mode !== "all" && <Drum label="Publisher" value={result?.group ?? ""} spinning={spinning} pool={GROUPS} />}
        <Drum label={mode === "all" ? "Any Publisher · Title" : midLabel} value={mode === "all" ? (result?.title ?? "") : (mode === "character" ? (result?.character ?? "") : (result?.title ?? ""))} spinning={spinning} pool={midPool} />
        {mode !== "all" && <Drum label="Cover Artist" value={result?.artist ?? "—"} spinning={spinning} pool={artistPool} />}
      </div>

      <div className="rl-actions">
        <button className="rl-spin-btn" onClick={doSpin} disabled={!data || spinning}>{spinning ? "Spinning…" : data ? "🎰 PULL" : "Loading…"}</button>
      </div>
      <div className="rl-hint">or press the space bar</div>
      </div>
      {burst > 0 && <Confetti key={burst} k={burst} />}

      {spins.hist.length > 0 && (
        <div className="rl-hist"><span>Today's spins</span>
          {spins.hist.map(h => <button key={h.label} className={result && (result.character ?? result.title) === h.label ? "on" : ""} onClick={() => setResult(h.r)}>{h.label}</button>)}
        </div>
      )}

      {result && <ResultPanel r={result} onOpen={setLightbox} dim={spinning} charsByUrl={charsByUrl} facts={facts} />}

      <details className="rl-tools">
        <summary>Tools · check the matching</summary>
        <div className="rl-actions" style={{ marginTop: 10, justifyContent: "flex-start" }}>
          <button className="rl-qa-btn" onClick={runQA} disabled={!data || spinning} title="Generate 25 spins to review">QA · 25 spins</button>
          {qa && <button className="rl-qa-btn" onClick={exportQA}>Export JSON</button>}
        </div>
      </details>

      {qa && (
        <div className="rl-qa">
          <div className="rl-qa-head">{qa.length} spins · {mode} mode — eyeball each row's artist/characters against the covers</div>
          {qa.map((r, i) => (
            <div key={i} className="rl-qa-row">
              <div className="rl-qa-meta">
                <span className="rl-qa-n">#{i + 1}</span>
                <span className={`rl-chip rl-${r.group.toLowerCase()}`}>{r.group}</span>
                {r.character && <strong>{r.character}</strong>}
                <span className="rl-title">{r.title}</span>
                {r.artist && <span className="rl-artist">{r.artist}</span>}
              </div>
              <div className="rl-qa-thumbs">
                {r.covers.slice(0, 8).map((c, j) => <img key={j} src={c.url} loading="lazy" onClick={() => setLightbox(c.url)} alt="" />)}
              </div>
            </div>
          ))}
        </div>
      )}

      {lightbox && <div className="rl-lightbox" onClick={() => setLightbox(null)}><img src={lightbox} alt="cover" /></div>}
    </div>
  );
}

function ResultPanel({ r, onOpen, dim, charsByUrl, facts }: { r: Result; onOpen: (u: string) => void; dim?: boolean; charsByUrl?: Map<string, string[]> | null; facts: string[] }) {
  const lead = r.covers[0];
  return (
    <div className="rl-result" style={dim ? { opacity: 0.35, transition: "opacity .2s" } : { transition: "opacity .2s" }}>
      <div className="rl-hero">
        {lead && <figure className="rl-hero-cover" onClick={() => onOpen(lead.url)}><img src={lead.url} alt={`${lead.title} #${lead.issue}`} /></figure>}
        <div className="rl-hero-body">
          <div className="rl-result-head">
            <span className={`rl-chip rl-${r.group.toLowerCase()}`}>{r.group}</span>
            <span className="rl-count">{r.covers.length} cover{r.covers.length !== 1 ? "s" : ""}</span>
          </div>
          <h2 className="rl-hero-t">{r.character ?? r.title}</h2>
          <div className="rl-hero-s">{r.character && r.title ? <>mostly in <em>{r.title}</em></> : null}{r.artist && <> · covers by <b>{r.artist}</b></>}</div>
          {facts.length > 0 && <ul className="rl-facts">{facts.map(f => <li key={f}>{f}</li>)}</ul>}
          <div className="rl-links">
            {r.title && <button onClick={() => navTo("title", { title: r.title })}>📚 {r.title} on the Title page</button>}
            {r.artist && <button onClick={() => navTo("coverreview", { creative: r.artist! })}>🎨 Every {r.artist} cover</button>}
          </div>
        </div>
      </div>
      <div className="rl-grid">
        {r.covers.slice(1).map((c, i) => (
          <figure key={c.url + i} className="rl-cover" onClick={() => onOpen(c.url)}>
            <img src={c.url} alt={`${c.title} #${c.issue}`} loading="lazy" />
            <figcaption>
              <span className="rl-cap-title">{c.title} {c.issue && `#${c.issue}`}</span>
              {c.artist && <span className="rl-cap-artist">cover: {c.artist}</span>}
              {(() => {
                const ch = charsByUrl?.get(c.url);
                return ch && ch.length
                  ? <span className="rl-cap-chars">{ch.join(" · ")}</span>
                  : null;
              })()}
            </figcaption>
          </figure>
        ))}
      </div>
    </div>
  );
}

const CR_CSS = `
.rl-root { max-width:calc(1100px + var(--wide, 0px)); margin: 0 auto; padding: 1.5rem 1rem 4rem; background:#f5f5f7; color:#1d1d1f;
  font-family:-apple-system,BlinkMacSystemFont,"SF Pro Display","Segoe UI",Roboto,sans-serif; min-height:calc(100vh - 120px); box-sizing:border-box;
  --muted:#86868b; --border:rgba(0,0,0,.1); --surface2:#fff; --text:#1d1d1f; }
.rl-eyebrow { font-size:.78rem; font-weight:600; letter-spacing:.08em; text-transform:uppercase; color:#86868b; }
.rl-header h1 { margin: 4px 0 4px; font-size: clamp(1.8rem,4.4vw,2.7rem); font-weight:700; letter-spacing:-.02em; line-height:1.08; }
.rl-sub { color: #6e6e73; margin: 0 0 1rem; max-width: 640px; }
.rl-tiles { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:12px; margin-bottom:1rem; }
.rl-tiles div { background:#fff; border-radius:18px; padding:12px 14px; box-shadow:0 1px 2px rgba(0,0,0,.04),0 8px 24px rgba(0,0,0,.05); }
.rl-tiles b { display:block; font-size:1.5rem; font-weight:800; letter-spacing:-.02em; }
.rl-tiles span { font-size:.76rem; color:#86868b; }
.rl-cabinet { position:relative; background:radial-gradient(120% 90% at 50% 0%,#3a1d5e 0%,#14101f 70%); border-radius:28px; padding:28px 18px 18px; margin:0 0 1rem;
  box-shadow:0 24px 50px rgba(20,10,40,.35), inset 0 0 0 2px rgba(255,255,255,.06); }
.rl-cabinet .rl-scope-btn, .rl-cabinet .rl-mode-btn { color:#d4d4d8; border-color:rgba(255,255,255,.18); background:rgba(255,255,255,.06); }
.rl-lights { position:absolute; top:10px; left:24px; right:24px; display:flex; justify-content:space-between; pointer-events:none; }
.rl-lights i { width:8px; height:8px; border-radius:50%; background:#fde68a; box-shadow:0 0 8px #fde68a; opacity:.35; }
.rl-cabinet.live .rl-lights i { animation: rl-blink .5s ease-in-out infinite alternate; }
@keyframes rl-blink { from { opacity:.25; } to { opacity:1; } }
.rl-hint { text-align:center; font-size:.72rem; color:#a1a1aa; margin-top:-1.2rem; }
.rl-hist { display:flex; flex-wrap:wrap; gap:6px; align-items:center; margin:0 0 1.2rem; }
.rl-hist span { font-size:.72rem; font-weight:700; letter-spacing:.08em; text-transform:uppercase; color:#86868b; margin-right:4px; }
.rl-hist button { border:1px solid rgba(0,0,0,.08); background:#fff; border-radius:999px; padding:4px 11px; font:inherit; font-size:.78rem; cursor:pointer; max-width:100%; overflow-wrap:anywhere; }
.rl-hist button.on { background:#1d1d1f; color:#fff; }
.rl-hero { display:grid; grid-template-columns:220px minmax(0,1fr); gap:22px; background:#fff; border-radius:22px; padding:18px; margin-bottom:1rem;
  box-shadow:0 1px 2px rgba(0,0,0,.04),0 8px 28px rgba(0,0,0,.06); animation: rl-rise .5s cubic-bezier(.2,.8,.2,1); }
@keyframes rl-rise { from { transform:translateY(12px); opacity:0; } to { transform:none; opacity:1; } }
.rl-hero-cover { margin:0; cursor:zoom-in; }
.rl-hero-cover img { width:100%; aspect-ratio:2/3; object-fit:contain; border-radius:14px; box-shadow:0 18px 40px rgba(0,0,0,.25); display:block; background:#e8e8ed; }
.rl-hero-body { min-width:0; display:flex; flex-direction:column; gap:8px; }
.rl-hero-t { margin:0; font-size:clamp(1.5rem,3.6vw,2.2rem); font-weight:800; letter-spacing:-.02em; line-height:1.1; overflow-wrap:anywhere; }
.rl-hero-s { color:#6e6e73; font-size:.95rem; overflow-wrap:anywhere; }
.rl-facts { margin:4px 0 0; padding-left:18px; color:#3a3a3c; font-size:.9rem; line-height:1.5; }
.rl-links { display:flex; flex-wrap:wrap; gap:8px; margin-top:auto; }
.rl-links button { border:none; border-radius:999px; padding:8px 14px; font:inherit; font-size:.85rem; font-weight:600; cursor:pointer; background:rgba(0,0,0,.06); color:#1d1d1f; max-width:100%; overflow-wrap:anywhere; text-align:left; }
.rl-links button:first-child { background:#1d1d1f; color:#fff; }
.rl-tools { margin-top:1.5rem; font-size:.85rem; color:#6e6e73; }
.rl-tools summary { cursor:pointer; }
.rl-confetti { position:fixed; left:50%; top:45%; width:0; height:0; pointer-events:none; z-index:60; }
.rl-confetti span { position:absolute; width:8px; height:12px; border-radius:2px; opacity:0; animation: rl-confetti 1.3s cubic-bezier(.15,.7,.3,1) forwards; }
@keyframes rl-confetti { 0% { opacity:1; transform:translate(0,0) rotate(0); } 100% { opacity:0; transform:translate(var(--x), calc(var(--y) * -1 + 180px)) rotate(var(--r)); } }
@media (max-width:640px) { .rl-tiles { grid-template-columns:repeat(2,minmax(0,1fr)); } .rl-hero { grid-template-columns:1fr; } .rl-hero-cover { max-width:200px; } }
@media (prefers-reduced-motion:reduce) { .rl-hero, .rl-cabinet.live .rl-lights i { animation:none; } }
.rl-scope { display: flex; gap: .5rem; justify-content: center; margin-bottom: .6rem; }
.rl-scope-btn { background: transparent; border: 1px solid var(--border,#2c2c38); color: var(--muted,#999); padding: .35rem 1rem; border-radius: 8px; cursor: pointer; font-weight: 600; font-size: .8rem; }
.rl-scope-btn.active { background: #0891b2; border-color: #0891b2; color: #fff; }
.rl-scope-btn:disabled { opacity: .4; cursor: not-allowed; }
.rl-modes { display: flex; gap: .5rem; justify-content: center; margin-bottom: 1rem; }
.rl-mode-btn { background: var(--surface2,#1a1a22); border: 1px solid var(--border,#2c2c38); color: var(--muted,#999); padding: .4rem 1.1rem; border-radius: 999px; cursor: pointer; font-weight: 600; font-size: .85rem; }
.rl-mode-btn.active { background: #c0392b; border-color: #c0392b; color: #fff; }
.rl-machine { display: grid; grid-template-columns: repeat(3, 1fr); gap: 1rem; margin: 0 auto 1.25rem; max-width: 760px; }
.rl-machine.lock { grid-template-columns: 1fr; max-width: 420px; }
.rl-drum-label { font-size: .72rem; text-transform: uppercase; letter-spacing: .08em; color: var(--muted,#888); margin-bottom: .4rem; text-align: center; }
.rl-drum-window { background: linear-gradient(180deg,#1a1a22,#0d0d12); border: 2px solid #2c2c38; border-radius: 12px; height: 84px; display: flex; align-items: center; justify-content: center; padding: 0 .75rem; box-shadow: inset 0 2px 12px rgba(0,0,0,.6); overflow: hidden; }
.rl-drum-window.spinning { border-color: #c0392b; }
.rl-drum-value { font-weight: 700; font-size: 1.05rem; color: #fff; text-align: center; line-height: 1.15; }
.rl-drum-window.spinning .rl-drum-value { opacity: .55; filter: blur(.4px); }
.rl-actions { display: flex; gap: .75rem; justify-content: center; align-items: center; margin-bottom: 2rem; }
.rl-spin-btn { padding: .8rem 2.6rem; font-size: 1.1rem; font-weight: 800; letter-spacing: .1em; color: #fff; background: linear-gradient(180deg,#e74c3c,#c0392b); border: none; border-radius: 999px; cursor: pointer; box-shadow: 0 4px 16px rgba(192,57,43,.5); }
.rl-spin-btn:disabled { opacity: .6; cursor: default; }
.rl-qa-btn { padding: .55rem 1.1rem; font-weight: 700; color: var(--text,#eee); background: var(--surface2,#1a1a22); border: 1px solid var(--border,#2c2c38); border-radius: 999px; cursor: pointer; }
.rl-result-head, .rl-qa-meta { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; margin-bottom: 1rem; font-size: 1.02rem; }
.rl-chip { font-size: .72rem; font-weight: 700; padding: .15rem .5rem; border-radius: 6px; color: #fff; }
.rl-dc { background:#0476F2; } .rl-marvel { background:#ED1D24; } .rl-image { background:#111; border:1px solid #444; } .rl-other { background:#6b5b95; }
.rl-title { color: var(--muted,#888); } .rl-artist { color:#b45309; font-weight:600; } .rl-count { margin-left:auto; color:var(--muted,#888); font-size:.85rem; }
.rl-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px,1fr)); gap: .9rem; }
.rl-cover { margin: 0; cursor: pointer; background:#fff; border-radius:14px; overflow:hidden; transition: transform .2s; box-shadow:0 1px 2px rgba(0,0,0,.04),0 8px 22px rgba(0,0,0,.08); }
.rl-cover:hover { transform: translateY(-3px); }
.rl-cover img { width:100%; aspect-ratio: 2/3; object-fit:contain; background:#e8e8ed; display:block; }
.rl-cover figcaption { padding: .5rem .55rem .6rem; font-size: .75rem; display:flex; flex-direction:column; gap:3px; }
.rl-cap-title { font-weight:700; color:#1d1d1f; line-height:1.25; }
.rl-cap-artist { color:#b45309; font-weight:600; }
.rl-cap-chars { color:#6e6e73; font-size:.72rem; line-height:1.4; }
.rl-qa-head { color: var(--muted,#888); font-size: .85rem; margin-bottom: .75rem; }
.rl-qa-row { border-top: 1px solid var(--border,#26262f); padding: .7rem 0; }
.rl-qa-meta { margin-bottom: .4rem; font-size: .9rem; }
.rl-qa-n { color: var(--muted,#888); font-weight: 700; }
.rl-qa-thumbs { display: flex; gap: .4rem; flex-wrap: wrap; }
.rl-qa-thumbs img { width: 54px; height: 81px; object-fit:contain; border-radius: 4px; cursor: pointer; background:#15151c; }
.rl-lightbox { position: fixed; inset:0; background: rgba(0,0,0,.9); display:flex; align-items:center; justify-content:center; z-index: 1000; cursor: zoom-out; }
.rl-lightbox img { max-width: 92vw; max-height: 92vh; border-radius: 6px; }
`;
