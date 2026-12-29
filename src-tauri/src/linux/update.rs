//! Updates of the AppImage: the updater replaces the file, and the new version opens after
//! this one closes. The games close with the app here, so the new version starts them
//! again, with the time they already had.

use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::Manager;
use tauri_plugin_updater::UpdaterExt;

use super::desktop::{app_path, spawn_detached};
use super::system_command;
use crate::{now_millis, start_game, AppState, Executable, UpdateInfo};

/// Same as on Windows: replaces the update address (https only), to try an update
const UPDATE_ENDPOINT_ENV: &str = "DISACTIVITY_UPDATE_ENDPOINT";
/// A list older than this was not left by an update that just happened
const RESUME_MAX_AGE_MILLIS: i64 = 5 * 60 * 1000;

/// What start_game was called with
#[derive(Clone, Serialize, Deserialize)]
pub struct StartedGame {
    pub game_id: String,
    pub game_name: String,
    pub executables: Vec<Executable>,
    pub selected_executable: Option<String>,
    pub arguments: Option<String>,
    pub steam_app_ids: Vec<String>,
    pub use_steam: bool,
}

#[derive(Serialize, Deserialize)]
struct Resume {
    saved_at: i64,
    games: Vec<(StartedGame, i64)>,
}

static STARTED: Mutex<Option<HashMap<String, StartedGame>>> = Mutex::new(None);

pub fn remember_start(game: StartedGame) {
    if let Ok(mut started) = STARTED.lock() {
        started.get_or_insert_with(HashMap::new).insert(game.game_id.clone(), game);
    }
}

fn resume_path() -> Option<PathBuf> {
    dirs::config_dir().map(|dir| dir.join("disactivity/resume_after_update.json"))
}

fn save_running_games(state: &AppState) -> Option<()> {
    let running: Vec<(String, i64)> =
        state.running_games.lock().ok()?.iter().map(|(id, game)| (id.clone(), game.started_at)).collect();
    let started = STARTED.lock().ok()?;
    let games = running
        .into_iter()
        .filter_map(|(id, started_at)| Some((started.as_ref()?.get(&id)?.clone(), started_at)))
        .collect();
    let path = resume_path()?;
    fs::create_dir_all(path.parent()?).ok()?;
    fs::write(path, serde_json::to_string(&Resume { saved_at: now_millis(), games }).ok()?).ok()
}

/// Starts the games that were running before an update
pub fn resume_games(app: &tauri::App) {
    let Some(path) = resume_path() else {
        return;
    };
    let resume = fs::read_to_string(&path).ok().and_then(|content| serde_json::from_str::<Resume>(&content).ok());
    let _ = fs::remove_file(&path);
    let Some(resume) = resume.filter(|resume| now_millis() - resume.saved_at < RESUME_MAX_AGE_MILLIS) else {
        return;
    };
    for (game, started_at) in resume.games {
        let id = game.game_id.clone();
        let started = start_game(
            game.game_id,
            game.game_name,
            game.executables,
            game.selected_executable,
            game.arguments,
            game.steam_app_ids,
            game.use_steam,
            false,
            app.state(),
        );
        if started.is_err() {
            continue;
        }
        if let Ok(mut running) = app.state::<AppState>().running_games.lock() {
            if let Some(game) = running.get_mut(&id) {
                game.started_at = started_at;
            }
        }
    }
}

#[tauri::command]
pub async fn check_update(app: tauri::AppHandle, state: tauri::State<'_, AppState>) -> Result<Option<UpdateInfo>, String> {
    let mut builder = app.updater_builder();
    if let Ok(endpoint) = std::env::var(UPDATE_ENDPOINT_ENV) {
        let url = tauri::Url::parse(&endpoint).map_err(|e| e.to_string())?;
        builder = builder.endpoints(vec![url]).map_err(|e| e.to_string())?;
    }
    let update = builder.build().map_err(|e| e.to_string())?.check().await.map_err(|e| e.to_string())?;
    let info = update.as_ref().map(|update| UpdateInfo {
        version: update.version.clone(),
        current_version: update.current_version.clone(),
        portable: true,
    });
    *state.pending_update.lock().map_err(|e| e.to_string())? = update;
    Ok(info)
}

#[tauri::command]
pub async fn install_update(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    on_progress: Channel<u32>,
) -> Result<(), String> {
    let path = app_path()?;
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
    update.download_and_install(on_chunk, || {}).await.map_err(|e| e.to_string())?;

    // The new version has to wait for this one to close, or the single instance check
    // would only bring this one to the front
    let mut open = system_command("sh");
    open.args(["-c", r#"while kill -0 "$1" 2>/dev/null; do sleep 0.2; done; exec "$2""#, "sh"])
        .arg(std::process::id().to_string())
        .arg(&path);
    spawn_detached(&mut open).map_err(|e| format!("Updated, but the new version did not start, open it again: {}", e))?;
    save_running_games(&state);
    app.exit(0);
    Ok(())
}
