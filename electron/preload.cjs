const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('vaultElectron', {
  isElectron: true,
  platform: process.platform,
  googleOAuthSignIn: (params) => ipcRenderer.invoke('vault:google-oauth-signin', params),
  googleOAuthRefresh: (params) => ipcRenderer.invoke('vault:google-oauth-refresh', params),
  openExternal: (url) => ipcRenderer.invoke('vault:open-external', url),
});
