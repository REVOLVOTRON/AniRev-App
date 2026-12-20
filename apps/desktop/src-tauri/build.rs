fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(
            tauri_build::AppManifest::new().commands(&[
                "set_discord_presence",
                "clear_discord_presence",
                "set_discord_rpc_enabled",
                "set_always_on_top",
                "configure_companion_sync",
                "get_desktop_status",
                "test_discord_rpc",
                "probe_launcher_health",
                "get_app_version",
                "check_for_updates",
                "install_update",
                "torrent_engine_status",
                "torrent_add_magnet",
                "torrent_list",
                "torrent_remove",
            ]),
        ),
    )
    .expect("failed to run tauri-build");
}
