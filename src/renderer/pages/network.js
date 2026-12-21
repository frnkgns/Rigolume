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
        const btn = event.target.closest('[data-lat]');
        if (btn) testLatency(btn.dataset.lat, btn);
      });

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

      const onSearch = (event) => {
        connFilter.query = event.target.value || '';
        renderConnections();
      };
      const onProto = (event) => {
        connFilter.proto = event.target.value || 'all';
        renderConnections();
      };
      $('#nw-search').addEventListener('input', onSearch);
      $('#nw-proto').addEventListener('change', onProto);

      return {
        live,
        show() {
          visible = true;
          if (!net && !loading) loadNet();
          else if (!loading) loadNet();
          if (!timer) timer = setInterval(() => { if (visible) loadNet(); }, 5000);
        },
        hide() {
          visible = false;
          if (timer) { clearInterval(timer); timer = null; }
        },
        destroy() {
          alive = false;
          if (timer) clearInterval(timer);
          R.destroyCharts(root);
          root.innerHTML = '';
        }
      };
    }
  };
})();
