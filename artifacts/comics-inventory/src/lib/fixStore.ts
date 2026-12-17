import { DATA } from "@/data/data";
// Dec 10: the Data Fix decision store, shared by Data Fix and Fix mode so both write the SAME records
// (Data Fix -> Export carries them to the Mac's existing apply steps).
export const LS_FIXES = "brbDataFixes_v1";     // id -> resolution record
export type FixKind = "fandom" | "solution" | "image";   // Dec 17: "image" = a direct cover image link (brb_apply_fandom_pages)
export interface FixRecord { id: string; title: string; issue: string; box: string; problem: string; kind: FixKind; value: string; at: string; auto?: boolean;
  year?: string; vol?: string; entry?: string; }   // pin the exact copy: one box can hold an issue # from several eras

// Dec 13: every answer carries the book's ENTRY # from the moment it is saved. Answers used to be found again by
// Title + Issue + Box only, so any rename / re-year / re-volume (often caused by the answer itself) stranded them and
// the same book came back on Data Fix to be answered again. The Mac steps match by entry # first.
type Row = { Title?: string; Issue?: string; Box?: string; Year?: string; Volume?: string; Entry?: string };
let byId: Map<string, Row[]> | null = null;
export function stampEntry<T extends { id?: string; title?: string; issue?: string; box?: string; year?: string; vol?: string; entry?: string }>(rec: T): T {
  if (!rec || rec.entry) return rec;
  if (!byId) {
    byId = new Map();
    for (const c of DATA.comics as Row[]) {
      const k = `${(c.Title ?? "").trim()}|||${String(c.Issue ?? "").trim()}|||${(c.Box ?? "").trim()}`;
      (byId.get(k) || byId.set(k, []).get(k)!).push(c);
    }
  }
  const id = rec.id || `${rec.title ?? ""}|||${rec.issue ?? ""}|||${rec.box ?? ""}`;
  let rows = byId.get(id) || [];
  if (rows.length > 1 && rec.year) rows = rows.filter(c => String(c.Year ?? "").slice(0, 4) === String(rec.year).slice(0, 4)) || rows;
  if (rows.length > 1 && rec.vol) rows = rows.filter(c => (String(c.Volume ?? "").trim() || "1") === String(rec.vol));
  const e = rows.length === 1 ? String(rows[0].Entry ?? "").trim() : "";
  return e ? { ...rec, entry: e } : rec;
}
export function loadFixes(): Map<string, FixRecord> {
  try { return new Map(Object.entries(JSON.parse(localStorage.getItem(LS_FIXES) || "{}"))); }
  catch { return new Map(); }
}
export function saveFixes(m: Map<string, FixRecord>) {
  const o: Record<string, FixRecord> = {}; m.forEach((v, k) => { o[k] = stampEntry(v); });
  try { localStorage.setItem(LS_FIXES, JSON.stringify(o)); } catch { /* private mode */ }
}
export function exportFixes(m: Map<string, FixRecord>) {
  const blob = new Blob([JSON.stringify([...m.values()].map(stampEntry), null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = `data-fixes-${new Date().toISOString().slice(0, 10)}.json`; a.click();
  URL.revokeObjectURL(url);
}
