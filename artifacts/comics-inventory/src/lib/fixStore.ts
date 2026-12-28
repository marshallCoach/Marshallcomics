import { saveFile, toast } from "@/lib/inbox";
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
  queueAutoSend(o);
}

// Dec 26 (Robert: "clicking Box Day isn't updating the data"): answers only lived in this browser until Export was
// pressed. Now, when this browser is connected to the Mac (Inbox token), every new or changed answer is sent by itself
// ~10 s after the last click, as one small data-fixes file - the 30-minute Mac job applies it.
// Dec 28 (Robert: "I've done the variants before and it hasn't worked"): NOT connected used to mean nothing left the
// browser until Export was pressed, so 56 variant ticks were lost. Now the same file DOWNLOADS by itself (~/Downloads,
// where brb_all step 2 picks up data-fixes*.json). Each answer is delivered once - a re-save of the same answer is not.
const LS_SENT = "brbAutoSent_v1";
let autoTimer: ReturnType<typeof setTimeout> | null = null;
let latest: Record<string, FixRecord> = {};
let flushUntil = 0;
/** Dec 28: a Save button calls this first - the saves of that click are delivered together ~60 ms later, still inside
 *  the click's user gesture (a download fired seconds after a click can be blocked - why "Save 3" looked like nothing). */
export function deliverNow() { flushUntil = Date.now() + 1000; }
function deliver() {
  autoTimer = null;
  let sent: Record<string, string> = {};
  try { sent = JSON.parse(localStorage.getItem(LS_SENT) || "{}"); } catch { /* fresh */ }
  const fresh = Object.values(latest).filter(r => sent[r.id] !== r.at);
  if (!fresh.length) return;
  for (const f of fresh) sent[f.id] = f.at;             // mark first, so a quick second save can't send it twice
  try { localStorage.setItem(LS_SENT, JSON.stringify(sent)); } catch { /* private mode */ }
  const blob = new Blob([JSON.stringify(fresh, null, 2)], { type: "application/json" });
  void saveFile(blob, `data-fixes-auto-${new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "")}.json`).then(r => {
    if (r === "downloaded") toast(`⬇ ${fresh.length} answer${fresh.length === 1 ? "" : "s"} saved to Downloads - the next brb_all applies ${fresh.length === 1 ? "it" : "them"}.`);
  });
}
function queueAutoSend(all: Record<string, FixRecord>) {
  latest = all;
  if (Date.now() < flushUntil) {                         // a Save click: one delivery for the whole click, right away
    if (!autoTimer) autoTimer = setTimeout(deliver, 60);
    return;
  }
  if (autoTimer) clearTimeout(autoTimer);
  autoTimer = setTimeout(deliver, 3000);
}
export function exportFixes(m: Map<string, FixRecord>) {
  const blob = new Blob([JSON.stringify([...m.values()].map(stampEntry), null, 2)], { type: "application/json" });
  void saveFile(blob, `data-fixes-${new Date().toISOString().slice(0, 10)}.json`);
}
