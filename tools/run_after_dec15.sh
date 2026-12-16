#!/bin/bash
# Dec 16 - waits for tools/run_dec15.sh (incl. the overnight Comic Vine pass) to finish, then fixes this week's
# intake volumes (Fandom-led), and deploys. Safe to re-run: applied fixes print SKIP.
cd "$(dirname "$0")/.." || exit 1
echo "waiting for run_dec15.sh to finish... [$(date +%H:%M)]"
while pgrep -f "tools/[r]un_dec15.sh" >/dev/null || pgrep -f "brb_cv_arcs|brb_apply_arcs|brb\.py --commit" >/dev/null; do sleep 60; done
echo "=== intake volumes (Fandom) [$(date +%H:%M)]"
python3 brb_fix_rows.py fix_intake_volumes_1216.json --apply || echo "!! intake volumes did not apply"
echo "=== Ultimates / Ultimate Avengers review [$(date +%H:%M)]"
BRB_FORCE=1 python3 brb_fix_rows.py fix_ultimates_review_1216.json --apply || echo "!! Ultimates review did not apply"
python3 brb.py --commit "Dec 16: intake volumes from Fandom, Ultimates review" --yes
echo "ALL DONE (after) [$(date +%H:%M)]"
