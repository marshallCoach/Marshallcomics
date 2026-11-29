import { useEffect, useMemo, useState } from "react";
import suspects from "@/data/typoSuspects.json";
import { CoverImage } from "@/components/CoverImage";
import { openTitle } from "@/lib/nav";

// Cleanup -> Typo check (Nov 29): books whose issue number looks like a typing slip
// (tools/transcription_suspects.py). Pick the real number for each, then Export: the file
// is a reviewed brb_fix_rows list that changes ONLY the Issue # of that one row (pinned by
// its '#' entry, and only while the cell still holds the old number).

interface Suspect {
  tier: string; score: number; title: string; volume: string; missing: number; suspect_issue: number;
  why: string; year: string; box: string; entry: string; date_added: string; issue_raw: string;
  publisher: string; evidence: string; run: string; alternatives: string[];
  nb_years?: string[]; verdict?: "obvious" | "needs-book"; wiki?: string; wiki_year?: string;
}
const ROWS = suspects as Suspect[];
const KEY = "brbTypoCheck_v1";
type Decision = { issue: string } | { keep: true };
const idOf = (s: Suspect) => `${s.title}|||${s.volume}|||${s.entry || s.suspect_issue + "|" + s.box}`;
const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";

export default function TypoCheck() {
  const [dec, setDec] = useState<Record<string, Decision>>(() => {
    try { return JSON.parse(localStorage.getItem(KEY) || "{}"); } catch { return {}; }
  });
  const [other, setOther] = useState<Record<string, string>>({});
  const [shelfOpen, setShelfOpen] = useState(false);
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(dec)); } catch { /* private mode */ } }, [dec]);

  const strong = (s: Suspect) => s.evidence.includes("has no neighbours");
  const obvious = (s: Suspect) => s.verdict === "obvious";
  // ⚡ fixable from here (decided ones stay visible, greyed, so you can undo)
  const list = useMemo(() => ROWS.filter(obvious).sort((a, b) => b.score - a.score), []);
  // 📦 need the physical book - hidden by default, grouped by box for when that box is open
  const shelf = useMemo(() => {
    const g: Record<string, Suspect[]> = {};
    for (const s of ROWS) if (!obvious(s)) (g[s.box.split(" ")[0]] ||= []).push(s);
    return Object.entries(g).sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }));
  }, []);
  const nObvious = list.filter(s => !dec[idOf(s)]).length;
  const nBook = ROWS.filter(s => !obvious(s) && !dec[idOf(s)]).length;
  const fixes = ROWS.filter(s => { const d = dec[idOf(s)]; return d && "issue" in d && d.issue !== String(s.suspect_issue); });
  const decided = ROWS.filter(s => dec[idOf(s)]).length;

  const pick = (s: Suspect, d: Decision | null) => setDec(prev => {
    const n = { ...prev };
    if (d) n[idOf(s)] = d; else delete n[idOf(s)];
    return n;
  });
  const exportFixes = () => {
    const out = fixes.map(s => ({
      title: s.title, issue: s.issue_raw || String(s.suspect_issue), box: s.box, year: String(s.year).slice(0, 4), volume: s.volume,
      ...(s.entry ? { where: { "#": s.entry } } : {}),
      set: { "Issue #": (dec[idOf(s)] as { issue: string }).issue },
      old: { "Issue #": s.issue_raw || String(s.suspect_issue) },
      why: `typo check: ${s.why} (${s.evidence.split(" | ")[0]})`,
    }));
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(out, null, 1)], { type: "application/json" }));
    a.download = `typo_fixes_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
  };

  return (
    <div style={{ maxWidth: 1000, margin: "0 auto", padding: "18px 16px 90px", fontFamily: FONT }}>
      <style>{CSS}</style>
      <div className="tc-head">
        <div style={{ minWidth: 0 }}>
          <h1 className="tc-h1">Typo check</h1>
          <p className="tc-sub">{ROWS.length} books whose issue number looks like a typing slip: a gap in the run, and this book's number is one keystroke off the missing one. Check the cover, then pick the real number.</p>
        </div>
        <div className="tc-score">
          <div className="tc-score-n">{decided}<span>/{ROWS.length}</span></div>
          <div className="tc-score-l">checked · {fixes.length} to fix</div>
        </div>
      </div>
      <div className="tc-bar">
        <span className="tc-sec">⚡ Fix from here <b>{nObvious}</b></span>
        <button className="tc-export" disabled={!fixes.length} onClick={exportFixes}>⬇ Export {fixes.length} fix{fixes.length === 1 ? "" : "es"}</button>
      </div>
      <div className="tc-note">⚡ The wiki has no page for the number on your sheet, but it does for the missing one, and its year fits the run. Safe to fix without the book.</div>
      {nObvious === 0 && <div className="tc-done">🎉 Nothing left that can be fixed without the book.{fixes.length ? " Export your fixes, then run the command below." : ""}</div>}
      <div className="tc-list">
        {list.map(s => card(s, false))}
      </div>

      {/* 📦 hidden away: these need the physical book */}
      <details className="tc-shelf" open={shelfOpen} onToggle={e => setShelfOpen((e.target as HTMLDetailsElement).open)}>
        <summary>📦 <b>{nBook}</b> need a book check <span>hidden until you're at the boxes · grouped by box</span></summary>
        <div className="tc-shelf-in">
          <div className="tc-shelf-note">Both numbers really exist, so only the cover in your hand can tell. Open a box, pull these, compare to the left cover.</div>
          {shelf.map(([box, rows]) => (
            <div key={box} className="tc-shelf-box">
              <div className="tc-shelf-hd">📦 Box {box} <span>{rows.filter(s => !dec[idOf(s)]).length} to check</span></div>
              <div className="tc-list">{rows.map(s => card(s, true))}</div>
            </div>
          ))}
        </div>
      </details>
      {fixes.length > 0 && (
        <div className="tc-howto">
          After Export, on the Mac (dry run first, then y):<br />
          <code>cd ~/marshallcomics && python3 brb_fix_rows.py ~/Downloads/typo_fixes_{new Date().toISOString().slice(0, 10)}.json</code>
        </div>
      )}
    </div>
  );

  function card(s: Suspect, book: boolean) {
          const id = idOf(s), d = dec[id];
          const chosen = d && "issue" in d ? d.issue : d ? String(s.suspect_issue) : "";
          const comic = (n: string | number) => ({ Title: s.title, Issue: String(n), Volume: s.volume, Publisher: s.publisher, Year: s.year });
          const choices = [String(s.missing), ...s.alternatives];
          return (
            <div key={id} className={`tc-card${d ? " is-done" : ""}${book ? " is-book" : ""}`}>
              <div className="tc-covers">
                <div className="tc-cv"><CoverImage comic={comic(s.suspect_issue)} width={70} height={105} style={{ borderRadius: 5 }} /><span>sheet #{s.suspect_issue}</span></div>
                <div className="tc-arrow">→</div>
                <div className="tc-cv"><CoverImage comic={comic(s.missing)} width={70} height={105} style={{ borderRadius: 5 }} /><span>#{s.missing}?</span></div>
              </div>
              <div className="tc-body">
                <div className="tc-title"><a className="tc-tlink" onClick={() => openTitle(s.title)} title="Open the Title page: the whole run, boxes and gaps">{s.title} ↗</a> <span>Vol {s.volume} · {s.year} · Box {s.box.split(" ")[0]}{s.entry ? ` · entry #${s.entry}` : ""}</span></div>
                <div className="tc-why">
                  <span className={`tc-tag ${obvious(s) ? "ok" : strong(s) ? "hot" : ""}`}>{obvious(s) ? "NO BOOK NEEDED" : "📦 NEEDS THE BOOK"}</span>
                  Sheet says <b>#{s.suspect_issue}</b>, run {s.run} is missing <b>#{s.missing}</b> ({s.why}).
                </div>
                <div className="tc-years">
                  <span>Your sheet: <b>{String(s.year).slice(0, 4) || "?"}</b></span>
                  <span>#{s.missing - 1} / #{s.missing + 1} on your sheet: <b>{s.nb_years?.length ? s.nb_years.join(", ") : "?"}</b></span>
                  {s.wiki && <span>Wiki #{s.missing}: <a href={s.wiki} target="_blank" rel="noreferrer"><b>{s.wiki_year || "page"}</b> ↗</a> · no wiki page for #{s.suspect_issue}</span>}
                </div>
                <div className="tc-ev">{s.evidence}</div>
                <div className="tc-actions">
                  {choices.map(c => (
                    <button key={c} className={`tc-btn ok${chosen === c ? " sel" : ""}`} onClick={() => pick(s, { issue: c })}>✓ It's #{c}</button>
                  ))}
                  <button className={`tc-btn no${d && "keep" in d ? " sel" : ""}`} onClick={() => pick(s, { keep: true })}>✗ #{s.suspect_issue} is right</button>
                  <span className="tc-other">
                    <input placeholder="other #" value={other[id] || ""} onChange={e => setOther(o => ({ ...o, [id]: e.target.value.replace(/[^\d.]/g, "") }))} />
                    <button className="tc-btn" disabled={!other[id]} onClick={() => pick(s, { issue: other[id] })}>Set</button>
                  </span>
                  {d && <button className="tc-undo" onClick={() => pick(s, null)}>undo</button>}
                </div>
              </div>
            </div>
          );
  }
}

const CSS = `
.tc-head{display:flex;gap:16px;align-items:flex-start;justify-content:space-between;flex-wrap:wrap;margin-bottom:12px}
.tc-h1{margin:0;font-size:1.7rem;font-weight:800}
.tc-sub{margin:4px 0 0;color:var(--muted2,#888);font-size:.88rem;max-width:62ch;line-height:1.45}
.tc-score{background:linear-gradient(135deg,#dcfce7,#e0f2fe);border-radius:14px;padding:10px 16px;text-align:center}
.tc-score-n{font-size:1.8rem;font-weight:900;color:#15803d;line-height:1}.tc-score-n span{font-size:1rem;color:#6b7280}
.tc-score-l{font-size:.74rem;color:#374151;margin-top:3px}
.tc-bar{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px}
.tc-bar button{border:1.5px solid var(--border,#ddd);background:var(--surface,#fff);border-radius:999px;padding:6px 12px;cursor:pointer;font:inherit;font-size:.84rem}
.tc-bar button.on{background:#1d1d1f;color:#fff;border-color:#1d1d1f}
.tc-export{margin-left:auto;background:#16a34a!important;color:#fff;border-color:#16a34a!important;font-weight:800}
.tc-export:disabled{opacity:.4;cursor:default}
.tc-done{padding:24px;text-align:center;border:1.5px dashed var(--border,#ddd);border-radius:12px;margin-bottom:12px}
.tc-list{display:flex;flex-direction:column;gap:10px}
.tc-card{display:flex;gap:14px;background:#fff;border:1.5px solid var(--border,#e5e7eb);border-radius:14px;padding:12px;transition:opacity .3s}
.tc-card.is-done{opacity:.55}
.tc-covers{display:flex;align-items:center;gap:6px;flex-shrink:0}
.tc-cv{display:flex;flex-direction:column;align-items:center;gap:3px;font-size:.72rem;font-weight:700;color:#6b7280}
.tc-arrow{font-weight:900;color:#9ca3af}
.tc-body{flex:1;min-width:0}
.tc-tlink{color:#0066cc;cursor:pointer;text-decoration:none}.tc-tlink:hover{text-decoration:underline}
.tc-title{font-weight:800;overflow-wrap:anywhere}.tc-title span{font-weight:500;font-size:.78rem;color:#6b7280}
.tc-why{font-size:.86rem;margin-top:4px}
.tc-tag{display:inline-block;font-size:.66rem;font-weight:800;letter-spacing:.05em;padding:1px 7px;border-radius:999px;background:#fef3c7;color:#b45309;margin-right:6px}
.tc-tag.ok{background:#dcfce7;color:#15803d}
.tc-tag.hot{background:#fee2e2;color:#b91c1c}
.tc-note{font-size:.82rem;background:#f0f9ff;border:1px solid #bae6fd;border-radius:10px;padding:8px 12px;margin-bottom:10px}
.tc-years{display:flex;gap:12px;flex-wrap:wrap;font-size:.78rem;margin-top:5px;color:#374151}
.tc-years b{color:#111827}
.tc-sec{font-weight:800;font-size:.95rem;align-self:center}
.tc-shelf{margin-top:22px;border:2px dashed #cbd5e1;border-radius:14px;background:#f8fafc}
.tc-shelf>summary{cursor:pointer;padding:12px 14px;font-size:.95rem}
.tc-shelf>summary span{font-size:.78rem;color:#64748b;margin-left:6px}
.tc-shelf-in{padding:0 12px 12px}
.tc-shelf-note{font-size:.8rem;color:#475569;margin-bottom:10px}
.tc-shelf-box{margin-bottom:14px}
.tc-shelf-hd{font-weight:800;font-size:.9rem;margin:6px 0}.tc-shelf-hd span{font-weight:500;color:#64748b;font-size:.78rem;margin-left:6px}
.tc-card.is-book{background:#f1f5f9;border-style:dashed;border-color:#cbd5e1}
.tc-card.is-book .tc-tag{background:#e2e8f0;color:#334155}
.tc-ev{font-size:.74rem;color:#6b7280;margin-top:3px;overflow-wrap:anywhere}
.tc-actions{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-top:8px}
.tc-btn{border:1.5px solid var(--border,#ddd);background:#fff;border-radius:8px;padding:5px 10px;cursor:pointer;font:inherit;font-size:.82rem;font-weight:700}
.tc-btn.ok{border-color:#16a34a;color:#15803d}.tc-btn.ok.sel{background:#16a34a;color:#fff}
.tc-btn.no{border-color:#9ca3af;color:#4b5563}.tc-btn.no.sel{background:#4b5563;color:#fff}
.tc-btn:disabled{opacity:.4}
.tc-other{display:inline-flex;gap:4px}
.tc-other input{width:70px;padding:5px 7px;border:1.5px solid var(--border,#ddd);border-radius:8px;font:inherit;font-size:.82rem}
.tc-undo{background:none;border:none;color:#6b7280;text-decoration:underline;cursor:pointer;font-size:.78rem}
.tc-howto{margin-top:16px;font-size:.8rem;color:#374151;background:#f3f4f6;border-radius:10px;padding:10px 12px;overflow-wrap:anywhere}
.tc-howto code{font-size:.78rem}
@media (max-width:560px){.tc-card{flex-direction:column}.tc-covers{justify-content:center}.tc-export{margin-left:0}}
`;
