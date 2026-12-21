'use strict';

/**
 * Internet speed test using Cloudflare's public speed endpoints.
 * Runs entirely in the main process with Node's built-in fetch.
 */

const BASE = 'https://speed.cloudflare.com';
const DOWN_MS = 8000;
const UP_MS = 6000;
const LATENCY_SAMPLES = 6;
/* Cloudflare rejects single requests of 100 MB with HTTP 403; 25 MB per stream is safe. */
const DOWN_CHUNK_BYTES = 25 * 1024 * 1024;
const MIN_CHUNK = 64 * 1024;
const MAX_CHUNK = 48 * 1024 * 1024;
/* Cloudflare rejects Node's default user agent with HTTP 403. */
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

let active = null;

const now = () => Number(process.hrtime.bigint() / 1000n) / 1000;

function round(value, digits) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  const m = 10 ** digits;
  return Math.round(n * m) / m;
}

function mbps(bytes, ms) {
  if (!(ms > 0) || !(bytes > 0)) return 0;
  return (bytes * 8) / ms / 1000;
}

function makeSignal(controller) {
  const timeout = AbortSignal.timeout ? AbortSignal.timeout(20000) : null;
  if (timeout && AbortSignal.any) return AbortSignal.any([controller.signal, timeout]);
  return controller.signal;
}

function rand() {
  return Math.random().toString(36).slice(2, 10);
}

async function measureLatency(controller, emit) {
  const samples = [];
  // One warm-up request opens DNS / TLS so it does not skew the samples.
  try {
    const warm = await fetch(`${BASE}/__down?bytes=0&r=${rand()}`, { cache: 'no-store', headers: { 'user-agent': USER_AGENT }, signal: makeSignal(controller) });
    await warm.arrayBuffer();
  } catch (_) {
    /* the measured samples below will report a failure if the network is down */
  }
  for (let i = 0; i < LATENCY_SAMPLES; i += 1) {
    if (controller.signal.aborted) return { canceled: true };
    const start = now();
    const res = await fetch(`${BASE}/__down?bytes=0&r=${rand()}`, { cache: 'no-store', headers: { 'user-agent': USER_AGENT }, signal: makeSignal(controller) });
    if (!res.ok) throw new Error(`Latency request failed (HTTP ${res.status}).`);
    await res.arrayBuffer();
    const ms = now() - start;
    samples.push(ms);
    emit({ phase: 'latency', progress: (i + 1) / LATENCY_SAMPLES, mbps: 0, bytes: 0, latencyMs: round(Math.min(...samples), 1) });
  }
  const sorted = samples.slice().sort((a, b) => a - b);
  const latency = sorted[Math.floor(sorted.length / 2)];
  let jitter = 0;
  for (let i = 1; i < samples.length; i += 1) jitter += Math.abs(samples[i] - samples[i - 1]);
  jitter = samples.length > 1 ? jitter / (samples.length - 1) : 0;
  return { latencyMs: latency, jitterMs: jitter };
}

async function measureDownload(controller, emit) {
  const started = now();
  let total = 0;
  let lastEmit = 0;
  let requests = 0;

  while (now() - started < DOWN_MS) {
    if (controller.signal.aborted) return { canceled: true };
    const res = await fetch(`${BASE}/__down?bytes=${DOWN_CHUNK_BYTES}&r=${rand()}`, { cache: 'no-store', headers: { 'user-agent': USER_AGENT }, signal: makeSignal(controller) });
    if (!res.ok || !res.body) throw new Error(`Download request failed (HTTP ${res.status}).`);
    requests += 1;
    const reader = res.body.getReader();
    for (;;) {
      if (controller.signal.aborted) {
        try { await reader.cancel(); } catch (_) { /* ignore */ }
        return { canceled: true };
      }
      if (now() - started >= DOWN_MS) {
        try { await reader.cancel(); } catch (_) { /* ignore */ }
        break;
      }
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength) total += value.byteLength;
      const elapsed = now() - started;
      if (elapsed - lastEmit > 140) {
        lastEmit = elapsed;
        emit({
          phase: 'download',
          progress: Math.min(1, elapsed / DOWN_MS),
          mbps: round(mbps(total, elapsed), 2),
          bytes: total,
          elapsedMs: Math.round(elapsed)
        });
      }
    }
  }
  const elapsed = now() - started;
  return { bytes: total, elapsedMs: elapsed, mbps: mbps(total, elapsed), requests };
}

async function measureUpload(controller, emit) {
  // Probe with a small upload to size the next chunks sensibly.
  const probeBytes = 128 * 1024;
  const probeStart = now();
  const probe = await fetch(`${BASE}/__up`, {
    method: 'POST',
    body: Buffer.alloc(probeBytes, 1),
    headers: { 'content-type': 'application/octet-stream', 'user-agent': USER_AGENT },
    signal: makeSignal(controller)
  });
  if (!probe.ok) throw new Error(`Upload request failed (HTTP ${probe.status}).`);
  await probe.arrayBuffer();
  if (controller.signal.aborted) return { canceled: true };
  const probeMs = now() - probeStart;
  let speedBps = (probeBytes * 1000) / Math.max(1, probeMs);

  const started = now();
  let total = 0;
  let lastEmit = 0;

  while (now() - started < UP_MS) {
    if (controller.signal.aborted) return { canceled: true };
    const elapsed = now() - started;
    const remaining = UP_MS - elapsed;
    if (remaining < 120) break;
    let size = Math.round(Math.min(MAX_CHUNK, Math.max(MIN_CHUNK, speedBps)));
    // Keep the last request short so the test ends close to its target time.
    if (remaining < 1800) size = Math.round(Math.min(size, Math.max(MIN_CHUNK, (speedBps * remaining) / 1000)));
    size = Math.min(MAX_CHUNK, Math.max(MIN_CHUNK, size));
    const chunkStart = now();
    const res = await fetch(`${BASE}/__up`, {
      method: 'POST',
      body: Buffer.alloc(size, 1),
      headers: { 'content-type': 'application/octet-stream', 'user-agent': USER_AGENT },
      signal: makeSignal(controller)
    });
    if (!res.ok) throw new Error(`Upload request failed (HTTP ${res.status}).`);
    await res.arrayBuffer();
    const chunkMs = Math.max(1, now() - chunkStart);
    if (size === MAX_CHUNK || chunkMs > 250) {
      const observed = (size * 1000) / chunkMs;
      speedBps = speedBps * 0.35 + observed * 0.65;
    }
    total += size;
    const totalElapsed = now() - started;
    if (totalElapsed - lastEmit > 200 || totalElapsed >= UP_MS - 50) {
      lastEmit = totalElapsed;
      emit({
        phase: 'upload',
        progress: Math.min(1, totalElapsed / UP_MS),
        mbps: round(mbps(total, totalElapsed), 2),
        bytes: total,
        elapsedMs: Math.round(totalElapsed)
      });
    }
  }
  const elapsed = now() - started;
  return { bytes: total, elapsedMs: elapsed, mbps: mbps(total, elapsed) };
}

function isRunning() {
  return Boolean(active);
}

function cancel() {
  if (!active) return { ok: false, error: 'No speed test is running.' };
  active.canceled = true;
  try { active.controller.abort(); } catch (_) { /* ignore */ }
  return { ok: true };
}

async function run(onProgress) {
  if (active) return { ok: false, error: 'A speed test is already running.' };
  const controller = new AbortController();
  const runState = { controller, canceled: false };
  active = runState;

  let lastSent = 0;
  const emit = (payload) => {
    if (typeof onProgress !== 'function') return;
    const t = Date.now();
    if (payload.phase !== 'latency' && t - lastSent < 60) return;
    lastSent = t;
    try { onProgress(payload); } catch (_) { /* listener went away */ }
  };

  const startedAt = now();
  const totalBudget = 1200 + LATENCY_SAMPLES * 400 + DOWN_MS + UP_MS;

  try {
    emit({ phase: 'latency', progress: 0, mbps: 0, bytes: 0, overall: 0.02 });
    const lat = await measureLatency(controller, (p) => emit({ ...p, overall: 0.01 + p.progress * 0.09 }));
    if (lat.canceled || runState.canceled) return { ok: false, canceled: true, error: 'Speed test canceled.' };

    emit({ phase: 'download', progress: 0, mbps: 0, bytes: 0, latencyMs: round(lat.latencyMs, 1), jitterMs: round(lat.jitterMs, 1), overall: 0.1 });
    const down = await measureDownload(controller, (p) => emit({
      ...p,
      latencyMs: round(lat.latencyMs, 1),
      jitterMs: round(lat.jitterMs, 1),
      overall: 0.1 + p.progress * 0.5
    }));
    if (down.canceled || runState.canceled) return { ok: false, canceled: true, error: 'Speed test canceled.' };

    emit({ phase: 'upload', progress: 0, mbps: 0, bytes: 0, downMbps: round(down.mbps, 2), latencyMs: round(lat.latencyMs, 1), jitterMs: round(lat.jitterMs, 1), overall: 0.6 });
    const up = await measureUpload(controller, (p) => emit({
      ...p,
      downMbps: round(down.mbps, 2),
      latencyMs: round(lat.latencyMs, 1),
      jitterMs: round(lat.jitterMs, 1),
      overall: 0.6 + p.progress * 0.4
    }));
    if (up.canceled || runState.canceled) return { ok: false, canceled: true, error: 'Speed test canceled.' };

    const result = {
      ok: true,
      server: 'Cloudflare',
      downMbps: round(down.mbps, 2),
      upMbps: round(up.mbps, 2),
      latencyMs: round(lat.latencyMs, 1),
      jitterMs: round(lat.jitterMs, 1),
      downBytes: down.bytes,
      upBytes: up.bytes,
      durationMs: Math.round(now() - startedAt),
      ts: Date.now()
    };
    emit({
      phase: 'done',
      progress: 1,
      overall: 1,
      mbps: result.upMbps,
      bytes: result.upBytes,
      downMbps: result.downMbps,
      upMbps: result.upMbps,
      latencyMs: result.latencyMs,
      jitterMs: result.jitterMs
    });
    return result;
  } catch (err) {
    if (runState.canceled || (err && (err.name === 'AbortError' || /aborted/i.test(String(err.message || ''))))) {
      return { ok: false, canceled: true, error: 'Speed test canceled.' };
    }
    const msg = String((err && err.message) || err);
    const friendly = /fetch failed|ENOTFOUND|EAI_AGAIN|ECONN|network/i.test(msg)
      ? 'Could not reach the Cloudflare speed test service. Check your internet connection.'
      : msg;
    return { ok: false, error: friendly };
  } finally {
    if (active === runState) active = null;
  }
}

module.exports = { run, cancel, isRunning };
