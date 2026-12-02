import path from 'node:path';
import { execFile } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import type { GameEntry } from './types';
import { addTrackedPlaytime } from './store';
import { findPrimaryExecutable } from './scanners';

export interface PlaytimeUpdateEvent {
  gameId: string;
  playtimeMinutes: number;
  lastPlayed: number;
  running: boolean;
}

interface ActiveSession {
  game: GameEntry;
  baseMinutes: number;
  exeNames: Set<string>;
  startedAtMs: number;
  lastFlushedAtMs: number;
  detectedRunning: boolean;
  childExited: boolean;
  waitDeadlineMs: number;
}

const activeSessions = new Map<string, ActiveSession>();
let pollTimer: NodeJS.Timeout | null = null;
let updateListener: ((evt: PlaytimeUpdateEvent) => void) | null = null;

export function setPlaytimeUpdateListener(cb: (evt: PlaytimeUpdateEvent) => void): void {
  updateListener = cb;
}

function getRunningProcessNames(): Promise<Set<string>> {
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

function stopPollingIfIdle(): void {
  if (activeSessions.size === 0 && pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

function emitUpdate(session: ActiveSession, running: boolean, totalMinutes: number, lastPlayed: number): void {
  updateListener?.({
    gameId: session.game.id,
    playtimeMinutes: totalMinutes,
    lastPlayed,
    running,
  });
}

function flushSessionMinutes(session: ActiveSession, finalFlush: boolean): { totalMinutes: number; lastPlayed: number } {
  const now = Date.now();
  const deltaMs = now - session.lastFlushedAtMs;
  let addMins = Math.floor(deltaMs / 60_000);

  // If the user played at least 20 seconds and exited before a full minute ticked, count 1 minute
  if (finalFlush && addMins === 0 && now - session.startedAtMs >= 20_000 && session.lastFlushedAtMs === session.startedAtMs) {
    addMins = 1;
  }

  const lastPlayed = Math.floor(now / 1000);
  if (addMins > 0) {
    session.lastFlushedAtMs += addMins * 60_000;
    const rec = addTrackedPlaytime(session.game.id, addMins, lastPlayed);
    const total = Math.max(session.baseMinutes + Math.round((session.lastFlushedAtMs - session.startedAtMs) / 60_000), rec.trackedMinutes);
    return { totalMinutes: total, lastPlayed: rec.lastPlayed };
  }

  const rec = addTrackedPlaytime(session.game.id, 0, lastPlayed);
  return {
    totalMinutes: Math.max(session.baseMinutes, rec.trackedMinutes),
    lastPlayed: rec.lastPlayed,
  };
}

async function pollActiveSessions(): Promise<void> {
  if (activeSessions.size === 0) {
    stopPollingIfIdle();
    return;
  }

  const runningProcs = await getRunningProcessNames();
  const now = Date.now();

  for (const [gameId, session] of Array.from(activeSessions.entries())) {
    const anyExeRunning = Array.from(session.exeNames).some((n) => runningProcs.has(n));
    const isAlive = !session.childExited || anyExeRunning;

    if (anyExeRunning) {
      session.detectedRunning = true;
    }

    if (isAlive) {
      // Flush whole elapsed minutes every tick so progress is never lost
      const { totalMinutes, lastPlayed } = flushSessionMinutes(session, false);
      if (session.detectedRunning) {
        emitUpdate(session, true, totalMinutes, lastPlayed);
      }
      continue;
    }

    // If launched via URI (Steam/Epic), wait up to waitDeadlineMs for the game process to appear
    if (!session.detectedRunning && now < session.waitDeadlineMs) {
      continue;
    }

    // Session ended!
    const { totalMinutes, lastPlayed } = flushSessionMinutes(session, true);
    activeSessions.delete(gameId);
    emitUpdate(session, false, totalMinutes, lastPlayed);
  }

  stopPollingIfIdle();
}

function ensurePolling(): void {
  if (pollTimer) return;
  // Lightweight 10-second check ONLY while a game is actively being tracked (0% CPU when idle)
  pollTimer = setInterval(() => {
    void pollActiveSessions();
  }, 10_000);
}

/**
 * Starts automatic playtime tracking for any game launched via AuroraPlay
 * (Custom .exe, Epic Games, or Steam).
 */
export function startPlaytimeTracking(game: GameEntry, child?: ChildProcess): void {
  if (game.isHype) return;

  const exeNames = new Set<string>();
  if (game.executablePath) {
    exeNames.add(path.basename(game.executablePath).toLowerCase());
  }
  if (game.installDir) {
    const primary = findPrimaryExecutable(game.installDir);
    if (primary) {
      exeNames.add(path.basename(primary).toLowerCase());
    }
  }
  // Known Epic/common shipping binary fallbacks (e.g. Fortnite)
  if (/fortnite/i.test(game.name)) {
    exeNames.add('fortniteclient-win64-shipping.exe');
  }

  const now = Date.now();
  const nowUnix = Math.floor(now / 1000);
  const rec = addTrackedPlaytime(game.id, 0, nowUnix);

  const session: ActiveSession = {
    game,
    baseMinutes: Math.max(game.playtimeMinutes ?? 0, rec.trackedMinutes),
    exeNames,
    startedAtMs: now,
    lastFlushedAtMs: now,
    detectedRunning: Boolean(child),
    childExited: !child,
    // For Steam/Epic URI launches, allow up to 90s for launcher handshake + anti-cheat + game startup
    waitDeadlineMs: now + 90_000,
  };

  activeSessions.set(game.id, session);
  emitUpdate(session, true, session.baseMinutes, nowUnix);

  if (child) {
    child.once('exit', () => {
      session.childExited = true;
      // Trigger an immediate check (in case it was a stub launcher that spawned another exe, pollActiveSessions keeps tracking!)
      void pollActiveSessions();
    });
  }

  if (exeNames.size > 0 || child) {
    ensurePolling();
  }
}

export function flushAllActiveSessionsSync(): void {
  for (const session of activeSessions.values()) {
    flushSessionMinutes(session, true);
  }
  activeSessions.clear();
  stopPollingIfIdle();
}
