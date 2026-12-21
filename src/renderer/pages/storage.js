'use strict';

(function () {
  const R = window.Rigo;
  const { esc, icon, fmtBytes, fmtRate, fmtBytesShort, clamp } = R;

  function niceWindow(historyMax, refreshMs) {
    const secs = Math.round((historyMax || 90) * ((refreshMs || 1000) / 1000));
    if (secs < 60) return `-${secs}s`;
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `-${m}m${s ? ` ${s}s` : ''}`;
  }

  function skeleton(lines) {
    return `<div class="skeleton" style="padding:16px 20px">${lines.map((w) => `<div class="sk-line w${w}"></div>`).join('')}</div>`;
  }

  R.pages.storage = {
    title: 'Storage',

    mount(root, ctx) {
      const { api, state } = ctx;
      let alive = true;
      let visible = false;
      let storage = null;
      let volSig = '';

      root.innerHTML = `
        <div class="page-head">
          <div>
            <div class="eyebrow">Hardware</div>
            <h1 class="page-title">Storage</h1>
            <p class="page-desc">Capacity, health and live read/write activity for every volume and physical drive.</p>
          </div>
          <div class="page-head-side">
            <span class="chip chip-amber" id="st-summary">Scanning drives…</span>
          </div>
        </div>

        <div class="section-title">Volumes <span class="count" id="st-vol-count">—</span></div>
        <section class="grid cols-3" id="st-vols">
          <div class="card">${skeleton([45, 75, 45])}</div>
        </section>

        <section class="grid" style="margin-top:16px">
          <div class="card chart-card">
            <div class="card-head">
              <div>
                <div class="card-title">${icon('performance', 16)}<span>Disk throughput</span></div>
                <div class="stat-line" style="margin-top:8px">
                  <span class="stat-big" id="st-read">—</span><span class="stat-unit">read</span>
                  <span class="stat-big" id="st-write" style="font-size:20px;color:var(--muted)">—</span><span class="stat-unit">write</span>
                </div>
                <div class="stat-meta" id="st-io-meta">Waiting for samples…</div>
              </div>
              <div class="legend">
                <span style="color:#ffc14d"><i></i>Read</span>
                <span style="color:#ff6fd8"><i></i>Write</span>
              </div>
            </div>
            <canvas class="chart tall" id="st-chart"></canvas>
          </div>
        </section>

        <section class="card flush" style="margin-top:16px">
          <div class="card-head">
            <div>
              <div class="card-title">${icon('disk', 16)}<span>Physical disks</span></div>
              <div class="card-sub">Drives reported by Windows</div>
            </div>
            <span class="chip chip-amber" id="st-disk-count">—</span>
          </div>
          <div class="table-wrap" id="st-disks">${skeleton([60, 90, 75])}</div>
        </section>
      `;

      const $ = (sel) => root.querySelector(sel);

      const chart = R.chart($('#st-chart'), {
        pad: { l: 46, r: 12, t: 10, b: 22 },
        yFormat: (v) => `${fmtBytesShort(v)}/s`
      });

      function renderVolumes(live) {
        const holder = $('#st-vols');
        if (!holder) return;
        const vols = (live && live.fs) || [];
        const count = $('#st-vol-count');
        if (count) count.textContent = vols.length ? String(vols.length) : '—';
        if (!vols.length) {
          if (volSig !== '' || !holder.querySelector('.empty')) {
            volSig = '';
            holder.innerHTML = `<div class="card span-2"><div class="empty">${icon('storage', 22)}<b>No mounted volumes</b>Windows did not report any ready file systems.</div></div>`;
          }
          return;
        }
        const sig = vols.map((v) => `${v.mount}:${v.type}`).join('|');
        if (sig !== volSig) {
          volSig = sig;
          holder.innerHTML = vols.map((v, i) => {
            const type = v.type || 'Volume';
            return `
              <div class="card vol-card" data-vol="${i}">
                <div class="vol-head">
                  <span class="vol-ico">${icon('storage', 19)}</span>
                  <div class="grow">
                    <div class="vol-mount">${esc(v.mount)}</div>
                    <div class="vol-type">${esc(R.cleanText(type))}</div>
                  </div>
                  <span class="chip ${v.rw === false ? 'chip-amber' : 'chip-cyan'}">${v.rw === false ? 'Read only' : 'Ready'}</span>
                </div>
                <div class="vol-big">
                  <span class="vol-pct" data-v="pct">—</span>
                  <span class="vol-size" data-v="size">—</span>
                </div>
                <div class="bar lg" data-v="bar"><i style="width:0%"></i></div>
                <div class="vol-foot"><span data-v="used">—</span><span data-v="free">—</span></div>
              </div>`;
          }).join('');
        }
        vols.forEach((v, i) => {
          const card = holder.querySelector(`[data-vol="${i}"]`);
          if (!card) return;
          const size = Number(v.size) || 0;
          const used = Number(v.used) || 0;
          const pct = size > 0 ? clamp((used / size) * 100, 0, 100) : clamp(Number(v.use) || 0, 0, 100);
          const free = Number.isFinite(Number(v.available)) ? Number(v.available) : Math.max(0, size - used);
          const pctEl = card.querySelector('[data-v="pct"]');
          const sizeEl = card.querySelector('[data-v="size"]');
          const bar = card.querySelector('[data-v="bar"]');
          const usedEl = card.querySelector('[data-v="used"]');
          const freeEl = card.querySelector('[data-v="free"]');
          if (pctEl) pctEl.textContent = `${pct.toFixed(1)}%`;
          if (sizeEl) sizeEl.textContent = `${fmtBytes(used)} of ${fmtBytes(size)}`;
          if (bar) {
            bar.className = `bar lg ${R.level(pct)}`;
            const fill = bar.querySelector('i');
            if (fill) fill.style.width = `${pct.toFixed(1)}%`;
          }
          if (usedEl) usedEl.innerHTML = `<b>${esc(fmtBytes(used))}</b> used`;
          if (freeEl) freeEl.innerHTML = `<b>${esc(fmtBytes(free))}</b> free`;
        });
      }

      function renderDisks() {
        const holder = $('#st-disks');
        if (!holder) return;
        const disks = (storage && storage.disks) || [];
        const chip = $('#st-disk-count');
        if (chip) chip.textContent = `${disks.length} drive${disks.length === 1 ? '' : 's'}`;
        const summary = $('#st-summary');
        if (summary) {
          const total = disks.reduce((sum, d) => sum + (Number(d.size) || 0), 0);
          summary.textContent = disks.length ? `${disks.length} drive${disks.length > 1 ? 's' : ''} · ${fmtBytes(total, 0)}` : 'No drives reported';
        }
        if (!disks.length) {
          holder.innerHTML = `<div class="empty">${icon('disk', 22)}<b>No physical disks reported</b>Windows did not return drive details.</div>`;
          return;
        }
        holder.innerHTML = `
          <table class="tbl">
            <thead><tr><th>Drive</th><th>Type</th><th class="num">Capacity</th><th>Interface</th><th>Serial</th><th>Firmware</th><th>Condition</th></tr></thead>
            <tbody>
              ${disks.map((d) => {
                const smart = R.cleanText(d.smartStatus);
                const good = /good|ok|healthy/i.test(smart);
                const temp = d.temperature;
                return `
                  <tr>
                    <td>
                      <div class="cell-main">${esc(R.cleanText(d.name) || 'Drive')}</div>
                      <div class="cell-sub">${esc(R.cleanText(d.vendor) || '')}${d.device ? ` · ${esc(d.device)}` : ''}</div>
                    </td>
                    <td><span class="chip chip-cyan">${esc(R.cleanText(d.type) || 'Disk')}</span></td>
                    <td class="num">${fmtBytes(d.size, 0)}</td>
                    <td>${esc(R.cleanText(d.interfaceType) || '—')}${d.bytesPerSector ? `<div class="cell-sub">${d.bytesPerSector}-byte sectors</div>` : ''}</td>
                    <td class="mono">${esc(d.serialNum || '—')}</td>
                    <td class="mono">${esc(d.firmwareRevision || '—')}</td>
                    <td>${smart ? `<span class="chip ${good ? 'chip-green' : 'chip-amber'}">${esc(smart)}</span>` : '<span class="chip">Unknown</span>'}${Number.isFinite(Number(temp)) && temp !== null ? ` <span class="chip chip-amber">${Math.round(temp)} °C</span>` : ''}</td>
                  </tr>`;
              }).join('')}
            </tbody>
          </table>`;
      }

      api.sys.storage().then((data) => {
        if (!alive) return;
        storage = data;
        volSig = '';
        renderDisks();
        if (state.live) renderVolumes(state.live);
      }).catch(() => {
        if (!alive) return;
        const holder = $('#st-disks');
        if (holder) holder.innerHTML = `<div class="empty">${icon('alert', 22)}<b>Drive details unavailable</b>Try again in a moment.</div>`;
        const summary = $('#st-summary');
        if (summary) summary.textContent = 'Drive details unavailable';
      });

      function live(data, history) {
        if (!alive || !data) return;
        const h = history || {};
        const fr = data.fsRates || {};
        const read = Number.isFinite(Number(fr.readBytesSec)) ? Math.max(0, Number(fr.readBytesSec)) : null;
        const write = Number.isFinite(Number(fr.writeBytesSec)) ? Math.max(0, Number(fr.writeBytesSec)) : null;

        chart.opts.xWindowText = niceWindow(R.HISTORY_MAX, state.settings.refreshMs);
        chart.setSeries([
          { color: '#ffc14d', values: h.diskRead || [], fillOpacity: 0.18 },
          { color: '#ff6fd8', values: h.diskWrite || [], fillOpacity: 0.15 }
        ]);

        $('#st-read').textContent = read === null ? '—' : fmtRate(read);
        $('#st-write').textContent = write === null ? '—' : fmtRate(write);
        const d = data.disk || {};
        const busy = Number.isFinite(Number(d.busyPercent)) ? `${Math.round(Number(d.busyPercent))}% busy` : null;
        const iops = Number.isFinite(Number(d.tIO_sec)) ? `${Math.round(Number(d.tIO_sec))} IOPS` : null;
        const totals = storage && storage.fsStats
          ? `Total read ${fmtBytes(storage.fsStats.rx, 1)} · total written ${fmtBytes(storage.fsStats.wx, 1)}`
          : '';
        $('#st-io-meta').innerHTML = [
          busy ? `<span><b>${esc(busy)}</b></span>` : '',
          iops ? `<span><b>${esc(iops)}</b></span>` : '',
          totals ? `<span>${esc(totals)}</span>` : ''
        ].filter(Boolean).join('') || 'Waiting for samples…';
        renderVolumes(data);
      }

      return {
        live,
        show() {
          visible = true;
          renderVolumes(state.live);
        },
        hide() { visible = false; },
        destroy() {
          alive = false;
          R.destroyCharts(root);
          root.innerHTML = '';
        }
      };
    }
  };
})();
