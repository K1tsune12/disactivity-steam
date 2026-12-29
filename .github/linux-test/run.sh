#!/bin/bash
# Usage: run.sh <AppImage> <output folder>. Needs a display, a session bus and the
# Discord Flatpak (never signed in: only its detection module is used).
set -e
APP=com.discordapp.Discord
HERE=$(cd "$(dirname "$0")" && pwd)
DIR=$HOME/.var/app/$APP/detector
mkdir -p "$DIR" "$2"
cp "$(which node)" "$HERE/detector.cjs" "$DIR/"
curl -sf https://discord.com/api/v9/games/detectable -o "$DIR/detectable.json"
flatpak run --user --env=LD_PRELOAD=libXi.so.6 --command="$DIR/node" $APP "$DIR/detector.cjs" \
    /app/discord/modules/discord_utils/discord_utils.node "$DIR/detectable.json" "$DIR/detected.json" >"$2/detector.log" 2>&1 &
for _ in $(seq 40); do [ -f "$DIR/detected.json" ] && break; sleep 0.5; done
status=0
timeout 200 node "$HERE/test.mjs" "$1" "$DIR/detected.json" "$2" || status=$?
echo "--- detector"; grep -E "^(detected|total|error)" "$2/detector.log" | tail -40
exit $status
