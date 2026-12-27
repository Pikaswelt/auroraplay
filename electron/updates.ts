import { app, BrowserWindow, dialog, shell } from 'electron';

const latest = 'https://github.com/Pikaswelt/auroraplay/releases/latest';
const interval = 6 * 60 * 60 * 1000;
let lastCheck = 0;
let checking = false;

export function supportsInstall(platform: string, env: NodeJS.ProcessEnv) {
  return (platform === 'win32' && !env.PORTABLE_EXECUTABLE_FILE && !env.PORTABLE_EXECUTABLE_DIR)
    || (platform === 'linux' && !!env.APPIMAGE);
}

export function newerStable(tag: string, current: string) {
  if (!/^v\d+\.\d+\.\d+$/.test(tag)) return false;
  const installed = current.split('.').map(Number);
  const remote = tag.slice(1).split('.').map(Number);
  const index = remote.findIndex((part, i) => part !== installed[i]);
  return index !== -1 && remote[index] > installed[index];
}

// Package-managed and portable installations must keep their distribution format.
async function checkExternal(win: BrowserWindow, manual: boolean) {
  const response = await fetch('https://api.github.com/repos/Pikaswelt/auroraplay/releases/latest', {
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error('Release unavailable');
  const { tag_name: tag } = await response.json() as { tag_name: string };
  if (win.isDestroyed()) return;
  if (!newerStable(tag, app.getVersion())) {
    if (manual) await upToDate(win);
    return;
  }
  const { response: choice } = await dialog.showMessageBox(win, {
    message: 'AuroraPlay ' + tag + ' ist verfügbar.',
    detail: 'Aktualisiere deine Version über GitHub oder deinen Paketmanager.',
    buttons: ['GitHub öffnen', 'Später'], cancelId: 1,
  });
  if (choice === 0) await shell.openExternal(latest);
}

function upToDate(win: BrowserWindow) {
  return dialog.showMessageBox(win, { message: 'AuroraPlay ' + app.getVersion() + ' ist aktuell.' });
}

export async function checkUpdates(win: BrowserWindow, manual = false) {
  if (!app.isPackaged || win.isDestroyed() || checking) return;
  if (!manual && Date.now() - lastCheck < interval) return;
  checking = true;
  lastCheck = Date.now();
  try {
    if (!supportsInstall(process.platform, process.env)) {
      await checkExternal(win, manual);
      return;
    }
    const { autoUpdater } = await import('electron-updater');
    // Closing the window can hand off a running game to the native tracker.
    // Install only after an explicit restart, never during that handoff.
    autoUpdater.autoInstallOnAppQuit = false;
    autoUpdater.autoDownload = true;
    autoUpdater.allowPrerelease = false;
    autoUpdater.allowDowngrade = false;
    const result = await autoUpdater.checkForUpdates();
    if (!result) throw new Error('Update check unavailable');
    if (!result.isUpdateAvailable) {
      if (manual && !win.isDestroyed()) await upToDate(win);
      return;
    }
    if (!result.downloadPromise) throw new Error('Download unavailable');
    await result.downloadPromise;
    if (win.isDestroyed()) {
      lastCheck = 0;
      return;
    }
    const { response } = await dialog.showMessageBox(win, {
      message: 'AuroraPlay ' + result.updateInfo.version + ' ist bereit.',
      detail: 'Zum Installieren wird AuroraPlay neu gestartet.',
      buttons: ['Jetzt neu starten', 'Später'], defaultId: 1, cancelId: 1,
    });
    if (response === 0 && !win.isDestroyed()) autoUpdater.quitAndInstall(true, true);
  } catch {
    if (manual && !win.isDestroyed()) {
      await dialog.showMessageBox(win, {
        type: 'warning', message: 'Update konnte nicht abgerufen werden.',
        detail: 'Versuche es später erneut oder lade die Version auf GitHub herunter.',
      });
    }
  } finally {
    checking = false;
  }
}
