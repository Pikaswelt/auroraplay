import { normalizeColors } from './colorProfiles';
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import type {
  CustomGameRecord,
  GameOptimizationProfile,
  GameOverride,
  LauncherSettings,
  StoreSchema,
} from './types';

const DEFAULT_SETTINGS: LauncherSettings = {
  colors: normalizeColors(),
  closeToTray: true,
  autoStart: false,
  hideSteamTools: true,
  autoPlayVideo: true,
  muteVideo: true,
  parallaxEnabled: true,
  showPlatformBadges: true,
  videoQuality: 'high',
  videoVisual: 'vivid',
  gamepadEnabled: true,
  selectedGameId: null,
  extraEpicDirs: [],
};

const DEFAULT_STORE: StoreSchema = {
  settings: { ...DEFAULT_SETTINGS },
  pinnedIds: null,
  overrides: {},
  customGames: [],
  playtimeStats: {},
  gameOptimizations: {},
};

let storeCache: StoreSchema | null = null;
let saveTimer: NodeJS.Timeout | null = null;
let pendingSaveData: StoreSchema | null = null;

function getStorePath(): string {
  const dir = app.getPath('userData');
  return path.join(dir, 'hoyoplay-unified-config.json');
}

export function loadStore(): StoreSchema {
  if (storeCache) return storeCache;
  try {
    const filePath = getStorePath();
    if (!fs.existsSync(filePath)) {
      storeCache = structuredClone(DEFAULT_STORE);
      return storeCache;
    }
    const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    const parsed = JSON.parse(raw) as Partial<StoreSchema>;
    storeCache = {
      settings: {
        ...DEFAULT_SETTINGS,
        ...parsed.settings,
        colors: normalizeColors(parsed.settings?.colors),
      },
      pinnedIds: Array.isArray(parsed.pinnedIds) ? parsed.pinnedIds : null,
      overrides: parsed.overrides && typeof parsed.overrides === 'object' ? parsed.overrides : {},
      customGames: Array.isArray(parsed.customGames) ? parsed.customGames : [],
      playtimeStats:
        parsed.playtimeStats && typeof parsed.playtimeStats === 'object' ? parsed.playtimeStats : {},
      gameOptimizations:
        parsed.gameOptimizations && typeof parsed.gameOptimizations === 'object'
          ? parsed.gameOptimizations
          : {},
    };
    return storeCache;
  } catch {
    storeCache = structuredClone(DEFAULT_STORE);
    return storeCache;
  }
}

export function saveStore(data: StoreSchema): void {
  storeCache = data;
  pendingSaveData = data;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    const toWrite = pendingSaveData;
    pendingSaveData = null;
    if (!toWrite) return;
    const filePath = getStorePath();
    void fs.promises
      .mkdir(path.dirname(filePath), { recursive: true })
      .then(() => fs.promises.writeFile(filePath, JSON.stringify(toWrite, null, 2), 'utf8'))
      .catch(() => {
        // ignore write errors
      });
  }, 120);
}

export function flushStoreSync(): void {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (!pendingSaveData) return;
  try {
    const filePath = getStorePath();
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(pendingSaveData, null, 2), 'utf8');
    pendingSaveData = null;
  } catch {
    // ignore
  }
}

export function updateSettings(partial: Partial<LauncherSettings>): LauncherSettings {
  const store = loadStore();
  store.settings = { ...store.settings, ...partial };
  if ('colors' in partial) store.settings.colors = normalizeColors(partial.colors);
  saveStore(store);
  return store.settings;
}

export function setGameOverride(gameId: string, override: Partial<GameOverride>): GameOverride {
  const store = loadStore();
  const next: GameOverride = { ...(store.overrides[gameId] ?? {}), ...override };
  // Clean empty string values so defaults can take over
  (Object.keys(next) as (keyof GameOverride)[]).forEach((k) => {
    if (next[k] === '') delete next[k];
  });
  store.overrides[gameId] = next;
  saveStore(store);
  return next;
}

export function setPinnedIds(ids: string[]): string[] {
  const store = loadStore();
  store.pinnedIds = Array.from(new Set(ids));
  saveStore(store);
  return store.pinnedIds;
}

export function addCustomGame(game: CustomGameRecord): CustomGameRecord[] {
  const store = loadStore();
  const idx = store.customGames.findIndex((g) => g.id === game.id);
  if (idx >= 0) {
    store.customGames[idx] = game;
  } else {
    store.customGames.push(game);
    if (Array.isArray(store.pinnedIds) && !store.pinnedIds.includes(game.id)) {
      store.pinnedIds.push(game.id);
    }
  }
  saveStore(store);
  return store.customGames;
}

export function removeCustomGame(gameId: string): void {
  const store = loadStore();
  store.customGames = store.customGames.filter((g) => g.id !== gameId);
  if (Array.isArray(store.pinnedIds)) {
    store.pinnedIds = store.pinnedIds.filter((id) => id !== gameId);
  }
  delete store.overrides[gameId];
  delete store.settings.colors.games[gameId];
  if (store.gameOptimizations) {
    delete store.gameOptimizations[gameId];
  }
  saveStore(store);
}

export function getGameOptimization(gameId: string): GameOptimizationProfile | null {
  const store = loadStore();
  return store.gameOptimizations?.[gameId] ?? null;
}

export function setGameOptimization(
  gameId: string,
  profile: GameOptimizationProfile | null
): GameOptimizationProfile | null {
  const store = loadStore();
  if (!store.gameOptimizations) store.gameOptimizations = {};
  if (!profile) {
    delete store.gameOptimizations[gameId];
    saveStore(store);
    return null;
  }
  const next: GameOptimizationProfile = {
    ...profile,
    updatedAt: Date.now(),
  };
  store.gameOptimizations[gameId] = next;
  saveStore(store);
  return next;
}

export function addTrackedPlaytime(
  gameId: string,
  addMinutes: number,
  lastPlayedUnix: number
): { trackedMinutes: number; lastPlayed: number } {
  const store = loadStore();
  if (!store.playtimeStats) store.playtimeStats = {};
  const prev = store.playtimeStats[gameId] ?? { trackedMinutes: 0, lastPlayed: 0 };
  const next = {
    trackedMinutes: Math.max(0, prev.trackedMinutes + Math.max(0, addMinutes)),
    lastPlayed: Math.max(prev.lastPlayed, lastPlayedUnix),
  };
  store.playtimeStats[gameId] = next;
  saveStore(store);
  return next;
}
