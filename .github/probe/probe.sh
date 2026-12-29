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
for f in _ZN7discord15ProcessObserver15PlatformPollNowEv _ZN7discord15ProcessObserver4PollEv _ZNK7discord15ProcessObserver14TryMatchFromDBERNS_4util14RunningProcessE; do
  echo "CALLS $f"; objdump -d -C --no-show-raw-insn --disassemble=$f $MOD | grep -E "call " | sed -E 's/.*call +[0-9a-f]+ //' | grep -v -E "operator (delete|new)|std::__Cr|__stack_chk|__throw" | uniq | cut -c1-150 | head -45
done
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
print("breakpoints", len(seen))
end
continue
G
export LD_PRELOAD=
timeout 45 gdb -q -batch -x /tmp/gdb.txt --args env LD_PRELOAD=libXi.so.6 $(which node) .github/probe/detect.cjs $MOD $W/detectable.json gdb 14 plain 2>&1 | grep -E "TRACE|skip|breakpoint|Breakpoint|^\[gdb|rror|Catch" | cut -c1-420 | head -80
exit 0
