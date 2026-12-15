import React, { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Image as ImageIcon,
  PinOff,
  Play,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type { GameEntry } from '../types';
import { formatBytes, formatPlaytime, getAmbientGradient, getInitials, platformLabel } from '../utils';
import { HoYoAllGamesIcon, PlatformBadgeIcon } from './PlatformIcons';

interface SidebarProps {
  pinnedGames: GameEntry[];
  hypeGames: GameEntry[];
  selectedGameId: string | null;
  allGamesOpen: boolean;
  scanning: boolean;
  showPlatformBadges: boolean;
  onToggleAllGames: () => void;
  onSelectGame: (gameId: string) => void;
  onAddCustomGame: () => void;
  onRescan: () => void;
  onLaunchGame: (game: GameEntry) => void;
  onMovePin: (gameId: string, direction: 'up' | 'down') => void;
  onUnpin: (gameId: string) => void;
  onCustomizeGame: (game: GameEntry) => void;
  onUninstallGame: (game: GameEntry) => void;
}

export const Sidebar: React.FC<SidebarProps> = React.memo(({
  pinnedGames,
  hypeGames,
  selectedGameId,
  allGamesOpen,
  scanning,
  showPlatformBadges,
  onToggleAllGames,
  onSelectGame,
  onAddCustomGame,
  onRescan,
  onLaunchGame,
  onMovePin,
  onUnpin,
  onCustomizeGame,
  onUninstallGame,
}) => {
  const [hovered, setHovered] = useState<{
    label: string;
    sub?: string;
    y: number;
  } | null>(null);

  const [ctxMenu, setCtxMenu] = useState<{
    game: GameEntry;
    index: number;
    x: number;
    y: number;
  } | null>(null);

  const [brokenIcons, setBrokenIcons] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const close = () => setCtxMenu(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, []);

  const showTip = (e: React.MouseEvent, label: string, sub?: string) => {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setHovered({ label, sub, y: rect.top + rect.height / 2 });
  };

  const renderDockGame = (game: GameEntry, index: number, isHypeItem: boolean) => {
    const isActive = !allGamesOpen && selectedGameId === game.id;
    const iconBroken = brokenIcons[game.id] || !game.iconUrl;

    const parts: string[] = [];
    if (isHypeItem) {
      parts.push('Hype Game', `Release ${game.releaseLabel ?? 'Bald'}`);
    } else {
      parts.push(platformLabel(game.platform));
      if (game.playtimeMinutes) parts.push(formatPlaytime(game.playtimeMinutes));
      if (game.sizeBytes) parts.push(formatBytes(game.sizeBytes));
    }
    const subText = parts.join(' • ');

    return (
      <div key={game.id} className="dock-item-wrap">
        {isActive && <div className={`dock-active-pill ${isHypeItem ? 'hype' : ''}`} />}
        <button
          className={`dock-game-btn ${isActive ? 'active' : ''} ${isHypeItem ? 'hype-btn' : ''}`}
          onClick={() => onSelectGame(game.id)}
          onContextMenu={(e) => {
            e.preventDefault();
            setHovered(null);
            setCtxMenu({
              game,
              index,
              x: Math.min(e.clientX + 6, window.innerWidth - 235),
              y: Math.min(e.clientY, window.innerHeight - 260),
            });
          }}
          onMouseEnter={(e) => showTip(e, game.name, subText)}
          onMouseLeave={() => setHovered(null)}
          aria-label={game.name}
        >
          {!iconBroken ? (
            <img
              src={game.iconUrl}
              alt={game.name}
              className="dock-game-img"
              loading="lazy"
              decoding="async"
              onError={() =>
                setBrokenIcons((prev) => ({
                  ...prev,
                  [game.id]: true,
                }))
              }
            />
          ) : (
            <div
              className="dock-game-fallback"
              style={{ background: getAmbientGradient(game.name) }}
            >
              {getInitials(game.name)}
            </div>
          )}
          {showPlatformBadges && (
            <span className={`dock-platform-dot ${game.platform}`}>
              <PlatformBadgeIcon platform={game.platform} size={isHypeItem ? 6 : 9} />
            </span>
          )}
        </button>
      </div>
    );
  };

  return (
    <>
      <aside className="hoyo-sidebar">
        <div className="sidebar-drag-spacer" />

        <div className="sidebar-games">
          {pinnedGames.map((game, index) => renderDockGame(game, index, false))}

          {hypeGames.length > 0 && (
            <>
              <div className="sidebar-hype-divider" title="Hype Games">
                <span>HYPE</span>
              </div>
              {hypeGames.map((game, index) => renderDockGame(game, index, true))}
            </>
          )}
        </div>

        <div className="sidebar-bottom">
          <button
            className="sidebar-util-btn"
            onClick={onAddCustomGame}
            onMouseEnter={(e) =>
              showTip(
                e,
                'Eigenes Spiel hinzufügen',
                window.auroraApi.platform === 'linux' ? 'Programm-Datei verknüpfen' : '.exe-Datei verknüpfen'
              )
            }
            onMouseLeave={() => setHovered(null)}
            aria-label="Spiel hinzufügen"
          >
            <Plus size={16} />
          </button>
          <button
            className="sidebar-util-btn"
            onClick={onRescan}
            onMouseEnter={(e) => showTip(e, 'Bibliothek neu scannen', 'Steam, Epic & Roblox aktualisieren')}
            onMouseLeave={() => setHovered(null)}
            aria-label="Neu scannen"
          >
            <RefreshCw size={14} className={scanning ? 'spin' : ''} />
          </button>
          <button
            className={`sidebar-all-btn ${allGamesOpen ? 'active' : ''}`}
            onClick={onToggleAllGames}
            onMouseEnter={(e) => showTip(e, 'Alle Spiele', 'Steam, Epic, Roblox & Hype Games')}
            onMouseLeave={() => setHovered(null)}
            aria-label="Alle Spiele"
          >
            <HoYoAllGamesIcon size={18} />
          </button>
        </div>
      </aside>

      {hovered && (
        <div
          className="floating-tooltip"
          style={{
            left: '64px',
            top: `${hovered.y}px`,
            transform: 'translateY(-50%)',
          }}
        >
          <span>{hovered.label}</span>
          {hovered.sub && <span className="floating-tooltip-sub">{hovered.sub}</span>}
        </div>
      )}

      {ctxMenu && (
        <div
          className="dock-context-menu"
          style={{ left: `${ctxMenu.x}px`, top: `${ctxMenu.y}px` }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            className="popover-item"
            onClick={() => {
              onLaunchGame(ctxMenu.game);
              setCtxMenu(null);
            }}
          >
            <Play size={15} />
            <span>{ctxMenu.game.isHype ? 'Store / Download öffnen' : 'Spiel starten'}</span>
          </button>
          <button
            className="popover-item"
            onClick={() => {
              onCustomizeGame(ctxMenu.game);
              setCtxMenu(null);
            }}
          >
            <ImageIcon size={15} />
            <span>Hintergrund & Medien</span>
          </button>
          {!ctxMenu.game.isHype && (
            <>
              <div className="popover-sep" />
              <button
                className="popover-item"
                disabled={ctxMenu.index === 0}
                style={{ opacity: ctxMenu.index === 0 ? 0.4 : 1 }}
                onClick={() => {
                  onMovePin(ctxMenu.game.id, 'up');
                  setCtxMenu(null);
                }}
              >
                <ArrowUp size={15} />
                <span>Nach oben schieben</span>
              </button>
              <button
                className="popover-item"
                disabled={ctxMenu.index === pinnedGames.length - 1}
                style={{ opacity: ctxMenu.index === pinnedGames.length - 1 ? 0.4 : 1 }}
                onClick={() => {
                  onMovePin(ctxMenu.game.id, 'down');
                  setCtxMenu(null);
                }}
              >
                <ArrowDown size={15} />
                <span>Nach unten schieben</span>
              </button>
              <div className="popover-sep" />
              <button
                className="popover-item"
                onClick={() => {
                  onUnpin(ctxMenu.game.id);
                  setCtxMenu(null);
                }}
              >
                <PinOff size={15} />
                <span>Aus Leiste lösen</span>
              </button>
              <button
                className="popover-item danger"
                onClick={() => {
                  onUninstallGame(ctxMenu.game);
                  setCtxMenu(null);
                }}
              >
                <Trash2 size={15} />
                <span>
                  {ctxMenu.game.platform === 'custom' ? 'Aus Launcher entfernen' : 'Deinstallieren'}
                </span>
              </button>
            </>
          )}
        </div>
      )}
    </>
  );
});
