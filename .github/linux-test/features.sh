#!/bin/bash
# Usage: features.sh <AppImage> <output folder>. Needs a display and a session bus. The
# detection module comes from the Discord Flatpak, but runs outside of it.
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
W=$HOME/work
mkdir -p "$W/bin" "$2"
# A path that needs every kind of quoting in the sign-in entry
APP="$HOME/My \$Apps \"é\"/Disactivity 100%.AppImage"
mkdir -p "$(dirname "$APP")"

# An update has to be signed for the version it announces, and a file signed as a newer
# version with the project's key must not exist. So the project's key is checked apart, and the
# app under test is the built one with the public key of a throwaway pair in its place.
node "$HERE/signature.mjs" "$1" "$1.sig" "$HERE/../../src-tauri/tauri.conf.json"
TAURI="npx --yes @tauri-apps/cli@$(node -p "require('$HERE/../../package-lock.json').packages['node_modules/@tauri-apps/cli'].version")"
(cd "$W" && $TAURI signer generate --ci -p "" -f -w test.key >/dev/null 2>&1)
chmod +x "$1"
OFFSET=$("$1" --appimage-offset)
unsquashfs -q -n -o "$OFFSET" -d "$W/app" "$1" >/dev/null
node "$HERE/signature.mjs" --replace "$W/app/usr/bin/disactivity-steam" "$HERE/../../src-tauri/tauri.conf.json" "$W/test.key.pub"
mksquashfs "$W/app" "$W/app.squashfs" -root-owned -noappend -quiet -no-progress -comp gzip -Xcompression-level 1 >/dev/null
{ head -c "$OFFSET" "$1"; cat "$W/app.squashfs"; } > "$APP"
chmod +x "$APP"
rm -rf "$W/app" "$W/app.squashfs"
cp "$APP" "$W/update.AppImage"
(cd "$W" && $TAURI signer sign -f test.key -p "" --app-version 99.0.0 update.AppImage >/dev/null)

# An own certificate authority for the update server
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=Disactivity test" -keyout "$W/ca-key.pem" -out "$W/ca.pem" 2>/dev/null
openssl req -newkey rsa:2048 -nodes -subj "/CN=localhost" -keyout "$W/key.pem" -out "$W/request.pem" 2>/dev/null
openssl x509 -req -in "$W/request.pem" -CA "$W/ca.pem" -CAkey "$W/ca-key.pem" -CAcreateserial -days 2 -out "$W/cert.pem" \
    -extfile <(printf 'subjectAltName=DNS:localhost\nbasicConstraints=CA:FALSE\nextendedKeyUsage=serverAuth') 2>/dev/null
sudo cp "$W/ca.pem" /usr/local/share/ca-certificates/disactivity-test.crt
sudo update-ca-certificates >/dev/null

# A Steam library with one real game
S=$HOME/.local/share/Steam
mkdir -p "$S/steamapps/common/Half-Life" "$S/config" "$HOME/.steam"
ln -s "$S" "$HOME/.steam/steam"
printf '"libraryfolders"\n{\n\t"0"\n\t{\n\t\t"path"\t\t"%s"\n\t\t"apps"\n\t\t{\n\t\t\t"70"\t\t"1"\n\t\t}\n\t}\n}\n' "$S" > "$S/steamapps/libraryfolders.vdf"
cp "$S/steamapps/libraryfolders.vdf" "$S/config/"
cp "$S/steamapps/libraryfolders.vdf" "$W/"

# The player only writes down what it was asked to play
printf '#!/bin/bash\necho "$1" >> "%s/played.log"\nsleep 1\n' "$W" > "$W/bin/pw-play"
chmod +x "$W/bin/pw-play"
export PATH=$W/bin:$PATH

python3 "$HERE/desktop.py" serve "$W/notifications.json" "$W/items.json" &
MODULES=$(find "$HOME/.local/share/flatpak/app/com.discordapp.Discord" -type d -path "*discord/modules/discord_utils" | head -1)
curl -sf https://discord.com/api/v9/games/detectable -o "$W/detectable.json"
cp "$(which node)" "$W/Discord"
# The module expects Discord to have loaded this library
patchelf --add-needed libXi.so.6 "$W/Discord"
# Through the environment, so it works the same when the app restarts "Discord"
export DETECTOR_ARGS="[\"$MODULES/discord_utils.node\", \"$W/detectable.json\", \"$W/detected.json\"]"
NODE_OPTIONS="--require $HERE/detector.cjs" "$W/Discord" </dev/null >"$2/features-detector.log" 2>&1 &
sleep 4
status=0
DISCORD_NODE_OPTIONS="--require $HERE/detector.cjs" timeout 330 node "$HERE/features.mjs" "$APP" "$W/update.AppImage.sig" "$W" "$2" || status=$?
grep -E "^(detected|total|error)" "$2/features-detector.log" | tail -8
exit $status
