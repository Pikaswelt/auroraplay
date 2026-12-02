export type GamePlatform = 'steam' | 'epic' | 'custom' | 'hype';

export interface GameEntry {
  id: string;
  platform: GamePlatform;
  appId?: string;
  name: string;
  installDir: string;
  executablePath?: string;
  launchUri: string;
  launchArgs?: string;
  sizeBytes?: number;
  playtimeMinutes?: number;
  lastPlayed?: number;
  lastUpdated?: number;
  version?: string;
  heroUrl: string;
  heroFallbackUrl?: string;
  videoUrl?: string;
  logoUrl?: string;
  iconUrl: string;
  capsuleUrl: string;
  headerUrl?: string;
  storeUrl?: string;
  communityUrl?: string;
  isHype?: boolean;
  releaseDateIso?: string;
  releaseLabel?: string;
  steamReleased?: boolean;
  isInstalled?: boolean;
  hypeTagline?: string;
  hypeDeveloper?: string;
  pinned: boolean;
  pinIndex: number;
  isCustom?: boolean;
  accentColor?: string;
}

export type NewsCategory = 'events' | 'notices' | 'news';

export interface NewsItem {
  id: string;
  title: string;
  date: string;
  fullDate: string;
  timestamp: number;
  category: NewsCategory;
  summary: string;
  content: string;
  url: string;
  imageUrl?: string;
  author?: string;
}

export interface BannerSlide {
  id: string;
  title: string;
  subtitle?: string;
  imageUrl: string;
  url?: string;
  newsItemId?: string;
}

export interface GameMediaFeed {
  gameId: string;
  banners: BannerSlide[];
  news: NewsItem[];
  description?: string;
  genres?: string[];
  developer?: string;
  autoVideoUrl?: string;
  autoHeroUrl?: string;
  comingSoon?: boolean;
  releaseDateText?: string;
}

export interface GameOverride {
  customTitle?: string;
  heroUrl?: string;
  videoUrl?: string;
  logoUrl?: string;
  iconUrl?: string;
  capsuleUrl?: string;
  launchArgs?: string;
  storeUrl?: string;
  communityUrl?: string;
  releaseDateIso?: string;
  steamAppId?: string;
}

export interface CustomGameRecord {
  id: string;
  name: string;
  executablePath: string;
  installDir: string;
  launchArgs?: string;
  heroUrl?: string;
  videoUrl?: string;
  logoUrl?: string;
  iconUrl?: string;
  capsuleUrl?: string;
  storeUrl?: string;
  communityUrl?: string;
  addedAt: number;
}

export type VideoQualityPreset = 'auto' | 'high' | 'medium' | 'low';
export type VideoVisualPreset = 'vivid' | 'balanced' | 'soft';

export interface DriveStorageInfo {
  mount: string;
  label: string;
  totalBytes: number;
  freeBytes: number;
  usedBytes: number;
}

export interface StorageOverview {
  drives: DriveStorageInfo[];
  totalBytes: number;
  freeBytes: number;
  usedBytes: number;
  steamBytes: number;
  epicBytes: number;
  customBytes: number;
  systemAndAppsBytes: number;
}

export interface LauncherSettings {
  closeToTray: boolean;
  autoStart: boolean;
  hideSteamTools: boolean;
  autoPlayVideo: boolean;
  muteVideo: boolean;
  parallaxEnabled: boolean;
  showPlatformBadges: boolean;
  videoQuality: VideoQualityPreset;
  videoVisual: VideoVisualPreset;
  gamepadEnabled: boolean;
  selectedGameId: string | null;
  extraEpicDirs: string[];
}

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
  getStorageOverview: () => Promise<StorageOverview>;
  uninstallGame: (game: GameEntry) => Promise<{ ok: boolean; error?: string }>;
  getCachedFeeds: () => Promise<Record<string, GameMediaFeed>>;
  getMediaFeed: (game: GameEntry) => Promise<GameMediaFeed>;
  launchGame: (game: GameEntry) => Promise<{ ok: boolean; error?: string }>;
  installSteamGame: (appId: string) => Promise<{ ok: boolean; error?: string }>;
  openFolder: (folderPath: string) => Promise<{ ok: boolean; error?: string }>;
  createShortcut: (game: GameEntry) => Promise<{ ok: boolean; shortcutPath?: string; error?: string }>;
  setGameOverride: (gameId: string, override: Partial<GameOverride>) => Promise<GameOverride>;
  setPinnedIds: (ids: string[]) => Promise<string[]>;
  addCustomGame: (
    record: Omit<CustomGameRecord, 'id' | 'addedAt'> & { id?: string }
  ) => Promise<CustomGameRecord[]>;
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

declare global {
  interface Window {
    auroraApi: AuroraApi;
  }
}
