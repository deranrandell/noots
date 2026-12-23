import { app, BrowserWindow, dialog, Menu, shell } from 'electron';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { serverOrigin, windowOptions, externalUrl, allowedNavigation } from './client-policy.js';
import { editorContextMenuTemplate } from './spellcheck-menu.js';

function configuredUrl() {
  const config = JSON.parse(readFileSync(join(app.getAppPath(), 'electron', 'server-url.json'), 'utf8'));
  const value = process.env.NOOT_URL || config.serverUrl;
  return serverOrigin(value, { allowLocalHttp: !app.isPackaged && Boolean(process.env.NOOT_URL) });
}

const single = app.requestSingleInstanceLock();
if (!single) app.quit();
else {
  let window;
  app.on('second-instance', () => {
    if (window) { if (window.isMinimized()) window.restore(); window.focus(); }
  });
  app.whenReady().then(() => {
    let origin;
    try { origin = configuredUrl(); }
    catch (error) { dialog.showErrorBox('noot configuration', error.message); app.quit(); return; }
    if (process.platform === 'darwin') {
      Menu.setApplicationMenu(Menu.buildFromTemplate([
        { role: 'appMenu' },
        { label: 'Edit', submenu: ['undo', 'redo', 'cut', 'copy', 'paste', 'selectAll'].map((role) => ({ role })) },
      ]));
    } else {
      Menu.setApplicationMenu(null);
    }
    const openExternal = (value) => {
      try {
        if (externalUrl(value, origin)) shell.openExternal(value);
      } catch { /* Ignore malformed links. */ }
    };
    const createWindow = () => {
      window = new BrowserWindow(windowOptions());
      window.once('ready-to-show', () => window.show());
      window.webContents.setWindowOpenHandler(({ url }) => { openExternal(url); return { action: 'deny' }; });
      const guardNavigation = (event, value) => {
        if (!allowedNavigation(value, origin)) { event.preventDefault(); openExternal(value); }
      };
      window.webContents.on('will-navigate', guardNavigation);
      window.webContents.on('will-redirect', guardNavigation);
      window.webContents.on('context-menu', (_event, params) => {
        const template = editorContextMenuTemplate(params, window.webContents);
        if (template.length) Menu.buildFromTemplate(template).popup({ window });
      });
      window.webContents.session.setPermissionRequestHandler((_contents, permission, callback) => {
        callback(permission === 'clipboard-sanitized-write');
      });
      window.loadURL(origin);
      window.on('closed', () => { window = null; });
    };
    createWindow();
    app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
    app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
  });
}
