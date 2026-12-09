use crate::types::UpdateCheckResult;

#[cfg(desktop)]
const GITHUB_LATEST_RELEASE_URL: &str =
    "https://github.com/REVOLVOTRON/AniRev-App/releases/latest";

#[cfg(not(desktop))]
const ANDROID_APK_DOWNLOAD_URL: &str =
    "https://github.com/REVOLVOTRON/AniRev-App/releases/latest/download/AniRev-android-arm64.apk";

pub fn current_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[cfg(desktop)]
pub async fn check_for_updates(app: &tauri::AppHandle) -> Result<UpdateCheckResult, String> {
    use tauri_plugin_updater::UpdaterExt;

    let current = current_version();
    let updater = app
        .updater()
        .map_err(|err| format!("Failed to initialize updater: {}", err))?;

    let maybe_update = updater
        .check()
        .await
        .map_err(|err| format!("Failed to check for updates: {}", err))?;

    match maybe_update {
        Some(update) => Ok(UpdateCheckResult {
            available: true,
            current_version: current,
            latest_version: Some(update.version),
            notes: update.body,
            pub_date: update.date.map(|d| d.to_string()),
            download_url: Some(GITHUB_LATEST_RELEASE_URL.to_string()),
            platform: "desktop".to_string(),
        }),
        None => Ok(UpdateCheckResult {
            available: false,
            current_version: current,
            latest_version: None,
            notes: None,
            pub_date: None,
            download_url: None,
            platform: "desktop".to_string(),
        }),
    }
}

#[cfg(not(desktop))]
pub async fn check_for_updates() -> Result<UpdateCheckResult, String> {
    Ok(UpdateCheckResult {
        available: false,
        current_version: current_version(),
        latest_version: None,
        notes: None,
        pub_date: None,
        download_url: Some(ANDROID_APK_DOWNLOAD_URL.to_string()),
        platform: "mobile".to_string(),
    })
}

#[cfg(desktop)]
pub async fn install_update(
    app: &tauri::AppHandle,
    state: &crate::DesktopAppState,
) -> Result<(), String> {
    use std::sync::atomic::Ordering;
    use tauri::Manager;
    use tauri_plugin_updater::UpdaterExt;

    let updater = app
        .updater()
        .map_err(|err| format!("Failed to initialize updater: {}", err))?;

    let maybe_update = updater
        .check()
        .await
        .map_err(|err| format!("Failed to check for updates: {}", err))?;

    let Some(update) = maybe_update else {
        return Err("У вас уже установлена последняя версия AniRev".to_string());
    };

    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|err| format!("Failed to download and install update: {}", err))?;

    state.quitting.store(true, Ordering::SeqCst);
    state.companion.stop();
    if let Ok(mut discord) = state.discord.lock() {
        discord.shutdown();
    }
    if let Some(torrents) = app.try_state::<crate::torrent::TorrentManager>() {
        torrents.shutdown().await;
    }

    app.restart();
}
