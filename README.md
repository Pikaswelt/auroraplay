# AuroraPlay

A high-performance, unified desktop game launcher built with **Electron, React 19, TypeScript, and Vite**. AuroraPlay automatically discovers your installed **Steam** and **Epic Games** libraries alongside any **custom `.exe` games**, presenting them in a sleek, frameless showcase interface with live animated video backgrounds, news feeds, gamepad navigation, and PC storage analytics.

## AuroraPlay Trailer

The YouTube edition showcases AuroraPlay's example library, a simulated NTE launch, controller navigation, game profiles, and AMD and NVIDIA graphics settings.

[![Watch the AuroraPlay trailer](assets/trailer/preview.gif)](assets/trailer/auroraplay-youtube-v4.mp4)

[Watch or download the full 1080p trailer](assets/trailer/auroraplay-youtube-v4.mp4) · [Example game cover sources](assets/trailer/GAME_COVERS.md)

The library artwork illustrates example games and isn't a screenshot of a user's personal library.

## Features

- **Unified Game Discovery & Rich Epic Games Support:** Automatically scans all Steam libraries (playtime, last played, size, local artwork) and Epic Games installations (including real `LastPlayedGame` timestamps from `GameUserSettings.ini`, game versions, and universal HD artwork, trailers & news enrichment), plus full support for custom `.exe` games with launch arguments.
- **Automatic Live Playtime Tracker:** Tracks play sessions automatically for **Custom `.exe`**, **Epic Games**, and **Steam** games launched through AuroraPlay — including live `"Läuft gerade…"` status and persistent minute-by-minute saving.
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

Download the latest Windows installer (`AuroraPlay-*-nsis.exe`) or portable executable (`AuroraPlay-*-portable.exe`) directly from the [GitHub Releases](https://github.com/Pikaswelt/auroraplay/releases) page.

### Build from Source

- **Node.js** 20+
- **Windows 10 / 11** (Steam & Epic Games auto-detection uses Windows paths/registry)

```bash
git clone https://github.com/Pikaswelt/auroraplay.git
cd auroraplay
npm install
npm run start:build
```

To build Windows `.exe` binaries locally:

```bash
npm run dist:win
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
