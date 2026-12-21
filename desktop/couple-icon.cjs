'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const types = 'intj intp entj entp infj infp enfj enfp istj isfj estj esfj istp isfp estp esfp'.split(' ');
const pairs = types.flatMap((left) => types.map((right) => left + '_' + right));
const allowed = new Set(['', ...pairs]);
const samePath = (a, b) =>
  typeof a === 'string' &&
  path.isAbsolute(a) &&
  path.normalize(a).toLowerCase() === path.normalize(b).toLowerCase();

// Only edit icon properties on existing links to *this* executable. A shortcut
// may be renamed, and the default shortcut name may belong to another program.
function refreshShortcuts({ desktop, executable, shell }, icon) {
  let failures = 0;
  for (const entry of fs.readdirSync(desktop, { withFileTypes: true })) {
    if (!entry.isFile() || !/\.lnk$/i.test(entry.name)) continue;
    const file = path.join(desktop, entry.name);
    let link;
    try {
      link = shell.readShortcutLink(file);
    } catch {
      // Invalid or inaccessible link. Its ownership cannot be established.
      continue;
    }
    if (!samePath(link.target, executable)) continue;
    if (samePath(link.icon, icon) && link.iconIndex === 0) continue;
    try {
      if (!shell.writeShortcutLink(file, 'update', { icon, iconIndex: 0 })) {
        failures++;
        continue;
      }
      const saved = shell.readShortcutLink(file);
      if (!samePath(saved.target, executable) || !samePath(saved.icon, icon) || saved.iconIndex !== 0)
        failures++;
    } catch {
      failures++;
    }
  }
  if (failures) throw Error('部分桌面快捷方式无法更新。');
}

function createCoupleIcon({ root, profile, packaged, shortcuts, apply }) {
  const cache = path.join(profile, 'appearance.json');
  const folder = packaged ? path.join(root, 'assets', 'mbti') : path.join(root, 'env', 'mbti', 'windows');
  const fileFor = (key) => (key ? path.join(folder, key + '.ico') : path.join(root, 'assets', 'icon.ico'));
  let current = '';
  let applied = false;
  try {
    const { key } = JSON.parse(fs.readFileSync(cache, 'utf8'));
    if (allowed.has(key) && fs.statSync(fileFor(key)).isFile()) current = key;
  } catch {
    // The server preference can restore a missing or invalid local icon cache.
  }
  function remember(key) {
    const temp = cache + '.' + randomUUID() + '.tmp';
    try {
      fs.writeFileSync(temp, JSON.stringify({ key }), { flag: 'wx', mode: 0o600 });
      fs.renameSync(temp, cache);
    } finally {
      fs.rmSync(temp, { force: true });
    }
  }
  function set(key) {
    if (!allowed.has(key)) throw Error('情侣图标组合无效。');
    if (applied && key === current) return true;
    const file = fileFor(key);
    try {
      if (!fs.statSync(file).isFile()) throw Error();
    } catch {
      throw Error('未找到对应的情侣图标，请检查应用是否完整。');
    }
    applied = false;
    try {
      apply(file);
      if (key !== current) remember(key);
      current = key;
    } catch {
      try {
        apply(fileFor(current));
      } catch {
        /* Keep the previous preference. */
      }
      throw Error('本机图标设置失败，请检查应用文件和本机存储权限。');
    }
    if (packaged && shortcuts) {
      try {
        refreshShortcuts(shortcuts, file);
      } catch {
        throw Error('应用图标已切换，桌面快捷方式未能全部更新，请检查桌面权限。');
      }
    }
    applied = true;
    return true;
  }
  return {
    get file() {
      return fileFor(current);
    },
    restore: () => set(current),
    set,
  };
}

module.exports = { createCoupleIcon, types, pairs };
