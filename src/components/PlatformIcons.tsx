import React from 'react';
import type { GamePlatform } from '../types';

export const HoYoStarLogo: React.FC<{ size?: number; className?: string }> = ({
  size = 22,
  className,
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 32 32"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
  >
    <path
      d="M16 2.2C16.8 9.8 22.2 15.2 29.8 16C22.2 16.8 16.8 22.2 16 29.8C15.2 22.2 9.8 16.8 2.2 16C9.8 15.2 15.2 9.8 16 2.2Z"
      fill="url(#hoyoStarGrad)"
    />
    <circle cx="24.5" cy="7.5" r="1.9" fill="#FFD13B" opacity="0.92" />
    <defs>
      <linearGradient id="hoyoStarGrad" x1="4" y1="4" x2="28" y2="28" gradientUnits="userSpaceOnUse">
        <stop stopColor="#FFF5C4" />
        <stop offset="0.45" stopColor="#FFD13B" />
        <stop offset="1" stopColor="#F5A623" />
      </linearGradient>
    </defs>
  </svg>
);

/** Exact HoYoPlay top-right hexagonal nut Settings icon */
export const HoYoHexSettingsIcon: React.FC<{ size?: number }> = ({ size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 3.2L19.6 7.6V16.4L12 20.8L4.4 16.4V7.6L12 3.2Z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);

/** Exact HoYoPlay top-right bare thin Minus icon */
export const HoYoMinusIcon: React.FC<{ size?: number }> = ({ size = 17 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
    <line x1="5" y1="12" x2="19" y2="12" />
  </svg>
);

/** Clean bare thin Maximize / Fullscreen icon */
export const HoYoMaximizeIcon: React.FC<{ size?: number; maximized?: boolean }> = ({
  size = 15,
  maximized = false,
}) =>
  maximized ? (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="4.5" y="7.5" width="11.5" height="11.5" rx="2" />
      <path d="M8.5 7.5V5.5a1.5 1.5 0 0 1 1.5-1.5h8.5A1.5 1.5 0 0 1 20 5.5V14a1.5 1.5 0 0 1-1.5 1.5h-2" />
    </svg>
  ) : (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="4.5" y="4.5" width="15" height="15" rx="2.2" />
    </svg>
  );

/** Exact HoYoPlay top-right bare thin Close X icon */
export const HoYoCloseIcon: React.FC<{ size?: number }> = ({ size = 17 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
    <line x1="6" y1="6" x2="18" y2="18" />
    <line x1="18" y1="6" x2="6" y2="18" />
  </svg>
);

/** Exact HoYoPlay bottom-left 3-squares + plus "All Games" hub icon */
export const HoYoAllGamesIcon: React.FC<{ size?: number }> = ({ size = 19 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
    <rect x="3.5" y="3.5" width="7" height="7" rx="1.6" />
    <rect x="3.5" y="13.5" width="7" height="7" rx="1.6" />
    <rect x="13.5" y="13.5" width="7" height="7" rx="1.6" />
    <path
      d="M17 4.2v5.6M14.2 7h5.6"
      stroke="currentColor"
      strokeWidth="2.1"
      strokeLinecap="round"
    />
  </svg>
);

export const SteamIcon: React.FC<{ size?: number; className?: string }> = ({
  size = 15,
  className,
}) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className}>
    <path d="M12 2a10 10 0 0 0-9.84 8.21l5.28 2.18a2.84 2.84 0 0 1 1.61-.5c.09 0 .18.01.27.02l2.35-3.41v-.05a3.78 3.78 0 1 1 3.78 3.78h-.09l-3.36 2.4c0 .08.01.16.01.24a2.85 2.85 0 0 1-5.66.44L2.5 13.7A10 10 0 1 0 12 2Zm-3.78 14.37-1.22-.5a2.14 2.14 0 0 0 3.92-.92 2.13 2.13 0 0 0-2.7-2.06l1.26.52a1.57 1.57 0 1 1-1.26 2.96Zm9.75-7.92a2.52 2.52 0 1 0-5.04 0 2.52 2.52 0 0 0 5.04 0Zm-4.4 0a1.88 1.88 0 1 1 3.76 0 1.88 1.88 0 0 1-3.76 0Z" />
  </svg>
);

export const EpicIcon: React.FC<{ size?: number; className?: string }> = ({
  size = 15,
  className,
}) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className}>
    <path d="M4.5 2.5h15a1.5 1.5 0 0 1 1.5 1.5v13.1c0 .65-.37 1.24-.95 1.53l-7.38 3.69a1.5 1.5 0 0 1-1.34 0l-7.38-3.69A1.7 1.7 0 0 1 3 17.1V4a1.5 1.5 0 0 1 1.5-1.5Zm3.5 4v10h2.2v-4.1h3.5v-1.9h-3.5V8.4h4.2V6.5H8Zm7.2 10h2.1V6.5h-2.1v10Z" />
  </svg>
);

export const HeroicIcon: React.FC<{ size?: number; className?: string }> = ({
  size = 15,
  className,
}) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className}>
    <path d="M12 2.2 4 5.5v6.4c0 4.9 3.4 9.3 8 10.6 4.6-1.3 8-5.7 8-10.6V5.5l-8-3.3Zm-1.2 4.3h2.4l.7 6.8h-3.8l.7-6.8Zm.1 8.4h2.2l-.3 2.5h-1.6l-.3-2.5Z" />
  </svg>
);

export const LutrisIcon: React.FC<{ size?: number; className?: string }> = ({
  size = 15,
  className,
}) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className}>
    <path d="M12 2.5a9.5 9.5 0 1 0 0 19 9.5 9.5 0 0 0 0-19Zm-3.6 5.3a1.9 1.9 0 1 1 0 3.8 1.9 1.9 0 0 1 0-3.8Zm7.2 0a1.9 1.9 0 1 1 0 3.8 1.9 1.9 0 0 1 0-3.8ZM12 18.2c-2.6 0-4.7-1.4-5.4-3.4h10.8c-.7 2-2.8 3.4-5.4 3.4Z" />
  </svg>
);

export const RobloxIcon: React.FC<{ size?: number; className?: string }> = ({
  size = 15,
  className,
}) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className}>
    <path d="M6.4 2.2 21.8 6.3 17.6 21.8 2.2 17.7 6.4 2.2Zm3.9 7.6-1.3 4.8 4.8 1.3 1.3-4.8-4.8-1.3Z" />
  </svg>
);

export const CustomPcIcon: React.FC<{ size?: number; className?: string }> = ({
  size = 15,
  className,
}) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={className}>
    <rect x="3" y="4" width="18" height="12" rx="2.2" />
    <path d="M8 20h8M12 16v4" strokeLinecap="round" />
  </svg>
);

export const HypeSparkleIcon: React.FC<{ size?: number; className?: string }> = ({
  size = 11,
  className,
}) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className}>
    <path d="M12 3.5c.5 4.9 3.6 8 8.5 8.5-4.9.5-8 3.6-8.5 8.5-.5-4.9-3.6-8-8.5-8.5 4.9-.5 8-3.6 8.5-8.5Z" />
  </svg>
);

export const PlatformBadgeIcon: React.FC<{ platform: GamePlatform; size?: number }> = ({
  platform,
  size = 13,
}) => {
  if (platform === 'steam') return <SteamIcon size={size} />;
  if (platform === 'epic') return <EpicIcon size={size} />;
  if (platform === 'heroic') return <HeroicIcon size={size} />;
  if (platform === 'lutris') return <LutrisIcon size={size} />;
  if (platform === 'roblox') return <RobloxIcon size={size} />;
  if (platform === 'hype') return <HypeSparkleIcon size={size} />;
  return <CustomPcIcon size={size} />;
};
