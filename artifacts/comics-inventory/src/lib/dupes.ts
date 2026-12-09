// Dec 9: duplicate copies, one rule for the home card and the Every Book filter. A book is Title + Issue + Volume
// + Year (CLAUDE.md); CC cover boxes, status boxes and placeholders are never duplicates (validator rule 3).
import type { Comic } from "@/data/data";

const counted = (c: Comic) => /^\d+$/.test(String(c.Box || "").trim());          // real numbered boxes only
export const dupeKey = (c: Comic) =>
  [String(c.Title || "").trim().toLowerCase(), String(c.Issue || "").replace(/^#/, "").trim(), String(c.Volume || "1").trim(),
   String(c.Year || "").slice(0, 4)].join("|");

export function dupeGroups(all: Comic[]) {
  const m = new Map<string, Comic[]>();
  for (const c of all) if (counted(c)) (m.get(dupeKey(c)) ?? m.set(dupeKey(c), []).get(dupeKey(c))!).push(c);
  const groups = [...m.values()].filter(g => g.length > 1);
  return { groups, books: groups.length, extra: groups.reduce((n, g) => n + g.length - 1, 0),
           rows: new Set(groups.flat()) };
}
