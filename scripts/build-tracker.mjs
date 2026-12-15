import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

if (process.platform === 'win32') {
  mkdirSync('dist-electron', { recursive: true });
  const csc = join(process.env.WINDIR, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
  execFileSync(csc, [
    '/nologo', '/target:winexe', '/optimize+', '/codepage:65001', '/nowarn:0649',
    '/reference:System.Web.Extensions.dll', '/win32icon:assets\\auroraplay-icon.ico',
    '/out:dist-electron\\AuroraPlayTracker.exe', 'native\\Tracker.cs',
  ], { stdio: 'inherit' });
  execFileSync(csc, [
    '/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/codepage:65001',
    '/win32icon:assets\\auroraplay-icon.ico',
    '/out:dist-electron\\AuroraPlayColors.exe', 'native\\ScreenColors.cs',
  ], { stdio: 'inherit' });
}
