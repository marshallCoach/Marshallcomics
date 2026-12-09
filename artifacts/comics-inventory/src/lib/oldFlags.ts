// Dec 8: books flagged on the Oldest books page ("this year / book looks wrong") - shown on Data Fix until resolved.
// Kept in this browser (localStorage); a "brb:oldflags" event keeps open pages in sync.
// Dec 9: "kinds" says WHAT is wrong (cover / year / volume) - chips on the Oldest page, shown on Data Fix.
export type OldKind = "cover" | "year" | "volume";
export const OLD_KINDS: { id: OldKind; label: string }[] = [{ id: "cover", label: "Cover" }, { id: "year", label: "Year" }, { id: "volume", label: "Volume" }];
export type OldFlag = { id: string; title: string; issue: string; year: string; vol: string; box: string; note: string; at: string; kinds?: OldKind[] };
const KEY = "brbOldestFlags_v1";
export function loadOldFlags(): Record<string, OldFlag> {
  try { return JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch { return {}; }
}
export function saveOldFlags(f: Record<string, OldFlag>) {
  try { localStorage.setItem(KEY, JSON.stringify(f)); } catch { /* private mode */ }
  window.dispatchEvent(new Event("brb:oldflags"));
}
