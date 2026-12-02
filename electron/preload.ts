import { contextBridge, ipcRenderer } from 'electron';
import type {
  CustomGameRecord,
  GameEntry,
  GameMediaFeed,
  GameOverride,
  LauncherSettings,
} from './types';

export interface ScanResult {
  games: GameEntry[];
  steamPath: string | null;
  epicCount: number;
  steamCount: number;
  customCount: number;
  hypeCount: number;
}

export interface PickFileResult {
  filePath: string;
  mediaUrl: string;
  fileName: string;
  dirPath: string;
}

export interface AuroraApi {
  scanGames: () => Promise<ScanResult>;
  getStorageOverview: () => Promise<import('./types').StorageOverview>;
  uninstallGame: (game: GameEntry) => Promise<{ ok: boolean; error?: string }>;
  getCachedFeeds: () => Promise<Record<string, GameMediaFeed>>;
  getMediaFeed: (game: GameEntry) => Promise<GameMediaFeed>;
  launchGame: (game: GameEntry) => Promise<{ ok: boolean; error?: string }>;
  installSteamGame: (appId: string) => Promise<{ ok: boolean; error?: string }>;
  openFolder: (folderPath: string) => Promise<{ ok: boolean; error?: string }>;
  createShortcut: (game: GameEntry) => Promise<{ ok: boolean; shortcutPath?: string; error?: string }>;
  setGameOverride: (gameId: string, override: Partial<GameOverride>) => Promise<GameOverride>;
  setPinnedIds: (ids: string[]) => Promise<string[]>;
  addCustomGame: (record: Omit<CustomGameRecord, 'id' | 'addedAt'> & { id?: string }) => Promise<CustomGameRecord[]>;
  removeCustomGame: (gameId: string) => Promise<void>;
  pickFile: (kind: 'exe' | 'image' | 'video' | 'media') => Promise<PickFileResult | null>;
  pickFolder: () => Promise<string | null>;
  getSettings: () => Promise<LauncherSettings>;
  updateSettings: (partial: Partial<LauncherSettings>) => Promise<LauncherSettings>;
  openExternal: (url: string) => Promise<void>;
  windowMinimize: () => Promise<void>;
  windowToggleMaximize: () => Promise<boolean>;
  windowClose: () => Promise<void>;
  windowQuit: () => Promise<void>;
  onRefreshRequested: (cb: () => void) => () => void;
  onPlaytimeUpdated: (
    cb: (payload: { gameId: string; playtimeMinutes: number; lastPlayed: number; running: boolean }) => void
  ) => () => void;
}

const api: AuroraApi = {
  scanGames: () => ipcRenderer.invoke('games:scan'),
  getStorageOverview: () => ipcRenderer.invoke('system:storage'),
  uninstallGame: (game) => ipcRenderer.invoke('games:uninstall', game),
  getCachedFeeds: () => ipcRenderer.invoke('games:getCachedFeeds'),
  getMediaFeed: (game) => ipcRenderer.invoke('games:getFeed', game),
  launchGame: (game) => ipcRenderer.invoke('games:launch', game),
  installSteamGame: (appId) => ipcRenderer.invoke('games:installSteam', appId),
  openFolder: (folderPath) => ipcRenderer.invoke('games:openFolder', folderPath),
  createShortcut: (game) => ipcRenderer.invoke('games:createShortcut', game),
  setGameOverride: (gameId, override) => ipcRenderer.invoke('games:setOverride', gameId, override),
  setPinnedIds: (ids) => ipcRenderer.invoke('games:setPinnedIds', ids),
  addCustomGame: (record) => ipcRenderer.invoke('games:addCustom', record),
  removeCustomGame: (gameId) => ipcRenderer.invoke('games:removeCustom', gameId),
  pickFile: (kind) => ipcRenderer.invoke('dialog:pickFile', kind),
  pickFolder: () => ipcRenderer.invoke('dialog:pickFolder'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  updateSettings: (partial) => ipcRenderer.invoke('settings:update', partial),
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),
  windowMinimize: () => ipcRenderer.invoke('window:minimize'),
  windowToggleMaximize: () => ipcRenderer.invoke('window:toggleMaximize'),
  windowClose: () => ipcRenderer.invoke('window:close'),
  windowQuit: () => ipcRenderer.invoke('window:quit'),
  onRefreshRequested: (cb) => {
    const listener = () => cb();
    ipcRenderer.on('tray:refresh', listener);
    return () => ipcRenderer.removeListener('tray:refresh', listener);
  },
  onPlaytimeUpdated: (cb) => {
    const listener = (
      _e: Electron.IpcRendererEvent,
      payload: { gameId: string; playtimeMinutes: number; lastPlayed: number; running: boolean }
    ) => cb(payload);
    ipcRenderer.on('games:playtimeUpdated', listener);
    return () => ipcRenderer.removeListener('games:playtimeUpdated', listener);
  },
};

contextBridge.exposeInMainWorld('auroraApi', api);
