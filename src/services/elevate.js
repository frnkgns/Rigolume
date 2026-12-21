'use strict';

const { execFile, spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

/**
 * Helpers for running the bundled PowerShell helper scripts, either as the
 * current user or elevated through a single UAC prompt.
 */

function ipcDir() {
  const dir = path.join(os.tmpdir(), 'rigolume-ipc');
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch (_) {
    /* ignore */
  }
  return dir;
}

function tempFile(prefix, ext) {
  const unique = `${Date.now()}-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  return path.join(ipcDir(), `${prefix}-${unique}${ext || ''}`);
}

function parseJsonOutput(stdout) {
  const text = String(stdout || '').replace(/^\uFEFF/, '').trim();
  if (!text) return null;
  const candidates = [text];
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (lines[i].startsWith('{') && lines[i].endsWith('}')) {
      candidates.push(lines[i]);
      break;
    }
  }
  for (const candidate of candidates) {
    try {
      const value = JSON.parse(candidate);
      if (value && typeof value === 'object') return value;
    } catch (_) {
      /* try next */
    }
  }
  return null;
}

function readJsonFile(file) {
  try {
    const raw = fs.readFileSync(file, 'utf8');
    const value = parseJsonOutput(raw);
    return value || null;
  } catch (_) {
    return null;
  }
}

function cleanup(file) {
  try {
    if (file && fs.existsSync(file)) fs.unlinkSync(file);
  } catch (_) {
    /* ignore */
  }
}

/** Resolves a bundled helper script, including inside an asar-packaged app. */
function helperScript(name) {
  const file = path.join(__dirname, '..', '..', 'scripts', name);
  if (file.includes('app.asar')) {
    return file.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
  }
  return file;
}

/** Runs a PowerShell script file at the current privilege level and resolves its JSON result. */
function runPowerShellFile(scriptPath, args = [], { timeoutMs = 90000 } = {}) {
  return new Promise((resolve) => {
    const fullArgs = [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-WindowStyle',
      'Hidden',
      '-File',
      scriptPath,
      ...args.map(String)
    ];
    execFile(
      'powershell.exe',
      fullArgs,
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
      (err, stdout, stderr) => {
        const out = parseJsonOutput(stdout);
        if (out) {
          resolve(out);
          return;
        }
        if (err && err.killed) {
          resolve({ ok: false, error: 'The Windows helper timed out.' });
          return;
        }
        const detail = String(stderr || (err && err.message) || '').trim();
        resolve({ ok: false, error: detail ? detail.slice(0, 600) : 'The Windows helper returned no result.' });
      }
    );
  });
}

function psString(value) {
  return "'" + String(value).replace(/'/g, "''") + "'";
}

/**
 * Runs a PowerShell script elevated (one UAC prompt) and resolves the JSON it
 * writes to `-ResultFile`. If the user declines the prompt the result has
 * `canceled: true`.
 */
function runElevated(scriptPath, args = [], { timeoutMs = 150000 } = {}) {
  return new Promise((resolve) => {
    const resultFile = tempFile('elev-result', '.json');
    cleanup(resultFile);

    const childArgs = [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-WindowStyle',
      'Hidden',
      '-File',
      scriptPath,
      ...args.map(String),
      '-ResultFile',
      resultFile
    ];
    const argLine = childArgs
      .map((a) => (/[\s"]/.test(a) ? '"' + String(a).replace(/"/g, '\\"') + '"' : String(a)))
      .join(' ');

    const outer = `
$ErrorActionPreference = 'Stop'
try {
  $p = Start-Process -FilePath 'powershell.exe' -Verb RunAs -ArgumentList ${psString(argLine)} -PassThru -Wait
  if (Test-Path -LiteralPath ${psString(resultFile)}) {
    $raw = [System.IO.File]::ReadAllText(${psString(resultFile)})
    [Console]::Out.Write($raw)
  } else {
    $code = -1
    try { $code = $p.ExitCode } catch {}
    [Console]::Out.Write((@{ ok = $false; error = ('The elevated helper exited with code ' + $code + '.') } | ConvertTo-Json -Compress))
  }
} catch {
  $msg = $_.Exception.Message
  if ($msg -match 'canceled|cancelled|1223') {
    [Console]::Out.Write((@{ ok = $false; canceled = $true; error = 'Administrator permission was not granted.' } | ConvertTo-Json -Compress))
  } else {
    [Console]::Out.Write((@{ ok = $false; error = ('Could not start the elevated helper: ' + $msg) } | ConvertTo-Json -Compress))
  }
}
`;

    const encoded = Buffer.from(outer, 'utf16le').toString('base64');
    let child;
    try {
      child = spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
        { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
      );
    } catch (err) {
      cleanup(resultFile);
      resolve({ ok: false, error: `Could not start PowerShell: ${(err && err.message) || err}` });
      return;
    }

    let stdout = '';
    let stderr = '';
    let settled = false;
    const done = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup(resultFile);
      resolve(value);
    };
    const timer = setTimeout(() => {
      try { child.kill(); } catch (_) { /* ignore */ }
      done({ ok: false, error: 'Timed out waiting for the elevated helper.' });
    }, timeoutMs);

    child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf8'); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });
    child.on('error', (err) => {
      done({ ok: false, error: `Could not start PowerShell: ${(err && err.message) || err}` });
    });
    child.on('close', () => {
      let out = parseJsonOutput(stdout);
      if (!out) out = readJsonFile(resultFile);
      if (!out) {
        const detail = stderr.trim();
        out = { ok: false, error: detail ? detail.slice(0, 600) : 'The elevated helper returned no result.' };
      }
      done(out);
    });
  });
}

module.exports = {
  ipcDir,
  tempFile,
  parseJsonOutput,
  readJsonFile,
  cleanup,
  helperScript,
  runPowerShellFile,
  runElevated
};
