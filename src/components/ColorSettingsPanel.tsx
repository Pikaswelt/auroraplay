import React, { useEffect, useState } from 'react';
import { BookOpen, Clapperboard, Gamepad2, Monitor, Palette } from 'lucide-react';
import { colorProfiles, type ColorProfile, type ColorSettings, type ColorStatus } from '../../electron/colorProfiles';
import type { GameEntry } from '../types';
import { platformLabel } from '../utils';

const presets = {
  original: { icon: Monitor, description: 'Unveränderte Bildschirmfarben.' },
  gaming: { icon: Gamepad2, description: 'Hellere Schatten und kräftigere Farben für mehr Sicht in dunklen Szenen.' },
  vivid: { icon: Palette, description: 'Intensive Farben mit höherer Sättigung und mehr Kontrast.' },
  cinema: { icon: Clapperboard, description: 'Warme Farbtöne und ein stärkerer Hell-Dunkel-Kontrast.' },
  reading: { icon: BookOpen, description: 'Weniger Blau und sanftere Kontraste zum Lesen.' },
};
const ids = Object.keys(colorProfiles) as ColorProfile[];

interface Props {
  colors: ColorSettings;
  games: GameEntry[];
  selectedGameId: string | null;
  save: (colors: ColorSettings) => Promise<void>;
}

export function ColorSettingsPanel({ colors, games, selectedGameId, save }: Props) {
  const [status, setStatus] = useState<ColorStatus>();
  const [selection, setSelection] = useState(selectedGameId);
  const library = games.filter(g => !g.isHype).sort((a, b) => a.name.localeCompare(b.name, 'de'));
  const gameId = library.find(g => g.id === selection)?.id ?? library[0]?.id;

  useEffect(() => {
    const unsubscribe = window.auroraApi.onColorStatus(setStatus);
    void window.auroraApi.getColorStatus().then(current => setStatus(prev => prev ?? current));
    return unsubscribe;
  }, []);

  function assign(value: string) {
    const games = { ...colors.games };
    if (value) games[gameId] = value as ColorProfile;
    else delete games[gameId];
    void save({ ...colors, games });
  }

  return (
    <>
      <div className="setting-card-col">
        <div className="color-heading">
          <span className="setting-label">Standardprofil</span>
          <span role="status" className="color-status">
            {status?.state === 'active' && 'Aktiv · ' + colorProfiles[status.profile]}
            {status?.state === 'applying' && 'Wird angewendet …'}
          </span>
        </div>
        <div className="color-presets">
          {ids.map(id => {
            const Icon = presets[id].icon;
            return (
              <button key={id} aria-pressed={colors.standard === id} title={presets[id].description}
                onClick={() => void save({ ...colors, standard: id })}>
                <Icon size={19} />
                {colorProfiles[id]}
              </button>
            );
          })}
        </div>
        <div className="setting-desc">{presets[colors.standard].description}</div>
        {status?.state === 'error' && (
          <div className="color-error" role="alert">
            Windows konnte das Profil „{colorProfiles[status.profile]}“ nicht anwenden.
            <button className="filter-pill" onClick={() => void save(colors)}>Erneut versuchen</button>
          </div>
        )}
      </div>
      <div className="setting-card-col">
        <div className="color-heading">
          <span className="setting-label">Profilwechsel</span>
          <div className="filter-pills">
            {[false, true].map(automatic => (
              <button key={String(automatic)} aria-pressed={colors.automatic === automatic}
                className={'filter-pill' + (colors.automatic === automatic ? ' active' : '')}
                onClick={() => void save({ ...colors, automatic })}>
                {automatic ? 'Pro Spiel' : 'Manuell'}
              </button>
            ))}
          </div>
        </div>
        {colors.automatic ? (
          <>
            <div className="setting-desc">
              Beim Spielstart wechselt das Profil automatisch. Danach gilt wieder das Standardprofil.
            </div>
            {gameId ? (
              <div className="color-assignment">
                <label>Spiel
                  <select value={gameId} onChange={event => setSelection(event.target.value)}>
                    {library.map(game => (
                      <option key={game.id} value={game.id}>
                        {game.name} · {platformLabel(game.platform)}
                        {Object.hasOwn(colors.games, game.id) && ' · ' + colorProfiles[colors.games[game.id]]}
                      </option>
                    ))}
                  </select>
                </label>
                <label>Farbprofil
                  <select value={colors.games[gameId] ?? ''} onChange={event => assign(event.target.value)}>
                    <option value="">Standard ({colorProfiles[colors.standard]})</option>
                    {ids.map(id => <option key={id} value={id}>{colorProfiles[id]}</option>)}
                  </select>
                </label>
              </div>
            ) : <div className="setting-desc">Füge zuerst ein Spiel zu deiner Bibliothek hinzu.</div>}
          </>
        ) : (
          <div className="setting-desc">Das Standardprofil bleibt auch beim Spielen aktiv. Deine Spielprofile bleiben gespeichert.</div>
        )}
      </div>
      <div className="setting-desc">
        Gilt für alle Bildschirme, solange AuroraPlay läuft, auch im Infobereich.
        Beim Beenden werden die vorherigen Farben wiederhergestellt.
        Für den Windows-Start kannst du unter „Allgemein“ den Autostart aktivieren.
      </div>
    </>
  );
}
