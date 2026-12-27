import assert from 'node:assert/strict';
import Module from 'node:module';

let choice = 1;
let checks = 0;
let state = 'available';
let installed = 0;
const messages = [];
const win = { isDestroyed: () => false };
const app = { isPackaged: false, getVersion: () => '1.9.2' };
const dialog = {
  async showMessageBox(parent, options) {
    assert.equal(parent, win);
    messages.push(options.message);
    return { response: choice };
  },
};
const autoUpdater = {
  async checkForUpdates() {
    checks++;
    if (state === 'offline') throw new Error('test');
    if (state === 'current') return { isUpdateAvailable: false };
    return {
      isUpdateAvailable: true,
      updateInfo: { version: '1.10.0' },
      downloadPromise: state === 'failed' ? Promise.reject(new Error('test')) : Promise.resolve([]),
    };
  },
  quitAndInstall(silent, restart) {
    assert.ok(silent && restart);
    installed++;
  },
};
const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') return { app, dialog };
  if (id === 'electron-updater') return { autoUpdater };
  return load.call(this, id, ...args);
};
const require = Module.createRequire(import.meta.url);
const { checkUpdates, supportsInstall, newerStable } = require('../dist-electron/updates.cjs');
assert.ok(supportsInstall('win32', {}));
assert.ok(!supportsInstall('win32', { PORTABLE_EXECUTABLE_FILE: 'portable.exe' }));
assert.ok(!supportsInstall('linux', {}));
assert.ok(supportsInstall('linux', { APPIMAGE: '/app' }));
assert.ok(newerStable('v1.10.0', '1.9.2'));
for (const tag of ['v1.9.2', 'v1.9.1', 'v2.0.0-beta', 'invalid']) {
  assert.ok(!newerStable(tag, '1.9.2'));
}
if (process.platform === 'linux') process.env.APPIMAGE = '/test.AppImage';
await checkUpdates(win);
assert.equal(checks, 0);
app.isPackaged = true;
await Promise.all([checkUpdates(win), checkUpdates(win, true)]);
await checkUpdates(win);
assert.equal(checks, 1);
assert.equal(autoUpdater.autoInstallOnAppQuit, false);
assert.equal(autoUpdater.autoDownload, true);
assert.equal(installed, 0);
assert.match(messages.pop(), /1\.10\.0/);
choice = 0;
await checkUpdates(win, true);
assert.equal(installed, 1);
state = 'current';
await checkUpdates(win, true);
assert.match(messages.pop(), /aktuell/);
for (state of ['offline', 'failed']) {
  await checkUpdates(win, true);
  assert.match(messages.pop(), /nicht abgerufen/);
}
assert.equal(installed, 1);
console.log('Update tests passed');
