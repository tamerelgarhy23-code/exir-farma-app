const { app, BrowserWindow, ipcMain, shell, dialog, screen, powerMonitor } = require('electron');
const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');

let autoUpdater = null;
try {
  ({ autoUpdater } = require('electron-updater'));
} catch {
  autoUpdater = null;
}

let mainWindow;
let custWindow = null;
let lastCustPayload = null;
let silentUpdateCheck = false;

const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  function sendUpdateStatus(payload) {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('exir:update-status', payload);
    }
  }

  function setupAutoUpdater() {
    if (!autoUpdater) return;
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.allowPrerelease = false;

    autoUpdater.on('checking-for-update', () => {
      sendUpdateStatus({ state: 'checking', version: app.getVersion() });
    });

    autoUpdater.on('update-available', (info) => {
      sendUpdateStatus({
        state: 'available',
        version: info && info.version ? info.version : '',
        releaseDate: info && info.releaseDate ? info.releaseDate : '',
        releaseNotes: typeof (info && info.releaseNotes) === 'string' ? info.releaseNotes : ''
      });
    });

    autoUpdater.on('update-not-available', (info) => {
      sendUpdateStatus({
        state: 'not-available',
        version: (info && info.version) || app.getVersion(),
        silent: silentUpdateCheck
      });
    });

    autoUpdater.on('download-progress', (p) => {
      sendUpdateStatus({
        state: 'downloading',
        percent: Math.round(p && p.percent ? p.percent : 0),
        transferred: p ? p.transferred : 0,
        total: p ? p.total : 0,
        bytesPerSecond: p ? p.bytesPerSecond : 0
      });
    });

    autoUpdater.on('update-downloaded', (info) => {
      sendUpdateStatus({
        state: 'downloaded',
        version: info && info.version ? info.version : ''
      });
    });

    autoUpdater.on('error', (err) => {
      if (silentUpdateCheck) return;
      sendUpdateStatus({
        state: 'error',
        message: err && err.message ? err.message : 'تعذر الاتصال بخادم التحديثات'
      });
    });
  }

  function getBackupDir() {
    const dir = path.join(app.getPath('documents'), 'ExirFarma_Backups');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  function createWindow() {
    mainWindow = new BrowserWindow({
      width: 1320,
      height: 860,
      minWidth: 880,
      minHeight: 620,
      show: false,
      title: 'إكسير فارما v116.0',
      icon: path.join(__dirname, '..', 'build', 'icon.ico'),
      autoHideMenuBar: true,
      backgroundColor: '#f4f7fb',
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false
      }
    });

    mainWindow.once('ready-to-show', () => {
      mainWindow.show();
      if (autoUpdater && app.isPackaged) {
        setTimeout(() => {
          silentUpdateCheck = true;
          autoUpdater.checkForUpdates().catch(() => {});
        }, 8000);
      }
    });

    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) {
        shell.openExternal(url);
      }
      return { action: 'deny' };
    });

    mainWindow.webContents.on('will-navigate', (event, url) => {
      if (/^https?:\/\//i.test(url)) {
        event.preventDefault();
        shell.openExternal(url);
      }
    });

    mainWindow.on('close', () => {
      flushRendererDraftsOnPowerEvent('shutdown');
    });

    mainWindow.on('closed', () => {
      if (custWindow && !custWindow.isDestroyed()) custWindow.close();
      custWindow = null;
    });

    mainWindow.loadFile(path.join(__dirname, '..', 'www', 'index.html'));
  }

  function openOrToggleCustomerDisplay(forceState) {
    if (custWindow && !custWindow.isDestroyed()) {
      if (forceState === true) { custWindow.focus(); return { open: true }; }
      custWindow.close();
      custWindow = null;
      return { open: false };
    }
    if (forceState === false) return { open: false };
    const displays = screen.getAllDisplays();
    const primary = screen.getPrimaryDisplay();
    const external = displays.find(d => d.id !== primary.id);
    const opts = {
      width: external ? external.bounds.width : 940,
      height: external ? external.bounds.height : 620,
      x: external ? external.bounds.x : undefined,
      y: external ? external.bounds.y : undefined,
      fullscreen: !!external,
      title: 'شاشة العميل — إكسير فارما v116.0',
      icon: path.join(__dirname, '..', 'build', 'icon.ico'),
      autoHideMenuBar: true,
      backgroundColor: '#0b1120',
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false
      }
    };
    custWindow = new BrowserWindow(opts);
    custWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    custWindow.webContents.on('will-navigate', (event, url) => {
      if (/^https?:\/\//i.test(url)) event.preventDefault();
    });
    custWindow.on('closed', () => { custWindow = null; });
    custWindow.webContents.once('did-finish-load', () => {
      if (lastCustPayload && custWindow && !custWindow.isDestroyed()) {
        custWindow.webContents.send('exir:cust-data', lastCustPayload);
      }
    });
    custWindow.loadFile(path.join(__dirname, '..', 'www', 'customer-display.html'));
    return { open: true, external: !!external };
  }

  ipcMain.on('exir:silent-print', (event, deviceName) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return;
    const opts = {
      silent: true,
      printBackground: true,
      margins: { marginType: 'none' }
    };
    if (deviceName && typeof deviceName === 'string' && deviceName.trim()) {
      opts.deviceName = deviceName.trim();
    }
    win.webContents.print(opts, (success) => {
      if (!success) {
        win.webContents.print({ silent: false, printBackground: true });
      }
    });
  });

  ipcMain.on('exir:print-dialog', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return;
    win.webContents.print({ silent: false, printBackground: true });
  });

  ipcMain.handle('exir:kick-drawer', async (_event, deviceName) => {
    if (process.platform !== 'win32') return { ok: false, reason: 'win32-only' };
    try {
      const target = String(deviceName || '').replace(/[\x00-\x1f\x7f]/g, '').replace(/'/g, "''").trim();
      const psScript = [
        "$ErrorActionPreference='Stop'",
        "$sig='[DllImport(\"winspool.drv\",CharSet=CharSet.Unicode,SetLastError=true)] public static extern bool OpenPrinter(string p, out IntPtr h, IntPtr d); [DllImport(\"winspool.drv\",SetLastError=true)] public static extern bool ClosePrinter(IntPtr h); [DllImport(\"winspool.drv\",CharSet=CharSet.Unicode,SetLastError=true)] public static extern bool StartDocPrinter(IntPtr h, int l, [In] ref DOCINFO d); [DllImport(\"winspool.drv\",SetLastError=true)] public static extern bool EndDocPrinter(IntPtr h); [DllImport(\"winspool.drv\",SetLastError=true)] public static extern bool StartPagePrinter(IntPtr h); [DllImport(\"winspool.drv\",SetLastError=true)] public static extern bool EndPagePrinter(IntPtr h); [DllImport(\"winspool.drv\",SetLastError=true)] public static extern bool WritePrinter(IntPtr h, byte[] b, int c, out int w); [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)] public struct DOCINFO { public string pDocName; public string pOutputFile; public string pDataType; }'",
        "Add-Type -MemberDefinition $sig -Name RawPrn -Namespace Exir",
        target ? `$pn='${target}'` : "$pn=(Get-CimInstance Win32_Printer | Where-Object {$_.Default} | Select-Object -First 1 -ExpandProperty Name)",
        "if(-not $pn){ throw 'No printer found' }",
        "$h=[IntPtr]::Zero; if(-not [Exir.RawPrn]::OpenPrinter($pn,[ref]$h,[IntPtr]::Zero)){ throw 'OpenPrinter failed' }",
        "try { $di=New-Object Exir.RawPrn+DOCINFO; $di.pDocName='ExirDrawer'; $di.pDataType='RAW'; [Exir.RawPrn]::StartDocPrinter($h,1,[ref]$di)|Out-Null; [Exir.RawPrn]::StartPagePrinter($h)|Out-Null; [byte[]]$cmd=@(27,112,0,25,250); $w=0; [Exir.RawPrn]::WritePrinter($h,$cmd,$cmd.Length,[ref]$w)|Out-Null; [Exir.RawPrn]::EndPagePrinter($h)|Out-Null; [Exir.RawPrn]::EndDocPrinter($h)|Out-Null } finally { [Exir.RawPrn]::ClosePrinter($h)|Out-Null }"
      ].join('; ');
      return await new Promise((resolve) => {
        execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', psScript], { timeout: 4500 }, (err) => {
          resolve(err ? { ok: false, error: err.message } : { ok: true });
        });
      });
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('exir:get-printers', async (event) => {
    try {
      const list = await event.sender.getPrintersAsync();
      return list.map(p => ({ name: p.name, isDefault: !!p.isDefault }));
    } catch {
      return [];
    }
  });

  ipcMain.handle('exir:get-app-version', () => app.getVersion());

  ipcMain.handle('exir:set-update-repo', (_event, cfg) => {
    if (!autoUpdater || !cfg || !cfg.owner || !cfg.repo) return { ok: false };
    try {
      autoUpdater.setFeedURL({
        provider: 'github',
        owner: String(cfg.owner).trim(),
        repo: String(cfg.repo).trim()
      });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('exir:check-update', async (_event, opts) => {
    if (!autoUpdater) {
      return { ok: false, reason: 'updater-unavailable', version: app.getVersion() };
    }
    if (!app.isPackaged) {
      return { ok: true, devMode: true, version: app.getVersion() };
    }
    try {
      if (opts && opts.owner && opts.repo) {
        autoUpdater.setFeedURL({
          provider: 'github',
          owner: String(opts.owner).trim(),
          repo: String(opts.repo).trim()
        });
      }
      silentUpdateCheck = !!(opts && opts.silent);
      const res = await autoUpdater.checkForUpdates();
      return { ok: true, version: res && res.updateInfo ? res.updateInfo.version : app.getVersion() };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : 'Check failed' };
    }
  });

  ipcMain.handle('exir:download-update', async () => {
    if (!autoUpdater || !app.isPackaged) return { ok: false };
    try {
      await autoUpdater.downloadUpdate();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : 'Download failed' };
    }
  });

  ipcMain.handle('exir:install-update', () => {
    if (!autoUpdater || !app.isPackaged) return false;
    setImmediate(() => {
      autoUpdater.quitAndInstall(false, true);
    });
    return true;
  });

  function atomicWriteFileSync(fullPath, textContent) {
    const tmpPath = fullPath + '.tmp';
    const data = String(textContent ?? '');
    const fd = fs.openSync(tmpPath, 'w');
    try {
      fs.writeSync(fd, data, 0, 'utf8');
      try { fs.fsyncSync(fd); } catch {}
    } finally {
      fs.closeSync(fd);
    }
    try {
      fs.renameSync(tmpPath, fullPath);
    } catch (err) {
      try { fs.copyFileSync(tmpPath, fullPath); } finally { try { fs.unlinkSync(tmpPath); } catch {} }
    }
  }

  // Sweep any leftover .tmp files from an abrupt prior power outage
  try {
    const bDir = getBackupDir();
    fs.readdirSync(bDir).filter(f => f.endsWith('.tmp')).forEach(f => {
      try { fs.unlinkSync(path.join(bDir, f)); } catch {}
    });
  } catch {}

  ipcMain.handle('exir:save-backup', async (_event, fileName, jsonText) => {
    try {
      const dir = getBackupDir();
      const safeName = path.basename(String(fileName || 'exir-backup.json')).replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '') || 'exir-backup.json';
      const fullPath = path.join(dir, safeName);
      atomicWriteFileSync(fullPath, String(jsonText || '{}'));
      const files = fs.readdirSync(dir)
        .filter(f => f.endsWith('.json'))
        .map(f => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs }))
        .sort((a, b) => b.t - a.t);
      files.slice(30).forEach(x => { try { fs.unlinkSync(path.join(dir, x.f)); } catch {} });
      return { ok: true, path: fullPath, fsynced: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('exir:save-file', async (event, defaultName, contentText) => {
    try {
      const win = BrowserWindow.fromWebContents(event.sender);
      const safeName = path.basename(String(defaultName || 'export.txt')).replace(/[<>:"/\\|?*]/g, '_').replace(/^\.+/, '') || 'export.txt';
      const res = await dialog.showSaveDialog(win, {
        defaultPath: path.join(app.getPath('downloads'), safeName)
      });
      if (res.canceled || !res.filePath) return { ok: false, canceled: true };
      atomicWriteFileSync(res.filePath, String(contentText ?? ''));
      return { ok: true, path: res.filePath, fsynced: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('exir:open-external', async (_event, url) => {
    if (/^https?:\/\//i.test(String(url || ''))) {
      await shell.openExternal(url);
      return true;
    }
    return false;
  });

  ipcMain.handle('exir:toggle-cust-display', (_event, forceState) => openOrToggleCustomerDisplay(forceState));

  ipcMain.on('exir:update-cust-display', (_event, payload) => {
    lastCustPayload = payload;
    if (custWindow && !custWindow.isDestroyed()) {
      custWindow.webContents.send('exir:cust-data', payload);
    }
  });

  ipcMain.handle('exir:open-backups', async () => {
    const dir = getBackupDir();
    await shell.openPath(dir);
    return dir;
  });

  function flushRendererDraftsOnPowerEvent(evtName) {
    try {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.executeJavaScript(
          `try{if(typeof saveCrashSafeDrafts==='function')saveCrashSafeDrafts();if(typeof markSessionAlive==='function')markSessionAlive(${evtName === 'shutdown' ? 'true' : 'false'});}catch{}`
        ).catch(() => {});
      }
    } catch {}
  }

  app.whenReady().then(() => {
    setupAutoUpdater();
    createWindow();
    if (powerMonitor && powerMonitor.on) {
      powerMonitor.on('suspend', () => flushRendererDraftsOnPowerEvent('suspend'));
      powerMonitor.on('shutdown', () => flushRendererDraftsOnPowerEvent('shutdown'));
    }
  });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}
