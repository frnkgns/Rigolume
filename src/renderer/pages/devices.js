'use strict';

(function () {
  const R = window.Rigo;
  const { esc, icon, fmtPct, clamp } = R;

  function prettyMac(value) {
    const hex = String(value || '').replace(/[^0-9a-fA-F]/g, '').toUpperCase();
    return hex.length === 12 ? hex.replace(/(..)(?=.)/g, '$1:') : '';
  }

  function emptyState(title, text, ico) {
    return `<div class="empty">${icon(ico || 'check', 22)}<b>${esc(title)}</b>${esc(text || '')}</div>`;
  }

  function loadingCard() {
    return `
      <div class="card">
        <div class="loading-note">${icon('refresh', 15)}<span>Scanning connected devices — USB enumeration can take a few seconds…</span></div>
        <div class="sk-grid">
          <div class="skeleton"><div class="sk-line w60"></div><div class="sk-line w90"></div><div class="sk-line w75"></div><div class="sk-line w45"></div></div>
          <div class="skeleton"><div class="sk-line w45"></div><div class="sk-line w75"></div><div class="sk-line w60"></div><div class="sk-line w90"></div></div>
        </div>
      </div>`;
  }

  R.pages.devices = {
    title: 'Devices',

    mount(root, ctx) {
      const { api } = ctx;
      let alive = true;
      let visible = false;
      let loading = false;
      let data = null;
      let mutation = null;

      root.innerHTML = `
        <div class="page-head">
          <div>
            <div class="eyebrow">Hardware</div>
            <h1 class="page-title">Devices</h1>
            <p class="page-desc">Everything plugged in or paired — USB peripherals, Bluetooth, audio, printers and the Wi-Fi radio.</p>
          </div>
          <div class="page-head-side">
            <span class="chip" id="dv-stamp">Not scanned yet</span>
            <button class="btn btn-ghost btn-sm" id="dv-rescan" type="button">${icon('refresh', 14)}<span>Rescan</span></button>
          </div>
        </div>

        <div class="chips" id="dv-chips">
          <span class="sum-chip">${icon('plug', 15)}USB <b data-c="usb">—</b></span>
          <span class="sum-chip">${icon('bluetooth', 15)}Bluetooth <b data-c="bluetooth">—</b></span>
          <span class="sum-chip">${icon('audio', 15)}Audio <b data-c="audio">—</b></span>
          <span class="sum-chip">${icon('printer', 15)}Printers <b data-c="printers">—</b></span>
          <span class="sum-chip">${icon('wifi', 15)}Wi-Fi <b data-c="wifi">—</b></span>
        </div>

        <div id="dv-body">${loadingCard()}</div>
      `;

      const $ = (sel) => root.querySelector(sel);

      function setCounts(d) {
        const set = (key, value) => {
          const el = root.querySelector(`[data-c="${key}"]`);
          if (el) el.textContent = value;
        };
        if (!d) {
          ['usb', 'bluetooth', 'audio', 'printers', 'wifi'].forEach((k) => set(k, '—'));
          return;
        }
        set('usb', (d.usb || []).length);
        set('bluetooth', (d.bluetooth || []).length);
        set('audio', (d.audio || []).length);
        set('printers', (d.printers || []).length);
        set('wifi', (d.wifiConnections || []).length || (d.wifiInterfaces || []).length);
      }

      function usbCard(usb) {
        const body = usb.length ? `
          <div class="table-wrap">
            <table class="tbl">
              <thead><tr><th>Device</th><th>Type</th><th>Vendor</th><th class="num">Port</th><th class="num">Power</th><th></th></tr></thead>
              <tbody>
                ${usb.map((u) => `
                  <tr>
                    <td>
                      <div class="cell-main">${esc(u.name)}</div>
                      <div class="cell-sub">${esc(u.manufacturer || u.vendor || '')}${u.serialNumber ? ` · ${esc(u.serialNumber)}` : ''}</div>
                    </td>
                    <td><span class="chip chip-cyan">${esc(R.cleanText(u.type) || 'USB')}</span></td>
                    <td>${esc(R.cleanText(u.vendor) || '—')}</td>
                    <td class="num mono">${u.bus !== null ? `bus ${u.bus}` : '—'}</td>
                    <td class="num">${u.maxPower ? `${u.maxPower} mA` : '—'}</td>
                    <td class="num">${u.removable ? '<span class="chip chip-xs chip-violet">Removable</span>' : ''}</td>
                  </tr>`).join('')}
              </tbody>
            </table>
          </div>` : emptyState('No USB devices reported', 'Nothing is attached right now, or the USB controller did not answer.', 'plug');
        return `
          <div class="card flush span-2">
            <div class="card-head">
              <div>
                <div class="card-title">${icon('plug', 16)}<span>USB devices</span></div>
                <div class="card-sub">Peripherals and hubs attached over USB</div>
              </div>
              <span class="chip chip-cyan">${usb.length} found</span>
            </div>
            ${body}
          </div>`;
      }

      function bluetoothCard(list) {
        const rows = list.map((b, i) => {
          const side = [];
          if (b.connected === true) side.push('<span class="chip chip-green">Connected</span>');
          else if (b.connected === false) side.push('<span class="chip">Not connected</span>');
          if (b.batteryPercent !== null && b.batteryPercent !== undefined) side.push(`<span class="chip chip-amber">Battery ${Math.round(b.batteryPercent)}%</span>`);
          const macText = prettyMac(b.mac || b.macDevice || b.macHost);
          const sub = [R.cleanText(b.manufacturer), R.cleanText(b.type), macText].filter(Boolean).join(' · ') || b.macDevice || 'Bluetooth device';
          const action = b.removable && macText
            ? `<div class="dev-actions"><button class="btn btn-ghost btn-xs dev-btn" type="button" data-unpair="${i}" title="Unpair ${esc(b.name)}">${icon('trash', 12)}<span>Unpair</span></button></div>`
            : '';
          return `
            <div class="dev-row">
              <span class="dev-ico" style="--c:#9b7bff">${icon('bluetooth', 17)}</span>
              <div class="dev-main">
                <div class="dev-name" title="${esc(b.name)}">${esc(b.name)}</div>
                <div class="dev-sub">${esc(sub)}</div>
              </div>
              <div class="dev-side">${side.join('')}</div>
              ${action}
            </div>`;
        }).join('');
        return `
          <div class="card">
            <div class="card-head">
              <div>
                <div class="card-title">${icon('bluetooth', 16)}<span>Bluetooth</span></div>
                <div class="card-sub">Paired or previously seen devices</div>
              </div>
              <span class="chip chip-violet">${list.length}</span>
            </div>
            ${list.length ? `<div class="dev-list">${rows}</div>` : emptyState('No Bluetooth devices', 'Nothing paired or nearby was reported.', 'bluetooth')}
          </div>`;
      }

      function wifiCard(d) {
        const conns = d.wifiConnections || [];
        const ifaces = d.wifiInterfaces || [];
        let inner;
        if (conns.length) {
          inner = conns.map((c) => {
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
              ['Transmit rate', c.txRate ? `${esc(String(c.txRate))} Mbps` : '—'],
              ['Receive rate', c.rxRate ? `${esc(String(c.rxRate))} Mbps` : '—'],
              ['Adapter', esc(R.cleanText(iface.model || c.model) || 'Wireless adapter')],
              ['BSSID', `<span class="mono">${esc(c.bssid || '—')}</span>`]
            ];
            return `
              <div class="wifi-hero">
                <span class="wifi-ico">${icon('wifi', 22)}</span>
                <div class="grow">
                  <div class="wifi-ssid ellipsis">${esc(c.ssid || 'Hidden network')}</div>
                  <div class="wifi-sub ellipsis">${esc(R.cleanText(iface.vendor) || 'Wi-Fi')}${iface.model ? ` · ${esc(R.cleanText(iface.model))}` : ''}</div>
                </div>
                <span class="chip chip-cyan">Connected</span>
              </div>
              <div class="wifi-signal">
                <div class="wifi-signal-top"><span>Signal quality</span><b>${quality === null ? '—' : `${Math.round(q)}%${Number.isFinite(Number(c.signalLevel)) ? ` · ${c.signalLevel} dBm` : ''}`}</b></div>
                <div class="bar lg ${q >= 70 ? 'c-green' : q >= 45 ? 'c-amber' : 'danger'}"><i style="width:${q.toFixed(1)}%"></i></div>
              </div>
              <div class="spec-grid">
                ${cells.map(([k, v]) => `<div class="spec"><div class="spec-k">${esc(k)}</div><div class="spec-v">${v}</div></div>`).join('')}
              </div>`;
          }).join('<div style="height:14px;border-top:1px solid var(--line);margin:16px 0"></div>');
        } else if (ifaces.length) {
          inner = ifaces.map((i) => `
            <div class="dev-row">
              <span class="dev-ico" style="--c:#38d6ff">${icon('wifi', 17)}</span>
              <div class="dev-main">
                <div class="dev-name">${esc(R.cleanText(i.model) || 'Wireless adapter')}</div>
                <div class="dev-sub">${esc(R.cleanText(i.vendor) || 'Wi-Fi')}${i.mac ? ` · ${esc(i.mac)}` : ''}</div>
              </div>
              <div class="dev-side"><span class="chip">Not connected</span></div>
            </div>`).join('');
        } else {
          inner = emptyState('No Wi-Fi hardware', 'No wireless interfaces were detected.', 'wifi');
        }
        return `
          <div class="card">
            <div class="card-head">
              <div>
                <div class="card-title">${icon('wifi', 16)}<span>Wi-Fi</span></div>
                <div class="card-sub">Wireless radio and current link</div>
              </div>
              <span class="chip chip-cyan">${conns.length ? `${conns.length} connected` : `${ifaces.length} adapter${ifaces.length === 1 ? '' : 's'}`}</span>
            </div>
            ${inner}
          </div>`;
      }

      function audioCard(list) {
        const rows = list.map((a) => {
          const side = [];
          if (a.default) side.push('<span class="chip chip-cyan">Default</span>');
          if (a.out) side.push('<span class="chip chip-green">Output</span>');
          if (a.in) side.push('<span class="chip chip-pink">Input</span>');
          if (a.status && !/^(ok|unknown)$/i.test(R.cleanText(a.status))) side.push(`<span class="chip chip-amber">${esc(R.cleanText(a.status))}</span>`);
          const sub = [R.cleanText(a.manufacturer), R.cleanText(a.type)].filter(Boolean).join(' · ') || 'Audio device';
          return `
            <div class="dev-row">
              <span class="dev-ico" style="--c:#3ee6a8">${icon('audio', 17)}</span>
              <div class="dev-main">
                <div class="dev-name" title="${esc(a.name)}">${esc(a.name)}</div>
                <div class="dev-sub">${esc(sub)}</div>
              </div>
              <div class="dev-side">${side.join('')}</div>
            </div>`;
        }).join('');
        return `
          <div class="card">
            <div class="card-head">
              <div>
                <div class="card-title">${icon('audio', 16)}<span>Audio</span></div>
                <div class="card-sub">Playback and recording endpoints</div>
              </div>
              <span class="chip chip-green">${list.length}</span>
            </div>
            ${list.length ? `<div class="dev-list">${rows}</div>` : emptyState('No audio devices', 'Windows did not report any sound endpoints.', 'audio')}
          </div>`;
      }

      function printersCard(list) {
        const rows = list.map((p, i) => {
          const side = [];
          const st = R.cleanText(p.status);
          if (st) side.push(`<span class="chip ${/normal|idle|ready/i.test(st) ? 'chip-green' : 'chip-amber'}">${esc(st)}</span>`);
          if (p.default) side.push('<span class="chip chip-cyan">Default</span>');
          if (p.shared) side.push('<span class="chip">Shared</span>');
          const sub = [R.cleanText(p.model), p.uri || p.port].filter(Boolean).join(' · ') || (p.local === false ? 'Network printer' : 'Local printer');
          const action = p.name
            ? `<div class="dev-actions"><button class="btn btn-ghost btn-xs dev-btn" type="button" data-remove-printer="${i}" title="Remove ${esc(p.name)}">${icon('trash', 12)}<span>Remove</span></button></div>`
            : '';
          return `
            <div class="dev-row">
              <span class="dev-ico" style="--c:#ffc14d">${icon('printer', 17)}</span>
              <div class="dev-main">
                <div class="dev-name" title="${esc(p.name)}">${esc(p.name)}</div>
                <div class="dev-sub">${esc(sub)}</div>
              </div>
              <div class="dev-side">${side.join('')}</div>
              ${action}
            </div>`;
        }).join('');
        return `
          <div class="card">
            <div class="card-head">
              <div>
                <div class="card-title">${icon('printer', 16)}<span>Printers</span></div>
                <div class="card-sub">Installed print queues</div>
              </div>
              <span class="chip chip-amber">${list.length}</span>
            </div>
            ${list.length ? `<div class="dev-list">${rows}</div>` : emptyState('No printers installed', 'No print queues were reported by Windows.', 'printer')}
          </div>`;
      }

      function render() {
        const body = $('#dv-body');
        if (!body) return;
        if (!data) {
          body.innerHTML = `<div class="card">${emptyState('Device scan failed', 'The system did not return device information. Try rescanning.', 'alert')}
            <div style="text-align:center;padding-bottom:8px"><button class="btn btn-ghost btn-sm" type="button" data-action="rescan">${icon('refresh', 14)}<span>Try again</span></button></div></div>`;
          return;
        }
        setCounts(data);
        body.innerHTML = `
          <div class="grid cols-2">
            ${usbCard(data.usb || [])}
            ${bluetoothCard(data.bluetooth || [])}
            ${wifiCard(data)}
            ${audioCard(data.audio || [])}
            ${printersCard(data.printers || [])}
          </div>`;
      }

      function syncMutationUI() {
        root.querySelectorAll('[data-unpair]').forEach((btn) => {
          const busy = Boolean(mutation);
          const mine = busy && mutation.type === 'unpair' && Number(btn.getAttribute('data-unpair')) === mutation.index;
          btn.disabled = busy || !data;
          btn.classList.toggle('is-busy', mine);
          btn.innerHTML = mine ? `${icon('refresh', 12)}<span>Unpairing…</span>` : `${icon('trash', 12)}<span>Unpair</span>`;
        });
        root.querySelectorAll('[data-remove-printer]').forEach((btn) => {
          const busy = Boolean(mutation);
          const mine = busy && mutation.type === 'printer' && Number(btn.getAttribute('data-remove-printer')) === mutation.index;
          btn.disabled = busy || !data;
          btn.classList.toggle('is-busy', mine);
          btn.innerHTML = mine ? `${icon('refresh', 12)}<span>Removing…</span>` : `${icon('trash', 12)}<span>Remove</span>`;
        });
        const rescan = $('#dv-rescan');
        if (rescan) rescan.disabled = Boolean(mutation);
      }

      async function unpairBluetooth(index) {
        if (mutation || loading || !data) return;
        if (!api.devices || typeof api.devices.removeBluetooth !== 'function') {
          ctx.toast('Bluetooth unpairing is not available', 'err');
          return;
        }
        const b = (data.bluetooth || [])[index];
        if (!b || !b.removable) return;
        const name = b.name || 'Bluetooth device';
        const macText = prettyMac(b.mac || b.macDevice || b.macHost);
        const ok = await R.confirmDialog({
          title: 'Unpair Bluetooth device?',
          body: `<p>Rigolume will unpair <b>${esc(name)}</b>${macText ? ` <span class="mono">(${esc(macText)})</span>` : ''} from Windows.</p>
                 <p>You will need to pair it again to use it with this PC. Windows may ask for administrator permission (UAC).</p>`,
          tone: 'danger',
          icon: 'bluetooth',
          confirmLabel: 'Unpair device',
          confirmIcon: 'trash',
          cancelLabel: 'Keep device'
        });
        if (!ok || !alive) return;
        mutation = { type: 'unpair', index, label: name };
        syncMutationUI();
        try {
          const payload = {
            id: b.nativeId || b.id || b.device || '',
            mac: b.mac || b.macDevice || b.macHost || ''
          };
          const res = await api.devices.removeBluetooth(payload);
          if (!alive) return;
          mutation = null;
          if (res && res.ok) {
            const list = Array.isArray(data.bluetooth) ? data.bluetooth : [];
            data.bluetooth = list.filter((x) => x !== b && !(x && b.mac && x.mac && x.mac === b.mac));
            render();
            ctx.toast(`Unpaired ${name}`, 'ok');
          } else if (res && res.canceled) {
            ctx.toast('Administrator permission was not granted — nothing was unpaired', 'info');
          } else {
            ctx.toast(`Could not unpair ${name}: ${(res && res.error) || 'unknown error'}`, 'err');
          }
          syncMutationUI();
        } catch (err) {
          if (!alive) return;
          mutation = null;
          syncMutationUI();
          ctx.toast(`Could not unpair ${name}: ${String((err && err.message) || err)}`, 'err');
        }
      }

      async function removePrinter(index) {
        if (mutation || loading || !data) return;
        if (!api.devices || typeof api.devices.removePrinter !== 'function') {
          ctx.toast('Printer removal is not available', 'err');
          return;
        }
        const p = (data.printers || [])[index];
        if (!p || !p.name) return;
        const name = p.name;
        const port = p.uri || p.port || '';
        const ok = await R.confirmDialog({
          title: 'Remove printer?',
          body: `<p>Rigolume will remove <b>${esc(name)}</b>${port ? ` <span class="mono">(${esc(port)})</span>` : ''} from Windows.</p>
                 <p>Its print queue is removed from this PC. You can add it again later from Windows settings. Windows may ask for administrator permission (UAC).</p>`,
          tone: 'danger',
          icon: 'printer',
          confirmLabel: 'Remove printer',
          confirmIcon: 'trash',
          cancelLabel: 'Keep printer'
        });
        if (!ok || !alive) return;
        mutation = { type: 'printer', index, label: name };
        syncMutationUI();
        try {
          const res = await api.devices.removePrinter(name);
          if (!alive) return;
          mutation = null;
          if (res && res.ok) {
            const list = Array.isArray(data.printers) ? data.printers : [];
            data.printers = list.filter((x) => x !== p && !(x && x.name === name));
            render();
            ctx.toast(`Removed printer ${name}`, 'ok');
          } else if (res && res.canceled) {
            ctx.toast('Administrator permission was not granted — nothing was removed', 'info');
          } else {
            ctx.toast(`Could not remove printer: ${(res && res.error) || 'unknown error'}`, 'err');
          }
          syncMutationUI();
        } catch (err) {
          if (!alive) return;
          mutation = null;
          syncMutationUI();
          ctx.toast(`Could not remove printer: ${String((err && err.message) || err)}`, 'err');
        }
      }

      async function load(force, btn) {
        if (loading || mutation) return;
        loading = true;
        const rescanBtn = btn || $('#dv-rescan');
        if (rescanBtn) {
          rescanBtn.classList.add('is-busy');
          const ico = rescanBtn.querySelector('.ico');
          if (ico) ico.classList.add('spin');
        }
        const body = $('#dv-body');
        if (force && body) body.innerHTML = loadingCard();
        try {
          const result = await api.sys.devices(Boolean(force));
          if (!alive) return;
          if (result) {
            data = result;
            const stamp = $('#dv-stamp');
            if (stamp) stamp.textContent = `Scanned ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
            render();
            if (force) ctx.toast('Devices rescanned', 'ok');
          } else {
            if (!data) render();
            if (force) ctx.toast('Device scan failed', 'err');
          }
        } catch (err) {
          if (!alive) return;
          if (!data) render();
          if (force) ctx.toast('Device scan failed', 'err');
        } finally {
          loading = false;
          if (rescanBtn) {
            rescanBtn.classList.remove('is-busy');
            const ico = rescanBtn.querySelector('.ico');
            if (ico) ico.classList.remove('spin');
          }
        }
      }

      root.addEventListener('click', (event) => {
        if (!alive) return;
        const rescan = event.target.closest('#dv-rescan') || event.target.closest('[data-action="rescan"]');
        if (rescan) { load(true, rescan.closest('button')); return; }
        const unpairBtn = event.target.closest('[data-unpair]');
        if (unpairBtn) { unpairBluetooth(Number(unpairBtn.getAttribute('data-unpair'))); return; }
        const printerBtn = event.target.closest('[data-remove-printer]');
        if (printerBtn) { removePrinter(Number(printerBtn.getAttribute('data-remove-printer'))); }
      });

      return {
        show() {
          visible = true;
          if (!data && !loading) load(false);
        },
        hide() { visible = false; },
        live() {},
        destroy() {
          alive = false;
          mutation = null;
          root.innerHTML = '';
        }
      };
    }
  };
})();
