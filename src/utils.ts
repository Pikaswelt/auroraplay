import type { GamePlatform } from './types';

export function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '—';
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(1).replace('.', ',')} GB`;
  const mb = bytes / (1024 * 1024);
  return `${Math.round(mb)} MB`;
}

export function formatPlaytime(minutes?: number): string {
  if (!minutes || minutes <= 0) return 'Noch nicht gespielt';
  if (minutes < 60) return `${minutes} Min.`;
  const hours = minutes / 60;
  return `${hours.toFixed(hours >= 100 ? 0 : 1).replace('.', ',')} Std.`;
}

export function formatLastPlayed(unixSeconds?: number): string {
  if (!unixSeconds || unixSeconds <= 0) return 'Nie';
  const d = new Date(unixSeconds * 1000);
  return d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

export function platformLabel(platform: GamePlatform): string {
  switch (platform) {
    case 'steam':
      return 'Steam';
    case 'epic':
      return 'Epic Games';
    case 'heroic':
      return 'Heroic';
    case 'lutris':
      return 'Lutris';
    case 'roblox':
      return 'Roblox';
    case 'custom':
      return 'Lokal';
    case 'hype':
      return 'Hype Game';
  }
}

export interface CountdownParts {
  released: boolean;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
}

export function getCountdown(isoDate?: string, nowMs = Date.now()): CountdownParts {
  if (!isoDate) {
    return { released: false, days: 0, hours: 0, minutes: 0, seconds: 0 };
  }
  const target = new Date(isoDate).getTime();
  if (Number.isNaN(target)) {
    return { released: false, days: 0, hours: 0, minutes: 0, seconds: 0 };
  }
  const diff = target - nowMs;
  if (diff <= 0) {
    return { released: true, days: 0, hours: 0, minutes: 0, seconds: 0 };
  }
  const totalSec = Math.floor(diff / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  return { released: false, days, hours, minutes, seconds };
}

export function getInitials(name: string): string {
  const words = name.trim().split(/[\s:_-]+/).filter(Boolean);
  if (words.length === 0) return '?';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

export function getAmbientGradient(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  const h1 = hash % 360;
  const h2 = (h1 + 48) % 360;
  return `radial-gradient(circle at 72% 28%, hsla(${h1}, 58%, 36%, 0.65), transparent 56%), radial-gradient(circle at 22% 80%, hsla(${h2}, 52%, 26%, 0.72), transparent 55%), linear-gradient(135deg, #10131b 0%, #191f2e 55%, #0e1118 100%)`;
}
