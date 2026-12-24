import { useState, useMemo, useCallback, useEffect } from "react";
import { useMixedFacts } from "@/lib/freshFacts";
import { DATA, type CatalogComic } from "@/data/data";
import { CoverImage, clearCoverMemCache } from "@/components/CoverImage";
import { navTo } from "@/lib/nav";

import { FLAG_KEY, coverId, loadFlags, saveFlags, type FlaggedCover } from "@/lib/coverFlags";

const PAGE_SIZE = 24;
// Re-exported so existing consumers (CoverReview) keep importing from here.
export { FLAG_KEY, loadFlags, saveFlags, type FlaggedCover };
export const comicId = coverId;

// ── Tab definitions ──────────────────────────────────────────────────────────

const TABS = [
  { key: "cc",      label: "CC Boxes (CC1–CC6)",      short: "CC Boxes"     },
  { key: "signed",  label: "Signed",                  short: "Signed"       },
  { key: "keys",    label: "Key Issues",              short: "Keys"         },
  { key: "pulled",  label: "Pulled Covers Catalog",  short: "Pulled Covers" },
  { key: "box2",    label: "Cover Box 2 Catalog",     short: "Cover Box 2"  },
  { key: "box3",    label: "Cover Box 3 Catalog",     short: "Cover Box 3"  },
  { key: "ccBoxes", label: "CC (legacy 82+)",         short: "CC 82+"       },
] as const;

type TabKey = typeof TABS[number]["key"];

// ── Helpers ──────────────────────────────────────────────────────────────────

function parseNM(v: string) {
  const m = (v || "").match(/(\d+(?:\.\d+)?)/);
  return m ? parseFloat(m[1]) : 0;
}
const real = (v?: string) => !!v && v.trim() !== "" && v !== "nan";
const yes = (v?: string) => (v || "").toUpperCase() === "YES";
const boxName = (b: string) => (/^\d+$/.test(b || "") ? `Box ${b}` : (b || "—").split(" — ")[0]);
const firstArtist = (s?: string) => String(s || "").split(/,|&|;/)[0].trim();

// ── Card: the cover is the star — every tag, price and button sits UNDER the art ──

function CoverCard({ comic, flagged, onToggleFlag, onArtist }: {
  comic: CatalogComic; flagged: boolean; onToggleFlag: () => void; onArtist: (a: string) => void;
}) {
  const nm = parseNM(comic.Value_NM);
  const bid = parseNM(comic.Start_Bid);
  const notesText = (comic.CoverNotes || comic.Notes || "").trim();
  const isVariant = (comic.Issue || "").toLowerCase().includes("variant") || notesText.toLowerCase().includes("variant");
  return (
    <div className={`ca-card${flagged ? " flagged" : ""}`}>
      <div className="ca-cover"><CoverImage comic={comic} width={180} height={270} titleLink={false} style={{ borderRadius: 12, width: "100%", height: "auto", aspectRatio: "2 / 3" }} /></div>
      <div className="ca-t">{comic.Title} <b>{String(comic.Issue).startsWith("#") ? comic.Issue : `#${comic.Issue}`}</b></div>
      <div className="ca-s">{[real(comic.Year) ? comic.Year : "", comic.Box ? boxName(comic.Box) : ""].filter(Boolean).join(" · ")}</div>
      {real(comic.Cover_Artist) && (
        <button className="ca-artist" onClick={() => onArtist(firstArtist(comic.Cover_Artist))} title="Show every cover in this catalog by this artist">🎨 {comic.Cover_Artist}</button>
      )}
      {(nm > 0 || bid > 0) && (
        <div className="ca-money">{nm > 0 && <span>NM <b>${nm}</b></span>}{bid > 0 && <span className="bid">Whatnot start <b>${bid}</b></span>}</div>
      )}
      <div className="ca-chips">
        {yes(comic.Key) && <em className="key" title={real(comic.Key_Reason) ? comic.Key_Reason : "Key issue"}>★ Key</em>}
        {isVariant && <em className="var">Variant</em>}
        {yes(comic.Signed) && <em className="sig">✒️ Signed</em>}
        {real(comic.Flag) && <em className="star" title={comic.Flag}>⭐ {comic.Flag.length > 18 ? "Flagged" : comic.Flag}</em>}
        {real(comic.SortPile) && <em className="pile" title="Sort pile">{comic.SortPile}</em>}
      </div>
      {real(notesText) && <div className="ca-notes">“{notesText}”</div>}
      <button className={`ca-wrong${flagged ? " on" : ""}`} onClick={onToggleFlag} aria-pressed={flagged}
        title={flagged ? "Flagged as the wrong cover - tap to undo" : "Flag: this is not the right cover art for this book"}>
        {flagged ? "🚩 Flagged wrong" : "🚩 Wrong?"}
      </button>
    </div>
  );
}

// ── Flagged export modal ──────────────────────────────────────────────────────

const BASE = import.meta.env.BASE_URL?.replace(/\/$/, "") ?? "";

type RefetchState = "idle" | "running" | "done";

interface Candidate {
  id: number;
  name: string;
  issue_number: string;
  volume: string;
  image_url: string | null;
  large_url: string | null;
  cover_date: string;
}

function FlaggedModal({ flags, onClose, onClear }: { flags: FlaggedCover[]; onClose: () => void; onClear: (id: string) => void }) {
  const [refetchState, setRefetchState]       = useState<RefetchState>("idle");
  const [refetchProgress, setRefetchProgress] = useState(0);
  const [refetchResults, setRefetchResults]   = useState<{ found: number; notFound: number } | null>(null);
  const [candidates, setCandidates]           = useState<Map<string, Candidate[]>>(new Map());
  const [picking, setPicking]                 = useState<string | null>(null);

  async function refetchAllCovers() {
    if (!flags.length) return;
    setRefetchState("running");
    setRefetchProgress(0);
    setRefetchResults(null);
    setCandidates(new Map());
    let found = 0, notFound = 0;
    const newCandidates = new Map<string, Candidate[]>();
    for (let i = 0; i < flags.length; i++) {
      const f = flags[i];
      clearCoverMemCache(f.Title, f.Issue);
      try {
        const params = new URLSearchParams({ title: f.Title, issue: f.Issue, publisher: f.Publisher, year: f.Year, refresh: "1" });
        const res = await fetch(`${BASE}/api/covers/search?${params}`, { cache: "no-store" });
        if (res.ok) {
          const data = await res.json() as { cover_url?: string | null; candidates?: Candidate[] };
          if (data.cover_url) found++; else notFound++;
          if (data.candidates?.length) newCandidates.set(f.id, data.candidates.filter(c => c.image_url));
        } else { notFound++; }
      } catch { notFound++; }
      setRefetchProgress(i + 1);
    }
    setCandidates(new Map(newCandidates));
    setRefetchResults({ found, notFound });
    setRefetchState("done");
  }

  async function pickCover(flag: FlaggedCover, candidate: Candidate) {
    setPicking(flag.id);
    try {
      clearCoverMemCache(flag.Title, flag.Issue);
      await fetch(`${BASE}/api/covers/set`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: flag.Title, issue: flag.Issue, url: candidate.image_url, large: candidate.large_url }),
        cache: "no-store",
      });
      onClear(flag.id);
    } catch { /* non-fatal */ }
    setPicking(null);
  }

  const csv = [
    "Title,Issue,Box,Cover Artist,Publisher,Year,Flagged At",
    ...flags.map(f => `"${f.Title}","${f.Issue}","${f.Box}","${f.Cover_Artist}","${f.Publisher}","${f.Year}","${f.flaggedAt}"`),
  ].join("\n");

  function downloadCSV() {
    const blob = new Blob([csv], { type: "text/csv" });
    const url  = URL.createObjectURL(blob);
    const a    = Object.assign(document.createElement("a"), { href: url, download: "incorrect-covers.csv" });
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.55)", zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div style={{ background: "var(--surface)", borderRadius: 12, maxWidth: 640, width: "100%", maxHeight: "80vh", display: "flex", flexDirection: "column", boxShadow: "0 24px 64px rgba(0,0,0,0.3)", border: "1.5px solid var(--border)" }}>
        <div style={{ padding: "20px 24px", borderBottom: "1.5px solid var(--border)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <div style={{ fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize: "0.875rem", letterSpacing: "3px", color: "var(--red)", marginBottom: 2 }}>COVER AUDIT</div>
            <div style={{ fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize: "1.75rem", letterSpacing: "2px", color: "var(--text)" }}>🚩 INCORRECT COVERS ({flags.length})</div>
          </div>
          <button onClick={onClose} style={{ background: "none", border: "none", fontSize: "0.875rem", cursor: "pointer", color: "var(--muted)" }}>✕</button>
        </div>

        <div style={{ flex: 1, overflowY: "auto", padding: "12px 24px" }}>
          {flags.length === 0 ? (
            <p style={{ fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", color: "var(--muted)", textAlign: "center", padding: "32px 0" }}>No covers flagged yet.</p>
          ) : (
            flags.map(f => {
              const cands = candidates.get(f.id) ?? [];
              const isPicking = picking === f.id;
              return (
                <div key={f.id} style={{ padding: "12px 0", borderBottom: "1px solid var(--border)" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize: "0.875rem", letterSpacing: "1.5px", color: "var(--text)" }}>{f.Title} #{f.Issue}</div>
                      <div style={{ fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize: "0.875rem", color: "var(--muted)" }}>
                        {f.Cover_Artist} · {f.Publisher} · Box {f.Box} · {f.Year}
                      </div>
                    </div>
                    <button onClick={() => onClear(f.id)} style={{ background: "none", border: "1px solid var(--border)", borderRadius: 4, padding: "3px 8px", cursor: "pointer", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize: "0.875rem", letterSpacing: "1px", color: "var(--muted)", flexShrink: 0 }}>REMOVE</button>
                  </div>
                  {cands.length > 0 && (
                    <div style={{ marginTop: 10 }}>
                      <div style={{ fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize: "0.875rem", letterSpacing: "2px", color: "#1d4ed8", marginBottom: 6 }}>PICK THE CORRECT COVER — CLICK TO CONFIRM AND UNFLAG</div>
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                        {cands.map((c, ci) => (
                          <button key={c.id} onClick={() => pickCover(f, c)} disabled={isPicking}
                            title={`${c.volume} #${c.issue_number}${c.cover_date ? " · " + c.cover_date : ""}`}
                            style={{ padding: 0, border: ci === 0 ? "2px solid #1d4ed8" : "2px solid var(--border)", borderRadius: 5, cursor: isPicking ? "default" : "pointer", overflow: "hidden", background: "#111", opacity: isPicking ? 0.6 : 1, position: "relative", flexShrink: 0 }}>
                            <img src={c.image_url ?? ""} alt={`${c.volume} #${c.issue_number}`}
                              style={{ display: "block", width: 60, height: 90, objectFit: "contain" }}
                              onError={e => { (e.currentTarget.parentElement as HTMLElement).style.display = "none"; }} />
                            {ci === 0 && <div style={{ position: "absolute", bottom: 0, left: 0, right: 0, background: "#1d4ed8", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize: "0.875rem", letterSpacing: "1px", color: "#fff", textAlign: "center", padding: "2px 0" }}>BEST</div>}
                          </button>
                        ))}
                        <button onClick={() => onClear(f.id)} title="None correct — unflag anyway"
                          style={{ width: 60, height: 90, border: "2px dashed var(--border)", borderRadius: 5, cursor: "pointer", background: "var(--surface2)", color: "var(--muted)", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize: "0.875rem", letterSpacing: "1px", flexShrink: 0 }}>
                          NONE<br/>RIGHT
                        </button>
                      </div>
                    </div>
                  )}
                  {refetchState === "done" && cands.length === 0 && (
                    <div style={{ fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize: "0.875rem", color: "var(--muted)", marginTop: 6, fontStyle: "italic" }}>Comic Vine returned no cover images for this issue.</div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {flags.length > 0 && (
          <div style={{ padding: "16px 24px", borderTop: "1.5px solid var(--border)", display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <button onClick={refetchAllCovers} disabled={refetchState === "running"} style={{ fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize: "0.875rem", letterSpacing: "1.5px", padding: "8px 18px", borderRadius: 5, border: "none", cursor: refetchState === "running" ? "default" : "pointer", background: refetchState === "running" ? "#999" : "#1d4ed8", color: "#fff", opacity: refetchState === "running" ? 0.7 : 1 }}>
                {refetchState === "running" ? `FETCHING ${refetchProgress}/${flags.length}…` : refetchState === "done" ? "↻ RE-FETCH AGAIN" : "↻ RE-FETCH FROM COMIC VINE"}
              </button>
              {refetchState === "running" && (
                <div style={{ flex: 1, height: 6, background: "var(--border)", borderRadius: 3, overflow: "hidden", minWidth: 80 }}>
                  <div style={{ height: "100%", background: "#1d4ed8", borderRadius: 3, width: `${Math.round((refetchProgress / flags.length) * 100)}%`, transition: "width 0.2s" }} />
                </div>
              )}
              {refetchState === "done" && refetchResults && (
                <span style={{ fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize: "0.875rem", color: "var(--muted)" }}>{refetchResults.found} new covers found · {refetchResults.notFound} still missing</span>
              )}
            </div>
            <div style={{ display: "flex", gap: 10 }}>
              <button onClick={downloadCSV} style={{ fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize: "0.875rem", letterSpacing: "1.5px", padding: "8px 18px", background: "var(--red)", color: "#fff", border: "none", borderRadius: 5, cursor: "pointer" }}>↓ DOWNLOAD CSV</button>
              <button onClick={() => navigator.clipboard.writeText(csv).catch(() => {})} style={{ fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontSize: "0.875rem", letterSpacing: "1.5px", padding: "8px 18px", background: "var(--surface2)", color: "var(--text)", border: "1.5px solid var(--border)", borderRadius: 5, cursor: "pointer" }}>COPY TO CLIPBOARD</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ── Main page ────────────────────────────────────────────────────────────────

const PUB_PILLS = ["All", "Marvel", "DC", "Image", "IDW", "Dark Horse", "Other"];

export default function CoverCatalog() {
  const [activeTab, setActiveTab] = useState<TabKey>("cc");
  const [pub, setPub] = useState("All");
  const [artistQ, setArtistQ] = useState("");
  const [titleQ, setTitleQ] = useState("");
  const [keyOnly, setKeyOnly] = useState(false);
  const [signedOnly, setSignedOnly] = useState(false);
  const [flaggedOnly, setFlaggedOnly] = useState(false);
  const [sort, setSort] = useState("title");
  const [page, setPage] = useState(1);
  const [showModal, setShowModal] = useState(false);
  const [factI, setFactI] = useState(0);
  const [flags, setFlags] = useState<Map<string, FlaggedCover>>(() => loadFlags());
  useEffect(() => { saveFlags(flags); }, [flags]);

  function switchTab(key: TabKey) {
    setActiveTab(key); setPage(1); setPub("All"); setArtistQ(""); setTitleQ("");
    setKeyOnly(false); setSignedOnly(false); setFlaggedOnly(false);
  }
  const toggleFlag = useCallback((comic: CatalogComic) => {
    const id = comicId(comic);
    setFlags(prev => {
      const next = new Map(prev);
      if (next.has(id)) next.delete(id);
      else next.set(id, { id, Title: comic.Title, Issue: comic.Issue, Box: comic.Box, Cover_Artist: comic.Cover_Artist, Publisher: comic.Publisher, Year: comic.Year,
        flaggedAt: new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) });
      return next;
    });
  }, []);
  const clearFlag = useCallback((id: string) => { setFlags(prev => { const next = new Map(prev); next.delete(id); return next; }); }, []);

  const tabComics = useMemo(() => (DATA.catalogs as Record<string, CatalogComic[]> | undefined)?.[activeTab] ?? [], [activeTab]);
  const tabStats = useMemo(() => ({
    total: tabComics.length,
    keys: tabComics.filter(c => yes(c.Key)).length,
    signed: tabComics.filter(c => yes(c.Signed)).length,
    artists: new Set(tabComics.map(c => c.Cover_Artist).filter(a => real(a))).size,
  }), [tabComics]);
  // spotlight: the artists with the most covers in this catalog
  const topArtists = useMemo(() => {
    const m: Record<string, number> = {};
    for (const c of tabComics) { const a = firstArtist(c.Cover_Artist); if (a && real(a) && !/various|unknown/i.test(a)) m[a] = (m[a] || 0) + 1; }
    return Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, 10);
  }, [tabComics]);
  const ownFacts = useMemo(() => {
    const f: string[] = [];
    if (topArtists[0]) f.push(`🎨 ${topArtists[0][0]} has the most covers here: ${topArtists[0][1]}.`);
    const ys = tabComics.map(c => parseInt(c.Year) || 0).filter(Boolean);
    if (ys.length) { const o = tabComics.filter(c => (parseInt(c.Year) || 0) === Math.min(...ys))[0]; f.push(`🕰️ The oldest cover here is ${o.Title} ${String(o.Issue).startsWith("#") ? o.Issue : "#" + o.Issue} (${o.Year}).`); }
    const v = tabComics.filter(c => (c.Issue || "").toLowerCase().includes("variant") || (c.CoverNotes || c.Notes || "").toLowerCase().includes("variant")).length;
    if (v) f.push(`🖼 ${v} of these are variant covers.`);
    const priced = [...tabComics].sort((a, b) => parseNM(b.Value_NM) - parseNM(a.Value_NM))[0];
    if (priced && parseNM(priced.Value_NM) > 0) f.push(`💰 Most valuable here: ${priced.Title} ${String(priced.Issue).startsWith("#") ? priced.Issue : "#" + priced.Issue} at $${parseNM(priced.Value_NM)} NM.`);
    f.push(`👩‍🎨 ${tabStats.artists} different cover artists across ${tabStats.total.toLocaleString()} books.`);
    return f;
  }, [tabComics, topArtists, tabStats]);
  const facts = useMixedFacts(ownFacts);   // Dec 14: + fresh comic facts
  useEffect(() => { setFactI(0); }, [ownFacts]);
  useEffect(() => { if (facts.length < 2) return; const t = setInterval(() => setFactI(i => (i + 1) % facts.length), 6500); return () => clearInterval(t); }, [facts]);

  const filtered = useMemo(() => {
    let r = tabComics as CatalogComic[];
    if (keyOnly) r = r.filter(c => yes(c.Key));
    if (signedOnly) r = r.filter(c => yes(c.Signed));
    if (flaggedOnly) r = r.filter(c => flags.has(comicId(c)));
    if (pub !== "All") {
      if (pub === "Other") r = r.filter(c => !["MARVEL", "DC", "IMAGE", "IDW", "DARK HORSE"].some(p => c.Publisher.toUpperCase().includes(p)));
      else r = r.filter(c => c.Publisher.toUpperCase().includes(pub.toUpperCase()));
    }
    if (artistQ.trim()) { const q = artistQ.toLowerCase(); r = r.filter(c => c.Cover_Artist.toLowerCase().includes(q)); }
    if (titleQ.trim()) { const q = titleQ.toLowerCase(); r = r.filter(c => c.Title.toLowerCase().includes(q) || c.Issue.toLowerCase().includes(q)); }
    const sorted = [...r];
    if (sort === "artist") sorted.sort((a, b) => (a.Cover_Artist || "zzz").localeCompare(b.Cover_Artist || "zzz") || a.Title.localeCompare(b.Title));
    else if (sort === "value") sorted.sort((a, b) => parseNM(b.Value_NM) - parseNM(a.Value_NM));
    else if (sort === "title") sorted.sort((a, b) => a.Title.localeCompare(b.Title));
    return sorted;
  }, [tabComics, pub, artistQ, titleQ, keyOnly, signedOnly, flaggedOnly, sort, flags]);

  const total = filtered.length;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const slice = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const flagCount = flags.size;
  const go = (p: number) => { setPage(p); window.scrollTo({ top: 0, behavior: "smooth" }); };
  const tabLabel = TABS.find(t => t.key === activeTab)?.label ?? "";

  return (
    <div className="ca">
      <style>{CA_CSS}</style>
      <header className="ca-top">
        <div>
          <div className="ca-eyebrow">Cover Art</div>
          <h1 className="ca-h1">Bought for the cover.</h1>
          <div className="ca-lede">Your cover boxes, signed books, keys and the pulled-cover catalogs — the art first, the details underneath.</div>
        </div>
        {flagCount > 0 && <button className="ca-flagbtn" onClick={() => setShowModal(true)}>🚩 {flagCount} wrong cover{flagCount !== 1 ? "s" : ""} flagged — fix them</button>}
      </header>

      <div className="ca-tabs" role="tablist">
        {TABS.map(tab => {
          const count = (DATA.catalogs as Record<string, CatalogComic[]> | undefined)?.[tab.key]?.length ?? 0;
          return <button key={tab.key} role="tab" aria-selected={activeTab === tab.key} className={activeTab === tab.key ? "on" : ""} onClick={() => switchTab(tab.key)}>{tab.short}<em>{count}</em></button>;
        })}
      </div>

      <div className="ca-tiles">
        <div><b>{tabStats.total.toLocaleString()}</b><span>books · {tabLabel}</span></div>
        <div><b>{tabStats.keys}</b><span>keys</span></div>
        <div><b>{tabStats.signed}</b><span>signed</span></div>
        <div><b>{tabStats.artists}</b><span>cover artists</span></div>
      </div>

      {facts.length > 0 && (
        <button className="ca-fact" onClick={() => setFactI(i => (i + 1) % facts.length)} title="Next fact">
          <span className="ca-fact-eye">Did you know</span><span className="ca-fact-t" key={`${activeTab}-${factI}`}>{facts[factI % facts.length]}</span>
        </button>
      )}

      {topArtists.length > 0 && (
        <div className="ca-spot">
          <span className="ca-spot-l">Cover artists here</span>
          {topArtists.map(([a, n]) => (
            <button key={a} className={artistQ.toLowerCase() === a.toLowerCase() ? "on" : ""} onClick={() => { setArtistQ(artistQ.toLowerCase() === a.toLowerCase() ? "" : a); setPage(1); }}>{a}<em>{n}</em></button>
          ))}
          <button className="ca-spot-more" onClick={() => artistQ && navTo("coverreview", { creative: artistQ })} disabled={!artistQ} title="Every cover by this artist across the whole collection">All their covers ↗</button>
        </div>
      )}

      <div className="ca-filters">
        <div className="ca-pills">{PUB_PILLS.map(p => <button key={p} className={pub === p ? "on" : ""} onClick={() => { setPub(p); setPage(1); }}>{p}</button>)}</div>
        <div className="ca-row">
          <input value={artistQ} onChange={e => { setArtistQ(e.target.value); setPage(1); }} placeholder="Cover artist…" aria-label="Filter by cover artist" />
          <input value={titleQ} onChange={e => { setTitleQ(e.target.value); setPage(1); }} placeholder="Title…" aria-label="Filter by title" />
          <select value={sort} onChange={e => { setSort(e.target.value); setPage(1); }} aria-label="Sort">
            <option value="title">Title A–Z</option>
            <option value="artist">Artist A–Z</option>
            <option value="value">Most valuable</option>
          </select>
        </div>
        <div className="ca-pills">
          <button className={keyOnly ? "on" : ""} onClick={() => { setKeyOnly(k => !k); setPage(1); }}>★ Keys</button>
          <button className={signedOnly ? "on" : ""} onClick={() => { setSignedOnly(k => !k); setPage(1); }}>✒️ Signed</button>
          <button className={flaggedOnly ? "on" : ""} onClick={() => { setFlaggedOnly(k => !k); setPage(1); }}>🚩 Flagged{flagCount ? ` (${flagCount})` : ""}</button>
        </div>
      </div>

      <div className="ca-count">{total.toLocaleString()} cover{total !== 1 ? "s" : ""}{artistQ ? ` by "${artistQ}"` : ""} · page {page} of {pages}</div>

      {slice.length === 0 ? <div className="ca-none">No covers match these filters.</div> : (
        <div className="ca-grid">
          {slice.map(comic => {
            const id = comicId(comic);
            return <CoverCard key={id} comic={comic} flagged={flags.has(id)} onToggleFlag={() => toggleFlag(comic)} onArtist={a => { setArtistQ(a); setPage(1); window.scrollTo({ top: 0, behavior: "smooth" }); }} />;
          })}
        </div>
      )}

      {pages > 1 && (
        <div className="ca-pages">
          <button disabled={page === 1} onClick={() => go(page - 1)}>← Prev</button>
          {Array.from({ length: Math.min(pages, 7) }, (_, i) => {
            const p = pages <= 7 ? i + 1 : Math.min(Math.max(1, page - 3), pages - 6) + i;
            return <button key={p} className={p === page ? "on" : ""} onClick={() => go(p)}>{p}</button>;
          })}
          <button disabled={page === pages} onClick={() => go(page + 1)}>Next →</button>
        </div>
      )}

      {showModal && <FlaggedModal flags={[...flags.values()]} onClose={() => setShowModal(false)} onClear={clearFlag} />}
    </div>
  );
}

const CA_CSS = `
.ca{max-width:1160px;margin:0 auto;padding:22px 16px 80px;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Display","Segoe UI",Roboto,sans-serif;color:#1d1d1f;background:#f5f5f7;min-height:calc(100vh - 120px);box-sizing:border-box}
.ca-top{display:flex;justify-content:space-between;align-items:flex-end;gap:12px;flex-wrap:wrap;margin-bottom:14px}
.ca-eyebrow{font-size:.78rem;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:#86868b}
.ca-h1{font-size:clamp(1.8rem,4.4vw,2.7rem);font-weight:700;letter-spacing:-.02em;margin:4px 0 6px;line-height:1.08}
.ca-lede{color:#6e6e73;font-size:1rem;max-width:640px}
.ca-flagbtn{border:none;border-radius:999px;padding:9px 16px;font:inherit;font-size:.85rem;font-weight:700;cursor:pointer;background:#c8102e;color:#fff;max-width:100%}
.ca-tabs{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px}
.ca-tabs button,.ca-pills button,.ca-pages button,.ca-spot button{border:none;border-radius:999px;padding:7px 13px;font:inherit;font-size:.82rem;font-weight:600;cursor:pointer;background:rgba(0,0,0,.06);color:#1d1d1f;max-width:100%;overflow-wrap:anywhere}
.ca-tabs button em,.ca-spot button em{font-style:normal;margin-left:6px;opacity:.6;font-weight:500}
.ca-tabs button.on,.ca-pills button.on,.ca-pages button.on,.ca-spot button.on{background:#1d1d1f;color:#fff}
.ca-tiles{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin-bottom:12px}
.ca-tiles div{background:#fff;border-radius:18px;padding:14px 16px;box-shadow:0 1px 2px rgba(0,0,0,.04),0 8px 24px rgba(0,0,0,.05);min-width:0}
.ca-tiles b{display:block;font-size:1.6rem;font-weight:800;letter-spacing:-.02em}
.ca-tiles span{font-size:.78rem;color:#86868b;overflow-wrap:anywhere}
.ca-fact{all:unset;cursor:pointer;box-sizing:border-box;display:flex;gap:10px;align-items:baseline;flex-wrap:wrap;width:100%;padding:11px 16px;border-radius:16px;background:linear-gradient(100deg,#4c1d95,#be185d);color:#fff;margin-bottom:12px}
.ca-fact-eye{font-size:.66rem;font-weight:800;letter-spacing:2px;text-transform:uppercase;color:#fbcfe8}
.ca-fact-t{flex:1;min-width:0;font-size:.95rem;animation:ca-rise .5s cubic-bezier(.2,.8,.2,1)}
@keyframes ca-rise{from{transform:translateY(8px);opacity:0}to{transform:none;opacity:1}}
.ca-spot{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-bottom:12px}
.ca-spot-l{font-size:.7rem;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#86868b;margin-right:4px}
.ca-spot button{background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.06)}
.ca-spot .ca-spot-more{background:none;box-shadow:none;color:#0066cc}
.ca-spot .ca-spot-more:disabled{color:#c7c7cc;cursor:default}
.ca-filters{background:#fff;border-radius:18px;padding:12px 14px;margin-bottom:12px;display:flex;flex-direction:column;gap:10px;box-shadow:0 1px 2px rgba(0,0,0,.04)}
.ca-pills{display:flex;flex-wrap:wrap;gap:6px}
.ca-row{display:flex;flex-wrap:wrap;gap:8px}
.ca-row input{flex:1 1 160px;min-width:0;border:1px solid rgba(0,0,0,.1);border-radius:999px;padding:8px 14px;font:inherit;font-size:.9rem;background:#f5f5f7;outline:none}
.ca-row input:focus{border-color:#1d1d1f;background:#fff}
.ca-row select{border:1px solid rgba(0,0,0,.1);border-radius:999px;padding:8px 12px;font:inherit;font-size:.85rem;background:#fff}
.ca-count{font-size:.82rem;color:#86868b;margin:0 0 12px}
.ca-none{text-align:center;color:#86868b;padding:50px 0}
.ca-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:20px}
.ca-card{display:flex;flex-direction:column;gap:3px;min-width:0;animation:ca-rise .4s both}
.ca-cover{transition:transform .2s}
.ca-cover:hover{transform:translateY(-5px)}
.ca-cover>div,.ca-cover>img{box-shadow:0 12px 26px rgba(0,0,0,.18)}
.ca-card.flagged .ca-cover{outline:3px solid #c8102e;outline-offset:3px;border-radius:12px}
.ca-t{font-size:.88rem;font-weight:600;margin-top:8px;overflow-wrap:anywhere;line-height:1.25}
.ca-t b{font-weight:800}
.ca-s{font-size:.74rem;color:#86868b}
.ca-artist{all:unset;cursor:pointer;font-size:.78rem;font-weight:600;color:#6d28d9;overflow-wrap:anywhere}
.ca-artist:hover{text-decoration:underline}
.ca-money{display:flex;flex-wrap:wrap;gap:4px 10px;font-size:.74rem;color:#6e6e73}
.ca-money b{color:#15803d}
.ca-money .bid b{color:#c8102e}
.ca-chips{display:flex;flex-wrap:wrap;gap:4px}
.ca-chips em{font-style:normal;font-size:.64rem;font-weight:700;border-radius:999px;padding:2px 7px;color:#fff;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ca-chips .key{background:linear-gradient(135deg,#fde68a,#f59e0b);color:#3b2a00}.ca-chips .var{background:#7c3aed}.ca-chips .sig{background:#166534}
.ca-chips .star{background:#fef3c7;color:#92400e}.ca-chips .pile{background:#e5e7eb;color:#374151}
.ca-notes{font-size:.74rem;color:#6e6e73;font-style:italic;line-height:1.35;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.ca-wrong{align-self:flex-start;border:1px solid rgba(0,0,0,.1);background:#fff;color:#6e6e73;border-radius:999px;padding:3px 10px;font:inherit;font-size:.72rem;font-weight:600;cursor:pointer;margin-top:4px}
.ca-wrong:hover{border-color:#c8102e;color:#c8102e}
.ca-wrong.on{background:#c8102e;border-color:#c8102e;color:#fff}
.ca-pages{display:flex;justify-content:center;flex-wrap:wrap;gap:6px;margin-top:28px}
.ca-pages button:disabled{opacity:.4;cursor:default}
@media(max-width:640px){.ca-tiles{grid-template-columns:repeat(2,minmax(0,1fr))}.ca-grid{grid-template-columns:repeat(auto-fill,minmax(135px,1fr));gap:14px}}
@media(prefers-reduced-motion:reduce){.ca *{animation:none!important;transition:none!important}}
`;
