#!/usr/bin/env bash
# Connects HabitHerd to Talos: ends with HABITHERD_API_KEY in ~/.config/talos/.env. Never prints the key.
#
#   connect-habitherd.sh check          exit 0 if a working key is already saved
#   connect-habitherd.sh start          start the device flow: opens the browser, prints the code to confirm
#                                       and a state file to pass to finish
#   connect-habitherd.sh finish <state> wait for approval (up to 10 min), save the key, verify it
#
# HABITHERD_URL overrides the server (e.g. http://localhost:5120 for local testing).
# Needs jq (ships with macOS 15+; otherwise brew install jq).
set -euo pipefail
HH=${HABITHERD_URL:-https://app.habitherd.com}
ENV=~/.config/talos/.env
command -v jq >/dev/null || { echo "jq is missing: brew install jq"; exit 2; }

works() { [ "$(curl -s -o /dev/null -w '%{http_code}' "$HH/api/widget/summary?date=$(date +%F)" -H "x-api-key: $1")" = 200 ]; }

case "${1:-}" in
check)
  KEY=$(grep -E '^HABITHERD_API_KEY=' "$ENV" 2>/dev/null | tail -1 | cut -d= -f2- || true)
  if [ -n "$KEY" ] && works "$KEY"; then echo "HabitHerd already connected"; exit 0; fi
  echo "HabitHerd not connected"; exit 1 ;;
start)
  CODE=$(curl -s -X POST "$HH/api/auth/device/code" -H 'content-type: application/json' -d '{"client_id":"talos"}')
  URL=$(echo "$CODE" | jq -r .verification_uri_complete)
  [ "$URL" = null ] && { echo "Unexpected response: $CODE"; exit 1; }
  STATE=$(mktemp -t talos-habitherd)
  echo "$CODE" > "$STATE"
  open "$URL"
  echo "Opened $URL"
  echo "User code: $(echo "$CODE" | jq -r .user_code)"
  echo "State: $STATE" ;;
finish)
  STATE=${2:?usage: finish <state file>}
  DEVICE_CODE=$(jq -r .device_code "$STATE"); INTERVAL=$(jq -r '.interval // 5' "$STATE")
  rm -f "$STATE"
  while :; do
    sleep "$INTERVAL"
    RES=$(curl -s -X POST "$HH/api/auth/device/token" -H 'content-type: application/json' \
      -d "{\"grant_type\":\"urn:ietf:params:oauth:grant-type:device_code\",\"device_code\":\"$DEVICE_CODE\",\"client_id\":\"talos\"}")
    TOKEN=$(echo "$RES" | jq -r '.access_token // empty')
    [ -n "$TOKEN" ] && break
    case "$(echo "$RES" | jq -r .error)" in
      authorization_pending) ;;
      slow_down) INTERVAL=$((INTERVAL + 5)) ;;
      access_denied) echo "Connection denied in the browser."; exit 1 ;;
      expired_token) echo "Code expired (10 min). Start again."; exit 1 ;;
      *) echo "Unexpected response: $RES"; exit 1 ;;
    esac
  done
  # The access token works once; this call revokes the device session and replaces any older Talos key.
  KEY=$(curl -s -X POST "$HH/api/integrations/talos/key" -H "Authorization: Bearer $TOKEN" | jq -r '.data.key // empty')
  [ -z "$KEY" ] && { echo "Failed to issue API key"; exit 1; }
  mkdir -p ~/.config/talos && touch "$ENV" && chmod 600 "$ENV"
  sed -i '' '/^HABITHERD_API_KEY=/d' "$ENV"
  echo "HABITHERD_API_KEY=$KEY" >> "$ENV"
  works "$KEY" && echo "HabitHerd connected" || { echo "Key saved but the check failed"; exit 1; } ;;
*) sed -n 2,9p "$0"; exit 2 ;;
esac
