const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ExirDesktop', {
  isDesktop: true,
  silentPrint: () => ipcRenderer.send('exir:silent-print')
});
