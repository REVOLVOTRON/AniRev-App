use crate::DesktopAppState;
use std::sync::atomic::Ordering;
use tauri::{
    menu::{CheckMenuItem, MenuBuilder, MenuItemBuilder},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    App, AppHandle, Emitter, Manager, Wry,
};

const TRAY_ID: &str = "anirev-tray";
const MENU_OPEN: &str = "open";
const MENU_ALWAYS_ON_TOP: &str = "always_on_top";
const MENU_DISCORD_RPC: &str = "discord_rpc";
const MENU_CHECK_UPDATES: &str = "check_updates";
const MENU_QUIT: &str = "quit";

pub struct TrayMenuHandles {
    pub always_on_top: CheckMenuItem<Wry>,
    pub discord_rpc: CheckMenuItem<Wry>,
}

pub fn setup_tray(app: &App) -> tauri::Result<()> {
    let open_item = MenuItemBuilder::with_id(MENU_OPEN, "Открыть AniRev").build(app)?;
    let always_on_top_item = CheckMenuItem::with_id(
        app,
        MENU_ALWAYS_ON_TOP,
        "Поверх всех окон",
        true,
        false,
        None::<&str>,
    )?;
    let discord_rpc_item = CheckMenuItem::with_id(
        app,
        MENU_DISCORD_RPC,
        "Discord RPC",
        true,
        true,
        None::<&str>,
    )?;
    let check_updates_item =
        MenuItemBuilder::with_id(MENU_CHECK_UPDATES, "Проверить обновления").build(app)?;
    let quit_item = MenuItemBuilder::with_id(MENU_QUIT, "Выход").build(app)?;

    let menu = MenuBuilder::new(app)
        .item(&open_item)
        .separator()
        .item(&always_on_top_item)
        .item(&discord_rpc_item)
        .separator()
        .item(&check_updates_item)
        .separator()
        .item(&quit_item)
        .build()?;

    app.manage(TrayMenuHandles {
        always_on_top: always_on_top_item,
        discord_rpc: discord_rpc_item,
    });

    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .menu(&menu)
        .tooltip("AniRev — Obsidian Cinema")
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        })
        .on_menu_event(|app_handle, event| match event.id().as_ref() {
            MENU_OPEN => {
                show_main_window(app_handle);
            }
            MENU_ALWAYS_ON_TOP => {
                let state = app_handle.state::<DesktopAppState>();
                let next = !state.always_on_top.load(Ordering::SeqCst);
                state.always_on_top.store(next, Ordering::SeqCst);

                if let Some(window) = app_handle.get_webview_window("main") {
                    let _ = window.set_always_on_top(next);
                }
                if let Some(handles) = app_handle.try_state::<TrayMenuHandles>() {
                    let _ = handles.always_on_top.set_checked(next);
                }
            }
            MENU_DISCORD_RPC => {
                let state = app_handle.state::<DesktopAppState>();
                let next = if let Ok(mut discord) = state.discord.lock() {
                    let toggled = !discord.is_enabled();
                    discord.set_enabled(toggled);
                    toggled
                } else {
                    true
                };

                if let Some(handles) = app_handle.try_state::<TrayMenuHandles>() {
                    let _ = handles.discord_rpc.set_checked(next);
                }
            }
            MENU_CHECK_UPDATES => {
                show_main_window(app_handle);
                let _ = app_handle.emit("anirev:check-updates", ());
                if let Some(window) = app_handle.get_webview_window("main") {
                    let _ = window.eval(
                        "window.dispatchEvent(new CustomEvent('anirev:check-updates', { detail: { source: 'tray' } }));",
                    );
                }
            }
            MENU_QUIT => {
                let state = app_handle.state::<DesktopAppState>();
                state.quitting.store(true, Ordering::SeqCst);
                state.companion.stop();
                if let Ok(mut discord) = state.discord.lock() {
                    discord.shutdown();
                }
                if let Some(torrents) = app_handle.try_state::<crate::torrent::TorrentManager>() {
                    torrents.shutdown_sync();
                }
                app_handle.exit(0);
            }
            _ => {}
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    builder.build(app)?;
    Ok(())
}

pub fn show_main_window(app_handle: &AppHandle) {
    if let Some(window) = app_handle.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}
