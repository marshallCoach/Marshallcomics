// Dec 24 (Robert): TEMPORARY, view-only - what Data Fix would look like if the finds from the Dec 24 view-only round
// worked (tools/datafix_fuzzy_round.py -> public/datafix_preview.json). Marvel/DC books with a missing cover or missing
// data only. Nothing here writes anything; remove the tab once the finds are applied or dropped.
import { useEffect, useMemo, useState } from "react";

type Book = {
  title: string; issue: string; vol: string; year: number | null; box: string; wiki: string; missing: string[];
  kind: string; confirmed: boolean; gcd: [string, number, string][];
  fandom: { page: string; vol: string | number; years: number[]; image: boolean; has?: Record<string, boolean> } | null;
};
const BASE = import.meta.env.BASE_URL;
const label = (m: string) => ({ cover: "cover", Pub_Date: "date", Writer: "writer", Artist: "artist", Cover_Artist: "cover artist" } as Record<string, string>)[m] || m;

function group(b: Book): { id: string; clears: boolean } {
  const all = (b.fandom?.has && b.missing.every(m => b.fandom!.has![m])) || false;
  if (b.kind.startsWith("as-is")) return { id: all ? "asis" : "partial", clears: all };
  if (b.kind.startsWith("year?")) return { id: "year", clears: false };
  if ((b.kind.startsWith("volume?") || b.kind.startsWith("title?")) && b.confirmed) return { id: all ? "alt" : "partial", clears: all };
  if (b.kind.startsWith("volume?") || b.kind.startsWith("title?")) return { id: "onesource", clears: false };
  if (b.kind === "not testable") return { id: "untestable", clears: false };
  return { id: "nomatch", clears: false };
}
const SECTIONS: { id: string; head: string; note: string; tone: string }[] = [
  { id: "asis", head: "✅ Would clear - Fandom has exactly our book", tone: "#16a34a",
    note: "Our title, volume, issue and year match a Fandom page that has every missing item. These are pipeline gaps: the covers come from step 7h once it is switched on; the dates and creators need the Fandom fill to retry (its 30-day memory skipped them)." },
  { id: "alt", head: "✅ Would clear - a different volume or title, confirmed by Fandom + GCD", tone: "#16a34a",
    note: "Our volume or title is off; Fandom and GCD agree on the same book in the same year." },
  { id: "partial", head: "◐ Partly - the page is right but lacks one item", tone: "#ca8a04",
    note: "Usually Cover Artist: Fandom has the page but not that field. The rest would fill." },
  { id: "onesource", head: "❓ One source only - needs a second", tone: "#ca8a04",
    note: "Fandom found a different volume or title, GCD could not confirm it (often a 2026 book newer than the GCD download)." },
  { id: "year", head: "❓ Year differs - your call (never auto)", tone: "#ea580c",
    note: "Fandom has our title + volume + issue in ANOTHER year. GCD always holds the other-era book too, so this is a question, not a fix (Batman: Black and White #1: 1996 Vol 1 vs your 2013)." },
  { id: "untestable", head: "📦 Issue isn't a number - Box Day / a fix list", tone: "#64748b",
    note: "'Foil Cover (verify issue)', 'FCBD', 'Promo', 'one-shot' - no page name can be built." },
  { id: "nomatch", head: "❌ No match on Fandom", tone: "#dc2626",
    note: "No page under any volume 1-12, and the title search found nothing close." },
];

export default function DataFixPreview() {
  const [data, setData] = useState<{ date: string; books: Book[] } | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    fetch(`${BASE}datafix_preview.json`).then(r => (r.ok ? r.json() : Promise.reject(r.status))).then(setData).catch(e => setErr(String(e)));
  }, []);
  const g = useMemo(() => {
    const out: Record<string, Book[]> = {};
    for (const b of data?.books ?? []) (out[group(b).id] ??= []).push(b);
    return out;
  }, [data]);
  if (err) return <div style={{ padding: 16 }}>No preview yet ({err}).</div>;
  if (!data) return <div style={{ padding: 16 }}>Loading…</div>;
  const total = data.books.length;
  const clears = data.books.filter(b => group(b).clears).length;
  const covers = data.books.filter(b => group(b).clears && b.missing.includes("cover")).length;
  return (
    <div className="dfp">
      <style>{CSS}</style>
      <div className="dfp-banner">🔮 <b>Preview only</b> - nothing has been written. Round of {data.date}: Marvel/DC books on Data Fix for a missing cover or missing data.</div>
      <div className="dfp-tiles">
        <div className="dfp-tile"><span>{total}</span>today</div>
        <div className="dfp-tile good"><span>-{clears}</span>would clear</div>
        <div className="dfp-tile"><span>{total - clears}</span>left after</div>
        <div className="dfp-tile"><span>{covers}</span>of them covers</div>
      </div>
      {SECTIONS.map(s => (g[s.id]?.length ? (
        <details key={s.id} className="dfp-sec" open={s.id === "asis" || s.id === "alt"}>
          <summary style={{ borderLeftColor: s.tone }}>{s.head} <span className="dfp-n">{g[s.id].length}</span></summary>
          <p className="dfp-note">{s.note}</p>
          <div className="dfp-grid">
            {g[s.id].map((b, i) => (
              <div key={i} className="dfp-card">
                <div className="dfp-t">{b.title} <b>#{b.issue}</b></div>
                <div className="dfp-m">Vol {b.vol || "?"} · {b.year ?? "?"} · Box {b.box}</div>
                <div className="dfp-chips">{b.missing.map(m => (
                  <span key={m} className={`dfp-chip${b.fandom?.has?.[m] ? " ok" : b.fandom?.has && m in b.fandom.has ? " no" : ""}`}>{label(m)}</span>))}</div>
                {b.fandom && (
                  <a className="dfp-link" target="_blank" rel="noopener noreferrer"
                     href={`https://${b.wiki}.fandom.com/wiki/${encodeURIComponent(b.fandom.page.replace(/ /g, "_"))}`}>
                    {b.fandom.page} ({b.fandom.years.join(", ") || "no year"}) ↗</a>)}
                {b.kind !== "as-is (pipeline gap)" && b.kind !== "no match" && <div className="dfp-k">{b.kind}</div>}
                {b.gcd.length > 0 && <div className="dfp-k">GCD: {b.gcd[0][0]} ({b.gcd[0][1]}), {b.gcd[0][2]}</div>}
              </div>
            ))}
          </div>
        </details>) : null))}
    </div>
  );
}

const CSS = `
.dfp{max-width:1100px;margin:0 auto;padding:4px 0 32px}
.dfp-banner{background:#ede9fe;color:#3b0764;border-radius:10px;padding:10px 12px;font-size:.9rem;margin-bottom:12px;line-height:1.4}
.dfp-tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,120px),1fr));gap:8px;margin-bottom:14px}
.dfp-tile{border:1px solid var(--border,#d4d4d8);border-radius:12px;padding:10px;text-align:center;font-size:.8rem;color:var(--muted2,#666)}
.dfp-tile span{display:block;font-size:1.6rem;font-weight:800;color:var(--text,#111)}
.dfp-tile.good span{color:#16a34a}
.dfp-sec{margin:0 0 12px}
.dfp-sec summary{cursor:pointer;font-weight:700;padding:8px 10px;border-left:5px solid;border-radius:6px;background:var(--surface2,#f4f4f5);display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.dfp-n{margin-left:auto;font-size:.85rem;color:var(--muted,#888)}
.dfp-note{font-size:.85rem;color:var(--muted2,#666);margin:8px 2px;line-height:1.4}
.dfp-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,250px),1fr));gap:8px}
.dfp-card{border:1px solid var(--border,#d4d4d8);border-radius:10px;padding:8px 10px;min-width:0;font-size:.88rem;display:flex;flex-direction:column;gap:4px}
.dfp-t{font-weight:600;overflow-wrap:anywhere}
.dfp-m,.dfp-k{color:var(--muted2,#666);font-size:.8rem;overflow-wrap:anywhere}
.dfp-chips{display:flex;flex-wrap:wrap;gap:4px}
.dfp-chip{font-size:.72rem;border-radius:999px;padding:2px 8px;background:#e5e7eb;color:#374151}
.dfp-chip.ok{background:#dcfce7;color:#14532d}.dfp-chip.no{background:#fee2e2;color:#7f1d1d}
.dfp-link{font-size:.8rem;overflow-wrap:anywhere}
`;
