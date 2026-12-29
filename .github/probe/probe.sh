#!/bin/bash
# Exploratory, so a failing step must not hide the next ones
APP=com.discordapp.Discord
MOD=/app/discord/modules/discord_utils/discord_utils.node
D=$HOME/.var/app/$APP/cache/disactivity
openbox >/dev/null 2>&1 &
mkdir -p "$D"
cp "$(which node)" "$D/node"
cp .github/probe/detect.js .github/probe/window.py "$D/"
curl -s https://discord.com/api/v9/games/detectable -o "$D/detectable.json"

# Windowless: factorio, celeste.exe. With a window: hades.exe, balatro/balatro.exe, SteamAppId.
run() { flatpak run --user --command=bash $APP -c "
  D=$D; W=$D/$1; PY=\$(readlink -f \$(command -v python3)); mkdir -p \$W/balatro; export PYTHONHOME=/usr
  for n in factorio celeste.exe; do cp /usr/bin/sleep \$W/\$n; \$W/\$n 300 & done
  for n in hades.exe balatro/balatro.exe plain; do cp \$PY \$W/\$n; done
  \$W/hades.exe \$D/window.py Hades & \$W/balatro/balatro.exe \$D/window.py Balatro &
  SteamAppId=3065800 \$W/plain \$D/window.py Marathon &
  sleep 2
  LD_PRELOAD=libXi.so.6 timeout 20 \$D/node \$D/detect.js $MOD \$D/detectable.json $1 16 $1
  echo \"[$1] exit \$?\"
" 2>&1; }
for mode in plain candidates client; do run $mode > /tmp/$mode.txt & done
sleep 12; echo "client list: $(xprop -root _NET_CLIENT_LIST)"
sleep 16
cat /tmp/plain.txt /tmp/candidates.txt /tmp/client.txt | grep -v -E "dbus-daemon|exports:"
exit 0
