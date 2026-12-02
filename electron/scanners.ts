import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { app } from 'electron';
import type { GameEntry, LauncherSettings, StoreSchema } from './types';

const STEAM_TOOL_APPIDS = new Set([
  '228980', // Steamworks Common Redistributables
  '1070560', // Steam Linux Runtime
  '1391110', // Steam Linux Runtime - Soldier
  '1628350', // Steam Linux Runtime - Sniper
  '1493710', // Proton Experimental
  '1887720', // Proton 7.0
  '2348590', // Proton 8.0
  '2805730', // Proton 9.0
  '250820', // SteamVR
]);

const KNOWN_EPIC_ARTWORK: Record<
  string,
  { hero: string; capsule: string; icon: string; storeUrl: string; accent: string }
> = {
  fortnite: {
    hero: 'https://cdn-live.prm.ol.epicgames.com/prod/4fb095146a674815a77f263d4e9c86fc.jpeg?width=1920&height=1080&aspect=fill',
    capsule: 'https://cdn-live.prm.ol.epicgames.com/prod/8a4de677a0334f0fad70d80c7902bb86.jpeg?width=720&height=400&aspect=fill',
    icon: 'https://cdn-live.prm.ol.epicgames.com/prod/8a4de677a0334f0fad70d80c7902bb86.jpeg?width=720&height=400&aspect=fill',
    storeUrl: 'https://store.epicgames.com/de/p/fortnite',
    accent: '#38BDF8',
  },
  rocketleague: {
    hero: 'https://cdn2.unrealengine.com/egs-rocketleague-psyonixllc-s1-2560x1440-9c83e88c5d99.jpg',
    capsule: 'https://cdn1.epicgames.com/offer/9773aa1aa54f4f7b80e44bef04986cea/EGS_RocketLeague_PsyonixLLC_S2_1200x1600-8f0b17f676e57b4bb691167550a81e7e',
    icon: 'https://cdn2.unrealengine.com/egs-rocketleague-psyonixllc-ic1-400x400-8313479a5cf2.png',
    storeUrl: 'https://store.epicgames.com/de/p/rocket-league',
    accent: '#3B82F6',
  },
  fallguys: {
    hero: 'https://cdn2.unrealengine.com/egs-fallguys-mediatonic-s1-2560x1440-d54c86186843.jpg',
    capsule: 'https://cdn1.epicgames.com/offer/50118b7f954e450f8823df1614b24e80/EGS_FallGuys_Mediatonic_S2_1200x1600-9372a30b20e98a1243f5990cb0c0e604',
    icon: 'https://cdn2.unrealengine.com/egs-fallguys-mediatonic-ic1-400x400-698968151d69.png',
    storeUrl: 'https://store.epicgames.com/de/p/fall-guys',
    accent: '#EC4899',
  },
};

export function toMediaUrl(localPath: string): string {
  return `media://local?path=${encodeURIComponent(path.resolve(localPath))}`;
}

let cachedSteamPath: string | null | undefined = undefined;

export function detectSteamPath(): string | null {
  if (cachedSteamPath !== undefined) return cachedSteamPath;
  const fallbacks = [
    'C:\\Program Files (x86)\\Steam',
    'C:\\Program Files\\Steam',
    'D:\\Steam',
  ];
  try {
    const out = execFileSync(
      'reg',
      ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'],
      { encoding: 'utf8', windowsHide: true }
    );
    const match = out.match(/SteamPath\s+REG_SZ\s+(.+)/i);
    if (match?.[1]) {
      const candidate = path.normalize(match[1].trim());
      if (fs.existsSync(candidate)) {
        cachedSteamPath = candidate;
        return candidate;
      }
    }
  } catch {
    // ignore registry errors and use fallback
  }
  for (const fb of fallbacks) {
    if (fs.existsSync(fb)) {
      cachedSteamPath = fb;
      return fb;
    }
  }
  cachedSteamPath = null;
  return null;
}

function getSteamLibraryFolders(steamPath: string): string[] {
  const libs = new Set<string>([path.normalize(steamPath)]);
  const vdfPath = path.join(steamPath, 'steamapps', 'libraryfolders.vdf');
  if (fs.existsSync(vdfPath)) {
    try {
      const content = fs.readFileSync(vdfPath, 'utf8');
      const regex = /"path"\s+"([^"]+)"/gi;
      let m: RegExpExecArray | null;
      while ((m = regex.exec(content)) !== null) {
        const p = path.normalize(m[1].replace(/\\\\/g, '\\'));
        if (fs.existsSync(p)) libs.add(p);
      }
    } catch {
      // ignore
    }
  }
  return Array.from(libs);
}

interface SteamPlaytimeInfo {
  playtimeMinutes: number;
  lastPlayed: number;
}

function readSteamPlaytimeMap(steamPath: string): Map<string, SteamPlaytimeInfo> {
  const map = new Map<string, SteamPlaytimeInfo>();
  const userdataDir = path.join(steamPath, 'userdata');
  if (!fs.existsSync(userdataDir)) return map;

  try {
    const userDirs = fs.readdirSync(userdataDir, { withFileTypes: true }).filter((d) => d.isDirectory());
    for (const u of userDirs) {
      const localConfig = path.join(userdataDir, u.name, 'config', 'localconfig.vdf');
      if (!fs.existsSync(localConfig)) continue;
      const raw = fs.readFileSync(localConfig, 'utf8');
      // Fast targeted scan for "apps" blocks with Playtime and LastPlayed
      const blockRegex = /"(\d{3,10})"\s*\{([^{}]*)\}/g;
      let match: RegExpExecArray | null;
      while ((match = blockRegex.exec(raw)) !== null) {
        const appId = match[1];
        const body = match[2];
        const ptMatch = body.match(/"Playtime"\s+"(\d+)"/i);
        const lpMatch = body.match(/"LastPlayed"\s+"(\d+)"/i);
        if (!ptMatch && !lpMatch) continue;
        const pt = ptMatch ? parseInt(ptMatch[1], 10) : 0;
        const lp = lpMatch ? parseInt(lpMatch[1], 10) : 0;
        const prev = map.get(appId);
        map.set(appId, {
          playtimeMinutes: Math.max(prev?.playtimeMinutes ?? 0, pt),
          lastPlayed: Math.max(prev?.lastPlayed ?? 0, lp),
        });
      }
    }
  } catch {
    // ignore parse failures
  }
  return map;
}

function walkFilesShallow(dir: string, maxDepth: number, depth = 0): string[] {
  if (!fs.existsSync(dir) || depth > maxDepth) return [];
  const results: string[] = [];
  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isFile()) {
        results.push(full);
      } else if (entry.isDirectory() && depth < maxDepth) {
        results.push(...walkFilesShallow(full, maxDepth, depth + 1));
      }
    }
  } catch {
    // ignore
  }
  return results;
}

function findSteamArtwork(steamPath: string, appId: string) {
  const cacheRoot = path.join(steamPath, 'appcache', 'librarycache');
  const appDir = path.join(cacheRoot, appId);

  let heroLocal: string | undefined;
  let logoLocal: string | undefined;
  let capsuleLocal: string | undefined;
  let headerLocal: string | undefined;
  let iconLocal: string | undefined;

  if (fs.existsSync(appDir)) {
    const files = walkFilesShallow(appDir, 2);
    for (const f of files) {
      const base = path.basename(f).toLowerCase();
      if (!heroLocal && (base === 'library_hero.jpg' || base === 'library_hero.png')) {
        heroLocal = f;
      } else if (!logoLocal && (base === 'logo.png' || base === 'logo.webp')) {
        logoLocal = f;
      } else if (
        !capsuleLocal &&
        (base === 'library_600x900.jpg' ||
          base === 'library_600x900_2x.jpg' ||
          base === 'library_capsule.jpg' ||
          base === 'library_capsule_2x.jpg')
      ) {
        capsuleLocal = f;
      } else if (!headerLocal && (base === 'library_header.jpg' || base === 'header.jpg')) {
        headerLocal = f;
      } else if (
        !iconLocal &&
        path.dirname(f) === appDir &&
        /^[a-f0-9]{20,}\.(jpg|png|ico)$/i.test(base)
      ) {
        iconLocal = f;
      }
    }
  }

  // Legacy flat cache format fallback — only check missing slots
  if (!heroLocal || !logoLocal || !capsuleLocal || !headerLocal || !iconLocal) {
    const flatCandidates = [
      { key: 'hero', missing: !heroLocal, names: [`${appId}_library_hero.jpg`, `${appId}_library_hero.png`] },
      { key: 'logo', missing: !logoLocal, names: [`${appId}_logo.png`] },
      { key: 'capsule', missing: !capsuleLocal, names: [`${appId}_library_600x900.jpg`] },
      { key: 'header', missing: !headerLocal, names: [`${appId}_header.jpg`] },
      { key: 'icon', missing: !iconLocal, names: [`${appId}_icon.jpg`] },
    ] as const;

    for (const group of flatCandidates) {
      if (!group.missing) continue;
      for (const n of group.names) {
        const full = path.join(cacheRoot, n);
        if (fs.existsSync(full)) {
          if (group.key === 'hero' && !heroLocal) heroLocal = full;
          if (group.key === 'logo' && !logoLocal) logoLocal = full;
          if (group.key === 'capsule' && !capsuleLocal) capsuleLocal = full;
          if (group.key === 'header' && !headerLocal) headerLocal = full;
          if (group.key === 'icon' && !iconLocal) iconLocal = full;
          break;
        }
      }
    }
  }

  const cdnBase = `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}`;
  const cdnHero = `${cdnBase}/library_hero.jpg`;
  const cdnHeader = `${cdnBase}/header.jpg`;
  const cdnCapsule = `${cdnBase}/library_600x900_2x.jpg`;
  const cdnLogo = `${cdnBase}/logo.png`;

  return {
    heroUrl: heroLocal ? toMediaUrl(heroLocal) : cdnHero,
    heroFallbackUrl: headerLocal ? toMediaUrl(headerLocal) : cdnHeader,
    logoUrl: logoLocal ? toMediaUrl(logoLocal) : cdnLogo,
    capsuleUrl: capsuleLocal ? toMediaUrl(capsuleLocal) : cdnCapsule,
    headerUrl: headerLocal ? toMediaUrl(headerLocal) : cdnHeader,
    iconUrl: iconLocal
      ? toMediaUrl(iconLocal)
      : headerLocal
        ? toMediaUrl(headerLocal)
        : cdnHeader,
  };
}

function scanSteamGames(settings: LauncherSettings): GameEntry[] {
  const steamPath = detectSteamPath();
  if (!steamPath) return [];

  const playtimeMap = readSteamPlaytimeMap(steamPath);
  const libraries = getSteamLibraryFolders(steamPath);
  const games: GameEntry[] = [];
  const seen = new Set<string>();

  for (const lib of libraries) {
    const steamapps = path.join(lib, 'steamapps');
    if (!fs.existsSync(steamapps)) continue;

    let files: string[] = [];
    try {
      files = fs
        .readdirSync(steamapps)
        .filter((f) => f.startsWith('appmanifest_') && f.endsWith('.acf'));
    } catch {
      continue;
    }

    for (const file of files) {
      try {
        const raw = fs.readFileSync(path.join(steamapps, file), 'utf8');
        const appId = raw.match(/"appid"\s+"(\d+)"/i)?.[1];
        const name = raw.match(/"name"\s+"([^"]+)"/i)?.[1];
        const installdir = raw.match(/"installdir"\s+"([^"]+)"/i)?.[1] ?? '';
        const sizeStr = raw.match(/"SizeOnDisk"\s+"(\d+)"/i)?.[1] ?? '0';
        const lastUpdatedStr = raw.match(/"LastUpdated"\s+"(\d+)"/i)?.[1] ?? '0';
        const lastPlayedAcf = raw.match(/"LastPlayed"\s+"(\d+)"/i)?.[1] ?? '0';

        if (!appId || !name || seen.has(appId)) continue;
        if (
          settings.hideSteamTools &&
          (STEAM_TOOL_APPIDS.has(appId) ||
            /steamworks|proton|steam linux runtime|redistributable/i.test(name))
        ) {
          continue;
        }
        seen.add(appId);

        const art = findSteamArtwork(steamPath, appId);
        const pt = playtimeMap.get(appId);
        const installPath = path.join(steamapps, 'common', installdir);

        games.push({
          id: `steam:${appId}`,
          platform: 'steam',
          appId,
          name,
          installDir: installPath,
          launchUri: `steam://rungameid/${appId}`,
          sizeBytes: parseInt(sizeStr, 10) || 0,
          playtimeMinutes: pt?.playtimeMinutes ?? 0,
          lastPlayed: Math.max(pt?.lastPlayed ?? 0, parseInt(lastPlayedAcf, 10) || 0),
          lastUpdated: parseInt(lastUpdatedStr, 10) || 0,
          heroUrl: art.heroUrl,
          heroFallbackUrl: art.heroFallbackUrl,
          logoUrl: art.logoUrl,
          iconUrl: art.iconUrl,
          capsuleUrl: art.capsuleUrl,
          headerUrl: art.headerUrl,
          storeUrl: `https://store.steampowered.com/app/${appId}/`,
          communityUrl: `https://steamcommunity.com/app/${appId}/`,
          pinned: false,
          pinIndex: 9999,
        });
      } catch {
        // skip unreadable manifest
      }
    }
  }

  return games;
}

const exeIconCache = new Map<string, string | undefined>();

async function extractExeIconDataUrl(exePath: string): Promise<string | undefined> {
  if (!exePath) return undefined;
  const key = exePath.toLowerCase();
  if (exeIconCache.has(key)) return exeIconCache.get(key);
  try {
    if (!fs.existsSync(exePath)) {
      exeIconCache.set(key, undefined);
      return undefined;
    }
    const icon = await app.getFileIcon(exePath, { size: 'large' });
    const dataUrl = !icon.isEmpty() ? icon.toDataURL() : undefined;
    exeIconCache.set(key, dataUrl);
    return dataUrl;
  } catch {
    exeIconCache.set(key, undefined);
    return undefined;
  }
}

export function findPrimaryExecutable(dir: string): string | undefined {
  if (!fs.existsSync(dir)) return undefined;
  const skip = /unins|crash|redist|setup|prereq|report|helper|launcher|overlay|anticheat|easyanticheat|battleye|bootstrapper/i;
  const files = walkFilesShallow(dir, 4).filter(
    (f) => f.toLowerCase().endsWith('.exe') && !skip.test(path.basename(f))
  );
  if (files.length === 0) return undefined;
  // Prefer largest exe (often main game binary) or Shipping binary
  files.sort((a, b) => {
    const aShip = /shipping/i.test(a) ? 1 : 0;
    const bShip = /shipping/i.test(b) ? 1 : 0;
    if (aShip !== bShip) return bShip - aShip;
    try {
      return fs.statSync(b).size - fs.statSync(a).size;
    } catch {
      return 0;
    }
  });
  return files[0];
}

const folderSizeCache = new Map<string, number>();
const folderSizeInFlight = new Map<string, Promise<number>>();

/**
 * Non-blocking async directory size calculator so huge game folders (60GB+)
 * NEVER freeze the Electron main thread on startup.
 */
export async function getDirectorySizeAsync(dirPath: string): Promise<number> {
  if (!dirPath) return 0;
  const cached = folderSizeCache.get(dirPath);
  if (cached !== undefined) return cached;
  const existing = folderSizeInFlight.get(dirPath);
  if (existing) return existing;

  const task = (async () => {
    let total = 0;
    const stack: string[] = [dirPath];
    let visitedDirs = 0;
    while (stack.length > 0) {
      const current = stack.pop()!;
      visitedDirs++;
      // Yield occasionally so IPC & media streaming stay 100% responsive
      if (visitedDirs % 25 === 0) {
        await new Promise((r) => setImmediate(r));
      }
      let entries: fs.Dirent[];
      try {
        entries = await fs.promises.readdir(current, { withFileTypes: true });
      } catch {
        continue;
      }
      const filePaths: string[] = [];
      for (const entry of entries) {
        const full = path.join(current, entry.name);
        if (entry.isFile()) {
          filePaths.push(full);
        } else if (entry.isDirectory()) {
          stack.push(full);
        }
      }
      if (filePaths.length > 0) {
        const stats = await Promise.all(
          filePaths.map((fp) => fs.promises.stat(fp).catch(() => null))
        );
        for (const st of stats) {
          if (st) total += st.size;
        }
      }
    }
    folderSizeCache.set(dirPath, total);
    return total;
  })().finally(() => {
    folderSizeInFlight.delete(dirPath);
  });

  folderSizeInFlight.set(dirPath, task);
  return task;
}

function getDirectorySizeFast(dirPath: string): number {
  if (!dirPath) return 0;
  const cached = folderSizeCache.get(dirPath);
  if (cached !== undefined) return cached;
  // Kick off non-blocking background calculation without stalling startup!
  void getDirectorySizeAsync(dirPath);
  return 0;
}

export async function resolveMissingGameSizes(games: GameEntry[]): Promise<void> {
  const missing = games.filter((g) => !g.isHype && (!g.sizeBytes || g.sizeBytes === 0) && g.installDir);
  await Promise.all(
    missing.map(async (g) => {
      const sz = await getDirectorySizeAsync(g.installDir);
      if (sz > 0) g.sizeBytes = sz;
    })
  );
}

function findLocalSplash(dir: string): string | undefined {
  if (!fs.existsSync(dir)) return undefined;
  const candidates = [
    path.join(dir, 'Splash.bmp'),
    path.join(dir, 'Splash.png'),
    path.join(dir, 'Splash.jpg'),
    path.join(dir, 'FortniteGame', 'Content', 'Splash', 'Splash.bmp'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return toMediaUrl(c);
  }
  return undefined;
}

/**
 * Reads real LastPlayedGame timestamps from Epic Games Launcher's GameUserSettings.ini
 * Format: LastPlayedGame=<ns>:<itemId>:<appName>,2026-11-08T17:46:50.344Z
 */
function readEpicLastPlayedMap(): Map<string, number> {
  const map = new Map<string, number>();
  const localAppData = process.env.LOCALAPPDATA;
  if (!localAppData) return map;

  const candidates = [
    path.join(localAppData, 'EpicGamesLauncher', 'Saved', 'Config', 'WindowsEditor', 'GameUserSettings.ini'),
    path.join(localAppData, 'EpicGamesLauncher', 'Saved', 'Config', 'Windows', 'GameUserSettings.ini'),
  ];

  for (const iniPath of candidates) {
    if (!fs.existsSync(iniPath)) continue;
    try {
      const raw = fs.readFileSync(iniPath, 'utf8');
      const regex = /^LastPlayedGame=([^,\r\n]+),([^\r\n]+)$/gm;
      let m: RegExpExecArray | null;
      while ((m = regex.exec(raw)) !== null) {
        const keyPart = m[1].trim();
        const isoStr = m[2].trim();
        const ts = Math.floor(Date.parse(isoStr) / 1000);
        if (!Number.isFinite(ts) || ts <= 0) continue;

        const segments = keyPart.split(':');
        const appName = segments[segments.length - 1]?.trim();
        if (appName) {
          const low = appName.toLowerCase();
          map.set(low, Math.max(map.get(low) ?? 0, ts));
          const norm = low.replace(/[^a-z0-9]/g, '');
          map.set(norm, Math.max(map.get(norm) ?? 0, ts));
        }
      }
    } catch {
      // ignore INI parse errors
    }
  }
  return map;
}

async function scanEpicGames(settings: LauncherSettings): Promise<GameEntry[]> {
  const games: GameEntry[] = [];
  const seenDirs = new Set<string>();
  const seenKeys = new Set<string>();
  const epicLastPlayed = readEpicLastPlayedMap();

  // 1) Official Epic Manifests
  const manifestsDir = 'C:\\ProgramData\\Epic\\EpicGamesLauncher\\Data\\Manifests';
  if (fs.existsSync(manifestsDir)) {
    try {
      const items = fs.readdirSync(manifestsDir).filter((f) => f.endsWith('.item'));
      for (const item of items) {
        try {
          const j = JSON.parse(fs.readFileSync(path.join(manifestsDir, item), 'utf8'));
          const displayName = String(j.DisplayName ?? '').trim();
          const appName = String(j.AppName ?? '').trim();
          const ns = String(j.CatalogNamespace ?? '').trim();
          const itemId = String(j.CatalogItemId ?? '').trim();
          const installDir = String(j.InstallLocation ?? '').trim();
          const launchExe = String(j.LaunchExecutable ?? '').trim();

          // Skip pure Unreal Engine plugins/assets with no launch executable
          if (!displayName || !appName) continue;
          if (ns.toLowerCase() === 'ue' && !launchExe) continue;
          if (j.bIsIncompleteInstall === true && !fs.existsSync(installDir)) continue;

          const normKey = displayName.toLowerCase().replace(/[^a-z0-9]/g, '');
          if (seenKeys.has(normKey)) continue;
          seenKeys.add(normKey);
          if (installDir) seenDirs.add(path.normalize(installDir).toLowerCase());

          const known = KNOWN_EPIC_ARTWORK[normKey];
          const fortniteLogo = path.join(__dirname, '..', 'assets', 'fortnite-logo.svg');
          const exePath = launchExe && installDir ? path.join(installDir, launchExe) : findPrimaryExecutable(installDir);
          const exeIcon = exePath ? await extractExeIconDataUrl(exePath) : undefined;
          const splash = findLocalSplash(installDir);

          const launchTarget =
            ns && itemId
              ? `${encodeURIComponent(ns)}%3A${encodeURIComponent(itemId)}%3A${encodeURIComponent(appName)}`
              : encodeURIComponent(appName);

          const rawSize = Number(j.InstallSize ?? 0) || 0;
          const computedSize = rawSize > 0 ? rawSize : getDirectorySizeFast(installDir);
          const versionStr = typeof j.AppVersionString === 'string' ? j.AppVersionString.trim() : undefined;
          let manifestMtime = 0;
          try {
            manifestMtime = Math.floor(fs.statSync(path.join(manifestsDir, item)).mtimeMs / 1000);
          } catch {
            // ignore
          }
          const lastPlayedTs =
            epicLastPlayed.get(appName.toLowerCase()) ??
            epicLastPlayed.get(normKey) ??
            0;

          games.push({
            id: `epic:${appName}`,
            platform: 'epic',
            appId: appName,
            name: displayName,
            installDir,
            executablePath: exePath,
            launchUri: `com.epicgames.launcher://apps/${launchTarget}?action=launch&silent=true`,
            sizeBytes: computedSize,
            lastPlayed: lastPlayedTs || undefined,
            lastUpdated: manifestMtime || undefined,
            version: versionStr || undefined,
            heroUrl: known?.hero ?? splash ?? '',
            heroFallbackUrl: splash ?? '',
            logoUrl:
              normKey === 'fortnite' && fs.existsSync(fortniteLogo)
                ? toMediaUrl(fortniteLogo)
                : undefined,
            iconUrl: exeIcon ?? known?.icon ?? splash ?? '',
            capsuleUrl: known?.capsule ?? known?.hero ?? splash ?? '',
            storeUrl: known?.storeUrl ?? 'https://store.epicgames.com/de/',
            communityUrl: known?.storeUrl ?? 'https://store.epicgames.com/de/',
            accentColor: known?.accent,
            pinned: false,
            pinIndex: 9999,
          });
        } catch {
          // skip malformed item
        }
      }
    } catch {
      // ignore
    }
  }

  // 2) Scan Epic Games directories + LauncherInstalled.dat + Registry for Epic games
  const epicRoots = new Set<string>([
    'C:\\Program Files\\Epic Games',
    'D:\\Epic Games',
    'E:\\Epic Games',
    ...(settings.extraEpicDirs ?? []),
  ]);

  try {
    const installedDat = 'C:\\ProgramData\\Epic\\UnrealEngineLauncher\\LauncherInstalled.dat';
    if (fs.existsSync(installedDat)) {
      const dat = JSON.parse(fs.readFileSync(installedDat, 'utf8'));
      const list = Array.isArray(dat?.InstallationList) ? dat.InstallationList : [];
      for (const item of list) {
        if (item?.InstallLocation && fs.existsSync(item.InstallLocation)) {
          epicRoots.add(path.dirname(item.InstallLocation));
        }
      }
    }
  } catch {
    // ignore
  }

  for (const root of epicRoots) {
    if (!fs.existsSync(root)) continue;
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory());
    } catch {
      continue;
    }

    for (const d of entries) {
      if (/^(launcher|directxredist|ue_\d|unrealengine)/i.test(d.name)) continue;
      const fullDir = path.join(root, d.name);
      if (seenDirs.has(path.normalize(fullDir).toLowerCase())) continue;

      const hasEgStore = fs.existsSync(path.join(fullDir, '.egstore'));
      if (!hasEgStore) continue;

      const normKey = d.name.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (seenKeys.has(normKey)) continue;
      seenKeys.add(normKey);
      seenDirs.add(path.normalize(fullDir).toLowerCase());

      const known = KNOWN_EPIC_ARTWORK[normKey];
      const fortniteLogo = path.join(__dirname, '..', 'assets', 'fortnite-logo.svg');
      const exePath = findPrimaryExecutable(fullDir);
      const exeIcon = exePath ? await extractExeIconDataUrl(exePath) : undefined;
      const splash = findLocalSplash(fullDir);

      // Fortnite's canonical Epic launch URI
      const launchUri =
        normKey === 'fortnite'
          ? 'com.epicgames.launcher://apps/fn%3A4fe75bbc5a674f4f9b356b5c90567da5%3AFortnite?action=launch&silent=true'
          : `com.epicgames.launcher://apps/${encodeURIComponent(d.name)}?action=launch&silent=true`;

      const lastPlayedTs =
        epicLastPlayed.get(d.name.toLowerCase()) ??
        epicLastPlayed.get(normKey) ??
        0;

      games.push({
        id: `epic:${d.name}`,
        platform: 'epic',
        appId: d.name,
        name: d.name,
        installDir: fullDir,
        executablePath: exePath,
        launchUri,
        sizeBytes: getDirectorySizeFast(fullDir),
        lastPlayed: lastPlayedTs || undefined,
        heroUrl: known?.hero ?? splash ?? '',
        heroFallbackUrl: splash ?? '',
        logoUrl:
          normKey === 'fortnite' && fs.existsSync(fortniteLogo)
            ? toMediaUrl(fortniteLogo)
            : undefined,
        iconUrl: exeIcon ?? known?.icon ?? splash ?? '',
        capsuleUrl: known?.capsule ?? known?.hero ?? splash ?? '',
        storeUrl: known?.storeUrl ?? 'https://store.epicgames.com/de/',
        communityUrl: known?.storeUrl ?? 'https://store.epicgames.com/de/',
        accentColor: known?.accent,
        pinned: false,
        pinIndex: 9999,
      });
    }
  }

  return games;
}

const HYPE_GAMES_CATALOG: Array<Omit<GameEntry, 'pinned' | 'pinIndex'>> = [];

export async function scanAllGames(store: StoreSchema): Promise<GameEntry[]> {
  const [steamGames, epicGames] = await Promise.all([
    Promise.resolve(scanSteamGames(store.settings)),
    scanEpicGames(store.settings),
  ]);

  const installedSteamIds = new Set(steamGames.map((g) => g.appId).filter(Boolean));
  const installedNames = new Set(
    [...steamGames, ...epicGames].map((g) => g.name.toLowerCase().replace(/[^a-z0-9]/g, ''))
  );

  const hypeGames: GameEntry[] = HYPE_GAMES_CATALOG.filter((hg) => {
    // If already installed via Steam or Epic, don't duplicate it as unreleased hype!
    if (hg.appId && installedSteamIds.has(hg.appId)) return false;
    const norm = hg.name.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (installedNames.has(norm)) return false;
    return true;
  }).map((hg, i) => ({
    ...hg,
    pinned: true,
    pinIndex: 1000 + i,
  }));

  const customGames: GameEntry[] = await Promise.all(
    store.customGames.map(async (cg) => {
      const fallbackIcon = !cg.iconUrl ? await extractExeIconDataUrl(cg.executablePath) : undefined;
      const dir = cg.installDir || path.dirname(cg.executablePath);
      return {
        id: cg.id,
        platform: 'custom' as const,
        name: cg.name,
        installDir: dir,
        executablePath: cg.executablePath,
        launchUri: cg.executablePath,
        launchArgs: cg.launchArgs,
        sizeBytes: getDirectorySizeFast(dir),
        heroUrl: cg.heroUrl ?? '',
        videoUrl: cg.videoUrl,
        logoUrl: cg.logoUrl,
        iconUrl: cg.iconUrl ?? fallbackIcon ?? '',
        capsuleUrl: cg.capsuleUrl ?? cg.heroUrl ?? '',
        storeUrl: cg.storeUrl,
        communityUrl: cg.communityUrl,
        isInstalled: true,
        pinned: false,
        pinIndex: 9999,
        isCustom: true,
      };
    })
  );

  const installedAll = [...steamGames, ...epicGames, ...customGames].map((g) => ({
    ...g,
    isInstalled: true,
  }));

  const playtimeStats = store.playtimeStats ?? {};

  const all = [...installedAll, ...hypeGames].map((game) => {
    const tracked = playtimeStats[game.id];
    const mergedPlaytime =
      game.platform === 'steam'
        ? Math.max(game.playtimeMinutes ?? 0, tracked?.trackedMinutes ?? 0)
        : (game.playtimeMinutes ?? 0) + (tracked?.trackedMinutes ?? 0);
    const mergedLastPlayed = Math.max(game.lastPlayed ?? 0, tracked?.lastPlayed ?? 0);

    const withStats: GameEntry = {
      ...game,
      playtimeMinutes: mergedPlaytime || game.playtimeMinutes,
      lastPlayed: mergedLastPlayed || game.lastPlayed,
    };

    const ov = store.overrides[game.id];
    if (!ov) return withStats;
    const nextAppId = ov.steamAppId ?? withStats.appId;
    return {
      ...withStats,
      name: ov.customTitle ?? withStats.name,
      appId: nextAppId,
      heroUrl: ov.heroUrl ?? withStats.heroUrl,
      videoUrl: ov.videoUrl ?? withStats.videoUrl,
      logoUrl: ov.logoUrl ?? withStats.logoUrl,
      iconUrl: ov.iconUrl ?? withStats.iconUrl,
      capsuleUrl: ov.capsuleUrl ?? withStats.capsuleUrl,
      launchArgs: ov.launchArgs ?? withStats.launchArgs,
      storeUrl: ov.storeUrl ?? (nextAppId ? `https://store.steampowered.com/app/${nextAppId}/` : withStats.storeUrl),
      communityUrl: ov.communityUrl ?? (nextAppId ? `https://steamcommunity.com/app/${nextAppId}/` : withStats.communityUrl),
      releaseDateIso: ov.releaseDateIso ?? withStats.releaseDateIso,
    };
  });

  // Sort installed games by playtime/size/recency, keep hype games in order
  const nonHype = all.filter((g) => !g.isHype);
  nonHype.sort((a, b) => {
    const scoreA = (a.playtimeMinutes ?? 0) * 100 + (a.sizeBytes ?? 0) / 1e8 + (a.lastPlayed ?? 0) / 1e7;
    const scoreB = (b.playtimeMinutes ?? 0) * 100 + (b.sizeBytes ?? 0) / 1e8 + (b.lastPlayed ?? 0) / 1e7;
    return scoreB - scoreA;
  });

  // Apply pinnedIds to installed games
  if (store.pinnedIds === null) {
    nonHype.forEach((g, idx) => {
      if (idx < 10) {
        g.pinned = true;
        g.pinIndex = idx;
      }
    });
  } else {
    const pinMap = new Map(store.pinnedIds.map((id, idx) => [id, idx]));
    nonHype.forEach((g) => {
      const idx = pinMap.get(g.id);
      if (idx !== undefined) {
        g.pinned = true;
        g.pinIndex = idx;
      }
    });
  }

  return [...nonHype, ...all.filter((g) => g.isHype)];
}
