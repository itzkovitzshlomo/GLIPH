const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('glyphCraftDesktop', {
  isDesktop: true,
  platform: process.platform,
});
