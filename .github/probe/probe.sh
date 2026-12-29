#!/bin/bash
# Exploratory, so a failing step must not hide the next ones
APP=com.discordapp.Discord
MOD=$(flatpak info --user --show-location $APP)/files/discord/modules/discord_utils
echo "== module exports, loaded by plain node"
node -e '
const u = require(process.argv[1]);
for (const k of Object.keys(u).sort()) console.log(k, typeof u[k], u[k].length);
process.exit(0)' "$MOD/discord_utils.node" 2>&1 | grep -i -E "game|steam|process|observ|candidate|error|cannot|version" | head -60

echo "== start a sandbox that stays open"
flatpak run --user --command=sh $APP -c 'sleep 900' &
sleep 4
flatpak ps --columns=instance,pid,child-pid,application
CHILD=$(flatpak ps --columns=child-pid | head -1)
echo "== can the sandbox see a host process?"
mkdir -p /tmp/host-game && cp /usr/bin/sleep /tmp/host-game/hades.exe
/tmp/host-game/hades.exe 800 &
LIST='for p in /proc/[0-9]*; do echo "$(basename $p) $(readlink $p/exe) | $(tr "\0" " " < $p/cmdline)"; done'
flatpak enter $CHILD sh -c "$LIST"; echo "enter exit: $?"
echo "== home inside the sandbox"
flatpak enter $CHILD sh -c 'echo HOME=$HOME; ls -la $HOME; mkdir -p $HOME/.steam/steam/steamapps && echo steam-dir-writable; mount | grep -E "home|/tmp" ; which sleep python3 node'
echo "== fake game started inside the same sandbox"
D=$HOME/.var/app/$APP/cache/disactivity
mkdir -p $D && cp /usr/bin/sleep $D/hades.exe
flatpak enter $CHILD $D/hades.exe 700 &
sleep 2
flatpak enter $CHILD sh -c "$LIST"
echo "== was the fake Steam folder private?"
ls -la $HOME/.steam 2>&1
echo "== can the sandbox's electron run as node?"
flatpak run --user --env=ELECTRON_RUN_AS_NODE=1 --command=/app/discord/Discord $APP -e 'console.log("electron as node", process.versions.electron, process.versions.node)' 2>&1 | head -5 &
sleep 8
exit 0
