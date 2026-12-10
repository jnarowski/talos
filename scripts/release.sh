#!/usr/bin/env bash
# Build Talos.app and install it to /Applications (local stand-in for an auto-updater).
set -euo pipefail
cd "$(dirname "$0")/.."
pnpm tauri build
APP="src-tauri/target/release/bundle/macos/Talos.app"
osascript -e 'quit app "Talos"' 2>/dev/null || true
sleep 1
rm -rf /Applications/Talos.app
cp -R "$APP" /Applications/
open /Applications/Talos.app
echo "Installed /Applications/Talos.app"
