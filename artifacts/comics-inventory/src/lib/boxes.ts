// Dec 9: live per-box facts shared by Org Path (and anything else that needs them). Capacity rules match the
// pipeline's validator (CLAUDE.md BOX_CAPACITY): default 240, exceptions below; over capacity is a warning.
import type { Comic } from "@/data/data";
import { priceOf } from "@/lib/priceTrend";

export const BOX_CAP_DEFAULT = 240;
export const BOX_CAP: Record<string, number> = { "15": 150, "23": 155, "40": 80, "44": 200, "72": 100, "85": 155 };
export const capOf = (box: string) => BOX_CAP[box] ?? BOX_CAP_DEFAULT;

export type BoxStat = { box: string; count: number; cap: number; keys: number; signed: number; value: number;
                        noCondition: number; titles: number; books: Comic[] };

const yes = (v?: string) => /^yes/i.test(v || "");
/** Real boxes only (numbers and CC cover boxes) - status / UNKNOWN placeholders are not boxes. */
export const isRealBox = (b: string) => /^(\d+|CC\d+)$/i.test(b.trim());

export function boxStats(all: Comic[]): BoxStat[] {
  const m = new Map<string, Comic[]>();
  for (const c of all) { const b = String(c.Box || "").trim(); if (isRealBox(b)) (m.get(b) ?? m.set(b, []).get(b)!).push(c); }
  return [...m.entries()].map(([box, books]) => ({
    box, books, count: books.length, cap: capOf(box),
    keys: books.filter(c => yes(c.Key)).length, signed: books.filter(c => yes(c.Signed)).length,
    value: books.reduce((n, c) => n + priceOf(c), 0),
    noCondition: books.filter(c => !String(c.Condition || "").trim()).length,
    titles: new Set(books.map(c => c.Title)).size,
  }));
}
export const boxSort = (a: string, b: string) => {
  const na = /^\d+$/.test(a), nb = /^\d+$/.test(b);
  return na && nb ? +a - +b : na ? -1 : nb ? 1 : a.localeCompare(b, undefined, { numeric: true });
};

/** Dec 9: real boxes in DATA.boxes ("BOX 01", "BOX CC4") - the "BOX UNKNOWN" placeholder is not a box (83, not 84). */
export const realBoxCount = (boxes: { Num: string }[]) => boxes.filter(b => /^(BOX\s+)?(\d+|CC\d+)$/i.test(String(b.Num).trim())).length;
