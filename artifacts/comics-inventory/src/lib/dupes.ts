// Dec 9: duplicate copies, one rule for the home card and the Every Book filter. A book is Title + Issue + Volume
// + Year (CLAUDE.md); CC cover boxes, status boxes and placeholders are never duplicates (validator rule 3).
import type { Comic } from "@/data/data";
import { bookKey } from "@/lib/bookKey";

const counted = (c: Comic) => /^\d+$/.test(String(c.Box || "").trim());          // real numbered boxes only
// Dec 30: brb_keys / lib/bookKey - the same key the validator and brb_flag_dups use (spelling, "&", "The", dashes ignored)
export const dupeKey = (c: Comic) => bookKey(c.Title, c.Issue, c.Volume, c.Year);

export function dupeGroups(all: Comic[]) {
  const m = new Map<string, Comic[]>();
  for (const c of all) if (counted(c)) (m.get(dupeKey(c)) ?? m.set(dupeKey(c), []).get(dupeKey(c))!).push(c);
  const groups = [...m.values()].filter(g => g.length > 1);
  return { groups, books: groups.length, extra: groups.reduce((n, g) => n + g.length - 1, 0),
           rows: new Set(groups.flat()) };
}
