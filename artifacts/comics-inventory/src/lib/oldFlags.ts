// Dec 8: books flagged on the Oldest books page ("this year / book looks wrong") - shown on Data Fix until resolved.
// Kept in this browser (localStorage); a "brb:oldflags" event keeps open pages in sync.
export type OldFlag = { id: string; title: string; issue: string; year: string; vol: string; box: string; note: string; at: string };
const KEY = "brbOldestFlags_v1";
export function loadOldFlags(): Record<string, OldFlag> {
  try { return JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch { return {}; }
}
export function saveOldFlags(f: Record<string, OldFlag>) {
  try { localStorage.setItem(KEY, JSON.stringify(f)); } catch { /* private mode */ }
  window.dispatchEvent(new Event("brb:oldflags"));
}
