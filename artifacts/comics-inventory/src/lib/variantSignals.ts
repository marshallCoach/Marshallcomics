// Dec 6: what the notes say about a copy being a VARIANT (same rules as brb_variant_covers.py):
// a cover letter ("Cover B".."H"), a ratio ("1:25"), or the Cover Artist named with "cover"/"variant".
// "Cover A" is the main cover, so it is never a variant signal.
type C = { Title: string; Issue: string | number; Volume?: string; Year?: string; Cover_Artist?: string;
           Seller_Notes?: string; First_App?: string; Key_Reason?: string; Arc?: string; Box?: string };

const notesOf = (c: C) => [c.Seller_Notes, c.First_App, c.Key_Reason, c.Arc].map(v => String(v || "")).join(" | ");
const surname = (n?: string) => {
  const first = String(n || "").split(/\s*(?:&|,|;|\/| and )\s*/)[0];
  const parts = first.match(/[A-Za-z][A-Za-z'-]+/g) || [];
  return (parts[parts.length - 1] || "").toLowerCase();
};
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export type VariantSignal = { letter?: string; ratio?: string; artist?: string; label: string; key: string };

export function variantSignal(c: C): VariantSignal | null {
  const notes = notesOf(c);
  const lm = /\b(?:cover|variant)\s+([B-H])\b|\b([B-H])\s+cover\b/i.exec(notes);
  const rm = /\b1\s*:\s*(\d{1,4})\b/.exec(notes);
  const sn = surname(c.Cover_Artist);
  const am = sn ? new RegExp(`\\b${esc(sn)}\\b[^|]{0,40}\\b(cover|variant)\\b`, "i").test(notes) : false;
  if (!lm && !rm && !am) return null;
  const letter = lm ? (lm[1] || lm[2]).toUpperCase() : undefined;
  const ratio = rm ? `1:${rm[1]}` : undefined;
  const artist = am ? String(c.Cover_Artist) : undefined;
  const label = [letter && `Cover ${letter}`, ratio && `${ratio} ratio`, artist && `${artist} variant`].filter(Boolean).join(" · ");
  return { letter, ratio, artist, label, key: letter ? `L:${letter}` : ratio ? `R:${ratio}` : `A:${sn}` };
}

/** Title|Issue|signal -> the volumes whose notes carry that same signal. 2+ volumes = the note was copied
 *  across series by issue number (CLAUDE.md: a book is Title + Issue + VOLUME) - only the book in hand settles it. */
export function copiedSignals(all: C[]): Map<string, Set<string>> {
  const m = new Map<string, Set<string>>();
  for (const c of all) {
    const s = variantSignal(c); if (!s) continue;
    const k = `${c.Title}|${String(c.Issue)}|${s.key}`;
    (m.get(k) ?? m.set(k, new Set()).get(k)!).add(`${String(c.Volume || "1")} (${String(c.Year || "?")})`);
  }
  return m;
}
