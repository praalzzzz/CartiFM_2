//! CartiFM desktop shell.
//!
//! The webview hosts the same React app that ships as the PWA; the native layer adds
//! what a browser cannot do:
//!   * Discord Rich Presence over the local IPC socket (real RPC, no fake status)
//!   * System tray transport controls + global media keys
//!   * Taskbar progress + window title reflecting the current track
//!   * Persistent native settings (app-config JSON, survives webview storage resets)
//!   * Single-instance focus handling and window state restore

mod discord;
mod settings;

use serde_json::json;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Shortcut, ShortcutState};

#[tauri::command]
fn set_now_playing(
    app: AppHandle,
    title: Option<String>,
    artist: Option<String>,
    playing: bool,
    position: u64,
    duration: u64,
) {
    let label = match (&title, &artist) {
        (Some(title), Some(artist)) => format!("{title} · {artist} — CartiFM"),
        (Some(title), None) => format!("{title} — CartiFM"),
        _ => "CartiFM".to_string(),
    };

    if let Some(window) = app.get_webview_window("main") {
        let _ = window.set_title(&label);
    }
    if let Some(tray) = app.tray_by_id("main") {
        let _ = tray.set_tooltip(Some(&label));
    }

    #[cfg(windows)]
    {
        if let Some(window) = app.get_webview_window("main") {
            let progress = if duration > 0 {
                Some(((position.min(duration) as f64 / duration as f64) * 100.0).round() as u64)
            } else {
                None
            };
            let status = if playing {
                Some(tauri::window::ProgressBarStatus::Normal)
            } else {
                Some(tauri::window::ProgressBarStatus::Paused)
            };
            let _ = window.set_progress_bar(tauri::window::ProgressBarState {
                status,
                progress,
            });
        }
    }
    let _ = (position, duration, playing);
}

#[tauri::command]
fn app_info() -> serde_json::Value {
    json!({
        "name": "CartiFM Desktop",
        "version": env!("CARGO_PKG_VERSION"),
        "platform": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
        "tauri": tauri::VERSION,
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state() != ShortcutState::Pressed {
                        return;
                    }
                    let action = if shortcut.matches(tauri_plugin_global_shortcut::Modifiers::empty(), Code::MediaPlayPause) {
                        Some("media:play-pause")
                    } else if shortcut.matches(tauri_plugin_global_shortcut::Modifiers::empty(), Code::MediaTrackNext) {
                        Some("media:next")
                    } else if shortcut.matches(tauri_plugin_global_shortcut::Modifiers::empty(), Code::MediaTrackPrevious) {
                        Some("media:prev")
                    } else if shortcut.matches(tauri_plugin_global_shortcut::Modifiers::empty(), Code::MediaStop) {
                        Some("media:pause")
                    } else {
                        None
                    };
                    if let Some(action) = action {
                        let _ = app.emit(action, ());
                    }
                })
                .build(),
        )
        .manage(discord::DiscordState::new())
        .invoke_handler(tauri::generate_handler![
            set_now_playing,
            app_info,
            discord::discord_set_activity,
            discord::discord_clear,
            discord::discord_status,
            settings::desktop_settings_load,
            settings::desktop_settings_save,
            settings::desktop_settings_reset,
        ])
        .setup(|app| {
            // ---- tray --------------------------------------------------------
            let play = MenuItem::with_id(app, "play", "Play / Pause", true, None::<&str>)?;
            let next = MenuItem::with_id(app, "next", "Next track", true, None::<&str>)?;
            let prev = MenuItem::with_id(app, "prev", "Previous track", true, None::<&str>)?;
            let show = MenuItem::with_id(app, "show", "Open CartiFM", true, None::<&str>)?;
            let separator = PredefinedMenuItem::separator(app)?;
            let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show, &separator, &play, &prev, &next, &separator, &quit])?;

            let mut tray = TrayIconBuilder::with_id("main")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .tooltip("CartiFM")
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "play" => {
                        let _ = app.emit("media:play-pause", ());
                    }
                    "next" => {
                        let _ = app.emit("media:next", ());
                    }
                    "prev" => {
                        let _ = app.emit("media:prev", ());
                    }
                    "show" => {
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.unminimize();
                            let _ = window.set_focus();
                        }
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let app = tray.app_handle();
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.unminimize();
                            let _ = window.set_focus();
                        }
                    }
                });
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.build(app)?;

            // ---- media keys --------------------------------------------------
            for shortcut in [
                Shortcut::new(None, Code::MediaPlayPause),
                Shortcut::new(None, Code::MediaTrackNext),
                Shortcut::new(None, Code::MediaTrackPrevious),
                Shortcut::new(None, Code::MediaStop),
            ] {
                if let Err(error) = app.global_shortcut().register(shortcut) {
                    // Another app may own the media key; playback itself is unaffected.
                    eprintln!("[shortcut] could not register {shortcut:?}: {error}");
                }
            }

            // ---- window ------------------------------------------------------
            let prefs = settings::read(app.handle());
            if let Some(window) = app.get_webview_window("main") {
                if prefs.launch_minimised {
                    let _ = window.hide();
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { .. } = event {
                // Closing the main window quits the app; the tray stays for the session.
                let _ = window.app_handle().exit(0);
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running CartiFM");
}
