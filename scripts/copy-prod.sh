#!/usr/bin/env bash
# Replace Talos Dev's state (widgets, layouts, profiles) with a copy of the release app's state.
# The current dev state is kept next to it as state.json.pre-copy-<timestamp>.
set -euo pipefail
SUPPORT="$HOME/Library/Application Support"
PROD="$SUPPORT/com.sourceborn.talos/state.json"
DEV_DIR="$SUPPORT/com.sourceborn.talos.dev"

# Dev holds state in memory and would overwrite the copy on its next save.
if pgrep -f "target/debug/talos" >/dev/null; then
  echo "Talos Dev is running. Quit it first, then run this again." >&2
  exit 1
fi
[ -f "$PROD" ] || { echo "No release state at $PROD" >&2; exit 1; }

mkdir -p "$DEV_DIR"
if [ -f "$DEV_DIR/state.json" ]; then
  BACKUP="$DEV_DIR/state.json.pre-copy-$(date +%Y%m%d-%H%M%S)"
  cp "$DEV_DIR/state.json" "$BACKUP"
  echo "Backed up dev state to $BACKUP"
fi
cp "$PROD" "$DEV_DIR/state.json.tmp"
mv "$DEV_DIR/state.json.tmp" "$DEV_DIR/state.json"
echo "Copied release state to Talos Dev. Start it with: pnpm app"
