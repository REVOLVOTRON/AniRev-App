use serde::{Deserialize, Serialize};

/// Payload passed from the AniRev web frontend (or converted from Companion WS events)
/// to update local Discord Rich Presence.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscordPresenceInput {
    #[serde(default)]
    pub anime_alias: Option<String>,
    pub title: String,
    pub episode: u32,
    #[serde(default)]
    pub studio: Option<String>,
    #[serde(default)]
    pub poster_url: Option<String>,
    #[serde(default)]
    pub current_time: Option<f64>,
    #[serde(default)]
    pub duration: Option<f64>,
    pub is_playing: bool,
    #[serde(default)]
    pub room_code: Option<String>,
    #[serde(default)]
    pub device: Option<String>,
}

/// Snapshot returned by `get_desktop_status` to the AniRev web UI.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopStatus {
    pub discord_enabled: bool,
    pub discord_connected: bool,
    pub discord_username: Option<String>,
    pub discord_last_error: Option<String>,
    pub discord_current_activity: Option<String>,
    pub always_on_top: bool,
    pub companion_connected: bool,
}

/// Snapshot returned by `check_for_updates` to the AniRev web UI.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub available: bool,
    pub current_version: String,
    pub latest_version: Option<String>,
    pub notes: Option<String>,
    pub pub_date: Option<String>,
    pub download_url: Option<String>,
    pub platform: String,
}

/// Mirrors `@anirev/shared` `ClientTorrentFile`.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClientTorrentFile {
    pub index: usize,
    pub name: String,
    pub size_bytes: u64,
    pub stream_url: String,
    pub is_video: bool,
}

/// Mirrors `@anirev/shared` `ClientTorrentInfo`.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClientTorrentInfo {
    pub id: usize,
    pub info_hash: String,
    pub name: String,
    pub progress_percent: f64,
    pub download_speed_bps: u64,
    pub peers: u32,
    pub state: String,
    pub files: Vec<ClientTorrentFile>,
}

/// Mirrors `@anirev/shared` `TorrentEngineStatus`.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TorrentEngineStatus {
    pub available: bool,
    pub mode: String,
    pub http_base_url: Option<String>,
    pub active_torrents: usize,
}

/// Persisted Companion Discord RPC sync configuration (`<app_data_dir>/companion.json`).
#[cfg(desktop)]
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompanionConfig {
    pub server_url: String,
    #[serde(default)]
    pub token: Option<String>,
}

/// Mirrors `@anirev/shared` `NowPlayingState` pushed over `/ws/presence`.
#[cfg(desktop)]
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NowPlayingState {
    pub anime_alias: String,
    pub anime_title: String,
    #[serde(default)]
    pub poster_url: Option<String>,
    pub episode_ordinal: u32,
    #[serde(default)]
    pub studio_label: Option<String>,
    #[serde(default)]
    pub current_time: f64,
    #[serde(default)]
    pub duration: f64,
    pub is_playing: bool,
    #[serde(default)]
    pub device: Option<String>,
    #[serde(default)]
    pub room_code: Option<String>,
    #[serde(default)]
    pub updated_at: u64,
}

/// Mirrors `@anirev/shared` `PresenceWsEvent`.
#[cfg(desktop)]
#[derive(Debug, Clone, Deserialize)]
pub struct PresenceWsEvent {
    #[serde(rename = "type")]
    pub event_type: String,
    #[serde(default)]
    pub presence: Option<NowPlayingState>,
}

#[cfg(desktop)]
impl From<NowPlayingState> for DiscordPresenceInput {
    fn from(state: NowPlayingState) -> Self {
        Self {
            anime_alias: Some(state.anime_alias),
            title: state.anime_title,
            episode: state.episode_ordinal,
            studio: state.studio_label,
            poster_url: state.poster_url,
            current_time: Some(state.current_time),
            duration: Some(state.duration),
            is_playing: state.is_playing,
            room_code: state.room_code,
            device: state.device,
        }
    }
}
