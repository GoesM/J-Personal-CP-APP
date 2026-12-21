'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cp', {
  platform: 'windows',
  invoke: async (method, args = {}) => {
    const result = await ipcRenderer.invoke('cp', method, args);
    if (result.error) throw Error(result.error);
    return result.value;
  },
});
