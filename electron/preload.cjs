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
  saveProjectFile: (content, suggestedName, existingFilePath) =>
    ipcRenderer.invoke('project:save-file', { content, suggestedName, existingFilePath }),
  openProjectFile: () => ipcRenderer.invoke('project:open-file'),
  consumePendingProjectFile: () => ipcRenderer.invoke('project:consume-pending-open'),
  onOpenProjectFile: (callback) => {
    if (typeof callback !== 'function') {
      return () => {};
    }
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('project:opened-from-os', handler);
    return () => {
      ipcRenderer.removeListener('project:opened-from-os', handler);
    };
  },
  getMcpStatus: () => ipcRenderer.invoke('mcp:get-status'),
  setMcpConfig: (patch) => ipcRenderer.invoke('mcp:set-config', patch),
  onMcpStatus: (callback) => {
    if (typeof callback !== 'function') {
      return () => {};
    }
    const handler = (_event, status) => callback(status);
    ipcRenderer.on('mcp:status', handler);
    return () => {
      ipcRenderer.removeListener('mcp:status', handler);
    };
  },
});
