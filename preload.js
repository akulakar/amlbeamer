'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('host', {
  openDialog: () => ipcRenderer.invoke('doc:open-dialog'),
  read: p => ipcRenderer.invoke('doc:read', p),
  save: (p, text) => ipcRenderer.invoke('doc:save', p, text),
  saveAs: (text, suggested) => ipcRenderer.invoke('doc:save-as', text, suggested),
  setState: s => ipcRenderer.send('doc:set-state', s),
  askSave: name => ipcRenderer.invoke('doc:ask-save', name),
  closeNow: () => ipcRenderer.send('app:close-now'),
  launch: () => ipcRenderer.invoke('app:launch'),
  recent: () => ipcRenderer.invoke('app:recent'),
  reveal: p => ipcRenderer.send('app:reveal', p),
  native: what => ipcRenderer.send('app:native', what),
  clip: t => ipcRenderer.send('clip:write', t),
  clipRead: () => ipcRenderer.invoke('clip:read'),
  texInfo: () => ipcRenderer.invoke('tex:info'),
  compile: o => ipcRenderer.invoke('tex:compile', o),
  compileFrame: o => ipcRenderer.invoke('tex:frame', o),
  exportPdf: () => ipcRenderer.invoke('tex:export-pdf'),
  readFigure: (rel, prefixes) => ipcRenderer.invoke('fig:read', rel, prefixes),
  pickFigure: () => ipcRenderer.invoke('fig:pick'),
  present: (pdf, page) => ipcRenderer.send('present:open', pdf, page),
  presentData: () => ipcRenderer.invoke('present:get'),
  presentClose: () => ipcRenderer.send('present:close'),
  onMenu: fn => ipcRenderer.on('menu', (e, cmd, arg) => fn(cmd, arg))
});
