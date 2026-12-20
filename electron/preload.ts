import type { ColorStatus } from './colorProfiles';
import { contextBridge, ipcRenderer } from 'electron';
import type {
  ActiveOptimizationSessionInfo,
  CustomGameRecord,
  GameEntry,
  GameMediaFeed,
  GameOptimizationProfile,
  GameOverride,
  LauncherSettings,
  OverlaySettings,
  SystemOptimizationInfo,
} from './types';

export interface ScanResult {
  runningGameIds: string[];
  games: GameEntry[];
  steamPath: string | null;
  heroicPath: string | null;
  lutrisPath: string | null;
  epicCount: number;
  steamCount: number;
  heroicCount: number;
  lutrisCount: number;
  robloxCount: number;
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
  platform: string;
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
  getColorStatus: () => Promise<ColorStatus>;
  onColorStatus: (cb: (status: ColorStatus) => void) => () => void;
  mcpStatus: () => Promise<string>;
  toggleMcp: (enabled: boolean) => Promise<string>;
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
  getSystemOptimizationInfo: (forceRefresh?: boolean) => Promise<SystemOptimizationInfo>;
  getGameOptimization: (gameId: string) => Promise<GameOptimizationProfile>;
  saveGameOptimization: (
    game: GameEntry,
    profile: GameOptimizationProfile
  ) => Promise<{
    ok: boolean;
    profile: GameOptimizationProfile | null;
    hasChanges: boolean;
    appliedCount: number;
    actions: string[];
  }>;
  previewOverlay: (settings: OverlaySettings) => Promise<void>;
  getActiveOptimizationSessions: () => Promise<ActiveOptimizationSessionInfo[]>;
  onOptimizationSessionsChanged: (
    cb: (sessions: ActiveOptimizationSessionInfo[]) => void
  ) => () => void;
}

const api: AuroraApi = {
  platform: process.platform,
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
  getColorStatus: () => ipcRenderer.invoke('colors:status'),
  onColorStatus: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, status: ColorStatus) => cb(status);
    ipcRenderer.on('colors:changed', listener);
    return () => ipcRenderer.removeListener('colors:changed', listener);
  },
  mcpStatus: () => ipcRenderer.invoke('mcp:status'),
  toggleMcp: enabled => ipcRenderer.invoke('mcp:toggle', enabled),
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
  getSystemOptimizationInfo: (forceRefresh = false) =>
    ipcRenderer.invoke('optimizer:getSystemInfo', forceRefresh),
  getGameOptimization: (gameId) => ipcRenderer.invoke('optimizer:getProfile', gameId),
  saveGameOptimization: (game, profile) =>
    ipcRenderer.invoke('optimizer:saveProfile', game, profile),
  previewOverlay: (settings) => ipcRenderer.invoke('optimizer:previewOverlay', settings),
  getActiveOptimizationSessions: () => ipcRenderer.invoke('optimizer:getActiveSessions'),
  onOptimizationSessionsChanged: (cb) => {
    const listener = (
      _e: Electron.IpcRendererEvent,
      sessions: ActiveOptimizationSessionInfo[]
    ) => cb(sessions);
    ipcRenderer.on('optimizer:sessionsChanged', listener);
    return () => ipcRenderer.removeListener('optimizer:sessionsChanged', listener);
  },
};

contextBridge.exposeInMainWorld('auroraApi', api);
