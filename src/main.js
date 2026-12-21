'use strict';

const {
  app,
  BrowserWindow,
  ipcMain,
  Tray,
  Menu,
  nativeImage,
  screen,
  dialog
} = require('electron');
const path = require('path');
const fs = require('fs');

const sys = require('./services/system');
const gpu = require('./services/gpu');

const isDev = process.argv.includes('--dev');

let mainWindow = null;
let hudWindow = null;
let tray = null;
let isQuitting = false;

let settings = {
  refreshMs: 1000,
  alwaysOnTop: false
};

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

function settingsFile() {
  return path.join(app.getPath('userData'), 'settings.json');
}

function loadSettings() {
  try {
    const raw = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
    if (raw && typeof raw === 'object') {
      if ([1000, 2000, 5000].includes(Number(raw.refreshMs))) settings.refreshMs = Number(raw.refreshMs);
      settings.alwaysOnTop = Boolean(raw.alwaysOnTop);
    }
  } catch (_) {
    /* first run or unreadable settings — use defaults */
  }
}

function saveSettings() {
  try {
    fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
    fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2), 'utf8');
  } catch (_) {
    /* non-fatal */
  }
}

/* ------------------------------------------------------------------ */
/* Paths / icons                                                       */
/* ------------------------------------------------------------------ */

function preloadPath() {
  return path.join(__dirname, 'preload.js');
}

function assetPath(name) {
  return path.join(__dirname, '..', 'assets', name);
}

function appIcon() {
  const icon = nativeImage.createFromPath(assetPath('icon.png'));
  return icon.isEmpty() ? undefined : icon;
}

function trayIcon() {
  const icon = nativeImage.createFromPath(assetPath('tray.png'));
  if (icon.isEmpty()) return nativeImage.createEmpty();
  return icon.resize({ width: 16, height: 16 });
}

/* ------------------------------------------------------------------ */
/* Windows                                                             */
/* ------------------------------------------------------------------ */

function createMainWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) return mainWindow;

  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1040,
    minHeight: 700,
    show: false,
    frame: false,
    backgroundColor: '#070b12',
    title: 'Rigolume',
    icon: appIcon(),
    webPreferences: {
      preload: preloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false
    }
  });

  mainWindow.setMenuBarVisibility(false);
  mainWindow.setAlwaysOnTop(Boolean(settings.alwaysOnTop));
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  mainWindow.once('ready-to-show', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.show();
    if (isDev) mainWindow.webContents.openDevTools({ mode: 'detach' });
    /* Warm the PowerShell telemetry pool only after the window is up: the cold
       PowerShell start is CPU-heavy on slower machines and must not delay the
       first paint. The renderer gets CPU/memory instantly from Node's os module. */
    setImmediate(() => {
      try {
        sys.warmUp();
      } catch (_) {
        /* warm-up is best-effort */
      }
    });
  });

  mainWindow.on('maximize', () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('window:maximized', true);
  });
  mainWindow.on('unmaximize', () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('window:maximized', false);
  });

  mainWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      mainWindow.hide();
      updateTrayMenu();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  return mainWindow;
}

const HUD_WIDTH = 860;
const HUD_HEIGHT = 86;

function defaultHudPosition() {
  const display = screen.getPrimaryDisplay();
  const wa = display.workArea;
  return {
    x: Math.round(wa.x + (wa.width - HUD_WIDTH) / 2),
    y: Math.round(wa.y + wa.height - HUD_HEIGHT - 4)
  };
}

function createHudWindow() {
  if (hudWindow && !hudWindow.isDestroyed()) return hudWindow;

  const pos = defaultHudPosition();

  hudWindow = new BrowserWindow({
    width: HUD_WIDTH,
    height: HUD_HEIGHT,
    x: pos.x,
    y: pos.y,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    title: 'Rigolume Pulse Bar',
    icon: appIcon(),
    webPreferences: {
      preload: preloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false
    }
  });

  hudWindow.setAlwaysOnTop(true, 'screen-saver');
  hudWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  hudWindow.loadFile(path.join(__dirname, 'renderer', 'hud.html'));

  hudWindow.once('ready-to-show', () => {
    if (!hudWindow || hudWindow.isDestroyed()) return;
    hudWindow.showInactive();
    updateTrayMenu();
  });

  hudWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      hudWindow.hide();
      updateTrayMenu();
    }
  });

  hudWindow.on('closed', () => {
    hudWindow = null;
    updateTrayMenu();
  });

  return hudWindow;
}

function openHud() {
  const hud = createHudWindow();
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
    mainWindow.hide();
  }
  if (hud && !hud.isDestroyed()) {
    if (hud.isMinimized()) hud.restore();
    hud.showInactive();
  }
  updateTrayMenu();
  return true;
}

function hideHud() {
  if (hudWindow && !hudWindow.isDestroyed()) hudWindow.hide();
  updateTrayMenu();
}

function showMain() {
  if (hudWindow && !hudWindow.isDestroyed() && hudWindow.isVisible()) hudWindow.hide();
  if (!mainWindow || mainWindow.isDestroyed()) createMainWindow();
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  updateTrayMenu();
}

function toggleHud() {
  if (hudWindow && !hudWindow.isDestroyed() && hudWindow.isVisible()) {
    showMain();
  } else {
    openHud();
  }
}

/* ------------------------------------------------------------------ */
/* Tray                                                                */
/* ------------------------------------------------------------------ */

function buildTrayMenu() {
  const hudVisible = Boolean(hudWindow && !hudWindow.isDestroyed() && hudWindow.isVisible());
  return Menu.buildFromTemplate([
    {
      label: 'Open Rigolume',
      click: () => showMain()
    },
    {
      label: hudVisible ? 'Hide Pulse Bar' : 'Show Pulse Bar',
      click: () => (hudVisible ? showMain() : openHud())
    },
    { type: 'separator' },
    {
      label: 'Always on top',
      type: 'checkbox',
      checked: Boolean(settings.alwaysOnTop),
      click: (item) => applySettings({ alwaysOnTop: Boolean(item.checked) })
    },
    { type: 'separator' },
    {
      label: 'Quit Rigolume',
      click: () => {
        isQuitting = true;
        app.quit();
      }
    }
  ]);
}

function updateTrayMenu() {
  if (!tray || tray.isDestroyed()) return;
  tray.setContextMenu(buildTrayMenu());
}

function createTray() {
  try {
    tray = new Tray(trayIcon());
    tray.setToolTip('Rigolume — PC command center');
    tray.on('click', () => showMain());
    tray.on('double-click', () => showMain());
    updateTrayMenu();
  } catch (err) {
    tray = null;
    console.error('Rigolume tray unavailable:', err && err.message);
  }
}

/* ------------------------------------------------------------------ */
/* IPC                                                                 */
/* ------------------------------------------------------------------ */

function senderWindow(event) {
  return BrowserWindow.fromWebContents(event.sender);
}

function applySettings(patch) {
  if (!patch || typeof patch !== 'object') return { ...settings };

  if ('refreshMs' in patch) {
    const ms = Number(patch.refreshMs);
    if ([1000, 2000, 5000].includes(ms)) settings.refreshMs = ms;
  }
  if ('alwaysOnTop' in patch) {
    settings.alwaysOnTop = Boolean(patch.alwaysOnTop);
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setAlwaysOnTop(settings.alwaysOnTop);
  }

  saveSettings();
  updateTrayMenu();
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      try {
        win.webContents.send('settings:changed', { ...settings });
      } catch (_) {
        /* window is going away */
      }
    }
  }
  return { ...settings };
}

function screenDisplays() {
  const primary = screen.getPrimaryDisplay();
  return screen.getAllDisplays().map((d, i) => ({
    index: i + 1,
    id: d.id,
    label: d.label || `Display ${i + 1}`,
    primary: d.id === primary.id,
    bounds: d.bounds,
    workArea: d.workArea,
    size: d.size,
    workAreaSize: d.workAreaSize,
    scaleFactor: d.scaleFactor,
    rotation: d.rotation,
    internal: Boolean(d.internal),
    colorDepth: d.colorDepth,
    depthPerComponent: typeof d.depthPerComponent === 'number' ? d.depthPerComponent : null,
    colorSpace: d.colorSpace || null,
    displayFrequency: Number.isFinite(Number(d.displayFrequency)) ? Number(d.displayFrequency) : null
  }));
}

async function exportReport(event, payload) {
  if (typeof payload !== 'string' || payload.length > 15 * 1024 * 1024) {
    return { ok: false, error: 'Report payload is invalid or too large.' };
  }
  const parent = senderWindow(event) || mainWindow || undefined;
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
  try {
    const result = await dialog.showSaveDialog(parent, {
      title: 'Export Rigolume report',
      defaultPath: path.join(app.getPath('documents'), `rigolume-report-${stamp}.json`),
      filters: [{ name: 'JSON', extensions: ['json'] }]
    });
    if (result.canceled || !result.filePath) return { ok: false, canceled: true };
    await fs.promises.writeFile(result.filePath, payload, 'utf8');
    return { ok: true, filePath: result.filePath };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
}

function registerIpc() {
  ipcMain.handle('app:info', () => ({
    name: 'Rigolume',
    version: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    v8: process.versions.v8,
    platform: process.platform,
    arch: process.arch,
    isDev
  }));

  ipcMain.handle('app:exportReport', exportReport);

  ipcMain.handle('settings:get', () => ({ ...settings }));
  ipcMain.handle('settings:set', (_event, patch) => applySettings(patch));

  /* window controls */
  ipcMain.on('window:minimize', (event) => {
    const win = senderWindow(event);
    if (win && win === mainWindow && !win.isDestroyed()) win.minimize();
  });

  ipcMain.handle('window:toggleMaximize', (event) => {
    const win = senderWindow(event);
    if (!win || win.isDestroyed() || win !== mainWindow) return false;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
    return win.isMaximized();
  });

  ipcMain.on('window:close', (event) => {
    const win = senderWindow(event);
    if (!win || win.isDestroyed()) return;
    if (win === hudWindow) {
      win.hide();
      updateTrayMenu();
    } else if (win === mainWindow) {
      win.close(); // close handler hides to tray unless quitting
    }
  });

  ipcMain.handle('window:hud:open', () => openHud());
  ipcMain.handle('window:main:show', () => {
    showMain();
    return true;
  });
  ipcMain.handle('window:state', () => ({
    maximized: Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isMaximized()),
    alwaysOnTop: Boolean(settings.alwaysOnTop)
  }));

  /* system data */
  ipcMain.handle('sys:live', () => sys.getLive());
  ipcMain.handle('sys:overview', () => sys.getOverviewStatic());
  ipcMain.handle('sys:graphics', (_event, force) => sys.getGraphics(Boolean(force)));
  ipcMain.handle('sys:devices', (_event, force) => sys.getDevices(Boolean(force)));
  ipcMain.handle('sys:storage', () => sys.getStorage());
  ipcMain.handle('sys:network', (_event, force) => sys.getNetwork(Boolean(force)));
  ipcMain.handle('sys:system', () => sys.getSystemInfo());
  ipcMain.handle('sys:processes', (_event, force) => sys.getProcesses(Boolean(force)));
  ipcMain.handle('sys:killProcess', (_event, pid) => sys.killProcess(pid));
  ipcMain.handle('sys:latency', (_event, host) => sys.getLatency(host));
  ipcMain.handle('displays:screen', () => screenDisplays());
}

/* ------------------------------------------------------------------ */
/* Lifecycle                                                           */
/* ------------------------------------------------------------------ */

const gotLock = app.requestSingleInstanceLock();

if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    showMain();
  });

  app.whenReady().then(() => {
    app.setAppUserModelId('com.rigolume.app');
    loadSettings();
    registerIpc();
    createMainWindow();
    createTray();

    app.on('activate', () => {
      if (!mainWindow || mainWindow.isDestroyed()) createMainWindow();
      showMain();
    });

    if (process.env.RIGOLUME_SMOKE === '1') {
      try {
        require('../scripts/smoke').run({
          app,
          getMainWindow: () => mainWindow
        });
      } catch (err) {
        console.error('Smoke harness failed to load:', err);
        app.exit(1);
      }
    }
  });

  app.on('before-quit', () => {
    isQuitting = true;
    gpu.stop();
  });

  app.on('window-all-closed', () => {
    // Rigolume lives in the tray on Windows/Linux until the user quits it.
    if (process.platform === 'darwin') return;
  });
}
