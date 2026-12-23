#!/bin/zsh
# Opened by tools/brb_auto.sh when the site has sent exports (Dec 23). Runs brb_all once, then tells you.
source "$HOME/.zshrc" 2>/dev/null
cd "$HOME/marshallcomics" || exit 1
python3 brb_all.py
rc=$?
if [ $rc -eq 0 ]; then
  osascript -e 'display notification "Your sent fixes landed and the site is updating." with title "BRB" sound name "Glass"'
else
  osascript -e 'display notification "brb_all hit a problem - the log is pushed for Claude." with title "BRB"'
fi
