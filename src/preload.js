'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel, ...args) => ipcRenderer.invoke(channel, ...args);

const api = {
  app: {
    info: () => invoke('app:info'),
    exportReport: (payload) => invoke('app:exportReport', payload)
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
  }
};

contextBridge.exposeInMainWorld('rigolume', api);
