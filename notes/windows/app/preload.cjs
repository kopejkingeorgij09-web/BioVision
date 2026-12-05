'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('NotesWindows', Object.freeze({
  appVersion: () => '1.1.1',
  incomingArchiveReady: () => ipcRenderer.send('polya-ready'),
  openedArchive: () => ipcRenderer.invoke('polya-opened-archive')
}));
