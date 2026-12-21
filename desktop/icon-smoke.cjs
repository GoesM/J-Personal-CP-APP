'use strict';

// Run with "electron desktop/icon-smoke.cjs" after building the artwork.
// All test links live in an isolated directory, never on the Windows desktop.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow, shell } = require('electron');
const { createCoupleIcon } = require('./couple-icon.cjs');
const base = path.resolve(__dirname, '..');
const root = fs.mkdtempSync(path.join(base, 'env', 'icon-shell-'));
const desktop = path.join(root, 'test-links');
const folder = path.join(root, 'assets', 'mbti');
const profile = path.join(root, 'profile');
for (const dir of [desktop, folder, profile]) fs.mkdirSync(dir, { recursive: true });
app.disableHardwareAcceleration();
app.setPath('userData', profile);
app.setPath('sessionData', profile);

async function verify() {
  const heart = path.join(root, 'assets', 'icon.ico');
  fs.copyFileSync(path.join(base, 'assets', 'icon.ico'), heart);
  for (const key of ['intj_enfp', 'enfp_intj']) {
    const name = key + '.ico';
    fs.copyFileSync(path.join(base, 'env', 'mbti', 'windows', name), path.join(folder, name));
  }
  const win = new BrowserWindow({ show: false, icon: heart });
  const ours = path.join(desktop, '自定义名称.lnk');
  const other = path.join(desktop, 'J人-情侣APP.lnk');
  const executable = process.execPath;
  assert.ok(
    shell.writeShortcutLink(ours, 'create', {
      target: executable,
      icon: heart,
      iconIndex: 0,
      args: '--test',
      cwd: root,
    }),
  );
  assert.ok(
    shell.writeShortcutLink(other, 'create', {
      target: path.join(root, 'other.exe'),
      icon: heart,
      iconIndex: 0,
    }),
  );
  const another = fs.readFileSync(other);
  const before = shell.readShortcutLink(ours);
  const create = () =>
    createCoupleIcon({
      root,
      profile,
      packaged: true,
      shortcuts: { desktop, executable, shell },
      apply(file) {
        win.setIcon(file);
        win.setAppDetails({ appId: 'cn.goesm.jcp.smoke', appIconPath: file, appIconIndex: 0 });
      },
    });
  const first = create();
  first.set('intj_enfp');
  assert.deepEqual(shell.readShortcutLink(ours), { ...before, icon: first.file });
  const second = create();
  assert.equal(second.file, first.file);
  second.restore();
  second.set('enfp_intj');
  assert.deepEqual(shell.readShortcutLink(ours), { ...before, icon: second.file });
  second.set('');
  assert.deepEqual(shell.readShortcutLink(ours), before);
  assert.deepEqual(fs.readFileSync(other), another);
  assert.equal(fs.readdirSync(desktop).length, 2);
  win.destroy();
  console.log('Windows icon and shortcut smoke test passed');
}
app
  .whenReady()
  .then(verify)
  .then(
    () => app.exit(0),
    (error) => {
      console.error(error);
      app.exit(1);
    },
  );
