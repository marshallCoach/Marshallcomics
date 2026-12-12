#!/bin/bash
# brb_recheck_overnight.sh -- one unattended night that RE-CHECKS covers, eBay prices and arc data (Dec 9).
#
# Covers  : wrong-era audit + triage (report) -> Fandom year-gated refill (blanks only)
# eBay    : re-pull every priced result (~1 h, free tier) -> what the write WOULD change (report)
#           -> per-volume repair + re-price for copies whose year is 2+ off their comps (report)
# Arcs    : arc sources from another volume (report) -> arcs for new books (report) -> arc lengths (report)
# End     : brb_all.py (the normal pipeline + deploy), THEN the cover dead-link check (report, 2 h cap, resumes next
#           night) and a one-page summary: overnight_recheck_summary.txt
#
# Nothing new writes to the xlsx: every new check is REPORT ONLY (engineering rule 2). The only fills are the
# ones your long runs already do (year-gated blank covers, brb_all's guarded steps). Paste the summary to Claude
# in the morning and the confident fixes become y-gated fix lists.
#
# Start (two separate commands, from ~/marshallcomics, after: source ~/.zshrc):
#   nohup caffeinate -i ./brb_recheck_overnight.sh > recheck_overnight.log 2>&1 &
#   echo $!
# Watch:  tail -f recheck_overnight.log      Stop:  kill <pid>
cd "$(dirname "$0")" || exit 1
SUM=overnight_recheck_summary.txt
stamp() { date "+%H:%M"; }
notify() { osascript -e "display notification \"$1\" with title \"BRB overnight recheck\"" >/dev/null 2>&1; echo "== $(stamp) $1"; }
sec() { echo; echo "================ $(stamp) $1 ================"; echo; echo "## $1" >> "$SUM"; }
keep() { tee -a /dev/stderr | grep -E "$1" >> "$SUM"; }        # show everything, keep the headline lines
START=$(date "+%Y-%m-%dT%H:%M")
: > "$SUM"; echo "BRB overnight recheck - started $START" >> "$SUM"
notify "starting (pid $$)"
[ -n "$EBAY_APP_ID" ] || echo "== no EBAY_APP_ID in this terminal - eBay re-pull skipped (run: source ~/.zshrc)"

sec "COVERS 1/2 - wrong-era covers (report)"
python3 -u brb_cover_audit.py 2>&1 | keep "rows|mismatch|wrong|era|found"
python3 -u brb_cover_era.py 2>&1 | keep "^ *[AB]|cover wrong|suspect|ask|total"
sec "COVERS 2/2 - fill missing covers from Fandom (year-gated, blanks only)"
python3 -u brb_cover_yeargate.py 2>&1 | keep "added|filled|written|missing|WROTE"

if [ -n "$EBAY_APP_ID" ]; then
  sec "EBAY 1/3 - re-pull every priced result (writes ebay_pricing_results.json only)"
  python3 -u brb_ebay_pricing.py --reprocess 2>&1 | keep "reprocess|priced|LOW|summary|Summary|errors|done"
  sec "EBAY 2/3 - what the write would change (report)"
  python3 -u brb_ebay_write.py --since "$START" 2>&1 | keep "SOURCE|would|held|drops|rises|REPORT"
  sec "EBAY 3/3 - per-volume repair + re-price (report)"
  python3 -u brb_ebay_volume_repair.py 2>&1 | keep "to repair|copies carrying"
  python3 -u brb_ebay_volume_reprice.py 2>&1 | keep "priced per volume|HELD|copies of another"
fi

sec "ARCS 1/3 - arcs read from another volume's page (report)"
python3 -u tools/arc_source_check.py 2>&1 | keep "arc sources checked"
sec "ARCS 2/3 - arcs for books with none yet (report)"
python3 -u brb_arc_new.py 2>&1 | keep "would|fill|new|targets"
sec "ARCS 3/3 - arc lengths / finales (report)"
python3 -u brb_arc_length_fetch.py 2>&1 | keep "arcs|wrote|lengths|found"

sec "PIPELINE - brb_all (validate, regenerate, deploy)"
python3 brb_all.py 2>&1 | keep "RESULT|DONE|guard|over the limit|exit 3"

# Dec 12: dead-link check moved LAST and capped at 2 h - throttling once stretched it to ~20 h and held the deploy
# behind it. Report only; --resume picks up next night where this one stopped (cover_linkcheck_resume.txt).
sec "LAST - cover dead links (report, 2 h cap, resumes next night)"
python3 -u brb_cover_linkcheck.py --delay 0.5 --max-minutes 120 --resume 2>&1 | keep "DEAD cover|slowing|TIME CAP"

echo "finished $(date '+%Y-%m-%d %H:%M')" >> "$SUM"
notify "finished - paste overnight_recheck_summary.txt to Claude"
