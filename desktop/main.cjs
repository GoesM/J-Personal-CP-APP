'use strict';

const { app, BrowserWindow, ipcMain, Menu, net, safeStorage, shell, Tray } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { vault, github, latest, download, dueReminder } = require('./bridge.cjs');

const root = path.resolve(__dirname, '..');
const title = 'J人情侣APP';
const index = path.join(root, 'dist', 'index.html');
const icon = path.join(root, 'assets', 'icon.ico');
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
app.setAppUserModelId('cn.goesm.jcp');

let win, tray, store, schedule, lastDay;
let quitting = false;
let downloading = false;

function reveal() {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function createTray() {
  tray = new Tray(icon);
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
    icon,
    iconType: 'custom',
    respectQuietTime: true,
  });
  lastDay = event.date;
  store.write('last-notification', lastDay);
}

function fetch(url, options) {
  if (testing) throw Error('测试时已禁用网络。');
  return net.fetch(url, options);
}

async function invoke(method, args) {
  switch (method) {
    case 'load':
      return store.read('state');
    case 'save':
      if (!args.state || typeof args.state !== 'object') throw Error('本地数据格式无效。');
      store.write('state', args.state);
      return true;
    case 'tokenHas':
      return Boolean(store.read('token'));
    case 'tokenSet':
      if (typeof args.token !== 'string' || /[\r\n]/.test(args.token)) throw Error('令牌格式无效。');
      store.write('token', args.token.trim() || null);
      return true;
    case 'github': {
      // A first pull can validate a new token before replacing the saved one.
      const trial = args.method === 'GET' && typeof args.token === 'string';
      return github(fetch, args, trial ? args.token.trim() : store.read('token'));
    }
    case 'latest':
      return latest(fetch);
    case 'download':
      if (downloading) throw Error('安装包正在下载。');
      downloading = true;
      try {
        const file = await download(fetch, app.getPath('downloads'), args);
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
    await call('tokenSet', {token: 'mock-token'});
    const hasToken = await call('tokenHas');
    await call('tokenSet', {token: ''});
    const cleared = !(await call('tokenHas'));
    if (original) await call('save', {state: original});
    return { ui: rendered(),
      platform: window.cp.platform === 'windows', saved: saved.message === probe.message,
      token: hasToken && cleared, sandbox: typeof require === 'undefined' };
  })()`);
  console.log('JCP_SMOKE ' + JSON.stringify(result));
  if (!Object.values(result).every(Boolean)) throw Error('Windows 冒烟测试未通过。');
}

async function start() {
  Menu.setApplicationMenu(null);
  store = vault(profile, safeStorage);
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
    icon,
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
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.session.setPermissionRequestHandler((_wc, _perm, respond) => respond(false));
  win.on('close', (event) => {
    if (!quitting && tray && (schedule?.enabled || downloading)) {
      event.preventDefault();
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
