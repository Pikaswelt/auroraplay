# AuroraPlay

A high-performance, unified desktop game launcher built with **Electron, React 19, TypeScript, and Vite** for **Windows** and **Arch Linux**. AuroraPlay automatically discovers your installed **Steam**, **Epic Games**, **Heroic Games Launcher** (Epic, GOG, Amazon & Sideload), **Lutris** (Wine/Proton/UMU), and **Roblox** (Roblox Player / Bloxstrap / Fishstrap / Microsoft Store on Windows + Sober / Vinegar on Arch Linux) libraries alongside any **custom games**, presenting them in a sleek, frameless showcase interface with live animated video backgrounds, news feeds, gamepad navigation, and PC storage analytics.

## AuroraPlay Trailer

The YouTube edition showcases AuroraPlay's example library, a simulated NTE launch, controller navigation, game profiles, and AMD and NVIDIA graphics settings.

[![Watch the AuroraPlay trailer](assets/trailer/preview.gif)](assets/trailer/auroraplay-youtube-v4.mp4)

[Watch or download the full 1080p trailer](assets/trailer/auroraplay-youtube-v4.mp4) · [Example game cover sources](assets/trailer/GAME_COVERS.md)

The library artwork illustrates example games and isn't a screenshot of a user's personal library.

## Features

- **Unified Game Discovery (Steam, Epic, Heroic, Lutris & Roblox):** Automatically scans Steam libraries (native & Flatpak), Epic Games (official Windows manifests + standalone Legendary), **Heroic Games Launcher** (Epic, GOG, Amazon & Sideloaded apps — native & Flatpak, launching headless via `--no-gui` with Heroic's Wine/Proton & EAC/BattlEye runtimes), **Lutris** (`pga.db` + game YAML configs — native & Flatpak, launching via `lutris:rungameid` with configured prefixes & EAC/BattlEye runtimes), and **Roblox** (Roblox Player, Bloxstrap, Fishstrap, Microsoft Store on Windows; **Sober** & Vinegar on Arch Linux).
- **Automatic Live Playtime Tracker:** Tracks play sessions automatically for **Steam**, **Epic Games**, **Heroic**, **Lutris**, **Roblox**, and **Custom** games on both Windows and Linux (`/proc` native + Proton/Wine `.exe` detection) — including live `"Läuft gerade…"` status and persistent minute-by-minute saving.
- **Live Animated Video Backgrounds:** Automatically streams official game trailers (HLS via lazy-loaded `hls.js` or native MP4/WebM) or custom local video wallpapers with hardware-accelerated decoding, quality presets (`Auto`, `High`, `Medium`, `Low`), visual presets (`Vivid`, `Balanced`, `Soft`), mute/unmute, and play/pause controls.
- **Zero-Overhead GPU Parallax:** Smooth mouse-reactive background parallax driven via `requestAnimationFrame` and CSS custom properties with zero React re-renders.
- **News & Banner Carousel:** Fetches live game news, patch notes, and screenshots directly from Steam & Epic APIs with an in-app article reader and disk caching.
- **Full Gamepad / Controller Support:** Navigate your library, launch games, pause video, and open overlays with Xbox, DualSense, Switch Pro, or XInput controllers (zero-idle-CPU polling when no controller is connected).
- **PC Storage Analyzer & 1-Click Management:** Visual segmented drive storage breakdown across Steam, Epic, and custom games, plus desktop shortcut creation, folder access, custom artwork/video overrides, sidebar pinning/reordering, and direct uninstall.
- **System Tray & Low Resource Footprint:** Minimizes cleanly to the system tray with quick-launch menu, automatically pausing background video decoding and throttling hidden windows to ~0% GPU/CPU usage while you play.

## Performance Architecture

- **Async Streaming Media Protocol:** Custom `media://` protocol streams local images and videos via chunked `fs.createReadStream` (no blocking `readFileSync` RAM spikes).
- **Non-Blocking Library Scanner:** Cached Steam registry lookup, cached executable icon extraction, and asynchronous folder-size resolution so large game libraries never freeze startup.
- **Code-Split Bundle:** Heavy dependencies (`hls.js` ~600 KB) and modals/overlays are dynamically lazy-loaded on demand.
- **Hardware Acceleration:** GPU rasterization, zero-copy compositing, accelerated video decode, and CSS `content-visibility: auto` for smooth scrolling across large libraries.

## Getting Started

### Windows Installer / Portable (Recommended)

Download the latest Windows installer (`AuroraPlay-*-Setup.exe`) or portable executable (`AuroraPlay-*-Portable.exe`) directly from the [GitHub Releases](https://github.com/Pikaswelt/auroraplay/releases) page.

### Arch Linux (`.pacman` / `AppImage` / `PKGBUILD`)

1. **Pacman package (Recommended on Arch / EndeavourOS / CachyOS / Manjaro):**
   Download `AuroraPlay-*-arch-x64.pacman` from [GitHub Releases](https://github.com/Pikaswelt/auroraplay/releases) and install with:
   ```bash
   sudo pacman -U AuroraPlay-*-arch-x64.pacman
   ```
2. **Build native Arch package via `PKGBUILD`:**
   ```bash
   cd packaging/arch
   makepkg -si
   ```
3. **AppImage:** Download `AuroraPlay-*-linux-x64.AppImage`, make it executable (`chmod +x`), and run.

> **Roblox on Arch Linux:** Install [Sober](https://sober.vinegarhq.org/) (`flatpak install flathub org.vinegarhq.Sober`). AuroraPlay automatically detects Sober, launches it directly, fetches Roblox Announcements news, and tracks live playtime.
>
> **Heroic & Lutris on Arch Linux:** Install `lutris` (`sudo pacman -S lutris`) and/or `heroic-games-launcher-bin` (AUR / Flatpak). AuroraPlay automatically scans installed Heroic (Epic, GOG, Amazon, Sideload) and Lutris libraries and launches games directly through Heroic/Lutris so your Wine/Proton-GE prefixes and Linux EAC/BattlEye runtimes work seamlessly.

### Build from Source

- **Node.js** 20+
- **Windows 10 / 11** or **Arch Linux** (X11 & Wayland supported)

```bash
git clone https://github.com/Pikaswelt/auroraplay.git
cd auroraplay
npm install
npm run start:build
```

To build distribution packages locally:

```bash
npm run dist:win     # Windows NSIS + Portable
npm run dist:linux   # Arch Linux .pacman + Linux AppImage
npm run dist:arch    # Arch Linux .pacman only
```

### Scripts

| Command | Description |
| --- | --- |
| `npm run build` | Build both renderer (Vite) and Electron main/preload (TypeScript) |
| `npm start` | Launch AuroraPlay using the built output |
| `npm run start:build` | Build and launch AuroraPlay |
| `npm run dev:renderer` | Run Vite dev server for renderer development |

## License

MIT
