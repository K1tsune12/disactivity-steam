#!/bin/bash
# Exploratory, so a failing step must not hide the next ones
APP=com.discordapp.Discord
MOD=$(flatpak info --user --show-location $APP)/files/discord/modules/discord_utils/discord_utils.node
W=/tmp/games; mkdir -p $W
openbox >/dev/null 2>&1 &
curl -s https://discord.com/api/v9/games/detectable -o $W/detectable.json
for n in factorio celeste.exe; do cp /usr/bin/sleep $W/$n; $W/$n 300 & done
PY=$(readlink -f $(command -v python3)); cp $PY $W/hades.exe
PYTHONHOME=/usr $W/hades.exe .github/probe/window.py Hades &
sleep 1
cat > /tmp/gdb.txt <<'G'
set pagination off
set confirm off
set debuginfod enabled off
handle SIGUSR1 SIGPIPE nostop noprint pass
run
bt 14
info registers rip rdi rsi rax
x/6i $rip
G
export LD_PRELOAD=
timeout 50 gdb -q -batch -x /tmp/gdb.txt -ex "quit" --args env LD_PRELOAD=libXi.so.6 $(which node) .github/probe/detect.cjs $MOD $W/detectable.json gdb 12 plain 2>&1 | grep -v -E "New Thread|exited\]|^\[Detaching|warning: Error disabling" | tail -60
exit 0
