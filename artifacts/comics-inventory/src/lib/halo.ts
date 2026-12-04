// Dec 4: a "halo" marks special books everywhere a book shows up (covers site-wide, search rows).
//   slab   = CGC-graded or in the CC10 slab box  -> gold halo
//   signed = Signed? YES                        -> violet halo
//   both   = gold + violet
type HaloBook = { Signed?: string; Condition?: string; Box?: string };
export type Halo = "slab" | "signed" | "both" | null;
export function haloOf(c: HaloBook | null | undefined): Halo {
  if (!c) return null;
  const slab = /^cc10$/i.test(String(c.Box || "").trim()) || /\bcgc\b|\bcbcs\b/i.test(String(c.Condition || ""));
  const signed = String(c.Signed || "").toUpperCase() === "YES";
  return slab && signed ? "both" : slab ? "slab" : signed ? "signed" : null;
}
export const haloClass = (h: Halo) => (h ? `halo halo-${h}` : "");
export const haloLabel = (h: Halo) => (h === "both" ? "Slabbed + signed" : h === "slab" ? "Slabbed (CGC)" : h === "signed" ? "Signed" : "");
