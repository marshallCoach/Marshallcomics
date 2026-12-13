import { useEffect, useMemo, useState } from "react";
import { DATA, type Comic } from "@/data/data";
import { CoverImage } from "@/components/CoverImage";
import ComicDrawer, { type DrawerComic } from "@/components/ComicDrawer";
import { navTo } from "@/lib/nav";
import { loadOverridesLog, kindOf, type OverrideLog } from "@/lib/overrides";
import { loadFixes, saveFixes, type FixRecord } from "@/lib/fixStore";

// Dec 13 (Robert): one-click revert. The button saves a revert answer (Data Fix store) AND downloads it straight away;
// the next brb_all (brb_fandom_override.py) puts back every value the link replaced (Overrides tab "Old"), unlocks the
// book, and won't re-apply that link - paste a new link to fix it again.
const LS_REV = "brbOverrideReverts_v1";
const loadRev = (): Record<string, string> => { try { return JSON.parse(localStorage.getItem(LS_REV) || "{}"); } catch { return {}; } };
function revert(e: string, c: Comic): string {
  const at = new Date().toISOString();
  const rec = { id: `${e}|||override-revert`, title: c.Title, issue: String(c.Issue ?? ""), box: String(c.Box ?? ""), problem: "override-revert",
                kind: "solution", value: "revert", at, entry: e } as unknown as FixRecord;
  const m = loadFixes(); m.set(rec.id, rec); saveFixes(m);
  const blob = new Blob([JSON.stringify([rec], null, 2)], { type: "application/json" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob);
  a.download = `data-fixes-revert-${at.replace(/[-:T]/g, "").slice(0, 14)}.json`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  const r = loadRev(); r[e] = at; try { localStorage.setItem(LS_REV, JSON.stringify(r)); } catch { /* private mode */ }
  return at;
}

// Dec 13 (Robert): "Now fixed for good!" - every book a pasted Fandom link fixed (brb_fandom_override.py), what it
// changed (old -> new, from the Overrides tab), locked so no other step can undo it and off Data Fix for good.
const byEntry = new Map<string, Comic>();
for (const c of DATA.comics as Comic[]) { const e = String((c as { Entry?: string }).Entry ?? "").trim(); if (e) byEntry.set(e, c); }
type Kind = "all" | "identity" | "creators" | "dates" | "cover" | "notes";
const KINDS: [Kind, string][] = [["all", "Everything"], ["identity", "🪪 Right book now"], ["creators", "✍️ Creators"], ["dates", "📅 Dates"], ["cover", "🖼️ Covers"], ["notes", "🔑 Key notes & pitches"]];
const LABEL: Record<string, string> = { "Issue #": "Issue", "Writer(s)": "Writer", "Artist(s)": "Artist", "Publication Date": "Published", "On Sale Date": "On sale" };

export default function FixedForGood() {
  const [log, setLog] = useState<OverrideLog | null>(null);
  const [kind, setKind] = useState<Kind>("all");
  const [drawer, setDrawer] = useState<Comic | null>(null);
  const [reverted, setReverted] = useState<Record<string, string>>(loadRev);
  useEffect(() => { loadOverridesLog().then(setLog); }, []);
  const rows = useMemo(() => Object.entries(log || {}).map(([e, v]) => ({ e, v, c: byEntry.get(e) }))
    .filter(r => r.c).sort((a, b) => b.v.last.localeCompare(a.v.last)), [log]);
  const shown = kind === "all" ? rows : rows.filter(r => r.v.changes.some(([f]) => kindOf(f) === kind));
  const count = (k: Kind) => rows.filter(r => r.v.changes.some(([f]) => kindOf(f) === k)).length;
  const cells = rows.reduce((n, r) => n + r.v.changes.length, 0);

  return (
    <div className="ffg">
      <style>{CSS}</style>
      <header className="ffg-hero">
        <div className="ffg-confetti" aria-hidden="true">{Array.from({ length: 24 }, (_, k) => <i key={k} style={{ ["--k" as string]: k }} />)}</div>
        <div className="ffg-eyebrow">Fandom links · overrides</div>
        <h1>Now fixed <em>for good!</em></h1>
        <p>{rows.length
          ? <>Your Fandom links put <b>{rows.length.toLocaleString()}</b> books right - title, volume, year, creators, dates, cover and key notes, straight from the book's own page. Each one is <b>locked</b>: no other step can undo it, and it never comes back to Data Fix.</>
          : <>Your first override run is on its way. Every book a Fandom link fixes lands here - locked, and off Data Fix for good.</>}</p>
        {rows.length > 0 && (
          <div className="ffg-tiles">
            <div><b>{rows.length.toLocaleString()}</b><span>books fixed for good</span></div>
            <div><b>{cells.toLocaleString()}</b><span>fields corrected</span></div>
            <div><b>{count("identity").toLocaleString()}</b><span>now the right book</span></div>
            <div><b>{count("creators").toLocaleString()}</b><span>creators corrected</span></div>
            <div><b>{count("cover").toLocaleString()}</b><span>new covers</span></div>
          </div>
        )}
      </header>

      {rows.length > 0 && (
        <nav className="ffg-chips">{KINDS.map(([k, l]) => (
          <button key={k} className={kind === k ? "on" : ""} onClick={() => setKind(k)}>{l}<i>{k === "all" ? rows.length : count(k)}</i></button>))}
        </nav>
      )}

      <div className="ffg-grid">
        {shown.slice(0, 300).map(({ e, v, c }) => {
          const ident = v.changes.filter(([f]) => kindOf(f) === "identity");
          const rest = v.changes.filter(([f]) => !["identity", "ebay"].includes(kindOf(f)) && f !== "Cover" && f !== "Whatnot Story Pitch" && f !== "Content / Solicitation Notes");
          return (
            <article key={e} className="ffg-card">
              <span className="ffg-lock" title="Locked - your Fandom link owns this book">🔒</span>
              <CoverImage comic={c!} width={140} height={210} style={{ borderRadius: 10 }} onClick={() => setDrawer(c!)} />
              <div className="ffg-body">
                <div className="ffg-t" onClick={() => setDrawer(c!)}>{c!.Title} <span>#{c!.Issue}</span></div>
                <div className="ffg-s">{[c!.Year, c!.Volume ? `Vol ${c!.Volume}` : "", c!.Box ? `Box ${String(c!.Box).split(" ")[0]}` : ""].filter(Boolean).join(" · ")}</div>
                {ident.length > 0 && <div className="ffg-was">was <s>{ident.map(([f, o]) => `${LABEL[f] || f} ${o || "—"}`).join(" · ")}</s></div>}
                <ul>{rest.slice(0, 4).map(([f, o, n]) => <li key={f}><b>{LABEL[f] || f}</b> <s>{o || "—"}</s> → <span>{n || "—"}</span></li>)}</ul>
                <div className="ffg-acts">
                  <a className="ffg-link" href={v.link} target="_blank" rel="noopener noreferrer">Fandom ✓ ↗</a>
                  {reverted[e]
                    ? <span className="ffg-rev-done" title="Saved and downloaded - the next brb_all puts the old values back">↩ Revert queued</span>
                    : <button className="ffg-rev" title="Put back every value this link replaced (next brb_all) and unlock the book"
                        onClick={() => { if (confirm(`Revert ${c!.Title} #${c!.Issue}?\n\nThe next brb_all puts back every value this Fandom link replaced and unlocks the book (it can come back to Data Fix).`)) { const at = revert(e, c!); setReverted(r => ({ ...r, [e]: at })); } }}>↩ Revert</button>}
                </div>
              </div>
            </article>
          );
        })}
      </div>
      {shown.length > 300 && <p className="ffg-more">+ {(shown.length - 300).toLocaleString()} more fixed books.</p>}
      <div className="ffg-foot"><button onClick={() => navTo("datafix")}>Open Data Fix →</button><button onClick={() => navTo("summary")}>← Home</button></div>
      <ComicDrawer comic={drawer as unknown as DrawerComic} onClose={() => setDrawer(null)} />
    </div>
  );
}

const CSS = `
.ffg{max-width:1180px;margin:0 auto;padding:20px 16px 70px}
.ffg-hero{position:relative;overflow:hidden;border-radius:24px;padding:34px 26px 26px;color:#fff;
  background:radial-gradient(circle at 15% 10%,#f59e0b 0,transparent 40%),radial-gradient(circle at 90% 20%,#ec4899 0,transparent 45%),linear-gradient(135deg,#0f766e,#1d4ed8 55%,#7c3aed);box-shadow:0 18px 50px rgba(29,78,216,.25)}
.ffg-eyebrow{font-size:.78rem;letter-spacing:2px;text-transform:uppercase;opacity:.85;font-weight:700}
.ffg-hero h1{font-size:clamp(2rem,6vw,3.6rem);line-height:1.02;margin:8px 0 10px;font-weight:900;letter-spacing:-1px}
.ffg-hero h1 em{font-style:normal;background:linear-gradient(90deg,#fde68a,#fff);-webkit-background-clip:text;background-clip:text;color:transparent}
.ffg-hero p{max-width:760px;font-size:1.02rem;line-height:1.5;opacity:.95;margin:0}
.ffg-tiles{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:10px;margin-top:22px}
.ffg-tiles div{background:rgba(255,255,255,.14);border:1px solid rgba(255,255,255,.25);border-radius:14px;padding:12px;backdrop-filter:blur(4px)}
.ffg-tiles b{display:block;font-size:1.7rem;font-weight:900}
.ffg-tiles span{font-size:.78rem;opacity:.9}
.ffg-confetti{position:absolute;inset:0;pointer-events:none}
.ffg-confetti i{position:absolute;top:-12px;left:calc(var(--k) * 4.2%);width:8px;height:14px;border-radius:2px;opacity:.85;
  background:hsl(calc(var(--k) * 37) 90% 65%);animation:ffgFall calc(3s + var(--k) * .13s) linear infinite;animation-delay:calc(var(--k) * -.4s)}
@keyframes ffgFall{to{transform:translateY(420px) rotate(540deg)}}
@media (prefers-reduced-motion:reduce){.ffg-confetti{display:none}}
.ffg-chips{display:flex;flex-wrap:wrap;gap:8px;margin:18px 0 14px}
.ffg-chips button{border:1px solid var(--border,#ddd);background:var(--surface,#fff);border-radius:999px;padding:7px 12px;font:inherit;font-size:.85rem;cursor:pointer}
.ffg-chips button.on{background:#1d4ed8;color:#fff;border-color:#1d4ed8}
.ffg-chips i{font-style:normal;margin-left:6px;opacity:.7}
.ffg-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,300px),1fr));gap:14px}
.ffg-card{position:relative;display:flex;gap:12px;background:var(--surface,#fff);border:1px solid var(--border,#e5e5ea);border-radius:16px;padding:12px;min-width:0}
.ffg-lock{position:absolute;top:8px;right:10px;font-size:.9rem}
.ffg-body{min-width:0;flex:1}
.ffg-t{font-weight:800;cursor:pointer;overflow-wrap:anywhere;padding-right:18px}
.ffg-t span{color:var(--muted,#888);font-weight:600}
.ffg-s{font-size:.78rem;color:var(--muted,#888);margin:2px 0 6px}
.ffg-was{font-size:.76rem;color:#b45309;margin-bottom:6px;overflow-wrap:anywhere}
.ffg-card ul{list-style:none;padding:0;margin:0 0 8px;font-size:.76rem;line-height:1.35}
.ffg-card li{overflow-wrap:anywhere;margin-bottom:2px}
.ffg-card li s,.ffg-was s{color:var(--muted,#999)}
.ffg-card li span{color:#15803d;font-weight:600}
.ffg-link{font-size:.78rem;font-weight:700;color:#15803d;text-decoration:none}
.ffg-acts{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.ffg-rev{border:1px solid #fca5a5;background:#fff5f5;color:#b91c1c;border-radius:999px;padding:3px 10px;font:inherit;font-size:.74rem;font-weight:700;cursor:pointer}
.ffg-rev-done{font-size:.74rem;color:#b45309;font-weight:700}
.ffg-more{text-align:center;color:var(--muted,#888)}
.ffg-foot{display:flex;gap:10px;justify-content:center;margin-top:24px}
.ffg-foot button{border:1px solid var(--border,#ddd);background:var(--surface,#fff);border-radius:999px;padding:8px 14px;font:inherit;cursor:pointer}
@media (max-width:700px){.ffg-tiles{grid-template-columns:repeat(2,minmax(0,1fr))}.ffg-hero{padding:26px 18px 20px}}
@media (max-width:420px){.ffg-card{flex-direction:column}.ffg-card img,.ffg-card>div:first-of-type{max-width:140px}}
`;
