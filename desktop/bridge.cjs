'use strict';

const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const tls = require('node:tls');
const { isIP } = require('node:net');
const { createHash, randomUUID } = require('node:crypto');
const { pipeline } = require('node:stream/promises');

const source = 'GoesM/J-Personal-CP-APP';
const maxPackage = 512 * 1024 * 1024;
const maxWrite = 4 * 1024 * 1024;
const maxRead = 5 * 1024 * 1024;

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

function cloudConfig(input) {
  const url = typeof input?.url === 'string' ? input.url.trim().replace(/\/+$/, '') : '';
  const code = typeof input?.code === 'string' ? input.code.trim() : '';
  const match = /^(?:jcp1\.([a-f0-9]{64})\.)?([A-Za-z0-9_-]{43})$/.exec(code);
  if (!match) throw Error('请完整粘贴服务器生成的设备授权码。');
  const invalid = '请填写 HTTPS 服务地址，不能含账号、密码、查询参数或片段。';
  if (
    url.length > 2048 ||
    !/^https:\/\/(?:[a-z0-9.-]+|\[[a-f0-9:]+\])(?::\d{1,5})?(?:\/[\w.~-]+)*$/i.test(url) ||
    /\/\.{1,2}(?:\/|$)/.test(url)
  )
    throw Error(invalid);
  let base;
  try {
    base = new URL(url);
  } catch {
    throw Error(invalid);
  }
  if (base.port === '0') throw Error(invalid);
  return { url: base.href.replace(/\/$/, ''), code, pin: match[1], token: match[2] };
}

// For a private CA, the device code is the trust anchor for this single TLS
// connection. The HTTP client never receives a socket until the DER digest,
// certificate lifetime and DNS/IP identity have all been checked.
function pinnedConnection(endpoint, pin, signal) {
  const host = endpoint.hostname.replace(/^\[|\]$/g, '');
  return new Promise((resolve, reject) => {
    const socket = tls.connect({
      host,
      port: Number(endpoint.port || 443),
      servername: isIP(host) ? undefined : host,
      minVersion: 'TLSv1.2',
      rejectUnauthorized: false,
      signal,
    });
    socket.once('error', reject);
    socket.once('secureConnect', () => {
      const cert = socket.getPeerCertificate();
      const now = Date.now();
      if (
        !cert?.raw ||
        createHash('sha256').update(cert.raw).digest('hex') !== pin ||
        !(Date.parse(cert.valid_from) <= now && now <= Date.parse(cert.valid_to)) ||
        tls.checkServerIdentity(host, cert)
      ) {
        socket.destroy();
        reject(Error('CERTIFICATE'));
      } else {
        resolve(socket);
      }
    });
  });
}

const validRevision = (v) => Number.isSafeInteger(v) && v >= 0;
const validImage = (v) =>
  typeof v === 'string' && v.length % 4 === 0 && /^\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(v);
const validId = (id) =>
  typeof id === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id);

// Only validated IDs and page cursors may be included in URLs. Build bodies
// field by field to avoid sending UI-only state or unrelated credentials.
function cloudRequest(method, args = {}) {
  const { revision, data, actor, action, id, image, thumb, before } = args;
  if ((method === 'cloudWrite' || method === 'cloudTrack') && actor !== 'male' && actor !== 'female')
    throw Error('请先选择本机身份。');
  if ((method === 'cloudMediaGet' || method === 'cloudMediaPut') && !validId(id))
    throw Error('照片编号无效。');
  switch (method) {
    case 'cloudConnect':
    case 'cloudRead':
      if (revision !== undefined && !validRevision(revision)) throw Error('云端版本号无效。');
      return { query: 'features=memories', revision };
    case 'cloudWrite':
      if (!validRevision(revision)) throw Error('云端版本号无效。');
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error('云端数据格式无效。');
      return { query: 'features=memories', payload: { revision, data, actor } };
    case 'cloudMediaPut':
      if (!validImage(image) || !validImage(thumb)) throw Error('请重新选择有效的 JPEG 照片。');
      return { query: 'media=' + id, payload: { image, thumb } };
    case 'cloudMediaGet':
      if (typeof thumb !== 'boolean') throw Error('照片读取参数无效。');
      return { query: (thumb ? 'thumb=' : 'media=') + id };
    case 'cloudAudit':
      if (!validRevision(before)) throw Error('记录页码无效。');
      return { query: 'audit=' + before };
    case 'cloudTrack':
      if (!['identity', 'preferences', 'login', 'logout'].includes(action)) throw Error('操作类型无效。');
      return { query: 'audit=0', payload: { actor, action } };
    default:
      throw Error('未知操作。');
  }
}

function cloudResponse(method, result) {
  switch (method) {
    case 'cloudMediaPut':
    case 'cloudTrack':
      if (result?.ok !== true) throw Error();
      return { ok: true };
    case 'cloudMediaGet':
      if (!validImage(result?.image)) throw Error();
      return { image: result.image };
    case 'cloudAudit':
      if (!Array.isArray(result?.items) || typeof result.more !== 'boolean') throw Error();
      return { items: result.items, more: result.more };
    default:
      if (
        !validRevision(result?.revision) ||
        !result.data ||
        typeof result.data !== 'object' ||
        Array.isArray(result.data)
      )
        throw Error();
      return { revision: result.revision, data: result.data };
  }
}

async function exchange(config, method, args) {
  const { query, payload, revision } = cloudRequest(method, args);
  const body = payload ? Buffer.from(JSON.stringify(payload)) : null;
  if (body?.length > maxWrite) throw Error('数据超过 4 MiB，无法保存。');
  const endpoint = new URL(config.url + '/v1/data?' + query);
  const signal = AbortSignal.timeout(25000);
  let socket;
  let response;
  try {
    if (config.pin) socket = await pinnedConnection(endpoint, config.pin, signal);
    const headers = {
      Authorization: 'Bearer ' + config.token,
      Accept: 'application/json',
      'User-Agent': 'J-Personal-CP-APP',
      'Cache-Control': 'no-store',
    };
    if (body) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = body.length;
    } else if (revision !== undefined) headers['If-None-Match'] = '"' + revision + '"';
    response = await new Promise((resolve, reject) => {
      const req = https.request(
        endpoint,
        {
          method: body ? 'PUT' : 'GET',
          headers,
          signal,
          ...(socket ? { createConnection: () => socket } : { agent: false, rejectUnauthorized: true }),
        },
        resolve,
      );
      req.on('error', reject);
      req.end(body);
    });
  } catch (error) {
    socket?.destroy();
    if (error.message === 'CERTIFICATE' || /CERT|SSL|TLS/.test(error.code || ''))
      throw Error('服务器证书校验失败，请核对地址和设备授权码。');
    throw Error('无法连接云服务器，请检查网络与服务器地址。');
  }
  try {
    const status = response.statusCode;
    if (status === 304 && method === 'cloudRead' && revision !== undefined) return null;
    if (status === 401 || status === 403) throw Error('UNAUTHORIZED');
    if (status === 404 && method === 'cloudMediaGet') throw Error('云端未找到这张照片。');
    if (status === 409) throw Error('CONFLICT');
    if (status === 400 || status === 422) throw Error('数据未通过服务器校验，请核对记录格式。');
    if (status === 413) throw Error('数据过大，无法保存。');
    if (status === 426) throw Error('云端接口版本不兼容，请更新私人空间服务和应用。');
    if (status === 429) throw Error('请求过于频繁，请稍后重试。');
    if (status !== 200) throw Error('云服务器响应异常，请检查服务地址和版本。');
    let bytes = 0;
    const chunks = [];
    try {
      for await (const chunk of response) {
        bytes += chunk.length;
        if (bytes > maxRead) throw Error();
        chunks.push(chunk);
      }
      return cloudResponse(method, JSON.parse(Buffer.concat(chunks).toString('utf8')));
    } catch {
      throw Error('云端数据不完整或超过 5 MiB，请检查服务。');
    }
  } finally {
    response.destroy();
  }
}

function cloudClient(store) {
  // Serialize connection changes with writes so one device never combines
  // the previous server's URL with the new server's credential.
  let queue = Promise.resolve();
  async function invoke(method, args) {
    if (method === 'cloudForget') {
      store.write('cloud', null);
      return true;
    }
    if (method === 'cloudConnect') {
      const config = cloudConfig(args);
      const result = await exchange(config, method);
      const { url, code } = config;
      store.write('cloud', { url, code });
      return { url, ...result };
    }
    const stored = store.read('cloud');
    if (method === 'cloudInfo') return stored ? { url: cloudConfig(stored).url } : null;
    if (!stored) throw Error('UNAUTHORIZED');
    return exchange(cloudConfig(stored), method, args);
  }
  return (method, args = {}) => {
    const result = queue.then(() => invoke(method, args));
    queue = result.catch(() => {});
    return result;
  };
}

async function releaseInfo(fetch) {
  try {
    const response = await fetch('https://api.github.com/repos/' + source + '/releases/latest', {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'J-Personal-CP-APP' },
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

async function latest(fetch) {
  const { status, data } = await releaseInfo(fetch);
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

module.exports = { vault, cloudClient, latest, download, dueReminder };
