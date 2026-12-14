// Dec 13 (Robert): what counts as a TITLE in every "N titles" number on the site.
//   * an Annual of a title you collect folds into that title ("Batman Annual" when Batman is in the boxes)
//   * one-shots, specials and lone first issues don't count: a title whose only book is a one-shot / special /
//     sampler / FCBD, or whose only issue is #1 / #0 / a non-number - unless it's from this year (it may be a new
//     series you just started)
// Every title still has its own page and still shows in search - only the COUNTS change.
type Book = { Title: string; Issue: string; Year?: string };
const ONE_SHOT = /\b(one[- ]shot|special|sampler|preview|free comic book day|fcbd|halloween comicfest|treasury|ashcan)\b/i;
export const annualBase = (t: string): string => { const m = /^(.*?)\s+Annual\b/i.exec(t || ""); return m ? m[1].trim() : ""; };
// Dec 14 (Robert): event families that are ONE title - the event plus its tie-in minis / one-shots.
// "Absolute Power: Task Force VII", "Absolute Power: Ground Zero", "Absolute Power: Crown Jewels" -> "Absolute Power".
// Add a family here (root title -> pattern) and every count and the Titles page follow.
export const TITLE_GROUPS: [string, RegExp][] = [
  ["Absolute Power", /^Absolute Power\b/i],
];
// Dec 14 (Robert): one title spelled two ways ("Doom Patrol" / "The Doom Patrol", "DCKO" / "DC K.O.",
// "Hawkeye & Mockingbird" / "and") is ONE title - counted once, listed once, one page. The most-used
// spelling wins. Case, punctuation, "&" vs "and" and a leading "The" are ignored.
export const titleNorm = (t: string) => (t || "").toLowerCase().replace(/&/g, " and ").replace(/^\s*the\s+/, "").replace(/[^a-z0-9]/g, "");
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

/** The family a title belongs to ("" when it isn't in one). */
export const groupRoot = (t: string): string => { for (const [root, re] of TITLE_GROUPS) if (re.test((t || "").trim())) return root; return ""; };
/** The title a book's page lives under: its family, else the title an annual belongs to (when that title exists), else itself. */
export function homeTitle(t: string, all: Set<string>): string {
  const tt = (t || "").trim();
  const g = groupRoot(tt); if (g) return g;
  const b = annualBase(tt); if (b && all.has(b)) return b;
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
    const g = groupRoot(t);
    if (g) { if (!roots.has(g)) { roots.add(g); counted.push(g); } if (t !== g) grouped.push(t); continue; }
    const base = annualBase(t);
    if (base && all.has(base)) { annuals.push(t); continue; }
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
  return r.counted.includes(groupRoot(t) || t);
}
