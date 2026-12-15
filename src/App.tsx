import { normalizeColors } from '../electron/colorProfiles';
import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type HlsType from 'hls.js';
import {
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  FolderOpen,
  Image as ImageIcon,
  Info,
  Link2,
  Menu,
  Pause,
  Pin,
  PinOff,
  Play,
  Plus,
  ShoppingBag,
  Sparkles,
  Trash2,
  Users,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import type {
  ActiveOptimizationSessionInfo,
  CustomGameRecord,
  GameEntry,
  GameMediaFeed,
  GameOptimizationProfile,
  GameOverride,
  LauncherSettings,
  NewsItem,
  ScanResult,
  SystemOptimizationInfo,
} from './types';
import {
  formatBytes,
  formatPlaytime,
  getAmbientGradient,
  getCountdown,
  platformLabel,
} from './utils';
import {
  HoYoCloseIcon,
  HoYoHexSettingsIcon,
  HoYoMaximizeIcon,
  HoYoMinusIcon,
  HoYoStarLogo,
  PlatformBadgeIcon,
} from './components/PlatformIcons';
import { useGamepad } from './hooks/useGamepad';
import { Sidebar } from './components/Sidebar';
import { NewsWidget } from './components/NewsWidget';

const AllGamesOverlay = lazy(() =>
  import('./components/AllGamesOverlay').then((m) => ({ default: m.AllGamesOverlay }))
);
const AddCustomGameModal = lazy(() =>
  import('./components/Modals').then((m) => ({ default: m.AddCustomGameModal }))
);
const CustomizeGameModal = lazy(() =>
  import('./components/Modals').then((m) => ({ default: m.CustomizeGameModal }))
);
const GameDetailsModal = lazy(() =>
  import('./components/Modals').then((m) => ({ default: m.GameDetailsModal }))
);
const NewsReaderModal = lazy(() =>
  import('./components/Modals').then((m) => ({ default: m.NewsReaderModal }))
);
const SettingsModal = lazy(() =>
  import('./components/Modals').then((m) => ({ default: m.SettingsModal }))
);
const UninstallConfirmModal = lazy(() =>
  import('./components/Modals').then((m) => ({ default: m.UninstallConfirmModal }))
);
const GameOptimizerModal = lazy(() =>
  import('./components/GameOptimizerModal').then((m) => ({ default: m.GameOptimizerModal }))
);

const pad2 = (n: number) => String(n).padStart(2, '0');

/**
 * Isolated 1-second countdown widget so ticking NEVER re-renders the root App!
 * Automatically pauses when the window is hidden/minimized to tray.
 */
const HypeCountdownCard: React.FC<{
  releaseDateIso?: string;
  comingSoon?: boolean;
}> = React.memo(({ releaseDateIso, comingSoon }) => {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => {
      if (!document.hidden) setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const countdown = getCountdown(releaseDateIso, nowMs);
  if (!countdown) return null;
  const released = Boolean(countdown.released || comingSoon === false);

  return (
    <div className={`hype-countdown-card ${released ? 'released' : ''}`}>
      {released ? (
        <div className="countdown-live-ready">
          <Sparkles size={15} color="#FFD13B" />
          <span>JETZT VERFÜGBAR — BEREIT ZUM DOWNLOAD!</span>
        </div>
      ) : (
        <>
          <div className="countdown-header-row">
            <Clock size={12} color="#FFD13B" />
            <span>RELEASE-COUNTDOWN</span>
          </div>
          <div className="countdown-digits">
            <div className="cd-unit">
              <span className="cd-num">{pad2(countdown.days)}</span>
              <span className="cd-lbl">Tage</span>
            </div>
            <span className="cd-sep">:</span>
            <div className="cd-unit">
              <span className="cd-num">{pad2(countdown.hours)}</span>
              <span className="cd-lbl">Std</span>
            </div>
            <span className="cd-sep">:</span>
            <div className="cd-unit">
              <span className="cd-num">{pad2(countdown.minutes)}</span>
              <span className="cd-lbl">Min</span>
            </div>
            <span className="cd-sep">:</span>
            <div className="cd-unit">
              <span className="cd-num">{pad2(countdown.seconds)}</span>
              <span className="cd-lbl">Sek</span>
            </div>
          </div>
        </>
      )}
    </div>
  );
});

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

export const App: React.FC = () => {
  const [games, setGames] = useState<GameEntry[]>([]);
  const [scanMeta, setScanMeta] = useState<
    Pick<
      ScanResult,
      | 'steamPath'
      | 'heroicPath'
      | 'lutrisPath'
      | 'steamCount'
      | 'epicCount'
      | 'heroicCount'
      | 'lutrisCount'
      | 'robloxCount'
      | 'customCount'
      | 'hypeCount'
    >
  >({
    steamPath: null,
    heroicPath: null,
    lutrisPath: null,
    steamCount: 0,
    epicCount: 0,
    heroicCount: 0,
    lutrisCount: 0,
    robloxCount: 0,
    customCount: 0,
    hypeCount: 0,
  });
  const [settings, setSettings] = useState<LauncherSettings>(DEFAULT_SETTINGS);
  const [selectedGameId, setSelectedGameId] = useState<string | null>(null);
  const [scanning, setScanning] = useState(true);
  const [bootDone, setBootDone] = useState(false);
  const [bootFading, setBootFading] = useState(false);
  const [isMaximized, setIsMaximized] = useState(false);

  // Overlays & Modals
  const [allGamesOpen, setAllGamesOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [addCustomOpen, setAddCustomOpen] = useState(false);
  const [customizeGame, setCustomizeGame] = useState<GameEntry | null>(null);
  const [optimizerGame, setOptimizerGame] = useState<GameEntry | null>(null);
  const [systemOptInfo, setSystemOptInfo] = useState<SystemOptimizationInfo | null>(null);
  const [activeOptSessions, setActiveOptSessions] = useState<ActiveOptimizationSessionInfo[]>([]);
  const [detailsGame, setDetailsGame] = useState<GameEntry | null>(null);
  const [uninstallTarget, setUninstallTarget] = useState<GameEntry | null>(null);
  const [uninstalling, setUninstalling] = useState(false);
  const [activeNews, setActiveNews] = useState<NewsItem | null>(null);
  const [gameMenuOpen, setGameMenuOpen] = useState(false);

  // Instant-start cached feeds map + live refresh
  const [feedMap, setFeedMap] = useState<Record<string, GameMediaFeed>>({});
  const [feedLoading, setFeedLoading] = useState(false);
  const [launchingId, setLaunchingId] = useState<string | null>(null);
  const [runningGameIds, setRunningGameIds] = useState<Record<string, boolean>>({});
  const [toast, setToast] = useState<string | null>(null);

  // Background visuals
  const [heroStage, setHeroStage] = useState<'primary' | 'fallback' | 'gradient'>('primary');
  const [logoBroken, setLogoBroken] = useState(false);
  const [videoMuted, setVideoMuted] = useState(true);
  const [videoPaused, setVideoPaused] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  const [railTip, setRailTip] = useState<{ label: string; y: number } | null>(null);

  const heroCanvasRef = useRef<HTMLDivElement | null>(null);
  const parallaxRafRef = useRef<number>(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<HlsType | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2800);
  }, []);

  const loadLibrary = useCallback(
    async (announce = false) => {
      setScanning(true);
      try {
        const [res, loadedSettings, cachedFeeds] = await Promise.all([
          window.auroraApi.scanGames(),
          window.auroraApi.getSettings(),
          window.auroraApi.getCachedFeeds(),
        ]);
        if (cachedFeeds && Object.keys(cachedFeeds).length > 0) {
          setFeedMap((prev) => ({ ...cachedFeeds, ...prev }));
        }
        setGames(res.games);
        setRunningGameIds(Object.fromEntries(res.runningGameIds.map((id) => [id, true])));
        setScanMeta({
          steamPath: res.steamPath,
          heroicPath: res.heroicPath,
          lutrisPath: res.lutrisPath,
          steamCount: res.steamCount,
          epicCount: res.epicCount,
          heroicCount: res.heroicCount,
          lutrisCount: res.lutrisCount,
          robloxCount: res.robloxCount,
          customCount: res.customCount,
          hypeCount: res.hypeCount,
        });
        setSettings(loadedSettings);
        setVideoMuted(loadedSettings.muteVideo);

        setSelectedGameId((prev) => {
          if (prev && res.games.some((g) => g.id === prev)) return prev;
          if (
            loadedSettings.selectedGameId &&
            res.games.some((g) => g.id === loadedSettings.selectedGameId)
          ) {
            return loadedSettings.selectedGameId;
          }
          const firstPinned = res.games
            .filter((g) => g.pinned && !g.isHype)
            .sort((a, b) => a.pinIndex - b.pinIndex)[0];
          return firstPinned?.id ?? res.games[0]?.id ?? null;
        });

        if (announce) {
          showToast(`Bibliothek aktualisiert • ${res.games.length} Spiele in AuroraPlay`);
        }
      } finally {
        setScanning(false);
      }
    },
    [showToast]
  );

  useEffect(() => {
    void loadLibrary(false);
    const unsubRefresh = window.auroraApi.onRefreshRequested(() => {
      void loadLibrary(true);
    });
    const unsubPlaytime = window.auroraApi.onPlaytimeUpdated((payload) => {
      setRunningGameIds((prev) => {
        if (Boolean(prev[payload.gameId]) === payload.running) return prev;
        return { ...prev, [payload.gameId]: payload.running };
      });
      setGames((prev) =>
        prev.map((g) =>
          g.id === payload.gameId
            ? {
                ...g,
                playtimeMinutes: payload.playtimeMinutes,
                lastPlayed: payload.lastPlayed,
              }
            : g
        )
      );
    });
    const unsubOpt = window.auroraApi.onOptimizationSessionsChanged((sessions) => {
      setActiveOptSessions(sessions);
    });
    void window.auroraApi.getActiveOptimizationSessions().then(setActiveOptSessions);
    void window.auroraApi.getSystemOptimizationInfo(false).then(setSystemOptInfo).catch(() => {});
    return () => {
      unsubRefresh();
      unsubPlaytime();
      unsubOpt();
    };
  }, [loadLibrary]);

  useEffect(() => {
    if (!scanning && !bootDone) {
      const fadeT = window.setTimeout(() => setBootFading(true), 160);
      const doneT = window.setTimeout(() => setBootDone(true), 380);
      return () => {
        window.clearTimeout(fadeT);
        window.clearTimeout(doneT);
      };
    }
  }, [scanning, bootDone]);

  useEffect(() => {
    const onGlobalClick = () => setGameMenuOpen(false);
    window.addEventListener('click', onGlobalClick);
    return () => window.removeEventListener('click', onGlobalClick);
  }, []);

  const pinnedGames = useMemo(
    () => games.filter((g) => g.pinned && !g.isHype).sort((a, b) => a.pinIndex - b.pinIndex),
    [games]
  );

  const hypeGames = useMemo(() => games.filter((g) => g.isHype), [games]);

  const selectedGame = useMemo(
    () => games.find((g) => g.id === selectedGameId) ?? pinnedGames[0] ?? games[0] ?? null,
    [games, pinnedGames, selectedGameId]
  );

  const feed: GameMediaFeed | null = selectedGame ? feedMap[selectedGame.id] ?? null : null;

  useEffect(() => {
    if (!selectedGame) return;
    setHeroStage(
      selectedGame.heroUrl ? 'primary' : selectedGame.heroFallbackUrl ? 'fallback' : 'gradient'
    );
    setLogoBroken(!selectedGame.logoUrl);
    setVideoPaused(!settings.autoPlayVideo);
    setVideoReady(false);
    setVideoFailed(false);
    setGameMenuOpen(false);

    let cancelled = false;
    const hasCached = Boolean(feedMap[selectedGame.id]);
    if (!hasCached) setFeedLoading(true);
    window.auroraApi
      .getMediaFeed(selectedGame)
      .then((data) => {
        if (!cancelled) {
          setFeedMap((prev) => ({ ...prev, [selectedGame.id]: data }));
        }
      })
      .finally(() => {
        if (!cancelled) setFeedLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedGame?.id, selectedGame?.heroUrl, selectedGame?.logoUrl, selectedGame?.videoUrl, selectedGame?.newsFeedUrl]);

  const activeVideoUrl = useMemo(() => {
    if (!selectedGame) return undefined;
    if (selectedGame.videoUrl) return selectedGame.videoUrl;
    if (feed && feed.gameId === selectedGame.id && feed.autoVideoUrl) {
      return feed.autoVideoUrl;
    }
    return undefined;
  }, [selectedGame, feed]);

  const hasAnimatedBg = Boolean(activeVideoUrl && !videoFailed);

  // Instant-start dynamic HLS.js / native video setup
  useEffect(() => {
    const vid = videoRef.current;
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
    setVideoReady(false);
    setVideoFailed(false);

    if (!vid || !activeVideoUrl) return;

    let cancelled = false;
    const isHls = activeVideoUrl.toLowerCase().includes('.m3u8');

    if (isHls) {
      void import('hls.js').then(({ default: Hls }) => {
        if (cancelled || !videoRef.current) return;
        if (!Hls.isSupported()) {
          vid.src = activeVideoUrl;
          vid.load();
          if (!videoPaused && !document.hidden) void vid.play().catch(() => {});
          return;
        }
        const q = settings.videoQuality ?? 'high';
        const hls = new Hls({
          enableWorker: true,
          lowLatencyMode: false,
          startLevel: q === 'low' ? 0 : q === 'medium' ? 1 : -1,
          startFragPrefetch: true,
          abrEwmaDefaultEstimate: q === 'high' ? 14_000_000 : q === 'medium' ? 5_000_000 : 2_000_000,
          maxBufferLength: q === 'low' ? 10 : 18,
          capLevelToPlayerSize: q === 'auto' || q === 'medium',
        });
        hlsRef.current = hls;
        hls.loadSource(activeVideoUrl);
        hls.attachMedia(vid);
        hls.on(Hls.Events.MANIFEST_PARSED, (_evt, data) => {
          const levels = data?.levels ?? [];
          if (levels.length > 1) {
            if (q === 'low') {
              const lowIdx = levels.findIndex((l) => l.height >= 480);
              hls.autoLevelCapping = lowIdx >= 0 ? lowIdx : 0;
            } else if (q === 'medium') {
              let medIdx = 0;
              levels.forEach((l, i) => {
                if (l.height <= 720) medIdx = i;
              });
              hls.autoLevelCapping = medIdx;
            } else if (q === 'high') {
              hls.autoLevelCapping = -1;
              hls.nextLevel = levels.length - 1;
            }
          }
          if (!videoPaused && !document.hidden) {
            void vid.play().catch(() => {});
          }
        });
        hls.on(Hls.Events.ERROR, (_evt, data) => {
          if (data.fatal) {
            setVideoFailed(true);
            hls.destroy();
            hlsRef.current = null;
          }
        });
      });
    } else {
      vid.src = activeVideoUrl;
      vid.load();
      if (!videoPaused && !document.hidden) {
        void vid.play().catch(() => {});
      }
    }

    return () => {
      cancelled = true;
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      if (vid) {
        vid.pause();
        vid.removeAttribute('src');
        vid.load();
      }
    };
  }, [activeVideoUrl, settings.videoQuality]);

  const ecoModeActive = useMemo(
    () => activeOptSessions.some((s) => s.ecoMode),
    [activeOptSessions]
  );

  // Pause background video when user pauses, Eco-Mode is active, OR window is hidden/minimized (0% GPU decode while gaming!)
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || !activeVideoUrl) return;

    const syncPlayback = () => {
      if (videoPaused || document.hidden || allGamesOpen || ecoModeActive) {
        vid.pause();
      } else {
        void vid.play().catch(() => {});
      }
    };

    syncPlayback();
    document.addEventListener('visibilitychange', syncPlayback);
    return () => document.removeEventListener('visibilitychange', syncPlayback);
  }, [videoPaused, activeVideoUrl, allGamesOpen, ecoModeActive]);

  const isHypeReleased = useMemo(() => {
    if (!selectedGame?.isHype) return false;
    if (feed?.comingSoon === false) return true;
    const cd = getCountdown(selectedGame.releaseDateIso, Date.now());
    return Boolean(cd?.released);
  }, [selectedGame?.isHype, selectedGame?.releaseDateIso, feed?.comingSoon]);

  const handleSelectGame = useCallback((gameId: string) => {
    setSelectedGameId(gameId);
    setAllGamesOpen(false);
    void window.auroraApi.updateSettings({ selectedGameId: gameId });
  }, []);

  const handleLaunchGame = useCallback(async (game: GameEntry) => {
    if (game.isHype) {
      const cd = getCountdown(game.releaseDateIso, Date.now());
      if (game.appId && (cd?.released || feed?.comingSoon === false)) {
        setLaunchingId(game.id);
        showToast(`${game.name} wird über Steam heruntergeladen…`);
        await window.auroraApi.installSteamGame(game.appId);
        window.setTimeout(() => setLaunchingId(null), 2200);
        return;
      }
      if (game.storeUrl) {
        showToast(`${game.name} Store-Seite wird geöffnet…`);
        await window.auroraApi.openExternal(game.storeUrl);
      }
      return;
    }

    setLaunchingId(game.id);
    showToast(
      game.optimization
        ? `⚡ ${game.name} wird optimiert gestartet…`
        : `${game.name} wird gestartet…`
    );
    const res = await window.auroraApi.launchGame(game);
    if (!res.ok) {
      showToast(`Fehler beim Starten: ${res.error ?? 'Unbekannt'}`);
    }
    window.setTimeout(() => {
      setLaunchingId((curr) => (curr === game.id ? null : curr));
    }, 2600);
  }, [feed?.comingSoon, showToast]);

  // Optimistic in-memory pin update — instant UI feedback without triggering a full disk re-scan!
  const persistPins = useCallback(async (nextIds: string[]) => {
    const uniqueIds = Array.from(new Set(nextIds));
    const pinMap = new Map(uniqueIds.map((id, idx) => [id, idx]));
    setGames((prev) =>
      prev.map((g) => {
        if (g.isHype) return g;
        const idx = pinMap.get(g.id);
        return idx !== undefined
          ? { ...g, pinned: true, pinIndex: idx }
          : { ...g, pinned: false, pinIndex: 9999 };
      })
    );
    await window.auroraApi.setPinnedIds(uniqueIds);
  }, []);

  const handleTogglePin = async (gameId: string) => {
    const currentIds = pinnedGames.map((g) => g.id);
    if (currentIds.includes(gameId)) {
      await persistPins(currentIds.filter((id) => id !== gameId));
      showToast('Aus linker Leiste gelöst');
    } else {
      await persistPins([...currentIds, gameId]);
      showToast('An linke Leiste angepinnt');
    }
  };

  const handleMovePin = async (gameId: string, direction: 'up' | 'down') => {
    const ids = pinnedGames.map((g) => g.id);
    const idx = ids.indexOf(gameId);
    if (idx < 0) return;
    const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= ids.length) return;
    [ids[idx], ids[swapIdx]] = [ids[swapIdx], ids[idx]];
    await persistPins(ids);
  };

  const handleSaveOverride = async (gameId: string, override: Partial<GameOverride>) => {
    await window.auroraApi.setGameOverride(gameId, override);
    if (override.newsFeedUrl !== undefined || override.steamAppId !== undefined) {
      setFeedMap((prev) => {
        const next = { ...prev };
        delete next[gameId];
        return next;
      });
    }
    await loadLibrary(false);
    showToast('Darstellung gespeichert');
  };

  const handleAddCustomGame = async (record: Omit<CustomGameRecord, 'id' | 'addedAt'>) => {
    const list = await window.auroraApi.addCustomGame(record);
    const added = list[list.length - 1];
    await loadLibrary(false);
    if (added) handleSelectGame(added.id);
    showToast(`${record.name} wurde hinzugefügt`);
  };

  const handleConfirmUninstall = async () => {
    if (!uninstallTarget) return;
    setUninstalling(true);
    const targetName = uninstallTarget.name;
    const res = await window.auroraApi.uninstallGame(uninstallTarget);
    setUninstalling(false);
    setUninstallTarget(null);
    setGameMenuOpen(false);
    if (res.ok) {
      await loadLibrary(false);
      showToast(`${targetName} wurde deinstalliert`);
    } else {
      showToast(`Deinstallation fehlgeschlagen: ${res.error ?? ''}`);
    }
  };

  const handleUpdateSettings = async (partial: Partial<LauncherSettings>) => {
    const updated = await window.auroraApi.updateSettings(partial);
    setSettings(updated);
    if (typeof partial.muteVideo === 'boolean') setVideoMuted(partial.muteVideo);
    if (typeof partial.autoPlayVideo === 'boolean') setVideoPaused(!partial.autoPlayVideo);
  };

  const handleCreateShortcut = async (game: GameEntry) => {
    const res = await window.auroraApi.createShortcut(game);
    setGameMenuOpen(false);
    if (res.ok) {
      showToast(`Desktop-Verknüpfung für ${game.name} erstellt`);
    } else {
      showToast(`Verknüpfung fehlgeschlagen: ${res.error ?? ''}`);
    }
  };

  const handleOpenFolder = async (dir: string) => {
    const res = await window.auroraApi.openFolder(dir);
    if (!res.ok) {
      showToast(res.error ?? 'Ordner konnte nicht geöffnet werden');
    }
  };

  const sidebarCycleList = useMemo(() => [...pinnedGames, ...hypeGames], [pinnedGames, hypeGames]);

  useGamepad({
    enabled: settings.gamepadEnabled ?? true,
    onPrevGame: () => {
      if (sidebarCycleList.length === 0) return;
      const idx = sidebarCycleList.findIndex((g) => g.id === selectedGame?.id);
      const nextIdx = idx <= 0 ? sidebarCycleList.length - 1 : idx - 1;
      handleSelectGame(sidebarCycleList[nextIdx].id);
    },
    onNextGame: () => {
      if (sidebarCycleList.length === 0) return;
      const idx = sidebarCycleList.findIndex((g) => g.id === selectedGame?.id);
      const nextIdx = idx < 0 || idx >= sidebarCycleList.length - 1 ? 0 : idx + 1;
      handleSelectGame(sidebarCycleList[nextIdx].id);
    },
    onLaunch: () => {
      if (settingsOpen || customizeGame || addCustomOpen || activeNews || detailsGame) return;
      if (allGamesOpen) {
        setAllGamesOpen(false);
        return;
      }
      if (selectedGame) void handleLaunchGame(selectedGame);
    },
    onBack: () => {
      if (activeNews) setActiveNews(null);
      else if (detailsGame) setDetailsGame(null);
      else if (customizeGame) setCustomizeGame(null);
      else if (addCustomOpen) setAddCustomOpen(false);
      else if (settingsOpen) setSettingsOpen(false);
      else if (gameMenuOpen) setGameMenuOpen(false);
      else if (allGamesOpen) setAllGamesOpen(false);
    },
    onToggleAllGames: () => setAllGamesOpen((v) => !v),
    onToggleVideoPause: () => {
      if (hasAnimatedBg) setVideoPaused((p) => !p);
    },
    onOpenSettings: () => setSettingsOpen((v) => !v),
    onConnectedChange: (name) => {
      if (name) showToast(`Controller verbunden: ${name.split('(')[0].trim()}`);
    },
  });

  // Zero-React-re-render GPU-composited parallax via rAF + CSS custom properties
  const handleMouseMove = useCallback(
    (e: React.MouseEvent) => {
      if (!settings.parallaxEnabled || allGamesOpen) return;
      const el = heroCanvasRef.current;
      if (!el) return;
      const clientX = e.clientX;
      const clientY = e.clientY;
      if (parallaxRafRef.current) return;
      parallaxRafRef.current = window.requestAnimationFrame(() => {
        parallaxRafRef.current = 0;
        const nx = (clientX / window.innerWidth - 0.5) * -9;
        const ny = (clientY / window.innerHeight - 0.5) * -7;
        el.style.setProperty('--px', `${nx.toFixed(2)}px`);
        el.style.setProperty('--py', `${ny.toFixed(2)}px`);
      });
    },
    [settings.parallaxEnabled, allGamesOpen]
  );

  useEffect(() => {
    if (!settings.parallaxEnabled && heroCanvasRef.current) {
      heroCanvasRef.current.style.setProperty('--px', '0px');
      heroCanvasRef.current.style.setProperty('--py', '0px');
    }
    return () => {
      if (parallaxRafRef.current) {
        window.cancelAnimationFrame(parallaxRafRef.current);
        parallaxRafRef.current = 0;
      }
    };
  }, [settings.parallaxEnabled]);

  const liveHeroOverride =
    selectedGame &&
    feed &&
    feed.gameId === selectedGame.id &&
    feed.autoHeroUrl &&
    (selectedGame.platform === 'epic' ||
      selectedGame.platform === 'heroic' ||
      selectedGame.platform === 'lutris')
      ? feed.autoHeroUrl
      : undefined;

  const currentHeroSrc =
    heroStage === 'primary'
      ? liveHeroOverride || selectedGame?.heroUrl
      : heroStage === 'fallback'
        ? selectedGame?.heroFallbackUrl || selectedGame?.headerUrl
        : undefined;

  // IMPORTANT: When a game has an animated video & is NOT paused, go straight to video (never flash static image first!)
  const showStaticHero = Boolean(selectedGame && currentHeroSrc && (!hasAnimatedBg || videoPaused));

  return (
    <div
      className={`hoyo-shell ${isMaximized ? 'maximized' : ''}`}
      onMouseMove={handleMouseMove}
    >
      {/* 1. Full-Bleed Vivid Hero Background (Direct-to-Video for Animated Games!) */}
      <div
        ref={heroCanvasRef}
        className="hero-canvas"
        style={{
          background:
            hasAnimatedBg && !videoPaused
              ? '#0b0e15'
              : selectedGame
                ? getAmbientGradient(selectedGame.name)
                : '#0d1017',
        }}
      >
        {showStaticHero && (
          <img
            key={`img-${selectedGame!.id}-${heroStage}-${currentHeroSrc}`}
            src={currentHeroSrc}
            alt={selectedGame!.name}
            className="hero-media-layer"
            decoding="async"
            style={{
              ['--hero-scale' as string]: settings.parallaxEnabled ? '1.02' : '1.01',
            }}
            onError={() => {
              if (
                heroStage === 'primary' &&
                (selectedGame!.heroFallbackUrl || selectedGame!.headerUrl)
              ) {
                setHeroStage('fallback');
              } else {
                setHeroStage('gradient');
              }
            }}
          />
        )}

        {selectedGame && hasAnimatedBg && (
          <video
            ref={videoRef}
            className="hero-media-layer hero-video-layer"
            autoPlay={settings.autoPlayVideo}
            preload="auto"
            loop
            muted={videoMuted}
            playsInline
            onPlaying={() => setVideoReady(true)}
            onLoadedData={() => setVideoReady(true)}
            onError={() => setVideoFailed(true)}
            style={{
              opacity: videoReady && !videoPaused ? 1 : 0,
              filter:
                settings.videoVisual === 'vivid'
                  ? 'saturate(1.16) contrast(1.06)'
                  : settings.videoVisual === 'soft'
                    ? 'brightness(0.88) contrast(0.94) blur(0.6px)'
                    : 'none',
              ['--hero-scale' as string]: selectedGame.videoUrl ? '1.02' : '1.28',
            }}
          />
        )}
        <div className="hero-vignette-soft" />
      </div>

      {/* 2. Left Sleek Sidebar (Installed Games + Optional Upcoming/Hype Section) */}
      <Sidebar
        pinnedGames={pinnedGames}
        hypeGames={hypeGames}
        selectedGameId={selectedGame?.id ?? null}
        allGamesOpen={allGamesOpen}
        scanning={scanning}
        showPlatformBadges={settings.showPlatformBadges ?? true}
        onToggleAllGames={() => setAllGamesOpen((v) => !v)}
        onSelectGame={handleSelectGame}
        onAddCustomGame={() => setAddCustomOpen(true)}
        onRescan={() => void loadLibrary(true)}
        onLaunchGame={(g) => void handleLaunchGame(g)}
        onMovePin={(id, dir) => void handleMovePin(id, dir)}
        onUnpin={(id) => void handleTogglePin(id)}
        onCustomizeGame={(g) => setCustomizeGame(g)}
        onUninstallGame={(g) => setUninstallTarget(g)}
      />

      {/* 3. Invisible Drag Bar + Bare White Top-Right Controls */}
      <header
        className="hoyo-topbar"
        onDoubleClick={async () => {
          const m = await window.auroraApi.windowToggleMaximize();
          setIsMaximized(m);
        }}
      >
        <div className="window-controls">
          {hasAnimatedBg && !allGamesOpen && (
            <button
              className="win-bare-btn"
              title={videoMuted ? 'Hintergrund-Ton einschalten' : 'Hintergrund-Ton stumm schalten'}
              onClick={() => setVideoMuted((m) => !m)}
            >
              {videoMuted ? <VolumeX size={17} /> : <Volume2 size={17} />}
            </button>
          )}
          <button
            className="win-bare-btn"
            title="Launcher-Einstellungen"
            onClick={() => setSettingsOpen(true)}
            aria-label="Einstellungen"
          >
            <HoYoHexSettingsIcon size={18} />
          </button>
          <button
            className="win-bare-btn"
            title="Minimieren"
            onClick={() => void window.auroraApi.windowMinimize()}
            aria-label="Minimieren"
          >
            <HoYoMinusIcon size={18} />
          </button>
          <button
            className="win-bare-btn"
            title={isMaximized ? 'Vollbild verlassen' : 'Vollbild / Maximieren'}
            onClick={async () => {
              const m = await window.auroraApi.windowToggleMaximize();
              setIsMaximized(m);
            }}
            aria-label="Vollbild"
          >
            <HoYoMaximizeIcon size={15} maximized={isMaximized} />
          </button>
          <button
            className="win-bare-btn close-bare"
            title={settings.closeToTray ? 'In System-Tray minimieren' : 'Beenden'}
            onClick={() => void window.auroraApi.windowClose()}
            aria-label="Schließen"
          >
            <HoYoCloseIcon size={18} />
          </button>
        </div>
      </header>

      {/* 4. Main Showcase Stage */}
      {!allGamesOpen && (
        <main className="hoyo-stage">
          {selectedGame ? (
            <>
              {/* Upper-Left Hero Logo + Tagline + Highlights Pill + Conditional Play/Pause */}
              <div key={`logo-${selectedGame.id}`} className="game-hero-header">
                {selectedGame.isHype && (
                  <div className="hype-release-line">
                    <span>RELEASE • {feed?.releaseDateText || selectedGame.releaseLabel || 'Demnächst'}</span>
                  </div>
                )}

                {selectedGame.logoUrl && !logoBroken ? (
                  <img
                    src={selectedGame.logoUrl}
                    alt={selectedGame.name}
                    className="game-logo-img"
                    onError={() => setLogoBroken(true)}
                  />
                ) : (
                  <h1 className="game-title-fallback">{selectedGame.name}</h1>
                )}

                {(feed?.description || selectedGame.hypeTagline) && (
                  <p className="game-hero-tagline">
                    {feed?.description || selectedGame.hypeTagline}
                  </p>
                )}

                <div className="hero-action-pills">
                  <button
                    className="highlights-white-pill"
                    onClick={() => {
                      if (selectedGame.storeUrl) {
                        void window.auroraApi.openExternal(selectedGame.storeUrl);
                      } else {
                        setDetailsGame(selectedGame);
                      }
                    }}
                  >
                    <span>Versions-Highlights</span>
                  </button>

                  {hasAnimatedBg && (
                    <button
                      className="hero-pause-circle"
                      title={
                        videoPaused
                          ? 'Animierten Hintergrund abspielen'
                          : 'Animierten Hintergrund pausieren'
                      }
                      onClick={() => setVideoPaused((p) => !p)}
                    >
                      {videoPaused ? (
                        <Play size={14} fill="currentColor" style={{ marginLeft: 1 }} />
                      ) : (
                        <Pause size={14} fill="currentColor" />
                      )}
                    </button>
                  )}
                </div>
              </div>

              {/* Bottom-Left Unified Banner + News Card */}
              <NewsWidget
                feed={feed}
                loading={feedLoading}
                onSelectNews={(item) => setActiveNews(item)}
                onOpenExternal={(url) => void window.auroraApi.openExternal(url)}
              />

              {/* Right-Side Bare White Icon Rail */}
              <div className="hoyo-right-rail">
                <button
                  className="rail-bare-btn"
                  onClick={() => {
                    if (selectedGame.storeUrl) {
                      void window.auroraApi.openExternal(selectedGame.storeUrl);
                    } else {
                      setDetailsGame(selectedGame);
                    }
                  }}
                  onMouseEnter={(e) =>
                    setRailTip({
                      label: `${platformLabel(selectedGame.platform)} Seite öffnen`,
                      y: e.currentTarget.getBoundingClientRect().top + 18,
                    })
                  }
                  onMouseLeave={() => setRailTip(null)}
                  aria-label="Shopseite"
                >
                  <PlatformBadgeIcon platform={selectedGame.platform} size={20} />
                </button>

                {selectedGame.communityUrl && (
                  <button
                    className="rail-bare-btn"
                    onClick={() => void window.auroraApi.openExternal(selectedGame.communityUrl!)}
                    onMouseEnter={(e) =>
                      setRailTip({
                        label: 'Community & News',
                        y: e.currentTarget.getBoundingClientRect().top + 18,
                      })
                    }
                    onMouseLeave={() => setRailTip(null)}
                    aria-label="Community"
                  >
                    <Users size={20} />
                  </button>
                )}

                {selectedGame.storeUrl && (
                  <button
                    className="rail-bare-btn"
                    onClick={() => void window.auroraApi.openExternal(selectedGame.storeUrl!)}
                    onMouseEnter={(e) =>
                      setRailTip({
                        label: selectedGame.appId ? 'Steam Store' : 'Offizielle Webseite',
                        y: e.currentTarget.getBoundingClientRect().top + 18,
                      })
                    }
                    onMouseLeave={() => setRailTip(null)}
                    aria-label="Store"
                  >
                    <ShoppingBag size={19} />
                  </button>
                )}

                {!selectedGame.isHype && (
                  <button
                    className={`rail-bare-btn ${selectedGame.optimization ? 'opt-active' : ''}`}
                    onClick={() => setOptimizerGame(selectedGame)}
                    onMouseEnter={(e) =>
                      setRailTip({
                        label: selectedGame.optimization
                          ? 'Game Optimizer (Eigene Einstellungen aktiv)'
                          : 'Game Optimizer (AMD/NVIDIA & Overlay)',
                        y: e.currentTarget.getBoundingClientRect().top + 18,
                      })
                    }
                    onMouseLeave={() => setRailTip(null)}
                    aria-label="Game Optimizer"
                  >
                    <Zap size={19} />
                    {selectedGame.optimization && <span className="rail-opt-dot" />}
                  </button>
                )}

                <button
                  className="rail-bare-btn"
                  onClick={() => setCustomizeGame(selectedGame)}
                  onMouseEnter={(e) =>
                    setRailTip({
                      label: selectedGame.isHype
                        ? 'Hintergrund, Video & Countdown anpassen'
                        : 'Hintergrund & Video anpassen',
                      y: e.currentTarget.getBoundingClientRect().top + 18,
                    })
                  }
                  onMouseLeave={() => setRailTip(null)}
                  aria-label="Hintergrund anpassen"
                >
                  <ImageIcon size={19} />
                </button>

                {selectedGame.installDir && (
                  <button
                    className="rail-bare-btn"
                    onClick={() => void handleOpenFolder(selectedGame.installDir)}
                    onMouseEnter={(e) =>
                      setRailTip({
                        label: 'Spielordner öffnen',
                        y: e.currentTarget.getBoundingClientRect().top + 18,
                      })
                    }
                    onMouseLeave={() => setRailTip(null)}
                    aria-label="Spielordner öffnen"
                  >
                    <FolderOpen size={19} />
                  </button>
                )}

                <button
                  className="rail-bare-btn"
                  onClick={() => setDetailsGame(selectedGame)}
                  onMouseEnter={(e) =>
                    setRailTip({
                      label: 'Spieldetails & Infos',
                      y: e.currentTarget.getBoundingClientRect().top + 18,
                    })
                  }
                  onMouseLeave={() => setRailTip(null)}
                  aria-label="Spieldetails"
                >
                  <Info size={19} />
                </button>
              </div>

              {/* Bottom-Right Launch / Hype Countdown & Download Cluster */}
              <div className="hoyo-launch-cluster">
                {/* Isolated Live Release Countdown Widget for Hype Games */}
                {selectedGame.isHype && (
                  <HypeCountdownCard
                    releaseDateIso={selectedGame.releaseDateIso}
                    comingSoon={feed?.comingSoon}
                  />
                )}

                <div className="launch-btn-row" onClick={(e) => e.stopPropagation()}>
                  <button
                    className={`hoyo-start-btn ${launchingId === selectedGame.id ? 'launching' : ''}`}
                    onClick={() => void handleLaunchGame(selectedGame)}
                  >
                    <span className="start-btn-badge-circle">
                      {selectedGame.isHype ? (
                        isHypeReleased ? (
                          <Download size={16} strokeWidth={2.5} />
                        ) : (
                          <Sparkles size={15} />
                        )
                      ) : (
                        <Play size={15} fill="currentColor" style={{ marginLeft: 2 }} />
                      )}
                    </span>
                    <span className="start-btn-label">
                      {selectedGame.isHype
                        ? isHypeReleased
                          ? 'Spiel herunterladen'
                          : selectedGame.appId
                            ? 'Auf Steam vormerken'
                            : 'Vorregistrieren'
                        : launchingId === selectedGame.id
                          ? 'Wird gestartet…'
                          : runningGameIds[selectedGame.id]
                            ? 'Läuft gerade…'
                            : 'Spiel starten'}
                    </span>
                  </button>

                  <button
                    className={`hoyo-menu-circle-btn ${gameMenuOpen ? 'open' : ''}`}
                    onClick={() => setGameMenuOpen((v) => !v)}
                    aria-label="Spiel-Optionen"
                    title="Spiel-Optionen"
                  >
                    <Menu size={20} />
                  </button>

                  {gameMenuOpen && (
                    <div className="hoyo-popover-menu">
                      {selectedGame.isHype && selectedGame.appId && (
                        <button
                          className="popover-item"
                          onClick={async () => {
                            setGameMenuOpen(false);
                            showToast(`Steam-Download für ${selectedGame.name} wird gestartet…`);
                            await window.auroraApi.installSteamGame(selectedGame.appId!);
                          }}
                        >
                          <Download size={15} />
                          <span>Direkt über Steam installieren</span>
                        </button>
                      )}
                      {selectedGame.installDir && (
                        <button
                          className="popover-item"
                          onClick={() => {
                            setGameMenuOpen(false);
                            void handleOpenFolder(selectedGame.installDir);
                          }}
                        >
                          <FolderOpen size={15} />
                          <span>Spielordner öffnen</span>
                        </button>
                      )}
                      {!selectedGame.isHype && (
                        <button
                          className="popover-item"
                          onClick={() => {
                            setGameMenuOpen(false);
                            setOptimizerGame(selectedGame);
                          }}
                        >
                          <Zap size={15} color={selectedGame.optimization ? '#FFD13B' : undefined} />
                          <span style={{ flex: 1 }}>Game Optimizer (AMD/NVIDIA)</span>
                          {selectedGame.optimization && (
                            <span className="popover-opt-badge">ANGEPASST</span>
                          )}
                        </button>
                      )}
                      <button
                        className="popover-item"
                        onClick={() => {
                          setGameMenuOpen(false);
                          setCustomizeGame(selectedGame);
                        }}
                      >
                        <ImageIcon size={15} />
                        <span>
                          {selectedGame.isHype
                            ? 'Hintergrund, Video & Countdown'
                            : 'Hintergrund & Video anpassen'}
                        </span>
                      </button>
                      {!selectedGame.isHype && (
                        <button
                          className="popover-item"
                          onClick={() => void handleCreateShortcut(selectedGame)}
                        >
                          <Link2 size={15} />
                          <span>Desktop-Verknüpfung erstellen</span>
                        </button>
                      )}
                      <button
                        className="popover-item"
                        onClick={() => {
                          setGameMenuOpen(false);
                          setDetailsGame(selectedGame);
                        }}
                      >
                        <Info size={15} />
                        <span>Spieldetails & Infos</span>
                      </button>

                      {selectedGame.storeUrl && (
                        <button
                          className="popover-item"
                          onClick={() => {
                            setGameMenuOpen(false);
                            void window.auroraApi.openExternal(selectedGame.storeUrl!);
                          }}
                        >
                          <ExternalLink size={15} />
                          <span>Im Store öffnen</span>
                        </button>
                      )}

                      {!selectedGame.isHype && (
                        <>
                          <div className="popover-sep" />
                          <button
                            className="popover-item"
                            onClick={() => {
                              setGameMenuOpen(false);
                              void handleTogglePin(selectedGame.id);
                            }}
                          >
                            {selectedGame.pinned ? <PinOff size={15} /> : <Pin size={15} />}
                            <span>
                              {selectedGame.pinned ? 'Aus Leiste lösen' : 'An Leiste anpinnen'}
                            </span>
                          </button>
                          <button
                            className="popover-item danger"
                            onClick={() => {
                              setGameMenuOpen(false);
                              setUninstallTarget(selectedGame);
                            }}
                          >
                            <Trash2 size={15} />
                            <span>
                              {selectedGame.isCustom ? 'Aus Launcher entfernen' : 'Spiel deinstallieren'}
                            </span>
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>

                {/* Subtle Subtext Line Underneath Yellow Pill */}
                <div className="launch-subtext-line">
                  {selectedGame.isHype ? (
                    <>
                      <span>
                        {selectedGame.appId
                          ? 'Bereits auf Steam verfügbar?'
                          : `Release: ${feed?.releaseDateText || selectedGame.releaseLabel || 'Bald'}`}
                      </span>
                      {selectedGame.appId ? (
                        <button
                          className="launch-subtext-link"
                          onClick={async () => {
                            showToast(`Steam-Installation für ${selectedGame.name} wird geöffnet…`);
                            await window.auroraApi.installSteamGame(selectedGame.appId!);
                          }}
                        >
                          <span>Über Steam laden</span>
                        </button>
                      ) : (
                        <button
                          className="launch-subtext-link"
                          onClick={() => setCustomizeGame(selectedGame)}
                        >
                          <Sparkles size={11} />
                          <span>Countdown / Video anpassen</span>
                        </button>
                      )}
                    </>
                  ) : (
                    <>
                      <span>
                        {platformLabel(selectedGame.platform)}
                        {selectedGame.playtimeMinutes
                          ? ` • ${formatPlaytime(selectedGame.playtimeMinutes)}`
                          : ''}
                        {selectedGame.sizeBytes ? ` • ${formatBytes(selectedGame.sizeBytes)}` : ''}
                      </span>
                      <button
                        className={`launch-subtext-link ${selectedGame.optimization ? 'opt-on' : ''}`}
                        onClick={() => setOptimizerGame(selectedGame)}
                      >
                        <Zap size={11} />
                        <span>
                          {selectedGame.optimization ? 'Optimiert' : 'Optimieren'}
                        </span>
                      </button>
                      <span style={{ opacity: 0.4 }}>•</span>
                      <button
                        className="launch-subtext-link"
                        onClick={() => setCustomizeGame(selectedGame)}
                      >
                        <Sparkles size={11} />
                        <span>Anpassen</span>
                      </button>
                    </>
                  )}
                </div>
              </div>
            </>
          ) : (
            <div className="empty-stage">
              <HoYoStarLogo size={54} />
              <h2 style={{ margin: 0 }}>
                {scanning ? 'Suche nach Steam, Epic & Roblox…' : 'Noch keine Spiele gefunden'}
              </h2>
              <p style={{ margin: 0, color: 'rgba(255,255,255,0.6)', maxWidth: 420 }}>
                {scanning
                  ? 'Deine installierten Bibliotheken werden gerade eingelesen.'
                  : 'Füge eigene Spiele hinzu oder prüfe deine Bibliothekspfade in den Einstellungen.'}
              </p>
              {!scanning && (
                <button className="hoyo-btn-gold" onClick={() => setAddCustomOpen(true)}>
                  <Plus size={16} />
                  <span>Spiel hinzufügen</span>
                </button>
              )}
            </div>
          )}
        </main>
      )}

      {/* Right Rail Tooltip */}
      {railTip && !allGamesOpen && (
        <div
          className="floating-tooltip"
          style={{
            right: '58px',
            top: `${railTip.y}px`,
            transform: 'translateY(-50%)',
          }}
        >
          {railTip.label}
        </div>
      )}

      {/* 5. "Alle Spiele" Full Hub Overlay & 6. Modals (Lazy-Loaded) */}
      <Suspense fallback={null}>
        {allGamesOpen && (
          <AllGamesOverlay
            games={games}
            selectedGameId={selectedGame?.id ?? null}
            onClose={() => setAllGamesOpen(false)}
            onSelectGame={handleSelectGame}
            onLaunchGame={(g) => void handleLaunchGame(g)}
            onTogglePin={(id) => void handleTogglePin(id)}
            onAddCustomGame={() => setAddCustomOpen(true)}
          />
        )}

        {settingsOpen && (
          <SettingsModal
            games={games}
            selectedGameId={selectedGameId}
            settings={settings}
            scanMeta={scanMeta}
            onClose={() => setSettingsOpen(false)}
            onUpdateSettings={handleUpdateSettings}
            onRescan={() => loadLibrary(true)}
            onQuitApp={() => void window.auroraApi.windowQuit()}
          />
        )}

        {customizeGame && (
          <CustomizeGameModal
            game={customizeGame}
            onClose={() => setCustomizeGame(null)}
            onSave={handleSaveOverride}
          />
        )}

        {optimizerGame && (
          <GameOptimizerModal
            game={optimizerGame}
            systemInfo={systemOptInfo}
            onRefreshSystemInfo={async () => {
              const info = await window.auroraApi.getSystemOptimizationInfo(true);
              setSystemOptInfo(info);
              return info;
            }}
            onClose={() => setOptimizerGame(null)}
            onSaved={(gameId, savedProfile, summary) => {
              setGames((prev) =>
                prev.map((g) =>
                  g.id === gameId ? { ...g, optimization: savedProfile ?? undefined } : g
                )
              );
              showToast(
                summary.hasChanges
                  ? `⚡ Optimierungen für ${optimizerGame.name} gespeichert`
                  : `${optimizerGame.name} wieder auf Standard (unverändert)`
              );
            }}
          />
        )}

        {addCustomOpen && (
          <AddCustomGameModal
            onClose={() => setAddCustomOpen(false)}
            onAdd={handleAddCustomGame}
          />
        )}

        {activeNews && (
          <NewsReaderModal
            item={activeNews}
            onClose={() => setActiveNews(null)}
            onOpenExternal={(url) => void window.auroraApi.openExternal(url)}
          />
        )}

        {detailsGame && (
          <GameDetailsModal
            game={detailsGame}
            description={feed?.description}
            developer={feed?.developer}
            onClose={() => setDetailsGame(null)}
            onOpenFolder={(dir) => void handleOpenFolder(dir)}
          />
        )}

        {uninstallTarget && (
          <UninstallConfirmModal
            game={uninstallTarget}
            busy={uninstalling}
            onCancel={() => setUninstallTarget(null)}
            onConfirm={() => void handleConfirmUninstall()}
          />
        )}
      </Suspense>

      {/* 7. Toast Pill */}
      {toast && (
        <div className="hoyo-toast">
          <CheckCircle2 size={16} color="#FFD13B" />
          <span>{toast}</span>
        </div>
      )}

      {/* 8. Sleek AuroraPlay Startup Loading / Splash Screen */}
      {!bootDone && (
        <div className={`aurora-splash ${bootFading ? 'fading' : ''}`}>
          <div className="aurora-splash-glow" />
          <div className="aurora-splash-card">
            <img src="./auroraplay-icon.png" alt="AuroraPlay" className="aurora-splash-icon" />
            <div className="aurora-splash-title">AuroraPlay</div>
            <div className="aurora-splash-bar">
              <div className="aurora-splash-fill" />
            </div>
            <div className="aurora-splash-sub">
              {scanning ? 'Bibliotheken & Videos werden vorbereitet…' : 'Bereit'}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default App;
