// Dec 13 (Robert): what counts as a TITLE in every "N titles" number on the site.
//   * an Annual of a title you collect folds into that title ("Batman Annual" when Batman is in the boxes)
//   * one-shots, specials and lone first issues don't count: a title whose only book is a one-shot / special /
//     sampler / FCBD, or whose only issue is #1 / #0 / a non-number - unless it's from this year (it may be a new
//     series you just started)
// Every title still has its own page and still shows in search - only the COUNTS change.
type Book = { Title: string; Issue: string; Year?: string };
const ONE_SHOT = /\b(one[- ]shot|special|sampler|preview|free comic book day|fcbd|halloween comicfest|treasury|ashcan)\b/i;
export const annualBase = (t: string): string => { const m = /^(.*?)\s+Annual\b/i.exec(t || ""); return m ? m[1].trim() : ""; };

export function titleBreakdown(books: Book[], thisYear = new Date().getFullYear()) {
  const by = new Map<string, Book[]>();
  for (const c of books) { const t = (c.Title || "").trim(); if (t) (by.get(t) || by.set(t, []).get(t)!).push(c); }
  const all = new Set(by.keys());
  const counted: string[] = [], annuals: string[] = [], oneShots: string[] = [];
  for (const [t, list] of by) {
    const base = annualBase(t);
    if (base && all.has(base)) { annuals.push(t); continue; }
    const issues = new Set(list.map(c => String(c.Issue ?? "").trim().replace(/^#/, "")));
    const only = issues.size === 1 ? [...issues][0] : null;
    const recent = list.some(c => parseInt(String(c.Year || ""), 10) >= thisYear);
    if (only !== null && (ONE_SHOT.test(t) || ((only === "1" || only === "0" || !/^\d+$/.test(only)) && !recent))) { oneShots.push(t); continue; }
    counted.push(t);
  }
  return { counted, annuals, oneShots, all: [...all] };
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
  return r.counted.includes(title);
}
