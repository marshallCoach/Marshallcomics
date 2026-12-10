// Dec 10: the Data Fix decision store, shared by Data Fix and Fix mode so both write the SAME records
// (Data Fix -> Export carries them to the Mac's existing apply steps).
export const LS_FIXES = "brbDataFixes_v1";     // id -> resolution record
export type FixKind = "fandom" | "solution";
export interface FixRecord { id: string; title: string; issue: string; box: string; problem: string; kind: FixKind; value: string; at: string; auto?: boolean;
  year?: string; vol?: string; }   // pin the exact copy: one box can hold an issue # from several eras
export function loadFixes(): Map<string, FixRecord> {
  try { return new Map(Object.entries(JSON.parse(localStorage.getItem(LS_FIXES) || "{}"))); }
  catch { return new Map(); }
}
export function saveFixes(m: Map<string, FixRecord>) {
  const o: Record<string, FixRecord> = {}; m.forEach((v, k) => { o[k] = v; });
  try { localStorage.setItem(LS_FIXES, JSON.stringify(o)); } catch { /* private mode */ }
}
export function exportFixes(m: Map<string, FixRecord>) {
  const blob = new Blob([JSON.stringify([...m.values()], null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = `data-fixes-${new Date().toISOString().slice(0, 10)}.json`; a.click();
  URL.revokeObjectURL(url);
}
