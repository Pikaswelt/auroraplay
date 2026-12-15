import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import type { GameEntry } from './types';
import { addTrackedPlaytime, loadStore } from './store';
import { findGameExecutables } from './scanners';

export interface PlaytimeUpdateEvent {
  gameId: string;
  playtimeMinutes: number;
  lastPlayed: number;
  running: boolean;
  external?: boolean;
}

interface ActiveSession {
  game: GameEntry;
  baseMinutes: number;
  lastTrackedMinutes: number;
  exeNames: Set<string>;
  stubExeNames: Set<string>;
  processMatchers: RegExp[];
  startedAtMs: number;
  lastFlushedAtMs: number;
  detectedRunning: boolean;
  detectedRealGame: boolean;
  childExited: boolean;
  waitDeadlineMs: number;
  lastRescanMs: number;
  launchedExternally?: boolean;
  lastEmittedTotal?: number;
  lastEmittedRunning?: boolean;
}

interface WatchedGameEntry {
  game: GameEntry;
  exeNames: Set<string>;
  processMatchers: RegExp[];
}

const IGNORED_WATCHER_EXES = new Set([
  'steam.exe',
  'steamwebhelper.exe',
  'epicgameslauncher.exe',
  'epicwebhelper.exe',
  'auroraplay.exe',
  'electron.exe',
  'explorer.exe',
  'cmd.exe',
  'powershell.exe',
  'conhost.exe',
  'node.exe',
  'python.exe',
  'javaw.exe',
  'java.exe',
  'rundll32.exe',
  'msiexec.exe',
  'setup.exe',
  'install.exe',
  'unins000.exe',
  'uninstall.exe',
  'uninstaller.exe',
  'vc_redist.x64.exe',
  'vc_redist.x86.exe',
  'dxsetup.exe',
  'dotnet.exe',
  'crashreportclient.exe',
  'unrealcefsubprocess.exe',
  'unitycrashhandler64.exe',
  'unitycrashhandler32.exe',
  'easyanticheat.exe',
  'easyanticheat_eos.exe',
  'start_protected_game.exe',
  'beservice.exe',
  'vgc.exe',
  'vgtray.exe',
  'robloxplayerlauncher.exe',
  'robloxplayerinstaller.exe',
  'bloxstrap.exe',
  'fishstrap.exe',
  // Linux system, shell, Wine/Proton & Flatpak wrapper processes
  'steam',
  'steamwebhelper',
  'auroraplay',
  'electron',
  'bash',
  'sh',
  'zsh',
  'fish',
  'dash',
  'python',
  'python3',
  'node',
  'java',
  'wine',
  'wine64',
  'wineserver',
  'wine-preloader',
  'wine64-preloader',
  'proton',
  'pressure-vessel',
  'reaper',
  'srt-bwrap',
  'bwrap',
  'flatpak',
  'xdg-open',
  'gamemoderun',
  'mangohud',
  'heroic',
  'legendary',
  'gogdl',
  'nile',
  'umu-run',
  'umu-launcher',
  'lutris',
  'lutris-wrapper',
  'gamescope',
  'sober_services',
]);

const IGNORED_WATCHER_PATTERNS = /(crash|unins|redist|dxsetup|prereq|vcredist|cefsubprocess|updater|bootstrapper|helper|monitor|report|overlay|anticheat)/i;

const activeSessions = new Map<string, ActiveSession>();
const watchedGames = new Map<string, WatchedGameEntry>();
const resumedMs = new Map<string, number>();
export function restoreTrackerRemainder(id: string, ms: number) {
  resumedMs.set(id, ms);
}

export function canTransferSessions(): boolean {
  return !pollInFlight && suspendedAtMs === null && Array.from(activeSessions.entries()).every(
    ([id, s]) => watchedGames.has(id) && s.detectedRealGame && s.detectedRunning
  );
}

export function trackerGames(optimized: (id: string) => boolean) {
  const ledger = loadStore().playtimeStats;
  const now = Date.now();
  return Array.from(watchedGames, ([id, watched]) => {
    const session = activeSessions.get(id);
    return {
      id, name: watched.game.name,
      names: Array.from(session?.exeNames ?? watched.exeNames),
      patterns: watched.processMatchers.map(rx => rx.source),
      optimize: optimized(id),
      trackedMinutes: ledger?.[id]?.trackedMinutes ?? 0,
      lastPlayed: ledger?.[id]?.lastPlayed ?? 0,
      running: !!session,
      credited: !!session && session.lastFlushedAtMs > session.startedAtMs,
      remainderMs: session ? Math.max(0, now - session.lastFlushedAtMs) : 0,
    };
  });
}
let pollTimer: NodeJS.Timeout | null = null;
let pollInFlight = false;
let suspendedAtMs: number | null = null;
let updateListener: ((evt: PlaytimeUpdateEvent) => void) | null = null;

export function setPlaytimeUpdateListener(cb: (evt: PlaytimeUpdateEvent) => void): void {
  updateListener = cb;
}

export function getRunningGameIds(): string[] {
  return Array.from(activeSessions.keys());
}

function isFilteredWatcherExe(base: string, includeStubLaunchers: boolean): boolean {
  if (process.platform === 'win32' && !base.endsWith('.exe')) return true;
  if (process.platform !== 'win32' && base.endsWith('.sh')) return true;
  if (IGNORED_WATCHER_EXES.has(base)) return true;
  if (!includeStubLaunchers && IGNORED_WATCHER_PATTERNS.test(base)) return true;
  if (!includeStubLaunchers && /launcher/i.test(base) && !/silverpalace/i.test(base)) return true;
  return false;
}

export function buildGameExeSignature(game: GameEntry, includeStubLaunchers: boolean): {
  exeNames: Set<string>;
  stubExeNames: Set<string>;
  processMatchers: RegExp[];
} {
  const exeNames = new Set<string>();
  const stubExeNames = new Set<string>();
  const processMatchers: RegExp[] = [];

  const maybeAddExe = (exePath: string) => {
    const base = path.basename(exePath).toLowerCase();
    if (process.platform === 'win32' && !base.endsWith('.exe')) return;
    if (process.platform !== 'win32' && base.endsWith('.sh')) return;
    if (IGNORED_WATCHER_EXES.has(base)) return;
    const isStub =
      /(launcher|updater|bootstrapper)/i.test(base) || IGNORED_WATCHER_PATTERNS.test(base);
    if (isStub) {
      if (includeStubLaunchers && /(launcher|updater|bootstrapper)/i.test(base)) {
        stubExeNames.add(base);
      }
      return;
    }
    exeNames.add(base);
  };

  if (game.executablePath) {
    maybeAddExe(game.executablePath);
  }
  if (game.installDir) {
    for (const exePath of findGameExecutables(game.installDir).slice(0, 8)) {
      maybeAddExe(exePath);
    }
  }
  if (/fortnite/i.test(game.name)) {
    exeNames.add('fortniteclient-win64-shipping.exe');
    processMatchers.push(/^fortniteclient/i);
  }
  if (/silver\s*palace/i.test(game.name)) {
    if (includeStubLaunchers) stubExeNames.add('silverpalacelauncherglobal.exe');
    exeNames.add('silverpalace.exe');
    exeNames.add('silverpalaceclient.exe');
    exeNames.add('silverpalace-win64-shipping.exe');
    exeNames.add('silverpalaceclient-win64-shipping.exe');
    processMatchers.push(/^(?!.*(monitor|update|unins|crash|launcher)).*silverpalace/i);
  }
  if (game.platform === 'roblox' || /^roblox$/i.test(game.name)) {
    exeNames.add('robloxplayerbeta.exe');
    if (includeStubLaunchers) {
      stubExeNames.add('robloxplayerlauncher.exe');
      stubExeNames.add('bloxstrap.exe');
      stubExeNames.add('fishstrap.exe');
    }
    if (game.launchUri === 'roblox:') {
      exeNames.add('windows10universal.exe');
    }
    if (process.platform === 'linux' || /sober/i.test(game.launchUri)) {
      exeNames.add('sober');
      processMatchers.push(/^sober$/i);
    }
  }

  return { exeNames, stubExeNames, processMatchers };
}

export function extractProcessNamesFromLinuxProc(comm: string, cmdline: string): string[] {
  const found: string[] = [];
  const cleanComm = comm.trim().toLowerCase();
  if (cleanComm) found.push(cleanComm);

  if (cmdline) {
    const args = cmdline.split('\0').filter(Boolean);
    if (args[0]) {
      const base0 = path.posix.basename(args[0].replace(/\\/g, '/')).toLowerCase();
      if (base0) found.push(base0);
    }
    // Capture Wine/Proton Windows executables in argv (e.g. Z:\...\Game.exe)
    for (const arg of args.slice(1)) {
      if (arg.toLowerCase().endsWith('.exe')) {
        const exeBase = path.posix.basename(arg.replace(/\\/g, '/')).toLowerCase();
        if (exeBase) found.push(exeBase);
      }
    }
  }

  return found;
}

async function getLinuxRunningProcessNames(): Promise<Set<string>> {
  const names = new Set<string>();
  let entries: string[];
  try {
    entries = await fs.promises.readdir('/proc');
  } catch {
    return names;
  }

  const pids = entries.filter((e) => /^\d+$/.test(e));
  await Promise.all(
    pids.map(async (pid) => {
      try {
        const [comm, cmdline] = await Promise.all([
          fs.promises.readFile(`/proc/${pid}/comm`, 'utf8').catch(() => ''),
          fs.promises.readFile(`/proc/${pid}/cmdline`, 'utf8').catch(() => ''),
        ]);
        for (const n of extractProcessNamesFromLinuxProc(comm, cmdline)) {
          names.add(n);
        }
      } catch {
        // process may have exited mid-scan
      }
    })
  );

  return names;
}

export function getRunningProcessNames(): Promise<Set<string>> {
  if (process.platform === 'linux') {
    return getLinuxRunningProcessNames();
  }
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve(new Set());
      return;
    }
    execFile(
      'tasklist',
      ['/FO', 'CSV', '/NH'],
      { windowsHide: true, timeout: 4000, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout) => {
        const names = new Set<string>();
        if (!err && stdout) {
          for (const line of stdout.split(/\r?\n/)) {
            const m = line.match(/^"([^"]+)"/);
            if (m?.[1]) names.add(m[1].toLowerCase());
          }
        }
        resolve(names);
      }
    );
  });
}

function emitUpdate(
  session: ActiveSession,
  running: boolean,
  totalMinutes: number,
  lastPlayed: number,
  force = false
): void {
  if (
    !force &&
    session.lastEmittedRunning === running &&
    session.lastEmittedTotal === totalMinutes
  ) {
    return;
  }
  session.lastEmittedRunning = running;
  session.lastEmittedTotal = totalMinutes;
  updateListener?.({
    gameId: session.game.id,
    playtimeMinutes: totalMinutes,
    lastPlayed,
    running,
    external: session.launchedExternally,
  });
}

function computeCurrentTotal(session: ActiveSession, trackedMinutes: number): number {
  const flushedSessionMins = Math.max(
    0,
    Math.round((session.lastFlushedAtMs - session.startedAtMs) / 60_000)
  );
  return Math.max(session.baseMinutes + flushedSessionMins, trackedMinutes);
}

function flushSessionMinutes(
  session: ActiveSession,
  finalFlush: boolean
): { totalMinutes: number; lastPlayed: number; changed: boolean } {
  const now = Date.now();
  const deltaMs = Math.max(0, now - session.lastFlushedAtMs);
  let addMins = Math.floor(deltaMs / 60_000);

  if (finalFlush && addMins === 0) {
    const totalElapsed = now - session.startedAtMs;
    if (totalElapsed >= 20_000 && session.lastFlushedAtMs === session.startedAtMs) {
      addMins = 1;
    } else if (deltaMs >= 30_000) {
      addMins = 1;
    }
  }

  const lastPlayed = Math.floor(now / 1000);
  if (addMins > 0) {
    session.lastFlushedAtMs = finalFlush ? now : session.lastFlushedAtMs + addMins * 60_000;
    const rec = addTrackedPlaytime(session.game.id, addMins, lastPlayed);
    session.lastTrackedMinutes = rec.trackedMinutes;
    return {
      totalMinutes: computeCurrentTotal(session, rec.trackedMinutes),
      lastPlayed: rec.lastPlayed,
      changed: true,
    };
  }

  if (finalFlush) {
    const rec = addTrackedPlaytime(session.game.id, 0, lastPlayed);
    session.lastTrackedMinutes = rec.trackedMinutes;
    return {
      totalMinutes: computeCurrentTotal(session, rec.trackedMinutes),
      lastPlayed: rec.lastPlayed,
      changed: false,
    };
  }

  // Avoid rewriting config JSON to disk every 5 seconds when no full minute has elapsed yet
  return {
    totalMinutes: computeCurrentTotal(session, session.lastTrackedMinutes),
    lastPlayed,
    changed: false,
  };
}

function matchesRunningProcs(
  exeNames: Set<string>,
  processMatchers: RegExp[],
  runningProcs: Set<string>
): boolean {
  for (const name of exeNames) {
    if (runningProcs.has(name)) return true;
  }
  if (processMatchers.length > 0) {
    for (const proc of runningProcs) {
      if (processMatchers.some((rx) => rx.test(proc))) return true;
    }
  }
  return false;
}

async function pollProcesses(): Promise<void> {
  if (pollInFlight || suspendedAtMs !== null) return;
  if (activeSessions.size === 0 && watchedGames.size === 0) return;
  pollInFlight = true;

  try {
    const runningProcs = await getRunningProcessNames();
    const now = Date.now();
    const nowUnix = Math.floor(now / 1000);

    // 1. Update already active sessions (launched via AuroraPlay OR previously detected externally)
    for (const [gameId, session] of Array.from(activeSessions.entries())) {
      if (session.game.installDir && now - session.lastRescanMs >= 60_000) {
        session.lastRescanMs = now;
        for (const exePath of findGameExecutables(session.game.installDir).slice(0, 8)) {
          const base = path.basename(exePath).toLowerCase();
          if (!isFilteredWatcherExe(base, false)) {
            session.exeNames.add(base);
          }
        }
      }

      const realGameRunning = matchesRunningProcs(
        session.exeNames,
        session.processMatchers,
        runningProcs
      );
      const stubLauncherRunning =
        session.stubExeNames.size > 0 &&
        matchesRunningProcs(session.stubExeNames, [], runningProcs);

      if (realGameRunning) {
        if (!session.detectedRealGame) {
          // Real game binary just started (e.g. after external launcher finished patching/launching)
          session.detectedRealGame = true;
          if (!session.detectedRunning) {
            session.startedAtMs = now;
            session.lastFlushedAtMs = now;
          }
        }
        session.detectedRunning = true;
      }

      // If only a stub launcher is running and the real game hasn't started yet, keep waiting (e.g. updates/login)
      if (!realGameRunning && !session.detectedRealGame && stubLauncherRunning) {
        session.waitDeadlineMs = Math.max(session.waitDeadlineMs, now + 90_000);
        continue;
      }

      // If real game was detected once, do NOT let a lingering background stub launcher keep playtime running!
      const isAlive = realGameRunning || (!session.detectedRealGame && !session.childExited);

      if (isAlive) {
        if (session.detectedRunning) {
          const { totalMinutes, lastPlayed, changed } = flushSessionMinutes(session, false);
          emitUpdate(session, true, totalMinutes, lastPlayed, changed);
        }
        continue;
      }

      if (!session.detectedRunning && now < session.waitDeadlineMs) {
        continue;
      }

      // Session ended!
      const { totalMinutes, lastPlayed } = session.detectedRunning
        ? flushSessionMinutes(session, true)
        : {
            totalMinutes: computeCurrentTotal(session, session.lastTrackedMinutes),
            lastPlayed: nowUnix,
          };
      activeSessions.delete(gameId);
      emitUpdate(session, false, totalMinutes, lastPlayed, true);
    }

    // 2. Detect games launched EXTERNALLY (Steam, Epic, Desktop shortcut, direct .exe!)
    const store = loadStore();
    for (const [gameId, watched] of watchedGames.entries()) {
      if (activeSessions.has(gameId)) continue;
      if (matchesRunningProcs(watched.exeNames, watched.processMatchers, runningProcs)) {
        const startedAt = now - (resumedMs.get(gameId) ?? 0);
        const tracked = store.playtimeStats?.[gameId];
        const baseMinutes = Math.max(watched.game.playtimeMinutes ?? 0, tracked?.trackedMinutes ?? 0);
        const rec = addTrackedPlaytime(gameId, 0, nowUnix);

        const session: ActiveSession = {
          game: watched.game,
          baseMinutes: Math.max(baseMinutes, rec.trackedMinutes),
          lastTrackedMinutes: rec.trackedMinutes,
          exeNames: new Set(watched.exeNames),
          stubExeNames: new Set(),
          processMatchers: [...watched.processMatchers],
          startedAtMs: startedAt,
          lastFlushedAtMs: startedAt,
          detectedRunning: true,
          detectedRealGame: true,
          childExited: true,
          waitDeadlineMs: now,
          lastRescanMs: now,
          launchedExternally: true,
        };

        activeSessions.set(gameId, session);
        emitUpdate(session, true, session.baseMinutes, nowUnix, true);
      }
    }
    resumedMs.clear();
  } finally {
    pollInFlight = false;
  }
}

function ensureWatcherRunning(): void {
  if (pollTimer) return;
  // Single lightweight 5-second process check handles BOTH active sessions & externally launched games
  pollTimer = setInterval(() => {
    void pollProcesses();
  }, 5_000);
}

/**
 * Registers all installed library games for automatic external launch detection.
 * Even if a game is started via Steam, Epic, or Desktop, AuroraPlay detects it automatically!
 */
export function updateWatchedGames(games: GameEntry[]): void {
  watchedGames.clear();
  for (const game of games) {
    if (game.isHype) continue;
    const sig = buildGameExeSignature(game, false);
    if (sig.exeNames.size > 0 || sig.processMatchers.length > 0) {
      watchedGames.set(game.id, {
        game,
        exeNames: sig.exeNames,
        processMatchers: sig.processMatchers,
      });
    }
  }
  if (watchedGames.size > 0) {
    ensureWatcherRunning();
    // Run an immediate check in case a game is already running when AuroraPlay starts
    void pollProcesses();
  }
}

/**
 * Starts automatic playtime tracking for any game launched via AuroraPlay.
 */
export function startPlaytimeTracking(game: GameEntry, child?: ChildProcess): void {
  if (game.isHype) return;

  const sig = buildGameExeSignature(game, true);
  const isStubLauncher = Boolean(
    game.executablePath && /(launcher|updater|bootstrapper)/i.test(path.basename(game.executablePath))
  );
  if (game.executablePath) {
    const base = path.basename(game.executablePath).toLowerCase();
    if (isStubLauncher && (sig.exeNames.size > 0 || sig.processMatchers.length > 0)) {
      sig.stubExeNames.add(base);
    } else if (!IGNORED_WATCHER_EXES.has(base)) {
      sig.exeNames.add(base);
    }
  }

  const now = Date.now();
  const nowUnix = Math.floor(now / 1000);
  const rec = addTrackedPlaytime(game.id, 0, nowUnix);

  const existing = activeSessions.get(game.id);
  if (existing) {
    existing.detectedRunning = true;
    emitUpdate(existing, true, computeCurrentTotal(existing, existing.lastTrackedMinutes), nowUnix, true);
    return;
  }

  const startedDirectGame = Boolean(child) && !isStubLauncher;
  const session: ActiveSession = {
    game,
    baseMinutes: Math.max(game.playtimeMinutes ?? 0, rec.trackedMinutes),
    lastTrackedMinutes: rec.trackedMinutes,
    exeNames: sig.exeNames,
    stubExeNames: sig.stubExeNames,
    processMatchers: sig.processMatchers,
    startedAtMs: now,
    lastFlushedAtMs: now,
    detectedRunning: startedDirectGame,
    detectedRealGame: startedDirectGame,
    childExited: !child,
    waitDeadlineMs: now + 90_000,
    lastRescanMs: now,
    launchedExternally: false,
  };

  activeSessions.set(game.id, session);
  emitUpdate(session, true, session.baseMinutes, nowUnix, true);

  if (child) {
    child.once('exit', () => {
      session.childExited = true;
      void pollProcesses();
    });
  }

  if (sig.exeNames.size > 0 || sig.stubExeNames.size > 0 || sig.processMatchers.length > 0 || child) {
    ensureWatcherRunning();
    setTimeout(() => {
      if (activeSessions.has(game.id)) {
        void pollProcesses();
      }
    }, 2500);
  }
}

export function onSystemSuspend(): void {
  if (suspendedAtMs !== null) return;
  suspendedAtMs = Date.now();
  for (const session of activeSessions.values()) {
    if (session.detectedRunning) {
      flushSessionMinutes(session, false);
    }
  }
}

export function onSystemResume(): void {
  if (suspendedAtMs === null) return;
  const sleepMs = Math.max(0, Date.now() - suspendedAtMs);
  suspendedAtMs = null;
  for (const session of activeSessions.values()) {
    session.startedAtMs += sleepMs;
    session.lastFlushedAtMs += sleepMs;
    session.waitDeadlineMs += sleepMs;
  }
  void pollProcesses();
}

export function flushAllActiveSessionsSync(transferred = false): void {
  for (const session of activeSessions.values()) {
    if (!transferred && session.detectedRunning) {
      flushSessionMinutes(session, true);
    }
  }
  activeSessions.clear();
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}
