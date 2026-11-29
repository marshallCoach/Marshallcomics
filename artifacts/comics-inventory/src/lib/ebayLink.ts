// eBay search links for comparing a book yourself. eBay matches EVERY word, so
// the query only carries words that real listings use: title, #issue, year,
// "signed <signer>" when signed, and the slab grade when graded. Volume, cover
// artist and publisher are left out on purpose — most listings don't write them,
// so adding them hides good comps.
export interface EbayLike {
  Title: string; Issue: string | number; Year?: string;
  Signed?: string; Signed_By?: string; Condition?: string;
}

export function ebayQuery(c: EbayLike): string {
  const title = String(c.Title || "").replace(/\s*\([^)]*\)\s*/g, " ").replace(/[–—]/g, "-").trim();
  const parts = [title, `#${String(c.Issue ?? "").trim()}`];
  const y = String(c.Year || "").match(/\b(19|20)\d{2}\b/);
  if (y) parts.push(y[0]);
  if (String(c.Signed || "").toUpperCase() === "YES") {
    const who = String(c.Signed_By || "").split(/[,;&/]| and /i)[0].trim();
    parts.push(who && !/verify|unknown|\?/i.test(who) ? `signed ${who}` : "signed");
  }
  const slab = String(c.Condition || "").match(/\b(CGC|CBCS|PGX)\b[^0-9]*(\d{1,2}(?:\.\d)?)?/i);
  if (slab) parts.push(slab[2] ? `${slab[1].toUpperCase()} ${slab[2]}` : slab[1].toUpperCase());
  return parts.filter(Boolean).join(" ").replace(/\s+/g, " ");
}

/** Sold + completed listings (real prices paid). */
export function ebaySoldUrl(c: EbayLike): string {
  return `https://www.ebay.com/sch/i.html?_nkw=${encodeURIComponent(ebayQuery(c))}&LH_Sold=1&LH_Complete=1`;
}
/** Live listings, cheapest first. */
export function ebayLiveUrl(c: EbayLike): string {
  return `https://www.ebay.com/sch/i.html?_nkw=${encodeURIComponent(ebayQuery(c))}&_sop=15`;
}
