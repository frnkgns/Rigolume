'use strict';

const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const { runPowerShellFile } = require('./elevate');

/**
 * Storage cleanup service.
 *
 * Discovers user-scope caches and temporary files, scans them asynchronously
 * (with progress, cached results and no symlink/junction traversal) and removes
 * only the categories the user explicitly confirmed. The Recycle Bin is
 * emptied through the Windows shell via scripts/recycle-bin.ps1.
 */

const RECYCLE_SCRIPT = path.join(__dirname, '..', '..', 'scripts', 'recycle-bin.ps1');
const SCAN_TTL = 30000;

const LOCAL = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const ROAMING = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
const TEMP = process.env.TEMP || process.env.TMP || os.tmpdir();
const HOME = os.homedir();
const RIGOLUME_DATA = path.join(ROAMING, 'Rigolume');

const CHROMIUM_CACHE_DIRS = [
  'Cache',
  'Code Cache',
  'GPUCache',
  'DawnCache',
  'DawnGraphiteCache',
  'DawnWebGPUCache',
  'GrShaderCache',
  'ShaderCache',
  path.join('Service Worker', 'CacheStorage'),
  path.join('Service Worker', 'ScriptCache')
];

const CHROMIUM_BROWSERS = [
  { name: 'Chrome', root: path.join(LOCAL, 'Google', 'Chrome', 'User Data') },
  { name: 'Edge', root: path.join(LOCAL, 'Microsoft', 'Edge', 'User Data') },
  { name: 'Brave', root: path.join(LOCAL, 'BraveSoftware', 'Brave-Browser', 'User Data') },
  { name: 'Chromium', root: path.join(LOCAL, 'Chromium', 'User Data') },
  { name: 'Vivaldi', root: path.join(LOCAL, 'Vivaldi', 'User Data') },
  { name: 'Opera', root: path.join(LOCAL, 'Opera Software', 'Opera Stable') }
];

const FIREFOX_ROOTS = [
  path.join(LOCAL, 'Mozilla', 'Firefox', 'Profiles'),
  path.join(ROAMING, 'Mozilla', 'Firefox', 'Profiles')
];

const EXPLORER_CACHE_DIR = path.join(LOCAL, 'Microsoft', 'Windows', 'Explorer');
const EXPLORER_CACHE_RE = /^(thumbcache|iconcache)_[0-9a-zA-Z]+\.db$/i;

function displayPath(p) {
  if (!p) return '';
  let out = String(p);
  const pairs = [
    [LOCAL, '%LOCALAPPDATA%'],
    [ROAMING, '%APPDATA%'],
    [TEMP, '%TEMP%'],
    [HOME, '~']
  ];
  for (const [from, to] of pairs) {
    if (!from) continue;
    if (out.toLowerCase() === from.toLowerCase()) return to;
    if (out.toLowerCase().startsWith(from.toLowerCase() + path.sep)) {
      out = to + out.slice(from.length);
      break;
    }
  }
  return out;
}

function normKey(p) {
  return path.resolve(String(p)).replace(/[\\/]+$/, '').toLowerCase();
}

async function listDirs(dir) {
  try {
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    return entries.filter((e) => e.isDirectory() && !e.isSymbolicLink()).map((e) => e.name);
  } catch (_) {
    return [];
  }
}

function existingDir(p) {
  try {
    const st = fs.lstatSync(p);
    return st.isDirectory() && !st.isSymbolicLink();
  } catch (_) {
    return false;
  }
}

function contentsLoc(p, exclude = []) {
  return { mode: 'contents', path: p, exclude: exclude.map((x) => normKey(x)) };
}

function filesLoc(dir, regex) {
  return { mode: 'files', path: dir, match: regex };
}

/* ------------------------------------------------------------------ */
/* Category definitions                                                */
/* ------------------------------------------------------------------ */

async function browserCacheLocations() {
  const locations = [];
  for (const browser of CHROMIUM_BROWSERS) {
    if (!existingDir(browser.root)) continue;
    const profiles = await listDirs(browser.root);
    const candidates = ['', ...profiles];
    for (const profile of candidates) {
      const base = profile ? path.join(browser.root, profile) : browser.root;
      for (const sub of CHROMIUM_CACHE_DIRS) {
        const dir = path.join(base, sub);
        if (existingDir(dir)) locations.push(contentsLoc(dir));
      }
    }
  }
  for (const root of FIREFOX_ROOTS) {
    if (!existingDir(root)) continue;
    const profiles = await listDirs(root);
    for (const profile of profiles) {
      for (const sub of ['cache2', 'startupCache', 'thumbnails']) {
        const dir = path.join(root, profile, sub);
        if (existingDir(dir)) locations.push(contentsLoc(dir));
      }
    }
  }
  const inetCache = path.join(LOCAL, 'Microsoft', 'Windows', 'INetCache');
  if (existingDir(inetCache)) locations.push(contentsLoc(inetCache));
  return locations;
}

function devCacheLocations() {
  const dirs = [
    path.join(LOCAL, 'npm-cache'),
    path.join(LOCAL, 'pip', 'cache'),
    path.join(LOCAL, 'Yarn', 'Cache'),
    path.join(LOCAL, 'Yarn', 'Berry'),
    path.join(LOCAL, 'pnpm-cache'),
    path.join(LOCAL, 'electron', 'Cache'),
    path.join(LOCAL, 'electron-builder', 'Cache')
  ];
  return dirs.filter(existingDir).map((d) => contentsLoc(d));
}

function crashDumpLocations() {
  const dirs = [
    path.join(LOCAL, 'CrashDumps'),
    path.join(LOCAL, 'Microsoft', 'Windows', 'WER', 'ReportQueue'),
    path.join(LOCAL, 'Microsoft', 'Windows', 'WER', 'ReportArchive'),
    path.join(LOCAL, 'Microsoft', 'Windows', 'WER', 'Temp')
  ];
  const locations = dirs.filter(existingDir).map((d) => contentsLoc(d));
  if (existingDir(EXPLORER_CACHE_DIR)) locations.push(filesLoc(EXPLORER_CACHE_DIR, EXPLORER_CACHE_RE));
  return locations;
}

function explorerCacheLocations() {
  if (!existingDir(EXPLORER_CACHE_DIR)) return [];
  return [filesLoc(EXPLORER_CACHE_DIR, EXPLORER_CACHE_RE)];
}

function rigolumeCacheLocations() {
  const dirs = [
    path.join(RIGOLUME_DATA, 'Cache'),
    path.join(RIGOLUME_DATA, 'Code Cache'),
    path.join(RIGOLUME_DATA, 'GPUCache'),
    path.join(RIGOLUME_DATA, 'DawnCache'),
    path.join(RIGOLUME_DATA, 'DawnGraphiteCache'),
    path.join(RIGOLUME_DATA, 'GrShaderCache'),
    path.join(RIGOLUME_DATA, 'ShaderCache'),
    path.join(RIGOLUME_DATA, 'Crashpad', 'reports')
  ];
  return dirs.filter(existingDir).map((d) => contentsLoc(d));
}

const CATEGORY_DEFS = [
  {
    id: 'recycle-bin',
    label: 'Recycle Bin',
    desc: 'Permanently empties the Recycle Bin on every drive. Deleted items cannot be restored.',
    icon: 'trash',
    color: '#ff5d7a',
    risk: 'high',
    recycle: true
  },
  {
    id: 'temp',
    label: 'Temporary files',
    desc: '%TEMP% contents left behind by installers and apps. Files currently in use are skipped.',
    icon: 'clock',
    color: '#ffc14d',
    risk: 'low',
    resolve: () => (existingDir(TEMP) ? [contentsLoc(TEMP, [path.join(TEMP, 'rigolume-ipc')])] : [])
  },
  {
    id: 'browser-cache',
    label: 'Browser caches',
    desc: 'Cached pages, scripts and images from Chrome, Edge, Brave, Chromium, Vivaldi, Opera, Firefox and Windows internet cache. Browsing history and passwords are not touched.',
    icon: 'overview',
    color: '#38d6ff',
    risk: 'low',
    resolve: browserCacheLocations
  },
  {
    id: 'dev-cache',
    label: 'Developer package caches',
    desc: 'Downloaded package caches for npm, pip, Yarn, pnpm and Electron. Packages re-download automatically when needed.',
    icon: 'system',
    color: '#9b7bff',
    risk: 'low',
    resolve: async () => devCacheLocations()
  },
  {
    id: 'crash-dumps',
    label: 'Crash dumps & error reports',
    desc: 'Windows crash dumps and error-report queues left by crashed applications.',
    icon: 'alert',
    color: '#ff7d5c',
    risk: 'low',
    resolve: async () => crashDumpLocations().filter((l) => l.mode === 'contents')
  },
  {
    id: 'explorer-cache',
    label: 'Explorer thumbnail & icon cache',
    desc: 'Cached thumbnails and icons Windows regenerates automatically. Files locked by Explorer are skipped.',
    icon: 'monitor',
    color: '#3ee6a8',
    risk: 'low',
    resolve: async () => explorerCacheLocations()
  },
  {
    id: 'rigolume-cache',
    label: 'Rigolume app cache',
    desc: 'Rigolume\'s own Chromium cache and crash reports. Files currently in use are skipped.',
    icon: 'wave',
    color: '#5b8cff',
    risk: 'low',
    resolve: async () => rigolumeCacheLocations()
  }
];

function publicCategory(def) {
  return {
    id: def.id,
    label: def.label,
    desc: def.desc,
    icon: def.icon,
    color: def.color,
    risk: def.risk
  };
}

/** Builds the selectable catalog with resolved locations (deduplicated across categories). */
async function resolveCategories() {
  const seen = new Set();
  const out = [];
  for (const def of CATEGORY_DEFS) {
    let locations = [];
    if (def.recycle) {
      locations = [{ mode: 'recycle', path: 'Recycle Bin', display: 'Recycle Bin (all drives)' }];
    } else if (typeof def.resolve === 'function') {
      try {
        locations = await def.resolve();
      } catch (_) {
        locations = [];
      }
      locations = locations.filter((loc) => {
        if (!loc || !loc.path) return false;
        const key = normKey(loc.path) + '|' + loc.mode;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      }).map((loc) => ({ ...loc, display: displayPath(loc.path) }));
    }
    out.push({ def, locations });
  }
  return out;
}

function catalog() {
  return CATEGORY_DEFS.map(publicCategory);
}

/* ------------------------------------------------------------------ */
/* Scanning                                                            */
/* ------------------------------------------------------------------ */

async function classify(ent, full) {
  if (ent.isSymbolicLink()) return 'link';
  if (ent.isDirectory()) return 'dir';
  if (ent.isFile()) return 'file';
  try {
    const st = await fsp.lstat(full);
    if (st.isSymbolicLink()) return 'link';
    if (st.isDirectory()) return 'dir';
    if (st.isFile()) return 'file';
  } catch (_) {
    /* unreadable */
  }
  return 'other';
}

function isExcluded(full, excludes) {
  if (!excludes || !excludes.length) return false;
  const lower = full.toLowerCase();
  for (const ex of excludes) {
    if (lower === ex || lower.startsWith(ex + path.sep)) return true;
  }
  return false;
}

async function scanLocation(loc) {
  const base = { path: loc.path, display: loc.display || displayPath(loc.path), exists: false, bytes: 0, files: 0 };
  if (loc.mode === 'recycle') return base;
  let st;
  try {
    st = await fsp.lstat(loc.path);
  } catch (_) {
    return base;
  }
  if (st.isSymbolicLink() || !st.isDirectory()) return base;
  base.exists = true;

  if (loc.mode === 'files') {
    let entries;
    try {
      entries = await fsp.readdir(loc.path, { withFileTypes: true });
    } catch (_) {
      return base;
    }
    for (const ent of entries) {
      if (!loc.match.test(ent.name)) continue;
      const full = path.join(loc.path, ent.name);
      try {
        const s = await fsp.lstat(full);
        if (!s.isFile() || s.isSymbolicLink()) continue;
        base.bytes += s.size;
        base.files += 1;
      } catch (_) {
        /* file vanished */
      }
    }
    return base;
  }

  const stack = [loc.path];
  let sinceYield = Date.now();
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch (_) {
      continue;
    }
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      if (isExcluded(full, loc.exclude)) continue;
      const kind = await classify(ent, full);
      if (kind === 'link') continue;
      if (kind === 'dir') {
        stack.push(full);
        continue;
      }
      if (kind !== 'file') continue;
      try {
        const s = await fsp.lstat(full);
        if (!s.isFile() || s.isSymbolicLink()) continue;
        base.bytes += s.size;
        base.files += 1;
      } catch (_) {
        /* file vanished */
      }
      if (Date.now() - sinceYield > 24) {
        sinceYield = Date.now();
        await new Promise((resolve) => setImmediate(resolve));
      }
    }
  }
  return base;
}

let scanCache = { at: 0, result: null };
let scanPromise = null;
let cleanBusy = false;

async function recycleInfo() {
  const res = await runPowerShellFile(RECYCLE_SCRIPT, ['-Action', 'info'], { timeoutMs: 25000 });
  if (res && res.ok) {
    return { items: Math.max(0, Number(res.items) || 0), bytes: Math.max(0, Number(res.bytes) || 0) };
  }
  return { items: 0, bytes: 0, error: (res && res.error) || null };
}

function emitProgress(onProgress, payload) {
  if (typeof onProgress !== 'function') return;
  try {
    onProgress(payload);
  } catch (_) {
    /* listener went away */
  }
}

async function performScan(onProgress) {
  const resolved = await resolveCategories();
  const categories = [];
  let totalBytes = 0;
  let totalFiles = 0;

  for (let i = 0; i < resolved.length; i += 1) {
    const { def, locations } = resolved[i];
    emitProgress(onProgress, { phase: 'scan', status: 'start', categoryId: def.id, label: def.label, index: i, total: resolved.length });

    if (def.recycle) {
      const info = await recycleInfo();
      const cat = {
        ...publicCategory(def),
        bytes: info.bytes,
        files: info.items,
        items: info.items,
        available: info.items > 0 || info.bytes > 0,
        error: info.error || null,
        locations: [{ path: 'Recycle Bin', display: 'Recycle Bin (all drives)', exists: info.items > 0, bytes: info.bytes, files: info.items }]
      };
      categories.push(cat);
      totalBytes += cat.bytes;
      totalFiles += cat.files;
      emitProgress(onProgress, { phase: 'scan', status: 'done', categoryId: def.id, label: def.label, index: i, total: resolved.length, bytes: cat.bytes, files: cat.files, items: cat.items });
      continue;
    }

    const locs = [];
    let bytes = 0;
    let files = 0;
    let lastEmit = 0;
    for (const loc of locations) {
      emitProgress(onProgress, { phase: 'scan', status: 'update', categoryId: def.id, label: def.label, index: i, total: resolved.length, bytes, files });
      const res = await scanLocation(loc);
      locs.push(res);
      bytes += res.bytes;
      files += res.files;
      // Let the event loop flush IPC between very large locations.
      const now = Date.now();
      if (now - lastEmit > 140) {
        lastEmit = now;
        emitProgress(onProgress, { phase: 'scan', status: 'update', categoryId: def.id, label: def.label, index: i, total: resolved.length, bytes, files });
        await new Promise((resolve) => setImmediate(resolve));
      }
    }
    const cat = {
      ...publicCategory(def),
      bytes,
      files,
      available: bytes > 0 || files > 0,
      locations: locs.filter((l) => l.exists)
    };
    categories.push(cat);
    totalBytes += bytes;
    totalFiles += files;
    emitProgress(onProgress, { phase: 'scan', status: 'done', categoryId: def.id, label: def.label, index: i, total: resolved.length, bytes, files, locations: cat.locations.map((l) => l.display) });
  }

  return {
    ok: true,
    scannedAt: Date.now(),
    totalBytes,
    totalFiles,
    categories
  };
}

async function scan({ force = false, onProgress } = {}) {
  if (!force && scanCache.result && Date.now() - scanCache.at < SCAN_TTL) {
    return scanCache.result;
  }
  if (scanPromise) return scanPromise;
  scanPromise = performScan(onProgress)
    .then((result) => {
      scanCache = { at: Date.now(), result };
      return result;
    })
    .catch((err) => ({
      ok: false,
      error: String((err && err.message) || err),
      scannedAt: Date.now(),
      totalBytes: 0,
      totalFiles: 0,
      categories: []
    }))
    .finally(() => {
      scanPromise = null;
    });
  return scanPromise;
}

/* ------------------------------------------------------------------ */
/* Cleaning                                                            */
/* ------------------------------------------------------------------ */

async function deleteContents(loc, onFile) {
  const stats = { freedBytes: 0, removedFiles: 0, skippedFiles: 0, skippedLinks: 0, errors: [] };
  const dirsToRemove = [];
  const stack = [loc.path];
  let sinceYield = Date.now();

  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch (_) {
      continue;
    }
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      if (isExcluded(full, loc.exclude)) continue;
      const kind = await classify(ent, full);
      if (kind === 'link') {
        stats.skippedLinks += 1;
        continue;
      }
      if (kind === 'dir') {
        dirsToRemove.push(full);
        stack.push(full);
        continue;
      }
      if (kind !== 'file') continue;
      let size = 0;
      try {
        const s = await fsp.lstat(full);
        if (!s.isFile() || s.isSymbolicLink()) {
          stats.skippedLinks += 1;
          continue;
        }
        size = s.size;
      } catch (_) {
        /* vanished */
      }
      try {
        await fsp.unlink(full);
        stats.freedBytes += size;
        stats.removedFiles += 1;
        if (onFile) onFile(size);
      } catch (err) {
        stats.skippedFiles += 1;
        const code = err && err.code;
        if (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES' && code !== 'ENOENT') {
          if (stats.errors.length < 4) stats.errors.push(`${displayPath(full)}: ${(err && err.message) || err}`);
        }
      }
      if (Date.now() - sinceYield > 30) {
        sinceYield = Date.now();
        await new Promise((resolve) => setImmediate(resolve));
      }
    }
  }

  for (let i = dirsToRemove.length - 1; i >= 0; i -= 1) {
    try {
      await fsp.rmdir(dirsToRemove[i]);
    } catch (_) {
      /* directory still holds skipped or locked files */
    }
  }
  return stats;
}

async function deleteMatchedFiles(loc, onFile) {
  const stats = { freedBytes: 0, removedFiles: 0, skippedFiles: 0, skippedLinks: 0, errors: [] };
  let entries;
  try {
    entries = await fsp.readdir(loc.path, { withFileTypes: true });
  } catch (_) {
    return stats;
  }
  for (const ent of entries) {
    if (!loc.match.test(ent.name)) continue;
    const full = path.join(loc.path, ent.name);
    let size = 0;
    try {
      const s = await fsp.lstat(full);
      if (!s.isFile() || s.isSymbolicLink()) continue;
      size = s.size;
    } catch (_) {
      continue;
    }
    try {
      await fsp.unlink(full);
      stats.freedBytes += size;
      stats.removedFiles += 1;
      if (onFile) onFile(size);
    } catch (err) {
      stats.skippedFiles += 1;
      const code = err && err.code;
      if (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES' && code !== 'ENOENT') {
        if (stats.errors.length < 4) stats.errors.push(`${displayPath(full)}: ${(err && err.message) || err}`);
      }
    }
  }
  return stats;
}

async function clean(ids, onProgress) {
  if (cleanBusy) return { ok: false, error: 'A cleanup is already running.' };
  const wanted = Array.isArray(ids) ? Array.from(new Set(ids.map((x) => String(x)))) : [];
  if (!wanted.length) return { ok: false, error: 'Select at least one item to remove.' };
  const known = new Set(CATEGORY_DEFS.map((d) => d.id));
  if (wanted.some((id) => !known.has(id))) return { ok: false, error: 'The selection contains an unknown cleanup category.' };

  cleanBusy = true;
  scanCache = { at: 0, result: null };
  const resolved = await resolveCategories();
  const chosen = resolved.filter((r) => wanted.includes(r.def.id));
  const total = chosen.length;

  const summary = {
    ok: true,
    freedBytes: 0,
    removedFiles: 0,
    skippedFiles: 0,
    skippedLinks: 0,
    errors: [],
    categories: [],
    recycleBin: null
  };

  let current = null;
  let lastEmit = 0;
  const report = (force = false) => {
    if (!current) return;
    const now = Date.now();
    if (!force && now - lastEmit < 130) return;
    lastEmit = now;
    emitProgress(onProgress, {
      phase: 'delete',
      categoryId: current.def.id,
      label: current.def.label,
      index: current.index,
      total,
      freedBytes: summary.freedBytes + current.freedBytes,
      removedFiles: summary.removedFiles + current.removedFiles,
      overall: (current.index + (current.estBytes > 0 ? Math.min(0.98, current.freedBytes / current.estBytes) : 0.4)) / Math.max(1, total)
    });
  };

  try {
    for (let i = 0; i < chosen.length; i += 1) {
      const { def, locations } = chosen[i];
      current = { def, index: i, freedBytes: 0, removedFiles: 0, skippedFiles: 0, estBytes: 0 };
      report(true);
      const catResult = {
        id: def.id,
        label: def.label,
        freedBytes: 0,
        removedFiles: 0,
        skippedFiles: 0,
        skippedLinks: 0,
        errors: []
      };

      if (def.recycle) {
        const res = await runPowerShellFile(RECYCLE_SCRIPT, ['-Action', 'empty'], { timeoutMs: 90000 });
        summary.recycleBin = res || { ok: false, error: 'The Recycle Bin helper returned no result.' };
        if (res && res.ok) {
          catResult.freedBytes = Math.max(0, Number(res.bytesFreed) || 0);
          catResult.removedFiles = Math.max(0, Number(res.itemsRemoved) || 0);
        } else {
          const msg = (res && res.error) || 'Windows could not empty the Recycle Bin.';
          catResult.errors.push(msg);
          summary.errors.push(`${def.label}: ${msg}`);
        }
      } else {
        for (const loc of locations) {
          // Estimate progress against the current location only; sizes may be
          // stale from a previous scan, so clamp the fraction.
          try {
            const s = await fsp.lstat(loc.path);
            if (!s.isDirectory() || s.isSymbolicLink()) continue;
          } catch (_) {
            continue;
          }
          if (loc.mode === 'files') {
            current.estBytes = 0;
            const st = await deleteMatchedFiles(loc, () => { report(); });
            catResult.freedBytes += st.freedBytes;
            catResult.removedFiles += st.removedFiles;
            catResult.skippedFiles += st.skippedFiles;
            catResult.skippedLinks += st.skippedLinks;
            if (st.errors.length) {
              catResult.errors.push(...st.errors);
              for (const e of st.errors) if (summary.errors.length < 8) summary.errors.push(`${def.label}: ${e}`);
            }
            current.freedBytes += st.freedBytes;
            current.removedFiles += st.removedFiles;
            report(true);
            continue;
          }
          current.estBytes = 0;
          const st = await deleteContents(loc, () => { report(); });
          catResult.freedBytes += st.freedBytes;
          catResult.removedFiles += st.removedFiles;
          catResult.skippedFiles += st.skippedFiles;
          catResult.skippedLinks += st.skippedLinks;
          if (st.errors.length) {
            catResult.errors.push(...st.errors);
            for (const e of st.errors) if (summary.errors.length < 8) summary.errors.push(`${def.label}: ${e}`);
          }
          current.freedBytes += st.freedBytes;
          current.removedFiles += st.removedFiles;
          report(true);
        }
      }

      summary.freedBytes += catResult.freedBytes;
      summary.removedFiles += catResult.removedFiles;
      summary.skippedFiles += catResult.skippedFiles;
      summary.skippedLinks += catResult.skippedLinks;
      summary.categories.push(catResult);
      report(true);
    }

    summary.ok = summary.errors.length === 0;
    if (!summary.ok) {
      summary.error = summary.errors[0] || 'Some items could not be removed.';
    }
    return summary;
  } catch (err) {
    summary.ok = false;
    summary.error = String((err && err.message) || err);
    return summary;
  } finally {
    current = null;
    cleanBusy = false;
    scanCache = { at: 0, result: null };
  }
}

module.exports = { catalog, scan, clean, resolveCategories };
