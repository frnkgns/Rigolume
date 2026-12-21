'use strict';

/* Rigolume renderer utilities: formatting, icons, tiny DOM helpers and a
   dependency-free canvas chart used by both the main window and the Pulse Bar. */
(function () {
  const R = (window.Rigo = window.Rigo || {});
  R.pages = R.pages || {};

  /* ---------------------------------------------------------------- */
  /* Basics                                                            */
  /* ---------------------------------------------------------------- */

  const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

  R.esc = function esc(value) {
    if (value === null || value === undefined) return '';
    return String(value).replace(/[&<>"']/g, (ch) => ESC_MAP[ch]);
  };

  R.clamp = function clamp(value, min, max) {
    const n = Number(value);
    if (!Number.isFinite(n)) return min;
    return Math.min(max, Math.max(min, n));
  };

  R.num = function num(value, fallback = null) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  };

  R.el = function el(html) {
    const tpl = document.createElement('template');
    tpl.innerHTML = String(html).trim();
    return tpl.content.firstElementChild;
  };

  /* ---------------------------------------------------------------- */
  /* Confirmation dialog                                               */
  /* ---------------------------------------------------------------- */

  let activeDialog = null;

  /**
   * Promise-based confirmation modal. `body` is trusted HTML (escape any
   * user-supplied text with R.esc before passing it in). Resolves true when
   * confirmed, false on Cancel / Escape / backdrop click.
   */
  R.confirmDialog = function confirmDialog(opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    return new Promise((resolve) => {
      if (activeDialog) {
        try { activeDialog.finish(false); } catch (_) { /* ignore */ }
      }
      const tone = o.tone === 'danger' ? 'danger' : o.tone === 'primary' ? 'primary' : 'default';
      const body = o.body ? String(o.body) : '';
      const iconName = o.icon || (tone === 'danger' ? 'alert' : 'check');
      const confirmIcon = o.confirmIcon || (tone === 'danger' ? 'trash' : 'check');
      const confirmLabel = String(o.confirmLabel || 'Confirm');
      const cancelLabel = String(o.cancelLabel || 'Cancel');

      const back = document.createElement('div');
      back.className = 'modal-back confirm-back';
      back.innerHTML = `
        <div class="modal confirm-modal tone-${tone}" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title">
          <div class="modal-ico tone-${tone}">${R.icon(iconName, 20)}</div>
          <div class="modal-title" id="confirm-title">${R.esc(o.title || 'Are you sure?')}</div>
          ${body ? `<div class="modal-text confirm-body">${body}</div>` : ''}
          <div class="modal-actions">
            <button class="btn btn-ghost" type="button" data-confirm="cancel">${R.esc(cancelLabel)}</button>
            <button class="btn ${tone === 'danger' ? 'btn-danger' : 'btn-primary'}" type="button" data-confirm="ok">${R.icon(confirmIcon, 15)}<span>${R.esc(confirmLabel)}</span></button>
          </div>
        </div>`;

      const prevFocus = document.activeElement;
      let done = false;
      const finish = (value) => {
        if (done) return;
        done = true;
        document.removeEventListener('keydown', onKey, true);
        back.remove();
        if (activeDialog && activeDialog.back === back) activeDialog = null;
        try {
          if (prevFocus && prevFocus.isConnected && typeof prevFocus.focus === 'function') prevFocus.focus();
        } catch (_) { /* ignore */ }
        resolve(Boolean(value));
      };
      activeDialog = { back, finish };

      const okBtn = back.querySelector('[data-confirm="ok"]');
      const cancelBtn = back.querySelector('[data-confirm="cancel"]');
      if (cancelBtn) cancelBtn.addEventListener('click', () => finish(false));
      if (okBtn) okBtn.addEventListener('click', () => finish(true));
      back.addEventListener('mousedown', (event) => {
        if (event.target === back) finish(false);
      });

      function onKey(event) {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          finish(false);
          return;
        }
        if (event.key === 'Tab') {
          const items = Array.from(back.querySelectorAll('button:not([disabled])'));
          if (!items.length) return;
          const first = items[0];
          const last = items[items.length - 1];
          const idx = items.indexOf(document.activeElement);
          if (event.shiftKey) {
            if (idx <= 0) { event.preventDefault(); last.focus(); }
          } else if (idx === -1 || idx === items.length - 1) {
            event.preventDefault();
            first.focus();
          }
        }
      }

      document.addEventListener('keydown', onKey, true);
      document.body.appendChild(back);
      if (cancelBtn) cancelBtn.focus();
    });
  };

  /* ---------------------------------------------------------------- */
  /* Formatting                                                        */
  /* ---------------------------------------------------------------- */

  const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];

  R.fmtBytes = function fmtBytes(bytes, digits) {
    const n = Number(bytes);
    if (bytes === null || bytes === undefined || !Number.isFinite(n)) return '—';
    const abs = Math.abs(n);
    if (abs < 1024) return `${Math.round(n)} B`;
    let i = -1;
    let v = abs;
    do {
      v /= 1024;
      i += 1;
    } while (v >= 1024 && i < BYTE_UNITS.length - 1);
    const d = digits !== undefined ? digits : v >= 100 ? 0 : v >= 10 ? 1 : 2;
    return `${(n < 0 ? '-' : '') + v.toFixed(d)} ${BYTE_UNITS[i]}`;
  };

  R.fmtRate = function fmtRate(bytesPerSec) {
    if (bytesPerSec === null || bytesPerSec === undefined || !Number.isFinite(Number(bytesPerSec))) return '—';
    return `${R.fmtBytes(Math.max(0, Number(bytesPerSec)))}/s`;
  };

  R.fmtBytesShort = function fmtBytesShort(bytes) {
    const n = Number(bytes);
    if (!Number.isFinite(n) || n <= 0) return '0';
    if (n < 1024) return `${Math.round(n)}B`;
    const units = ['K', 'M', 'G', 'T'];
    let v = n;
    let i = -1;
    do {
      v /= 1024;
      i += 1;
    } while (v >= 1024 && i < units.length - 1);
    return `${v >= 10 ? Math.round(v) : v.toFixed(1)}${units[i]}`;
  };

  R.fmtRateShort = function fmtRateShort(bytesPerSec) {
    if (bytesPerSec === null || bytesPerSec === undefined || !Number.isFinite(Number(bytesPerSec))) return '0/s';
    return `${R.fmtBytesShort(Math.max(0, Number(bytesPerSec)))}/s`;
  };

  R.fmtPct = function fmtPct(value, digits = 0) {
    const n = Number(value);
    if (value === null || value === undefined || !Number.isFinite(n)) return '—';
    return `${n.toFixed(digits)}%`;
  };

  R.fmtUptime = function fmtUptime(totalSeconds) {
    const sec = Math.max(0, Math.floor(Number(totalSeconds) || 0));
    const days = Math.floor(sec / 86400);
    const hours = Math.floor((sec % 86400) / 3600);
    const mins = Math.floor((sec % 3600) / 60);
    if (days > 0) return `${days}d ${hours}h ${mins}m`;
    if (hours > 0) return `${hours}h ${mins}m`;
    if (mins > 0) return `${mins}m`;
    return `${sec}s`;
  };

  R.fmtDate = function fmtDate(value) {
    if (!value) return '—';
    const d = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(d.getTime())) return String(value);
    return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  };

  R.fmtDateTime = function fmtDateTime(value) {
    if (!value) return '—';
    const d = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(d.getTime())) return String(value);
    return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) +
      ' ' + d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  };

  R.fmtClock = function fmtClock(date = new Date()) {
    const d = date instanceof Date ? date : new Date(date);
    return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  };

  R.hexA = function hexA(hex, alpha) {
    const h = String(hex || '#38d6ff').replace('#', '');
    const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.padEnd(6, '0').slice(0, 6);
    const r = parseInt(full.slice(0, 2), 16);
    const g = parseInt(full.slice(2, 4), 16);
    const b = parseInt(full.slice(4, 6), 16);
    return `rgba(${r},${g},${b},${alpha})`;
  };

  /** Threshold class for usage bars/values. */
  R.level = function level(pct) {
    const n = Number(pct) || 0;
    if (n >= 90) return 'danger';
    if (n >= 75) return 'warn';
    return '';
  };

  /** Usage bar markup. `color` is an optional css class (cyan|violet|green|amber|rose|blue|pink). */
  R.bar = function bar(pct, color) {
    const w = R.clamp(pct, 0, 100);
    return `<div class="bar${color ? ' c-' + color : ''} ${R.level(w)}"><i style="width:${w.toFixed(1)}%"></i></div>`;
  };

  /* ---------------------------------------------------------------- */
  /* Icons (inline SVG, stroke = currentColor)                         */
  /* ---------------------------------------------------------------- */

  const ICONS = {
    overview: '<rect x="3" y="3" width="7.2" height="7.2" rx="1.8"/><rect x="13.8" y="3" width="7.2" height="7.2" rx="1.8"/><rect x="3" y="13.8" width="7.2" height="7.2" rx="1.8"/><rect x="13.8" y="13.8" width="7.2" height="7.2" rx="1.8"/>',
    performance: '<polyline points="2.5 12.5 7 12.5 10 4.5 14 19.5 17 12.5 21.5 12.5"/>',
    displays: '<rect x="2.5" y="4" width="19" height="12.8" rx="2.2"/><path d="M8 20.5h8M12 16.8v3.7"/>',
    devices: '<path d="M9 2.5V8M15 2.5V8"/><path d="M6 8h12v3a6 6 0 0 1-12 0V8z"/><path d="M12 17v4.5"/>',
    storage: '<rect x="3" y="4.5" width="18" height="15" rx="2.6"/><path d="M3 13h18"/><path d="M7 16.4h.01M10.2 16.4h.01"/>',
    network: '<path d="M2.6 8.9a14.4 14.4 0 0 1 18.8 0"/><path d="M5.7 12.2a9.5 9.5 0 0 1 12.6 0"/><path d="M8.8 15.5a4.6 4.6 0 0 1 6.4 0"/><circle cx="12" cy="19" r="1.1" fill="currentColor" stroke="none"/>',
    system: '<rect x="6" y="6" width="12" height="12" rx="2.2"/><rect x="9.6" y="9.6" width="4.8" height="4.8" rx="1"/><path d="M9 2.5V6M15 2.5V6M9 18v3.5M15 18v3.5M2.5 9H6M2.5 15H6M18 9h3.5M18 15h3.5"/>',
    processes: '<path d="M8.5 6h12.5M8.5 12h12.5M8.5 18h12.5"/><circle cx="3.8" cy="6" r="1.1" fill="currentColor" stroke="none"/><circle cx="3.8" cy="12" r="1.1" fill="currentColor" stroke="none"/><circle cx="3.8" cy="18" r="1.1" fill="currentColor" stroke="none"/>',
    wave: '<path d="M2 12h4.2l2.4-7 4.6 14 2.5-7H22"/>',
    cpu: '<rect x="6" y="6" width="12" height="12" rx="2.2"/><rect x="9.6" y="9.6" width="4.8" height="4.8" rx="1"/><path d="M9 2.5V6M15 2.5V6M9 18v3.5M15 18v3.5M2.5 9H6M2.5 15H6M18 9h3.5M18 15h3.5"/>',
    memory: '<rect x="2.5" y="6.5" width="19" height="10.5" rx="2.2"/><path d="M6.5 10v3.8M10 10v3.8M13.5 10v3.8M17 10v3.8M7 17v2.8M17 17v2.8"/>',
    gpu: '<rect x="2.5" y="6.5" width="19" height="11.5" rx="2.2"/><circle cx="8.8" cy="12.2" r="2.7"/><circle cx="8.8" cy="12.2" r=".8" fill="currentColor" stroke="none"/><path d="M14.8 10.2h3.6M14.8 14.2h3.6M6 18v2.6M17.5 18v2.6"/>',
    disk: '<rect x="3" y="4.5" width="18" height="15" rx="2.6"/><path d="M3 13h18"/><path d="M7 16.4h.01M10.2 16.4h.01"/>',
    net: '<path d="M7 3.5v13M3.5 7L7 3.5 10.5 7"/><path d="M17 20.5v-13M13.5 17l3.5 3.5 3.5-3.5"/>',
    battery: '<rect x="2.5" y="7.5" width="16.5" height="9" rx="2.2"/><path d="M22 10.6v2.8"/><rect x="5" y="10" width="7" height="4" rx=".9" fill="currentColor" stroke="none"/>',
    bolt: '<path d="M13 2.5L4.5 13.5H11l-1 8 8.5-11H12l1-8z"/>',
    monitor: '<rect x="2.5" y="4" width="19" height="12.8" rx="2.2"/><path d="M8 20.5h8M12 16.8v3.7"/>',
    plug: '<path d="M9 2.5V8M15 2.5V8"/><path d="M6 8h12v3a6 6 0 0 1-12 0V8z"/><path d="M12 17v4.5"/>',
    bluetooth: '<path d="M7 7l10 10-5 4V3l5 4L7 17"/>',
    audio: '<path d="M4 9.5h3.4L12 5.5v13l-4.6-4H4z"/><path d="M15.6 9a4 4 0 0 1 0 6M18.2 6.5a7.5 7.5 0 0 1 0 11"/>',
    printer: '<path d="M7 8V3.5h10V8"/><rect x="3.4" y="8" width="17.2" height="9" rx="2.2"/><rect x="7" y="14" width="10" height="6.5" rx="1.2"/>',
    wifi: '<path d="M2.6 8.9a14.4 14.4 0 0 1 18.8 0"/><path d="M5.7 12.2a9.5 9.5 0 0 1 12.6 0"/><path d="M8.8 15.5a4.6 4.6 0 0 1 6.4 0"/><circle cx="12" cy="19" r="1.1" fill="currentColor" stroke="none"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5.2l3.2 2"/>',
    sliders: '<path d="M4 7h8M16 7h4M4 12h3M11 12h9M4 17h11M19 17h1"/><circle cx="14" cy="7" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="17" r="2"/>',
    minimize: '<path d="M5 12h14"/>',
    maximize: '<rect x="5" y="5" width="14" height="14" rx="2"/>',
    restore: '<rect x="4.5" y="8.5" width="11" height="11" rx="2"/><path d="M8.5 8.5V6a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-2.5"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    refresh: '<path d="M20 11a8 8 0 0 0-14.3-4.2L4 8.5"/><path d="M4 4v4.5h4.5"/><path d="M4 13a8 8 0 0 0 14.3 4.2L20 15.5"/><path d="M20 20v-4.5h-4.5"/>',
    expand: '<path d="M6 14l6-6 6 6"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
    down: '<path d="M12 4v12M6.5 10.5L12 16l5.5-5.5M5 20h14"/>',
    up: '<path d="M12 16V4M6.5 9.5L12 4l5.5 5.5M5 20h14"/>',
    check: '<path d="M4.5 12.5l5 5L19.5 7"/>',
    alert: '<path d="M12 3.5L2.5 20h19L12 3.5z"/><path d="M12 10v4.5M12 17.3v.3"/>',
    chevron: '<path d="M9 5l7 7-7 7"/>',
    export: '<path d="M12 15V3M7.5 7.5L12 3l4.5 4.5M4 14v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5"/>',
    thermometer: '<path d="M14 14.6V5a2 2 0 1 0-4 0v9.6a4 4 0 1 0 4 0z"/>',
    pin: '<path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.4"/>',
    trash: '<path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13"/>'
  };

  R.icon = function icon(name, size = 18) {
    const body = ICONS[name] || '';
    return `<svg class="ico" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  };

  /* ---------------------------------------------------------------- */
  /* Hardware name helpers                                             */
  /* ---------------------------------------------------------------- */

  R.cleanText = function cleanText(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/[™®©]/g, '')
      .replace(/_/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  };

  R.cpuName = function cpuName(cpu) {
    if (!cpu) return '';
    const manu = R.cleanText(cpu.manufacturer);
    const brand = R.cleanText(cpu.brand);
    if (!manu) return brand;
    if (!brand) return manu;
    return brand.toLowerCase().startsWith(manu.toLowerCase()) ? brand : `${manu} ${brand}`;
  };

  R.osName = function osName(os) {
    if (!os) return '';
    return R.cleanText([os.distro, os.codename || os.release].filter(Boolean).join(' '));
  };

  R.deviceName = function deviceName(overview) {
    if (!overview) return '';
    const sys = overview.system || {};
    return R.cleanText(sys.model) || R.cleanText(sys.manufacturer) || 'This computer';
  };

  /* ---------------------------------------------------------------- */
  /* Chart (line + area, optional fill, multi-series, DPR aware)       */
  /* ---------------------------------------------------------------- */

  function niceCeil(value) {
    if (!Number.isFinite(value) || value <= 0) return 1;
    const exp = Math.floor(Math.log10(value));
    const f = value / 10 ** exp;
    const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
    return nice * 10 ** exp;
  }
  R.niceCeil = niceCeil;

  const FONT_STACK = '"Segoe UI Variable Text","Segoe UI",system-ui,sans-serif';

  class Chart {
    constructor(canvas, opts = {}) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.opts = Object.assign(
        {
          pad: { l: 46, r: 12, t: 12, b: 20 },
          grid: true,
          yLabels: true,
          yTicks: 4,
          fixedMax: null,
          minMax: 0.001,
          yFormat: (v) => String(Math.round(v)),
          lineWidth: 2,
          fillOpacity: 0.22,
          xWindowText: ''
        },
        opts,
        { pad: Object.assign({ l: 46, r: 12, t: 12, b: 20 }, opts.pad || {}) }
      );
      this.series = [];
      this._ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => this.draw()) : null;
      if (this._ro) this._ro.observe(canvas);
    }

    setSeries(series) {
      this.series = Array.isArray(series) ? series : [];
      this.draw();
    }

    destroy() {
      if (this._ro) this._ro.disconnect();
      this._ro = null;
    }

    draw() {
      const canvas = this.canvas;
      if (!canvas || !canvas.isConnected) return;
      const rect = canvas.getBoundingClientRect();
      const w = Math.round(rect.width);
      const h = Math.round(rect.height);
      if (w < 2 || h < 2) return;

      const lowSpec = document.documentElement.classList.contains('low-spec');
      const dpr = Math.min(window.devicePixelRatio || 1, lowSpec ? 1 : 2.5);
      const pw = Math.round(w * dpr);
      const ph = Math.round(h * dpr);
      if (canvas.width !== pw || canvas.height !== ph) {
        canvas.width = pw;
        canvas.height = ph;
      }

      const c = this.ctx;
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.clearRect(0, 0, w, h);

      const o = this.opts;
      const pad = o.pad;
      const iw = w - pad.l - pad.r;
      const ih = h - pad.t - pad.b;
      if (iw <= 4 || ih <= 4) return;

      let maxV = 0;
      for (const s of this.series) {
        for (const v of s.values || []) {
          if (v !== null && v !== undefined && Number.isFinite(Number(v)) && Number(v) > maxV) maxV = Number(v);
        }
      }
      const yMax = o.fixedMax !== null && o.fixedMax !== undefined ? o.fixedMax : niceCeil(Math.max(maxV * 1.12, o.minMax));
      const yOf = (v) => pad.t + ih - (R.clamp(v, 0, yMax) / yMax) * ih;

      if (o.grid) {
        c.lineWidth = 1;
        c.font = `500 10px ${FONT_STACK}`;
        c.textBaseline = 'middle';
        c.textAlign = 'right';
        const ticks = o.yTicks;
        for (let i = 0; i <= ticks; i++) {
          const val = (yMax * i) / ticks;
          const y = Math.round(yOf(val)) + 0.5;
          c.strokeStyle = i === 0 ? 'rgba(140,170,220,0.18)' : 'rgba(140,170,220,0.075)';
          c.beginPath();
          c.moveTo(pad.l, y);
          c.lineTo(w - pad.r, y);
          c.stroke();
          if (o.yLabels) {
            c.fillStyle = 'rgba(132,150,180,0.78)';
            c.fillText(o.yFormat(val), pad.l - 8, y);
          }
        }
        if (o.xWindowText) {
          c.textAlign = 'left';
          c.fillStyle = 'rgba(132,150,180,0.62)';
          c.fillText(o.xWindowText, pad.l, h - 8);
          c.textAlign = 'right';
          c.fillText('now', w - pad.r, h - 8);
        }
      }

      for (const s of this.series) {
        const vals = s.values || [];
        const n = vals.length;
        if (!n) continue;
        const color = s.color || '#38d6ff';
        const lw = s.width || o.lineWidth;
        const xOf = (i) => pad.l + (n === 1 ? iw : (i / (n - 1)) * iw);

        const segments = [];
        let cur = [];
        for (let i = 0; i < n; i++) {
          const v = vals[i];
          if (v === null || v === undefined || !Number.isFinite(Number(v))) {
            if (cur.length) {
              segments.push(cur);
              cur = [];
            }
            continue;
          }
          cur.push([xOf(i), yOf(Number(v))]);
        }
        if (cur.length) segments.push(cur);
        if (!segments.length) continue;

        if (s.fill !== false) {
          const fo = s.fillOpacity !== undefined ? s.fillOpacity : o.fillOpacity;
          const grad = c.createLinearGradient(0, pad.t, 0, pad.t + ih);
          grad.addColorStop(0, R.hexA(color, fo));
          grad.addColorStop(1, R.hexA(color, 0));
          c.fillStyle = grad;
          for (const seg of segments) {
            c.beginPath();
            c.moveTo(seg[0][0], pad.t + ih);
            for (const p of seg) c.lineTo(p[0], p[1]);
            if (seg.length === 1) c.lineTo(seg[0][0] + 0.6, seg[0][1]);
            c.lineTo(seg[seg.length - 1][0], pad.t + ih);
            c.closePath();
            c.fill();
          }
        }

        c.strokeStyle = color;
        c.lineWidth = lw;
        c.lineJoin = 'round';
        c.lineCap = 'round';
        for (const seg of segments) {
          c.beginPath();
          seg.forEach((p, idx) => (idx ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])));
          if (seg.length === 1) {
            c.lineTo(seg[0][0] + 0.1, seg[0][1]);
          }
          c.stroke();
        }

        if (s.dot !== false) {
          const lastSeg = segments[segments.length - 1];
          const p = lastSeg[lastSeg.length - 1];
          c.beginPath();
          c.arc(p[0], p[1], lw + 1.6, 0, Math.PI * 2);
          c.fillStyle = R.hexA(color, 0.22);
          c.fill();
          c.beginPath();
          c.arc(p[0], p[1], Math.max(1.2, lw - 0.3), 0, Math.PI * 2);
          c.fillStyle = color;
          c.fill();
        }
      }
    }
  }

  R.Chart = Chart;

  /** Creates (or returns) a Chart bound to a canvas element. */
  R.chart = function chart(canvas, opts) {
    if (!canvas.__chart) canvas.__chart = new Chart(canvas, opts);
    return canvas.__chart;
  };

  /** Sparkline preset: no axes, fixed or auto max. */
  R.spark = function spark(canvas, values, color, opts = {}) {
    const chart = R.chart(canvas, {
      pad: { l: 0, r: 3, t: 4, b: 2 },
      grid: false,
      yLabels: false,
      lineWidth: opts.width || 1.8,
      fillOpacity: opts.fillOpacity !== undefined ? opts.fillOpacity : 0.26,
      fixedMax: opts.max !== undefined ? opts.max : null
    });
    chart.setSeries([{ color, values, dot: opts.dot !== false }]);
    return chart;
  };

  /** Destroys every chart bound to a canvas inside `root` (call on page destroy). */
  R.destroyCharts = function destroyCharts(root) {
    if (!root) return;
    root.querySelectorAll('canvas').forEach((cv) => {
      if (cv.__chart) {
        cv.__chart.destroy();
        cv.__chart = null;
      }
    });
  };
})();
