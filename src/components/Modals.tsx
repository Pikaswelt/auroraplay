import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Clock,
  ExternalLink,
  Film,
  FolderOpen,
  Gamepad2,
  HardDrive,
  Image as ImageIcon,
  Info,
  Monitor,
  Palette,
  PieChart,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings,
  Sliders,
  Trash2,
  X,
} from 'lucide-react';
import type {
  CustomGameRecord,
  GameEntry,
  GameOverride,
  LauncherSettings,
  NewsItem,
  ScanResult,
  StorageOverview,
} from '../types';
import { formatBytes, formatLastPlayed, formatPlaytime, platformLabel } from '../utils';
import { ColorSettingsPanel } from './ColorSettingsPanel';
import { HoYoStarLogo } from './PlatformIcons';

/* ============================================================
   1. AuroraPlay Two-Column Settings Modal (inkl. PC-Speicher)
   ============================================================ */
interface SettingsModalProps {
  games: GameEntry[];
  selectedGameId: string | null;
  settings: LauncherSettings;
  scanMeta: Pick<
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
  >;
  onClose: () => void;
  onUpdateSettings: (partial: Partial<LauncherSettings>) => Promise<void>;
  onRescan: () => Promise<void>;
  onQuitApp: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  games,
  selectedGameId,
  scanMeta,
  onClose,
  onUpdateSettings,
  onRescan,
  onQuitApp,
}) => {
  const [mcp, setMcp] = useState('');
  const [busy, setBusy] = useState(true);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    void window.auroraApi.mcpStatus().then(setMcp).catch(() => setFailed(true)).finally(() => setBusy(false));
  }, []);
  const toggleServer = async () => {
    setBusy(true);
    setFailed(false);
    try { setMcp(await window.auroraApi.toggleMcp(!mcp)); }
    catch { setFailed(true); }
    finally { setBusy(false); }
  };
  const [tab, setTab] = useState<'general' | 'storage' | 'libraries' | 'appearance' | 'colors' | 'mcp' | 'about'>(
    'general'
  );
  const [rescanning, setRescanning] = useState(false);
  const [storage, setStorage] = useState<StorageOverview | null>(null);
  const isLinux = window.auroraApi.platform === 'linux';

  useEffect(() => {
    if (tab === 'storage' && !storage) {
      void window.auroraApi.getStorageOverview().then(setStorage);
    }
  }, [tab, storage]);

  const handleAddEpicDir = async () => {
    const dir = await window.auroraApi.pickFolder();
    if (!dir) return;
    const next = Array.from(new Set([...(settings.extraEpicDirs ?? []), dir]));
    await onUpdateSettings({ extraEpicDirs: next });
    await onRescan();
  };

  const handleRemoveEpicDir = async (dir: string) => {
    const next = (settings.extraEpicDirs ?? []).filter((d) => d !== dir);
    await onUpdateSettings({ extraEpicDirs: next });
    await onRescan();
  };

  const pct = (bytes: number) => {
    if (!storage || storage.totalBytes <= 0) return 0;
    return Math.max(0, Math.min(100, (bytes / storage.totalBytes) * 100));
  };

  return (
    <div className="hoyo-modal-backdrop" onClick={onClose}>
      <div className="hoyo-modal wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3 className="modal-title">
            <Settings size={18} color="#FFD13B" />
            <span>AuroraPlay-Einstellungen</span>
          </h3>
          <button className="modal-close-btn" onClick={onClose}>
            <X size={17} />
          </button>
        </div>

        <div className="settings-layout launcher-settings">
          <div className="settings-nav">
            <button
              className={`settings-nav-btn ${tab === 'general' ? 'active' : ''}`}
              onClick={() => setTab('general')}
            >
              <Sliders size={16} />
              <span>Allgemein</span>
            </button>
            <button
              className={`settings-nav-btn ${tab === 'storage' ? 'active' : ''}`}
              onClick={() => setTab('storage')}
            >
              <PieChart size={16} />
              <span>PC-Speicher</span>
            </button>
            <button
              className={`settings-nav-btn ${tab === 'libraries' ? 'active' : ''}`}
              onClick={() => setTab('libraries')}
            >
              <HardDrive size={16} />
              <span>Bibliotheken</span>
            </button>
            <button
              className={`settings-nav-btn ${tab === 'appearance' ? 'active' : ''}`}
              onClick={() => setTab('appearance')}
            >
              <Monitor size={16} />
              <span>Darstellung</span>
            </button>
            {window.auroraApi.platform === 'win32' && (
              <button
                className={`settings-nav-btn ${tab === 'colors' ? 'active' : ''}`}
                onClick={() => setTab('colors')}
              >
                <Palette size={16} />
                <span>Farbprofile</span>
              </button>
            )}
            <button className={`settings-nav-btn ${tab === 'mcp' ? 'active' : ''}`} onClick={() => setTab('mcp')}>
              <Settings size={16} />
              <span>MCP-Server</span>
            </button>
            <button
              className={`settings-nav-btn ${tab === 'about' ? 'active' : ''}`}
              onClick={() => setTab('about')}
            >
              <Info size={16} />
              <span>Über AuroraPlay</span>
            </button>
          </div>

          <div key={tab} className="settings-pane modal-scroll">
            {tab === 'mcp' && (
              <>
                <div className="setting-card">
                  <div>
                    <div className="setting-label">Lokaler MCP-Server · {mcp ? 'Aktiv' : 'Aus'}</div>
                    <div className="setting-desc">
                      Agenten mit der URL können deine Spiele auflisten und starten{window.auroraApi.platform === 'win32' ? ' sowie schließen' : ''}.
                      Nur für diese Sitzung aktiv. Teile die URL nur mit vertrauenswürdigen Agenten.
                    </div>
                  </div>
                  <button role="switch" aria-label="MCP-Server" aria-checked={!!mcp} disabled={busy}
                    className={`hoyo-switch ${mcp ? 'on' : ''}`} onClick={toggleServer} />
                </div>
                {failed && <div role="alert">MCP-Server konnte nicht gesteuert werden.</div>}
                {mcp && <div>
                  <div className="setting-label">Streamable HTTP</div>
                  <div className="setting-desc">Diese URL im MCP-Client eintragen. Sie ändert sich bei jeder Aktivierung.</div>
                  <input aria-label="MCP-URL" style={{width:'100%',userSelect:'text',marginTop:10}}
                    readOnly value={mcp} onFocus={e => e.currentTarget.select()} />
                </div>}
              </>
            )}
            {tab === 'general' && (
              <>
                <div className="setting-card">
                  <div>
                    <div className="setting-label">Spielzeit nach dem Schließen weiter erfassen</div>
                    <div className="setting-desc">
                      Das Fenster wird geschlossen. Der Tracker läuft weiter. Über das Tray-Symbol öffnest du AuroraPlay erneut.
                    </div>
                  </div>
                  <button
                    className={`hoyo-switch ${settings.closeToTray ? 'on' : ''}`}
                    onClick={() => void onUpdateSettings({ closeToTray: !settings.closeToTray })}
                  />
                </div>

                <div className="setting-card">
                  <div>
                    <div className="setting-label">
                      {isLinux ? 'Automatisch beim Systemstart starten' : 'Automatisch mit Windows starten'}
                    </div>
                    <div className="setting-desc">
                      Bei aktivem Hintergrund-Tracking startet AuroraPlay ohne Fenster.
                    </div>
                  </div>
                  <button
                    className={`hoyo-switch ${settings.autoStart ? 'on' : ''}`}
                    onClick={() => void onUpdateSettings({ autoStart: !settings.autoStart })}
                  />
                </div>

                <div className="setting-card">
                  <div>
                    <div className="setting-label">Steam-Hilfstools & Redistributables ausblenden</div>
                    <div className="setting-desc">
                      Filtert Einträge wie „Steamworks Common Redistributables“ oder Proton automatisch heraus.
                    </div>
                  </div>
                  <button
                    className={`hoyo-switch ${settings.hideSteamTools ? 'on' : ''}`}
                    onClick={async () => {
                      await onUpdateSettings({ hideSteamTools: !settings.hideSteamTools });
                      await onRescan();
                    }}
                  />
                </div>

                <div className="setting-card">
                  <div>
                    <div className="setting-label">Controller-Steuerung (Gamepad)</div>
                    <div className="setting-desc">
                      Steuere AuroraPlay per Xbox / PlayStation Controller (Steuerkreuz/Stick: Spiel wechseln, A/X: Starten, B/O: Zurück, X/□: Alle Spiele, Start: Einstellungen).
                    </div>
                  </div>
                  <button
                    className={`hoyo-switch ${settings.gamepadEnabled ? 'on' : ''}`}
                    onClick={() => void onUpdateSettings({ gamepadEnabled: !settings.gamepadEnabled })}
                  />
                </div>
              </>
            )}

            {tab === 'storage' && (
              <>
                {storage ? (
                  <>
                    <div className="setting-card-col" style={{ gap: 14 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                        <div>
                          <div className="setting-label">Gesamter PC-Speicher</div>
                          <div className="setting-desc">
                            {formatBytes(storage.usedBytes)} belegt von {formatBytes(storage.totalBytes)} ({formatBytes(storage.freeBytes)} frei)
                          </div>
                        </div>
                        <button
                          className="hoyo-btn-secondary"
                          style={{ height: 30, fontSize: 12 }}
                          onClick={() => void window.auroraApi.getStorageOverview().then(setStorage)}
                        >
                          <RefreshCw size={13} />
                          <span>Aktualisieren</span>
                        </button>
                      </div>

                      {/* Segmented Color-Coded Storage Bar */}
                      <div className="storage-bar-track">
                        <div
                          className="storage-seg steam"
                          style={{ width: `${pct(storage.steamBytes)}%` }}
                          title={`Steam-Spiele: ${formatBytes(storage.steamBytes)}`}
                        />
                        <div
                          className="storage-seg epic"
                          style={{ width: `${pct(storage.epicBytes)}%` }}
                          title={`Epic Games: ${formatBytes(storage.epicBytes)}`}
                        />
                        {storage.heroicBytes > 0 && (
                          <div
                            className="storage-seg heroic"
                            style={{ width: `${pct(storage.heroicBytes)}%` }}
                            title={`Heroic: ${formatBytes(storage.heroicBytes)}`}
                          />
                        )}
                        {storage.lutrisBytes > 0 && (
                          <div
                            className="storage-seg lutris"
                            style={{ width: `${pct(storage.lutrisBytes)}%` }}
                            title={`Lutris: ${formatBytes(storage.lutrisBytes)}`}
                          />
                        )}
                        {storage.robloxBytes > 0 && (
                          <div
                            className="storage-seg roblox"
                            style={{ width: `${pct(storage.robloxBytes)}%` }}
                            title={`Roblox: ${formatBytes(storage.robloxBytes)}`}
                          />
                        )}
                        <div
                          className="storage-seg custom"
                          style={{ width: `${pct(storage.customBytes)}%` }}
                          title={`Eigene Spiele: ${formatBytes(storage.customBytes)}`}
                        />
                        <div
                          className="storage-seg apps"
                          style={{ width: `${pct(storage.systemAndAppsBytes)}%` }}
                          title={`Apps & System: ${formatBytes(storage.systemAndAppsBytes)}`}
                        />
                      </div>

                      <div className="storage-legend">
                        <div className="legend-item">
                          <span className="legend-dot steam" />
                          <span>Steam-Spiele: <strong>{formatBytes(storage.steamBytes)}</strong></span>
                        </div>
                        <div className="legend-item">
                          <span className="legend-dot epic" />
                          <span>Epic Games: <strong>{formatBytes(storage.epicBytes)}</strong></span>
                        </div>
                        {storage.heroicBytes > 0 && (
                          <div className="legend-item">
                            <span className="legend-dot heroic" />
                            <span>Heroic: <strong>{formatBytes(storage.heroicBytes)}</strong></span>
                          </div>
                        )}
                        {storage.lutrisBytes > 0 && (
                          <div className="legend-item">
                            <span className="legend-dot lutris" />
                            <span>Lutris: <strong>{formatBytes(storage.lutrisBytes)}</strong></span>
                          </div>
                        )}
                        {storage.robloxBytes > 0 && (
                          <div className="legend-item">
                            <span className="legend-dot roblox" />
                            <span>Roblox: <strong>{formatBytes(storage.robloxBytes)}</strong></span>
                          </div>
                        )}
                        <div className="legend-item">
                          <span className="legend-dot custom" />
                          <span>Eigene Spiele: <strong>{formatBytes(storage.customBytes)}</strong></span>
                        </div>
                        <div className="legend-item">
                          <span className="legend-dot apps" />
                          <span>Apps & System: <strong>{formatBytes(storage.systemAndAppsBytes)}</strong></span>
                        </div>
                        <div className="legend-item">
                          <span className="legend-dot free" />
                          <span>Frei: <strong>{formatBytes(storage.freeBytes)}</strong></span>
                        </div>
                      </div>
                    </div>

                    <div className="setting-card-col" style={{ gap: 10 }}>
                      <div className="setting-label">Laufwerke</div>
                      {storage.drives.map((d) => {
                        const usedPct = d.totalBytes > 0 ? (d.usedBytes / d.totalBytes) * 100 : 0;
                        return (
                          <div key={d.mount} className="drive-row">
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}>
                              <span style={{ fontWeight: 600 }}>{d.label}</span>
                              <span style={{ color: 'rgba(255,255,255,0.68)' }}>
                                {formatBytes(d.usedBytes)} / {formatBytes(d.totalBytes)} ({formatBytes(d.freeBytes)} frei)
                              </span>
                            </div>
                            <div className="drive-bar-track">
                              <div className="drive-bar-fill" style={{ width: `${usedPct}%` }} />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </>
                ) : (
                  <div className="setting-card">
                    <div className="setting-desc">Laufwerke und Speicherbelegung werden berechnet…</div>
                  </div>
                )}
              </>
            )}

            {tab === 'libraries' && (
              <>
                <div className="setting-card-col">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <div className="setting-label">Steam-Bibliothek</div>
                      <div className="setting-desc">
                        {scanMeta.steamPath
                          ? `Erkannt unter: ${scanMeta.steamPath} (${scanMeta.steamCount} Spiele)`
                          : 'Kein Steam-Pfad gefunden'}
                      </div>
                    </div>
                    <button
                      className="hoyo-btn-gold"
                      onClick={async () => {
                        setRescanning(true);
                        await onRescan();
                        setRescanning(false);
                      }}
                    >
                      <RefreshCw size={14} className={rescanning ? 'spin' : ''} />
                      <span>Neu scannen</span>
                    </button>
                  </div>
                </div>

                <div className="setting-card-col">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <div className="setting-label">Epic Games Bibliotheksordner</div>
                      <div className="setting-desc">
                        {isLinux
                          ? `Heroic / Legendary & eigene Ordner werden automatisch erkannt (${scanMeta.epicCount} Spiele).`
                          : `Standard-Manifeste & Ordner werden automatisch erkannt (${scanMeta.epicCount} Spiele).`}
                      </div>
                    </div>
                    <button className="hoyo-btn-secondary" onClick={handleAddEpicDir}>
                      <Plus size={14} />
                      <span>Ordner hinzufügen</span>
                    </button>
                  </div>

                  {(settings.extraEpicDirs ?? []).length > 0 && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 4 }}>
                      {settings.extraEpicDirs.map((dir) => (
                        <div
                          key={dir}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            padding: '7px 10px',
                            borderRadius: 8,
                            background: '#141720',
                            fontSize: 12,
                          }}
                        >
                          <span style={{ color: 'rgba(255,255,255,0.82)' }}>{dir}</span>
                          <button
                            className="modal-close-btn"
                            style={{ width: 24, height: 24 }}
                            onClick={() => void handleRemoveEpicDir(dir)}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {isLinux && (
                  <>
                    <div className="setting-card-col">
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <div>
                          <div className="setting-label">Heroic Games Launcher (Epic, GOG, Amazon, Sideload)</div>
                          <div className="setting-desc">
                            {scanMeta.heroicPath
                              ? `Erkannt unter: ${scanMeta.heroicPath} (${scanMeta.heroicCount} Spiele) — startet über Heroic inkl. Proton/Wine & EAC/BattlEye-Runtime.`
                              : 'Nicht erkannt — installiere heroic-games-launcher-bin (AUR) oder Flatpak com.heroicgameslauncher.hgl.'}
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="setting-card-col">
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <div>
                          <div className="setting-label">Lutris (Wine / Proton / UMU & Anti-Cheat-Runtimes)</div>
                          <div className="setting-desc">
                            {scanMeta.lutrisPath
                              ? `Erkannt unter: ${scanMeta.lutrisPath} (${scanMeta.lutrisCount} Spiele) — startet direkt über lutris:rungameid inkl. Prefix & EAC/BattlEye.`
                              : 'Nicht erkannt — installiere Lutris per sudo pacman -S lutris oder Flatpak net.lutris.Lutris.'}
                          </div>
                        </div>
                      </div>
                    </div>
                  </>
                )}

                <div className="setting-card-col">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <div className="setting-label">Roblox</div>
                      <div className="setting-desc">
                        {scanMeta.robloxCount > 0
                          ? isLinux
                            ? 'Roblox erkannt (Sober / Vinegar auf Linux).'
                            : 'Roblox Player / Bloxstrap erkannt.'
                          : isLinux
                            ? 'Nicht erkannt — installiere Sober (Flatpak org.vinegarhq.Sober) für Roblox auf Arch Linux.'
                            : 'Nicht erkannt — installiere Roblox Player oder Bloxstrap.'}
                      </div>
                    </div>
                  </div>
                </div>
              </>
            )}

            {tab === 'colors' && (
              <ColorSettingsPanel
                colors={settings.colors}
                games={games}
                selectedGameId={selectedGameId}
                save={colors => onUpdateSettings({ colors })}
              />
            )}

            {tab === 'appearance' && (
              <>
                <div className="setting-card">
                  <div>
                    <div className="setting-label">Plattform-Icons an Spiel-Kacheln anzeigen</div>
                    <div className="setting-desc">
                      Zeigt die kleinen Steam-, Epic- und Hype-Symbole unten rechts in der linken Leiste an.
                    </div>
                  </div>
                  <button
                    className={`hoyo-switch ${settings.showPlatformBadges ? 'on' : ''}`}
                    onClick={() =>
                      void onUpdateSettings({ showPlatformBadges: !settings.showPlatformBadges })
                    }
                  />
                </div>

                <div className="setting-card">
                  <div>
                    <div className="setting-label">Parallax-Bewegung im Hintergrund</div>
                    <div className="setting-desc">
                      Sanfte Tiefenbewegung des Vollbild-Artworks beim Bewegen der Maus.
                    </div>
                  </div>
                  <button
                    className={`hoyo-switch ${settings.parallaxEnabled ? 'on' : ''}`}
                    onClick={() => void onUpdateSettings({ parallaxEnabled: !settings.parallaxEnabled })}
                  />
                </div>

                <div className="setting-card">
                  <div>
                    <div className="setting-label">Video-Hintergründe automatisch abspielen</div>
                    <div className="setting-desc">
                      Spielt animierte Hintergrundvideos direkt in Dauerschleife ab.
                    </div>
                  </div>
                  <button
                    className={`hoyo-switch ${settings.autoPlayVideo ? 'on' : ''}`}
                    onClick={() => void onUpdateSettings({ autoPlayVideo: !settings.autoPlayVideo })}
                  />
                </div>

                <div className="setting-card">
                  <div>
                    <div className="setting-label">Video-Hintergründe standardmäßig stumm schalten</div>
                    <div className="setting-desc">
                      Kann jederzeit oben rechts über das Lautsprecher-Symbol umgeschaltet werden.
                    </div>
                  </div>
                  <button
                    className={`hoyo-switch ${settings.muteVideo ? 'on' : ''}`}
                    onClick={() => void onUpdateSettings({ muteVideo: !settings.muteVideo })}
                  />
                </div>

                <div className="setting-card-col">
                  <div>
                    <div className="setting-label">Video-Grafikqualität (Hintergrund-Videos)</div>
                    <div className="setting-desc">
                      Bestimmt Auflösung & Bandbreite für animierte Steam-Hintergründe.
                    </div>
                  </div>
                  <div className="filter-pills">
                    {(
                      [
                        { id: 'auto', label: 'Automatisch' },
                        { id: 'high', label: 'Hoch (1080p+)' },
                        { id: 'medium', label: 'Mittel (720p)' },
                        { id: 'low', label: 'Sparsam (480p)' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        className={`filter-pill ${(settings.videoQuality ?? 'high') === opt.id ? 'active' : ''}`}
                        onClick={() => void onUpdateSettings({ videoQuality: opt.id })}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="setting-card-col">
                  <div>
                    <div className="setting-label">Video-Farbprofil & Schärfe</div>
                    <div className="setting-desc">
                      Passt Kontrast, Sättigung und Weichheit laufender Hintergrundvideos an.
                    </div>
                  </div>
                  <div className="filter-pills">
                    {(
                      [
                        { id: 'vivid', label: 'Lebendig (AuroraPlay)' },
                        { id: 'balanced', label: 'Original' },
                        { id: 'soft', label: 'Sanft / Kino' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        className={`filter-pill ${(settings.videoVisual ?? 'vivid') === opt.id ? 'active' : ''}`}
                        onClick={() => void onUpdateSettings({ videoVisual: opt.id })}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}

            {tab === 'about' && (
              <div className="setting-card-col" style={{ gap: 14 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <HoYoStarLogo size={34} />
                  <div>
                    <div style={{ fontSize: 18, fontWeight: 800 }}>AuroraPlay</div>
                    <div className="setting-desc">
                      Dein Unified Game Launcher für Steam, Epic, Heroic, Lutris & Roblox • {isLinux ? 'Linux' : 'Windows'}
                    </div>
                  </div>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(84px, 1fr))', gap: 10 }}>
                  <div style={{ padding: 12, borderRadius: 10, background: '#151822' }}>
                    <div style={{ fontSize: 20, fontWeight: 800, color: '#66c0f4' }}>
                      {scanMeta.steamCount}
                    </div>
                    <div className="setting-desc">Steam</div>
                  </div>
                  <div style={{ padding: 12, borderRadius: 10, background: '#151822' }}>
                    <div style={{ fontSize: 20, fontWeight: 800, color: '#ffffff' }}>
                      {scanMeta.epicCount}
                    </div>
                    <div className="setting-desc">Epic</div>
                  </div>
                  {(isLinux || scanMeta.heroicCount > 0) && (
                    <div style={{ padding: 12, borderRadius: 10, background: '#151822' }}>
                      <div style={{ fontSize: 20, fontWeight: 800, color: '#22d3ee' }}>
                        {scanMeta.heroicCount}
                      </div>
                      <div className="setting-desc">Heroic</div>
                    </div>
                  )}
                  {(isLinux || scanMeta.lutrisCount > 0) && (
                    <div style={{ padding: 12, borderRadius: 10, background: '#151822' }}>
                      <div style={{ fontSize: 20, fontWeight: 800, color: '#f59e0b' }}>
                        {scanMeta.lutrisCount}
                      </div>
                      <div className="setting-desc">Lutris</div>
                    </div>
                  )}
                  <div style={{ padding: 12, borderRadius: 10, background: '#151822' }}>
                    <div style={{ fontSize: 20, fontWeight: 800, color: '#38bdf8' }}>
                      {scanMeta.robloxCount}
                    </div>
                    <div className="setting-desc">Roblox</div>
                  </div>
                  {scanMeta.hypeCount > 0 && (
                    <div style={{ padding: 12, borderRadius: 10, background: '#151822' }}>
                      <div style={{ fontSize: 20, fontWeight: 800, color: '#c084fc' }}>
                        {scanMeta.hypeCount}
                      </div>
                      <div className="setting-desc">Hype</div>
                    </div>
                  )}
                  <div style={{ padding: 12, borderRadius: 10, background: '#151822' }}>
                    <div style={{ fontSize: 20, fontWeight: 800, color: '#ffd13b' }}>
                      {scanMeta.customCount}
                    </div>
                    <div className="setting-desc">Eigene</div>
                  </div>
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button
                    className="hoyo-btn-secondary"
                    style={{ color: '#f87171', borderColor: 'rgba(248,113,113,0.3)' }}
                    onClick={onQuitApp}
                  >
                    AuroraPlay komplett beenden
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

/* ============================================================
   2. Customize Background / Video / Artwork Modal
   ============================================================ */
interface CustomizeGameModalProps {
  game: GameEntry;
  onClose: () => void;
  onSave: (gameId: string, override: Partial<GameOverride>) => Promise<void>;
}

export const CustomizeGameModal: React.FC<CustomizeGameModalProps> = ({ game, onClose, onSave }) => {
  const [customTitle, setCustomTitle] = useState(game.name);
  const [heroUrl, setHeroUrl] = useState(game.heroUrl);
  const [videoUrl, setVideoUrl] = useState(game.videoUrl ?? '');
  const [logoUrl, setLogoUrl] = useState(game.logoUrl ?? '');
  const [iconUrl, setIconUrl] = useState(game.iconUrl);
  const [launchArgs, setLaunchArgs] = useState(game.launchArgs ?? '');
  const [newsFeedUrl, setNewsFeedUrl] = useState(game.newsFeedUrl ?? '');
  const [releaseDateIso, setReleaseDateIso] = useState(
    game.releaseDateIso ? game.releaseDateIso.slice(0, 16) : ''
  );
  const [steamAppId, setSteamAppId] = useState(game.appId ?? '');
  const [saving, setSaving] = useState(false);

  const pick = async (kind: 'image' | 'video', setter: (v: string) => void) => {
    const res = await window.auroraApi.pickFile(kind);
    if (res) setter(res.mediaUrl);
  };

  const handleSave = async () => {
    setSaving(true);
    await onSave(game.id, {
      customTitle: customTitle.trim() || undefined,
      heroUrl: heroUrl.trim() || undefined,
      videoUrl: videoUrl.trim(),
      logoUrl: logoUrl.trim(),
      iconUrl: iconUrl.trim() || undefined,
      launchArgs: launchArgs.trim(),
      newsFeedUrl: newsFeedUrl.trim(),
      releaseDateIso: game.isHype && releaseDateIso ? releaseDateIso : undefined,
      steamAppId: game.isHype ? steamAppId.trim() : undefined,
    });
    setSaving(false);
    onClose();
  };

  const handleReset = async () => {
    setSaving(true);
    await onSave(game.id, {
      customTitle: '',
      heroUrl: '',
      videoUrl: '',
      logoUrl: '',
      iconUrl: '',
      capsuleUrl: '',
      launchArgs: '',
      newsFeedUrl: '',
      releaseDateIso: '',
      steamAppId: '',
    });
    setSaving(false);
    onClose();
  };

  return (
    <div className="hoyo-modal-backdrop" onClick={onClose}>
      <div className="hoyo-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3 className="modal-title">
            <ImageIcon size={18} color="#FFD13B" />
            <span>Hintergrund & Medien anpassen — {game.name}</span>
          </h3>
          <button className="modal-close-btn" onClick={onClose}>
            <X size={17} />
          </button>
        </div>

        <div className="modal-body modal-scroll">
          <div className="form-grid">
            <div className="preview-strip">
              {videoUrl ? (
                <video src={videoUrl} autoPlay loop muted playsInline />
              ) : heroUrl ? (
                <img src={heroUrl} alt="Vorschau" />
              ) : null}
            </div>

            <div className="form-field">
              <label className="form-label">Anzeigename</label>
              <input
                className="hoyo-input"
                value={customTitle}
                onChange={(e) => setCustomTitle(e.target.value)}
              />
            </div>

            <div className="form-field">
              <label className="form-label">Vollbild-Hintergrund (Bild-Datei oder URL)</label>
              <div className="form-row">
                <input
                  className="hoyo-input"
                  value={heroUrl}
                  onChange={(e) => setHeroUrl(e.target.value)}
                  placeholder="https://... oder lokale Datei wählen"
                />
                <button className="hoyo-btn-secondary" onClick={() => void pick('image', setHeroUrl)}>
                  <ImageIcon size={15} />
                  <span>Bild</span>
                </button>
              </div>
            </div>

            <div className="form-field">
              <label className="form-label">Animierter Video-Hintergrund (.mp4 / .webm — optional)</label>
              <div className="form-row">
                <input
                  className="hoyo-input"
                  value={videoUrl}
                  onChange={(e) => setVideoUrl(e.target.value)}
                  placeholder="Optional: Lokales MP4/WebM-Video für animierten Hintergrund"
                />
                <button className="hoyo-btn-secondary" onClick={() => void pick('video', setVideoUrl)}>
                  <Film size={15} />
                  <span>Video</span>
                </button>
                {videoUrl && (
                  <button className="hoyo-btn-secondary" onClick={() => setVideoUrl('')}>
                    <X size={14} />
                  </button>
                )}
              </div>
            </div>

            <div className="form-field">
              <label className="form-label">Spiel-Logo (PNG mit Transparenz)</label>
              <div className="form-row">
                <input
                  className="hoyo-input"
                  value={logoUrl}
                  onChange={(e) => setLogoUrl(e.target.value)}
                  placeholder="Optionales transparentes Logo"
                />
                <button className="hoyo-btn-secondary" onClick={() => void pick('image', setLogoUrl)}>
                  <ImageIcon size={15} />
                  <span>Logo</span>
                </button>
              </div>
            </div>

            <div className="form-field">
              <label className="form-label">Seitenleisten-Icon (quadratisch)</label>
              <div className="form-row">
                <input
                  className="hoyo-input"
                  value={iconUrl}
                  onChange={(e) => setIconUrl(e.target.value)}
                />
                <button className="hoyo-btn-secondary" onClick={() => void pick('image', setIconUrl)}>
                  <ImageIcon size={15} />
                  <span>Icon</span>
                </button>
              </div>
            </div>

            {game.isHype && (
              <>
                <div className="form-field">
                  <label className="form-label">Release-Countdown Zieldatum</label>
                  <input
                    type="datetime-local"
                    className="hoyo-input"
                    value={releaseDateIso}
                    onChange={(e) => setReleaseDateIso(e.target.value)}
                  />
                </div>
                <div className="form-field">
                  <label className="form-label">Steam App-ID (für Live-Trailer & Direkt-Download auf Steam)</label>
                  <input
                    className="hoyo-input"
                    value={steamAppId}
                    onChange={(e) => setSteamAppId(e.target.value)}
                    placeholder="z. B. 1091500 (Steam App-ID)"
                  />
                </div>
              </>
            )}

            <div className="form-field">
              <label className="form-label">
                Eigene News-Quelle (RSS, Atom, Reddit, YouTube, JSON oder Steam App-ID)
              </label>
              <input
                className="hoyo-input"
                value={newsFeedUrl}
                onChange={(e) => setNewsFeedUrl(e.target.value)}
                placeholder="z. B. https://...rss, r/SilverPalace, YouTube-Kanal oder Steam App-ID"
              />
            </div>

            {(game.platform === 'custom' || game.platform === 'roblox') && (
              <div className="form-field">
                <label className="form-label">Startparameter (optional)</label>
                <input
                  className="hoyo-input"
                  value={launchArgs}
                  onChange={(e) => setLaunchArgs(e.target.value)}
                  placeholder="z. B. -fullscreen -dx12"
                />
              </div>
            )}
          </div>
        </div>

        <div className="modal-footer" style={{ justifyContent: 'space-between' }}>
          <button className="hoyo-btn-secondary" onClick={handleReset} disabled={saving}>
            <RotateCcw size={14} />
            <span>Zurücksetzen</span>
          </button>
          <div style={{ display: 'flex', gap: 10 }}>
            <button className="hoyo-btn-secondary" onClick={onClose}>
              Abbrechen
            </button>
            <button className="hoyo-btn-gold" onClick={handleSave} disabled={saving}>
              Speichern
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

/* ============================================================
   3. Add Custom .exe Game Modal
   ============================================================ */
interface AddCustomGameModalProps {
  onClose: () => void;
  onAdd: (record: Omit<CustomGameRecord, 'id' | 'addedAt'>) => Promise<void>;
}

export const AddCustomGameModal: React.FC<AddCustomGameModalProps> = ({ onClose, onAdd }) => {
  const [name, setName] = useState('');
  const [executablePath, setExecutablePath] = useState('');
  const [installDir, setInstallDir] = useState('');
  const [launchArgs, setLaunchArgs] = useState('');
  const [heroUrl, setHeroUrl] = useState('');
  const [videoUrl, setVideoUrl] = useState('');
  const [newsFeedUrl, setNewsFeedUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const isLinux = window.auroraApi.platform === 'linux';

  const pickExe = async () => {
    const res = await window.auroraApi.pickFile('exe');
    if (!res) return;
    setExecutablePath(res.filePath);
    setInstallDir(res.dirPath);
    if (!name.trim()) setName(res.fileName);
  };

  const handleSubmit = async () => {
    if (!name.trim() || !executablePath.trim()) return;
    setSaving(true);
    await onAdd({
      name: name.trim(),
      executablePath: executablePath.trim(),
      installDir: installDir.trim(),
      launchArgs: launchArgs.trim() || undefined,
      heroUrl: heroUrl.trim() || undefined,
      videoUrl: videoUrl.trim() || undefined,
      capsuleUrl: heroUrl.trim() || undefined,
      newsFeedUrl: newsFeedUrl.trim() || undefined,
    });
    setSaving(false);
    onClose();
  };

  return (
    <div className="hoyo-modal-backdrop" onClick={onClose}>
      <div className="hoyo-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3 className="modal-title">
            <Gamepad2 size={18} color="#FFD13B" />
            <span>{isLinux ? 'Eigenes Spiel hinzufügen' : 'Eigenes Spiel (.exe) hinzufügen'}</span>
          </h3>
          <button className="modal-close-btn" onClick={onClose}>
            <X size={17} />
          </button>
        </div>

        <div className="modal-body modal-scroll">
          <div className="form-grid">
            <div className="form-field">
              <label className="form-label">
                {isLinux ? 'Ausführbare Programm-Datei *' : 'Programm-Datei (.exe) *'}
              </label>
              <div className="form-row">
                <input
                  className="hoyo-input"
                  value={executablePath}
                  onChange={(e) => setExecutablePath(e.target.value)}
                  placeholder={isLinux ? '/home/user/Games/MeinSpiel/game.x86_64' : 'C:\\Spiele\\MeinSpiel\\Game.exe'}
                />
                <button className="hoyo-btn-gold" onClick={() => void pickExe()}>
                  <FolderOpen size={15} />
                  <span>Durchsuchen</span>
                </button>
              </div>
            </div>

            <div className="form-field">
              <label className="form-label">Spielname *</label>
              <input
                className="hoyo-input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="z. B. Minecraft, Elden Ring, Cyberpunk 2077…"
              />
            </div>

            <div className="form-field">
              <label className="form-label">Startparameter (optional)</label>
              <input
                className="hoyo-input"
                value={launchArgs}
                onChange={(e) => setLaunchArgs(e.target.value)}
                placeholder="z. B. -windowed"
              />
            </div>

            <div className="form-field">
              <label className="form-label">Hintergrundbild (optional)</label>
              <div className="form-row">
                <input
                  className="hoyo-input"
                  value={heroUrl}
                  onChange={(e) => setHeroUrl(e.target.value)}
                  placeholder="Lokales Wallpaper wählen oder Bild-URL einfügen"
                />
                <button
                  className="hoyo-btn-secondary"
                  onClick={async () => {
                    const r = await window.auroraApi.pickFile('image');
                    if (r) setHeroUrl(r.mediaUrl);
                  }}
                >
                  <ImageIcon size={15} />
                  <span>Bild</span>
                </button>
              </div>
            </div>

            <div className="form-field">
              <label className="form-label">Live-Video-Hintergrund (.mp4 / .webm — optional)</label>
              <div className="form-row">
                <input
                  className="hoyo-input"
                  value={videoUrl}
                  onChange={(e) => setVideoUrl(e.target.value)}
                  placeholder="Optionales animiertes Hintergrundvideo"
                />
                <button
                  className="hoyo-btn-secondary"
                  onClick={async () => {
                    const r = await window.auroraApi.pickFile('video');
                    if (r) setVideoUrl(r.mediaUrl);
                  }}
                >
                  <Film size={15} />
                  <span>Video</span>
                </button>
              </div>
            </div>

            <div className="form-field">
              <label className="form-label">
                News-Quelle (optional — RSS, Atom, Reddit, YouTube, JSON oder Steam App-ID)
              </label>
              <input
                className="hoyo-input"
                value={newsFeedUrl}
                onChange={(e) => setNewsFeedUrl(e.target.value)}
                placeholder="z. B. https://...rss, r/SilverPalace, YouTube-Kanal oder Steam App-ID"
              />
            </div>
          </div>
        </div>

        <div className="modal-footer">
          <button className="hoyo-btn-secondary" onClick={onClose}>
            Abbrechen
          </button>
          <button
            className="hoyo-btn-gold"
            onClick={handleSubmit}
            disabled={saving || !name.trim() || !executablePath.trim()}
            style={{ opacity: !name.trim() || !executablePath.trim() ? 0.5 : 1 }}
          >
            <Plus size={15} />
            <span>Hinzufügen</span>
          </button>
        </div>
      </div>
    </div>
  );
};

/* ============================================================
   4. News Reader Modal
   ============================================================ */
interface NewsReaderModalProps {
  item: NewsItem;
  onClose: () => void;
  onOpenExternal: (url: string) => void;
}

export const NewsReaderModal: React.FC<NewsReaderModalProps> = ({
  item,
  onClose,
  onOpenExternal,
}) => (
  <div className="hoyo-modal-backdrop" onClick={onClose}>
    <div className="hoyo-modal" onClick={(e) => e.stopPropagation()}>
      <div className="modal-header">
        <h3 className="modal-title" style={{ paddingRight: 16 }}>
          {item.title}
        </h3>
        <button className="modal-close-btn" onClick={onClose}>
          <X size={17} />
        </button>
      </div>

      <div className="modal-body modal-scroll">
        <div className="news-reader-meta">
          <span>{item.fullDate}</span>
          {item.author && <span>• {item.author}</span>}
        </div>
        {item.imageUrl && <img src={item.imageUrl} alt={item.title} className="news-reader-img" />}
        <div className="news-reader-body">{item.content}</div>
      </div>

      <div className="modal-footer">
        <button className="hoyo-btn-secondary" onClick={onClose}>
          Schließen
        </button>
        {item.url && (
          <button className="hoyo-btn-gold" onClick={() => onOpenExternal(item.url)}>
            <ExternalLink size={15} />
            <span>Im Browser öffnen</span>
          </button>
        )}
      </div>
    </div>
  </div>
);

/* ============================================================
   5. Game Details & Playtime Modal
   ============================================================ */
interface GameDetailsModalProps {
  game: GameEntry;
  description?: string;
  developer?: string;
  onClose: () => void;
  onOpenFolder: (dir: string) => void;
}

export const GameDetailsModal: React.FC<GameDetailsModalProps> = ({
  game,
  description,
  developer,
  onClose,
  onOpenFolder,
}) => (
  <div className="hoyo-modal-backdrop" onClick={onClose}>
    <div className="hoyo-modal" onClick={(e) => e.stopPropagation()}>
      <div className="modal-header">
        <h3 className="modal-title">
          <Info size={18} color="#FFD13B" />
          <span>Spieldetails — {game.name}</span>
        </h3>
        <button className="modal-close-btn" onClick={onClose}>
          <X size={17} />
        </button>
      </div>

      <div className="modal-body modal-scroll">
        <div className="form-grid">
          {description && (
            <div className="setting-card-col">
              <div className="setting-label">Beschreibung</div>
              <div className="setting-desc" style={{ color: 'rgba(245,247,251,0.82)', fontSize: 13 }}>
                {description}
              </div>
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div className="setting-card-col">
              <div className="setting-desc">Plattform</div>
              <div className="setting-label">{platformLabel(game.platform)}</div>
            </div>
            <div className="setting-card-col">
              <div className="setting-desc">Entwickler</div>
              <div className="setting-label">{developer || '—'}</div>
            </div>
            <div className="setting-card-col">
              <div className="setting-desc" style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                <Clock size={12} /> Spielzeit
              </div>
              <div className="setting-label">{formatPlaytime(game.playtimeMinutes)}</div>
            </div>
            <div className="setting-card-col">
              <div className="setting-desc" style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                <HardDrive size={12} /> Speicherplatz
              </div>
              <div className="setting-label">{formatBytes(game.sizeBytes)}</div>
            </div>
          </div>

          <div className="setting-card-col">
            <div className="setting-desc">Zuletzt gespielt</div>
            <div className="setting-label">{formatLastPlayed(game.lastPlayed)}</div>
          </div>

          <div className="setting-card-col">
            <div className="setting-desc">Installationspfad</div>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
              }}
            >
              <span
                style={{
                  fontSize: 12.5,
                  color: 'rgba(255,255,255,0.88)',
                  wordBreak: 'break-all',
                  userSelect: 'text',
                }}
              >
                {game.installDir || '—'}
              </span>
              {game.installDir && (
                <button className="hoyo-btn-secondary" onClick={() => onOpenFolder(game.installDir)}>
                  <FolderOpen size={14} />
                  <span>Öffnen</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="modal-footer">
        <button className="hoyo-btn-gold" onClick={onClose}>
          Fertig
        </button>
      </div>
    </div>
  </div>
);

/* ============================================================
   6. 1-Click Direct Uninstall Confirmation Modal
   ============================================================ */
interface UninstallConfirmModalProps {
  game: GameEntry;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export const UninstallConfirmModal: React.FC<UninstallConfirmModalProps> = ({
  game,
  busy,
  onCancel,
  onConfirm,
}) => (
  <div className="hoyo-modal-backdrop" onClick={busy ? undefined : onCancel}>
    <div className="hoyo-modal" style={{ width: 470 }} onClick={(e) => e.stopPropagation()}>
      <div className="modal-header">
        <h3 className="modal-title">
          <AlertTriangle size={18} color="#f87171" />
          <span>{game.platform === 'custom' ? 'Aus Launcher entfernen?' : 'Spiel deinstallieren?'}</span>
        </h3>
        {!busy && (
          <button className="modal-close-btn" onClick={onCancel}>
            <X size={17} />
          </button>
        )}
      </div>

      <div className="modal-body">
        <div className="setting-desc" style={{ fontSize: 13.5, color: 'rgba(255,255,255,0.88)' }}>
          {game.platform === 'custom' ? (
            <>
              Möchtest du <strong>{game.name}</strong> aus AuroraPlay entfernen? Deine lokalen Spieldateien bleiben erhalten.
            </>
          ) : (
            <>
              Möchtest du <strong>{game.name}</strong> ({formatBytes(game.sizeBytes)}) direkt über AuroraPlay deinstallieren? Die Spieldateien werden ohne Umweg über {platformLabel(game.platform)} von deiner Festplatte entfernt.
            </>
          )}
        </div>
        {game.installDir && game.platform !== 'custom' && (
          <div
            style={{
              marginTop: 12,
              padding: '8px 10px',
              borderRadius: 8,
              background: '#12151d',
              fontSize: 11.5,
              color: 'rgba(255,255,255,0.6)',
              wordBreak: 'break-all',
            }}
          >
            {game.installDir}
          </div>
        )}
      </div>

      <div className="modal-footer">
        <button className="hoyo-btn-secondary" onClick={onCancel} disabled={busy}>
          Abbrechen
        </button>
        <button
          className="hoyo-btn-gold"
          style={{ background: '#ef4444', color: '#ffffff' }}
          onClick={onConfirm}
          disabled={busy}
        >
          <Trash2 size={15} />
          <span>{busy ? 'Wird deinstalliert…' : game.platform === 'custom' ? 'Entfernen' : 'Jetzt deinstallieren'}</span>
        </button>
      </div>
    </div>
  </div>
);
