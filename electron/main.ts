import { checkUpdates } from './updates';
import { gameColor, resolveColor } from './colorProfiles';
import { ScreenColors } from './screenColors';
import { createGameMcp, closeGame } from './gameMcp';
import { trackerGames } from './playtime';
import { handOffTracker, reclaimTracker, quickGames } from './tracker';
import { Readable } from 'node:stream';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  powerMonitor,
  protocol,
  shell,
  Tray,
} from 'electron';
import {
  addCustomGame,
  flushStoreSync,
  getGameOptimization,
  loadStore,
  removeCustomGame,
  setGameOptimization,
  setGameOverride,
  setPinnedIds,
  updateSettings,
} from './store';
import {
  activateGameOptimization,
  applyStaticGameRules,
  boostRunningGamePriority,
  deactivateAllOptimizationsSync,
  deactivateGameOptimization,
  getActiveOptimizationSessions,
  getSystemOptimizationInfo,
  hasActiveOptimizations,
  normalizeOptimizationProfile,
  setOptimizationSessionListener,
} from './optimizer';
import { previewAuroraHud } from './overlay';
import {
  detectHeroicPath,
  detectLutrisPath,
  detectSteamPath,
  resolveMissingGameSizes,
  scanAllGames,
  toMediaUrl,
} from './scanners';
import { fetchGameMediaFeed, flushFeedCacheSync, invalidateFeedCache, loadDiskFeedCache, prewarmAllFeeds } from './news';
import {
  canTransferSessions,
  flushAllActiveSessionsSync,
  getRunningGameIds,
  onSystemResume,
  onSystemSuspend,
  setPlaytimeUpdateListener,
  startPlaytimeTracking,
  updateWatchedGames,
} from './playtime';
import type {
  CustomGameRecord,
  DriveStorageInfo,
  GameEntry,
  GameOptimizationProfile,
  GameOverride,
  LauncherSettings,
  OverlaySettings,
  StorageOverview,
} from './types';

// Hardware-accelerated compositing & video decoding for smooth 60–144 FPS UI with minimal CPU load
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('enable-accelerated-video-decode');
if (process.platform === 'linux' && !process.env.ELECTRON_OZONE_PLATFORM_HINT) {
  app.commandLine.appendSwitch('ozone-platform-hint', 'auto');
}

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
const runningGameIdsSet = new Set<string>();

const screenColors = new ScreenColors(
  app.isPackaged
    ? path.join(process.resourcesPath, 'app.asar.unpacked', 'dist-electron', 'AuroraPlayColors.exe')
    : path.join(__dirname, 'AuroraPlayColors.exe'),
  status => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('colors:changed', status);
  }
);

function syncColors() {
  if (process.platform !== 'win32' || isQuitting) return;
  screenColors.apply(resolveColor(loadStore().settings.colors, runningGameIdsSet));
}

function updateTrayTooltip() {
  if (!tray) return;
  if (runningGameIdsSet.size === 0) {
    tray.setToolTip('AuroraPlay — Playtime-Tracking aktiv im Hintergrund');
    return;
  }
  const names = Array.from(runningGameIdsSet)
    .map((id) => latestGamesCache.find((g) => g.id === id)?.name ?? id)
    .slice(0, 2);
  tray.setToolTip(`AuroraPlay — Trackt: ${names.join(', ')}`);
}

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

// Pull only what Chromium can consume. When the window goes away, stop
// reading its video files even if the client did not cancel its request.
const mediaStreams = new Set<fs.ReadStream>();
function nodeStreamToWebStream(stream: fs.ReadStream): ReadableStream<Uint8Array> {
  mediaStreams.add(stream);
  stream.once('close', () => mediaStreams.delete(stream));
  return Readable.toWeb(stream, {
    strategy: { highWaterMark: 1 },
  }) as ReadableStream<Uint8Array>;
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

    const optProfile = normalizeOptimizationProfile(getGameOptimization(game.id));
    const hasOpt = hasActiveOptimizations(optProfile);
    if (hasOpt) {
      await activateGameOptimization(game, optProfile);
      if (optProfile.minimizeLauncherOnLaunch && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.minimize();
      }
    }

    if (game.platform === 'steam' || game.platform === 'epic') {
      // Standalone Legendary CLI games on Linux
      if (process.platform === 'linux' && game.launchUri.startsWith('legendary://launch/')) {
        const appName = decodeURIComponent(game.launchUri.slice('legendary://launch/'.length));
        const optFlags = hasOpt && Array.isArray(optProfile.launchFlags) ? optProfile.launchFlags : [];
        return await new Promise<{ ok: boolean; error?: string }>((resolve) => {
          let settled = false;
          const finish = (res: { ok: boolean; error?: string }) => {
            if (!settled) {
              settled = true;
              resolve(res);
            }
          };
          const child = spawn('legendary', ['launch', appName, ...optFlags], {
            cwd: game.installDir && fs.existsSync(game.installDir) ? game.installDir : os.homedir(),
            detached: true,
            stdio: 'ignore',
          });
          child.once('error', (err) => finish({ ok: false, error: `Legendary nicht gefunden: ${err.message}` }));
          child.once('spawn', () => {
            startPlaytimeTracking(game, child);
            child.unref();
            finish({ ok: true });
          });
        });
      }

      try {
        await shell.openExternal(game.launchUri);
      } catch (err) {
        // Fallback on minimal Arch Linux desktops without xdg-mime steam:// handler
        if (process.platform === 'linux' && game.platform === 'steam') {
          const child = spawn('steam', [game.launchUri], { detached: true, stdio: 'ignore' });
          child.unref();
        } else {
          throw err;
        }
      }
      startPlaytimeTracking(game);
      return { ok: true };
    }

    // Heroic Games Launcher (Epic / GOG / Amazon / Sideload with Proton/Wine + EAC/BattlEye runtimes)
    if (game.platform === 'heroic') {
      const isFlatpak = game.launchUri.startsWith('heroic-flatpak://');
      const heroicUri = isFlatpak
        ? game.launchUri.replace(/^heroic-flatpak:\/\//, 'heroic://')
        : game.launchUri;

      if (process.platform === 'linux') {
        const cmd = isFlatpak ? 'flatpak' : 'heroic';
        const spawnArgs = isFlatpak
          ? ['run', 'com.heroicgameslauncher.hgl', '--no-gui', heroicUri]
          : ['--no-gui', heroicUri];
        const ok = await new Promise<boolean>((resolve) => {
          let settled = false;
          const finish = (v: boolean) => {
            if (!settled) {
              settled = true;
              resolve(v);
            }
          };
          const child = spawn(cmd, spawnArgs, { detached: true, stdio: 'ignore' });
          child.once('error', () => finish(false));
          child.once('spawn', () => {
            child.unref();
            finish(true);
          });
        });
        if (!ok) {
          await shell.openExternal(heroicUri);
        }
      } else {
        await shell.openExternal(heroicUri);
      }
      startPlaytimeTracking(game);
      return { ok: true };
    }

    // Lutris (Wine / Proton / UMU + EAC / BattlEye runtimes on Linux)
    if (game.platform === 'lutris') {
      const isFlatpak = game.launchUri.startsWith('lutris-flatpak:');
      const lutrisUri = isFlatpak
        ? game.launchUri.replace(/^lutris-flatpak:/, 'lutris:')
        : game.launchUri;

      if (process.platform === 'linux') {
        const cmd = isFlatpak ? 'flatpak' : 'lutris';
        const spawnArgs = isFlatpak ? ['run', 'net.lutris.Lutris', lutrisUri] : [lutrisUri];
        const ok = await new Promise<boolean>((resolve) => {
          let settled = false;
          const finish = (v: boolean) => {
            if (!settled) {
              settled = true;
              resolve(v);
            }
          };
          const child = spawn(cmd, spawnArgs, { detached: true, stdio: 'ignore' });
          child.once('error', () => finish(false));
          child.once('spawn', () => {
            child.unref();
            finish(true);
          });
        });
        if (!ok) {
          await shell.openExternal(lutrisUri);
        }
      } else {
        await shell.openExternal(lutrisUri);
      }
      startPlaytimeTracking(game);
      return { ok: true };
    }

    const baseArgs = game.launchArgs
      ? game.launchArgs.match(/(?:[^\s"]+|"[^"]*")+/g)?.map((s) => s.replace(/^"|"$/g, '')) ?? []
      : [];
    const optFlags = hasOpt && Array.isArray(optProfile.launchFlags) ? optProfile.launchFlags : [];
    const args = Array.from(new Set([...baseArgs, ...optFlags]));

    // Flatpak apps on Linux (e.g. Sober / Vinegar for Roblox on Arch Linux)
    if (process.platform === 'linux' && game.launchUri.startsWith('flatpak:')) {
      const flatpakAppId = game.launchUri.slice('flatpak:'.length).trim();
      return await new Promise<{ ok: boolean; error?: string }>((resolve) => {
        let settled = false;
        const finish = (res: { ok: boolean; error?: string }) => {
          if (!settled) {
            settled = true;
            resolve(res);
          }
        };
        const child = spawn('flatpak', ['run', flatpakAppId, ...args], {
          detached: true,
          stdio: 'ignore',
        });
        child.once('error', (err) =>
          finish({ ok: false, error: `Flatpak konnte nicht gestartet werden: ${err.message}` })
        );
        child.once('spawn', () => {
          startPlaytimeTracking(game, child);
          child.unref();
          finish({ ok: true });
        });
      });
    }

    // Protocol URI launch (e.g. Windows Microsoft Store Roblox 'roblox:')
    if (/^[a-z][a-z0-9+.-]*:$/i.test(game.launchUri) || /^[a-z][a-z0-9+.-]*:\/\//i.test(game.launchUri)) {
      await shell.openExternal(game.launchUri);
      startPlaytimeTracking(game);
      return { ok: true };
    }

    const exe = game.executablePath || game.launchUri;
    if (!exe || !fs.existsSync(exe)) {
      return { ok: false, error: `Ausführbare Datei nicht gefunden: ${exe}` };
    }

    const isExternalLauncherExe = /(launcher|updater|bootstrapper)/i.test(path.basename(exe));

    // On Windows, external launchers (e.g. Silver Palace Launcher) often require UAC elevation
    // or ShellExecute activation. shell.openPath uses ShellExecuteW natively and handles UAC cleanly.
    if (process.platform === 'win32' && isExternalLauncherExe && args.length === 0) {
      const openErr = await shell.openPath(exe);
      if (openErr) {
        return { ok: false, error: openErr };
      }
      startPlaytimeTracking(game);
      return { ok: true };
    }

    const cwd =
      game.installDir && fs.existsSync(game.installDir) ? game.installDir : path.dirname(exe);

    const spawnResult = await new Promise<{ ok: boolean; error?: string; fallbackShell?: boolean }>((resolve) => {
      let settled = false;
      const finish = (res: { ok: boolean; error?: string; fallbackShell?: boolean }) => {
        if (!settled) {
          settled = true;
          resolve(res);
        }
      };

      const child = spawn(exe, args, {
        cwd,
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      });

      child.once('error', (err: NodeJS.ErrnoException) => {
        // Win32 ERROR_ELEVATION_REQUIRED surfaces as EACCES in Node's spawn()
        if (process.platform === 'win32' && err.code === 'EACCES') {
          finish({ ok: false, fallbackShell: true });
        } else {
          finish({ ok: false, error: err.message });
        }
      });

      child.once('spawn', () => {
        startPlaytimeTracking(game, child);
        child.unref();
        finish({ ok: true });
      });
    });

    if (spawnResult.fallbackShell) {
      const openErr = await shell.openPath(exe);
      if (openErr) {
        return { ok: false, error: openErr };
      }
      startPlaytimeTracking(game);
      return { ok: true };
    }

    return spawnResult;
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

function rebuildTrayMenu() {
  if (!tray) return;
  const pinned = quickGames(latestGamesCache);

  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: 'AuroraPlay öffnen',
      click: openWindow,
    },
    { type: 'separator' },
    ...(pinned.length > 0
      ? [
          {
            label: 'Schnellstart',
            submenu: pinned.map((g) => ({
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
        if (mainWindow) mainWindow.webContents.send('tray:refresh');
        else void refreshLibrary().catch(() => {});
      },
    },
    {
      label: 'Nach Updates suchen',
      visible: app.isPackaged,
      click: () => {
        openWindow();
        if (mainWindow) void checkUpdates(mainWindow, true);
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
  try {
    tray = new Tray(createAppIcon());
    updateTrayTooltip();
    tray.on('click', openWindow);
    rebuildTrayMenu();
  } catch (err) {
    console.warn('[AuroraPlay] System-Tray nicht verfügbar:', err);
    tray = null;
  }
}

let handedOff = false;
let transferring = false;
let idleTimer: NodeJS.Timeout | undefined;

const gameMcp = createGameMcp(
  () => latestGamesCache, getRunningGameIds, launchGameInternal,
  game => closeGame(game, trackerGames(() => false).find(g => g.id === game.id)?.names ?? [])
);

function scheduleTracker() {
  if (process.platform !== 'win32' || !app.isPackaged || mainWindow || isQuitting || idleTimer || transferring) return;
  // The lightweight tracker can wake Electron for a game-specific profile.
  // A continuous desktop effect needs its owner even with the window closed.
  if (loadStore().settings.colors.standard !== 'original') return;
  idleTimer = setTimeout(async () => {
    idleTimer = undefined;
    if (mainWindow || isQuitting) return;
    const optimized = (id: string) =>
      Boolean(gameColor(loadStore().settings.colors, id)) ||
      hasActiveOptimizations(normalizeOptimizationProfile(getGameOptimization(id)));
    const idle = () => !gameMcp.address() && !mainWindow && !isQuitting && !scanning && canTransferSessions() &&
      !getActiveOptimizationSessions().length && !getRunningGameIds().some(optimized);
    if (!idle()) { scheduleTracker(); return; }
    transferring = true;
    try {
      handedOff = await handOffTracker(latestGamesCache, optimized, idle);
      if (handedOff) app.quit();
      else if (!idle()) { transferring = false; scheduleTracker(); }
    } catch (error) {
      console.warn('Native tracker unavailable, keeping the in-process watcher', error);
    } finally {
      transferring = false;
    }
  }, 1500);
}

function openWindow() {
  if (isQuitting || !app.isReady()) return;
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    return;
  }
  const icon = createAppIcon();
  const win = new BrowserWindow({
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

  mainWindow = win;
  win.webContents.on('did-fail-load', (_e, code, desc, url) => {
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

  win.once('ready-to-show', () => {
    if (win.isDestroyed() || win !== mainWindow) return;
    win.show();
    win.focus();
    void checkUpdates(win);
  });

  // Let Electron actually dispose the renderer, DOM, GPU surfaces and video
  // decoders. The tray and game sessions belong to the main process.
  win.once('closed', () => {
    if (win !== mainWindow) return;
    mainWindow = null;
    for (const stream of mediaStreams) stream.destroy();
    if (isQuitting) return;
    if (!loadStore().settings.closeToTray || !tray) {
      app.quit();
      return;
    }
    flushFeedCacheSync();
    flushStoreSync();
    scheduleTracker();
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

const LINUX_REAL_FS_TYPES = new Set([
  'ext4',
  'ext3',
  'ext2',
  'btrfs',
  'xfs',
  'ntfs',
  'ntfs3',
  'fuseblk',
  'vfat',
  'exfat',
  'f2fs',
  'zfs',
  'bcachefs',
  'jfs',
  'reiserfs',
]);

async function getLinuxDrivesStorageAsync(): Promise<DriveStorageInfo[]> {
  let raw: string;
  try {
    raw = await fs.promises.readFile('/proc/mounts', 'utf8');
  } catch {
    return [];
  }

  // Deduplicate by block device (avoids double-counting Arch Linux Btrfs subvolumes!)
  const byDevice = new Map<string, string>();
  for (const line of raw.split('\n')) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 3) continue;
    const [device, rawMount, fsType] = parts;
    if (!LINUX_REAL_FS_TYPES.has(fsType)) continue;
    if (!device.startsWith('/dev/')) continue;

    const mount = rawMount.replace(/\\040/g, ' ').replace(/\\011/g, '\t');
    if (
      mount === '/boot' ||
      mount.startsWith('/boot/') ||
      mount.startsWith('/snap/') ||
      mount.startsWith('/run/') ||
      mount.startsWith('/var/lib/docker') ||
      mount.startsWith('/var/lib/containers') ||
      mount.startsWith('/sys') ||
      mount.startsWith('/proc') ||
      mount.startsWith('/dev')
    ) {
      continue;
    }

    const existing = byDevice.get(device);
    if (!existing || mount === '/' || (existing !== '/' && mount.length < existing.length)) {
      byDevice.set(device, mount);
    }
  }

  const mounts = Array.from(byDevice.values());
  const results = await Promise.all(
    mounts.map(async (mount): Promise<DriveStorageInfo | null> => {
      try {
        const stat = await fs.promises.statfs(mount);
        const totalBytes = Number(stat.blocks) * Number(stat.bsize);
        const freeBytes = Number(stat.bavail) * Number(stat.bsize);
        if (totalBytes <= 0) return null;
        const label =
          mount === '/'
            ? 'System (/)'
            : mount === '/home'
              ? 'Home (/home)'
              : `${path.basename(mount) || mount} (${mount})`;
        return {
          mount,
          label,
          totalBytes,
          freeBytes,
          usedBytes: Math.max(0, totalBytes - freeBytes),
        };
      } catch {
        return null;
      }
    })
  );

  return results
    .filter((d): d is DriveStorageInfo => d !== null)
    .sort((a, b) => (a.mount === '/' ? -1 : b.mount === '/' ? 1 : a.mount.localeCompare(b.mount)));
}

async function getLocalDrivesStorageAsync(): Promise<DriveStorageInfo[]> {
  if (process.platform === 'linux') return getLinuxDrivesStorageAsync();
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
      if (game.isCustom) {
        removeCustomGame(game.id);
        syncColors();
        return { ok: true };
      }
      if (game.installDir) {
        const uninstaller = path.join(game.installDir, 'Uninstaller.exe');
        if (fs.existsSync(uninstaller)) {
          const openErr = await shell.openPath(uninstaller);
          return openErr ? { ok: false, error: openErr } : { ok: true };
        }
      }
      return {
        ok: false,
        error: 'Bitte über den externen Launcher oder Windows-Einstellungen deinstallieren.',
      };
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
      if (process.platform === 'win32') {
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
      } else if (process.platform === 'linux' && game.appId) {
        const home = os.homedir();
        const xdgConfig = process.env.XDG_CONFIG_HOME || path.join(home, '.config');
        const jsonPaths = [
          path.join(xdgConfig, 'heroic', 'legendaryConfig', 'legendary', 'installed.json'),
          path.join(home, '.var', 'app', 'com.heroicgameslauncher.hgl', 'config', 'heroic', 'legendaryConfig', 'legendary', 'installed.json'),
          path.join(xdgConfig, 'legendary', 'installed.json'),
        ];
        for (const jp of jsonPaths) {
          if (!fs.existsSync(jp)) continue;
          try {
            const parsed = JSON.parse(fs.readFileSync(jp, 'utf8')) as Record<string, unknown>;
            if (game.appId in parsed) {
              delete parsed[game.appId];
              fs.writeFileSync(jp, JSON.stringify(parsed, null, 2), 'utf8');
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

    if (game.platform === 'heroic') {
      return {
        ok: false,
        error: 'Bitte über den Heroic Games Launcher deinstallieren, damit Wine-Prefixe & Runtimes sauber entfernt werden.',
      };
    }

    if (game.platform === 'lutris') {
      return {
        ok: false,
        error: 'Bitte über Lutris deinstallieren, damit Wine-Prefix & Lutris-Datenbank konsistent bleiben.',
      };
    }

    if (game.platform === 'roblox') {
      if (process.platform === 'linux' && game.launchUri.startsWith('flatpak:')) {
        const flatpakId = game.launchUri.slice('flatpak:'.length).trim();
        return await new Promise<{ ok: boolean; error?: string }>((resolve) => {
          execFile('flatpak', ['uninstall', '-y', flatpakId], { timeout: 60_000 }, (err) => {
            if (err) {
              resolve({ ok: false, error: `Flatpak-Deinstallation fehlgeschlagen: ${err.message}` });
            } else {
              const store = loadStore();
              if (Array.isArray(store.pinnedIds)) {
                setPinnedIds(store.pinnedIds.filter((id) => id !== game.id));
              }
              resolve({ ok: true });
            }
          });
        });
      }
      return {
        ok: false,
        error:
          process.platform === 'win32'
            ? 'Bitte Roblox über Windows-Einstellungen („Installierte Apps“) oder Bloxstrap deinstallieren.'
            : 'Bitte Roblox über deinen Paketmanager (pacman / flatpak) deinstallieren.',
      };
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

function syncAutoStartSetting(enabled: boolean) {
  // Never register raw electron binary from dev mode in Autostart!
  if (!app.isPackaged) return;

  if (process.platform === 'linux') {
    const xdgConfig = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
    const autostartDir = path.join(xdgConfig, 'autostart');
    const desktopFile = path.join(autostartDir, 'auroraplay.desktop');
    try {
      if (enabled) {
        fs.mkdirSync(autostartDir, { recursive: true });
        const execBin = process.env.APPIMAGE || process.execPath;
        const bgArg = loadStore().settings.closeToTray ? ' --background' : '';
        const content = [
          '[Desktop Entry]',
          'Type=Application',
          'Version=1.0',
          'Name=AuroraPlay',
          'Comment=Unified Desktop Game Launcher',
          `Exec="${execBin}"${bgArg}`,
          'Icon=auroraplay',
          'Terminal=false',
          'Categories=Game;',
          'X-GNOME-Autostart-enabled=true',
          '',
        ].join('\n');
        fs.writeFileSync(desktopFile, content, 'utf8');
      } else if (fs.existsSync(desktopFile)) {
        fs.rmSync(desktopFile, { force: true });
      }
    } catch {
      // ignore autostart write errors
    }
    return;
  }

  try {
    app.setLoginItemSettings({
      openAtLogin: enabled,
      path: process.execPath,
      args: enabled && loadStore().settings.closeToTray ? ['--background'] : [],
    });
  } catch {
    // ignore if restricted
  }
}

// Share the initial scan between the tracker and the first UI request.
let scanning: Promise<GameEntry[]> | undefined;
function refreshLibrary(): Promise<GameEntry[]> {
  return scanning ??= scanAllGames(loadStore()).then((games) => {
    latestGamesCache = games;
    updateWatchedGames(games);
    rebuildTrayMenu();
    return games;
  }).finally(() => { scanning = undefined; });
}

function registerIpcHandlers() {
  ipcMain.handle('games:scan', async (event) => {
    const games = await refreshLibrary();
    const active = () => !event.sender.isDestroyed() && event.sender === mainWindow?.webContents;
    if (active()) void prewarmAllFeeds(games, active);
    return {
      games,
      runningGameIds: getRunningGameIds(),
      steamPath: detectSteamPath(),
      heroicPath: detectHeroicPath(),
      lutrisPath: detectLutrisPath(),
      steamCount: games.filter((g) => g.platform === 'steam').length,
      epicCount: games.filter((g) => g.platform === 'epic').length,
      heroicCount: games.filter((g) => g.platform === 'heroic').length,
      lutrisCount: games.filter((g) => g.platform === 'lutris').length,
      robloxCount: games.filter((g) => g.platform === 'roblox').length,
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
    const heroicBytes = latestGamesCache
      .filter((g) => g.platform === 'heroic')
      .reduce((s, g) => s + (g.sizeBytes ?? 0), 0);
    const lutrisBytes = latestGamesCache
      .filter((g) => g.platform === 'lutris')
      .reduce((s, g) => s + (g.sizeBytes ?? 0), 0);
    const robloxBytes = latestGamesCache
      .filter((g) => g.platform === 'roblox')
      .reduce((s, g) => s + (g.sizeBytes ?? 0), 0);
    const customBytes = latestGamesCache
      .filter((g) => g.platform === 'custom')
      .reduce((s, g) => s + (g.sizeBytes ?? 0), 0);

    const gamesTotal = steamBytes + epicBytes + heroicBytes + lutrisBytes + robloxBytes + customBytes;
    const systemAndAppsBytes = Math.max(0, usedBytes - gamesTotal);

    return {
      drives,
      totalBytes,
      freeBytes,
      usedBytes,
      steamBytes,
      epicBytes,
      heroicBytes,
      lutrisBytes,
      robloxBytes,
      customBytes,
      systemAndAppsBytes,
    };
  });

  ipcMain.handle('games:uninstall', async (_event, game: GameEntry) => {
    const res = await uninstallGameDirectly(game);
    if (res.ok) {
      const store = loadStore();
      latestGamesCache = await scanAllGames(store);
      updateWatchedGames(latestGamesCache);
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

      if (process.platform === 'linux') {
        const desktopPath = path.join(desktop, `${safeName}.desktop`);
        let execLine = '';
        if (game.launchUri.startsWith('flatpak:')) {
          const appId = game.launchUri.slice('flatpak:'.length).trim();
          const args = game.launchArgs ? ` ${game.launchArgs}` : '';
          execLine = `flatpak run ${appId}${args}`;
        } else if (game.launchUri.startsWith('heroic-flatpak://')) {
          const heroicUri = game.launchUri.replace(/^heroic-flatpak:\/\//, 'heroic://');
          execLine = `flatpak run com.heroicgameslauncher.hgl --no-gui "${heroicUri}"`;
        } else if (game.launchUri.startsWith('lutris-flatpak:')) {
          const lutrisUri = game.launchUri.replace(/^lutris-flatpak:/, 'lutris:');
          execLine = `flatpak run net.lutris.Lutris "${lutrisUri}"`;
        } else if (game.launchUri.startsWith('lutris:')) {
          execLine = `lutris "${game.launchUri}"`;
        } else if (game.launchUri.startsWith('legendary://launch/')) {
          const appName = decodeURIComponent(game.launchUri.slice('legendary://launch/'.length));
          execLine = `legendary launch "${appName}"`;
        } else if (/^[a-z][a-z0-9+.-]*:/i.test(game.launchUri)) {
          execLine = `xdg-open "${game.launchUri}"`;
        } else {
          const target = game.executablePath || game.launchUri;
          const args = game.launchArgs ? ` ${game.launchArgs}` : '';
          execLine = `"${target}"${args}`;
        }
        const lines = [
          '[Desktop Entry]',
          'Type=Application',
          'Version=1.0',
          `Name=${game.name}`,
          `Comment=Startet ${game.name} über AuroraPlay`,
          `Exec=${execLine}`,
          ...(game.installDir && fs.existsSync(game.installDir) ? [`Path=${game.installDir}`] : []),
          'Icon=auroraplay',
          'Terminal=false',
          'Categories=Game;',
          '',
        ];
        fs.writeFileSync(desktopPath, lines.join('\n'), 'utf8');
        fs.chmodSync(desktopPath, 0o755);
        return { ok: true, shortcutPath: desktopPath };
      }

      if (
        game.platform === 'steam' ||
        game.platform === 'epic' ||
        /^[a-z][a-z0-9+.-]*:/i.test(game.launchUri)
      ) {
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
    const res = setGameOverride(gameId, override);
    if (override.newsFeedUrl !== undefined || override.steamAppId !== undefined) {
      invalidateFeedCache(gameId);
    }
    return res;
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
      invalidateFeedCache(full.id);
      const updated = addCustomGame(full);
      const games = await scanAllGames(loadStore());
      latestGamesCache = games;
      updateWatchedGames(games);
      rebuildTrayMenu();
      return updated;
    }
  );

  ipcMain.handle('games:removeCustom', async (_event, gameId: string) => {
    removeCustomGame(gameId);
    syncColors();
    const games = await scanAllGames(loadStore());
    latestGamesCache = games;
    updateWatchedGames(games);
    rebuildTrayMenu();
  });

  ipcMain.handle('dialog:pickFile', async (_event, kind: 'exe' | 'image' | 'video' | 'media') => {
    if (!mainWindow) return null;
    const filtersMap: Record<typeof kind, Electron.FileFilter[]> = {
      exe:
        process.platform === 'linux'
          ? [
              { name: 'Programme & Spiele', extensions: ['*'] },
              { name: 'Windows / AppImage / Skripte', extensions: ['AppImage', 'sh', 'x86_64', 'bin', 'exe'] },
            ]
          : [{ name: 'Programme (*.exe)', extensions: ['exe'] }],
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

  ipcMain.handle('colors:status', () => screenColors.status);
  ipcMain.handle('mcp:status', () => gameMcp.address());
  ipcMain.handle('mcp:toggle', (event, enabled: boolean) => {
    if (event.senderFrame !== mainWindow?.webContents.mainFrame || typeof enabled !== 'boolean') throw new Error('Invalid request');
    return gameMcp.setEnabled(enabled);
  });

  ipcMain.handle('settings:get', async () => {
    return loadStore().settings;
  });

  ipcMain.handle('settings:update', async (_event, partial: Partial<LauncherSettings>) => {
    const updated = updateSettings(partial);
    if (partial.colors) syncColors();
    if (typeof partial.autoStart === 'boolean' || typeof partial.closeToTray === 'boolean') {
      syncAutoStartSetting(updated.autoStart);
    }
    return updated;
  });

  ipcMain.handle('shell:openExternal', async (_event, url: string) => {
    if (
      url &&
      (url.startsWith('http://') ||
        url.startsWith('https://') ||
        url.startsWith('steam://') ||
        url.startsWith('heroic://') ||
        url.startsWith('lutris:') ||
        url.startsWith('roblox:'))
    ) {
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

  // Game Optimizer & Direct AMD/NVIDIA GPU Driver Controls
  ipcMain.handle('optimizer:getSystemInfo', async (_event, forceRefresh = false) => {
    return getSystemOptimizationInfo(Boolean(forceRefresh));
  });

  ipcMain.handle('optimizer:getProfile', async (_event, gameId: string) => {
    return normalizeOptimizationProfile(getGameOptimization(gameId));
  });

  ipcMain.handle(
    'optimizer:saveProfile',
    async (_event, game: GameEntry, profile: GameOptimizationProfile) => {
      const normalized = normalizeOptimizationProfile(profile);
      const hasChanges = hasActiveOptimizations(normalized);
      const saved = setGameOptimization(game.id, hasChanges ? normalized : null);

      latestGamesCache = latestGamesCache.map((g) =>
        g.id === game.id ? { ...g, optimization: saved ?? undefined } : g
      );

      const staticRes = await applyStaticGameRules(game, normalized);
      if (!hasChanges) {
        await deactivateGameOptimization(game.id);
      }

      return {
        ok: true,
        profile: saved,
        hasChanges,
        appliedCount: staticRes.appliedCount,
        actions: staticRes.actions,
      };
    }
  );

  ipcMain.handle('optimizer:previewOverlay', async (_event, settings: OverlaySettings) => {
    if (settings.mode === 'aurora_hud') {
      previewAuroraHud(settings, 6000);
    }
  });

  ipcMain.handle('optimizer:getActiveSessions', async () => {
    return getActiveOptimizationSessions();
  });
}

// Single instance lock so launching again focuses the existing HoYoPlay window
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    if (!argv.includes('--background')) openWindow();
  });
  app.on('activate', openWindow);

  app.whenReady().then(() => {
    try { reclaimTracker(); }
    catch (error) {
      console.error('Could not take over playtime tracking', error);
      app.quit();
      return;
    }
    registerMediaProtocol();
    registerIpcHandlers();
    syncAutoStartSetting(loadStore().settings.autoStart);
    syncColors();
    setPlaytimeUpdateListener((payload) => {
      const wasRunning = runningGameIdsSet.has(payload.gameId);
      if (payload.running) {
        runningGameIdsSet.add(payload.gameId);
      } else {
        runningGameIdsSet.delete(payload.gameId);
      }
      if (payload.running !== wasRunning) syncColors();
      updateTrayTooltip();

      latestGamesCache = latestGamesCache.map((g) =>
        g.id === payload.gameId
          ? { ...g, playtimeMinutes: payload.playtimeMinutes, lastPlayed: payload.lastPlayed }
          : g
      );
      if (payload.running && !wasRunning) {
        const runningGame = latestGamesCache.find((g) => g.id === payload.gameId);
        const opt = normalizeOptimizationProfile(getGameOptimization(payload.gameId));
        if (runningGame && hasActiveOptimizations(opt)) {
          void activateGameOptimization(runningGame, opt).then(() =>
            boostRunningGamePriority(payload.gameId)
          );
        }
      } else if (!payload.running && wasRunning) {
        void deactivateGameOptimization(payload.gameId);
      }
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('games:playtimeUpdated', payload);
      }
    });
    setOptimizationSessionListener((sessions) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('optimizer:sessionsChanged', sessions);
      }
    });
    powerMonitor.on('suspend', () => {
      onSystemSuspend();
      flushStoreSync();
    });
    powerMonitor.on('resume', () => {
      onSystemResume();
    });
    setupTray();
    setInterval(() => {
      if (mainWindow?.isVisible() && !isQuitting) void checkUpdates(mainWindow);
    }, 6 * 60 * 60 * 1000).unref();
    if (!process.argv.includes('--background') || !loadStore().settings.closeToTray) openWindow();
    void refreshLibrary().then(async games => {
      const arg = process.argv.find(s => /^--tray-game=[0-5]$/.test(s));
      if (arg) {
        const game = quickGames(games)[Number(arg.split('=')[1])];
        if (game) await launchGameInternal(game);
      }
      scheduleTracker();
    }).catch(() => { if (!mainWindow) openWindow(); });
  });

  app.on('before-quit', () => {
    void gameMcp.setEnabled(false);
    isQuitting = true;
    screenColors.close();
    deactivateAllOptimizationsSync();
    flushAllActiveSessionsSync(handedOff);
    flushStoreSync();
    flushFeedCacheSync();
  });

  // A HUD can outlive the launcher. Only an explicit quit should stop tracking.
  app.on('window-all-closed', () => {});
}
