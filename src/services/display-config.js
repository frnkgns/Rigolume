'use strict';

const fs = require('fs');
const path = require('path');
const { screen } = require('electron');
const { runPowerShellFile, tempFile, cleanup } = require('./elevate');

const SCRIPT = path.join(__dirname, '..', '..', 'scripts', 'display-config.ps1');
const ORIENTATION_DEG = { 0: 0, 1: 90, 2: 180, 3: 270 };

function displayNumber(device, fallback) {
  const m = /DISPLAY(\d+)/i.exec(String(device || ''));
  return m ? Number(m[1]) : fallback;
}

function electronFields(e) {
  if (!e) return {};
  return {
    id: e.id,
    electronBounds: e.bounds,
    workArea: e.workArea,
    workAreaSize: e.workAreaSize,
    scaleFactor: e.scaleFactor,
    rotation: e.rotation,
    internal: Boolean(e.internal),
    colorDepth: e.colorDepth,
    depthPerComponent: typeof e.depthPerComponent === 'number' ? e.depthPerComponent : null,
    colorSpace: e.colorSpace || null,
    displayFrequency: Number.isFinite(Number(e.displayFrequency)) ? Number(e.displayFrequency) : null
  };
}

function fromElectron(e, i, primaryId) {
  const scale = Number(e.scaleFactor) || 1;
  const x = Math.round((e.bounds ? e.bounds.x : 0) * scale);
  const y = Math.round((e.bounds ? e.bounds.y : 0) * scale);
  const width = Math.round((e.size ? e.size.width : 0) * scale);
  const height = Math.round((e.size ? e.size.height : 0) * scale);
  return {
    device: `electron:${e.id}`,
    index: i + 1,
    label: String(e.label || '').trim() || (e.internal ? 'Built-in display' : `Display ${i + 1}`),
    description: e.internal ? 'Built-in display' : 'Display',
    primary: e.id === primaryId,
    x,
    y,
    width,
    height,
    physicalWidth: width,
    physicalHeight: height,
    size: { width: e.size ? e.size.width : width, height: e.size ? e.size.height : height },
    refreshHz: Number.isFinite(Number(e.displayFrequency)) ? Number(e.displayFrequency) : null,
    bitsPerPixel: Number(e.colorDepth) || 32,
    orientation: 0,
    editable: false,
    source: 'electron',
    ...electronFields(e)
  };
}

function electronState() {
  const primary = screen.getPrimaryDisplay();
  const displays = screen.getAllDisplays().map((e, i) => fromElectron(e, i, primary.id));
  return {
    ok: true,
    source: 'electron',
    editable: false,
    displays,
    primary: displays.find((d) => d.primary) ? displays.find((d) => d.primary).device : null
  };
}

function mergeDisplays(winList) {
  const primary = screen.getPrimaryDisplay();
  const electron = screen.getAllDisplays();
  const used = new Set();
  const displays = winList.map((w, i) => {
    const orientationDeg = ORIENTATION_DEG[Number(w.orientation) || 0] || 0;
    let match = electron.find((e) => {
      if (used.has(e.id)) return false;
      const sc = Number(e.scaleFactor) || 1;
      const ew = Math.round(e.size.width * sc);
      const eh = Math.round(e.size.height * sc);
      const rot = ((Number(e.rotation) || 0) % 360 + 360) % 360;
      return ew === w.width && eh === w.height && rot === orientationDeg;
    });
    if (!match) {
      match = electron.find((e) => !used.has(e.id) && Math.round(e.size.width * (e.scaleFactor || 1)) === w.width);
    }
    if (!match) match = electron.find((e) => !used.has(e.id));
    if (match) used.add(match.id);
    const index = displayNumber(w.device, i + 1);
    const label = (match && String(match.label || '').trim()) || (match && match.internal ? 'Built-in display' : `Display ${index}`);
    return {
      device: w.device,
      index,
      label,
      description: w.description || (match && match.internal ? 'Built-in display' : 'Display'),
      primary: Boolean(w.primary),
      x: w.x,
      y: w.y,
      width: w.width,
      height: w.height,
      physicalWidth: w.width,
      physicalHeight: w.height,
      size: match ? { width: match.size.width, height: match.size.height } : { width: w.width, height: w.height },
      refreshHz: Number(w.refresh) || (match && Number(match.displayFrequency)) || null,
      bitsPerPixel: Number(w.bitsPerPixel) || Number(match && match.colorDepth) || 32,
      orientation: Number(w.orientation) || 0,
      editable: true,
      source: 'win32',
      ...electronFields(match || undefined),
      id: match ? match.id : w.device,
      workArea: match ? match.workArea : { x: w.x, y: w.y, width: w.width, height: w.height },
      workAreaSize: match ? match.workAreaSize : { width: w.width, height: w.height },
      scaleFactor: match ? match.scaleFactor : 1,
      rotation: match ? match.rotation : orientationDeg,
      internal: match ? Boolean(match.internal) : false,
      colorDepth: match ? match.colorDepth : Number(w.bitsPerPixel) || 32
    };
  });
  if (!displays.some((d) => d.primary) && displays.length) {
    displays[0].primary = true;
  }
  return displays;
}

let cache = { at: 0, state: null };

async function getState(force = false) {
  if (!force && cache.state && Date.now() - cache.at < 2500) return cache.state;
  if (process.platform !== 'win32') {
    const state = electronState();
    cache = { at: Date.now(), state };
    return state;
  }
  const res = await runPowerShellFile(SCRIPT, ['-Action', 'list'], { timeoutMs: 20000 });
  let state;
  if (res && res.ok && Array.isArray(res.displays) && res.displays.length) {
    const displays = mergeDisplays(res.displays);
    state = {
      ok: true,
      source: 'win32',
      editable: true,
      displays,
      primary: displays.find((d) => d.primary) ? displays.find((d) => d.primary).device : null
    };
  } else {
    state = electronState();
    state.note = (res && res.error) || 'Windows display details were unavailable; showing detected layout read-only.';
  }
  cache = { at: Date.now(), state };
  return state;
}

function validateLayout(layout, current) {
  if (!Array.isArray(layout)) return { error: 'The layout is missing.' };
  const curByDevice = new Map(current.displays.map((d) => [d.device, d]));
  if (layout.length !== current.displays.length) return { error: 'Every connected display must be included in the layout.' };
  const seen = new Set();
  const items = [];
  for (const raw of layout) {
    const device = String((raw && raw.device) || '');
    const cur = curByDevice.get(device);
    if (!cur) return { error: 'The layout refers to a display that is no longer connected.' };
    if (seen.has(device)) return { error: 'A display appears more than once in the layout.' };
    seen.add(device);
    const x = Number(raw.x);
    const y = Number(raw.y);
    if (!Number.isInteger(x) || !Number.isInteger(y)) return { error: 'Display positions must be whole numbers.' };
    if (Math.abs(x) > 100000 || Math.abs(y) > 100000) return { error: 'Display positions are out of range.' };
    items.push({ device, x, y, width: cur.width, height: cur.height });
  }
  for (let i = 0; i < items.length; i += 1) {
    for (let j = i + 1; j < items.length; j += 1) {
      const a = items[i];
      const b = items[j];
      if (a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y) {
        return { error: 'Displays cannot overlap. Move them edge to edge.' };
      }
    }
  }
  const atOrigin = items.filter((it) => it.x === 0 && it.y === 0);
  if (atOrigin.length !== 1) return { error: 'Exactly one display must sit at the top-left origin (0, 0) to be the main display.' };
  const primaryDevice = atOrigin[0].device;
  const payload = items.map((it) => ({
    device: it.device,
    x: it.x,
    y: it.y,
    width: it.width,
    height: it.height,
    primary: it.device === primaryDevice
  }));
  return { payload, primaryDevice };
}

async function invokeApply(payload) {
  const file = tempFile('display-layout', '.json');
  try {
    fs.writeFileSync(file, JSON.stringify(payload), 'utf8');
    const res = await runPowerShellFile(SCRIPT, ['-Action', 'apply', '-ConfigFile', file], { timeoutMs: 25000 });
    if (res && res.ok) return { ok: true };
    const detail = res && res.results
      ? res.results.filter((r) => r && r.code !== 0).map((r) => `${r.device}: ${r.message}`).join('; ')
      : '';
    return { ok: false, error: (res && res.error) || detail || 'Windows rejected the display layout.' };
  } finally {
    cleanup(file);
  }
}

async function applyLayout(layout) {
  const current = await getState(true);
  if (!current.editable) return { ok: false, error: 'This PC does not allow layout changes from Rigolume.', state: current };
  const check = validateLayout(layout, current);
  if (check.error) return { ok: false, error: check.error, state: current };

  const result = await invokeApply(check.payload);
  if (!result.ok) {
    // Best effort: put the staged positions back to the saved layout.
    const previous = current.displays.map((d) => ({
      device: d.device,
      x: d.x,
      y: d.y,
      width: d.width,
      height: d.height,
      primary: d.primary
    }));
    await invokeApply(previous);
    cache = { at: 0, state: null };
    return { ok: false, error: result.error, state: await getState(true) };
  }

  await new Promise((resolve) => setTimeout(resolve, 550));
  cache = { at: 0, state: null };
  const state = await getState(true);
  return { ok: true, state, primary: check.primaryDevice };
}

module.exports = { getState, applyLayout, validateLayout };
