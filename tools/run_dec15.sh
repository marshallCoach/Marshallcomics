#!/bin/bash
# Dec 15 - the fix lists that missed the Dec 14 run + Fandom links + cover pass, then the overnight
# Comic Vine --full arc pass (the ~900 "not asked" books). Safe to re-run: applied lists skip, arc fills are fill-only.
cd "$(dirname "$0")/.." || exit 1
step() { echo; echo "=== $1  [$(date +%H:%M)]"; }
echo "waiting for any running arc / Comic Vine / brb.py run to finish..."
until ! pgrep -f "brb_cv_arcs|brb_apply_arcs|brb_arc_gapfill|brb\.py --commit" >/dev/null; do sleep 60; done

step "1/5 fix lists (intake boxes, Superman, catalog, Wonder Woman, Spider-Man, X-Men, multi-volume, Avengers, Ultraman)"
for f in fix_intake_boxes_1216 fix_superman_review_1214 fix_catalog_cleanup_1214 fix_wonder_woman_review_1214 fix_spider_man_review_1214 \
         fix_x_men_review_1214 fix_multivol_1214 fix_ultraman_1215; do
  python3 brb_fix_rows.py "$f.json" --apply || echo "!! $f did not apply - carrying on"
done
BRB_FORCE=1 python3 brb_fix_rows.py fix_avengers_review_1214.json --apply || echo "!! avengers did not apply - carrying on"

python3 brb_year_from_pubdate.py --apply || echo "!! year-from-date stopped - see above"

step "2/5 your pasted Fandom links (override, runs last on the sheet)"
python3 brb_fandom_override.py --apply || echo "!! override stopped (guard?) - see above"

step "3/5 deploy + wrong-series cover pass"
python3 brb.py --commit "Dec 15: volume reviews, Fandom links, Ultraman" --yes
if python3 tools/cover_volume_fix.py --apply; then
  git add covers.json artifacts/comics-inventory/public/covers.json cover_volume_fix_cache.json cover_volume_fix_report.csv
  git commit -q -m "Covers: wrong Comic Vine series fixed" && git push -q || echo "!! cover push failed"
fi
python3 brb_fandom_override.py --all > override_all_report.txt 2>&1; echo "override --all report -> override_all_report.txt"

step "4/5 OVERNIGHT: Comic Vine --full (every 'not asked' book, ~4-5 h, rate-limited)"
if [ -n "$COMIC_VINE_API_KEY" ] && python3 brb_cv_arcs.py --full; then
  python3 brb_apply_arcs.py --csv cv_arcs.csv --fill-only --apply
else echo "!! Comic Vine full run did not finish (key set? stopped?) - nothing applied"; fi

step "5/5 deploy the arcs"
python3 brb.py --commit "Comic Vine full arc pass" --yes
echo; echo "ALL DONE  [$(date +%H:%M)]"
