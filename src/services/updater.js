'use strict';

/**
 * Rigolume in-app updates.
 *
 * Checks the project's GitHub Releases feed for a newer version, downloads the
 * installer in the background when the user asks for it, and restarts into the
 * NSIS installer once the download is ready. Nothing is downloaded or installed
 * automatically: the user explicitly chooses Download and Restart & install.
 */

const { app, shell } = require('electron');

const RELEASES_URL = 'https://github.com/frnkgns/Rigolume/releases';
const LATEST_RELEASE_URL = `${RELEASES_URL}/latest`;
const STARTUP_CHECK_DELAY_MS = 6000;

let autoUpdater = null;
let enabled = false;
let autoCheck = false;
let broadcast = () => {};
let startupTimer = null;
let checkPromise = null;
let installTimer = null;

let status = {
  enabled: false,
  state: 'disabled',
  currentVersion: app.getVersion(),
  latestVersion: null,
  releaseName: null,
  releaseNotes: null,
  releaseDate: null,
  percent: null,
  transferred: null,
  total: null,
  bytesPerSecond: null,
  error: null,
  checkedAt: null,
  canDownload: false,
  canInstall: false,
  releaseUrl: LATEST_RELEASE_URL
};

function clone(value) {
  return { ...value };
}

function friendlyError(err) {
  const message = String((err && err.message) || err || 'Update failed');
  const code = String((err && err.code) || '');
  const text = `${code} ${message}`;
  if (/app-update\.yml|update config/i.test(text)) {
    return 'This build is missing its update configuration. Install the latest version from GitHub.';
  }
  if (/\b404\b|no published versions|no releases/i.test(text)) {
    return 'No published Rigolume release was found on GitHub yet.';
  }
  if (/ENOTFOUND|EAI_AGAIN|ENETUNREACH|ECONNREFUSED|ECONNRESET|ETIMEDOUT|net::|network/i.test(text)) {
    return 'Could not reach GitHub. Check your internet connection and try again.';
  }
  if (/ERR_UPDATER_INVALID_SIGNATURE|code signature/i.test(text)) {
    return 'The downloaded update could not be verified. Download the latest installer from GitHub.';
  }
  return message.replace(/\s+/g, ' ').trim().slice(0, 240) || 'Update failed';
}

function plainNotes(value) {
  let text = '';
  if (typeof value === 'string') text = value;
  else if (Array.isArray(value)) {
    text = value
      .map((entry) => (entry && typeof entry.note === 'string' ? entry.note : ''))
      .filter(Boolean)
      .join('\n\n');
  } else if (value && typeof value === 'object' && typeof value.note === 'string') {
    text = value.note;
  }
  if (!text) return null;
  const plain = text
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
  return plain ? plain.slice(0, 800) : null;
}

function setStatus(patch) {
  const next = { ...status, ...(patch || {}) };
  next.canDownload = next.enabled && next.state === 'available';
  next.canInstall = next.enabled && next.state === 'ready';
  status = next;
  try {
    broadcast(clone(status));
  } catch (_) {
    /* a window went away while broadcasting */
  }
  return clone(status);
}

function getStatus() {
  return clone(status);
}

function noteChecked() {
  return new Date().toISOString();
}

function releaseUrlFor(version) {
  return version ? `${RELEASES_URL}/tag/v${String(version).replace(/^v/i, '')}` : LATEST_RELEASE_URL;
}

function ensureUpdater() {
  if (autoUpdater) return autoUpdater;
  const { autoUpdater: updater } = require('electron-updater');
  autoUpdater = updater;
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.allowPrerelease = false;
  autoUpdater.allowDowngrade = false;
  autoUpdater.disableWebInstaller = true;
  /* electron-updater is chatty on stdout; keep only warnings and errors. */
  autoUpdater.logger = {
    info() {},
    warn(...args) { console.warn('Rigolume updater:', ...args); },
    error(...args) { console.error('Rigolume updater:', ...args); },
    debug() {}
  };

  autoUpdater.on('checking-for-update', () => {
    if (status.state === 'downloading' || status.state === 'ready') return;
    setStatus({ state: 'checking', error: null, percent: null, transferred: null, total: null, bytesPerSecond: null });
  });

  autoUpdater.on('update-available', (info) => {
    const version = info && info.version ? String(info.version) : null;
    setStatus({
      state: 'available',
      latestVersion: version,
      releaseName: (info && info.releaseName) || null,
      releaseNotes: plainNotes(info && info.releaseNotes),
      releaseDate: (info && info.releaseDate) || null,
      releaseUrl: releaseUrlFor(version),
      error: null,
      percent: null,
      transferred: null,
      total: null,
      bytesPerSecond: null,
      checkedAt: noteChecked()
    });
  });

  autoUpdater.on('update-not-available', (info) => {
    const version = info && info.version ? String(info.version) : status.currentVersion;
    setStatus({
      state: 'current',
      latestVersion: version || status.currentVersion,
      releaseName: null,
      releaseNotes: null,
      releaseDate: null,
      releaseUrl: LATEST_RELEASE_URL,
      error: null,
      percent: null,
      transferred: null,
      total: null,
      bytesPerSecond: null,
      checkedAt: noteChecked()
    });
  });

  autoUpdater.on('download-progress', (progress) => {
    const percent = Number(progress && progress.percent);
    setStatus({
      state: 'downloading',
      percent: Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : null,
      transferred: Number.isFinite(Number(progress && progress.transferred)) ? Number(progress.transferred) : null,
      total: Number.isFinite(Number(progress && progress.total)) ? Number(progress.total) : null,
      bytesPerSecond: Number.isFinite(Number(progress && progress.bytesPerSecond)) ? Number(progress.bytesPerSecond) : null,
      error: null
    });
  });

  autoUpdater.on('update-downloaded', (info) => {
    const version = info && info.version ? String(info.version) : status.latestVersion;
    setStatus({
      state: 'ready',
      latestVersion: version || status.latestVersion,
      releaseUrl: releaseUrlFor(version || status.latestVersion),
      percent: 100,
      transferred: status.total,
      bytesPerSecond: null,
      error: null,
      checkedAt: noteChecked()
    });
  });

  autoUpdater.on('error', (err) => {
    const wasReady = status.state === 'ready';
    setStatus({
      state: wasReady ? 'ready' : 'error',
      error: friendlyError(err),
      percent: null,
      transferred: null,
      total: null,
      bytesPerSecond: null
    });
  });

  return autoUpdater;
}

function init(options) {
  const opts = options && typeof options === 'object' ? options : {};
  if (typeof opts.onStatus === 'function') broadcast = opts.onStatus;

  enabled = Boolean(app.isPackaged);
  autoCheck = enabled && process.env.RIGOLUME_SMOKE !== '1';

  status = {
    ...status,
    enabled,
    state: enabled ? 'idle' : 'disabled',
    currentVersion: app.getVersion()
  };

  if (enabled) {
    try {
      ensureUpdater();
    } catch (err) {
      setStatus({ state: 'error', error: friendlyError(err) });
    }
  }
  return getStatus();
}

function scheduleStartupCheck() {
  if (!autoCheck) return;
  if (startupTimer) clearTimeout(startupTimer);
  startupTimer = setTimeout(() => {
    startupTimer = null;
    check().catch(() => {});
  }, STARTUP_CHECK_DELAY_MS);
}

async function check() {
  if (!enabled) {
    return setStatus({ state: 'disabled', error: null });
  }
  if (status.state === 'downloading' || status.state === 'ready') return getStatus();
  if (checkPromise) return checkPromise;

  const updater = ensureUpdater();
  setStatus({ state: 'checking', error: null, percent: null, transferred: null, total: null, bytesPerSecond: null });

  checkPromise = (async () => {
    try {
      await updater.checkForUpdates();
    } catch (err) {
      setStatus({ state: 'error', error: friendlyError(err), checkedAt: noteChecked() });
    } finally {
      checkPromise = null;
    }
    return getStatus();
  })();
  return checkPromise;
}

async function download() {
  if (!enabled) return setStatus({ state: 'disabled' });
  if (status.state === 'downloading' || status.state === 'ready') return getStatus();
  if (status.state !== 'available') {
    return setStatus({ error: 'Check for an update before downloading it.' });
  }

  const updater = ensureUpdater();
  setStatus({ state: 'downloading', percent: 0, transferred: 0, bytesPerSecond: null, error: null });
  try {
    await updater.downloadUpdate();
    if (status.state === 'downloading') {
      setStatus({
        state: 'ready',
        percent: 100,
        transferred: status.total,
        bytesPerSecond: null,
        checkedAt: noteChecked()
      });
    }
  } catch (err) {
    setStatus({ state: 'error', error: friendlyError(err), percent: null, transferred: null, total: null, bytesPerSecond: null });
  }
  return getStatus();
}

function install() {
  if (!enabled) return setStatus({ state: 'disabled' });
  if (status.state !== 'ready') {
    return setStatus({ error: 'The update has not finished downloading yet.' });
  }
  const updater = ensureUpdater();
  setStatus({ state: 'installing', error: null });
  if (installTimer) clearTimeout(installTimer);
  installTimer = setTimeout(() => {
    installTimer = null;
    try {
      /* Silent NSIS install, then relaunch the updated app. */
      updater.quitAndInstall(true, true);
    } catch (err) {
      setStatus({ state: 'ready', error: friendlyError(err) });
    }
  }, 350);
  return getStatus();
}

function openRelease() {
  const url = status.latestVersion && status.state !== 'current'
    ? releaseUrlFor(status.latestVersion)
    : LATEST_RELEASE_URL;
  return shell.openExternal(url).then(() => ({ ok: true, url })).catch((err) => ({ ok: false, error: friendlyError(err) }));
}

function stop() {
  if (startupTimer) clearTimeout(startupTimer);
  startupTimer = null;
  if (installTimer) clearTimeout(installTimer);
  installTimer = null;
}

module.exports = {
  init,
  start: scheduleStartupCheck,
  stop,
  getStatus,
  check,
  download,
  install,
  openRelease
};
