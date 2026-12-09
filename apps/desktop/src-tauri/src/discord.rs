use crate::types::DiscordPresenceInput;
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

#[cfg(windows)]
use std::fs::{File, OpenOptions};
#[cfg(unix)]
use std::os::unix::net::UnixStream;

/// Official AniRev Discord Application ID (override via runtime or build-time `DISCORD_CLIENT_ID`).
const DEFAULT_DISCORD_CLIENT_ID: &str = "1579487101374959687";
const PUBLIC_BASE_URL: &str = "https://anirev.online";
const DEFAULT_ICON_URL: &str =
    "https://raw.githubusercontent.com/REVOLVOTRON/AniRev-App/main/assets/icon-512.png";
const MIN_SAME_ITEM_INTERVAL: Duration = Duration::from_secs(15);

#[cfg(windows)]
type IpcStream = File;
#[cfg(unix)]
type IpcStream = UnixStream;

struct NativeDiscordIpc {
    stream: IpcStream,
    nonce_counter: u64,
}

impl NativeDiscordIpc {
    fn connect(app_id: &str) -> Result<(Self, Option<String>), String> {
        let stream = open_discord_pipe()?;
        let mut ipc = Self {
            stream,
            nonce_counter: 1,
        };

        // Opcode 0 = HANDSHAKE
        ipc.write_frame(
            0,
            &json!({
                "v": 1,
                "client_id": app_id,
            }),
        )?;

        let (_, ready_val) = ipc.read_frame()?;
        if ready_val.get("evt").and_then(Value::as_str) == Some("ERROR") {
            let msg = ready_val
                .pointer("/data/message")
                .and_then(Value::as_str)
                .unwrap_or("Discord IPC handshake error");
            return Err(msg.to_string());
        }

        let username = ready_val
            .pointer("/data/user/username")
            .and_then(Value::as_str)
            .map(ToString::to_string);

        Ok((ipc, username))
    }

    fn set_activity(&mut self, activity: Value) -> Result<(), String> {
        self.nonce_counter = self.nonce_counter.wrapping_add(1);
        let nonce = format!("anirev-{}", self.nonce_counter);
        let frame = json!({
            "cmd": "SET_ACTIVITY",
            "args": {
                "pid": std::process::id(),
                "activity": activity,
            },
            "nonce": nonce,
        });

        self.write_frame(1, &frame)?;
        let (_, resp) = self.read_frame()?;
        if resp.get("evt").and_then(Value::as_str) == Some("ERROR") {
            let msg = resp
                .pointer("/data/message")
                .and_then(Value::as_str)
                .unwrap_or("Discord SET_ACTIVITY error");
            return Err(msg.to_string());
        }
        Ok(())
    }

    fn clear_activity(&mut self) -> Result<(), String> {
        self.nonce_counter = self.nonce_counter.wrapping_add(1);
        let nonce = format!("anirev-clear-{}", self.nonce_counter);
        let frame = json!({
            "cmd": "SET_ACTIVITY",
            "args": {
                "pid": std::process::id(),
                "activity": Value::Null,
            },
            "nonce": nonce,
        });

        self.write_frame(1, &frame)?;
        let _ = self.read_frame();
        Ok(())
    }

    fn write_frame(&mut self, opcode: i32, payload: &Value) -> Result<(), String> {
        let body = serde_json::to_vec(payload).map_err(|e| format!("JSON encode error: {}", e))?;
        let mut header = [0u8; 8];
        header[0..4].copy_from_slice(&opcode.to_le_bytes());
        header[4..8].copy_from_slice(&(body.len() as i32).to_le_bytes());

        self.stream
            .write_all(&header)
            .map_err(|e| format!("IPC write header failed: {}", e))?;
        self.stream
            .write_all(&body)
            .map_err(|e| format!("IPC write body failed: {}", e))?;
        let _ = self.stream.flush();
        Ok(())
    }

    fn read_frame(&mut self) -> Result<(i32, Value), String> {
        let mut header = [0u8; 8];
        self.stream
            .read_exact(&mut header)
            .map_err(|e| format!("IPC read header failed: {}", e))?;
        let opcode = i32::from_le_bytes([header[0], header[1], header[2], header[3]]);
        let len = i32::from_le_bytes([header[4], header[5], header[6], header[7]]);
        if len < 0 || len > 1_048_576 {
            return Err(format!("Invalid IPC frame length: {}", len));
        }

        let mut buf = vec![0u8; len as usize];
        self.stream
            .read_exact(&mut buf)
            .map_err(|e| format!("IPC read body failed: {}", e))?;
        let val: Value =
            serde_json::from_slice(&buf).map_err(|e| format!("IPC JSON decode failed: {}", e))?;
        Ok((opcode, val))
    }
}

#[cfg(windows)]
fn open_discord_pipe() -> Result<IpcStream, String> {
    let mut last_err = String::from("Discord IPC pipe not found");
    for i in 0..10 {
        let path = format!(r"\\.\pipe\discord-ipc-{}", i);
        match OpenOptions::new().read(true).write(true).open(&path) {
            Ok(file) => return Ok(file),
            Err(err) => {
                last_err = format!("{}: {}", path, err);
            }
        }
    }
    Err(format!("Discord не найден ({})", last_err))
}

#[cfg(unix)]
fn open_discord_pipe() -> Result<IpcStream, String> {
    let dirs: Vec<String> = ["XDG_RUNTIME_DIR", "TMPDIR", "TMP", "TEMP"]
        .iter()
        .filter_map(|k| std::env::var(k).ok())
        .chain(std::iter::once("/tmp".to_string()))
        .collect();

    let mut last_err = String::from("Discord IPC socket not found");
    for base in dirs {
        let base_trimmed = base.trim_end_matches('/');
        for sub in ["", "/app/com.discordapp.Discord", "/snap.discord"] {
            for i in 0..10 {
                let path = format!("{}{}/discord-ipc-{}", base_trimmed, sub, i);
                if let Ok(stream) = UnixStream::connect(&path) {
                    let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
                    let _ = stream.set_write_timeout(Some(Duration::from_secs(3)));
                    return Ok(stream);
                } else {
                    last_err = format!("{} unavailable", path);
                }
            }
        }
    }
    Err(format!("Discord не найден ({})", last_err))
}

pub struct DiscordDiagnostics {
    pub enabled: bool,
    pub connected: bool,
    pub username: Option<String>,
    pub last_error: Option<String>,
    pub current_activity: Option<String>,
}

pub struct DiscordManager {
    client: Option<NativeDiscordIpc>,
    connected: bool,
    enabled: bool,
    username: Option<String>,
    last_error: Option<String>,
    current_activity: Option<String>,
    last_payload: Option<DiscordPresenceInput>,
    source_is_local: bool,
    last_sent_key: Option<String>,
    last_sent_at: Option<Instant>,
}

impl DiscordManager {
    pub fn new() -> Self {
        Self {
            client: None,
            connected: false,
            enabled: true,
            username: None,
            last_error: None,
            current_activity: None,
            last_payload: None,
            source_is_local: false,
            last_sent_key: None,
            last_sent_at: None,
        }
    }

    pub fn is_enabled(&self) -> bool {
        self.enabled
    }

    pub fn diagnostics(&self) -> DiscordDiagnostics {
        DiscordDiagnostics {
            enabled: self.enabled,
            connected: self.connected,
            username: self.username.clone(),
            last_error: self.last_error.clone(),
            current_activity: self.current_activity.clone(),
        }
    }

    pub fn set_enabled(&mut self, enabled: bool) {
        self.enabled = enabled;
        if !enabled {
            self.clear_activity_only();
            return;
        }
        self.last_sent_at = None;
        if let Some(payload) = self.last_payload.clone() {
            self.apply_presence(&payload, true);
        } else {
            self.apply_idle_presence(true);
        }
    }

    pub fn set_idle_presence(&mut self) {
        if !self.enabled || self.last_payload.is_some() {
            return;
        }
        self.apply_idle_presence(false);
    }

    pub fn force_test_presence(&mut self) -> DiscordDiagnostics {
        self.enabled = true;
        self.reset();
        self.last_sent_at = None;
        if let Some(payload) = self.last_payload.clone() {
            self.apply_presence(&payload, true);
        } else {
            self.apply_idle_presence(true);
        }
        self.diagnostics()
    }

    pub fn set_presence(&mut self, input: DiscordPresenceInput) {
        self.last_payload = Some(input.clone());
        self.source_is_local = true;
        if !self.enabled {
            return;
        }
        self.apply_presence(&input, false);
    }

    pub fn set_companion_presence(&mut self, input: DiscordPresenceInput) {
        // Ignore remote companion echoes when desktop itself is actively watching locally
        let is_remote_desktop = input
            .device
            .as_deref()
            .map(|d| d.eq_ignore_ascii_case("desktop"))
            .unwrap_or(false);
        if self.source_is_local && is_remote_desktop {
            return;
        }
        self.last_payload = Some(input.clone());
        self.source_is_local = false;
        if !self.enabled {
            return;
        }
        self.apply_presence(&input, false);
    }

    pub fn clear_presence(&mut self) {
        self.last_payload = None;
        self.source_is_local = false;
        if self.enabled {
            self.apply_idle_presence(true);
        } else {
            self.clear_activity_only();
        }
    }

    pub fn clear_companion_presence(&mut self) {
        // Never allow cloud presence TTL expiration to wipe an active local desktop watch session!
        if self.source_is_local {
            return;
        }
        self.clear_presence();
    }

    pub fn shutdown(&mut self) {
        self.last_payload = None;
        self.clear_activity_only();
        self.reset();
    }

    fn client_id() -> String {
        if let Ok(val) = std::env::var("DISCORD_CLIENT_ID") {
            let trimmed = val.trim();
            if !trimmed.is_empty() {
                return trimmed.to_string();
            }
        }
        if let Some(baked) = option_env!("DISCORD_CLIENT_ID") {
            let trimmed = baked.trim();
            if !trimmed.is_empty() {
                return trimmed.to_string();
            }
        }
        DEFAULT_DISCORD_CLIENT_ID.to_string()
    }

    fn ensure_connected(&mut self) -> Option<&mut NativeDiscordIpc> {
        if self.connected && self.client.is_some() {
            return self.client.as_mut();
        }

        let app_id = Self::client_id();
        match NativeDiscordIpc::connect(&app_id) {
            Ok((ipc, username)) => {
                self.connected = true;
                self.username = username;
                self.last_error = None;
                self.client = Some(ipc);
                self.client.as_mut()
            }
            Err(err) => {
                self.connected = false;
                self.client = None;
                self.last_error = Some(err);
                None
            }
        }
    }

    fn clear_activity_only(&mut self) {
        self.current_activity = None;
        self.last_sent_key = None;
        self.last_sent_at = None;
        if let Some(client) = self.client.as_mut() {
            if client.clear_activity().is_err() {
                self.reset();
            }
        }
    }

    fn reset(&mut self) {
        self.client = None;
        self.connected = false;
    }

    fn apply_idle_presence(&mut self, force: bool) {
        let idle_payload = DiscordPresenceInput {
            anime_alias: None,
            title: "В каталоге AniRev".to_string(),
            episode: 0,
            studio: Some("Выбирает аниме".to_string()),
            poster_url: None,
            current_time: None,
            duration: None,
            is_playing: true,
            room_code: None,
            device: Some("desktop".to_string()),
        };
        self.apply_presence(&idle_payload, force);
    }

    fn apply_presence(&mut self, input: &DiscordPresenceInput, force: bool) {
        let clean_title = input.title.trim();
        let details_text = truncate_chars(
            if clean_title.is_empty() {
                "Смотрит AniRev"
            } else {
                clean_title
            },
            120,
        );

        let clean_studio = input
            .studio
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());

        let mut state_parts = Vec::with_capacity(4);
        if input.episode > 0 {
            state_parts.push(format!("Серия {}", input.episode));
        }
        if let Some(studio) = clean_studio {
            state_parts.push(studio.to_string());
        }
        if input
            .device
            .as_deref()
            .map(|d| d.eq_ignore_ascii_case("mobile"))
            .unwrap_or(false)
        {
            state_parts.push("с телефона".to_string());
        }
        if !input.is_playing {
            state_parts.push("На паузе".to_string());
        }
        if state_parts.is_empty() {
            state_parts.push("AniRev".to_string());
        }
        let state_text = truncate_chars(&state_parts.join(" · "), 120);

        let poster_https = input
            .poster_url
            .as_deref()
            .map(str::trim)
            .filter(|u| {
                let lower = u.to_ascii_lowercase();
                lower.starts_with("https://")
                    && u.len() <= 256
                    && !lower.ends_with(".webp")
                    && !lower.ends_with(".svg")
                    && !lower.ends_with(".avif")
            })
            .map(ToString::to_string);

        // Throttle identical activity updates to respect Discord's 15s IPC rate limit.
        let key = format!(
            "{}|{}|{}|{}|{}",
            details_text,
            state_text,
            input.is_playing,
            input.room_code.as_deref().unwrap_or(""),
            poster_https.as_deref().unwrap_or("")
        );
        if !force {
            if let (Some(prev_key), Some(prev_at)) = (&self.last_sent_key, self.last_sent_at) {
                if *prev_key == key && prev_at.elapsed() < MIN_SAME_ITEM_INTERVAL {
                    return;
                }
            }
        }

        let timestamps = build_timestamps(input.is_playing, input.current_time, input.duration);

        let clean_room = input
            .room_code
            .as_deref()
            .and_then(sanitize_url_segment);
        let clean_alias = input
            .anime_alias
            .as_deref()
            .and_then(sanitize_url_segment);

        let (button_label, button_url) = if let Some(room_code) = clean_room {
            (
                "Смотреть вместе".to_string(),
                format!("{}/room/{}", PUBLIC_BASE_URL, room_code),
            )
        } else if let Some(alias) = clean_alias {
            (
                "Открыть AniRev".to_string(),
                format!("{}/anime/{}", PUBLIC_BASE_URL, alias),
            )
        } else {
            ("Открыть AniRev".to_string(), PUBLIC_BASE_URL.to_string())
        };

        let mut activity = serde_json::Map::new();
        // Activity type 3 = Watching ("Смотрит AniRev")
        activity.insert("type".to_string(), json!(3));
        activity.insert("details".to_string(), json!(details_text));
        activity.insert("state".to_string(), json!(state_text));
        activity.insert(
            "buttons".to_string(),
            json!([{ "label": button_label, "url": button_url }]),
        );

        if let Some(poster) = poster_https {
            activity.insert(
                "assets".to_string(),
                json!({
                    "large_image": poster,
                    "large_text": details_text,
                    "small_image": DEFAULT_ICON_URL,
                    "small_text": "AniRev",
                }),
            );
        } else {
            activity.insert(
                "assets".to_string(),
                json!({
                    "large_image": DEFAULT_ICON_URL,
                    "large_text": "AniRev",
                }),
            );
        }

        if let Some((start_ts, end_ts)) = timestamps {
            let mut ts = serde_json::Map::new();
            ts.insert("start".to_string(), json!(start_ts));
            if let Some(end) = end_ts {
                ts.insert("end".to_string(), json!(end));
            }
            activity.insert("timestamps".to_string(), Value::Object(ts));
        }

        let payload_value = Value::Object(activity);

        let result = match self.ensure_connected() {
            Some(client) => client.set_activity(payload_value.clone()),
            None => return,
        };

        match result {
            Ok(()) => {
                self.last_error = None;
                self.current_activity = Some(format!("{} — {}", details_text, state_text));
                self.last_sent_key = Some(key);
                self.last_sent_at = Some(Instant::now());
            }
            Err(first_err) => {
                // Discord may have restarted — drop socket and retry once cleanly.
                self.reset();
                if let Some(reconnected) = self.ensure_connected() {
                    match reconnected.set_activity(payload_value) {
                        Ok(()) => {
                            self.last_error = None;
                            self.current_activity =
                                Some(format!("{} — {}", details_text, state_text));
                            self.last_sent_key = Some(key);
                            self.last_sent_at = Some(Instant::now());
                        }
                        Err(second_err) => {
                            self.last_error = Some(second_err);
                            self.reset();
                        }
                    }
                } else {
                    self.last_error = Some(first_err);
                }
            }
        }
    }
}

fn build_timestamps(
    is_playing: bool,
    current_time: Option<f64>,
    duration: Option<f64>,
) -> Option<(i64, Option<i64>)> {
    if !is_playing {
        return None;
    }

    let now_secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()?
        .as_secs() as i64;

    let dur = duration.filter(|d| d.is_finite() && *d > 0.0);
    if let Some(dur_secs) = dur {
        let cur_secs = current_time
            .filter(|c| c.is_finite() && *c >= 0.0)
            .unwrap_or(0.0)
            .min(dur_secs);
        let start = now_secs.saturating_sub(cur_secs.floor() as i64);
        let end = start.saturating_add(dur_secs.ceil() as i64);
        Some((start, Some(end)))
    } else {
        Some((now_secs, None))
    }
}

fn sanitize_url_segment(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 160 {
        return None;
    }
    if trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        Some(trimmed.to_string())
    } else {
        None
    }
}

fn truncate_chars(text: &str, max_chars: usize) -> String {
    if text.chars().count() <= max_chars {
        return text.to_string();
    }
    let mut out: String = text.chars().take(max_chars.saturating_sub(1)).collect();
    out.push('…');
    out
}
