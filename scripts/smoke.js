'use strict';

/**
 * Rigolume automated smoke test.
 *
 * Run with:  RIGOLUME_SMOKE=1 npm start
 * (or in PowerShell:  $env:RIGOLUME_SMOKE="1"; npm start)
 *
 * The harness drives the real main window, visits every page, captures a
 * screenshot per page, exercises the preferences popover and the Pulse Bar
 * HUD round-trip, then writes a JSON report + PNGs to a temp directory and
 * exits with 0 (pass) or 1 (failure).
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const { BrowserWindow } = require('electron');

const PAGE_IDS = ['overview', 'performance', 'displays', 'devices', 'storage', 'network', 'system', 'processes'];
const OUT_DIR = path.join(process.env.TEMP || os.tmpdir(), 'rigolume-smoke');

const COLLECT_PAGE = `(() => {
  const page = document.querySelector('.page.active');
  const view = document.getElementById('view');
  if (!page) return null;
  const clean = (el) => (el.textContent || '').replace(/\\s+/g, ' ').trim();
  return {
    id: page.dataset.pageId || null,
    title: document.title,
    tbPage: (document.getElementById('tb-page') || {}).textContent || null,
    navActive: (document.querySelector('.nav-item.active') || { dataset: {} }).dataset.page || null,
    scrollHeight: view.scrollHeight,
    clientHeight: view.clientHeight,
    pageWidth: page.scrollWidth,
    viewWidth: view.clientWidth,
    horizontalOverflow: page.scrollWidth > view.clientWidth + 2,
    cards: page.querySelectorAll('.card').length,
    canvases: page.querySelectorAll('canvas').length,
    skeletons: page.querySelectorAll('.skeleton').length,
    canvasPainted: Array.from(page.querySelectorAll('canvas')).filter((c) => c.width > 0 && c.height > 0).length,
    empty: Array.from(page.querySelectorAll('.empty')).map((e) => clean(e).slice(0, 180)),
    loading: Array.from(page.querySelectorAll('.loading-note')).map((e) => clean(e).slice(0, 140))
  };
})()`;

const READY = {
  overview: `(() => {
    const v = document.querySelector('#ov-kpis [data-k="val"]');
    const snap = document.querySelector('#ov-snapshot .info-row');
    const procs = document.querySelector('#ov-procs');
    return !!v && v.textContent.trim() !== '—' && !!snap && !!procs && !procs.querySelector('.skeleton');
  })()`,
  performance: `(() => {
    const v = document.getElementById('pf-cpu-val');
    const info = document.getElementById('pf-gpu-info');
    const cores = document.querySelector('#pf-cores .core-item');
    return !!v && v.textContent.trim() !== '—' && !!info && !info.querySelector('.loading-note') && !!cores;
  })()`,
  displays: `(() => {
    const cards = document.getElementById('dp-cards');
    return !!cards && !cards.querySelector('.skeleton')
      && !!cards.querySelector('.spec-grid')
      && !!document.querySelector('#dp-arrange .disp-box')
      && !!document.querySelector('#dp-panels table, #dp-panels .empty')
      && !!document.querySelector('#dp-adapters .info-row, #dp-adapters .empty');
  })()`,
  devices: `(() => {
    const body = document.getElementById('dv-body');
    return !!body && !body.querySelector('.skeleton') && !body.querySelector('.loading-note');
  })()`,
  storage: `(() => {
    const disks = document.getElementById('st-disks');
    const vols = document.getElementById('st-vols');
    return !!disks && !disks.querySelector('.skeleton') && !disks.querySelector('.loading-note')
      && !!vols && !vols.querySelector('.skeleton');
  })()`,
  network: `(() => {
    const adapters = document.getElementById('nw-adapters');
    const conns = document.getElementById('nw-conn-body');
    const wifi = document.getElementById('nw-wifi');
    return !!adapters && !adapters.querySelector('.skeleton')
      && !!conns && !/Reading open connections/.test(conns.textContent)
      && !!wifi && !wifi.querySelector('.skeleton');
  })()`,
  system: `(() => {
    const grid = document.getElementById('sy-grid');
    return !!grid && !grid.querySelector('.skeleton');
  })()`,
  processes: `(() => {
    const hint = document.getElementById('pr-hint');
    const rows = document.querySelectorAll('#pr-body tr[data-pid]').length;
    return !!hint && /Showing \\d+ of \\d+/.test(hint.textContent) && rows > 0;
  })()`
};

const READY_TIMEOUT = {
  overview: 25000,
  performance: 40000,
  displays: 40000,
  devices: 45000,
  storage: 25000,
  network: 25000,
  system: 25000,
  processes: 25000
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function attachDiagnostics(webContents, label, consoleIssues, runtimeErrors) {
  webContents.on('console-message', (event, details) => {
    const d = details && typeof details === 'object' && 'message' in details ? details : (event || {});
    const level = Number(d.level);
    if (Number.isFinite(level) && level >= 2) {
      const message = String(d.message || '');
      const line = d.line === undefined ? null : d.line;
      const source = d.sourceId || d.source || null;
      consoleIssues.push({ window: label, level: level >= 3 ? 'error' : 'warning', message, line, source });
    }
  });
  webContents.on('preload-error', (_event, preloadPath, error) => {
    runtimeErrors.push({ window: label, type: 'preload-error', message: `${preloadPath}: ${(error && error.message) || error}` });
  });
  webContents.on('render-process-gone', (_event, details) => {
    runtimeErrors.push({ window: label, type: 'render-process-gone', message: JSON.stringify(details) });
  });
  webContents.on('did-fail-load', (_event, code, desc, url) => {
    runtimeErrors.push({ window: label, type: 'did-fail-load', message: `${code} ${desc} ${url}` });
  });
  webContents.on('unresponsive', () => {
    runtimeErrors.push({ window: label, type: 'unresponsive', message: 'window became unresponsive' });
  });
}

function run({ app, getMainWindow }) {
  let finished = false;
  let gpu = null;
  try {
    gpu = require('../src/services/gpu');
  } catch (_) {
    gpu = null;
  }

  const report = {
    startedAt: new Date().toISOString(),
    finishedAt: null,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    outDir: OUT_DIR,
    pages: [],
    live: null,
    prefs: null,
    hud: null,
    consoleIssues: [],
    runtimeErrors: [],
    failures: [],
    fatal: null,
    exitCode: null
  };

  function finish(code) {
    if (finished) return;
    finished = true;
    report.exitCode = code;
    report.finishedAt = new Date().toISOString();
    try {
      fs.mkdirSync(OUT_DIR, { recursive: true });
      fs.writeFileSync(path.join(OUT_DIR, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
    } catch (err) {
      console.error('[smoke] could not write report:', err);
    }
    if (gpu) {
      try { gpu.stop(); } catch (_) { /* ignore */ }
    }
    app.exit(code);
  }

  const guard = setTimeout(() => {
    report.fatal = report.fatal || 'smoke test timed out';
    report.failures.push('timeout: smoke test exceeded 180s');
    console.error('[smoke] TIMEOUT');
    finish(3);
  }, 180000);

  async function waitFor(fn, timeoutMs, intervalMs = 160) {
    const start = Date.now();
    let lastError = null;
    while (Date.now() - start < timeoutMs) {
      try {
        const value = await fn();
        if (value) return value;
        lastError = null;
      } catch (err) {
        lastError = err;
      }
      await sleep(intervalMs);
    }
    if (lastError) throw lastError;
    return null;
  }

  async function main() {
    fs.rmSync(OUT_DIR, { recursive: true, force: true });
    fs.mkdirSync(OUT_DIR, { recursive: true });

    const win = getMainWindow();
    if (!win || win.isDestroyed()) throw new Error('main window was not created');

    attachDiagnostics(win.webContents, 'main', report.consoleIssues, report.runtimeErrors);

    const loaded = await waitFor(
      () => win.webContents.executeJavaScript(
        "document.readyState === 'complete' && !!window.Rigo && !!window.rigolume && !!document.querySelector('.nav-item.active')",
        true
      ),
      25000
    );
    if (!loaded) throw new Error('main window did not finish loading');

    /* Give the first live sample a moment to arrive. */
    await sleep(1200);

    /* ---------------------------- pages ---------------------------- */

    for (const id of PAGE_IDS) {
      const result = { id, navigated: false, ready: false, screenshot: null, error: null, metrics: null };
      try {
        result.navigated = await win.webContents.executeJavaScript(
          `(() => { const b = document.querySelector('.nav-item[data-page="${id}"]'); if (!b) return false; b.click(); return true; })()`,
          true
        );
        if (!result.navigated) throw new Error('navigation button not found');

        const active = await waitFor(
          () => win.webContents.executeJavaScript(
            `(() => { const p = document.querySelector('.page.active'); return !!p && p.dataset.pageId === '${id}'; })()`,
            true
          ),
          6000
        );
        if (!active) throw new Error('page did not become active');

        const ready = await waitFor(
          () => win.webContents.executeJavaScript(READY[id], true),
          READY_TIMEOUT[id] || 25000
        );
        result.ready = Boolean(ready);
        if (!ready) {
          result.error = 'page did not reach ready state in time';
          await sleep(1500);
        }

        await sleep(id === 'overview' ? 800 : 550);
        result.metrics = await win.webContents.executeJavaScript(COLLECT_PAGE, true);

        try {
          const image = await win.webContents.capturePage();
          const file = path.join(OUT_DIR, `${id}.png`);
          fs.writeFileSync(file, image.toPNG());
          result.screenshot = file;
        } catch (err) {
          result.screenshotError = String((err && err.message) || err);
        }
      } catch (err) {
        result.error = String((err && err.message) || err);
      }
      report.pages.push(result);
      console.log(`[smoke] page ${id}: ${result.error ? `FAIL (${result.error})` : 'ok'}${result.metrics ? ` · cards=${result.metrics.cards} cans=${result.metrics.canvases}/${result.metrics.canvasPainted}` : ''}`);
    }

    /* ------------------------ live status bar ---------------------- */

    try {
      report.live = await win.webContents.executeJavaScript(`(() => {
        const dot = document.getElementById('live-dot');
        const sub = document.getElementById('live-sub');
        return {
          sub: sub ? sub.textContent : null,
          subTitle: sub ? sub.title : null,
          title: (document.getElementById('live-title') || {}).textContent || null,
          offline: dot ? dot.classList.contains('off') : null,
          sideVersion: (document.getElementById('side-version') || {}).textContent || null,
          sideRefresh: (document.getElementById('side-refresh') || {}).textContent || null,
          prefsVersion: (document.getElementById('prefs-version') || {}).textContent || null,
          prefsRuntime: (document.getElementById('prefs-runtime') || {}).textContent || null,
          titlebarIcons: document.querySelectorAll('.titlebar svg').length,
          navIcons: document.querySelectorAll('.nav-item svg').length,
          navActive: (document.querySelector('.nav-item.active') || { dataset: {} }).dataset.page || null,
          documentTitle: document.title,
          scrollReset: document.getElementById('view').scrollTop
        };
      })()`, true);
    } catch (err) {
      report.live = { error: String((err && err.message) || err) };
    }

    /* ------------------------ preferences popover ------------------ */

    try {
      const prefs = { opened: false, closedByEscape: false, closedByOutsideClick: false, segButtons: 0, refreshActive: null };
      prefs.segButtons = await win.webContents.executeJavaScript("document.querySelectorAll('#seg-refresh button[data-ms]').length", true);
      await win.webContents.executeJavaScript("document.getElementById('btn-prefs').click(); true", true);
      await sleep(220);
      prefs.opened = await win.webContents.executeJavaScript(
        "!document.getElementById('prefs').hidden && document.getElementById('btn-prefs').classList.contains('on')",
        true
      );
      prefs.refreshActive = await win.webContents.executeJavaScript(
        "(document.querySelector('#seg-refresh button.active') || {}).textContent || null",
        true
      );
      prefs.checkedTop = await win.webContents.executeJavaScript("document.getElementById('pref-top').checked", true);
      await win.webContents.executeJavaScript(
        "document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true",
        true
      );
      await sleep(180);
      prefs.closedByEscape = await win.webContents.executeJavaScript("document.getElementById('prefs').hidden", true);

      await win.webContents.executeJavaScript("document.getElementById('btn-prefs').click(); true", true);
      await sleep(180);
      await win.webContents.executeJavaScript("document.getElementById('view').click(); true", true);
      await sleep(180);
      prefs.closedByOutsideClick = await win.webContents.executeJavaScript("document.getElementById('prefs').hidden", true);
      report.prefs = prefs;
    } catch (err) {
      report.prefs = { error: String((err && err.message) || err) };
    }

    /* ------------------------- Pulse Bar HUD ----------------------- */

    const hud = {
      opened: false,
      ready: false,
      offline: null,
      metrics: [],
      bounds: null,
      alwaysOnTop: null,
      screenshot: null,
      returnedToMain: false,
      error: null
    };
    try {
      await win.webContents.executeJavaScript("document.getElementById('btn-hud').click(); true", true);
      const hudWin = await waitFor(
        () => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().indexOf('hud.html') !== -1),
        12000
      );
      if (!hudWin) throw new Error('HUD window was not created');

      attachDiagnostics(hudWin.webContents, 'hud', report.consoleIssues, report.runtimeErrors);

      const hudLoaded = await waitFor(
        () => hudWin.webContents.executeJavaScript(
          "document.readyState === 'complete' && !!document.getElementById('metrics')",
          true
        ),
        12000
      );
      if (!hudLoaded) throw new Error('HUD did not finish loading');

      hud.ready = Boolean(await waitFor(
        () => hudWin.webContents.executeJavaScript(`(() => {
          const bar = document.getElementById('bar');
          const vals = Array.from(document.querySelectorAll('.m-v')).map((el) => el.textContent.trim());
          return vals.length === 6 && vals.filter((v) => v && v !== '—').length >= 4 && bar && !bar.classList.contains('offline');
        })()`, true),
        25000
      ));

      const info = await hudWin.webContents.executeJavaScript(`(() => ({
        metrics: Array.from(document.querySelectorAll('.m')).map((m) => ({
          key: (m.querySelector('.m-k') || {}).textContent || null,
          value: (m.querySelector('.m-v') || {}).textContent || null,
          hot: (m.querySelector('.m-v') || { classList: { contains: () => false } }).classList.contains('hot'),
          title: m.title || null,
          spark: (() => { const c = m.querySelector('canvas'); return c ? { w: c.width, h: c.height } : null; })()
        })),
        offline: document.getElementById('bar').classList.contains('offline'),
        logo: !!document.querySelector('#hud-logo svg'),
        openBtn: !!document.querySelector('#open-main svg'),
        hideBtn: !!document.querySelector('#hide-bar svg'),
        size: { w: window.innerWidth, h: window.innerHeight }
      }))()`, true);
      hud.metrics = info.metrics;
      hud.offline = info.offline;
      hud.logo = info.logo;
      hud.openBtn = info.openBtn;
      hud.hideBtn = info.hideBtn;
      hud.size = info.size;
      hud.bounds = hudWin.getBounds();
      hud.alwaysOnTop = hudWin.isAlwaysOnTop();
      hud.opened = true;
      if (!hud.ready) hud.error = 'HUD did not show live metrics in time';

      await sleep(700);
      try {
        const image = await hudWin.webContents.capturePage();
        const file = path.join(OUT_DIR, 'hud.png');
        fs.writeFileSync(file, image.toPNG());
        hud.screenshot = file;
      } catch (err) {
        hud.screenshotError = String((err && err.message) || err);
      }

      /* Use the HUD's own Open Rigolume button to verify the round-trip. */
      try {
        await hudWin.webContents.executeJavaScript("document.getElementById('open-main').click(); true", true);
        hud.returnedToMain = Boolean(await waitFor(() => win.isVisible() && !hudWin.isVisible(), 6000));
      } catch (err) {
        hud.returnError = String((err && err.message) || err);
      }
    } catch (err) {
      hud.error = String((err && err.message) || err);
    }
    report.hud = hud;

    /* --------------------------- verdict --------------------------- */

    const failures = report.failures;
    if (report.runtimeErrors.length) failures.push(`runtime errors: ${report.runtimeErrors.length}`);
    const consoleErrors = report.consoleIssues.filter((i) => i.level === 'error');
    if (consoleErrors.length) failures.push(`console errors: ${consoleErrors.length}`);

    for (const p of report.pages) {
      if (p.error) failures.push(`${p.id}: ${p.error}`);
      const m = p.metrics;
      if (!m) {
        if (!p.error) failures.push(`${p.id}: no page metrics collected`);
        continue;
      }
      if (m.id !== p.id) failures.push(`${p.id}: active page mismatch (${m.id})`);
      if (m.navActive !== p.id) failures.push(`${p.id}: sidebar highlight mismatch (${m.navActive})`);
      if (m.skeletons > 0) failures.push(`${p.id}: ${m.skeletons} skeleton placeholder(s) still visible`);
      if (Array.isArray(m.loading) && m.loading.length) failures.push(`${p.id}: loading note still visible (${m.loading[0]})`);
      if (m.horizontalOverflow) failures.push(`${p.id}: horizontal overflow (${m.pageWidth} > ${m.viewWidth})`);
    }

    const live = report.live || {};
    if (live.error) failures.push(`live status: ${live.error}`);
    else {
      if (live.offline) failures.push('live status: telemetry indicator is offline');
      if (!live.titlebarIcons || live.titlebarIcons < 6) failures.push(`titlebar icons missing (${live.titlebarIcons})`);
      if (live.navIcons !== 8) failures.push(`sidebar icons missing (${live.navIcons}/8)`);
      if (!/refresh/.test(live.sideRefresh || '')) failures.push('version/refresh label missing');
    }

    const prefs = report.prefs || {};
    if (prefs.error) failures.push(`prefs: ${prefs.error}`);
    else {
      if (prefs.segButtons !== 3) failures.push(`prefs: refresh segment has ${prefs.segButtons} buttons`);
      if (!prefs.opened) failures.push('prefs: popover did not open');
      if (!prefs.closedByEscape) failures.push('prefs: Escape did not close popover');
      if (!prefs.closedByOutsideClick) failures.push('prefs: outside click did not close popover');
      if (!prefs.refreshActive) failures.push('prefs: no active refresh option');
    }

    if (hud.error) failures.push(`hud: ${hud.error}`);
    if (!hud.opened) failures.push('hud: Pulse Bar did not open');
    if (hud.offline) failures.push('hud: Pulse Bar reported offline');
    if (hud.offline !== null && (!hud.logo || !hud.openBtn || !hud.hideBtn)) failures.push('hud: HUD control icons missing');
    if (hud.opened && (hud.alwaysOnTop !== true)) failures.push('hud: Pulse Bar is not always-on-top');
    if (hud.opened && !hud.returnedToMain) failures.push('hud: Open Rigolume did not return to the main window');
    if (hud.opened && Array.isArray(hud.metrics)) {
      const bad = hud.metrics.filter((m) => m.key === 'CPU' || m.key === 'MEM' ? (!m.value || m.value === '—') : false);
      if (bad.length) failures.push(`hud: basic metrics missing (${bad.map((m) => m.key).join(', ')})`);
    }

    console.log('[smoke] live:', JSON.stringify(report.live));
    console.log('[smoke] prefs:', JSON.stringify(report.prefs));
    console.log('[smoke] hud:', JSON.stringify({
      opened: hud.opened,
      ready: hud.ready,
      offline: hud.offline,
      returnedToMain: hud.returnedToMain,
      alwaysOnTop: hud.alwaysOnTop,
      values: (hud.metrics || []).map((m) => `${m.key}=${m.value}`),
      error: hud.error
    }));
    console.log('[smoke] console issues:', JSON.stringify(report.consoleIssues));
    console.log('[smoke] runtime errors:', JSON.stringify(report.runtimeErrors));
    console.log('[smoke] failures:', JSON.stringify(failures));
    console.log('[smoke] screenshots + report:', OUT_DIR);

    clearTimeout(guard);
    finish(failures.length ? 1 : 0);
  }

  main().catch((err) => {
    report.fatal = String((err && err.stack) || err);
    report.failures.push(`fatal: ${String((err && err.message) || err)}`);
    console.error('[smoke] fatal:', err);
    console.error('[smoke] console issues:', JSON.stringify(report.consoleIssues));
    console.error('[smoke] runtime errors:', JSON.stringify(report.runtimeErrors));
    clearTimeout(guard);
    finish(1);
  });
}

module.exports = { run };
