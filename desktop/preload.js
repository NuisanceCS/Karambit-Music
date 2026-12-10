// Lets the page know it is running as the desktop app (it works the same either way).
const { contextBridge, ipcRenderer, webFrame } = require('electron');

contextBridge.exposeInMainWorld('karambitDesktop', {
  platform: process.platform,
  version: ipcRenderer.sendSync('karambit:version'), // (the app's version, for the update check in Settings)
  // Print the page (its print layout) to a PDF in Downloads; resolves to where it was saved
  savePdf: (name) => ipcRenderer.invoke('karambit:savePdf', String(name || 'Karambit')),
  // The size of everything in the window (1 is normal), like a browser's zoom
  setZoom: (f) => webFrame.setZoomFactor(Math.max(0.5, Math.min(2, +f || 1))),
  getZoom: () => webFrame.getZoomFactor(),
  // The song library's check that it opened (see main.js): what it had last time, and noting what it has now
  libCheck: () => ipcRenderer.sendSync('karambit:libCheck'),
  libMark: (count) => ipcRenderer.sendSync('karambit:libMark', count),
  relaunch: () => ipcRenderer.send('karambit:relaunch'),
});
