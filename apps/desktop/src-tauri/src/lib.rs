mod torrent;
mod types;
mod updater;
mod launcher_health;

#[cfg(desktop)]
mod companion;
#[cfg(desktop)]
mod presence_auth;
#[cfg(desktop)]
mod discord;
#[cfg(desktop)]
mod tray;

use tauri::{AppHandle, Manager, State};
use types::{
    ClientTorrentInfo, DesktopStatus, DiscordPresenceInput, TorrentEngineStatus, UpdateCheckResult,
};

#[cfg(desktop)]
use std::sync::atomic::{AtomicBool, Ordering};
#[cfg(desktop)]
use std::sync::{Arc, Mutex};
#[cfg(desktop)]
use tauri::{WebviewWindow, WindowEvent};

#[cfg(desktop)]
pub struct DesktopAppState {
    pub discord: Arc<Mutex<discord::DiscordManager>>,
    pub companion: companion::CompanionHandle,
    pub always_on_top: AtomicBool,
    pub quitting: AtomicBool,
}

#[cfg(desktop)]
impl DesktopAppState {
    fn new() -> Self {
        let discord = Arc::new(Mutex::new(discord::DiscordManager::new()));
        let companion = companion::CompanionHandle::spawn(Arc::clone(&discord));
        Self {
            discord,
            companion,
            always_on_top: AtomicBool::new(false),
            quitting: AtomicBool::new(false),
        }
    }
}

#[cfg(desktop)]
#[tauri::command]
fn set_discord_presence(
    state: State<'_, DesktopAppState>,
    payload: DiscordPresenceInput,
) -> Result<(), String> {
    let mut guard = state
        .discord
        .lock()
        .map_err(|_| "Failed to acquire Discord presence state lock".to_string())?;
    guard.set_presence(payload);
    Ok(())
}

#[cfg(not(desktop))]
#[tauri::command]
fn set_discord_presence(_payload: DiscordPresenceInput) -> Result<(), String> {
    Ok(())
}

#[cfg(desktop)]
#[tauri::command]
fn clear_discord_presence(state: State<'_, DesktopAppState>) -> Result<(), String> {
    let mut guard = state
        .discord
        .lock()
        .map_err(|_| "Failed to acquire Discord presence state lock".to_string())?;
    guard.clear_presence();
    Ok(())
}

#[cfg(not(desktop))]
#[tauri::command]
fn clear_discord_presence() -> Result<(), String> {
    Ok(())
}

#[cfg(desktop)]
#[tauri::command]
fn set_discord_rpc_enabled(
    app: AppHandle,
    state: State<'_, DesktopAppState>,
    enabled: bool,
) -> Result<(), String> {
    let mut guard = state
        .discord
        .lock()
        .map_err(|_| "Failed to acquire Discord presence state lock".to_string())?;
    guard.set_enabled(enabled);

    if let Some(handles) = app.try_state::<tray::TrayMenuHandles>() {
        let _ = handles.discord_rpc.set_checked(enabled);
    }

    Ok(())
}

#[cfg(not(desktop))]
#[tauri::command]
fn set_discord_rpc_enabled(_enabled: bool) -> Result<(), String> {
    Ok(())
}

#[cfg(desktop)]
#[tauri::command]
fn set_always_on_top(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, DesktopAppState>,
    enabled: bool,
) -> Result<(), String> {
    window
        .set_always_on_top(enabled)
        .map_err(|err| format!("Failed to update always-on-top: {}", err))?;

    state.always_on_top.store(enabled, Ordering::SeqCst);
    if let Some(handles) = app.try_state::<tray::TrayMenuHandles>() {
        let _ = handles.always_on_top.set_checked(enabled);
    }

    Ok(())
}

#[cfg(not(desktop))]
#[tauri::command]
fn set_always_on_top(_enabled: bool) -> Result<(), String> {
    Ok(())
}

#[cfg(desktop)]
#[tauri::command]
fn configure_companion_sync(
    state: State<'_, DesktopAppState>,
    server_url: String,
    token: Option<String>,
) -> Result<(), String> {
    state.companion.configure(server_url, token)
}

#[cfg(not(desktop))]
#[tauri::command]
fn configure_companion_sync(_server_url: String, _token: Option<String>) -> Result<(), String> {
    Ok(())
}

#[cfg(desktop)]
#[tauri::command]
fn get_desktop_status(state: State<'_, DesktopAppState>) -> Result<DesktopStatus, String> {
    let diag = state
        .discord
        .lock()
        .map(|guard| guard.diagnostics())
        .unwrap_or(discord::DiscordDiagnostics {
            enabled: false,
            connected: false,
            username: None,
            last_error: Some("Lock unavailable".to_string()),
            current_activity: None,
        });

    Ok(DesktopStatus {
        discord_enabled: diag.enabled,
        discord_connected: diag.connected,
        discord_username: diag.username,
        discord_last_error: diag.last_error,
        discord_current_activity: diag.current_activity,
        always_on_top: state.always_on_top.load(Ordering::SeqCst),
        companion_connected: state.companion.is_connected(),
        presence_header_auth: true,
    })
}

#[cfg(not(desktop))]
#[tauri::command]
fn get_desktop_status() -> Result<DesktopStatus, String> {
    Ok(DesktopStatus {
        discord_enabled: false,
        discord_connected: false,
        discord_username: None,
        discord_last_error: None,
        discord_current_activity: None,
        always_on_top: false,
        companion_connected: false,
        presence_header_auth: false,
    })
}

#[cfg(desktop)]
#[tauri::command]
fn test_discord_rpc(state: State<'_, DesktopAppState>) -> Result<DesktopStatus, String> {
    let diag = state
        .discord
        .lock()
        .map(|mut guard| guard.force_test_presence())
        .map_err(|_| "Failed to acquire Discord state lock".to_string())?;

    Ok(DesktopStatus {
        discord_enabled: diag.enabled,
        discord_connected: diag.connected,
        discord_username: diag.username,
        discord_last_error: diag.last_error,
        discord_current_activity: diag.current_activity,
        always_on_top: state.always_on_top.load(Ordering::SeqCst),
        companion_connected: state.companion.is_connected(),
        presence_header_auth: true,
    })
}

#[cfg(not(desktop))]
#[tauri::command]
fn test_discord_rpc() -> Result<DesktopStatus, String> {
    get_desktop_status()
}

#[tauri::command]
async fn probe_launcher_health(
    webview: tauri::WebviewWindow,
    server_url: String,
) -> Result<bool, String> {
    let source = webview.url().map_err(|_| "Invalid launcher origin".to_string())?;
    if webview.label() != "main" || !launcher_health::is_bundle_launcher(&source) {
        return Err("Launcher-only command".to_string());
    }
    Ok(launcher_health::probe(&server_url).await)
}

#[tauri::command]
fn get_app_version() -> String {
    updater::current_version()
}

#[cfg(desktop)]
#[tauri::command]
async fn check_for_updates(app: AppHandle) -> Result<UpdateCheckResult, String> {
    updater::check_for_updates(&app).await
}

#[cfg(not(desktop))]
#[tauri::command]
async fn check_for_updates() -> Result<UpdateCheckResult, String> {
    updater::check_for_updates().await
}

#[cfg(desktop)]
#[tauri::command]
async fn install_update(
    app: AppHandle,
    state: State<'_, DesktopAppState>,
) -> Result<(), String> {
    updater::install_update(&app, &state).await
}

#[cfg(not(desktop))]
#[tauri::command]
async fn install_update() -> Result<(), String> {
    Err("Use APK download on Android".to_string())
}

#[tauri::command]
async fn torrent_engine_status(
    torrents: State<'_, torrent::TorrentManager>,
) -> Result<TorrentEngineStatus, String> {
    Ok(torrents.status().await)
}

#[tauri::command]
async fn torrent_add_magnet(
    app: AppHandle,
    torrents: State<'_, torrent::TorrentManager>,
    magnet: String,
) -> Result<ClientTorrentInfo, String> {
    torrents.add_magnet(&app, magnet).await
}

#[tauri::command]
async fn torrent_list(
    torrents: State<'_, torrent::TorrentManager>,
) -> Result<Vec<ClientTorrentInfo>, String> {
    torrents.list().await
}

#[tauri::command]
async fn torrent_remove(
    torrents: State<'_, torrent::TorrentManager>,
    id: usize,
    delete_files: bool,
) -> Result<(), String> {
    torrents.remove(id, delete_files).await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let _ = rustls::crypto::ring::default_provider().install_default();

    let builder = tauri::Builder::default().manage(torrent::TorrentManager::new());

    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let app_handle = window.app_handle();
                let is_quitting = app_handle
                    .try_state::<DesktopAppState>()
                    .map(|s| s.quitting.load(Ordering::SeqCst))
                    .unwrap_or(false);

                // Keep running in system tray so Companion Discord RPC stays alive in background
                // when tray is active; exit cleanly when user chooses "Выход" from tray.
                let has_tray = app_handle.try_state::<tray::TrayMenuHandles>().is_some();
                if !is_quitting && has_tray {
                    api.prevent_close();
                    let _ = window.hide();
                } else {
                    if let Some(state) = app_handle.try_state::<DesktopAppState>() {
                        state.companion.stop();
                        if let Ok(mut discord) = state.discord.lock() {
                            discord.shutdown();
                        }
                    }
                    if let Some(torrents) = app_handle.try_state::<torrent::TorrentManager>() {
                        torrents.shutdown_sync();
                    }
                }
            }
        });

    builder
        .setup(|app| {
            #[cfg(desktop)]
            let startup_discord = {
                let state = DesktopAppState::new();
                if let Ok(app_data_dir) = app.path().app_data_dir() {
                    companion::remove_legacy_credentials(&app_data_dir);
                }
                let startup_discord = Arc::clone(&state.discord);
                app.manage(state);
                startup_discord
            };

            let main_window = app
                .config()
                .app
                .windows
                .iter()
                .find(|window| window.label == "main")
                .ok_or("missing AniRev main window configuration")?;
            // In-frame ad filter for every embedded player (all platforms):
            // uBlock Origin Lite domain lists + Kodik path rules.
            let ad_domains = serde_json::to_string(include_str!("adblock_domains.txt"))
                .unwrap_or_else(|_| "\"\"".to_string());
            let kodik_filter = format!(
                "({})({}, {});",
                include_str!("kodik_filter.js"),
                include_str!("../../../../extensions/kodik-adblock/rules.json"),
                ad_domains
            );
            #[cfg(windows)]
            let kodik_upscale = format!(
                "{}({}, () => {{\nconst module = {{ exports: {{}} }};\nconst exports = module.exports;\n{}\nreturn module.exports;\n}});",
                include_str!("kodik_upscale.js"),
                include_str!("kodik_anime4k_settings.js"),
                include_str!("vendor/anime4k-webgpu.js"),
            );
            let make_window_builder = || {
                tauri::WebviewWindowBuilder::from_config(app, main_window)
                    .map(|b| b.initialization_script_for_all_frames(kodik_filter.clone()))
                    .map(|builder| {
                        #[cfg(windows)]
                        let builder = builder.initialization_script_for_all_frames(kodik_upscale.clone());
                        builder
                    })
            };

            // Windows: WebView2 is Chromium, so load the real uBlock Origin Lite extension.
            // If WebView2 rejects the extension (old runtime, policy, ...), fall back to the
            // built-in filter instead of failing to start.
            #[cfg(windows)]
            {
                let ubol_dir = app
                    .path()
                    .resolve("webview-extensions", tauri::path::BaseDirectory::Resource)
                    .ok()
                    .filter(|dir| dir.join("ubol").join("manifest.json").exists());
                let with_extensions = match ubol_dir {
                    Some(dir) => make_window_builder()?
                        .browser_extensions_enabled(true)
                        .extensions_path(dir)
                        .build()
                        .map_err(|err| {
                            eprintln!("[anirev] uBlock Origin Lite failed to load: {err}");
                            err
                        })
                        .is_ok(),
                    None => {
                        eprintln!("[anirev] uBlock Origin Lite not bundled, using built-in filter only");
                        false
                    }
                };
                if !with_extensions {
                    make_window_builder()?.build()?;
                }
            }
            #[cfg(not(windows))]
            make_window_builder()?.build()?;

            #[cfg(desktop)]
            {
                // Retry the idle presence once in case Discord is still starting.
                std::thread::spawn(move || {
                    if let Ok(mut guard) = startup_discord.lock() {
                        guard.set_idle_presence();
                    }
                    std::thread::sleep(std::time::Duration::from_secs(10));
                    if let Ok(mut guard) = startup_discord.lock() {
                        guard.set_idle_presence();
                    }
                });

                if let Err(err) = tray::setup_tray(app) {
                    eprintln!("[anirev] Failed to initialize system tray: {}", err);
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            set_discord_presence,
            clear_discord_presence,
            set_discord_rpc_enabled,
            set_always_on_top,
            configure_companion_sync,
            get_desktop_status,
            test_discord_rpc,
            probe_launcher_health,
            get_app_version,
            check_for_updates,
            install_update,
            torrent_engine_status,
            torrent_add_magnet,
            torrent_list,
            torrent_remove
        ])
        .run(tauri::generate_context!())
        .expect("error while running AniRev client");
}
