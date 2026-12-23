#!/bin/zsh
# One-time setup for hands-off exports (Dec 23). Installs a launchd job that runs tools/brb_auto.sh every 30 min.
#   zsh tools/install_auto.sh            install / refresh
#   zsh tools/install_auto.sh --remove   turn it off
LABEL=com.brb.auto
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
REPO="$HOME/marshallcomics"
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null
if [ "$1" = "--remove" ]; then rm -f "$PLIST"; echo "Hands-off job removed."; exit 0; fi
chmod +x "$REPO/tools/brb_auto.sh" "$REPO/tools/BRB_auto.command"
mkdir -p "$HOME/Library/LaunchAgents" "$REPO/logs"
cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>/bin/zsh</string><string>$REPO/tools/brb_auto.sh</string></array>
  <key>StartInterval</key><integer>1800</integer>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>$REPO/logs/brb_auto.out</string>
  <key>StandardErrorPath</key><string>$REPO/logs/brb_auto.out</string>
</dict></plist>
EOF
launchctl bootstrap "gui/$(id -u)" "$PLIST" && echo "Hands-off job on: checks the site inbox every 30 min."
