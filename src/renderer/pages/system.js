'use strict';

(function () {
  const R = window.Rigo;
  const { esc, icon, fmtBytes, fmtDate, fmtPct, fmtUptime, clamp } = R;

  function row(k, v, mono) {
    return `<div class="info-row"><span class="info-k">${esc(k)}</span><span class="info-v${mono ? ' mono' : ''}">${v}</span></div>`;
  }

  function val(v, fallback = '—') {
    const s = R.cleanText(v);
    return s ? esc(s) : fallback;
  }

  function skeleton(lines) {
    return `<div class="skeleton">${lines.map((w) => `<div class="sk-line w${w}"></div>`).join('')}</div>`;
  }

  function batteryHealth(b) {
    if (!b || !(b.designedCapacity > 0) || !(b.maxCapacity > 0)) return null;
    return clamp((b.maxCapacity / b.designedCapacity) * 100, 0, 150);
  }

  function batteryState(b) {
    if (!b) return '';
    if (b.isCharging) return 'Charging';
    if (b.acConnected) return 'Plugged in';
    return 'On battery';
  }

  R.pages.system = {
    title: 'System',

    mount(root, ctx) {
      const { api, state } = ctx;
      let alive = true;
      let info = null;

      root.innerHTML = `
        <div class="page-head">
          <div>
            <div class="eyebrow">Hardware &amp; firmware</div>
            <h1 class="page-title">System</h1>
            <p class="page-desc">The full identity of this machine: computer, operating system, processor, memory modules, board, firmware, chassis and battery.</p>
          </div>
          <div class="page-head-side">
            <span class="chip" id="sy-chip">Reading hardware…</span>
          </div>
        </div>

        <section class="grid cols-2" id="sy-grid">
          <div class="card">${skeleton([45, 90, 75, 60])}</div>
          <div class="card">${skeleton([45, 90, 75, 60])}</div>
          <div class="card">${skeleton([45, 90, 75, 60])}</div>
          <div class="card">${skeleton([45, 90, 75, 60])}</div>
        </section>
      `;

      const $ = (sel) => root.querySelector(sel);

      function card(ico, title, sub, body, extraClass) {
        return `
          <div class="card${extraClass ? ' ' + extraClass : ''}">
            <div class="card-head">
              <div>
                <div class="card-title">${icon(ico, 16)}<span>${esc(title)}</span></div>
                ${sub ? `<div class="card-sub">${esc(sub)}</div>` : ''}
              </div>
            </div>
            ${body}
          </div>`;
      }

      function render() {
        const grid = $('#sy-grid');
        if (!grid) return;
        if (!info) {
          grid.innerHTML = `<div class="card">${skeleton([60, 75, 45])}</div>`;
          return;
        }
        const s = info.system || {};
        const o = info.os || {};
        const c = info.cpu || {};
        const b = info.baseboard || {};
        const bios = info.bios || {};
        const ch = info.chassis || {};
        const modules = Array.isArray(info.memLayout) ? info.memLayout : [];
        const batteries = Array.isArray(info.batteries) ? info.batteries : [];
        const bat = batteries[0] || null;
        const live = state.live;
        const memTotal = (live && live.mem && live.mem.total) || modules.reduce((sum, m) => sum + (Number(m.size) || 0), 0);

        /* Computer */
        const computer = card('system', 'Computer', 'System identity reported by firmware', [
          row('Manufacturer', val(s.manufacturer)),
          row('Model', val(s.model)),
          s.version ? row('Version', val(s.version)) : '',
          row('Serial number', val(s.serial), true),
          row('UUID', val(s.uuid), true),
          row('Hostname', val(o.hostname)),
          s.sku ? row('SKU', val(s.sku), true) : ''
        ].join(''));

        /* OS */
        const osBody = [
          row('Operating system', val(o.distro)),
          row('Release', esc(R.cleanText([o.release, o.codename].filter(Boolean).join(' · ')))),
          row('Build', o.build ? `${esc(o.build)}${o.uefi ? ' · UEFI boot' : ''}` : '—'),
          row('Architecture', val(o.arch)),
          row('Kernel', val(o.kernel), true),
          row('Installed', esc(fmtDate(o.installDate))),
          row('Last update', esc(fmtDate(o.lastUpdate))),
          row('Hypervisor', o.hypervisor ? 'Active (virtualised or VBS)' : 'None'),
          (o.hwAcceleration && o.hwAcceleration.length)
            ? `<div class="info-row"><span class="info-k">Acceleration</span><span class="info-v"><span class="chips" style="justify-content:flex-end">${o.hwAcceleration.map((x) => `<span class="chip chip-cyan">${esc(String(x).toUpperCase())}</span>`).join('')}</span></span></div>`
            : ''
        ].join('');
        const osCard = card('overview', 'Operating system', 'Windows build and boot environment', osBody);

        /* Processor */
        const cache = c.cache || {};
        const cpuBody = [
          row('Brand', esc(R.cpuName(c))),
          row('Family / model / stepping', esc([c.family, c.model, c.stepping].filter(Boolean).join(' / ') || '—')),
          row('Physical cores', c.physicalCores ? `${c.physicalCores}` : '—'),
          row('Logical processors', c.cores ? `${c.cores}` : '—'),
          row('Base speed', c.speed ? `${Number(c.speed).toFixed(2)} GHz` : '—'),
          c.speedMax ? row('Reported max speed', `${Number(c.speedMax).toFixed(2)} GHz`) : '',
          c.socket ? row('Socket', esc(c.socket)) : '',
          row('Virtualization', c.virtualization ? 'Supported' : 'Not reported'),
          row('Cache', [cache.l1d ? `L1d ${fmtBytes(cache.l1d, 0)}` : '', cache.l1i ? `L1i ${fmtBytes(cache.l1i, 0)}` : '', cache.l2 ? `L2 ${fmtBytes(cache.l2, 0)}` : '', cache.l3 ? `L3 ${fmtBytes(cache.l3, 0)}` : ''].filter(Boolean).join(' · ') || '—'),
          `<div class="info-row"><span class="info-k">Live speed</span><span class="info-v" id="sy-speed">—</span></div>`,
          `<div class="info-row"><span class="info-k">Temperature</span><span class="info-v" id="sy-temp">—</span></div>`,
          `<div class="info-row"><span class="info-k">Current load</span><span class="info-v" id="sy-load">—</span></div>`
        ].join('');
        const cpuCard = card('cpu', 'Processor', R.cpuName(c) || 'CPU', cpuBody);

        /* Memory */
        const firstModule = modules[0] || {};
        const memBody = [
          row('Total memory', memTotal ? fmtBytes(memTotal, 1) : '—'),
          row('Populated modules', modules.length ? `${modules.length}` : '—'),
          modules.length ? row('Memory type', esc(`${R.cleanText(firstModule.type) || 'RAM'}${firstModule.clockSpeed ? `-${firstModule.clockSpeed}` : ''}`)) : '',
          b.memMax ? row('Maximum supported', fmtBytes(b.memMax, 0)) : '',
          b.memSlots ? row('Memory slots', `${b.memSlots}`) : ''
        ].join('');
        const moduleList = modules.length
          ? `<div class="mem-modules">${modules.map((m, i) => {
              const meta = [R.cleanText(m.manufacturer), R.cleanText(m.formFactor), R.cleanText(m.partNum)].filter(Boolean).join(' · ');
              return `
                <div class="mem-module">
                  <div class="mem-module-top">
                    <b>${esc(fmtBytes(m.size, 0))} · ${esc(R.cleanText(m.type) || 'RAM')}${m.clockSpeed ? `-${esc(String(m.clockSpeed))}` : ''}</b>
                    <span>${esc(R.cleanText(m.bank) || `Module ${i + 1}`)}</span>
                  </div>
                  <div class="mem-module-sub">${esc(meta || 'Module details unavailable')}</div>
                </div>`;
            }).join('')}</div>`
          : '';
        const memCard = card('memory', 'Memory', 'Installed RAM and module layout', memBody + moduleList);

        /* Baseboard */
        const boardBody = [
          row('Manufacturer', val(b.manufacturer)),
          row('Model', val(b.model)),
          row('Version', val(b.version)),
          row('Serial number', val(b.serial), true),
          row('Asset tag', val(b.assetTag))
        ].join('');
        const boardCard = card('performance', 'Motherboard', 'Baseboard / mainboard', boardBody);

        /* BIOS */
        const biosBody = [
          row('Vendor', val(bios.vendor)),
          row('Version', val(bios.version), true),
          row('Release date', esc(fmtDate(bios.releaseDate))),
          bios.revision ? row('Revision', val(bios.revision)) : '',
          row('Serial number', val(bios.serial), true)
        ].join('');
        const biosCard = card('check', 'BIOS / firmware', 'System firmware', biosBody);

        /* Chassis */
        const chassisBody = [
          row('Type', val(ch.type)),
          row('Manufacturer', val(ch.manufacturer)),
          row('Model', val(ch.model)),
          row('Version', val(ch.version)),
          row('Serial number', val(ch.serial), true),
          row('Asset tag', val(ch.assetTag)),
          ch.sku ? row('SKU', val(ch.sku), true) : ''
        ].join('');
        const chassisCard = card('plug', 'Chassis', 'Physical enclosure', chassisBody);

        /* Battery */
        let batteryCard;
        if (bat) {
          const health = batteryHealth(bat);
          const healthH = health === null ? 0 : clamp(health, 0, 100);
          const healthCls = health === null ? '' : health >= 80 ? 'c-green' : health >= 60 ? 'c-amber' : 'danger';
          const body = `
            <div class="bat-hero">
              <span class="bat-ico">${icon('battery', 21)}</span>
              <div class="grow">
                <div class="bat-big" id="sy-bat-pct">${bat.percent !== null && bat.percent !== undefined ? `${Math.round(bat.percent)}%` : '—'}</div>
                <div class="bat-sub" id="sy-bat-state">${esc(batteryState(bat))}${bat.timeRemaining ? ` · about ${Math.round(bat.timeRemaining / 60)} min left` : ''}</div>
              </div>
              <span class="chip ${bat.isCharging ? 'chip-green' : bat.acConnected ? 'chip-cyan' : 'chip-amber'}" id="sy-bat-chip">${bat.isCharging ? 'Charging' : bat.acConnected ? 'AC connected' : 'On battery'}</span>
            </div>
            ${health !== null ? `
            <div class="bat-health">
              <div class="bat-health-top"><span>Battery health vs. design capacity</span><b>${Math.round(health)}%</b></div>
              <div class="bar lg ${healthCls}"><i style="width:${healthH.toFixed(1)}%"></i></div>
            </div>` : ''}
            <div class="info-list" style="margin-top:14px">
              ${row('Designed capacity', bat.designedCapacity ? `${esc(Math.round(bat.designedCapacity))} mWh` : '—')}
              ${row('Full charge capacity', bat.maxCapacity ? `${esc(Math.round(bat.maxCapacity))} mWh` : '—')}
              ${row('Current charge', bat.currentCapacity ? `${esc(Math.round(bat.currentCapacity))} mWh` : '—')}
              ${bat.voltage ? row('Voltage', `${Number(bat.voltage).toFixed(2)} V`) : ''}
              ${bat.cycleCount !== null && bat.cycleCount !== undefined ? row('Cycle count', esc(String(bat.cycleCount))) : ''}
              ${bat.model ? row('Model', val(bat.model)) : ''}
              ${bat.manufacturer ? row('Manufacturer', val(bat.manufacturer)) : ''}
              ${bat.serial ? row('Serial', val(bat.serial), true) : ''}
            </div>`;
          batteryCard = card('battery', 'Battery', bat.model ? R.cleanText(bat.model) : 'Portable power', body);
        } else {
          batteryCard = card('battery', 'Battery', 'Portable power', `<div class="empty">${icon('battery', 22)}<b>No battery detected</b>This looks like a desktop or the battery is not reporting to Windows.</div>`);
        }

        grid.innerHTML = computer + osCard + cpuCard + memCard + boardCard + biosCard + chassisCard + batteryCard;

        const chip = $('#sy-chip');
        if (chip) chip.textContent = R.cleanText(s.model) || 'System details';
        if (state.live) applyLive(state.live);
      }

      function applyLive(live) {
        if (!alive || !live) return;
        const speed = $('#sy-speed');
        const temp = $('#sy-temp');
        const load = $('#sy-load');
        if (speed) speed.innerHTML = live.cpu && live.cpu.speed ? `<b>${Number(live.cpu.speed).toFixed(2)}</b> GHz` : '—';
        if (temp) temp.innerHTML = live.cpu && live.cpu.temp !== null && live.cpu.temp !== undefined ? `<b>${Math.round(live.cpu.temp)}</b> °C` : 'Not reported';
        if (load) load.innerHTML = live.cpu ? `<b>${fmtPct(live.cpu.load, 1)}</b> · up ${esc(fmtUptime(live.uptime))}` : '—';
        const bat = live.battery && info && info.batteries && info.batteries[0];
        if (bat) {
          const pct = $('#sy-bat-pct');
          const st = $('#sy-bat-state');
          const chip = $('#sy-bat-chip');
          if (pct) pct.textContent = bat.percent !== null && bat.percent !== undefined ? `${Math.round(bat.percent)}%` : '—';
          if (st) st.textContent = `${batteryState(bat)}${bat.timeRemaining ? ` · about ${Math.round(bat.timeRemaining / 60)} min left` : ''}`;
          if (chip) {
            chip.textContent = bat.isCharging ? 'Charging' : bat.acConnected ? 'AC connected' : 'On battery';
            chip.className = `chip ${bat.isCharging ? 'chip-green' : bat.acConnected ? 'chip-cyan' : 'chip-amber'}`;
          }
        }
      }

      api.sys.system().then((data) => {
        if (!alive) return;
        info = data;
        render();
      }).catch(() => {
        if (!alive) return;
        const grid = $('#sy-grid');
        if (grid) grid.innerHTML = `<div class="card span-2"><div class="empty">${icon('alert', 22)}<b>System details unavailable</b>Windows did not answer the hardware query. Try reopening this page.</div></div>`;
        const chip = $('#sy-chip');
        if (chip) chip.textContent = 'Unavailable';
      });

      return {
        show() {},
        hide() {},
        live() { applyLive(state.live); },
        destroy() {
          alive = false;
          root.innerHTML = '';
        }
      };
    }
  };
})();
