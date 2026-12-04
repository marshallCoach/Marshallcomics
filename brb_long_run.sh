#!/bin/bash
# brb_long_run.sh [HOURS] -- unattended Data Fix fills while you're away (default 6 hours).
#
# Each hour (Comic Vine allows ~200 lookups an hour, so the hour is the unit):
#   - Comic Vine on-sale dates      -> Data Fix "Missing publication date"
#   - Comic Vine creator credits    -> Data Fix "Has a cover, but missing data"
#   - Comic Vine covers (non-Marvel/DC) when the cover proxy is up on :5001 -> "Missing cover"
# Once, in the first hour's wait:
#   - Fandom year-gated cover refill (free, no quota)                         -> "Missing cover"
# At the end: brb_all.py (validate -> regenerate -> deploy), so the site shows the gains.
#
# Every step only fills BLANKS, is year-gated, and is capped by brb_guard. Misses are remembered
# (ledger_*.json) so each hour spends the quota on books not tried yet.
#
# Start (two separate commands):
#   nohup caffeinate -i ./brb_long_run.sh 6 > long_run.log 2>&1 &
#   echo $!
# Watch:  tail -f long_run.log        Stop:  kill <pid>   (anything already saved stays saved)
cd "$(dirname "$0")" || exit 1
HOURS=${1:-6}
END=$(( $(date +%s) + HOURS * 3600 ))
stamp() { date "+%H:%M"; }
notify() { osascript -e "display notification \"$1\" with title \"BRB long run\"" >/dev/null 2>&1; echo "== $(stamp) $1"; }
proxy_up() { curl -s -o /dev/null --max-time 3 "http://localhost:5001/api/covers/search?title=x&issue=1"; }

notify "starting a ${HOURS}h run (pid $$)"
[ -n "$COMIC_VINE_API_KEY" ] || echo "== no COMIC_VINE_API_KEY in this terminal - Comic Vine steps will be skipped (source ~/.zshrc first)"
proxy_up && echo "== cover proxy is up - Comic Vine covers included" || echo "== cover proxy not running - Comic Vine covers skipped (Fandom covers still run)"

round=0
yeargate_done=0
while [ "$(date +%s)" -lt "$END" ]; do
  round=$((round + 1)); t0=$(date +%s)
  echo; echo "== $(stamp) ROUND $round"
  if [ -n "$COMIC_VINE_API_KEY" ]; then
    echo "-- dates (Comic Vine)";   python3 -u brb_pubdate_cv.py
    echo "-- credits (Comic Vine)"; python3 -u brb_credits_cv.py
    if proxy_up; then echo "-- covers (Comic Vine proxy)"; python3 -u brb_cv_covers.py --limit 60; fi
  fi
  if [ "$yeargate_done" = 0 ]; then
    echo "-- covers (Fandom, year-gated, free)"; python3 -u brb_cover_yeargate.py; yeargate_done=1
  fi
  left=$(( END - $(date +%s) ))
  [ "$left" -le 900 ] && break
  wait=$(( 3600 - ($(date +%s) - t0) ))
  [ "$wait" -gt $(( left - 900 )) ] && wait=$(( left - 900 ))
  if [ "$wait" -gt 0 ]; then echo "== $(stamp) waiting $(( wait / 60 )) min for Comic Vine's hourly limit to reset"; sleep "$wait"; fi
done

echo; echo "== $(stamp) FINAL: full pipeline + deploy"
python3 brb_all.py
notify "finished - details in long_run.log"
