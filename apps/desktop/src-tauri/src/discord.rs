//! Minimal Discord Rich Presence IPC client.
//!
//! Implements the documented local IPC protocol directly (opcode + length frames
//! over the Discord socket) instead of pulling in a third-party crate:
//!
//!   Windows: \\.\pipe\discord-ipc-{0..9}
//!   macOS/Linux: $XDG_RUNTIME_DIR|$TMPDIR|/tmp/discord-ipc-{0..9}
//!
//! Frames are `u32 opcode (LE)`, `u32 length (LE)`, JSON payload.
//! opcodes: 0 handshake, 1 frame, 2 close, 3 ping, 4 pong.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::sync::Mutex;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Activity {
    pub details: Option<String>,
    pub state: Option<String>,
    pub start_timestamp: Option<i64>,
    pub end_timestamp: Option<i64>,
    pub large_image_key: Option<String>,
    pub large_image_text: Option<String>,
    pub small_image_key: Option<String>,
    pub small_image_text: Option<String>,
}

enum Socket {
    #[cfg(windows)]
    Pipe(std::fs::File),
    #[cfg(unix)]
    Unix(std::os::unix::net::UnixStream),
}

impl Socket {
    fn connect(index: u8) -> Option<Socket> {
        #[cfg(windows)]
        {
            let path = format!(r"\\.\pipe\discord-ipc-{}", index);
            let file = std::fs::OpenOptions::new()
                .read(true)
                .write(true)
                .open(path)
                .ok()?;
            Some(Socket::Pipe(file))
        }
        #[cfg(unix)]
        {
            let base = std::env::var("XDG_RUNTIME_DIR")
                .or_else(|_| std::env::var("TMPDIR"))
                .unwrap_or_else(|_| "/tmp".to_string());
            let path = format!("{}/discord-ipc-{}", base, index);
            std::os::unix::net::UnixStream::connect(path).ok().map(Socket::Unix)
        }
        #[cfg(not(any(windows, unix)))]
        {
            let _ = index;
            None
        }
    }

    fn send(&mut self, opcode: u32, payload: &Value) -> std::io::Result<()> {
        let body = serde_json::to_vec(payload)?;
        let mut frame = Vec::with_capacity(body.len() + 8);
        frame.extend_from_slice(&opcode.to_le_bytes());
        frame.extend_from_slice(&(body.len() as u32).to_le_bytes());
        frame.extend_from_slice(&body);
        match self {
            #[cfg(windows)]
            Socket::Pipe(file) => {
                file.write_all(&frame)?;
                file.flush()
            }
            #[cfg(unix)]
            Socket::Unix(stream) => {
                stream.write_all(&frame)?;
                stream.flush()
            }
            #[cfg(not(any(windows, unix)))]
            _ => Ok(()),
        }
    }

    fn read_frame(&mut self) -> Option<Value> {
        let mut header = [0u8; 8];
        match self {
            #[cfg(windows)]
            Socket::Pipe(file) => file.read_exact(&mut header).ok()?,
            #[cfg(unix)]
            Socket::Unix(stream) => stream.read_exact(&mut header).ok()?,
            #[cfg(not(any(windows, unix)))]
            _ => return None,
        }
        let length = u32::from_le_bytes([header[4], header[5], header[6], header[7]]) as usize;
        if length == 0 || length > 1 << 20 {
            return None;
        }
        let mut body = vec![0u8; length];
        match self {
            #[cfg(windows)]
            Socket::Pipe(file) => file.read_exact(&mut body).ok()?,
            #[cfg(unix)]
            Socket::Unix(stream) => stream.read_exact(&mut body).ok()?,
            #[cfg(not(any(windows, unix)))]
            _ => return None,
        }
        serde_json::from_slice(&body).ok()
    }
}

pub struct DiscordClient {
    socket: Option<Socket>,
    client_id: Option<String>,
}

impl Default for DiscordClient {
    fn default() -> Self {
        DiscordClient { socket: None, client_id: None }
    }
}

pub struct DiscordState(pub Mutex<DiscordClient>);

impl DiscordState {
    pub fn new() -> Self {
        DiscordState(Mutex::new(DiscordClient::default()))
    }
}

fn handshake(socket: &mut Socket, client_id: &str) -> Result<(), String> {
    socket
        .send(0, &json!({ "v": 1, "client_id": client_id }))
        .map_err(|err| format!("discord handshake write failed: {err}"))?;
    let reply = socket.read_frame().ok_or("discord closed during handshake")?;
    match reply.get("ev").and_then(Value::as_str) {
        Some("READY") => Ok(()),
        Some(other) => Err(format!("discord handshake rejected: {other}")),
        None => Err(format!("unexpected discord reply: {reply}")),
    }
}

fn ensure_connection(inner: &mut DiscordClient, client_id: &str) -> Result<(), String> {
    let reconnect = inner.client_id.as_deref() != Some(client_id) || inner.socket.is_none();
    if reconnect {
        inner.socket = None;
        let mut socket = None;
        for index in 0..10u8 {
            if let Some(candidate) = Socket::connect(index) {
                socket = Some(candidate);
                break;
            }
        }
        let mut socket = socket.ok_or("Discord is not running (no IPC socket found)")?;
        handshake(&mut socket, client_id)?;
        inner.socket = Some(socket);
        inner.client_id = Some(client_id.to_string());
    }
    Ok(())
}

fn activity_payload(activity: &Activity) -> Value {
    let mut payload = serde_json::Map::new();
    if let Some(details) = &activity.details {
        payload.insert("details".into(), json!(details));
    }
    if let Some(state) = &activity.state {
        payload.insert("state".into(), json!(state));
    }
    if activity.start_timestamp.is_some() || activity.end_timestamp.is_some() {
        let mut timestamps = serde_json::Map::new();
        if let Some(start) = activity.start_timestamp {
            timestamps.insert("start".into(), json!(start));
        }
        if let Some(end) = activity.end_timestamp {
            timestamps.insert("end".into(), json!(end));
        }
        payload.insert("timestamps".into(), Value::Object(timestamps));
    }
    if activity.large_image_key.is_some() || activity.small_image_key.is_some() {
        let mut assets = serde_json::Map::new();
        if let Some(key) = &activity.large_image_key {
            assets.insert("large_image".into(), json!(key));
        }
        if let Some(text) = &activity.large_image_text {
            assets.insert("large_text".into(), json!(text));
        }
        if let Some(key) = &activity.small_image_key {
            assets.insert("small_image".into(), json!(key));
        }
        if let Some(text) = &activity.small_image_text {
            assets.insert("small_text".into(), json!(text));
        }
        payload.insert("assets".into(), Value::Object(assets));
    }
    Value::Object(payload)
}

#[tauri::command]
pub fn discord_set_activity(
    state: tauri::State<'_, DiscordState>,
    client_id: Option<String>,
    activity: Activity,
) -> Result<(), String> {
    let client_id = client_id
        .or_else(|| std::env::var("DISCORD_CLIENT_ID").ok())
        .ok_or("DISCORD_CLIENT_ID is not configured")?;
    let mut guard = state.0.lock().map_err(|_| "discord state poisoned")?;
    ensure_connection(&mut guard, &client_id)?;
    let socket = guard.socket.as_mut().ok_or("discord socket unavailable")?;
    socket
        .send(
            1,
            &json!({
                "cmd": "SET_ACTIVITY",
                "nonce": format!("cartifm-{}", std::process::id()),
                "args": { "pid": std::process::id(), "activity": activity_payload(&activity) }
            }),
        )
        .map_err(|err| format!("discord activity write failed: {err}"))?;
    // Drain the reply so the socket does not fill up; errors here are non-fatal.
    let _ = socket.read_frame();
    Ok(())
}

#[tauri::command]
pub fn discord_clear(state: tauri::State<'_, DiscordState>) -> Result<(), String> {
    let mut guard = state.0.lock().map_err(|_| "discord state poisoned")?;
    let Some(socket) = guard.socket.as_mut() else {
        return Ok(());
    };
    socket
        .send(
            1,
            &json!({
                "cmd": "SET_ACTIVITY",
                "nonce": format!("cartifm-clear-{}", std::process::id()),
                "args": { "pid": std::process::id(), "activity": Value::Null }
            }),
        )
        .map_err(|err| format!("discord clear failed: {err}"))?;
    let _ = socket.read_frame();
    Ok(())
}

#[tauri::command]
pub fn discord_status(state: tauri::State<'_, DiscordState>) -> serde_json::Value {
    let guard = state.0.lock().ok();
    match guard {
        Some(guard) => json!({
            "connected": guard.socket.is_some(),
            "clientId": guard.client_id,
        }),
        None => json!({ "connected": false, "clientId": null }),
    }
}
