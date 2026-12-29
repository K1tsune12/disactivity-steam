#!/bin/bash
# Exploratory, so a failing step must not hide the next ones
APP=com.discordapp.Discord
MOD=/app/discord/modules/discord_utils/discord_utils.node
D=$HOME/.var/app/$APP/cache/disactivity
openbox >/dev/null 2>&1 &
mkdir -p "$D/balatro" "$D/gmod"
cp "$(which node)" "$D/node"
cp .github/probe/detect.cjs .github/probe/window.py "$D/"
curl -s https://discord.com/api/v9/games/detectable -o "$D/detectable.json"
for n in hades.exe factorio balatro/balatro.exe gmod/hl2.exe plain; do cp /usr/bin/sleep "$D/$n"; done

flatpak run --user --env=LD_PRELOAD=libXi.so.6 --command="$D/node" $APP "$D/detect.cjs" $MOD "$D/detectable.json" first 48 client >/tmp/first.txt 2>&1 &
sleep 5
CHILD=$(flatpak ps --columns=child-pid | head -1)
in_box() { flatpak enter "$CHILD" /usr/bin/env HOME="$HOME" PATH=/usr/bin DISPLAY="$DISPLAY" "$@"; }
mkdir -p /tmp/host-game && cp /usr/bin/sleep /tmp/host-game/celeste.exe && /tmp/host-game/celeste.exe 300 &
in_box "$D/hades.exe" 300 &
in_box "$D/factorio" 300 &
in_box "$D/balatro/balatro.exe" 300 &
in_box bash -c "exec -a '$D/gmod/hl2.exe -game garrysmod' $D/gmod/hl2.exe 300" &
in_box SteamAppId=3065800 "$D/plain" 300 &
in_box bash -c '
S=$HOME/.steam/steam/steamapps; G=$S/common/Symbiosis/_disactivity
mkdir -p $G && cp '"$D"'/plain $G/DisactivitySim
printf "\"AppState\"\n{\n\t\"appid\"\t\t\"2874540\"\n\t\"universe\"\t\t\"1\"\n\t\"name\"\t\t\"Symbiosis\"\n\t\"StateFlags\"\t\t\"4\"\n\t\"installdir\"\t\t\"Symbiosis\"\n}\n" > $S/appmanifest_2874540.acf
printf "\"libraryfolders\"\n{\n\t\"0\"\n\t{\n\t\t\"path\"\t\t\"$HOME/.steam/steam\"\n\t\t\"apps\"\n\t\t{\n\t\t\t\"2874540\"\t\t\"0\"\n\t\t}\n\t}\n}\n" > $S/libraryfolders.vdf
exec $G/DisactivitySim 300' &
sleep 20
echo "stopping hades"; pkill -f "disactivity/hades.exe"
timeout 18 flatpak enter "$CHILD" /usr/bin/env HOME="$HOME" DISPLAY="$DISPLAY" LD_PRELOAD=libXi.so.6 "$D/node" "$D/detect.cjs" $MOD "$D/detectable.json" second 14 client >/tmp/second.txt 2>&1
sleep 10
grep -v exports: /tmp/first.txt; grep -v exports: /tmp/second.txt
echo "real home:"; ls -la "$HOME/.steam" 2>&1
exit 0
