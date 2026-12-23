#!/bin/zsh
# Dec 23 hands-off exports: launchd runs this every 30 min (tools/install_auto.sh sets it up).
# It only LOOKS (git fetch + list the repo inbox - no Downloads access, so macOS privacy rules don't block it).
# When the site has sent something new, it opens tools/BRB_auto.command in Terminal, which runs brb_all
# (Terminal already has Downloads access - the same as you running it by hand).
cd "$HOME/marshallcomics" || exit 0
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH"
PY=$(command -v python3)

# A run is already going (yours or an earlier auto run)? Leave it alone.
"$PY" -c 'import fcntl,sys; f=open(".brb_run.lock","a+")
try: fcntl.flock(f, fcntl.LOCK_EX|fcntl.LOCK_NB)
except OSError: sys.exit(1)' || exit 0
pgrep -f "brb_all.py" >/dev/null && exit 0

"$PY" brb_inbox.py --check >/dev/null 2>&1 || exit 0
echo "$(date '+%d %b %H:%M') inbox has new files - opening brb_all" >> logs/brb_auto.log
open "$HOME/marshallcomics/tools/BRB_auto.command"
