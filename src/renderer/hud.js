'use strict';

(function () {
  const R = window.Rigo;
  const api = window.rigolume;
  const { icon, fmtPct, fmtRate, fmtBytesShort, fmtBytes, clamp } = R;
  const LOW_SPEC = Boolean(api.env && api.env.lowSpec);
  if (LOW_SPEC) document.documentElement.classList.add('low-spec');

  const MAX_POINTS = 60;

  const METRICS = [
    { id: 'cpu', label: 'CPU', color: '#38d6ff', max: 100 },
    { id: 'mem', label: 'MEM', color: '#9b7bff', max: 100 },
    { id: 'gpu', label: 'GPU', color: '#3ee6a8', max: 100 },
    { id: 'disk', label: 'DISK', color: '#ffc14d', max: null },
    { id: 'net', label: 'NET', color: '#5b8cff', max: null },
    { id: 'bat', label: 'BAT', color: '#ff6fd8', max: 100 }
  ];

  const bar = document.getElementById('bar');
  const metricsEl = document.getElementById('metrics');
  const openBtn = document.getElementById('open-main');
  const hideBtn = document.getElementById('hide-bar');
  const logoEl = document.getElementById('hud-logo');

  if (logoEl) logoEl.innerHTML = icon('wave', 19);
  if (openBtn) openBtn.innerHTML = icon('expand', 16);
  if (hideBtn) hideBtn.innerHTML = icon('close', 14);

  const valEl = {};
  const sparkEl = {};
  const blockEl = {};

  if (metricsEl) {
    metricsEl.innerHTML = METRICS.map((m) => `
      <div class="m" data-m="${m.id}">
        <div class="m-top"><span class="m-k">${m.label}</span><span class="m-v" data-v="${m.id}">—</span></div>
        <canvas class="m-spark" data-s="${m.id}"></canvas>
      </div>`).join('');
    METRICS.forEach((m) => {
      valEl[m.id] = metricsEl.querySelector(`[data-v="${m.id}"]`);
      sparkEl[m.id] = metricsEl.querySelector(`[data-s="${m.id}"]`);
      blockEl[m.id] = metricsEl.querySelector(`[data-m="${m.id}"]`);
    });
  }

  const hist = { cpu: [], mem: [], gpu: [], disk: [], netRx: [], netTx: [], bat: [] };

  function push(key, value) {
    const arr = hist[key];
    arr.push(value);
    if (arr.length > MAX_POINTS) arr.shift();
  }

  function setVal(id, text, hot) {
    const el = valEl[id];
    if (!el) return;
    if (el.textContent !== text) el.textContent = text;
    el.classList.toggle('hot', Boolean(hot));
  }

  function setTitle(id, text) {
    const el = blockEl[id];
    if (el) el.title = text;
  }

  function drawSparks() {
    METRICS.forEach((m) => {
      const canvas = sparkEl[m.id];
      if (!canvas) return;
      if (m.id === 'net') {
        R.chart(canvas, {
          pad: { l: 0, r: 3, t: 4, b: 2 },
          grid: false,
          yLabels: false,
          lineWidth: 1.6,
          fillOpacity: 0.24
        }).setSeries([
          { color: '#38d6ff', values: hist.netRx, dot: false },
          { color: '#9b7bff', values: hist.netTx, dot: false }
        ]);
      } else {
        R.spark(canvas, hist[m.id], m.color, { max: m.max, width: 1.6, fillOpacity: 0.3, dot: false });
      }
    });
  }

  /* ---------------------------------------------------------------- */
  /* Rendering                                                          */
  /* ---------------------------------------------------------------- */

  let lastTs = 0;
  let lastRendered = 0;

  function render(live) {
    if (!live) return;
    if (live.ts && live.ts === lastTs) return;
    lastTs = live.ts || Date.now();
    lastRendered = Date.now();

    const cpu = live.cpu || {};
    const mem = live.mem || {};
    const gpu = live.gpu || null;
    const fr = live.fsRates || {};
    const net = live.netPrimary || null;
    const bat = live.battery || null;

    /* history (aligned with every snapshot) */
    const cpuVal = Number.isFinite(Number(cpu.load)) ? clamp(Number(cpu.load), 0, 100) : null;
    push('cpu', cpuVal);
    const memVal = Number.isFinite(Number(mem.percent)) ? clamp(Number(mem.percent), 0, 100) : (mem.total > 0 ? clamp((mem.used / mem.total) * 100, 0, 100) : null);
    push('mem', memVal);
    push('gpu', gpu && Number.isFinite(Number(gpu.util)) ? clamp(Number(gpu.util), 0, 100) : null);
    const read = fr.readBytesSec !== null && fr.readBytesSec !== undefined && Number.isFinite(Number(fr.readBytesSec)) ? Math.max(0, Number(fr.readBytesSec)) : null;
    const write = fr.writeBytesSec !== null && fr.writeBytesSec !== undefined && Number.isFinite(Number(fr.writeBytesSec)) ? Math.max(0, Number(fr.writeBytesSec)) : null;
    const diskTotal = read === null && write === null ? null : (read || 0) + (write || 0);
    push('disk', diskTotal);
    const rx = net && net.rx_sec !== null && net.rx_sec !== undefined && Number.isFinite(Number(net.rx_sec)) ? Math.max(0, Number(net.rx_sec)) : null;
    const tx = net && net.tx_sec !== null && net.tx_sec !== undefined && Number.isFinite(Number(net.tx_sec)) ? Math.max(0, Number(net.tx_sec)) : null;
    push('netRx', rx === null ? 0 : rx);
    push('netTx', tx === null ? 0 : tx);
    push('bat', bat && Number.isFinite(Number(bat.percent)) ? clamp(Number(bat.percent), 0, 100) : null);

    /* CPU */
    setVal('cpu', cpuVal === null ? '—' : fmtPct(cpuVal, 0), cpuVal !== null && cpuVal >= 90);
    setTitle('cpu', [
      'Processor ' + (cpuVal === null ? 'unavailable' : `${cpuVal.toFixed(1)}% load`),
      cpu.speed ? `${Number(cpu.speed).toFixed(2)} GHz` : '',
      cpu.temp !== null && cpu.temp !== undefined ? `${Math.round(cpu.temp)} °C` : ''
    ].filter(Boolean).join(' · '));

    /* Memory */
    setVal('mem', memVal === null ? '—' : fmtPct(memVal, 0), memVal !== null && memVal >= 90);
    setTitle('mem', mem.total ? `Memory ${fmtBytes(mem.used, 1)} of ${fmtBytes(mem.total, 1)} (${memVal.toFixed(1)}%)` : 'Memory unavailable');

    /* GPU */
    const gpuVal = gpu && Number.isFinite(Number(gpu.util)) ? clamp(Number(gpu.util), 0, 100) : null;
    setVal('gpu', gpuVal === null ? '—' : fmtPct(gpuVal, 0), gpuVal !== null && gpuVal >= 90);
    setTitle('gpu', gpu ? `GPU engine ${fmtPct(gpuVal, 1)} · ${fmtBytes(gpu.sharedBytes, 1)} shared memory` : (live.pending && live.pending.gpu ? 'Starting GPU counters…' : 'GPU performance counters unavailable'));

    /* Disk */
    setVal('disk', diskTotal === null ? '—' : fmtRate(diskTotal), diskTotal !== null && diskTotal > 200 * 1024 * 1024);
    setTitle('disk', `Disk read ${fmtRate(read)} · write ${fmtRate(write)}`);

    /* Network */
    if (net && rx !== null) {
      setVal('net', `↓${fmtBytesShort(rx)} ↑${fmtBytesShort(tx || 0)}`, false);
      setTitle('net', `${net.iface || 'Network'} · Download ${fmtRate(rx)} · Upload ${fmtRate(tx)}`);
    } else {
      setVal('net', '—', false);
      setTitle('net', live.pending && live.pending.net ? 'Measuring network…' : 'No active network adapter');
    }

    /* Battery */
    if (bat) {
      const p = Number(bat.percent);
      const ok = Number.isFinite(p);
      setVal('bat', ok ? `${Math.round(p)}%` : '—', ok && p <= 15 && !bat.acConnected);
      setTitle('bat', `Battery ${ok ? `${Math.round(p)}%` : 'unknown'} · ${bat.isCharging ? 'Charging' : bat.acConnected ? 'Plugged in' : 'On battery'}${bat.designedCapacity > 0 && bat.maxCapacity > 0 ? ` · health ${Math.round((bat.maxCapacity / bat.designedCapacity) * 100)}%` : ''}`);
    } else if (live.pending && live.pending.battery) {
      setVal('bat', '—', false);
      setTitle('bat', 'Checking battery…');
    } else {
      setVal('bat', 'AC', false);
      setTitle('bat', 'No battery detected — running on AC power');
    }

    drawSparks();
  }

  /* ---------------------------------------------------------------- */
  /* Polling                                                            */
  /* ---------------------------------------------------------------- */

  let refreshMs = LOW_SPEC ? 2000 : 1000;
  let timer = null;
  let inFlight = false;

  function schedule() {
    clearTimeout(timer);
    timer = null;
    if (document.hidden) return;
    timer = setTimeout(poll, Math.max(500, refreshMs));
  }

  async function poll() {
    if (inFlight || document.hidden) return;
    inFlight = true;
    try {
      const live = await api.sys.live();
      if (bar) bar.classList.remove('offline');
      render(live);
    } catch (_) {
      if (bar) bar.classList.add('offline');
    } finally {
      inFlight = false;
      schedule();
    }
  }

  function applySettings(settings) {
    if (settings && [1000, 2000, 5000].includes(Number(settings.refreshMs))) {
      const next = Number(settings.refreshMs);
      if (next !== refreshMs) {
        refreshMs = next;
        if (!inFlight) {
          clearTimeout(timer);
          timer = setTimeout(poll, 150);
        }
      }
    }
  }

  if (openBtn) openBtn.addEventListener('click', () => api.window.showMain());
  if (hideBtn) hideBtn.addEventListener('click', () => api.window.close());
  if (bar) bar.addEventListener('dblclick', () => api.window.showMain());

  if (api.settings.onChange) {
    api.settings.onChange((settings) => applySettings(settings));
  }

  (async () => {
    try {
      applySettings(await api.settings.get());
    } catch (_) { /* defaults */ }
    poll();
  })();

  /* The HUD is hidden while the main window is on screen — stop polling until
     it is shown again so the Pulse Bar costs nothing in the background. */
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      clearTimeout(timer);
      timer = null;
      return;
    }
    clearTimeout(timer);
    timer = setTimeout(poll, 120);
  });

  /* Redraw sparklines if the HUD is moved to a display with a different scale factor. */
  window.addEventListener('resize', () => drawSparks());
})();
