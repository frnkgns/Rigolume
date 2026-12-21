'use strict';

(function () {
  const R = window.Rigo;
  const { esc, icon, fmtPct } = R;

  const COLORS = ['#38d6ff', '#9b7bff', '#3ee6a8', '#ffc14d', '#ff6fd8'];

  function skeleton(lines) {
    return `<div class="skeleton">${lines.map((w) => `<div class="sk-line w${w}"></div>`).join('')}</div>`;
  }

  function rotationLabel(deg) {
    const d = ((Number(deg) || 0) % 360 + 360) % 360;
    if (d === 0) return 'Landscape';
    if (d === 180) return 'Upside down';
    if (d === 90) return 'Portrait';
    if (d === 270) return 'Portrait (flipped)';
    return `Rotated ${d}°`;
  }

  function normalizeFallback(list) {
    if (!Array.isArray(list)) return null;
    const displays = list.filter(Boolean).map((e, i) => {
      const scale = Number(e.scaleFactor) || 1;
      const b = (e.bounds && typeof e.bounds === 'object') ? e.bounds : {};
      const sz = (e.size && typeof e.size === 'object') ? e.size : {};
      const width = Math.max(1, Math.round((Number(sz.width) || Number(b.width) || 0) * scale));
      const height = Math.max(1, Math.round((Number(sz.height) || Number(b.height) || 0) * scale));
      const x = Math.round((Number(b.x) || 0) * scale);
      const y = Math.round((Number(b.y) || 0) * scale);
      const label = String(e.label || '').trim() || (e.internal ? 'Built-in display' : `Display ${i + 1}`);
      return {
        device: `electron:${e.id !== undefined ? e.id : i + 1}`,
        index: i + 1,
        label,
        description: e.internal ? 'Built-in display' : 'Display',
        primary: Boolean(e.primary),
        x,
        y,
        width,
        height,
        size: { width, height },
        refreshHz: Number.isFinite(Number(e.displayFrequency)) ? Number(e.displayFrequency) : null,
        bitsPerPixel: Number(e.colorDepth) || 32,
        rotation: Number(e.rotation) || 0,
        scaleFactor: scale,
        internal: Boolean(e.internal),
        colorDepth: Number(e.colorDepth) || 32,
        colorSpace: e.colorSpace || null,
        workArea: e.workArea || null,
        workAreaSize: e.workAreaSize || null,
        electronBounds: b && Number.isFinite(Number(b.width)) ? b : null,
        editable: false,
        source: 'electron'
      };
    }).filter((d) => d.width > 0 && d.height > 0);
    if (!displays.length) return null;
    if (!displays.some((d) => d.primary)) displays[0].primary = true;
    return {
      ok: true,
      source: 'electron',
      editable: false,
      displays,
      primary: displays.find((d) => d.primary).device,
      note: 'Layout editing is not available on this connection — showing the detected layout read-only.'
    };
  }

  function normalizeState(raw) {
    if (!raw) return null;
    if (Array.isArray(raw)) return normalizeFallback(raw);
    if (!raw.ok || !Array.isArray(raw.displays)) return null;
    const displays = raw.displays.filter(Boolean).map((d, i) => {
      const width = Math.max(1, Math.round(Number(d.width) || (d.size && Number(d.size.width)) || 0));
      const height = Math.max(1, Math.round(Number(d.height) || (d.size && Number(d.size.height)) || 0));
      const refresh = Number(d.refreshHz || d.displayFrequency);
      return {
        ...d,
        device: String(d.device || d.id || `display-${i + 1}`),
        index: Math.max(1, Math.round(Number(d.index) || (i + 1))),
        label: String(d.label || d.description || `Display ${i + 1}`),
        description: String(d.description || ''),
        primary: Boolean(d.primary),
        x: Math.round(Number(d.x) || 0),
        y: Math.round(Number(d.y) || 0),
        width,
        height,
        size: { width, height },
        refreshHz: Number.isFinite(refresh) && refresh > 0 ? refresh : null,
        bitsPerPixel: Number(d.bitsPerPixel) || Number(d.colorDepth) || 32,
        rotation: Number.isFinite(Number(d.rotation)) ? Number(d.rotation) : 0,
        scaleFactor: Number(d.scaleFactor) || 1,
        internal: Boolean(d.internal),
        colorDepth: Number(d.colorDepth) || Number(d.bitsPerPixel) || 32,
        colorSpace: d.colorSpace || null,
        workArea: d.workArea || null,
        workAreaSize: d.workAreaSize || null,
        electronBounds: d.electronBounds || null
      };
    }).filter((d) => d.width > 0 && d.height > 0);
    if (!displays.length) return null;
    if (!displays.some((d) => d.primary)) displays[0].primary = true;
    const editable = raw.editable !== false;
    return {
      ...raw,
      ok: true,
      source: raw.source || 'win32',
      editable,
      displays,
      primary: displays.find((d) => d.primary).device,
      note: raw.note || (editable ? '' : 'Layout changes are not available on this machine — showing the detected layout read-only.')
    };
  }

  R.pages.displays = {
    title: 'Displays',

    mount(root, ctx) {
      const { api, state } = ctx;
      let alive = true;
      let visible = false;
      let loading = false;
      let busyAction = '';
      let stateData = null;
      let layout = [];
      let baseline = [];
      let primaryDevice = null;
      let graphics = null;
      let viewInfo = null;
      let drag = null;
      let notice = { text: '', tone: '' };
      let noticeTimer = null;

      root.innerHTML = `
        <div class="page-head">
          <div>
            <div class="eyebrow">Hardware</div>
            <h1 class="page-title">Displays</h1>
            <p class="page-desc">Every screen attached to this PC — arrange them, choose the main display, and inspect resolution, scaling, panels and the graphics adapters behind them.</p>
          </div>
          <div class="page-head-side">
            <span class="chip" id="dp-summary">Scanning…</span>
            <button class="btn btn-ghost btn-sm" id="dp-refresh" type="button">${icon('refresh', 14)}<span>Refresh</span></button>
          </div>
        </div>

        <section class="grid cols-2">
          <div class="card span-2" id="dp-arr-card">
            <div class="card-head">
              <div>
                <div class="card-title">${icon('monitor', 16)}<span>Desktop arrangement</span></div>
                <div class="card-sub" id="dp-arr-sub">Drag displays to match your desk — use Make main to choose the main display</div>
              </div>
              <span class="chip chip-cyan" id="dp-arr-count">—</span>
            </div>
            <div class="arrange" id="dp-arrange"><div class="arrange-empty">Detecting displays…</div></div>
            <div class="arr-note" id="dp-arr-note" hidden></div>
            <div class="arr-tools">
              <div class="arr-status" id="dp-arr-status">Loading displays…</div>
              <div class="arr-actions">
                <button class="btn btn-ghost btn-xs" id="dp-identify" type="button">${icon('pin', 13)}<span>Identify</span></button>
                <button class="btn btn-ghost btn-xs" id="dp-reset" type="button" disabled>${icon('refresh', 13)}<span>Reset</span></button>
                <button class="btn btn-primary btn-xs" id="dp-apply" type="button" disabled>${icon('check', 13)}<span>Apply layout</span></button>
              </div>
            </div>
          </div>

          <div class="card span-2">
            <div class="card-head">
              <div>
                <div class="card-title">${icon('gpu', 16)}<span>Graphics adapters</span></div>
                <div class="card-sub" id="dp-adapter-sub">Hardware driving your screens</div>
              </div>
            </div>
            <div id="dp-adapters">${skeleton([60, 75, 45, 60])}</div>
          </div>
        </section>

        <div class="section-title">Display details <span class="count" id="dp-count">—</span></div>
        <section class="grid cols-2" id="dp-cards">
          <div class="card">${skeleton([45, 90, 75])}</div>
          <div class="card">${skeleton([45, 90, 75])}</div>
        </section>

        <div class="section-title">Connected panels <span class="count" id="dp-panel-count">—</span></div>
        <section class="card flush">
          <div class="table-wrap" id="dp-panels">${skeleton([60, 90, 75])}</div>
        </section>
      `;

      const $ = (sel) => root.querySelector(sel);

      /* ------------------------------------------------------------------ */
      /* Layout model                                                        */
      /* ------------------------------------------------------------------ */

      function editable() { return Boolean(stateData && stateData.editable); }
      function displayByDevice(device) { return stateData ? stateData.displays.find((d) => d.device === device) || null : null; }
      function layoutItem(device) { return layout.find((it) => it.device === device) || null; }

      function mainDevice() {
        const at = layout.filter((it) => it.x === 0 && it.y === 0);
        if (at.length === 1) return at[0].device;
        if (primaryDevice && layout.some((it) => it.device === primaryDevice)) return primaryDevice;
        return null;
      }

      function stagedDisplays() {
        const main = mainDevice();
        return (stateData ? stateData.displays : []).map((d) => {
          const it = layoutItem(d.device);
          return {
            ...d,
            x: it ? it.x : d.x,
            y: it ? it.y : d.y,
            width: it ? it.width : d.width,
            height: it ? it.height : d.height,
            primary: main === d.device
          };
        });
      }

      function validation() {
        if (!layout.length) return { ok: false, error: 'No displays detected.', primary: null };
        for (let i = 0; i < layout.length; i += 1) {
          const a = layout[i];
          for (let j = i + 1; j < layout.length; j += 1) {
            const b = layout[j];
            if (a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y) {
              return { ok: false, error: 'Displays cannot overlap — move them edge to edge.', primary: null };
            }
          }
        }
        const main = mainDevice();
        if (!main) {
          return { ok: false, error: 'Choose which display should be the main display.', primary: null };
        }
        return { ok: true, error: '', primary: main };
      }

      function isDirty() {
        if (!layout.length || layout.length !== baseline.length) return true;
        return layout.some((it) => {
          const b = baseline.find((x) => x.device === it.device);
          return !b || b.x !== it.x || b.y !== it.y || b.width !== it.width || b.height !== it.height;
        });
      }

      function setLayoutFromState(st) {
        stopDrag();
        stateData = st;
        layout = st ? st.displays.map((d) => ({ device: d.device, x: d.x, y: d.y, width: d.width, height: d.height })) : [];
        baseline = layout.map((it) => ({ ...it }));
        const fromState = st && st.primary ? st.primary : (st ? (st.displays.find((d) => d.primary) || {}).device || null : null);
        primaryDevice = fromState && layout.some((it) => it.device === fromState) ? fromState : null;
      }

      /* ------------------------------------------------------------------ */
      /* Rendering                                                           */
      /* ------------------------------------------------------------------ */

      function renderArrangement() {
        stopDrag();
        const holder = $('#dp-arrange');
        if (!holder) return;
        const displays = stagedDisplays();
        if (!displays.length) {
          holder.className = 'arrange readonly';
          holder.innerHTML = '<div class="arrange-empty">Display layout is unavailable.</div>';
          viewInfo = null;
          return;
        }
        const canEdit = editable() && !busyAction;
        holder.className = `arrange ${canEdit ? 'editable' : 'readonly'}`;
        const W = holder.clientWidth;
        const H = holder.clientHeight;
        if (W < 10 || H < 10) { viewInfo = null; return; }
        const minX = Math.min(...displays.map((d) => d.x));
        const minY = Math.min(...displays.map((d) => d.y));
        const maxX = Math.max(...displays.map((d) => d.x + d.width));
        const maxY = Math.max(...displays.map((d) => d.y + d.height));
        const maxW = Math.max(...displays.map((d) => d.width));
        const maxH = Math.max(...displays.map((d) => d.height));
        // Reserve one display of drag space on every side so a screen can be
        // moved above, below, or past another instead of being pinned to the
        // edges of the fitted layout.
        const roomX = maxW;
        const roomY = maxH;
        const boundsMinX = minX - roomX;
        const boundsMinY = minY - roomY;
        const vw = (maxX - minX) + roomX * 2;
        const vh = (maxY - minY) + roomY * 2;
        const pad = 18;
        const scale = Math.max(0.0001, Math.min((W - pad * 2) / vw, (H - pad * 2) / vh));
        const ox = (W - vw * scale) / 2;
        const oy = (H - vh * scale) / 2;
        viewInfo = { W, H, scale, ox, oy, minX: boundsMinX, minY: boundsMinY, vw, vh };
        const main = mainDevice();
        holder.innerHTML = displays.map((d, i) => {
          const color = COLORS[i % COLORS.length];
          const left = ox + (d.x - boundsMinX) * scale;
          const top = oy + (d.y - boundsMinY) * scale;
          const w = d.width * scale;
          const h = d.height * scale;
          const compact = h < 74 || w < 112;
          const isMain = main === d.device;
          const chips = [
            isMain ? '<span class="chip">MAIN</span>' : '',
            d.internal ? '<span class="chip">INTERNAL</span>' : ''
          ].filter(Boolean).join('');
          return `
            <div class="disp-box${isMain ? ' main' : ''}" data-device="${esc(d.device)}" style="--c:${color};left:${left.toFixed(1)}px;top:${top.toFixed(1)}px;width:${w.toFixed(1)}px;height:${h.toFixed(1)}px" title="${esc(d.label)} · ${d.width}×${d.height} at ${d.x},${d.y}">
              <span class="db-pos">${d.index}</span>
              <span class="db-name">${esc(d.label)}</span>
              <span class="db-res">${d.width} × ${d.height}${!compact && d.scaleFactor ? ` · ${Math.round(d.scaleFactor * 100)}%` : ''}</span>
              ${!compact && chips ? `<span class="db-badges">${chips}</span>` : ''}
            </div>`;
        }).join('');
      }

      function renderAdapters() {
        const holder = $('#dp-adapters');
        if (!holder) return;
        if (!graphics) {
          holder.innerHTML = '<div class="empty">Graphics adapter details are unavailable.</div>';
          return;
        }
        const controllers = graphics.controllers || [];
        const live = state.live;
        const g = live && live.gpu;
        if (!controllers.length) {
          holder.innerHTML = '<div class="empty"><b>No graphics adapters reported</b>Windows did not return any display controllers.</div>';
          return;
        }
        holder.innerHTML = controllers.map((c, i) => {
          const rows = [
            ['Model', esc(R.cleanText(c.model) || 'Unknown adapter')],
            ['Vendor', esc(R.cleanText(c.vendor) || '—')],
            ['Bus', esc([c.bus, c.busAddress].filter(Boolean).join(' · ') || '—')],
            ['Memory', c.vramDynamic ? 'Dynamic — shared system memory' : (c.vram ? `${c.vram} MB dedicated` : 'Not reported')],
            c.driverVersion ? ['Driver', esc(c.driverVersion)] : null
          ].filter(Boolean);
          if (i === 0 && g) {
            rows.push(['Live engine load', esc(fmtPct(g.util, 0))]);
            rows.push(['Shared memory in use', esc(R.fmtBytes(g.sharedBytes, 1)) + (g.dedicatedBytes > 0 ? ` · ${esc(R.fmtBytes(g.dedicatedBytes, 1))} dedicated` : '')]);
          }
          return `<div class="info-list">${rows.map(([k, v]) => `<div class="info-row"><span class="info-k">${esc(k)}</span><span class="info-v">${v}</span></div>`).join('')}</div>`;
        }).join('<div style="height:12px;border-top:1px solid var(--line);margin:12px 0 0"></div>');
        const sub = $('#dp-adapter-sub');
        if (sub) sub.textContent = `${controllers.length} adapter${controllers.length > 1 ? 's' : ''} · live counters from Windows`;
      }

      function spec(k, v, sub) {
        return `<div class="spec"><div class="spec-k">${esc(k)}</div><div class="spec-v">${v}${sub ? `<small>${sub}</small>` : ''}</div></div>`;
      }

      function matchPanel(display, used) {
        const panels = (graphics && graphics.displays) || [];
        const w = display.width;
        const h = display.height;
        let panel = panels.find((p) => !used.has(p) && p.currentResX === w && p.currentResY === h);
        if (!panel) panel = panels.find((p) => !used.has(p) && p.resolutionX === w && p.resolutionY === h);
        if (!panel) panel = panels.find((p) => !used.has(p) && p.builtin === Boolean(display.internal));
        if (panel) used.add(panel);
        return panel || null;
      }

      function panelInches(panel) {
        if (!panel || !panel.sizeX || !panel.sizeY) return null;
        return Math.round(Math.hypot(panel.sizeX, panel.sizeY) / 2.54);
      }

      function renderCards() {
        const holder = $('#dp-cards');
        if (!holder) return;
        const displays = stagedDisplays();
        if (!displays.length) {
          holder.innerHTML = '<div class="card"><div class="empty">No active displays were found.</div></div>';
          const count = $('#dp-count');
          if (count) count.textContent = '0';
          return;
        }
        const used = new Set();
        const matched = displays.map((d) => matchPanel(d, used));
        const primary = mainDevice();
        const canEdit = editable();
        holder.innerHTML = displays.map((d, i) => {
          const panel = matched[i];
          const color = COLORS[i % COLORS.length];
          const refresh = d.refreshHz || (panel && panel.currentRefreshRate) || null;
          const inches = panelInches(panel);
          const colorSpace = d.colorSpace ? (d.colorSpace === 'srgb' ? 'sRGB' : String(d.colorSpace).toUpperCase()) : 'Standard';
          const isMain = primary === d.device;
          const chips = [
            isMain ? '<span class="chip chip-cyan">Main display</span>' : '',
            (d.internal || (panel && panel.builtin)) ? '<span class="chip chip-violet">Built-in</span>' : '',
            panel && panel.connection ? `<span class="chip">${esc(R.cleanText(panel.connection))}</span>` : ''
          ].filter(Boolean).join('');
          const mainBtn = canEdit
            ? `<button class="btn ${isMain ? 'btn-ghost' : 'btn-primary'} btn-xs disp-main-btn" type="button" data-main="${esc(d.device)}" ${isMain || busyAction ? 'disabled' : ''} title="${isMain ? 'This is already the main display' : 'Make this display the main display (moves it to 0, 0)'}">${icon(isMain ? 'check' : 'monitor', 12)}<span>${isMain ? 'Main display' : 'Make main'}</span></button>`
            : '';
          const native = panel && (panel.resolutionX !== d.width || panel.resolutionY !== d.height)
            ? `panel native ${panel.resolutionX} × ${panel.resolutionY}`
            : rotationLabel(d.rotation);
          const scalePct = Math.round((Number(d.scaleFactor) || 1) * 100);
          const work = d.workAreaSize && Number.isFinite(Number(d.workAreaSize.width))
            ? `work area ${d.workAreaSize.width} × ${d.workAreaSize.height}`
            : '';
          return `
            <div class="card${isMain ? ' disp-main-card' : ''}" style="--c:${color}">
              <div class="disp-head">
                <span class="disp-ico">${icon('monitor', 19)}</span>
                <div class="grow">
                  <div class="disp-name ellipsis">${esc(d.label || `Display ${d.index}`)}</div>
                  <div class="disp-sub ellipsis">${esc(panel ? (R.cleanText(panel.model) || 'Generic panel') : (d.internal ? 'Internal display' : (d.description || 'Display')))}${panel && panel.vendor ? ` · ${esc(R.cleanText(panel.vendor))}` : ''}</div>
                </div>
                <div class="disp-chips">${chips}${mainBtn}</div>
              </div>
              <div class="spec-grid">
                ${spec('Resolution', `${d.width} × ${d.height}`, esc(native))}
                ${spec('Refresh rate', refresh ? `${Math.round(Number(refresh))} Hz` : '—', refresh ? 'reported' : 'not reported')}
                ${spec('Scaling', `${scalePct}%`, esc(rotationLabel(d.rotation)))}
                ${spec('Color', `${d.bitsPerPixel || d.colorDepth || 32}-bit`, esc(colorSpace))}
                ${spec('Panel size', inches ? `~${inches}″` : '—', panel && panel.sizeX && panel.sizeY ? `${panel.sizeX} × ${panel.sizeY} cm` : 'not reported')}
                ${spec('Position', `${d.x}, ${d.y}`, work)}
              </div>
            </div>`;
        }).join('');
        const count = $('#dp-count');
        if (count) count.textContent = String(displays.length);
      }

      function renderPanels() {
        const holder = $('#dp-panels');
        if (!holder) return;
        const panels = (graphics && graphics.displays) || [];
        const count = $('#dp-panel-count');
        if (count) count.textContent = graphics ? String(panels.length) : '…';
        if (!graphics) {
          holder.innerHTML = '<div class="empty">Panel information is unavailable.</div>';
          return;
        }
        if (!panels.length) {
          holder.innerHTML = '<div class="empty"><b>No panel details reported</b>Laptop panels and some monitors do not expose EDID data.</div>';
          return;
        }
        holder.innerHTML = `
          <table class="tbl">
            <thead><tr><th>Panel</th><th>Vendor</th><th>Resolution</th><th>Refresh</th><th>Size</th><th>Connection</th><th>Year</th></tr></thead>
            <tbody>
              ${panels.map((p) => {
                const inches = panelInches(p);
                return `
                <tr>
                  <td><div class="cell-main">${esc(R.cleanText(p.model) || 'Unknown panel')}</div><div class="cell-sub">${esc(p.deviceName || p.displayId || '')}</div></td>
                  <td>${esc(R.cleanText(p.vendor) || '—')}${p.builtin ? ' <span class="chip chip-xs chip-violet">Built-in</span>' : ''}</td>
                  <td class="num">${p.currentResX || p.resolutionX || '—'} × ${p.currentResY || p.resolutionY || '—'}</td>
                  <td class="num">${p.currentRefreshRate ? `${Math.round(p.currentRefreshRate)} Hz` : '—'}</td>
                  <td class="num">${inches ? `~${inches}″` : (p.sizeX && p.sizeY ? `${p.sizeX}×${p.sizeY} cm` : '—')}</td>
                  <td>${esc(R.cleanText(p.connection) || '—')}</td>
                  <td class="num">${p.productionYear || '—'}</td>
                </tr>`;
              }).join('')}
            </tbody>
          </table>`;
      }

      function renderSummary() {
        const chip = $('#dp-summary');
        const arr = $('#dp-arr-count');
        const displays = stagedDisplays();
        if (arr) arr.textContent = displays.length ? `${displays.length} screen${displays.length > 1 ? 's' : ''}` : '—';
        if (!chip) return;
        if (!displays.length) {
          chip.textContent = loading ? 'Scanning…' : 'No displays';
          return;
        }
        chip.textContent = displays.map((d) => `${d.width}×${d.height}`).join(' + ');
      }

      function updateArrangeControls() {
        const statusEl = $('#dp-arr-status');
        const applyBtn = $('#dp-apply');
        const resetBtn = $('#dp-reset');
        const identifyBtn = $('#dp-identify');
        const sub = $('#dp-arr-sub');
        const noteEl = $('#dp-arr-note');
        const note = stateData && stateData.note ? String(stateData.note) : '';
        if (noteEl) {
          noteEl.hidden = !note;
          if (noteEl.textContent !== note) noteEl.textContent = note;
        }
        if (sub) {
          sub.textContent = editable()
            ? 'Drag displays to match your desk — use Make main to choose the main display'
            : 'Detected desktop layout as Windows sees it';
        }
        const canEdit = editable();
        const check = validation();
        const dirty = isDirty();
        const busy = Boolean(busyAction);
        if (applyBtn) {
          const applyBusy = busyAction === 'apply';
          applyBtn.disabled = !canEdit || busy || !dirty || !check.ok || loading;
          applyBtn.classList.toggle('is-busy', applyBusy);
          const label = applyBtn.querySelector('span');
          if (label) label.textContent = applyBusy ? 'Applying…' : 'Apply layout';
          const ico = applyBtn.querySelector('.ico');
          if (ico) ico.classList.toggle('spin', applyBusy);
        }
        if (resetBtn) {
          resetBtn.disabled = !canEdit || busy || !dirty || loading;
          const ico = resetBtn.querySelector('.ico');
          if (ico) ico.classList.remove('spin');
        }
        if (identifyBtn) {
          const idBusy = busyAction === 'identify';
          identifyBtn.disabled = !stateData || busy || loading;
          identifyBtn.classList.toggle('is-busy', idBusy);
          const label = identifyBtn.querySelector('span');
          if (label) label.textContent = idBusy ? 'Showing…' : 'Identify';
          const ico = identifyBtn.querySelector('.ico');
          if (ico) ico.classList.toggle('spin', idBusy);
        }
        if (!statusEl) return;
        let text;
        let cls = 'arr-status';
        if (notice.text) {
          text = notice.text;
          if (notice.tone) cls += ` ${notice.tone}`;
        } else if (loading && !stateData) {
          text = 'Loading displays…';
        } else if (!stateData) {
          text = 'Display layout is unavailable.';
          cls += ' warn';
        } else if (!canEdit) {
          text = 'Read-only layout — arranging displays is not available on this machine.';
        } else if (!check.ok) {
          text = check.error;
          cls += ' warn';
        } else if (dirty) {
          const main = displayByDevice(check.primary);
          const staysMain = Boolean(stateData && stateData.primary === check.primary);
          text = `Unsaved changes${main ? ` · ${main.label} ${staysMain ? 'stays' : 'will become'} the main display` : ''}. Apply to update Windows.`;
          cls += ' ok';
        } else {
          text = 'Drag a display to rearrange it, or use Make main below. Displays cannot overlap.';
        }
        statusEl.className = cls;
        if (statusEl.textContent !== text) statusEl.textContent = text;
      }

      function renderAll() {
        renderSummary();
        renderArrangement();
        renderCards();
        renderAdapters();
        renderPanels();
        updateArrangeControls();
      }

      function setNotice(text, tone, ms) {
        if (noticeTimer) {
          clearTimeout(noticeTimer);
          noticeTimer = null;
        }
        notice = { text: text || '', tone: tone || '' };
        if (text && ms > 0) {
          noticeTimer = setTimeout(() => {
            noticeTimer = null;
            if (!alive) return;
            notice = { text: '', tone: '' };
            updateArrangeControls();
          }, ms);
        }
        updateArrangeControls();
      }

      /* ------------------------------------------------------------------ */
      /* Dragging displays                                                   */
      /* ------------------------------------------------------------------ */

      function snapEdge(pos, size, others) {
        if (!viewInfo || !others.length) return { value: pos, snapped: false };
        const threshold = Math.max(6, Math.min(64, 10 / viewInfo.scale));
        let best = null;
        for (const o of others) {
          for (const cand of [o.start, o.end, o.start - size, o.end - size]) {
            const delta = cand - pos;
            if (Math.abs(delta) <= threshold && (best === null || Math.abs(delta) < Math.abs(best))) best = delta;
          }
        }
        if (best === null) return { value: pos, snapped: false };
        return { value: pos + best, snapped: true };
      }

      function overlapAt(device, x, y, width, height) {
        for (const it of layout) {
          if (it.device === device) continue;
          if (x < it.x + it.width && x + width > it.x && y < it.y + it.height && y + height > it.y) return it;
        }
        return null;
      }

      function clampPosition(x, y, width, height, v) {
        const wCss = width * v.scale;
        const hCss = height * v.scale;
        const minNx = Math.ceil(v.minX + (2 - v.ox) / v.scale);
        const maxNx = Math.floor(v.minX + (v.W - 2 - v.ox - wCss) / v.scale);
        const minNy = Math.ceil(v.minY + (2 - v.oy) / v.scale);
        const maxNy = Math.floor(v.minY + (v.H - 2 - v.oy - hCss) / v.scale);
        return {
          x: maxNx >= minNx ? Math.min(maxNx, Math.max(minNx, x)) : x,
          y: maxNy >= minNy ? Math.min(maxNy, Math.max(minNy, y)) : y
        };
      }

      // When a dragged display would overlap another, slide it to the nearest
      // free side instead of rejecting the drop. Moving down past the middle of
      // another screen lands underneath it, moving up lands above it, etc.
      function resolveOverlap(device, nx, ny, width, height, v, others) {
        const hit = overlapAt(device, nx, ny, width, height);
        if (!hit) return { x: nx, y: ny, adjusted: false };
        const dx = (nx + width / 2) - (hit.x + hit.width / 2);
        const dy = (ny + height / 2) - (hit.y + hit.height / 2);
        const sides = Math.abs(dy) >= Math.abs(dx)
          ? (dy >= 0 ? ['below', 'above', 'left', 'right'] : ['above', 'below', 'left', 'right'])
          : (dx >= 0 ? ['right', 'left', 'below', 'above'] : ['left', 'right', 'below', 'above']);
        const xEdges = others.map((it) => ({ start: it.x, end: it.x + it.width }));
        const yEdges = others.map((it) => ({ start: it.y, end: it.y + it.height }));
        const candidates = [];
        for (const side of sides) {
          let cx = nx;
          let cy = ny;
          if (side === 'below') cy = hit.y + hit.height;
          else if (side === 'above') cy = hit.y - height;
          else if (side === 'right') cx = hit.x + hit.width;
          else cx = hit.x - width;
          const clamped = clampPosition(cx, cy, width, height, v);
          const xSnap = snapEdge(clamped.x, width, xEdges);
          const ySnap = snapEdge(clamped.y, height, yEdges);
          candidates.push({ x: clampPosition(xSnap.value, clamped.y, width, height, v).x, y: clamped.y });
          candidates.push({ x: clamped.x, y: clampPosition(clamped.x, ySnap.value, width, height, v).y });
          candidates.push({ x: clamped.x, y: clamped.y });
        }
        for (const c of candidates) {
          if (!overlapAt(device, c.x, c.y, width, height)) return { x: c.x, y: c.y, adjusted: true };
        }
        return { x: nx, y: ny, adjusted: false };
      }

      function stopDrag() {
        if (!drag) return;
        const current = drag;
        drag = null;
        window.removeEventListener('pointermove', onDragMove);
        window.removeEventListener('pointerup', onDragEnd);
        window.removeEventListener('pointercancel', onDragEnd);
        try {
          if (current.box) current.box.classList.remove('dragging');
          if (current.box && current.box.hasPointerCapture && current.box.hasPointerCapture(current.pointerId)) {
            current.box.releasePointerCapture(current.pointerId);
          }
        } catch (_) { /* ignore */ }
        const holder = $('#dp-arrange');
        if (holder) holder.classList.remove('is-dragging');
      }

      function onDragMove(event) {
        if (!drag || event.pointerId !== drag.pointerId) return;
        const distX = event.clientX - drag.startX;
        const distY = event.clientY - drag.startY;
        if (!drag.moved && Math.abs(distX) < 3 && Math.abs(distY) < 3) return;
        drag.moved = true;
        const v = drag.view;
        let nx = Math.round(drag.origX + distX / v.scale);
        let ny = Math.round(drag.origY + distY / v.scale);
        const clamped = clampPosition(nx, ny, drag.width, drag.height, v);
        nx = clamped.x;
        ny = clamped.y;
        const others = layout.filter((it) => it.device !== drag.device);
        const sx = snapEdge(nx, drag.width, others.map((it) => ({ start: it.x, end: it.x + it.width })));
        const sy = snapEdge(ny, drag.height, others.map((it) => ({ start: it.y, end: it.y + it.height })));
        nx = sx.value;
        ny = sy.value;
        const resolved = resolveOverlap(drag.device, nx, ny, drag.width, drag.height, v, others);
        nx = resolved.x;
        ny = resolved.y;
        const snapped = sx.snapped || sy.snapped || resolved.adjusted;
        const hit = overlapAt(drag.device, nx, ny, drag.width, drag.height);
        drag.currentX = nx;
        drag.currentY = ny;
        drag.invalid = Boolean(hit);
        drag.hitLabel = hit ? ((displayByDevice(hit.device) || {}).label || 'another display') : '';
        const left = v.ox + (nx - v.minX) * v.scale;
        const top = v.oy + (ny - v.minY) * v.scale;
        const box = drag.box;
        if (box) {
          box.style.left = `${left.toFixed(1)}px`;
          box.style.top = `${top.toFixed(1)}px`;
          box.classList.toggle('invalid', drag.invalid);
          box.classList.toggle('snapped', !drag.invalid && snapped);
        }
        const statusEl = $('#dp-arr-status');
        if (statusEl) {
          const label = (displayByDevice(drag.device) || {}).label || 'Display';
          if (drag.invalid) {
            statusEl.textContent = `Overlaps ${drag.hitLabel} — release to return to the last valid position.`;
            statusEl.className = 'arr-status warn';
          } else {
            statusEl.textContent = `${label} → ${nx}, ${ny}${snapped ? ' · snapped to edge' : ''}`;
            statusEl.className = 'arr-status ok';
          }
        }
      }

      function onDragEnd(event) {
        if (!drag || event.pointerId !== drag.pointerId) return;
        const d = drag;
        stopDrag();
        if (d.box) d.box.classList.remove('dragging', 'invalid', 'snapped');
        if (d.moved && !d.invalid && (d.currentX !== d.origX || d.currentY !== d.origY)) {
          const item = layoutItem(d.device);
          if (item) {
            item.x = d.currentX;
            item.y = d.currentY;
          }
          if (noticeTimer) {
            clearTimeout(noticeTimer);
            noticeTimer = null;
          }
          notice = { text: '', tone: '' };
        } else if (d.moved && d.invalid) {
          ctx.toast('Displays cannot overlap — position reverted', 'info');
        }
        renderArrangement();
        renderCards();
        updateArrangeControls();
      }

      function onDragStart(event, box) {
        if (!editable() || busyAction || loading || !viewInfo) return;
        if (event.button !== undefined && event.button !== 0) return;
        const device = box.getAttribute('data-device');
        const item = layoutItem(device);
        const display = displayByDevice(device);
        if (!item || !display) return;
        event.preventDefault();
        stopDrag();
        drag = {
          device,
          box,
          pointerId: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          origX: item.x,
          origY: item.y,
          currentX: item.x,
          currentY: item.y,
          width: item.width,
          height: item.height,
          moved: false,
          invalid: false,
          hitLabel: '',
          view: { ...viewInfo }
        };
        box.classList.add('dragging');
        const holder = $('#dp-arrange');
        if (holder) holder.classList.add('is-dragging');
        try { box.setPointerCapture(event.pointerId); } catch (_) { /* ignore */ }
        window.addEventListener('pointermove', onDragMove);
        window.addEventListener('pointerup', onDragEnd);
        window.addEventListener('pointercancel', onDragEnd);
      }

      /* ------------------------------------------------------------------ */
      /* Actions                                                             */
      /* ------------------------------------------------------------------ */

      async function applyLayout() {
        if (busyAction || loading) return;
        const check = validation();
        if (!editable() || !check.ok || !isDirty()) return;
        const primary = check.primary;
        const mainItem = layoutItem(primary);
        // Windows requires the main display at (0, 0). Keep the chosen main
        // display and shift the whole arrangement so it lands there, which
        // lets the user drag any screen (including the main one) and apply.
        const dx = mainItem ? mainItem.x : 0;
        const dy = mainItem ? mainItem.y : 0;
        const payload = layout.map((it) => ({
          device: it.device,
          x: it.x - dx,
          y: it.y - dy,
          width: it.width,
          height: it.height,
          primary: it.device === primary
        }));
        busyAction = 'apply';
        notice = { text: '', tone: '' };
        if (noticeTimer) { clearTimeout(noticeTimer); noticeTimer = null; }
        updateArrangeControls();
        renderArrangement();
        renderCards();
        updateArrangeControls();
        try {
          const res = await api.displays.apply(payload);
          if (!alive) return;
          busyAction = '';
          if (res && res.ok) {
            let nextState = null;
            if (res.state) nextState = normalizeState(res.state);
            if (!nextState && stateData) {
              const nextDisplays = stateData.displays.map((d) => {
                const it = layoutItem(d.device);
                return it
                  ? { ...d, x: it.x - dx, y: it.y - dy, primary: d.device === primary }
                  : d;
              });
              nextState = { ...stateData, displays: nextDisplays, primary };
            }
            if (nextState) setLayoutFromState(nextState);
            const main = displayByDevice(primary);
            ctx.toast(`Display layout applied — ${main ? main.label : 'new layout'} is now the main display`, 'ok');
            setNotice(`Layout applied — ${main ? main.label : 'the selected display'} is now the main display.`, 'ok', 5000);
          } else {
            const errMsg = (res && res.error) || 'Windows rejected the display layout.';
            if (res && res.state) {
              const st = normalizeState(res.state);
              if (st) setLayoutFromState(st);
            }
            ctx.toast(`Could not apply layout: ${errMsg}`, 'err');
            setNotice(`Could not apply the layout: ${errMsg}`, 'warn', 7000);
          }
        } catch (err) {
          if (!alive) return;
          busyAction = '';
          const errMsg = String((err && err.message) || err);
          ctx.toast(`Could not apply layout: ${errMsg}`, 'err');
          setNotice(`Could not apply the layout: ${errMsg}`, 'warn', 7000);
        }
        renderAll();
      }

      function resetLayout() {
        if (busyAction || loading || !isDirty()) return;
        if (noticeTimer) { clearTimeout(noticeTimer); noticeTimer = null; }
        notice = { text: '', tone: '' };
        layout = baseline.map((it) => ({ ...it }));
        primaryDevice = stateData && stateData.primary ? stateData.primary : (baseline.find((it) => it.x === 0 && it.y === 0) || {}).device || null;
        stopDrag();
        renderAll();
      }

      async function identify() {
        if (busyAction || loading) return;
        if (!api.displays || typeof api.displays.identify !== 'function') {
          ctx.toast('Display identify is not available', 'err');
          return;
        }
        busyAction = 'identify';
        updateArrangeControls();
        try {
          const res = await api.displays.identify();
          if (!alive) return;
          busyAction = '';
          if (res && res.ok) {
            ctx.toast(`Showing labels on ${res.count || 0} display${res.count === 1 ? '' : 's'}`, 'ok');
            setNotice('Display numbers are flashing on each screen for a few seconds.', 'ok', 3600);
          } else {
            ctx.toast((res && res.error) || 'Could not identify the displays', 'err');
          }
        } catch (err) {
          if (!alive) return;
          busyAction = '';
          ctx.toast(`Could not identify displays: ${String((err && err.message) || err)}`, 'err');
        }
        updateArrangeControls();
      }

      function makeMain(device) {
        if (!editable() || busyAction || loading) return;
        const item = layoutItem(device);
        if (!item) return;
        if (item.x === 0 && item.y === 0) return;
        const dx = item.x;
        const dy = item.y;
        layout = layout.map((it) => ({ ...it, x: it.x - dx, y: it.y - dy }));
        primaryDevice = device;
        if (noticeTimer) { clearTimeout(noticeTimer); noticeTimer = null; }
        notice = { text: '', tone: '' };
        renderAll();
      }

      /* ------------------------------------------------------------------ */
      /* Loading                                                             */
      /* ------------------------------------------------------------------ */

      async function loadAll(btn, force) {
        if (loading) return;
        loading = true;
        if (btn) {
          btn.classList.add('is-busy');
          const ico = btn.querySelector('.ico');
          if (ico) ico.classList.add('spin');
        }
        updateArrangeControls();
        try {
          const [stateRes, gfxRes] = await Promise.allSettled([
            api.displays && typeof api.displays.state === 'function'
              ? api.displays.state(Boolean(force))
              : Promise.reject(new Error('Display state API unavailable')),
            ctx.getGraphics(false)
          ]);
          let raw = stateRes.status === 'fulfilled' ? stateRes.value : null;
          if (!raw) {
            try { raw = await api.sys.displays(); } catch (_) { raw = null; }
          }
          if (!alive) return;
          const st = normalizeState(raw);
          if (st) setLayoutFromState(st);
          else if (!stateData) setLayoutFromState(null);
          if (gfxRes.status === 'fulfilled' && gfxRes.value) graphics = gfxRes.value;
          loading = false;
          renderAll();
          if (force) {
            if (st) ctx.toast('Display information refreshed', 'ok');
            else ctx.toast('Display information refreshed — layout data unavailable', 'info');
          }
        } catch (err) {
          if (!alive) return;
          loading = false;
          renderAll();
          if (force) ctx.toast('Could not refresh displays', 'err');
        } finally {
          loading = false;
          if (btn) {
            btn.classList.remove('is-busy');
            const ico = btn.querySelector('.ico');
            if (ico) ico.classList.remove('spin');
          }
        }
      }

      const onResize = () => {
        if (!alive || !visible || loading) return;
        if (drag) stopDrag();
        renderArrangement();
      };

      const onPointerDown = (event) => {
        const box = event.target && event.target.closest ? event.target.closest('#dp-arrange .disp-box') : null;
        if (box) onDragStart(event, box);
      };

      const onClick = (event) => {
        const target = event.target && event.target.closest ? event.target : null;
        if (!target) return;
        if (target.closest('#dp-refresh')) { loadAll(target.closest('#dp-refresh'), true); return; }
        if (target.closest('#dp-apply')) { applyLayout(); return; }
        if (target.closest('#dp-reset')) { resetLayout(); return; }
        if (target.closest('#dp-identify')) { identify(); return; }
        const mainBtn = target.closest('[data-main]');
        if (mainBtn) makeMain(mainBtn.getAttribute('data-main'));
      };

      window.addEventListener('resize', onResize);
      root.addEventListener('click', onClick);
      root.addEventListener('pointerdown', onPointerDown);

      loadAll(null, false);

      return {
        live() {
          if (!alive) return;
          renderAdapters();
        },
        show() {
          visible = true;
          if (stateData && !loading) {
            renderArrangement();
            updateArrangeControls();
          }
        },
        hide() {
          visible = false;
          stopDrag();
        },
        destroy() {
          alive = false;
          visible = false;
          stopDrag();
          if (noticeTimer) clearTimeout(noticeTimer);
          window.removeEventListener('resize', onResize);
          root.removeEventListener('click', onClick);
          root.removeEventListener('pointerdown', onPointerDown);
          root.innerHTML = '';
        }
      };
    }
  };
})();
