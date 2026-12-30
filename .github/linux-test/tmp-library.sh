#!/bin/bash
# Experiment: does Discord forget a Steam game whose library entry goes away for a moment?
HERE=$(cd "$(dirname "$0")" && pwd); W=$HOME/work; mkdir -p "$W"; S=$HOME/.local/share/Steam
mkdir -p "$S/steamapps/common" "$S/config" "$HOME/.steam"; ln -sfn "$S" "$HOME/.steam/steam"
MODULES=$(find "$HOME/.local/share/flatpak/app/com.discordapp.Discord" -type d -path "*discord/modules/discord_utils" | head -1)
curl -sf https://discord.com/api/v9/games/detectable -o "$W/detectable.json"
read -r ID STEAM < <(node -e 'const g=JSON.parse(require("fs").readFileSync(process.argv[1])).find(g=>g.name==="Symbiosis");console.log(g.id,g.third_party_skus.find(s=>s.distributor==="steam").id)' "$W/detectable.json")
echo "game $ID steam $STEAM"
cp "$(which node)" "$W/Discord"; patchelf --add-needed libXi.so.6 "$W/Discord"
export DETECTOR_ARGS="[\"$MODULES/discord_utils.node\", \"$W/detectable.json\", \"$W/detected.json\"]"
G="$S/steamapps/common/Symbiosis/_disactivity"
vdf() { printf '"libraryfolders"\n{\n\t"0"\n\t{\n\t\t"path"\t\t"%s"\n\t\t"apps"\n\t\t{\n\t\t\t"70"\t\t"1"\n%s\t\t}\n\t}\n}\n' "$S" "$1" > "$S/steamapps/libraryfolders.vdf"; cp "$S/steamapps/libraryfolders.vdf" "$S/config/"; }
add() { mkdir -p "$G"; cp "$(which sleep)" "$G/DisactivitySim.exe"
  printf '"AppState"\n{\n\t"appid"\t\t"%s"\n\t"universe"\t\t"1"\n\t"name"\t\t"Symbiosis"\n\t"StateFlags"\t\t"4"\n\t"installdir"\t\t"Symbiosis"\n}\n' "$STEAM" > "$S/steamapps/appmanifest_$STEAM.acf"
  vdf "$(printf '\t\t\t"%s"\t\t"0"\n' "$STEAM")
"; }
undo() { rm -rf "$S/steamapps/common/Symbiosis" "$S/steamapps/appmanifest_$STEAM.acf"; vdf ""; }
play() { "$G/DisactivitySim.exe" 300 & P=$!; }
end() { kill $P; wait $P 2>/dev/null; }
seen() { for i in $(seq 40); do grep -q "$ID" "$W/detected.json" && { echo "yes after $((i/2)) s"; return; }; sleep 0.5; done; echo "NO, not in 20 s"; }
fresh() { pkill -x Discord; sleep 1; rm -f "$W/detected.json"; NODE_OPTIONS="--require $HERE/detector.cjs" "$W/Discord" </dev/null >/dev/null 2>&1 & sleep 3; }

HADES=$(node -e 'const g=JSON.parse(require("fs").readFileSync(process.argv[1])).find(g=>g.name==="Hades");console.log(g.id)' "$W/detectable.json")
H=/tmp/disactivity/$HADES; mkdir -p "$H"
hades() { mkdir -p "$H"; cp "$(which sleep)" "$H/hades.exe"; "$H/hades.exe" 300 & PH=$!; }
endh() { kill $PH; wait $PH 2>/dev/null; rm -rf "$H"; }
now() { local r=""; grep -q "$HADES" "$W/detected.json" && r="Hades"; grep -q "$ID" "$W/detected.json" && r="$r Symbiosis"; echo "[${r:-none}]"; }
alive() { local r=""; kill -0 $PH 2>/dev/null && r="Hades"; kill -0 $P 2>/dev/null && r="$r Symbiosis"; echo "alive [$r]"; }
MODE=$1
add; fresh; hades; sleep 0.4; play; sleep 12; echo "$MODE start $(now)"
for n in $(seq 12); do
  # End both and start them again, at a different moment of the five seconds each time
  end; endh; [ "$MODE" != keep ] && undo; sleep "0.$((RANDOM % 9))"; sleep $((n % 5)); [ "$MODE" != keep ] && add
  if [ "$MODE" = steam-first ]; then play; sleep 0.45; hades; else hades; sleep 0.45; play; fi
  sleep 7; a=$(now); sleep 8; echo "$MODE try $n: 7 s $a, 15 s $(now) $(alive)"
done
echo "$MODE one later:"; end; endh; sleep 7; hades; sleep 8; echo "$MODE Hades $(now)"; play; sleep 12; echo "$MODE plus Symbiosis $(now)"
end; endh; sleep 7; play; sleep 8; echo "$MODE Symbiosis $(now)"; hades; sleep 12; echo "$MODE plus Hades $(now)"
pkill -x Discord
