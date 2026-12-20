# AniRev Cross-Platform Client (Tauri v2)

Кроссплатформенный нативный клиент **AniRev** (Obsidian Cinema) на базе **Rust + Tauri v2** для **Windows** (`.exe` NSIS / `.msi`), **macOS** (`.dmg`), **Linux** (`.AppImage` / `.deb`), а также мобильных платформ **Android** (`.apk`) и **iOS**.

---

## Возможности

- **Подключение к продакшн-серверу (`https://anirev.online`) и умный загрузчик:** тёмный экран запуска Obsidian Cinema (`#09090B`) открывает веб-приложение только после HTTP 200 и подтверждения от JSON `/health`. При недоступном или нездоровом сервере позволяет повторить подключение или указать собственный адрес сервера (сохраняется в `localStorage`).
- **Фильтр рекламы Kodik:** приложение блокирует известные рекламные запросы XHR и Fetch внутри плеера на AniRev. На Android для фильтра нужна актуальная версия системного WebView с поддержкой сценариев при создании документа.
- **Официальный Discord Rich Presence (Desktop, локальный `discord-ipc`):**
  - Название тайтла, серия, студия озвучки, пометка `с телефона` (при просмотре с мобильного) или `На паузе`.
  - Прогресс-таймер (`start`/`end` во время воспроизведения), постер тайтла (`large_image`) и интерактивные кнопки (*«Смотреть вместе»* для комнат Watch Together или *«Открыть AniRev»*).
  - Полностью бесшумная деградация, если Discord не запущен (ленивое переподключение при следующем обновлении).
- **Companion Discord RPC (Телефон / Веб / ТВ → ПК):**
  - Фоновая асинхронная задача (`tokio` + `tokio-tungstenite` с `rustls`, без зависимости от OpenSSL) подключается к `wss://<host>/ws/presence?token=<token>` с экспоненциальным реконнектом и транслирует статус просмотра с любого вашего устройства напрямую в Discord на ПК.
  - Конфигурация сохраняется в `companion.json` в каталоге данных приложения и автоматически восстанавливается при следующем запуске.
- **Системный трей (Desktop):**
  - Пункты меню: **Открыть AniRev**, **Поверх всех окон**, **Discord RPC**, **Выход**.
  - Нажатие на крестик окна сворачивает клиент в трей, чтобы Companion Discord RPC продолжал работать в фоне; пункт **Выход** корректно очищает Discord-активность и завершает приложение.
- **Встроенный Rust BitTorrent HTTP-стример (`librqbit 9.1.0`, Desktop + Android):**
  - Чистый Rust TLS (`rust-tls` / `ring`, без зависимости от OpenSSL), ленивый запуск при первом добавлении magnet-ссылки, кэш в `<app_cache_dir>/torrents`.
  - Локальный HTTP-сервер на `127.0.0.1:<port>` с поддержкой `Range`-запросов (мгновенная перемотка в плеере) и CORS для продакшн-оригина и локальной разработки.
  - Автоматическая остановка активных торрентов при выходе через трей или перезапуске после автообновления.
- **Готовность к Android и iOS:**
  - `crate-type = ["staticlib", "cdylib", "rlib"]`, точка входа `#[cfg_attr(mobile, tauri::mobile_entry_point)]`, десктопные зависимости (`discord-rich-presence`, `tray-icon`, `tokio-tungstenite`, `tauri-plugin-updater`) изолированы под `[target.'cfg(not(any(target_os = "android", target_os = "ios")))'.dependencies]` и `#[cfg(desktop)]`, а встроенный торрент-движок `librqbit` работает и на Desktop, и на Android.

---

## Tauri IPC-команды (JS Bridge)

Все 13 команд зарегистрированы и на десктопе, и на мобильных платформах. Доступ разрешён как локальному загрузчику, так и продакшн-оригину `https://anirev.online` через `src-tauri/capabilities/default.json` и `src-tauri/capabilities/desktop.json`.

| Команда | Аргументы JS (`invoke`) | Возврат | Описание |
| :--- | :--- | :--- | :--- |
| `set_discord_presence` | `{ payload: { animeAlias?, title, episode, studio?, posterUrl?, currentTime?, duration?, isPlaying, roomCode?, device? } }` | `void` | Обновляет локальный Discord Rich Presence |
| `clear_discord_presence` | — | `void` | Очищает активность в Discord |
| `set_discord_rpc_enabled` | `{ enabled: boolean }` | `void` | Включает/выключает Discord RPC (синхронизируется с треем) |
| `set_always_on_top` | `{ enabled: boolean }` | `void` | Включает/выключает режим «Поверх всех окон» (синхронизируется с треем) |
| `configure_companion_sync` | `{ serverUrl: string, token: string \| null }` | `void` | Сохраняет настройки Companion RPC и запускает/перезапускает WebSocket-подключение |
| `get_desktop_status` | — | `{ discordEnabled, alwaysOnTop, companionConnected }` | Возвращает текущее состояние десктопных функций |
| `get_app_version` | — | `string` | Возвращает текущую версию приложения (`CARGO_PKG_VERSION`, например `0.4.0`) |
| `check_for_updates` | — | `{ available, currentVersion, latestVersion, notes, pubDate, downloadUrl, platform }` | Проверяет наличие обновлений через Tauri Updater (Desktop) или возвращает ссылку на APK (Mobile) |
| `install_update` | — | `void` | Скачивает подписанное обновление, устанавливает, корректно закрывает Discord RPC и торренты и перезапускает приложение |
| `torrent_engine_status` | — | `{ available, mode, httpBaseUrl, activeTorrents }` | Возвращает статус встроенного `librqbit` движка (`mode: "embedded"`) |
| `torrent_add_magnet` | `{ magnet: string }` | `ClientTorrentInfo` | Добавляет magnet-ссылку (или `.torrent` URL) и возвращает список файлов со ссылками `streamUrl` |
| `torrent_list` | — | `ClientTorrentInfo[]` | Возвращает список активных торрентов с прогрессом, скоростью, пирами и ссылками `streamUrl` |
| `torrent_remove` | `{ id: number, deleteFiles: boolean }` | `void` | Удаляет торрент из сессии (и опционально удаляет скачанные файлы с диска) |

---

## Требования

1. **Rust Toolchain (`rustup`)** — [rustup.rs](https://rustup.rs/):
   - **Windows:** [Visual Studio C++ Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/) и WebView2 (встроен в Windows 10/11).
   - **macOS:** `xcode-select --install`
   - **Linux (Debian/Ubuntu):**
     ```bash
     sudo apt update && sudo apt install -y libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev patchelf pkg-config
     ```
   - **Android:** Java 17, Android SDK/NDK 27 и Rust-таргеты (`aarch64-linux-android`, `armv7-linux-androideabi`, `x86_64-linux-android`).
2. **Node.js >= 20** (на Windows в PowerShell используйте `npm.cmd` / `npx.cmd`).

---

## Настройка Discord Client ID

Приложение читает `DISCORD_CLIENT_ID` сначала из переменной окружения во время запуска, затем из переменной этапа сборки (`option_env!("DISCORD_CLIENT_ID")`), и при отсутствии использует встроенный fallback:

```powershell
# Windows (PowerShell)
$env:DISCORD_CLIENT_ID = "ВАШ_DISCORD_APPLICATION_ID"
```

```bash
# macOS / Linux
export DISCORD_CLIENT_ID="ВАШ_DISCORD_APPLICATION_ID"
```

---

## Скрипты

```powershell
# Проверка JSON-конфигов и валидности сгенерированных иконок
npm.cmd --workspace=@anirev/desktop run typecheck

# Перегенерация всех иконок (PNG, ICO, ICNS) без внешних зависимостей
npm.cmd --workspace=@anirev/desktop run icons:generate

# Запуск в режиме разработки (подключается к http://localhost:3000)
npm.cmd --workspace=@anirev/desktop run dev

# Сборка релизных установщиков (.exe / .msi / .dmg / .AppImage / .deb)
npm.cmd --workspace=@anirev/desktop run build

# Инициализация и сборка Android APK
npm.cmd --workspace=@anirev/desktop run android:init
npm.cmd --workspace=@anirev/desktop run android:build
```

Автоматическая кроссплатформенная сборка для Windows, macOS Universal, Linux и Android настроена в `.github/workflows/release-clients.yml` (запускается по тегам `v*` и вручную через `workflow_dispatch`).

### Проверка загрузчика

- `node --test scripts/test-launcher.cjs` (из `apps/desktop`) запускает тесты
  страницы запуска на подменённых ответах браузера и нативного IPC.
- `cargo test launcher_health --manifest-path src-tauri/Cargo.toml` проверяет
  локальный нативный запрос, ограничения источника и ответы тестового HTTP-сервера.
- В упакованном клиенте проверку делает только встроенная страница, без учётных
  данных и переходов по редиректам. Для открытой в обычном браузере копии
  загрузчика сервер должен разрешать чтение `/health` через CORS.
