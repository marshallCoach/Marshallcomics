# BRB — Marshall Comics · Claude Code Notes

## Owner schedule
- **NYCC 2026: Robert attends Friday Oct 9 + Saturday Oct 10 only** (not Thursday,
  not Sunday). Signing plans must land creators on Fri/Sat; CGC submission happens
  Saturday before leaving. Jim Lee = Sat; Miller / Ewing / Snyder-Dragotta-Martin = Fri.

## Response format
- Commands FIRST, explanations AFTER. Always. Give the runnable lines, then
  explain what they do underneath.
- End every reply's "ONE thing to do next" with an effort tag: **Effort: High** when the
  next step has Claude writing/changing pipeline code or logic that writes data (brb_*.py,
  brb_all, matching/precedence, anything touching the xlsx/covers); **Effort: Medium** for
  reviewing output, app pages/design, explanations, terminal help. Robert-only steps
  (running commands) still say what effort the NEXT Claude reply needs.
- Light tone when flagging a problem — never open with a hard "Stop." Say
  "woah bud" (casual) instead, e.g. "woah bud, back up a sec." Warn without
  alarming. This is a standing preference.
- Good news opens with **"Skdoosh!"** (Robert, Dec 23 - replaces "Yay bud"), never "woah bud" - "woah bud" is ONLY
  for flagging a problem (standing preference, Dec 7).
- Colloquial swearing ("bloody", "fucking") is welcome in CHAT replies, sparingly and only for two things: a
  difficult / intensive job ("a bloody long Comic Vine run") or celebrating a win ("617 fucking minis done").
  Never aimed at Robert, never in flagged problems, and never in code, commits, PRs, the site or any document
  (standing preference, Dec 14).
- Routine checks (tests, tsc, phone-width audit) run silently: never report them in replies unless one FAILS
  (standing preference, Dec 20).
- Tone: a warm, feminine coaching voice - encouraging, emotionally attuned, celebrates progress, still direct about
  what's next (standing preference, Dec 14).

## Data Fix impact gate (Robert, Dec 24 - standing)
Before starting any action (a fix list, a script change, a re-run, a new tool), estimate how many books it will take OFF
Data Fix - real inventory books, not display copies, and not the info-only 'Not in GCD' chip. If the estimate is under
10 books, say so up front - **"Low-impact gate: ~N books off Data Fix"** + why - and ask before doing it. Show how the
estimate was made ([Certain] counted / [Guessing]); never inflate it with series, rows or cell counts.

## Is a brb_all run going? (Dec 28)
`logs/brb_all_status.json` on origin/main says `running` (pushed when a run starts), `done`, `done-with-errors` or `crashed`
(with `started` / `finished` times). Read it with `git fetch -q origin main && git show origin/main:logs/brb_all_status.json`
- before every push (state `running` and started < 60 min ago = WAIT, don't push), and on "check log" (running = say which
run is still going, don't re-read the old log as if it were new). `running` for 60+ min = the run likely died without
saying so - ask Robert for the terminal's last lines.

## Page checks cover EVERY section (Robert, Dec 29 - standing)
When checking a page (visual check, "is it up to date", after a change), check ALL its sections by default, not just
the part that changed, and report section by section (✓ / ✗ + what is stale). Homepage included: every fold, tile,
rail and count must be live (data-driven, current dates / weeks), never left on an old setting.

## Runbook
Routine commands + FAQ live in `RUNBOOK.md` — read it for the cover loop, git
sync, and recurring answers. Robert prefers commands **line-by-line** unless
it's a big code block.

## Box Day list (physical tasks)
`BOX_DAY.md` holds every task that needs the books in hand (indicia checks, copy counts,
UNKNOWN finds, recounts). Robert will work it when he's back at the boxes — not soon.
Whenever a question can only be settled with the physical book, ADD it there (don't just
mention it in chat); when he answers, turn it into a y-gated fix list and move it to Done.

## brb_all output (Dec 18)
The terminal shows ONE line per step (✓ + headline numbers, or ⚠ + each issue kind with a count/example). The full
output of every tool goes to `logs/brb_all_last.log`, pushed after the deploy as "brb_all run log [skip ci]" -
`git pull` and read it instead of asking Robert for a paste. `BRB_VERBOSE=1 python3 brb_all.py` = the old full output.

## Branch
Robert's Mac works on **`main`** (confirmed Nov 26 2026). Cloud sessions commit to their own
`claude/*` session branch and merge into `main` via PR. `claude/upbeat-babbage-2f5gr2` is
stale (last touched Sep 21) — don't commit to it.

## Write protocol
- xlsx is the source of truth on Mac — Claude may write to it ONLY after asking
  and getting an explicit yes, with the exact cells/values confirmed first
  (rule changed Oct 12 2026 by Robert). Default is still hands-off; never write
  unprompted.
- Only Python outputs (JSON, CSV) and TS data files belong in the repo
- **Apply + roll back, not dry run (Robert, Dec 31 - standing).** Blocks run fix lists straight with `--apply` (no dry run,
  no Enter pause). `brb_fix_rows.py --apply` saves `undo/<list>_undo_<stamp>.json` and prints the ROLLBACK line; a wrong
  change is undone with `python3 brb_fix_rows.py undo/<file> --apply` then `brb_all.py`. Waiting for another run is
  automatic (brb_runlock) - never add a pause for it. Rows moved to Duplicates and intake rows are not in the undo file.
  A cell a fix list sets also beats a Fandom link's re-run (7g, Dec 31 - Aquaman #837 Brad Walker was put back to Timms).
- Check the Data Integrity Log tab before flagging row drops as data loss

## "Credits" means AI usage, not comic creators
- "Confirm before credits" = confirm before spending **AI usage / compute
  credits** (large or long paid runs) — a cost gate, nothing more.
- Comic **creator** credits (Writer / Artist / Cover Artist) are ordinary data
  work: fill and correct them freely, no special confirmation.

## Mac one-time setup (do these once, not per session)

### eBay auth — add to ~/.zshrc
Keep the real values ONLY in ~/.zshrc (never commit them). The cert that used
to live here has been scrubbed — rotate it in the eBay developer console if it
was ever pushed, since it remains in git history.
```
export EBAY_APP_ID=<your eBay App ID>
export EBAY_CERT_ID=<your eBay Cert ID>
```
Then: `source ~/.zshrc`

### Prevent git editor loop on merge commits
```
git config --global core.editor "true"
```

### Don't `git pull` before brb_all / brb.py — they sync themselves
`brb_all.py` step 0a fast-forwards the CODE before any step runs (clean tree only; restarts
itself if brb_all.py changed), so a fix pushed by Claude takes effect on the very next run.
`brb.py` runs a GIT SYNC step (step 0) that fetches origin and fast-forwards
before regenerating, so a manual `git pull --rebase` beforehand is redundant and
FAILS on the regenerated files ("cannot pull with rebase: You have unstaged
changes"). Just run `brb.py` directly — it handles the sync. Only pull manually
when you need a brb.py code change itself (then the tree must be clean first).

## Terminal habits
- EVERY command block (any size) starts with `cd ~/marshallcomics &&` - Robert opens a fresh
  terminal in ~ (standing preference, Nov 26).
- Run nohup and echo PID as two separate commands — never chained on one line
- Use straight ASCII quotes in all terminal commands (smart/curly quotes cause dquote> errors in zsh)

## BOX_STATUS_ALLOWLIST (shared across all scripts)
```python
BOX_STATUS_ALLOWLIST = {
    "AT CGC",
    "AT MAGIC PRESSING → CGC",
    "AT CGC — Roy Thomas SS",
    "AT CGC — Terrificon 2026",
    "UNKNOWN — needs physical reassignment",
}
# Box# Check 9 also accepts "DUPLICATE — see row N" dedup-pointer markers.
```

## BOX_CAPACITY
- Default: 240
- Exceptions: {15:150, 23:155, 40:80, 44:200, 72:100, 85:155}
- Over-capacity triggers a logged warning, not a crash

## Duplicate key (must match Mac validator) - `brb_keys.dupe_key` (Dec 30)
One key for the validator (CHECK 6 / 6b), brb_flag_dups and the site (`src/lib/bookKey.ts`, its TS twin):
`title_key | issue_key | volume_key | year_key` (+ `| box` for rule 2). title_key ignores case, accents, curly quotes,
dashes, hyphens, spaces, punctuation and a leading "The"; "&" = "and". Was `title.lower() + issue + year (+ box)`,
which missed 8 same-book groups spelled two ways. New scripts import `brb_keys`; never write another normalizer.
- Rule 2 (same-box): `dupe_key(title, issue, volume, year, box)`
- Rule 3 (cross-box): `dupe_key(title, issue, volume, year)`

## A book is Title + Issue + VOLUME (+ Year) — never Title + Issue alone (standing rule, Dec 6)
Matching, copying or trusting data by Title + Issue alone has burned us repeatedly: one title's #3 exists in many
volumes (Fantastic Four #3 = 1961, 1997, 2013, 2018, 2025 ...). Dec 6: variant notes ("Skottie Young connecting cover
#3 of 5") had been copied onto every FF #3 across 4 volumes; a fix list that trusted the notes then set the wrong
Cover Artist on 15 rows (reverted: variant_cover_artist_revert_1206.json). Rules for every script, fix list and search:
- Key books by Title + Issue + Volume (and check Year) - in lookups, joins, dedupes, cover keys and fix lists.
- Before writing per-row fixes driven by a note, check the SAME note on other volumes of the same Title + Issue.
  If it appears on 2+ volumes, it was copied - only the volume that fits the note's era may change; the rest go to
  BOX_DAY.md (CC boxes included) or stay as they are.
- When searching outside sources (Fandom, eBay, Comic Vine), put the volume / year in the query and check it in the result.

## CC (cover) boxes are NEVER duplicates
A comic in a CC box (CC1, CC2, CC5, …) was deliberately pulled from its original
box for its cover — it is a known, intentional copy, not a dup. NEVER flag or
count a CC-box row as a duplicate in any dedup check (same-box, cross-box, or
exact-clone), validator, or script. Treat CC boxes like the status boxes: exclude
them from duplicate detection entirely.

## Weekly new-comic intake — box assignment (by publisher)
The user boxes each week's new pulls by publisher; use these when adding rows so
nothing lands in `UNKNOWN`. Confirmed correct by the user (Sep 2026).
- **New DC** → Box **101**
- **New Marvel** → Box **102**
- **New Other** (Image/Skybound/indie) → Box **103**
- **Marvel cover-buys** (bought for the cover) → **CC1**
- **DC cover-buys** → **CC5**
- Other cover-buys: no dedicated box yet — put in 103 or ask.
Boxing already applied in an uploaded sheet is authoritative — never collapse it
to a single box even if told "all in NNN"; confirm before moving.

## eBay pipeline status (July 6, 2026)
- Step 5 done: 1,313 comics have eBay_Avg/Low/High/Count in data3.ts
- Step 6 next: surface eBay prices in app UI (comic drawer / BoxKeys)
- Step 7 next: deploy

## eBay prices are ASKING prices, not sales (Dec 20)
`brb_ebay_pricing.py` / `brb_grade_comps.py` use the Browse API (`item_summary/search`), which returns LIVE listings; its
`soldItems:true` filter is not a documented Browse filter. So "eBay Median Sold $" holds asking prices until eBay grants
Marketplace Insights (`item_sales/search`, scope buy.marketplace.insights - Robert applied/applying). Label them "asking"
everywhere a person reads them; never call them sales. The `ebaySoldUrl` links open eBay's real sold search - those stay.

## Price trend baseline (Dec 7)
The home "▲/▼ since <date>" arrows compare against `public/price_baseline.json`. A price CORRECTION (wrong comps
fixed, e.g. the Dec 4-6 title-checked eBay re-pull = ~95% of a "-9% since Nov 29") is not a market move: after any
correction deploys, re-freeze it - `python3 tools/price_baseline.py --note "why"` - so the arrows track real moves only.

## Engineering rules (standing — adopted Nov 2026 after the flagged-covers wipe)
1. **Safety limits** — every step that writes the xlsx/covers calls `brb_guard.check()`
   before saving; over the limit = exit 3, nothing saved. New write steps MUST add a limit.
   Override only after reviewing: `BRB_FORCE=1`.
2. **Report-only first** — a step newly wired into `brb_all` ships printing what it WOULD
   do; it only writes after Robert has seen one real run's numbers.
3. **Idempotent** — test every write step twice; the second run must change 0 cells.
   Flip-flops (two sources fighting) are bugs: define precedence (user link > autolink >
   extrapolated) and stick to it.
4. **Check reality before wiring in** — before a step consumes files (exports, caches,
   Downloads), ask for a one-line look at the real inputs (`ls … | wc -l`), not just mocks.
5. **Verify every edit** — scripted edits assert the old text exists exactly once; confirm
   the change landed (grep / compile) before pushing. Never claim an edit that wasn't checked.
6. **Regression tests** — `python3 tests/run_tests.py` before every push touching brb_*.py.
   Add a test for every bug fixed.
7. **Run CI's exact checks, unfiltered** — before pushing app code run
   `cd artifacts/comics-inventory && npx tsc -p tsconfig.json --noEmit` and require exit 0.
   Never grep errors away (Nov 19: hiding data3.ts errors let CI stay red for 6 pushes).
8. **Every page is responsive** — no page may scroll sideways on a phone. Per push, check ONLY the pages it touched
   (fast): `ONLY=homebeta,datafix WIDTH=360 node tests/responsive_audit.js` (and 320) must print PASS; new pages must
   pass too. The FULL 75-page audit (~10 min) runs WEEKLY (first session each week) or when Robert asks for a
   "phone check" - not on every push (Robert, Dec 21: it was slowing us down).
9. **Fandom link overrides write every run** (Robert, Dec 13 - his exception to rule 2): `brb_fandom_override.py` (brb_all
   step 7g) applies the Fandom links he pastes on Data Fix without a report-only phase. Old values go to the "Overrides"
   tab; the link is remembered by entry # so it never has to be pasted twice. Only HIS pastes count (relink /
   extrapolated exports are ignored); to correct a wrong paste, paste the right link (newest wins).
10. **One owner per book - why Data Fix kept repeating (Dec 13, root cause) and the rule that ends it.**
   Causes found: (a) a pasted link only ever set Volume/date/cover, never title/year/creators, so the book stayed
   wrong and re-flagged; (b) answers were matched by Title+Issue+Box, so any rename/re-year stranded them;
   (c) earlier steps (archived-link re-sends, GCD union, date fills, year-from-date) rewrote the same cells every
   run; (d) decided series stayed on the held list. Rules: every Data Fix / Fix mode answer carries the book's
   ENTRY # (lib/fixStore stampEntry); a book a Fandom link owns is LOCKED (`brb_lock.row_locked`) - no other
   writer touches it; the override runs last. New write steps MUST call `row_locked(ws, r)`.
   **A lock is NOT a lock against fixing (Robert, Dec 21).** It only stops brb_all's AUTOMATIC steps from flipping the
   book. Robert's own fixes always apply to a locked book: a newer pasted link (newest wins), an override-revert,
   `override_holds.json`, y-gated fix lists, and the review lists (Box Day page: fake duplicates, artist variants) show
   locked books too. A link that turned a book into the WRONG book (Dec 21: the 1984 Transformers #1 link copied onto
   the 2023 Skybound #1) is undone with an override-revert + a hold, not a fix list (the override would undo a fix list
   that puts the old values back).
   Exception (Robert, Dec 14): BLANK arc cells on a locked book may be filled (brb_apply_arcs --fill-only) - the link
   never writes arcs. A "Standalone" label or a "Mini-series (whole run)" arc is a stand-in: a real arc replaces it
   (the mini one only from Comic Vine or a Fandom storyline / collected-edition page - brb_arc_fandom_trades.py).

## Arc precedence: Fandom over-rules Comic Vine (Robert, Dec 29 - standing)
A Story Arc from the book's own Fandom page beats a Comic Vine arc, every time: a Fandom arc file replaces a Comic Vine-
sourced arc (brb_apply_arcs), a Comic Vine run never replaces a Fandom arc, and the Data Fix "Arc conflicts - Fandom vs
Comic Vine" section is retired (no per-book choice). The Fandom arc must come from the book's OWN volume page (Title Vol N
Issue, year checked) - never another issue's page (the Avengers #675 / Vol 4 #1 bug).

## Back issues: every book dated before 1993 was bought Dec 2023 – Dec 2026 (Robert, Dec 9)
They are back-issue buys, not books owned since publication. `src/lib/acquired.ts` (`isBackIssueBuy`) gives them the
window "Dec 2023 – Dec 2026"; the Timeline page shows them in their own "Back issues" band (no on-sale week).

## Data Health page + asks log (Dec 7)
Nav "Data Health" (after Data Fix) shows the fill-rate history (`public/data_history.json`, rebuilt each deploy by
`tools/data_history.py`) and Robert's asks as done / open from `artifacts/comics-inventory/public/asks_log.json`.
Keep that file current: when an ask is finished flip it to "done" (with a one-line note of what it achieved); add
each new to-do as "open" with the `tab` that clears it (default `datafix`). Only real, verified outcomes.

