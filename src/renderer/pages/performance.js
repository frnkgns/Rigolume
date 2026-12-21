'use strict';

(function () {
  const R = window.Rigo;
  const { esc, icon, fmtBytes, fmtRate, fmtRateShort, fmtBytesShort, fmtPct, fmtUptime, clamp } = R;

  function niceWindow(historyMax, refreshMs) {
    const secs = Math.round((historyMax || 90) * ((refreshMs || 1000) / 1000));
    if (secs < 60) return `-${secs}s`;
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `-${m}m${s ? ` ${s}s` : ''}`;
  }

  function rows(pairs) {
    return pairs.map(([k, v]) => `<div class="info-row"><span class="info-k">${esc(k)}</span><span class="info-v">${v}</span></div>`).join('');
  }

  R.pages.performance = {
    title: 'Performance',

    mount(root, ctx) {
      const { api, state } = ctx;
      let alive = true;
      let graphics = null;
      let graphicsTried = false;
      let coreCount = -1;

      root.innerHTML = `
        <div class="page-head">
          <div>
            <div class="eyebrow">Live telemetry</div>
            <h1 class="page-title">Performance</h1>
            <p class="page-desc">Rolling history for processor, memory, graphics and disk activity — sampled in the background while Rigolume runs.</p>
          </div>
          <div class="page-head-side">
            <span class="chip chip-cyan">${icon('wave', 12)} Live</span>
            <span class="chip" id="pf-window">history</span>
          </div>
        </div>

        <section class="grid cols-2">
          <div class="card chart-card">
            <div class="card-head">
              <div>
                <div class="card-title">${icon('cpu', 16)}<span>Processor</span></div>
                <div class="stat-line"><span class="stat-big" id="pf-cpu-val">—</span><span class="stat-unit">utilisation</span></div>
                <div class="stat-meta" id="pf-cpu-meta">Waiting for samples…</div>
              </div>
              <span class="chip chip-cyan" id="pf-cpu-threads">—</span>
            </div>
            <canvas class="chart" id="pf-cpu-chart"></canvas>
          </div>

          <div class="card chart-card">
            <div class="card-head">
              <div>
                <div class="card-title">${icon('memory', 16)}<span>Memory</span></div>
                <div class="stat-line"><span class="stat-big" id="pf-mem-val">—</span><span class="stat-unit">in use</span></div>
                <div class="stat-meta" id="pf-mem-meta">Waiting for samples…</div>
              </div>
              <span class="chip chip-violet" id="pf-mem-chip">—</span>
            </div>
            <canvas class="chart" id="pf-mem-chart"></canvas>
          </div>

          <div class="card chart-card">
            <div class="card-head">
              <div>
                <div class="card-title">${icon('gpu', 16)}<span>Graphics</span></div>
                <div class="stat-line"><span class="stat-big" id="pf-gpu-val">—</span><span class="stat-unit">engine load</span></div>
                <div class="stat-meta" id="pf-gpu-meta">Reading GPU performance counters…</div>
              </div>
              <span class="chip chip-green" id="pf-gpu-chip">GPU</span>
            </div>
            <canvas class="chart" id="pf-gpu-chart"></canvas>
          </div>

          <div class="card chart-card">
            <div class="card-head">
              <div>
                <div class="card-title">${icon('disk', 16)}<span>Disk throughput</span></div>
                <div class="stat-line"><span class="stat-big" id="pf-disk-val">—</span><span class="stat-unit">read / write</span></div>
                <div class="stat-meta" id="pf-disk-meta">Waiting for samples…</div>
              </div>
              <div class="legend">
                <span style="color:#ffc14d"><i></i>Read</span>
                <span style="color:#ff6fd8"><i></i>Write</span>
              </div>
            </div>
            <canvas class="chart" id="pf-disk-chart"></canvas>
          </div>
        </section>

        <section class="grid cols-3">
          <div class="card">
            <div class="card-head">
              <div>
                <div class="card-title">${icon('cpu', 16)}<span>Per-core load</span></div>
                <div class="card-sub" id="pf-cores-sub">Logical processors</div>
              </div>
            </div>
            <div class="core-grid" id="pf-cores"><div class="skeleton"><div class="sk-line w75"></div><div class="sk-line w60"></div></div></div>
          </div>

          <div class="card">
            <div class="card-head">
              <div>
                <div class="card-title">${icon('memory', 16)}<span>Memory breakdown</span></div>
                <div class="card-sub" id="pf-mem-total">—</div>
              </div>
            </div>
            <div class="stackbar" id="pf-mem-stack">
              <span style="background:#38d6ff;width:0%"></span>
              <span style="background:#9b7bff;width:0%"></span>
              <span style="background:rgba(255,255,255,.14);width:100%"></span>
            </div>
            <div class="stack-legend" id="pf-mem-legend"></div>
            <div class="swap-block">
              <div class="swap-top"><span>Swap / page file</span><span id="pf-swap-text">—</span></div>
              <div class="bar c-violet"><i id="pf-swap-bar" style="width:0%"></i></div>
            </div>
          </div>

          <div class="card">
            <div class="card-head">
              <div>
                <div class="card-title">${icon('gpu', 16)}<span>Graphics adapter</span></div>
                <div class="card-sub" id="pf-gpucard-sub">Hardware and live memory</div>
              </div>
            </div>
            <div class="info-list" id="pf-gpu-info">
              <div class="skeleton"><div class="sk-line w60"></div><div class="sk-line w75"></div><div class="sk-line w45"></div><div class="sk-line w60"></div></div>
            </div>
          </div>
        </section>
      `;

      const $ = (sel) => root.querySelector(sel);

      /* charts */
      const pad = { l: 46, r: 12, t: 10, b: 22 };
      const cpuChart = R.chart($('#pf-cpu-chart'), { pad, fixedMax: 100, yFormat: (v) => `${Math.round(v)}%` });
      const memChart = R.chart($('#pf-mem-chart'), { pad, fixedMax: 100, yFormat: (v) => `${Math.round(v)}%` });
      const gpuChart = R.chart($('#pf-gpu-chart'), { pad, fixedMax: 100, yFormat: (v) => `${Math.round(v)}%` });
      const diskChart = R.chart($('#pf-disk-chart'), { pad, yFormat: (v) => `${fmtBytesShort(v)}/s` });

      function syncWindow() {
        const win = niceWindow(R.HISTORY_MAX, state.settings.refreshMs);
        [cpuChart, memChart, gpuChart, diskChart].forEach((c) => {
          c.opts.xWindowText = win;
          c.draw();
        });
        const secs = Math.round((R.HISTORY_MAX || 90) * ((state.settings.refreshMs || 1000) / 1000));
        const label = $('#pf-window');
        if (label) label.textContent = `${secs >= 60 ? `${Math.floor(secs / 60)}m${secs % 60 ? ` ${secs % 60}s` : ''}` : `${secs}s`} history`;
      }

      /* graphics (slow on first call, cached afterwards) */
      function renderGpuInfo(live) {
        const holder = $('#pf-gpu-info');
        if (!holder) return;
        const g = live && live.gpu;
        const pairs = [];
        if (graphics && graphics.controllers && graphics.controllers.length) {
          const c = graphics.controllers[0];
          pairs.push(['Model', esc(R.cleanText(c.model) || 'Unknown')]);
          if (c.vendor) pairs.push(['Vendor', esc(R.cleanText(c.vendor))]);
          if (c.bus || c.busAddress) pairs.push(['Bus', esc([c.bus, c.busAddress].filter(Boolean).join(' · '))]);
          pairs.push(['Memory type', c.vramDynamic ? 'Dynamic (shared system memory)' : (c.vram ? `${c.vram} MB dedicated` : '—')]);
          if (c.driverVersion) pairs.push(['Driver', esc(c.driverVersion)]);
          if (graphics.controllers.length > 1) pairs.push(['Adapters', esc(graphics.controllers.map((x) => R.cleanText(x.model)).join(', '))]);
        } else if (graphicsTried) {
          pairs.push(['Adapter', 'Not reported by the system']);
        } else {
          holder.innerHTML = '<div class="loading-note">' + icon('refresh', 14) + '<span>Reading graphics adapter…</span></div>';
          return;
        }
        pairs.push(['Engine load', g ? fmtPct(g.util, 1) : 'No counters']);
        if (g) {
          pairs.push(['Shared memory', fmtBytes(g.sharedBytes, 1)]);
          pairs.push(['Dedicated memory', fmtBytes(g.dedicatedBytes, 1)]);
        }
        holder.innerHTML = rows(pairs);
        const sub = $('#pf-gpucard-sub');
        if (sub && graphics && graphics.controllers && graphics.controllers[0]) {
          sub.textContent = R.cleanText(graphics.controllers[0].model) || 'Hardware and live memory';
        }
      }

      ctx.getGraphics(false).then((data) => {
        if (!alive) return;
        graphics = data;
        graphicsTried = true;
        renderGpuInfo(state.live);
      }).catch(() => {
        if (!alive) return;
        graphicsTried = true;
        renderGpuInfo(state.live);
      });

      function renderCores(cpu) {
        const holder = $('#pf-cores');
        if (!holder) return;
        const cores = Array.isArray(cpu.cpus) ? cpu.cpus : [];
        if (!cores.length) {
          holder.innerHTML = '<div class="empty">Per-core load is unavailable.</div>';
          return;
        }
        const sub = $('#pf-cores-sub');
        if (sub) sub.textContent = `${cores.length} logical processor${cores.length > 1 ? 's' : ''}`;
        if (coreCount !== cores.length) {
          coreCount = cores.length;
          holder.innerHTML = cores.map((c, i) => `
            <div class="core-item" data-core="${i}">
              <div class="core-top">
                <span class="core-name">Core ${i + 1}<small data-core-speed="${i}"></small></span>
                <span class="core-val" data-core-val="${i}">0%</span>
              </div>
              <div class="bar c-cyan" data-core-bar="${i}"><i style="width:0%"></i></div>
            </div>`).join('');
        }
        const speeds = cpu.coreSpeeds || [];
        cores.forEach((c, i) => {
          const val = holder.querySelector(`[data-core-val="${i}"]`);
          const bar = holder.querySelector(`[data-core-bar="${i}"]`);
          const speed = holder.querySelector(`[data-core-speed="${i}"]`);
          const load = clamp(Number(c.load) || 0, 0, 100);
          if (val) val.textContent = `${load.toFixed(0)}%`;
          if (bar) {
            bar.className = `bar c-cyan ${R.level(load)}`;
            const fill = bar.querySelector('i');
            if (fill) fill.style.width = `${load.toFixed(1)}%`;
          }
          if (speed) {
            const s = Number(speeds[i]);
            speed.textContent = Number.isFinite(s) && s > 0 ? `· ${s.toFixed(2)} GHz` : '';
          }
        });
      }

      function renderMemory(mem) {
        const stack = $('#pf-mem-stack');
        if (!stack) return;
        const total = Number(mem.total) || 0;
        const used = Number(mem.used) || 0;
        const cached = Number(mem.cached) || 0;
        const free = Math.max(0, total - used - cached);
        const pctOf = (v) => (total > 0 ? clamp((v / total) * 100, 0, 100) : 0);
        const spans = stack.children;
        if (spans[0]) spans[0].style.width = `${pctOf(used).toFixed(1)}%`;
        if (spans[1]) spans[1].style.width = `${pctOf(cached).toFixed(1)}%`;
        if (spans[2]) spans[2].style.width = `${pctOf(free).toFixed(1)}%`;
        const legend = $('#pf-mem-legend');
        if (legend) {
          legend.innerHTML = `
            <span><i style="background:#38d6ff"></i>Used <b>${fmtBytes(used, 1)}</b></span>
            <span><i style="background:#9b7bff"></i>Cached <b>${fmtBytes(cached, 1)}</b></span>
            <span><i style="background:rgba(255,255,255,.22)"></i>Free <b>${fmtBytes(!Number.isFinite(Number(mem.free)) ? free : mem.free, 1)}</b></span>
            <span><i style="background:transparent;border:1px solid rgba(255,255,255,.25)"></i>Available <b>${fmtBytes(mem.available, 1)}</b></span>`;
        }
        const totalEl = $('#pf-mem-total');
        if (totalEl) totalEl.textContent = `${fmtBytes(total, 1)} total · ${fmtBytes(mem.available, 1)} available`;
        const swapText = $('#pf-swap-text');
        const swapBar = $('#pf-swap-bar');
        const st = Number(mem.swapTotal) || 0;
        const su = Number(mem.swapUsed) || 0;
        if (swapText) swapText.innerHTML = st > 0 ? `<b>${fmtBytes(su, 1)}</b> of ${fmtBytes(st, 1)}` : 'Not in use';
        if (swapBar) swapBar.style.width = `${st > 0 ? clamp((su / st) * 100, 0, 100).toFixed(1) : 0}%`;
      }

      function live(data, history) {
        if (!alive || !data) return;
        const h = history || {};
        const cpu = data.cpu || {};
        const mem = data.mem || {};
        const fr = data.fsRates || {};

        syncWindow();

        /* CPU */
        const load = clamp(Number(cpu.load) || 0, 0, 100);
        $('#pf-cpu-val').textContent = fmtPct(load, 1);
        const threads = Array.isArray(cpu.cpus) ? cpu.cpus.length : 0;
        const threadsEl = $('#pf-cpu-threads');
        if (threadsEl) threadsEl.textContent = threads ? `${threads} threads` : '—';
        $('#pf-cpu-meta').innerHTML = [
          cpu.speed ? `<span><b>${Number(cpu.speed).toFixed(2)}</b> GHz</span>` : '',
          cpu.temp !== null && cpu.temp !== undefined ? `<span><b>${Math.round(cpu.temp)}</b> °C</span>` : '',
          `<span><b>${(Number(cpu.user) || 0).toFixed(1)}%</b> user</span>`,
          `<span><b>${(Number(cpu.system) || 0).toFixed(1)}%</b> system</span>`
        ].filter(Boolean).join('');
        cpuChart.setSeries([{ color: '#38d6ff', values: h.cpu || [] }]);
        renderCores(cpu);

        /* Memory */
        const memPct = totalPct(mem);
        $('#pf-mem-val').textContent = fmtPct(memPct, 1);
        const chip = $('#pf-mem-chip');
        if (chip) {
          chip.textContent = `${fmtBytes(mem.used, 1)} / ${fmtBytes(mem.total, 1)}`;
        }
        $('#pf-mem-meta').innerHTML = [
          `<span><b>${fmtBytes(mem.available, 1)}</b> available</span>`,
          `<span><b>${fmtBytes(mem.cached, 1)}</b> cached</span>`,
          mem.swapTotal > 0 ? `<span><b>${fmtBytes(mem.swapUsed, 1)}</b> swap used</span>` : ''
        ].filter(Boolean).join('');
        memChart.setSeries([{ color: '#9b7bff', values: h.mem || [] }]);
        renderMemory(mem);

        /* GPU */
        const g = data.gpu;
        if (g) {
          $('#pf-gpu-val').textContent = fmtPct(g.util, 1);
          $('#pf-gpu-meta').innerHTML = [
            `<span><b>${fmtBytes(g.sharedBytes, 1)}</b> shared memory</span>`,
            `<span><b>${fmtBytes(g.dedicatedBytes, 1)}</b> dedicated</span>`
          ].join('');
        } else {
          $('#pf-gpu-val').textContent = '—';
          $('#pf-gpu-meta').textContent = 'GPU performance counters are not reporting yet';
        }
        gpuChart.setSeries([{ color: '#3ee6a8', values: h.gpu || [] }]);

        /* Disk */
        const read = Number.isFinite(Number(fr.readBytesSec)) ? Math.max(0, Number(fr.readBytesSec)) : null;
        const write = Number.isFinite(Number(fr.writeBytesSec)) ? Math.max(0, Number(fr.writeBytesSec)) : null;
        const busy = data.disk && Number.isFinite(Number(data.disk.busyPercent)) ? Number(data.disk.busyPercent) : null;
        $('#pf-disk-val').textContent = read === null ? '—' : fmtRate(read);
        $('#pf-disk-meta').innerHTML = [
          `<span><b>${write === null ? '—' : fmtRate(write)}</b> write</span>`,
          busy !== null ? `<span><b>${Math.round(busy)}%</b> busy time</span>` : '',
          data.disk && Number.isFinite(Number(data.disk.tIO_sec)) ? `<span><b>${Math.round(data.disk.tIO_sec)}</b> IOPS</span>` : ''
        ].filter(Boolean).join('');
        diskChart.setSeries([
          { color: '#ffc14d', values: h.diskRead || [], fillOpacity: 0.16 },
          { color: '#ff6fd8', values: h.diskWrite || [], fillOpacity: 0.14 }
        ]);

        renderGpuInfo(data);
      }

      function totalPct(mem) {
        if (Number.isFinite(Number(mem.percent))) return Number(mem.percent);
        return mem.total > 0 ? (Number(mem.used) / Number(mem.total)) * 100 : 0;
      }

      return {
        live,
        show() {
          syncWindow();
        },
        hide() {},
        destroy() {
          alive = false;
          R.destroyCharts(root);
          root.innerHTML = '';
        }
      };
    }
  };
})();
