// Shared pull-list title set + "current run" lookup, so the Pull List and the
// Timeline can cross-reference each other without importing one page into the
// other. The Pull List writes the active titles here whenever its list loads
// (live sheet or snapshot); the Timeline reads them to badge pull-list books.
import { DATA } from "@/data/data";
import { coverUrlSync } from "@/components/CoverImage";

const LS_KEY = "brbPullTitles_v1";

export const titleKey = (s: string) => s.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]/g, "");
export const issueNum = (v: unknown) => { const m = String(v ?? "").match(/\d+(?:\.\d+)?/); return m ? parseFloat(m[0]) : -1; };

export function savePullTitles(titles: string[]): void {
  try { localStorage.setItem(LS_KEY, JSON.stringify(titles)); } catch { /* private mode */ }
}
// Dec 1: titles you FINISHED or DROPPED were on the pull too - the Timeline counts them as pull books.
const LS_DONE = "brbPullTitlesDone_v1";
export function savePullDone(titles: string[]): void {
  try { localStorage.setItem(LS_DONE, JSON.stringify(titles)); } catch { /* private mode */ }
}
export function loadPullDone(): string[] {
  try { const v = JSON.parse(localStorage.getItem(LS_DONE) || "[]"); return Array.isArray(v) ? v : []; }
  catch { return []; }
}
export function loadPullTitles(): string[] {
  try { const v = JSON.parse(localStorage.getItem(LS_KEY) || "[]"); return Array.isArray(v) ? v : []; }
  catch { return []; }
}

type Row = typeof DATA.comics[number];
const vol = (c: Row) => String((c as { Volume?: string | number }).Volume ?? "").trim() || "1";
const yr  = (c: Row) => { const n = parseInt(String(c.Year || ""), 10); return Number.isFinite(n) ? n : 0; };

export interface RunIssue { issue: string; n: number; copies: number; boxes: string[]; comic: Row; }
export interface CurrentRun {
  volume: string;
  yearFrom: number;
  yearTo: number;
  issues: RunIssue[];   // one entry per distinct issue number, ascending
  gaps: number[];       // whole numbers missing between the lowest and highest owned issue
  otherVolumes: number; // how many other volumes of this title are in the inventory
}

// "Current run" = the volume whose newest book has the latest Year; on a tie, the
// volume that STARTED most recently (a 2026 relaunch beats a 1971 legacy volume
// that picked up one stray 2026 row), then the higher top issue.
export function currentRun(title: string): CurrentRun | null {
  const want = titleKey(title);
  const byVol = new Map<string, Row[]>();
  for (const c of DATA.comics) {
    if (titleKey(c.Title) !== want) continue;
    const v = vol(c);
    (byVol.get(v) ?? byVol.set(v, []).get(v)!).push(c);
  }
  if (!byVol.size) return null;
  let best: string | null = null, bestY = -1, bestStart = -1, bestTop = -1;
  for (const [v, rows] of byVol) {
    const ys = rows.map(yr).filter(Boolean);
    const y = ys.length ? Math.max(...ys) : 0;
    const start = ys.length ? Math.min(...ys) : 0;
    const top = Math.max(...rows.map(r => issueNum(r.Issue)));
    if (y > bestY || (y === bestY && (start > bestStart || (start === bestStart && top > bestTop)))) {
      best = v; bestY = y; bestStart = start; bestTop = top;
    }
  }
  const all = byVol.get(best!)!;
  // Dec 4 (Star Trek showed "#501 coming"): one volume can hold an old run, a legacy-numbered special
  // (#500) and a relaunch (#1, #2). The CURRENT run starts at the latest #1 when older, higher-numbered
  // books precede it — so the next issue is #3, not #501, and the old run's numbers aren't "gaps".
  const when = (c: Row) => String((c as { Pub_Date?: string }).Pub_Date || "") || String(yr(c) || "");
  const ones = all.filter(c => issueNum(c.Issue) === 1).map(when).filter(Boolean).sort();
  const restart = ones.length ? ones[ones.length - 1] : "";
  const rows = restart && all.some(c => when(c) && when(c) < restart && issueNum(c.Issue) > 1) ? all.filter(c => when(c) >= restart) : all;
  const m = new Map<string, RunIssue>();
  for (const c of rows) {
    const n = issueNum(c.Issue);
    const k = String(n >= 0 ? n : c.Issue);
    const e = m.get(k);
    const box = String(c.Box || "").trim();
    if (e) { e.copies++; if (box && !e.boxes.includes(box)) e.boxes.push(box); }
    else m.set(k, { issue: String(c.Issue), n, copies: 1, boxes: box ? [box] : [], comic: c });
  }
  const issues = [...m.values()].sort((a, b) => a.n - b.n);
  const whole = new Set(issues.filter(i => i.n >= 0 && Number.isInteger(i.n)).map(i => i.n));
  const top = Math.max(-1, ...whole);
  // from where you started buying — or, after a legacy renumber (ASM #32 -> #1000), from the jump
  const ws = [...whole].sort((x, y) => x - y);
  let low = ws.length ? Math.max(1, ws[0]) : 1;
  for (let i = 1; i < ws.length; i++) if (ws[i] - ws[i - 1] > 50) low = ws[i];
  const gaps: number[] = [];
  for (let i = low; i < top; i++) if (!whole.has(i)) gaps.push(i);
  const years = rows.map(yr).filter(Boolean);
  return {
    volume: best!, yearFrom: years.length ? Math.min(...years) : 0, yearTo: years.length ? Math.max(...years) : 0,
    issues, gaps, otherVolumes: byVol.size - 1,
  };
}

// Cover for a run: highest issue that has a real cover and is not flagged wrong.
export function runCover(run: CurrentRun | null, coversLoaded: boolean, isWrong: (c: Row) => boolean): Row | null {
  if (!run) return null;
  for (let i = run.issues.length - 1; i >= 0; i--) {
    const c = run.issues[i].comic;
    if (isWrong(c)) continue;
    if (coversLoaded && coverUrlSync(c) == null) continue;
    return c;
  }
  return null;
}
