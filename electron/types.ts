export type GamePlatform = 'steam' | 'epic' | 'heroic' | 'lutris' | 'roblox' | 'custom' | 'hype';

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
  newsFeedUrl?: string;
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
  optimization?: GameOptimizationProfile;
}

export type GpuVendor = 'amd' | 'nvidia' | 'intel' | 'unknown';
export type OptimizationPresetId = 'none' | 'esports' | 'balanced' | 'quality' | 'custom';
export type TriStateToggle = 'default' | 'on' | 'off';
export type OverlayMode = 'off' | 'aurora_hud' | 'amd_native';
export type OverlayPosition = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

export interface OverlaySettings {
  mode: OverlayMode;
  position: OverlayPosition;
  compact: boolean;
}

export interface AmdDriverProfile {
  antiLag: TriStateToggle;
  afmf: TriStateToggle;
  imageSharpening: TriStateToggle;
  sharpness: number; // 10 - 100 (%)
  enhancedSync: TriStateToggle;
  boost: TriStateToggle;
  boostMinRes: number; // 50 - 83 (%)
  chill: TriStateToggle;
  chillMinFps: number;
  chillMaxFps: number;
  frtcEnabled: TriStateToggle;
  frtcMaxFps: number;
  rsr: TriStateToggle;
}

export interface NvidiaDriverProfile {
  lowLatencyMode: 'default' | 'off' | 'on' | 'ultra';
  powerManagement: 'default' | 'optimal' | 'max_perf';
  maxFrameRate: number; // 0 = off
  vsyncMode: 'default' | 'off' | 'on' | 'fast';
  anisotropicFiltering: 'default' | 'off' | '4x' | '8x' | '16x';
}

export interface GameOptimizationProfile {
  preset: OptimizationPresetId;
  highPerfGpu: boolean;
  disableFullscreenOpt: boolean;
  highDpiOverride: boolean;
  autoPowerPlan: boolean;
  processPriority: 'normal' | 'above_normal' | 'high';
  launcherEcoMode: boolean;
  minimizeLauncherOnLaunch: boolean;
  launchFlags: string[];
  overlay: OverlaySettings;
  amd: AmdDriverProfile;
  nvidia: NvidiaDriverProfile;
  updatedAt?: number;
}

export interface SystemGpuFeatureSupport {
  antiLag: boolean;
  afmf: boolean;
  imageSharpening: boolean;
  enhancedSync: boolean;
  boost: boolean;
  chill: boolean;
  frtc: boolean;
  rsr: boolean;
  nvDrs: boolean;
}

export interface SystemGpuInfo {
  vendor: GpuVendor;
  name: string;
  driverVersion: string;
  vramMB: number;
  adlxAvailable: boolean;
  nvapiAvailable: boolean;
  supportedFeatures: SystemGpuFeatureSupport;
}

export interface SystemOptimizationInfo {
  gpu: SystemGpuInfo;
  cpuName: string;
  cpuCores: number;
  ramGB: number;
  refreshRateHz: number;
  gameModeEnabled: boolean;
  hagsEnabled: boolean;
  activePowerPlanName: string;
  hasHighPerfPowerPlan: boolean;
  platform?: string;
}

export interface ActiveOptimizationSessionInfo {
  gameId: string;
  gameName: string;
  preset: OptimizationPresetId;
  appliedActions: string[];
  ecoMode: boolean;
  startedAt: number;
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
  newsFeedUrl?: string;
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
  newsFeedUrl?: string;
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
  heroicBytes: number;
  lutrisBytes: number;
  robloxBytes: number;
  customBytes: number;
  systemAndAppsBytes: number;
}

export interface LauncherSettings {
  colors: import('./colorProfiles').ColorSettings;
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
  gameOptimizations?: Record<string, GameOptimizationProfile>;
}
