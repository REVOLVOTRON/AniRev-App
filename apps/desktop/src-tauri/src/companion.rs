use crate::discord::DiscordManager;
use crate::presence_auth::build_presence_request;
use crate::types::{DiscordPresenceInput, PresenceWsEvent};
use futures_util::{SinkExt, StreamExt};
use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::watch;
use tokio_tungstenite::connect_async;
use tokio_tungstenite::tungstenite::{Error as WebSocketError, Message};

const LEGACY_CONFIG_FILENAME: &str = "companion.json";

#[derive(Clone, PartialEq, Eq)]
struct CompanionConfig {
    server_url: String,
    ticket: String,
}

/// Erase pre-ticket credentials after an upgrade without loading them.
pub(crate) fn remove_legacy_credentials(app_data_dir: &Path) {
    if let Err(err) = fs::remove_file(app_data_dir.join(LEGACY_CONFIG_FILENAME)) {
        if err.kind() != std::io::ErrorKind::NotFound {
            eprintln!("AniRev could not remove old companion settings; delete the obsolete companion.json file");
        }
    }
}

pub struct CompanionHandle {
    config_tx: watch::Sender<Option<CompanionConfig>>,
    connected: Arc<AtomicBool>,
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
        }
    }

    pub fn configure(&self, server_url: String, token: Option<String>) -> Result<(), String> {
        let Some(ticket) = token else {
            self.stop();
            return Ok(());
        };
        if build_presence_request(&server_url, &ticket).is_none() {
            return Err("Invalid AniRev companion endpoint or scoped credential".into());
        }
        let next = Some(CompanionConfig { server_url, ticket });
        self.config_tx.send_if_modified(|current| {
            if *current == next {
                return false;
            }
            *current = next;
            true
        });
        Ok(())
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

        let Some(request) = build_presence_request(&cfg.server_url, &cfg.ticket) else {
            connected.store(false, Ordering::SeqCst);
            if config_rx.changed().await.is_err() {
                break;
            }
            continue;
        };

        let connect_outcome = tokio::select! {
            changed = config_rx.changed() => {
                let changed: Result<(), tokio::sync::watch::error::RecvError> = changed;
                if changed.is_err() {
                    break;
                }
                backoff_secs = 2;
                continue;
            }
            res = connect_async(request) => res,
        };

        let spent = match connect_outcome {
            Ok((mut ws_stream, _)) => {
                connected.store(true, Ordering::SeqCst);
                backoff_secs = 2;

                let mut ping_interval = tokio::time::interval(Duration::from_secs(25));
                // Consume the immediate first tick so the first ping fires after 25s.
                ping_interval.tick().await;

                loop {
                    tokio::select! {
                        changed = config_rx.changed() => {
                            let changed: Result<(), tokio::sync::watch::error::RecvError> = changed;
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
                true
            }
            Err(error) => {
                connected.store(false, Ordering::SeqCst);
                matches!(error, WebSocketError::Http(response)
                    if matches!(response.status().as_u16(), 401 | 403))
            }
        };
        if spent {
            // A successful handshake consumes the ticket. Wait for the WebView
            // to furnish a new one instead of replaying a spent credential.
            let awaiting_refresh = config_rx.borrow().as_ref() == Some(&cfg);
            if awaiting_refresh && config_rx.changed().await.is_err() {
                break;
            }
            continue;
        }

        // Exponential backoff (2s -> 4s -> 8s -> 16s -> 30s), interrupted immediately by config updates.
        let wait = Duration::from_secs(backoff_secs);
        backoff_secs = (backoff_secs.saturating_mul(2)).min(30);

        tokio::select! {
            changed = config_rx.changed() => {
                let changed: Result<(), tokio::sync::watch::error::RecvError> = changed;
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
