#!/bin/bash
# Exploratory, so a failing step must not hide the next ones
APP=com.discordapp.Discord
MOD=/app/discord/modules/discord_utils/discord_utils.node
D=$HOME/.var/app/$APP/cache/disactivity
mkdir -p "$D/balatro" "$D/logs"
cp "$(which node)" "$D/node"
cp .github/probe/detect.js .github/probe/window.py "$D/"
curl -s https://discord.com/api/v9/games/detectable -o "$D/detectable.json"
for name in hades.exe factorio balatro/balatro.exe plain; do cp /usr/bin/sleep "$D/$name"; done
strings -n 6 "$(flatpak info --user --show-location $APP)/files/discord/modules/discord_utils/discord_utils.node" | grep -i -E "observ|_NET_|candidate|detect|fingerprint" | grep -v -E "^_Z|::|<" | sort -u | cut -c1-140 | head -70

run() { flatpak run --user --env=LD_PRELOAD=libXi.so.6 --command=bash $APP -c "
  D=$D
  \$D/hades.exe 300 & \$D/factorio 300 & \$D/balatro/balatro.exe 300 & SteamAppId=3065800 \$D/plain 300 &
  $2
  timeout 28 \$D/node \$D/detect.js $MOD \$D/detectable.json $1 25 $3
  echo \"[$1] processes:\"; for p in /proc/[0-9]*; do echo \"   \$(basename \$p) \$(readlink \$p/exe) \$(tr '\\0' ' ' < \$p/cmdline | cut -c1-80)\"; done
  echo \"[$1] log:\"; tail -20 /tmp/discord_utils.log
" 2>&1; }
run debug "" full > /tmp/a.txt &
run tiny "" tiny > /tmp/b.txt &
run window "P=\$(readlink -f \$(command -v python3)); echo python \$P; mkdir -p \$D/win; cp \$P \$D/win/hades.exe; LD_PRELOAD= \$D/win/hades.exe \$D/window.py &" full > /tmp/c.txt &
sleep 42
cat /tmp/a.txt /tmp/b.txt /tmp/c.txt | grep -v dbus-daemon
exit 0
