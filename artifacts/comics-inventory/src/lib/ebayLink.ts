// eBay search links for comparing a book yourself: title, #issue, year, "comic" + the PUBLISHER
// (Dec 8, Robert: "Transformers #30" alone mixes Marvel 1987 with Skybound/Image 2026), then
// "signed <signer>" when signed and the slab grade when graded.
export interface EbayLike {
  Title: string; Issue: string | number; Year?: string; Publisher?: string;
  Signed?: string; Signed_By?: string; Condition?: string; Seller_Notes?: string;
}

// Dec 9 (Robert): every DC Absolute book says "1st print" - the line goes to 2nd/3rd printings fast and sellers tag
// the first. Skipped when the notes say it IS a later printing / reprint.
const REPRINT = /\b(\d+(st|nd|rd|th)|second|third|fourth|fifth)\s+print|\breprint|\bfacsimile/i;
export function isAbsoluteFirstPrint(c: EbayLike): boolean {
  return /^absolute\s/i.test(String(c.Title || "").trim()) && /\bdc\b/i.test(String(c.Publisher || "")) && !REPRINT.test(String(c.Seller_Notes || ""));
}

export function ebayQuery(c: EbayLike): string {
  const title = String(c.Title || "").replace(/\s*\([^)]*\)\s*/g, " ").replace(/[–—]/g, "-").trim();
  const parts = [title, `#${String(c.Issue ?? "").trim()}`];
  const y = String(c.Year || "").match(/\b(19|20)\d{2}\b/);
  if (y) parts.push(y[0]);
  if (isAbsoluteFirstPrint(c)) parts.push("1st print");
  parts.push("comic");
  const pub = String(c.Publisher || "").replace(/\s*(comics?|publishing|entertainment)\b.*$/i, "").trim();
  if (pub && !/^(other|independent|unknown|various)$/i.test(pub)) parts.push(pub);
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
