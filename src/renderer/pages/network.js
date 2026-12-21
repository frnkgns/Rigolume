'use strict';

(function () {
  const R = window.Rigo;
  const { esc, icon, fmtBytes, fmtBytesShort, fmtRate, clamp } = R;

  function niceWindow(historyMax, refreshMs) {
    const secs = Math.round((historyMax || 90) * ((refreshMs || 1000) / 1000));
    if (secs < 60) return `-${secs}s`;
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `-${m}m${s ? ` ${s}s` : ''}`;
  }

  function isRealInterface(i) {
    return !/loopback/i.test(i.iface || '') && !/loopback/i.test(i.ifaceName || '');
  }

  function skeletonBlock(lines) {
    return `<div class="skeleton" style="padding:16px 20px">${lines.map((w) => `<div class="sk-line w${w}"></div>`).join('')}</div>`;
  }

  function emptyState(title, text, ico) {
    return `<div class="empty">${icon(ico || 'network', 22)}<b>${esc(title)}</b>${esc(text || '')}</div>`;
  }

  R.pages.network = {
    title: 'Network',

    mount(root, ctx) {
      const { api, state } = ctx;
      let alive = true;
      let visible = false;
      let net = null;
      let loading = false;
      let timer = null;
      let peakRx = 0;
      let peakTx = 0;
      let activeLat = null;
      const connFilter = { query: '', proto: 'all' };
      let unsubSpeed = null;
      let speed = {
        running: false,
        canceling: false,
        phase: null,
        progress: 0,
        overall: 0,
        down: null,
        up: null,
        lat: null,
        jitter: null,
        status: 'Ready when you are — the test takes about 15 seconds.',
        sub: 'Cloudflare public test endpoints · uses real internet data',
        result: null,
        error: null
      };

      root.innerHTML = `
        <div class="page-head">
          <div>
            <div class="eyebrow">Connectivity</div>
            <h1 class="page-title">Network</h1>
            <p class="page-desc">Live throughput, adapters, the wireless link and every open connection on this machine.</p>
          </div>
          <div class="page-head-side">
            <span class="chip chip-cyan" id="nw-default">Detecting adapter…</span>
          </div>
        </div>

        <section class="grid cols-3">
          <div class="card net-stat" style="--c:#38d6ff">
            <div class="net-dir">
              <span class="net-arrow">${icon('down', 19)}</span>
              <div>
                <div class="net-label">Download</div>
                <div class="net-big" id="nw-rx">—</div>
              </div>
            </div>
            <div class="net-meta">
              <div><div class="nm-k">Session peak</div><div class="nm-v" id="nw-rx-peak">—</div></div>
              <div><div class="nm-k">Received total</div><div class="nm-v" id="nw-rx-total">—</div></div>
            </div>
          </div>

          <div class="card net-stat" style="--c:#9b7bff">
            <div class="net-dir">
              <span class="net-arrow">${icon('up', 19)}</span>
              <div>
                <div class="net-label">Upload</div>
                <div class="net-big" id="nw-tx">—</div>
              </div>
            </div>
            <div class="net-meta">
              <div><div class="nm-k">Session peak</div><div class="nm-v" id="nw-tx-peak">—</div></div>
              <div><div class="nm-k">Sent total</div><div class="nm-v" id="nw-tx-total">—</div></div>
            </div>
          </div>

          <div class="card" style="--c:#3ee6a8">
            <div class="card-title">${icon('clock', 16)}<span>Latency</span></div>
            <div class="lat-row" style="margin-top:12px">
              <button class="btn btn-ghost btn-sm" type="button" data-lat="1.1.1.1">Cloudflare 1.1.1.1</button>
              <button class="btn btn-ghost btn-sm" type="button" data-lat="8.8.8.8">Google 8.8.8.8</button>
            </div>
            <div class="lat-result">
              <div class="lat-val" id="nw-lat-val" style="color:var(--faint)">—</div>
              <div class="lat-sub" id="nw-lat-sub"><b>Not tested yet</b>Round-trip time to a public resolver.</div>
            </div>
          </div>
        </section>

        <section class="card speed-card" id="nw-speed-card" style="margin-top:16px">
          <div class="card-head">
            <div>
              <div class="card-title">${icon('bolt', 16)}<span>Internet speed test</span></div>
              <div class="card-sub">Measure real download, upload, latency and jitter through Cloudflare — independent of this PC's adapters</div>
            </div>
            <div class="speed-head-right">
              <span class="chip chip-cyan" id="nw-speed-chip">Ready</span>
              <button class="btn btn-primary btn-sm" id="nw-speed-btn" type="button"><span class="speed-btn-ico">${icon('bolt', 14)}</span><span id="nw-speed-btn-label">Start speed test</span></button>
            </div>
          </div>
          <div class="speed-grid">
            <div class="speed-metric" data-speed-metric="down" style="--c:#38d6ff">
              <div class="speed-metric-top">${icon('down', 13)}<span>Download</span></div>
              <div class="speed-val"><span id="nw-speed-down">—</span><small>Mbps</small></div>
            </div>
            <div class="speed-metric" data-speed-metric="up" style="--c:#9b7bff">
              <div class="speed-metric-top">${icon('up', 13)}<span>Upload</span></div>
              <div class="speed-val"><span id="nw-speed-up">—</span><small>Mbps</small></div>
            </div>
            <div class="speed-metric" data-speed-metric="latency" style="--c:#3ee6a8">
              <div class="speed-metric-top">${icon('clock', 13)}<span>Latency</span></div>
              <div class="speed-val"><span id="nw-speed-lat">—</span><small>ms</small></div>
            </div>
            <div class="speed-metric" data-speed-metric="jitter" style="--c:#ffc14d">
              <div class="speed-metric-top">${icon('wave', 13)}<span>Jitter</span></div>
              <div class="speed-val"><span id="nw-speed-jitter">—</span><small>ms</small></div>
            </div>
          </div>
          <div class="speed-progress">
            <div class="speed-progress-top"><span id="nw-speed-status">Ready when you are — the test takes about 15 seconds.</span><b id="nw-speed-pct">0%</b></div>
            <div class="bar lg c-cyan" id="nw-speed-bar" role="progressbar" aria-label="Speed test progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><i style="width:0%"></i></div>
            <div class="speed-progress-sub" id="nw-speed-sub">Cloudflare public test endpoints · uses real internet data</div>
          </div>
        </section>

        <section class="card chart-card" style="margin-top:16px">
          <div class="card-head">
            <div>
              <div class="card-title">${icon('performance', 16)}<span>Throughput</span></div>
              <div class="card-sub">Download and upload rate on the primary adapter</div>
            </div>
            <div class="legend">
              <span style="color:#38d6ff"><i></i>Download</span>
              <span style="color:#9b7bff"><i></i>Upload</span>
            </div>
          </div>
          <canvas class="chart tall" id="nw-chart"></canvas>
        </section>

        <section class="grid cols-2" style="margin-top:16px">
          <div class="card flush">
            <div class="card-head">
              <div>
                <div class="card-title">${icon('net', 16)}<span>Network adapters</span></div>
                <div class="card-sub">Addresses, gateways and link speed</div>
              </div>
              <span class="chip" id="nw-adapters-count">—</span>
            </div>
            <div class="table-wrap" id="nw-adapters">${skeletonBlock([75, 90, 60])}</div>
          </div>

          <div class="card">
            <div class="card-head">
              <div>
                <div class="card-title">${icon('wifi', 16)}<span>Wi-Fi link</span></div>
                <div class="card-sub">Current wireless connection</div>
              </div>
              <span class="chip chip-cyan" id="nw-wifi-chip">—</span>
            </div>
            <div id="nw-wifi">${skeletonBlock([50, 90, 70])}</div>
          </div>
        </section>

        <section class="card flush" style="margin-top:16px">
          <div class="card-head">
            <div>
              <div class="card-title">${icon('processes', 16)}<span>Active connections</span></div>
              <div class="card-sub">TCP and UDP sockets owned by local processes</div>
            </div>
            <span class="chip chip-blue" id="nw-conn-count">—</span>
          </div>
          <div class="toolbar">
            <label class="input-wrap">
              ${icon('search', 14)}
              <input class="input" id="nw-search" type="search" placeholder="Filter by process, address or port…" autocomplete="off" spellcheck="false">
            </label>
            <select class="input" id="nw-proto" aria-label="Protocol filter">
              <option value="all">All protocols</option>
              <option value="tcp">TCP</option>
              <option value="udp">UDP</option>
            </select>
            <div class="spacer"></div>
            <span class="hint" id="nw-conn-hint">Loading…</span>
          </div>
          <div class="table-wrap scroll-y">
            <table class="tbl">
              <thead><tr><th>Process</th><th>Protocol</th><th>Local address</th><th>Remote address</th><th>State</th></tr></thead>
              <tbody id="nw-conn-body"><tr><td colspan="5"><div class="empty">Reading open connections…</div></td></tr></tbody>
            </table>
          </div>
        </section>
      `;

      const $ = (sel) => root.querySelector(sel);

      const chart = R.chart($('#nw-chart'), {
        pad: { l: 46, r: 12, t: 10, b: 22 },
        yFormat: (v) => `${fmtBytesShort(v)}/s`
      });

      /* ---------------- latency ---------------- */

      async function testLatency(host, btn) {
        const label = host === '8.8.8.8' ? 'Google' : 'Cloudflare';
        activeLat = host;
        root.querySelectorAll('[data-lat]').forEach((b) => b.classList.toggle('is-busy', b === btn));
        const val = $('#nw-lat-val');
        const sub = $('#nw-lat-sub');
        if (val) { val.textContent = '…'; val.style.color = 'var(--muted)'; }
        if (sub) sub.innerHTML = `<b>${label} · ${esc(host)}</b>Measuring round-trip time…`;
        try {
          const res = await api.sys.latency(host);
          if (!alive || activeLat !== host) return;
          const ms = res && res.ms !== undefined ? res.ms : null;
          if (ms !== null && Number.isFinite(Number(ms))) {
            const n = Math.round(Number(ms));
            const color = n < 40 ? '#8ff2d0' : n < 90 ? '#ffd68c' : '#ff9eb0';
            const quality = n < 40 ? 'Excellent' : n < 90 ? 'Good' : n < 160 ? 'High' : 'Poor';
            val.innerHTML = `${n}<small>ms</small>`;
            val.style.color = color;
            sub.innerHTML = `<b>${label} · ${esc(host)}</b>${quality} round-trip time`;
          } else {
            val.textContent = '—';
            val.style.color = 'var(--muted)';
            sub.innerHTML = `<b>${label} · ${esc(host)}</b>No reply within 4 seconds`;
          }
        } catch (_) {
          if (!alive || activeLat !== host) return;
          val.textContent = '—';
          sub.innerHTML = `<b>${label} · ${esc(host)}</b>Latency test failed`;
        } finally {
          if (btn && btn.isConnected) btn.classList.remove('is-busy');
        }
      }

      root.addEventListener('click', (event) => {
        const target = event.target && event.target.closest ? event.target : null;
        if (!target) return;
        if (target.closest('#nw-speed-btn')) { toggleSpeedTest(); return; }
        const btn = target.closest('[data-lat]');
        if (btn) testLatency(btn.dataset.lat, btn);
      });

      /* ---------------- speed test ---------------- */

      function fmtMbps(value) {
        const n = Number(value);
        if (value === null || value === undefined || !Number.isFinite(n)) return '—';
        if (n <= 0) return '0';
        if (n >= 100) return String(Math.round(n));
        if (n >= 10) return n.toFixed(1);
        return n.toFixed(2);
      }

      function fmtMs(value) {
        const n = Number(value);
        if (value === null || value === undefined || !Number.isFinite(n)) return '—';
        return n >= 100 ? String(Math.round(n)) : n.toFixed(1);
      }

      function speedChip() {
        if (speed.running) {
          if (speed.phase === 'download') return { text: 'Testing download', cls: 'chip chip-cyan' };
          if (speed.phase === 'upload') return { text: 'Testing upload', cls: 'chip chip-cyan' };
          if (speed.phase === 'done') return { text: 'Complete', cls: 'chip chip-green' };
          return { text: 'Checking latency', cls: 'chip chip-cyan' };
        }
        if (speed.result) return { text: 'Complete', cls: 'chip chip-green' };
        if (speed.phase === 'canceled') return { text: 'Canceled', cls: 'chip' };
        if (speed.phase === 'error') return { text: 'Failed', cls: 'chip chip-rose' };
        return { text: 'Ready', cls: 'chip chip-cyan' };
      }

      function renderSpeed() {
        const card = $('#nw-speed-card');
        if (!card) return;
        const chip = $('#nw-speed-chip');
        const btn = $('#nw-speed-btn');
        const btnLabel = $('#nw-speed-btn-label');
        const btnIco = btn ? btn.querySelector('.speed-btn-ico') : null;
        const running = Boolean(speed.running);
        const overall = clamp(Number(speed.overall) || 0, 0, 1);
        const pct = Math.round(overall * 100);

        if (chip) {
          const c = speedChip();
          chip.textContent = c.text;
          chip.className = c.cls;
        }

        if (btn) {
          btn.disabled = running && Boolean(speed.canceling);
          btn.className = running ? 'btn btn-ghost btn-sm' : 'btn btn-primary btn-sm';
          btn.title = running ? 'Stop the speed test' : 'Run a Cloudflare speed test';
          btn.setAttribute('aria-label', running ? 'Cancel speed test' : 'Start speed test');
          if (btnLabel) {
            btnLabel.textContent = running
              ? (speed.canceling ? 'Canceling…' : 'Cancel test')
              : (speed.result || speed.phase === 'canceled' || speed.phase === 'error' ? 'Test again' : 'Start speed test');
          }
          if (btnIco) {
            const want = running ? 'close' : 'bolt';
            if (btnIco.dataset.ico !== want) {
              btnIco.dataset.ico = want;
              btnIco.innerHTML = icon(want, 14);
            }
          }
        }

        const downEl = $('#nw-speed-down');
        const upEl = $('#nw-speed-up');
        const latEl = $('#nw-speed-lat');
        const jitterEl = $('#nw-speed-jitter');
        if (downEl) downEl.textContent = fmtMbps(speed.down);
        if (upEl) upEl.textContent = fmtMbps(speed.up);
        if (latEl) latEl.textContent = fmtMs(speed.lat);
        if (jitterEl) jitterEl.textContent = fmtMs(speed.jitter);

        const active = new Set();
        if (running) {
          if (speed.phase === 'latency') { active.add('latency'); active.add('jitter'); }
          else if (speed.phase === 'download') { active.add('down'); active.add('latency'); }
          else if (speed.phase === 'upload') { active.add('up'); active.add('down'); }
        }
        card.querySelectorAll('[data-speed-metric]').forEach((el) => {
          const key = el.getAttribute('data-speed-metric');
          el.classList.toggle('active', active.has(key));
          const val = el.querySelector('.speed-val > span');
          if (val) val.classList.toggle('is-live', active.has(key));
        });

        const statusEl = $('#nw-speed-status');
        if (statusEl) {
          statusEl.textContent = speed.status || '';
          statusEl.className = speed.phase === 'error' ? 'err' : (speed.result || speed.phase === 'done' ? 'ok' : '');
        }
        const pctEl = $('#nw-speed-pct');
        if (pctEl) pctEl.textContent = `${pct}%`;
        const bar = $('#nw-speed-bar');
        if (bar) {
          const fill = bar.querySelector('i');
          if (fill) fill.style.width = `${pct}%`;
          bar.className = `bar lg ${speed.phase === 'error' ? 'danger' : (speed.result || speed.phase === 'done') ? 'c-green' : 'c-cyan'}`;
          bar.setAttribute('aria-valuenow', String(pct));
        }
        const subEl = $('#nw-speed-sub');
        if (subEl) subEl.textContent = speed.sub || '';
        const prog = card.querySelector('.speed-progress');
        if (prog) prog.classList.toggle('is-running', running);
      }

      function applySpeedProgress(p) {
        if (!p || !speed.running) return;
        const phase = p.phase;
        if (phase === 'latency') {
          speed.phase = 'latency';
          speed.progress = clamp(Number(p.progress) || 0, 0, 1);
          speed.status = 'Checking latency…';
          speed.sub = p.latencyMs !== null && p.latencyMs !== undefined
            ? `Measuring round-trip time to Cloudflare — ${fmtMs(p.latencyMs)} ms so far`
            : 'Measuring round-trip time to Cloudflare…';
        } else if (phase === 'download') {
          speed.phase = 'download';
          speed.progress = clamp(Number(p.progress) || 0, 0, 1);
          if (p.mbps !== null && p.mbps !== undefined && Number.isFinite(Number(p.mbps))) speed.down = Number(p.mbps);
          if (p.latencyMs !== null && p.latencyMs !== undefined) speed.lat = Number(p.latencyMs);
          if (p.jitterMs !== null && p.jitterMs !== undefined) speed.jitter = Number(p.jitterMs);
          speed.status = 'Testing download…';
          const got = Number(p.bytes) > 0 ? ` · ${fmtBytes(Number(p.bytes), 1)} received` : '';
          speed.sub = `Streaming from Cloudflare — ${fmtMbps(speed.down)} Mbps so far${got}`;
        } else if (phase === 'upload') {
          speed.phase = 'upload';
          speed.progress = clamp(Number(p.progress) || 0, 0, 1);
          if (p.mbps !== null && p.mbps !== undefined && Number.isFinite(Number(p.mbps))) speed.up = Number(p.mbps);
          if (p.downMbps !== null && p.downMbps !== undefined) speed.down = Number(p.downMbps);
          if (p.latencyMs !== null && p.latencyMs !== undefined) speed.lat = Number(p.latencyMs);
          if (p.jitterMs !== null && p.jitterMs !== undefined) speed.jitter = Number(p.jitterMs);
          speed.status = 'Testing upload…';
          const sent = Number(p.bytes) > 0 ? ` · ${fmtBytes(Number(p.bytes), 1)} sent` : '';
          speed.sub = `Uploading to Cloudflare — ${fmtMbps(speed.up)} Mbps so far${sent}`;
        } else if (phase === 'done') {
          speed.phase = 'done';
          speed.progress = 1;
          if (p.downMbps !== null && p.downMbps !== undefined) speed.down = Number(p.downMbps);
          if (p.upMbps !== null && p.upMbps !== undefined) speed.up = Number(p.upMbps);
          if (p.latencyMs !== null && p.latencyMs !== undefined) speed.lat = Number(p.latencyMs);
          if (p.jitterMs !== null && p.jitterMs !== undefined) speed.jitter = Number(p.jitterMs);
          speed.status = 'Test complete.';
        }
        if (p.overall !== null && p.overall !== undefined && Number.isFinite(Number(p.overall))) {
          speed.overall = clamp(Number(p.overall), 0, 1);
        }
        renderSpeed();
      }

      function onSpeedProgress(p) {
        if (!alive || !p) return;
        if (p.phase === 'done' && !speed.running) {
          /* The final result arrives through the start() promise. */
          return;
        }
        applySpeedProgress(p);
      }

      async function startSpeedTest() {
        if (speed.running) return;
        if (!api.speedtest || typeof api.speedtest.start !== 'function') {
          ctx.toast('The speed test is not available', 'err');
          return;
        }
        speed = {
          running: true,
          canceling: false,
          phase: 'latency',
          progress: 0,
          overall: 0,
          down: null,
          up: null,
          lat: null,
          jitter: null,
          status: 'Checking latency…',
          sub: 'Contacting Cloudflare speed test endpoints…',
          result: null,
          error: null
        };
        renderSpeed();
        try {
          const res = await api.speedtest.start();
          if (!alive) return;
          speed.running = false;
          speed.canceling = false;
          if (res && res.ok) {
            speed.phase = 'done';
            speed.progress = 1;
            speed.overall = 1;
            speed.result = res;
            speed.error = null;
            speed.down = res.downMbps;
            speed.up = res.upMbps;
            speed.lat = res.latencyMs;
            speed.jitter = res.jitterMs;
            speed.status = `Complete — ${fmtMbps(res.downMbps)} Mbps down, ${fmtMbps(res.upMbps)} Mbps up.`;
            const secs = Number.isFinite(Number(res.durationMs)) ? ` in ${(Number(res.durationMs) / 1000).toFixed(1)} s` : '';
            speed.sub = `${res.server || 'Cloudflare'} · ${fmtBytes(res.downBytes || 0, 1)} downloaded · ${fmtBytes(res.upBytes || 0, 1)} uploaded${secs}`;
            ctx.toast(`Speed test complete — ${fmtMbps(res.downMbps)} Mbps down, ${fmtMbps(res.upMbps)} Mbps up`, 'ok');
          } else if (res && res.canceled) {
            speed.phase = 'canceled';
            speed.result = null;
            speed.error = null;
            speed.status = 'Test canceled.';
            speed.sub = 'No result — start again whenever you like.';
            ctx.toast('Speed test canceled', 'info');
          } else {
            const msg = (res && res.error) || 'The speed test could not complete.';
            speed.phase = 'error';
            speed.result = null;
            speed.error = msg;
            speed.status = 'Test failed.';
            speed.sub = msg;
            ctx.toast(`Speed test failed: ${msg}`, 'err');
          }
        } catch (err) {
          if (!alive) return;
          const msg = String((err && err.message) || err);
          speed.running = false;
          speed.canceling = false;
          speed.phase = 'error';
          speed.result = null;
          speed.error = msg;
          speed.status = 'Test failed.';
          speed.sub = msg;
          ctx.toast(`Speed test failed: ${msg}`, 'err');
        }
        renderSpeed();
      }

      async function cancelSpeedTest() {
        if (!speed.running || speed.canceling) return;
        if (!api.speedtest || typeof api.speedtest.cancel !== 'function') return;
        speed.canceling = true;
        speed.status = 'Canceling…';
        renderSpeed();
        try {
          await api.speedtest.cancel();
        } catch (err) {
          if (!alive) return;
          speed.canceling = false;
          ctx.toast(`Could not cancel the speed test: ${String((err && err.message) || err)}`, 'err');
          renderSpeed();
        }
      }

      function toggleSpeedTest() {
        if (speed.running) cancelSpeedTest();
        else startSpeedTest();
      }

      /* ---------------- adapters ---------------- */

      function renderAdapters() {
        const holder = $('#nw-adapters');
        const chip = $('#nw-adapters-count');
        if (!holder) return;
        if (!net) {
          holder.innerHTML = emptyState('Adapter details unavailable', 'The network subsystem did not respond.', 'net');
          return;
        }
        const list = (net.interfaces || []).filter(isRealInterface);
        if (chip) chip.textContent = `${list.length} adapter${list.length === 1 ? '' : 's'}`;
        if (!list.length) {
          holder.innerHTML = emptyState('No network adapters', 'No physical or virtual adapters are present.', 'net');
          return;
        }
        holder.innerHTML = `
          <table class="tbl">
            <thead><tr><th>Interface</th><th>Type</th><th>IPv4 address</th><th>Gateway</th><th>MAC</th><th class="num">Speed</th></tr></thead>
            <tbody>
              ${list.map((i) => {
                const up = i.operstate === 'up';
                const kind = R.cleanText(i.type) || (i.virtual ? 'Virtual' : 'Network');
                return `
                  <tr>
                    <td>
                      <div class="cell-main">${esc(i.iface)} ${i.default ? '<span class="chip chip-xs chip-cyan">Default</span>' : ''} ${i.virtual ? '<span class="chip chip-xs">Virtual</span>' : ''}</div>
                      <div class="cell-sub">${esc(R.cleanText(i.ifaceName) || R.cleanText(i.model) || '')}</div>
                    </td>
                    <td><span class="chip ${i.type === 'wireless' ? 'chip-cyan' : 'chip-blue'}">${esc(kind)}</span></td>
                    <td class="mono">${esc(i.ip4 || '—')}${i.ip4subnet ? `<div class="cell-sub">${esc(i.ip4subnet)}</div>` : ''}</td>
                    <td class="mono">${esc(i.gateway || '—')}</td>
                    <td class="mono">${esc(i.mac || '—')}</td>
                    <td class="num">${i.speed > 0 ? `${fmtSpeed(i.speed)}` : '—'}<div class="cell-sub"><span class="dot-s ${up ? 'ok' : 'idle'}"></span> ${up ? 'Up' : esc(i.operstate || 'down')}</div></td>
                  </tr>`;
              }).join('')}
            </tbody>
          </table>`;
      }

      function fmtSpeed(mbps) {
        const n = Number(mbps);
        if (!Number.isFinite(n) || n <= 0) return '—';
        return n >= 1000 ? `${(n / 1000).toFixed(n % 1000 === 0 ? 0 : 1)} Gbps` : `${Math.round(n)} Mbps`;
      }

      /* ---------------- wifi ---------------- */

      function renderWifi() {
        const holder = $('#nw-wifi');
        const chip = $('#nw-wifi-chip');
        if (!holder) return;
        const conns = (net && net.wifiConnections) || [];
        const ifaces = (net && net.wifiInterfaces) || [];
        if (chip) chip.textContent = conns.length ? 'Connected' : ifaces.length ? 'Not connected' : 'None';
        if (!conns.length) {
          if (ifaces.length) {
            holder.innerHTML = `<div class="dev-list">${ifaces.map((i) => `
              <div class="dev-row">
                <span class="dev-ico" style="--c:#38d6ff">${icon('wifi', 17)}</span>
                <div class="dev-main">
                  <div class="dev-name">${esc(R.cleanText(i.model) || 'Wireless adapter')}</div>
                  <div class="dev-sub">${esc(R.cleanText(i.vendor) || 'Wi-Fi')}${i.mac ? ` · ${esc(i.mac)}` : ''}</div>
                </div>
                <div class="dev-side"><span class="chip">Not connected</span></div>
              </div>`).join('')}</div>`;
          } else {
            holder.innerHTML = emptyState('No Wi-Fi adapter', 'No wireless hardware was detected on this PC.', 'wifi');
          }
          return;
        }
        holder.innerHTML = conns.map((c) => {
          const iface = ifaces.find((i) => i.id === c.id) || {};
          let quality = Number.isFinite(Number(c.quality)) ? Number(c.quality) : null;
          if (quality === null && Number.isFinite(Number(c.signalLevel))) {
            const lvl = Number(c.signalLevel);
            quality = lvl <= 0 ? clamp(2 * (lvl + 100), 0, 100) : clamp(lvl, 0, 100);
          }
          const q = quality === null ? 0 : clamp(quality, 0, 100);
          const freq = Number(c.frequency);
          const freqText = Number.isFinite(freq) && freq > 0 ? (freq > 200 ? `${(freq / 1000).toFixed(freq >= 10000 ? 0 : 2)} GHz` : `${freq.toFixed(1)} GHz`) : '—';
          const cells = [
            ['Security', esc(R.cleanText(c.security) || 'Open')],
            ['Protocol', esc(R.cleanText(c.type) || '—')],
            ['Channel', c.channel ? esc(String(c.channel)) : '—'],
            ['Frequency', esc(freqText)],
            ['Transmit', c.txRate ? `${esc(String(c.txRate))} Mbps` : '—'],
            ['Receive', c.rxRate ? `${esc(String(c.rxRate))} Mbps` : '—']
          ];
          return `
            <div class="wifi-hero">
              <span class="wifi-ico">${icon('wifi', 22)}</span>
              <div class="grow">
                <div class="wifi-ssid ellipsis">${esc(c.ssid || 'Hidden network')}</div>
                <div class="wifi-sub ellipsis">${esc(R.cleanText(c.model || iface.model) || 'Wireless adapter')}</div>
              </div>
              <span class="chip chip-green">Connected</span>
            </div>
            <div class="wifi-signal">
              <div class="wifi-signal-top"><span>Signal quality</span><b>${quality === null ? '—' : `${Math.round(q)}%${Number.isFinite(Number(c.signalLevel)) ? ` · ${c.signalLevel} dBm` : ''}`}</b></div>
              <div class="bar lg ${q >= 70 ? 'c-green' : q >= 45 ? 'c-amber' : 'danger'}"><i style="width:${q.toFixed(1)}%"></i></div>
            </div>
            <div class="spec-grid">
              ${cells.map(([k, v]) => `<div class="spec"><div class="spec-k">${esc(k)}</div><div class="spec-v">${v}</div></div>`).join('')}
            </div>`;
        }).join('<div style="height:14px;border-top:1px solid var(--line);margin:16px 0"></div>');
      }

      /* ---------------- connections ---------------- */

      function renderConnections() {
        const body = $('#nw-conn-body');
        const hint = $('#nw-conn-hint');
        const countChip = $('#nw-conn-count');
        if (!body) return;
        if (!net) {
          body.innerHTML = '<tr><td colspan="5"><div class="empty">Connection data unavailable.</div></td></tr>';
          if (hint) hint.textContent = '—';
          return;
        }
        const all = net.connections || [];
        const q = connFilter.query.trim().toLowerCase();
        const filtered = all.filter((c) => {
          if (connFilter.proto !== 'all') {
            const proto = c.protocol.startsWith('tcp') ? 'tcp' : c.protocol.startsWith('udp') ? 'udp' : '';
            if (proto !== connFilter.proto) return false;
          }
          if (!q) return true;
          const hay = `${c.process} ${c.pid} ${c.localAddress} ${c.localPort} ${c.peerAddress} ${c.peerPort} ${c.state} ${c.protocol}`.toLowerCase();
          return hay.includes(q);
        }).sort((a, b) => String(a.process || '').localeCompare(String(b.process || '')) || (Number(a.localPort) || 0) - (Number(b.localPort) || 0));

        if (countChip) countChip.textContent = `${all.length} open`;
        if (hint) hint.textContent = `Showing ${filtered.length} of ${all.length}`;
        if (!filtered.length) {
          body.innerHTML = `<tr><td colspan="5"><div class="empty">${all.length ? 'No connections match this filter.' : 'No active TCP or UDP connections were reported.'}</div></td></tr>`;
          return;
        }
        body.innerHTML = filtered.map((c) => {
          const proto = String(c.protocol || '').toUpperCase();
          const isTcp = proto.startsWith('TCP');
          const state = R.cleanText(c.state) || (isTcp ? 'UNKNOWN' : '—');
          const listening = /listen/i.test(state);
          return `
            <tr>
              <td>
                <div class="cell-main cell-ellipsis" title="${esc(c.process || 'Unknown')}">${esc(c.process || 'Unknown')}</div>
                <div class="cell-sub">PID ${c.pid || '—'}</div>
              </td>
              <td><span class="chip ${isTcp ? 'chip-blue' : 'chip-violet'}">${esc(proto || '—')}</span></td>
              <td class="mono">${esc(c.localAddress || '*')}:${esc(c.localPort || '*')}</td>
              <td class="mono">${c.peerAddress ? `${esc(c.peerAddress)}:${esc(c.peerPort || '*')}` : '<span class="faint">—</span>'}</td>
              <td><span class="chip ${listening ? 'chip-green' : ''}">${esc(state)}</span></td>
            </tr>`;
        }).join('');
      }

      /* ---------------- data loading ---------------- */

      async function loadNet() {
        if (loading || !alive) return;
        loading = true;
        try {
          const result = await api.sys.network(false);
          if (!alive) return;
          net = result || { interfaces: [], stats: [], connections: [], wifiConnections: [], wifiInterfaces: [], defaultIface: '' };
          renderAdapters();
          renderWifi();
          renderConnections();
          const chip = $('#nw-default');
          if (chip) {
            const def = net.interfaces.find((i) => i.iface === net.defaultIface) || net.interfaces.find((i) => i.default);
            chip.textContent = def ? `Default · ${def.iface}` : 'No default adapter';
          }
          if (state.live) applyTotals(state.live);
        } catch (_) {
          if (!alive) return;
          if (!net) {
            renderAdapters();
            renderWifi();
            renderConnections();
          }
        } finally {
          loading = false;
        }
      }

      function applyTotals(live) {
        const defIface = (net && net.defaultIface) || live.defaultIface;
        const primary = live.netPrimary;
        const stat = ((net && net.stats) || []).find((s) => s.iface === (primary && primary.iface || defIface));
        const rxTotal = stat ? stat.rx_bytes : primary ? primary.rx_bytes : null;
        const txTotal = stat ? stat.tx_bytes : primary ? primary.tx_bytes : null;
        const rxTotalEl = $('#nw-rx-total');
        const txTotalEl = $('#nw-tx-total');
        if (rxTotalEl) rxTotalEl.textContent = rxTotal === null || rxTotal === undefined ? '—' : fmtBytes(rxTotal, 1);
        if (txTotalEl) txTotalEl.textContent = txTotal === null || txTotal === undefined ? '—' : fmtBytes(txTotal, 1);
      }

      function live(data, history) {
        if (!alive || !data) return;
        const primary = data.netPrimary;
        const rx = primary && Number.isFinite(Number(primary.rx_sec)) ? Math.max(0, Number(primary.rx_sec)) : null;
        const tx = primary && Number.isFinite(Number(primary.tx_sec)) ? Math.max(0, Number(primary.tx_sec)) : null;
        if (rx !== null && rx > peakRx) peakRx = rx;
        if (tx !== null && tx > peakTx) peakTx = tx;

        $('#nw-rx').textContent = primary ? fmtRate(rx) : '—';
        $('#nw-tx').textContent = primary ? fmtRate(tx) : '—';
        $('#nw-rx-peak').textContent = peakRx > 0 ? fmtRate(peakRx) : '—';
        $('#nw-tx-peak').textContent = peakTx > 0 ? fmtRate(peakTx) : '—';
        applyTotals(data);

        const h = history || {};
        chart.opts.xWindowText = niceWindow(R.HISTORY_MAX, state.settings.refreshMs);
        chart.setSeries([
          { color: '#38d6ff', values: h.netRx || [], fillOpacity: 0.2 },
          { color: '#9b7bff', values: h.netTx || [], fillOpacity: 0.16 }
        ]);
      }

      function onSearch(event) {
        connFilter.query = event.target.value || '';
        renderConnections();
      }
      function onProto(event) {
        connFilter.proto = event.target.value || 'all';
        renderConnections();
      }
      function onVisibility() {
        if (!alive || !visible) return;
        if (!document.hidden) loadNet();
      }
      $('#nw-search').addEventListener('input', onSearch);
      $('#nw-proto').addEventListener('change', onProto);
      document.addEventListener('visibilitychange', onVisibility);
      if (api.speedtest && typeof api.speedtest.onProgress === 'function') {
        unsubSpeed = api.speedtest.onProgress(onSpeedProgress);
      }
      renderSpeed();

      return {
        live,
        show() {
          visible = true;
          if (!loading && !document.hidden) loadNet();
          if (!timer) {
            timer = setInterval(() => {
              if (visible && !document.hidden) loadNet();
            }, 5000);
          }
        },
        hide() {
          visible = false;
          if (timer) { clearInterval(timer); timer = null; }
        },
        destroy() {
          alive = false;
          if (timer) clearInterval(timer);
          timer = null;
          if (typeof unsubSpeed === 'function') {
            try { unsubSpeed(); } catch (_) { /* ignore */ }
          }
          unsubSpeed = null;
          document.removeEventListener('visibilitychange', onVisibility);
          R.destroyCharts(root);
          root.innerHTML = '';
        }
      };
    }
  };
})();
