'use strict';

const path = require('path');
const { runPowerShellFile, runElevated } = require('./elevate');

const SCRIPT = path.join(__dirname, '..', '..', 'scripts', 'device-manage.ps1');

function normMac(value) {
  const hex = String(value || '').replace(/[^0-9a-fA-F]/g, '').toUpperCase();
  return hex.length === 12 ? hex : '';
}

function macFromId(id) {
  const m = /DEV_([0-9A-Fa-f]{12})/i.exec(String(id || ''));
  return m ? m[1].toUpperCase() : '';
}

function normalizeBluetooth(res) {
  const list = Array.isArray(res && res.bluetooth) ? res.bluetooth : [];
  return list
    .filter((b) => b && b.mac)
    .map((b) => ({
      id: String(b.id || ''),
      name: String(b.name || 'Bluetooth device'),
      mac: normMac(b.mac),
      present: Boolean(b.present),
      status: String(b.status || ''),
      connected: Boolean(b.present)
    }));
}

async function listBluetooth(force = false) {
  void force;
  const res = await runPowerShellFile(SCRIPT, ['-Action', 'list'], { timeoutMs: 20000 });
  if (res && res.ok) return normalizeBluetooth(res);
  return null;
}

async function removeBluetooth(payload) {
  const data = payload && typeof payload === 'object' ? payload : {};
  const id = String(data.id || '').slice(0, 400);
  const mac = normMac(data.mac) || macFromId(id);
  if (!mac) return { ok: false, error: 'This Bluetooth device has no valid address to unpair.' };
  const args = ['-Action', 'remove-bluetooth', '-Mac', mac];
  if (id) args.push('-Id', id);

  let res = await runPowerShellFile(SCRIPT, args, { timeoutMs: 40000 });
  if (res && res.needsElevation) {
    res = await runElevated(SCRIPT, args, { timeoutMs: 120000 });
  }
  return res || { ok: false, error: 'The Bluetooth helper returned no result.' };
}

async function removePrinter(name) {
  const printerName = String(name || '').trim();
  if (!printerName || printerName.length > 300) return { ok: false, error: 'No valid printer name was provided.' };
  const args = ['-Action', 'remove-printer', '-Name', printerName];
  let res = await runPowerShellFile(SCRIPT, args, { timeoutMs: 40000 });
  if (res && res.needsElevation) {
    res = await runElevated(SCRIPT, args, { timeoutMs: 120000 });
  }
  return res || { ok: false, error: 'The printer helper returned no result.' };
}

module.exports = { listBluetooth, removeBluetooth, removePrinter };
