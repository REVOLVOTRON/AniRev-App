<div align="center">

<img src="assets/icon-512.png" alt="AniRev Logo" width="112" height="112" />

# AniRev

**Obsidian Cinema client for Anime, Manga & Light Novels — Windows, macOS, Linux & Android.**

<p>
  <a href="https://github.com/REVOLVOTRON/AniRev-App/releases/latest">
    <img src="https://img.shields.io/github/v/release/REVOLVOTRON/AniRev-App?style=for-the-badge&color=E53935&label=Release" alt="Latest Release" />
  </a>
  <a href="https://github.com/REVOLVOTRON/AniRev-App/releases">
    <img src="https://img.shields.io/github/downloads/REVOLVOTRON/AniRev-App/total?style=for-the-badge&color=18181B&label=Downloads" alt="Downloads" />
  </a>
  <a href="https://github.com/REVOLVOTRON/AniRev-App/actions">
    <img src="https://img.shields.io/github/actions/workflow/status/REVOLVOTRON/AniRev-App/release-clients.yml?style=for-the-badge&label=Build" alt="Build Status" />
  </a>
  <a href="https://anirev.online">
    <img src="https://img.shields.io/badge/Web%20App-anirev.online-E53935?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Web App" />
  </a>
</p>

<p>
  <img src="https://img.shields.io/badge/Windows-0078D6?style=flat-square&logo=windows&logoColor=white" alt="Windows" />
  <img src="https://img.shields.io/badge/macOS-000000?style=flat-square&logo=apple&logoColor=white" alt="macOS" />
  <img src="https://img.shields.io/badge/Linux-FCC624?style=flat-square&logo=linux&logoColor=black" alt="Linux" />
  <img src="https://img.shields.io/badge/Android-3DDC84?style=flat-square&logo=android&logoColor=white" alt="Android" />
  <img src="https://img.shields.io/badge/Tauri%20v2-24C8DB?style=flat-square&logo=tauri&logoColor=black" alt="Tauri v2" />
  <img src="https://img.shields.io/badge/Rust-DEA584?style=flat-square&logo=rust&logoColor=black" alt="Rust" />
  <img src="https://img.shields.io/badge/WebGPU-Anime4K%204K%2F8K-10B981?style=flat-square" alt="WebGPU Anime4K" />
</p>

[Скачать приложение](#-скачать) · [Возможности](#-возможности) · [Скриншоты](#-скриншоты) · [Открыть веб-версию](https://anirev.online)

</div>

---

## ✨ Возможности

- **🚀 Настоящий WebGPU Anime4K (4K / 8K на видеокарте)** — встроенный движок `anime4k-webgpu` с официальными CNN / GAN шейдерами (**Режимы A, B, C, A+A, B+B, C+A**), ручной сборкой конвейера (*Bilateral Mean*, *CNN M/VL/UL*, *GAN ×4 UUL*, *DoG*), перетаскиваемой шторкой сравнения **«До / После»** и живой GPU-статистикой (FPS / мс).
- **🧲 Встроенный Rust BitTorrent-стример (`librqbit`)** — мгновенный P2P-стриминг **1080p BDRip / 4K HDR / Multi-Audio** раздач прямо в плеере без установки сторонних торрент-клиентов и без нагрузки на сервер.
- **🎙️ Десятки озвучек и субтитров** — AniLibria `1080p HLS`, AnimeVost, Kodik, VidNest `1080p EN/JP`, онлайн-субтитры с автоопределением сезона и мгновенным автопереводом на русский + точная синхронизация по таймкоду и фразам.
- **⏭️ Умный плеер AniRev Player** — автопропуск опенингов и эндингов (*AniLibria + AniSkip*), автопереход серий, кинорежим, скриншоты кадра, Picture-in-Picture и горячие клавиши.
- **Встроенная блокировка рекламы.** На Windows в приложение встроен [uBlock Origin Lite](https://github.com/uBlockOrigin/uBOL-home) (GPLv3) со списками uBO, EasyList, EasyPrivacy и RU AdList. На всех платформах (Windows, macOS, Linux, Android) в каждый встроенный плеер дополнительно внедряется фильтр по ~60 000 рекламных доменов из тех же списков: блокируются рекламные запросы, скрипты, баннеры и всплывающие окна. Для просмотра в браузере есть [расширение для Chrome и Edge](https://anirev.online/downloads/anirev-kodik-adblock.zip).
- **🎮 Discord Rich Presence + Companion RPC** — показывает текущее аниме, серию, студию озвучки и таймер просмотра в профиле Discord (включая синхронизацию, когда вы смотрите с телефона или браузера!).
- **🍿 Watch Together** — совместный просмотр аниме с друзьями в реальном времени с общим чатом, синхронизацией паузы/перемотки и живыми реакциями.
- **📚 Манга и Ранобэ** — встроенная читалка манги и новелл с поддержкой локальных загрузок.
- **🎨 5 тем и 8 акцентов** — *Obsidian*, *AMOLED*, *Midnight*, *Светлая* и *Тёплая бумага* с мгновенным переключением.
- **🔄 Подписанные автообновления** — автоматическая проверка и установка свежих версий из GitHub Releases + системный трей.

---

## 🖼️ Скриншоты

<div align="center">
<table>
  <tr>
    <td align="center" width="50%">
      <img src="assets/screenshots/home.png" alt="AniRev Home" width="100%" />
      <br />
      <sub><b>Главная · Obsidian Cinema & HD-баннеры</b></sub>
    </td>
    <td align="center" width="50%">
      <img src="assets/screenshots/catalog.png" alt="AniRev Catalog" width="100%" />
      <br />
      <sub><b>Каталог аниме с фильтрами и поиском</b></sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="assets/screenshots/watch.png" alt="AniRev Player & Voiceovers" width="100%" />
      <br />
      <sub><b>Выбор из 40+ озвучек · 1080p HLS + WebGPU 4K</b></sub>
    </td>
    <td align="center" width="50%">
      <img src="assets/screenshots/manga.png" alt="AniRev Manga" width="100%" />
      <br />
      <sub><b>Раздел манги и встроенная читалка</b></sub>
    </td>
  </tr>
</table>
</div>

---

## 📥 Скачать

Все сборки собираются автоматически в **GitHub Actions** и подписываются криптографическим ключом.

| Платформа | Файл | Ссылка |
|---|---|---|
| **Windows (x64)** | `.exe` (NSIS) / `.msi` | **[Скачать для Windows](https://github.com/REVOLVOTRON/AniRev-App/releases/latest)** |
| **macOS (Apple Silicon & Intel)** | Universal `.dmg` | **[Скачать для macOS](https://github.com/REVOLVOTRON/AniRev-App/releases/latest)** |
| **Linux (x64)** | `.AppImage` / `.deb` | **[Скачать для Linux](https://github.com/REVOLVOTRON/AniRev-App/releases/latest)** |
| **Android (ARM64)** | `AniRev-android-arm64.apk` | **[Скачать APK](https://github.com/REVOLVOTRON/AniRev-App/releases/latest/download/AniRev-android-arm64.apk)** |
| **Браузер (Web / PWA)** | Без установки | **[Открыть anirev.online](https://anirev.online)** |

Android не установит APK поверх предыдущей версии, если подписи несовместимы. У APK `v0.4.6` и `v0.4.7` разные сертификаты. Не удаляйте установленное приложение без резервной копии или экспорта нужных локальных данных. [Инструкция для выпуска Android](docs/android-release-signing.md).

---

## 🛠️ Сборка из исходников

<details>
<summary><b>Развернуть инструкцию по локальной сборке клиента (Rust + Tauri v2)</b></summary>

### Требования
- [Rust (stable)](https://rustup.rs/)
- [Node.js 22+](https://nodejs.org/)
- Системные зависимости [Tauri v2](https://v2.tauri.app/start/prerequisites/) для вашей ОС

### Сборка для Desktop (Windows / macOS / Linux)
```bash
git clone https://github.com/REVOLVOTRON/AniRev-App.git
cd AniRev-App/apps/desktop
npx @tauri-apps/cli@2 build
```

### Сборка APK для Android
```bash
cd apps/desktop
npx @tauri-apps/cli@2 android init
npx @tauri-apps/cli@2 android build --apk --target aarch64
```

</details>

---

## 📄 Дисклеймер

**AniRev App** — открытый клиент-оболочка для [anirev.online](https://anirev.online). Репозиторий содержит исключительно исходный код нативного клиента (Tauri v2 / Rust) для локального воспроизведения, Discord Rich Presence, P2P-стриминга и автообновлений.

<div align="center">
  <br />
  <sub>Сделано с ❤️ для любителей аниме · <a href="https://anirev.online">anirev.online</a></sub>
</div>
