// Dec 9: live selling data for the Whatnot Shows page and the Seller Dashboard. Everything here is computed
// from the inventory as deployed (data3.ts) - no hand-typed books, boxes, dates or projected returns. Prices are
// the site's market price (priceOf: eBay sold comps first, sheet NM as the fallback), never a graded guess.
import type { Comic } from "@/data/data";
import { priceOf } from "@/lib/priceTrend";
import { FAMILIES, familiesOf } from "@/lib/families";

/** On a shelf you can reach: not at CGC / pressing, not an UNKNOWN or DUPLICATE placeholder. */
export const inHand = (c: Comic) => {
  const b = String(c.Box || "").toUpperCase();
  return !!b && !/^AT\b|UNKNOWN|DUPLICATE/.test(b);
};
export const isKey = (c: Comic) => /^yes/i.test(c.Key || "");
// Dec 9: "N/A - Universal grade" in Signed By is a note, not a signer - only Signed = YES or a real name counts.
export const isSigned = (c: Comic) => /^yes/i.test(c.Signed || "") || signersOf(c).length > 0;
export const isSlabbed = (c: Comic) => /\b(cgc|cbcs|pgx|slab)/i.test(`${c.Condition || ""} ${c.Seller_Notes || ""}`);
// Dec 31 (Robert: "Tom King reads as 2 different creators"): one spelling per signer - spaces (incl. non-breaking)
// collapsed and an ALL-CAPS / all-lower name put in Title Case, so "TOM KING" and "Tom King" are one person
// on Signings and the homepage "Signed by".
import { canonOf } from "@/utils/creators";
const tidyName = (s: string) => {
  const t = s.replace(/[\s\u00a0]+/g, " ").trim();
  return /[a-z]/.test(t) && /[A-Z]/.test(t) ? t : t.toLowerCase().replace(/(^|[\s.'-])([a-z])/g, (_, p, ch) => p + ch.toUpperCase());
};
export const signersOf = (c: Comic) =>
  String(c.Signed_By || "").split(/\s*(?:&|,|\+|;|\band\b)\s*/).map(n => canonOf(tidyName(n)))
    .filter(s => s.length > 2 && !/unknown|signature|unverified|^n\/?a\b|grade|label/i.test(s));
export const bookLabel = (c: Comic) => `${c.Title} #${String(c.Issue || "").replace(/^#/, "")}`;
export const priceSource = (c: Comic) =>
  c.eBay_Count && (c.eBay_Median || c.eBay_Avg) ? `eBay sold · ${c.eBay_Count} sale${c.eBay_Count === 1 ? "" : "s"}` : "sheet NM";
/** Why it sells, from the row itself (key reason, signature, first appearance) - one short line. */
export const sellReason = (c: Comic) => {
  const bits = [
    isSigned(c) && signersOf(c).length ? `Signed by ${signersOf(c).join(" & ")}` : "",
    isKey(c) ? String(c.Key_Reason || c.First_App || "Key issue").split(/[.;]/)[0] : "",
  ].filter(Boolean);
  const s = bits.join(" · ");
  return s.length > 140 ? s.slice(0, 139).replace(/\s+\S*$/, "") + "…" : s;
};

const byPrice = (xs: Comic[]) => [...xs].sort((a, b) => priceOf(b) - priceOf(a));
const sellable = (all: Comic[]) => all.filter(c => inHand(c) && priceOf(c) > 0);

export type Show = { id: string; emoji: string; title: string; why: string; anchor: Comic; support: Comic[];
                     books: Comic[]; total: number };

function show(id: string, emoji: string, title: string, why: string, books: Comic[]): Show {
  const s = byPrice(books);
  return { id, emoji, title, why, anchor: s[0], support: s.slice(1, 5), books: s,
           total: s.reduce((n, c) => n + priceOf(c), 0) };
}

/** Themed show concepts: best-of, one per signer with 3+ signed books, one per family with 8+ keys / $15+ books. */
export function buildShows(all: Comic[], max = 12): Show[] {
  const pool = sellable(all);
  const out: Show[] = [];
  const sig = new Map<string, Comic[]>();
  for (const c of pool) if (isSigned(c)) for (const n of signersOf(c)) (sig.get(n) ?? sig.set(n, []).get(n)!).push(c);
  for (const [n, xs] of sig) if (xs.length >= 3) out.push(show(`sig:${n}`, "✍️", `Signed by ${n}`, `${xs.length} books ${n} signed`, xs));
  for (const f of FAMILIES) {
    const xs = pool.filter(c => (isKey(c) || priceOf(c) >= 15) && familiesOf(c.Title, c.Publisher).some(x => x.id === f.id));
    if (xs.length >= 8) out.push(show(`fam:${f.id}`, f.emoji, `${f.name}: keys + top books`, `${xs.length} keys or $15+ books`, xs));
  }
  out.sort((a, b) => b.total - a.total);
  const best = show("best", "🏆", "Best of the collection", "the 20 highest-priced books on your shelves", byPrice(pool).slice(0, 20));
  return pool.length ? [best, ...out].slice(0, max) : [];
}

/** Highest-priced books on the shelf right now. */
export const topSellers = (all: Comic[], n = 30) => byPrice(sellable(all)).slice(0, n);

/** Sheet says CGC-worthy, on the shelf, not already slabbed - most valuable first. */
export const cgcCandidates = (all: Comic[], n = 40) =>
  byPrice(sellable(all).filter(c => /^yes/i.test(c.CGC_Worth || "") && !isSlabbed(c))).slice(0, n);
