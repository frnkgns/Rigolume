'use strict';

(function () {
  const R = window.Rigo;
  const { esc, icon, fmtPct, fmtBytes, clamp } = R;

  const COLORS = ['#38d6ff', '#9b7bff', '#3ee6a8', '#ffc14d', '#ff6fd8'];

  function skeleton(lines) {
    return `<div class="skeleton">${lines.map((w) => `<div class="sk-line w${w}"></div>`).join('')}</div>`;
  }

  function rotationLabel(deg) {
    const d = Number(deg) || 0;
    if (d === 0) return 'Landscape';
    if (d === 180) return 'Upside down';
    return `Rotated ${d}°`;
  }

  R.pages.displays = {
    title: 'Displays',

    mount(root, ctx) {
      const { api, state } = ctx;
      let alive = true;
      let visible = false;
      let screens = [];
      let graphics = null;
      let loading = true;

      root.innerHTML = `
        <div class="page-head">
          <div>
            <div class="eyebrow">Hardware</div>
            <h1 class="page-title">Displays</h1>
            <p class="page-desc">Every screen attached to this PC — resolution, layout, scaling, panels and the graphics adapters behind them.</p>
          </div>
          <div class="page-head-side">
            <span class="chip" id="dp-summary">Scanning…</span>
            <button class="btn btn-ghost btn-sm" id="dp-refresh" type="button">${icon('refresh', 14)}<span>Refresh</span></button>
          </div>
        </div>

        <section class="grid cols-2">
          <div class="card">
            <div class="card-head">
              <div>
                <div class="card-title">${icon('monitor', 16)}<span>Desktop arrangement</span></div>
                <div class="card-sub">Virtual desktop layout as Windows sees it</div>
              </div>
              <span class="chip chip-cyan" id="dp-arr-count">—</span>
            </div>
            <div class="arrange" id="dp-arrange"><div class="arrange-empty">Detecting displays…</div></div>
          </div>

          <div class="card">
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

      function matchPanel(display, used) {
        const panels = (graphics && graphics.displays) || [];
        const w = display.size.width;
        const h = display.size.height;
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

      function renderArrangement() {
        const holder = $('#dp-arrange');
        if (!holder) return;
        if (!screens.length) {
          holder.innerHTML = '<div class="arrange-empty">Display layout is unavailable.</div>';
          return;
        }
        const W = holder.clientWidth;
        const H = holder.clientHeight;
        if (W < 10 || H < 10) return;
        const minX = Math.min(...screens.map((d) => d.bounds.x));
        const minY = Math.min(...screens.map((d) => d.bounds.y));
        const maxX = Math.max(...screens.map((d) => d.bounds.x + d.bounds.width));
        const maxY = Math.max(...screens.map((d) => d.bounds.y + d.bounds.height));
        const vw = Math.max(1, maxX - minX);
        const vh = Math.max(1, maxY - minY);
        const pad = 26;
        const scale = Math.min((W - pad * 2) / vw, (H - pad * 2) / vh);
        const ox = (W - vw * scale) / 2;
        const oy = (H - vh * scale) / 2;

        holder.innerHTML = screens.map((d, i) => {
          const color = COLORS[i % COLORS.length];
          const left = ox + (d.bounds.x - minX) * scale;
          const top = oy + (d.bounds.y - minY) * scale;
          const w = d.bounds.width * scale;
          const h = d.bounds.height * scale;
          const compact = h < 74;
          const chips = [
            d.primary ? '<span class="chip">PRIMARY</span>' : '',
            d.internal ? '<span class="chip">INTERNAL</span>' : ''
          ].join('');
          return `
            <div class="disp-box" style="--c:${color};left:${left.toFixed(1)}px;top:${top.toFixed(1)}px;width:${w.toFixed(1)}px;height:${h.toFixed(1)}px" title="${esc(d.label)} · ${d.size.width}×${d.size.height} at ${d.bounds.x},${d.bounds.y}">
              <span class="db-pos">${d.index}</span>
              <span class="db-name">${esc(d.label)}</span>
              <span class="db-res">${d.size.width} × ${d.size.height}${!compact && d.scaleFactor ? ` · ${Math.round(d.scaleFactor * 100)}%` : ''}</span>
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
            rows.push(['Shared memory in use', esc(fmtBytes(g.sharedBytes, 1)) + (g.dedicatedBytes > 0 ? ` · ${esc(fmtBytes(g.dedicatedBytes, 1))} dedicated` : '')]);
          }
          return `<div class="info-list">${rows.map(([k, v]) => `<div class="info-row"><span class="info-k">${esc(k)}</span><span class="info-v">${v}</span></div>`).join('')}</div>`;
        }).join('<div style="height:12px;border-top:1px solid var(--line);margin:12px 0 0"></div>');
        const sub = $('#dp-adapter-sub');
        if (sub) sub.textContent = `${controllers.length} adapter${controllers.length > 1 ? 's' : ''} · live counters from Windows`;
      }

      function spec(k, v, sub) {
        return `<div class="spec"><div class="spec-k">${esc(k)}</div><div class="spec-v">${v}${sub ? `<small>${sub}</small>` : ''}</div></div>`;
      }

      function renderCards() {
        const holder = $('#dp-cards');
        if (!holder) return;
        if (!screens.length) {
          holder.innerHTML = '<div class="card"><div class="empty">No active displays were found.</div></div>';
          return;
        }
        const used = new Set();
        const matched = screens.map((d) => matchPanel(d, used));
        holder.innerHTML = screens.map((d, i) => {
          const panel = matched[i];
          const color = COLORS[i % COLORS.length];
          const refresh = d.displayFrequency || (panel && panel.currentRefreshRate) || null;
          const inches = panelInches(panel);
          const colorSpace = d.colorSpace ? (d.colorSpace === 'srgb' ? 'sRGB' : String(d.colorSpace).toUpperCase()) : 'Standard';
          const chips = [
            d.primary ? '<span class="chip chip-cyan">Primary</span>' : '',
            (d.internal || (panel && panel.builtin)) ? '<span class="chip chip-violet">Built-in</span>' : '',
            panel && panel.connection ? `<span class="chip">${esc(R.cleanText(panel.connection))}</span>` : ''
          ].filter(Boolean).join('');
          const native = panel && (panel.resolutionX !== d.size.width || panel.resolutionY !== d.size.height)
            ? `panel native ${panel.resolutionX} × ${panel.resolutionY}`
            : (d.rotation ? rotationLabel(d.rotation) : 'current mode');
          return `
            <div class="card" style="--c:${color}">
              <div class="disp-head">
                <span class="disp-ico">${icon('monitor', 19)}</span>
                <div class="grow">
                  <div class="disp-name ellipsis">${esc(d.label || `Display ${d.index}`)}</div>
                  <div class="disp-sub ellipsis">${esc(panel ? (R.cleanText(panel.model) || 'Generic panel') : (d.internal ? 'Internal display' : 'External display'))}${panel && panel.vendor ? ` · ${esc(R.cleanText(panel.vendor))}` : ''}</div>
                </div>
                <div class="disp-chips">${chips}</div>
              </div>
              <div class="spec-grid">
                ${spec('Resolution', `${d.size.width} × ${d.size.height}`, esc(native))}
                ${spec('Refresh rate', refresh ? `${Math.round(Number(refresh))} Hz` : '—', refresh ? 'reported' : 'not reported')}
                ${spec('Scaling', `${Math.round((Number(d.scaleFactor) || 1) * 100)}%`, esc(rotationLabel(d.rotation)))}
                ${spec('Color', `${d.colorDepth || 32}-bit`, esc(colorSpace))}
                ${spec('Panel size', inches ? `~${inches}″` : '—', panel && panel.sizeX && panel.sizeY ? `${panel.sizeX} × ${panel.sizeY} cm` : 'not reported')}
                ${spec('Position', `${d.bounds.x}, ${d.bounds.y}`, `work area ${d.workAreaSize.width} × ${d.workAreaSize.height}`)}
              </div>
            </div>`;
        }).join('');
        const count = $('#dp-count');
        if (count) count.textContent = String(screens.length);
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
        if (arr) arr.textContent = screens.length ? `${screens.length} screen${screens.length > 1 ? 's' : ''}` : '—';
        if (!chip) return;
        if (!screens.length) {
          chip.textContent = loading ? 'Scanning…' : 'No displays';
          return;
        }
        const res = screens.map((d) => `${d.size.width}×${d.size.height}`).join(' + ');
        chip.textContent = res;
      }

      async function loadAll(btn) {
        if (btn) {
          btn.classList.add('is-busy');
          const ico = btn.querySelector('.ico');
          if (ico) ico.classList.add('spin');
        }
        try {
          const [screenRes, graphicsRes] = await Promise.allSettled([
            api.sys.displays(),
            ctx.getGraphics(false)
          ]);
          if (!alive) return;
          if (screenRes.status === 'fulfilled' && Array.isArray(screenRes.value)) screens = screenRes.value;
          if (graphicsRes.status === 'fulfilled' && graphicsRes.value) graphics = graphicsRes.value;
          loading = false;
          renderSummary();
          renderArrangement();
          renderCards();
          renderAdapters();
          renderPanels();
        } finally {
          if (btn) {
            btn.classList.remove('is-busy');
            const ico = btn.querySelector('.ico');
            if (ico) ico.classList.remove('spin');
          }
        }
      }

      const onResize = () => { if (alive && visible) renderArrangement(); };
      window.addEventListener('resize', onResize);
      $('#dp-refresh').addEventListener('click', (event) => loadAll(event.currentTarget));

      loadAll(null);

      return {
        live() {
          if (!alive) return;
          renderAdapters();
        },
        show() {
          visible = true;
          if (!loading) renderArrangement();
        },
        hide() { visible = false; },
        destroy() {
          alive = false;
          window.removeEventListener('resize', onResize);
          root.innerHTML = '';
        }
      };
    }
  };
})();
