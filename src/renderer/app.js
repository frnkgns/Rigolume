'use strict';

/* Rigolume renderer bootstrap: navigation, live telemetry loop, settings,
   window controls, preferences popover, toasts and report export. */
(function () {
  const R = window.Rigo;
  const api = window.rigolume;
  if (!R || !api) return;

  const ORDER = ['overview', 'performance', 'displays', 'devices', 'storage', 'network', 'system', 'processes'];
  const HISTORY_KEYS = ['cpu', 'mem', 'gpu', 'disk', 'diskRead', 'diskWrite', 'netRx', 'netTx', 'battery'];
  const VALID_REFRESH = [1000, 2000, 5000];
  const HISTORY_MAX = 90;
  R.HISTORY_MAX = HISTORY_MAX;

  const state = {
    live: null,
    history: {},
    settings: { refreshMs: 1000, alwaysOnTop: false },
    static: { overview: null, graphics: null },
    appInfo: null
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
    const delay = Math.max(250, Number(state.settings.refreshMs) || 1000);
    liveTimer = setTimeout(tick, delay);
  }

  async function tick() {
    if (disposed || liveInFlight) return;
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
    if (!liveStarted || liveInFlight || disposed) return;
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
      if (pop && pop.contains(event.target)) return;
      if (btn && btn.contains(event.target)) return;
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
      if (!document.hidden) requestLiveNow();
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) requestLiveNow();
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
    liveStarted = true;
    tick();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
