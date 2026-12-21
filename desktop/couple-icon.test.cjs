'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { createCoupleIcon, types, pairs } = require('./couple-icon.cjs');

function fixture(t) {
  const parent = path.resolve(__dirname, '../env');
  fs.mkdirSync(parent, { recursive: true });
  const root = fs.mkdtempSync(path.join(parent, 'icon-test-'));
  const profile = path.join(root, 'profile');
  const desktop = path.join(root, 'desktop');
  const executable = path.join(root, 'J人情侣APP.exe');
  const cache = path.join(profile, 'appearance.json');
  const applied = [],
    writes = [],
    links = new Map();
  const shell = {
    readShortcutLink(file) {
      const link = links.get(path.basename(file));
      if (!link) throw Error('unreadable');
      return { ...link };
    },
    writeShortcutLink(file, operation, options) {
      const name = path.basename(file);
      writes.push({ name, operation, options });
      Object.assign(links.get(name), options);
      return true;
    },
  };
  const init = (options) =>
    createCoupleIcon({
      root,
      profile,
      packaged: true,
      shortcuts: { desktop, executable, shell },
      apply: (file) => applied.push(file),
      ...options,
    });
  const add = (name, target) => {
    fs.writeFileSync(path.join(desktop, name), '');
    if (target) links.set(name, { target, args: '--test', description: 'custom', cwd: root });
  };
  for (const dir of [
    profile,
    desktop,
    path.join(root, 'assets', 'mbti'),
    path.join(root, 'env', 'mbti', 'windows'),
  ])
    fs.mkdirSync(dir, { recursive: true });
  const heart = path.join(root, 'assets', 'icon.ico');
  fs.writeFileSync(heart, 'heart');
  for (const key of ['intj_enfp', 'enfp_intj']) {
    fs.writeFileSync(path.join(root, 'assets', 'mbti', key + '.ico'), key);
    fs.writeFileSync(path.join(root, 'env', 'mbti', 'windows', key + '.ico'), key);
  }
  t.after(() => {
    if (path.dirname(root) !== parent || !path.basename(root).startsWith('icon-test-'))
      throw Error('测试目录异常');
    fs.rmSync(root, { recursive: true, force: true });
  });
  return { root, cache, applied, writes, links, init, add, executable, heart, shell };
}

test('图标白名单包含 256 个有序组合，拒绝空参数、多余路径、大小写或无效类型', (t) => {
  const f = fixture(t),
    icons = f.init();
  assert.equal(new Set(types).size, 16);
  assert.equal(new Set(pairs).size, 256);
  assert.ok(pairs.every((key) => /^[ie][ns][ft][jp]_[ie][ns][ft][jp]$/.test(key)));
  for (const invalid of [
    undefined,
    null,
    0,
    {},
    ['intj_enfp'],
    '../intj_enfp',
    'intj_ffff',
    'INTJ_ENFP',
    'intj_enfp.ico',
    'intj_enfp\n',
  ])
    assert.throws(() => icons.set(invalid), /无效/);
  assert.throws(() => icons.set('esfj_esfj'), /未找到/);
  assert.equal(icons.file, f.heart);
  assert.equal(f.applied.length, 0);
  assert.equal(fs.existsSync(f.cache), false);
});

test('默认心形，重启按本机缓存恢复；交换左右顺序改变图标，重复调用不重写', (t) => {
  const f = fixture(t),
    icons = f.init();
  assert.equal(icons.file, f.heart);
  assert.equal(icons.set('intj_enfp'), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(f.cache, 'utf8')), { key: 'intj_enfp' });
  assert.equal(icons.set('intj_enfp'), true);
  assert.equal(f.applied.length, 1);
  const restarted = f.init();
  assert.equal(restarted.file, icons.file);
  restarted.restore();
  assert.equal(f.applied.at(-1), icons.file);
  restarted.set('enfp_intj');
  assert.notEqual(restarted.file, icons.file);
  restarted.set('');
  assert.equal(f.init().file, f.heart);
  fs.writeFileSync(f.cache, '{"key":"../intj_enfp"}');
  assert.equal(f.init().file, f.heart);
  fs.writeFileSync(f.cache, '{');
  assert.equal(f.init().file, f.heart);
});

test('只修改本次安装的快捷方式图标，保留自定义参数、改名副本、旧版及同名其他程序', (t) => {
  const f = fixture(t);
  f.add('我的情侣.LNK', f.executable.toUpperCase());
  f.add('另一个入口.lnk', f.executable);
  f.add('J人-情侣APP.lnk', path.join(f.root, 'other.exe'));
  f.add('旧版.lnk', path.join(f.root, 'old', path.basename(f.executable)));
  f.add('失效.lnk');
  f.add('文件.txt', f.executable);
  const icons = f.init();
  icons.set('intj_enfp');
  assert.equal(f.writes.length, 2);
  for (const { name, operation, options } of f.writes) {
    assert.ok(['我的情侣.LNK', '另一个入口.lnk'].includes(name));
    assert.equal(operation, 'update');
    assert.deepEqual(options, { icon: icons.file, iconIndex: 0 });
    assert.equal(f.links.get(name).args, '--test');
  }
  f.init().restore();
  assert.equal(f.writes.length, 2);
  icons.set('');
  assert.equal(f.writes.length, 4);
  assert.equal(f.links.get('我的情侣.LNK').icon, f.heart);
});

test('开发与冒烟模式不接触桌面，图标缓存仍可恢复；快捷方式失败可以重试', (t) => {
  const f = fixture(t);
  f.add('快捷方式.lnk', f.executable);
  const development = f.init({ packaged: false });
  development.set('intj_enfp');
  assert.equal(development.file, path.join(f.root, 'env', 'mbti', 'windows', 'intj_enfp.ico'));
  f.init({ shortcuts: null }).restore();
  assert.equal(f.writes.length, 0);
  const real = f.init();
  const write = f.shell.writeShortcutLink;
  f.shell.writeShortcutLink = () => false;
  assert.throws(() => real.restore(), /快捷方式/);
  f.shell.writeShortcutLink = write;
  assert.equal(real.restore(), true);
  assert.equal(f.writes.length, 1);
});
