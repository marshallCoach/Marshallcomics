// Wrapper around the auto-generated data3.ts.
// Checks localStorage for a brb_data_v1 override so the static offline site
// can accept new inventory data without a rebuild.
// NOTE: catalogs always come from static data — the localStorage override only
// covers comics + boxes (the main inventory).

import { DATA3 as _DATA3 } from "./data3";
export type { Comic, BoxSummary, CatalogComic } from "./data3";

export const DATA_LS_KEY = "brb_data_v1";

function loadOverride(): Pick<typeof _DATA3, "comics" | "boxes"> | null {
  try {
    const raw = localStorage.getItem(DATA_LS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as typeof _DATA3;
    if (!Array.isArray(parsed?.comics) || !Array.isArray(parsed?.boxes)) return null;
    return { comics: parsed.comics, boxes: parsed.boxes };
  } catch { return null; }
}

const override = loadOverride();
const ALL_COMICS = override?.comics ?? _DATA3.comics;

// Dec 24 (Robert): a CC (cover box) row that is the SAME book as a copy in a regular box - same title, issue, volume
// and year - is the cover-pull copy of that original. It can't be edited on its own and showed up twice in counts,
// search, pop-ups and lists, so the site counts and shows the ORIGINAL only. A CC row with no twin elsewhere stays
// (it is the only record of that book). The pipeline, the sheet and the duplicate rules are unchanged (CC is never a dup).
const ccKey = (c: { Title: string; Issue: string | number; Volume?: string; Year?: string }) =>
  `${String(c.Title).toLowerCase().trim()}|${String(c.Issue).replace(/^#/, "").trim()}|${String(c.Volume ?? "").trim() || "1"}|${String(c.Year ?? "").slice(0, 4)}`;
// The slab boxes (CC10, CC11) hold separate graded books, not cover-pulls - never hidden.
const isCcBox = (b: unknown) => /^CC\d+$/i.test(String(b ?? "").trim()) && !/^CC1[01]$/i.test(String(b ?? "").trim());
const ORIGINALS = new Set(ALL_COMICS.filter(c => !isCcBox((c as { Box?: string }).Box)).map(ccKey));
export const isHiddenCcCopy = (c: { Title: string; Issue: string | number; Volume?: string; Year?: string; Box?: string }) =>
  isCcBox(c.Box) && ORIGINALS.has(ccKey(c));

export const DATA = {
  comics:      ALL_COMICS.filter(c => !isHiddenCcCopy(c as { Title: string; Issue: string; Box?: string })),
  /** Every row incl. the CC cover-pull copies - only for pages ABOUT the CC boxes (Box View, Wrapped cover-buys). */
  allComics:   ALL_COMICS,
  boxes:       override?.boxes    ?? _DATA3.boxes,
  catalogs:    _DATA3.catalogs,   // always from static build
  generatedAt: _DATA3.generatedAt,
};
