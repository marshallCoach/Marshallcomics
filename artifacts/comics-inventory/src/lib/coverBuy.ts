// Cover-buys (Dec 16, Robert): a weekly cover-buy is ONE copy stored with the new comics (Box 101 / 102, so titles and
// arcs see it) and COUNTED as a CC cover-buy through the "Cover-buy: CC1" note - never two rows, never counted twice.
import type { Comic } from "@/data/data";

const NOTE = /\bcover-buy:\s*(CC\d+)/i;
/** The CC box a book counts toward: its own box when it lives in one, else the cover-buy note's box. */
export function ccBoxOf(c: Comic): string {
  const b = String(c.Box || "").trim();
  if (/^CC\d+/i.test(b)) return b.toUpperCase();
  const m = NOTE.exec(String((c as unknown as Record<string, unknown>).Seller_Notes || ""));
  return m ? m[1].toUpperCase() : "";
}
export const isCoverBuy = (c: Comic) => !!ccBoxOf(c);
