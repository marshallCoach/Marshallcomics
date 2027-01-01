// One source of truth for turning a creator CELL — e.g. "Stan Lee, Jack Kirby
// & Various" or "John Romita, Jr. / Klaus Janson" — into individual, trimmed
// creator names. Multi-creator cells were previously counted as single blobs,
// which (a) inflated "unique creator" counts (every combo = a fake person) and
// (b) scattered a prolific creator's total across every combo string. Split
// here so both the unique counts and the top-creator rankings count real people.
//
// "Various"/"Unknown"/studio markers are not individual people and are dropped;
// use isVarious() to tally those books separately instead of letting them vanish.

import { DATA3 } from "@/data/data3";

const SPLIT = /\s*(?:,|;|\/|&|\+|\band\b|\bwith\b)\s*/i;
const SUFFIX = /^(?:jr|sr|ii|iii|iv)\.?$/i;
const JUNK = /^(?:various(?:\s+artists?|\s+writers?)?|unknown|nan|n\/a|tba|tbd|inc\.?|co\.?|llc|studios?)$/i;

const COMPANY = /\b(?:inc|llc|ltd|corp|productions?|studios?|entertainment)\b\.?/i;

export function isVarious(cell: string | undefined | null): boolean {
  const v = (cell ?? "").trim().toLowerCase();
  return v === "various" || v === "various artists" || v === "various writers";
}

// Dec 31 (Robert: "check all human names"): one person, one spelling. 118 people were spelled 2+ ways
// (Jorge Jiménez x90 / Jorge Jimenez x47, R.B. Silva / R. B. Silva / RB Silva, TOM KING ...). A name's key ignores
// case, accents, spaces, dots and hyphens; every spelling shows as the most-used one (an accented one on a tie).
export const personKey = (n: string) => n.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z]/g, "");
let _canon: Map<string, string> | null = null;
export function canonOf(n: string): string {
  if (!_canon) {
    const counts = new Map<string, Map<string, number>>();
    for (const c of DATA3.comics as unknown as Record<string, string>[])
      for (const f of ["Writer", "Artist", "Cover_Artist", "Signed_By"])
        for (const p of rawParts(c[f])) {
          const k = personKey(p); if (!k) continue;
          const m = counts.get(k) ?? counts.set(k, new Map()).get(k)!; m.set(p, (m.get(p) || 0) + 1);
        }
    _canon = new Map();
    const score = (p: string) => (/\s/.test(p) && !/[a-z]/.test(p) ? 0 : 1);   // never pick "TOM KING" (one-word CAFU is his style)
    for (const [k, m] of counts) {
      const best = [...m.entries()].sort((a, b) => score(b[0]) - score(a[0]) || b[1] - a[1] ||
        (b[0].normalize("NFKD").length - b[0].length) - (a[0].normalize("NFKD").length - a[0].length))[0][0];
      _canon.set(k, best);
    }
  }
  return _canon.get(personKey(n)) ?? n;
}
// a cell's parts with the Fandom-template junk stripped ("<!-- 17-18 -->", "| Inker1_1 =")
function rawParts(cell: string | undefined | null): string[] {
  return String(cell ?? "").replace(/<!--.*?(-->|$)/g, "").split(SPLIT).map(p => p.replace(/[\s\u00a0]+/g, " ").trim())
    .filter(p => p && !p.startsWith("|") && !/=\s*$/.test(p));
}

// Individual creator names in a cell, de-junked. Empty array for blank/nan/Various.
export function splitCreators(cell: string | undefined | null): string[] {
  const raw = (cell ?? "").trim();
  if (!raw || raw.toLowerCase() === "nan") return [];
  const parts = rawParts(raw);
  // A bare suffix ("Jr.", "III") is part of the preceding name, not its own
  // person — re-attach it so "John Romita, Jr." stays one creator.
  const merged: string[] = [];
  for (const p of parts) {
    if (SUFFIX.test(p) && merged.length) merged[merged.length - 1] += `, ${p}`;
    else merged.push(p);
  }
  // Companies are not people ("Top Cow Productions, Inc." is a studio credit), and a
  // name repeated inside one cell is still one credit for that book.
  const seen = new Set<string>();
  return merged.filter(p => {
    if (JUNK.test(p) || COMPANY.test(p)) return false;
    const k = personKey(p);
    if (seen.has(k)) return false;
    seen.add(k); return true;
  }).map(canonOf);
}

// Tally individual creators across a list of rows. Returns name -> book count.
export function tallyCreators<T>(rows: T[], pick: (r: T) => string | undefined | null): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rows) for (const name of splitCreators(pick(r))) out[name] = (out[name] || 0) + 1;
  return out;
}
