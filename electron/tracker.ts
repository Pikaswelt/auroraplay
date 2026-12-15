import { app } from 'electron';
import { createHash } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { loadStore, saveStore } from './store';
import { trackerGames, restoreTrackerRemainder } from './playtime';
import type { GameEntry, PlaytimeRecord } from './types';

function paths() {
  const dir = app.getPath('userData');
  const key = createHash('sha256').update(dir.toLowerCase()).digest('hex').slice(0, 24);
  const state = path.join(dir, 'tracker-time.json');
  const binary = app.isPackaged
    ? path.join(process.resourcesPath, 'app.asar.unpacked', 'dist-electron', 'AuroraPlayTracker.exe')
    : path.join(__dirname, 'AuroraPlayTracker.exe');
  return { dir, key, state, binary };
}

interface Checkpoint extends PlaytimeRecord {
  id: string;
  running: boolean;
  remainderMs: number;
}

// Stop the previous owner before scanning. Checkpoints are absolute per-game
// counters, so replay after a crash cannot add a session twice.
export function reclaimTracker(): void {
  if (process.platform !== 'win32') return;
  const { binary, state, key } = paths();
  if (!fs.existsSync(binary)) return;
  execFileSync(binary, [key, '--stop'], { timeout: 7000, windowsHide: true });
  if (!fs.existsSync(state)) return;
  try {
    const records: Checkpoint[] = JSON.parse(fs.readFileSync(state, 'utf8'));
    const store = loadStore();
    const ledger = store.playtimeStats ??= {};
    let changed = false;
    for (const r of records) {
      if (!r.id || !Number.isSafeInteger(r.trackedMinutes) || !Number.isSafeInteger(r.lastPlayed)) continue;
      const old = ledger[r.id];
      if (!old || old.trackedMinutes < r.trackedMinutes || old.lastPlayed < r.lastPlayed) {
        ledger[r.id] = {
          trackedMinutes: Math.max(old?.trackedMinutes ?? 0, r.trackedMinutes),
          lastPlayed: Math.max(old?.lastPlayed ?? 0, r.lastPlayed),
        };
        changed = true;
      }
      if (r.running && r.remainderMs > 0 && r.remainderMs < 60000 && (!old || r.lastPlayed >= old.lastPlayed)) {
        restoreTrackerRemainder(r.id, r.remainderMs);
      }
    }
    if (changed) saveStore(store);
  } catch (error) {
    console.warn('Could not read the tracker checkpoint', error);
  }
}

export function quickGames(games: GameEntry[]) {
  return games.filter(g => g.pinned && !g.isHype).sort((a,b) => a.pinIndex - b.pinIndex).slice(0,6);
}

// Only commit the transfer once the native event, icon and message loop are
// ready. If startup fails or a window reopened, Electron keeps ownership.
export async function handOffTracker(games: GameEntry[], optimized: (id: string) => boolean,
                                     stillIdle: () => boolean): Promise<boolean> {
  const { dir, key, state, binary } = paths();
  let exe = binary;
  const launcher = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
  if (process.env.PORTABLE_EXECUTABLE_FILE) {
    // The portable runtime removes its temporary extraction when Electron exits.
    exe = path.join(dir, 'AuroraPlayTracker-' + app.getVersion() + '.exe');
    if (!fs.existsSync(exe)) fs.copyFileSync(binary, exe, fs.constants.COPYFILE_EXCL);
  }
  const snapshot = { launcher, state, games: trackerGames(optimized), pinned: quickGames(games).map(g => g.name) };
  return new Promise<boolean>((resolve) => {
    const child = spawn(exe, [key], { windowsHide: true, detached: true, stdio: ['pipe', 'pipe', 'ignore'] });
    let settled = false;
    const timeout = setTimeout(() => finish(false), 5000);
    function finish(ok: boolean) {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      child.stdin.end(ok ? 'start\n' : 'cancel\n');
      child.stdout.destroy();
      child.unref();
      resolve(ok);
    }
    child.once('error', () => finish(false));
    child.once('exit', () => finish(false));
    child.stdin.on('error', () => finish(false));
    child.stdout.once('data', data => finish(data.toString().trim() === 'ready' && stillIdle()));
    child.stdin.write(JSON.stringify(snapshot) + '\n');
  });
}
