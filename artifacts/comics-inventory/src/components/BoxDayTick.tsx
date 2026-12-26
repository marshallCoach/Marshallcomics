import { useState } from "react";
import { loadFixes, saveFixes, type FixRecord } from "@/lib/fixStore";
import { isConnected } from "@/lib/inbox";

// Dec 24 (Robert): "move to Box Day" on EVERY Data Fix page. Ticking it saves the same answer the main Data Fix list
// saves (kind "solution", value "box-day: ..."), so the book leaves Data Fix and brb_all (brb_box_day.py) lists it in
// BOX_DAY.md. Pages that keep their own copy of the answers pass `fixes` + `setFixes` so their next save keeps it.
type Book = { Title?: string; Issue?: string | number; Box?: string; Year?: string | number; Volume?: string | number; Entry?: string | number };

export const bookId = (c: Book) => `${(c.Title ?? "").trim()}|||${String(c.Issue ?? "").trim()}|||${(c.Box ?? "").trim()}`;

export function boxDayRecord(c: Book, problem: string, why: string, page: string): FixRecord {
  const entry = String(c.Entry ?? "").trim();
  return { id: bookId(c), title: c.Title ?? "", issue: String(c.Issue ?? ""), box: c.Box ?? "", problem: problem || "box-day",
    kind: "solution", value: `box-day: ${why} (${page})`, at: new Date().toISOString(),
    year: String(c.Year ?? "").slice(0, 4), vol: String(c.Volume ?? ""), entry: entry || undefined };
}

export default function BoxDayTick({ comic, problem = "box-day", why, page, fixes, setFixes, onDone }: {
  comic: Book; problem?: string; why?: string; page: string;
  fixes?: Map<string, FixRecord>; setFixes?: (m: Map<string, FixRecord>) => void; onDone?: () => void;
}) {
  const id = bookId(comic);
  const already = (fixes ?? loadFixes()).get(id)?.value?.startsWith("box-day:");
  const [done, setDone] = useState(!!already);
  const tick = () => {
    const rec = boxDayRecord(comic, problem, why || "check it with the book in hand", page);
    const m = new Map(fixes ?? loadFixes()); m.set(id, rec);
    saveFixes(m); setFixes?.(m); setDone(true); onDone?.();
  };
  return (
    <label className="bd-tick" title="Can't settle it online - add it to the Box Day list and take it off Data Fix"
      onClick={e => e.stopPropagation()}
      style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: ".74rem", color: "var(--muted,#6e6e73)", marginTop: 6, cursor: done ? "default" : "pointer" }}>
      <input type="checkbox" checked={done} disabled={done} onChange={e => { if (e.target.checked) tick(); }} />
      {done ? (isConnected() ? "📦 On Box Day · sending to your Mac" : "📦 On Box Day · press Export (or connect Send to Mac) to send it")
        : "📦 Box Day - check it with the book in hand"}
    </label>
  );
}
