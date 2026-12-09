use crate::types::{ClientTorrentFile, ClientTorrentInfo, TorrentEngineStatus};
use librqbit::api::{ApiTorrentListOpts, TorrentDetailsResponse, TorrentStats};
use librqbit::{AddTorrent, AddTorrentOptions, Api, DhtSessionConfig, Session, SessionOptions};
use librqbit_dualstack_sockets::TcpListener;
use std::net::SocketAddr;
#[cfg(desktop)]
use std::time::Duration;
use tauri::{AppHandle, Manager};
use tokio::sync::Mutex;

const CORS_ALLOW_PATTERN: &str =
    "^https?://(anirev\\.online|anirev\\.el-revolv\\.bond|anirev\\.el-revolv\\.duckdns\\.org|localhost(:[0-9]+)?|127\\.0\\.0\\.1(:[0-9]+)?|tauri\\.localhost)$";

struct RunningEngine {
    api: Api,
    http_base_url: String,
}

pub struct TorrentManager {
    engine: Mutex<Option<RunningEngine>>,
}

impl TorrentManager {
    pub fn new() -> Self {
        Self {
            engine: Mutex::new(None),
        }
    }

    async fn ensure_engine(&self, app: &AppHandle) -> Result<(Api, String), String> {
        let mut guard = self.engine.lock().await;
        if let Some(ref running) = *guard {
            return Ok((running.api.clone(), running.http_base_url.clone()));
        }

        let base_cache = app
            .path()
            .app_cache_dir()
            .or_else(|_| app.path().app_data_dir())
            .unwrap_or_else(|_| std::env::temp_dir().join("anirev"));
        let download_dir = base_cache.join("torrents");
        std::fs::create_dir_all(&download_dir)
            .map_err(|err| format!("Failed to create torrent cache directory: {}", err))?;

        // Allow WebView origins (production HTTPS, local dev, and Tauri localhost) to stream
        // with full CORS + HTTP Range seeking from the local librqbit HTTP server.
        std::env::set_var("CORS_ALLOW_REGEXP", CORS_ALLOW_PATTERN);

        let session = Session::new_with_opts(
            download_dir,
            SessionOptions {
                dht: Some(DhtSessionConfig {
                    persistence: None,
                    ..Default::default()
                }),
                fastresume: false,
                persistence: None,
                ..Default::default()
            },
        )
        .await
        .map_err(|err| format!("Failed to initialize embedded torrent engine: {err:#}"))?;

        let api = Api::new(session.clone(), None, None);

        let listener = TcpListener::bind_tcp(
            SocketAddr::from(([127, 0, 0, 1], 0)),
            Default::default(),
        )
        .map_err(|err| format!("Failed to bind local torrent HTTP server: {err:#}"))?;
        let bound_addr = listener.bind_addr();
        let http_base_url = format!("http://127.0.0.1:{}", bound_addr.port());

        let http_api = librqbit::http_api::HttpApi::new(api.clone(), None);
        let http_fut = http_api.make_http_api_and_run(listener, None);
        session.spawn(
            tracing::debug_span!("anirev_torrent_http"),
            "http_api",
            http_fut,
        );

        *guard = Some(RunningEngine {
            api: api.clone(),
            http_base_url: http_base_url.clone(),
        });

        Ok((api, http_base_url))
    }

    pub async fn status(&self) -> TorrentEngineStatus {
        let guard = self.engine.lock().await;
        match *guard {
            Some(ref running) => {
                let active = running.api.api_torrent_list().torrents.len();
                TorrentEngineStatus {
                    available: true,
                    mode: "embedded".to_string(),
                    http_base_url: Some(running.http_base_url.clone()),
                    active_torrents: active,
                }
            }
            None => TorrentEngineStatus {
                available: true,
                mode: "embedded".to_string(),
                http_base_url: None,
                active_torrents: 0,
            },
        }
    }

    pub async fn add_magnet(
        &self,
        app: &AppHandle,
        magnet: String,
    ) -> Result<ClientTorrentInfo, String> {
        let clean = magnet.trim();
        if clean.is_empty() {
            return Err("Magnet-ссылка не может быть пустой".to_string());
        }

        let (api, http_base_url) = self.ensure_engine(app).await?;

        let response = api
            .api_add_torrent(
                AddTorrent::from_url(clean),
                Some(AddTorrentOptions {
                    overwrite: true,
                    ..Default::default()
                }),
            )
            .await
            .map_err(|err| format!("Не удалось добавить торрент: {err:#}"))?;

        let id = response
            .id
            .ok_or_else(|| "Торрент добавлен без идентификатора".to_string())?;

        let stats = api.api_stats_v1(id.into()).ok();
        let details = api.api_torrent_details(id.into()).unwrap_or(response.details);

        Ok(build_torrent_info(
            id,
            &details,
            stats.as_ref(),
            &http_base_url,
        ))
    }

    pub async fn list(&self) -> Result<Vec<ClientTorrentInfo>, String> {
        let (api, http_base_url) = {
            let guard = self.engine.lock().await;
            match *guard {
                Some(ref running) => (running.api.clone(), running.http_base_url.clone()),
                None => return Ok(Vec::new()),
            }
        };

        let listed = api.api_torrent_list_ext(ApiTorrentListOpts { with_stats: true });
        let mut result = Vec::with_capacity(listed.torrents.len());

        for mut item in listed.torrents {
            let Some(id) = item.id else {
                continue;
            };
            let live_stats = item.stats.take().or_else(|| api.api_stats_v1(id.into()).ok());
            let details = api.api_torrent_details(id.into()).unwrap_or(item);
            result.push(build_torrent_info(
                id,
                &details,
                live_stats.as_ref(),
                &http_base_url,
            ));
        }

        Ok(result)
    }

    pub async fn remove(&self, id: usize, delete_files: bool) -> Result<(), String> {
        let api = {
            let guard = self.engine.lock().await;
            match *guard {
                Some(ref running) => running.api.clone(),
                None => return Ok(()),
            }
        };

        if delete_files {
            api.api_torrent_action_delete(id.into())
                .await
                .map_err(|err| format!("Не удалось удалить торрент и файлы: {err:#}"))?;
        } else {
            api.api_torrent_action_forget(id.into())
                .await
                .map_err(|err| format!("Не удалось удалить торрент: {err:#}"))?;
        }

        Ok(())
    }

    #[cfg(desktop)]
    pub async fn shutdown(&self) {
        let running = {
            let mut guard = self.engine.lock().await;
            guard.take()
        };

        if let Some(engine) = running {
            let _ = tokio::time::timeout(
                Duration::from_millis(1500),
                engine.api.session().stop(),
            )
            .await;
        }
    }

    #[cfg(desktop)]
    pub fn shutdown_sync(&self) {
        if tokio::runtime::Handle::try_current().is_ok() {
            if let Ok(mut guard) = self.engine.try_lock() {
                if let Some(running) = guard.take() {
                    let session = running.api.session().clone();
                    tauri::async_runtime::spawn(async move {
                        session.stop().await;
                    });
                }
            }
        } else {
            tauri::async_runtime::block_on(self.shutdown());
        }
    }
}

fn build_torrent_info(
    id: usize,
    details: &TorrentDetailsResponse,
    stats: Option<&TorrentStats>,
    http_base_url: &str,
) -> ClientTorrentInfo {
    let name = details
        .name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
        .unwrap_or_else(|| format!("Torrent #{}", id));

    let (progress_percent, download_speed_bps, peers, state) = match stats {
        Some(s) => {
            let pct = if s.total_bytes > 0 {
                ((s.progress_bytes as f64 / s.total_bytes as f64) * 100.0).clamp(0.0, 100.0)
            } else if s.finished {
                100.0
            } else {
                0.0
            };
            let speed = s
                .live
                .as_ref()
                .map(|l| l.download_speed.as_bytes())
                .unwrap_or(0);
            let live_peers = s
                .live
                .as_ref()
                .map(|l| l.snapshot.peer_stats.live)
                .unwrap_or(0);
            (pct, speed, live_peers, s.state.to_string())
        }
        None => (0.0, 0, 0, "initializing".to_string()),
    };

    let files = details
        .files
        .as_deref()
        .unwrap_or(&[])
        .iter()
        .enumerate()
        .map(|(idx, f)| ClientTorrentFile {
            index: idx,
            name: f.name.clone(),
            size_bytes: f.length,
            stream_url: format!("{}/torrents/{}/stream/{}", http_base_url, id, idx),
            is_video: is_video_filename(&f.name),
        })
        .collect();

    ClientTorrentInfo {
        id,
        info_hash: details.info_hash.clone(),
        name,
        progress_percent,
        download_speed_bps,
        peers,
        state,
        files,
    }
}

fn is_video_filename(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.ends_with(".mp4")
        || lower.ends_with(".mkv")
        || lower.ends_with(".webm")
        || lower.ends_with(".m4v")
        || lower.ends_with(".mov")
}
