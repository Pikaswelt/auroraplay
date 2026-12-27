import React, { useMemo, useState } from 'react';
import { Clock, Pin, Play, Plus, Search, X } from 'lucide-react';
import type { GameEntry, GamePlatform } from '../types';
import { formatBytes, formatPlaytime, getAmbientGradient, platformLabel } from '../utils';
import { PlatformBadgeIcon } from './PlatformIcons';

interface AllGamesOverlayProps {
  games: GameEntry[];
  selectedGameId: string | null;
  onClose: () => void;
  onSelectGame: (gameId: string) => void;
  onLaunchGame: (game: GameEntry) => void;
  onTogglePin: (gameId: string) => void;
  onAddCustomGame: () => void;
}

type FilterMode = 'all' | GamePlatform;

export const AllGamesOverlay: React.FC<AllGamesOverlayProps> = React.memo(({
  games,
  selectedGameId,
  onClose,
  onSelectGame,
  onLaunchGame,
  onTogglePin,
  onAddCustomGame,
}) => {
  const [filter, setFilter] = useState<FilterMode>('all');
  const [query, setQuery] = useState('');
  const [brokenPosters, setBrokenPosters] = useState<Record<string, boolean>>({});

  const counts = useMemo(
    () => ({
      all: games.length,
      steam: games.filter((g) => g.platform === 'steam').length,
      epic: games.filter((g) => g.platform === 'epic').length,
      heroic: games.filter((g) => g.platform === 'heroic').length,
      lutris: games.filter((g) => g.platform === 'lutris').length,
      roblox: games.filter((g) => g.platform === 'roblox').length,
      hype: games.filter((g) => g.platform === 'hype').length,
      custom: games.filter((g) => g.platform === 'custom').length,
    }),
    [games]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return games.filter((g) => {
      if (filter !== 'all' && g.platform !== filter) return false;
      if (q && !g.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [games, filter, query]);

  return (
    <div className="all-games-overlay">
      <div className="all-games-header">
        <div className="all-games-title-group">
          <h2 className="all-games-title">Alle Spiele</h2>
          <span className="all-games-count">
            {filtered.length} von {games.length} in AuroraPlay
          </span>
        </div>
        <button className="modal-close-btn" onClick={onClose} aria-label="Schließen">
          <X size={18} />
        </button>
      </div>

      <div className="all-games-toolbar">
        <div className="filter-pills">
          <button
            className={`filter-pill ${filter === 'all' ? 'active' : ''}`}
            onClick={() => setFilter('all')}
          >
            Alle ({counts.all})
          </button>
          <button
            className={`filter-pill ${filter === 'steam' ? 'active' : ''}`}
            onClick={() => setFilter('steam')}
          >
            Steam ({counts.steam})
          </button>
          <button
            className={`filter-pill ${filter === 'epic' ? 'active' : ''}`}
            onClick={() => setFilter('epic')}
          >
            Epic Games ({counts.epic})
          </button>
          {counts.heroic > 0 && (
            <button
              className={`filter-pill ${filter === 'heroic' ? 'active' : ''}`}
              onClick={() => setFilter('heroic')}
            >
              Heroic ({counts.heroic})
            </button>
          )}
          {counts.lutris > 0 && (
            <button
              className={`filter-pill ${filter === 'lutris' ? 'active' : ''}`}
              onClick={() => setFilter('lutris')}
            >
              Lutris ({counts.lutris})
            </button>
          )}
          {counts.roblox > 0 && (
            <button
              className={`filter-pill ${filter === 'roblox' ? 'active' : ''}`}
              onClick={() => setFilter('roblox')}
            >
              Roblox ({counts.roblox})
            </button>
          )}
          {counts.hype > 0 && (
            <button
              className={`filter-pill ${filter === 'hype' ? 'active' : ''}`}
              onClick={() => setFilter('hype')}
            >
              Hype Games ({counts.hype})
            </button>
          )}
          <button
            className={`filter-pill ${filter === 'custom' ? 'active' : ''}`}
            onClick={() => setFilter('custom')}
          >
            Eigene ({counts.custom})
          </button>
        </div>

        <div className="search-add-group">
          <div className="hoyo-search-box">
            <Search size={15} />
            <input
              type="text"
              placeholder="Spiel suchen…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <button className="hoyo-btn-gold" onClick={onAddCustomGame}>
            <Plus size={16} />
            <span>Spiel hinzufügen</span>
          </button>
        </div>
      </div>

      <div className="all-games-grid">
        {filtered.map((game) => {
          const posterSrc = game.capsuleUrl || game.heroUrl || game.headerUrl;
          const isBroken = brokenPosters[game.id] || !posterSrc;

          return (
            <div
              key={game.id}
              className={`game-poster-card ${selectedGameId === game.id ? 'selected' : ''}`}
              onClick={() => {
                onSelectGame(game.id);
                onClose();
              }}
            >
              {!isBroken ? (
                <img
                  src={posterSrc}
                  alt={game.name}
                  className="poster-img"
                  loading="lazy"
                  decoding="async"
                  onError={() => setBrokenPosters((prev) => ({ ...prev, [game.id]: true }))}
                />
              ) : (
                <div
                  className="poster-fallback"
                  style={{ background: getAmbientGradient(game.name) }}
                >
                  {game.name}
                </div>
              )}

              <div className="poster-top-badges">
                <span className={`poster-platform-pill ${game.platform}`}>
                  <PlatformBadgeIcon platform={game.platform} size={11} />
                  {platformLabel(game.platform)}
                </span>
                {!game.isHype && (
                  <button
                    className={`poster-pin-btn ${game.pinned ? 'pinned' : ''}`}
                    title={game.pinned ? 'Aus linker Leiste lösen' : 'An linke Leiste anpinnen'}
                    onClick={(e) => {
                      e.stopPropagation();
                      onTogglePin(game.id);
                    }}
                  >
                    <Pin size={14} />
                  </button>
                )}
              </div>

              <div className="poster-footer">
                <div className="poster-name">{game.name}</div>
                <div className="poster-meta">
                  {game.isHype
                    ? `Release: ${game.releaseLabel ?? 'Bald'}`
                    : game.playtimeMinutes
                      ? formatPlaytime(game.playtimeMinutes)
                      : formatBytes(game.sizeBytes)}
                </div>
                <button
                  className="poster-hover-launch"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (game.isHype) {
                      onSelectGame(game.id);
                      onClose();
                    } else {
                      onLaunchGame(game);
                    }
                  }}
                >
                  {game.isHype ? <Clock size={13} /> : <Play size={13} fill="currentColor" />}
                  <span>{game.isHype ? 'Countdown ansehen' : 'Spiel starten'}</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
});
