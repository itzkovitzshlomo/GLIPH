const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('glyphCraftDesktop', {
  isDesktop: true,
  platform: process.platform,
  getUpdaterState: () => ipcRenderer.invoke('updater:get-state'),
  setUpdaterConfig: (patch) => ipcRenderer.invoke('updater:set-config', patch),
  checkForUpdates: (repoOverride) => ipcRenderer.invoke('updater:check', repoOverride),
  downloadUpdate: () => ipcRenderer.invoke('updater:download'),
  installUpdate: () => ipcRenderer.invoke('updater:install'),
  openExternalUrl: (url) => ipcRenderer.invoke('updater:open-external', url),
  onUpdaterState: (callback) => {
    if (typeof callback !== 'function') {
      return () => {};
    }
    const handler = (_event, state) => callback(state);
    ipcRenderer.on('updater:state', handler);
    return () => {
      ipcRenderer.removeListener('updater:state', handler);
    };
  },
});
