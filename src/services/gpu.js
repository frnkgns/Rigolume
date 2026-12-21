'use strict';

const path = require('path');
const { spawn } = require('child_process');

/**
 * GPU telemetry helper.
 *
 * Windows exposes GPU engine utilisation and adapter memory through the
 * "GPU Performance Counters" WMI class. systeminformation does not surface
 * those counters (and many integrated GPUs have no VRAM reporting), so a
 * small persistent PowerShell helper streams them to us as JSON lines.
 */

let child = null;
let latest = null;
let backoffUntil = 0;
let stopping = false;
let failedAt = 0;

function scriptPath() {
  return path.join(__dirname, '..', '..', 'scripts', 'gpu-counter.ps1');
}

function start() {
  if (process.platform !== 'win32' || stopping || child) return;
  if (Date.now() < backoffUntil) return;

  let proc;
  try {
    proc = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-WindowStyle',
        'Hidden',
        '-File',
        scriptPath()
      ],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
    );
  } catch (_) {
    backoffUntil = Date.now() + 15000;
    return;
  }

  child = proc;
  let buffer = '';

  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', (chunk) => {
    buffer += chunk;
    let nl;
    while ((nl = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line.startsWith('{')) continue;
      try {
        const o = JSON.parse(line);
        if (typeof o.util !== 'number' || !Number.isFinite(o.util)) continue;
        latest = {
          t: Number(o.t) || Date.now(),
          util: Math.max(0, Math.min(100, o.util)),
          sharedBytes: Number.isFinite(Number(o.sharedBytes)) ? Number(o.sharedBytes) : 0,
          dedicatedBytes: Number.isFinite(Number(o.dedicatedBytes)) ? Number(o.dedicatedBytes) : 0,
          receivedAt: Date.now()
        };
      } catch (_) {
        /* ignore malformed partial line */
      }
    }
  });

  // Drain stderr so the pipe can never fill up and block PowerShell.
  proc.stderr.on('data', () => {});

  proc.on('error', () => {
    if (child === proc) child = null;
    backoffUntil = Date.now() + 15000;
    failedAt = Date.now();
  });

  proc.on('exit', () => {
    if (child === proc) child = null;
    if (!stopping) {
      backoffUntil = Date.now() + 4000;
      if (!latest) failedAt = Date.now();
    }
  });
}

/** 'live' | 'starting' | 'unavailable' | 'unsupported' */
function status() {
  if (process.platform !== 'win32') return 'unsupported';
  if (latest && Date.now() - latest.receivedAt <= 15000) return 'live';
  if (child) return 'starting';
  if (failedAt && Date.now() - failedAt < 12000) return 'unavailable';
  return 'starting';
}

function getState() {
  if (process.platform !== 'win32') return null;

  if (!child && (!latest || Date.now() - latest.receivedAt > 6000)) {
    start();
  }

  // If the helper hung, stop trusting stale numbers and restart it.
  if (child && latest && Date.now() - latest.receivedAt > 20000) {
    try {
      child.kill();
    } catch (_) {
      /* ignore */
    }
    child = null;
    backoffUntil = Date.now() + 1000;
    start();
  }

  if (!latest) return null;
  if (Date.now() - latest.receivedAt > 15000) return null;
  return latest;
}

function stop() {
  stopping = true;
  if (child) {
    const proc = child;
    child = null;
    try {
      proc.kill();
    } catch (_) {
      /* ignore */
    }
  }
}

module.exports = { start, getState, status, stop };
