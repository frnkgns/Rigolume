'use strict';

/* Borderless overlay shown briefly on one display when the user clicks
   "Identify" on the Displays page. Auto-closes after ~3.4s; the main process
   force-closes it after ~4.5s as a safety net. */
(function () {
  const R = window.Rigo;
  const api = window.rigolume;
  const params = new URLSearchParams(window.location.search);

  const numEl = document.getElementById('num');
  const labelEl = document.getElementById('label');
  const primaryEl = document.getElementById('primary');
  const brandIco = document.getElementById('brand-ico');
  const card = document.querySelector('.id-card');

  const n = params.get('n') || '1';
  const label = params.get('label') || `Display ${n}`;
  const primary = params.get('primary') === '1';

  if (numEl) numEl.textContent = n;
  if (labelEl) labelEl.textContent = label;
  if (primaryEl) primaryEl.hidden = !primary;
  if (brandIco && R) brandIco.innerHTML = R.icon('wave', 15);
  if (card) card.classList.toggle('primary', primary);

  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    try {
      if (api && api.displays && api.displays.closeIdentify) api.displays.closeIdentify();
      else window.close();
    } catch (_) {
      try { window.close(); } catch (__) { /* ignore */ }
    }
  }

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close();
  });
  setTimeout(close, 3400);
})();
