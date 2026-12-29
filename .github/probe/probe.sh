#!/bin/bash
# Exploratory, so a failing step must not hide the next ones
APP=com.discordapp.Discord
MOD=/app/discord/modules/discord_utils/discord_utils.node
D=$HOME/.var/app/$APP/cache/disactivity
mkdir -p "$D/balatro" "$D/gmod"
cp "$(which node)" "$D/node"
cp .github/probe/detect.js "$D/"
curl -s https://discord.com/api/v9/games/detectable -o "$D/detectable.json"
for name in hades.exe factorio balatro/balatro.exe gmod/hl2.exe plain; do cp /usr/bin/sleep "$D/$name"; done
grep -o '"arguments": *"[^"]*garrysmod[^"]*"' "$D/detectable.json" | head -2

flatpak run --user --env=LD_PRELOAD=libXi.so.6 --command="$D/node" $APP "$D/detect.js" $MOD "$D/detectable.json" first 45 2>&1 &
sleep 8
CHILD=$(flatpak ps --columns=child-pid | head -1)
in_box() { flatpak enter "$CHILD" /usr/bin/env HOME="$HOME" PATH=/usr/bin "$@"; }

echo "== host control: celeste.exe outside the sandbox"
mkdir -p /tmp/host-game && cp /usr/bin/sleep /tmp/host-game/celeste.exe && /tmp/host-game/celeste.exe 300 &
echo "== inside: win32 name, linux name, folder rule, arguments rule"
in_box "$D/hades.exe" 300 &
in_box "$D/factorio" 300 &
in_box "$D/balatro/balatro.exe" 300 &
in_box bash -c "exec -a '$D/gmod/hl2.exe -game garrysmod' $D/gmod/hl2.exe 300" &
echo "== inside: only SteamAppId (Marathon)"
in_box SteamAppId=3065800 "$D/plain" 300 &
echo "== inside: fake Steam library in the private home, made after the start (Symbiosis)"
in_box bash -c '
S=$HOME/.steam/steam/steamapps; G=$S/common/Symbiosis/_disactivity
mkdir -p $G && cp '"$D"'/plain $G/DisactivitySim
printf "\"AppState\"\n{\n\t\"appid\"\t\t\"2874540\"\n\t\"universe\"\t\t\"1\"\n\t\"name\"\t\t\"Symbiosis\"\n\t\"StateFlags\"\t\t\"4\"\n\t\"installdir\"\t\t\"Symbiosis\"\n}\n" > $S/appmanifest_2874540.acf
printf "\"libraryfolders\"\n{\n\t\"0\"\n\t{\n\t\t\"path\"\t\t\"$HOME/.steam/steam\"\n\t\t\"apps\"\n\t\t{\n\t\t\t\"2874540\"\t\t\"0\"\n\t\t}\n\t}\n}\n" > $S/libraryfolders.vdf
exec $G/DisactivitySim 300' &
sleep 20
echo "== stop hades"
pkill -f "disactivity/hades.exe"
sleep 6
echo "== a second detector that starts with the library already there"
timeout 18 flatpak enter "$CHILD" /usr/bin/env HOME="$HOME" LD_PRELOAD=libXi.so.6 XDG_CONFIG_HOME="$HOME/.var/app/$APP/config" "$D/node" "$D/detect.js" $MOD "$D/detectable.json" second 10 2>&1
echo "== real home untouched?"; ls -la "$HOME/.steam" 2>&1
sleep 3
exit 0
