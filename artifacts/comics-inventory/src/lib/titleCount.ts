// Dec 13 (Robert): what counts as a TITLE in every "N titles" number on the site.
//   * an Annual of a title you collect folds into that title ("Batman Annual" when Batman is in the boxes)
//   * one-shots, specials and lone first issues don't count: a title whose only book is a one-shot / special /
//     sampler / FCBD, or whose only issue is #1 / #0 / a non-number - unless it's from this year (it may be a new
//     series you just started)
// Every title still has its own page and still shows in search - only the COUNTS change.
type Book = { Title: string; Issue: string; Year?: string };
const ONE_SHOT = /\b(one[- ]shot|special|sampler|preview|free comic book day|fcbd|halloween comicfest|treasury|ashcan)\b/i;
// Dec 14: "Absolute Wonder Woman 2026 Annual" / "Nightwing Annual 2025" - a year next to "Annual" isn't part of the title
export const annualBase = (t: string): string => { const m = /^(.*?)\s+(?:\d{4}\s+)?Annual\b/i.exec(t || ""); return m ? m[1].trim() : ""; };
// Dec 14 (Robert): a title's Special, ": Rebirth", Alpha and Omega issues live with it, like an annual
// ("Batman and the Outsiders Special", "Batwoman: Rebirth") - only when that title is in the boxes.
const SATELLITE = /^(.*?)[\s:\-–—]+(Special|Rebirth|Alpha|Omega)(?:\s+\d+)?$/i;
export const satelliteOf = (t: string): { base: string; kind: string } | null => {
  const m = SATELLITE.exec((t || "").trim()); return m && m[1].trim() ? { base: m[1].trim(), kind: m[2][0].toUpperCase() + m[2].slice(1).toLowerCase() } : null;
};
// Dec 14 (Robert): event families that are ONE title - the event plus its tie-in minis / one-shots.
// "Absolute Power: Task Force VII", "Absolute Power: Ground Zero", "Absolute Power: Crown Jewels" -> "Absolute Power".
// Add a family here (root title -> pattern) and every count and the Titles page follow.
export const TITLE_GROUPS: [string, RegExp][] = [
  ["Absolute Power", /^Absolute Power\b/i],
  // Dec 14 (Robert): the three 2018 Wakanda Forever one-shots are one story
  ["Wakanda Forever", /^(Amazing Spider-Man|Avengers|X-Men): Wakanda Forever$/i],
  // Dec 14: Black Panther: The Man Without Fear (#513-523) was renamed The Most Dangerous Man Alive! (#523.1-529) - one run
  ["Black Panther: The Man Without Fear", /^Black Panther: The (Man Without Fear|Most Dangerous Man Alive!?)$/i],
  // Dec 14 (Robert): the "Captain America and ..." team-up runs (and Bucky #620-628, and Iron Man, and Black Widow,
  // and the Falcon, & Volstagg, /Iron Man, /Black Panther ...) live on the Captain America page and count as it
  ["Captain America", /^Captain America\s*(and|&|\/)\s*\S/i],
  // Dec 14 (Robert): Marvel's "The End" one-shots / minis (Captain America: The End, Captain Marvel: The End,
  // Miles Morales: The End, X-Men: The End ...) are one title page and count once
  ["The End", /^[^:]+: The End\b/i],
  // Dec 14 (Robert): the 2013-14 Ultimate "Cataclysm" event - #0.1, The Ultimates' Last Stand and its Ultimate tie-ins - one title
  ["Cataclysm", /^Cataclysm(:|$)/i],
  // Dec 14 (Robert): Cloak and Dagger (1983 mini, 1985 series) + the 2025 "Cloak or Dagger" - one title
  // Dec 14 (Robert): every Cable book on one page - Vol 1-5, Cable: Love and Chrome (the "and" team-ups follow the hero rule)
  ["Cable", /^Cable:\s*\S/i],
  // Dec 14 (Robert, Superman review): the All-Star Superman Special Edition reprint lives with All-Star Superman
  ["All-Star Superman", /^All-Star Superman( Special Edition)?$/i],
  ["Cloak and Dagger", /^(Cloak (and|&|or) Dagger|Mutant Misadventures of Cloak and Dagger)\b/i],
];
// Dec 14 (Robert): one title spelled two ways ("Doom Patrol" / "The Doom Patrol", "DCKO" / "DC K.O.",
// "Hawkeye & Mockingbird" / "and") is ONE title - counted once, listed once, one page. The most-used
// spelling wins. Case, punctuation, "&" vs "and" and a leading "The" are ignored.
// Dec 14: "/" counts like "&" / "and" too ("Black Widow / Hawkeye" = "Black Widow & Hawkeye")
// Dec 14 (Robert): one book listed two ways round ("Black Panther/Captain America: Flags of Our Fathers" #2 vs
// "Captain America/Black Panther: ..." #1, #3, #4) - the alias joins it to the other spelling
const TITLE_ALIAS: Record<string, string> = {
  blackpantherandcaptainamericaflagsofourfathers: "captainamericaandblackpantherflagsofourfathers",
  supermanspecialendlesswinter: "supermanendlesswinterspecial",
  dc5ofakindwonderwomanandgrace: "outsidersfiveofakindwonderwomanandgrace",
  milesmoralestheultimatespiderman: "milesmoralesultimatespiderman",   // Dec 14: the 2014 Bendis series, entered with and without "The"   // Dec 14: the 2007 Outsiders: Five of a Kind one-shot, two spellings   // Dec 14: the 2020 Endless Winter one-shot, entered both ways
};
const titleNorm0 = (t: string) => (t || "").toLowerCase().replace(/\s*[&/]\s*/g, " and ").replace(/^\s*the\s+/, "").replace(/[^a-z0-9]/g, "");
export const titleNorm = (t: string) => { const k = titleNorm0(t); return TITLE_ALIAS[k] ?? k; };
const canonCache = new WeakMap<object, Map<string, string>>();
/** raw title -> the spelling every page uses for it */
export function canonMap(books: Book[]): Map<string, string> {
  let m = canonCache.get(books); if (m) return m;
  const n = new Map<string, Map<string, number>>();
  for (const c of books) { const t = (c.Title || "").trim(); if (!t) continue; const k = titleNorm(t); const e = n.get(k) || n.set(k, new Map()).get(k)!; e.set(t, (e.get(t) || 0) + 1); }
  m = new Map();
  for (const e of n.values()) { const best = [...e.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0]; for (const t of e.keys()) m.set(t, best); }
  canonCache.set(books, m);
  return m;
}

/** Titles whose books are all one issue (a Special / Rebirth / Alpha / Omega one-shot folds into its title; a mini doesn't). */
export function singleIssueTitles(books: Book[]): Set<string> {
  const canon = canonMap(books), m = new Map<string, Set<string>>();
  for (const c of books) { const t = canon.get((c.Title || "").trim()) || (c.Title || "").trim(); (m.get(t) || m.set(t, new Set()).get(t)!).add(String(c.Issue ?? "").trim().replace(/^#/, "")); }
  return new Set([...m].filter(([, v]) => v.size === 1).map(([t]) => t));
}

/** Families that are ONE run under two names (one numbering) - shown as a single section, not root + tie-in. */
export const SAME_RUN = new Set(["Black Panther: The Man Without Fear"]);

/** The family a title belongs to ("" when it isn't in one). */
export const groupRoot = (t: string): string => { for (const [root, re] of TITLE_GROUPS) if (re.test((t || "").trim())) return root; return ""; };
// Dec 14 (Robert): a "<Hero> and <partner>" team-up book (Ant-Man and the Wasp, Black Panther and the Crew,
// Hawkeye and Mockingbird, Wolverine and the X-Men, Cable and X-Force ...) lives on its hero's page and counts as it,
// like the Captain America ones. NOT merged: two-headed "/" crossovers (Batman/Superman, Spider-Man/Deadpool,
// Star Trek/Green Lantern), event titles with a ":" subtitle (Avengers & X-Men: AXIS), and the team-ups that are
// their own long-running titles or an equal pairing (below).
export const TEAMUP_OWN = /^(Batman and Robin|Batman and the Outsiders|Doom Patrol and Suicide Squad|Thundercats and Silver ?Hawks|Vision and the Scarlet Witch|(Avengers|X-Men) and Moon Girl|Ms\. Marvel and Moon Knight|Doctor Doom (and|&) Rocket Raccoon)\b/i;
export function teamUpRoot(t: string, all: Set<string>): string {
  const tt = (t || "").trim();
  if (tt.includes(":") || TEAMUP_OWN.test(tt)) return "";
  const m = /^(.+?)\s+(?:and|&)\s+\S/i.exec(tt);
  if (!m) return "";
  const root = m[1].trim();
  if (all.has(root)) return root;
  for (const a of all) if (a.toLowerCase() === root.toLowerCase()) return a;
  return "";
}
/** The title a book's page lives under: its family, else the title an annual belongs to (when that title exists), else itself. */
export function homeTitle(t: string, all: Set<string>, singles?: Set<string>): string {
  const tt = (t || "").trim();
  const g = groupRoot(tt) || teamUpRoot(tt, all); if (g) return g;
  const b = annualBase(tt); if (b && all.has(b)) return b;
  const sat = satelliteOf(tt); if (sat && all.has(sat.base) && (!singles || singles.has(tt))) return sat.base;   // one-shots only - a mini (Silver Surfer: Rebirth #1-5) stays its own title
  return tt;
}

export function titleBreakdown(books: Book[], thisYear = new Date().getFullYear()) {
  const by = new Map<string, Book[]>();
  const canon = canonMap(books);
  for (const c of books) { const raw = (c.Title || "").trim(); const t = canon.get(raw) || raw; if (t) (by.get(t) || by.set(t, []).get(t)!).push(c); }
  const all = new Set(by.keys());
  const counted: string[] = [], annuals: string[] = [], oneShots: string[] = [], grouped: string[] = [];
  const roots = new Set<string>();
  for (const [t, list] of by) {
    // a family counts once, as its root, whatever its members look like (Dec 14)
    const g = groupRoot(t) || teamUpRoot(t, all);
    if (g) { if (!roots.has(g)) { roots.add(g); counted.push(g); } if (t !== g) grouped.push(t); continue; }
    const base = annualBase(t);
    if (base && all.has(base)) { annuals.push(t); continue; }
    const sat = satelliteOf(t);
    if (sat && all.has(sat.base) && new Set(list.map(c => String(c.Issue ?? "").trim().replace(/^#/, ""))).size === 1) { grouped.push(t); continue; }     // Dec 14: Special / Rebirth / Alpha / Omega live with their title
    const issues = new Set(list.map(c => String(c.Issue ?? "").trim().replace(/^#/, "")));
    const only = issues.size === 1 ? [...issues][0] : null;
    const recent = list.some(c => parseInt(String(c.Year || ""), 10) >= thisYear);
    if (only !== null && (ONE_SHOT.test(t) || ((only === "1" || only === "0" || !/^\d+$/.test(only)) && !recent))) { oneShots.push(t); continue; }
    counted.push(t);
  }
  return { counted, annuals, oneShots, grouped, all: [...all] };
}
const cache = new WeakMap<object, ReturnType<typeof titleBreakdown>>();
/** How many TITLES (the site-wide rule above). */
export function countTitles(books: Book[]): number {
  let r = cache.get(books);
  if (!r) { r = titleBreakdown(books); cache.set(books, r); }
  return r.counted.length;
}
/** Is this title a counted title (not an annual of a collected title, not a one-shot / special)? */
export function isCountedTitle(books: Book[], title: string): boolean {
  let r = cache.get(books);
  if (!r) { r = titleBreakdown(books); cache.set(books, r); }
  const t = canonMap(books).get((title || "").trim()) || title;
  const all = new Set(canonMap(books).values());
  return r.counted.includes(groupRoot(t) || teamUpRoot(t, all) || t);
}
