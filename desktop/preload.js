// Lets the page know it is running as the desktop app (it works the same either way).
const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('karambitDesktop', {
  platform: process.platform,
});
