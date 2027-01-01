// Dec 31 (Robert): "Add a category called cover by character, with the ability to search for a character and see related
// covers". Search any character; every book that names them is shown as a cover wall, in four tiers by WHERE the name
// appears - the variant / cover notes (most likely on the cover), their own series title, a key / first appearance,
// or only the story text.
// Dec 31 (Robert: "check the data from the cover roulette game"): comic_roulette.json holds VISION-VERIFIED cover
// characters for ~8,800 covers. They are the top tier, matched by the book's OWN cover image URL (coverUrlOwn - never a
// Title+Issue fallback), so a hit is exact to the volume. Text tiers only add books vision has not matched.
import { useEffect, useMemo, useState } from "react";
import { DATA, type Comic } from "@/data/data";
import ComicDrawer from "@/components/ComicDrawer";
import { CoverImage, coversReady, coverUrlOwn } from "@/components/CoverImage";
import { bookLabel } from "@/lib/selling";

type Tier = "vision" | "crowd" | "cover" | "series" | "key" | "story";
// Dec 31 (Robert: a Storm search - "most of these are wrong, including Firestorm"): a crowd cover (5+ faces: Uncanny
// X-Men #142, X-Force #16) and the text-only tiers are LOOSE matches - hidden until "Show loose matches".
const LOOSE = new Set<Tier>(["crowd", "key", "story"]);
const FEATURED_MAX = 4;   // cast size on the cover: 1-4 faces = the character is a subject of the cover
const TIERS: [Tier, string, string][] = [
  ["vision", "👁 Featured on the cover", "the cover scan saw them on this exact cover, with 4 or fewer characters"],
  ["crowd", "👥 In a crowd cover", "the cover scan saw them among 5+ characters"],
  ["series", "📚 Their series", "the name is in the title"],
  ["cover", "🎨 Cover / variant notes", "the name is in the book's variant or cover notes"],
  ["key", "⭐ Key / first appearance", "named in the key or first-appearance notes"],
  ["story", "📖 In the story", "only named in the story, arc or pitch text"],
];
// Quick picks: the most-seen characters on your covers (vision scan counts, Dec 2026)
const POPULAR = ["Batman", "Captain America", "Wolverine", "Superman", "Wonder Woman", "Iron Man", "The Flash", "Green Lantern",
  "Thor", "Black Widow", "Hulk", "Cyclops", "Storm", "Robin", "Hawkeye", "Spider-Man", "Black Panther", "Psylocke", "Aquaman",
  "Magneto", "Emma Frost", "Jean Grey", "Scarlet Witch", "Deadpool", "Nightwing", "Zatanna", "Harley Quinn", "Poison Ivy",
  "Catwoman", "Venom", "Doctor Doom", "Joker", "Static", "Red Hood"];

type Roulette = { all: Record<string, Record<string, { url: string; n?: number }[]>> };
const BASE = import.meta.env.BASE_URL?.replace(/\/$/, "") ?? "";
type Vis = { byUrl: Map<string, string[]>; cast: Map<string, number>; names: [string, number][] };
let vision: Promise<Vis> | null = null;
function loadVision() {
  if (!vision) vision = Promise.all([fetch(`${BASE}/comic_roulette.json`).then(r => r.json()) as Promise<Roulette>, coversReady()])
    .then(([d]) => {
      const byUrl = new Map<string, string[]>(), n = new Map<string, number>(), cast = new Map<string, number>();
      for (const chars of Object.values(d.all || {}))
        for (const [ch, list] of Object.entries(chars))
          for (const e of list) {
            const a = byUrl.get(e.url) || []; if (!a.includes(ch)) a.push(ch); byUrl.set(e.url, a); n.set(ch, (n.get(ch) || 0) + 1);
            if (e.n) cast.set(e.url, Math.max(cast.get(e.url) || 0, e.n));
          }
      return { byUrl, cast, names: [...n.entries()].sort((a, b) => b[1] - a[1]) };
    }).catch(() => ({ byUrl: new Map(), cast: new Map(), names: [] }));
  return vision;
}

// "The Flash" = "Flash", "Storm (variant)" = "Storm" - but "Sue Storm" is not Storm (exact name, not a word match)
const vnorm = (s: string) => s.toLowerCase().replace(/\s*\(variant\)\s*$/, "").replace(/^the\s+/, "").trim();
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const num = (y: string) => parseInt(y, 10) || 9999;

function tierOf(c: Comic, re: RegExp): Tier | null {
  if (re.test(c.Title || "")) return "series";            // their own book - it's on the cover
  if (re.test(`${c.Seller_Notes || ""} ${c.Category || ""}`)) return "cover";
  if (re.test(`${c.First_App || ""} ${c.Key_Reason || ""}`)) return "key";
  if (re.test(`${c.Content || ""} ${c.Story_Pitch || ""} ${c.Story_Arc || ""} ${c.Arc || ""}`)) return "story";
  return null;
}

export default function CoversByCharacter() {
  const all = DATA.comics as Comic[];
  const [q, setQ] = useState(() => { try { return localStorage.getItem("brbCoverChar") || ""; } catch { return ""; } });
  const [only, setOnly] = useState<Tier | "all">("all");
  const [drawer, setDrawer] = useState<Comic | null>(null);
  const [vis, setVis] = useState<Vis | null>(null);
  const [loose, setLoose] = useState(false);
  useEffect(() => { let on = true; loadVision().then(v => on && setVis(v)); return () => { on = false; }; }, []);
  const pick = (v: string) => { setQ(v); setOnly("all"); try { localStorage.setItem("brbCoverChar", v); } catch { /* private mode */ } };

  const hits = useMemo(() => {
    const name = q.trim().replace(/^the\s+/i, "");
    if (name.length < 2) return [] as { c: Comic; t: Tier }[];
    const re = new RegExp(`(^|[^a-z0-9])${esc(name)}($|[^a-z0-9])`, "i");
    const want = vnorm(name);
    const exact = !!vis?.names.some(([n]) => vnorm(n) === want);
    const onCover = (ch: string) => (exact ? vnorm(ch) === want : re.test(ch));
    const out: { c: Comic; t: Tier }[] = [];
    for (const c of all) {
      const u = vis ? coverUrlOwn(c) : null;
      const seen = u ? vis!.byUrl.get(u) : undefined;
      const t: Tier | null = seen && seen.some(onCover) ? ((vis!.cast.get(u!) || 1) > FEATURED_MAX ? "crowd" : "vision") : tierOf(c, re);
      if (t) out.push({ c, t });
    }
    return out.sort((a, b) => num(a.c.Year) - num(b.c.Year) || a.c.Title.localeCompare(b.c.Title) || (parseFloat(a.c.Issue) || 0) - (parseFloat(b.c.Issue) || 0));
  }, [q, all, vis]);
  const counts = useMemo(() => Object.fromEntries(TIERS.map(([t]) => [t, hits.filter(h => h.t === t).length])) as Record<Tier, number>, [hits]);
  const strict = hits.filter(h => loose || !LOOSE.has(h.t));
  const shown = (only === "all" ? strict : hits.filter(h => h.t === only)).slice(0, 400);

  return (
    <div className="cbc">
      <style>{CSS}</style>
      <div className="cbc-hero">
        <h2>Cover by character</h2>
        <p>Type a character to see every cover in your collection that features them, oldest first.</p>
        <input className="cbc-q" value={q} onChange={e => pick(e.target.value)} placeholder="Search a character - e.g. Zatanna, Storm, Static" autoFocus list="cbc-names" />
        <datalist id="cbc-names">{(vis?.names || []).slice(0, 2500).map(([n]) => <option key={n} value={n} />)}</datalist>
        <div className="cbc-vis">{vis ? (vis.byUrl.size ? `👁 ${vis.names.length.toLocaleString()} characters verified on ${vis.byUrl.size.toLocaleString()} covers by the cover scan` : "Cover scan data not available - text matches only") : "Loading the cover scan…"}</div>
        <div className="cbc-pop">{POPULAR.map(p => <button key={p} className={q.toLowerCase() === p.toLowerCase() ? "on" : ""} onClick={() => pick(p)}>{p}</button>)}</div>
      </div>
      {q.trim().length >= 2 && (
        <>
          <div className="cbc-tiers">
            <button className={only === "all" ? "on" : ""} onClick={() => setOnly("all")}>{loose ? "All" : "Best matches"} <b>{strict.length.toLocaleString()}</b></button>
            {TIERS.filter(([t]) => loose || !LOOSE.has(t)).map(([t, label, why]) => (
              <button key={t} className={only === t ? "on" : ""} disabled={!counts[t]} title={why} onClick={() => setOnly(t)}>{label} <b>{counts[t]}</b></button>
            ))}
            <button className="cbc-loose" onClick={() => { setLoose(l => !l); setOnly("all"); }}>{loose ? "Hide loose matches" : `Show loose matches (${hits.length - strict.length})`}</button>
          </div>
          {!hits.length && <p className="cbc-none">No book names "{q.trim()}" yet - try another spelling or their hero name.</p>}
          <div className="cbc-grid">
            {shown.map(({ c, t }, i) => (
              <button key={(c.Entry || "") + bookLabel(c) + c.Box + i} className="cbc-card" onClick={() => setDrawer(c)} title={`${bookLabel(c)} (${c.Year}) · Box ${c.Box}`}>
                <CoverImage comic={c} width={150} height={225} titleLink={false} style={{ borderRadius: 10, width: "100%", height: "auto", aspectRatio: "2 / 3" }} />
                <span className="cbc-t">{c.Title} #{c.Issue}</span>
                <span className="cbc-m">{c.Year}{c.Cover_Artist ? ` · ${c.Cover_Artist}` : ""}</span>
                <span className={`cbc-tag ${t}`}>{TIERS.find(x => x[0] === t)![1]}</span>
              </button>
            ))}
          </div>
          {shown.length < (only === "all" ? strict.length : counts[only as Tier]) && <p className="cbc-none">Showing the first 400 - pick a tier above to narrow it.</p>}
        </>
      )}
      {drawer && <ComicDrawer comic={drawer as never} onClose={() => setDrawer(null)} />}
    </div>
  );
}

const CSS = `
.cbc{max-width:1200px;margin:0 auto;padding:16px;box-sizing:border-box}
.cbc-hero{background:linear-gradient(135deg,#3b0764,#1e1b4b);color:#fff;border-radius:20px;padding:20px 18px;margin-bottom:14px}
.cbc-hero h2{margin:0 0 4px;font-size:1.6rem}
.cbc-hero p{margin:0 0 12px;opacity:.85}
.cbc-q{width:100%;box-sizing:border-box;font-size:1.05rem;padding:12px 14px;border-radius:12px;border:0;outline:none;color:#111}
.cbc-vis{font-size:.78rem;opacity:.8;margin-top:8px}
.cbc-tag.vision{background:#bbf7d0}
.cbc-tiers button.cbc-loose{background:transparent;text-decoration:underline;color:inherit}
.cbc-pop{display:flex;flex-wrap:wrap;gap:6px;margin-top:12px}
.cbc-pop button,.cbc-tiers button{all:unset;cursor:pointer;font-size:.8rem;padding:5px 10px;border-radius:999px;background:rgba(255,255,255,.14);color:inherit}
.cbc-pop button.on{background:#fbbf24;color:#111;font-weight:700}
.cbc-tiers{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 14px}
.cbc-tiers button{background:#eef0f4;color:#1f2937}
.cbc-tiers button.on{background:#3b0764;color:#fff}
.cbc-tiers button:disabled{opacity:.4;cursor:default}
.cbc-tiers b{margin-left:4px}
.cbc-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:14px}
.cbc-card{all:unset;cursor:pointer;display:flex;flex-direction:column;gap:3px;min-width:0}
.cbc-t{font-weight:700;font-size:.85rem;overflow-wrap:anywhere}
.cbc-m{font-size:.75rem;opacity:.7;overflow-wrap:anywhere}
.cbc-tag{align-self:flex-start;font-size:.68rem;padding:2px 7px;border-radius:999px;background:#eef0f4;color:#1f2937}
.cbc-tag.cover{background:#fde68a}
.cbc-none{opacity:.7}
@media (max-width:480px){.cbc{padding:10px}.cbc-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}}
@media (prefers-color-scheme:dark){.cbc-tiers button{background:#1f2937;color:#e5e7eb}.cbc-tag{background:#1f2937;color:#e5e7eb}.cbc-tag.cover{background:#92400e;color:#fff}.cbc-tag.vision{background:#166534;color:#fff}}
`;
