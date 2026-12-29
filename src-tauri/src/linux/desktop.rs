//! Desktop features that Windows has its own code for in lib.rs: tray, start at sign-in,
//! notifications, sounds and restarting Discord.

use std::f32::consts::TAU;
use std::fs;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use tauri::Manager;

use super::{discord_target, installed_flatpak, main_discord_processes, system_command, DiscordTarget};
use crate::{launched_by_autostart, show_main_window, AUTOSTART_ARG, WINDOW_SHOWN_BY_USER};

/// Runs a program on its own: it stays open when the app closes
pub fn spawn_detached(command: &mut Command) -> std::io::Result<()> {
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .process_group(0)
        .spawn()?;
    std::thread::spawn(move || child.wait());
    Ok(())
}

/// The file the user opens: the AppImage, not the program inside it
pub fn app_path() -> Result<PathBuf, String> {
    if let Some(path) = std::env::var_os("APPIMAGE").map(PathBuf::from).filter(|path| path.is_file()) {
        return Ok(path);
    }
    if std::env::var_os("APPDIR").is_some() {
        return Err("Could not find the AppImage file".to_string());
    }
    std::env::current_exe().map_err(|e| e.to_string())
}

/// The app's icon as a file, for the notifications and the sign-in entry
fn icon_path() -> Option<PathBuf> {
    let path = dirs::cache_dir()?.join("disactivity/icon.png");
    if !path.is_file() {
        fs::create_dir_all(path.parent()?).ok()?;
        fs::write(&path, include_bytes!("../../icons/128x128.png")).ok()?;
    }
    Some(path)
}

// --- Tray ---

static TRAY_CREATED: AtomicBool = AtomicBool::new(false);

/// Without the system's tray library the tray code panics: the app then runs without a tray
pub fn create_tray(app: &tauri::App) {
    let created = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| crate::create_tray(app)));
    TRAY_CREATED.store(matches!(created, Ok(Ok(()))), Ordering::SeqCst);
}

/// Whether the desktop shows tray icons: some don't, like Steam's Game Mode or GNOME
/// without an extension, and a hidden window could not be opened from the tray there
fn has_tray() -> bool {
    TRAY_CREATED.load(Ordering::SeqCst)
        && system_command("gdbus")
            .args(["call", "--session", "--dest=org.freedesktop.DBus", "--object-path=/org/freedesktop/DBus"])
            .args(["--method=org.freedesktop.DBus.NameHasOwner", "org.kde.StatusNotifierWatcher"])
            .output()
            .is_ok_and(|output| output.stdout.starts_with(b"(true"))
}

#[tauri::command(async)]
pub fn tray_available() -> bool {
    has_tray()
}

/// WebKitGTK's faster renderer leaves the window blank on some drivers when it runs from an
/// AppImage, but the other one keeps old images behind a see-through window. AMD, as in the
/// Steam Deck, is tested with the faster one. Runs before any thread starts.
pub fn choose_renderer() {
    const DISABLE: &str = "WEBKIT_DISABLE_DMABUF_RENDERER";
    if std::env::var_os(DISABLE).is_some() {
        return;
    }
    let drivers: Vec<PathBuf> = fs::read_dir("/sys/class/drm")
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| fs::read_link(entry.path().join("device/driver")).ok())
        .collect();
    if drivers.is_empty() || !drivers.iter().all(|driver| driver.ends_with("amdgpu")) {
        std::env::set_var(DISABLE, "1");
    }
}

/// Steam's Game Mode opens the app in the size of the screen without scaling it, too small
/// to read on a TV. The Steam Deck's own screen, 800 pixels high, keeps the normal size.
pub fn fit_game_mode(app: &tauri::App) {
    if std::env::var("XDG_CURRENT_DESKTOP").map_or(true, |desktop| desktop != "gamescope") {
        return;
    }
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let webview = window.clone();
    let fit = move |size: tauri::PhysicalSize<u32>| {
        let zoom = (f64::from(size.height) / 800.0).min(f64::from(size.width) / 650.0).clamp(1.0, 3.0);
        let _ = webview.set_zoom(zoom);
    };
    if let Ok(size) = window.inner_size() {
        fit(size);
    }
    window.on_window_event(move |event| {
        if let tauri::WindowEvent::Resized(size) = event {
            fit(*size);
        }
    });
}

/// Started hidden at sign-in, but no tray showed up: show the window instead
pub fn show_without_tray(app: &tauri::App) {
    if !launched_by_autostart() {
        return;
    }
    let handle = app.handle().clone();
    std::thread::spawn(move || {
        // The desktop's tray can start after the app
        for _ in 0..10 {
            std::thread::sleep(Duration::from_secs(2));
            if has_tray() {
                return;
            }
        }
        if !WINDOW_SHOWN_BY_USER.load(Ordering::SeqCst) {
            let app = handle.clone();
            let _ = handle.run_on_main_thread(move || show_main_window(&app));
        }
    });
}

// --- Start at sign-in: a file in the autostart folder, read by every desktop ---

/// Line of the entry with the plain path of the app that wrote it
const ENTRY_PATH_KEY: &str = "X-Disactivity-Path=";

fn autostart_file(app: &tauri::AppHandle) -> Option<PathBuf> {
    dirs::config_dir().map(|dir| dir.join("autostart").join(format!("{}.desktop", app.config().identifier)))
}

/// The app the entry starts
fn autostart_target(app: &tauri::AppHandle) -> Option<PathBuf> {
    let content = fs::read_to_string(autostart_file(app)?).ok()?;
    content.lines().find_map(|line| line.strip_prefix(ENTRY_PATH_KEY)).map(PathBuf::from)
}

/// A path as the quoted program of an Exec line
fn exec_quote(path: &str) -> String {
    let mut quoted = String::from("\"");
    for c in path.chars() {
        match c {
            // Escaped once for the quotes and once more as part of a desktop file
            '\\' => quoted.push_str("\\\\\\\\"),
            '"' | '`' | '$' => {
                quoted.push_str("\\\\");
                quoted.push(c);
            }
            '%' => quoted.push_str("%%"),
            c => quoted.push(c),
        }
    }
    quoted.push('"');
    quoted
}

#[tauri::command]
pub fn get_autostart(app: tauri::AppHandle) -> bool {
    autostart_target(&app).is_some_and(|target| app_path().is_ok_and(|path| path == target))
}

#[tauri::command]
pub fn set_autostart(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
    let file = autostart_file(&app).ok_or("Could not determine config directory")?;
    if !enabled {
        // Another copy of the app keeps its own entry
        if get_autostart(app) {
            fs::remove_file(&file).map_err(|e| e.to_string())?;
        }
        return Ok(());
    }
    let path = app_path()?;
    let path = path.to_str().filter(|path| !path.contains('\n')).ok_or("Unsupported app path")?;
    let icon = icon_path().map(|icon| format!("Icon={}\n", icon.display())).unwrap_or_default();
    // Through env, because GLib refuses a program with "%%" in its path (it looks for the file
    // before it turns it into "%")
    let entry = format!(
        "[Desktop Entry]\nType=Application\nName=Disactivity Steam\nExec=env {} {}\n{}Terminal=false\n{}{}\n",
        exec_quote(path),
        AUTOSTART_ARG,
        icon,
        ENTRY_PATH_KEY,
        path
    );
    file.parent().map_or(Ok(()), fs::create_dir_all).map_err(|e| e.to_string())?;
    fs::write(&file, entry).map_err(|e| e.to_string())
}

/// The app was moved: point the entry to its new place (see repair_autostart_path)
pub fn repair_autostart(app: &tauri::App) {
    let app = app.handle().clone();
    let (Some(target), Ok(path)) = (autostart_target(&app), app_path()) else {
        return;
    };
    if target != path && !target.exists() && target.file_name() == path.file_name() {
        let _ = set_autostart(app, true);
    }
}

/// Answers once Discord is open, or after five minutes: at sign-in the queue would start
/// before Discord, which has to be open for the games to start
#[tauri::command]
pub async fn wait_for_discord() -> bool {
    let wait = || {
        for _ in 0..150 {
            if !matches!(discord_target(), DiscordTarget::NotRunning) && !main_discord_processes().is_empty() {
                return true;
            }
            std::thread::sleep(Duration::from_secs(2));
        }
        false
    };
    tauri::async_runtime::spawn_blocking(wait).await.unwrap_or(false)
}

// --- Notifications ---

const NOTIFICATION_MILLIS: &str = "7000";

/// A text as gdbus reads it
fn gvariant_text(text: &str) -> String {
    format!("'{}'", text.replace('\\', "\\\\").replace('\'', "\\'").replace('\n', "\\n"))
}

/// Asked directly to the desktop: notify-send is not installed everywhere
#[tauri::command(async)]
pub fn show_notification(title: String, body: String) -> Result<(), String> {
    // The body can have markup, the title is plain text
    let body = body.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
    let icon = icon_path().map(|path| path.to_string_lossy().to_string()).unwrap_or_default();
    let output = system_command("gdbus")
        .args(["call", "--session", "--dest=org.freedesktop.Notifications"])
        .args(["--object-path=/org/freedesktop/Notifications", "--method=org.freedesktop.Notifications.Notify", "--"])
        .args([gvariant_text("Disactivity Steam"), "0".to_string(), gvariant_text(&icon)])
        .args([gvariant_text(&title), gvariant_text(&body), "[]".to_string(), "{}".to_string()])
        .arg(NOTIFICATION_MILLIS)
        .output()
        .map_err(|e| format!("Failed to show notification: {}", e))?;
    if output.status.success() {
        Ok(())
    } else {
        Err(format!("Failed to show notification: {}", String::from_utf8_lossy(&output.stderr).trim()))
    }
}

// --- Sounds ---
//
// The names saved in the settings are files of Windows. Here each one is a short melody
// made by the app, so it does not depend on the sounds of each system.

/// Frequency in Hz, start and length in seconds
type Note = (f32, f32, f32);

fn melody(preset: &str) -> Option<Vec<Note>> {
    let notes: &[Note] = match preset {
        "Windows Notify Calendar.wav" => &[(659.0, 0.0, 0.5), (880.0, 0.16, 0.5), (1047.0, 0.32, 0.9)],
        "Windows Notify System Generic.wav" => &[(784.0, 0.0, 0.4), (1047.0, 0.12, 0.8)],
        "Windows Notify Messaging.wav" => &[(1047.0, 0.0, 0.25), (1319.0, 0.1, 0.5)],
        "tada.wav" => &[(523.0, 0.0, 0.25), (523.0, 0.2, 1.3), (659.0, 0.2, 1.3), (784.0, 0.2, 1.3), (1047.0, 0.2, 1.3)],
        "chimes.wav" => &[(1319.0, 0.0, 0.8), (1047.0, 0.25, 0.8), (1175.0, 0.5, 0.8), (784.0, 0.75, 1.2)],
        "Alarm01.wav" => return Some((0..12).map(|i| (988.0, i as f32 * 0.25 + (i / 3) as f32 * 0.35, 0.18)).collect()),
        "Ring06.wav" => {
            return Some((0..24).map(|i| ([880.0, 1109.0][i % 2], i as f32 * 0.09 + (i / 12) as f32 * 0.9, 0.12)).collect())
        }
        _ => return None,
    };
    Some(notes.to_vec())
}

/// 16-bit mono .wav file with the notes
fn render_wav(notes: &[Note]) -> Vec<u8> {
    const RATE: u32 = 44_100;
    let length = notes.iter().map(|(_, start, length)| start + length).fold(0.0, f32::max);
    let mut samples = vec![0.0f32; (length * RATE as f32) as usize + 1];
    for &(frequency, start, length) in notes {
        let first = (start * RATE as f32) as usize;
        for i in 0..(length * RATE as f32) as usize {
            let time = i as f32 / RATE as f32;
            // A soft start and an end that fades out, so there are no clicks
            let volume = (time / 0.008).min(1.0) * (1.0 - time / length).powi(2);
            let wave = (TAU * frequency * time).sin() + 0.25 * (TAU * 2.0 * frequency * time).sin();
            if let Some(sample) = samples.get_mut(first + i) {
                *sample += wave * volume;
            }
        }
    }
    let peak = samples.iter().fold(0.001f32, |peak, sample| peak.max(sample.abs()));
    let size = samples.len() as u32 * 2;
    let mut wav = Vec::with_capacity(size as usize + 44);
    wav.extend_from_slice(b"RIFF");
    wav.extend_from_slice(&(size + 36).to_le_bytes());
    wav.extend_from_slice(b"WAVEfmt ");
    wav.extend_from_slice(&16u32.to_le_bytes());
    wav.extend_from_slice(&1u16.to_le_bytes());
    wav.extend_from_slice(&1u16.to_le_bytes());
    wav.extend_from_slice(&RATE.to_le_bytes());
    wav.extend_from_slice(&(RATE * 2).to_le_bytes());
    wav.extend_from_slice(&2u16.to_le_bytes());
    wav.extend_from_slice(&16u16.to_le_bytes());
    wav.extend_from_slice(b"data");
    wav.extend_from_slice(&size.to_le_bytes());
    for sample in samples {
        wav.extend_from_slice(&((sample / peak * 0.5 * i16::MAX as f32) as i16).to_le_bytes());
    }
    wav
}

fn sound_file(sound: &str) -> Result<PathBuf, String> {
    let Some(notes) = melody(sound) else {
        let path = PathBuf::from(sound);
        return if path.is_file() { Ok(path) } else { Err(format!("Sound not found: {}", sound)) };
    };
    let dir = dirs::cache_dir().ok_or("Could not determine the cache directory")?.join("disactivity/sounds");
    let path = dir.join(sound);
    if !path.is_file() {
        fs::create_dir_all(&dir).and_then(|_| fs::write(&path, render_wav(&notes))).map_err(|e| e.to_string())?;
    }
    Ok(path)
}

/// Programs that can play a file, the ones of the usual sound systems first
const PLAYERS: [(&str, &[&str]); 6] = [
    ("pw-play", &[]),
    ("paplay", &[]),
    ("ffplay", &["-nodisp", "-autoexit", "-loglevel", "error"]),
    ("mpv", &["--no-video", "--really-quiet"]),
    ("gst-play-1.0", &["--no-interactive"]),
    ("aplay", &["-q"]),
];

static PLAYING: Mutex<Option<Child>> = Mutex::new(None);

/// Plays a sound of the settings or an audio file with the system's own player: the web
/// view has no codecs of its own on Linux
#[tauri::command(async)]
pub fn play_sound(sound: String) -> Result<(), String> {
    let path = sound_file(&sound)?;
    let is_wav = path.extension().is_some_and(|extension| extension.eq_ignore_ascii_case("wav"));
    let mut playing = PLAYING.lock().map_err(|e| e.to_string())?;
    if let Some(mut previous) = playing.take() {
        let _ = previous.kill();
        let _ = previous.wait();
    }
    for (player, args) in PLAYERS {
        // aplay plays any other file as noise
        if player == "aplay" && !is_wav {
            continue;
        }
        if let Some(child) = start_player(player, args, &path) {
            *playing = child;
            return Ok(());
        }
    }
    Err("No installed player can play this file".to_string())
}

/// None when the player is missing or does not know the format, which it says right away
fn start_player(player: &str, args: &[&str], path: &Path) -> Option<Option<Child>> {
    let mut child = system_command(player)
        .args(args)
        .arg(path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    std::thread::sleep(Duration::from_millis(250));
    match child.try_wait() {
        Ok(None) => Some(Some(child)),
        Ok(Some(status)) if status.success() => Some(None),
        _ => None,
    }
}

// --- Discord ---

/// Close Discord and open it again. The games inside its sandbox end with it.
#[tauri::command(async)]
pub fn restart_discord() -> Result<(), String> {
    let mut open = match discord_target() {
        DiscordTarget::Sandbox { app_id, .. } => {
            let _ = system_command("flatpak").args(["kill", &app_id]).output();
            flatpak_run(&app_id)
        }
        DiscordTarget::NotRunning => flatpak_run(&installed_flatpak().ok_or("Discord not found")?),
        DiscordTarget::Host => {
            let pid = main_discord_processes().first().copied().ok_or("Discord is not open")?;
            let exe = fs::read_link(format!("/proc/{}/exe", pid)).map_err(|e| e.to_string())?;
            let _ = system_command("kill").arg(pid.to_string()).output();
            system_command(&exe.to_string_lossy())
        }
    };
    for _ in 0..50 {
        if main_discord_processes().is_empty() {
            break;
        }
        std::thread::sleep(Duration::from_millis(200));
    }
    spawn_detached(&mut open).map_err(|e| format!("Failed to start Discord: {}", e))
}

fn flatpak_run(app_id: &str) -> Command {
    let mut command = system_command("flatpak");
    command.args(["run", app_id]);
    command
}
