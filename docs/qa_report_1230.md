# Senior QA review: BRB pipeline + matchers (Dec 30)

Scope: the 172 `brb_*.py` scripts, the `tools/` reports, the site's fix-list loop, and the bug families we hit this
month. Evidence: `tests/qa_title_keys.py` (new), `tests/run_tests.py` (224 tests), the git history and today's data.

## Verdict
[Certain] **The safety rails are strong; matching is the weak link.** Writes are well protected: guard limits,
y-gated fix lists, entry-# locks, report-only first, the status file, a 50-row drop limit and 224 regression tests.
Almost every data bug this month got through the same gap: *each script decides for itself what "the same book" means.*

## Findings, ranked by books at risk

| # | Finding | Evidence | Books at risk | Fix |
|---|---|---|---|---|
| 1 | **31 title normalizers, 31 different rule sets** | `qa_title_keys.py`: every one splits or merges at least one test pair. 17 split "Batman & Robin" / "Batman and Robin", 17 keep a leading "The" while the other 14 strip it, 3 split "Spider-Man" / "Spider Man", and 13 merge "The Ω Hulk" with "Hulk" | [Likely] the root of the ghosts (5 Ws, WHY 2): a restore, a dedupe and a scrub each matched books differently | ONE shared `brb_keys.py` (`title_key`, `book_key` = title + issue + VOLUME + year), with a test per rule; move the writers over first |
| 2 | **Fill steps re-fill cells a fix list cleared** | Hulk #11 "House of M" came straight back (Dec 29). Fixed for the arc writer (`cell_fixed`) and years (`reviewed_year_sets`) only | Any cell you blank in a fix list: GCD, Fandom-fill and date fills don't check yet | `cell_fixed()` in every fill writer + one shared test |
| 3 | **Volume-blind keys** | The year lock used title + issue + box (GotG v7 / v8 #8 in box 17, Dec 29) | Every box holding two volumes of a title | Fixed for year locks; `brb_keys.book_key` everywhere else |
| 4 | **Lookups that quietly land on the wrong page** | "The Marvels" read as Marvels (1994); "Deadman" read as the 1985 series; 19 of 621 NO PAGE books were only missing "The" | Wrong-era arcs, years and covers | Fixed in full_sweep / artist variants / verify (with and without "The", year-fit wins). Still open in the older fillers that build their own page names |
| 5 | **Generic words and broad regex** | "Absolute" counted as a name match; "Cover artist: needs verify" read as "Artist"; "Ross" matched Ross Andru; storyline-page checks fooled by character pages ("Accursed") | Small per bug, but each one wrote wrong data | Word-boundary patterns, a stop-word list (Absolute, The, Annual, Variant) and a test for each bug |
| 6 | **Two sources fighting (flip-flops)** | Year fix → step 7 revert (GotG); fix list → step 4c refill (Hulk) | Found by diffing data3 run to run | A standing **run-diff check**: after each deploy, flag any cell changed that a fix list set in the last 7 days |
| 7 | **Big commits that mix code and data** | Jun 15: a 4-line box-count fix shipped with a regeneration from a different workbook - 655 books lost | Historic (now stopped by the 50-row drop limit) | Keep `ROW_DROP_LIMIT`; record the source workbook on every deploy (data3 header already does) |
| 8 | **Image URL forms** | `/revision/latest?cb=` tiles loaded blank on Data Fix (Dec 30) | 144 variant tiles | Fixed: bare file URLs in both builders |
| 9 | **Pushes during a run** | My year-clash push landed 1 minute into the 19:47 run (Dec 30) | Low (RUN_OUTPUTS keep the run's files) | The rule exists; the push command should refuse by itself when state = running |

## Tighter
1. `brb_keys.py`: one title / book key, used by every dedupe, restore, intake, fix list and lookup.
2. `cell_fixed()` called by every writer, not just arcs.
3. A push wrapper that reads `brb_all_status.json` and refuses during a run.

## Faster
- Batch-50 Fandom calls + `.full_sweep_cache.json` already cut the full sweep to minutes; reuse that cache in the
  older fillers instead of each fetching its own pages.
- Steps that found nothing for 14-30 days already skip (ledgers); the same idea fits the arc fetch.

## Clearer results
- Keep the one-line-per-step terminal output.
- Add the run-diff summary (finding 6) to the log: "cells changed this run, by column, and any that undo a fix list".
- Each Data Fix section says why a book is there (most already do).

## What this QA added (Dec 29-30)
- `tests/qa_title_keys.py`: 31 normalizers x 20 pairs (9 same, 8 different, 3 that need volume / year).
- New regression tests: two-volume year locks, fix-list cells, with/without "The", solicits across months.
- Fixes shipped: year locks per volume, fix-list cell lock, "The" fallback, solicits month span, variant image URLs.
