//! Linux side of the backend.
//!
//! Discord usually runs as a Flatpak, and a Flatpak only sees the processes and files of
//! its own sandbox. The fake game is therefore started inside the sandbox of the running
//! Discord (`flatpak enter`), from Discord's cache folder, which has the same path inside
//! and outside. A Discord installed natively sees every process, so there the fake game
//! runs like on Windows.

pub mod desktop;
pub mod update;

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

use crate::{
    fake_install_dir, now_millis, steam_sessions_path, undo_steam_install, GameProcess, RunningGame, SteamInstall,
    SLAVE_EXE, STEAM_SIM_EXE_NAME,
};

const DISCORD_FLATPAKS: [&str; 3] = [
    "com.discordapp.Discord",
    "com.discordapp.DiscordPTB",
    "com.discordapp.DiscordCanary",
];
const DISCORD_PROCESSES: [&str; 3] = ["Discord", "DiscordPTB", "DiscordCanary"];

/// Error code the window shows translated (see src/linux in the frontend)
const DISCORD_CLOSED: &str = "discord_closed";

/// Set by the AppImage for the app itself: other programs break or behave differently
const APPIMAGE_ENV: [&str; 19] = [
    "LD_LIBRARY_PATH",
    "LD_PRELOAD",
    "GIO_EXTRA_MODULES",
    "GIO_MODULE_DIR",
    "GTK_PATH",
    "GTK_DATA_PREFIX",
    "GTK_EXE_PREFIX",
    "GTK_IM_MODULE_FILE",
    "GTK_THEME",
    "GDK_BACKEND",
    "GDK_PIXBUF_MODULE_FILE",
    "GSETTINGS_SCHEMA_DIR",
    "PYTHONHOME",
    "PYTHONPATH",
    "APPDIR",
    "APPIMAGE",
    "ARGV0",
    "OWD",
    "WEBKIT_DISABLE_DMABUF_RENDERER",
];

/// Where a fake game has to run for Discord to see it
enum DiscordTarget {
    /// Inside the sandbox of this Flatpak app; `pid` is a process of that sandbox
    Sandbox { app_id: String, pid: u32 },
    /// Next to every other process (Discord installed natively)
    Host,
    /// Discord is a Flatpak and is closed: there is no sandbox to enter yet
    NotRunning,
}

fn system_command(program: &str) -> Command {
    let mut command = Command::new(program);
    for name in APPIMAGE_ENV {
        command.env_remove(name);
    }
    // These have the AppImage's folders before the system's own
    if let Some(app_dir) = std::env::var_os("APPDIR") {
        for name in ["PATH", "XDG_DATA_DIRS"] {
            let Some(value) = std::env::var_os(name) else {
                continue;
            };
            let system = std::env::split_paths(&value).filter(|path| !path.starts_with(&app_dir));
            if let Ok(value) = std::env::join_paths(system) {
                command.env(name, value);
            }
        }
    }
    command
}

pub fn setup(app: &tauri::App) {
    clean_stale_games();
    desktop::create_tray(app);
    desktop::repair_autostart(app);
    desktop::show_without_tray(app);
    desktop::fit_game_mode(app);
    update::resume_games(app);
}

fn pid_namespace(pid: u32) -> Option<PathBuf> {
    fs::read_link(format!("/proc/{}/ns/pid", pid)).ok()
}

/// Discord's main processes: its helpers (renderer, zygote...) have a --type argument
fn main_discord_processes() -> Vec<u32> {
    let Ok(entries) = fs::read_dir("/proc") else {
        return Vec::new();
    };
    entries
        .flatten()
        .filter_map(|entry| entry.file_name().to_str()?.parse().ok())
        .filter(|pid: &u32| {
            let read = |file: &str| fs::read(format!("/proc/{}/{}", pid, file)).unwrap_or_default();
            DISCORD_PROCESSES.contains(&String::from_utf8_lossy(&read("comm")).trim())
                && !String::from_utf8_lossy(&read("cmdline")).contains("--type=")
        })
        .collect()
}

/// The sandbox Discord's main process runs in. Discord also has a second sandbox, for its
/// web pages, that `flatpak ps` lists the same way: games started there are not detected.
fn running_flatpak() -> Option<(String, u32)> {
    let output = system_command("flatpak")
        .args(["ps", "--columns=application,child-pid"])
        .output()
        .ok()?;
    let namespaces: Vec<PathBuf> = main_discord_processes().into_iter().filter_map(pid_namespace).collect();
    let listed = String::from_utf8_lossy(&output.stdout);
    listed.lines().find_map(|line| {
        let mut columns = line.split_whitespace();
        let app_id = columns.next().filter(|id| DISCORD_FLATPAKS.contains(id))?;
        let pid = columns.next()?.parse().ok().filter(|pid| *pid > 0)?;
        namespaces.contains(&pid_namespace(pid)?).then(|| (app_id.to_string(), pid))
    })
}

fn native_discord_running() -> bool {
    let own = pid_namespace(std::process::id());
    main_discord_processes().into_iter().any(|pid| pid_namespace(pid) == own)
}

fn installed_flatpak() -> Option<String> {
    let user = dirs::data_dir().map(|dir| dir.join("flatpak/app"));
    let folders = [Some(PathBuf::from("/var/lib/flatpak/app")), user];
    DISCORD_FLATPAKS
        .iter()
        .find(|id| folders.iter().flatten().any(|apps| apps.join(id).is_dir()))
        .map(|id| id.to_string())
}

fn discord_target() -> DiscordTarget {
    if let Some((app_id, pid)) = running_flatpak() {
        DiscordTarget::Sandbox { app_id, pid }
    } else if !native_discord_running() && installed_flatpak().is_some() {
        DiscordTarget::NotRunning
    } else {
        DiscordTarget::Host
    }
}

fn flatpak_games_dir(app_id: &str) -> Option<PathBuf> {
    dirs::home_dir().map(|home| home.join(".var/app").join(app_id).join("cache/disactivity"))
}

/// Folder the fake games are written to, one subfolder per game
pub fn games_dir() -> Result<PathBuf, String> {
    match discord_target() {
        DiscordTarget::Sandbox { app_id, .. } => {
            flatpak_games_dir(&app_id).ok_or_else(|| "Could not determine the home directory".to_string())
        }
        DiscordTarget::Host => Ok(std::env::temp_dir().join("disactivity")),
        DiscordTarget::NotRunning => Err(DISCORD_CLOSED.to_string()),
    }
}

/// Every folder games_dir can return, for the cleanup
pub fn all_games_dirs() -> Vec<PathBuf> {
    let mut dirs = vec![std::env::temp_dir().join("disactivity")];
    dirs.extend(DISCORD_FLATPAKS.iter().filter_map(|id| flatpak_games_dir(id)));
    dirs
}

pub fn make_executable(path: &Path) -> std::io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(path, fs::Permissions::from_mode(0o755))
}

/// Command that runs inside the sandbox. `flatpak enter` starts with an empty
/// environment, so what is needed there is passed through env.
fn enter_command(pid: u32, vars: &[(&str, &str)]) -> Command {
    let mut command = system_command("flatpak");
    command.arg("enter").arg(pid.to_string()).arg("/usr/bin/env").arg("PATH=/usr/bin");
    if let Some(home) = dirs::home_dir() {
        command.arg(format!("HOME={}", home.display()));
    }
    for (name, value) in vars {
        command.arg(format!("{}={}", name, value));
    }
    command
}

/// The fake game stays open while its standard input does, so it always ends with the
/// app, crashes included. Killing `flatpak enter` alone would leave it running.
pub fn slave_command(exe_path: &Path) -> Command {
    let mut command = match discord_target() {
        DiscordTarget::Sandbox { pid, .. } => {
            let mut command = enter_command(pid, &[]);
            command.arg(exe_path);
            command
        }
        _ => system_command(&exe_path.to_string_lossy()),
    };
    command.stdin(Stdio::piped());
    command
}

/// Close a fake game's standard input and wait for it to end
pub fn stop(child: &mut Child) {
    drop(child.stdin.take());
    let deadline = Instant::now() + Duration::from_secs(3);
    while Instant::now() < deadline {
        if !matches!(child.try_wait(), Ok(None)) {
            return;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    let _ = child.kill();
    let _ = child.wait();
}

/// Entering the sandbox can fail after `flatpak` itself started, so make sure the fake
/// game is still there a moment later
pub fn confirm_started(child: &mut Child) -> Result<(), String> {
    std::thread::sleep(Duration::from_millis(400));
    match child.try_wait() {
        Ok(None) => Ok(()),
        Ok(Some(status)) => Err(format!("The fake game closed right away ({})", status)),
        Err(e) => Err(e.to_string()),
    }
}

// --- Steam library mode inside the sandbox ---
//
// The sandboxed Discord cannot see the real Steam folder. Its home is private to it and
// goes away when Discord closes, so a small Steam library is made there: the real
// libraryfolders.vdf is never touched and nothing has to be undone.

const LIBRARY_MARKER: &str = ".disactivity";

/// Adds the game to the private library and becomes the fake game
const PRIVATE_LIBRARY_SCRIPT: &str = r#"
set -e
root="$HOME/.steam/steam"
apps="$root/steamapps"
game="$apps/common/$INSTALL_DIR/_disactivity"
mkdir -p "$game"
: > "$root/$MARKER"
cp "$SIM" "$game/$SIM_NAME"
chmod 755 "$game/$SIM_NAME"
printf '"AppState"\n{\n\t"appid"\t\t"%s"\n\t"universe"\t\t"1"\n\t"name"\t\t"%s"\n\t"StateFlags"\t\t"4"\n\t"installdir"\t\t"%s"\n}\n' "$APP_ID" "$GAME_NAME" "$INSTALL_DIR" > "$apps/appmanifest_$APP_ID.acf"
{
    printf '"libraryfolders"\n{\n\t"0"\n\t{\n\t\t"path"\t\t"%s"\n\t\t"apps"\n\t\t{\n' "$root"
    for manifest in "$apps"/appmanifest_*.acf; do
        id="${manifest##*_}"
        printf '\t\t\t"%s"\t\t"0"\n' "${id%.acf}"
    done
    printf '\t\t}\n\t}\n}\n'
} > "$apps/libraryfolders.vdf"
exec "$game/$SIM_NAME"
"#;

/// Whether the user gave this Discord access to the real Steam folder. The answer is
/// printed because `flatpak enter` does not pass on the exit status.
fn sees_real_library(pid: u32) -> bool {
    enter_command(pid, &[("MARKER", LIBRARY_MARKER)])
        .args(["/bin/sh", "-c", r#"[ -e "$HOME/.steam/steam" ] && [ ! -e "$HOME/.steam/steam/$MARKER" ] && echo real"#])
        .output()
        .is_ok_and(|output| output.stdout.starts_with(b"real"))
}

/// Whether Steam library mode has to use the real Steam library, like on Windows
pub fn uses_real_library() -> bool {
    match discord_target() {
        DiscordTarget::Sandbox { pid, .. } => sees_real_library(pid),
        DiscordTarget::Host => true,
        DiscordTarget::NotRunning => false,
    }
}

/// Start a game of the private library. None when the real library has to be used.
pub fn start_private_steam_game(
    game_id: &str,
    game_name: &str,
    steam_app_ids: &[String],
) -> Result<Option<RunningGame>, String> {
    let temp_dir = games_dir()?.join(game_id);
    let DiscordTarget::Sandbox { pid, .. } = discord_target() else {
        return Ok(None);
    };
    if sees_real_library(pid) {
        return Ok(None);
    }
    let app_id = steam_app_ids.first().ok_or("This game has no Steam app ID")?;
    if !app_id.chars().all(|c| c.is_ascii_digit()) {
        return Err("Invalid Steam app ID".to_string());
    }

    let sim = temp_dir.join(STEAM_SIM_EXE_NAME);
    let process = fs::create_dir_all(&temp_dir)
        .and_then(|_| fs::write(&sim, SLAVE_EXE))
        .map_err(|e| format!("Failed to write executable: {}", e))
        .and_then(|_| {
            let mut child = enter_command(
                pid,
                &[
                    ("MARKER", LIBRARY_MARKER),
                    ("SIM", &sim.to_string_lossy()),
                    ("SIM_NAME", STEAM_SIM_EXE_NAME),
                    ("APP_ID", app_id),
                    ("GAME_NAME", &game_name.replace('"', "")),
                    ("INSTALL_DIR", &fake_install_dir(game_name, app_id)),
                ],
            )
            .args(["/bin/sh", "-c", PRIVATE_LIBRARY_SCRIPT])
            .stdin(Stdio::piped())
            .spawn()
            .map_err(|e| format!("Failed to start process: {}", e))?;
            confirm_started(&mut child).map(|_| child)
        });
    match process {
        Ok(process) => Ok(Some(RunningGame {
            process: GameProcess::Spawned(process),
            temp_dir,
            steam: true,
            started_at: now_millis(),
        })),
        Err(e) => {
            let _ = fs::remove_dir_all(&temp_dir);
            Err(e)
        }
    }
}

/// Undo what a session that did not exit cleanly left behind. Its games already ended
/// with it (see slave_command).
pub fn clean_stale_games() {
    let installs: HashMap<String, SteamInstall> = steam_sessions_path()
        .and_then(|path| fs::read_to_string(path).ok())
        .and_then(|content| serde_json::from_str(&content).ok())
        .unwrap_or_default();
    for install in installs.values() {
        undo_steam_install(install);
    }
    if let Some(path) = steam_sessions_path() {
        let _ = fs::remove_file(path);
    }
    for dir in all_games_dirs() {
        let _ = fs::remove_dir_all(dir);
    }
}

/// Real Steam folder, with links resolved: libraryfolders.vdf lists the resolved path
pub fn steam_root() -> Option<PathBuf> {
    let home = dirs::home_dir()?;
    [".steam/steam", ".local/share/Steam", ".var/app/com.valvesoftware.Steam/.local/share/Steam"]
        .into_iter()
        .filter_map(|path| fs::canonicalize(home.join(path)).ok())
        .find(|path| path.join("steamapps").is_dir())
}
