'use strict';

const path = require('path');
const { runPowerShellFile, runElevated } = require('./elevate');

/**
 * Game Mode / Standard Mode switcher.
 *
 * scripts/game-mode.ps1 captures the exact previous value (or absence) of
 * every setting it touches into a JSON backup before applying the gaming
 * profile. Switching back restores that backup byte-for-byte and removes it.
 * HKLM, power-plan and other system changes need administrator rights, so the
 * helper is re-run elevated through a single UAC prompt when necessary.
 */

const SCRIPT = path.join(__dirname, '..', '..', 'scripts', 'game-mode.ps1');

let backupFile = null;
let busy = false;
let cache = { at: 0, state: null };

const STATUS_TTL = 1800;

function init(userDataDir) {
  if (!userDataDir) return;
  backupFile = path.join(userDataDir, 'game-mode.json');
}

function baseArgs(action) {
  const args = ['-Action', action];
  if (backupFile) args.push('-BackupFile', backupFile);
  return args;
}

async function status(force = false) {
  if (!backupFile) return { ok: false, error: 'Game Mode is not ready yet.' };
  if (!force && cache.state && Date.now() - cache.at < STATUS_TTL) return cache.state;
  const res = await runPowerShellFile(SCRIPT, baseArgs('status'), { timeoutMs: 25000 });
  if (res && res.ok) cache = { at: Date.now(), state: res };
  return res || { ok: false, error: 'The Game Mode helper returned no result.' };
}

async function apply(action) {
  if (busy) return { ok: false, error: 'A Game Mode change is already in progress.' };
  if (!backupFile) return { ok: false, error: 'Game Mode is not ready yet.' };
  busy = true;
  cache = { at: 0, state: null };
  try {
    const args = baseArgs(action);
    let res = await runPowerShellFile(SCRIPT, args, { timeoutMs: 40000 });
    if (res && res.needsElevation) {
      res = await runElevated(SCRIPT, args, { timeoutMs: 180000 });
    }
    return res || { ok: false, error: 'The Game Mode helper returned no result.' };
  } finally {
    busy = false;
    cache = { at: 0, state: null };
  }
}

function enable() {
  return apply('enable');
}

function disable() {
  return apply('disable');
}

module.exports = { init, status, enable, disable };
