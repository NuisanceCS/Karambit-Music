// Karambit desktop shell (Electron). The app itself is the same web page in ../index.html;
// this file only opens the window and handles things a desktop app needs (microphone permission, links).
const { app, BrowserWindow, session, shell, systemPreferences, Menu, screen, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');

// The app used to be called Keyfall. Keep using that data folder (songs, settings, lyrics edits)
// so nothing is lost with the new name.
const oldData = path.join(app.getPath('appData'), 'Keyfall');
if (fs.existsSync(oldData)) app.setPath('userData', oldData);

// Only one Karambit at a time: a second copy can't open the saved songs and settings (the first one has them
// open) and would come up empty. Opening Karambit again brings the open window to the front instead.
if (!app.requestSingleInstanceLock()) app.exit(0);
app.on('second-instance', (e, argv) => {
  const win = BrowserWindow.getAllWindows()[0];
  if (!win || argv.includes('--background')) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
});

const isMac = process.platform === 'darwin';
// `npm start` (not an installed build) is test mode: open on the second monitor without stealing focus,
// and allow Claude's test scripts to look inside the running app on a local-only port.
const isDev = !app.isPackaged;
if (isDev) app.commandLine.appendSwitch('remote-debugging-port', '9223');
// (a build started with --background opens the same way: on the second monitor, behind what you're doing)
const quietWindow = isDev || process.argv.includes('--background');

function createWindow() {
  let place = {};
  if (quietWindow) {
    const primary = screen.getPrimaryDisplay();
    const other = screen.getAllDisplays().find((d) => d.id !== primary.id);
    if (other) {
      const a = other.workArea;
      const width = Math.min(1280, a.width), height = Math.min(820, a.height);
      place = { x: a.x + Math.round((a.width - width) / 2), y: a.y + Math.round((a.height - height) / 2), width, height };
    }
  }
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    ...place,
    show: false,
    minWidth: 820,
    minHeight: 560,
    backgroundColor: '#12141b',
    title: 'Karambit',
    icon: path.join(__dirname, '..', 'img', 'logo.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false, // keep listening and timing steady even when the window is behind another
    },
  });
  win.once('ready-to-show', () => (quietWindow ? win.showInactive() : win.show()));
  win.loadFile(path.join(__dirname, '..', 'index.html'));

  // Links (e.g. to Audiveris) open in the normal browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file:')) { e.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url); }
  });
  return win;
}

app.whenReady().then(async () => {
  // Allow the page to use the microphone (and MIDI keyboards); refuse anything else.
  const allowed = new Set(['media', 'midi', 'midiSysex']);
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
    if (permission === 'media') return callback(!(details.mediaTypes || []).includes('video'));
    callback(allowed.has(permission));
  });
  session.defaultSession.setPermissionCheckHandler((wc, permission) => allowed.has(permission));
  // Files the app saves (microphone recordings for troubleshooting) go straight to Downloads.
  session.defaultSession.on('will-download', (e, item) => {
    const path = require('path');
    const fs = require('fs');
    // Never overwrite: "Song.mp4" becomes "Song (2).mp4" if it's already there
    const name = item.getFilename(), ext = path.extname(name), stem = name.slice(0, name.length - ext.length);
    let target = path.join(app.getPath('downloads'), name);
    for (let i = 2; fs.existsSync(target); i++) target = path.join(app.getPath('downloads'), `${stem} (${i})${ext}`);
    item.setSavePath(target);
    item.once('done', (ev, state) => { if (state === 'completed') shell.showItemInFolder(item.getSavePath()); });
  });

  // macOS asks the user once for microphone access; the reason shown comes from the build config.
  if (isMac && systemPreferences.getMediaAccessStatus('microphone') !== 'granted') {
    try { await systemPreferences.askForMediaAccess('microphone'); } catch (e) {}
  }

  if (isMac) {
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { role: 'appMenu' }, { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' },
    ]));
  } else {
    Menu.setApplicationMenu(null);
  }

  ipcMain.on('karambit:version', (e) => { e.returnValue = app.getVersion(); });

  // A check that the song library opened: how many songs it last had is kept in a small file of its own, outside
  // the page's storage (so it's still there when that storage fails to open and comes up empty). Before the first
  // note is written, the size of the saved library's files on disk stands in for it.
  const markFile = path.join(app.getPath('userData'), 'library-mark.json');
  ipcMain.on('karambit:libCheck', (e) => {
    let mark = null, diskBytes = 0;
    try { mark = JSON.parse(fs.readFileSync(markFile, 'utf8')); } catch (err) { /* no note yet */ }
    try {
      const dir = path.join(app.getPath('userData'), 'IndexedDB', 'file__0.indexeddb.leveldb');
      for (const f of fs.readdirSync(dir)) if (/\.(ldb|log)$/.test(f)) diskBytes += fs.statSync(path.join(dir, f)).size;
    } catch (err) { /* no library yet */ }
    e.returnValue = { mark, diskBytes };
  });
  ipcMain.on('karambit:libMark', (e, count) => {
    try { fs.writeFileSync(markFile, JSON.stringify({ count: Math.max(0, count | 0), at: Date.now() })); } catch (err) { /* not kept */ }
    e.returnValue = true;
  });
  // Close and start again (the library gets a fresh try at opening)
  ipcMain.on('karambit:relaunch', () => { app.relaunch(); app.exit(0); });

  // Sheet music and tab saved as a PDF (from the Score page): the page's print layout, into Downloads
  ipcMain.handle('karambit:savePdf', async (e, name) => {
    const data = await e.sender.printToPDF({ printBackground: true, preferCSSPageSize: true });
    const stem = String(name).replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Karambit';
    let target = path.join(app.getPath('downloads'), stem + '.pdf');
    for (let i = 2; fs.existsSync(target); i++) target = path.join(app.getPath('downloads'), `${stem} (${i}).pdf`);
    fs.writeFileSync(target, data);
    shell.showItemInFolder(target);
    return target;
  });

  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

// Closing the window quits Karambit for good (not on a Mac, where apps stay in the Dock). If anything holds the
// quit up (a sound or the mic still shutting down), it ends anyway after 3 seconds, so no copy is left running
// unseen with your songs open.
app.on('window-all-closed', () => {
  if (isMac) return;
  app.quit();
  setTimeout(() => app.exit(0), 3000).unref();
});
