const path = require('node:path');
const { app, BrowserWindow, ipcMain, Menu, shell } = require('electron');
const {
  refreshGoogleAccessToken,
  signInWithGoogleLoopback,
} = require('./googleOAuth.cjs');
const localAi = require('./localAi.cjs');

const isDev = Boolean(process.env.VITE_DEV_SERVER_URL);
let mainWindow = null;

// Enforce single instance on desktop
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

function getAppIconPath() {
  return path.join(__dirname, '..', 'build', 'icon.png');
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 960,
    minHeight: 640,
    title: 'VaultLedger — Encrypted Financial Tracker',
    backgroundColor: '#090d16',
    icon: getAppIconPath(),
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  // Open external links in OS browser instead of spawning Electron windows
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  // Prevent navigation away from the app's own bundle/dev origin
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    const devOrigin = process.env.VITE_DEV_SERVER_URL;
    const isAllowed =
      targetUrl.startsWith('file://') ||
      (devOrigin && targetUrl.startsWith(devOrigin));
    if (!isAllowed) {
      event.preventDefault();
      if (/^https?:\/\//i.test(targetUrl)) {
        void shell.openExternal(targetUrl);
      }
    }
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  if (isDev) {
    void mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// Keep a lightweight native menu accessible via Alt while hiding clutter by default
function setupAppMenu() {
  const template = [
    {
      label: 'File',
      submenu: [{ role: 'quit' }],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        ...(isDev ? [{ type: 'separator' }, { role: 'toggleDevTools' }] : []),
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

ipcMain.handle('vault:google-oauth-signin', async (_event, params) => {
  const result = await signInWithGoogleLoopback(params || {});
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
  return result;
});

ipcMain.handle('vault:google-oauth-refresh', async (_event, params) => {
  return refreshGoogleAccessToken(params || {});
});

ipcMain.handle('vault:open-external', async (_event, url) => {
  if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
    await shell.openExternal(url);
  }
});

// Self-contained Local AI (llama.cpp) IPC handlers
localAi.setBroadcaster((channel, payload) => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
});

ipcMain.handle('vault:local-ai-status', async () => localAi.getStatus());
ipcMain.handle('vault:local-ai-update-settings', async (_event, settings) =>
  localAi.updateSettings(settings || {}),
);
ipcMain.handle('vault:local-ai-install', async (_event, options) =>
  localAi.installRuntime(options || {}),
);
ipcMain.handle('vault:local-ai-cancel-install', async () => localAi.cancelInstall());
ipcMain.handle('vault:local-ai-start', async () => {
  await localAi.ensureServerRunning();
  return localAi.getStatus();
});
ipcMain.handle('vault:local-ai-stop', async () => {
  await localAi.stopServer();
  return localAi.getStatus();
});
ipcMain.handle('vault:local-ai-test', async () => localAi.testModel());
ipcMain.handle('vault:local-ai-uninstall', async () => localAi.uninstallRuntime());
ipcMain.handle('vault:local-ai-chat', async (_event, req) => localAi.chatCompletion(req));

app.on('before-quit', () => {
  localAi.shutdownLocalAi();
});

app.whenReady().then(() => {
  setupAppMenu();
  createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
