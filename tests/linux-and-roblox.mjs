import assert from 'node:assert/strict';
import fs from 'node:fs';
import Module from 'node:module';
import os from 'node:os';
import path from 'node:path';

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'auroraplay-test-'));

// Mock 'electron' module so compiled dist-electron/*.cjs can be unit-tested in plain Node
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') {
    return {
      app: {
        isPackaged: false,
        getPath: () => tmpRoot,
        getFileIcon: async () => ({ isEmpty: () => true, toDataURL: () => '' }),
      },
      screen: {
        getPrimaryDisplay: () => ({ displayFrequency: 144, bounds: { x: 0, y: 0, width: 1920, height: 1080 } }),
      },
    };
  }
  return origLoad.apply(this, arguments);
};

const require = Module.createRequire(import.meta.url);
const scanners = require('../dist-electron/scanners.cjs');
const playtime = require('../dist-electron/playtime.cjs');

try {
  // The catalog must never populate an unconfigured profile.
  {
    const selection = path.join(tmpRoot, 'hype-games.json');
    assert.deepEqual(scanners.selectedHypeGames(), []);
    for (const invalid of ['{', '{}', '[]', '["unknown"]']) {
      fs.writeFileSync(selection, invalid);
      assert.deepEqual(scanners.selectedHypeGames(), []);
    }
    fs.writeFileSync(selection, '["hype:ananta","hype:ananta"]');
    assert.deepEqual(scanners.selectedHypeGames().map(g => g.id), ['hype:ananta']);
    fs.writeFileSync(selection, '["hype:silver-palace","hype:ananta"]');
    assert.deepEqual(scanners.selectedHypeGames().map(g => g.id), ['hype:silver-palace', 'hype:ananta']);
  }

  // 1) Roblox Windows Official Player (picks newest version-* dir by mtime)
  {
    const fakeHome = path.join(tmpRoot, 'win-official');
    const localAppData = path.join(fakeHome, 'AppData', 'Local');
    const oldDir = path.join(localAppData, 'Roblox', 'Versions', 'version-old111');
    const newDir = path.join(localAppData, 'Roblox', 'Versions', 'version-new222');
    fs.mkdirSync(oldDir, { recursive: true });
    fs.mkdirSync(newDir, { recursive: true });
    const oldExe = path.join(oldDir, 'RobloxPlayerBeta.exe');
    const newExe = path.join(newDir, 'RobloxPlayerBeta.exe');
    fs.writeFileSync(oldExe, 'old');
    fs.writeFileSync(newExe, 'new');
    const oldTime = new Date(Date.now() - 60_000);
    fs.utimesSync(oldExe, oldTime, oldTime);

    const detected = scanners.detectRobloxInstall('win32', { LOCALAPPDATA: localAppData }, fakeHome);
    assert.ok(detected, 'Expected Windows official Roblox install');
    assert.equal(detected.executablePath, newExe);
    assert.equal(detected.launchArgs, '--app');
    assert.equal(detected.version, 'version-new222');
  }

  // 2) Roblox Windows Bloxstrap priority
  {
    const fakeHome = path.join(tmpRoot, 'win-bloxstrap');
    const localAppData = path.join(fakeHome, 'AppData', 'Local');
    const strapDir = path.join(localAppData, 'Bloxstrap');
    const verDir = path.join(strapDir, 'Versions', 'version-bs999');
    fs.mkdirSync(verDir, { recursive: true });
    const strapExe = path.join(strapDir, 'Bloxstrap.exe');
    fs.writeFileSync(strapExe, 'strap');
    fs.writeFileSync(path.join(verDir, 'RobloxPlayerBeta.exe'), 'player');

    const detected = scanners.detectRobloxInstall('win32', { LOCALAPPDATA: localAppData }, fakeHome);
    assert.ok(detected, 'Expected Bloxstrap Roblox install');
    assert.equal(detected.executablePath, strapExe);
    assert.equal(detected.runtimeLabel, 'Bloxstrap');
    assert.equal(detected.version, 'version-bs999');
  }

  // 3) Roblox Windows Microsoft Store UWP fallback
  {
    const fakeHome = path.join(tmpRoot, 'win-uwp');
    const localAppData = path.join(fakeHome, 'AppData', 'Local');
    fs.mkdirSync(path.join(localAppData, 'Packages', 'ROBLOXCORPORATION.ROBLOX_55nm5eh3cm0pr'), {
      recursive: true,
    });

    const detected = scanners.detectRobloxInstall('win32', { LOCALAPPDATA: localAppData }, fakeHome);
    assert.ok(detected, 'Expected UWP Roblox install');
    assert.equal(detected.launchUri, 'roblox:');
    assert.equal(detected.runtimeLabel, 'Microsoft Store');
  }

  // 4) Roblox Arch Linux Sober (Flatpak user install)
  {
    const fakeHome = path.join(tmpRoot, 'linux-sober');
    const fpDir = path.join(fakeHome, '.local', 'share', 'flatpak', 'app', 'org.vinegarhq.Sober');
    const dataDir = path.join(fakeHome, '.var', 'app', 'org.vinegarhq.Sober');
    fs.mkdirSync(fpDir, { recursive: true });
    fs.mkdirSync(dataDir, { recursive: true });

    const detected = scanners.detectRobloxInstall('linux', {}, fakeHome);
    assert.ok(detected, 'Expected Arch Linux Sober Flatpak install');
    assert.equal(detected.launchUri, 'flatpak:org.vinegarhq.Sober');
    assert.equal(detected.installDir, dataDir);
    assert.equal(detected.runtimeLabel, 'Sober');
  }

  // 5) Roblox Arch Linux native binary fallback
  {
    const fakeHome = path.join(tmpRoot, 'linux-sober-bin');
    const binDir = path.join(fakeHome, '.local', 'bin');
    fs.mkdirSync(binDir, { recursive: true });
    const soberBin = path.join(binDir, 'sober');
    fs.writeFileSync(soberBin, '#!/bin/sh\n', { mode: 0o755 });

    const detected = scanners.detectRobloxInstall('linux', {}, fakeHome);
    assert.ok(detected, 'Expected native Linux Sober binary');
    assert.equal(detected.executablePath, soberBin);
    assert.equal(detected.launchUri, soberBin);
  }

  // 6) Roblox none installed -> null
  {
    const emptyHome = path.join(tmpRoot, 'empty-home');
    fs.mkdirSync(emptyHome, { recursive: true });
    if (!fs.existsSync('/var/lib/flatpak/app/org.vinegarhq.Sober') && !fs.existsSync('/usr/bin/sober')) {
      assert.equal(scanners.detectRobloxInstall('linux', {}, emptyHome), null);
    }
    assert.equal(scanners.detectRobloxInstall('win32', { LOCALAPPDATA: path.join(emptyHome, 'Local') }, emptyHome), null);
  }

  // 7) Linux executable finder supports native ELF/+x and Proton .exe while ignoring .so & crash handlers
  if (process.platform === 'linux') {
    const gameDir = path.join(tmpRoot, 'game-dir');
    fs.mkdirSync(gameDir, { recursive: true });
    const nativeBin = path.join(gameDir, 'MyGame.x86_64');
    const protonExe = path.join(gameDir, 'Game-Win64-Shipping.exe');
    const libSo = path.join(gameDir, 'libsteam_api.so');
    const crashBin = path.join(gameDir, 'CrashReportClient');
    fs.writeFileSync(nativeBin, Buffer.alloc(8192, 0x7f), { mode: 0o755 });
    fs.writeFileSync(protonExe, Buffer.alloc(16384, 0x4d), { mode: 0o644 });
    fs.writeFileSync(libSo, Buffer.alloc(8192, 0x7f), { mode: 0o755 });
    fs.writeFileSync(crashBin, Buffer.alloc(8192, 0x7f), { mode: 0o755 });

    const found = scanners.findGameExecutables(gameDir).map((p) => path.basename(p));
    assert.ok(found.includes('MyGame.x86_64'), 'Should include native Linux executable');
    assert.ok(found.includes('Game-Win64-Shipping.exe'), 'Should include Proton .exe');
    assert.ok(!found.includes('libsteam_api.so'), 'Should skip shared libraries');
    assert.ok(!found.includes('CrashReportClient'), 'Should skip crash handlers');
  }

  // 8) Linux /proc parsing & Roblox process signature matching
  {
    const soberParsed = playtime.extractProcessNamesFromLinuxProc('sober\n', '/app/bin/sober\0--arg\0');
    assert.ok(soberParsed.includes('sober'));

    const protonParsed = playtime.extractProcessNamesFromLinuxProc(
      'wine64-preloade\n',
      '/usr/bin/wine64-preloader\0Z:\\home\\user\\Games\\Cyberpunk2077.exe\0-fullscreen\0'
    );
    assert.ok(protonParsed.includes('cyberpunk2077.exe'));

    const sig = playtime.buildGameExeSignature(
      {
        id: 'roblox:player',
        platform: 'roblox',
        name: 'Roblox',
        installDir: '',
        launchUri: 'flatpak:org.vinegarhq.Sober',
        heroUrl: '',
        iconUrl: '',
        capsuleUrl: '',
        pinned: false,
        pinIndex: 0,
      },
      true
    );
    assert.ok(sig.exeNames.has('robloxplayerbeta.exe'));
    assert.ok(sig.exeNames.has('sober'));
    assert.ok(sig.stubExeNames.has('bloxstrap.exe'));
    assert.ok(sig.processMatchers.some((rx) => rx.test('sober')));
    assert.ok(!sig.processMatchers.some((rx) => rx.test('sober_services')));
  }

  // 9) Live Linux /proc scan finds current node process
  if (process.platform === 'linux') {
    const procs = await playtime.getRunningProcessNames();
    assert.ok(procs.size > 0, 'Expected live Linux /proc scan to return processes');
    assert.ok(procs.has('node'), 'Expected current node process in /proc scan');
  }

  // 10) Heroic Games Launcher full scan (Epic/Legendary, GOG, Amazon/Nile, Sideloaded + EAC/BattlEye config)
  {
    const fakeHome = path.join(tmpRoot, 'linux-heroic');
    const heroicCfg = path.join(fakeHome, '.config', 'heroic');
    const epicGameDir = path.join(fakeHome, 'Games', 'EpicGame');
    const gogGameDir = path.join(fakeHome, 'Games', 'Cyberpunk');
    const nileGameDir = path.join(fakeHome, 'Games', 'AmazonTitle');
    const sideGameDir = path.join(fakeHome, 'Games', 'Sideloaded');
    for (const d of [
      path.join(heroicCfg, 'legendaryConfig', 'legendary'),
      path.join(heroicCfg, 'gog_store'),
      path.join(heroicCfg, 'nile_config', 'nile'),
      path.join(heroicCfg, 'sideload_apps'),
      path.join(heroicCfg, 'store_cache'),
      path.join(heroicCfg, 'GamesConfig'),
      epicGameDir,
      gogGameDir,
      nileGameDir,
      sideGameDir,
    ]) {
      fs.mkdirSync(d, { recursive: true });
    }
    fs.writeFileSync(path.join(epicGameDir, 'EpicGame.exe'), 'exe');
    fs.writeFileSync(path.join(gogGameDir, 'Cyberpunk2077.exe'), 'exe');
    fs.writeFileSync(path.join(nileGameDir, 'Amazon.exe'), 'exe');
    const sideExe = path.join(sideGameDir, 'CustomWinGame.exe');
    fs.writeFileSync(sideExe, 'exe');

    fs.writeFileSync(
      path.join(heroicCfg, 'legendaryConfig', 'legendary', 'installed.json'),
      JSON.stringify({
        Sugar: {
          app_name: 'Sugar',
          title: 'Rocket League',
          install_path: epicGameDir,
          executable: 'EpicGame.exe',
          install_size: 25_000_000_000,
          is_dlc: false,
        },
      })
    );
    fs.writeFileSync(
      path.join(heroicCfg, 'GamesConfig', 'Sugar.json'),
      JSON.stringify({
        Sugar: {
          eacRuntime: true,
          wineVersion: { name: 'Proton - GE-Proton9-20' },
        },
      })
    );
    fs.writeFileSync(
      path.join(heroicCfg, 'gog_store', 'installed.json'),
      JSON.stringify({
        installed: [{ appName: '1423049311', install_path: gogGameDir, executable: 'Cyberpunk2077.exe' }],
      })
    );
    fs.writeFileSync(
      path.join(heroicCfg, 'store_cache', 'gog_library.json'),
      JSON.stringify({
        games: [
          {
            app_name: '1423049311',
            title: 'Cyberpunk 2077',
            developer: 'CD PROJEKT RED',
            art_cover: 'https://example.com/cp-cover.jpg',
          },
        ],
      })
    );
    fs.writeFileSync(
      path.join(heroicCfg, 'nile_config', 'nile', 'installed.json'),
      JSON.stringify([{ id: 'amzn-123', path: nileGameDir, size: 1024 * 1024 * 500 }])
    );
    fs.writeFileSync(
      path.join(heroicCfg, 'store_cache', 'nile_library.json'),
      JSON.stringify({ library: [{ app_name: 'amzn-123', title: 'Fallout 76' }] })
    );
    fs.writeFileSync(
      path.join(heroicCfg, 'sideload_apps', 'library.json'),
      JSON.stringify({
        games: [
          {
            app_name: 'custom-uuid-1',
            title: 'Wuthering Waves',
            install: { executable: sideExe },
            folder_name: sideGameDir,
          },
        ],
      })
    );
    fs.writeFileSync(
      path.join(heroicCfg, 'GamesConfig', 'custom-uuid-1.json'),
      JSON.stringify({
        'custom-uuid-1': {
          battlEyeRuntime: true,
        },
      })
    );

    assert.equal(scanners.detectHeroicPath('linux', {}, fakeHome), heroicCfg);
    const heroicGames = scanners.scanHeroicGames('linux', {}, fakeHome);
    assert.equal(heroicGames.length, 4, `Expected 4 Heroic games, got ${heroicGames.length}`);

    const rl = heroicGames.find((g) => g.id === 'heroic:legendary:Sugar');
    assert.ok(rl);
    assert.equal(rl.platform, 'heroic');
    assert.equal(rl.launchUri, 'heroic://launch/legendary/Sugar');
    assert.ok(rl.version?.includes('EAC Runtime'), `Expected EAC Runtime in version: ${rl.version}`);

    const cp = heroicGames.find((g) => g.id === 'heroic:gog:1423049311');
    assert.ok(cp);
    assert.equal(cp.name, 'Cyberpunk 2077');
    assert.equal(cp.launchUri, 'heroic://launch/gog/1423049311');

    const amzn = heroicGames.find((g) => g.id === 'heroic:nile:amzn-123');
    assert.ok(amzn);
    assert.equal(amzn.name, 'Fallout 76');
    assert.equal(amzn.launchUri, 'heroic://launch/nile/amzn-123');

    const side = heroicGames.find((g) => g.id === 'heroic:sideload:custom-uuid-1');
    assert.ok(side);
    assert.equal(side.name, 'Wuthering Waves');
    assert.equal(side.launchUri, 'heroic://launch/sideloaded/custom-uuid-1');
    assert.ok(side.version?.includes('BattlEye Runtime'));
  }

  // 11) Heroic Flatpak detection
  {
    const fakeHome = path.join(tmpRoot, 'linux-heroic-fp');
    const fpCfg = path.join(fakeHome, '.var', 'app', 'com.heroicgameslauncher.hgl', 'config', 'heroic');
    const gDir = path.join(fakeHome, 'Games', 'FPGame');
    fs.mkdirSync(path.join(fpCfg, 'sideload_apps'), { recursive: true });
    fs.mkdirSync(gDir, { recursive: true });
    const fpExe = path.join(gDir, 'FPGame.exe');
    fs.writeFileSync(fpExe, 'exe');
    fs.writeFileSync(
      path.join(fpCfg, 'sideload_apps', 'library.json'),
      JSON.stringify({ games: [{ app_name: 'fp-1', title: 'Flatpak Heroic Game', install: { executable: fpExe } }] })
    );
    const games = scanners.scanHeroicGames('linux', {}, fakeHome);
    assert.equal(games.length, 1);
    assert.equal(games[0].launchUri, 'heroic-flatpak://launch/sideloaded/fp-1');
  }

  // 12) Lutris SQLite pga.db + YAML config + local artwork + Steam deduplication
  {
    const { DatabaseSync } = await import('node:sqlite');
    const fakeHome = path.join(tmpRoot, 'linux-lutris');
    const dataDir = path.join(fakeHome, '.local', 'share', 'lutris');
    const cfgDir = path.join(fakeHome, '.config', 'lutris');
    const gameDir = path.join(fakeHome, 'Games', 'Overwatch');
    fs.mkdirSync(path.join(dataDir, 'coverart'), { recursive: true });
    fs.mkdirSync(path.join(dataDir, 'banners'), { recursive: true });
    fs.mkdirSync(path.join(cfgDir, 'games'), { recursive: true });
    fs.mkdirSync(gameDir, { recursive: true });

    const gameExe = path.join(gameDir, 'Overwatch.exe');
    fs.writeFileSync(gameExe, 'exe');
    fs.writeFileSync(path.join(dataDir, 'coverart', 'overwatch-2.jpg'), 'jpg');
    fs.writeFileSync(path.join(dataDir, 'banners', 'overwatch-2.png'), 'png');
    fs.writeFileSync(
      path.join(cfgDir, 'games', 'overwatch-2-12345.yml'),
      [
        'game:',
        `  exe: ${gameExe}`,
        `  working_dir: ${gameDir}`,
        'wine:',
        '  version: wine-ge-8-26',
        '  eac: true',
        '  battleye: true',
      ].join('\n')
    );

    const dbPath = path.join(dataDir, 'pga.db');
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE games (
        id INTEGER PRIMARY KEY,
        name TEXT,
        slug TEXT,
        runner TEXT,
        directory TEXT,
        configpath TEXT,
        playtime REAL,
        lastplayed INTEGER,
        installed INTEGER,
        hidden INTEGER,
        service TEXT,
        service_id TEXT
      );
    `);
    db.prepare(
      `INSERT INTO games VALUES (1, 'Overwatch 2', 'overwatch-2', 'wine', ?, 'overwatch-2-12345', 2.5, 1734000000, 1, 0, 'battlenet', 'ow2')`
    ).run(gameDir);
    // Duplicate Steam game -> should be deduplicated when Steam ID 730 is installed
    db.prepare(
      `INSERT INTO games VALUES (2, 'Counter-Strike 2', 'cs2', 'steam', '', '', 10.0, 1734000000, 1, 0, 'steam', '730')`
    ).run();
    // Hidden game -> should be skipped
    db.prepare(
      `INSERT INTO games VALUES (3, 'Hidden Test', 'hidden-test', 'wine', ?, '', 0, 0, 1, 1, '', '')`
    ).run(gameDir);
    db.close();

    assert.equal(scanners.detectLutrisPath('linux', {}, fakeHome), dataDir);
    const lutrisGames = scanners.scanLutrisGames(new Set(['730']), 'linux', {}, fakeHome);
    assert.equal(lutrisGames.length, 1, `Expected 1 Lutris game after dedup, got ${lutrisGames.length}`);
    const ow = lutrisGames[0];
    assert.equal(ow.platform, 'lutris');
    assert.equal(ow.name, 'Overwatch 2');
    assert.equal(ow.launchUri, 'lutris:rungameid/1');
    assert.equal(ow.executablePath, gameExe);
    assert.equal(ow.playtimeMinutes, 150);
    assert.ok(ow.version?.includes('EAC Runtime'));
    assert.ok(ow.version?.includes('BattlEye Runtime'));
    assert.ok(ow.heroUrl.startsWith('media://local?path='));
    assert.ok(ow.capsuleUrl.startsWith('media://local?path='));
  }

  // 13) Lutris Flatpak detection
  {
    const { DatabaseSync } = await import('node:sqlite');
    const fakeHome = path.join(tmpRoot, 'linux-lutris-fp');
    const fpDataDir = path.join(fakeHome, '.var', 'app', 'net.lutris.Lutris', 'data', 'lutris');
    fs.mkdirSync(fpDataDir, { recursive: true });
    const db = new DatabaseSync(path.join(fpDataDir, 'pga.db'));
    db.exec('CREATE TABLE games (id INTEGER PRIMARY KEY, name TEXT, slug TEXT, runner TEXT, installed INTEGER);');
    db.exec("INSERT INTO games VALUES (7, 'League Client', 'league', 'wine', 1);");
    db.close();

    const games = scanners.scanLutrisGames(new Set(), 'linux', {}, fakeHome);
    assert.equal(games.length, 1);
    assert.equal(games[0].launchUri, 'lutris-flatpak:rungameid/7');
  }

  console.log('Library, Linux, Heroic, Lutris & Roblox tests OK (14/14 passed)');
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
