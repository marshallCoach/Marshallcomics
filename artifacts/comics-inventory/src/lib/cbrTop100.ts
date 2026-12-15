// CBR's "100 greatest comic storylines" (Dec 15) - the storylines Robert has at least one core issue of.
// Ranks, names and issue specs come from the list Robert supplied; WHAT HE OWNS is never stored here:
// it is computed live from the sheet (Title + Volume + Issue, reprint / facsimile volumes never count),
// so the factoids and the 🏆 arc badges stay true as books are added or fixed.
import type { Comic } from "@/data/data";

type Part = { title: string; vol: string; issues: (number | string)[] };
export type CbrStory = { rank: number; years: [number, number]; name: string; parts: Part[]; note?: string };

const r = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

export const CBR_TOP100: CbrStory[] = [
  { rank: 5, years: [1980, 1980], name: "The Dark Phoenix Saga", parts: [{ title: "Uncanny X-Men", vol: "1", issues: r(129, 137) }] },
  { rank: 6, years: [2005, 2008], name: "All Star Superman", parts: [{ title: "All-Star Superman", vol: "1", issues: r(1, 12) }] },
  { rank: 19, years: [1981, 1981], name: "Days of Future Past", parts: [{ title: "Uncanny X-Men", vol: "1", issues: [141, 142] }] },
  { rank: 20, years: [1966, 1966], name: "The Coming of Galactus", parts: [{ title: "Fantastic Four", vol: "1", issues: [48, 49, 50] }] },
  { rank: 22, years: [2006, 2007], name: "Civil War", parts: [{ title: "Civil War", vol: "1", issues: r(1, 7) }] },
  { rank: 28, years: [2005, 2006], name: "Winter Soldier", parts: [{ title: "Captain America", vol: "5", issues: [...r(1, 9), ...r(11, 14)] }] },
  { rank: 30, years: [2012, 2013], name: "My Life as a Weapon", parts: [{ title: "Hawkeye", vol: "4", issues: r(1, 11) }] },
  { rank: 41, years: [2019, 2019], name: "House of X / Powers of X", parts: [{ title: "House of X", vol: "1", issues: r(1, 6) }, { title: "Powers of X", vol: "1", issues: r(1, 6) }] },
  { rank: 46, years: [2015, 2016], name: "Secret Wars (2015)", parts: [{ title: "Secret Wars", vol: "2", issues: r(1, 9) }] },
  { rank: 47, years: [2006, 2007], name: "Annihilation", note: "prologue + 4 minis + the main series",
    parts: [{ title: "Annihilation: Nova", vol: "1", issues: r(1, 4) }, { title: "Annihilation: Silver Surfer", vol: "1", issues: r(1, 4) },
      { title: "Annihilation: Ronan", vol: "1", issues: r(1, 4) }, { title: "Annihilation: Super-Skrull", vol: "1", issues: r(1, 4) },
      { title: "Annihilation", vol: "1", issues: r(1, 6) }] },
  { rank: 53, years: [2011, 2012], name: "The Court of Owls", parts: [{ title: "Batman", vol: "2", issues: r(1, 11) }] },
  { rank: 59, years: [1984, 1985], name: "Secret Wars (1984)", parts: [{ title: "Marvel Super Heroes Secret Wars", vol: "1", issues: r(1, 12) }] },
  { rank: 61, years: [2000, 2000], name: "Tower of Babel", parts: [{ title: "JLA", vol: "1", issues: r(43, 46) }] },
  { rank: 62, years: [2001, 2001], name: "E is for Extinction", parts: [{ title: "New X-Men", vol: "1", issues: r(114, 116) }] },
  { rank: 63, years: [2021, 2022], name: "Woman of Tomorrow", parts: [{ title: "Supergirl: Woman of Tomorrow", vol: "1", issues: r(1, 8) }] },
  { rank: 70, years: [2002, 2003], name: "Hush", parts: [{ title: "Batman", vol: "1", issues: r(608, 619) }] },
  { rank: 72, years: [2005, 2005], name: "House of M", parts: [{ title: "House of M", vol: "1", issues: r(1, 8) }] },
  { rank: 77, years: [1997, 1997], name: "New World Order", parts: [{ title: "JLA", vol: "1", issues: r(1, 4) }] },
  { rank: 81, years: [2008, 2009], name: "Old Man Logan", note: "the 8-part main arc (Wolverine #66-72 + Giant-Size finale)",
    parts: [{ title: "Wolverine", vol: "3", issues: r(66, 72) }, { title: "Wolverine: Old Man Logan Giant-Size", vol: "1", issues: [1] }] },
  { rank: 85, years: [2004, 2005], name: "Identity Crisis", parts: [{ title: "Identity Crisis", vol: "1", issues: r(1, 7) }] },
  { rank: 86, years: [2015, 2016], name: "Little Worse than a Man", parts: [{ title: "Vision", vol: "2", issues: r(1, 12) }] },
  { rank: 89, years: [2008, 2009], name: "Final Crisis", parts: [{ title: "Final Crisis", vol: "1", issues: r(1, 7) }] },
  { rank: 93, years: [2024, 2025], name: "The Zoo", parts: [{ title: "Absolute Batman", vol: "1", issues: r(1, 6) }] },
  { rank: 100, years: [2006, 2007], name: "The Last Iron Fist Story", parts: [{ title: "Immortal Iron Fist", vol: "1", issues: r(1, 6) }] },
];

const norm = (s: string) => s.toLowerCase().replace(/^the\s+/, "").replace(/[^a-z0-9]/g, "");
const vnorm = (v: unknown) => String(v ?? "").trim() || "1";
// Secret Wars 1984 is filed under both names in the sheet; it is Vol 1 of either.
const TITLE_ALT: Record<string, string> = { [norm("Secret Wars")]: norm("Marvel Super Heroes Secret Wars") };
const isReprint = (c: Comic) => /reprint|facsimile/i.test(`${c.Volume} ${c.Title}`);

function partKey(title: string, vol: string, issue: string | number) { return `${norm(title)}|${vol}|${String(issue).replace(/^#/, "").trim()}`; }
function bookKeys(c: Comic): string[] {
  const t = norm(String(c.Title || "")), v = vnorm(c.Volume), i = String(c.Issue || "").replace(/^#/, "").trim();
  const keys = [`${t}|${v}|${i}`];
  // Secret Wars 1984 sits as "Secret Wars" Vol 1 (1984) - the 2015 series is Vol 2 there
  if (TITLE_ALT[t] && String(c.Year) <= "1985") keys.push(`${TITLE_ALT[t]}|${v}|${i}`);
  if (t === norm("Secret Wars") && String(c.Year) >= "2015") keys.push(`${t}|2|${i}`);
  return keys;
}

const yearFits = (c: Comic, s: CbrStory) => { const y = parseInt(String(c.Year), 10); return !y || (y >= s.years[0] - 1 && y <= s.years[1] + 1); };

const INDEX = new Map<string, CbrStory>();
for (const s of CBR_TOP100) for (const p of s.parts) for (const i of p.issues) INDEX.set(partKey(p.title, p.vol, i), s);

/** The CBR storyline a book is a core issue of, if any (never a reprint / facsimile). */
export function cbrOfBook(c: Comic): CbrStory | null {
  if (isReprint(c)) return null;
  for (const k of bookKeys(c)) { const s = INDEX.get(k); if (s && yearFits(c, s)) return s; }
  return null;
}
/** For an arc row: the CBR storyline most of its books belong to (one is enough). */
export function cbrOfBooks(books: Comic[]): CbrStory | null {
  for (const b of books) { const s = cbrOfBook(b); if (s) return s; }
  return null;
}

export type CbrOwned = { story: CbrStory; owned: string[]; missing: string[]; total: number; complete: boolean; boxes: string[] };
export function cbrOwnership(all: Comic[]): CbrOwned[] {
  const have = new Map<string, Comic>();
  for (const c of all) if (!isReprint(c)) for (const k of bookKeys(c)) { const s = INDEX.get(k); if (s && yearFits(c, s) && !have.has(k)) have.set(k, c); }
  const out: CbrOwned[] = [];
  for (const s of CBR_TOP100) {
    const owned: string[] = [], missing: string[] = [], boxes = new Set<string>();
    for (const p of s.parts) for (const i of p.issues) {
      const c = have.get(partKey(p.title, p.vol, i));
      const label = `${p.title} #${i}`;
      if (c) { owned.push(label); boxes.add(/^\d+$/.test(String(c.Box)) ? `Box ${c.Box}` : String(c.Box).split(" ")[0]); } else missing.push(label);
    }
    if (owned.length) out.push({ story: s, owned, missing, total: owned.length + missing.length, complete: !missing.length, boxes: [...boxes] });
  }
  return out.sort((a, b) => a.story.rank - b.story.rank);
}

/** Factoid sentences, computed from the sheet. */
export function cbrFacts(all: Comic[]): string[] {
  const o = cbrOwnership(all); if (!o.length) return [];
  const done = o.filter(x => x.complete);
  const f = [`🏆 You own ${o.length} of CBR's 100 greatest comic storylines: ${done.length} complete, ${o.length - done.length} partly.`];
  for (const x of o) {
    const s = x.story;
    if (x.complete) f.push(`🏆 CBR #${s.rank}, ${s.name}: you have the whole story (${x.total} issues), in ${x.boxes.slice(0, 3).join(", ")}${x.boxes.length > 3 ? " +" : ""}.`);
    else f.push(`🏆 CBR #${s.rank}, ${s.name}: you have ${x.owned.length} of ${x.total} issues - missing ${x.missing.slice(0, 4).join(", ")}${x.missing.length > 4 ? ` +${x.missing.length - 4} more` : ""}.`);
  }
  return f;
}
