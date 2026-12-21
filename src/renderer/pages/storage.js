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
      let catalog = null;
      let scan = null;
      let scanning = false;
      let autoScanStarted = false;
      let scanError = '';
      let scanProgress = null;
      let scanPartial = {};
      let cleaning = false;
      let cleanProgress = null;
      let cleanOrder = [];
      let lastClean = null;
      let cleanedIds = new Set();
      let selected = new Set();
      let unsubClean = null;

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

        <section class="card flush clean-card" id="st-clean" style="margin-top:16px">
          <div class="card-head">
            <div>
              <div class="card-title">${icon('trash', 16)}<span>Free up space</span></div>
              <div class="card-sub">Pick what to remove — nothing is deleted until you confirm the exact list. Recycle Bin items are permanently emptied.</div>
            </div>
            <div class="clean-head-actions">
              <span class="chip" id="st-clean-last">Not scanned yet</span>
              <button class="btn btn-ghost btn-sm" id="st-clean-rescan" type="button">${icon('refresh', 14)}<span>Rescan</span></button>
            </div>
          </div>
          <div class="clean-list" id="st-clean-list">
            <div class="clean-placeholder">${icon('trash', 20)}<b>Preparing cleanup options…</b><span>Looking up this PC's cache locations…</span></div>
          </div>
          <div class="clean-foot">
            <div class="clean-foot-left">
              <button class="btn btn-ghost btn-xs" id="st-clean-all" type="button" disabled>Select all</button>
              <button class="btn btn-ghost btn-xs" id="st-clean-none" type="button" disabled>Clear</button>
              <span class="clean-summary" id="st-clean-summary">Nothing selected</span>
            </div>
            <button class="btn btn-danger btn-sm" id="st-clean-run" type="button" disabled>${icon('trash', 14)}<span id="st-clean-run-label">Free up space</span></button>
          </div>
          <div class="clean-progress" id="st-clean-progress" hidden>
            <div class="clean-progress-top">
              <span id="st-clean-progress-label">Scanning…</span>
              <b id="st-clean-progress-value">0%</b>
            </div>
            <div class="bar lg c-cyan" id="st-clean-bar" role="progressbar" aria-label="Storage cleanup progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><i style="width:0%"></i></div>
            <div class="clean-progress-sub" id="st-clean-progress-sub"></div>
          </div>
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

      /* ------------------------------------------------------------------ */
      /* Free up space                                                       */
      /* ------------------------------------------------------------------ */

      function fmtCount(value) {
        const n = Number(value);
        if (!Number.isFinite(n) || n <= 0) return '0';
        return Math.round(n).toLocaleString('en-US');
      }

      function scanCategory(id) {
        if (!scan || !Array.isArray(scan.categories)) return null;
        return scan.categories.find((c) => c.id === id) || null;
      }

      function rowInfo(id) {
        const partial = scanPartial[id];
        if (partial) {
          return {
            bytes: Math.max(0, Number(partial.bytes) || 0),
            files: Math.max(0, Number(partial.files) || 0),
            available: partial.status === 'done' ? Boolean(partial.available) : false,
            locations: Array.isArray(partial.locations) ? partial.locations : [],
            error: '',
            live: partial.status === 'scanning'
          };
        }
        const finalCat = scanCategory(id);
        if (finalCat) {
          return {
            bytes: Math.max(0, Number(finalCat.bytes) || 0),
            files: Math.max(0, Number(finalCat.files) || 0),
            available: Boolean(finalCat.available),
            locations: (finalCat.locations || []).map((l) => (l && (l.display || l.path)) || '').filter(Boolean),
            error: finalCat.error || '',
            live: false
          };
        }
        return null;
      }

      function rowEl(id) {
        const rows = root.querySelectorAll('#st-clean-list .clean-row');
        for (let i = 0; i < rows.length; i += 1) {
          if (rows[i].getAttribute('data-cat-row') === id) return rows[i];
        }
        return null;
      }

      function selectionStats() {
        let bytes = 0;
        let files = 0;
        selected.forEach((id) => {
          const info = rowInfo(id);
          if (!info) return;
          bytes += info.bytes;
          files += info.files;
        });
        return { bytes, files, count: selected.size };
      }

      function rowHtml(cat) {
        const id = String(cat.id);
        const info = rowInfo(id);
        const isCleaning = Boolean(cleaning && cleanProgress && cleanProgress.categoryId === id);
        const isCleaned = !cleaning && cleanedIds.has(id);
        const isScanningNow = Boolean(scanning && scanPartial[id] && scanPartial[id].status === 'scanning');
        const disabled = scanning || cleaning || !info || !info.available;
        const checked = !disabled && selected.has(id);
        let sizeText = '—';
        let filesText = 'Not scanned';
        let scanningClass = false;
        if (isScanningNow) {
          sizeText = info && info.bytes > 0 ? fmtBytes(info.bytes, 1) : '…';
          filesText = info && info.bytes > 0 ? `${fmtCount(info.files)} files scanned…` : 'Scanning…';
          scanningClass = true;
        } else if (isCleaning) {
          sizeText = info ? fmtBytes(info.bytes, 1) : '—';
          filesText = 'Removing…';
        } else if (info) {
          sizeText = fmtBytes(info.bytes, 1);
          filesText = `${fmtCount(info.files)} files`;
        } else if (scanning) {
          sizeText = '…';
          filesText = 'Waiting to scan';
          scanningClass = true;
        } else if (scanError) {
          sizeText = '—';
          filesText = 'Scan failed';
        }
        const locs = info ? info.locations : [];
        const locHtml = locs.length
          ? `<span class="clean-locs">${locs.slice(0, 4).map((l) => `<span class="clean-loc-chip mono" title="${esc(l)}">${esc(l)}</span>`).join('')}${locs.length > 4 ? `<span class="clean-loc-chip clean-loc-more">+${locs.length - 4} more</span>` : ''}</span>`
          : '';
        const errHtml = info && info.error ? `<span class="clean-error">${esc(info.error)}</span>` : '';
        const cls = [
          'clean-row',
          cat.risk === 'high' ? 'risk-high' : '',
          !info || !info.available ? 'unavailable' : '',
          checked ? 'selected' : '',
          isCleaning ? 'cleaning' : '',
          isCleaned ? 'cleaned' : '',
          scanningClass ? 'scanning' : ''
        ].filter(Boolean).join(' ');
        const color = cat.color || '#38d6ff';
        return `
          <label class="${cls}" data-cat-row="${esc(id)}">
            <input type="checkbox" data-cat="${esc(id)}" aria-label="Select ${esc(cat.label || id)}"${checked ? ' checked' : ''}${disabled ? ' disabled' : ''}>
            <span class="clean-ico" style="--c:${esc(color)}">${icon(cat.icon || 'trash', 17)}</span>
            <span class="clean-main">
              <span class="clean-top">
                <span class="clean-name">${esc(cat.label || id)}</span>
                ${cat.risk === 'high' ? '<span class="chip chip-xs chip-rose">Permanent</span>' : ''}
                ${isCleaned ? '<span class="chip chip-xs chip-green">Cleaned</span>' : ''}
              </span>
              <span class="clean-desc">${esc(cat.desc || '')}</span>
              ${locHtml}
              ${errHtml}
            </span>
            <span class="clean-side">
              <span class="clean-size">${esc(sizeText)}</span>
              <span class="clean-files">${esc(filesText)}</span>
            </span>
          </label>`;
      }

      function renderCleanRows() {
        const list = $('#st-clean-list');
        if (!list) return;
        if (!catalog) {
          list.innerHTML = `<div class="clean-placeholder">${icon('trash', 20)}<b>Preparing cleanup options…</b><span>Looking up this PC's cache locations…</span></div>`;
          return;
        }
        if (!catalog.length) {
          list.innerHTML = `<div class="clean-placeholder">${icon('check', 20)}<b>No cleanup options are available</b><span>This build did not report any removable caches.</span></div>`;
          return;
        }
        list.innerHTML = catalog.map(rowHtml).join('');
      }

      function renderCleanProgress() {
        const panel = $('#st-clean-progress');
        if (!panel) return;
        const active = scanning || cleaning;
        panel.hidden = !active;
        if (!active) return;
        const labelEl = $('#st-clean-progress-label');
        const valEl = $('#st-clean-progress-value');
        const bar = $('#st-clean-bar');
        const subEl = $('#st-clean-progress-sub');
        if (cleaning) {
          const p = cleanProgress;
          const overall = clamp(p ? Number(p.overall) || 0 : 0, 0, 1);
          const pct = Math.round(overall * 100);
          if (labelEl) labelEl.textContent = p ? `Removing ${p.label || 'selected items'}…` : 'Starting cleanup…';
          if (valEl) valEl.textContent = `${pct}%`;
          if (bar) {
            const fill = bar.querySelector('i');
            if (fill) fill.style.width = `${pct}%`;
            bar.className = 'bar lg c-rose';
            bar.setAttribute('aria-valuenow', String(pct));
          }
          if (subEl) {
            subEl.textContent = p
              ? `${(Number(p.index) || 0) + 1} of ${Number(p.total) || 1} · ${fmtBytes(p.freedBytes || 0, 1)} freed · ${fmtCount(p.removedFiles || 0)} files removed`
              : 'Preparing the selected items…';
          }
          return;
        }
        const p = scanProgress;
        const idx = p ? Number(p.index) || 0 : 0;
        const total = p ? Math.max(1, Number(p.total) || 1) : 1;
        let frac = 0;
        if (p) {
          if (p.status === 'done') frac = (idx + 1) / total;
          else if (p.status === 'update') frac = (idx + 0.35) / total;
          else frac = idx / total;
        }
        const pct = Math.round(clamp(frac, 0, 1) * 100);
        if (labelEl) labelEl.textContent = p ? `Scanning ${p.label || 'caches'}…` : 'Scanning for removable files…';
        if (valEl) valEl.textContent = `${pct}%`;
        if (bar) {
          const fill = bar.querySelector('i');
          if (fill) fill.style.width = `${pct}%`;
          bar.className = 'bar lg c-cyan';
          bar.setAttribute('aria-valuenow', String(pct));
        }
        if (subEl) {
          if (!p) subEl.textContent = 'Checking caches, temporary files and the Recycle Bin in the background.';
          else if (p.status === 'done') subEl.textContent = `${fmtBytes(p.bytes || 0, 1)} · ${fmtCount(p.files || 0)} files found in ${p.label}`;
          else subEl.textContent = `${fmtBytes(p.bytes || 0, 1)} in ${fmtCount(p.files || 0)} files so far · category ${idx + 1} of ${total}`;
        }
      }

      function syncCleanControls() {
        const last = $('#st-clean-last');
        if (last) {
          let text;
          let cls = 'chip';
          if (cleaning) {
            text = cleanProgress ? `Removing ${cleanProgress.label}…` : 'Removing selected items…';
            cls = 'chip chip-rose';
          } else if (scanning) {
            text = scanProgress ? `Scanning ${scanProgress.label}…` : 'Scanning…';
            cls = 'chip chip-cyan';
          } else if (lastClean) {
            text = `Last clean freed ${fmtBytes(lastClean.freedBytes, 1)} · ${fmtCount(lastClean.removedFiles)} files`;
            cls = 'chip chip-green';
          } else if (scan) {
            const when = new Date(scan.scannedAt || Date.now()).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
            text = `Found ${fmtBytes(scan.totalBytes || 0, 1)} · ${when}`;
            cls = 'chip chip-amber';
          } else if (scanError) {
            text = 'Scan failed';
            cls = 'chip chip-rose';
          } else {
            text = 'Not scanned yet';
          }
          last.textContent = text;
          last.className = cls;
        }

        const rescan = $('#st-clean-rescan');
        if (rescan) {
          rescan.disabled = scanning || cleaning || !catalog || !catalog.length;
          rescan.classList.toggle('is-busy', scanning);
          const ico = rescan.querySelector('.ico');
          if (ico) ico.classList.toggle('spin', scanning);
          const span = rescan.querySelector('span');
          if (span) span.textContent = scanning ? 'Scanning…' : 'Rescan';
        }

        root.querySelectorAll('#st-clean-list input[data-cat]').forEach((input) => {
          const id = input.getAttribute('data-cat');
          const info = rowInfo(id);
          const disabled = scanning || cleaning || !info || !info.available;
          input.disabled = disabled;
          const on_ = !disabled && selected.has(id);
          input.checked = on_;
          const row = input.closest('.clean-row');
          if (row) row.classList.toggle('selected', on_);
        });

        let selectable = 0;
        if (!scanning && !cleaning) {
          (catalog || []).forEach((c) => {
            const info = rowInfo(c.id);
            if (info && info.available) selectable += 1;
          });
        }
        const allBtn = $('#st-clean-all');
        if (allBtn) allBtn.disabled = scanning || cleaning || selectable === 0 || selected.size >= selectable;
        const noneBtn = $('#st-clean-none');
        if (noneBtn) noneBtn.disabled = scanning || cleaning || selected.size === 0;

        const stats = selectionStats();
        const summary = $('#st-clean-summary');
        let sumText = 'Nothing selected';
        if (cleaning) sumText = cleanProgress ? `${cleanProgress.label} · ${fmtBytes(cleanProgress.freedBytes || 0, 1)} freed so far` : 'Removing selected items…';
        else if (scanning) sumText = scanProgress ? `Scanning ${scanProgress.label}…` : 'Scanning for removable files…';
        else if (scan && selected.size) sumText = `${selected.size} selected · ${fmtBytes(stats.bytes, 1)} · ${fmtCount(stats.files)} files`;
        else if (scan) sumText = `Nothing selected · ${fmtBytes(scan.totalBytes || 0, 1)} available`;
        else if (scanError) sumText = 'Scan failed — try Rescan';
        if (summary) summary.textContent = sumText;

        const canRun = !scanning && !cleaning && Boolean(scan) && selected.size > 0;
        const runBtn = $('#st-clean-run');
        if (runBtn) {
          runBtn.disabled = !canRun;
          runBtn.classList.toggle('is-busy', cleaning);
          const ico = runBtn.querySelector('.ico');
          if (ico) ico.classList.toggle('spin', cleaning);
        }
        const runLabel = $('#st-clean-run-label');
        if (runLabel) {
          if (cleaning) runLabel.textContent = 'Removing…';
          else if (selected.size) runLabel.textContent = `Free up ${fmtBytes(stats.bytes, 1)}`;
          else runLabel.textContent = 'Free up space';
        }
        renderCleanProgress();
      }

      function updateRowLive(id) {
        const row = rowEl(id);
        if (!row) return;
        const info = rowInfo(id);
        if (!info) return;
        const sizeEl = row.querySelector('.clean-size');
        const filesEl = row.querySelector('.clean-files');
        if (sizeEl) sizeEl.textContent = info.bytes > 0 ? fmtBytes(info.bytes, 1) : (info.live ? '…' : fmtBytes(0, 1));
        if (filesEl) filesEl.textContent = info.live ? `${fmtCount(info.files)} files scanned…` : `${fmtCount(info.files)} files`;
        row.classList.toggle('scanning', info.live);
      }

      function markRowScanning(id) {
        const row = rowEl(id);
        if (!row) return;
        row.classList.add('scanning');
        const sizeEl = row.querySelector('.clean-size');
        const filesEl = row.querySelector('.clean-files');
        if (sizeEl) sizeEl.textContent = '…';
        if (filesEl) filesEl.textContent = 'Scanning…';
      }

      function highlightCleaning(currentId, index) {
        root.querySelectorAll('#st-clean-list .clean-row').forEach((row) => {
          const id = row.getAttribute('data-cat-row');
          const order = cleanOrder.indexOf(id);
          const isCurrent = id === currentId;
          const isDone = order >= 0 && order < index && !isCurrent;
          row.classList.toggle('cleaning', isCurrent);
          row.classList.toggle('cleaned', isDone);
        });
      }

      function onCleanProgress(p) {
        if (!alive || !p) return;
        if (p.phase === 'scan') {
          if (!scanning) return;
          scanProgress = p;
          const id = String(p.categoryId || '');
          if (p.status === 'start') {
            scanPartial[id] = { bytes: 0, files: 0, status: 'scanning', available: false, locations: [] };
            markRowScanning(id);
          } else if (p.status === 'update') {
            const prev = scanPartial[id] || { locations: [] };
            scanPartial[id] = {
              ...prev,
              bytes: Math.max(0, Number(p.bytes) || 0),
              files: Math.max(0, Number(p.files) || 0),
              status: 'scanning'
            };
            updateRowLive(id);
          } else if (p.status === 'done') {
            const bytes = Math.max(0, Number(p.bytes) || 0);
            const files = Math.max(0, Number(p.files) || 0);
            let locs = Array.isArray(p.locations) ? p.locations.slice() : [];
            if (!locs.length && id === 'recycle-bin') locs = ['Recycle Bin (all drives)'];
            scanPartial[id] = { bytes, files, status: 'done', available: bytes > 0 || files > 0, locations: locs };
            updateRowLive(id);
          }
          syncCleanControls();
        } else if (p.phase === 'delete') {
          if (!cleaning) return;
          cleanProgress = p;
          highlightCleaning(String(p.categoryId || ''), Number(p.index) || 0);
          syncCleanControls();
        }
      }

      async function startScan(force) {
        if (scanning || cleaning) return;
        if (!catalog || !catalog.length) return;
        if (!api.storageClean || typeof api.storageClean.scan !== 'function') return;
        scanning = true;
        scanError = '';
        scanProgress = null;
        scanPartial = {};
        renderCleanRows();
        syncCleanControls();
        let res = null;
        try {
          res = await api.storageClean.scan({ force: Boolean(force) });
        } catch (err) {
          scanError = String((err && err.message) || err);
        }
        if (!alive) return;
        scanning = false;
        scanProgress = null;
        scanPartial = {};
        if (res && res.ok) {
          scan = res;
          scanError = '';
          cleanedIds = new Set();
          const available = new Set((res.categories || []).filter((c) => c.available).map((c) => c.id));
          selected = new Set(Array.from(selected).filter((id) => available.has(id)));
        } else {
          scanError = (res && res.error) || scanError || 'The scan could not be completed.';
          ctx.toast(`Storage scan failed: ${scanError}`, 'err');
        }
        renderCleanRows();
        syncCleanControls();
      }

      function maybeAutoScan() {
        if (!alive || autoScanStarted) return;
        if (!visible || scanning || cleaning || scan) return;
        if (!catalog || !catalog.length) return;
        autoScanStarted = true;
        startScan(false);
      }

      function selectAllClean() {
        if (scanning || cleaning || !scan) return;
        (catalog || []).forEach((c) => {
          const info = rowInfo(c.id);
          if (info && info.available) selected.add(c.id);
        });
        syncCleanControls();
      }

      function clearCleanSelection() {
        if (scanning || cleaning) return;
        selected = new Set();
        syncCleanControls();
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

      async function loadCatalog() {
        if (!api.storageClean || typeof api.storageClean.catalog !== 'function') {
          catalog = [];
          renderCleanRows();
          syncCleanControls();
          return;
        }
        try {
          const list = await api.storageClean.catalog();
          if (!alive) return;
          catalog = Array.isArray(list) ? list.filter((c) => c && c.id) : [];
        } catch (_) {
          if (!alive) return;
          catalog = [];
        }
        renderCleanRows();
        syncCleanControls();
        maybeAutoScan();
      }

      async function runClean() {
        if (cleaning || scanning || !scan || !selected.size) return;
        if (!api.storageClean || typeof api.storageClean.run !== 'function') {
          ctx.toast('Storage cleanup is not available', 'err');
          return;
        }
        const picked = (catalog || []).filter((c) => selected.has(c.id));
        if (!picked.length) return;
        const details = picked.map((cat) => {
          const info = rowInfo(cat.id) || {};
          return {
            id: cat.id,
            label: cat.label || cat.id,
            bytes: Math.max(0, Number(info.bytes) || 0),
            files: Math.max(0, Number(info.files) || 0),
            locs: Array.isArray(info.locations) ? info.locations : []
          };
        });
        const totalBytes = details.reduce((sum, d) => sum + d.bytes, 0);
        const totalFiles = details.reduce((sum, d) => sum + d.files, 0);
        const hasRecycle = details.some((d) => d.id === 'recycle-bin');
        const confirmBody = `
          <p class="confirm-sub">Rigolume will permanently delete the following ${details.length === 1 ? 'item' : `${details.length} items`} — <b>${esc(fmtBytes(totalBytes, 1))}</b> across <b>${esc(fmtCount(totalFiles))}</b> files. This cannot be undone.</p>
          <ul class="confirm-list">
            ${details.map((d) => `
              <li>
                <div class="confirm-list-top"><b>${esc(d.label)}</b><span>${esc(fmtBytes(d.bytes, 1))} · ${esc(fmtCount(d.files))} files</span></div>
                ${d.locs.length ? `<div class="confirm-list-locs">${d.locs.map((l) => `<span class="mono">${esc(l)}</span>`).join('')}</div>` : '<div class="confirm-list-locs"><span class="mono">No resolved locations</span></div>'}
                ${d.id === 'recycle-bin' ? '<div class="confirm-warn">The Recycle Bin will be emptied permanently on every drive — deleted items cannot be restored.</div>' : ''}
              </li>`).join('')}
          </ul>
          <p class="confirm-note">Files currently in use or protected by Windows are skipped automatically. Windows may ask for administrator permission (UAC) only when needed.</p>
        `;
        const ok = await R.confirmDialog({
          title: hasRecycle ? 'Permanently delete selected items?' : (totalBytes > 0 ? `Free up ${fmtBytes(totalBytes, 1)}?` : 'Remove selected files?'),
          body: confirmBody,
          tone: 'danger',
          icon: hasRecycle ? 'alert' : 'trash',
          confirmLabel: totalBytes > 0 ? `Free up ${fmtBytes(totalBytes, 1)}` : 'Remove selected files',
          confirmIcon: 'trash',
          cancelLabel: 'Cancel'
        });
        if (!ok || !alive) return;

        const ids = details.map((d) => d.id);
        cleaning = true;
        cleanProgress = null;
        cleanOrder = ids.slice();
        cleanedIds = new Set();
        renderCleanRows();
        syncCleanControls();
        let res = null;
        try {
          res = await api.storageClean.run(ids);
        } catch (err) {
          if (!alive) return;
          cleaning = false;
          cleanProgress = null;
          cleanOrder = [];
          renderCleanRows();
          syncCleanControls();
          ctx.toast(`Cleanup failed: ${String((err && err.message) || err)}`, 'err');
          return;
        }
        if (!alive) return;
        cleaning = false;
        cleanProgress = null;
        cleanOrder = [];
        const finished = res && typeof res.freedBytes === 'number';
        const freed = finished ? Math.max(0, Number(res.freedBytes) || 0) : 0;
        const removed = finished ? Math.max(0, Number(res.removedFiles) || 0) : 0;
        const didWork = finished && (freed > 0 || removed > 0 || (Array.isArray(res.categories) && res.categories.length > 0));
        if (finished) {
          cleanedIds = new Set(ids);
          if (didWork) {
            selected = new Set();
            lastClean = { at: Date.now(), freedBytes: freed, removedFiles: removed, skippedFiles: Math.max(0, Number(res.skippedFiles) || 0) };
            if (scan && Array.isArray(scan.categories)) {
              scan.categories = scan.categories.map((cat) => {
                const detail = Array.isArray(res.categories) ? res.categories.find((x) => x && x.id === cat.id) : null;
                if (!detail) return cat;
                const bytes = Math.max(0, (Number(cat.bytes) || 0) - (Number(detail.freedBytes) || 0));
                const files = Math.max(0, (Number(cat.files) || 0) - (Number(detail.removedFiles) || 0));
                return { ...cat, bytes, files, available: bytes > 0 || files > 0 };
              });
              scan.totalBytes = scan.categories.reduce((sum, c) => sum + (Number(c.bytes) || 0), 0);
              scan.totalFiles = scan.categories.reduce((sum, c) => sum + (Number(c.files) || 0), 0);
            }
          }
          if (res.ok) {
            ctx.toast(freed > 0 || removed > 0 ? `Freed ${fmtBytes(freed, 1)} — ${fmtCount(removed)} files removed` : 'Cleanup finished — nothing needed removing', 'ok');
          } else if (freed > 0 || removed > 0) {
            ctx.toast(`Removed ${fmtBytes(freed, 1)} (${fmtCount(removed)} files), but some items failed: ${res.error || 'see details'}`, 'err');
          } else {
            ctx.toast(`Cleanup failed: ${res.error || (Array.isArray(res.errors) && res.errors[0]) || 'no items were removed'}`, 'err');
          }
        } else {
          cleanedIds = new Set();
          ctx.toast(`Cleanup failed: ${(res && res.error) || 'unknown error'}`, 'err');
        }
        renderCleanRows();
        syncCleanControls();
        if (didWork && alive) await startScan(true);
      }

      function onCleanClick(event) {
        const target = event.target && event.target.closest ? event.target : null;
        if (!target) return;
        if (target.closest('#st-clean-all')) { selectAllClean(); return; }
        if (target.closest('#st-clean-none')) { clearCleanSelection(); return; }
        if (target.closest('#st-clean-rescan')) { startScan(true); return; }
        if (target.closest('#st-clean-run')) { runClean(); }
      }

      function onCleanChange(event) {
        const input = event.target && event.target.closest ? event.target.closest('#st-clean-list input[data-cat]') : null;
        if (!input) return;
        const id = input.getAttribute('data-cat');
        if (!id) return;
        if (input.checked) selected.add(id);
        else selected.delete(id);
        const row = input.closest('.clean-row');
        if (row) row.classList.toggle('selected', input.checked);
        syncCleanControls();
      }

      root.addEventListener('click', onCleanClick);
      root.addEventListener('change', onCleanChange);
      if (api.storageClean && typeof api.storageClean.onProgress === 'function') {
        unsubClean = api.storageClean.onProgress(onCleanProgress);
      }
      renderCleanRows();
      syncCleanControls();
      loadCatalog();

      return {
        live,
        show() {
          visible = true;
          renderVolumes(state.live);
          maybeAutoScan();
        },
        hide() { visible = false; },
        destroy() {
          alive = false;
          if (typeof unsubClean === 'function') {
            try { unsubClean(); } catch (_) { /* ignore */ }
          }
          unsubClean = null;
          root.removeEventListener('click', onCleanClick);
          root.removeEventListener('change', onCleanChange);
          R.destroyCharts(root);
          root.innerHTML = '';
        }
      };
    }
  };
})();
