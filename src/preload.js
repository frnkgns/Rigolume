'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel, ...args) => ipcRenderer.invoke(channel, ...args);

function subscribe(channel, callback) {
  const listener = (_event, value) => callback(value);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

const api = {
  /* Synchronous machine profile (read before first paint). */
  env: ipcRenderer.sendSync('env:get'),
  app: {
    info: () => invoke('app:info'),
    exportReport: (payload) => invoke('app:exportReport', payload)
  },
  update: {
    status: () => invoke('update:status'),
    check: () => invoke('update:check'),
    download: () => invoke('update:download'),
    install: () => invoke('update:install'),
    openRelease: () => invoke('update:openRelease'),
    onStatus: (callback) => subscribe('update:status', callback)
  },
  settings: {
    get: () => invoke('settings:get'),
    set: (patch) => invoke('settings:set', patch),
    onChange: (callback) => {
      const listener = (_event, value) => callback(value);
      ipcRenderer.on('settings:changed', listener);
      return () => ipcRenderer.removeListener('settings:changed', listener);
    }
  },
  window: {
    minimize: () => ipcRenderer.send('window:minimize'),
    toggleMaximize: () => invoke('window:toggleMaximize'),
    close: () => ipcRenderer.send('window:close'),
    openHud: () => invoke('window:hud:open'),
    showMain: () => invoke('window:main:show'),
    state: () => invoke('window:state'),
    onMaximized: (callback) => {
      const listener = (_event, value) => callback(Boolean(value));
      ipcRenderer.on('window:maximized', listener);
      return () => ipcRenderer.removeListener('window:maximized', listener);
    }
  },
  sys: {
    live: () => invoke('sys:live'),
    overview: () => invoke('sys:overview'),
    graphics: (force) => invoke('sys:graphics', Boolean(force)),
    devices: (force) => invoke('sys:devices', Boolean(force)),
    storage: () => invoke('sys:storage'),
    network: (force) => invoke('sys:network', Boolean(force)),
    system: () => invoke('sys:system'),
    processes: (force) => invoke('sys:processes', Boolean(force)),
    killProcess: (pid) => invoke('sys:killProcess', pid),
    latency: (host) => invoke('sys:latency', host),
    displays: () => invoke('displays:screen')
  },
  displays: {
    state: (force) => invoke('displays:state', Boolean(force)),
    apply: (layout) => invoke('displays:apply', layout),
    identify: () => invoke('displays:identify'),
    closeIdentify: () => ipcRenderer.send('displays:identifyClose')
  },
  devices: {
    removeBluetooth: (payload) => invoke('devices:removeBluetooth', payload),
    removePrinter: (name) => invoke('devices:removePrinter', name)
  },
  speedtest: {
    start: () => invoke('speedtest:start'),
    cancel: () => invoke('speedtest:cancel'),
    onProgress: (callback) => subscribe('speedtest:progress', callback)
  },
  storageClean: {
    catalog: () => invoke('storageClean:catalog'),
    scan: (options) => invoke('storageClean:scan', options || {}),
    run: (ids) => invoke('storageClean:run', ids),
    onProgress: (callback) => subscribe('storageClean:progress', callback)
  },
  gameMode: {
    status: (force) => invoke('gameMode:status', Boolean(force)),
    set: (enabled) => invoke('gameMode:set', Boolean(enabled))
  }
};

contextBridge.exposeInMainWorld('rigolume', api);
