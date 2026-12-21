'use strict';

(function () {
  const R = window.Rigo;
  const { esc, icon, fmtBytes, fmtRate, fmtRateShort, fmtBytesShort, fmtPct, fmtUptime, hexA, clamp } = R;

  const KPIS = [
    { id: 'cpu', label: 'Processor', icon: 'cpu', color: '#38d6ff', goto: 'performance' },
    { id: 'mem', label: 'Memory', icon: 'memory', color: '#9b7bff', goto: 'performance' },
    { id: 'gpu', label: 'Graphics', icon: 'gpu', color: '#3ee6a8', goto: 'performance' },
    { id: 'net', label: 'Network', icon: 'net', color: '#5b8cff', goto: 'network' },
    { id: 'disk', label: 'Disk activity', icon: 'disk', color: '#ffc14d', goto: 'storage' },
    { id: 'bat', label: 'Battery', icon: 'battery', color: '#ff6fd8', goto: 'system' }
  ];

  const HUD_METRICS = [
    { id: 'cpu', label: 'CPU', color: '#38d6ff', max: 100 },
    { id: 'mem', label: 'MEM', color: '#9b7bff', max: 100 },
    { id: 'gpu', label: 'GPU', color: '#3ee6a8', max: 100 },
    { id: 'disk', label: 'DISK', color: '#ffc14d', max: null },
    { id: 'net', label: 'NET', color: '#5b8cff', max: null },
    { id: 'bat', label: 'BAT', color: '#ff6fd8', max: 100 }
  ];

  function batteryHealth(b) {
    if (!b || !(b.designedCapacity > 0) || !(b.maxCapacity > 0)) return null;
    return clamp((b.maxCapacity / b.designedCapacity) * 100, 0, 150);
  }

  R.pages.overview = {
    title: 'Overview',

    mount(root, ctx) {
      const { api } = ctx;
      let alive = true;
      let visible = false;
      let procTimer = null;
      let procLoading = false;
      let procs = [];
      let clockTimer = null;
      let overview = null;
      let graphics = null;
      let displays = [];
      let heroKey = '';
      const hudCharts = {};

      root.innerHTML = `
        <section class="card hero">
          <div class="hero-main">
            <div class="eyebrow">Command center</div>
            <div class="hero-title" id="ov-greeting">Welcome back</div>
            <div class="hero-meta" id="ov-meta">
              <span>Reading system details…</span>
            </div>
          </div>
          <div class="hero-side">
            <div class="hero-clock" id="ov-clock">--:--:--</div>
            <div class="hero-date" id="ov-date"></div>
            <div class="hero-actions">
              <button class="btn btn-primary btn-sm" id="ov-hud" type="button">${icon('wave', 15)}<span>Open Pulse Bar</span></button>
              <button class="btn btn-ghost btn-sm" id="ov-export" type="button">${icon('export', 14)}<span>Export report</span></button>
            </div>
          </div>
        </section>

        <section class="grid kpis" id="ov-kpis">
          ${KPIS.map((k) => `
            <article class="card kpi" data-goto="${k.goto}" tabindex="0" role="button" aria-label="Open ${esc(k.label)} details">
              <div class="kpi-top">
                <span class="kpi-label">${esc(k.label)}</span>
                <span class="kpi-ico" style="color:${k.color};background:${hexA(k.color, 0.12)}">${icon(k.icon, 17)}</span>
              </div>
              <div class="kpi-val" data-k="val">—</div>
              <div class="kpi-sub" data-k="sub">&nbsp;</div>
              <canvas class="kpi-spark" data-k="spark" data-id="${k.id}" data-color="${k.color}"></canvas>
            </article>`).join('')}
        </section>

        <section class="grid cols-hero">
          <div class="card hud-promo">
            <div class="card-head">
              <div>
                <div class="card-title">${icon('wave', 16)}<span>Pulse Bar</span></div>
                <div class="card-sub">A slim, always-on-top strip with live CPU, memory, GPU, disk, network and battery.</div>
              </div>
            </div>
            <div class="hud-mock" id="ov-hud-mock" title="Open the Pulse Bar">
              <div class="hm-brand"><span class="hm-logo">${icon('wave', 15)}</span></div>
              ${HUD_METRICS.map((m) => `
                <div class="hm" data-hm="${m.id}">
                  <div class="hm-k"><span class="hm-label">${m.label}</span><span class="hm-val" data-hm-val="${m.id}">—</span></div>
                  <canvas class="hm-spark" data-hm-spark="${m.id}" data-color="${m.color}" data-max="${m.max === null ? '' : m.max}"></canvas>
                </div>`).join('')}
            </div>
            <div class="hud-promo-foot">
              <div class="hud-promo-hint">${icon('pin', 13)}<span>Stays above your apps · drag it anywhere</span></div>
              <button class="btn btn-primary btn-sm" id="ov-hud-2" type="button">${icon('wave', 14)}<span>Launch Pulse Bar</span></button>
            </div>
          </div>

          <div class="card">
            <div class="card-head">
              <div>
                <div class="card-title">${icon('performance', 16)}<span>Top processes</span></div>
                <div class="card-sub">Busiest processes right now</div>
              </div>
              <button class="btn btn-ghost btn-xs" id="ov-all-procs" type="button">All processes ${icon('chevron', 12)}</button>
            </div>
            <div class="rank-list" id="ov-procs"><div class="skeleton"><div class="sk-line w90"></div><div class="sk-line w75"></div><div class="sk-line w60"></div></div></div>
          </div>
        </section>

        <section class="grid cols-2">
          <div class="card">
            <div class="card-head">
              <div>
                <div class="card-title">${icon('system', 16)}<span>System snapshot</span></div>
                <div class="card-sub">What this machine is made of</div>
              </div>
              <button class="btn btn-ghost btn-xs" id="ov-more-system" type="button">Details ${icon('chevron', 12)}</button>
            </div>
            <div class="info-list" id="ov-snapshot">
              <div class="skeleton"><div class="sk-line w60"></div><div class="sk-line w75"></div><div class="sk-line w45"></div><div class="sk-line w90"></div><div class="sk-line w60"></div></div>
            </div>
          </div>

          <div class="card">
            <div class="card-head">
              <div>
                <div class="card-title">${icon('storage', 16)}<span>Storage volumes</span></div>
                <div class="card-sub">Capacity and live usage</div>
              </div>
              <button class="btn btn-ghost btn-xs" id="ov-more-storage" type="button">Manage ${icon('chevron', 12)}</button>
            </div>
            <div id="ov-volumes"><div class="skeleton"><div class="sk-line w45"></div><div class="sk-line w90"></div><div class="sk-line w30"></div></div></div>
          </div>
        </section>
      `;

      const $ = (sel) => root.querySelector(sel);
      const kpiEl = {};
      KPIS.forEach((k) => {
        const card = root.querySelector(`.kpi [data-id="${k.id}"]`);
        const holder = card ? card.closest('.kpi') : null;
        kpiEl[k.id] = { val: holder && holder.querySelector('[data-k="val"]'), sub: holder && holder.querySelector('[data-k="sub"]'), spark: card };
      });
      const hmVal = {};
      const hmSpark = {};
      HUD_METRICS.forEach((m) => {
        hmVal[m.id] = root.querySelector(`[data-hm-val="${m.id}"]`);
        hmSpark[m.id] = root.querySelector(`[data-hm-spark="${m.id}"]`);
      });

      /* ---------------- navigation & actions ---------------- */

      root.addEventListener('click', (event) => {
        const target = event.target.closest('[data-goto]');
        if (target) ctx.navigate(target.dataset.goto);
      });
      root.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        const target = event.target.closest('[data-goto]');
        if (!target) return;
        event.preventDefault();
        ctx.navigate(target.dataset.goto);
      });

      const openHud = () => ctx.openHud();
      $('#ov-hud').addEventListener('click', openHud);
      $('#ov-hud-2').addEventListener('click', openHud);
      $('#ov-hud-mock').addEventListener('click', openHud);
      $('#ov-export').addEventListener('click', () => ctx.exportReport());
      $('#ov-all-procs').addEventListener('click', () => ctx.navigate('processes'));
      $('#ov-more-system').addEventListener('click', () => ctx.navigate('system'));
      $('#ov-more-storage').addEventListener('click', () => ctx.navigate('storage'));

      /* ---------------- clock ---------------- */

      function tickClock() {
        const now = new Date();
        const clock = $('#ov-clock');
        const date = $('#ov-date');
        if (clock) clock.textContent = now.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        if (date) date.textContent = now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
      }
      tickClock();
      clockTimer = setInterval(() => {
        if (visible && !document.hidden) tickClock();
      }, 1000);

      /* ---------------- static data ---------------- */

      function renderMeta() {
        const meta = $('#ov-meta');
        const title = $('#ov-greeting');
        if (!meta) return;
        const live = ctx.state.live;
        const host = (overview && overview.os && overview.os.hostname) || (live && live.hostname) || '';
        const hour = new Date().getHours();
        const part = hour < 5 ? 'Still up' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
        const key = `${part}|${host}`;
        if (key !== heroKey && title) {
          heroKey = key;
          title.innerHTML = host ? `${part}, <span>${esc(host)}</span>` : esc(part);
        }
        if (!overview) {
          if (!live) return;
          const m = live.machine || {};
          const fast = [
            live.hostname ? `<b>${esc(live.hostname)}</b>` : '',
            esc(R.cleanText(m.osVersion) || 'Windows'),
            esc(R.cleanText(m.cpuModel) || 'Processor'),
            `Up <b>${esc(fmtUptime(live.uptime))}</b>`
          ].filter(Boolean);
          meta.innerHTML = fast.map((b) => `<span>${b}</span>`).join('<span class="sep"></span>');
          return;
        }
        const bits = [];
        bits.push(`<b>${esc(R.deviceName(overview))}</b>`);
        bits.push(esc(R.osName(overview.os) || 'Windows'));
        bits.push(esc(R.cpuName(overview.cpu) || 'Processor'));
        if (live) bits.push(`Up <b>${esc(fmtUptime(live.uptime))}</b>`);
        meta.innerHTML = bits.filter(Boolean).map((b) => `<span>${b}</span>`).join('<span class="sep"></span>');
      }

      function renderSnapshot() {
        const holder = $('#ov-snapshot');
        if (!holder) return;
        const live = ctx.state.live;
        if (!live && !overview) return;
        const fast = (live && live.machine) || {};
        const cpu = overview ? (overview.cpu || {}) : {};
        const modules = overview && Array.isArray(overview.memLayout) ? overview.memLayout.length : 0;
        const ramTotal = live && live.mem && live.mem.total ? live.mem.total : 0;
        const totalRam = ramTotal || (modules ? overview.memLayout.reduce((sum, m) => sum + (Number(m.size) || 0), 0) : 0);
        const ramText = ramTotal
          ? `${fmtBytes(ramTotal, 0)}${modules ? ` · ${modules} module${modules > 1 ? 's' : ''}` : ''}`
          : modules ? `${fmtBytes(totalRam, 0)} · ${modules} module${modules > 1 ? 's' : ''}` : '—';
        const gpuText = graphics && graphics.controllers && graphics.controllers.length
          ? graphics.controllers.map((c) => R.cleanText(c.model) || R.cleanText(c.vendor) || 'GPU').join(' · ')
          : graphics ? 'Not detected' : 'Reading…';
        const vols = live && live.fs && live.fs.length
          ? live.fs.map((f) => `${f.mount} · ${fmtBytes(f.size, 0)}`).join('  |  ')
          : '—';
        const dispText = displays.length
          ? `${displays.length} display${displays.length > 1 ? 's' : ''} · ${displays.map((d) => `${d.size.width}×${d.size.height}`).join(', ')}`
          : '—';
        const deviceText = overview
          ? esc(R.deviceName(overview))
          : esc((live && live.hostname) || 'This PC');
        const cpuText = overview
          ? `${esc(R.cpuName(cpu))}${cpu.physicalCores ? ` <span class="muted">· ${cpu.physicalCores}C / ${cpu.cores}T</span>` : ''}`
          : (fast.cpuModel ? `${esc(R.cleanText(fast.cpuModel))}${fast.cores ? ` <span class="muted">· ${fast.cores} threads</span>` : ''}` : 'Reading…');
        const osText = overview
          ? esc(R.osName(overview.os) || '—')
          : esc(R.cleanText(fast.osVersion) || '—');
        const boardText = overview
          ? esc(R.cleanText(overview.baseboard && overview.baseboard.model) || '—')
          : '—';
        const rows = [
          ['Device', deviceText],
          ['Processor', cpuText],
          ['Memory', esc(ramText)],
          ['Graphics', esc(gpuText)],
          ['Storage', esc(vols)],
          ['Displays', esc(dispText)],
          ['Operating system', osText],
          ['Board', boardText]
        ];
        holder.innerHTML = rows.map(([k, v]) => `<div class="info-row"><span class="info-k">${esc(k)}</span><span class="info-v">${v}</span></div>`).join('');
      }

      ctx.getOverview().then((data) => {
        if (!alive) return;
        overview = data;
        renderMeta();
        renderSnapshot();
      }).catch(() => {
        if (!alive) return;
        const meta = $('#ov-meta');
        if (meta) meta.innerHTML = '<span>System details are unavailable right now.</span>';
      });

      ctx.getGraphics(false).then((data) => {
        if (!alive) return;
        graphics = data;
        renderSnapshot();
      }).catch(() => {});

      api.sys.displays().then((list) => {
        if (!alive) return;
        displays = Array.isArray(list) ? list : [];
        renderSnapshot();
      }).catch(() => {});

      /* ---------------- top processes ---------------- */

      function renderProcs() {
        const holder = $('#ov-procs');
        if (!holder) return;
        if (!procs.length) {
          holder.innerHTML = '<div class="empty">No process data available.</div>';
          return;
        }
        const top = procs.slice().sort((a, b) => (b.cpu - a.cpu) || (b.memRssMb - a.memRssMb)).slice(0, 6);
        const maxCpu = Math.max(10, ...top.map((p) => p.cpu));
        holder.innerHTML = top.map((p, i) => `
          <div class="rank-row">
            <span class="rank-n">${String(i + 1).padStart(2, '0')}</span>
            <span class="rank-name" title="${esc(p.name)}">${esc(p.name)}<small>PID ${p.pid}</small></span>
            <div class="bar sm c-cyan" title="Relative CPU share"><i style="width:${clamp((p.cpu / maxCpu) * 100, 2, 100).toFixed(1)}%"></i></div>
            <span class="rank-cpu">${p.cpu.toFixed(1)}%</span>
            <span class="rank-mem">${p.memRssMb >= 1024 ? `${(p.memRssMb / 1024).toFixed(2)} GB` : `${Math.round(p.memRssMb)} MB`}</span>
          </div>`).join('');
      }

      async function loadProcs() {
        if (procLoading || !alive) return;
        procLoading = true;
        try {
          const data = await api.sys.processes(false);
          if (!alive) return;
          procs = (data && data.list) || [];
          renderProcs();
        } catch (_) {
          if (alive && !procs.length) {
            const holder = $('#ov-procs');
            if (holder) holder.innerHTML = '<div class="empty">Process list is unavailable.</div>';
          }
        } finally {
          procLoading = false;
        }
      }

      /* ---------------- live updates ---------------- */

      function setKpi(id, value, sub) {
        const el = kpiEl[id];
        if (!el || !el.val) return;
        el.val.textContent = value;
        if (el.sub && sub !== undefined) el.sub.innerHTML = sub;
      }

      function setHm(id, value) {
        const el = hmVal[id];
        if (el) el.textContent = value;
      }

      function renderVolumes(live) {
        const holder = $('#ov-volumes');
        if (!holder) return;
        const vols = (live && live.fs) || [];
        if (!vols.length) {
          holder.innerHTML = '<div class="empty">No mounted volumes reported.</div>';
          return;
        }
        holder.innerHTML = vols.map((v) => {
          const used = Number(v.used) || 0;
          const size = Number(v.size) || 0;
          const p = size > 0 ? clamp((used / size) * 100, 0, 100) : 0;
          const free = Number.isFinite(Number(v.available)) ? Number(v.available) : Math.max(0, size - used);
          return `
            <div class="vol-mini">
              <div class="vol-mini-top">
                <span class="vol-mini-name">${esc(v.mount)}<small>${esc(v.type || 'volume')}</small></span>
                <span class="vol-mini-meta">${fmtBytes(used, 0)} of ${fmtBytes(size, 0)} · ${p.toFixed(0)}%</span>
              </div>
              <div class="bar ${R.level(p)}"><i style="width:${p.toFixed(1)}%"></i></div>
            </div>`;
        }).join('');
      }

      function updateHudMock(live, h) {
        const isNum = (v) => v !== null && v !== undefined && Number.isFinite(Number(v));
        setHm('cpu', live && isNum(live.cpu.load) ? fmtPct(live.cpu.load, 0) : '—');
        setHm('mem', live && isNum(live.mem.percent) ? fmtPct(live.mem.percent, 0) : '—');
        setHm('gpu', live && live.gpu && isNum(live.gpu.util) ? fmtPct(live.gpu.util, 0) : '—');
        const readKnown = live && live.fsRates && isNum(live.fsRates.readBytesSec);
        const writeKnown = live && live.fsRates && isNum(live.fsRates.writeBytesSec);
        const read = readKnown ? live.fsRates.readBytesSec : 0;
        const write = writeKnown ? live.fsRates.writeBytesSec : 0;
        setHm('disk', !readKnown && !writeKnown ? '—' : fmtRateShort(read + write));
        const net = live && live.netPrimary;
        const rx = net && isNum(net.rx_sec) ? net.rx_sec : 0;
        const tx = net && isNum(net.tx_sec) ? net.tx_sec : 0;
        setHm('net', `↓${fmtBytesShort(rx)} ↑${fmtBytesShort(tx)}`);
        const bat = live && live.battery;
        const batPending = Boolean(live && live.pending && live.pending.battery);
        setHm('bat', bat && isNum(bat.percent) ? `${Math.round(bat.percent)}%` : (batPending ? '—' : 'AC'));
        const hmNet = root.querySelector('.hm[data-hm="net"]');
        if (hmNet) hmNet.title = net ? `Download ${fmtRate(rx)} · Upload ${fmtRate(tx)}` : 'Network rates unavailable';
        const hmDisk = root.querySelector('.hm[data-hm="disk"]');
        if (hmDisk) hmDisk.title = `Read ${fmtRate(read)} · Write ${fmtRate(write)}`;

        const series = {
          cpu: [h.cpu, '#38d6ff', 100],
          mem: [h.mem, '#9b7bff', 100],
          gpu: [h.gpu, '#3ee6a8', 100],
          disk: [h.disk, '#ffc14d', null],
          net: [h.netRx, '#5b8cff', null],
          bat: [h.battery, '#ff6fd8', 100]
        };
        Object.keys(series).forEach((id) => {
          const cv = hmSpark[id];
          if (!cv) return;
          const [values, color, max] = series[id];
          R.spark(cv, values, color, { max: max === null ? null : max, width: 1.6, fillOpacity: 0.3 });
        });
      }

      function live(data, history) {
        if (!alive || !data) return;
        const cpu = data.cpu || {};
        const mem = data.mem || {};
        const h = history || {};

        const threads = Array.isArray(cpu.cpus) ? cpu.cpus.length : 0;
        const cpuSub = [
          cpu.speed ? `${Number(cpu.speed).toFixed(2)} GHz` : null,
          cpu.temp !== null && cpu.temp !== undefined ? `${Math.round(cpu.temp)}°C` : null,
          threads ? `${threads} threads` : null
        ].filter(Boolean).join(' · ');
        setKpi('cpu', Number.isFinite(Number(cpu.load)) ? fmtPct(cpu.load, 0) : '—', esc(cpuSub || 'Live processor load'));
        R.spark(kpiEl.cpu.spark, h.cpu || [], '#38d6ff', { max: 100 });

        setKpi('mem', mem.total ? fmtPct(mem.percent, 0) : '—', mem.total ? `${fmtBytes(mem.used, 1)} of ${fmtBytes(mem.total, 1)}` : 'Memory unavailable');
        R.spark(kpiEl.mem.spark, h.mem || [], '#9b7bff', { max: 100 });

        if (data.gpu) {
          const ded = Number(data.gpu.dedicatedBytes) || 0;
          setKpi('gpu', fmtPct(data.gpu.util, 0), `${fmtBytes(data.gpu.sharedBytes, 0)} shared${ded > 0 ? ` · ${fmtBytes(ded, 0)} dedicated` : ''}`);
        } else {
          setKpi('gpu', '—', data.pending && data.pending.gpu ? 'Starting GPU counters…' : 'GPU performance counters unavailable');
        }
        R.spark(kpiEl.gpu.spark, h.gpu || [], '#3ee6a8', { max: 100 });

        const net = data.netPrimary;
        const rx = net && Number.isFinite(Number(net.rx_sec)) ? Math.max(0, Number(net.rx_sec)) : null;
        const tx = net && Number.isFinite(Number(net.tx_sec)) ? Math.max(0, Number(net.tx_sec)) : null;
        setKpi('net', net ? fmtRate(rx) : '—', net ? `↑ ${fmtRate(tx)}${net.iface ? ` · ${esc(net.iface)}` : ''}` : (data.pending && data.pending.net ? 'Measuring network…' : 'No active network adapter'));
        R.spark(kpiEl.net.spark, h.netRx || [], '#5b8cff', {});

        const fr = data.fsRates || {};
        const read = Number.isFinite(Number(fr.readBytesSec)) ? Number(fr.readBytesSec) : null;
        const write = Number.isFinite(Number(fr.writeBytesSec)) ? Number(fr.writeBytesSec) : null;
        const busy = data.disk && Number.isFinite(Number(data.disk.busyPercent)) ? Number(data.disk.busyPercent) : null;
        setKpi('disk', read === null ? '—' : fmtRate(read), write === null ? (data.pending && data.pending.disk ? 'Starting disk counters…' : 'Reading activity') : `Write ${fmtRate(write)}${busy !== null ? ` · ${Math.round(busy)}% busy` : ''}`);
        R.spark(kpiEl.disk.spark, h.disk || [], '#ffc14d', {});

        const bat = data.battery;
        if (bat) {
          const health = batteryHealth(bat);
          const state = bat.isCharging ? 'Charging' : (bat.acConnected ? 'Plugged in' : 'On battery');
          setKpi('bat', fmtPct(bat.percent, 0), `${state}${health !== null ? ` · health ${Math.round(health)}%` : ''}`);
          R.spark(kpiEl.bat.spark, h.battery || [], '#ff6fd8', { max: 100 });
        } else if (data.pending && data.pending.battery) {
          setKpi('bat', '—', 'Checking battery…');
          R.spark(kpiEl.bat.spark, [], '#ff6fd8', { max: 100 });
        } else {
          setKpi('bat', 'AC', 'No battery detected');
          R.spark(kpiEl.bat.spark, [], '#ff6fd8', { max: 100 });
        }

        renderMeta();
        renderSnapshot();
        renderVolumes(data);
        updateHudMock(data, h);
      }

      /* ---------------- lifecycle ---------------- */

      return {
        live,
        show() {
          visible = true;
          tickClock();
          if (!document.hidden) loadProcs();
          if (!procTimer) procTimer = setInterval(() => { if (visible && !document.hidden) loadProcs(); }, 5000);
        },
        hide() {
          visible = false;
          if (procTimer) { clearInterval(procTimer); procTimer = null; }
        },
        destroy() {
          alive = false;
          visible = false;
          if (clockTimer) clearInterval(clockTimer);
          if (procTimer) clearInterval(procTimer);
          R.destroyCharts(root);
          root.innerHTML = '';
        }
      };
    }
  };
})();
