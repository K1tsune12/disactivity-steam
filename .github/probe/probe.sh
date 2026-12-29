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
nm -C $MOD | grep -iE " t " | grep -E "\(anonymous namespace\)::(Set|Clear|Notify)[A-Za-z0-9]*\(|DiscordProcessObserver::|ProcessObserver::Set" | cut -d" " -f3- | sort -u | cut -c1-200 | head -40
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
seen = """discord::ProcessObserver::Poll
discord::ProcessObserver::PlatformInit
discord::ProcessObserver::PlatformPollNow
discord::ProcessObserver::FindOrAdd
discord::ProcessObserver::TryMatchFromDB
discord::ProcessObserver::TryMatchFromDistributorDB
discord::DiscordProcessObserver::PollWithSnapshots
discord::SteamObserver::Poll
discord::SteamObserver::DetectSteamGame
discord::SteamObserver::populateGamesFromLibrary
discord::util::GetAllProcessIds
discord::util::GetProcessInfo
discord::CompareRunningProcesses""".split()
for name in seen:
    try: T(name)
    except Exception as e: print("skip", name, e)
class P(gdb.Breakpoint):
    n = 0
    def stop(self):
        self.n += 1
        if self.n in (1, 2, 3):
            t = int(gdb.parse_and_eval("$rdi"))
            for off in range(0x0, 0xf8, 8):
                v = int(gdb.parse_and_eval("*(unsigned long*)%d" % (t + off)))
                try: sym = gdb.execute("info symbol %d" % v, to_string=True).strip()[:150]
                except Exception: sym = ""
                print("OBJ hit", self.n, hex(off), hex(v), "" if "No symbol" in sym else sym)
            for off in (0x28, 0x68):
                q = int(gdb.parse_and_eval("*(unsigned long*)%d" % (t + off)))
                print("OBJ null flag", hex(off), int(gdb.parse_and_eval("*(unsigned char*)%d" % (q + 16))))
        return False
P("*0x%x" % int(gdb.parse_and_eval("(unsigned long)&'discord::ProcessObserver::Poll'").cast(gdb.lookup_type("unsigned long"))) if False else "discord::ProcessObserver::Poll")
try: print("OBJ", gdb.execute("ptype /o discord::ProcessObserver", to_string=True)[:3500])
except Exception as e: print("OBJ no type", e)
print("breakpoints", len(seen))
end
continue
G
export LD_PRELOAD=
for mode in all; do
timeout 45 gdb -q -batch -x /tmp/gdb.txt --args env LD_PRELOAD=libXi.so.6 $(which node) .github/probe/detect.cjs $MOD $W/detectable.json $mode 14 $mode 2>&1 | grep -E "OBJ|TRACE|skip|^\[$mode|rror|^/\*|Callback" | grep -v exports: | cut -c1-300 | head -130 > /tmp/$mode.txt &
done
sleep 34
cat /tmp/all.txt
exit 0
