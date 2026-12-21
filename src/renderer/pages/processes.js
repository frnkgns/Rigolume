'use strict';

(function () {
  const R = window.Rigo;
  const { esc, icon, fmtBytes, clamp } = R;

  const TEXT_KEYS = ['name', 'state', 'user'];
  const STATE_KINDS = ['running', 'sleeping', 'blocked', 'unknown'];

  function stateKind(state) {
    const s = String(state || '').toLowerCase();
    if (s.includes('run')) return 'running';
    if (s.includes('sleep')) return 'sleeping';
    if (s.includes('block') || s.includes('wait')) return 'blocked';
    return 'unknown';
  }

  function stateLabel(state) {
    const s = String(state || 'unknown');
    return s ? s.charAt(0).toUpperCase() + s.slice(1) : 'Unknown';
  }

  R.pages.processes = {
    title: 'Processes',

    mount(root, ctx) {
      const { api } = ctx;
      let alive = true;
      let visible = false;
      let loading = false;
      let all = [];
      let summary = null;
      let ownPid = 0;
      let timer = null;
      let failed = false;
      let modalEl = null;
      let modalKeyHandler = null;
      let lastFocus = null;
      let sort = { key: 'cpu', dir: 'desc' };
      const filter = { query: '', state: 'all' };

      root.innerHTML = `
        <div class="page-head">
          <div>
            <div class="eyebrow">Activity</div>
            <h1 class="page-title">Processes</h1>
            <p class="page-desc">Every running process with CPU, memory, state and owner. Click a column to sort, or end a task you no longer need.</p>
          </div>
          <div class="page-head-side">
            <span class="chip chip-cyan" id="pr-stamp">${icon('clock', 12)} Waiting</span>
          </div>
        </div>

        <div class="chips">
          <span class="sum-chip">Total <b data-s="total">—</b></span>
          <span class="sum-chip"><span class="dot-s ok"></span>Running <b data-s="running">—</b></span>
          <span class="sum-chip"><span class="dot-s idle"></span>Sleeping <b data-s="sleeping">—</b></span>
          <span class="sum-chip"><span class="dot-s warn"></span>Blocked <b data-s="blocked">—</b></span>
          <span class="sum-chip"><span class="dot-s bad"></span>Unknown <b data-s="unknown">—</b></span>
        </div>

        <section class="card flush">
          <div class="toolbar">
            <label class="input-wrap">
              ${icon('search', 14)}
              <input class="input" id="pr-search" type="search" placeholder="Search by name, PID, path or user…" autocomplete="off" spellcheck="false">
            </label>
            <select class="input" id="pr-state" aria-label="Filter by state">
              <option value="all">All states</option>
              <option value="running">Running</option>
              <option value="sleeping">Sleeping</option>
              <option value="blocked">Blocked</option>
              <option value="unknown">Unknown</option>
            </select>
            <div class="spacer"></div>
            <span class="hint" id="pr-hint">Loading processes…</span>
            <button class="btn btn-ghost btn-sm" id="pr-refresh" type="button">${icon('refresh', 14)}<span>Refresh</span></button>
          </div>
          <div class="table-wrap scroll-y" id="pr-scroll">
            <table class="tbl">
              <thead>
                <tr>
                  <th class="sortable" data-sort="name">Process<span class="arrow"></span></th>
                  <th class="sortable num" data-sort="pid">PID<span class="arrow"></span></th>
                  <th class="sortable num" data-sort="cpu">CPU<span class="arrow"></span></th>
                  <th class="sortable num" data-sort="mem">Memory<span class="arrow"></span></th>
                  <th class="sortable" data-sort="state">State<span class="arrow"></span></th>
                  <th class="sortable" data-sort="user">User<span class="arrow"></span></th>
                  <th class="actions"></th>
                </tr>
              </thead>
              <tbody id="pr-body">
                <tr><td colspan="7"><div class="loading-note" style="justify-content:center;padding:22px 0">${icon('refresh', 15)}<span>Reading the process list…</span></div></td></tr>
              </tbody>
            </table>
          </div>
        </section>
      `;

      const $ = (sel) => root.querySelector(sel);
      const tbody = $('#pr-body');
      const scrollEl = $('#pr-scroll');
      const hint = $('#pr-hint');
      const refreshBtn = $('#pr-refresh');
      const searchInput = $('#pr-search');
      const stateSelect = $('#pr-state');

      /* ---------------- summary ---------------- */

      function setCount(key, value) {
        const el = root.querySelector(`[data-s="${key}"]`);
        if (el) el.textContent = value === null || value === undefined ? '—' : String(value);
      }

      function renderSummary() {
        if (!summary) {
          STATE_KINDS.concat('total').forEach((k) => setCount(k, '—'));
          return;
        }
        setCount('total', summary.all !== undefined ? summary.all : all.length);
        setCount('running', summary.running);
        setCount('sleeping', summary.sleeping);
        setCount('blocked', summary.blocked);
        setCount('unknown', summary.unknown);
      }

      /* ---------------- filtering + sorting ---------------- */

      function filteredSorted() {
        const q = filter.query.trim().toLowerCase();
        const list = all.filter((p) => {
          if (filter.state !== 'all' && stateKind(p.state) !== filter.state) return false;
          if (!q) return true;
          return `${p.name} ${p.pid} ${p.user} ${p.path} ${p.command} ${p.state}`.toLowerCase().includes(q);
        });
        const dir = sort.dir === 'asc' ? 1 : -1;
        const key = sort.key;
        list.sort((a, b) => {
          let cmp = 0;
          if (TEXT_KEYS.includes(key)) {
            cmp = String(a[key] || '').localeCompare(String(b[key] || ''), undefined, { sensitivity: 'base' });
          } else if (key === 'mem') {
            cmp = (Number(a.memRssMb) || 0) - (Number(b.memRssMb) || 0);
          } else {
            cmp = (Number(a[key]) || 0) - (Number(b[key]) || 0);
          }
          if (cmp === 0) cmp = (Number(b.cpu) || 0) - (Number(a.cpu) || 0) || String(a.name).localeCompare(String(b.name));
          return cmp * dir;
        });
        return list;
      }

      function formatMem(mb) {
        const n = Number(mb) || 0;
        if (n >= 1024) return `${(n / 1024).toFixed(2)} GB`;
        return `${Math.round(n)} MB`;
      }

      function rowHtml(p) {
        const kind = stateKind(p.state);
        const isOwn = p.pid === ownPid;
        const protectedPid = isOwn || p.pid <= 4;
        const cpu = clamp(Number(p.cpu) || 0, 0, 100);
        const user = p.user || '—';
        return `
          <tr class="${isOwn ? 'own' : ''}" data-pid="${p.pid}">
            <td>
              <div class="proc-name">
                <span class="cell-main cell-ellipsis" title="${esc(p.path || p.name)}">${esc(p.name)}</span>
                ${isOwn ? '<span class="chip chip-xs chip-cyan">This app</span>' : ''}
              </div>
            </td>
            <td class="num mono">${p.pid}</td>
            <td class="num">
              <span class="cpu-cell">
                <span class="bar sm c-cyan ${R.level(cpu)}"><i style="width:${cpu.toFixed(1)}%"></i></span>
                <span>${cpu.toFixed(1)}%</span>
              </span>
            </td>
            <td class="num">
              <div class="cell-main">${(Number(p.mem) || 0).toFixed(1)}%</div>
              <div class="cell-sub">${esc(formatMem(p.memRssMb))}</div>
            </td>
            <td>
              <span class="state state-${kind}"><span class="dot-s ${kind === 'running' ? 'ok' : kind === 'blocked' ? 'warn' : kind === 'unknown' ? 'bad' : 'idle'}"></span>${esc(stateLabel(p.state))}</span>
            </td>
            <td><span class="ellipsis" style="display:inline-block;max-width:170px;vertical-align:middle" title="${esc(user)}">${esc(user)}</span></td>
            <td class="actions">
              <button class="btn btn-xs btn-end" type="button" data-kill="${p.pid}" ${protectedPid ? 'disabled' : ''} title="${protectedPid ? 'Protected — cannot be ended here' : 'End this task'}">End</button>
            </td>
          </tr>`;
      }

      function render() {
        if (!tbody) return;
        root.querySelectorAll('th[data-sort]').forEach((th) => {
          const active = th.dataset.sort === sort.key;
          th.classList.toggle('sorted', active);
          const arrow = th.querySelector('.arrow');
          if (arrow) arrow.textContent = active ? (sort.dir === 'asc' ? '▲' : '▼') : '';
        });

        const list = filteredSorted();
        const total = all.length;
        if (hint) hint.textContent = total ? `Showing ${list.length} of ${total}` : 'No processes';

        if (!all.length) {
          tbody.innerHTML = failed
            ? `<tr><td colspan="7"><div class="empty">${icon('alert', 22)}<b>Could not read processes</b>${esc('Windows did not return the process list.')}</div></td></tr>`
            : `<tr><td colspan="7"><div class="empty">${icon('processes', 22)}<b>No process data yet</b>Waiting for the first snapshot.</div></td></tr>`;
          return;
        }
        if (!list.length) {
          tbody.innerHTML = `<tr><td colspan="7"><div class="empty">${icon('search', 22)}<b>No matching processes</b>Try a different search or state filter.</div></td></tr>`;
          return;
        }
        tbody.innerHTML = list.map(rowHtml).join('');
        if (scrollEl) scrollEl.scrollTop = scrollTop;
      }

      let scrollTop = 0;

      /* ---------------- modal ---------------- */

      function closeModal() {
        if (modalKeyHandler) {
          document.removeEventListener('keydown', modalKeyHandler);
          modalKeyHandler = null;
        }
        if (modalEl) {
          modalEl.remove();
          modalEl = null;
        }
        if (lastFocus && lastFocus.isConnected) {
          try { lastFocus.focus(); } catch (_) { /* ignore */ }
        }
        lastFocus = null;
      }

      function openKillModal(proc, trigger) {
        closeModal();
        lastFocus = trigger || document.activeElement;
        modalEl = R.el(`
          <div class="modal-back" role="presentation">
            <div class="modal" role="alertdialog" aria-modal="true" aria-labelledby="kill-title" aria-describedby="kill-text">
              <div class="modal-ico">${icon('alert', 22)}</div>
              <div class="modal-title" id="kill-title">End this task?</div>
              <div class="modal-text" id="kill-text">This force-closes <b>${esc(proc.name)}</b> <span class="mono">(PID ${proc.pid})</span>. Any unsaved work in that app will be lost.</div>
              <div class="modal-err" id="kill-err" hidden></div>
              <div class="modal-actions">
                <button class="btn btn-ghost" type="button" data-modal="cancel">Cancel</button>
                <button class="btn btn-danger" type="button" data-modal="confirm">${icon('close', 14)}<span>End task</span></button>
              </div>
            </div>
          </div>`);
        document.body.appendChild(modalEl);
        const cancelBtn = modalEl.querySelector('[data-modal="cancel"]');
        const confirmBtn = modalEl.querySelector('[data-modal="confirm"]');
        const errEl = modalEl.querySelector('#kill-err');

        modalEl.addEventListener('mousedown', (event) => {
          if (event.target === modalEl) closeModal();
        });
        cancelBtn.addEventListener('click', closeModal);
        confirmBtn.addEventListener('click', async () => {
          if (confirmBtn.disabled) return;
          confirmBtn.disabled = true;
          cancelBtn.disabled = true;
          confirmBtn.classList.add('is-busy');
          if (errEl) errEl.hidden = true;
          try {
            const res = await api.sys.killProcess(proc.pid);
            if (!alive) return;
            if (res && res.ok) {
              closeModal();
              ctx.toast(`Ended ${proc.name} (PID ${proc.pid})`, 'ok');
              load(false);
            } else {
              if (errEl) {
                errEl.hidden = false;
                errEl.textContent = (res && res.error) || 'Could not end this process.';
              }
              confirmBtn.disabled = false;
              cancelBtn.disabled = false;
              confirmBtn.classList.remove('is-busy');
            }
          } catch (err) {
            if (errEl) {
              errEl.hidden = false;
              errEl.textContent = String((err && err.message) || err || 'Could not end this process.');
            }
            confirmBtn.disabled = false;
            cancelBtn.disabled = false;
            confirmBtn.classList.remove('is-busy');
          }
        });
        modalKeyHandler = (event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            closeModal();
            return;
          }
          if (event.key === 'Tab' && modalEl) {
            const focusables = Array.from(modalEl.querySelectorAll('button:not([disabled])'));
            if (!focusables.length) return;
            const first = focusables[0];
            const last = focusables[focusables.length - 1];
            if (event.shiftKey && document.activeElement === first) {
              event.preventDefault();
              last.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
              event.preventDefault();
              first.focus();
            }
          }
        };
        document.addEventListener('keydown', modalKeyHandler);
        try { cancelBtn.focus(); } catch (_) { /* ignore */ }
      }

      /* ---------------- loading ---------------- */

      async function load(force) {
        if (loading || !alive) return;
        loading = true;
        const ico = refreshBtn ? refreshBtn.querySelector('.ico') : null;
        if (ico) ico.classList.add('spin');
        if (refreshBtn) refreshBtn.disabled = true;
        try {
          const res = await api.sys.processes(Boolean(force));
          if (!alive) return;
          if (res) {
            all = Array.isArray(res.list) ? res.list : [];
            summary = res.summary || null;
            ownPid = res.ownPid || 0;
            failed = false;
            const stamp = $('#pr-stamp');
            if (stamp) stamp.innerHTML = `${icon('clock', 12)} Updated ${new Date(res.ts || Date.now()).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
            renderSummary();
          } else {
            failed = !all.length;
          }
        } catch (_) {
          if (!alive) return;
          failed = !all.length;
        } finally {
          loading = false;
          if (alive) {
            if (ico) ico.classList.remove('spin');
            if (refreshBtn) refreshBtn.disabled = false;
            render();
          }
        }
      }

      /* ---------------- events ---------------- */

      root.addEventListener('click', (event) => {
        const th = event.target.closest('th[data-sort]');
        if (th) {
          const key = th.dataset.sort;
          if (sort.key === key) sort.dir = sort.dir === 'asc' ? 'desc' : 'asc';
          else sort = { key, dir: TEXT_KEYS.includes(key) ? 'asc' : 'desc' };
          render();
          return;
        }
        const killBtn = event.target.closest('[data-kill]');
        if (killBtn && !killBtn.disabled) {
          const proc = all.find((p) => p.pid === Number(killBtn.dataset.kill));
          if (proc) openKillModal(proc, killBtn);
        }
      });

      searchInput.addEventListener('input', () => {
        filter.query = searchInput.value || '';
        render();
      });
      stateSelect.addEventListener('change', () => {
        filter.state = stateSelect.value || 'all';
        render();
      });
      refreshBtn.addEventListener('click', () => {
        if (visible) load(true);
      });
      scrollEl.addEventListener('scroll', () => {
        scrollTop = scrollEl.scrollTop;
      });

      render();

      return {
        show() {
          visible = true;
          load(false);
          if (!timer) timer = setInterval(() => { if (visible && !document.hidden) load(false); }, 3000);
        },
        hide() {
          visible = false;
          if (timer) { clearInterval(timer); timer = null; }
        },
        live() {},
        destroy() {
          alive = false;
          visible = false;
          if (timer) clearInterval(timer);
          closeModal();
          root.innerHTML = '';
        }
      };
    }
  };
})();
