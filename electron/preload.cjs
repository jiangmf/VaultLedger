const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('vaultElectron', {
  isElectron: true,
  platform: process.platform,
  googleOAuthSignIn: (params) => ipcRenderer.invoke('vault:google-oauth-signin', params),
  googleOAuthRefresh: (params) => ipcRenderer.invoke('vault:google-oauth-refresh', params),
  openExternal: (url) => ipcRenderer.invoke('vault:open-external', url),
  localAi: {
    getStatus: () => ipcRenderer.invoke('vault:local-ai-status'),
    updateSettings: (settings) => ipcRenderer.invoke('vault:local-ai-update-settings', settings),
    install: (options) => ipcRenderer.invoke('vault:local-ai-install', options),
    cancelInstall: () => ipcRenderer.invoke('vault:local-ai-cancel-install'),
    start: () => ipcRenderer.invoke('vault:local-ai-start'),
    stop: () => ipcRenderer.invoke('vault:local-ai-stop'),
    testModel: () => ipcRenderer.invoke('vault:local-ai-test'),
    uninstall: () => ipcRenderer.invoke('vault:local-ai-uninstall'),
    chatCompletion: (req) => ipcRenderer.invoke('vault:local-ai-chat', req),
    onProgress: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('vault:local-ai-progress', listener);
      return () => ipcRenderer.removeListener('vault:local-ai-progress', listener);
    },
    onStateChange: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('vault:local-ai-state', listener);
      return () => ipcRenderer.removeListener('vault:local-ai-state', listener);
    },
  },
});
