import { useState, useEffect, useCallback, useRef } from "react";
import { getCoverSvgUrl, type ComicLike } from "@/utils/coverThumbnails";
import { coverId, flagKind as coverFlagKind, setFlagKind as setCoverFlagKind, type FlagKind } from "@/lib/coverFlags";
import { NavPills } from "@/components/NavPills";
import { memoryAlphaUrl } from "@/lib/arc";
import { slabPhoto, slabFileUrl } from "@/components/Slab";
import { haloOf, haloClass, haloLabel } from "@/lib/halo";

const BASE = import.meta.env.BASE_URL?.replace(/\/$/, "") ?? "";

// ── Static cover map loaded once from /covers.json ───────────────────────────
let coversMap: Record<string, { url: string | null; large?: string | null }> | null = null;
let coversLoading: Promise<void> | null = null;

// Fallback index: normalized "title|||issue" → url, built ONLY from entries whose
// normalized key maps to a single distinct url. Rescues covers orphaned by a title
// rename (e.g. "Icon & Rocket: Season One" vs the stored "Icon and Rocket", or
// "&" vs "and", ":" vs ",", "x" vs "X"). Ambiguous keys (same title+issue across
// multiple volumes/urls) are intentionally EXCLUDED so a rename fix never pastes a
// wrong-volume cover onto a book — Volume stays significant.
let normIndex: Map<string, string> | null = null;
const normTitle = (t: string) =>
  t.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
const normIssue = (i: string) =>
  String(i).replace(/^#/, "").replace(/^0+(\d)/, "$1").trim();
const normCoverKey = (title: string, issue: string) =>
  `${normTitle(title)}|||${normIssue(issue)}`;

function buildNormIndex(map: Record<string, { url: string | null }>) {
  const groups = new Map<string, Set<string>>();
  for (const [k, v] of Object.entries(map)) {
    const url = v?.url;
    if (!url) continue;
    const p = k.split("|||");
    if (p.length < 2) continue;
    const nk = `${normTitle(p[0])}|||${normIssue(p[1])}`;
    (groups.get(nk) ?? groups.set(nk, new Set()).get(nk)!).add(url);
  }
  const idx = new Map<string, string>();
  for (const [nk, urls] of groups) if (urls.size === 1) idx.set(nk, [...urls][0]);
  return idx;
}

// Dec 24 (Robert: "no placeholders if the book has a cover anywhere"): a cover filed under ANOTHER key for the same
// title + issue - an old Volume number (Gambit|||5|||1 for a Vol 6 book) or a variant-labelled issue ('5 (variant)') -
// is used only when it fits THIS book: its date within a year of the book's Year, or a Fandom file named for the book's
// own volume (Runaways_Vol_4_2.jpg). Several fitting covers = the first one; none fitting = still a placeholder, so a
// wrong-era image never stands in (volume rule).
let eraIndex: Map<string, { url: string; year: number | null; key: string }[]> = new Map();
const yearOf = (v: unknown) => { const m = String(v ?? "").match(/(?:19|20)\d\d/); return m ? Number(m[0]) : null; };
const baseIssue = (i: string) => normIssue(String(i).replace(/\s*\(.*?\)\s*$/, ""));
function buildEraIndex(map: Record<string, { url: string | null; date?: string }>) {
  const idx = new Map<string, { url: string; year: number | null; key: string }[]>();
  for (const [k, v] of Object.entries(map)) {
    if (!v?.url) continue;
    const p = k.split("|||");
    if (p.length < 2) continue;
    const nk = `${normTitle(p[0])}|||${baseIssue(p[1])}`;
    (idx.get(nk) ?? idx.set(nk, []).get(nk)!).push({ url: v.url, year: yearOf(v.date), key: k });
  }
  return idx;
}
function eraFallback(c: ComicLike): string | null {
  const x = c as { Year?: string | number; Volume?: string | number };
  const y = yearOf(x.Year), vol = String(x.Volume ?? "").trim(), iss = baseIssue(String(c.Issue));
  const cands = eraIndex.get(`${normTitle(c.Title)}|||${iss}`) ?? [];
  const volRe = vol ? new RegExp(`Vol_${vol.replace(/[^0-9]/g, "")}_${iss.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[._]`) : null;
  const fit = cands.find(e => (y && e.year ? Math.abs(e.year - y) <= 1 : !!(volRe && vol && volRe.test(e.url))));
  return fit?.url ?? null;
}

// Dec 6: per-COPY variant covers (brb_variant_covers.py) keyed Title|||Issue|||Volume|||Box - the
// variant you own. Checked before covers.json, so other copies of the same book keep the main cover.
let variantMap: Record<string, { url: string; large?: string }> = {};
const variantKey = (c: ComicLike) => {
  const x = c as { Volume?: string | number; Box?: string };
  return `${c.Title}|||${String(c.Issue)}|||${String(x.Volume || "1").trim()}|||${String(x.Box ?? "").trim()}`;
};
const variantOf = (c: ComicLike) => ((c as { Box?: string }).Box ? variantMap[variantKey(c)] : undefined);
/** Dec 6: this exact copy already shows its own variant cover (variant_covers.json).
 *  Dec 20: or a cover YOU pasted (manual link / shop or Image page) - you picked that image for this book, so it is the
 *  right cover (Dark Knight Returns Facsimile #4 Cover D kept re-flagging "Likely variant" after its link was applied). */
export const hasVariantCover = (c: ComicLike) => !!variantOf(c)?.url || /manual|image-page/.test(coverSourceSync(c) || "");

export const PLACEHOLDER_RE = /(?:^|[/_-])(?:blank|no[-_]?image|noimage|placeholder|image[-_]not[-_]available|default[-_]cover)\.(?:png|jpe?g|gif|webp)/i;
function loadCovers(): Promise<void> {
  if (coversMap !== null) return Promise.resolve();
  if (coversLoading) return coversLoading;
  coversLoading = Promise.all([
    fetch(`${BASE}/covers.json`).then(r => r.json()),
    fetch(`${BASE}/variant_covers.json`).then(r => (r.ok ? r.json() : {})).catch(() => ({})),
  ])
    .then(([data, vars]) => {
      // Dec 17: a stored "blank" / "no image" stand-in (Comic Vine's blank.png on 3 Firefly books) is NOT a cover -
      // drop it so the book counts as missing and lands on Missing covers (same rule as brb_cover_quality.py).
      for (const k of Object.keys(data || {})) if (PLACEHOLDER_RE.test(String(data[k]?.url ?? ""))) delete data[k];
      coversMap = data; normIndex = buildNormIndex(data); eraIndex = buildEraIndex(data); variantMap = (vars && typeof vars === "object" ? vars : {}) as typeof variantMap; })
    .catch(() => { coversMap = {}; normIndex = new Map(); });
  return coversLoading;
}

// Pre-load covers as soon as the module is imported
loadCovers();

const memCache = new Map<string, string | null>();
const inFlight  = new Map<string, Promise<string | null>>();

function cacheKey(c: ComicLike) {
  const vol = String((c as { Volume?: string | number }).Volume || "1").trim();
  return `${c.Title}|||${c.Issue}|||${vol}`;
}

/** Clears the client-side memory cache for a specific comic so it re-fetches. */
export function clearCoverMemCache(title: string, issue: string | number) {
  memCache.delete(`${title}|||${issue}`);
}

async function fetchCover(c: ComicLike): Promise<string | null> {
  await loadCovers();
  const v = variantOf(c);
  if (v?.url) return v.url;
  const key = cacheKey(c);
  if (memCache.has(key)) return memCache.get(key)!;
  if (inFlight.has(key)) return inFlight.get(key)!;

  const p = (async () => {
    try {
      await loadCovers();
      const issueStr = String(c.Issue);
      // Lookup priority: volume-aware key → legacy key → legacy with # prefix
      const entry =
        coversMap?.[key] ??
        coversMap?.[`${c.Title}|||${issueStr}`] ??
        coversMap?.[`${c.Title}|||#${issueStr.replace(/^#/, "")}`] ??
        null;
      // Rename-tolerant fallback: only when the exact keys miss, and only when the
      // normalized title+issue resolves to a single unambiguous cover.
      const url =
        entry?.url ??
        normIndex?.get(normCoverKey(c.Title, issueStr)) ??
        eraFallback(c) ??
        null;
      memCache.set(key, url);
      return url;
    } catch {
      memCache.set(key, null);
      return null;
    } finally {
      inFlight.delete(key);
    }
  })();

  inFlight.set(key, p);
  return p;
}

/** Resolves once covers.json has loaded — for pages that scan the whole
 *  collection for missing covers up front. */
export function coversReady(): Promise<void> { return loadCovers(); }

/** Synchronous cover lookup against the already-loaded map (call after
 *  coversReady()). Returns the resolved URL or null when the book has no cover.
 *  Mirrors fetchCover's key priority exactly. */
export function coverUrlSync(c: ComicLike): string | null {
  if (!coversMap) return null;
  const v = variantOf(c);
  if (v?.url) return v.url;
  const key = cacheKey(c);
  const issueStr = String(c.Issue);
  const entry =
    coversMap[key] ??
    coversMap[`${c.Title}|||${issueStr}`] ??
    coversMap[`${c.Title}|||#${issueStr.replace(/^#/, "")}`] ??
    null;
  return entry?.url ?? normIndex?.get(normCoverKey(c.Title, issueStr)) ?? eraFallback(c) ?? null;
}

/** Dec 31: the cover stored under THIS book's own key (or its chosen variant) - never a Title+Issue or era
 *  fallback, so a match on it is exact to the volume (Cover by character's vision tier). */
export function coverUrlOwn(c: ComicLike): string | null {
  if (!coversMap) return null;
  const v = variantOf(c);
  if (v?.url) return v.url;
  return coversMap[cacheKey(c)]?.url ?? null;
}

/** The source tag of the resolved cover ("fandom-page", "fandom-dc-yg",
 *  "comicvine", "manual-link", …), or null when the book has no cover. Lets a
 *  page tell apart covers that came from a Fandom link vs other sources. */
export function coverSourceSync(c: ComicLike): string | null {
  if (!coversMap) return null;
  const issueStr = String(c.Issue);
  const entry =
    coversMap[cacheKey(c)] ??
    coversMap[`${c.Title}|||${issueStr}`] ??
    coversMap[`${c.Title}|||#${issueStr.replace(/^#/, "")}`] ??
    null;
  return (entry as { source?: string } | null)?.source ?? null;
}

interface Props {
  comic: { Title: string; Issue: string | number; Publisher?: string; Year?: string; Key?: string; Signed?: string; Volume?: string };
  width?: number;
  height?: number;
  onClick?: (largeUrl: string | null) => void;
  className?: string;
  style?: React.CSSProperties;
  objectFit?: "cover" | "contain";
  /** Show the (t) badge that opens every cover of this title. Default on. */
  titleLink?: boolean;
  /** Dec 6: called when this book ends up on a placeholder (no cover, or the image failed to load) -
   *  homepage sections use it to drop the card, since home never shows placeholders. */
  onMissing?: () => void;
}

export function CoverImage({ comic, width = 56, height = 84, onClick, style, objectFit = "contain", titleLink = true, onMissing }: Props) {
  const [src, setSrc]         = useState<string>(() => getCoverSvgUrl(comic as ComicLike, { width, height }));
  const [realUrl, setRealUrl] = useState<string | null>(null);
  const [loaded, setLoaded]   = useState(false);
  const [error, setError]     = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    setLoaded(false);
    setError(false);
    setSrc(getCoverSvgUrl(comic as ComicLike, { width, height }));
    setRealUrl(null);

    fetchCover(comic as ComicLike).then(url => {
      if (!mountedRef.current) return;
      if (url) {
        setRealUrl(url);
        setSrc(url);
      } else onMissing?.();
    });

    return () => { mountedRef.current = false; };
  }, [comic.Title, comic.Issue]);

  const handleClick = useCallback(() => {
    if (onClick) onClick(realUrl);
  }, [onClick, realUrl]);

  const isSvg = src.startsWith("data:image/svg");
  // Dec 4: slabbed / signed books glow wherever their cover appears (thumbnails >= 40px)
  const halo = width >= 40 ? haloOf(comic as { Signed?: string; Condition?: string; Box?: string }) : null;

  return (
    <div
      className={haloClass(halo) || undefined}
      title={halo ? haloLabel(halo) : undefined}
      onClick={onClick ? handleClick : undefined}
      style={{
        width, height, flexShrink: 0,
        borderRadius: 4, overflow: "hidden",
        cursor: onClick ? "pointer" : "default",
        position: "relative",
        background: "transparent",   // Dec 24 (Robert): whole cover shown (contain) - no grey bars beside a narrow scan
        ...style,
      }}
    >
      <img
        src={src}
        alt={`${comic.Title} ${comic.Issue}`}
        width={width}
        height={height}
        loading="lazy"
        onLoad={() => setLoaded(true)}
        onError={() => {
          if (!isSvg) {
            onMissing?.();
            setError(true);
            setSrc(getCoverSvgUrl(comic as ComicLike, { width, height }));
          }
        }}
        style={{
          display: "block",
          width: "100%",
          height: "100%",
          objectFit,
          borderRadius: 4,
          transition: "opacity 0.2s",
          // home sections (onMissing set) never draw the placeholder art - just the empty frame
          opacity: onMissing && isSvg ? 0 : (isSvg || loaded) && !error ? 1 : 0.7,
        }}
      />
      {onClick && !isSvg && loaded && (
        <div style={{
          position: "absolute", inset: 0, background: "rgba(0,0,0,0)",
          transition: "background 0.15s",
        }}
          onMouseEnter={e => (e.currentTarget.style.background = "rgba(0,0,0,0.15)")}
          onMouseLeave={e => (e.currentTarget.style.background = "rgba(0,0,0,0)")}
        />
      )}
      {halo && width >= 70 && <span className={`halo-badge ${halo}`}>{halo === "slab" ? "CGC" : halo === "signed" ? "✍ SIGNED" : "CGC ✍"}</span>}
      {/* (t) — open every cover of this title (Cover Review, filtered). On every
          cover site-wide; skipped on tiny thumbnails where it would hide the art. */}
      {titleLink && comic.Title && width >= 44 && (
        <NavPills comic={comic} overlay size={width >= 100 ? "md" : "sm"} />
      )}
    </div>
  );
}

interface ModalProps {
  comic: ComicLike & {
    Publisher?: string; Year?: string; Key?: string; Key_Reason?: string;
    Value_NM?: string; Condition?: string; Box?: string;
    Writer?: string; Artist?: string; Cover_Artist?: string;
    Signed?: string; Signed_By?: string; Era?: string;
  };
  largeUrl: string | null;
  onClose: () => void;
}

// Format a GCD/CV Publication Date ("2024-10-15" or "2024-10-00") for display.
const PUB_MON = ["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function fmtPubDate(s?: string): string {
  const m = String(s || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return "";
  const mo = +m[2], dd = +m[3];
  if (mo < 1 || mo > 12) return m[1];
  return dd >= 1 ? `${PUB_MON[mo]} ${dd}, ${m[1]}` : `${PUB_MON[mo]} ${m[1]}`;
}

// Persist an "add link" into the Data Fix export store (brbDataFixes_v1) so the
// existing Mac apply pipeline (brb_apply_fandom_pages / brb_apply_data_fixes)
// picks it up on the next export. Merge-write so we don't clobber other fixes.
export function saveCoverLink(
  comic: { Title: string; Issue: string | number },
  box: string, kind: "image" | "fandom", value: string,
) {
  const KEY = "brbDataFixes_v1";
  let map: Record<string, unknown> = {};
  try { map = JSON.parse(localStorage.getItem(KEY) || "{}"); } catch { map = {}; }
  const issue = String(comic.Issue).trim().replace(/^#/, "");
  const id = `${comic.Title}|||${issue}|||${box}`;
  const entry = String((comic as { Entry?: string }).Entry ?? "").trim() || undefined;   // Dec 13: survives renames
  map[id] = { id, title: comic.Title, issue, box, problem: "no-cover", kind, value, at: new Date().toISOString(), entry };
  try { localStorage.setItem(KEY, JSON.stringify(map)); } catch { /* ignore */ }
}

// Best-guess Fandom wikis to search for a book — franchise-specific by title,
// then publisher-specific, always with a site-scoped Google fallback. Returns
// several so you can pick the right wiki when it's ambiguous.
export function fandomGuesses(title: string, issue: string, year: string, publisher: string): { label: string; url: string }[] {
  const q  = encodeURIComponent(`${title} ${issue}`.trim());
  const gq = encodeURIComponent(`${title} ${issue} ${year} comic`.trim());
  const t = (title || "").toLowerCase();
  const p = (publisher || "").toLowerCase();
  const wiki = (host: string, label: string) => ({ label: `Find on ${label} ↗`, url: `https://${host}/wiki/Special:Search?query=${q}` });
  const out: { label: string; url: string }[] = [];
  // franchise-specific (title keyword) — most specific first
  const FRANCHISE: [RegExp, string, string][] = [
    [/buffy|angel/, "buffy.fandom.com", "Buffy Wiki"],
    [/star trek/, "memory-alpha.fandom.com", "Memory Alpha"],
    [/doctor who/, "tardis.fandom.com", "TARDIS Wiki"],
    [/transformers/, "transformers.fandom.com", "Transformers Wiki"],
    [/g\.?\s?i\.?\s?joe/, "gijoe.fandom.com", "G.I. Joe Wiki"],
    [/star wars/, "starwars.fandom.com", "Wookieepedia"],
    [/teenage mutant|tmnt/, "turtlepedia.fandom.com", "Turtlepedia"],
    [/godzilla/, "godzilla.fandom.com", "Godzilla Wiki"],
    [/sonic/, "sonic.fandom.com", "Sonic Wiki"],
    [/power rangers/, "powerrangers.fandom.com", "Power Rangers Wiki"],
    [/firefly|serenity/, "firefly.fandom.com", "Firefly Wiki"],
  ];
  // Memory Alpha names issue pages "<Series>, Issue N" — offer the exact page first.
  if (/star trek/.test(t) && issue) out.push({ label: "Memory Alpha page ↗", url: memoryAlphaUrl(title, issue) });
  for (const [re, host, label] of FRANCHISE) if (re.test(t)) out.push(wiki(host, label));
  // publisher-specific
  if (p.includes("marvel")) out.push(wiki("marvel.fandom.com", "Marvel"));
  if (p === "dc" || p.includes("dc ") || p.includes("dc comics")) out.push(wiki("dc.fandom.com", "DC"));
  // always-available site-scoped search across all Fandom wikis
  out.push({ label: "Find on Fandom (all) ↗", url: `https://www.google.com/search?q=${gq}+site%3Afandom.com` });
  return out.slice(0, 4);
}

export function CoverModal({ comic, largeUrl, onClose }: ModalProps) {
  const box        = (comic as { Box?: string }).Box ?? "";
  const coverKey   = coverId({ Title: comic.Title, Issue: comic.Issue, Volume: (comic as { Volume?: string | number }).Volume, Box: box });

  const [flagState, setFlagState] = useState<FlagKind | null>(() => coverFlagKind(coverKey));
  const [imgDraft, setImgDraft]   = useState("");
  const [fanDraft, setFanDraft]   = useState("");
  const [savedKind, setSavedKind] = useState<null | "image" | "fandom">(null);
  // Your own graded copy's photo (Slab.tsx SLAB_PHOTOS) - Cover / Slab toggle (Nov 23)
  const slab = slabPhoto({ Title: comic.Title, Issue: String(comic.Issue), Year: (comic as { Year?: string }).Year, Box: box });
  const [view, setView] = useState<"cover" | "slab">("cover");
  const showSlab = !!slab && view === "slab";

  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);

  function handleCoverFlag(kind: FlagKind) {
    const c = comic as { Cover_Artist?: string; Publisher?: string; Year?: string };
    const next = setCoverFlagKind({
      Title: comic.Title, Issue: comic.Issue, Box: box,
      Cover_Artist: c.Cover_Artist, Publisher: c.Publisher, Year: c.Year,
    }, kind);
    setFlagState(next);
  }

  const isKey    = (comic.Key    ?? "").toUpperCase() === "YES";
  const fallback = getCoverSvgUrl(comic, { width: 300, height: 460 });
  const pubLabel = fmtPubDate((comic as { Pub_Date?: string }).Pub_Date);

  // Pre-loaded search URLs so you can jump straight to a cover image / the Fandom page.
  const yr   = (comic as { Year?: string }).Year || "";
  const iss  = String(comic.Issue).replace(/^#/, "");
  const imgSearch = `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(`${comic.Title} ${iss} ${yr} comic cover`)}`;
  const fandomOpts = fandomGuesses(comic.Title, iss, yr, (comic as { Publisher?: string }).Publisher || "");
  function doSave(kind: "image" | "fandom", value: string) {
    if (!value.trim()) return;
    saveCoverLink(comic, box, kind, value.trim());
    setSavedKind(kind);
  }

  return (
    <>
      <div
        onClick={onClose}
        style={{ position: "fixed", inset: 0, zIndex: 9500, background: "rgba(0,0,0,0.72)", backdropFilter: "blur(3px)" }}
      />
      <div className="cover-modal" style={{
        position: "fixed", top: "50%", left: "50%",
        transform: "translate(-50%,-50%)",
        zIndex: 9501,
        display: "flex", gap: 0, alignItems: "flex-start",
        width: "min(820px, 94vw)",
        maxHeight: "90vh",
        background: "var(--bg)",
        border: "2px solid var(--border)",
        borderRadius: 10,
        boxShadow: "0 24px 80px rgba(0,0,0,0.45)",
        overflow: "hidden",
        animation: "drawerSlideIn 0.18s ease-out",
      }}>
        {/* Cover — contain + natural height so the whole cover shows (no side-crop) */}
        <div className="cover-modal-img" style={{ flexShrink: 0, width: 220, alignSelf: "flex-start", background: "#111" }}>
          {slab && (
            <div className="slab-toggle" role="tablist" aria-label="Cover or slab photo">
              <button role="tab" aria-selected={view === "cover"} className={view === "cover" ? "on" : ""} onClick={() => setView("cover")}>Cover</button>
              <button role="tab" aria-selected={view === "slab"} className={view === "slab" ? "on" : ""} onClick={() => setView("slab")}>🏅 Slab</button>
            </div>
          )}
          <img
            key={showSlab ? "slab" : "cover"}
            src={showSlab ? slabFileUrl(slab!.file) : (largeUrl ?? fallback)}
            alt={`${comic.Title} ${comic.Issue}`}
            style={{ width: "100%", height: "auto", maxHeight: "90vh", objectFit: "contain", display: "block" }}
            onError={e => { (e.target as HTMLImageElement).src = fallback; }}
          />
        </div>

        {/* Info panel */}
        <div style={{ flex: 1, display: "flex", flexDirection: "column", minWidth: 0, maxHeight: "90vh" }}>
          {/* Header */}
          <div style={{ padding: "16px 18px 12px", borderBottom: "1.5px solid var(--border)", background: "var(--surface)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
              <div>
                <div style={{ fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize: "1.75rem", letterSpacing: "2px", color: "var(--text)", lineHeight: 1 }}>
                  {comic.Title}
                </div>
                <div style={{ fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize: "0.875rem", color: "var(--red)", letterSpacing: "1px", marginTop: 4 }}>
                  #{comic.Issue}
                  {(comic as { Year?: string }).Year && <span style={{ color: "var(--muted)", marginLeft: 8, fontSize: "0.875rem" }}>{(comic as { Year?: string }).Year}</span>}
                </div>
              </div>
              <div style={{ display: "flex", gap: 8, flexShrink: 0, alignItems: "center" }}>
<NavPills comic={comic} onBefore={onClose} />
                <button onClick={onClose} style={{ background: "var(--surface2)", border: "1px solid var(--border)", borderRadius: 6, width: 30, height: 30, cursor: "pointer", color: "var(--muted)", fontSize: "0.875rem", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>×</button>
              </div>
            </div>
            <div style={{ display: "flex", gap: 6, marginTop: 8, flexWrap: "wrap" }}>
              {(comic as { Publisher?: string }).Publisher && (
                <span style={{ fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize: "0.875rem", letterSpacing: "1px", background: "var(--surface2)", border: "1px solid var(--border)", color: "var(--muted2)", borderRadius: 3, padding: "2px 8px" }}>
                  {(comic as { Publisher?: string }).Publisher}
                </span>
              )}
              {box && (
                <span style={{ fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize: "0.875rem", letterSpacing: "1px", background: "#7a5c3a18", border: "1.5px solid #7a5c3a", color: "#7a5c3a", borderRadius: 3, padding: "2px 8px" }}>
                  Box {box}
                </span>
              )}
              {pubLabel && (
                <span style={{ fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize: "0.875rem", letterSpacing: "1px", background: "var(--surface2)", border: "1px solid var(--border)", color: "var(--muted2)", borderRadius: 3, padding: "2px 8px" }}>
                  📅 {pubLabel}
                </span>
              )}
              {isKey && (
                <span style={{ fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize: "0.875rem", letterSpacing: "1px", background: "#fff8e0", color: "#8a6000", border: "1px solid #fde68a", borderRadius: 3, padding: "2px 8px" }}>★ KEY</span>
              )}
              {(comic as { Condition?: string }).Condition && (
                <span style={{ fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize: "0.875rem", letterSpacing: "1px", background: "var(--surface2)", color: "var(--muted2)", border: "1px solid var(--border)", borderRadius: 3, padding: "2px 8px" }}>
                  {(comic as { Condition?: string }).Condition}
                </span>
              )}
            </div>
          </div>

          {/* Body */}
          <div style={{ flex: 1, overflowY: "auto", padding: "14px 18px 18px" }}>
            {isKey && (comic as { Key_Reason?: string }).Key_Reason && (
              <div style={{ background: "#fff8e0", border: "1.5px solid #fde68a", borderRadius: 6, padding: "10px 14px", marginBottom: 12 }}>
                <div style={{ fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize: "0.875rem", letterSpacing: "2px", color: "#8a6000", marginBottom: 4 }}>KEY REASON</div>
                <div style={{ fontSize: "0.875rem", color: "#5a4000", lineHeight: 1.5 }}>{(comic as { Key_Reason?: string }).Key_Reason}</div>
              </div>
            )}
            {slab && (
              <div className="slab-card">
                <div className="slab-card-hd">🏅 CGC {slab.label ? `${slab.label} ` : ""}{slab.grade}</div>
                {slab.signed && <div>Signed by {slab.signed}</div>}
                {slab.pages && <div>{slab.pages} pages</div>}
                {slab.notes && <div>{slab.notes}</div>}
                {slab.cert && (
                  <div>Cert #{slab.cert} · <a href={`https://www.cgccomics.com/certlookup/${slab.cert}/`} target="_blank" rel="noopener noreferrer">verify ↗</a></div>
                )}
                {view === "cover" && <button className="slab-card-btn" onClick={() => setView("slab")}>See the slab photo</button>}
              </div>
            )}
            {(comic as { Value_NM?: string }).Value_NM && (
              <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
                <span style={{ fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize: "0.875rem", letterSpacing: "1.5px", color: "var(--muted)", paddingTop: 1, flexShrink: 0, width: 70 }}>VALUE NM</span>
                <span style={{ fontSize: "0.875rem", color: "var(--red)", fontWeight: 600 }}>{(comic as { Value_NM?: string }).Value_NM}</span>
              </div>
            )}

            {/* ── Edit this comic: jump to the Edit Comic page with this book searched (Nov 20) ── */}
            <button
              onClick={() => { window.dispatchEvent(new CustomEvent("brb:navigate", { detail: { tab: "editcomic", query: `${comic.Title} #${comic.Issue}` } })); onClose(); }}
              style={{ alignSelf: "flex-start", marginBottom: 14, fontSize: "0.9rem", fontWeight: 700, border: "1px solid var(--border)", background: "var(--surface2)", color: "var(--text)", borderRadius: 8, padding: "8px 14px", cursor: "pointer" }}>
              ✏️ Edit this comic (box, volume, year, credits…) →
            </button>

            {/* ── Cover audit: flag incorrect, or mark as a variant ── */}
            <div style={{ borderTop: "1px solid var(--border)", paddingTop: 12, marginBottom: 14 }}>
              <div style={{ fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize: "0.875rem", letterSpacing: "2px", color: "var(--muted)", marginBottom: 7 }}>COVER AUDIT</div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button
                  onClick={() => handleCoverFlag("incorrect")}
                  style={{
                    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize: "0.875rem", letterSpacing: "1.5px",
                    padding: "7px 14px", borderRadius: 5, cursor: "pointer",
                    border: `1.5px solid ${flagState === "incorrect" ? "#c8102e" : "var(--border)"}`,
                    background: flagState === "incorrect" ? "#fff0f0" : "var(--surface2)",
                    color: flagState === "incorrect" ? "#c8102e" : "var(--muted2)",
                    transition: "all 0.15s",
                  }}
                >
                  {flagState === "incorrect" ? "🚩 FLAGGED AS INCORRECT" : "🚩 FLAG AS INCORRECT"}
                </button>
                <button
                  onClick={() => handleCoverFlag("variant")}
                  style={{
                    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize: "0.875rem", letterSpacing: "1.5px",
                    padding: "7px 14px", borderRadius: 5, cursor: "pointer",
                    border: `1.5px solid ${flagState === "variant" ? "#7c3aed" : "var(--border)"}`,
                    background: flagState === "variant" ? "#f3e8ff" : "var(--surface2)",
                    color: flagState === "variant" ? "#7c3aed" : "var(--muted2)",
                    transition: "all 0.15s",
                  }}
                >
                  {flagState === "variant" ? "🔀 MARKED AS VARIANT" : "🔀 MINE IS A VARIANT"}
                </button>
                <button
                  onClick={() => handleCoverFlag("dupe")}
                  style={{
                    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize: "0.875rem", letterSpacing: "1.5px",
                    padding: "7px 14px", borderRadius: 5, cursor: "pointer",
                    border: `1.5px solid ${flagState === "dupe" ? "#b91c1c" : "var(--border)"}`,
                    background: flagState === "dupe" ? "#fee2e2" : "var(--surface2)",
                    color: flagState === "dupe" ? "#b91c1c" : "var(--muted2)",
                    transition: "all 0.15s",
                  }}
                >
                  {flagState === "dupe" ? "🗑 MARKED — DUPE TO ERASE" : "🗑 MARK AS DUPE TO ERASE"}
                </button>
              </div>
              {flagState && (
                <div style={{ fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize: "0.875rem", color: "var(--muted)", marginTop: 5, fontStyle: "italic" }}>
                  {flagState === "incorrect"
                    ? "Added to 🚩 flagged covers — export from Cover → Cover Review"
                    : flagState === "variant"
                    ? "Marked 🔀 variant — the main cover is right; your copy is a variant of it"
                    : "Marked 🗑 as a duplicate to erase — export, then run the erase script to delete it"}
                </div>
              )}
            </div>

            {/* ── Add a link: paste a cover image URL or a Fandom page URL ── */}
            <div style={{ borderTop: "1px solid var(--border)", paddingTop: 12 }}>
              <div style={{ fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize: "0.875rem", letterSpacing: "2px", color: "var(--muted)", marginBottom: 7 }}>ADD A LINK</div>

              {/* pre-loaded search URLs */}
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 9 }}>
                <a href={imgSearch} target="_blank" rel="noopener noreferrer" style={{ fontSize: "0.8rem", color: "#1d6fa4", textDecoration: "none", background: "var(--surface2)", border: "1px solid var(--border)", borderRadius: 5, padding: "5px 10px" }}>🖼 Find cover image ↗</a>
                {fandomOpts.map(o => (
                  <a key={o.url} href={o.url} target="_blank" rel="noopener noreferrer" style={{ fontSize: "0.8rem", color: "#1d6fa4", textDecoration: "none", background: "var(--surface2)", border: "1px solid var(--border)", borderRadius: 5, padding: "5px 10px" }}>🔍 {o.label}</a>
                ))}
              </div>

              {/* image URL */}
              <div style={{ display: "flex", gap: 6, marginBottom: 6 }}>
                <input value={imgDraft} onChange={e => setImgDraft(e.target.value)}
                  onKeyDown={e => { if (e.key === "Enter") doSave("image", imgDraft); }}
                  placeholder="Paste cover image URL…"
                  style={{ flex: 1, minWidth: 0, fontSize: "0.8rem", padding: "6px 9px", borderRadius: 5, border: "1px solid var(--border)", background: "var(--bg)", color: "var(--text)" }} />
                <button onClick={() => doSave("image", imgDraft)} disabled={!imgDraft.trim()}
                  style={{ fontSize: "0.8rem", fontWeight: 700, padding: "6px 12px", borderRadius: 5, cursor: imgDraft.trim() ? "pointer" : "default", border: "none", background: imgDraft.trim() ? "#1d6fa4" : "var(--surface2)", color: imgDraft.trim() ? "#fff" : "var(--muted)" }}>Save image</button>
              </div>

              {/* fandom URL */}
              <div style={{ display: "flex", gap: 6 }}>
                <input value={fanDraft} onChange={e => setFanDraft(e.target.value)}
                  onKeyDown={e => { if (e.key === "Enter") doSave("fandom", fanDraft); }}
                  placeholder="Paste Fandom page link…"
                  style={{ flex: 1, minWidth: 0, fontSize: "0.8rem", padding: "6px 9px", borderRadius: 5, border: "1px solid var(--border)", background: "var(--bg)", color: "var(--text)" }} />
                <button onClick={() => doSave("fandom", fanDraft)} disabled={!fanDraft.trim()}
                  style={{ fontSize: "0.8rem", fontWeight: 700, padding: "6px 12px", borderRadius: 5, cursor: fanDraft.trim() ? "pointer" : "default", border: "none", background: fanDraft.trim() ? "#7c3aed" : "var(--surface2)", color: fanDraft.trim() ? "#fff" : "var(--muted)" }}>Save link</button>
              </div>

              {savedKind && (
                <div style={{ fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize: "0.875rem", color: "#16a34a", marginTop: 6, fontStyle: "italic" }}>
                  ✓ Saved {savedKind === "image" ? "image" : "Fandom"} link — export from Data Fix, then run the apply script on the Mac.
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
