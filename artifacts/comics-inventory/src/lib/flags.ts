// Dec 4: "Needs verify" flags. Notes like "⚠️ NOT IN COLLECTION", "[NEEDS VERIFY]", "Foil Cover
// (verify issue)" or "(verify specific key)" mean the row itself is in doubt. They feed one Data Fix
// section, and those books stay off the homepage (no book with a warning on show).
// Left out on purpose:
//  - "⚠️ CORRECTED: …" notes (already-settled history)
//  - "NEEDS PRESSING" / reader-copy condition notes (things to do with the book, not doubts about its data)
//  - prose fields (Content / Story_Pitch / Platform estimates), where "verify" is a hedge, not a flag
const FIELDS = ["Title", "Issue", "Writer", "Artist", "Cover_Artist", "Signed_By", "Universe", "Category",
  "Key_Reason", "First_App", "Seller_Notes", "Arc", "Sales_Data"] as const;
const DOUBT = /not in collection|needs? verify|\bverify\b|unverified|unconfirmed|check cover|must identify/i;
const SETTLED = /^\s*⚠️?\s*corrected\b/i;

export type VerifyFlag = { field: string; text: string };

export function verifyFlags(c: object): VerifyFlag[] {
  const r = c as Record<string, unknown>;
  const out: VerifyFlag[] = [];
  for (const f of FIELDS) {
    const v = String(r[f] ?? "");
    if (!v || SETTLED.test(v)) continue;
    if (DOUBT.test(v)) out.push({ field: f, text: v });
  }
  return out;
}

// Homepage gate: a book with any doubt flag, an UNKNOWN/DUPLICATE box, or any ⚠ note stays off home.
export const homeSafe = (c: object) => {
  const r = c as Record<string, unknown>;
  // UNKNOWN / DUPLICATE boxes have their own Data Fix sections, so they gate home but aren't listed here.
  // Any ⚠ note at all (pressing / reader-copy / corrected included) also keeps a book off home — Robert's rule.
  if (Object.values(r).some(v => typeof v === "string" && v.includes("⚠"))) return false;
  return !/^(unknown|duplicate)/i.test(String(r.Box ?? "")) && verifyFlags(c).length === 0;
};
