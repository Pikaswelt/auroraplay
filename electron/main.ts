import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  protocol,
  shell,
  Tray,
} from 'electron';
import {
  addCustomGame,
  flushStoreSync,
  loadStore,
  removeCustomGame,
  setGameOverride,
  setPinnedIds,
  updateSettings,
} from './store';
import { detectSteamPath, resolveMissingGameSizes, scanAllGames, toMediaUrl } from './scanners';
import { fetchGameMediaFeed, flushFeedCacheSync, loadDiskFeedCache, prewarmAllFeeds } from './news';
import {
  flushAllActiveSessionsSync,
  setPlaytimeUpdateListener,
  startPlaytimeTracking,
} from './playtime';
import type {
  CustomGameRecord,
  DriveStorageInfo,
  GameEntry,
  GameOverride,
  LauncherSettings,
  StorageOverview,
} from './types';

// Hardware-accelerated compositing & video decoding for smooth 60–144 FPS UI with minimal CPU load
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('enable-accelerated-video-decode');

// Must be called before app.whenReady()
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      bypassCSP: true,
    },
  },
]);

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let latestGamesCache: GameEntry[] = [];

function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.png':
      return 'image/png';
    case '.webp':
      return 'image/webp';
    case '.gif':
      return 'image/gif';
    case '.bmp':
      return 'image/bmp';
    case '.svg':
      return 'image/svg+xml';
    case '.ico':
      return 'image/x-icon';
    case '.mp4':
      return 'video/mp4';
    case '.webm':
      return 'video/webm';
    case '.ogg':
      return 'video/ogg';
    default:
      return 'application/octet-stream';
  }
}

function nodeStreamToWebStream(stream: fs.ReadStream): ReadableStream<Uint8Array> {
  let closed = false;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      stream.on('data', (chunk) => {
        if (!closed) {
          const bytes =
            typeof chunk === 'string'
              ? new TextEncoder().encode(chunk)
              : new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);
          controller.enqueue(bytes);
        }
      });
      stream.on('end', () => {
        if (!closed) {
          closed = true;
          controller.close();
        }
      });
      stream.on('error', (err) => {
        if (!closed) {
          closed = true;
          controller.error(err);
        }
      });
    },
    cancel() {
      closed = true;
      stream.destroy();
    },
  });
}

function registerMediaProtocol() {
  protocol.handle('media', async (request) => {
    try {
      const url = new URL(request.url);
      const rawPath = url.searchParams.get('path');
      if (!rawPath) {
        return new Response('Missing path', { status: 400 });
      }
      const filePath = path.resolve(rawPath);
      let stat: fs.Stats;
      try {
        stat = await fs.promises.stat(filePath);
      } catch {
        return new Response('Not found', { status: 404 });
      }

      const total = stat.size;
      const mime = getMimeType(filePath);
      const rangeHeader = request.headers.get('range');

      if (rangeHeader) {
        const match = rangeHeader.match(/bytes=(\d+)-(\d*)/);
        if (match) {
          const start = parseInt(match[1], 10);
          const end = match[2] ? Math.min(parseInt(match[2], 10), total - 1) : total - 1;
          if (start >= total || start > end) {
            return new Response('Range Not Satisfiable', {
              status: 416,
              headers: { 'Content-Range': `bytes */${total}` },
            });
          }
          const chunkSize = end - start + 1;
          const stream = fs.createReadStream(filePath, {
            start,
            end,
            highWaterMark: 256 * 1024,
          });
          return new Response(nodeStreamToWebStream(stream), {
            status: 206,
            headers: {
              'Content-Type': mime,
              'Content-Range': `bytes ${start}-${end}/${total}`,
              'Accept-Ranges': 'bytes',
              'Content-Length': String(chunkSize),
              'Cache-Control': 'public, max-age=86400',
            },
          });
        }
      }

      // Stream full file instead of fs.readFileSync (prevents 40MB+ RAM spikes & main-thread stalls)
      const stream = fs.createReadStream(filePath, { highWaterMark: 256 * 1024 });
      return new Response(nodeStreamToWebStream(stream), {
        status: 200,
        headers: {
          'Content-Type': mime,
          'Content-Length': String(total),
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'public, max-age=86400',
        },
      });
    } catch {
      return new Response('Internal error', { status: 500 });
    }
  });
}

function createAppIcon(): Electron.NativeImage {
  const candidates = [
    path.join(__dirname, '..', 'assets', 'auroraplay-icon.png'),
    path.join(__dirname, '..', 'assets', 'hoyoplay-icon.png'),
  ];
  for (const iconPath of candidates) {
    if (fs.existsSync(iconPath)) {
      const img = nativeImage.createFromPath(iconPath);
      if (!img.isEmpty()) return img;
    }
  }
  return nativeImage.createEmpty();
}

async function launchGameInternal(game: GameEntry): Promise<{ ok: boolean; error?: string }> {
  try {
    if (game.platform === 'hype') {
      if (game.appId && game.steamReleased) {
        await shell.openExternal(`steam://install/${game.appId}`);
        return { ok: true };
      }
      if (game.storeUrl) {
        await shell.openExternal(game.storeUrl);
        return { ok: true };
      }
      return { ok: false, error: 'Keine Store-URL hinterlegt' };
    }

    if (game.platform === 'steam' || game.platform === 'epic') {
      await shell.openExternal(game.launchUri);
      startPlaytimeTracking(game);
      return { ok: true };
    }

    const exe = game.executablePath || game.launchUri;
    if (!exe || !fs.existsSync(exe)) {
      return { ok: false, error: `Ausführbare Datei nicht gefunden: ${exe}` };
    }

    const args = game.launchArgs
      ? game.launchArgs.match(/(?:[^\s"]+|"[^"]*")+/g)?.map((s) => s.replace(/^"|"$/g, '')) ?? []
      : [];

    const child = spawn(exe, args, {
      cwd: game.installDir && fs.existsSync(game.installDir) ? game.installDir : path.dirname(exe),
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });
    startPlaytimeTracking(game, child);
    child.unref();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

function rebuildTrayMenu() {
  if (!tray) return;
  const quickGames = latestGamesCache
    .filter((g) => g.pinned && !g.isHype)
    .sort((a, b) => a.pinIndex - b.pinIndex)
    .slice(0, 6);

  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: 'AuroraPlay öffnen',
      click: () => {
        if (mainWindow) {
          mainWindow.show();
          mainWindow.focus();
        }
      },
    },
    { type: 'separator' },
    ...(quickGames.length > 0
      ? [
          {
            label: 'Schnellstart',
            submenu: quickGames.map((g) => ({
              label: g.name,
              click: () => {
                void launchGameInternal(g);
              },
            })),
          },
          { type: 'separator' as const },
        ]
      : []),
    {
      label: 'Bibliothek neu scannen',
      click: () => {
        mainWindow?.webContents.send('tray:refresh');
      },
    },
    {
      label: 'Beenden',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ];

  tray.setContextMenu(Menu.buildFromTemplate(template));
}

function setupTray() {
  if (tray) return;
  tray = new Tray(createAppIcon());
  tray.setToolTip('AuroraPlay — Steam, Epic & Hype Games');
  tray.on('click', () => {
    if (!mainWindow) return;
    if (mainWindow.isVisible()) {
      mainWindow.focus();
    } else {
      mainWindow.show();
      mainWindow.focus();
    }
  });
  rebuildTrayMenu();
}

function createWindow() {
  const icon = createAppIcon();
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 730,
    minWidth: 1060,
    minHeight: 620,
    frame: false,
    transparent: false,
    backgroundColor: '#0d1017',
    resizable: true,
    maximizable: true,
    show: false,
    icon,
    title: 'AuroraPlay',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: true,
    },
  });

  mainWindow.webContents.on('did-fail-load', (_e, code, desc, url) => {
    console.error('[HoYoPlay] did-fail-load:', code, desc, url);
  });

  mainWindow.webContents.on('console-message', (details) => {
    if (details.level === 'error') {
      console.error('[HoYoPlay renderer error]', details.message);
    }
  });

  const captureIdx = process.argv.indexOf('--capture-verify');
  if (captureIdx !== -1 && process.argv[captureIdx + 1]) {
    const outFile = process.argv[captureIdx + 1];
    mainWindow.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        try {
          if (mainWindow && !mainWindow.isDestroyed()) {
            const img = await mainWindow.webContents.capturePage();
            fs.mkdirSync(path.dirname(outFile), { recursive: true });
            fs.writeFileSync(outFile, img.toPNG());
            console.log('[HoYoPlay] Verified screenshot saved to', outFile);
          }
        } catch (err) {
          console.error('[HoYoPlay] Capture failed:', err);
        } finally {
          isQuitting = true;
          app.quit();
        }
      }, 5200);
    });
  }

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
    mainWindow?.focus();
  });

  mainWindow.on('close', (e) => {
    const store = loadStore();
    if (!isQuitting && store.settings.closeToTray) {
      e.preventDefault();
      mainWindow?.hide();
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }
}

async function getLocalDrivesStorageAsync(): Promise<DriveStorageInfo[]> {
  if (process.platform !== 'win32') return [];
  const letters = Array.from({ length: 24 }, (_, i) => String.fromCharCode(67 + i));
  const results = await Promise.all(
    letters.map(async (letter): Promise<DriveStorageInfo | null> => {
      const mount = `${letter}:\\`;
      try {
        const stat = await fs.promises.statfs(mount);
        const totalBytes = Number(stat.blocks) * Number(stat.bsize);
        const freeBytes = Number(stat.bfree) * Number(stat.bsize);
        if (totalBytes <= 0) return null;
        return {
          mount: `${letter}:`,
          label: `Lokaler Datenträger (${letter}:)`,
          totalBytes,
          freeBytes,
          usedBytes: Math.max(0, totalBytes - freeBytes),
        };
      } catch {
        return null;
      }
    })
  );
  return results.filter((d): d is DriveStorageInfo => d !== null);
}

async function uninstallGameDirectly(game: GameEntry): Promise<{ ok: boolean; error?: string }> {
  try {
    if (game.platform === 'custom') {
      removeCustomGame(game.id);
      return { ok: true };
    }

    if (game.platform === 'steam' && game.appId) {
      // Direct 1-click uninstall: delete appmanifest_<id>.acf + installDir without needing Steam UI!
      const steamPath = detectSteamPath();
      const candidateLibs = new Set<string>();
      if (steamPath) candidateLibs.add(path.join(steamPath, 'steamapps'));
      if (game.installDir) {
        // installDir is typically <lib>\steamapps\common\<name>
        const maybeSteamApps = path.resolve(game.installDir, '..', '..');
        if (path.basename(maybeSteamApps).toLowerCase() === 'steamapps') {
          candidateLibs.add(maybeSteamApps);
        }
      }

      for (const steamapps of candidateLibs) {
        const acf = path.join(steamapps, `appmanifest_${game.appId}.acf`);
        if (fs.existsSync(acf)) {
          fs.rmSync(acf, { force: true });
        }
      }

      if (game.installDir && fs.existsSync(game.installDir)) {
        fs.rmSync(game.installDir, { recursive: true, force: true });
      }

      const store = loadStore();
      if (Array.isArray(store.pinnedIds)) {
        setPinnedIds(store.pinnedIds.filter((id) => id !== game.id));
      }
      return { ok: true };
    }

    if (game.platform === 'epic') {
      // Remove Epic .item manifest if any + installDir
      const manifestsDir = 'C:\\ProgramData\\Epic\\EpicGamesLauncher\\Data\\Manifests';
      if (fs.existsSync(manifestsDir)) {
        for (const f of fs.readdirSync(manifestsDir).filter((x) => x.endsWith('.item'))) {
          try {
            const full = path.join(manifestsDir, f);
            const j = JSON.parse(fs.readFileSync(full, 'utf8'));
            if (j.AppName === game.appId || j.DisplayName === game.name) {
              fs.rmSync(full, { force: true });
            }
          } catch {
            // ignore
          }
        }
      }
      if (game.installDir && fs.existsSync(game.installDir)) {
        fs.rmSync(game.installDir, { recursive: true, force: true });
      }
      const store = loadStore();
      if (Array.isArray(store.pinnedIds)) {
        setPinnedIds(store.pinnedIds.filter((id) => id !== game.id));
      }
      return { ok: true };
    }

    return { ok: false, error: 'Dieses Spiel kann nicht deinstalliert werden.' };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? `${err.message} (Evtl. läuft das Spiel noch oder der Ordner ist geschützt.)`
          : String(err),
    };
  }
}

function registerIpcHandlers() {
  ipcMain.handle('games:scan', async () => {
    const store = loadStore();
    const games = await scanAllGames(store);
    latestGamesCache = games;
    rebuildTrayMenu();
    // Pre-warm all game media feeds & video URLs in background for instant video start!
    void prewarmAllFeeds(games);
    return {
      games,
      steamPath: detectSteamPath(),
      steamCount: games.filter((g) => g.platform === 'steam').length,
      epicCount: games.filter((g) => g.platform === 'epic').length,
      customCount: games.filter((g) => g.platform === 'custom').length,
      hypeCount: games.filter((g) => g.platform === 'hype').length,
    };
  });

  ipcMain.handle('system:storage', async (): Promise<StorageOverview> => {
    if (latestGamesCache.length === 0) {
      latestGamesCache = await scanAllGames(loadStore());
    }
    const [drives] = await Promise.all([
      getLocalDrivesStorageAsync(),
      resolveMissingGameSizes(latestGamesCache),
    ]);
    const totalBytes = drives.reduce((s, d) => s + d.totalBytes, 0);
    const freeBytes = drives.reduce((s, d) => s + d.freeBytes, 0);
    const usedBytes = drives.reduce((s, d) => s + d.usedBytes, 0);

    const steamBytes = latestGamesCache
      .filter((g) => g.platform === 'steam')
      .reduce((s, g) => s + (g.sizeBytes ?? 0), 0);
    const epicBytes = latestGamesCache
      .filter((g) => g.platform === 'epic')
      .reduce((s, g) => s + (g.sizeBytes ?? 0), 0);
    const customBytes = latestGamesCache
      .filter((g) => g.platform === 'custom')
      .reduce((s, g) => s + (g.sizeBytes ?? 0), 0);

    const gamesTotal = steamBytes + epicBytes + customBytes;
    const systemAndAppsBytes = Math.max(0, usedBytes - gamesTotal);

    return {
      drives,
      totalBytes,
      freeBytes,
      usedBytes,
      steamBytes,
      epicBytes,
      customBytes,
      systemAndAppsBytes,
    };
  });

  ipcMain.handle('games:uninstall', async (_event, game: GameEntry) => {
    const res = await uninstallGameDirectly(game);
    if (res.ok) {
      const store = loadStore();
      latestGamesCache = await scanAllGames(store);
      rebuildTrayMenu();
    }
    return res;
  });

  ipcMain.handle('games:getCachedFeeds', async () => {
    return loadDiskFeedCache();
  });

  ipcMain.handle('games:getFeed', async (_event, game: GameEntry) => {
    return fetchGameMediaFeed(game);
  });

  ipcMain.handle('games:launch', async (_event, game: GameEntry) => {
    return launchGameInternal(game);
  });

  ipcMain.handle('games:installSteam', async (_event, appId: string) => {
    try {
      if (!appId) return { ok: false, error: 'Keine Steam App-ID' };
      await shell.openExternal(`steam://install/${appId}`);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle('games:openFolder', async (_event, folderPath: string) => {
    if (!folderPath || !fs.existsSync(folderPath)) {
      return { ok: false, error: 'Ordner existiert nicht auf diesem PC.' };
    }
    const err = await shell.openPath(folderPath);
    return err ? { ok: false, error: err } : { ok: true };
  });

  ipcMain.handle('games:createShortcut', async (_event, game: GameEntry) => {
    try {
      const desktop = app.getPath('desktop');
      const safeName = game.name.replace(/[<>:"/\\|?*]/g, '').trim() || 'Spiel';
      if (game.platform === 'steam' || game.platform === 'epic') {
        const urlPath = path.join(desktop, `${safeName}.url`);
        const lines = ['[InternetShortcut]', `URL=${game.launchUri}`];
        if (game.executablePath && fs.existsSync(game.executablePath)) {
          lines.push(`IconFile=${game.executablePath}`, 'IconIndex=0');
        }
        fs.writeFileSync(urlPath, lines.join('\r\n'), 'utf8');
        return { ok: true, shortcutPath: urlPath };
      } else {
        const lnkPath = path.join(desktop, `${safeName}.lnk`);
        const ok = shell.writeShortcutLink(lnkPath, 'create', {
          target: game.executablePath || game.launchUri,
          cwd: game.installDir || path.dirname(game.executablePath || game.launchUri),
          args: game.launchArgs || '',
          description: `Startet ${game.name}`,
        });
        return ok ? { ok: true, shortcutPath: lnkPath } : { ok: false, error: 'Verknüpfung fehlgeschlagen' };
      }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle('games:setOverride', async (_event, gameId: string, override: Partial<GameOverride>) => {
    return setGameOverride(gameId, override);
  });

  ipcMain.handle('games:setPinnedIds', async (_event, ids: string[]) => {
    const next = setPinnedIds(ids);
    const pinMap = new Map(next.map((id, idx) => [id, idx]));
    latestGamesCache = latestGamesCache.map((g) => {
      if (g.isHype) return g;
      const idx = pinMap.get(g.id);
      return idx !== undefined
        ? { ...g, pinned: true, pinIndex: idx }
        : { ...g, pinned: false, pinIndex: 9999 };
    });
    rebuildTrayMenu();
    return next;
  });

  ipcMain.handle(
    'games:addCustom',
    async (_event, record: Omit<CustomGameRecord, 'id' | 'addedAt'> & { id?: string }) => {
      const full: CustomGameRecord = {
        ...record,
        id: record.id || `custom:${Date.now()}`,
        addedAt: Date.now(),
      };
      return addCustomGame(full);
    }
  );

  ipcMain.handle('games:removeCustom', async (_event, gameId: string) => {
    removeCustomGame(gameId);
  });

  ipcMain.handle('dialog:pickFile', async (_event, kind: 'exe' | 'image' | 'video' | 'media') => {
    if (!mainWindow) return null;
    const filtersMap: Record<typeof kind, Electron.FileFilter[]> = {
      exe: [{ name: 'Programme (*.exe)', extensions: ['exe'] }],
      image: [{ name: 'Bilder', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] }],
      video: [{ name: 'Videos', extensions: ['mp4', 'webm'] }],
      media: [
        { name: 'Bilder & Videos', extensions: ['png', 'jpg', 'jpeg', 'webp', 'mp4', 'webm', 'gif'] },
      ],
    };
    const res = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile'],
      filters: filtersMap[kind],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    const filePath = res.filePaths[0];
    return {
      filePath,
      mediaUrl: toMediaUrl(filePath),
      fileName: path.basename(filePath, path.extname(filePath)),
      dirPath: path.dirname(filePath),
    };
  });

  ipcMain.handle('dialog:pickFolder', async () => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      properties: ['openDirectory'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('settings:get', async () => {
    return loadStore().settings;
  });

  ipcMain.handle('settings:update', async (_event, partial: Partial<LauncherSettings>) => {
    const updated = updateSettings(partial);
    if (typeof partial.autoStart === 'boolean') {
      try {
        app.setLoginItemSettings({
          openAtLogin: partial.autoStart,
          openAsHidden: updated.closeToTray,
        });
      } catch {
        // ignore in dev mode if restricted
      }
    }
    return updated;
  });

  ipcMain.handle('shell:openExternal', async (_event, url: string) => {
    if (url && (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('steam://'))) {
      await shell.openExternal(url);
    }
  });

  ipcMain.handle('window:minimize', () => {
    mainWindow?.minimize();
  });

  ipcMain.handle('window:toggleMaximize', () => {
    if (!mainWindow) return false;
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
      return false;
    } else {
      mainWindow.maximize();
      return true;
    }
  });

  ipcMain.handle('window:close', () => {
    mainWindow?.close();
  });

  ipcMain.handle('window:quit', () => {
    isQuitting = true;
    app.quit();
  });
}

// Single instance lock so launching again focuses the existing HoYoPlay window
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    registerMediaProtocol();
    registerIpcHandlers();
    setPlaytimeUpdateListener((payload) => {
      latestGamesCache = latestGamesCache.map((g) =>
        g.id === payload.gameId
          ? { ...g, playtimeMinutes: payload.playtimeMinutes, lastPlayed: payload.lastPlayed }
          : g
      );
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('games:playtimeUpdated', payload);
      }
    });
    setupTray();
    createWindow();
  });

  app.on('before-quit', () => {
    flushAllActiveSessionsSync();
    flushStoreSync();
    flushFeedCacheSync();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' && isQuitting) {
      app.quit();
    }
  });
}
