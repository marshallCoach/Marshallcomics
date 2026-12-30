# "Long Box Detectives" - Episode: The Ghosts of June
*A two-voice script, about 6 minutes. ALEX and JORDAN host. Every number is from the collection's own data and git history (Dec 26-30).*

---

**ALEX:** Welcome back to Long Box Detectives, the show where one collector, twelve thousand comics and a stack of
Python scripts try to agree on what's actually in the boxes.

**JORDAN:** And this week they did. Mostly. Alex, I have never been this excited about a spreadsheet.

**ALEX:** Okay, set the scene. Where were we on Saturday?

**JORDAN:** The Data Fix page, the to-do list of every book the data isn't sure about, had 125 books on it on December 26.
By the 29th it was down to 28.

**ALEX:** That's a cliff, not a slope.

**JORDAN:** And that's before tonight. Tonight 63 more books lost their "needs verify" flag in one go. Most of those
flags were just hedges: "verify specific key", "verify on live comps". Notes that sounded careful and settled nothing.

---

**ALEX:** Let's do the cases. Case one: the year that was a month.

**JORDAN:** Comics have two dates. The day they go on sale, and the date printed on the cover, which is usually a
couple of months later. So a book that hits shelves in December says January on the cover.

**ALEX:** Which year do you write down?

**JORDAN:** The collection already had an answer. Among the December-style books, 926 used the cover year and 144
used the on-sale year. So the rule was there, it just wasn't kept. 239 books got moved to the cover year in one fix.

**ALEX:** And then the pipeline undid two of them.

**JORDAN:** Guardians of the Galaxy #8 and #9. Box 17 holds two different volumes of Guardians, both with an issue #8.
The lock that protects your fixes only looked at title, issue and box, so the two volumes shared one lock. One
volume's fix overwrote the other's, and the next run put the stale year back.

**ALEX:** The classic: a book is Title plus Issue plus *Volume*.

**JORDAN:** Every time. The lock now remembers every volume, and there's a test so it can't come back.

---

**ALEX:** Case two: House of M, the event that wouldn't leave.

**JORDAN:** Hulk volume two, issue 11. 2009. Jeph Loeb. Somehow it picked up the crossover tag "House of M",
which was a 2005 event.

**ALEX:** So you cleared it.

**JORDAN:** Cleared it. And in the same run, a step that fills in blank arc cells saw an empty cell and helpfully
filled it straight back in.

**ALEX:** The pipeline was being too helpful.

**JORDAN:** So now there's a rule: any cell you set in a fix list, even to blank, belongs to you. No automatic step
writes it again. Next run, the cell stayed empty.

---

**ALEX:** Now the big one. The mystery nobody had solved: where did all the ghosts come from?

**JORDAN:** Six hundred and two books in a box literally called UNKNOWN. About four hundred spare copies. Boxes
stuffed past capacity. And nobody had ever worked out the who, what, when, where and why.

**ALEX:** So you went to the tape.

**JORDAN:** Git history. Every version of the data since May. And there's a date that jumps out: June 15.

**ALEX:** What happened on June 15?

**JORDAN:** An AI session made a tiny fix: four lines, to stop the cover boxes being counted as regular boxes. Harmless.
But the same commit regenerated the whole dataset from a *different workbook*. 655 books vanished that day.

**ALEX:** Six hundred and fifty-five. Gone in a box-count fix.

**JORDAN:** In November a restore script brought them back. But their old boxes were gone or full, so where do you
put a book with no box?

**ALEX:** UNKNOWN.

**JORDAN:** Three hundred of them are still there today. Half the UNKNOWN box is one bad commit from June.

**ALEX:** And the second clue?

**JORDAN:** The sheet itself confessed. Some tabs have headers like "Pulled Covers Catalog: books temporarily removed
from boxes for sorting" and "A+ Covers Project, June 2026". In June the books were physically moving for a covers
project. In July a validation pass created the UNKNOWN box. Sixty-eight UNKNOWN books are listed on those cover
catalogs and in no cover box. They're probably sitting in a cover box right now.

**ALEX:** So the boxes weren't haunted. The books moved, and the data didn't follow.

**JORDAN:** That's the whole story in one line.

---

**ALEX:** Give me a ghost.

**JORDAN:** Avengers #0, 2015. One copy in box 24, added May 18. A second row in UNKNOWN, added June 29 from another
list, with a different condition grade. One book, two rows. That one's gone now, along with 18 more exact ghosts.
The collection went from 12,056 rows to 12,037, and every one of those 19 removals was a book counted twice.

---

**ALEX:** And the quality check. Twenty years of QA in me wants to know: why did this keep happening?

**JORDAN:** Because every script had its own idea of "the same book". We found 31 different title-matching functions.
All 31 disagree with each other somewhere. Seventeen think "Batman & Robin" and "Batman and Robin" are different
comics. Seventeen keep the "The" in "The Immortal Iron Fist", fourteen drop it.

**ALEX:** So a restore, a dedupe and a cleanup could each look at the same book and see a different one.

**JORDAN:** Which is exactly how you get ghosts. The fix is one shared definition, used everywhere. That's next.

---

**ALEX:** Lightning round. Fun stuff that shipped.

**JORDAN:** The Titles page now opens with the most-relaunched titles. Captain America leads with 13 volumes,
Avengers has 10. Each card has a chip that jumps straight to a volume.

**ALEX:** Creators.

**JORDAN:** Tap a cover artist and you get every cover of theirs in the collection, oldest first. Alex Ross: 164 books,
1996 to 2027.

**ALEX:** And story arcs?

**JORDAN:** 57 arc names lined up. "Search for She Hulk" on two issues, "The Search for She-Hulk" on the third. The
collector's own cover photo settled it: with "The", and with the hyphen.

**ALEX:** Coming up?

**JORDAN:** The homepage now shows the next three Wednesday drops instead of two, and DC's January books finally
show up.

---

**ALEX:** So, the take-home?

**JORDAN:** Trust comes back one solved mystery at a time. This week the UNKNOWN box got a history, the ghosts got
names, and the pipeline learned to leave your fixes alone.

**ALEX:** And the boxes?

**JORDAN:** Still there. Still waiting for Box Day. But now we know which cover box to open first.

**ALEX:** That's the show. Bag it, board it, verify it.

**JORDAN:** See you next week.

---
*Sources: `docs/five_ws_unknown_ghosts_1230.md`, `docs/qa_report_1230.md`, `docs/inventory_timeline_1212.md`,
asks log and the run diffs of Dec 29-30. No figures added beyond those.*
