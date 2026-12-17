'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('planerApi', {
  roomSearch: (params) => ipcRenderer.invoke('rooms:search', params),
  roomReserve: (params) => ipcRenderer.invoke('rooms:reserve', params),
  roomCancel: (id) => ipcRenderer.invoke('rooms:cancel', { id }),
  databaseStatus: () => ipcRenderer.invoke('db:status'),
  resetDatabase: () => ipcRenderer.invoke('db:reset'),
  loadData: () => ipcRenderer.invoke('data:load'),
  exportPlan: (payload) => ipcRenderer.invoke('export:run', payload),
  revealExport: (file) => ipcRenderer.invoke('export:reveal', file),
  printCurrent: (payload) => ipcRenderer.invoke('print:current', payload),
  printPlan: (mode) => ipcRenderer.invoke('print:run', mode),
  listPrints: () => ipcRenderer.invoke('print:list'),
  getPrint: (rel) => ipcRenderer.invoke('print:get', rel),
  startCalendar: () => ipcRenderer.invoke('fetch:calendar'),
  startFetch: () => ipcRenderer.invoke('fetch:start'),
  startBuild: () => ipcRenderer.invoke('fetch:startBuild'),
  cancelFetch: () => ipcRenderer.invoke('fetch:cancel'),
  onFetchProgress: (callback) => ipcRenderer.on('fetch:progress', (_event, payload) => callback(payload)),
  onFetchPhase: (callback) => ipcRenderer.on('fetch:phase', (_event, payload) => callback(payload)),
  onFetchDone: (callback) => ipcRenderer.on('fetch:done', (_event, result) => callback(result)),
});
