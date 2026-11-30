// Pull List stat tiles, explained (Nov 30). Tapping OWNED / GAPS / NOT IN INVENTORY opens
// this panel: what the number counts, the titles behind it, and a link to where each one is fixed.
import { useMemo } from "react";
import { DATA } from "@/data/data";
import { navTo, openTitle } from "@/lib/nav";
import { titleKey, type CurrentRun } from "@/lib/pullTitles";

export type StatFocus = "owned" | "gaps" | "none" | null;
type S = { title: string; publisher: string };

const UI = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
const btn: React.CSSProperties = { background: "#fff", border: "1px solid var(--border)", borderRadius: 999, padding: "3px 10px",
  fontSize: "0.76rem", fontWeight: 600, cursor: "pointer", fontFamily: UI, color: "var(--brown-light)", whiteSpace: "nowrap" };
const SUSPECT = 25;   // more missing than this in one run = almost always numbering/volume trouble, not real gaps

// Inventory titles, for "did you mean" on pull titles that match nothing.
const INV_TITLES = (() => {
  const m = new Map<string, { title: string; n: number }>();
  for (const c of DATA.comics) {
    const k = titleKey(c.Title || ""); const e = m.get(k);
    if (e) e.n++; else m.set(k, { title: c.Title, n: 1 });
  }
  return m;
})();
function nearMatches(title: string) {
  const k = titleKey(title.replace(/\s*[-–(].*$/, ""));     // "Terminal - Any Finch cover" -> "terminal"
  if (k.length < 3) return [];
  const out: { title: string; n: number }[] = [];
  for (const [ik, v] of INV_TITLES) if (ik !== titleKey(title) && (ik === k || ik.startsWith(k) || k.startsWith(ik) && ik.length >= 5)) out.push(v);
  return out.sort((a, b) => b.n - a.n).slice(0, 3);
}

export function StatExplain({ focus, series, runMap, onClose }: {
  focus: Exclude<StatFocus, null>; series: S[]; runMap: Record<string, CurrentRun | null>; onClose: () => void;
}) {
  const rows = useMemo(() => {
    if (focus === "none") return series.filter(s => !runMap[s.title]).map(s => ({ s, run: null as CurrentRun | null }));
    const withRun = series.filter(s => runMap[s.title]).map(s => ({ s, run: runMap[s.title]! }));
    if (focus === "gaps") return withRun.filter(r => r.run.gaps.length).sort((a, b) => b.run.gaps.length - a.run.gaps.length);
    return withRun.sort((a, b) => b.run.issues.length - a.run.issues.length);
  }, [focus, series, runMap]);
  const suspect = focus === "gaps" ? rows.filter(r => (r.run?.gaps.length ?? 0) > SUSPECT) : [];
  const realGaps = focus === "gaps" ? rows.reduce((n, r) => n + ((r.run?.gaps.length ?? 0) > SUSPECT ? 0 : r.run!.gaps.length), 0) : 0;

  const intro = {
    owned: "Each pull title's CURRENT run = the volume with the newest books. This counts the different issues of those runs you have in a box (copies count once).",
    gaps: "Issues missing between the first and the newest issue you own in a run. A run with a huge number is almost never real — it usually means old (legacy) numbering or two volumes filed under one volume number. Fix those on the Edit page; the real gaps are your want list.",
    none: "Titles on your pull sheet with no matching book in the inventory. Usually the sheet name differs from the inventory name (a cover note, a subtitle) — or the issues haven't been added yet.",
  }[focus];

  return (
    <div style={{ background: "#fffdf7", border: "1.5px solid #f1dfb3", borderRadius: 10, padding: "12px 14px", marginBottom: 14, fontFamily: UI, fontSize: "0.84rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "baseline", flexWrap: "wrap" }}>
        <b style={{ fontSize: "0.95rem" }}>{focus === "owned" ? "Owned — current runs" : focus === "gaps" ? "Gaps — missing issues" : "Not in inventory"}</b>
        <button onClick={onClose} style={{ ...btn, color: "var(--muted)" }}>Close ✕</button>
      </div>
      <p style={{ margin: "6px 0 10px", color: "var(--muted2)", lineHeight: 1.45 }}>{intro}</p>
      {focus === "gaps" && suspect.length > 0 && (
        <div style={{ background: "#fef3c7", borderRadius: 8, padding: "6px 10px", marginBottom: 10 }}>
          ⚠ {suspect.length} run{suspect.length > 1 ? "s" : ""} with {SUSPECT}+ missing look like a numbering / volume mix-up, not real gaps. Without them: <b>{realGaps}</b> real gaps.
        </div>
      )}
      {rows.length === 0 && <div style={{ color: "var(--muted2)" }}>Nothing here — all clear.</div>}
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {rows.map(({ s, run }) => {
          const t = run?.issues[0]?.comic.Title || s.title;
          const bad = (run?.gaps.length ?? 0) > SUSPECT;
          return (
            <div key={s.title} style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", background: "#fff", border: "1px solid var(--border)", borderRadius: 8, padding: "6px 10px" }}>
              <div style={{ flex: "1 1 200px", minWidth: 0 }}>
                <div style={{ fontWeight: 700, overflowWrap: "anywhere" }}>{s.title} <span style={{ fontWeight: 400, color: "var(--muted)" }}>· {s.publisher}</span></div>
                {run && focus === "owned" && <div style={{ color: "var(--muted2)" }}>Vol {run.volume} · {run.issues.length} issues · #{run.issues[0].issue}–#{run.issues[run.issues.length - 1].issue}</div>}
                {run && focus === "gaps" && (
                  <div style={{ color: bad ? "#b45309" : "var(--muted2)", overflowWrap: "anywhere" }}>
                    Vol {run.volume} · <b>{run.gaps.length} missing</b>{bad ? " — likely numbering / volume mix-up" : ""}:{" "}
                    {run.gaps.slice(0, 14).map(g => "#" + g).join(", ")}{run.gaps.length > 14 ? ` +${run.gaps.length - 14} more` : ""}
                  </div>
                )}
                {!run && (() => { const nm = nearMatches(s.title); return (
                  <div style={{ color: "var(--muted2)" }}>
                    {nm.length ? <>Inventory has: {nm.map(m => `${m.title} (${m.n})`).join(", ")} — rename the sheet title to match</> : "No similar title in the inventory — add the issues when they arrive"}
                  </div>); })()}
              </div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {run && <button style={btn} onClick={() => openTitle(t)}>Title page →</button>}
                {bad && <button style={btn} onClick={() => navTo("editcomic", { query: t })}>Fix volumes on Edit →</button>}
                {focus === "gaps" && !bad && <a style={{ ...btn, textDecoration: "none" }} target="_blank" rel="noopener noreferrer"
                  href={`https://www.ebay.com/sch/i.html?_nkw=${encodeURIComponent(`${t} #${run!.gaps[0]} comic`)}`}>Buy #{run!.gaps[0]} ↗</a>}
                {!run && <button style={btn} onClick={() => navTo("everything", { query: s.title.replace(/\s*[-–(].*$/, "") })}>Search inventory →</button>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
