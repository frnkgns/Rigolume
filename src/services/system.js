'use strict';

const os = require('os');
const si = require('systeminformation');
const gpu = require('./gpu');
const deviceManage = require('./device-manage');

const STATIC_TTL = 6 * 60 * 60 * 1000;
const cache = new Map();

/* Low-spec PCs keep cached samples longer so slow PowerShell/WMI sources are
   polled less often while the UI still refreshes smoothly. */
let liteMode = false;

function configure(options) {
  if (options && typeof options === 'object') liteMode = Boolean(options.lite);
}

function invalidate(keys) {
  const list = Array.isArray(keys) ? keys : [keys];
  for (const key of list) {
    const k = String(key || '');
    if (!k) continue;
    for (const existing of Array.from(cache.keys())) {
      if (existing === k || existing.startsWith(`${k}:`)) cache.delete(existing);
    }
  }
}

function arr(value) {
  return Array.isArray(value) ? value : [];
}

function num(value, fallback = null) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function round(value, digits = 1) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  const m = 10 ** digits;
  return Math.round(n * m) / m;
}

function pct(part, total) {
  const p = Number(part);
  const t = Number(total);
  if (!Number.isFinite(p) || !Number.isFinite(t) || t <= 0) return 0;
  return Math.max(0, Math.min(100, (p / t) * 100));
}

function text(value) {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

/**
 * Small stale-while-error cache. Entries keep the last good value if a later
 * refresh fails, and concurrent callers share the same in-flight promise.
 */
function cached(key, ttlMs, loader, { force = false } = {}) {
  const now = Date.now();
  const existing = cache.get(key);
  const ttl = liteMode ? Math.round(ttlMs * 1.6) : ttlMs;

  if (!force && existing && existing.hasValue && now - existing.at < ttl) {
    return Promise.resolve(existing.data);
  }
  if (existing && existing.pending) {
    return existing.pending;
  }

  const pending = Promise.resolve()
    .then(loader)
    .then((data) => {
      cache.set(key, { data, at: Date.now(), hasValue: true, pending: null, error: null });
      return data;
    })
    .catch((err) => {
      const entry = cache.get(key);
      if (entry && entry.hasValue) {
        entry.pending = null;
        entry.error = String((err && err.message) || err);
        return entry.data;
      }
      cache.set(key, {
        data: null,
        at: 0,
        hasValue: false,
        pending: null,
        error: String((err && err.message) || err)
      });
      return null;
    });

  cache.set(key, { ...(existing || {}), pending });
  return pending;
}

/** Last successfully loaded value for a cache key, or undefined if not loaded yet. */
function peek(key) {
  const entry = cache.get(key);
  return entry && entry.hasValue ? entry.data : undefined;
}

/* ------------------------------------------------------------------ */
/* Raw cached sources                                                  */
/* ------------------------------------------------------------------ */

const source = {
  system: (force) => cached('system', STATIC_TTL, () => si.system(), { force }),
  osInfo: (force) => cached('osInfo', STATIC_TTL, () => si.osInfo(), { force }),
  cpu: (force) => cached('cpu', STATIC_TTL, () => si.cpu(), { force }),
  memLayout: (force) => cached('memLayout', STATIC_TTL, () => si.memLayout(), { force }),
  bios: (force) => cached('bios', STATIC_TTL, () => si.bios(), { force }),
  baseboard: (force) => cached('baseboard', STATIC_TTL, () => si.baseboard(), { force }),
  chassis: (force) => cached('chassis', STATIC_TTL, () => si.chassis(), { force }),
  diskLayout: (force) => cached('diskLayout', 60000, () => si.diskLayout(), { force }),
  graphics: (force) => cached('graphics', 15000, () => si.graphics(), { force }),
  time: () => cached('time', 5000, () => si.time()),
  battery: (force) => cached('battery', 6000, () => si.battery(), { force }),
  networkInterfaces: (force) => cached('netIfaces', 20000, () => si.networkInterfaces(), { force }),
  networkStats: (force) => cached('netStats', 1100, () => si.networkStats('*'), { force }),
  wifiInterfaces: (force) => cached('wifiIfaces', 20000, () => si.wifiInterfaces(), { force }),
  wifiConnections: (force) => cached('wifiConns', 15000, () => si.wifiConnections(), { force }),
  usb: (force) => cached('usb', 20000, () => si.usb(), { force }),
  bluetoothDevices: (force) => cached('bluetooth', 20000, () => si.bluetoothDevices(), { force }),
  audio: (force) => cached('audio', 30000, () => si.audio(), { force }),
  printers: (force) => cached('printers', 30000, () => si.printer(), { force }),
  processes: (force) => cached('processes', 2500, () => si.processes(), { force }),
  connections: (force) => cached('connections', 5000, () => si.networkConnections(), { force }),
  fsSize: (force) => cached('fsSize', 4000, () => si.fsSize(), { force }),
  fsStats: (force) => cached('fsStats', 2000, () => si.fsStats(), { force }),
  disksIO: (force) => cached('disksIO', 1100, () => si.disksIO(), { force }),
  currentLoad: (force) => cached('currentLoad', 650, () => si.currentLoad(), { force }),
  cpuSpeed: (force) => cached('cpuSpeed', 1200, () => si.cpuCurrentSpeed(), { force }),
  cpuTemp: (force) => cached('cpuTemp', 4000, () => si.cpuTemperature(), { force }),
  mem: (force) => cached('mem', 700, () => si.mem(), { force })
};

/* ------------------------------------------------------------------ */
/* Normalisers                                                         */
/* ------------------------------------------------------------------ */

function normaliseBattery(raw) {
  return arr(raw)
    .filter(Boolean)
    .map((b) => ({
      hasBattery: true,
      cycleCount: num(b.cycleCount),
      isCharging: Boolean(b.isCharging),
      designedCapacity: num(b.designedCapacity),
      maxCapacity: num(b.maxCapacity),
      currentCapacity: num(b.currentCapacity),
      voltage: num(b.voltage),
      capacityUnit: text(b.capacityUnit) || 'mWh',
      percent: round(b.percent, 0),
      timeRemaining: num(b.timeRemaining),
      acConnected: Boolean(b.acConnected),
      type: text(b.type),
      model: text(b.model),
      manufacturer: text(b.manufacturer),
      serial: text(b.serial)
    }));
}

function normaliseBatteryOne(raw) {
  return normaliseBattery(raw)[0] || null;
}

function normaliseCpu(raw) {
  const c = raw || {};
  const cacheData = c.cache || {};
  return {
    manufacturer: text(c.manufacturer),
    brand: text(c.brand),
    vendor: text(c.vendor),
    family: text(c.family),
    model: text(c.model),
    stepping: text(c.stepping),
    revision: text(c.revision),
    voltage: text(c.voltage),
    speed: num(c.speed),
    speedMin: num(c.speedMin),
    speedMax: num(c.speedMax),
    governor: text(c.governor),
    cores: num(c.cores, 0),
    physicalCores: num(c.physicalCores, 0),
    performanceCores: num(c.performanceCores, 0),
    efficiencyCores: num(c.efficiencyCores, 0),
    processors: num(c.processors, 1),
    socket: text(c.socket),
    virtualization: Boolean(c.virtualization),
    flags: text(c.flags),
    cache: {
      l1d: num(cacheData.l1d),
      l1i: num(cacheData.l1i),
      l2: num(cacheData.l2),
      l3: num(cacheData.l3)
    }
  };
}

function normaliseSystem(raw) {
  const s = raw || {};
  return {
    manufacturer: text(s.manufacturer),
    model: text(s.model),
    version: text(s.version),
    serial: text(s.serial),
    uuid: text(s.uuid),
    sku: text(s.sku),
    virtual: Boolean(s.virtual)
  };
}

function normaliseOs(raw) {
  const o = raw || {};
  return {
    platform: text(o.platform),
    distro: text(o.distro),
    release: text(o.release),
    codename: text(o.codename),
    kernel: text(o.kernel),
    arch: text(o.arch),
    hostname: text(o.hostname),
    fqdn: text(o.fqdn),
    codepage: text(o.codepage),
    logofile: text(o.logofile),
    serial: text(o.serial),
    build: text(o.build),
    servicepack: text(o.servicepack),
    uefi: Boolean(o.uefi),
    installDate: o.installDate || null,
    lastUpdate: o.lastUpdate || null,
    displayServer: text(o.displayServer),
    awake: Boolean(o.awake),
    hypervisor: Boolean(o.hypervisor),
    remoteSession: Boolean(o.remoteSession),
    hwAcceleration: arr(o.hwAcceleration)
  };
}

function normaliseMemLayout(raw) {
  return arr(raw)
    .filter(Boolean)
    .map((m) => ({
      size: num(m.size, 0),
      bank: text(m.bank),
      channel: text(m.channel),
      type: text(m.type),
      ecc: Boolean(m.ecc),
      clockSpeed: num(m.clockSpeed),
      formFactor: text(m.formFactor),
      manufacturer: text(m.manufacturer),
      partNum: text(m.partNum),
      serialNum: text(m.serialNum),
      voltageConfigured: num(m.voltageConfigured),
      voltageMin: num(m.voltageMin),
      voltageMax: num(m.voltageMax)
    }));
}

function normaliseDiskLayout(raw) {
  return arr(raw)
    .filter(Boolean)
    .map((d) => ({
      device: text(d.device),
      type: text(d.type),
      name: text(d.name),
      vendor: text(d.vendor),
      size: num(d.size, 0),
      bytesPerSector: num(d.bytesPerSector),
      firmwareRevision: text(d.firmwareRevision),
      serialNum: text(d.serialNum),
      interfaceType: text(d.interfaceType),
      smartStatus: text(d.smartStatus),
      temperature: num(d.temperature)
    }));
}

function normaliseFsSize(raw) {
  return arr(raw)
    .filter(Boolean)
    .map((f) => ({
      fs: text(f.fs),
      type: text(f.type),
      size: num(f.size, 0),
      used: num(f.used, 0),
      available: num(f.available, 0),
      use: round(f.use, 1),
      mount: text(f.mount) || text(f.fs),
      rw: f.rw !== false
    }));
}

function normaliseFsStats(raw) {
  const f = raw || {};
  return {
    rx: num(f.rx, 0),
    wx: num(f.wx, 0),
    tx: num(f.tx, 0),
    rx_sec: num(f.rx_sec),
    wx_sec: num(f.wx_sec),
    tx_sec: num(f.tx_sec),
    ms: num(f.ms, 0)
  };
}

function normaliseDisksIO(raw) {
  const d = raw || {};
  return {
    rIO: num(d.rIO, 0),
    wIO: num(d.wIO, 0),
    tIO: num(d.tIO, 0),
    rIO_sec: num(d.rIO_sec),
    wIO_sec: num(d.wIO_sec),
    tIO_sec: num(d.tIO_sec),
    rWaitTime: num(d.rWaitTime),
    wWaitTime: num(d.wWaitTime),
    tWaitTime: num(d.tWaitTime),
    rWaitPercent: num(d.rWaitPercent),
    wWaitPercent: num(d.wWaitPercent),
    tWaitPercent: num(d.tWaitPercent),
    busyPercent: num(d.busyPercent),
    idlePercent: num(d.idlePercent)
  };
}

function normaliseNetInterfaces(raw) {
  return arr(raw)
    .filter(Boolean)
    .map((i) => ({
      iface: text(i.iface),
      ifaceName: text(i.ifaceName) || text(i.iface),
      vendor: text(i.vendor),
      model: text(i.model),
      default: Boolean(i.default),
      ip4: text(i.ip4),
      ip4subnet: text(i.ip4subnet),
      ip6: text(i.ip6),
      ip6subnet: text(i.ip6subnet),
      gateway: text(i.gateway),
      mac: text(i.mac),
      internal: Boolean(i.internal),
      virtual: Boolean(i.virtual),
      operstate: text(i.operstate),
      type: text(i.type),
      duplex: text(i.duplex),
      mtu: num(i.mtu),
      speed: num(i.speed),
      dhcp: Boolean(i.dhcp),
      dnsSuffix: text(i.dnsSuffix),
      ieee8021xAuth: text(i.ieee8021xAuth),
      ieee8021xState: text(i.ieee8021xState)
    }));
}

function normaliseNetStats(raw) {
  return arr(raw)
    .filter(Boolean)
    .map((n) => ({
      iface: text(n.iface),
      operstate: text(n.operstate),
      rx_bytes: num(n.rx_bytes, 0),
      tx_bytes: num(n.tx_bytes, 0),
      rx_packets: num(n.rx_packets, 0),
      tx_packets: num(n.tx_packets, 0),
      rx_dropped: num(n.rx_dropped, 0),
      tx_dropped: num(n.tx_dropped, 0),
      rx_errors: num(n.rx_errors, 0),
      tx_errors: num(n.tx_errors, 0),
      rx_sec: num(n.rx_sec),
      tx_sec: num(n.tx_sec),
      ms: num(n.ms, 0)
    }));
}

function normaliseGraphics(raw) {
  const g = raw || {};
  return {
    controllers: arr(g.controllers)
      .filter(Boolean)
      .map((c) => ({
        vendor: text(c.vendor),
        model: text(c.model),
        bus: text(c.bus),
        busAddress: text(c.busAddress),
        vram: num(c.vram, 0),
        vramDynamic: Boolean(c.vramDynamic),
        subDeviceId: text(c.subDeviceId),
        driverVersion: text(c.driverVersion),
        utilizationGpu: num(c.utilizationGpu),
        memoryUsed: num(c.memoryUsed),
        memoryTotal: num(c.memoryTotal),
        temperatureGpu: num(c.temperatureGpu)
      })),
    displays: arr(g.displays)
      .filter(Boolean)
      .map((d) => ({
        vendor: text(d.vendor),
        vendorId: d.vendorId === null || d.vendorId === undefined ? null : text(d.vendorId),
        model: text(d.model),
        productionYear: num(d.productionYear),
        serial: text(d.serial),
        deviceName: text(d.deviceName),
        displayId: text(d.displayId),
        main: Boolean(d.main),
        mirror: Boolean(d.mirror),
        builtin: Boolean(d.builtin),
        connection: text(d.connection),
        resolutionX: num(d.resolutionX),
        resolutionY: num(d.resolutionY),
        currentResX: num(d.currentResX),
        currentResY: num(d.currentResY),
        sizeX: num(d.sizeX),
        sizeY: num(d.sizeY),
        pixelDepth: num(d.pixelDepth),
        positionX: num(d.positionX),
        positionY: num(d.positionY),
        workAreaResolutionX: num(d.workAreaResolutionX),
        workAreaResolutionY: num(d.workAreaResolutionY),
        currentRefreshRate: num(d.currentRefreshRate),
        powerState: text(d.powerState),
        gpu: text(d.gpu),
        gpuBusAddress: text(d.gpuBusAddress)
      }))
  };
}

function normaliseWifiInterfaces(raw) {
  return arr(raw)
    .filter(Boolean)
    .map((w) => ({
      id: text(w.id),
      networkInterface: text(w.networkInterface),
      model: text(w.model),
      vendor: text(w.vendor),
      mac: text(w.mac)
    }));
}

function normaliseWifiConnections(raw) {
  return arr(raw)
    .filter(Boolean)
    .map((w) => ({
      id: text(w.id),
      networkInterface: text(w.networkInterface),
      model: text(w.model),
      ssid: text(w.ssid),
      bssid: text(w.bssid),
      channel: num(w.channel),
      frequency: num(w.frequency),
      type: text(w.type),
      security: text(w.security),
      signalLevel: num(w.signalLevel),
      quality: num(w.quality),
      txRate: num(w.txRate),
      rxRate: num(w.rxRate)
    }));
}

function normaliseUsb(raw) {
  return arr(raw)
    .filter(Boolean)
    .map((u) => ({
      id: num(u.id),
      bus: num(u.bus),
      deviceId: text(u.deviceId),
      name: text(u.name) || 'Unknown USB device',
      type: text(u.type),
      removable: Boolean(u.removable),
      vendor: text(u.vendor),
      manufacturer: text(u.manufacturer),
      maxPower: num(u.maxPower),
      serialNumber: text(u.serialNumber)
    }));
}

function normaliseBluetooth(raw) {
  return arr(raw)
    .filter(Boolean)
    .map((b) => ({
      device: text(b.device),
      name: text(b.name) || 'Unknown Bluetooth device',
      manufacturer: text(b.manufacturer),
      macDevice: text(b.macDevice ?? b.macAddress),
      macHost: text(b.macHost),
      batteryPercent: num(b.batteryPercent),
      type: text(b.type),
      connected: typeof b.connected === 'boolean' ? b.connected : null
    }));
}

function macBytes(value) {
  const hex = String(value || '').replace(/[^0-9a-fA-F]/g, '').toUpperCase();
  return hex.length === 12 ? hex : '';
}

function prettyMac(hex) {
  const h = macBytes(hex);
  if (!h) return '';
  return h.replace(/(..)(?=.)/g, '$1:');
}

/**
 * Merge Windows' own paired-device list (which has the real Bluetooth address
 * needed for unpairing) into systeminformation's list so the Devices page can
 * offer Unpair on every removable device.
 */
function mergeBluetooth(list, nativeList) {
  const out = list.map((b) => ({
    ...b,
    mac: macBytes(b.macDevice) || macBytes(b.macHost),
    removable: Boolean(macBytes(b.macDevice) || macBytes(b.macHost)),
    status: '',
    nativeId: '',
    present: b.connected === true
  }));
  const natives = (Array.isArray(nativeList) ? nativeList : []).filter((n) => n && macBytes(n.mac));
  for (const n of natives) {
    const mac = macBytes(n.mac);
    const pretty = prettyMac(mac);
    if (!mac) continue;
    let match = out.find((b) => macBytes(b.macDevice) === mac || macBytes(b.macHost) === mac || macBytes(b.mac) === mac);
    if (!match && n.name) {
      const wanted = text(n.name).toLowerCase();
      match = out.find((b) => text(b.name).toLowerCase() === wanted);
    }
    if (match) {
      match.mac = mac;
      match.removable = true;
      match.nativeId = text(n.id);
      match.present = Boolean(n.present);
      match.status = text(n.status);
      if (match.connected === null) match.connected = Boolean(n.present);
      continue;
    }
    out.push({
      device: text(n.id),
      name: text(n.name) || 'Bluetooth device',
      manufacturer: '',
      macDevice: pretty,
      macHost: '',
      batteryPercent: null,
      type: 'Bluetooth',
      connected: Boolean(n.present),
      mac,
      removable: true,
      status: text(n.status),
      nativeId: text(n.id),
      present: Boolean(n.present)
    });
  }
  return out;
}

function normaliseAudio(raw) {
  return arr(raw)
    .filter(Boolean)
    .map((a) => ({
      id: text(a.id),
      name: text(a.name) || 'Audio device',
      manufacturer: text(a.manufacturer),
      revision: text(a.revision),
      driver: text(a.driver),
      default: Boolean(a.default),
      channel: text(a.channel),
      type: text(a.type),
      in: Boolean(a.in),
      out: Boolean(a.out),
      status: text(a.status)
    }));
}

function normalisePrinters(raw) {
  return arr(raw)
    .filter(Boolean)
    .map((p) => ({
      id: num(p.id),
      name: text(p.name) || 'Printer',
      model: text(p.model),
      status: text(p.status),
      local: p.local !== false,
      default: Boolean(p.default),
      shared: Boolean(p.shared),
      uri: text(p.uri)
    }));
}

function normaliseConnections(raw) {
  const valid = new Set(['tcp', 'tcp6', 'udp', 'udp6', 'tcp4', 'udp4']);
  return arr(raw)
    .filter((c) => c && valid.has(String(c.protocol || '').toLowerCase()) && text(c.localAddress))
    .map((c) => ({
      protocol: text(c.protocol).toLowerCase(),
      localAddress: text(c.localAddress),
      localPort: text(c.localPort),
      peerAddress: text(c.peerAddress),
      peerPort: text(c.peerPort),
      state: text(c.state),
      pid: num(c.pid, 0),
      process: text(c.process)
    }));
}

/* ------------------------------------------------------------------ */
/* Live snapshot                                                       */
/* ------------------------------------------------------------------ */

/*
 * The first systeminformation (PowerShell) call on a freshly started app can
 * take many seconds: PowerShell itself needs a while to start and the WMI
 * performance providers are cold. To keep the first live sample instant, the
 * headline values (CPU and memory) are read directly from Node's `os` module
 * and the slower sources are refreshed in the background. They join the
 * snapshot as soon as they have reported once; until then the UI shows a
 * "warming up" hint through the `pending` flags instead of treating the data
 * as missing hardware.
 */

function readCpuTimes() {
  return os.cpus().map((c) => {
    const t = (c && c.times) || {};
    return {
      user: num(t.user, 0) + num(t.nice, 0),
      system: num(t.sys, 0) + num(t.irq, 0),
      idle: num(t.idle, 0),
      speed: num(c && c.speed, 0)
    };
  });
}

let cpuPrev = readCpuTimes();
let cpuPrevAt = Date.now();

function emptyCpuCore(index) {
  return { load: 0, user: 0, system: 0, idle: 100, coreId: index, socketId: 0 };
}

function sampleCpu() {
  const now = readCpuTimes();
  const elapsed = Date.now() - cpuPrevAt;
  const canDelta = elapsed >= 100 && cpuPrev.length === now.length && now.length > 0;
  const prev = cpuPrev;
  if (canDelta) {
    cpuPrev = now;
    cpuPrevAt = Date.now();
  }

  let sumUser = 0;
  let sumSystem = 0;
  let sumIdle = 0;
  let sumAll = 0;

  const cpus = now.map((c, i) => {
    let user = 0;
    let system = 0;
    let idle = 0;
    if (canDelta) {
      const p = prev[i];
      user = Math.max(0, c.user - p.user);
      system = Math.max(0, c.system - p.system);
      idle = Math.max(0, c.idle - p.idle);
    }
    let total = user + system + idle;
    if (total <= 0) {
      /* No usable delta yet (first call, or a frozen timer): use the since-boot average. */
      user = c.user;
      system = c.system;
      idle = c.idle;
      total = user + system + idle;
    }
    if (total <= 0) return emptyCpuCore(i);
    sumUser += user;
    sumSystem += system;
    sumIdle += idle;
    sumAll += total;
    return {
      load: round((100 * (user + system)) / total, 1) ?? 0,
      user: round((100 * user) / total, 1) ?? 0,
      system: round((100 * system) / total, 1) ?? 0,
      idle: round((100 * idle) / total, 1) ?? 0,
      coreId: i,
      socketId: 0
    };
  });

  const coreSpeeds = now.map((c) => round(c.speed / 1000, 2) ?? 0);
  const speedValues = coreSpeeds.filter((v) => v > 0);
  return {
    load: sumAll > 0 ? round((100 * (sumUser + sumSystem)) / sumAll, 1) ?? 0 : 0,
    user: sumAll > 0 ? round((100 * sumUser) / sumAll, 1) ?? 0 : 0,
    system: sumAll > 0 ? round((100 * sumSystem) / sumAll, 1) ?? 0 : 0,
    idle: sumAll > 0 ? round((100 * sumIdle) / sumAll, 1) ?? 0 : 0,
    avgLoad: null,
    cpus,
    speed: (now[0] && round(now[0].speed / 1000, 2)) ?? null,
    speedMin: speedValues.length ? Math.min(...speedValues) : null,
    speedMax: speedValues.length ? Math.max(...speedValues) : null,
    coreSpeeds
  };
}

function sampleMem() {
  const total = os.totalmem();
  const free = Math.max(0, os.freemem());
  const used = Math.max(0, total - free);
  const siMem = peek('mem') || null;
  const cachedBytes = siMem ? num(siMem.buffcache ?? siMem.cached, 0) ?? 0 : 0;
  const swapTotal = siMem ? num(siMem.swaptotal, 0) ?? 0 : 0;
  const swapUsed = siMem ? num(siMem.swapused, 0) ?? 0 : 0;
  const swapFree = siMem ? num(siMem.swapfree, 0) ?? 0 : 0;
  const base = siMem && num(siMem.total, 0) === total
    ? {
        total,
        used: num(siMem.used, used) ?? used,
        active: num(siMem.active, used) ?? used,
        available: num(siMem.available, free) ?? free,
        free: num(siMem.free, free) ?? free
      }
    : { total, used, active: used, available: free, free };
  return {
    ...base,
    buffers: siMem ? num(siMem.buffers, 0) ?? 0 : 0,
    cached: cachedBytes,
    swapTotal,
    swapUsed,
    swapFree,
    percent: round(pct(base.used, total), 1) ?? 0
  };
}

let liveData = null;
let liveAt = 0;
let livePromise = null;

/* Fast machine facts from Node's os module: available before any PowerShell query. */
const MACHINE = (() => {
  const cpus = os.cpus();
  let osVersion = '';
  try {
    osVersion = os.version();
  } catch (_) {
    osVersion = '';
  }
  return {
    cpuModel: (cpus[0] && cpus[0].model) || '',
    cores: cpus.length,
    osVersion,
    osRelease: os.release(),
    arch: os.arch()
  };
})();

function buildLive() {
  const cpuSnap = sampleCpu();
  const memSnap = sampleMem();
  const tempRaw = peek('cpuTemp') || {};
  const fsSize = peek('fsSize') || [];
  const netStats = peek('netStats');
  const netIfaces = peek('netIfaces');
  const netDef = peek('defaultNet');
  const diskIO = peek('disksIO');
  const fsStats = peek('fsStats');
  const batteries = peek('battery');
  const gpuState = gpu.getState();
  const gpuPending = !gpuState && gpu.status() === 'starting';

  const interfaces = normaliseNetInterfaces(netIfaces);
  const defaultIface =
    (interfaces.find((i) => i.default) || {}).iface ||
    (typeof netDef === 'string' && netDef) ||
    '';
  const stats = normaliseNetStats(netStats).filter((n) => !/loopback/i.test(n.iface));
  const primary =
    stats.find((n) => n.iface === defaultIface) ||
    stats.find((n) => n.operstate === 'up') ||
    stats[0] ||
    null;
  const batteryRaw = normaliseBatteryOne(batteries);
  const diskRaw = normaliseDisksIO(diskIO);
  const fsRaw = normaliseFsStats(fsStats);

  return {
    ts: Date.now(),
    uptime: Math.round(os.uptime()),
    hostname: os.hostname(),
    cpu: {
      load: cpuSnap.load,
      user: cpuSnap.user,
      system: cpuSnap.system,
      idle: cpuSnap.idle,
      avgLoad: cpuSnap.avgLoad,
      cpus: cpuSnap.cpus,
      speed: cpuSnap.speed,
      speedMin: cpuSnap.speedMin,
      speedMax: cpuSnap.speedMax,
      coreSpeeds: cpuSnap.coreSpeeds,
      temp: num(tempRaw.main),
      tempMax: num(tempRaw.max),
      tempCores: arr(tempRaw.cores).map((v) => round(v, 1)),
      tempSocket: arr(tempRaw.socket).map((v) => round(v, 1))
    },
    mem: memSnap,
    fs: normaliseFsSize(fsSize),
    net: stats,
    defaultIface,
    netPrimary: primary
      ? {
          iface: primary.iface,
          operstate: primary.operstate,
          rx_sec: primary.rx_sec === null ? null : Math.max(0, primary.rx_sec),
          tx_sec: primary.tx_sec === null ? null : Math.max(0, primary.tx_sec),
          rx_bytes: primary.rx_bytes,
          tx_bytes: primary.tx_bytes,
          rx_errors: primary.rx_errors,
          tx_errors: primary.tx_errors,
          rx_dropped: primary.rx_dropped,
          tx_dropped: primary.tx_dropped
        }
      : null,
    disk: diskRaw,
    fsRates: {
      readBytesSec: fsRaw.rx_sec === null ? null : Math.max(0, fsRaw.rx_sec),
      writeBytesSec: fsRaw.wx_sec === null ? null : Math.max(0, fsRaw.wx_sec),
      readTotalBytes: fsRaw.rx,
      writeTotalBytes: fsRaw.wx,
      ms: fsRaw.ms
    },
    gpu: gpuState
      ? {
          util: round(gpuState.util, 1),
          sharedBytes: gpuState.sharedBytes,
          dedicatedBytes: gpuState.dedicatedBytes,
          ts: gpuState.t
        }
      : null,
    battery: batteryRaw,
    machine: MACHINE,
    /* True while a slow source has not reported a value yet. */
    pending: {
      net: netStats === undefined,
      disk: diskIO === undefined && fsStats === undefined,
      battery: batteries === undefined,
      temp: peek('cpuTemp') === undefined,
      fs: peek('fsSize') === undefined,
      gpu: gpuPending
    }
  };
}

/** Start refreshing the slow sources without waiting for them. */
function kickLiveSources() {
  source.cpuTemp();
  source.fsSize();
  source.networkStats();
  source.networkInterfaces();
  cached('defaultNet', 20000, () => si.networkInterfaceDefault());
  source.disksIO();
  source.fsStats();
  source.battery();
  source.mem();
}

function refreshLive() {
  kickLiveSources();
  liveData = buildLive();
  liveAt = Date.now();
  return Promise.resolve(liveData);
}

function getLive() {
  if (liveData && Date.now() - liveAt < 450) return Promise.resolve(liveData);
  if (livePromise) return livePromise;
  livePromise = refreshLive().finally(() => {
    livePromise = null;
  });
  return livePromise;
}

/**
 * Fire-and-forget warm-up so the PowerShell pool and WMI performance
 * providers start loading as soon as the app launches, instead of when the
 * first page asks for data.
 */
let warmedUp = false;
function warmUp() {
  if (warmedUp) return;
  warmedUp = true;
  try {
    gpu.start();
  } catch (_) {
    /* helper failures are handled inside gpu.js */
  }
  /* Heaviest / first-screen sources first so they spread across the pool. */
  const starters = [
    source.networkStats,
    source.graphics,
    source.cpu,
    source.osInfo,
    source.battery,
    source.networkInterfaces,
    source.system,
    source.processes,
    source.cpuTemp,
    source.fsSize,
    source.disksIO,
    source.fsStats,
    source.memLayout,
    source.baseboard,
    source.bios,
    source.mem,
    () => cached('defaultNet', 20000, () => si.networkInterfaceDefault())
  ];
  const step = liteMode ? 80 : 0;
  starters.forEach((fn, index) => {
    const run = () => {
      try {
        Promise.resolve(fn()).catch(() => {});
      } catch (_) {
        /* ignore */
      }
    };
    if (step) setTimeout(run, index * step);
    else run();
  });
}

/* ------------------------------------------------------------------ */
/* Public snapshots                                                    */
/* ------------------------------------------------------------------ */

async function getOverviewStatic() {
  const [system, osInfo, cpu, memLayout, baseboard, bios, networkInterfaces, batteries] =
    await Promise.all([
      source.system(),
      source.osInfo(),
      source.cpu(),
      source.memLayout(),
      source.baseboard(),
      source.bios(),
      source.networkInterfaces(),
      source.battery()
    ]);

  return {
    system: normaliseSystem(system),
    os: normaliseOs(osInfo),
    cpu: normaliseCpu(cpu),
    memLayout: normaliseMemLayout(memLayout),
    baseboard: {
      manufacturer: text(baseboard && baseboard.manufacturer),
      model: text(baseboard && baseboard.model),
      version: text(baseboard && baseboard.version),
      serial: text(baseboard && baseboard.serial),
      memMax: num(baseboard && baseboard.memMax),
      memSlots: num(baseboard && baseboard.memSlots)
    },
    bios: {
      vendor: text(bios && bios.vendor),
      version: text(bios && bios.version),
      releaseDate: text(bios && bios.releaseDate),
      revision: text(bios && bios.revision),
      serial: text(bios && bios.serial)
    },
    networkInterfaces: normaliseNetInterfaces(networkInterfaces),
    battery: normaliseBatteryOne(batteries)
  };
}

async function getGraphics(force = false) {
  const raw = await source.graphics(Boolean(force));
  return normaliseGraphics(raw);
}

async function getDevices(force = false) {
  const [usb, bluetooth, audio, printers, wifiIfaces, wifiConns, nativeBt] = await Promise.all([
    source.usb(force),
    source.bluetoothDevices(force),
    source.audio(force),
    source.printers(force),
    source.wifiInterfaces(force),
    source.wifiConnections(force),
    cached('nativeBt', 20000, () => deviceManage.listBluetooth(), { force })
  ]);
  return {
    usb: normaliseUsb(usb),
    bluetooth: mergeBluetooth(normaliseBluetooth(bluetooth), nativeBt),
    audio: normaliseAudio(audio),
    printers: normalisePrinters(printers),
    wifiInterfaces: normaliseWifiInterfaces(wifiIfaces),
    wifiConnections: normaliseWifiConnections(wifiConns)
  };
}

async function getStorage() {
  const [disks, fsSize, io, fsStats] = await Promise.all([
    source.diskLayout(),
    source.fsSize(),
    source.disksIO(),
    source.fsStats()
  ]);
  return {
    disks: normaliseDiskLayout(disks),
    volumes: normaliseFsSize(fsSize),
    io: normaliseDisksIO(io),
    fsStats: normaliseFsStats(fsStats)
  };
}

async function getNetwork(force = false) {
  const [interfacesRaw, statsRaw, wifiIfaces, wifiConns, conns, defaultIface] =
    await Promise.all([
      source.networkInterfaces(force),
      source.networkStats(force),
      source.wifiInterfaces(force),
      source.wifiConnections(force),
      source.connections(force),
      cached('defaultNet', 20000, () => si.networkInterfaceDefault())
    ]);

  const interfaces = normaliseNetInterfaces(interfacesRaw);
  return {
    interfaces,
    defaultIface:
      (interfaces.find((i) => i.default) || {}).iface || defaultIface || '',
    stats: normaliseNetStats(statsRaw),
    wifiInterfaces: normaliseWifiInterfaces(wifiIfaces),
    wifiConnections: normaliseWifiConnections(wifiConns),
    connections: normaliseConnections(conns)
  };
}

async function getSystemInfo() {
  const [system, osInfo, cpu, memLayout, bios, baseboard, chassis, batteries, time] =
    await Promise.all([
      source.system(),
      source.osInfo(),
      source.cpu(),
      source.memLayout(),
      source.bios(),
      source.baseboard(),
      source.chassis(),
      source.battery(),
      source.time()
    ]);

  return {
    system: normaliseSystem(system),
    os: normaliseOs(osInfo),
    cpu: normaliseCpu(cpu),
    memLayout: normaliseMemLayout(memLayout),
    bios: {
      vendor: text(bios && bios.vendor),
      version: text(bios && bios.version),
      releaseDate: text(bios && bios.releaseDate),
      revision: text(bios && bios.revision),
      serial: text(bios && bios.serial)
    },
    baseboard: {
      manufacturer: text(baseboard && baseboard.manufacturer),
      model: text(baseboard && baseboard.model),
      version: text(baseboard && baseboard.version),
      serial: text(baseboard && baseboard.serial),
      assetTag: text(baseboard && baseboard.assetTag),
      memMax: num(baseboard && baseboard.memMax),
      memSlots: num(baseboard && baseboard.memSlots)
    },
    chassis: {
      manufacturer: text(chassis && chassis.manufacturer),
      model: text(chassis && chassis.model),
      type: text(chassis && chassis.type),
      version: text(chassis && chassis.version),
      serial: text(chassis && chassis.serial),
      assetTag: text(chassis && chassis.assetTag),
      sku: text(chassis && chassis.sku)
    },
    batteries: normaliseBattery(batteries),
    time: {
      timezone: text(time && time.timezone),
      tz: text(time && time.tz),
      current: time && time.current ? time.current : null,
      currentLocal: time && time.currentLocal ? time.currentLocal : null
    }
  };
}

async function getProcesses(force = false) {
  const raw = await source.processes(force);
  const list = arr(raw && raw.list)
    .filter((p) => p && typeof p.pid === 'number' && p.name)
    .map((p) => ({
      pid: p.pid,
      parentPid: num(p.parentPid, 0),
      name: text(p.name),
      cpu: round(p.cpu, 1) ?? 0,
      cpuUser: round(p.cpuu, 1) ?? 0,
      cpuSystem: round(p.cpus, 1) ?? 0,
      mem: round(p.mem, 2) ?? 0,
      memRssMb: round((num(p.memRss, 0) || 0) / 1024, 1),
      memVszMb: round((num(p.memVsz, 0) || 0) / 1024, 1),
      priority: num(p.priority),
      memPriority: num(p.nice),
      started: text(p.started),
      state: text(p.state) || 'unknown',
      user: text(p.user),
      path: text(p.path),
      command: text(p.command)
    }));

  return {
    ts: Date.now(),
    ownPid: process.pid,
    summary: {
      all: num(raw && raw.all, list.length),
      running: num(raw && raw.running, 0),
      blocked: num(raw && raw.blocked, 0),
      sleeping: num(raw && raw.sleeping, 0),
      unknown: num(raw && raw.unknown, 0)
    },
    list
  };
}

function killProcess(pid) {
  const id = Number(pid);
  if (!Number.isInteger(id) || id <= 0) {
    return { ok: false, error: 'Invalid process id.' };
  }
  if (id === process.pid) {
    return { ok: false, error: 'Refusing to end Rigolume itself.' };
  }
  if (id === 0 || id === 4) {
    return { ok: false, error: 'This is a protected Windows system process.' };
  }
  try {
    process.kill(id);
    cache.delete('processes');
    return { ok: true, pid: id };
  } catch (err) {
    let message = String((err && err.message) || err);
    if (err && err.code === 'EPERM') message = 'Access denied. Try running Rigolume as administrator.';
    if (err && err.code === 'ESRCH') message = 'The process has already exited.';
    return { ok: false, error: message };
  }
}

async function getLatency(host) {
  const target = host === '8.8.8.8' ? '8.8.8.8' : '1.1.1.1';
  return cached(
    'latency:' + target,
    8000,
    async () => {
      const result = await Promise.race([
        si.inetLatency(target),
        new Promise((resolve) => setTimeout(() => resolve(null), 4000))
      ]);
      const ms = Number(result);
      return { host: target, ms: Number.isFinite(ms) ? Math.round(ms) : null };
    },
    { force: true }
  );
}

module.exports = {
  configure,
  invalidate,
  warmUp,
  getLive,
  getOverviewStatic,
  getGraphics,
  getDevices,
  getStorage,
  getNetwork,
  getSystemInfo,
  getProcesses,
  killProcess,
  getLatency
};
