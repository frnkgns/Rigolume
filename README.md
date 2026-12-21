# Rigolume

**Rigolume** is a live command center for your Windows PC. It brings real-time performance, displays, devices, storage, network, hardware details and processes together in one dark, fast desktop app — plus a slim always-on-top **Pulse Bar** HUD that sits above your taskbar.

Built with Electron and plain HTML/CSS/JavaScript. No frontend framework, no bundler, no build step.

## Highlights

- **Live telemetry** — CPU, memory, GPU, disk activity, network throughput and battery, refreshed continuously.
- **Pulse Bar HUD** — an 860×86 borderless, transparent, always-on-top strip with six live metrics. Toggle it from the title bar or the tray menu.
- **Eight pages**
  - **Overview** — headline KPIs, hardware snapshot, top processes, jump links.
  - **Performance** — CPU cores, memory breakdown, GPU counters, disk charts and history windows.
  - **Displays** — connected monitors, resolutions, refresh rates and scaling.
  - **Devices** — GPUs, audio, USB, Bluetooth and other peripherals.
  - **Storage** — volumes, disk layout and live read/write activity.
  - **Network** — adapters, default route, live rates and connections.
  - **System** — hardware/BIOS/baseboard details, OS info and battery health.
  - **Processes** — searchable, sortable process list with CPU/memory usage and a kill action.
- **Frameless window** with custom title bar, tray icon and hide-to-tray on close.
- **Preferences** — refresh interval (1s / 2s / 5s) and main-window always-on-top, persisted to `settings.json`.
- **Keyboard navigation** — `Ctrl+1` … `Ctrl+8` switch pages; preferences popover, toasts and JSON report export.

## Requirements

- Windows 10 or Windows 11
- Node.js 18 or newer (only needed to install and run from source)

## Getting Started

```powershell
npm install
npm start
```

Development mode opens detached DevTools:

```powershell
npm run dev
```

## Scripts

| Script | What it does |
| --- | --- |
| `npm start` | Launch Rigolume. |
| `npm run dev` | Launch with DevTools open. |
| `npm run check` | Static check: `node --check` on every project JS file, JSON validation, and HTML asset reference checks. |
| `npm run check` + `$env:RIGOLUME_SMOKE="1"; npm start` | Full UI smoke test: visits all eight pages, exercises preferences and the Pulse Bar, writes screenshots + `report.json` to `%TEMP%\rigolume-smoke`, exits `0` on pass. |

## How It Works

- **`src/main.js`** — Electron main process: frameless main window, Pulse Bar HUD window, tray menu, settings persistence, IPC handlers and graceful shutdown.
- **`src/preload.js`** — context-isolated bridge (`window.rigolume`) exposing only the IPC APIs the renderer needs. `nodeIntegration` stays off.
- **`src/services/system.js`** — cached telemetry layer built on `systeminformation`:
  - CPU and memory for the live snapshot come directly from Node's `os` module, so the first frame is instant.
  - Slower sources (GPU counters, network stats, disks, battery, temperatures, filesystem sizes) load in the background and join the snapshot as they arrive. `pending` flags let the UI show "Measuring network…" instead of a false "no hardware" message.
  - Static data (hardware, OS, devices, processes) is cached with a stale-while-error cache and shared across pages.
- **`src/services/gpu.js` + `scripts/gpu-counter.ps1`** — Windows has no reliable Node API for GPU engine utilization, so a persistent PowerShell helper reads the `GPU Engine` / `GPU Adapter Memory` performance counters and streams JSON lines to the app (with backoff on failure).
- **`src/renderer/`** — vanilla renderer:
  - `app.js` handles navigation, page mount/show/hide/destroy lifecycle, the live loop, settings sync, the preferences popover and toasts.
  - `pages/*.js` implement the eight views; `util.js` holds shared formatting, icons, sparklines and chart helpers.
  - `hud.html` / `hud.js` / `hud.css` implement the Pulse Bar window.

## Settings & Data

Settings are stored at `%APPDATA%\Rigolume\settings.json` (Electron `userData`):

```json
{
  "refreshMs": 1000,
  "alwaysOnTop": false
}
```

No telemetry is sent anywhere. All data stays on the machine.

## Notes

- **First launch warm-up**: Windows PowerShell + WMI performance providers are cold on first use, so slower sources (GPU, network, battery, temperature, filesystem) can take a few seconds to appear on the very first run. CPU and memory are available immediately; later launches are faster.
- **GPU metrics** are read through Windows performance counters (`GPU Engine`, `GPU Adapter Memory`). Integrated GPUs may expose shared memory but no dedicated VRAM, so the app reports shared memory.
- **Close to tray**: closing the window hides it to the system tray. Use the tray menu's **Quit Rigolume** to exit completely.
- **Icons** are generated with `scripts/make-icons.ps1` into `assets/icon.png` and `assets/tray.png`.

## Project Layout

```text
Rigolume/
├─ assets/                  app + tray icons
├─ scripts/
│  ├─ gpu-counter.ps1       GPU performance-counter helper
│  ├─ make-icons.ps1        icon generator
│  ├─ smoke.js              automated UI smoke test
│  └─ syntax-check.js       `npm run check`
├─ src/
│  ├─ main.js               Electron main process
│  ├─ preload.js            context-isolated API bridge
│  ├─ services/
│  │  ├─ gpu.js             GPU helper manager
│  │  └─ system.js          cached telemetry service
│  └─ renderer/
│     ├─ index.html         main window
│     ├─ app.js             renderer bootstrap + live loop
│     ├─ hud.html/.js/.css  Pulse Bar HUD
│     ├─ styles.css / pages.css
│     ├─ util.js            shared helpers
│     └─ pages/             eight page modules
├─ package.json
└─ LICENSE
```

## License

MIT — see [LICENSE](LICENSE).
