<p align="center">
  <img src="assets/icon.png" alt="Rigolume icon" width="88" height="88">
</p>

<h1 align="center">Rigolume</h1>

<p align="center"><strong>Your Windows PC, finally in focus.</strong><br>
A fast, private command center for performance, displays, devices, storage, network, and everything in between — with a slim always-on-top Pulse Bar that follows you across the desktop.</p>

<p align="center">
  <img alt="Windows 10 / 11" src="https://img.shields.io/badge/platform-Windows%2010%20%7C%2011-0078D6?logo=windows&logoColor=white">
  <img alt="Electron 45" src="https://img.shields.io/badge/Electron-45-47848F?logo=electron&logoColor=white">
  <img alt="No framework" src="https://img.shields.io/badge/renderer-vanilla%20JS-f7df1e?logo=javascript&logoColor=111">
  <img alt="License MIT" src="https://img.shields.io/badge/license-MIT-3ee6a8">
  <a href="https://github.com/frnkgns/Rigolume/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/frnkgns/Rigolume?color=38d6ff"></a>
</p>

<p align="center">
  <img src="assets/screenshots/RigolumeDashboard.png" alt="Rigolume Overview dashboard" width="900">
</p>

Rigolume is a desktop app for people who want to know what their PC is doing — and to do something about it. It brings live telemetry, display arrangement, Bluetooth and printer management, confirmed storage cleanup, an internet speed test, Windows gaming optimizations, and a compact HUD into one dark, quick, keyboard-friendly window. No browser tab, no accounts, no cloud.

**Why the name?** *Rigolume* is a blend of **rig** (your PC setup) and **-lume** (light, as in *illuminate*) — **light on your rig**. The app is built to show you what is happening inside your machine and give you the controls to act on it.

---

## Why Rigolume

- **Everything in one place.** Eight focused pages cover the whole machine: **Overview, Performance, Displays, Devices, Storage, Network, System, and Processes.**
- **Actual controls, not just readouts.** Drag displays into place and choose the main screen, unpair Bluetooth devices, remove printers, run a real download/upload speed test, free up disk space, and flip between **Game Mode** and **Standard Mode**.
- **Updates from inside the app.** Rigolume checks GitHub Releases when it starts — or on demand from Preferences — downloads the newer installer in the background, and restarts into it with one click. Nothing is downloaded or installed until you choose it.
- **Reversible by design.** Game Mode snapshots every Windows setting it touches and restores the exact previous values — including values that did not exist before. Cleanup shows the precise list before anything is deleted.
- **Made for real PCs — including modest ones.** A low-spec **Lite** profile is detected automatically and trims refresh rate, animations, effects, chart resolution, history depth, and helper cost while keeping the app responsive.
- **Private by default.** All data stays on your PC. There is no telemetry, no sign-in, and no background service; the only network requests are update checks and downloads you choose, plus the latency and speed tests you start.
- **Featherweight stack.** Electron + vanilla HTML/CSS/JavaScript. No frontend framework, no bundler, no build step.

---

## Screenshots

<table>
  <tr>
    <td width="50%" align="center">
      <img src="assets/screenshots/RigolumeDisplay.png" alt="Displays page with desktop arrangement"><br>
      <sub><b>Displays</b> — arrange monitors, pick the main screen, see panels and adapters</sub>
    </td>
    <td width="50%" align="center">
      <img src="assets/screenshots/RigolumeStorage.png" alt="Storage page with volumes, throughput and cleanup"><br>
      <sub><b>Storage</b> — volumes, live disk throughput, and confirmed cleanup</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="assets/screenshots/RigolumeNetwork.png" alt="Network page with Cloudflare internet speed test in progress"><br>
      <sub><b>Network</b> — live rates, Cloudflare internet speed test, latency and adapter throughput</sub>
    </td>
    <td width="50%" align="center">
      <img src="assets/screenshots/RigolumeDashboard.png" alt="Overview dashboard with live KPIs and Pulse Bar preview"><br>
      <sub><b>Overview</b> — live KPIs, top processes, and the Pulse Bar front and center</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="assets/screenshots/RigolumeWifi.png" alt="Network adapters and Wi-Fi link details"><br>
      <sub><b>Wi‑Fi &amp; adapters</b> — network adapters, Wi‑Fi link details and connections</sub>
    </td>
    <td width="50%" align="center">
      <img src="assets/screenshots/RigolumeGameMode.png" alt="Game Mode confirmation dialog in Rigolume"><br>
      <sub><b>Game Mode</b> — confirm before Rigolume snapshots your Windows settings and applies the gaming profile</sub>
    </td>
  </tr>
</table>

---

## What's inside

### Live telemetry that shows up instantly

The first frame is usable straight away: CPU and memory are sampled natively in Node, then GPU counters, disk activity, network throughput, battery and temperatures join the snapshot in the background with honest "warming up" hints instead of false "no hardware" messages.

- **Overview** — headline KPIs, machine snapshot, top processes and quick jumps.
- **Performance** — per-core CPU load, memory breakdown, GPU counters, disk charts and history windows.
- **Pulse Bar preview** — launch the HUD without leaving the dashboard.

### Displays you can actually arrange

The **Displays** page is an interactive desktop layout editor:

- Drag displays to match your desk; boxes snap to edges and refuse to overlap.
- **Make main** moves the chosen screen to the `(0, 0)` origin and marks it as the main display.
- **Identify** flashes numbered labels on every physical screen for a few seconds.
- **Apply layout** commits the arrangement to Windows in one step; **Reset** discards unsaved changes.
- Resolution, refresh rate, scaling, rotation, color depth, panel details and graphics adapters are shown alongside the layout.

<p align="center">
  <img src="assets/screenshots/RigolumeDisplay.png" alt="Display arrangement editor" width="900">
</p>

> Layout editing uses Windows' native display APIs through a bundled helper and falls back to read-only detection if unavailable.

### Devices — including removal

The **Devices** page lists USB peripherals, Bluetooth devices, Wi‑Fi link details, audio endpoints and installed printers. Bluetooth entries include the real hardware address, so every paired device can be **unpaired** from Windows (not merely forgotten in the app), and printers can be **removed** from the print queue list — each behind a confirmation dialog.

### Storage — free space with eyes open

The **Storage** page combines volume capacity, physical disk health and live read/write throughput with a **Free up space** card:

- Scans seven safe cleanup categories with live progress: **Recycle Bin**, **Temporary files**, **Browser caches** (Chrome, Edge, Brave, Chromium, Vivaldi, Opera, Firefox, Windows Internet cache), **Developer package caches** (npm, pip, Yarn, pnpm, Electron), **Crash dumps & error reports**, **Explorer thumbnail/icon cache**, and **Rigolume's own app cache**.
- Shows exactly what will be removed — category, size, file count and resolved locations — before anything happens.
- The Recycle Bin is emptied **permanently**, so its confirmation carries an explicit warning and the button lists the exact total to free.
- Locked or in-use files are skipped safely; symlinks/junctions are never traversed; nothing outside the selected categories is touched.
- Cleanup runs in the background with per-category progress and automatically retires the cleaned figures.

### Network — real speed test built in

Beyond live download/upload rates, session peaks, adapters, Wi‑Fi signal and open connections, the **Network** page includes a full **internet speed test** powered by Cloudflare's public endpoints:

- Measures **latency**, **jitter**, **download** and **upload** throughput.
- Live progress bar with phase-by-phase status, running values and data counters.
- Runs in the background, so you can cancel mid-test or switch pages and come back to the result.
- Also includes quick latency checks against Cloudflare `1.1.1.1` and Google `8.8.8.8`.

<p align="center">
  <img src="assets/screenshots/RigolumeNetwork.png" alt="Network page with Cloudflare internet speed test in progress" width="900">
</p>

### Game Mode ↔ Standard Mode

One click in the title bar switches your PC between every-day use and a gaming-tuned profile:

- **Game Mode** saves the exact current value (or absence) of every Windows setting it changes into a local backup, then applies the gaming profile: Windows Game Mode and Game Bar tuning, Game DVR/capture off, lower timer/scheduling overhead, games CPU/GPU/IO priority and MMCSS scheduling tweaks, hardware-accelerated GPU scheduling, foreground CPU scheduling, power throttling, mouse acceleration off, and the high-performance power plan where available.
- **Standard Mode** restores every backed-up value byte-for-byte, including deleting values that did not exist before, and removes the backup.
- Every switch is confirmed first; Windows will ask for administrator permission (UAC) only when a change needs it. If you cancel the UAC prompt, nothing changes.

The title-bar pill always shows the current state — **Standard Mode**, **Game Mode: On**, or a live busy label while switching.

<p align="center">
  <img src="assets/screenshots/RigolumeGameMode.png" alt="Game Mode confirmation dialog" width="900">
</p>

### Pulse Bar HUD

A slim **860×86** borderless, transparent, always-on-top strip that sits above your taskbar and shows six live metrics — **CPU, MEM, GPU, DISK, NET, BAT** — each with a micro-sparkline and hover details. Open it from the title bar or the tray, drag it anywhere, and return to the main window with one button. The GPU helper pauses automatically when no Rigolume window is visible, so it costs nothing in the background.

### System & Processes

- **System** — OS and machine details, BIOS/baseboard, memory modules, battery health and capacity.
- **Processes** — searchable, sortable process table with CPU, memory, PID and a kill action.

### Keyboard-friendly & tray-native

- `Ctrl+1` … `Ctrl+8` switch pages instantly.
- Close to the tray; use the tray menu to reopen Rigolume, show/hide the Pulse Bar, toggle always-on-top, or quit.
- Preferences popover: refresh interval (**1 s / 2 s / 5 s**) and main-window **Always on top**.
- Export a JSON report of the current view; toast notifications confirm every action.

---

## Low-spec? Rigolume adapts.

On machines with **4 logical cores or fewer** or **8 GB of RAM or less**, Rigolume automatically enables its **Lite profile** (shown in Preferences):

- Default refresh interval becomes **2 s** instead of 1 s.
- CSS animations, backdrop blur, glow effects and heavy shadows are removed or simplified.
- Charts cap device pixel ratio at 1 and keep a shorter history window (60 points instead of 90).
- The GPU helper samples more slowly (1600 ms vs 900 ms) and pauses entirely when no window is visible.
- Cached PowerShell/WMI telemetry lives 1.6× longer and the initial warm-up is staggered to avoid starving Chromium.

The result is a UI that still feels live on a low-power laptop or aging desktop without saturating the CPU. Machines above the threshold get the full profile.

---

## Getting started

### Install the Windows app (recommended)

Download **[Rigolume-Setup-1.0.1.exe](https://github.com/frnkgns/Rigolume/releases/download/v1.0.1/Rigolume-Setup-1.0.1.exe)** (64-bit Windows 10/11) from the [latest release](https://github.com/frnkgns/Rigolume/releases/latest) or build it yourself, then run it:

- Per-user install — no administrator password needed just to install.
- Choose the installation folder, then launch from the **Start Menu** or **Desktop** shortcut.
- Everything needed is bundled, including the PowerShell helper scripts used by Displays, Devices, Game Mode, the GPU counter and Recycle Bin cleanup.
- Once v1.0.1 or newer is installed, future versions can be installed from inside Rigolume: click **Check for updates** in the sidebar or **Preferences → Rigolume updates**, choose **Download**, then **Restart & install**.
- Uninstall any time from **Settings → Apps → Rigolume** (your settings and Game Mode backup stay in `%APPDATA%\Rigolume` unless removed manually).

> **Note:** the installer is currently unsigned (no paid code-signing certificate is configured), so Windows SmartScreen may show a "Windows protected your PC" warning. Choose **More info → Run anyway** if you trust the source. Windows will still ask for administrator permission (UAC) only when an action needs it.

Run from source:

**Requirements:** Windows 10 or Windows 11, Node.js 18+.

```powershell
npm install
npm start
```

Launch with DevTools open:

```powershell
npm run dev
```

### Scripts

| Script | What it does |
| --- | --- |
| `npm start` | Launch Rigolume from source. |
| `npm run dev` | Launch with detached DevTools. |
| `npm run check` | Static checks: `node --check` on every JS file, JSON validation, and HTML asset reference checks. |
| `npm run dist` | Build the Windows NSIS installer into `dist\Rigolume-Setup-1.0.1.exe` (plus `latest.yml` and the `.blockmap` used by in-app updates). |
| `npm run pack` | Build an unpacked app folder into `dist\win-unpacked\` (faster; useful for testing). |
| `$env:RIGOLUME_SMOKE="1"; npm start` | End-to-end UI smoke test: visits all eight pages, exercises preferences and the Pulse Bar, verifies layout/content readiness, writes screenshots + `report.json` to `%TEMP%\rigolume-smoke`, exits `0` on pass. |

> The smoke test never triggers cleanup, Bluetooth/printer removal, or Game Mode switches — those destructive or system-changing actions only run when you explicitly confirm them.

### Packaging notes

- Built with `electron-builder` (`package.json` → `"build"`). The app is packed into `resources/app.asar`; the five PowerShell helpers are unpacked to `resources/app.asar.unpacked\scripts\` so Windows PowerShell can execute them, and `helperScript()` in `src/services/elevate.js` resolves the right path in both development and packaged builds.
- In-app updates use `electron-updater` with the GitHub Releases feed configured under `build.publish` (`frnkgns/Rigolume`). `electron-builder` writes `resources/app-update.yml` into the packaged app and generates `latest.yml` plus the installer's `.blockmap`.
- Publishing a release: run `npm run dist` (it passes `--publish never`), then upload the installer, `.blockmap` and `latest.yml` to the GitHub release tagged `v<version>`. Keep the three assets together — existing installs read `latest.yml` to discover the new version and download the installer. The feed only works from v1.0.1 onward; older builds predate the updater and must install v1.0.1 manually once.
- App and installer icons come from `assets/icon.ico` (generated from `assets/icon.png` by `scripts/make-ico.ps1`).
- The installer is NSIS, per-user by default, lets the user choose the install directory, and creates Start Menu + Desktop shortcuts. Passing `/S` performs a silent install; the in-app updater uses that silent mode when you choose **Restart & install**.
- Code signing is intentionally skipped because no certificate is configured; add a certificate via electron-builder's `win.certificateFile` / environment variables for public distribution without SmartScreen warnings.

---

## How it works

- **`src/main.js`** — Electron main process: frameless main window, Pulse Bar HUD window, tray, settings persistence, low-spec detection, display identify overlays, and IPC handlers.
- **`src/preload.js`** — context-isolated bridge exposing only the APIs the renderer needs as `window.rigolume` (shared renderer helpers live on `window.Rigo`). `contextIsolation: true`, `nodeIntegration: false`, sandboxed preload, strict CSP with no inline scripts.
- **`src/services/`** — main-process services shared by all windows:
  - `system.js` — cached telemetry built on `systeminformation` plus native `os` sampling for instant CPU/memory.
  - `gpu.js` — manages a persistent PowerShell helper that streams Windows GPU performance counters as JSON lines.
  - `display-config.js` — Windows display enumeration and layout apply via `scripts/display-config.ps1`.
  - `device-manage.js` — Bluetooth unpairing and printer removal via `scripts/device-manage.ps1`.
  - `game-mode.js` — reversible Game Mode/Standard Mode switching via `scripts/game-mode.ps1`.
  - `storage-clean.js` — cleanup catalog, async scan, safe deletion and Recycle Bin emptying.
  - `speedtest.js` — Cloudflare latency/download/upload speed test with progress and cancel support.
  - `updater.js` — GitHub Releases update check, background download and restart-to-install via `electron-updater`.
  - `elevate.js` — runs bundled PowerShell helper scripts normally or elevated through a single UAC prompt, and resolves packaged helper paths via `helperScript()`.
- **`src/renderer/`** — framework-free UI:
  - `app.js` — navigation, page mount/show/hide/destroy lifecycle, live polling loop, Game Mode toggle, preferences, keyboard shortcuts, toasts.
  - `pages/*.js` — one module per page.
  - `util.js` — shared formatting, icon set, chart/sparkline helpers and the promise-based confirmation dialog.
  - `styles.css` / `pages.css` — dark theme, shared components, page styles and the `html.low-spec` overrides.
  - `hud.html` / `hud.js` / `hud.css` — the Pulse Bar window.
  - `identify.html` / `identify.js` / `identify.css` — full-screen numbered display labels.

The renderer calls only the narrow preload API; every privileged action runs in the main process and reports structured `{ ok, … }` results back over IPC. File cleanup and speed tests stream progress events so the UI stays responsive.

---

## Settings & data

Settings live locally in `%APPDATA%\Rigolume\settings.json`:

```json
{
  "refreshMs": 2000,
  "alwaysOnTop": false
}
```

`refreshMs` accepts `1000`, `2000`, or `5000`; the default is `2000` on the Lite profile and `1000` otherwise. A Game Mode backup (while enabled) is stored as `%APPDATA%\Rigolume\game-mode.json` and removed when Standard Mode is restored. All other data stays in memory or on demand.

No analytics, no accounts, no telemetry. The only outbound requests are the update check against GitHub Releases (on launch and when you click Check), downloading an update you choose to install, and the latency and speed tests you start, which contact Cloudflare or the selected public resolver.

---

## Notes & limitations

- **First launch warm-up:** Windows PowerShell and WMI performance providers are cold at first, so GPU, network, battery, temperature and filesystem sources can take a few seconds to appear on the very first run. CPU and memory are available immediately; later launches are fast.
- **GPU metrics** are read through Windows performance counters; integrated GPUs may report shared memory instead of dedicated VRAM.
- **Display arrangement** requires the bundled Windows helper; if Windows rejects a layout or the helper is unavailable, Rigolume falls back to read-only detection.
- **UAC prompts:** Game Mode changes, Bluetooth unpairing, printer removal and Recycle Bin emptying can require administrator rights depending on Windows configuration. Declining the prompt leaves your system unchanged.
- **Cleanup safety:** files currently in use are skipped; browser history and saved passwords are never touched.
- **Close to tray:** closing the main window hides Rigolume to the system tray. Use the tray menu's **Quit Rigolume** to exit completely.
- **Installer is unsigned:** Windows SmartScreen may warn the first time you run `Rigolume-Setup-1.0.1.exe`; choose **More info → Run anyway** if you downloaded it from a source you trust.
- **In-app updates:** Rigolume checks for updates on startup (packaged builds only) and never downloads or installs without your say-so. The update feed only exists from v1.0.1 onward. Running from source disables installation because there is no installed build to replace.
- **Icons** are generated by `scripts/make-icons.ps1` into `assets/icon.png` and `assets/tray.png`; `scripts/make-ico.ps1` converts `assets/icon.png` into the multi-size `assets/icon.ico` used by the app and installer.

---

## Project layout

```text
Rigolume/
├─ assets/
│  ├─ icon.png, icon.ico, tray.png
│  └─ screenshots/          README screenshots
├─ scripts/
│  ├─ display-config.ps1    Windows display enumeration + layout apply
│  ├─ device-manage.ps1     Bluetooth unpair + printer removal helper
│  ├─ game-mode.ps1         Backup/apply/restore gaming profile
│  ├─ recycle-bin.ps1       Recycle Bin info + empty via Windows shell
│  ├─ gpu-counter.ps1       GPU performance-counter streamer
│  ├─ make-icons.ps1        PNG icon generator
│  ├─ make-ico.ps1          Multi-size .ico generator
│  ├─ smoke.js              Automated UI smoke test
│  └─ syntax-check.js       `npm run check`
├─ dist/                    Installer output (`npm run dist`, gitignored)
├─ src/
│  ├─ main.js               Electron main process
│  ├─ preload.js            Context-isolated API bridge
│  ├─ services/             Telemetry, GPU, display, device, game-mode,
│  │                        storage-clean, speedtest, updater, elevate
│  └─ renderer/
│     ├─ index.html         Main window
│     ├─ app.js             Bootstrap, live loop, Game Mode, preferences, updates
│     ├─ util.js            Shared helpers + confirm dialog
│     ├─ styles.css / pages.css
│     ├─ hud.html/.js/.css  Pulse Bar
│     ├─ identify.html/.js/.css
│     └─ pages/             Eight page modules
├─ package.json
└─ LICENSE
```

---

## License

MIT — see [LICENSE](LICENSE).
