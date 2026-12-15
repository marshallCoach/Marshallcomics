#!/bin/bash
# Dec 14 - every queued fix in one go (Robert's terminal cut off long pasted blocks).
# Waits for any running arc / Comic Vine run, then: arcs, tab-scrub intake, Fandom trades, fix lists, intake, one brb.py.
# Safe to re-run: each intake runs once (marker files in .run_dec14/), fix lists and arc fills change 0 cells the second time.
cd "$(dirname "$0")/.." || exit 1
M=.run_dec14; mkdir -p "$M"
step() { echo; echo "=== $1"; }
once() { [ -f "$M/$1" ] && { echo "(already done: $1)"; return 1; }; return 0; }
echo "waiting for the current arc / Comic Vine run to finish..."
until ! pgrep -f "brb_cv_arcs|brb_apply_arcs|brb_arc_gapfill|brb\.py --commit" >/dev/null && sleep 30 && ! pgrep -f "brb_cv_arcs|brb_apply_arcs|brb_arc_gapfill|brb\.py --commit" >/dev/null; do sleep 60; done
echo "done - starting"

step "1/7 Comic Vine arcs (resume + apply) + gapfill + standalone"
# Dec 14: the first Comic Vine run was stopped at 1,490/1,603 (Ctrl+C) - cache kept, so this resumes the last ~110
# series and only then writes cv_arcs.csv. Applied only when the run finishes (a stopped run writes no csv).
if [ -n "$COMIC_VINE_API_KEY" ] && python3 brb_cv_arcs.py; then python3 brb_apply_arcs.py --csv cv_arcs.csv --fill-only --apply; else echo "(Comic Vine arcs not applied - run finished? key set?)"; fi
python3 brb_arc_gapfill.py && python3 brb_apply_arcs.py --csv arc_gapfill.csv --fill-only --apply
python3 brb_apply_arcs.py --csv arc_standalone.csv --fill-only --apply

step "2/7 tab scrub: catalog books + run-gap volume fixes"
if once intake_catalog; then python3 brb_add_intake.py --csv intake_catalog_scrub_1214.csv --apply && touch "$M/intake_catalog"; fi
python3 brb_fix_rows.py volume_fix_rungaps_1214.json --apply

step "3/7 Fandom storylines + trades -> arcs"
python3 brb_arc_fandom_trades.py && python3 brb_apply_arcs.py --csv arc_fandom_trades.csv --fill-only --apply

step "4/7 year + volume mismatch fixes"
python3 brb_fix_rows.py year_fix_mismatch_1214.json --apply
python3 brb_fix_rows.py volume_fix_mismatch_1214.json --apply
python3 brb_fix_rows.py volume_fix_realign_1214.json --apply
python3 brb_fix_rows.py fix_cap_review_1214.json --apply
python3 brb_fix_rows.py fix_batman_review_1214.json --apply
python3 brb_fix_rows.py fix_superman_review_1214.json --apply
python3 brb_fix_rows.py fix_catalog_cleanup_1214.json --apply
python3 brb_fix_rows.py fix_wonder_woman_review_1214.json --apply
python3 brb_fix_rows.py fix_spider_man_review_1214.json --apply
python3 brb_fix_rows.py fix_x_men_review_1214.json --apply
python3 brb_fix_rows.py fix_multivol_1214.json --apply
BRB_FORCE=1 python3 brb_fix_rows.py fix_avengers_review_1214.json --apply
python3 brb_fix_rows.py fix_ultraman_1215.json --apply

step "5/7 your Dec 14 notes (Cap Vol 14, Captain Marvel, Blood Hunt, Cable, Batgirl, Bishop ...) + '| Field =' note cleanup"
python3 brb_fix_rows.py fix_rows_robert_1214.json --apply
BRB_FORCE=1 python3 brb_fix_rows.py notes_fragment_fix_1214.json --apply

step "6/7 books you own that weren't in the sheet"
if once intake_robert; then python3 brb_add_intake.py --csv intake_robert_1214.csv --apply && touch "$M/intake_robert"; fi

step "7/7 arc gapfill over the new rows, then deploy"
python3 brb_arc_gapfill.py && python3 brb_apply_arcs.py --csv arc_gapfill.csv --fill-only --apply
python3 brb.py --commit "Dec 14: arcs, tab scrub, trades, year/volume fixes, notes, intake" --yes
echo; echo "ALL DONE"
