'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { pipeline } = require('node:stream/promises');

const source = 'GoesM/J-Personal-CP-APP';
const maxPackage = 512 * 1024 * 1024;
const route = /^\/repos\/([\w-]+)\/([\w.-]+)(\/contents\/j-couple\.json)?(?:\?ref=([\w.%-]+))?$/;

// Only the main process sees the stored token. No IPC operation returns it.
function vault(directory, encryption) {
  return {
    read(name) {
      const file = path.join(directory, name + '.enc');
      try {
        return JSON.parse(encryption.decryptString(fs.readFileSync(file)));
      } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw Error('无法读取本地加密文件，请使用原 Windows 账户并检查文件权限。');
      }
    },
    write(name, value) {
      const file = path.join(directory, name + '.enc');
      if (value === null) {
        fs.rmSync(file, { force: true });
        return;
      }
      if (!encryption.isEncryptionAvailable()) throw Error('Windows 凭据加密不可用。');
      const encrypted = encryption.encryptString(JSON.stringify(value));
      const temp = file + '.' + randomUUID() + '.tmp';
      try {
        fs.writeFileSync(temp, encrypted, { flag: 'wx', mode: 0o600, flush: true });
        fs.renameSync(temp, file);
      } finally {
        fs.rmSync(temp, { force: true });
      }
    },
  };
}

async function request(fetch, endpoint, { method = 'GET', body, token } = {}) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'J-Personal-CP-APP',
  };
  if (token) headers.Authorization = 'Bearer ' + token;
  if (method === 'PUT') headers['Content-Type'] = 'application/json';
  try {
    const response = await fetch('https://api.github.com' + endpoint, {
      method,
      headers,
      body: method === 'PUT' ? JSON.stringify(body) : undefined,
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(45000),
    });
    const data = await response.json().catch(() => null);
    if (response.ok && data === null) throw Error();
    return { status: response.status, data };
  } catch {
    throw Error('无法连接 GitHub，请检查网络或代理设置后重试。');
  }
}

function github(fetch, { path: endpoint, method, body }, token) {
  const match = typeof endpoint === 'string' && endpoint.match(route);
  if (
    !match ||
    ['.', '..'].includes(match[2]) ||
    (match[4] && !match[3]) ||
    !['GET', 'PUT'].includes(method) ||
    (method === 'PUT' && (!match[3] || match[4] || typeof body?.content !== 'string'))
  ) {
    throw Error('仅支持指定 GitHub 仓库的情侣数据文件。');
  }
  if (!token) throw Error('请先设置数据仓库访问令牌。');
  return request(fetch, endpoint, { method, body, token });
}

async function latest(fetch) {
  // Source releases and private user data have separate authorization scopes.
  const { status, data } = await request(fetch, '/repos/' + source + '/releases/latest');
  if (status === 404) throw Error('暂未找到正式发布版本。');
  if (status !== 200 || data.draft || data.prerelease) throw Error('暂时无法获取正式版信息，请稍后再试。');
  return data;
}

async function download(fetch, directory, { version, sha256 }) {
  if (
    typeof version !== 'string' ||
    !/^\d{1,9}\.\d{1,9}\.\d{1,9}$/.test(version) ||
    typeof sha256 !== 'string' ||
    !/^[a-f0-9]{64}$/i.test(sha256)
  ) {
    throw Error('版本号或 SHA-256 校验值无效，请重新检查更新。');
  }
  const name = 'J-Personal-CP-' + version + '-win-x64.zip';
  const url = 'https://github.com/' + source + '/releases/download/v' + version + '/' + name;
  const temp = path.join(directory, '.' + randomUUID() + '.part');
  const hash = createHash('sha256');
  try {
    const response = await fetch(url, {
      credentials: 'omit',
      cache: 'no-store',
      signal: AbortSignal.timeout(600000),
    });
    const final = new URL(response.url || url);
    if (
      !response.ok ||
      final.protocol !== 'https:' ||
      !['github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com'].includes(
        final.hostname,
      )
    ) {
      throw Error('无法获取安装包，请重新检查更新。');
    }
    let size = 0;
    await pipeline(
      response.body,
      async function* (input) {
        for await (const chunk of input) {
          size += chunk.length;
          if (size > maxPackage) throw Error('安装包大小异常，已取消下载。');
          hash.update(chunk);
          yield chunk;
        }
      },
      fs.createWriteStream(temp, { flags: 'wx' }),
    );
    if (!size || hash.digest('hex') !== sha256.toLowerCase()) throw Error('安装包校验失败，请重新下载。');
    // Use exclusive creation even if a previous download has the same version.
    for (let index = 0; index < 100; index++) {
      const file = path.join(directory, index ? name.slice(0, -4) + ' (' + index + ').zip' : name);
      try {
        await fs.promises.copyFile(temp, file, fs.constants.COPYFILE_EXCL);
        return file;
      } catch (error) {
        if (error.code !== 'EEXIST') throw Error('保存失败，请检查下载目录权限和剩余空间。');
      }
    }
    throw Error('同名文件过多，请整理下载目录后重试。');
  } finally {
    await fs.promises.rm(temp, { force: true });
  }
}

function dueReminder(schedule, lastDay, now = new Date()) {
  if (!schedule?.enabled) return null;
  const two = (n) => String(n).padStart(2, '0');
  const date = [now.getFullYear(), two(now.getMonth() + 1), two(now.getDate())].join('-');
  const time = two(now.getHours()) + ':' + two(now.getMinutes());
  if (date === lastDay || time < schedule.time) return null;
  const events = schedule.days.filter((item) => item.date === date);
  if (!events.length) return null;
  return {
    date,
    title: events[0].title,
    content: events.map((item) => item.body).join('\n'),
  };
}

module.exports = { vault, github, latest, download, dueReminder };
