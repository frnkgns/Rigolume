'use strict';

/* Rigolume renderer bootstrap: navigation, live telemetry loop, settings,
   window controls, preferences popover, toasts and report export. */
(function () {
  const R = window.Rigo;
  const api = window.rigolume;
  if (!R || !api) return;

  const ENV = api.env && typeof api.env === 'object'
    ? api.env
    : { lowSpec: false, cores: 0, memBytes: 0, profile: 'full' };
  const LOW_SPEC = Boolean(ENV.lowSpec);
  if (LOW_SPEC) document.documentElement.classList.add('low-spec');

  const ORDER = ['overview', 'performance', 'displays', 'devices', 'storage', 'network', 'system', 'processes'];
  const HISTORY_KEYS = ['cpu', 'mem', 'gpu', 'disk', 'diskRead', 'diskWrite', 'netRx', 'netTx', 'battery'];
  const VALID_REFRESH = [1000, 2000, 5000];
  const HISTORY_MAX = LOW_SPEC ? 60 : 90;
  R.HISTORY_MAX = HISTORY_MAX;

  const state = {
    live: null,
    history: {},
    settings: { refreshMs: LOW_SPEC ? 2000 : 1000, alwaysOnTop: false },
    static: { overview: null, graphics: null },
    appInfo: null,
    update: null,
    gameMode: { status: null, busy: false, loading: false, pending: null }
  };
  HISTORY_KEYS.forEach((key) => { state.history[key] = []; });

  /* ------------------------------------------------------------------ */
  /* Small helpers                                                       */
  /* ------------------------------------------------------------------ */

  const byId = (id) => document.getElementById(id);

  function on(id, event, handler) {
    const node = byId(id);
    if (node) node.addEventListener(event, handler);
  }

  function finite(value) {
    return value !== null && value !== undefined && Number.isFinite(Number(value));
  }

  function refreshLabel(ms) {
    return `${Math.max(1, Math.round((Number(ms) || 1000) / 1000))}s`;
  }

  /* ------------------------------------------------------------------ */
  /* Icons                                                               */
  /* ------------------------------------------------------------------ */

  function injectIcons() {
    document.querySelectorAll('[data-ico]').forEach((node) => {
      const name = node.getAttribute('data-ico');
      if (!name) return;
      const size = Number(node.getAttribute('data-ico-size')) || 18;
      node.innerHTML = R.icon(name, size);
    });
  }

  /* ------------------------------------------------------------------ */
  /* Toasts                                                              */
  /* ------------------------------------------------------------------ */

  function toast(message, type) {
    const holder = byId('toasts');
    if (!holder) return;
    while (holder.children.length >= 4) holder.firstElementChild.remove();
    const kind = type === 'ok' || type === 'err' ? type : 'info';
    const el = document.createElement('div');
    el.className = `toast ${kind}`;
    const ico = kind === 'ok' ? 'check' : kind === 'err' ? 'alert' : 'wave';
    el.innerHTML = `${R.icon(ico, 16)}<span class="toast-msg"></span>`;
    const msg = el.querySelector('.toast-msg');
    if (msg) msg.textContent = String(message === null || message === undefined ? '' : message);
    holder.appendChild(el);

    let gone = false;
    const dismiss = () => {
      if (gone || !el.isConnected) return;
      gone = true;
      el.classList.add('out');
      setTimeout(() => el.remove(), 300);
    };
    const timer = setTimeout(dismiss, kind === 'err' ? 5500 : 3200);
    el.addEventListener('click', () => {
      clearTimeout(timer);
      dismiss();
    });
  }

  /* ------------------------------------------------------------------ */
  /* Shared static data (cached + de-duplicated across pages)            */
  /* ------------------------------------------------------------------ */

  let overviewPending = null;
  let graphicsPending = null;

  function getOverview(force) {
    if (!force && state.static.overview) return Promise.resolve(state.static.overview);
    if (overviewPending) return overviewPending;
    overviewPending = Promise.resolve()
      .then(() => api.sys.overview())
      .then((data) => {
        if (data) state.static.overview = data;
        return data;
      })
      .finally(() => { overviewPending = null; });
    return overviewPending;
  }

  function getGraphics(force) {
    if (!force && state.static.graphics) return Promise.resolve(state.static.graphics);
    if (graphicsPending) return graphicsPending;
    graphicsPending = Promise.resolve()
      .then(() => api.sys.graphics(Boolean(force)))
      .then((data) => {
        if (data) state.static.graphics = data;
        return data;
      })
      .finally(() => { graphicsPending = null; });
    return graphicsPending;
  }

  /* ------------------------------------------------------------------ */
  /* Preferences popover                                                 */
  /* ------------------------------------------------------------------ */

  let prefsOpen = false;

  function syncPrefsUI() {
    const seg = byId('seg-refresh');
    if (seg) {
      seg.querySelectorAll('button[data-ms]').forEach((btn) => {
        const on_ = Number(btn.dataset.ms) === Number(state.settings.refreshMs);
        btn.classList.toggle('active', on_);
        btn.setAttribute('aria-pressed', on_ ? 'true' : 'false');
      });
    }
    const top = byId('pref-top');
    if (top) top.checked = Boolean(state.settings.alwaysOnTop);
    const prof = byId('pref-profile');
    if (prof) {
      prof.textContent = LOW_SPEC ? 'Lite · low-spec tuned' : 'Full';
      prof.className = LOW_SPEC ? 'chip chip-amber' : 'chip chip-cyan';
    }
    const profDesc = byId('pref-profile-desc');
    if (profDesc) {
      const hw = [ENV.cores ? `${ENV.cores} logical cores` : '', ENV.memBytes ? `${R.fmtBytes(ENV.memBytes, 1)} RAM` : ''].filter(Boolean).join(' · ');
      profDesc.textContent = LOW_SPEC
        ? `Auto-detected${hw ? ` (${hw})` : ''}. Lighter effects, slower background sampling and capped chart resolution keep Rigolume responsive on this PC.`
        : `Auto-detected${hw ? ` (${hw})` : ''}. Full visuals and fastest sampling.`;
    }
  }

  /* ------------------------------------------------------------------ */
  /* In-app updates                                                      */
  /* ------------------------------------------------------------------ */

  let updateNotified = null;

  function updateLabel(st) {
    if (!st) return 'Check for updates';
    switch (st.state) {
      case 'checking': return 'Checking…';
      case 'available': return st.latestVersion ? `Update v${st.latestVersion}` : 'Update available';
      case 'downloading': return st.percent !== null && st.percent !== undefined ? `Downloading ${Math.round(st.percent)}%` : 'Downloading…';
      case 'ready': return 'Restart to update';
      case 'installing': return 'Restarting…';
      case 'current': return 'Up to date';
      case 'error': return 'Update check failed';
      default: return 'Check for updates';
    }
  }

  function updateIconName(st) {
    if (!st) return 'down';
    switch (st.state) {
      case 'checking':
      case 'downloading':
      case 'installing': return 'refresh';
      case 'available':
      case 'ready': return 'down';
      case 'current': return 'check';
      case 'error': return 'alert';
      default: return 'down';
    }
  }

  function updateDescription(st) {
    if (!st) return 'Check GitHub Releases for a newer version.';
    const current = `v${st.currentVersion}`;
    const latest = st.latestVersion ? `v${st.latestVersion}` : 'A newer version';
    if (!st.enabled) {
      return `Updates install from the Windows build. You're running ${current} from source.`;
    }
    switch (st.state) {
      case 'checking': return 'Checking GitHub Releases…';
      case 'available': return `${latest} is available. Download it in the background, then restart to install. You're on ${current}.`;
      case 'downloading': {
        const pct = st.percent !== null && st.percent !== undefined ? `${Math.round(st.percent)}%` : '…';
        const size = st.total ? ` of ${R.fmtBytes(st.total, 1)}` : '';
        const rate = st.bytesPerSecond ? ` · ${R.fmtBytes(st.bytesPerSecond, 1)}/s` : '';
        return `Downloading ${latest} — ${pct}${size}${rate}.`;
      }
      case 'ready': return `${latest} is downloaded and ready. Restart Rigolume to install it.`;
      case 'installing': return `Restarting to install ${latest}…`;
      case 'current': return `You're up to date on ${current}.`;
      case 'error': return `${st.error || 'The update check failed.'} You're on ${current}.`;
      default: return `Check GitHub Releases for a newer version. You're on ${current}.`;
    }
  }

  function renderUpdate() {
    const st = state.update;
    const stateName = st ? st.state : 'idle';
    const busy = stateName === 'checking' || stateName === 'downloading' || stateName === 'installing';

    const side = byId('side-update');
    if (side) {
      side.className = 'side-update';
      if (busy) side.classList.add('busy');
      if (stateName === 'available' || stateName === 'ready' || stateName === 'current' || stateName === 'error') {
        side.classList.add(stateName);
      }
      side.disabled = stateName === 'installing';
      side.title = updateDescription(st);
      const label = byId('side-update-label');
      if (label) label.textContent = updateLabel(st);
      const ico = byId('side-update-ico');
      if (ico) ico.innerHTML = R.icon(updateIconName(st), 13);
    }

    const desc = byId('pref-update-desc');
    if (desc) desc.textContent = updateDescription(st);

    const check = byId('pref-update-check');
    if (check) {
      const canCheck = Boolean(st && st.enabled) && !busy && stateName !== 'ready';
      check.disabled = !canCheck;
      check.textContent = stateName === 'checking' ? 'Checking…' : 'Check';
      check.title = st && st.enabled ? 'Check GitHub Releases for a newer version' : 'Updates are available in the installed Windows build';
    }

    const action = byId('pref-update-action');
    if (action) {
      const show = stateName === 'available' || stateName === 'downloading' || stateName === 'ready' || stateName === 'installing';
      action.hidden = !show;
      action.disabled = stateName === 'downloading' || stateName === 'installing';
      if (stateName === 'ready') {
        action.textContent = 'Restart & install';
        action.title = 'Close Rigolume, install the downloaded update and reopen it';
      } else if (stateName === 'downloading') {
        action.textContent = 'Downloading…';
        action.title = 'The update is downloading in the background';
      } else if (stateName === 'installing') {
        action.textContent = 'Restarting…';
        action.title = 'Rigolume is restarting to install the update';
      } else {
        action.textContent = 'Download';
        action.title = 'Download the update in the background';
      }
    }

    const bar = byId('pref-update-bar');
    const fill = byId('pref-update-fill');
    if (bar && fill) {
      bar.hidden = stateName !== 'downloading';
      const pct = st && Number.isFinite(Number(st.percent)) ? Math.max(0, Math.min(100, Number(st.percent))) : 0;
      fill.style.width = `${pct}%`;
    }

    const link = byId('pref-update-link');
    if (link) link.hidden = !(stateName === 'available' || stateName === 'ready');
  }

  function applyUpdateStatus(next) {
    if (!next || typeof next !== 'object') return;
    state.update = next;
    renderUpdate();
    if (next.state === 'available' && next.latestVersion && updateNotified !== next.latestVersion) {
      updateNotified = next.latestVersion;
      toast(`Rigolume v${next.latestVersion} is available — open Preferences to install it`, 'info');
    }
  }

  async function checkForUpdates(manual) {
    if (!api.update) return;
    const current = state.update;
    if (current && ['checking', 'downloading', 'installing', 'ready'].includes(current.state)) {
      if (manual) openPrefs();
      return;
    }
    try {
      const res = await api.update.check();
      if (res) applyUpdateStatus(res);
      if (!manual || !res) return;
      if (res.state === 'disabled') toast('Updates are only available in the installed Windows build', 'info');
      else if (res.state === 'current') toast(`Rigolume is up to date — v${res.currentVersion}`, 'ok');
      else if (res.state === 'error') toast(`Update check failed: ${res.error || 'unknown error'}`, 'err');
    } catch (err) {
      if (manual) toast(`Update check failed: ${String((err && err.message) || err)}`, 'err');
    }
  }

  async function downloadUpdate() {
    if (!api.update) return;
    try {
      const res = await api.update.download();
      if (res) applyUpdateStatus(res);
      if (res && res.state === 'ready') {
        toast(`Rigolume v${res.latestVersion} downloaded — restart to install it`, 'ok');
      } else if (res && res.state === 'error') {
        toast(`Update download failed: ${res.error || 'unknown error'}`, 'err');
      }
    } catch (err) {
      toast(`Update download failed: ${String((err && err.message) || err)}`, 'err');
    }
  }

  async function installUpdate() {
    const st = state.update;
    if (!st || st.state !== 'ready') return;
    const version = st.latestVersion ? `v${st.latestVersion}` : 'the update';
    const ok = await R.confirmDialog({
      title: 'Restart and install?',
      body: `<p>Rigolume will close, install <b>${R.esc(version)}</b>, and reopen automatically.</p>
             <p>Your settings and saved data stay exactly as they are.</p>`,
      tone: 'primary',
      icon: 'down',
      confirmLabel: 'Restart & install',
      confirmIcon: 'down',
      cancelLabel: 'Later'
    });
    if (!ok || disposed) return;
    try {
      const res = await api.update.install();
      if (res) applyUpdateStatus(res);
      if (res && res.state === 'error') toast(`Could not install the update: ${res.error || 'unknown error'}`, 'err');
      else toast('Restarting Rigolume to install the update…', 'info');
    } catch (err) {
      toast(`Could not install the update: ${String((err && err.message) || err)}`, 'err');
    }
  }

  function openUpdateRelease() {
    if (!api.update) return;
    Promise.resolve(api.update.openRelease())
      .then((res) => {
        if (res && res.ok === false) toast(`Could not open the release page: ${res.error || 'unknown error'}`, 'err');
      })
      .catch((err) => toast(`Could not open the release page: ${String((err && err.message) || err)}`, 'err'));
  }

  /* ------------------------------------------------------------------ */
  /* Game Mode / Standard Mode switch                                    */
  /* ------------------------------------------------------------------ */

  function renderGameMode() {
    const btn = byId('btn-game-mode');
    const label = byId('gm-label');
    if (!btn) return;
    const gm = state.gameMode;
    const st = gm.status;
    const enabled = Boolean(st && st.ok && st.enabled);
    const known = Boolean(st && st.ok);
    btn.classList.toggle('on', known && enabled);
    btn.classList.toggle('busy', Boolean(gm.busy));
    btn.disabled = Boolean(gm.busy);
    btn.setAttribute('aria-pressed', known && enabled ? 'true' : 'false');
    if (label) {
      if (gm.busy) label.textContent = gm.pending === 'disable' ? 'Restoring…' : 'Optimizing…';
      else if (known) label.textContent = enabled ? 'Game Mode: On' : 'Standard Mode';
      else label.textContent = gm.loading ? 'Checking…' : 'Game Mode';
    }
    if (gm.busy) {
      btn.title = gm.pending === 'disable'
        ? 'Restoring your previous Windows settings…'
        : 'Applying the gaming profile — approve the administrator prompt if Windows asks.';
    } else if (known && enabled) {
      btn.title = 'Game Mode is active — click to restore your exact previous Windows settings (Standard Mode).';
    } else if (known) {
      btn.title = 'Standard Mode — click to enable Game Mode (gaming optimizations, with a saved backup).';
    } else {
      btn.title = 'Game Mode status is not available yet.';
    }
  }

  function refreshGameMode(force) {
    const gm = state.gameMode;
    if (gm.busy) return Promise.resolve(gm.status);
    if (!force && gm.status && gm.status.ok) return Promise.resolve(gm.status);
    if (gm.loading) return gm.loading;
    gm.loading = api.gameMode.status(Boolean(force))
      .then((res) => {
        if (res && typeof res === 'object') {
          gm.status = res;
        }
        return gm.status;
      })
      .catch(() => gm.status)
      .finally(() => {
        gm.loading = false;
        renderGameMode();
      });
    renderGameMode();
    return gm.loading;
  }

  async function toggleGameMode() {
    const gm = state.gameMode;
    if (gm.busy) return;
    const st = gm.status;
    const enabled = Boolean(st && st.ok && st.enabled);
    const enabling = !enabled;

    const body = enabling
      ? `<p>Rigolume will save your current Windows settings, then apply a gaming profile:</p>
         <ul class="confirm-list">
           <li>Game Mode, Game DVR / captures off and lower timer/scheduling overhead</li>
           <li>Windows Game priority tweaks and graphics driver preferences</li>
           <li>High performance power plan where available</li>
         </ul>
         <p>Windows may ask for administrator permission (UAC). You can switch back to Standard Mode at any time to restore every previous value exactly.</p>`
      : `<p>Rigolume will restore every Windows setting Game Mode changed back to the exact value it had before — including removed values — and delete the backup.</p>
         <p>Windows may ask for administrator permission (UAC).</p>`;

    const ok = await R.confirmDialog({
      title: enabling ? 'Enable Game Mode?' : 'Restore Standard Mode?',
      body,
      tone: 'primary',
      icon: enabling ? 'bolt' : 'refresh',
      confirmLabel: enabling ? 'Enable Game Mode' : 'Restore Standard Mode',
      confirmIcon: enabling ? 'bolt' : 'refresh',
      cancelLabel: 'Cancel'
    });
    if (!ok || disposed) return;

    gm.busy = true;
    gm.pending = enabling ? 'enable' : 'disable';
    renderGameMode();
    try {
      const res = await api.gameMode.set(enabling);
      if (disposed) return;
      gm.busy = false;
      gm.pending = null;
      if (res && res.ok) {
        const nowEnabled = res.enabled !== undefined ? Boolean(res.enabled) : enabling;
        gm.status = { ...(gm.status && typeof gm.status === 'object' ? gm.status : {}), ok: true, enabled: nowEnabled, appliedAt: res.appliedAt || (gm.status && gm.status.appliedAt) || null, powerPlan: res.powerPlan || (gm.status && gm.status.powerPlan) || null };
        if (enabling) {
          if (res.alreadyEnabled) toast('Game Mode is already enabled', 'info');
          else toast('Game Mode enabled — Windows is tuned for gaming', 'ok');
        } else {
          if (res.note) toast(res.note, 'info');
          else toast('Standard Mode restored — your previous settings are back', 'ok');
        }
      } else if (res && res.canceled) {
        toast('Administrator permission was not granted — nothing changed', 'info');
      } else {
        toast(`Game Mode change failed: ${(res && res.error) || 'unknown error'}`, 'err');
      }
      renderGameMode();
      refreshGameMode(true);
    } catch (err) {
      gm.busy = false;
      gm.pending = null;
      renderGameMode();
      toast(`Game Mode change failed: ${String((err && err.message) || err)}`, 'err');
    }
  }

  function openPrefs() {
    const pop = byId('prefs');
    const btn = byId('btn-prefs');
    if (!pop) return;
    prefsOpen = true;
    syncPrefsUI();
    pop.hidden = false;
    if (btn) {
      btn.classList.add('on');
      btn.setAttribute('aria-expanded', 'true');
    }
  }

  function closePrefs() {
    if (!prefsOpen) return;
    prefsOpen = false;
    const pop = byId('prefs');
    const btn = byId('btn-prefs');
    if (pop) pop.hidden = true;
    if (btn) {
      btn.classList.remove('on');
      btn.setAttribute('aria-expanded', 'false');
    }
  }

  function syncAbout() {
    const refreshEl = byId('side-refresh');
    if (refreshEl) refreshEl.textContent = `${refreshLabel(state.settings.refreshMs)} refresh`;
    const info = state.appInfo;
    if (!info) return;
    const version = `Rigolume v${info.version}`;
    const detail = `Electron ${info.electron} · Chromium ${info.chrome} · Node ${info.node}`;
    const sideVer = byId('side-version');
    if (sideVer) {
      sideVer.textContent = version;
      sideVer.title = detail;
    }
    const prefVer = byId('prefs-version');
    if (prefVer) {
      prefVer.textContent = `${version} · Electron ${info.electron}`;
      prefVer.title = detail;
    }
    const prefRun = byId('prefs-runtime');
    if (prefRun) {
      prefRun.textContent = `Node ${info.node} · Chrome ${String(info.chrome || '').split('.')[0]}`;
      prefRun.title = detail;
    }
  }

  function renderStatus() {
    const dot = byId('live-dot');
    const title = byId('live-title');
    const sub = byId('live-sub');
    const live = state.live;
    const ok = Boolean(online && live);
    if (dot) dot.classList.toggle('off', !ok);
    if (title) title.textContent = ok || (online && !live) ? 'Live telemetry' : 'Telemetry offline';
    if (sub) {
      if (ok) {
        const text = `${live.hostname || 'this PC'} · up ${R.fmtUptime(live.uptime)}`;
        sub.textContent = text;
        sub.title = `${text} · sampling every ${refreshLabel(state.settings.refreshMs)}`;
      } else if (online) {
        sub.textContent = 'Connecting…';
        sub.title = 'Connecting to live telemetry';
      } else {
        sub.textContent = 'Reconnecting…';
        sub.title = 'Live telemetry could not be read. Rigolume keeps retrying.';
      }
    }
    const card = byId('live-card');
    if (card) {
      card.title = ok
        ? `${live.hostname || 'This PC'} · up ${R.fmtUptime(live.uptime)} · sampling every ${refreshLabel(state.settings.refreshMs)}`
        : online ? 'Connecting to live telemetry' : 'Live telemetry is temporarily unavailable';
    }
  }

  /* ------------------------------------------------------------------ */
  /* Settings                                                            */
  /* ------------------------------------------------------------------ */

  function applySettings(patch) {
    if (!patch || typeof patch !== 'object') return;
    const prev = state.settings;
    const next = { ...prev };
    if (patch.refreshMs !== undefined && patch.refreshMs !== null) {
      const ms = Number(patch.refreshMs);
      if (VALID_REFRESH.includes(ms)) next.refreshMs = ms;
    }
    if (patch.alwaysOnTop !== undefined) next.alwaysOnTop = Boolean(patch.alwaysOnTop);
    state.settings = next;
    syncPrefsUI();
    syncAbout();
    renderStatus();
    if (prev.refreshMs !== next.refreshMs && liveStarted && !liveInFlight) {
      clearTimeout(liveTimer);
      liveTimer = null;
      scheduleLive();
    }
  }

  function updateSettings(patch) {
    applySettings(patch);
    Promise.resolve(api.settings.set(patch))
      .then((saved) => {
        if (saved) applySettings(saved);
      })
      .catch(() => {
        syncPrefsUI();
        toast('Could not save that preference', 'err');
      });
  }

  /* ------------------------------------------------------------------ */
  /* Window controls                                                     */
  /* ------------------------------------------------------------------ */

  function setMaximized(max) {
    const btn = byId('btn-max');
    if (!btn) return;
    const isMax = Boolean(max);
    btn.title = isMax ? 'Restore' : 'Maximize';
    btn.setAttribute('aria-label', btn.title);
    const ico = btn.querySelector('[data-ico]');
    if (ico) ico.innerHTML = R.icon(isMax ? 'restore' : 'maximize', 14);
  }

  function toggleMaximize() {
    Promise.resolve(api.window.toggleMaximize())
      .then((max) => setMaximized(max))
      .catch(() => {});
  }

  function openHud() {
    closePrefs();
    Promise.resolve(api.window.openHud()).catch(() => {
      toast('Could not open the Pulse Bar', 'err');
    });
  }

  /* ------------------------------------------------------------------ */
  /* Report export                                                       */
  /* ------------------------------------------------------------------ */

  let exporting = false;

  function setExportBusy(busy) {
    ['ov-export', 'pref-export'].forEach((id) => {
      const btn = byId(id);
      if (!btn) return;
      btn.disabled = busy;
      btn.classList.toggle('is-busy', busy);
    });
  }

  async function safe(promise, fallback = null) {
    try {
      const value = await promise;
      return value === undefined ? fallback : value;
    } catch (_) {
      return fallback;
    }
  }

  async function exportReport() {
    if (exporting) return;
    exporting = true;
    setExportBusy(true);
    try {
      const [overview, graphics, displays, storage, devices, network, processes] = await Promise.all([
        safe(getOverview(false)),
        safe(getGraphics(false)),
        safe(api.sys.displays(), []),
        safe(api.sys.storage()),
        safe(api.sys.devices(false)),
        safe(api.sys.network(false)),
        safe(api.sys.processes(false))
      ]);

      let procReport = null;
      if (processes) {
        const list = Array.isArray(processes.list) ? processes.list : [];
        const topByCpu = list.slice().sort((a, b) => (b.cpu - a.cpu) || (b.mem - a.mem)).slice(0, 50);
        const topByMemory = list.slice().sort((a, b) => (b.mem - a.mem) || (b.cpu - a.cpu)).slice(0, 30);
        procReport = {
          ts: processes.ts || null,
          total: list.length,
          summary: processes.summary || null,
          topByCpu,
          topByMemory
        };
      }

      const report = {
        generator: 'Rigolume',
        version: state.appInfo ? state.appInfo.version : null,
        exportedAt: new Date().toISOString(),
        app: state.appInfo || null,
        settings: { ...state.settings },
        live: state.live || null,
        history: {
          sampleIntervalMs: state.settings.refreshMs,
          maxPoints: HISTORY_MAX,
          samples: state.history
        },
        overview,
        graphics,
        displays,
        storage,
        devices,
        network,
        processes: procReport
      };

      const payload = JSON.stringify(report, null, 2);
      const res = await api.app.exportReport(payload);
      if (res && res.ok) {
        toast(`Report saved to ${res.filePath}`, 'ok');
      } else if (res && res.canceled) {
        /* user closed the save dialog — nothing to report */
      } else {
        toast(`Export failed: ${(res && res.error) || 'unknown error'}`, 'err');
      }
    } catch (err) {
      toast(`Export failed: ${String((err && err.message) || err)}`, 'err');
    } finally {
      exporting = false;
      setExportBusy(false);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Page mounting and navigation                                        */
  /* ------------------------------------------------------------------ */

  const mounted = new Map();
  let currentPage = null;
  let disposed = false;

  const ctx = {
    api,
    state,
    navigate: (id) => navigate(id),
    openHud: () => openHud(),
    toast: (msg, type) => toast(msg, type),
    exportReport: () => exportReport(),
    getOverview: (force) => getOverview(force),
    getGraphics: (force) => getGraphics(force)
  };

  function notifyLive(data) {
    if (!currentPage) return;
    const entry = mounted.get(currentPage);
    if (!entry || !entry.inst || typeof entry.inst.live !== 'function') return;
    try {
      entry.inst.live(data, state.history);
    } catch (err) {
      console.error(`Rigolume: live update failed on "${currentPage}"`, err);
    }
  }

  function mountPage(id) {
    if (mounted.has(id)) return mounted.get(id);
    const view = byId('view');
    const mod = R.pages[id];
    if (!view || !mod) return null;

    const el = document.createElement('section');
    el.className = 'page';
    el.dataset.pageId = id;
    view.appendChild(el);

    let inst = null;
    try {
      inst = mod.mount(el, ctx);
    } catch (err) {
      console.error(`Rigolume: failed to mount page "${id}"`, err);
      el.innerHTML = `<div class="card"><div class="empty">${R.icon('alert', 22)}<b>This page failed to load</b>${R.esc(String((err && err.message) || err))}</div></div>`;
    }
    if (!inst) {
      inst = { live() {}, show() {}, hide() {}, destroy() { el.innerHTML = ''; } };
    }
    const entry = { id, mod, el, inst };
    mounted.set(id, entry);

    if (state.live && typeof inst.live === 'function') {
      try {
        inst.live(state.live, state.history);
      } catch (err) {
        console.error(`Rigolume: live update failed on "${id}"`, err);
      }
    }
    return entry;
  }

  function navigate(id) {
    const target = R.pages[id] ? id : 'overview';
    closePrefs();
    if (currentPage === target) return;

    if (currentPage && mounted.has(currentPage)) {
      const prev = mounted.get(currentPage);
      try {
        if (prev.inst && typeof prev.inst.hide === 'function') prev.inst.hide();
      } catch (err) {
        console.error(`Rigolume: hide failed on "${currentPage}"`, err);
      }
      prev.el.classList.remove('active');
    }

    const entry = mountPage(target);
    if (!entry) return;
    currentPage = target;
    entry.el.classList.add('active');
    const view = byId('view');
    if (view) view.scrollTop = 0;

    document.querySelectorAll('.nav-item[data-page]').forEach((btn) => {
      const active = btn.dataset.page === target;
      btn.classList.toggle('active', active);
      if (active) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });

    const title = (entry.mod && entry.mod.title) || target;
    const tbPage = byId('tb-page');
    if (tbPage) tbPage.textContent = title;
    document.title = `${title} · Rigolume`;

    try {
      if (typeof entry.inst.show === 'function') entry.inst.show();
    } catch (err) {
      console.error(`Rigolume: show failed on "${target}"`, err);
    }
    if (state.live && typeof entry.inst.live === 'function') {
      try {
        entry.inst.live(state.live, state.history);
      } catch (err) {
        console.error(`Rigolume: live update failed on "${target}"`, err);
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /* Live telemetry loop                                                 */
  /* ------------------------------------------------------------------ */

  let liveStarted = false;
  let liveInFlight = false;
  let liveTimer = null;
  let lastLiveTs = 0;
  let online = true;

  function historyPush(key, value) {
    const arr = state.history[key];
    if (!arr) return;
    arr.push(value);
    if (arr.length > HISTORY_MAX) arr.splice(0, arr.length - HISTORY_MAX);
  }

  function recordLive(data) {
    const cpu = data.cpu || {};
    const mem = data.mem || {};
    const gpu = data.gpu || null;
    const fr = data.fsRates || {};
    const net = data.netPrimary || null;
    const bat = data.battery || null;

    historyPush('cpu', finite(cpu.load) ? R.clamp(Number(cpu.load), 0, 100) : null);
    historyPush('mem', finite(mem.percent) ? R.clamp(Number(mem.percent), 0, 100) : null);
    historyPush('gpu', gpu && finite(gpu.util) ? R.clamp(Number(gpu.util), 0, 100) : null);

    const read = finite(fr.readBytesSec) ? Math.max(0, Number(fr.readBytesSec)) : null;
    const write = finite(fr.writeBytesSec) ? Math.max(0, Number(fr.writeBytesSec)) : null;
    historyPush('diskRead', read);
    historyPush('diskWrite', write);
    historyPush('disk', read === null && write === null ? null : (read || 0) + (write || 0));

    historyPush('netRx', net && finite(net.rx_sec) ? Math.max(0, Number(net.rx_sec)) : null);
    historyPush('netTx', net && finite(net.tx_sec) ? Math.max(0, Number(net.tx_sec)) : null);
    historyPush('battery', bat && finite(bat.percent) ? R.clamp(Number(bat.percent), 0, 100) : null);
  }

  function scheduleLive() {
    clearTimeout(liveTimer);
    liveTimer = null;
    if (disposed || document.hidden) return;
    const delay = Math.max(250, Number(state.settings.refreshMs) || 1000);
    liveTimer = setTimeout(tick, delay);
  }

  async function tick() {
    if (disposed || liveInFlight) return;
    if (document.hidden) return;
    liveInFlight = true;
    try {
      const data = await api.sys.live();
      if (disposed) return;
      if (data && typeof data === 'object') {
        const fresh = !data.ts || data.ts !== lastLiveTs;
        state.live = data;
        if (fresh) {
          lastLiveTs = data.ts || Date.now();
          recordLive(data);
        }
        online = true;
        renderStatus();
        if (fresh) notifyLive(data);
      } else {
        online = false;
        renderStatus();
      }
    } catch (_) {
      if (!disposed) {
        online = false;
        renderStatus();
      }
    } finally {
      liveInFlight = false;
      if (!disposed) scheduleLive();
    }
  }

  function requestLiveNow() {
    if (!liveStarted || liveInFlight || disposed || document.hidden) return;
    clearTimeout(liveTimer);
    liveTimer = null;
    tick();
  }

  /* ------------------------------------------------------------------ */
  /* Event bindings                                                      */
  /* ------------------------------------------------------------------ */

  function bindUi() {
    document.querySelectorAll('.nav-item[data-page]').forEach((btn) => {
      btn.addEventListener('click', () => navigate(btn.dataset.page));
    });

    on('btn-min', 'click', () => api.window.minimize());
    on('btn-max', 'click', toggleMaximize);
    on('btn-close', 'click', () => api.window.close());
    on('btn-hud', 'click', openHud);
    on('btn-game-mode', 'click', () => { toggleGameMode(); });

    on('btn-prefs', 'click', (event) => {
      event.stopPropagation();
      if (prefsOpen) closePrefs();
      else openPrefs();
    });
    on('prefs-close', 'click', closePrefs);
    on('pref-hud', 'click', () => {
      closePrefs();
      openHud();
    });
    on('pref-export', 'click', () => {
      closePrefs();
      exportReport();
    });
    on('side-update', 'click', (event) => {
      event.stopPropagation();
      openPrefs();
      const row = byId('pref-update-row');
      if (row && typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'nearest' });
      const st = state.update;
      if (!st || st.state === 'idle' || st.state === 'current' || st.state === 'error' || st.state === 'disabled') {
        checkForUpdates(true);
      }
    });
    on('pref-update-check', 'click', () => checkForUpdates(true));
    on('pref-update-action', 'click', () => {
      const st = state.update;
      if (!st) return;
      if (st.state === 'ready') installUpdate();
      else if (st.state === 'available') downloadUpdate();
    });
    on('pref-update-link', 'click', openUpdateRelease);

    const seg = byId('seg-refresh');
    if (seg) {
      seg.addEventListener('click', (event) => {
        const btn = event.target.closest('button[data-ms]');
        if (!btn) return;
        const ms = Number(btn.dataset.ms);
        if (VALID_REFRESH.includes(ms) && ms !== state.settings.refreshMs) updateSettings({ refreshMs: ms });
      });
    }

    const prefTop = byId('pref-top');
    if (prefTop) {
      prefTop.addEventListener('change', () => updateSettings({ alwaysOnTop: prefTop.checked }));
    }

    document.addEventListener('click', (event) => {
      if (!prefsOpen) return;
      const pop = byId('prefs');
      const btn = byId('btn-prefs');
      /* Clicks inside a confirmation dialog (e.g. cancelling Restart & install)
         must not dismiss Preferences underneath it. */
      const target = event.target;
      if (target && typeof target.closest === 'function' && target.closest('.modal-back')) return;
      if (pop && pop.contains(target)) return;
      if (btn && btn.contains(target)) return;
      closePrefs();
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && prefsOpen) {
        closePrefs();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && /^[1-8]$/.test(event.key)) {
        if (document.querySelector('.modal-back')) return;
        event.preventDefault();
        navigate(ORDER[Number(event.key) - 1]);
      }
    });

    if (api.window && api.window.onMaximized) {
      api.window.onMaximized((max) => setMaximized(max));
    }
    if (api.settings && api.settings.onChange) {
      api.settings.onChange((next) => applySettings(next));
    }
    window.addEventListener('focus', () => {
      if (!document.hidden) {
        requestLiveNow();
        refreshGameMode(false);
      }
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        clearTimeout(liveTimer);
        liveTimer = null;
        return;
      }
      requestLiveNow();
      refreshGameMode(false);
    });
    window.addEventListener('beforeunload', () => {
      disposed = true;
      clearTimeout(liveTimer);
      mounted.forEach((entry) => {
        try {
          if (entry.inst && typeof entry.inst.destroy === 'function') entry.inst.destroy();
        } catch (_) { /* ignore */ }
      });
    });
  }

  /* ------------------------------------------------------------------ */
  /* Boot                                                                */
  /* ------------------------------------------------------------------ */

  async function boot() {
    injectIcons();
    bindUi();
    syncPrefsUI();
    syncAbout();
    renderStatus();
    renderUpdate();
    navigate('overview');

    const [infoRes, settingsRes, stateRes] = await Promise.allSettled([
      api.app.info(),
      api.settings.get(),
      api.window && api.window.state ? api.window.state() : Promise.resolve(null)
    ]);
    if (infoRes.status === 'fulfilled' && infoRes.value) state.appInfo = infoRes.value;
    if (settingsRes.status === 'fulfilled' && settingsRes.value) applySettings(settingsRes.value);
    if (stateRes && stateRes.status === 'fulfilled' && stateRes.value) {
      setMaximized(Boolean(stateRes.value.maximized));
    }
    syncAbout();
    if (api.update) {
      if (api.update.onStatus) api.update.onStatus((next) => applyUpdateStatus(next));
      Promise.resolve(api.update.status())
        .then((st) => applyUpdateStatus(st))
        .catch(() => {});
    }
    liveStarted = true;
    tick();
    renderGameMode();
    setTimeout(() => {
      if (!disposed) refreshGameMode(false);
    }, LOW_SPEC ? 1500 : 700);
    setInterval(() => {
      if (!disposed && !document.hidden && !state.gameMode.busy) refreshGameMode(false);
    }, 120000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
