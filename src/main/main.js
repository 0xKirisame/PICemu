// Electron main process for PIC24 Lab.
// Owns the window, the native file dialogs and the XC16 compilation IPC endpoint.

import { app, BrowserWindow, dialog, ipcMain, Menu, shell } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createCompiler } from './compiler.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

app.setName('PIC24 Lab');
// Keep the simulated target running in real time even when the window is occluded or in the background.
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-renderer-backgrounding');

function xc16Directory() {
  if (app.isPackaged) return path.join(process.resourcesPath, 'xc16');
  return path.join(app.getAppPath(), 'vendor', 'xc16');
}

let compiler = null;
function getCompiler() {
  if (!compiler) {
    compiler = createCompiler({
      xc16Dir: xc16Directory(),
      workDir: path.join(app.getPath('userData'), 'build'),
    });
  }
  return compiler;
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1500,
    height: 950,
    minWidth: 1120,
    minHeight: 720,
    backgroundColor: '#070b14',
    title: 'PIC24 Lab',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 18, y: 20 },
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false,
    },
  });

  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('file://') && !url.startsWith('http://localhost')) event.preventDefault();
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) win.loadURL(devUrl);
  else win.loadFile(path.join(app.getAppPath(), 'dist', 'index.html'));
  return win;
}

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac ? [{
      label: 'PIC24 Lab',
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    }] : []),
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
        { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' },
        ...(app.isPackaged ? [] : [{ type: 'separator' }, { role: 'toggleDevTools' }]),
        { type: 'separator' }, { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' }, { role: 'zoom' },
        ...(isMac ? [{ type: 'separator' }, { role: 'front' }] : [{ role: 'close' }]),
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function registerIpc() {
  ipcMain.handle('pic24:compile', async (_event, payload) => {
    const code = typeof payload?.code === 'string' ? payload.code : '';
    if (!code.trim()) {
      return { ok: false, duration: 0, log: 'main.c is empty.', problems: [{ file: 'main.c', line: 1, col: 1, severity: 'error', message: 'Source file is empty' }] };
    }
    if (code.length > 400000) {
      return { ok: false, duration: 0, log: 'Source file is too large (limit 400 KB).', problems: [{ file: 'main.c', line: 1, col: 1, severity: 'error', message: 'Source file is too large' }] };
    }
    const optLevel = ['0', '1', '2', 's'].includes(String(payload?.optLevel)) ? String(payload.optLevel) : '1';
    return getCompiler().compile({ code, optLevel });
  });

  ipcMain.handle('pic24:save-project', async (event, payload) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const safe = String(payload?.name || 'main').replace(/[^\w .-]+/g, '_').trim() || 'main';
    const result = await dialog.showSaveDialog(win, {
      title: 'Save C Source',
      defaultPath: `${safe}${/\.c$/i.test(safe) ? '' : '.c'}`,
      filters: [{ name: 'C source', extensions: ['c', 'h'] }, { name: 'All files', extensions: ['*'] }],
    });
    if (result.canceled || !result.filePath) return { ok: false, canceled: true };
    const code = typeof payload?.code === 'string' ? payload.code : '';
    fs.writeFileSync(result.filePath, code, 'utf8');
    return { ok: true, path: result.filePath };
  });

  ipcMain.handle('pic24:open-project', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const result = await dialog.showOpenDialog(win, {
      title: 'Open C Source',
      properties: ['openFile'],
      filters: [{ name: 'C source', extensions: ['c', 'h'] }, { name: 'All files', extensions: ['*'] }],
    });
    if (result.canceled || !result.filePaths?.length) return { ok: false, canceled: true };
    const filePath = result.filePaths[0];
    const code = fs.readFileSync(filePath, 'utf8');
    return { ok: true, name: path.basename(filePath), path: filePath, code };
  });

  ipcMain.handle('pic24:app-info', async () => ({
    version: app.getVersion(),
    packaged: app.isPackaged,
    xc16Available: getCompiler().available(),
    xc16Dir: xc16Directory(),
    platform: process.platform,
    arch: process.arch,
    electron: process.versions.electron,
  }));
}

app.whenReady().then(() => {
  buildMenu();
  registerIpc();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
