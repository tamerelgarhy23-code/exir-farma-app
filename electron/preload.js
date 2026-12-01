const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ExirDesktop', {
  isDesktop: true,
  platform: process.platform,
  silentPrint: (deviceName) => ipcRenderer.send('exir:silent-print', deviceName || ''),
  printDialog: () => ipcRenderer.send('exir:print-dialog'),
  kickCashDrawer: (deviceName) => ipcRenderer.invoke('exir:kick-drawer', deviceName || ''),
  getPrinters: () => ipcRenderer.invoke('exir:get-printers'),
  saveAutoBackup: (fileName, jsonText) => ipcRenderer.invoke('exir:save-backup', fileName, jsonText),
  saveFile: (defaultName, contentText) => ipcRenderer.invoke('exir:save-file', defaultName, contentText),
  openExternal: (url) => ipcRenderer.invoke('exir:open-external', url),
  openBackupsFolder: () => ipcRenderer.invoke('exir:open-backups'),
  getAppVersion: () => ipcRenderer.invoke('exir:get-app-version'),
  checkForUpdates: (opts) => ipcRenderer.invoke('exir:check-update', opts || {}),
  downloadUpdate: () => ipcRenderer.invoke('exir:download-update'),
  installUpdate: () => ipcRenderer.invoke('exir:install-update'),
  setUpdateRepo: (owner, repo) => ipcRenderer.invoke('exir:set-update-repo', { owner, repo }),
  toggleCustDisplay: (forceState) => ipcRenderer.invoke('exir:toggle-cust-display', forceState),
  updateCustDisplay: (payload) => ipcRenderer.send('exir:update-cust-display', payload),
  onCustDisplayData: (cb) => {
    if (typeof cb !== 'function') return () => {};
    const handler = (_e, data) => cb(data);
    ipcRenderer.on('exir:cust-data', handler);
    return () => ipcRenderer.removeListener('exir:cust-data', handler);
  },
  onUpdateStatus: (cb) => {
    if (typeof cb !== 'function') return () => {};
    const handler = (_e, data) => cb(data);
    ipcRenderer.on('exir:update-status', handler);
    return () => ipcRenderer.removeListener('exir:update-status', handler);
  }
});
