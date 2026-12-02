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
  lastPlayed?: number; // unix seconds
  lastUpdated?: number;
  version?: string;
  // Media URLs (media:// or https:// or data:)
  heroUrl: string;
  heroFallbackUrl?: string;
  videoUrl?: string;
  logoUrl?: string;
  iconUrl: string;
  capsuleUrl: string;
  headerUrl?: string;
  // Links
  storeUrl?: string;
  communityUrl?: string;
  // Hype / Upcoming game fields
  isHype?: boolean;
  releaseDateIso?: string; // e.g. '2026-12-14T04:00:00+01:00'
  releaseLabel?: string; // e.g. '14. Dez. 2026'
  steamReleased?: boolean;
  isInstalled?: boolean;
  hypeTagline?: string;
  hypeDeveloper?: string;
  // User state
  pinned: boolean;
  pinIndex: number;
  isCustom?: boolean;
  accentColor?: string;
}

export type NewsCategory = 'events' | 'notices' | 'news';

export interface NewsItem {
  id: string;
  title: string;
  date: string; // DD.MM
  fullDate: string; // DD.MM.YYYY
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

export interface PlaytimeRecord {
  trackedMinutes: number;
  lastPlayed: number; // unix seconds
}

export interface StoreSchema {
  settings: LauncherSettings;
  pinnedIds: string[] | null;
  overrides: Record<string, GameOverride>;
  customGames: CustomGameRecord[];
  playtimeStats?: Record<string, PlaytimeRecord>;
}
