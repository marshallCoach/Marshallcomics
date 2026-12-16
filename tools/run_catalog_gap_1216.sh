#!/bin/bash
# Dec 16 - adds the 12 Cover Box 2/3 books that weren't in the collection (years from Image / Fandom / Memory Alpha),
# AFTER tonight's runs. Safe to re-run: the intake skips a book already in that box.
cd "$(dirname "$0")/.." || exit 1
echo "waiting for tonight's runs... [$(date +%H:%M)]"
while pgrep -f "tools/[r]un_dec15.sh|tools/[r]un_after_dec15.sh|brb_cv_arcs|brb\.py --commit" >/dev/null; do sleep 60; done
python3 brb_add_intake.py --csv intake_catalog_gap_1216.csv --apply && python3 brb.py --commit "Dec 16: 12 Cover Box books added to the collection" --yes
echo "ALL DONE (catalog) [$(date +%H:%M)]"
