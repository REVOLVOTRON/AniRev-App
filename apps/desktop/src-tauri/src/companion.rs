use crate::discord::DiscordManager;
use crate::types::{CompanionConfig, DiscordPresenceInput, PresenceWsEvent};
use futures_util::{SinkExt, StreamExt};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::watch;
use tokio_tungstenite::connect_async;
use tokio_tungstenite::tungstenite::Message;
use url::Url;

const DEFAULT_SERVER_URL: &str = "https://anirev.online";
const CONFIG_FILENAME: &str = "companion.json";

pub struct CompanionHandle {
    config_tx: watch::Sender<Option<CompanionConfig>>,
    connected: Arc<AtomicBool>,
    config_path: Mutex<Option<PathBuf>>,
}

impl CompanionHandle {
    pub fn spawn(discord: Arc<Mutex<DiscordManager>>) -> Self {
        let (config_tx, config_rx) = watch::channel::<Option<CompanionConfig>>(None);
        let connected = Arc::new(AtomicBool::new(false));
        let worker_connected = Arc::clone(&connected);

        tauri::async_runtime::spawn(async move {
            run_companion_loop(config_rx, discord, worker_connected).await;
        });

        Self {
            config_tx,
            connected,
            config_path: Mutex::new(None),
        }
    }

    pub fn init_storage(&self, app_data_dir: PathBuf) {
        let path = app_data_dir.join(CONFIG_FILENAME);
        if let Ok(mut guard) = self.config_path.lock() {
            *guard = Some(path.clone());
        }

        if let Some(saved) = load_config(&path) {
            let _ = self.config_tx.send(Some(saved));
        }
    }

    pub fn configure(&self, server_url: String, token: Option<String>) {
        let normalized_url = normalize_server_url(&server_url);
        let clean_token = token
            .map(|t| t.trim().to_string())
            .filter(|t| !t.is_empty());

        let cfg = CompanionConfig {
            server_url: normalized_url,
            token: clean_token,
        };

        if let Ok(guard) = self.config_path.lock() {
            if let Some(path) = guard.as_ref() {
                save_config(path, &cfg);
            }
        }

        let next = if cfg.token.is_some() { Some(cfg) } else { None };
        let _ = self.config_tx.send(next);
    }

    pub fn is_connected(&self) -> bool {
        self.connected.load(Ordering::SeqCst)
    }

    pub fn stop(&self) {
        let _ = self.config_tx.send(None);
        self.connected.store(false, Ordering::SeqCst);
    }
}

async fn run_companion_loop(
    mut config_rx: watch::Receiver<Option<CompanionConfig>>,
    discord: Arc<Mutex<DiscordManager>>,
    connected: Arc<AtomicBool>,
) {
    let mut backoff_secs: u64 = 2;

    loop {
        let maybe_cfg = config_rx.borrow_and_update().clone();
        let Some(cfg) = maybe_cfg else {
            connected.store(false, Ordering::SeqCst);
            backoff_secs = 2;
            if config_rx.changed().await.is_err() {
                break;
            }
            continue;
        };

        let Some(token) = cfg.token.as_deref().filter(|t| !t.is_empty()) else {
            connected.store(false, Ordering::SeqCst);
            backoff_secs = 2;
            if config_rx.changed().await.is_err() {
                break;
            }
            continue;
        };

        let Some(ws_url) = build_presence_ws_url(&cfg.server_url, token) else {
            connected.store(false, Ordering::SeqCst);
            if config_rx.changed().await.is_err() {
                break;
            }
            continue;
        };

        let connect_outcome = tokio::select! {
            changed = config_rx.changed() => {
                if changed.is_err() {
                    break;
                }
                backoff_secs = 2;
                continue;
            }
            res = connect_async(ws_url.as_str()) => res,
        };

        match connect_outcome {
            Ok((mut ws_stream, _)) => {
                connected.store(true, Ordering::SeqCst);
                backoff_secs = 2;

                let mut ping_interval = tokio::time::interval(Duration::from_secs(25));
                // Consume the immediate first tick so the first ping fires after 25s.
                ping_interval.tick().await;

                loop {
                    tokio::select! {
                        changed = config_rx.changed() => {
                            let _ = ws_stream.close(None).await;
                            connected.store(false, Ordering::SeqCst);
                            if changed.is_err() {
                                return;
                            }
                            backoff_secs = 2;
                            break;
                        }
                        _ = ping_interval.tick() => {
                            if ws_stream.send(Message::Ping(Default::default())).await.is_err() {
                                break;
                            }
                        }
                        incoming = ws_stream.next() => {
                            match incoming {
                                Some(Ok(Message::Text(text))) => {
                                    handle_presence_message(&text, &discord);
                                }
                                Some(Ok(Message::Ping(payload))) => {
                                    if ws_stream.send(Message::Pong(payload)).await.is_err() {
                                        break;
                                    }
                                }
                                Some(Ok(Message::Pong(_)))
                                | Some(Ok(Message::Binary(_)))
                                | Some(Ok(Message::Frame(_))) => {}
                                Some(Ok(Message::Close(_))) | Some(Err(_)) | None => {
                                    break;
                                }
                            }
                        }
                    }
                }

                connected.store(false, Ordering::SeqCst);
            }
            Err(_) => {
                connected.store(false, Ordering::SeqCst);
            }
        }

        // Exponential backoff (2s -> 4s -> 8s -> 16s -> 30s), interrupted immediately by config updates.
        let wait = Duration::from_secs(backoff_secs);
        backoff_secs = (backoff_secs.saturating_mul(2)).min(30);

        tokio::select! {
            changed = config_rx.changed() => {
                if changed.is_err() {
                    break;
                }
                backoff_secs = 2;
            }
            _ = tokio::time::sleep(wait) => {}
        }
    }
}

fn handle_presence_message(raw_text: &str, discord: &Arc<Mutex<DiscordManager>>) {
    let Ok(event) = serde_json::from_str::<PresenceWsEvent>(raw_text) else {
        return;
    };
    if event.event_type != "presence" {
        return;
    }

    if let Ok(mut guard) = discord.lock() {
        match event.presence {
            Some(now_playing) => {
                guard.set_companion_presence(DiscordPresenceInput::from(now_playing))
            }
            None => guard.clear_companion_presence(),
        }
    }
}

fn normalize_server_url(raw: &str) -> String {
    let trimmed = raw.trim().trim_end_matches('/');
    if matches!(
        trimmed,
        "" | "https://anirev.el-revolv.bond" | "https://anirev.el-revolv.duckdns.org"
    ) {
        return DEFAULT_SERVER_URL.to_string();
    }
    if trimmed.starts_with("http://")
        || trimmed.starts_with("https://")
        || trimmed.starts_with("ws://")
        || trimmed.starts_with("wss://")
    {
        trimmed.to_string()
    } else {
        format!("https://{trimmed}")
    }
}

fn build_presence_ws_url(server_url: &str, token: &str) -> Option<String> {
    let normalized = normalize_server_url(server_url);
    let mut parsed = Url::parse(&normalized).ok()?;

    let ws_scheme = match parsed.scheme() {
        "https" | "wss" => "wss",
        "http" | "ws" => "ws",
        _ => return None,
    };

    parsed.set_scheme(ws_scheme).ok()?;
    parsed.set_path("/ws/presence");
    parsed.set_fragment(None);
    {
        let mut pairs = parsed.query_pairs_mut();
        pairs.clear();
        pairs.append_pair("token", token);
    }

    Some(parsed.into())
}

fn load_config(path: &Path) -> Option<CompanionConfig> {
    let content = fs::read_to_string(path).ok()?;
    let cfg: CompanionConfig = serde_json::from_str(&content).ok()?;
    cfg.token
        .as_deref()
        .map(str::trim)
        .filter(|t| !t.is_empty())?;
    Some(cfg)
}

fn save_config(path: &Path, cfg: &CompanionConfig) {
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(serialized) = serde_json::to_string_pretty(cfg) {
        let _ = fs::write(path, serialized);
    }
}
