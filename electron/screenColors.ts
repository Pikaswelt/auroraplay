import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { ColorProfile, ColorStatus } from './colorProfiles';

// A single pipe keeps rapid switches ordered. EOF also restores the original
// display if Electron crashes or the user exits from the tray.
export class ScreenColors {
  private child?: ChildProcessWithoutNullStreams;
  status: ColorStatus = { profile: 'original', state: 'active' };

  constructor(private binary: string, private notify: (status: ColorStatus) => void) {}

  private report(state: ColorStatus['state'], profile = this.status.profile) {
    this.status = { state, profile };
    this.notify(this.status);
  }

  apply(profile: ColorProfile) {
    if (profile === this.status.profile && this.status.state !== 'error') return;
    if (!this.child && profile === 'original' && this.status.state !== 'error') return;
    this.report('applying', profile);
    if (!this.child) {
      const child = this.child = spawn(this.binary, [], { windowsHide: true });
      const failed = () => {
        if (this.child !== child) return;
        this.child = undefined;
        child.stdin.destroy();
        this.report('error');
      };
      child.once('error', failed);
      child.once('close', failed);
      child.stdin.on('error', failed);
      createInterface({ input: child.stdout }).on('line', line => {
        if (this.child !== child) return;
        const [response, id] = line.split(' ');
        if (id === this.status.profile) this.report(response === 'ok' ? 'active' : 'error');
      });
    }
    this.child.stdin.write(profile + '\n');
  }

  close() {
    this.child?.stdin.end();
    this.child = undefined;
  }
}
