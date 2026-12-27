<div align="center">

<img src="public/auroraplay-icon.png" width="92" alt="">

# AuroraPlay

**Launch your PC games from one library on Windows and Linux.**

[![Latest release](https://img.shields.io/github/v/release/Pikaswelt/auroraplay?label=Download&color=76e5cb&style=for-the-badge)](https://github.com/Pikaswelt/auroraplay/releases/latest)

[Installation](#installation) · [Build from source](#build-from-source) · [Report an issue](https://github.com/Pikaswelt/auroraplay/issues)

[![AuroraPlay trailer showing the library and controller navigation](assets/trailer/preview.gif)](assets/trailer/auroraplay-youtube-v4.mp4)

[Watch the 1080p trailer](assets/trailer/auroraplay-youtube-v4.mp4) · [Demo artwork credits](assets/trailer/GAME_COVERS.md)

</div>

## Your first launch

AuroraPlay scans for installed games and adds them to your library. The trailer shows an example collection. **No games or upcoming releases are pinned as samples.** If the scan finds nothing, your library stays empty until you add a game or update your library paths.

| Source | What AuroraPlay detects |
| --- | --- |
| Steam | Installed games across library folders, including Flatpak on Linux |
| Epic Games | Epic Games Launcher manifests and Legendary installs |
| Roblox | Roblox Player, Bloxstrap, Fishstrap and Microsoft Store on Windows, Sober and Vinegar on Linux |
| Heroic & Lutris | Heroic libraries and Lutris games with their configured runners |
| Custom games | Games you add manually |

## Inside the launcher

- **Play from the couch.** Browse with a controller, pin favorites and launch games from the sidebar.
- **Make each game your own.** Choose custom artwork or a local video, or let a trailer play in the background.
- **Catch up before playing.** Read Steam and Epic news and patch notes in the launcher.
- **Track time and disk space.** See playtime across launchers, compare install sizes and open a game's folder.

## Installation

[**Get the latest release**](https://github.com/Pikaswelt/auroraplay/releases/latest) and choose a file from **Assets**.

| Platform | File | How to start |
| --- | --- | --- |
| Windows 10 / 11 | `*-Setup.exe` | Run the installer |
| Windows portable | `*-Portable.exe` | Run the executable directly |
| Arch Linux | `*-arch-x64.pacman` | Run `sudo pacman -U ./AuroraPlay-*-arch-x64.pacman` in the download folder |
| Linux x86_64 | `*.AppImage` | Make the file executable, then launch it |

### Updates

Upgrading from **1.9.1 or earlier**? Install the latest release once to enable update checks.

From 1.9.2, the Windows installer edition and Linux AppImage check GitHub when the launcher opens and download stable updates in the background. Choose when to restart to install. You can also use **Nach Updates suchen** in the tray menu.

Windows Portable and Arch packages notify you when a release is available. Replace the portable file or update through your package manager.

<details>
<summary>Arch Linux setup and optional launchers</summary>

To build the Arch package from a local checkout, run `cd packaging/arch` followed by `makepkg -si`.

For Roblox, install [Sober](https://sober.vinegarhq.org/) with `flatpak install flathub org.vinegarhq.Sober`. For other libraries, install Lutris with `sudo pacman -S lutris` or get Heroic from Flatpak or the AUR.

</details>

## Build from Source

Built with Electron, React 19, TypeScript and Vite.

- **Node.js** 20+
- **Windows 10 / 11** or **Arch Linux** (X11 & Wayland supported)

```bash
git clone https://github.com/Pikaswelt/auroraplay.git
cd auroraplay
npm ci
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

[MIT](LICENSE)
