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
nm -C $MOD | grep -E " [tT] " | grep -E "discord::(ProcessObserver|DiscordProcessObserver|SteamObserver|GetWindow|IsSteam)|ObservedGames|process_observer|LinuxProcess|discord::util::[A-Za-z]*Process" | grep -v -E "std::__Cr::(__|vector|optional|unique|function)" | cut -d' ' -f3- | sort -u | cut -c1-230 | head -80
cat > /tmp/gdb.txt <<'G'
set pagination off
set confirm off
set breakpoint pending on
set debuginfod enabled off
handle SIGUSR1 SIGPIPE nostop noprint pass
catch load discord_utils
run
delete
python
import gdb
class T(gdb.Breakpoint):
    n = 0
    def stop(self):
        self.n += 1
        if self.n <= 2:
            f = gdb.newest_frame(); names = []
            for _ in range(5):
                if f is None: break
                names.append((f.name() or "?")[:90]); f = f.older()
            print("TRACE", " <- ".join(names))
        return False
out = gdb.execute("info functions -n discord::.*(ProcessObserver|SteamObserver)::", to_string=True)
seen = set()
import re
for m in re.finditer(r"(discord::(?:\w+::)*(?:\w*ProcessObserver|SteamObserver)::~?\w+)\(", out):
    if m.group(1) not in seen and len(seen) < 60:
        seen.add(m.group(1))
        try: T(m.group(1))
        except Exception as e: print("skip", m.group(1), e)
print("breakpoints", len(seen))
end
continue
G
export LD_PRELOAD=
timeout 45 gdb -q -batch -x /tmp/gdb.txt --args env LD_PRELOAD=libXi.so.6 $(which node) .github/probe/detect.cjs $MOD $W/detectable.json gdb 14 plain 2>&1 | grep -E "TRACE|skip|breakpoints|^\[gdb|rror" | cut -c1-420 | head -80
exit 0
