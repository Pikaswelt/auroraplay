import './GpuPanel.css';
import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Cpu,
  Eye,
  Flame,
  Gauge,
  Layers,
  Monitor,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sliders,
  Sparkles,
  Terminal,
  X,
  Zap,
} from 'lucide-react';
import type {
  GameEntry,
  GameOptimizationProfile,
  OptimizationPresetId,
  OverlayPosition,
  SystemOptimizationInfo,
  TriStateToggle,
} from '../types';

interface GameOptimizerModalProps {
  game: GameEntry;
  systemInfo: SystemOptimizationInfo | null;
  onRefreshSystemInfo: () => Promise<SystemOptimizationInfo>;
  onClose: () => void;
  onSaved: (
    gameId: string,
    profile: GameOptimizationProfile | null,
    summary: { hasChanges: boolean; appliedCount: number; actions: string[] }
  ) => void;
}

const LAUNCH_FLAG_PRESETS: Array<{ flag: string; label: string; desc: string }> = [
  { flag: '-dx12', label: 'DirectX 12', desc: 'Erzwingt DirectX 12 Renderer (z. B. Unreal Engine)' },
  { flag: '-dx11', label: 'DirectX 11', desc: 'Stabiler DX11-Fallback bei Rucklern unter DX12' },
  { flag: '-vulkan', label: 'Vulkan', desc: 'Vulkan-API aktivieren (sofern vom Spiel unterstützt)' },
  {
    flag: '-USEALLAVAILABLECORES',
    label: 'Alle CPU-Kerne',
    desc: 'Unreal-Engine-Flag für maximale Multi-Core-Auslastung',
  },
  { flag: '-high', label: 'Hohe Priorität', desc: 'Start-Flag für höhere CPU-Priorität (Source/UE)' },
  { flag: '-novid', label: 'Intro überspringen', desc: 'Überspringt Intro-Videos beim Spielstart' },
  { flag: '-fullscreen', label: 'Vollbild', desc: 'Startet direkt im exklusiven Vollbildmodus' },
  { flag: '-borderless', label: 'Randloses Fenster', desc: 'Schnelles Alt-Tab ohne Display-Reset' },
];

function createEmptyProfile(): GameOptimizationProfile {
  return {
    preset: 'none',
    highPerfGpu: false,
    disableFullscreenOpt: false,
    highDpiOverride: false,
    autoPowerPlan: false,
    processPriority: 'normal',
    launcherEcoMode: false,
    minimizeLauncherOnLaunch: false,
    launchFlags: [],
    overlay: {
      mode: 'off',
      position: 'top-left',
      compact: false,
    },
    amd: {
      antiLag: 'default',
      afmf: 'default',
      imageSharpening: 'default',
      sharpness: 70,
      enhancedSync: 'default',
      boost: 'default',
      boostMinRes: 83,
      chill: 'default',
      chillMinFps: 60,
      chillMaxFps: 144,
      frtcEnabled: 'default',
      frtcMaxFps: 144,
      rsr: 'default',
    },
    nvidia: {
      lowLatencyMode: 'default',
      powerManagement: 'default',
      maxFrameRate: 0,
      vsyncMode: 'default',
      anisotropicFiltering: 'default',
    },
  };
}

function countActiveChanges(p: GameOptimizationProfile | null): number {
  if (!p) return 0;
  let c = 0;
  if (p.highPerfGpu) c++;
  if (p.disableFullscreenOpt) c++;
  if (p.highDpiOverride) c++;
  if (p.autoPowerPlan) c++;
  if (p.processPriority !== 'normal') c++;
  if (p.launcherEcoMode) c++;
  if (p.minimizeLauncherOnLaunch) c++;
  if (p.launchFlags.length > 0) c += p.launchFlags.length;
  if (p.overlay.mode !== 'off') c++;

  if (p.amd.antiLag !== 'default') c++;
  if (p.amd.afmf !== 'default') c++;
  if (p.amd.imageSharpening !== 'default') c++;
  if (p.amd.enhancedSync !== 'default') c++;
  if (p.amd.boost !== 'default') c++;
  if (p.amd.chill !== 'default') c++;
  if (p.amd.frtcEnabled !== 'default') c++;
  if (p.amd.rsr !== 'default') c++;

  if (p.nvidia.lowLatencyMode !== 'default') c++;
  if (p.nvidia.powerManagement !== 'default') c++;
  if (p.nvidia.maxFrameRate > 0) c++;
  if (p.nvidia.vsyncMode !== 'default') c++;
  if (p.nvidia.anisotropicFiltering !== 'default') c++;
  return c;
}

function createPresetProfile(
  preset: OptimizationPresetId,
  base: GameOptimizationProfile,
  sys: SystemOptimizationInfo | null
): GameOptimizationProfile {
  if (preset === 'none') {
    return createEmptyProfile();
  }

  const hz = sys?.refreshRateHz && sys.refreshRateHz >= 60 ? sys.refreshRateHz : 144;
  const afmfSupported = sys?.gpu.supportedFeatures.afmf ?? false;
  const isNvidia = sys?.gpu.vendor === 'nvidia' && sys.gpu.nvapiAvailable;
  const isAmd = sys?.gpu.vendor === 'amd' && sys.gpu.adlxAvailable;

  if (preset === 'esports') {
    return {
      ...base,
      preset: 'esports',
      highPerfGpu: true,
      disableFullscreenOpt: true,
      highDpiOverride: true,
      autoPowerPlan: true,
      processPriority: 'above_normal',
      launcherEcoMode: true,
      minimizeLauncherOnLaunch: false,
      amd: isAmd
        ? {
            ...base.amd,
            antiLag: 'on',
            afmf: 'off',
            imageSharpening: 'on',
            sharpness: 60,
            enhancedSync: 'on',
            boost: 'default',
            chill: 'default',
            frtcEnabled: 'default',
            rsr: 'default',
          }
        : base.amd,
      nvidia: isNvidia
        ? {
            ...base.nvidia,
            lowLatencyMode: 'ultra',
            powerManagement: 'max_perf',
            maxFrameRate: 0,
            vsyncMode: 'off',
            anisotropicFiltering: 'default',
          }
        : base.nvidia,
    };
  }

  if (preset === 'quality') {
    return {
      ...base,
      preset: 'quality',
      highPerfGpu: true,
      disableFullscreenOpt: false,
      highDpiOverride: false,
      autoPowerPlan: true,
      processPriority: 'above_normal',
      launcherEcoMode: true,
      minimizeLauncherOnLaunch: false,
      amd: isAmd
        ? {
            ...base.amd,
            antiLag: 'on',
            afmf: afmfSupported ? 'on' : 'default',
            imageSharpening: 'on',
            sharpness: 80,
            enhancedSync: 'default',
            boost: 'default',
            chill: 'default',
            frtcEnabled: 'default',
            rsr: 'default',
          }
        : base.amd,
      nvidia: isNvidia
        ? {
            ...base.nvidia,
            lowLatencyMode: 'on',
            powerManagement: 'max_perf',
            maxFrameRate: 0,
            vsyncMode: 'default',
            anisotropicFiltering: '16x',
          }
        : base.nvidia,
    };
  }

  // balanced
  return {
    ...base,
    preset: 'balanced',
    highPerfGpu: true,
    disableFullscreenOpt: false,
    highDpiOverride: false,
    autoPowerPlan: true,
    processPriority: 'above_normal',
    launcherEcoMode: true,
    minimizeLauncherOnLaunch: false,
    amd: isAmd
      ? {
          ...base.amd,
          antiLag: 'on',
          afmf: 'default',
          imageSharpening: 'on',
          sharpness: 70,
          enhancedSync: 'default',
          boost: 'default',
          chill: 'default',
          frtcEnabled: 'default',
          frtcMaxFps: hz,
          rsr: 'default',
        }
      : base.amd,
    nvidia: isNvidia
      ? {
          ...base.nvidia,
          lowLatencyMode: 'on',
          powerManagement: 'max_perf',
          maxFrameRate: 0,
          vsyncMode: 'default',
          anisotropicFiltering: 'default',
        }
      : base.nvidia,
  };
}

const TriStateControl: React.FC<{
  value: TriStateToggle;
  disabled?: boolean;
  onChange: (v: TriStateToggle) => void;
}> = ({ value, disabled, onChange }) => (
  <div className="opt-tri">
    {(
      [
        ['default', 'Standard'],
        ['on', 'Ein'],
        ['off', 'Aus'],
      ] as const
    ).map(([val, lbl]) => (
      <button
        key={val}
        disabled={disabled && val !== 'default'}
        className={`opt-tri-btn ${value === val ? `active ${val}` : ''}`}
        onClick={() => onChange(val)}
      >
        {lbl}
      </button>
    ))}
  </div>
);

type Brand = 'amd' | 'nvidia';

function GpuIcon({ brand }: { brand: Brand }) {
  return <svg width="26" height="22" viewBox="0 0 32 24" fill="currentColor" aria-hidden="true">
    {brand === 'amd' ? <path d="M6 2h22v20l-6-6V8H12zM4 22V10l6 6 1-1v1h6l6 6z" /> :
      <g><path fillRule="evenodd" d="M0 12Q15-6 32 12Q15 30 0 12M5 12Q15 0 27 12Q15 24 5 12" /><circle cx="16" cy="12" r="4.3" /></g>}
  </svg>;
}

export const GameOptimizerModal: React.FC<GameOptimizerModalProps> = ({
  game,
  systemInfo,
  onRefreshSystemInfo,
  onClose,
  onSaved,
}) => {
  const isLinux = window.auroraApi.platform === 'linux';
  const [profile, setProfile] = useState<GameOptimizationProfile | null>(null);
  const [sys, setSys] = useState<SystemOptimizationInfo | null>(systemInfo);
  const [tab, setTab] = useState<'overlay' | 'amd' | 'nvidia' | 'windows' | 'flags' | 'system'>(
    () => {
      if (systemInfo?.gpu.vendor === 'amd' && systemInfo.gpu.adlxAvailable) return 'amd';
      if (systemInfo?.gpu.vendor === 'nvidia' && systemInfo.gpu.nvapiAvailable) return 'nvidia';
      return 'overlay';
    }
  );
  const [saving, setSaving] = useState(false);
  const [refreshingSys, setRefreshingSys] = useState(false);
  const [previewingHud, setPreviewingHud] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void window.auroraApi.getGameOptimization(game.id).then((loaded) => {
      if (!cancelled) setProfile(loaded);
    });
    if (!sys) {
      setRefreshingSys(true);
      void onRefreshSystemInfo()
        .then((info) => {
          if (!cancelled) {
            setSys(info);
            if (info.gpu.vendor === 'amd' && info.gpu.adlxAvailable) setTab('amd');
            else if (info.gpu.vendor === 'nvidia' && info.gpu.nvapiAvailable) setTab('nvidia');
          }
        })
        .finally(() => {
          if (!cancelled) setRefreshingSys(false);
        });
    }
    return () => {
      cancelled = true;
    };
  }, [game.id]);

  const changeCount = useMemo(() => countActiveChanges(profile), [profile]);

  const updateProfile = (patch: Partial<GameOptimizationProfile>) => {
    setProfile((prev) => {
      if (!prev) return prev;
      const next: GameOptimizationProfile = { ...prev, ...patch };
      next.preset = countActiveChanges(next) === 0 ? 'none' : 'custom';
      return next;
    });
  };

  const updateOverlay = (patch: Partial<GameOptimizationProfile['overlay']>) => {
    setProfile((prev) => {
      if (!prev) return prev;
      const next: GameOptimizationProfile = {
        ...prev,
        overlay: { ...prev.overlay, ...patch },
      };
      next.preset = countActiveChanges(next) === 0 ? 'none' : 'custom';
      return next;
    });
  };

  const updateAmd = (patch: Partial<GameOptimizationProfile['amd']>) => {
    if (!available('amd')) return;
    setProfile((prev) => {
      if (!prev) return prev;
      const nextAmd = { ...prev.amd, ...patch };
      // Mirror AMD Adrenalin mutual-exclusion rules cleanly
      if (patch.antiLag === 'on') {
        if (nextAmd.chill === 'on') nextAmd.chill = 'default';
        if (nextAmd.boost === 'on') nextAmd.boost = 'default';
      } else if (patch.chill === 'on') {
        if (nextAmd.antiLag === 'on') nextAmd.antiLag = 'default';
        if (nextAmd.boost === 'on') nextAmd.boost = 'default';
        if (nextAmd.frtcEnabled === 'on') nextAmd.frtcEnabled = 'default';
      } else if (patch.boost === 'on') {
        if (nextAmd.antiLag === 'on') nextAmd.antiLag = 'default';
        if (nextAmd.chill === 'on') nextAmd.chill = 'default';
      } else if (patch.frtcEnabled === 'on') {
        if (nextAmd.chill === 'on') nextAmd.chill = 'default';
      }
      const next: GameOptimizationProfile = { ...prev, amd: nextAmd };
      next.preset = countActiveChanges(next) === 0 ? 'none' : 'custom';
      return next;
    });
  };

  const updateNvidia = (patch: Partial<GameOptimizationProfile['nvidia']>) => {
    if (!available('nvidia')) return;
    setProfile((prev) => {
      if (!prev) return prev;
      const next: GameOptimizationProfile = {
        ...prev,
        nvidia: { ...prev.nvidia, ...patch },
      };
      next.preset = countActiveChanges(next) === 0 ? 'none' : 'custom';
      return next;
    });
  };

  const toggleFlag = (flag: string) => {
    if (!profile) return;
    const exists = profile.launchFlags.includes(flag);
    let next = exists
      ? profile.launchFlags.filter((f) => f !== flag)
      : [...profile.launchFlags, flag];
    if (!exists && ['-dx12', '-dx11', '-vulkan'].includes(flag)) {
      next = next.filter((f) => f === flag || !['-dx12', '-dx11', '-vulkan'].includes(f));
    }
    if (!exists && ['-fullscreen', '-borderless'].includes(flag)) {
      next = next.filter((f) => f === flag || !['-fullscreen', '-borderless'].includes(f));
    }
    updateProfile({ launchFlags: next });
  };

  const handleApplyPreset = (preset: OptimizationPresetId) => {
    if (!profile || preview) return;
    const next = createPresetProfile(preset, profile, sys);
    if (sys?.gpu.vendor === 'amd' && sys.gpu.adlxAvailable) {
      const features = sys.gpu.supportedFeatures;
      if (!features.antiLag) next.amd.antiLag = 'default';
      if (!features.imageSharpening) next.amd.imageSharpening = 'default';
      if (!features.enhancedSync) next.amd.enhancedSync = 'default';
      if (!features.afmf) next.amd.afmf = 'default';
    }
    setProfile(next);
  };

  const handleSave = async () => {
    if (!profile || preview) return;
    setSaving(true);
    try {
      const res = await window.auroraApi.saveGameOptimization(game, profile);
      onSaved(game.id, res.profile, {
        hasChanges: res.hasChanges,
        appliedCount: res.appliedCount,
        actions: res.actions,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleRefreshHardware = async () => {
    setRefreshingSys(true);
    try {
      const info = await onRefreshSystemInfo();
      setSys(info);
    } finally {
      setRefreshingSys(false);
    }
  };

  const handlePreviewHud = async () => {
    if (!profile) return;
    setPreviewingHud(true);
    try {
      await window.auroraApi.previewOverlay({
        ...profile.overlay,
        mode: 'aurora_hud',
      });
      window.setTimeout(() => setPreviewingHud(false), 6000);
    } catch {
      setPreviewingHud(false);
    }
  };

  const sup = sys?.gpu.supportedFeatures;
  const vendor = sys?.gpu.vendor ?? 'unknown';
  const available = (brand: Brand) => vendor === brand &&
    Boolean(brand === 'amd' ? sys?.gpu.adlxAvailable : sys?.gpu.nvapiAvailable);
  const gpuTab = tab === 'amd' || tab === 'nvidia' ? tab : null;
  const preview = gpuTab !== null && !available(gpuTab);
  const vramGB = sys?.gpu.vramMB ? (sys.gpu.vramMB / 1024).toFixed(1) : null;

  return (
    <div className="hoyo-modal-backdrop" onClick={onClose}>
      <div className="hoyo-modal optimizer-modal" data-brand={gpuTab ?? vendor} onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
            <div className="opt-header-icon">
              <Zap size={18} color="#FFD13B" />
            </div>
            <div style={{ minWidth: 0 }}>
              <h3 className="modal-title" style={{ gap: 8 }}>
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  Game Optimizer — {game.name}
                </span>
              </h3>
              <div className="opt-gpu-subline">
                {sys ? (
                  <>
                    <span className={`opt-vendor-dot ${vendor}`} />
                    <span>
                      {sys.gpu.name}
                      {vramGB ? ` • ${vramGB} GB VRAM` : ''}
                      {sys.gpu.adlxAvailable
                        ? ' • AMD ADLX bereit'
                        : sys.gpu.nvapiAvailable
                          ? ' • NVIDIA NVAPI DRS bereit'
                          : ''}
                    </span>
                  </>
                ) : (
                  <span>Erkenne GPU & Treiber-Features…</span>
                )}
              </div>
            </div>
          </div>
          <button className="modal-close-btn" onClick={onClose}>
            <X size={17} />
          </button>
        </div>

        {/* Clean Zero-Footprint Preset & Change Summary Bar (NO master on/off switch!) */}
        {profile && (
          <div className={`opt-master-bar ${changeCount > 0 ? 'active' : ''}`}>
            <div className="opt-master-top">
              <div>
                <div className="setting-label" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span>
                    {changeCount === 0
                      ? 'Standard (Keine Änderungen aktiv)'
                      : `${changeCount} ${changeCount === 1 ? 'Anpassung' : 'Anpassungen'} für dieses Spiel`}
                  </span>
                </div>
                <div className="setting-desc">
                  {changeCount === 0
                    ? 'Solange nichts geändert wird, greift AuroraPlay bei diesem Spiel überhaupt nicht ein.'
                    : 'Greift automatisch sobald das Spiel läuft — auch wenn es über Steam, Epic oder den Desktop gestartet wird.'}
                </div>
              </div>
              {changeCount > 0 && (
                <button
                  className="hoyo-btn-secondary"
                  style={{ height: 32, fontSize: 12, padding: '0 12px', flexShrink: 0 }}
                  onClick={() => handleApplyPreset('none')}
                >
                  <RotateCcw size={13} />
                  <span>Alles auf Standard</span>
                </button>
              )}
            </div>

            <fieldset disabled={preview} className="opt-preset-row gpu-presets">
              <span className="opt-preset-caption">Schnell-Preset:</span>
              <button
                className={`opt-preset-btn ${changeCount === 0 ? 'active' : ''}`}
                onClick={() => handleApplyPreset('none')}
              >
                <span>Standard (Unverändert)</span>
              </button>
              <button
                className={`opt-preset-btn ${profile.preset === 'esports' ? 'active' : ''}`}
                onClick={() => handleApplyPreset('esports')}
              >
                <Flame size={13} />
                <span>Esports / Max FPS</span>
              </button>
              <button
                className={`opt-preset-btn ${profile.preset === 'balanced' ? 'active' : ''}`}
                onClick={() => handleApplyPreset('balanced')}
              >
                <Gauge size={13} />
                <span>Ausbalanciert</span>
              </button>
              <button
                className={`opt-preset-btn ${profile.preset === 'quality' ? 'active' : ''}`}
                onClick={() => handleApplyPreset('quality')}
              >
                <Sparkles size={13} />
                <span>Qualität / Smooth</span>
              </button>
            </fieldset>
          </div>
        )}

        {/* Two-Column Body */}
        {!profile ? (
          <div className="modal-body" style={{ display: 'flex', justifyContent: 'center', padding: 48 }}>
            <span style={{ color: 'rgba(255,255,255,0.6)', fontSize: 13.5 }}>
              Lade Spiel-Profil…
            </span>
          </div>
        ) : (
          <div className="settings-layout opt-layout">
            <div className="settings-nav">
              {(['amd', 'nvidia'] as const).map(brand => (
                <button key={brand} className="gpu-nav" data-brand={brand}
                  aria-pressed={tab === brand} onClick={() => setTab(brand)}>
                  <GpuIcon brand={brand} />
                  <span>{brand === 'amd' ? 'AMD Radeon' : 'NVIDIA GeForce'}
                    <small>{available(brand) ? 'Aktive GPU' : 'Vorschau'}</small>
                  </span>
                </button>
              ))}
              <button
                className={`settings-nav-btn ${tab === 'overlay' ? 'active' : ''}`}
                onClick={() => setTab('overlay')}
              >
                <Layers size={15} />
                <span>FPS-Overlay</span>
                {profile.overlay.mode !== 'off' && <span className="opt-nav-count">1</span>}
              </button>
              <button
                className={`settings-nav-btn ${tab === 'windows' ? 'active' : ''}`}
                onClick={() => setTab('windows')}
              >
                <Sliders size={15} />
                <span>{isLinux ? 'System & Boost' : 'Windows & Boost'}</span>
              </button>
              <button
                className={`settings-nav-btn ${tab === 'flags' ? 'active' : ''}`}
                onClick={() => setTab('flags')}
              >
                <Terminal size={15} />
                <span>Startparameter</span>
                {profile.launchFlags.length > 0 && (
                  <span className="opt-nav-count">{profile.launchFlags.length}</span>
                )}
              </button>
              <button
                className={`settings-nav-btn ${tab === 'system' ? 'active' : ''}`}
                onClick={() => setTab('system')}
              >
                <Activity size={15} />
                <span>System-Check</span>
              </button>
            </div>

            <div key={tab} className="settings-pane modal-scroll">
              {gpuTab && (
                <header className="gpu-hero">
                  <div className="gpu-status">
                    <GpuIcon brand={gpuTab} />
                    {preview ? 'Vorschau' : gpuTab === 'amd' ? 'ADLX aktiv' : 'NVAPI aktiv'}
                  </div>
                  <strong>{gpuTab === 'amd' ? 'AMD Radeon' : 'NVIDIA GeForce'}</strong>
                  <span>{!sys ? 'GPU wird geprüft …' : vendor !== gpuTab
                    ? 'Keine passende GPU aktiv. Die Einstellungen sind gesperrt.'
                    : preview ? 'Treiberschnittstelle nicht verfügbar.'
                    : gpuTab === 'amd' ? 'Änderungen gelten während des Spiels.' : 'Änderungen gelten für dieses Spielprofil.'}</span>
                </header>
              )}
              {/* TAB: PERFORMANCE OVERLAY (FPS & TELEMETRIE WIE IM SCREENSHOT!) */}
              {tab === 'overlay' && (
                <>
                  <div className="opt-info-banner neutral">
                    <Layers size={16} color="#FFD13B" />
                    <div>
                      <strong>In-Game Performance- & FPS-Overlay (pro Spiel)</strong>
                      <div style={{ fontSize: 11.5, opacity: 0.85, marginTop: 2 }}>
                        Zeigt FPS, Frame Time, 99th% FPS, GPU-Auslastung/Takt/Watt/Temp/Hotspot/Voltage/VRAM, CPU & RAM — startet automatisch sobald dieses Spiel erkannt wird und blendet sich beim Beenden wieder aus.
                      </div>
                    </div>
                  </div>

                  <div className="setting-card-col">
                    <div>
                      <div className="setting-label">Overlay-Modus für dieses Spiel</div>
                      <div className="setting-desc">
                        Wähle zwischen dem AuroraPlay Live-HUD (ADLX/NVIDIA-Telemetrie, frei positionierbar) oder dem originalen AMD Adrenalin Metrics Overlay (auch im exklusiven Vollbild).
                      </div>
                    </div>
                    <div className="opt-segmented">
                      <button
                        className={`opt-seg-btn ${profile.overlay.mode === 'off' ? 'active' : ''}`}
                        onClick={() => updateOverlay({ mode: 'off' })}
                      >
                        Aus (Standard)
                      </button>
                      <button
                        className={`opt-seg-btn ${profile.overlay.mode === 'aurora_hud' ? 'active' : ''}`}
                        onClick={() => updateOverlay({ mode: 'aurora_hud' })}
                      >
                        AuroraPlay Live-HUD
                      </button>
                      {vendor === 'amd' && (
                        <button
                          className={`opt-seg-btn ${profile.overlay.mode === 'amd_native' ? 'active' : ''}`}
                          onClick={() => updateOverlay({ mode: 'amd_native' })}
                        >
                          AMD Adrenalin Overlay
                        </button>
                      )}
                    </div>
                  </div>

                  {profile.overlay.mode === 'aurora_hud' && (
                    <>
                      <div className="setting-card-col">
                        <div>
                          <div className="setting-label">Position auf dem Bildschirm</div>
                          <div className="setting-desc">
                            Klickdurchlässig (blockiert keine Mausklicks im Spiel). Funktioniert ideal in Randlos-Vollbild & Fenster.
                          </div>
                        </div>
                        <div className="opt-segmented">
                          {(
                            [
                              ['top-left', 'Oben links'],
                              ['top-right', 'Oben rechts'],
                              ['bottom-left', 'Unten links'],
                              ['bottom-right', 'Unten rechts'],
                            ] as Array<[OverlayPosition, string]>
                          ).map(([pos, lbl]) => (
                            <button
                              key={pos}
                              className={`opt-seg-btn ${profile.overlay.position === pos ? 'active' : ''}`}
                              onClick={() => updateOverlay({ position: pos })}
                            >
                              {lbl}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="setting-card">
                        <div>
                          <div className="setting-label">Kompakt-Ansicht</div>
                          <div className="setting-desc">
                            Aus = volle Telemetrie (FPS, Avg/Frame Time, 99th%, GPU Util/Clk/Watt/Temp/Hotspot/Voltage/VRAM, CPU, RAM). Ein = nur FPS, Frame Time, GPU, CPU & RAM.
                          </div>
                        </div>
                        <button
                          className={`hoyo-switch ${profile.overlay.compact ? 'on' : ''}`}
                          onClick={() => updateOverlay({ compact: !profile.overlay.compact })}
                        />
                      </div>

                      <div className="setting-card">
                        <div>
                          <div className="setting-label">Live-Vorschau auf dem Bildschirm</div>
                          <div className="setting-desc">
                            Blendet das AuroraPlay Live-HUD mit echten Live-Sensordaten für 6 Sekunden ein.
                          </div>
                        </div>
                        <button
                          className="hoyo-btn-secondary"
                          style={{ height: 34, fontSize: 12.5, padding: '0 14px' }}
                          disabled={previewingHud}
                          onClick={() => void handlePreviewHud()}
                        >
                          <Eye size={14} />
                          <span>{previewingHud ? 'Vorschau läuft…' : '6 Sek. testen'}</span>
                        </button>
                      </div>
                    </>
                  )}

                  {profile.overlay.mode === 'amd_native' && (
                    <div className="opt-info-banner amd">
                      <ShieldCheck size={16} />
                      <div>
                        <strong>Original AMD Adrenalin Performance-Overlay (Ctrl+Shift+O)</strong>
                        <div style={{ fontSize: 11.5, opacity: 0.85, marginTop: 2 }}>
                          Aktiviert beim Erkennen dieses Spiels automatisch dein konfiguriertes AMD-Adrenalin-Metrik-Overlay (auch in exklusivem Vollbild) und schaltet es beim Beenden wieder ab.
                        </div>
                      </div>
                    </div>
                  )}
                </>
              )}

              {/* TAB 1: AMD RADEON (ADLX — SELECTIVE TRI-STATE) */}
              {tab === 'amd' && (
                <fieldset className="gpu-controls" disabled={preview} aria-label="Treiberoptionen">
                  <div className="setting-card">
                    <div>
                      <div className="setting-label">
                        Radeon Anti-Lag
                        {sup && !sup.antiLag && sys?.gpu.adlxAvailable && (
                          <span className="opt-unavail-tag">Nicht unterstützt</span>
                        )}
                      </div>
                      <div className="setting-desc">
                        Reduziert Eingabelatenz in GPU-limitierten Szenen.
                      </div>
                    </div>
                    <TriStateControl
                      value={profile.amd.antiLag}
                      disabled={Boolean(sys?.gpu.adlxAvailable && !sup?.antiLag)}
                      onChange={(v) => updateAmd({ antiLag: v })}
                    />
                  </div>

                  {/* AFMF */}
                  <div className="setting-card">
                    <div>
                      <div className="setting-label">
                        AMD Fluid Motion Frames (AFMF)
                        <span className="opt-feature-tag">Frame Gen</span>
                        {sup && !sup.afmf && sys?.gpu.adlxAvailable && (
                          <span className="opt-unavail-tag">Nicht unterstützt</span>
                        )}
                      </div>
                      <div className="setting-desc">
                        Treiberbasierte Frame-Generation für spürbar flüssigere FPS in DX11/DX12-Spielen.
                      </div>
                    </div>
                    <TriStateControl
                      value={profile.amd.afmf}
                      disabled={Boolean(sys?.gpu.adlxAvailable && !sup?.afmf)}
                      onChange={(v) => updateAmd({ afmf: v })}
                    />
                  </div>

                  {/* Radeon Image Sharpening */}
                  <div className="setting-card-col">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 14 }}>
                      <div>
                        <div className="setting-label">Radeon Image Sharpening (RIS)</div>
                        <div className="setting-desc">
                          Kontrastadaptives Nachschärfen für gestochen scharfe Texturen.
                        </div>
                      </div>
                      <TriStateControl
                        value={profile.amd.imageSharpening}
                        disabled={Boolean(sys?.gpu.adlxAvailable && !sup?.imageSharpening)}
                        onChange={(v) => updateAmd({ imageSharpening: v })}
                      />
                    </div>
                    {sup?.imageSharpening && profile.amd.imageSharpening === 'on' && (
                      <div className="opt-slider-row">
                        <span>Schärfegrad</span>
                        <input
                          type="range"
                          min={10}
                          max={100}
                          step={10}
                          value={profile.amd.sharpness}
                          onChange={(e) => updateAmd({ sharpness: Number(e.target.value) })}
                        />
                        <strong>{profile.amd.sharpness} %</strong>
                      </div>
                    )}
                  </div>

                  {/* Enhanced Sync */}
                  <div className="setting-card">
                    <div>
                      <div className="setting-label">Radeon Enhanced Sync</div>
                      <div className="setting-desc">
                        Minimiert Screen-Tearing oberhalb deiner Monitor-Hz bei geringer Latenz.
                      </div>
                    </div>
                    <TriStateControl
                      value={profile.amd.enhancedSync}
                      disabled={Boolean(sys?.gpu.adlxAvailable && !sup?.enhancedSync)}
                      onChange={(v) => updateAmd({ enhancedSync: v })}
                    />
                  </div>

                  {/* FRTC (FPS Cap) */}
                  <div className="setting-card-col">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 14 }}>
                      <div>
                        <div className="setting-label">Frame Rate Target Control (FPS-Limit)</div>
                        <div className="setting-desc">
                          Konstante Frametimes, weniger Stromverbrauch & leisere Lüfter.
                        </div>
                      </div>
                      <TriStateControl
                        value={profile.amd.frtcEnabled}
                        disabled={Boolean(sys?.gpu.adlxAvailable && !sup?.frtc)}
                        onChange={(v) => updateAmd({ frtcEnabled: v })}
                      />
                    </div>
                    {sup?.frtc && profile.amd.frtcEnabled === 'on' && (
                      <div className="opt-slider-row">
                        <span>Max. FPS</span>
                        <input
                          type="range"
                          min={30}
                          max={300}
                          step={5}
                          value={profile.amd.frtcMaxFps}
                          onChange={(e) => updateAmd({ frtcMaxFps: Number(e.target.value) })}
                        />
                        <strong>{profile.amd.frtcMaxFps} FPS</strong>
                      </div>
                    )}
                  </div>

                  {/* Radeon Boost */}
                  <div className="setting-card-col">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 14 }}>
                      <div>
                        <div className="setting-label">Radeon Boost</div>
                        <div className="setting-desc">
                          Dynamische Auflösung bei schnellen Kamerabewegungen für extra FPS.
                        </div>
                      </div>
                      <TriStateControl
                        value={profile.amd.boost}
                        disabled={Boolean(sys?.gpu.adlxAvailable && !sup?.boost)}
                        onChange={(v) => updateAmd({ boost: v })}
                      />
                    </div>
                    {sup?.boost && profile.amd.boost === 'on' && (
                      <div className="opt-slider-row">
                        <span>Min. Auflösung</span>
                        <input
                          type="range"
                          min={50}
                          max={83}
                          step={1}
                          value={profile.amd.boostMinRes}
                          onChange={(e) => updateAmd({ boostMinRes: Number(e.target.value) })}
                        />
                        <strong>{profile.amd.boostMinRes} %</strong>
                      </div>
                    )}
                  </div>

                  {/* Radeon Chill */}
                  <div className="setting-card-col">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 14 }}>
                      <div>
                        <div className="setting-label">Radeon Chill</div>
                        <div className="setting-desc">
                          Regelt FPS dynamisch zwischen Min/Max-Bereich (kühler & stromsparend).
                        </div>
                      </div>
                      <TriStateControl
                        value={profile.amd.chill}
                        disabled={Boolean(sys?.gpu.adlxAvailable && !sup?.chill)}
                        onChange={(v) => updateAmd({ chill: v })}
                      />
                    </div>
                    {sup?.chill && profile.amd.chill === 'on' && (
                      <>
                        <div className="opt-slider-row">
                          <span>Min. FPS</span>
                          <input
                            type="range"
                            min={30}
                            max={profile.amd.chillMaxFps}
                            step={5}
                            value={profile.amd.chillMinFps}
                            onChange={(e) => updateAmd({ chillMinFps: Number(e.target.value) })}
                          />
                          <strong>{profile.amd.chillMinFps} FPS</strong>
                        </div>
                        <div className="opt-slider-row">
                          <span>Max. FPS</span>
                          <input
                            type="range"
                            min={profile.amd.chillMinFps}
                            max={300}
                            step={5}
                            value={profile.amd.chillMaxFps}
                            onChange={(e) => updateAmd({ chillMaxFps: Number(e.target.value) })}
                          />
                          <strong>{profile.amd.chillMaxFps} FPS</strong>
                        </div>
                      </>
                    )}
                  </div>

                  {/* RSR */}
                  <div className="setting-card">
                    <div>
                      <div className="setting-label">
                        Radeon Super Resolution (RSR)
                        {sup && !sup.rsr && sys?.gpu.adlxAvailable && (
                          <span className="opt-unavail-tag">Aktuell nicht unterstützt</span>
                        )}
                      </div>
                      <div className="setting-desc">
                        Treiber-Upscaling für Spiele ohne eingebautes FSR.
                      </div>
                    </div>
                    <TriStateControl
                      value={profile.amd.rsr}
                      disabled={Boolean(sys?.gpu.adlxAvailable && !sup?.rsr)}
                      onChange={(v) => updateAmd({ rsr: v })}
                    />
                  </div>
                </fieldset>
              )}

              {/* TAB 2: NVIDIA GEFORCE (NVAPI DRS) */}
              {tab === 'nvidia' && (
                <fieldset className="gpu-controls" disabled={preview} aria-label="Treiberoptionen">
                  <div className="setting-card-col">
                    <div>
                      <div className="setting-label">Low Latency Mode</div>
                      <div className="setting-desc">
                        Verringert die Warteschlange vorgerenderter Frames für direktere Steuerung.
                      </div>
                    </div>
                    <div className="opt-segmented">
                      {(
                        [
                          ['default', 'Standard'],
                          ['off', 'Aus'],
                          ['on', 'Ein'],
                          ['ultra', 'Ultra'],
                        ] as const
                      ).map(([val, lbl]) => (
                        <button
                          key={val}
                          className={`opt-seg-btn ${profile.nvidia.lowLatencyMode === val ? 'active' : ''}`}
                          onClick={() => updateNvidia({ lowLatencyMode: val })}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="setting-card-col">
                    <div>
                      <div className="setting-label">Energieverwaltungsmodus</div>
                      <div className="setting-desc">
                        Verhindert unnötiges Heruntertakten der GPU in anspruchsvollen Spielen.
                      </div>
                    </div>
                    <div className="opt-segmented">
                      {(
                        [
                          ['default', 'Standard'],
                          ['optimal', 'Optimal'],
                          ['max_perf', 'Maximale Leistung'],
                        ] as const
                      ).map(([val, lbl]) => (
                        <button
                          key={val}
                          className={`opt-seg-btn ${profile.nvidia.powerManagement === val ? 'active' : ''}`}
                          onClick={() => updateNvidia({ powerManagement: val })}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="setting-card-col">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div>
                        <div className="setting-label">Max Frame Rate (FPS-Limit)</div>
                        <div className="setting-desc">
                          0 = Standard / kein Limit. Ideal 3 FPS unter Monitor-Hz bei G-SYNC.
                        </div>
                      </div>
                      <strong style={{ color: '#FFD13B', fontSize: 13 }}>
                        {profile.nvidia.maxFrameRate > 0 ? `${profile.nvidia.maxFrameRate} FPS` : 'Standard'}
                      </strong>
                    </div>
                    <div className="opt-slider-row">
                      <span>Limit</span>
                      <input
                        type="range"
                        min={0}
                        max={300}
                        step={5}
                        value={profile.nvidia.maxFrameRate}
                        onChange={(e) => updateNvidia({ maxFrameRate: Number(e.target.value) })}
                      />
                      <strong>{profile.nvidia.maxFrameRate === 0 ? 'Aus' : profile.nvidia.maxFrameRate}</strong>
                    </div>
                  </div>

                  <div className="setting-card-col">
                    <div>
                      <div className="setting-label">Vertikale Synchronisierung (V-Sync)</div>
                      <div className="setting-desc">
                        Überschreibt V-Sync gezielt für dieses Spiel.
                      </div>
                    </div>
                    <div className="opt-segmented">
                      {(
                        [
                          ['default', 'Standard'],
                          ['off', 'Aus'],
                          ['on', 'Ein'],
                          ['fast', 'Schnell (Fast)'],
                        ] as const
                      ).map(([val, lbl]) => (
                        <button
                          key={val}
                          className={`opt-seg-btn ${profile.nvidia.vsyncMode === val ? 'active' : ''}`}
                          onClick={() => updateNvidia({ vsyncMode: val })}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="setting-card-col">
                    <div>
                      <div className="setting-label">Anisotrope Filterung</div>
                      <div className="setting-desc">
                        Schärfere Texturen auf schrägen Flächen wie Böden und Straßen.
                      </div>
                    </div>
                    <div className="opt-segmented">
                      {(
                        [
                          ['default', 'Standard'],
                          ['off', 'Aus'],
                          ['4x', '4×'],
                          ['8x', '8×'],
                          ['16x', '16×'],
                        ] as const
                      ).map(([val, lbl]) => (
                        <button
                          key={val}
                          className={`opt-seg-btn ${profile.nvidia.anisotropicFiltering === val ? 'active' : ''}`}
                          onClick={() => updateNvidia({ anisotropicFiltering: val })}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>
                </fieldset>
              )}

              {/* TAB 3: WINDOWS & ALLGEMEINE OPTIMIERUNGEN */}
              {tab === 'windows' && (
                <>
                  <div className="setting-card">
                    <div>
                      <div className="setting-label">Windows Hochleistungs-GPU erzwingen</div>
                      <div className="setting-desc">
                        Trägt die Spiel-.exe in Windows DirectX-Grafikeinstellungen auf „Hohe Leistung“ ein (ohne Admin-Rechte).
                      </div>
                    </div>
                    <button
                      className={`hoyo-switch ${profile.highPerfGpu ? 'on' : ''}`}
                      onClick={() => updateProfile({ highPerfGpu: !profile.highPerfGpu })}
                    />
                  </div>

                  <div className="setting-card">
                    <div>
                      <div className="setting-label">AuroraPlay Zero-Overhead (Eco-Modus)</div>
                      <div className="setting-desc">
                        Pausiert Hintergrundvideos & Effekte in AuroraPlay solange dieses Spiel läuft (~0 % GPU-Last).
                      </div>
                    </div>
                    <button
                      className={`hoyo-switch ${profile.launcherEcoMode ? 'on' : ''}`}
                      onClick={() => updateProfile({ launcherEcoMode: !profile.launcherEcoMode })}
                    />
                  </div>

                  <div className="setting-card">
                    <div>
                      <div className="setting-label">Auto-Energieplan (Höchstleistung)</div>
                      <div className="setting-desc">
                        Wechselt automatisch auf Höchst-/Ultimative Leistung sobald das Spiel läuft und stellt danach wieder her.
                      </div>
                    </div>
                    <button
                      className={`hoyo-switch ${profile.autoPowerPlan ? 'on' : ''}`}
                      onClick={() => updateProfile({ autoPowerPlan: !profile.autoPowerPlan })}
                    />
                  </div>

                  <div className="setting-card">
                    <div>
                      <div className="setting-label">Vollbildoptimierungen deaktivieren</div>
                      <div className="setting-desc">
                        Kann Frame-Pacing & Input-Lag in älteren DX11- oder Vollbild-Spielen verbessern.
                      </div>
                    </div>
                    <button
                      className={`hoyo-switch ${profile.disableFullscreenOpt ? 'on' : ''}`}
                      onClick={() =>
                        updateProfile({ disableFullscreenOpt: !profile.disableFullscreenOpt })
                      }
                    />
                  </div>

                  <div className="setting-card">
                    <div>
                      <div className="setting-label">High-DPI-Skalierung durch Anwendung</div>
                      <div className="setting-desc">
                        Verhindert unscharfe Darstellung bei Windows-Skalierung (125 % / 150 %).
                      </div>
                    </div>
                    <button
                      className={`hoyo-switch ${profile.highDpiOverride ? 'on' : ''}`}
                      onClick={() => updateProfile({ highDpiOverride: !profile.highDpiOverride })}
                    />
                  </div>

                  <div className="setting-card-col">
                    <div>
                      <div className="setting-label">CPU-Prozesspriorität beim Spielen</div>
                      <div className="setting-desc">
                        Gibt dem Spiel mehr CPU-Zeit. Geschützte Kernel-Anti-Cheat-Spiele werden automatisch übersprungen.
                      </div>
                    </div>
                    <div className="opt-segmented">
                      {(
                        [
                          ['normal', 'Standard'],
                          ['above_normal', 'Höher als normal'],
                          ['high', 'Hoch'],
                        ] as const
                      ).map(([val, lbl]) => (
                        <button
                          key={val}
                          className={`opt-seg-btn ${profile.processPriority === val ? 'active' : ''}`}
                          onClick={() => updateProfile({ processPriority: val })}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="setting-card">
                    <div>
                      <div className="setting-label">AuroraPlay beim Spielstart minimieren</div>
                      <div className="setting-desc">
                        Minimiert das Launcher-Fenster automatisch, sobald du das Spiel über AuroraPlay startest.
                      </div>
                    </div>
                    <button
                      className={`hoyo-switch ${profile.minimizeLauncherOnLaunch ? 'on' : ''}`}
                      onClick={() =>
                        updateProfile({
                          minimizeLauncherOnLaunch: !profile.minimizeLauncherOnLaunch,
                        })
                      }
                    />
                  </div>
                </>
              )}

              {/* TAB 4: STARTPARAMETER */}
              {tab === 'flags' && (
                <>
                  <div className="opt-info-banner neutral">
                    <Terminal size={16} />
                    <div>
                      <strong>Engine- & DirectX-Startparameter</strong>
                      <div style={{ fontSize: 11.5, opacity: 0.85, marginTop: 2 }}>
                        Wird beim direkten .exe-Start automatisch an das Spiel übergeben.
                      </div>
                    </div>
                  </div>

                  <div className="opt-flags-grid">
                    {LAUNCH_FLAG_PRESETS.map((item) => {
                      const active = profile.launchFlags.includes(item.flag);
                      return (
                        <button
                          key={item.flag}
                          className={`opt-flag-card ${active ? 'active' : ''}`}
                          onClick={() => toggleFlag(item.flag)}
                        >
                          <div className="opt-flag-head">
                            <code>{item.flag}</code>
                            <span>{item.label}</span>
                          </div>
                          <div className="opt-flag-desc">{item.desc}</div>
                        </button>
                      );
                    })}
                  </div>

                  <div className="setting-card-col">
                    <div className="setting-label">Aktive Startparameter-Vorschau</div>
                    <div className="opt-code-preview">
                      {profile.launchFlags.length > 0
                        ? profile.launchFlags.join(' ')
                        : '(Keine zusätzlichen Flags ausgewählt)'}
                    </div>
                  </div>
                </>
              )}

              {/* TAB 5: SYSTEM-CHECK */}
              {tab === 'system' && (
                <>
                  <div className="setting-card" style={{ justifyContent: 'space-between' }}>
                    <div>
                      <div className="setting-label">
                        {isLinux ? 'Hardware & Linux-Gaming-Status' : 'Hardware & Windows-Gaming-Status'}
                      </div>
                      <div className="setting-desc">
                        Erkannte Komponenten & System-Status. Spiele werden auch automatisch erkannt, wenn sie außerhalb von AuroraPlay gestartet werden.
                      </div>
                    </div>
                    <button
                      className="hoyo-btn-secondary"
                      style={{ height: 32, fontSize: 12 }}
                      disabled={refreshingSys}
                      onClick={() => void handleRefreshHardware()}
                    >
                      <RefreshCw size={13} className={refreshingSys ? 'spin-icon' : ''} />
                      <span>Neu prüfen</span>
                    </button>
                  </div>

                  {sys ? (
                    <div className="opt-sys-grid">
                      <div className="opt-sys-tile">
                        <Monitor size={16} color="#FFD13B" />
                        <div className="opt-sys-lbl">Grafikkarte (GPU)</div>
                        <div className="opt-sys-val">{sys.gpu.name}</div>
                        <div className="opt-sys-sub">
                          Treiber {sys.gpu.driverVersion}
                          {vramGB ? ` • ${vramGB} GB VRAM` : ''}
                        </div>
                      </div>

                      <div className="opt-sys-tile">
                        <Cpu size={16} color="#FFD13B" />
                        <div className="opt-sys-lbl">Prozessor & RAM</div>
                        <div className="opt-sys-val">{sys.cpuName}</div>
                        <div className="opt-sys-sub">
                          {sys.cpuCores} Kerne • {sys.ramGB} GB RAM • {sys.refreshRateHz} Hz Monitor
                        </div>
                      </div>

                      <div className="opt-sys-tile">
                        <CheckCircle2
                          size={16}
                          color={sys.gameModeEnabled ? '#4ade80' : '#f59e0b'}
                        />
                        <div className="opt-sys-lbl">
                          {isLinux ? 'Feral GameMode' : 'Windows Spielmodus'}
                        </div>
                        <div className="opt-sys-val">
                          {sys.gameModeEnabled ? (isLinux ? 'Installiert' : 'Aktiviert') : (isLinux ? 'Nicht installiert' : 'Deaktiviert')}
                        </div>
                        <div className="opt-sys-sub">Priorisiert Spiele gegen Hintergrund-Tasks</div>
                      </div>

                      <div className="opt-sys-tile">
                        <CheckCircle2
                          size={16}
                          color={(isLinux ? sys.hasHighPerfPowerPlan : sys.hagsEnabled) ? '#4ade80' : '#94a3b8'}
                        />
                        <div className="opt-sys-lbl">
                          {isLinux ? 'Energieprofil' : 'GPU-Hardwarebeschleunigung (HAGS)'}
                        </div>
                        <div className="opt-sys-val">
                          {isLinux
                            ? sys.activePowerPlanName
                            : sys.hagsEnabled
                              ? 'Aktiviert'
                              : 'Aus / Standard'}
                        </div>
                        <div className="opt-sys-sub">
                          {isLinux
                            ? sys.hasHighPerfPowerPlan
                              ? 'Performance-Profil verfügbar (powerprofilesctl)'
                              : 'power-profiles-daemon optional'
                            : `Aktiver Energieplan: ${sys.activePowerPlanName}`}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="setting-card">
                      <div className="setting-desc">Hardware-Informationen werden ausgelesen…</div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="modal-footer" style={{ justifyContent: 'space-between' }}>
          <div
            style={{
              fontSize: 12,
              color: 'rgba(255,255,255,0.52)',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <ShieldCheck size={14} color="#4ade80" />
            <span>Erkennt gestartete Spiele auch außerhalb von AuroraPlay • Anti-Cheat-sicher</span>
          </div>
          <div style={{ display: 'flex', gap: 10 }}>
            <button className="hoyo-btn-secondary" onClick={onClose}>
              Abbrechen
            </button>
            <button
              className="hoyo-btn-gold"
              disabled={!profile || saving || preview}
              onClick={() => void handleSave()}
            >
              <Zap size={15} />
              <span>
                {saving
                  ? 'Wird gespeichert…'
                  : changeCount === 0
                    ? 'Als Standard belassen'
                    : 'Änderungen speichern'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
