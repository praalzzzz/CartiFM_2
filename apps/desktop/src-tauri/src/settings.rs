//! Persistent native settings.
//!
//! Stored as JSON in the OS app-config directory (`%APPDATA%\fm.carti.desktop` on
//! Windows, `~/Library/Application Support/...` on macOS) so the desktop client
//! keeps its preferences between launches even if the webview storage is cleared.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::PathBuf;
use tauri::Manager;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct DesktopSettings {
    pub discord_enabled: bool,
    pub discord_client_id: Option<String>,
    pub remember_volume: bool,
    pub launch_minimised: bool,
    pub server_url: Option<String>,
    pub volume: f32,
}

impl Default for DesktopSettings {
    fn default() -> Self {
        DesktopSettings {
            discord_enabled: true,
            discord_client_id: None,
            remember_volume: true,
            launch_minimised: false,
            server_url: None,
            volume: 0.85,
        }
    }
}

fn settings_path(app: &tauri::AppHandle) -> PathBuf {
    let dir = app
        .path()
        .app_config_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("cartifm"));
    let _ = std::fs::create_dir_all(&dir);
    dir.join("desktop-settings.json")
}

pub fn read(app: &tauri::AppHandle) -> DesktopSettings {
    let path = settings_path(app);
    std::fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

fn write(app: &tauri::AppHandle, settings: &DesktopSettings) -> Result<(), String> {
    let path = settings_path(app);
    let json = serde_json::to_string_pretty(settings).map_err(|err| err.to_string())?;
    std::fs::write(path, json).map_err(|err| format!("could not persist settings: {err}"))
}

#[tauri::command]
pub fn desktop_settings_load(app: tauri::AppHandle) -> DesktopSettings {
    read(&app)
}

#[tauri::command]
pub fn desktop_settings_save(
    app: tauri::AppHandle,
    patch: Value,
) -> Result<DesktopSettings, String> {
    let mut current = read(&app);
    if let Value::Object(map) = patch {
        for (key, value) in map {
            match key.as_str() {
                "discordEnabled" => {
                    if let Some(flag) = value.as_bool() {
                        current.discord_enabled = flag;
                    }
                }
                "discordClientId" => {
                    current.discord_client_id = value.as_str().map(str::to_string);
                }
                "rememberVolume" => {
                    if let Some(flag) = value.as_bool() {
                        current.remember_volume = flag;
                    }
                }
                "launchMinimised" => {
                    if let Some(flag) = value.as_bool() {
                        current.launch_minimised = flag;
                    }
                }
                "serverUrl" => {
                    current.server_url = value.as_str().map(str::to_string);
                }
                "volume" => {
                    if let Some(volume) = value.as_f64() {
                        current.volume = (volume as f32).clamp(0.0, 1.0);
                    }
                }
                other => eprintln!("[settings] ignoring unknown key {other}"),
            }
        }
    }
    write(&app, &current)?;
    Ok(current)
}

#[tauri::command]
pub fn desktop_settings_reset(app: tauri::AppHandle) -> Result<DesktopSettings, String> {
    let settings = DesktopSettings::default();
    write(&app, &settings)?;
    Ok(settings)
}
