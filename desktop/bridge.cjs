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
const partSize = 2 * 1024 * 1024;
const maxOriginal = 50 * 1024 * 1024;
const photoTypes = new Map([
  ['image/jpeg', ['.jpg', '.jpeg']],
  ['image/png', ['.png']],
  ['image/webp', ['.webp']],
]);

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
const validId = (id) => typeof id === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id);
const validActor = (actor) => actor === 'male' || actor === 'female';
const validPin = (pin) => typeof pin === 'string' && /^(?:[0-9]{6})?$/.test(pin);

// Copy the allowed wire fields in both directions. The renderer never controls
// the author, editor or timestamps and cannot smuggle credentials into a row.
function categoryFields({ id, title, icon }) {
  if (![id, title, icon].every((v) => typeof v === 'string')) throw Error('喜好分类格式无效。');
  return { id, title, icon };
}

function likeFields({ id, subject, categoryId, attitude, title, notes, private: hidden, pinned, photoId }) {
  if (
    !validId(id) ||
    !validActor(subject) ||
    ![categoryId, attitude, title, notes].every((v) => typeof v === 'string') ||
    typeof hidden !== 'boolean' ||
    typeof pinned !== 'boolean' ||
    !(photoId === '' || validId(photoId))
  )
    throw Error('喜好条目格式无效。');
  return { id, subject, categoryId, attitude, title, notes, private: hidden, pinned, photoId };
}

function likePayload({ revision, action, id, item, categories }) {
  if (!validRevision(revision)) throw Error('云端版本号无效。');
  if (action === 'save' && item) return { revision, action, item: likeFields(item) };
  if (action === 'delete' && validId(id)) return { revision, action, id };
  if (action === 'categories' && Array.isArray(categories))
    return { revision, action, categories: categories.map(categoryFields) };
  throw Error('喜好操作参数无效。');
}

function likesResponse({ revision, categories, items }) {
  if (!validRevision(revision) || !Array.isArray(categories) || !Array.isArray(items)) throw Error();
  return {
    revision,
    categories: categories.map(categoryFields),
    items: items.map((item) => {
      const { author, editor, createdAt, updatedAt } = item;
      if (
        !validActor(author) ||
        !validActor(editor) ||
        typeof createdAt !== 'string' ||
        typeof updatedAt !== 'string'
      )
        throw Error();
      return { ...likeFields(item), author, editor, createdAt, updatedAt };
    }),
  };
}

// A remote filename is a label only. Never use it as a path or let it
// choose an executable extension, an alternate data stream or a DOS device.
function photoName(name, mime) {
  const leaf = name
    .split(/[\\/]/)
    .at(-1)
    .replace(/[<>:"|?*\x00-\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '_')
    .replace(/^[.\s]+|[.\s]+$/g, '');
  const extensions = photoTypes.get(mime);
  const raw = path.win32.extname(leaf);
  const ext = extensions.includes(raw.toLowerCase()) ? raw : extensions[0];
  let stem = leaf.slice(0, leaf.length - raw.length).replace(/[.\s]+$/g, '') || 'JCP';
  if (/^(?:con|prn|aux|nul|conin\$|conout\$|clock\$|(?:com|lpt)[0-9¹²³]) *(?:\.|$)/i.test(stem))
    stem = '_' + stem;
  const chars = Array.from(stem);
  while (Buffer.byteLength(chars.join('') + ext) > 180) chars.pop();
  return chars.join('').replace(/[.\s]+$/g, '') + ext;
}

function photoInfo(value) {
  const { size, mime, name } = value;
  if (!Number.isSafeInteger(size) || size < 1 || size > maxOriginal)
    throw Error('照片大小无效，请选择 50 MiB 以内的照片。');
  if (
    !photoTypes.has(mime) ||
    typeof name !== 'string' ||
    !name.trim() ||
    !name.isWellFormed() ||
    Buffer.byteLength(name) > 180
  )
    throw Error('照片名称或格式无效，请选择 JPG、PNG 或 WebP。');
  return { size, name: photoName(name, mime), mime };
}

function originalPart(value, index) {
  const info = photoInfo(value);
  const { chunk, sha256 } = value;
  const length = Math.min(partSize, info.size - index * partSize);
  if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256))
    throw Error('照片的 SHA-256 校验值无效。');
  if (length <= 0 || typeof chunk !== 'string' || chunk.length !== Math.ceil(length / 3) * 4)
    throw Error('原图分片长度与照片大小不符。');
  const bytes = Buffer.from(chunk, 'base64');
  if (bytes.length !== length || bytes.toString('base64') !== chunk) throw Error('原图分片编码无效。');
  if (index === 0) {
    const matches = {
      'image/jpeg': bytes.length > 4 && bytes.subarray(0, 3).toString('hex') === 'ffd8ff',
      'image/png': bytes.subarray(0, 16).toString('hex') === '89504e470d0a1a0a0000000d49484452',
      'image/webp':
        bytes.toString('latin1', 0, 4) === 'RIFF' &&
        bytes.toString('latin1', 8, 12) === 'WEBP' &&
        bytes.readUInt32LE(4) + 8 <= info.size &&
        ['VP8 ', 'VP8L', 'VP8X'].includes(bytes.toString('latin1', 12, 16)),
    };
    if (!matches[info.mime]) throw Error('原图内容与声明的照片格式不符。');
  }
  return { ...info, sha256, bytes };
}

// Only validated IDs and page cursors may be included in URLs. Build bodies
// field by field to avoid sending UI-only state or unrelated credentials.
function cloudRequest(method, args = {}) {
  const { revision, data, actor, action, id, image, thumb, before, index } = args;
  if (['cloudWrite', 'cloudTrack', 'cloudLogin'].includes(method) && !validActor(actor))
    throw Error('请先选择本机身份。');
  const like = args.scope === 'likes';
  if (
    args.scope !== undefined &&
    (!like || !['cloudMediaGet', 'cloudOriginalPut', 'cloudOriginalSave'].includes(method))
  )
    throw Error('照片范围无效。');
  if (
    ['cloudMediaGet', 'cloudMediaPut', 'cloudOriginalPut', 'cloudOriginalSave'].includes(method) &&
    !validId(id)
  )
    throw Error('照片编号无效。');
  switch (method) {
    case 'cloudIdentity':
      return { query: 'identity=1' };
    case 'cloudLogin':
      if (!validPin(args.pin)) throw Error('身份密码须为 6 位数字。');
      return { query: 'identity=login', payload: { actor, pin: args.pin } };
    case 'cloudPin':
      if (!validPin(args.current) || !validPin(args.next) || (!args.current && !args.next))
        throw Error('身份密码须为 6 位数字。');
      return { query: 'identity=pin', payload: { current: args.current, next: args.next } };
    case 'cloudLogout':
      return { query: 'identity=logout', payload: {} };
    case 'cloudLikes':
      return { query: 'likes=1' };
    case 'cloudLikeWrite':
      return { query: 'likes=1', payload: likePayload(args) };
    case 'cloudConnect':
    case 'cloudRead':
      if (revision !== undefined && !validRevision(revision)) throw Error('云端版本号无效。');
      return { query: 'features=stars', revision };
    case 'cloudWrite':
      if (!validRevision(revision)) throw Error('云端版本号无效。');
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error('云端数据格式无效。');
      return { query: 'features=stars', payload: { revision, data, actor } };
    case 'cloudMediaPut':
      if (!validImage(image) || !validImage(thumb)) throw Error('请重新选择有效的 JPEG 照片。');
      return { query: 'media=' + id, payload: { image, thumb } };
    case 'cloudMediaGet':
      if (typeof thumb !== 'boolean') throw Error('照片读取参数无效。');
      if (like) return { query: (thumb ? 'likeThumb=' : 'likeMedia=') + id };
      return { query: (thumb ? 'thumb=' : 'media=') + id };
    case 'cloudOriginalPut':
    case 'cloudOriginalSave': {
      if (!validRevision(index) || index >= maxOriginal / partSize) throw Error('原图分片编号无效。');
      const query = (like ? 'likeOriginal=' : 'original=') + id + '&index=' + index;
      if (method === 'cloudOriginalSave') return { query };
      const { size, sha256, name, mime } = originalPart(args, index);
      return { query, payload: { chunk: args.chunk, size, sha256, name, mime } };
    }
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

function cloudResponse(method, result, args) {
  switch (method) {
    case 'cloudIdentity':
    case 'cloudLogin':
    case 'cloudPin': {
      const { actor, locked, token } = result;
      if (typeof locked?.male !== 'boolean' || typeof locked?.female !== 'boolean') throw Error();
      const identity = { actor, locked: { male: locked.male, female: locked.female } };
      if (method === 'cloudIdentity') {
        if (actor !== '' && !validActor(actor)) throw Error();
        return identity;
      }
      if (!validActor(actor) || (method === 'cloudLogin' && actor !== args.actor)) throw Error();
      if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw Error();
      // Only cloudClient consumes this result and strips the ephemeral token.
      return { ...identity, token };
    }
    case 'cloudLikes':
    case 'cloudLikeWrite':
      return likesResponse(result);
    case 'cloudLogout':
    case 'cloudMediaPut':
    case 'cloudTrack':
      if (result?.ok !== true) throw Error();
      return { ok: true };
    case 'cloudMediaGet':
      if (!validImage(result?.image)) throw Error();
      if (!args.thumb && Object.hasOwn(result, 'original')) {
        if (typeof result.original !== 'boolean' || (!result.original && result.mime !== 'image/jpeg'))
          throw Error();
        return { image: result.image, original: result.original, ...photoInfo(result) };
      }
      return { image: result.image };
    case 'cloudOriginalPut': {
      const final = (args.index + 1) * partSize >= args.size;
      if (result?.ok !== true || result.complete !== final) throw Error();
      return { ok: true, complete: result.complete };
    }
    case 'cloudOriginalSave':
      if (typeof result?.original !== 'boolean' || (!result.original && result.mime !== 'image/jpeg'))
        throw Error();
      return { ...originalPart(result, args.index), original: result.original };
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

async function readJson(response, limit) {
  let bytes = 0;
  const chunks = [];
  for await (const chunk of response) {
    bytes += chunk.length;
    if (bytes > limit) throw Error();
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function wholeStars(activities) {
  return (
    Array.isArray(activities) &&
    activities.every((a) => Number.isInteger(a?.score) && a.score >= 1 && a.score <= 5)
  );
}

const identityErrors = new Set([
  'identity_required',
  'pin_required',
  'pin_invalid',
  'private_requires_pin',
  'private_exists',
  'forbidden',
]);

async function exchange(config, method, args, legacy = false) {
  const { query, payload, revision } = cloudRequest(method, args);
  const body = payload ? Buffer.from(JSON.stringify(payload)) : null;
  if (body?.length > maxWrite) throw Error('数据超过 4 MiB，无法保存。');
  const endpoint = new URL(config.url + '/v1/data?' + (legacy ? 'features=plans' : query));
  const signal = AbortSignal.timeout(25000);
  let socket;
  let response;
  try {
    if (config.pin) socket = await pinnedConnection(endpoint, config.pin, signal);
    const headers = {
      Authorization: 'Bearer ' + config.token + (config.session ? '.' + config.session : ''),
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
    if (status === 401) throw Error('UNAUTHORIZED');
    // Decode only a bounded, known error code. Never forward a raw server
    // message (or a PIN/session accidentally echoed by a reverse proxy).
    const problem = [400, 403, 409, 429].includes(status)
      ? (await readJson(response, 1024).catch(() => null))?.error
      : null;
    if (status === 403) throw Error(identityErrors.has(problem) ? problem.toUpperCase() : 'FORBIDDEN');
    if (status === 429 && problem === 'pin_limited') throw Error('PIN_LIMITED');
    if (status === 409 && problem === 'category_in_use') throw Error('CATEGORY_IN_USE');
    if (status === 400 && method === 'cloudIdentity' && problem === 'invalid_query')
      throw Error('IDENTITY_UNSUPPORTED');
    if (status === 404 && (method === 'cloudMediaGet' || method === 'cloudOriginalSave'))
      throw Error('云端未找到这张照片。');
    if (status === 400 && method === 'cloudOriginalPut')
      throw Error('原图未通过服务器校验，请重新选择照片。');
    if (status === 409 && method === 'cloudOriginalPut') throw Error('原图分片冲突，请重新选择照片后重试。');
    if (status === 422 && method === 'cloudOriginalPut')
      throw Error('原图无法处理，请核对照片格式和分辨率。');
    if (status === 409) throw Error('CONFLICT');
    // The 1.4 server rejects unknown features before reading the document.
    // Never retry validation errors or send a fractional score to that endpoint.
    if (status === 400 && query === 'features=stars' && !legacy && problem === 'invalid_query') {
      if (payload && !wholeStars(payload.data.activities))
        throw Error('当前私人空间暂不支持半星。请先升级私人空间服务，或选择整星后再保存。');
      return exchange(config, method, args, true);
    }
    if (status === 400 && (method === 'cloudConnect' || method === 'cloudRead'))
      throw Error('无法读取约会计划。请核对服务地址，并确认管理员已升级私人空间服务。');
    if (status === 400 || status === 422) throw Error('数据未通过服务器校验，请核对记录格式。');
    if (status === 413) throw Error('数据过大，无法保存。');
    if (status === 426)
      throw Error('应用与私人空间版本不兼容。请管理员更新私人空间服务并完成数据迁移，再用新版应用连接。');
    if (status === 429) throw Error('请求过于频繁，请稍后重试。');
    if (status !== 200) throw Error('云服务器响应异常，请检查服务地址和版本。');
    try {
      return cloudResponse(method, await readJson(response, maxRead), args);
    } catch {
      if (method === 'cloudOriginalPut' || method === 'cloudOriginalSave')
        throw Error('服务器返回的原图分片信息不完整或格式不符。');
      throw Error('云端数据不完整或超过 5 MiB，请检查服务。');
    }
  } finally {
    response.destroy();
  }
}

async function saveOriginal(config, { id, scope }, directory) {
  if (!directory || !path.isAbsolute(directory)) throw Error('无法访问下载目录。');
  // Keep one bounded buffer. Do not persist any bytes until the digest of
  // the whole file matches, even if the last response is interrupted.
  const { bytes, ...info } = await exchange(config, 'cloudOriginalSave', { id, scope, index: 0 });
  const file = Buffer.alloc(info.size);
  bytes.copy(file);
  for (let index = 1; index * partSize < info.size; index++) {
    const part = await exchange(config, 'cloudOriginalSave', { id, scope, index });
    if (Object.keys(info).some((key) => part[key] !== info[key]))
      throw Error('原图分片信息不一致，请重新下载。');
    part.bytes.copy(file, index * partSize);
  }
  if (createHash('sha256').update(file).digest('hex') !== info.sha256)
    throw Error('照片 SHA-256 校验失败，未保存文件。');

  // Stage in the OS downloads directory, never a renderer path. Only a
  // verified, completely written source is eligible for exclusive copying.
  const temp = path.join(directory, '.' + randomUUID() + '.part');
  let handle;
  try {
    handle = await fs.promises.open(temp, 'wx', 0o600);
    try {
      await handle.writeFile(file);
      await handle.sync();
    } finally {
      await handle.close();
    }
    const saved = await copyNew(temp, directory, info.name);
    return { ok: true, name: path.basename(saved), original: info.original };
  } catch {
    throw Error('保存照片失败，请检查下载目录权限、同名文件和剩余空间。');
  } finally {
    if (handle) await fs.promises.rm(temp, { force: true }).catch(() => {});
  }
}

function cloudClient(store, downloads) {
  // Serialize connection changes with writes so one device never combines
  // the previous server's URL with the new server's credential.
  let queue = Promise.resolve();
  // Native-only, process-local and bound to the exact device and server. A
  // replacement connection must never receive the current identity's token.
  let session;
  async function invoke(method, args) {
    if (method === 'cloudForget') {
      session = undefined;
      store.write('cloud', null);
      return true;
    }
    if (method === 'cloudConnect') {
      const config = cloudConfig(args);
      const result = await exchange(config, method);
      const { url, code } = config;
      store.write('cloud', { url, code });
      session = undefined;
      return { url, ...result };
    }
    try {
      const stored = store.read('cloud');
      if (!stored) {
        session = undefined;
        if (method === 'cloudInfo') return null;
        throw Error('UNAUTHORIZED');
      }
      const config = cloudConfig(stored);
      if (session && (session.url !== config.url || session.code !== config.code)) session = undefined;
      if (method === 'cloudInfo') return { url: config.url };
      config.session = session?.token;
      if (
        !session &&
        (['cloudPin', 'cloudLikes', 'cloudLikeWrite'].includes(method) || args.scope === 'likes')
      )
        throw Error('IDENTITY_REQUIRED');
      if (method === 'cloudOriginalSave') return await saveOriginal(config, args, downloads);
      const result = await exchange(config, method, args);
      if (method === 'cloudLogin' || method === 'cloudPin') {
        const { token, actor, locked } = result;
        if (method === 'cloudPin' && actor !== session.actor) throw Error('IDENTITY_REQUIRED');
        session = { url: config.url, code: config.code, actor, token };
        return { actor, locked };
      }
      if (method === 'cloudIdentity') {
        if (!result.actor) session = undefined;
        else if (result.actor !== session?.actor) throw Error('IDENTITY_REQUIRED');
      }
      if (
        (method === 'cloudLikes' || method === 'cloudLikeWrite') &&
        result.items.some((row) => row.private && row.author !== session.actor)
      )
        throw Error('FORBIDDEN');
      return result;
    } catch (error) {
      if (error.message === 'IDENTITY_REQUIRED' || error.message === 'UNAUTHORIZED') session = undefined;
      throw error;
    } finally {
      if (method === 'cloudLogout') session = undefined;
    }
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

// COPYFILE_EXCL also protects against a same-name file created by another
// process after we chose a candidate. Never check-then-overwrite.
async function copyNew(temp, directory, name) {
  const { name: stem, ext } = path.parse(name);
  for (let index = 0; index < 100; index++) {
    const file = path.join(directory, index ? stem + ' (' + index + ')' + ext : name);
    try {
      await fs.promises.copyFile(temp, file, fs.constants.COPYFILE_EXCL);
      return file;
    } catch (error) {
      if (error.code !== 'EEXIST') throw Error('保存失败，请检查下载目录权限和剩余空间。');
    }
  }
  throw Error('同名文件过多，请整理下载目录后重试。');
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
    return await copyNew(temp, directory, name);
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
