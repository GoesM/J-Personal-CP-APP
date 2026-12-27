'use strict';

const { app, BrowserWindow, ipcMain, Menu, session, safeStorage, shell, Tray } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { vault, cloudClient, latest, download, dueReminder } = require('./bridge.cjs');
const { releasePage, updateNetwork } = require('./updates.cjs');
const { createCoupleIcon } = require('./couple-icon.cjs');

const root = path.resolve(__dirname, '..');
const title = 'J人情侣APP';
const index = path.join(root, 'dist', 'index.html');
const appId = 'cn.goesm.jcp';
const uiTest = !app.isPackaged && process.argv.includes('--cp-test');
const testing = uiTest || process.argv.includes('--smoke-test');
let profile = path.join(app.getPath('appData'), 'j-personal-cp');
if (testing) {
  const parent = uiTest ? path.join(root, 'env') : app.getPath('temp');
  fs.mkdirSync(parent, { recursive: true });
  profile = fs.mkdtempSync(path.join(parent, 'jcp-test-'));
  app.disableHardwareAcceleration();
  console.log('JCP_TEST_PROFILE ' + profile);
}
fs.mkdirSync(profile, { recursive: true });
app.setPath('userData', profile);
app.setPath('sessionData', profile);
app.setAppUserModelId(appId);

let win, tray, store, cloud, icons, schedule, lastDay;
let quitting = false;
let downloading = false;
let savingPhoto = false;

function reveal() {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function createTray() {
  tray = new Tray(icons.file);
  tray.setToolTip(title);
  tray.on('click', reveal);
  tray.on('balloon-click', reveal);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '打开' + title, click: reveal },
      { type: 'separator' },
      { label: '退出并暂停提醒', click: () => app.quit() },
    ]),
  );
}

function notify() {
  if (!tray || !schedule?.enabled) return;
  const event = dueReminder(schedule, lastDay);
  if (!event) return;
  // Portable ZIP installs have no Start Menu shortcut. Use the tray balloon.
  tray.displayBalloon({
    title: event.title.slice(0, 63),
    content: event.content.slice(0, 255),
    icon: icons.file,
    iconType: 'custom',
    respectQuietTime: true,
  });
  lastDay = event.date;
  store.write('last-notification', lastDay);
}

let updates;
function withUpdates(job) {
  if (testing) throw Error('测试时已禁用网络。');
  updates ??= updateNetwork(session.fromPartition('github-updates', { cache: false }));
  return updates(job);
}

async function invoke(method, args) {
  if (uiTest && method.startsWith('cloud')) return require('../tests/fake-cloud.cjs')(method, args);
  switch (method) {
    case 'load':
      return store.read('state');
    case 'setCoupleIcon':
      return icons.set(args?.key);
    case 'save':
      if (!args.state || typeof args.state !== 'object') throw Error('本地数据格式无效。');
      store.write('state', args.state);
      return true;
    case 'cloudRead':
    case 'cloudIdentity':
    case 'cloudLogin':
    case 'cloudPin':
    case 'cloudLogout':
    case 'cloudLikes':
    case 'cloudLikeWrite':
    case 'cloudWrite':
    case 'cloudMediaPut':
    case 'cloudMediaGet':
    case 'cloudOriginalPut':
    case 'cloudAudit':
    case 'cloudTrack':
    case 'cloudConnect':
      if (testing) throw Error('测试时已禁用网络。');
      return cloud(method, args);
    case 'cloudOriginalSave':
      if (testing) throw Error('测试时已禁用网络。');
      if (savingPhoto) throw Error('正在保存照片，请稍候。');
      savingPhoto = true;
      try {
        return await cloud(method, args);
      } finally {
        savingPhoto = false;
      }
    case 'cloudForget':
    case 'cloudInfo':
      return cloud(method, args);
    case 'latest':
      return withUpdates(latest);
    case 'openReleases':
      if (testing) throw Error('测试时已禁用外部浏览器。');
      await shell.openExternal(releasePage);
      return true;
    case 'download':
      if (downloading) throw Error('安装包正在下载。');
      downloading = true;
      try {
        const file = await withUpdates((fetch) => download(fetch, app.getPath('downloads'), args));
        shell.showItemInFolder(file);
        return file;
      } finally {
        downloading = false;
      }
    case 'reminders':
      if (
        args.enabled &&
        (!/^([01]\d|2[0-3]):[0-5]\d$/.test(args.time) ||
          !Array.isArray(args.days) ||
          args.days.some((day) => typeof day?.title !== 'string' || typeof day?.body !== 'string'))
      ) {
        throw Error('提醒时间或内容无效。');
      }
      schedule = args;
      notify();
      return Boolean(tray || testing);
    default:
      throw Error('未知操作。');
  }
}

async function smoke() {
  const result = await win.webContents.executeJavaScript(`(async () => {
    const deadline = Date.now() + 8000;
    const rendered = () => !!document.querySelector('#root')?.innerText.trim();
    while (!rendered() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 40));
    const call = window.cp.invoke;
    const original = await call('load');
    const probe = {message:'冰蓝测试 ' + Date.now()};
    await call('save', {state: probe});
    const saved = await call('load');
    const cleared = await call('cloudForget') && await call('cloudInfo') === null;
    const iconChanged = await call('setCoupleIcon',{key:'intj_enfp'}) &&
      await call('setCoupleIcon',{key:'enfp_intj'}) &&
      await call('setCoupleIcon',{key:''});
    if (original) await call('save', {state: original});
    return { ui: rendered(),
      platform: window.cp.platform === 'windows', saved: saved.message === probe.message,
      cloud: cleared, icon: iconChanged, sandbox: typeof require === 'undefined' };
  })()`);
  console.log('JCP_SMOKE ' + JSON.stringify(result));
  if (!Object.values(result).every(Boolean)) throw Error('Windows 冒烟测试未通过。');
}

async function start() {
  Menu.setApplicationMenu(null);
  store = vault(profile, safeStorage);
  cloud = cloudClient(store, testing ? profile : app.getPath('downloads'));
  icons = createCoupleIcon({
    root,
    profile,
    packaged: app.isPackaged,
    shortcuts:
      app.isPackaged && !testing && process.platform === 'win32'
        ? { desktop: app.getPath('desktop'), executable: process.execPath, shell }
        : null,
    apply(file) {
      win.setIcon(file);
      if (app.isPackaged && process.platform === 'win32' && !testing) {
        win.setAppDetails({
          appId,
          appIconPath: file,
          appIconIndex: 0,
          relaunchCommand: '"' + process.execPath + '"',
          relaunchDisplayName: title,
        });
      }
      tray?.setImage(file);
    },
  });
  if (!testing) {
    try {
      lastDay = store.read('last-notification');
    } catch {
      lastDay = null;
    }
    createTray();
    setInterval(() => {
      try {
        notify();
      } catch {
        /* Do not crash or log private reminder contents. */
      }
    }, 15000).unref();
  }
  win = new BrowserWindow({
    width: 1280,
    height: 850,
    minWidth: 880,
    minHeight: 650,
    title,
    icon: icons.file,
    backgroundColor: '#eff8ff',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: !testing,
      spellcheck: false,
      devTools: !app.isPackaged,
    },
  });
  try {
    icons.restore();
  } catch (error) {
    console.warn(error.message);
  }
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.session.setPermissionRequestHandler((_wc, _perm, respond) => respond(false));
  win.on('close', (event) => {
    if (!quitting && tray && (schedule?.enabled || downloading || savingPhoto)) {
      event.preventDefault();
      void win.webContents.executeJavaScript('window.cpLock?.()').catch(() => {});
      win.hide();
    }
  });
  ipcMain.handle('cp', async (event, method, args) => {
    const frame = event.senderFrame;
    if (
      !frame ||
      event.sender !== win.webContents ||
      frame !== win.webContents.mainFrame ||
      frame.url.split('#')[0] !== pathToFileURL(index).href
    ) {
      return { error: '拒绝来自本地应用以外的请求。' };
    }
    try {
      return { value: await invoke(method, args) };
    } catch (error) {
      return { error: error.message };
    }
  });
  if (!testing) win.once('ready-to-show', () => win.show());
  await win.loadFile(index);
  if (testing) {
    if (uiTest) await require(path.join(root, 'tests', 'ui.cjs'))(win, app);
    else await smoke();
    app.exit(0);
  }
}

if (!testing && !app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', reveal);
  app.on('before-quit', () => {
    quitting = true;
  });
  app.on('window-all-closed', () => app.quit());
  app
    .whenReady()
    .then(start)
    .catch((error) => {
      console.error(error);
      app.exit(1);
    });
}
