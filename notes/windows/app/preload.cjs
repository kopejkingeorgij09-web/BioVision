'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('NotesWindows', Object.freeze({
  appVersion: () => '1.1.2',
  incomingArchiveReady: () => ipcRenderer.send('polya-ready'),
  openedArchive: () => ipcRenderer.invoke('polya-opened-archive'),
  installUpdate: (url, sha256, versionCode, signature) => ipcRenderer.invoke('polya-install-update', url, sha256, versionCode, signature),
  onUpdateStatus(callback) {
    ipcRenderer.on('polya-update-status', (_event, phase, message) => callback(phase, message));
  },
}));
