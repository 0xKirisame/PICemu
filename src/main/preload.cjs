// Preload bridge: exposes only the small compiler and file-dialog API to the renderer.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pic24', {
  compile: (payload) => ipcRenderer.invoke('pic24:compile', payload),
  saveProject: (payload) => ipcRenderer.invoke('pic24:save-project', payload),
  openProject: () => ipcRenderer.invoke('pic24:open-project'),
  appInfo: () => ipcRenderer.invoke('pic24:app-info'),
});
