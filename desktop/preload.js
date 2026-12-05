// Lets the page know it is running as the desktop app (it works the same either way).
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('karambitDesktop', {
  platform: process.platform,
  version: ipcRenderer.sendSync('karambit:version'), // (the app's version, for the update check in Settings)
  // Print the page (its print layout) to a PDF in Downloads; resolves to where it was saved
  savePdf: (name) => ipcRenderer.invoke('karambit:savePdf', String(name || 'Karambit')),
});
