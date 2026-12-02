# AuroraPlay

A high-performance, unified desktop game launcher built with **Electron, React 19, TypeScript, and Vite**. AuroraPlay automatically discovers your installed **Steam** and **Epic Games** libraries alongside any **custom `.exe` games**, presenting them in a sleek, frameless showcase interface with live animated video backgrounds, news feeds, gamepad navigation, and PC storage analytics.

## Features

- **Unified Game Discovery:** Automatically scans all Steam libraries (including playtime, last played, size, and local artwork) and Epic Games installations, plus full support for adding custom `.exe` games with launch arguments.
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

### Prerequisites

- **Node.js** 20+
- **Windows 10 / 11** (Steam & Epic Games auto-detection uses Windows paths/registry)

### Installation & Run

```bash
git clone https://github.com/Pikaswelt/auroraplay.git
cd auroraplay
npm install
npm run start:build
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
