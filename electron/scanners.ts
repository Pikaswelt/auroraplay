import fs from 'node:fs';
import os from 'node:os';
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

function resolveAssetFile(filename: string): string {
  if (app.isPackaged && process.resourcesPath) {
    const unpacked = path.join(process.resourcesPath, 'app.asar.unpacked', 'assets', filename);
    if (fs.existsSync(unpacked)) return unpacked;
  }
  return path.join(__dirname, '..', 'assets', filename);
}

let cachedSteamPath: string | null | undefined = undefined;

export function detectSteamPath(): string | null {
  if (cachedSteamPath !== undefined) return cachedSteamPath;

  if (process.platform === 'linux') {
    const home = os.homedir();
    const linuxCandidates = [
      path.join(home, '.local', 'share', 'Steam'),
      path.join(home, '.steam', 'steam'),
      path.join(home, '.steam', 'root'),
      path.join(home, '.var', 'app', 'com.valvesoftware.Steam', '.local', 'share', 'Steam'),
      path.join(home, '.var', 'app', 'com.valvesoftware.Steam', '.steam', 'steam'),
      path.join(home, 'snap', 'steam', 'common', '.local', 'share', 'Steam'),
    ];
    // Prefer a candidate that actually contains steamapps
    for (const c of linuxCandidates) {
      if (fs.existsSync(path.join(c, 'steamapps'))) {
        cachedSteamPath = c;
        return c;
      }
    }
    for (const c of linuxCandidates) {
      if (fs.existsSync(c)) {
        cachedSteamPath = c;
        return c;
      }
    }
    cachedSteamPath = null;
    return null;
  }

  const fallbacks = [
    'C:\\Program Files (x86)\\Steam',
    'C:\\Program Files\\Steam',
    'D:\\Steam',
  ];
  if (process.platform === 'win32') {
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
        const rawPath = process.platform === 'win32' ? m[1].replace(/\\\\/g, '\\') : m[1].replace(/\\\\/g, '/');
        const p = path.normalize(rawPath);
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
  if (!exePath || process.platform !== 'win32') return undefined;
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

const LINUX_NON_GAME_EXTENSIONS = new Set([
  '.so', '.dll', '.dylib', '.a', '.o', '.pak', '.vpk', '.pck', '.wad', '.bsa', '.ba2',
  '.txt', '.md', '.rst', '.json', '.xml', '.yml', '.yaml', '.cfg', '.ini', '.conf', '.log',
  '.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.svg', '.ico', '.tga', '.dds',
  '.ogg', '.wav', '.mp3', '.flac', '.mp4', '.webm', '.mkv', '.bik', '.bk2',
  '.html', '.css', '.js', '.mjs', '.cjs', '.ts', '.py', '.lua', '.rb', '.pl',
  '.zip', '.tar', '.gz', '.bz2', '.xz', '.zst', '.7z', '.rar', '.dat', '.db', '.sqlite',
  '.desktop', '.acf', '.vdf', '.manifest', '.pdb', '.sym', '.debug', '.ttf', '.otf', '.woff', '.woff2',
]);

function isLinuxExecutableCandidate(filePath: string): boolean {
  const base = path.basename(filePath).toLowerCase();
  if (base.endsWith('.exe')) return true;
  if (/\.so(\.\d+)*$/.test(base)) return false;
  const ext = path.extname(base);
  if (ext && LINUX_NON_GAME_EXTENSIONS.has(ext)) return false;
  try {
    const st = fs.statSync(filePath);
    if (!st.isFile() || st.size < 4096) return false;
    return (st.mode & 0o111) !== 0;
  } catch {
    return false;
  }
}

export function findGameExecutables(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const skip = /unins|crash|redist|setup|prereq|report|helper|launcher|overlay|anticheat|easyanticheat|battleye|bootstrapper|update|7z|vc_redist|monitor/i;
  const isLinux = process.platform === 'linux';
  const files = walkFilesShallow(dir, 6).filter((f) => {
    const base = path.basename(f);
    if (skip.test(base)) return false;
    if (isLinux) return isLinuxExecutableCandidate(f);
    return f.toLowerCase().endsWith('.exe');
  });
  // Prefer Shipping / x86_64 binaries and largest executables first
  files.sort((a, b) => {
    const aShip = /shipping|\.x86_64$/i.test(a) ? 1 : 0;
    const bShip = /shipping|\.x86_64$/i.test(b) ? 1 : 0;
    if (aShip !== bShip) return bShip - aShip;
    try {
      return fs.statSync(b).size - fs.statSync(a).size;
    } catch {
      return 0;
    }
  });
  return files;
}

export function findPrimaryExecutable(dir: string): string | undefined {
  return findGameExecutables(dir)[0];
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

  // 1) Official Epic Manifests (Windows)
  const manifestsDir = 'C:\\ProgramData\\Epic\\EpicGamesLauncher\\Data\\Manifests';
  if (process.platform === 'win32' && fs.existsSync(manifestsDir)) {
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
          const fortniteLogo = resolveAssetFile('fortnite-logo.svg');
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

  // 1b) Linux: standalone Legendary CLI installed.json (Heroic-managed Epic/GOG/Amazon/Sideload are scanned in scanHeroicGames)
  if (process.platform === 'linux') {
    const home = os.homedir();
    const xdgConfig = process.env.XDG_CONFIG_HOME || path.join(home, '.config');
    const standaloneLegendary = path.join(xdgConfig, 'legendary', 'installed.json');

    if (fs.existsSync(standaloneLegendary)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(standaloneLegendary, 'utf8')) as Record<
          string,
          {
            app_name?: string;
            title?: string;
            install_path?: string;
            executable?: string;
            install_size?: number;
            version?: string;
            is_dlc?: boolean;
          }
        >;
        for (const [key, entry] of Object.entries(parsed)) {
          if (!entry || entry.is_dlc) continue;
          const appName = String(entry.app_name || key || '').trim();
          const displayName = String(entry.title || appName).trim();
          const installDir = String(entry.install_path || '').trim();
          if (!appName || !displayName || !installDir || !fs.existsSync(installDir)) continue;

          const normKey = displayName.toLowerCase().replace(/[^a-z0-9]/g, '');
          if (seenKeys.has(normKey)) continue;
          seenKeys.add(normKey);
          seenDirs.add(path.normalize(installDir).toLowerCase());

          const known = KNOWN_EPIC_ARTWORK[normKey];
          const fortniteLogo = resolveAssetFile('fortnite-logo.svg');
          const launchExe = entry.executable ? path.join(installDir, entry.executable) : undefined;
          const exePath = launchExe && fs.existsSync(launchExe) ? launchExe : findPrimaryExecutable(installDir);
          const splash = findLocalSplash(installDir);
          const rawSize = Number(entry.install_size ?? 0) || 0;
          const computedSize = rawSize > 0 ? rawSize : getDirectorySizeFast(installDir);

          games.push({
            id: `epic:${appName}`,
            platform: 'epic',
            appId: appName,
            name: displayName,
            installDir,
            executablePath: exePath,
            launchUri: `legendary://launch/${encodeURIComponent(appName)}`,
            sizeBytes: computedSize,
            version: typeof entry.version === 'string' ? entry.version.trim() : undefined,
            heroUrl: known?.hero ?? splash ?? '',
            heroFallbackUrl: splash ?? '',
            logoUrl:
              normKey === 'fortnite' && fs.existsSync(fortniteLogo)
                ? toMediaUrl(fortniteLogo)
                : undefined,
            iconUrl: known?.icon ?? splash ?? '',
            capsuleUrl: known?.capsule ?? known?.hero ?? splash ?? '',
            storeUrl: known?.storeUrl ?? 'https://store.epicgames.com/de/',
            communityUrl: known?.storeUrl ?? 'https://store.epicgames.com/de/',
            accentColor: known?.accent,
            pinned: false,
            pinIndex: 9999,
          });
        }
      } catch {
        // skip unreadable legendary installed.json
      }
    }
  }

  // 2) Scan Epic Games directories + LauncherInstalled.dat + Registry for Epic games
  const epicRoots = new Set<string>([
    ...(process.platform === 'win32'
      ? ['C:\\Program Files\\Epic Games', 'D:\\Epic Games', 'E:\\Epic Games']
      : []),
    ...(settings.extraEpicDirs ?? []),
  ]);

  if (process.platform === 'win32') {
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
      const fortniteLogo = resolveAssetFile('fortnite-logo.svg');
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

const HYPE_GAMES_CATALOG: Array<Omit<GameEntry, 'pinned' | 'pinIndex'>> = [
  {
    id: 'hype:silver-palace',
    platform: 'hype',
    name: 'Silver Palace',
    installDir: '',
    launchUri: 'https://silverpalace.elementagames.com/en-us/',
    heroUrl: 'https://s.elementagames.com/uploads/file/20260624/3ae4043903b25b0ac443b70209ce4c06.jpg',
    heroFallbackUrl:
      'https://fcupload.happyelements.com/uploads/file/20260624/3e020d146e891ce60686b1952de0ff58.jpg',
    iconUrl: 'https://s.elementagames.com/uploads/file/20260624/3ae4043903b25b0ac443b70209ce4c06.jpg',
    capsuleUrl:
      'https://s.elementagames.com/uploads/file/20260624/3ae4043903b25b0ac443b70209ce4c06.jpg',
    headerUrl:
      'https://s.elementagames.com/uploads/file/20260624/3ae4043903b25b0ac443b70209ce4c06.jpg',
    storeUrl: 'https://silverpalace.elementagames.com/en-us/',
    communityUrl: 'https://silverpalace.elementagames.com/en-us/',
    isHype: true,
    isInstalled: false,
    releaseDateIso: '2026-12-14T04:00:00+01:00',
    releaseLabel: '14. Dez. 2026',
    hypeDeveloper: 'Silver Studio • Elementa',
    hypeTagline:
      'Viktorianisches Open-World-Detektiv-Action-RPG in der Metropole Silvernia — Globaler Launch am 14. Dezember 2026.',
    accentColor: '#C084FC',
  },
  {
    id: 'hype:ananta',
    platform: 'hype',
    appId: '4814120',
    name: 'ANANTA',
    installDir: '',
    launchUri: 'steam://install/4814120',
    heroUrl:
      'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/4814120/library_hero.jpg',
    heroFallbackUrl:
      'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/4814120/3bd40cfd93dfe6e7a21d9f825fa3b82ee1c57105/header.jpg',
    logoUrl:
      'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/4814120/logo.png',
    iconUrl:
      'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/4814120/3bd40cfd93dfe6e7a21d9f825fa3b82ee1c57105/header.jpg',
    capsuleUrl:
      'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/4814120/library_600x900_2x.jpg',
    headerUrl:
      'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/4814120/3bd40cfd93dfe6e7a21d9f825fa3b82ee1c57105/header.jpg',
    storeUrl: 'https://store.steampowered.com/app/4814120/',
    communityUrl: 'https://steamcommunity.com/app/4814120/',
    isHype: true,
    isInstalled: false,
    releaseDateIso: '2027-01-14T16:00:00+01:00',
    releaseLabel: '14. Jan. 2027',
    hypeDeveloper: 'Naked Rain • NetEase Games',
    hypeTagline:
      'Urbanes Open-World-Anime-RPG in Nova City — sobald auf Steam veröffentlicht, direkt hier herunterladen und spielen.',
    accentColor: '#38BDF8',
  },
];

async function detectSilverPalaceInstall(): Promise<{
  installDir: string;
  executablePath: string;
  version?: string;
} | null> {
  const candidates: string[] = [];

  // 1) Check Windows Uninstall registry keys (keeps working even after moving to another drive/SSD!)
  if (process.platform === 'win32') {
    const regKeys = [
      'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\SilverPalaceLauncherGlobal',
      'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\SilverPalaceLauncherGlobal',
      'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\SilverPalaceLauncherGlobal',
    ];
    for (const key of regKeys) {
      try {
        const out = execFileSync('reg', ['query', key, '/v', 'InstallLocation'], {
          encoding: 'utf8',
          windowsHide: true,
          timeout: 2500,
        });
        const m = out.match(/InstallLocation\s+REG_SZ\s+(.+)/i);
        if (m?.[1]) {
          candidates.push(path.normalize(m[1].trim()));
        }
      } catch {
        // key not found
      }
      try {
        const out = execFileSync('reg', ['query', key, '/v', 'DisplayIcon'], {
          encoding: 'utf8',
          windowsHide: true,
          timeout: 2500,
        });
        const m = out.match(/DisplayIcon\s+REG_SZ\s+(.+)/i);
        if (m?.[1]) {
          const iconPath = m[1].trim().replace(/,\d+$/, '').replace(/^"|"$/g, '');
          if (iconPath) candidates.push(path.dirname(path.normalize(iconPath)));
        }
      } catch {
        // key not found
      }
    }

    // Fallback scan of Uninstall keys if subkey name differs
    if (candidates.length === 0) {
      try {
        const out = execFileSync(
          'reg',
          ['query', 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall', '/s', '/f', 'SilverPalaceLauncherGlobal', '/d'],
          { encoding: 'utf8', windowsHide: true, timeout: 3000 }
        );
        const m = out.match(/InstallLocation\s+REG_SZ\s+(.+)/i);
        if (m?.[1]) candidates.push(path.normalize(m[1].trim()));
      } catch {
        // ignore
      }
    }
  }

  // 2) Common install directories across drives (Windows)
  if (process.platform === 'win32') {
    for (const drive of ['C:', 'D:', 'E:', 'F:']) {
      candidates.push(
        `${drive}\\Program Files\\SilverPalaceLauncherGlobal`,
        `${drive}\\Program Files (x86)\\SilverPalaceLauncherGlobal`,
        `${drive}\\SilverPalaceLauncherGlobal`,
        `${drive}\\Games\\SilverPalaceLauncherGlobal`,
        `${drive}\\Spiele\\SilverPalaceLauncherGlobal`
      );
    }
  }

  const seen = new Set<string>();
  for (const dir of candidates) {
    if (!dir) continue;
    const norm = path.normalize(dir).toLowerCase();
    if (seen.has(norm)) continue;
    seen.add(norm);
    if (!fs.existsSync(dir)) continue;

    let version: string | undefined;
    let versionedLauncher: string | undefined;
    try {
      const subdirs = fs
        .readdirSync(dir, { withFileTypes: true })
        .filter((d) => d.isDirectory() && /^\d+\.\d+/.test(d.name))
        .map((d) => d.name)
        .sort()
        .reverse();
      if (subdirs[0]) {
        version = subdirs[0];
        const candidateExe = path.join(dir, subdirs[0], 'SilverPalaceLauncherGlobal.exe');
        if (fs.existsSync(candidateExe)) versionedLauncher = candidateExe;
      }
    } catch {
      // ignore
    }

    const rootLauncher = path.join(dir, 'Launcher.exe');
    const executablePath = fs.existsSync(rootLauncher) ? rootLauncher : versionedLauncher;
    if (executablePath) {
      return { installDir: dir, executablePath, version };
    }
  }

  return null;
}

export interface RobloxInstallInfo {
  installDir: string;
  executablePath?: string;
  launchUri: string;
  launchArgs?: string;
  version?: string;
  runtimeLabel: string;
}

function findNewestRobloxVersionExe(versionsDir: string): {
  dir: string;
  exe: string;
  version: string;
  mtimeMs: number;
} | null {
  if (!fs.existsSync(versionsDir)) return null;
  let best: { dir: string; exe: string; version: string; mtimeMs: number } | null = null;
  try {
    const entries = fs.readdirSync(versionsDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const vDir = path.join(versionsDir, entry.name);
      const playerExe = path.join(vDir, 'RobloxPlayerBeta.exe');
      if (!fs.existsSync(playerExe)) continue;
      let mtimeMs = 0;
      try {
        mtimeMs = fs.statSync(playerExe).mtimeMs;
      } catch {
        // ignore
      }
      if (!best || mtimeMs > best.mtimeMs) {
        best = { dir: vDir, exe: playerExe, version: entry.name, mtimeMs };
      }
    }
  } catch {
    // ignore
  }
  return best;
}

export function detectRobloxInstall(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  homeDir: string = os.homedir()
): RobloxInstallInfo | null {
  if (platform === 'win32') {
    const localAppData = env.LOCALAPPDATA || path.join(homeDir, 'AppData', 'Local');

    // 1) Bloxstrap & Fishstrap bootstrappers
    for (const strap of ['Bloxstrap', 'Fishstrap'] as const) {
      const strapDir = path.join(localAppData, strap);
      const strapExe = path.join(strapDir, `${strap}.exe`);
      if (fs.existsSync(strapExe)) {
        const ver = findNewestRobloxVersionExe(path.join(strapDir, 'Versions'));
        return {
          installDir: ver?.dir ?? strapDir,
          executablePath: strapExe,
          launchUri: strapExe,
          version: ver?.version ?? strap,
          runtimeLabel: strap,
        };
      }
    }

    // 2) Official Roblox Desktop Player (LocalAppData & Program Files)
    const versionRoots = [
      path.join(localAppData, 'Roblox', 'Versions'),
      'C:\\Program Files (x86)\\Roblox\\Versions',
      'C:\\Program Files\\Roblox\\Versions',
    ];
    let bestOfficial: ReturnType<typeof findNewestRobloxVersionExe> = null;
    for (const root of versionRoots) {
      const found = findNewestRobloxVersionExe(root);
      if (found && (!bestOfficial || found.mtimeMs > bestOfficial.mtimeMs)) {
        bestOfficial = found;
      }
    }
    if (bestOfficial) {
      return {
        installDir: bestOfficial.dir,
        executablePath: bestOfficial.exe,
        launchUri: bestOfficial.exe,
        launchArgs: '--app',
        version: bestOfficial.version,
        runtimeLabel: 'Roblox Player',
      };
    }

    // 3) Microsoft Store (UWP) Roblox
    const packagesDir = path.join(localAppData, 'Packages');
    if (fs.existsSync(packagesDir)) {
      try {
        const uwpDir = fs
          .readdirSync(packagesDir, { withFileTypes: true })
          .find((d) => d.isDirectory() && /^ROBLOXCORPORATION\.ROBLOX_/i.test(d.name));
        if (uwpDir) {
          return {
            installDir: path.join(packagesDir, uwpDir.name),
            launchUri: 'roblox:',
            version: 'Microsoft Store',
            runtimeLabel: 'Microsoft Store',
          };
        }
      } catch {
        // ignore
      }
    }

    return null;
  }

  if (platform === 'linux') {
    // 1) Sober Flatpak (Standard Roblox runtime on Arch Linux & Linux desktops)
    const soberFlatpakDirs = [
      path.join(homeDir, '.local', 'share', 'flatpak', 'app', 'org.vinegarhq.Sober'),
      '/var/lib/flatpak/app/org.vinegarhq.Sober',
    ];
    const soberFlatpakApp = soberFlatpakDirs.find((d) => fs.existsSync(d));
    if (soberFlatpakApp) {
      const soberDataDir = path.join(homeDir, '.var', 'app', 'org.vinegarhq.Sober');
      const installDir = fs.existsSync(soberDataDir) ? soberDataDir : soberFlatpakApp;
      return {
        installDir,
        launchUri: 'flatpak:org.vinegarhq.Sober',
        version: 'Sober (Flatpak)',
        runtimeLabel: 'Sober',
      };
    }

    // 2) Native / AUR Sober binary
    const nativeSoberBins = [
      '/usr/bin/sober',
      '/usr/local/bin/sober',
      path.join(homeDir, '.local', 'bin', 'sober'),
    ];
    const soberBin = nativeSoberBins.find((b) => fs.existsSync(b));
    if (soberBin) {
      const soberDataDir = path.join(homeDir, '.var', 'app', 'org.vinegarhq.Sober');
      const localShareSober = path.join(homeDir, '.local', 'share', 'sober');
      const installDir = fs.existsSync(soberDataDir)
        ? soberDataDir
        : fs.existsSync(localShareSober)
          ? localShareSober
          : path.dirname(soberBin);
      return {
        installDir,
        executablePath: soberBin,
        launchUri: soberBin,
        version: 'Sober',
        runtimeLabel: 'Sober',
      };
    }

    // 3) Vinegar fallback (Flatpak or native)
    const vinegarFlatpakDirs = [
      path.join(homeDir, '.local', 'share', 'flatpak', 'app', 'org.vinegarhq.Vinegar'),
      '/var/lib/flatpak/app/org.vinegarhq.Vinegar',
    ];
    const vinegarFlatpakApp = vinegarFlatpakDirs.find((d) => fs.existsSync(d));
    if (vinegarFlatpakApp) {
      const vinegarDataDir = path.join(homeDir, '.var', 'app', 'org.vinegarhq.Vinegar');
      return {
        installDir: fs.existsSync(vinegarDataDir) ? vinegarDataDir : vinegarFlatpakApp,
        launchUri: 'flatpak:org.vinegarhq.Vinegar',
        launchArgs: 'player',
        version: 'Vinegar (Flatpak)',
        runtimeLabel: 'Vinegar',
      };
    }

    const nativeVinegar = ['/usr/bin/vinegar', '/usr/local/bin/vinegar', path.join(homeDir, '.local', 'bin', 'vinegar')].find(
      (b) => fs.existsSync(b)
    );
    if (nativeVinegar) {
      return {
        installDir: path.dirname(nativeVinegar),
        executablePath: nativeVinegar,
        launchUri: nativeVinegar,
        launchArgs: 'player',
        version: 'Vinegar',
        runtimeLabel: 'Vinegar',
      };
    }
  }

  return null;
}

function scanRobloxGames(): GameEntry[] {
  const roblox = detectRobloxInstall();
  if (!roblox) return [];

  const heroFile = resolveAssetFile('roblox-hero.svg');
  const logoFile = resolveAssetFile('roblox-logo.svg');
  const iconFile = resolveAssetFile('roblox-icon.svg');
  const heroUrl = fs.existsSync(heroFile) ? toMediaUrl(heroFile) : '';
  const logoUrl = fs.existsSync(logoFile) ? toMediaUrl(logoFile) : undefined;
  const iconUrl = fs.existsSync(iconFile) ? toMediaUrl(iconFile) : heroUrl;

  return [
    {
      id: 'roblox:player',
      platform: 'roblox',
      name: 'Roblox',
      installDir: roblox.installDir,
      executablePath: roblox.executablePath,
      launchUri: roblox.launchUri,
      launchArgs: roblox.launchArgs,
      sizeBytes: getDirectorySizeFast(roblox.installDir),
      version: roblox.version,
      heroUrl,
      heroFallbackUrl: heroUrl,
      logoUrl,
      iconUrl,
      capsuleUrl: iconUrl,
      headerUrl: heroUrl,
      storeUrl: 'https://www.roblox.com/home',
      communityUrl: 'https://devforum.roblox.com/',
      hypeDeveloper: 'Roblox Corporation',
      hypeTagline:
        process.platform === 'linux'
          ? `Entdecke Millionen interaktiver 3D-Erlebnisse mit Freunden — erkannt über ${roblox.runtimeLabel} auf Linux.`
          : `Entdecke Millionen interaktiver 3D-Erlebnisse mit Freunden — direkt aus AuroraPlay starten (${roblox.runtimeLabel}).`,
      accentColor: '#38BDF8',
      isInstalled: true,
      isCustom: false,
      pinned: false,
      pinIndex: 9999,
    },
  ];
}

async function scanExternalLaunchers(): Promise<GameEntry[]> {
  const games: GameEntry[] = [...scanRobloxGames()];

  const silverPalace = await detectSilverPalaceInstall();
  if (silverPalace) {
    const silverPalaceVideo = resolveAssetFile('silver-palace-bg.mp4');
    const silverPalaceLogo = resolveAssetFile('silver-palace-logo.svg');
    const officialArt =
      'https://s.elementagames.com/uploads/file/20260624/3ae4043903b25b0ac443b70209ce4c06.jpg';

    games.push({
      id: 'custom:silver-palace',
      platform: 'custom',
      name: 'Silver Palace',
      installDir: silverPalace.installDir,
      executablePath: silverPalace.executablePath,
      launchUri: silverPalace.executablePath,
      sizeBytes: getDirectorySizeFast(silverPalace.installDir),
      version: silverPalace.version,
      heroUrl: officialArt,
      heroFallbackUrl:
        'https://fcupload.happyelements.com/uploads/file/20260624/3e020d146e891ce60686b1952de0ff58.jpg',
      videoUrl: fs.existsSync(silverPalaceVideo) ? toMediaUrl(silverPalaceVideo) : undefined,
      logoUrl: fs.existsSync(silverPalaceLogo) ? toMediaUrl(silverPalaceLogo) : undefined,
      iconUrl: officialArt,
      capsuleUrl: officialArt,
      headerUrl: officialArt,
      storeUrl: 'https://silverpalace.elementagames.com/en-us/',
      communityUrl: 'https://silverpalace.elementagames.com/en-us/',
      hypeDeveloper: 'Silver Studio • Elementa',
      hypeTagline:
        'Viktorianisches Open-World-Detektiv-Action-RPG in der Metropole Silvernia — startet über den offiziellen Silver Palace Launcher.',
      accentColor: '#C084FC',
      isInstalled: true,
      isCustom: false,
      pinned: false,
      pinIndex: 9999,
    });
  }

  return games;
}

interface HeroicLibraryMeta {
  title?: string;
  artCover?: string;
  artSquare?: string;
  artBackground?: string;
  developer?: string;
  description?: string;
  storeUrl?: string;
}

function normalizeArtworkRef(raw?: string): string {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^(https?:|media:|data:)/i.test(trimmed)) return trimmed;
  if (fs.existsSync(trimmed)) return toMediaUrl(trimmed);
  return '';
}

function getHeroicInstallations(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  homeDir: string = os.homedir()
): Array<{ configDir: string; isFlatpak: boolean }> {
  if (platform !== 'linux') return [];
  const xdgConfig = env.XDG_CONFIG_HOME || path.join(homeDir, '.config');
  const candidates = [
    { configDir: path.join(xdgConfig, 'heroic'), isFlatpak: false },
    {
      configDir: path.join(homeDir, '.var', 'app', 'com.heroicgameslauncher.hgl', 'config', 'heroic'),
      isFlatpak: true,
    },
  ];
  return candidates.filter((c) => fs.existsSync(c.configDir));
}

export function detectHeroicPath(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  homeDir: string = os.homedir()
): string | null {
  return getHeroicInstallations(platform, env, homeDir)[0]?.configDir ?? null;
}

function loadHeroicStoreCacheMeta(filePath: string): Map<string, HeroicLibraryMeta> {
  const map = new Map<string, HeroicLibraryMeta>();
  if (!fs.existsSync(filePath)) return map;
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as
      | { library?: unknown[]; games?: unknown[] }
      | unknown[];
    const list = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.library)
        ? parsed.library
        : Array.isArray(parsed?.games)
          ? parsed.games
          : [];
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const g = item as Record<string, unknown>;
      const appName = String(g.app_name ?? g.appName ?? g.id ?? '').trim();
      if (!appName) continue;
      const extra = (g.extra && typeof g.extra === 'object' ? g.extra : null) as Record<string, unknown> | null;
      const about = (extra?.about && typeof extra.about === 'object' ? extra.about : null) as Record<string, unknown> | null;
      map.set(appName, {
        title: typeof g.title === 'string' ? g.title.trim() : undefined,
        artCover: normalizeArtworkRef(typeof g.art_cover === 'string' ? g.art_cover : undefined),
        artSquare: normalizeArtworkRef(typeof g.art_square === 'string' ? g.art_square : undefined),
        artBackground: normalizeArtworkRef(typeof g.art_background === 'string' ? g.art_background : undefined),
        developer: typeof g.developer === 'string' ? g.developer.trim() : undefined,
        description:
          typeof about?.shortDescription === 'string'
            ? about.shortDescription.trim()
            : typeof about?.description === 'string'
              ? about.description.trim()
              : undefined,
        storeUrl: typeof extra?.storeUrl === 'string' ? extra.storeUrl.trim() : undefined,
      });
    }
  } catch {
    // ignore malformed Heroic cache
  }
  return map;
}

function readHeroicGameRuntimeSummary(configDir: string, appName: string): {
  runtimeTag?: string;
  eacEnabled: boolean;
  battlEyeEnabled: boolean;
  customExe?: string;
} {
  const cfgPath = path.join(configDir, 'GamesConfig', `${appName}.json`);
  if (!fs.existsSync(cfgPath)) return { eacEnabled: false, battlEyeEnabled: false };
  try {
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as Record<string, unknown>;
    const gameCfg = ((parsed[appName] && typeof parsed[appName] === 'object'
      ? parsed[appName]
      : parsed) ?? {}) as Record<string, unknown>;
    const eacEnabled = Boolean(gameCfg.eacRuntime || gameCfg.enableEACRuntime);
    const battlEyeEnabled = Boolean(gameCfg.battlEyeRuntime || gameCfg.enableBattlEyeRuntime);
    const wineVersion = gameCfg.wineVersion as { name?: string } | undefined;
    const parts: string[] = [];
    if (wineVersion?.name) parts.push(wineVersion.name.replace(/^Wine\s*-\s*/i, '').trim());
    if (eacEnabled) parts.push('EAC Runtime');
    if (battlEyeEnabled) parts.push('BattlEye Runtime');
    const customExe =
      typeof gameCfg.targetExe === 'string' && gameCfg.targetExe.trim()
        ? gameCfg.targetExe.trim()
        : undefined;
    return {
      runtimeTag: parts.length > 0 ? parts.join(' • ') : undefined,
      eacEnabled,
      battlEyeEnabled,
      customExe,
    };
  } catch {
    return { eacEnabled: false, battlEyeEnabled: false };
  }
}

export function scanHeroicGames(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  homeDir: string = os.homedir()
): GameEntry[] {
  const installs = getHeroicInstallations(platform, env, homeDir);
  if (installs.length === 0) return [];

  const games: GameEntry[] = [];
  const seenIds = new Set<string>();
  const fortniteLogo = resolveAssetFile('fortnite-logo.svg');

  const makeLaunchUri = (isFlatpak: boolean, runner: string, appName: string) =>
    `${isFlatpak ? 'heroic-flatpak' : 'heroic'}://launch/${runner}/${encodeURIComponent(appName)}`;

  for (const { configDir, isFlatpak } of installs) {
    // 1) Epic Games via Heroic (Legendary)
    const legInstalled = path.join(configDir, 'legendaryConfig', 'legendary', 'installed.json');
    if (fs.existsSync(legInstalled)) {
      const cacheMeta = loadHeroicStoreCacheMeta(path.join(configDir, 'store_cache', 'legendary_library.json'));
      try {
        const parsed = JSON.parse(fs.readFileSync(legInstalled, 'utf8')) as Record<
          string,
          {
            app_name?: string;
            title?: string;
            install_path?: string;
            executable?: string;
            install_size?: number;
            version?: string;
            is_dlc?: boolean;
          }
        >;
        for (const [key, entry] of Object.entries(parsed)) {
          if (!entry || entry.is_dlc) continue;
          const appName = String(entry.app_name || key || '').trim();
          const meta = cacheMeta.get(appName);
          const displayName = String(entry.title || meta?.title || appName).trim();
          const installDir = String(entry.install_path || '').trim();
          const id = `heroic:legendary:${appName}`;
          if (!appName || !displayName || !installDir || seenIds.has(id) || !fs.existsSync(installDir)) continue;
          seenIds.add(id);

          const normKey = displayName.toLowerCase().replace(/[^a-z0-9]/g, '');
          const known = KNOWN_EPIC_ARTWORK[normKey];
          const rt = readHeroicGameRuntimeSummary(configDir, appName);
          const rawExe = rt.customExe || (entry.executable ? path.join(installDir, entry.executable) : undefined);
          const exePath = rawExe && fs.existsSync(rawExe) ? rawExe : findPrimaryExecutable(installDir);
          const splash = findLocalSplash(installDir);
          const rawSize = Number(entry.install_size ?? 0) || 0;

          games.push({
            id,
            platform: 'heroic',
            appId: appName,
            name: displayName,
            installDir,
            executablePath: exePath,
            launchUri: makeLaunchUri(isFlatpak, 'legendary', appName),
            sizeBytes: rawSize > 0 ? rawSize : getDirectorySizeFast(installDir),
            version: rt.runtimeTag || (typeof entry.version === 'string' ? entry.version.trim() : undefined),
            heroUrl: known?.hero || meta?.artBackground || meta?.artCover || splash || '',
            heroFallbackUrl: meta?.artCover || splash || '',
            logoUrl:
              normKey === 'fortnite' && fs.existsSync(fortniteLogo)
                ? toMediaUrl(fortniteLogo)
                : undefined,
            iconUrl: meta?.artSquare || known?.icon || meta?.artCover || splash || '',
            capsuleUrl: meta?.artCover || known?.capsule || known?.hero || splash || '',
            storeUrl: known?.storeUrl || meta?.storeUrl || 'https://store.epicgames.com/de/',
            communityUrl: known?.storeUrl || meta?.storeUrl || 'https://store.epicgames.com/de/',
            hypeDeveloper: meta?.developer || 'Epic Games • Heroic',
            hypeTagline:
              meta?.description ||
              `Startet über Heroic Games Launcher (Epic${rt.runtimeTag ? ` • ${rt.runtimeTag}` : ''}).`,
            accentColor: known?.accent || '#22D3EE',
            pinned: false,
            pinIndex: 9999,
          });
        }
      } catch {
        // skip malformed legendary installed.json
      }
    }

    // 2) GOG Games via Heroic (gogdl)
    const gogInstalled = path.join(configDir, 'gog_store', 'installed.json');
    if (fs.existsSync(gogInstalled)) {
      const cacheMeta = loadHeroicStoreCacheMeta(path.join(configDir, 'store_cache', 'gog_library.json'));
      try {
        const parsed = JSON.parse(fs.readFileSync(gogInstalled, 'utf8')) as {
          installed?: Array<{
            appName?: string;
            app_name?: string;
            install_path?: string;
            executable?: string;
            version?: string;
            is_dlc?: boolean;
          }>;
        };
        for (const entry of Array.isArray(parsed?.installed) ? parsed.installed : []) {
          if (!entry || entry.is_dlc) continue;
          const appName = String(entry.appName ?? entry.app_name ?? '').trim();
          const installDir = String(entry.install_path ?? '').trim();
          const id = `heroic:gog:${appName}`;
          if (!appName || !installDir || seenIds.has(id) || !fs.existsSync(installDir)) continue;
          seenIds.add(id);

          const meta = cacheMeta.get(appName);
          const displayName = meta?.title || path.basename(installDir) || appName;
          const rt = readHeroicGameRuntimeSummary(configDir, appName);
          const rawExe = rt.customExe || (entry.executable ? path.join(installDir, entry.executable) : undefined);
          const exePath = rawExe && fs.existsSync(rawExe) ? rawExe : findPrimaryExecutable(installDir);
          const splash = findLocalSplash(installDir);

          games.push({
            id,
            platform: 'heroic',
            appId: appName,
            name: displayName,
            installDir,
            executablePath: exePath,
            launchUri: makeLaunchUri(isFlatpak, 'gog', appName),
            sizeBytes: getDirectorySizeFast(installDir),
            version: rt.runtimeTag || (typeof entry.version === 'string' ? entry.version.trim() : undefined),
            heroUrl: meta?.artBackground || meta?.artCover || splash || '',
            heroFallbackUrl: meta?.artCover || splash || '',
            iconUrl: meta?.artSquare || meta?.artCover || splash || '',
            capsuleUrl: meta?.artCover || meta?.artSquare || splash || '',
            storeUrl: meta?.storeUrl || 'https://www.gog.com/',
            communityUrl: meta?.storeUrl || 'https://www.gog.com/',
            hypeDeveloper: meta?.developer || 'GOG • Heroic',
            hypeTagline:
              meta?.description ||
              `Startet über Heroic Games Launcher (GOG${rt.runtimeTag ? ` • ${rt.runtimeTag}` : ''}).`,
            accentColor: '#22D3EE',
            pinned: false,
            pinIndex: 9999,
          });
        }
      } catch {
        // skip malformed gog installed.json
      }
    }

    // 3) Amazon Games via Heroic (Nile)
    const nileInstalled = path.join(configDir, 'nile_config', 'nile', 'installed.json');
    if (fs.existsSync(nileInstalled)) {
      const cacheMeta = loadHeroicStoreCacheMeta(path.join(configDir, 'store_cache', 'nile_library.json'));
      try {
        const parsed = JSON.parse(fs.readFileSync(nileInstalled, 'utf8')) as unknown;
        const rawEntries: Array<Record<string, unknown>> = Array.isArray(parsed)
          ? (parsed as Array<Record<string, unknown>>)
          : parsed && typeof parsed === 'object'
            ? Object.entries(parsed as Record<string, Record<string, unknown>>).map(([k, v]) => ({
                id: k,
                ...(v ?? {}),
              }))
            : [];
        for (const entry of rawEntries) {
          const appName = String(entry.id ?? entry.app_name ?? entry.appName ?? '').trim();
          const installDir = String(entry.path ?? entry.install_path ?? '').trim();
          const id = `heroic:nile:${appName}`;
          if (!appName || !installDir || seenIds.has(id) || !fs.existsSync(installDir)) continue;
          seenIds.add(id);

          const meta = cacheMeta.get(appName);
          const displayName = meta?.title || path.basename(installDir) || appName;
          const rt = readHeroicGameRuntimeSummary(configDir, appName);
          const rawExe = rt.customExe;
          const exePath = rawExe && fs.existsSync(rawExe) ? rawExe : findPrimaryExecutable(installDir);
          const splash = findLocalSplash(installDir);
          const rawSize = Number(entry.size ?? 0) || 0;

          games.push({
            id,
            platform: 'heroic',
            appId: appName,
            name: displayName,
            installDir,
            executablePath: exePath,
            launchUri: makeLaunchUri(isFlatpak, 'nile', appName),
            sizeBytes: rawSize > 0 ? rawSize : getDirectorySizeFast(installDir),
            version: rt.runtimeTag || (typeof entry.version === 'string' ? entry.version.trim() : undefined),
            heroUrl: meta?.artBackground || meta?.artCover || splash || '',
            heroFallbackUrl: meta?.artCover || splash || '',
            iconUrl: meta?.artSquare || meta?.artCover || splash || '',
            capsuleUrl: meta?.artCover || meta?.artSquare || splash || '',
            storeUrl: meta?.storeUrl || 'https://gaming.amazon.com/',
            communityUrl: meta?.storeUrl || 'https://gaming.amazon.com/',
            hypeDeveloper: meta?.developer || 'Amazon Games • Heroic',
            hypeTagline:
              meta?.description ||
              `Startet über Heroic Games Launcher (Amazon${rt.runtimeTag ? ` • ${rt.runtimeTag}` : ''}).`,
            accentColor: '#22D3EE',
            pinned: false,
            pinIndex: 9999,
          });
        }
      } catch {
        // skip malformed nile installed.json
      }
    }

    // 4) Sideloaded Games in Heroic
    const sideloadFile = path.join(configDir, 'sideload_apps', 'library.json');
    if (fs.existsSync(sideloadFile)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(sideloadFile, 'utf8')) as
          | { games?: unknown[] }
          | unknown[];
        const list = Array.isArray(parsed)
          ? parsed
          : Array.isArray(parsed?.games)
            ? parsed.games
            : [];
        for (const item of list) {
          if (!item || typeof item !== 'object') continue;
          const g = item as Record<string, unknown>;
          const appName = String(g.app_name ?? g.id ?? '').trim();
          const title = String(g.title ?? '').trim();
          const inst = (g.install && typeof g.install === 'object' ? g.install : {}) as Record<string, unknown>;
          const rawExe = typeof inst.executable === 'string' ? inst.executable.trim() : '';
          const folderName = typeof g.folder_name === 'string' ? g.folder_name.trim() : '';
          const installDir =
            (typeof inst.install_path === 'string' && inst.install_path.trim()) ||
            folderName ||
            (rawExe ? path.dirname(rawExe) : '');
          const id = `heroic:sideload:${appName}`;
          if (!appName || !title || seenIds.has(id)) continue;
          if (rawExe && !fs.existsSync(rawExe) && (!installDir || !fs.existsSync(installDir))) continue;
          seenIds.add(id);

          const rt = readHeroicGameRuntimeSummary(configDir, appName);
          const exePath =
            (rt.customExe && fs.existsSync(rt.customExe) ? rt.customExe : undefined) ||
            (rawExe && fs.existsSync(rawExe) ? rawExe : undefined) ||
            (installDir ? findPrimaryExecutable(installDir) : undefined);
          const artCover = normalizeArtworkRef(typeof g.art_cover === 'string' ? g.art_cover : undefined);
          const artSquare = normalizeArtworkRef(typeof g.art_square === 'string' ? g.art_square : undefined);
          const artBg = normalizeArtworkRef(typeof g.art_background === 'string' ? g.art_background : undefined);
          const splash = installDir ? findLocalSplash(installDir) : undefined;

          games.push({
            id,
            platform: 'heroic',
            appId: appName,
            name: title,
            installDir,
            executablePath: exePath,
            launchUri: makeLaunchUri(isFlatpak, 'sideloaded', appName),
            sizeBytes: installDir ? getDirectorySizeFast(installDir) : 0,
            version: rt.runtimeTag || 'Heroic Sideload',
            heroUrl: artBg || artCover || splash || '',
            heroFallbackUrl: artCover || splash || '',
            iconUrl: artSquare || artCover || splash || '',
            capsuleUrl: artCover || artSquare || splash || '',
            hypeDeveloper: 'Heroic Sideload',
            hypeTagline: `Startet über Heroic Games Launcher (Wine/Proton${rt.runtimeTag ? ` • ${rt.runtimeTag}` : ''}).`,
            accentColor: '#22D3EE',
            pinned: false,
            pinIndex: 9999,
          });
        }
      } catch {
        // skip malformed sideload library.json
      }
    }
  }

  return games;
}

interface LutrisDbRow {
  id: number;
  name: string;
  slug: string;
  runner?: string | null;
  directory?: string | null;
  configpath?: string | null;
  playtime?: number | string | null;
  lastplayed?: number | string | null;
  installed?: number | null;
  hidden?: number | null;
  service?: string | null;
  service_id?: string | null;
}

function getLutrisInstallations(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  homeDir: string = os.homedir()
): Array<{ dataDir: string; configDir: string; cacheDir: string; isFlatpak: boolean }> {
  if (platform !== 'linux') return [];
  const xdgData = env.XDG_DATA_HOME || path.join(homeDir, '.local', 'share');
  const xdgConfig = env.XDG_CONFIG_HOME || path.join(homeDir, '.config');
  const xdgCache = env.XDG_CACHE_HOME || path.join(homeDir, '.cache');
  const candidates = [
    {
      dataDir: path.join(xdgData, 'lutris'),
      configDir: path.join(xdgConfig, 'lutris'),
      cacheDir: path.join(xdgCache, 'lutris'),
      isFlatpak: false,
    },
    {
      dataDir: path.join(homeDir, '.var', 'app', 'net.lutris.Lutris', 'data', 'lutris'),
      configDir: path.join(homeDir, '.var', 'app', 'net.lutris.Lutris', 'config', 'lutris'),
      cacheDir: path.join(homeDir, '.var', 'app', 'net.lutris.Lutris', 'cache', 'lutris'),
      isFlatpak: true,
    },
  ];
  return candidates.filter(
    (c) => fs.existsSync(path.join(c.dataDir, 'pga.db')) || fs.existsSync(path.join(c.configDir, 'games'))
  );
}

export function detectLutrisPath(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  homeDir: string = os.homedir()
): string | null {
  return getLutrisInstallations(platform, env, homeDir)[0]?.dataDir ?? null;
}

function readLutrisSqliteRows(dbPath: string): LutrisDbRow[] {
  if (!fs.existsSync(dbPath)) return [];

  // 1) Try built-in node:sqlite (Node 22.5+ / Electron 35+, zero subprocesses!)
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const nodeSqlite = require('node:sqlite') as {
      DatabaseSync: new (p: string, opts?: { readOnly?: boolean }) => {
        prepare: (sql: string) => { all: () => Record<string, unknown>[] };
        close: () => void;
      };
    };
    const db = new nodeSqlite.DatabaseSync(dbPath, { readOnly: true });
    try {
      const cols = new Set(
        db
          .prepare('PRAGMA table_info(games)')
          .all()
          .map((c) => String(c.name ?? ''))
      );
      if (!cols.has('id') || !cols.has('name')) return [];
      const wanted = [
        'id',
        'name',
        'slug',
        'runner',
        'directory',
        'configpath',
        'playtime',
        'lastplayed',
        'installed',
        'hidden',
        'service',
        'service_id',
      ].filter((c) => cols.has(c));
      const where = cols.has('installed') ? 'WHERE installed = 1' : '';
      return db.prepare(`SELECT ${wanted.join(', ')} FROM games ${where}`).all() as unknown as LutrisDbRow[];
    } finally {
      db.close();
    }
  } catch {
    // fall through to python3 / sqlite3 CLI
  }

  // 2) Fallback: Python 3 stdlib sqlite3 (always installed alongside Lutris on Arch Linux)
  try {
    const pyScript = [
      'import json, sqlite3, sys, urllib.parse',
      'uri = "file:" + urllib.parse.quote(sys.argv[1]) + "?mode=ro"',
      'con = sqlite3.connect(uri, uri=True, timeout=2.0)',
      'con.row_factory = sqlite3.Row',
      'cols = {r[1] for r in con.execute("PRAGMA table_info(games)")}',
      'wanted = [c for c in ["id","name","slug","runner","directory","configpath","playtime","lastplayed","installed","hidden","service","service_id"] if c in cols]',
      'where = "WHERE installed = 1" if "installed" in cols else ""',
      'rows = [dict(r) for r in con.execute(f"SELECT {\',\'.join(wanted)} FROM games {where}")] if "id" in cols and "name" in cols else []',
      'print(json.dumps(rows))',
    ].join('\n');
    const out = execFileSync('python3', ['-c', pyScript, dbPath], {
      encoding: 'utf8',
      timeout: 3500,
      maxBuffer: 4 * 1024 * 1024,
    }).trim();
    if (out) {
      const parsed = JSON.parse(out);
      if (Array.isArray(parsed)) return parsed as LutrisDbRow[];
    }
  } catch {
    // fall through to sqlite3 CLI
  }

  // 3) Fallback: sqlite3 CLI
  try {
    const out = execFileSync(
      'sqlite3',
      ['-readonly', '-json', dbPath, 'SELECT id, name, slug, runner, directory, configpath, playtime, lastplayed, installed FROM games WHERE installed = 1;'],
      { encoding: 'utf8', timeout: 3000, maxBuffer: 4 * 1024 * 1024 }
    ).trim();
    if (out) {
      const parsed = JSON.parse(out);
      if (Array.isArray(parsed)) return parsed as LutrisDbRow[];
    }
  } catch {
    // ignore
  }

  return [];
}

function parseLutrisGameYaml(ymlPath: string): {
  exe?: string;
  workingDir?: string;
  prefix?: string;
  runnerVersion?: string;
  eacEnabled: boolean;
  battlEyeEnabled: boolean;
} {
  if (!fs.existsSync(ymlPath)) return { eacEnabled: false, battlEyeEnabled: false };
  try {
    const raw = fs.readFileSync(ymlPath, 'utf8');
    const pickValue = (key: string): string | undefined => {
      const m = raw.match(new RegExp(`^[ \\t]+${key}:[ \\t]*(.+)$`, 'm'));
      if (!m?.[1]) return undefined;
      return m[1].trim().replace(/^['"]|['"]$/g, '');
    };
    const exe = pickValue('exe');
    const workingDir = pickValue('working_dir');
    const prefix = pickValue('prefix');
    const runnerVersion = pickValue('version');
    const eacEnabled = /^[ \t]+eac:[ \t]*(true|yes|1)\b/im.test(raw);
    const battlEyeEnabled = /^[ \t]+battleye:[ \t]*(true|yes|1)\b/im.test(raw);
    return { exe, workingDir, prefix, runnerVersion, eacEnabled, battlEyeEnabled };
  } catch {
    return { eacEnabled: false, battlEyeEnabled: false };
  }
}

function findLutrisLocalArtwork(
  slug: string,
  dataDir: string,
  cacheDir: string,
  homeDir: string
): { cover?: string; banner?: string; icon?: string } {
  if (!slug) return {};
  const exts = ['.jpg', '.png', '.webp', '.jpeg'];
  const findFirst = (dirs: string[], names: string[]): string | undefined => {
    for (const d of dirs) {
      for (const n of names) {
        for (const ext of exts) {
          const full = path.join(d, `${n}${ext}`);
          if (fs.existsSync(full)) return toMediaUrl(full);
        }
      }
    }
    return undefined;
  };

  const cover = findFirst(
    [path.join(dataDir, 'coverart'), path.join(cacheDir, 'coverart'), path.join(dataDir, 'covers')],
    [slug]
  );
  const banner = findFirst(
    [path.join(dataDir, 'banners'), path.join(cacheDir, 'banners')],
    [slug]
  );
  const icon = findFirst(
    [
      path.join(homeDir, '.local', 'share', 'icons', 'hicolor', '128x128', 'apps'),
      path.join(dataDir, 'icons'),
    ],
    [`lutris_${slug}`, slug]
  );

  return { cover, banner, icon };
}

export function scanLutrisGames(
  installedSteamIds: Set<string> = new Set(),
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  homeDir: string = os.homedir()
): GameEntry[] {
  const installs = getLutrisInstallations(platform, env, homeDir);
  if (installs.length === 0) return [];

  const games: GameEntry[] = [];
  const seenIds = new Set<string>();

  for (const { dataDir, configDir, cacheDir, isFlatpak } of installs) {
    const dbPath = path.join(dataDir, 'pga.db');
    const rows = readLutrisSqliteRows(dbPath);
    for (const row of rows) {
      if (!row || !row.id || !row.name) continue;
      if (row.hidden === 1) continue;
      if (row.installed !== undefined && row.installed !== null && Number(row.installed) !== 1) continue;

      // Avoid duplicating Steam games already detected directly via Steam scanner
      if (
        (row.runner === 'steam' || row.service === 'steam') &&
        row.service_id &&
        installedSteamIds.has(String(row.service_id))
      ) {
        continue;
      }

      const id = `lutris:${isFlatpak ? 'fp:' : ''}${row.id}`;
      if (seenIds.has(id)) continue;
      seenIds.add(id);

      const ymlPath = row.configpath
        ? path.join(configDir, 'games', `${row.configpath}.yml`)
        : '';
      const yml = ymlPath ? parseLutrisGameYaml(ymlPath) : { eacEnabled: false, battlEyeEnabled: false };

      const rawDir = String(row.directory ?? '').trim();
      const exeCandidate = yml.exe
        ? path.isAbsolute(yml.exe)
          ? yml.exe
          : rawDir
            ? path.join(rawDir, yml.exe)
            : yml.exe
        : undefined;
      const installDir =
        (rawDir && fs.existsSync(rawDir) ? rawDir : '') ||
        (yml.workingDir && fs.existsSync(yml.workingDir) ? yml.workingDir : '') ||
        (exeCandidate && fs.existsSync(exeCandidate) ? path.dirname(exeCandidate) : '') ||
        rawDir;
      const exePath =
        (exeCandidate && fs.existsSync(exeCandidate) ? exeCandidate : undefined) ||
        (installDir ? findPrimaryExecutable(installDir) : undefined);

      const art = findLutrisLocalArtwork(String(row.slug || ''), dataDir, cacheDir, homeDir);
      const splash = installDir ? findLocalSplash(installDir) : undefined;

      const playtimeHours = Number(row.playtime ?? 0);
      const playtimeMinutes = Number.isFinite(playtimeHours) && playtimeHours > 0 ? Math.round(playtimeHours * 60) : 0;
      const lastPlayedNum = Number(row.lastplayed ?? 0);
      const lastPlayed = Number.isFinite(lastPlayedNum) && lastPlayedNum > 0 ? Math.floor(lastPlayedNum) : undefined;

      const runtimeParts: string[] = [];
      if (row.runner) runtimeParts.push(String(row.runner));
      if (yml.runnerVersion) runtimeParts.push(yml.runnerVersion);
      if (yml.eacEnabled) runtimeParts.push('EAC Runtime');
      if (yml.battlEyeEnabled) runtimeParts.push('BattlEye Runtime');
      const runtimeStr = runtimeParts.join(' • ');

      games.push({
        id,
        platform: 'lutris',
        appId: String(row.id),
        name: String(row.name).trim(),
        installDir,
        executablePath: exePath,
        launchUri: isFlatpak ? `lutris-flatpak:rungameid/${row.id}` : `lutris:rungameid/${row.id}`,
        sizeBytes: installDir ? getDirectorySizeFast(installDir) : 0,
        playtimeMinutes,
        lastPlayed,
        version: runtimeStr || undefined,
        heroUrl: art.banner || art.cover || splash || '',
        heroFallbackUrl: art.cover || splash || '',
        iconUrl: art.icon || art.cover || art.banner || splash || '',
        capsuleUrl: art.cover || art.banner || splash || '',
        headerUrl: art.banner || art.cover || splash || '',
        storeUrl: row.slug ? `https://lutris.net/games/${encodeURIComponent(row.slug)}/` : 'https://lutris.net/',
        communityUrl: row.slug ? `https://lutris.net/games/${encodeURIComponent(row.slug)}/` : 'https://lutris.net/',
        hypeDeveloper: `Lutris${row.runner ? ` • ${row.runner}` : ''}`,
        hypeTagline: `Startet über Lutris (${runtimeStr || 'Linux / Wine / Proton'}) inkl. konfigurierter Prefix- & Anti-Cheat-Runtimes.`,
        accentColor: '#F59E0B',
        pinned: false,
        pinIndex: 9999,
      });
    }
  }

  return games;
}

// Only explicit profile choices enable previews. Older profiles have no selection.
export function selectedHypeGames() {
  const file = path.join(app.getPath('userData'), 'hype-games.json');
  if (!fs.existsSync(file)) return [];
  try {
    const ids: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(ids) ? HYPE_GAMES_CATALOG.filter((game) => ids.includes(game.id)) : [];
  } catch {
    return [];
  }
}

export async function scanAllGames(store: StoreSchema): Promise<GameEntry[]> {
  const [steamGames, epicGames, heroicGames, externalGames] = await Promise.all([
    Promise.resolve(scanSteamGames(store.settings)),
    scanEpicGames(store.settings),
    Promise.resolve(scanHeroicGames()),
    scanExternalLaunchers(),
  ]);

  const installedSteamIds = new Set(steamGames.map((g) => g.appId).filter(Boolean) as string[]);
  const lutrisGames = scanLutrisGames(installedSteamIds);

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
        newsFeedUrl: cg.newsFeedUrl,
        isInstalled: true,
        pinned: false,
        pinIndex: 9999,
        isCustom: true,
      };
    })
  );

  // Avoid duplicating auto-detected external launchers if user manually added the same game
  const customNames = new Set(
    customGames.map((g) => g.name.toLowerCase().replace(/[^a-z0-9]/g, ''))
  );
  const uniqueExternalGames = externalGames.filter(
    (eg) => !customNames.has(eg.name.toLowerCase().replace(/[^a-z0-9]/g, ''))
  );

  const heroicNormNames = new Set(
    heroicGames.map((g) => g.name.toLowerCase().replace(/[^a-z0-9]/g, ''))
  );
  const uniqueEpicGames = epicGames.filter(
    (eg) => !heroicNormNames.has(eg.name.toLowerCase().replace(/[^a-z0-9]/g, ''))
  );

  const installedNames = new Set(
    [...steamGames, ...uniqueEpicGames, ...heroicGames, ...lutrisGames, ...uniqueExternalGames, ...customGames].map((g) =>
      g.name.toLowerCase().replace(/[^a-z0-9]/g, '')
    )
  );

  const silverPalaceVideo = resolveAssetFile('silver-palace-bg.mp4');
  const silverPalaceLogo = resolveAssetFile('silver-palace-logo.svg');
  const anantaLogo = resolveAssetFile('ananta-logo.svg');

  const hypeGames: GameEntry[] = selectedHypeGames().filter((hg) => {
    // If already installed via Steam, Epic, Heroic, Lutris, external launcher, or custom game, don't duplicate as hype!
    if (hg.appId && installedSteamIds.has(hg.appId)) return false;
    const norm = hg.name.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (installedNames.has(norm)) return false;
    return true;
  }).map((hg, i) => ({
    ...hg,
    videoUrl:
      hg.id === 'hype:silver-palace' && fs.existsSync(silverPalaceVideo)
        ? toMediaUrl(silverPalaceVideo)
        : hg.videoUrl,
    logoUrl:
      hg.id === 'hype:silver-palace' && fs.existsSync(silverPalaceLogo)
        ? toMediaUrl(silverPalaceLogo)
        : hg.id === 'hype:ananta' && fs.existsSync(anantaLogo)
          ? toMediaUrl(anantaLogo)
          : hg.logoUrl,
    pinned: true,
    pinIndex: 1000 + i,
  }));

  const installedAll = [
    ...steamGames,
    ...uniqueEpicGames,
    ...heroicGames,
    ...lutrisGames,
    ...uniqueExternalGames,
    ...customGames,
  ].map((g) => ({
    ...g,
    isInstalled: true,
  }));

  const playtimeStats = store.playtimeStats ?? {};

  const all = [...installedAll, ...hypeGames].map((game) => {
    const tracked = playtimeStats[game.id];
    const mergedPlaytime =
      game.platform === 'steam' || game.platform === 'lutris'
        ? Math.max(game.playtimeMinutes ?? 0, tracked?.trackedMinutes ?? 0)
        : (game.playtimeMinutes ?? 0) + (tracked?.trackedMinutes ?? 0);
    const mergedLastPlayed = Math.max(game.lastPlayed ?? 0, tracked?.lastPlayed ?? 0);

    const rawOpt = store.gameOptimizations?.[game.id] as
      | (GameEntry['optimization'] & { enabled?: boolean })
      | undefined;
    const validOpt = rawOpt && rawOpt.enabled !== false ? rawOpt : undefined;

    const withStats: GameEntry = {
      ...game,
      playtimeMinutes: mergedPlaytime || game.playtimeMinutes,
      lastPlayed: mergedLastPlayed || game.lastPlayed,
      optimization: validOpt,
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
      newsFeedUrl: ov.newsFeedUrl ?? withStats.newsFeedUrl,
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
