#!/bin/bash
# Usage: run.sh <AppImage> <output folder>. Needs a display, a session bus and the
# Discord Flatpak (never signed in: only its detection module is used).
set -e
APP=com.discordapp.Discord
HERE=$(cd "$(dirname "$0")" && pwd)
DIR=$HOME/.var/app/$APP/detector
mkdir -p "$DIR" "$2"
# The app looks for a process with this name
cp "$(which node)" "$DIR/Discord"
# The module expects Discord to have loaded this library
patchelf --add-needed libXi.so.6 "$DIR/Discord"
cp "$HERE/detector.cjs" "$DIR/"
curl -sf https://discord.com/api/v9/games/detectable -o "$DIR/detectable.json"
flatpak run --user --command="$DIR/Discord" $APP "$DIR/detector.cjs" \
    /app/discord/modules/discord_utils/discord_utils.node "$DIR/detectable.json" "$DIR/detected.json" >"$2/detector.log" 2>&1 &
# The real Discord has a second sandbox without the detector. flatpak lists them in random
# order, so a few of them make sure the app does not just take the first one.
for _ in 1 2 3 4; do flatpak run --user --command=sleep $APP 400 & done
for _ in $(seq 40); do [ -f "$DIR/detected.json" ] && break; sleep 0.5; done
sleep 2
flatpak ps --columns=application,child-pid
status=0
timeout 200 node "$HERE/test.mjs" "$1" "$DIR/detected.json" "$2" || status=$?
echo "--- detector"; grep -E "^(detected|total|error)" "$2/detector.log" | tail -40
exit $status
