#[cfg(target_os = "linux")]
mod linux;

use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
#[cfg(windows)]
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::ipc::Channel;
use tauri::Manager;
use tauri_plugin_updater::Update;
#[cfg(windows)]
use tauri_plugin_updater::UpdaterExt;

const DISCORD_GAMES_API_URL: &str = "https://discord.com/api/v9/games/detectable";
const DISCORD_NON_GAMES_API_URL: &str = "https://discord.com/api/v9/applications/non-games/detectable";

// v2: the cache now keeps games without executables (Steam mode)
// v3: executables keep their command-line arguments
// v4: the timestamp is in Unix milliseconds
const CACHE_FILE_NAME: &str = "disactivity_games_cache_v4.json";
const OLD_CACHE_FILE_NAMES: [&str; 2] = ["disactivity_games_cache_v2.json", "disactivity_games_cache_v3.json"];
const FAVORITES_FILE_NAME: &str = "disactivity_favorites.json";
const CACHE_EXPIRY_MILLIS: i64 = 2 * 24 * 60 * 60 * 1000;

// Embedded slave executable bytes (built in release mode)
#[cfg(windows)]
const SLAVE_EXE: &[u8] = include_bytes!("../slave/target/release/slave.exe");
#[cfg(not(windows))]
const SLAVE_EXE: &[u8] = include_bytes!("../slave/target/release/slave");

// Steam library mode: folder created inside the game's install dir, the slave's name
// there, and the file that remembers what was created (see start_steam_game)
const STEAM_SIM_DIR_NAME: &str = "_disactivity";
const STEAM_SIM_EXE_NAME: &str = "DisactivitySim.exe";
const STEAM_SESSIONS_FILE_NAME: &str = "disactivity_steam_sessions.json";
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
// Read by the slave: keep its window out of the taskbar and Alt+Tab
const SLAVE_HIDE_WINDOW_ENV: &str = "DISACTIVITY_HIDE_WINDOW";
/// Window title for the fake game (its arguments are the game's own command line)
const SLAVE_WINDOW_TITLE_ENV: &str = "DISACTIVITY_WINDOW_TITLE";
// How often fake Steam installs are checked and repaired (see repair_steam_installs)
const STEAM_REPAIR_INTERVAL_SECS: u64 = 60;

/// A game's process: started by this session, or left running by an earlier one
/// (see adopt_stale_games)
enum GameProcess {
    Spawned(Child),
    #[cfg(windows)]
    Adopted(AdoptedProcess),
}

impl GameProcess {
    /// Kill the process and wait for it to end
    fn kill(&mut self) {
        match self {
            #[cfg(target_os = "linux")]
            GameProcess::Spawned(child) => linux::stop(child),
            #[cfg(not(target_os = "linux"))]
            GameProcess::Spawned(child) => {
                let _ = child.kill();
                let _ = child.wait();
            }
            #[cfg(windows)]
            GameProcess::Adopted(process) => process.kill(),
        }
    }

    /// Whether the process ended (an error also counts as ended)
    fn has_exited(&mut self) -> bool {
        match self {
            GameProcess::Spawned(child) => !matches!(child.try_wait(), Ok(None)),
            #[cfg(windows)]
            GameProcess::Adopted(process) => process.has_exited(),
        }
    }
}

#[cfg(windows)]
/// Handle of a process this session did not start. Kept as a number so the app state
/// stays Send; closed when dropped.
struct AdoptedProcess(usize);

#[cfg(windows)]
impl AdoptedProcess {
    fn open(pid: u32) -> Option<Self> {
        use windows_sys::Win32::System::Threading::{
            OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE, PROCESS_TERMINATE,
        };
        let access = PROCESS_TERMINATE | PROCESS_SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION;
        let handle = unsafe { OpenProcess(access, 0, pid) };
        (handle as usize != 0).then(|| AdoptedProcess(handle as usize))
    }

    fn handle(&self) -> windows_sys::Win32::Foundation::HANDLE {
        self.0 as windows_sys::Win32::Foundation::HANDLE
    }

    /// When the process started, in Unix ms
    fn started_at(&self) -> Option<i64> {
        // FILETIME counts 100 ns steps since 1601
        const UNIX_EPOCH_MS: u64 = 11_644_473_600_000;
        let created = process_creation_time(self.handle())? / 10_000;
        created.checked_sub(UNIX_EPOCH_MS).map(|ms| ms as i64)
    }

    fn kill(&self) {
        use windows_sys::Win32::System::Threading::{TerminateProcess, WaitForSingleObject};
        unsafe {
            TerminateProcess(self.handle(), 1);
            WaitForSingleObject(self.handle(), 5000);
        }
    }

    fn has_exited(&self) -> bool {
        use windows_sys::Win32::Foundation::WAIT_TIMEOUT;
        use windows_sys::Win32::System::Threading::WaitForSingleObject;
        unsafe { WaitForSingleObject(self.handle(), 0) != WAIT_TIMEOUT }
    }
}

#[cfg(windows)]
impl Drop for AdoptedProcess {
    fn drop(&mut self) {
        unsafe {
            windows_sys::Win32::Foundation::CloseHandle(self.handle());
        }
    }
}

/// Current time in Unix milliseconds, like Date.now() in the window
fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_millis() as i64)
}

#[cfg(windows)]
/// When a process was created, as a FILETIME value
fn process_creation_time(process: windows_sys::Win32::Foundation::HANDLE) -> Option<u64> {
    use windows_sys::Win32::Foundation::FILETIME;
    use windows_sys::Win32::System::Threading::GetProcessTimes;
    let zero = FILETIME { dwLowDateTime: 0, dwHighDateTime: 0 };
    let (mut created, mut exited, mut kernel, mut user) = (zero, zero, zero, zero);
    if unsafe { GetProcessTimes(process, &mut created, &mut exited, &mut kernel, &mut user) } == 0 {
        return None;
    }
    Some(((created.dwHighDateTime as u64) << 32) | created.dwLowDateTime as u64)
}

/// Tracks a running game process
struct RunningGame {
    process: GameProcess,
    temp_dir: PathBuf,
    /// Started in Steam library mode (`temp_dir` is the sim dir inside the install)
    steam: bool,
    /// Unix time in ms, kept here so the window can get it back after a page reload
    started_at: i64,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct StartGameResponse {
    pub path: String,
    pub needs_discord_restart: bool,
    pub started_at: i64,
}

#[derive(Debug, Serialize)]
pub struct RunningGameInfo {
    pub id: String,
    pub started_at: i64,
}

/// State to track all running game processes
struct AppState {
    running_games: Mutex<HashMap<String, RunningGame>>,
    /// Steam library mode installs, by Discord game ID
    steam_installs: Mutex<HashMap<String, SteamInstall>>,
    /// Games being started or stopped right now (see BusyGame)
    busy_games: Mutex<HashSet<String>>,
    /// Update found by check_update, installed by install_update
    pending_update: Mutex<Option<Update>>,
}

/// Marks a game as being started or stopped until dropped. Both touch the game's
/// folder and Steam install, so a second start or stop of the same game in the
/// meantime is refused instead of undoing what the first one is doing.
struct BusyGame<'a> {
    state: &'a AppState,
    game_id: String,
}

impl<'a> BusyGame<'a> {
    fn mark(state: &'a AppState, game_id: &str) -> Result<Self, String> {
        let mut busy = state.busy_games.lock().map_err(|e| e.to_string())?;
        if !busy.insert(game_id.to_string()) {
            return Err("This game is starting or stopping, try again in a moment".to_string());
        }
        Ok(BusyGame {
            state,
            game_id: game_id.to_string(),
        })
    }
}

impl Drop for BusyGame<'_> {
    fn drop(&mut self) {
        if let Ok(mut busy) = self.state.busy_games.lock() {
            busy.remove(&self.game_id);
        }
    }
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Executable {
    pub name: String,
    #[serde(default)]
    pub os: Option<String>,
    #[serde(default)]
    pub is_launcher: bool,
    /// Command line Discord also checks for this executable (e.g. "-game garrysmod")
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub arguments: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ThirdPartySku {
    pub distributor: String,
    #[serde(default, deserialize_with = "string_or_number")]
    pub id: Option<String>,
}

/// Discord sends IDs as strings; a number is read too instead of dropping the game
fn string_or_number<'de, D: serde::Deserializer<'de>>(deserializer: D) -> Result<Option<String>, D::Error> {
    Ok(match Option::<serde_json::Value>::deserialize(deserializer)? {
        Some(serde_json::Value::String(id)) => Some(id),
        Some(serde_json::Value::Number(id)) => Some(id.to_string()),
        _ => None,
    })
}

/// Read the games one by one, so a single entry in an unexpected shape is skipped
/// instead of failing the whole list
fn parse_games(entries: Vec<serde_json::Value>) -> Vec<Game> {
    let total = entries.len();
    let games: Vec<Game> = entries
        .into_iter()
        .filter_map(|entry| serde_json::from_value(entry).ok())
        .collect();
    if games.len() < total {
        eprintln!("Warning: skipped {} games list entries that could not be read", total - games.len());
    }
    games
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Game {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub icon_hash: Option<String>,
    #[serde(default)]
    pub executables: Option<Vec<Executable>>,
    #[serde(default)]
    pub aliases: Vec<String>,
    #[serde(default)]
    pub third_party_skus: Option<Vec<ThirdPartySku>>,
}

impl Game {
    fn has_executables(&self) -> bool {
        self.executables.as_ref().map_or(false, |execs| !execs.is_empty())
    }

    fn has_steam_sku(&self) -> bool {
        self.third_party_skus.as_ref().map_or(false, |skus| {
            skus.iter().any(|sku| sku.distributor == "steam" && sku.id.is_some())
        })
    }
}

#[derive(Debug, Serialize, Deserialize)]
struct CacheData {
    timestamp: i64,
    games: Vec<Game>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct FetchGamesResponse {
    pub games: Vec<Game>,
    pub from_cache: bool,
    /// Why the list couldn't be downloaded, when an expired cache was used instead
    /// (offline, Discord down, rate limited...). Its date (Unix milliseconds) is in `cached_at`.
    pub fetch_error: Option<String>,
    pub cached_at: Option<i64>,
}

fn get_cache_path() -> Option<PathBuf> {
    dirs::cache_dir().map(|p| p.join(CACHE_FILE_NAME))
}

fn read_cache() -> Option<CacheData> {
    let cache_path = get_cache_path()?;
    let content = fs::read_to_string(&cache_path).ok()?;
    serde_json::from_str(&content).ok()
}

/// Same shape as CacheData, borrowing the games instead of copying the whole list
#[derive(Serialize)]
struct CacheDataRef<'a> {
    timestamp: i64,
    games: &'a [Game],
}

fn write_cache(games: &[Game]) -> Result<(), String> {
    let cache_path = get_cache_path().ok_or("Could not determine cache directory")?;
    let cache_data = CacheDataRef {
        timestamp: now_millis(),
        games,
    };
    let content = serde_json::to_string(&cache_data).map_err(|e| e.to_string())?;
    fs::write(&cache_path, content).map_err(|e| e.to_string())?;
    // An older cache format is no longer read
    if let Some(dir) = cache_path.parent() {
        for name in OLD_CACHE_FILE_NAMES {
            let _ = fs::remove_file(dir.join(name));
        }
    }
    Ok(())
}

fn is_cache_valid(cache: &CacheData) -> bool {
    now_millis() - cache.timestamp < CACHE_EXPIRY_MILLIS
}

// Favorites functions
fn get_favorites_path() -> Option<PathBuf> {
    dirs::config_dir().map(|p| p.join("disactivity").join(FAVORITES_FILE_NAME))
}

fn read_favorites() -> HashSet<String> {
    let Some(path) = get_favorites_path() else {
        return HashSet::new();
    };

    let Ok(content) = fs::read_to_string(&path) else {
        return HashSet::new();
    };

    serde_json::from_str(&content).unwrap_or_default()
}

fn write_favorites(favorites: &HashSet<String>) -> Result<(), String> {
    let path = get_favorites_path().ok_or("Could not determine config directory")?;

    // Ensure parent directory exists
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }

    let content = serde_json::to_string(favorites).map_err(|e| e.to_string())?;
    fs::write(&path, content).map_err(|e| e.to_string())?;
    Ok(())
}

/// Short reason for a failed list download: "network", "timeout", "parse" or
/// "status:<code>". The frontend turns it into a sentence (describeFetchError in
/// App.tsx); the full reqwest error only goes to the log.
fn fetch_error_code(e: reqwest::Error) -> String {
    eprintln!("Warning: games list download failed: {}", e);
    if e.is_timeout() {
        "timeout".to_string()
    } else if e.is_decode() {
        "parse".to_string()
    } else if let Some(status) = e.status() {
        format!("status:{}", status.as_u16())
    } else {
        "network".to_string()
    }
}

async fn fetch_from_api() -> Result<Vec<Game>, String> {
    // Without timeouts a stalled connection leaves the app on the loading screen forever.
    // Not a total timeout: the list is several MB and a slow link still gets it.
    let client = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(15))
        .read_timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(|e| e.to_string())?;
    let response_games = client
        .get(DISCORD_GAMES_API_URL)
        .header("User-Agent", "DisactivitySteam/1.0.0")
        .send()
        .await
        .map_err(fetch_error_code)?;

    if !response_games.status().is_success() {
        eprintln!("Warning: games list download failed: {}", response_games.status());
        return Err(format!("status:{}", response_games.status().as_u16()));
    }

    let mut games = parse_games(response_games.json().await.map_err(fetch_error_code)?);

    // Non-games are optional: a failure here must not discard the games list
    match fetch_non_games(&client).await {
        Ok(non_games) => games.extend(non_games),
        Err(e) => eprintln!("Warning: {}", e),
    }

    // Games without executables can still run in Steam mode
    games.retain(|game| game.has_executables() || game.has_steam_sku());
    Ok(games)
}

async fn fetch_non_games(client: &reqwest::Client) -> Result<Vec<Game>, String> {
    let response = client
        .get(DISCORD_NON_GAMES_API_URL)
        .header("User-Agent", "DisactivitySteam/1.0.0")
        .send()
        .await
        .map_err(|e| format!("Failed to fetch non-games: {}", e))?;

    if !response.status().is_success() {
        return Err(format!("Non-games API returned status: {}", response.status()));
    }

    response
        .json()
        .await
        .map(parse_games)
        .map_err(|e| format!("Failed to parse non-games response: {}", e))
}

#[tauri::command]
async fn fetch_games(force_refresh: bool) -> Result<FetchGamesResponse, String> {
    // Check cache first if not forcing refresh. Read once: an expired one is still the
    // fallback below.
    let cache = match if force_refresh { None } else { read_cache() } {
        Some(cache) if is_cache_valid(&cache) => {
            return Ok(FetchGamesResponse {
                cached_at: Some(cache.timestamp),
                games: cache.games,
                from_cache: true,
                fetch_error: None,
            });
        }
        cache => cache,
    };

    // Fetch from API. On startup, an expired cache beats an empty list when Discord
    // can't be reached; a manual refresh reports the error and keeps the current list.
    let games = match fetch_from_api().await {
        Ok(games) => games,
        Err(e) => {
            if let Some(cache) = cache {
                return Ok(FetchGamesResponse {
                    cached_at: Some(cache.timestamp),
                    games: cache.games,
                    from_cache: true,
                    fetch_error: Some(e),
                });
            }
            return Err(e);
        }
    };

    // Write to cache
    if let Err(e) = write_cache(&games) {
        eprintln!("Warning: Failed to write cache: {}", e);
    }

    Ok(FetchGamesResponse {
        games,
        from_cache: false,
        fetch_error: None,
        cached_at: None,
    })
}

/// Select the best executable for win32 platform
/// Filters by os == "win32", excludes paths starting with ">", prefers the game over
/// its launcher, and then picks the shortest path
fn select_best_executable(executables: &[Executable]) -> Option<&Executable> {
    executables
        .iter()
        .filter(|exe| {
            // Must be win32
            exe.os.as_deref() == Some("win32")
            // Must not start with ">" (which indicates "starts with" pattern)
            && !exe.name.starts_with('>')
        })
        .min_by_key(|exe| {
            // Launchers are not detected as the game, so they go last; then pick the
            // one with fewest path separators, then shortest length
            let separators = exe.name.matches('/').count() + exe.name.matches('\\').count();
            (exe.is_launcher, separators, exe.name.len())
        })
}

/// Split a command line into arguments: spaces separate them, double quotes group them
fn split_arguments(line: &str) -> Vec<String> {
    let mut args = Vec::new();
    let mut current = String::new();
    let mut quoted = false;
    let mut started = false;
    for c in line.chars() {
        match c {
            '"' => {
                quoted = !quoted;
                started = true;
            }
            c if c.is_whitespace() && !quoted => {
                if started {
                    args.push(std::mem::take(&mut current));
                    started = false;
                }
            }
            c => {
                current.push(c);
                started = true;
            }
        }
    }
    if started {
        args.push(current);
    }
    args
}

/// Create the directory structure and place the slave executable
fn setup_game_executable(game_id: &str, exe_path: &str) -> Result<(PathBuf, PathBuf), String> {
    // Get system temp directory
    #[cfg(not(target_os = "linux"))]
    let temp_base = std::env::temp_dir().join("disactivity").join(game_id);
    // A sandboxed Discord has its own, see linux.rs
    #[cfg(target_os = "linux")]
    let temp_base = linux::games_dir()?.join(game_id);

    // Parse the executable path and create directory structure
    // exe_path might be something like "path/to/game.exe" or just "game.exe"
    let exe_path_normalized = exe_path.replace('\\', "/");
    let path_parts: Vec<&str> = exe_path_normalized.split('/').collect();

    // Create the full path including directories. Only plain folder names: ".." or a
    // drive ("C:") would put the exe outside the folder that is removed when it stops.
    let plain = |part: &str| !part.is_empty() && part != "." && part != ".." && !part.contains(':');
    let mut full_dir = temp_base.clone();
    for part in &path_parts[..path_parts.len().saturating_sub(1)] {
        if plain(*part) {
            full_dir = full_dir.join(part);
        }
    }

    // Create all directories
    fs::create_dir_all(&full_dir).map_err(|e| format!("Failed to create directories: {}", e))?;

    // Get the executable filename
    let exe_filename = path_parts.last().copied().filter(|name| plain(*name)).ok_or("Invalid executable path")?;
    let final_exe_path = full_dir.join(exe_filename);

    // Write the slave executable
    fs::write(&final_exe_path, SLAVE_EXE)
        .map_err(|e| format!("Failed to write executable: {}", e))?;
    #[cfg(target_os = "linux")]
    linux::make_executable(&final_exe_path).map_err(|e| format!("Failed to write executable: {}", e))?;

    Ok((temp_base, final_exe_path))
}

/// Clean up a game's temp directory
fn cleanup_game(temp_dir: &PathBuf) -> Result<(), String> {
    if temp_dir.exists() {
        fs::remove_dir_all(temp_dir).map_err(|e| format!("Failed to cleanup: {}", e))?;
    }
    Ok(())
}

// --- Steam library mode ---
//
// Discord links games without registered executables through the Steam library: a
// process running from <library>/steamapps/common/<installdir> is mapped to the Steam
// app via its appmanifest, as long as the app is listed in libraryfolders.vdf, and from
// there to the Discord app via `third_party_skus`. Discord reads that list on startup,
// so it must be restarted after a new app is listed. Neither Steam running nor owning
// the game is required.

/// A game's Steam install used by Steam library mode. A fake one (manifest +
/// libraryfolders.vdf entry) is kept while the game is a favorite or running, and once it
/// ran, until the app closes: listing it again later would need another Discord restart.
#[derive(Debug, Serialize, Deserialize, Clone)]
struct SteamInstall {
    game_dir: PathBuf,
    /// Fake appmanifest we wrote (None when the game is really installed)
    manifest: Option<PathBuf>,
    /// Its content, to write it again if Steam removes it
    #[serde(default)]
    manifest_content: Option<String>,
    /// libraryfolders.vdf and the app ID we added to it
    vdf_entry: Option<(PathBuf, String)>,
    /// Whether we created `game_dir` (then it is removed with the install)
    created_dir: bool,
    favorite: bool,
    running: bool,
    /// Ran during this session
    #[serde(default)]
    played: bool,
}

/// libraryfolders.vdf is shared by every running game, so edits are serialized
static VDF_LOCK: Mutex<()> = Mutex::new(());

/// Steam install folder: the current user's entry first, then the machine-wide one
/// written by the installer (the user entry can be missing, e.g. for another account)
#[cfg(windows)]
fn steam_root() -> Option<PathBuf> {
    use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
    use winreg::RegKey;

    let from_user = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey("Software\\Valve\\Steam")
        .and_then(|key| key.get_value::<String, _>("SteamPath"));
    let from_machine = RegKey::predef(HKEY_LOCAL_MACHINE)
        .open_subkey("SOFTWARE\\WOW6432Node\\Valve\\Steam")
        .and_then(|key| key.get_value::<String, _>("InstallPath"));
    [from_user.ok(), from_machine.ok()]
        .into_iter()
        .flatten()
        .map(PathBuf::from)
        .find(|path| path.join("steamapps").is_dir())
}

#[cfg(target_os = "linux")]
fn steam_root() -> Option<PathBuf> {
    linux::steam_root()
}

/// Split a `"key"<tab><tab>"value"` VDF line into (key, value)
fn vdf_pair(line: &str) -> Option<(&str, &str)> {
    let parts: Vec<&str> = line.trim().split('"').collect();
    if parts.len() >= 5 {
        Some((parts[1], parts[3]))
    } else {
        None
    }
}

/// Values of every `"key" "value"` line in a VDF/ACF file
fn vdf_values(content: &str, key: &str) -> Vec<String> {
    content
        .lines()
        .filter_map(vdf_pair)
        .filter(|(k, _)| k.eq_ignore_ascii_case(key))
        .map(|(_, v)| v.replace("\\\\", "\\"))
        .collect()
}

/// Compare Windows paths regardless of slashes and case ("c:/program files (x86)/steam"
/// in the registry vs "C:\\Program Files (x86)\\Steam" in the VDF)
fn normalize_path(path: &str) -> String {
    path.replace("\\\\", "/").replace('\\', "/").trim_end_matches('/').to_lowercase()
}

fn libraryfolders_path() -> Option<PathBuf> {
    Some(steam_root()?.join("steamapps").join("libraryfolders.vdf"))
}

/// All Steam library roots (the folders that contain `steamapps`), main install first
fn steam_libraries() -> Vec<PathBuf> {
    let Some(root) = steam_root() else {
        return Vec::new();
    };
    let mut libraries = vec![root];
    if let Some(content) = libraryfolders_path().and_then(|p| fs::read_to_string(p).ok()) {
        for path in vdf_values(&content, "path") {
            if !libraries.iter().any(|l| normalize_path(&l.to_string_lossy()) == normalize_path(&path)) {
                libraries.push(PathBuf::from(path));
            }
        }
    }
    libraries.retain(|l| l.join("steamapps").is_dir());
    libraries
}

/// Line indexes of the opening and closing braces of the "apps" block of `library`
fn vdf_apps_block(lines: &[&str], library: &Path) -> Option<(usize, usize)> {
    let target = normalize_path(&library.to_string_lossy());
    let path_idx = lines.iter().position(|line| {
        vdf_pair(line).map_or(false, |(k, v)| k == "path" && normalize_path(v) == target)
    })?;
    let apps_idx = path_idx + lines[path_idx..].iter().position(|l| l.trim() == "\"apps\"")?;
    let open_idx = apps_idx + lines[apps_idx..].iter().position(|l| l.trim() == "{")?;
    let close_idx = open_idx + lines[open_idx..].iter().position(|l| l.trim() == "}")?;
    Some((open_idx, close_idx))
}

/// Add the app to the library's "apps" list. Returns false if it was already listed.
fn vdf_add_app(vdf: &Path, library: &Path, app_id: &str) -> Result<bool, String> {
    let _guard = VDF_LOCK.lock().map_err(|e| e.to_string())?;
    let content = fs::read_to_string(vdf)
        .map_err(|e| format!("Failed to read libraryfolders.vdf: {}", e))?;
    let lines: Vec<&str> = content.split('\n').collect();
    let (open_idx, close_idx) = vdf_apps_block(&lines, library)
        .ok_or("Steam library not found in libraryfolders.vdf")?;

    if lines[open_idx..close_idx]
        .iter()
        .any(|l| vdf_pair(l).map_or(false, |(k, _)| k == app_id))
    {
        return Ok(false);
    }

    let entry = format!("\t\t\t\"{}\"\t\t\"0\"", app_id);
    let mut new_lines = lines.clone();
    new_lines.insert(open_idx + 1, &entry);
    fs::write(vdf, new_lines.join("\n"))
        .map_err(|e| format!("Failed to write libraryfolders.vdf: {}", e))?;
    Ok(true)
}

/// Remove an app entry previously added by `vdf_add_app`
fn vdf_remove_app(vdf: &Path, app_id: &str) -> Result<(), String> {
    let _guard = VDF_LOCK.lock().map_err(|e| e.to_string())?;
    let content = fs::read_to_string(vdf).map_err(|e| e.to_string())?;
    let entry = format!("\"{}\"\t\t\"0\"", app_id);
    let mut lines: Vec<&str> = content.split('\n').collect();
    if let Some(idx) = lines.iter().position(|l| l.trim() == entry) {
        lines.remove(idx);
        fs::write(vdf, lines.join("\n")).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Folder name for a fake install, derived from the game name
fn fake_install_dir(game_name: &str, app_id: &str) -> String {
    let name: String = game_name
        .chars()
        .filter(|c| c.is_alphanumeric() || matches!(c, ' ' | '-' | '_' | '.'))
        .collect();
    let name = name.trim().trim_end_matches('.').to_string();
    if name.is_empty() {
        format!("disactivity_{}", app_id)
    } else {
        name
    }
}

fn steam_sessions_path() -> Option<PathBuf> {
    dirs::config_dir().map(|p| p.join("disactivity").join(STEAM_SESSIONS_FILE_NAME))
}

/// Persist the fake installs, so a crash can be cleaned up on next launch
fn save_steam_installs(installs: &HashMap<String, SteamInstall>) {
    let Some(path) = steam_sessions_path() else {
        return;
    };
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(content) = serde_json::to_string(installs) {
        let _ = fs::write(path, content);
    }
}

fn undo_steam_install(install: &SteamInstall) {
    if install.created_dir {
        let _ = cleanup_game(&install.game_dir);
    } else {
        let _ = cleanup_game(&install.game_dir.join(STEAM_SIM_DIR_NAME));
    }
    if let Some(manifest) = &install.manifest {
        let _ = fs::remove_file(manifest);
    }
    if let Some((vdf, app_id)) = &install.vdf_entry {
        let _ = vdf_remove_app(vdf, app_id);
    }
}

#[cfg(windows)]
/// Normalized form of a Windows path for comparisons: the long form of an existing path
/// (%TEMP% can be a short 8.3 path, C:\Users\NAME~1\..., in one process and the long one
/// in another), backslashes, lower case
fn path_key(path: &Path) -> String {
    let path = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    path.to_string_lossy().trim_start_matches(r"\\?\").replace('/', "\\").to_lowercase()
}

#[cfg(windows)]
/// Kill processes by ID, for leftovers that can't be taken over
fn kill_pids(pids: &[u32]) {
    if pids.is_empty() {
        return;
    }
    let mut command = Command::new("taskkill");
    command.arg("/F");
    for pid in pids {
        command.args(["/PID", &pid.to_string()]);
    }
    let _ = command.creation_flags(CREATE_NO_WINDOW).output();
    // The exes stay locked for a moment after their process ends
    std::thread::sleep(std::time::Duration::from_millis(500));
}

#[cfg(windows)]
/// Take over the games a session that did not exit cleanly left running (the app was
/// killed, crashed or replaced while games ran): they keep running and show up as
/// running in the window, with their real start time. What no game runs from anymore
/// (temp folders, fake Steam installs) is undone, like before. Single-instance rules out
/// another Disactivity using these folders. Runs before the window opens: in the
/// background it could get in the way of a game started right away.
fn adopt_stale_games(state: &AppState) {
    let mut installs: HashMap<String, SteamInstall> = steam_sessions_path()
        .and_then(|p| fs::read_to_string(p).ok())
        .and_then(|content| serde_json::from_str(&content).ok())
        .unwrap_or_default();
    let temp_base = std::env::temp_dir().join("disactivity");
    if !temp_base.exists() && installs.is_empty() {
        return;
    }

    let prefix = format!("{}\\", path_key(&temp_base).trim_end_matches('\\'));

    // Fake games: processes inside the temp folder, or Steam library mode sims. Only a
    // rough filter here; the paths are checked below in their long form.
    let script = r#"
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Get-Process | ForEach-Object {
    $p = $_.Path
    if ($p -and ($p -like '*\disactivity\*' -or [IO.Path]::GetFileName($p) -ieq $env:DISACTIVITY_SIM)) {
        "$($_.Id)`t$p"
    }
}
"#;
    let listed = Command::new("powershell.exe")
        .args(["-NoProfile", "-NonInteractive", "-Command", script])
        .env("DISACTIVITY_SIM", STEAM_SIM_EXE_NAME)
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map(|output| String::from_utf8_lossy(&output.stdout).to_string())
        .unwrap_or_default();

    let mut adopted: HashMap<String, RunningGame> = HashMap::new();
    let mut kept_installs: HashMap<String, SteamInstall> = HashMap::new();
    let mut leftovers = Vec::new();
    for line in listed.lines() {
        let Some((pid, path)) = line.trim().split_once('\t') else {
            continue;
        };
        let Ok(pid) = pid.trim().parse::<u32>() else {
            continue;
        };
        let key = path_key(Path::new(path));
        let in_temp = key.starts_with(prefix.as_str());
        let is_sim = Path::new(path)
            .file_name()
            .is_some_and(|name| name.to_string_lossy().eq_ignore_ascii_case(STEAM_SIM_EXE_NAME));
        // Anything else only matched the rough filter: not ours, never touched
        if !in_temp && !is_sim {
            continue;
        }
        // (game ID, folder removed when it stops, Steam library mode)
        let game = match key.strip_prefix(prefix.as_str()) {
            Some(rest) => rest
                .split('\\')
                .next()
                .filter(|id| !id.is_empty())
                .map(|id| (id.to_string(), temp_base.join(id), false)),
            None => installs
                .iter()
                .find(|(_, install)| {
                    let sim = install.game_dir.join(STEAM_SIM_DIR_NAME).join(STEAM_SIM_EXE_NAME);
                    install.running && path_key(&sim) == key
                })
                .map(|(id, install)| (id.clone(), install.game_dir.join(STEAM_SIM_DIR_NAME), true)),
        };
        // One process per game: a second one is a leftover too
        let process = game
            .as_ref()
            .filter(|(id, _, _)| !adopted.contains_key(id))
            .and_then(|_| AdoptedProcess::open(pid));
        let (Some((id, temp_dir, steam)), Some(process)) = (game, process) else {
            leftovers.push(pid);
            continue;
        };
        if steam {
            if let Some(install) = installs.remove(&id) {
                // The window registers the favorites again
                kept_installs.insert(id.clone(), SteamInstall { favorite: false, ..install });
            }
        }
        let started_at = process.started_at().unwrap_or_else(|| now_millis());
        adopted.insert(
            id,
            RunningGame {
                process: GameProcess::Adopted(process),
                temp_dir,
                steam,
                started_at,
            },
        );
    }
    kill_pids(&leftovers);

    for install in installs.values() {
        undo_steam_install(install);
    }
    save_steam_installs(&kept_installs);
    // Folders of games that no longer run
    if adopted.values().all(|game| game.steam) {
        let _ = fs::remove_dir_all(&temp_base);
    } else if let Ok(entries) = fs::read_dir(&temp_base) {
        for entry in entries.flatten() {
            let id = entry.file_name().to_string_lossy().to_lowercase();
            if !adopted.get(&id).is_some_and(|game| !game.steam) {
                let _ = fs::remove_dir_all(entry.path());
            }
        }
    }

    if let Ok(mut running) = state.running_games.lock() {
        running.extend(adopted);
    }
    if let Ok(mut steam_installs) = state.steam_installs.lock() {
        steam_installs.extend(kept_installs);
    }
}

/// Find a real install (or started download) of any of the game's Steam apps
fn find_real_steam_install(libraries: &[PathBuf], steam_app_ids: &[String]) -> Option<PathBuf> {
    steam_app_ids.iter().find_map(|id| {
        libraries.iter().find_map(|library| {
            let steamapps = library.join("steamapps");
            let content =
                fs::read_to_string(steamapps.join(format!("appmanifest_{}.acf", id))).ok()?;
            let installdir = vdf_values(&content, "installdir").into_iter().next()?;
            // A folder name, never a path that leads out of steamapps\common
            if installdir.is_empty() || installdir.contains(['/', '\\']) || installdir.contains("..") {
                return None;
            }
            Some(steamapps.join("common").join(installdir))
        })
    })
}

/// Create the fake install for a game: appmanifest + entry in libraryfolders.vdf.
/// A real install is used as is, without touching Steam's files.
fn create_steam_install(game_name: &str, steam_app_ids: &[String]) -> Result<SteamInstall, String> {
    let libraries = steam_libraries();
    let vdf = libraryfolders_path().filter(|p| p.exists());
    let (Some(main_library), Some(vdf)) = (libraries.first(), vdf) else {
        return Err("Steam is not installed".to_string());
    };
    let app_id = steam_app_ids.first().ok_or("This game has no Steam app ID")?;

    let mut install = SteamInstall {
        game_dir: PathBuf::new(),
        manifest: None,
        manifest_content: None,
        vdf_entry: None,
        created_dir: false,
        favorite: false,
        running: false,
        played: false,
    };

    if let Some(dir) = find_real_steam_install(&libraries, steam_app_ids) {
        install.game_dir = dir;
        return Ok(install);
    }

    let installdir = fake_install_dir(game_name, app_id);
    let steamapps = main_library.join("steamapps");
    let manifest = steamapps.join(format!("appmanifest_{}.acf", app_id));
    // StateFlags 4 = fully installed. For a game the user owns, Steam still sees an
    // outdated build and wants to update it, so AutoUpdateBehavior 1 ("only update this
    // game when I launch it") keeps it from downloading anything in the background.
    let content = format!(
        "\"AppState\"\n{{\n\t\"appid\"\t\t\"{}\"\n\t\"universe\"\t\t\"1\"\n\t\"name\"\t\t\"{}\"\n\t\"StateFlags\"\t\t\"4\"\n\t\"installdir\"\t\t\"{}\"\n\t\"AutoUpdateBehavior\"\t\t\"1\"\n}}\n",
        app_id,
        game_name.replace('"', ""),
        installdir
    );
    fs::write(&manifest, &content).map_err(|e| format!("Failed to write appmanifest: {}", e))?;
    install.manifest = Some(manifest);
    install.manifest_content = Some(content);

    install.game_dir = steamapps.join("common").join(&installdir);
    // Keep a pre-existing folder (e.g. left by an uninstall), only remove ours
    install.created_dir = !install.game_dir.exists();

    match vdf_add_app(&vdf, main_library, app_id) {
        Ok(true) => install.vdf_entry = Some((vdf.clone(), app_id.clone())),
        Ok(false) => {}
        Err(e) => {
            undo_steam_install(&install);
            return Err(e);
        }
    }
    Ok(install)
}

/// Make sure the game has a Steam install, creating a fake one if needed.
/// Returns its directory and whether Discord must be restarted to see it.
fn ensure_steam_install(
    state: &AppState,
    game_id: &str,
    game_name: &str,
    steam_app_ids: &[String],
    mark: impl FnOnce(&mut SteamInstall),
) -> Result<(PathBuf, bool), String> {
    let mut installs = state.steam_installs.lock().map_err(|e| e.to_string())?;
    let newly_listed = match installs.get_mut(game_id) {
        Some(install) => {
            mark(install);
            false
        }
        None => {
            let mut install = create_steam_install(game_name, steam_app_ids)?;
            let newly_listed = install.vdf_entry.is_some();
            mark(&mut install);
            installs.insert(game_id.to_string(), install);
            newly_listed
        }
    };
    let game_dir = installs[game_id].game_dir.clone();
    save_steam_installs(&installs);
    Ok((game_dir, newly_listed))
}

/// Drop one reason to keep the install; undo it when it is not a favorite, not running
/// and did not run during this session
fn release_steam_install(state: &AppState, game_id: &str, unmark: impl FnOnce(&mut SteamInstall)) {
    let Ok(mut installs) = state.steam_installs.lock() else {
        return;
    };
    let Some(install) = installs.get_mut(game_id) else {
        return;
    };
    unmark(install);
    if !install.favorite && !install.running && !install.played {
        if let Some(install) = installs.remove(game_id) {
            undo_steam_install(&install);
        }
    }
    save_steam_installs(&installs);
}

fn slave_command(exe_path: &Path, hide_window: bool) -> Command {
    #[cfg(target_os = "linux")]
    let mut command = linux::slave_command(exe_path);
    #[cfg(not(target_os = "linux"))]
    let mut command = Command::new(exe_path);
    if hide_window {
        command.env(SLAVE_HIDE_WINDOW_ENV, "1");
    }
    command
}

/// Steam rewrites libraryfolders.vdf (and may drop unknown manifests) when it installs
/// or updates something. Put back what the kept installs need.
fn repair_steam_installs(state: &AppState) {
    let Ok(installs) = state.steam_installs.lock() else {
        return;
    };
    for install in installs.values() {
        if let (Some(manifest), Some(content)) = (&install.manifest, &install.manifest_content) {
            if !manifest.exists() {
                let _ = fs::write(manifest, content);
            }
        }
        // The library is the folder above steamapps, where the manifest lives
        let library = install.manifest.as_ref().and_then(|m| m.parent()).and_then(Path::parent);
        if let (Some((vdf, app_id)), Some(library)) = (&install.vdf_entry, library) {
            let _ = vdf_add_app(vdf, library, app_id);
        }
    }
}

// PowerShell scripts for Windows notifications (see each file for details)
#[cfg(windows)]
const NOTIFY_SCRIPT: &str = include_str!("../scripts/notify.ps1");
#[cfg(windows)]
const NOTIFICATION_SECONDS: u32 = 7;
#[cfg(windows)]
const NOTIFICATION_SHORTCUT_SCRIPT: &str = include_str!("../scripts/notification-shortcut.ps1");

#[cfg(windows)]
/// PowerShell command for one of the bundled scripts, written to the config dir and run
/// without a console window
fn powershell_command(name: &str, script: &str) -> Result<Command, String> {
    let dir = dirs::config_dir()
        .ok_or("Could not determine config directory")?
        .join("disactivity")
        .join("scripts");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(name);
    // Written only when it changed: rewriting it could cut it short under a PowerShell
    // that is still starting to read it (two notifications at once)
    if fs::read_to_string(&path).ok().as_deref() != Some(script) {
        fs::write(&path, script).map_err(|e| e.to_string())?;
    }

    let mut command = Command::new("powershell.exe");
    command
        .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File"])
        .arg(path)
        .creation_flags(CREATE_NO_WINDOW);
    Ok(command)
}

#[cfg(windows)]
/// Windows only names notifications after a Start menu shortcut tagged with the app ID.
/// The installer creates it; for the portable exe it is created here, in the background.
fn ensure_notification_shortcut(app: &tauri::App) {
    let (Ok(exe), Some(data_dir)) = (std::env::current_exe(), dirs::data_dir()) else {
        return;
    };
    let shortcut = data_dir
        .join("Microsoft\\Windows\\Start Menu\\Programs")
        .join("Disactivity Steam.lnk");
    let app_id = app.config().identifier.clone();

    std::thread::spawn(move || {
        if let Ok(mut command) = powershell_command("notification-shortcut.ps1", NOTIFICATION_SHORTCUT_SCRIPT) {
            let _ = command
                .arg("-Target")
                .arg(&exe)
                .arg("-ShortcutPath")
                .arg(&shortcut)
                .arg("-AppId")
                .arg(&app_id)
                .output();
        }
    });
}

#[cfg(windows)]
/// Windows notification shown for NOTIFICATION_SECONDS, without the default sound (the app
/// plays the sound picked in Settings)
#[tauri::command(async)]
fn show_notification(app: tauri::AppHandle, title: String, body: String) -> Result<(), String> {
    powershell_command("notify.ps1", NOTIFY_SCRIPT)?
        .env("DISACTIVITY_APP_ID", &app.config().identifier)
        .env("DISACTIVITY_TITLE", title)
        .env("DISACTIVITY_BODY", body)
        .env("DISACTIVITY_SECONDS", NOTIFICATION_SECONDS.to_string())
        .spawn()
        .map_err(|e| format!("Failed to show notification: {}", e))?;
    Ok(())
}

/// Set when the window is shown from the tray or a second launch (see keep_hidden_after_login)
static WINDOW_SHOWN_BY_USER: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

fn show_main_window(app: &tauri::AppHandle) {
    WINDOW_SHOWN_BY_USER.store(true, std::sync::atomic::Ordering::SeqCst);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

const TRAY_ID: &str = "main-tray";

/// Tray menu click the window has to handle: "start" or "stop" a game, or toggle the
/// "queue". Sent as the "tray-action" event.
#[derive(Clone, Serialize)]
struct TrayAction {
    action: String,
    game_id: String,
}

/// System tray icon: left click shows the window. The menu starts with Show and Quit;
/// the window replaces it with running games and favorites (update_tray_menu).
fn create_tray(app: &tauri::App) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
    use tauri::Emitter;

    let show = MenuItem::with_id(app, "show", "Show", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &quit])?;

    let mut tray = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip("Disactivity Steam")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| {
            let id = event.id.as_ref();
            let action = match id {
                "show" => return show_main_window(app),
                "quit" => return app.exit(0),
                "queue" => TrayAction { action: "queue".into(), game_id: String::new() },
                _ => match id.split_once(':') {
                    Some((action, game_id)) => TrayAction { action: action.into(), game_id: game_id.into() },
                    None => return,
                },
            };
            let _ = app.emit("tray-action", action);
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

#[derive(Deserialize)]
struct TrayItem {
    id: String,
    text: String,
    enabled: bool,
}

/// Tray menu content, with the texts already translated by the window
#[derive(Deserialize)]
struct TrayMenuData {
    show: String,
    quit: String,
    running_title: String,
    running: Vec<TrayItem>,
    favorites_title: String,
    favorites: Vec<TrayItem>,
    /// "Start queue" or "Stop queue", only when the queue mode is on and has games
    queue: Option<String>,
}

/// Windows menus read "&" as a keyboard shortcut marker
fn menu_text(text: &str) -> String {
    text.replace('&', "&&")
}

#[tauri::command]
fn update_tray_menu(app: tauri::AppHandle, data: TrayMenuData) -> Result<(), String> {
    use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};

    let build = || -> tauri::Result<Menu<tauri::Wry>> {
        let menu = Menu::new(&app)?;
        menu.append(&MenuItem::with_id(&app, "show", menu_text(&data.show), true, None::<&str>)?)?;

        if !data.running.is_empty() {
            menu.append(&PredefinedMenuItem::separator(&app)?)?;
            menu.append(&MenuItem::with_id(&app, "running", menu_text(&data.running_title), false, None::<&str>)?)?;
            for item in &data.running {
                let id = format!("stop:{}", item.id);
                menu.append(&MenuItem::with_id(&app, id, menu_text(&item.text), item.enabled, None::<&str>)?)?;
            }
        }

        if !data.favorites.is_empty() || data.queue.is_some() {
            menu.append(&PredefinedMenuItem::separator(&app)?)?;
        }
        if !data.favorites.is_empty() {
            let favorites = Submenu::with_id(&app, "favorites", menu_text(&data.favorites_title), true)?;
            for item in &data.favorites {
                let id = format!("start:{}", item.id);
                favorites.append(&MenuItem::with_id(&app, id, menu_text(&item.text), item.enabled, None::<&str>)?)?;
            }
            menu.append(&favorites)?;
        }
        if let Some(queue) = &data.queue {
            menu.append(&MenuItem::with_id(&app, "queue", menu_text(queue), true, None::<&str>)?)?;
        }

        menu.append(&PredefinedMenuItem::separator(&app)?)?;
        menu.append(&MenuItem::with_id(&app, "quit", menu_text(&data.quit), true, None::<&str>)?)?;
        Ok(menu)
    };

    let menu = build().map_err(|e| e.to_string())?;
    app.tray_by_id(TRAY_ID)
        .ok_or("Tray icon not found")?
        .set_menu(Some(menu))
        .map_err(|e| e.to_string())
}

// Start with Windows: a value in the current user's Run key. Launched from it, the app
// gets AUTOSTART_ARG and starts hidden in the tray.
const AUTOSTART_ARG: &str = "--autostart";
#[cfg(windows)]
const RUN_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
#[cfg(windows)]
const RUN_VALUE: &str = "Disactivity Steam";

fn launched_by_autostart() -> bool {
    std::env::args().any(|arg| arg == AUTOSTART_ARG)
}

#[cfg(windows)]
fn read_autostart_command() -> Option<String> {
    winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER)
        .open_subkey(RUN_KEY)
        .and_then(|key| key.get_value::<String, _>(RUN_VALUE))
        .ok()
}

#[cfg(windows)]
fn autostart_command() -> Result<String, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    Ok(format!("\"{}\" {}", exe.display(), AUTOSTART_ARG))
}

#[cfg(windows)]
/// The exe an entry written by set_autostart ("<exe>" --autostart) starts
fn autostart_target(command: &str) -> Option<PathBuf> {
    command
        .strip_prefix('"')
        .and_then(|rest| rest.split('"').next())
        .map(PathBuf::from)
}

#[cfg(windows)]
/// The Run entry starts this exe (not another copy of the app, installed or portable)
fn autostart_is_this_exe() -> bool {
    match (read_autostart_command().as_deref().and_then(autostart_target), std::env::current_exe()) {
        (Some(target), Ok(exe)) => same_path(&target, &exe),
        _ => false,
    }
}

#[cfg(windows)]
#[tauri::command]
fn get_autostart() -> bool {
    autostart_is_this_exe()
}

#[cfg(windows)]
/// Turning it on points the entry to this exe. Turning it off removes the entry only when
/// it is this exe's, so another copy of the app keeps its own.
#[tauri::command]
fn set_autostart(enabled: bool) -> Result<(), String> {
    let (key, _) = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER)
        .create_subkey(RUN_KEY)
        .map_err(|e| e.to_string())?;
    if enabled {
        return key.set_value(RUN_VALUE, &autostart_command()?).map_err(|e| e.to_string());
    }
    if !autostart_is_this_exe() {
        return Ok(());
    }
    match key.delete_value(RUN_VALUE) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}

#[cfg(windows)]
/// When this same exe was moved (the portable one), the Run entry points to a path that no
/// longer exists: point it here. Only entries written by set_autostart ("<exe>" --autostart)
/// with this exe's file name are touched, so another copy of the app, or a drive that is
/// only unplugged for now, never takes over the entry.
fn repair_autostart_path() {
    let (Some(command), Ok(exe)) = (read_autostart_command(), std::env::current_exe()) else {
        return;
    };
    let Some(target) = autostart_target(&command) else {
        return;
    };
    let same_name = target.file_name().is_some_and(|name| Some(name) == exe.file_name());
    // A drive that is not plugged in has no root: its copy may come back, so keep the entry
    let drive_present = target.ancestors().last().is_some_and(|root| root.exists());
    if same_name && drive_present && !same_path(&target, &exe) && !target.exists() {
        let _ = set_autostart(true);
    }
}

/// Whether this run was launched by Windows at sign-in, answered once: the window starts
/// the queue then if asked to, and a page reload later doesn't start it again
#[tauri::command]
fn launched_at_login() -> bool {
    static ANSWERED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    launched_by_autostart() && !ANSWERED.swap(true, std::sync::atomic::Ordering::SeqCst)
}

/// Hides the window again after a sign-in launch (a restored maximized state shows it),
/// unless the user already opened it from the tray or by opening the app again. Runs on
/// the main thread, like the tray clicks, so a click can't land between the check and the
/// hide.
#[tauri::command]
fn keep_hidden_after_login(app: tauri::AppHandle) {
    if !launched_by_autostart() {
        return;
    }
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if WINDOW_SHOWN_BY_USER.load(std::sync::atomic::Ordering::SeqCst) {
            return;
        }
        if let Some(window) = handle.get_webview_window("main") {
            let _ = window.hide();
        }
    });
}

/// Start the slave from inside the game's Steam install.
/// Returns the running game and whether Discord must be restarted to see it.
fn start_steam_game(
    state: &AppState,
    game_id: &str,
    game_name: &str,
    steam_app_ids: &[String],
    hide_window: bool,
) -> Result<(RunningGame, bool), String> {
    #[cfg(target_os = "linux")]
    if let Some(game) = linux::start_private_steam_game(game_id, game_name, steam_app_ids)? {
        return Ok((game, false));
    }

    let (game_dir, needs_discord_restart) =
        ensure_steam_install(state, game_id, game_name, steam_app_ids, |i| i.running = true)?;

    let sim_dir = game_dir.join(STEAM_SIM_DIR_NAME);
    let exe_path = sim_dir.join(STEAM_SIM_EXE_NAME);
    let process = fs::create_dir_all(&sim_dir)
        .and_then(|_| fs::write(&exe_path, SLAVE_EXE))
        .and_then(|_| {
            #[cfg(target_os = "linux")]
            linux::make_executable(&exe_path)?;
            Ok(())
        })
        .map_err(|e| format!("Failed to write executable: {}", e))
        .and_then(|_| {
            slave_command(&exe_path, hide_window)
                .env(SLAVE_WINDOW_TITLE_ENV, game_name)
                .current_dir(&sim_dir)
                .spawn()
                .map_err(|e| format!("Failed to start process: {}", e))
        });

    match process {
        Ok(process) => {
            // Kept from now on until the app closes (see SteamInstall)
            if let Ok(mut installs) = state.steam_installs.lock() {
                if let Some(install) = installs.get_mut(game_id) {
                    install.played = true;
                }
                save_steam_installs(&installs);
            }
            Ok((
                RunningGame {
                    process: GameProcess::Spawned(process),
                    temp_dir: sim_dir,
                    steam: true,
                    started_at: now_millis(),
                },
                needs_discord_restart,
            ))
        }
        Err(e) => {
            let _ = cleanup_game(&sim_dir);
            release_steam_install(state, game_id, |i| i.running = false);
            Err(e)
        }
    }
}

#[derive(Debug, Deserialize)]
pub struct SteamFavorite {
    pub id: String,
    pub name: String,
    pub steam_app_ids: Vec<String>,
}

/// Keep fake installs for favorite Steam-only games while the app is open, so a single
/// Discord restart covers all of them. Returns whether Discord must be restarted.
#[tauri::command(async)]
fn register_steam_favorites(
    games: Vec<SteamFavorite>,
    state: tauri::State<'_, AppState>,
) -> Result<bool, String> {
    // The library inside Discord's sandbox needs no preparation
    #[cfg(target_os = "linux")]
    if !linux::uses_real_library() {
        return Ok(false);
    }

    let mut needs_discord_restart = false;
    let mut errors = Vec::new();
    for game in &games {
        match ensure_steam_install(&state, &game.id, &game.name, &game.steam_app_ids, |i| {
            i.favorite = true
        }) {
            Ok((_, newly_listed)) => needs_discord_restart |= newly_listed,
            Err(e) => errors.push(format!("{}: {}", game.name, e)),
        }
    }
    if errors.is_empty() {
        Ok(needs_discord_restart)
    } else {
        Err(errors.join("\n"))
    }
}

#[tauri::command]
fn unregister_steam_favorite(game_id: String, state: tauri::State<'_, AppState>) {
    release_steam_install(&state, &game_id, |i| i.favorite = false);
}

#[cfg(windows)]
/// Play a timer sound: a file name from C:\Windows\Media or the full path of a .wav
#[tauri::command]
fn play_sound(sound: String) -> Result<(), String> {
    let path = if Path::new(&sound).is_absolute() {
        PathBuf::from(&sound)
    } else {
        let windows = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".to_string());
        PathBuf::from(windows).join("Media").join(&sound)
    };
    if !path.is_file() {
        return Err(format!("Sound not found: {}", path.display()));
    }
    play_wav(&path)
}

// Large enough for any notification sound, small enough to keep a mistake (e.g. a whole
// album) from being loaded into memory
const MAX_SOUND_FILE_BYTES: u64 = 30 * 1024 * 1024;

/// Bytes of an audio file the web view plays itself (mp3, ogg, m4a...); .wav files and the
/// Windows presets go through play_sound instead
#[tauri::command(async)]
fn read_sound_file(path: String) -> Result<tauri::ipc::Response, String> {
    let size = fs::metadata(&path).map_err(|e| format!("Sound not found: {}", e))?.len();
    if size > MAX_SOUND_FILE_BYTES {
        return Err("This file is too large for a notification sound (max 30 MB)".to_string());
    }
    let bytes = fs::read(&path).map_err(|e| format!("Could not read the sound: {}", e))?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[cfg(windows)]
fn play_wav(path: &Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Media::Audio::{PlaySoundW, SND_ASYNC, SND_FILENAME, SND_NODEFAULT};

    let wide: Vec<u16> = path.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
    let played = unsafe {
        PlaySoundW(wide.as_ptr(), std::ptr::null_mut(), SND_FILENAME | SND_ASYNC | SND_NODEFAULT)
    };
    if played != 0 {
        Ok(())
    } else {
        Err("Could not play this file. Only .wav files are supported".to_string())
    }
}

#[cfg(windows)]
/// Restart the Discord desktop client so it rereads the Steam library list
#[tauri::command(async)]
fn restart_discord() -> Result<(), String> {
    let update_exe = dirs::data_local_dir()
        .ok_or("Could not determine local app data directory")?
        .join("Discord")
        .join("Update.exe");
    if !update_exe.exists() {
        return Err("Discord desktop (stable) not found".to_string());
    }

    let _ = Command::new("taskkill")
        .args(["/IM", "Discord.exe", "/F"])
        .creation_flags(CREATE_NO_WINDOW)
        .output();
    std::thread::sleep(std::time::Duration::from_millis(1500));

    Command::new(update_exe)
        .args(["--processStart", "Discord.exe"])
        .spawn()
        .map_err(|e| format!("Failed to start Discord: {}", e))?;
    Ok(())
}

#[tauri::command(async)]
fn start_game(
    game_id: String,
    game_name: String,
    executables: Vec<Executable>,
    selected_executable: Option<String>,
    // The user's own command line for this game; None uses the one Discord lists
    arguments: Option<String>,
    steam_app_ids: Vec<String>,
    use_steam: bool,
    hide_window: bool,
    state: tauri::State<'_, AppState>,
) -> Result<StartGameResponse, String> {
    let _busy = BusyGame::mark(&state, &game_id)?;
    #[cfg(target_os = "linux")]
    linux::update::remember_start(linux::update::StartedGame {
        game_id: game_id.clone(),
        game_name: game_name.clone(),
        executables: executables.clone(),
        selected_executable: selected_executable.clone(),
        arguments: arguments.clone(),
        steam_app_ids: steam_app_ids.clone(),
        use_steam,
    });

    // Check if game is already running
    {
        let running = state.running_games.lock().map_err(|e| e.to_string())?;
        if running.contains_key(&game_id) {
            return Err("Game is already running".to_string());
        }
    }

    if use_steam {
        let (game, needs_discord_restart) = start_steam_game(&state, &game_id, &game_name, &steam_app_ids, hide_window)?;
        let path = game.temp_dir.to_string_lossy().to_string();
        let started_at = add_running_game(&state, game_id, game)?;
        return Ok(StartGameResponse {
            path,
            needs_discord_restart,
            started_at,
        });
    }

    // Use the selected executable if provided, otherwise auto-select the best one
    let exe_path = if let Some(selected) = selected_executable {
        selected
    } else {
        select_best_executable(&executables)
            .ok_or("No suitable win32 executable found for this game")?
            .name
            .clone()
    };
    let arguments = arguments.unwrap_or_else(|| {
        executables
            .iter()
            .find(|exe| exe.name == exe_path)
            .and_then(|exe| exe.arguments.clone())
            .unwrap_or_default()
    });

    // Setup the executable in temp directory
    let (temp_dir, final_exe_path) = setup_game_executable(&game_id, &exe_path)?;

    // Start the process
    // On Linux Discord compares its rule with the raw command line, where a null byte and
    // not a space separates the arguments: only a single argument can match "-game x"
    let arguments = if cfg!(target_os = "linux") {
        Some(arguments.trim().to_string()).filter(|line| !line.is_empty()).into_iter().collect()
    } else {
        split_arguments(&arguments)
    };
    let process = slave_command(&final_exe_path, hide_window)
        .args(arguments)
        .spawn()
        .map_err(|e| {
            // Cleanup on failure
            let _ = cleanup_game(&temp_dir);
            format!("Failed to start process: {}", e)
        })?;
    #[cfg(target_os = "linux")]
    let process = {
        let mut process = process;
        if let Err(e) = linux::confirm_started(&mut process) {
            let _ = cleanup_game(&temp_dir);
            return Err(e);
        }
        process
    };

    // Store the running game
    let started_at = add_running_game(
        &state,
        game_id,
        RunningGame {
            process: GameProcess::Spawned(process),
            temp_dir,
            steam: false,
            started_at: now_millis(),
        },
    )?;

    Ok(StartGameResponse {
        path: final_exe_path.to_string_lossy().to_string(),
        needs_discord_restart: false,
        started_at,
    })
}

/// Store a started game and return its start time
fn add_running_game(state: &AppState, game_id: String, game: RunningGame) -> Result<i64, String> {
    let started_at = game.started_at;
    let mut running = state.running_games.lock().map_err(|e| e.to_string())?;
    running.insert(game_id, game);
    Ok(started_at)
}

/// Kill a game's process and undo what was created for it
fn end_game(state: &AppState, game_id: &str, mut game: RunningGame) {
    game.process.kill();

    // The exe can stay locked for a moment after the process ends
    if cleanup_game(&game.temp_dir).is_err() {
        std::thread::sleep(std::time::Duration::from_millis(300));
        if let Err(e) = cleanup_game(&game.temp_dir) {
            eprintln!("Warning: {}", e);
        }
    }

    // Steam library mode: the fake install stays until the app closes (see SteamInstall)
    if game.steam {
        release_steam_install(state, game_id, |i| i.running = false);
    }
}

#[tauri::command(async)]
fn stop_game(game_id: String, state: tauri::State<'_, AppState>) -> Result<(), String> {
    let _busy = BusyGame::mark(&state, &game_id)?;

    // Take the game out first, so the lock isn't held while the process is killed
    let game = state.running_games.lock().map_err(|e| e.to_string())?.remove(&game_id);
    if let Some(game) = game {
        end_game(&state, &game_id, game);
    }
    Ok(())
}

/// Games still running, with their start time. Games whose process ended without
/// stop_game (killed in Task Manager, crashed) are cleaned up and left out.
#[tauri::command(async)]
fn get_running_games(state: tauri::State<'_, AppState>) -> Result<Vec<RunningGameInfo>, String> {
    let state: &AppState = &state;
    let mut exited = Vec::new();
    let info = {
        let mut running = state.running_games.lock().map_err(|e| e.to_string())?;
        let mut ended = Vec::new();
        for (id, game) in running.iter_mut() {
            if game.process.has_exited() {
                ended.push(id.clone());
            }
        }
        for id in ended {
            // A game being stopped right now is left to stop_game
            let Ok(busy) = BusyGame::mark(state, &id) else {
                continue;
            };
            if let Some(game) = running.remove(&id) {
                exited.push((id, game, busy));
            }
        }
        running
            .iter()
            .map(|(id, game)| RunningGameInfo {
                id: id.clone(),
                started_at: game.started_at,
            })
            .collect()
    };
    for (id, game, _busy) in exited {
        end_game(state, &id, game);
    }
    Ok(info)
}

#[tauri::command]
fn get_favorites() -> Vec<String> {
    read_favorites().into_iter().collect()
}

#[tauri::command]
fn toggle_favorite(game_id: String) -> Result<bool, String> {
    let mut favorites = read_favorites();
    let is_favorite = if favorites.contains(&game_id) {
        favorites.remove(&game_id);
        false
    } else {
        favorites.insert(game_id);
        true
    };
    write_favorites(&favorites)?;
    Ok(is_favorite)
}

/// Set while the app closes for an update: the games keep running and the new version
/// takes them over when it opens (see adopt_stale_games)
static LEAVING_GAMES_FOR_UPDATE: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

#[cfg(windows)]
fn leave_games_for_update(leave: bool) {
    LEAVING_GAMES_FOR_UPDATE.store(leave, std::sync::atomic::Ordering::SeqCst);
}

/// Stop all running games and cleanup. Skipped when closing for an update: the games,
/// their folders and the Steam installs (with the file that lists them) stay for the
/// new version.
fn cleanup_all_games(state: &AppState) {
    if LEAVING_GAMES_FOR_UPDATE.load(std::sync::atomic::Ordering::SeqCst) {
        return;
    }
    if let Ok(mut running) = state.running_games.lock() {
        for (_, mut game) in running.drain() {
            game.process.kill();
            let _ = cleanup_game(&game.temp_dir);
        }
    }

    // Undo every Steam library mode install, favorites included
    if let Ok(mut installs) = state.steam_installs.lock() {
        for (_, install) in installs.drain() {
            undo_steam_install(&install);
        }
        save_steam_installs(&installs);
    }

    // Also cleanup the base disactivity temp directory if it exists
    #[cfg(not(target_os = "linux"))]
    let temp_bases = [std::env::temp_dir().join("disactivity")];
    #[cfg(target_os = "linux")]
    let temp_bases = linux::all_games_dirs();
    for temp_base in temp_bases {
        if temp_base.exists() {
            let _ = fs::remove_dir_all(&temp_base);
        }
    }
}

// Updates. The installer and the portable exe have separate entries in latest.json: the
// installer uses the default "windows-x86_64", the portable exe the one below.
#[cfg(windows)]
const PORTABLE_UPDATE_TARGET: &str = "windows-x86_64-portable";
#[cfg(windows)]
/// Given to the new exe after a portable update, see finish_portable_update
const UPDATED_ARG: &str = "--updated";
#[cfg(windows)]
/// Replaces the update address (https only), to try an update before releasing it.
/// Downloads are still checked against the public key built into the app.
const UPDATE_ENDPOINT_ENV: &str = "DISACTIVITY_UPDATE_ENDPOINT";

#[cfg(windows)]
/// Registry key where the installer saves the install folder (publisher\product name)
const INSTALL_DIR_KEY: &str = r"Software\K1tsune12\Disactivity Steam";

#[cfg(windows)]
fn same_path(a: &Path, b: &Path) -> bool {
    match (fs::canonicalize(a), fs::canonicalize(b)) {
        (Ok(a), Ok(b)) => a == b,
        _ => a.to_string_lossy().eq_ignore_ascii_case(&b.to_string_lossy()),
    }
}

#[cfg(windows)]
/// Installed means running from the folder the installer saved (per user or per machine)
/// with its uninstall.exe. Anything else is a portable copy, which updates by replacing its
/// own exe, even in a folder that holds another program's uninstall.exe.
fn is_portable() -> bool {
    let Some(dir) = std::env::current_exe().ok().and_then(|exe| exe.parent().map(Path::to_path_buf)) else {
        return false;
    };
    if !dir.join("uninstall.exe").exists() {
        return true;
    }
    let installed_here = [winreg::enums::HKEY_CURRENT_USER, winreg::enums::HKEY_LOCAL_MACHINE]
        .into_iter()
        .filter_map(|root| winreg::RegKey::predef(root).open_subkey(INSTALL_DIR_KEY).ok())
        .filter_map(|key| key.get_value::<String, _>("").ok())
        .any(|installed| same_path(Path::new(installed.trim_matches('"')), &dir));
    !installed_here
}

#[cfg(windows)]
fn exe_with_suffix(exe: &Path, suffix: &str) -> PathBuf {
    let mut name = exe.file_name().unwrap_or_default().to_os_string();
    name.push(suffix);
    exe.with_file_name(name)
}

#[cfg(windows)]
/// Puts a downloaded exe in place of the running one. Windows can rename a running exe
/// but not overwrite it, so the current one becomes <name>.old (deleted by the next
/// launch, see finish_portable_update). On any error the original is put back.
fn replace_exe(exe: &Path, bytes: &[u8]) -> Result<(), String> {
    let old = exe_with_suffix(exe, ".old");
    let new = exe_with_suffix(exe, ".new");
    let _ = fs::remove_file(&old);
    fs::write(&new, bytes).map_err(|e| format!("Could not save the new version next to the app: {}", e))?;
    if let Err(e) = fs::rename(exe, &old) {
        let _ = fs::remove_file(&new);
        return Err(format!("Could not replace the app: {}", e));
    }
    if let Err(e) = fs::rename(&new, exe) {
        let _ = fs::rename(&old, exe);
        let _ = fs::remove_file(&new);
        return Err(format!("Could not replace the app: {}", e));
    }
    Ok(())
}

#[cfg(windows)]
/// Waits for the process that started this one to exit, at most `timeout_ms`. Returns at
/// once if it already exited, including when Windows gave its ID to a newer process.
fn wait_for_parent_exit(pid: u32, timeout_ms: u32) {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{
        GetCurrentProcess, OpenProcess, WaitForSingleObject, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE,
    };
    let creation_time = process_creation_time;

    unsafe {
        let handle = OpenProcess(PROCESS_SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if handle as usize == 0 {
            return;
        }
        // The old app started before this one; a process with its ID that started later
        // only reused the ID after the old app exited
        let is_parent = matches!(
            (creation_time(handle), creation_time(GetCurrentProcess())),
            (Some(theirs), Some(ours)) if theirs < ours
        );
        if is_parent {
            WaitForSingleObject(handle, timeout_ms);
        }
        CloseHandle(handle);
    }
}

#[cfg(windows)]
/// Deletes the exe left by a portable update. When started by the update (UPDATED_ARG
/// followed by the old process ID), first waits for the old process to exit: otherwise
/// the single instance check would hand this launch to the closing app, and nothing
/// would be left running.
fn finish_portable_update() {
    let Ok(exe) = std::env::current_exe() else {
        return;
    };
    let old = exe_with_suffix(&exe, ".old");
    if !old.exists() {
        return;
    }
    let mut args = std::env::args();
    let updated_from = args
        .position(|arg| arg == UPDATED_ARG)
        .map(|_| args.next().and_then(|pid| pid.parse::<u32>().ok()));
    let attempts = match updated_from {
        // The old process leaves the games running for this one, so it exits quickly.
        // The limit only guards against a hung process.
        Some(Some(pid)) => {
            wait_for_parent_exit(pid, 10 * 60 * 1000);
            25
        }
        // Started without the process ID: wait until its exe can be deleted, up to a minute
        Some(None) => 300,
        None => 1,
    };
    for _ in 0..attempts {
        if fs::remove_file(&old).is_ok() {
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(200));
    }
}

#[derive(Serialize)]
struct UpdateInfo {
    version: String,
    current_version: String,
    portable: bool,
}

#[cfg(windows)]
#[tauri::command]
async fn check_update(app: tauri::AppHandle, state: tauri::State<'_, AppState>) -> Result<Option<UpdateInfo>, String> {
    let portable = is_portable();
    let mut builder = app.updater_builder();
    if portable {
        builder = builder.target(PORTABLE_UPDATE_TARGET);
    }
    if let Ok(endpoint) = std::env::var(UPDATE_ENDPOINT_ENV) {
        let url = tauri::Url::parse(&endpoint).map_err(|e| e.to_string())?;
        builder = builder.endpoints(vec![url]).map_err(|e| e.to_string())?;
    }
    // The installer closes the app without the usual exit. The games keep running and the
    // new version takes them over.
    builder = builder.on_before_exit(|| leave_games_for_update(true));

    let update = builder
        .build()
        .map_err(|e| e.to_string())?
        .check()
        .await
        .map_err(|e| e.to_string())?;
    let info = update.as_ref().map(|update| UpdateInfo {
        version: update.version.clone(),
        current_version: update.current_version.clone(),
        portable,
    });
    *state.pending_update.lock().map_err(|e| e.to_string())? = update;
    Ok(info)
}

#[cfg(windows)]
/// Downloads the update found by check_update (its signature is checked by the updater),
/// installs it and restarts. Progress goes to `on_progress` in percent.
#[tauri::command]
async fn install_update(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    on_progress: Channel<u32>,
) -> Result<(), String> {
    let update = state
        .pending_update
        .lock()
        .map_err(|e| e.to_string())?
        .take()
        .ok_or("No update found, check again")?;
    let mut received: u64 = 0;
    let on_chunk = move |chunk: usize, total: Option<u64>| {
        received += chunk as u64;
        if let Some(total) = total.filter(|total| *total > 0) {
            let _ = on_progress.send((received * 100 / total).min(100) as u32);
        }
    };

    if !is_portable() {
        // Runs the installer, which closes this app and opens the new version
        let result = update.download_and_install(on_chunk, || {}).await;
        if result.is_err() {
            // Still open: a normal exit later stops the games again
            leave_games_for_update(false);
        }
        return result.map_err(|e| e.to_string());
    }

    let bytes = update.download(on_chunk, || {}).await.map_err(|e| e.to_string())?;
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    replace_exe(&exe, &bytes)?;
    Command::new(&exe)
        .arg(UPDATED_ARG)
        .arg(std::process::id().to_string())
        .spawn()
        .map_err(|e| format!("Updated, but the new version did not start, open it again: {}", e))?;
    // The games keep running: the new version takes them over
    leave_games_for_update(true);
    app.exit(0);
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(windows)]
    finish_portable_update();
    // WebKitGTK's faster renderer leaves the window blank on some drivers when it runs
    // from an AppImage
    #[cfg(target_os = "linux")]
    if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
    }

    tauri::Builder::default()
        // Must be the first plugin: a second launch only focuses the running app,
        // before its startup could take over or undo the games of this one
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main_window(app)))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        // Remember window size, position and maximized state between launches. Not whether
        // it was visible: the window starts hidden and setup shows it (see below).
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(tauri_plugin_window_state::StateFlags::all() & !tauri_plugin_window_state::StateFlags::VISIBLE)
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState {
            running_games: Mutex::new(HashMap::new()),
            steam_installs: Mutex::new(HashMap::new()),
            busy_games: Mutex::new(HashSet::new()),
            pending_update: Mutex::new(None),
        })
        .setup(|app| {
            // The window is created hidden (tauri.conf.json): shown right away, except when
            // started with Windows, which stays in the tray without a flash of the window.
            // Hidden again in that case: restoring a maximized window state shows it.
            if let Some(window) = app.get_webview_window("main") {
                let _ = if launched_by_autostart() { window.hide() } else { window.show() };
            }
            #[cfg(windows)]
            {
                adopt_stale_games(app.state::<AppState>().inner());
                ensure_notification_shortcut(app);
                create_tray(app)?;
                repair_autostart_path();
            }
            #[cfg(target_os = "linux")]
            linux::setup(app);

            let handle = app.handle().clone();
            std::thread::spawn(move || loop {
                std::thread::sleep(std::time::Duration::from_secs(STEAM_REPAIR_INTERVAL_SECS));
                repair_steam_installs(handle.state::<AppState>().inner());
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            fetch_games,
            start_game,
            stop_game,
            get_running_games,
            get_favorites,
            toggle_favorite,
            #[cfg(windows)]
            restart_discord,
            register_steam_favorites,
            unregister_steam_favorite,
            #[cfg(windows)]
            play_sound,
            read_sound_file,
            #[cfg(windows)]
            show_notification,
            #[cfg(windows)]
            check_update,
            #[cfg(windows)]
            install_update,
            update_tray_menu,
            #[cfg(windows)]
            get_autostart,
            #[cfg(windows)]
            set_autostart,
            launched_at_login,
            keep_hidden_after_login,
            #[cfg(target_os = "linux")]
            linux::desktop::restart_discord,
            #[cfg(target_os = "linux")]
            linux::desktop::play_sound,
            #[cfg(target_os = "linux")]
            linux::desktop::show_notification,
            #[cfg(target_os = "linux")]
            linux::desktop::get_autostart,
            #[cfg(target_os = "linux")]
            linux::desktop::set_autostart,
            #[cfg(target_os = "linux")]
            linux::desktop::tray_available,
            #[cfg(target_os = "linux")]
            linux::desktop::wait_for_discord,
            #[cfg(target_os = "linux")]
            linux::update::check_update,
            #[cfg(target_os = "linux")]
            linux::update::install_update
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            // Cleanup all games when the app exits (window closed or Quit in the tray)
            if let tauri::RunEvent::Exit = event {
                if let Some(state) = app.try_state::<AppState>() {
                    cleanup_all_games(state.inner());
                }
            }
        });
}
