// Shared by the settings panel and Electron. Only these IDs can reach the Windows helper.
export const colorProfiles = {
  original: 'Original',
  gaming: 'Gaming',
  vivid: 'Lebendig',
  cinema: 'Kino',
  reading: 'Lesen',
} as const;

export type ColorProfile = keyof typeof colorProfiles;

export interface ColorSettings {
  standard: ColorProfile;
  automatic: boolean;
  games: Record<string, ColorProfile>;
}

export interface ColorStatus {
  profile: ColorProfile;
  state: 'applying' | 'active' | 'error';
}

function isProfile(value: unknown): value is ColorProfile {
  return typeof value === 'string' && Object.hasOwn(colorProfiles, value);
}

export function normalizeColors(raw?: Partial<ColorSettings> | null): ColorSettings {
  const games = raw?.games;
  return {
    standard: isProfile(raw?.standard) ? raw.standard : 'original',
    automatic: raw?.automatic === true,
    games: games && typeof games === 'object' && !Array.isArray(games)
      ? Object.fromEntries(Object.entries(games).filter(([, value]) => isProfile(value)))
      : {},
  };
}

export function gameColor(colors: ColorSettings, id: string): ColorProfile | undefined {
  return colors.automatic && Object.hasOwn(colors.games, id) ? colors.games[id] : undefined;
}

// Set iteration preserves launch order. An explicit "Original" suspends even a
// non-neutral standard, whereas an unassigned game leaves other profiles alone.
export function resolveColor(colors: ColorSettings, running: Iterable<string>): ColorProfile {
  let profile = colors.standard;
  for (const id of running) profile = gameColor(colors, id) ?? profile;
  return profile;
}
