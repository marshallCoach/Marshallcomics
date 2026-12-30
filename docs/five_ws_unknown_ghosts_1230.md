# Ghosts, duplicates and UNKNOWN books: the 5 Ws (Dec 30)

Sources: git history of `src/data/data3.ts` (510 commits, sampled), `docs/inventory_timeline_1212.md` (every data commit
to Dec 11), `reclaim_restore_rows.json`, and today's data. Confidence tags: [Certain] = counted, [Likely] = strong
inference, [Guessing] = gap filled.

## WHAT
- [Certain] 602 books sit in "UNKNOWN - needs physical reassignment" (not in a numbered box).
- [Certain] 406 rows are spare copies (same Title + Issue + Volume + Year in a numbered box more than once).
- [Certain] 36 UNKNOWN rows are the same Title + Issue + Volume as a book already in a numbered box ("ghosts").
  Example: Avengers #0 (2015, Vol 6): box 24 #3218 (added May 18) and UNKNOWN #12967 (added Jun 29).

## WHEN - the events that made them [Certain, from git]
| Date | Rows | UNKNOWN | What happened |
|---|---|---|---|
| May 20-28 | 0 -> 12,612 | 0 | ALL_BOXES import. 547 same-key doubles inside numbered boxes by May 27; box 59 briefly held 620 books |
| Jun 1 | -2,188 | 0 | mass removal of the import's doubles |
| Jun 11-15 | +438 | 0 | boxes 2, 24, 25, 32, 34, 36-38, 40, 41 vanished, then came back (box 15 briefly held 1,025) |
| **Jun 15** | | | **commit 6d2d85fb "Fix box count: exclude CC boxes (>= 82) from DATA.boxes" silently dropped 655 books** - 655 of the 775 the Nov 19 restore had to put back |
| Jul 2 | +446 | 0 -> 248 | the UNKNOWN box is born (Jun 29 reingest "2906_1500"; books with an invalid box moved there) |
| Jul 26 | +2 | 206 -> 358 | boxes 36, 37, 49, 79 emptied into UNKNOWN |
| Aug 13-30 | | 358 -> 93 | most UNKNOWN books re-homed |
| Nov 19 | +744 | 92 -> 521 | reclaim restore: 775 books earlier regenerations had dropped were put back; old box gone or full = UNKNOWN |
| Dec 12 | 0 | | 2,668 Year + 160 Volume + 144 Title corrections in one run: same-key copies 143 -> 336 |
| Dec 14-15 | +141 | 496 -> 592 | "scrub every tab": catalog-tab books added to the inventory in UNKNOWN |

## WHERE - today's 602 UNKNOWN by origin [Certain]
| Origin | Books | Ghosts (same vol in a box) | Same title + issue, other volume |
|---|---|---|---|
| C - Nov 19 restore of books dropped by regenerations (655 of them on Jun 15) | 300 | 5 | 4 |
| A - May import, box lost later | 113 | 9 | 11 |
| B - Jun 29 reingest | 73 | 5 | 4 |
| D - Dec 14 tab scrub / intake | 98 | 16 | 7 |
| E - no / garbled Date Added | 8 | 1 | 0 |
| F - other | 10 | 0 | 0 |
C rows kept their old May "Date Added", which is why they look like May books.

## WHO
- [Certain] Pipeline steps, not hand edits: the import, the Jun 29 reingest, the box moves, the Nov 19 reclaim restore
  (brb_reclaim_restore.py) and the Dec 14 tab scrub each wrote rows in one go.

## WHY
1. [Likely] **Boxes were transcribed more than once.** Boxes vanished and came back (Jun 11-15, Jul 26). When a box
   came back, new rows were added and the old rows went to UNKNOWN instead of being matched. That made ghosts A + B; the restore's any-volume check missed C's 5.
2. [Certain] **Every writer used its own idea of "the same book".** The restore matched on title + issue in ANY volume,
   the dedupe on title + issue + year (+ box), and the tab scrub on its own key. A book whose year or volume was
   wrong at that moment slipped past one check and was added again. The Dec 12 year/volume corrections then made
   hidden copies collide (143 -> 336 same-key copies in one run).
3. [Certain] **Regenerations silently dropped rows - the single biggest cause of UNKNOWN.** 655 books were lost in one
   commit on Jun 15 ("Fix box count: exclude CC boxes (>= 82)") - [Likely] a display fix that filtered rows out of the
   data, not just out of the box count. 120 more went in later runs (Jun 1, Jun 11, Jun 25, Jul 21, Aug 20, Sep 7, Oct 17).
   The Nov 19 restore put all 775 back from their last-known rows, but their old box was gone or full, so they
   landed in UNKNOWN - 300 are still there today, half of the UNKNOWN box.
4. [Certain] **Some rows have no or garbled Date Added** (4 hold a title, e.g. "Wolverine"): a column shift in an
   earlier import.

## WHAT NOW
- `fix_unknown_ghosts_1230.json`: 18 ghosts from origins A + B + C -> Duplicates tab (Robert, Dec 30). The D / E
  ghosts (17) are held on Box Day.
- Guard since Jun: row-count assertions (Jun 30) + brb_guard limits + the Data Integrity Log stop a run from
  dropping rows silently again.
- `fix_avengers0_1230.json`: Avengers #0 #12967 -> Duplicates.
- Guardrails already in place since: one owner per book (entry # locks, Dec 13), the Title + Issue + VOLUME rule
  (Dec 6), year locks that hold every volume (Dec 29), fix-list cells nobody re-fills (Dec 30), row-count guards.
- Still open: one shared "same book" key for every writer (deep QA), and a Date Added repair for the 8 rows with no / garbled Date Added.
