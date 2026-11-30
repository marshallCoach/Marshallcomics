# Marshall Comics — two-week rundown (Nov 16 – Nov 30, 2026)
Data points for a podcast script. Every number below comes from the git history, the pipeline logs Robert ran, or the live data in the repo. Each item is tagged with its source. No invented stats.

---

## Cold open: the headline numbers
- **250 commits in 15 days**, peaking at 39 on Nov 24. *(git log)*
- **About 12,400 lines of code added** to the pipeline scripts and app pages, with roughly 1,600 removed. Generated data files are excluded. *(git numstat)*
- **27 new pipeline scripts and tools** and **8 new app pages or modules**. *(git log, files added)*
- **77 regression tests**: every bug fixed gets a test. *(tests/run_tests.py)*
- **The collection:**
  - 11,912 comics, 1,766 titles, 84 boxes
  - 1,696 key issues, 97 signed books
  - *(site data, Nov 30)*
- **Data completeness:** Writer 99.1%, Artist 98.4%, Cover Artist 97.2%, Year and Volume 100%, cover images 97.3%. *(brb_fill_rates, Nov 29 run)*

## Act 1: Trust the numbers (pricing)
- **The bug:** issues stored as "#21" lost their number in the eBay search, so a whole run shared one price.
  - Earth 2 #21–29: every issue $9.29.
  - Uncanny Inhumans: every issue $8.77.
  - Fantastic Four #38–48: every issue $15.75.
  - *(refresh.log)*
- **The fix:**
  - A full re-pull of **1,397** priced books (1,396 re-fetched, 1 error). *(refresh.log)*
  - Then **153** targeted re-prices of the affected issues, with 0 errors. After that, Earth 2 ranges $3.20–$13.25 per issue. *(reprice.log)*
- **Outlier cleanup:**
  - **61** prices rescored where a price split into two clusters (two kinds of copies). Example: Avengers: The Children's Crusade #4 went from $212 to $14.95.
  - **47** inflated eBay medians blanked back to the sheet value.
  - *(refresh.log)*
- **Keys ranked:**
  - **824** key issues are worth $8 or more.
  - Ranked keys total **$14,771**.
  - The top book is Black Panther: The Man Without Fear #513 (signed, CC10).
  - *(key_issues_ranked run)*
- **Still to verify:**
  - 5 new prices look too high: Avengers #1 at $129.97, X-Men #1 at $124.97, The Outsiders (2024) #2 at $65 on a single sale, and 2 others.
  - These are flagged, not changed. *(reprice.log)*

## Act 2: The covers are the star
- **The audit:** **462** covers were dated more than 2 years away from their book's year. *(brb_cover_audit / brb_cover_era)*
- **A new tool sorted them by evidence instead of guesswork:**
  - **148** old covers on modern books. Example: Batman #13 (2017) was showing the 1942 cover.
  - **142** where the rest of the run agrees with the sheet, so the cover is wrong.
  - **21** that need a physical check, which collapses to just **4 series**: Suicide Squad Vol 2, The Defenders, Savage Avengers, The Outsiders.
  - **59** that came from Fandom links, so the fix is the link itself.
  - **92** parked: not enough evidence either way.
- **Result:** **290** wrong covers queued for clearing and a year-checked refill. *(brb_cover_era report)*
- **Comic Vine guardrail:**
  - Covers with no date had slipped past the year check. Example: Transformers #13–15 took covers from the reprint series "Transformers: Classics".
  - A recheck found **24**, including a magazine, a romance comic and a Spanish reprint. All 24 were cleared. *(brb_cv_covers --recheck)*
- **Refill results:** 20 of 307 year-matched Fandom covers, and 66 of 147 via Comic Vine with 51 wrong-title matches rejected. *(refresh.log)*
- **Design rule:** nothing sits on top of the art any more. Badges, tags and links moved under the covers on Home, Titles, Showcase and Cover Review. *(commit c72236d, 9112e08)*

## Act 3: The app grew up
- **New primary nav:**
  - 12 everyday pages up top: Home, Showcase, Arcs, Pull List, Titles, Data Fix, Unknown → Box, Cover Review, Box Hunt, Comic Roulette, Key Issues, Cover Art.
  - 38 other pages sit under Archive. *(commit eef4980)*
- **Homepage:**
  - Greets "BestInShow".
  - A comic factoid and a collection factoid, both drawn only from the sheet.
  - Price up/down arrows against a frozen baseline of 11,362 prices.
  - A slab in every third showcase slot.
  - eBay sold / for-sale buttons.
  - "Next arc" with release dates and the wiki's solicitation or pull quote.
  - A Most valuable 🔀 Shuffle from your top 120.
  - *(commits)*
- **"New this week" carousel:**
  - Builds itself from the Pull List.
  - Dated from Marvel/DC wiki release dates plus DC and Image solicit feeds.
  - First real reading: **Batgirl #26 on Wed Dec 2**, then 7 books on Dec 9. *(commit d660d37)*
- **Pull List:**
  - Click a title to see its current run.
  - Look-ahead covers for unpurchased next issues.
  - DC covers from dc.com with comixnow as backup.
  - Image covers from imagecomics.com.
  - Sort by title or publisher.
- **Showcase v2:**
  - Themed "reels" with facts per reel.
  - Price trend and eBay links per book.
  - A film strip, a reel picker and a badge shelf.
- **Arcs v2:** a "Next arc" hero, eBay buy links for missing parts, and the "So close" shopping list.
- **Titles v2:**
  - A landing page with a 🎲 Surprise me button.
  - Per-volume completeness bars.
  - Missing issues as buy links.
  - Example fact: "Vol 5 #9–#37 unbroken, 29 issues in a row" (Captain America).
- **Cover Review v2:** stats tiles, a "This batch" fact strip, a daily "checked today" counter and a 🚩 Wrong button.
- **Every page passes the phone test:** 58 of 58 fit 360px and 320px wide. *(responsive audit)*

## Act 4: League of Comic Geeks
- **Built an import file** of only keys and cover-buy books, skipping anything already on LoCG: **1,914 books** (1,609 keys, 363 cover-buys) with 50 skipped. *(tools/locg_import.py)*
- **LoCG couldn't match 360 named books.** Cross-checked against the inventory:
  - **30** are real data problems on our side.
  - 172 are LoCG naming differences.
  - 156 need a manual look-up.
  - 2 were renamed since.
  - *(tools/locg_suspects.py)*
- **Examples of the 30:**
  - Titans #38 (1976) is filed in the same volume as the 2002 issues.
  - Spider-Woman #10 (1978) is filed as Vol 5.
  - The same series is filed under two names: "The Incredible Hulk" and "Incredible Hulk".
- These now sit in a new Data Fix section.

## Act 5: Engineering discipline (adopted after a cover wipe)
- **Safety limits:** every step that writes data stops before saving if it would change more than its limit. Example: cover clears capped at 350.
- **Report first:** new steps print what they would do before they're allowed to write.
- **Run twice:** the second run must change 0 cells. Verified for the cover-era clear.
- **Explicit yes:** every spreadsheet edit is shown cell by cell and needs Robert's "y".

## Closing: what's next
- **Cover refill:** refill the 290 cleared covers overnight, then check one book from each of the 4 disputed series.
- **Fandom links:** fix the 59 wrong links.
- **Remaining page redesigns:** Comic Roulette, Key Issues, Cover Art, Data Fix, Box Hunt, Unknown → Box.
- **Monthly solicit refresh:** keep the "New this week" carousel stocked with DC books.

---
*Verification:*
- *Every number above appears in git, a pipeline log Robert pasted this week, or the generated site data.*
- *Anything not verifiable was left out; nothing here needed a [NEEDS SOURCE] flag.*
