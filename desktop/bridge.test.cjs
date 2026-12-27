'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const https = require('node:https');
const { EventEmitter } = require('node:events');
const { Readable } = require('node:stream');
const { crc32 } = require('node:zlib');
const path = require('node:path');
const fs = require('node:fs');
const { cloudClient, latest, download, dueReminder, vault } = require('./bridge.cjs');

function temporary(t) {
  const parent = path.resolve(__dirname, '../env');
  fs.mkdirSync(parent, { recursive: true });
  const dir = fs.mkdtempSync(path.join(parent, 'test-vault-'));
  t.after(() => {
    if (path.dirname(dir) !== parent) throw Error('测试路径异常。');
    for (const file of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, file));
    fs.rmdirSync(dir);
  });
  return dir;
}

test('Windows 本地文件仅调用系统加密，写入失败保留上一份状态，损坏时不重置', (t) => {
  const dir = temporary(t);
  const provider = {
    isEncryptionAvailable: () => true,
    encryptString: (text) => Buffer.from('test:' + text),
    decryptString: (buffer) => buffer.toString().slice(5),
  };
  const store = vault(dir, provider);
  assert.equal(store.read('state'), null);
  store.write('state', { draft: '电影' });
  store.write('cloud', { url: 'https://example.invalid', code: 'fixture' });
  store.write('cloud', null);
  assert.deepEqual(fs.readdirSync(dir), ['state.enc']);
  assert.equal(fs.readFileSync(path.join(dir, 'state.enc'), 'utf8'), 'test:{"draft":"电影"}');
  provider.isEncryptionAvailable = () => false;
  assert.throws(() => store.write('state', {}), /加密/);
  assert.deepEqual(store.read('state'), { draft: '电影' });
  fs.writeFileSync(path.join(dir, 'state.enc'), 'broken');
  assert.throws(() => store.read('state'), /无法读取/);
});

test('Windows 云连接拒绝非 HTTPS、认证信息、路径穿越、查询参数和无效授权码', async () => {
  const client = cloudClient({ read: () => null, write: () => assert.fail('不得保存') });
  for (const url of [
    'http://example.invalid',
    'https://pw@example.invalid',
    'https://example.invalid/../',
    'https://example.invalid/a/./b',
    'https://example.invalid?token',
    'https://example.invalid/#',
    'https://example.invalid:70000',
    'https://example.invalid/\\b',
  ]) {
    await assert.rejects(client('cloudConnect', { url, code: 'A'.repeat(43) }), /HTTPS/);
  }
  await assert.rejects(client('cloudConnect', { url: 'https://example.invalid', code: 'fixture' }), /授权码/);
  await assert.rejects(client('cloudRead'), /UNAUTHORIZED/);
  assert.equal(await client('cloudInfo'), null);
});

test('Windows 只向通过 TLS 校验的服务器发送凭据，覆盖首次连接、304、写入、冲突与解绑', async (t) => {
  const dir = temporary(t);
  const jdk = [process.env.JAVA_HOME, 'E:/AndroidStudio/jbr', 'E:/Android Studio/jbr'].find(
    (home) => home && fs.existsSync(path.join(home, 'bin', 'keytool.exe')),
  );
  const tool = jdk ? path.join(jdk, 'bin', 'keytool.exe') : 'keytool';
  const keys = [
    '-keystore',
    'fixture.p12',
    '-storetype',
    'PKCS12',
    '-storepass',
    'fixture',
    '-alias',
    'server',
  ];
  const run = (...args) =>
    execFileSync(tool, [...args, ...keys], {
      cwd: dir,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
  try {
    run(
      '-genkeypair',
      '-dname',
      'CN=invalid.test',
      '-ext',
      'SAN=IP:127.0.0.1',
      '-keyalg',
      'EC',
      '-groupname',
      'secp256r1',
      '-validity',
      '1',
    );
  } catch (e) {
    if (e.code === 'ENOENT') return t.skip('需要 JDK keytool 创建临时证书');
    throw e;
  }
  const pin = createHash('sha256').update(run('-exportcert')).digest('hex');
  const token = 'A'.repeat(43),
    code = 'jcp1.' + pin + '.' + token;
  const saved = new Map(),
    calls = [];
  const store = { read: (name) => saved.get(name), write: (name, v) => saved.set(name, v) };
  const client = cloudClient(store, dir);
  const initial = { revision: 0, data: { version: 1 } };
  let status = 200,
    reply = initial;
  const server = https.createServer(
    { pfx: fs.readFileSync(path.join(dir, 'fixture.p12')), passphrase: 'fixture' },
    async (req, res) => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = Buffer.concat(chunks);
      calls.push({ headers: req.headers, url: req.url, body, method: req.method });
      res.writeHead(status, status === 302 ? { Location: '/wrong' } : { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(status === 200 ? reply : { message: 'PRIVATE_ERROR' }));
    },
  );
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const url = 'https://127.0.0.1:' + server.address().port + '/jcp';
  await assert.rejects(client('cloudConnect', { url, code: 'jcp1.' + '0'.repeat(64) + '.' + token }), /证书/);
  await assert.rejects(client('cloudConnect', { url, code: token }), /证书/);
  await assert.rejects(client('cloudConnect', { url: url.replace('127.0.0.1', 'localhost'), code }), /证书/);
  assert.equal(calls.length, 0);
  assert.equal(saved.size, 0);
  assert.deepEqual(await client('cloudConnect', { url: url + '/', code }), { url, ...initial });
  assert.deepEqual(await cloudClient(store)('cloudInfo'), { url });
  await assert.rejects(
    client('cloudWrite', { revision: 0, actor: 'male', data: { note: '冰'.repeat(1400000) } }),
    /4 MiB/,
  );
  assert.equal(calls[0].headers.authorization, 'Bearer ' + token);
  assert.equal(calls[0].url, '/jcp/v1/data?features=stars');
  status = 304;
  assert.equal(await client('cloudRead', { revision: 0 }), null);
  assert.equal(calls[1].url, calls[0].url);
  assert.equal(calls[1].headers['if-none-match'], '"0"');
  const body = { revision: 0, data: { name: '小猫 🐈' }, actor: 'female' };
  status = 409;
  await assert.rejects(client('cloudWrite', body), /CONFLICT/);
  assert.equal(calls[2].method, 'PUT');
  assert.equal(calls[2].url, calls[0].url);
  assert.deepEqual(JSON.parse(calls[2].body), body);
  assert.equal(calls[2].headers['content-length'], String(calls[2].body.length));
  assert.equal(calls[2].headers['content-type'], 'application/json');
  status = 401;
  await assert.rejects(client('cloudConnect', { url: url + '/other', code }), /UNAUTHORIZED/);
  assert.deepEqual(await client('cloudInfo'), { url });
  status = 302;
  await assert.rejects(client('cloudRead'), /响应异常/);
  assert.equal(calls.length, 5);
  status = 426;
  await assert.rejects(client('cloudConnect', { url: url + '/pending', code }), /完成数据迁移/);
  assert.deepEqual(await client('cloudInfo'), { url });
  await assert.rejects(client('cloudRead'), /完成数据迁移/);
  await assert.rejects(client('cloudWrite', body), /完成数据迁移/);
  status = 400;
  await assert.rejects(client('cloudRead'), /升级私人空间服务/);
  await assert.rejects(client('cloudWrite', body), /记录格式/);
  assert.equal(calls.length, 10);
  assert.ok(calls.slice(5).every((call) => call.url.endsWith('/v1/data?features=stars')));

  const id = '1ef58938-de4c-4473-9cd5-690bbb37a267';
  const image = '/9j/AAH/2Q==',
    thumb = '/9j/AgP/2Q==';
  const check = (method, query, expected) => {
    const { headers, url, body, method: sent } = calls.at(-1);
    assert.equal(method, sent);
    assert.equal(url, '/jcp/v1/data?' + query);
    assert.equal(headers.authorization, 'Bearer ' + token);
    assert.equal(headers['if-none-match'], undefined);
    if (expected) {
      assert.deepEqual(JSON.parse(body), expected);
      assert.equal(headers['content-length'], String(body.length));
      assert.equal(headers['content-type'], 'application/json');
    } else assert.equal(body.length, 0);
  };
  status = 200;
  reply = { ok: true, secret: 'must be omitted' };
  assert.deepEqual(await client('cloudMediaPut', { id, image, thumb, actor: 'male' }), { ok: true });
  check('PUT', 'media=' + id, { image, thumb });
  for (const action of ['identity', 'preferences', 'login', 'logout']) {
    assert.deepEqual(await client('cloudTrack', { actor: 'female', action, extra: true }), { ok: true });
    check('PUT', 'audit=0', { actor: 'female', action });
  }
  for (const small of [true, false]) {
    reply = { image: small ? thumb : image };
    assert.deepEqual(await client('cloudMediaGet', { id, thumb: small, revision: 99 }), reply);
    check('GET', (small ? 'thumb=' : 'media=') + id);
  }
  const bytes = Buffer.from(image, 'base64');
  const info = { name: 'JCP-' + id + '.jpg', size: bytes.length, mime: 'image/jpeg' };
  const part = { chunk: image, ...info, sha256: createHash('sha256').update(bytes).digest('hex') };
  reply = { ok: true, complete: true, extra: 'omitted' };
  assert.deepEqual(await client('cloudOriginalPut', { ...part, id, index: 0, actor: 'male' }), {
    ok: true,
    complete: true,
  });
  check('PUT', 'original=' + id + '&index=0', part);
  reply = { image, ...info, original: false, extra: 'omitted' };
  assert.deepEqual(await client('cloudMediaGet', { id, thumb: false }), { image, ...info, original: false });
  reply = { ...part, original: false };
  assert.deepEqual(await client('cloudOriginalSave', { id }), { ok: true, name: info.name, original: false });
  check('GET', 'original=' + id + '&index=0');
  assert.deepEqual(fs.readFileSync(path.join(dir, info.name)), bytes);
  for (const before of [0, 42]) {
    reply = { items: [{ actor: 'male' }], more: before === 0 };
    assert.deepEqual(await client('cloudAudit', { before }), reply);
    check('GET', 'audit=' + before);
  }
  reply = { ok: 'true', image: 'data:image/jpeg;base64,' + image, items: [], more: 1 };
  await assert.rejects(client('cloudTrack', { actor: 'male', action: 'login' }), /数据不完整/);
  await assert.rejects(client('cloudMediaGet', { id, thumb: true }), /数据不完整/);
  await assert.rejects(client('cloudAudit', { before: 0 }), /数据不完整/);
  status = 404;
  await assert.rejects(client('cloudMediaGet', { id, thumb: false }), /未找到/);
  status = 403;
  await assert.rejects(client('cloudMediaPut', { id, image, thumb }), /FORBIDDEN/);
  const sent = calls.length;
  await assert.rejects(client('cloudWrite', initial), /本机身份/);
  await assert.rejects(client('cloudWrite', { ...initial, actor: 'both' }), /本机身份/);
  await assert.rejects(client('cloudTrack', { actor: 'male', action: 'delete' }), /操作类型/);
  await assert.rejects(client('cloudTrack', { actor: 'both', action: 'login' }), /本机身份/);
  for (const before of [-1, 0.5, '0', 2 ** 53])
    await assert.rejects(client('cloudAudit', { before }), /页码/);
  for (const bad of [id.toUpperCase(), id + '&audit=0', '../media', null])
    await assert.rejects(client('cloudMediaGet', { id: bad, thumb: false }), /编号/);
  await assert.rejects(client('cloudMediaGet', { id, thumb: 'false' }), /参数/);
  for (const bad of ['data:image/jpeg;base64,' + image, 'AA==', image + ' ', null])
    await assert.rejects(client('cloudMediaPut', { id, image: bad, thumb }), /JPEG/);
  await assert.rejects(
    client('cloudMediaPut', { id, image: '/9j/' + 'A'.repeat(4 * 1024 * 1024), thumb }),
    /4 MiB/,
  );
  assert.equal(calls.length, sent);
  await client('cloudForget');
  assert.equal(await client('cloudInfo'), null);
  await assert.rejects(client('cloudRead'), /UNAUTHORIZED/);
  await assert.rejects(client('cloudMediaGet', { id, thumb: true }), /UNAUTHORIZED/);
  await assert.rejects(client('cloudOriginalSave', { id }), /UNAUTHORIZED/);
  await assert.rejects(client('cloudOriginalPut', { ...part, id, index: 0 }), /UNAUTHORIZED/);
});

const testPhotoId = '008f9e1d-8b23-40ec-b8ab-8c11636f9f52';
const chunkSize = 2 * 1024 * 1024;
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);
function largePng() {
  // An ancillary text block makes a one-pixel fixture span two transfers.
  const text = Buffer.alloc(chunkSize + 12, 65);
  text.writeUInt32BE(chunkSize);
  text.write('tEXtComment\0', 4);
  text.writeUInt32BE(crc32(text.subarray(4, -4)), text.length - 4);
  return Buffer.concat([png.subarray(0, 33), text, png.subarray(33)]);
}
function partOf(bytes, index = 0) {
  return {
    chunk: bytes.subarray(index * chunkSize, (index + 1) * chunkSize).toString('base64'),
    sha256: createHash('sha256').update(bytes).digest('hex'),
    size: bytes.length,
    mime: 'image/png',
    name: '海边 🐈.PNG',
    original: true,
  };
}
function mockTransfers(t) {
  const directory = temporary(t);
  const calls = [],
    headers = [],
    replies = [];
  let saved = { url: 'https://example.invalid/jcp', code: 'A'.repeat(43) };
  const store = {
    read: () => saved,
    write: (_, value) => {
      saved = value;
    },
  };
  const client = cloudClient(store, directory);
  t.mock.method(https, 'request', (endpoint, options, receive) => {
    const req = new EventEmitter();
    req.end = (body) => {
      headers.push(options.headers);
      calls.push({ url: endpoint.search, method: options.method, body: body && JSON.parse(body) });
      const reply = replies.shift();
      const result = Readable.from([Buffer.from(JSON.stringify(reply ?? {}))]);
      result.statusCode = typeof reply === 'number' ? reply : reply?.status || (reply?.error ? 400 : 200);
      receive(result);
    };
    return req;
  });
  const put = (index, args) => client('cloudOriginalPut', { id: testPhotoId, index, ...args });
  const save = (args = {}) => client('cloudOriginalSave', { id: testPhotoId, ...args });
  return { directory, calls, headers, replies, client, store, put, save };
}

const identity = { actor: 'male', locked: { male: true, female: false } };
const device = 'Bearer ' + 'A'.repeat(43);
const login = { actor: 'male', pin: '001234' };

test('Windows 会话仅驻留原生进程内存，验证或改密成功后轮换，会话与设备绑定', async (t) => {
  const { client, calls, headers, replies, store } = mockTransfers(t);
  const token = 'x'.repeat(43),
    newer = 'y'.repeat(43);
  const session = { ...identity, token };
  const empty = { ...identity, actor: '' };
  const initial = { revision: 0, data: {} };
  const saved = store.read();
  for (const pin of [1, 123456, '12345', '1234567', '123 56', '１２３４５６', ' 123456', '123456\n', null]) {
    await assert.rejects(client('cloudLogin', { ...login, pin }), /6 位数字/);
  }
  await assert.rejects(client('cloudLogin', { ...login, actor: 'all' }), /本机身份/);
  await assert.rejects(client('cloudLikes'), /IDENTITY_REQUIRED/);
  assert.equal(calls.length, 0);
  replies.push({ ...empty, token }, session, session, initial, { ok: true });
  assert.deepEqual(await client('cloudIdentity'), empty);
  assert.deepEqual(await client('cloudLogin', { ...login, token: 'forged' }), identity);
  assert.deepEqual(await client('cloudIdentity'), identity);
  assert.deepEqual(await client('cloudRead'), initial);
  await client('cloudTrack', { actor: 'male', action: 'identity' });
  assert.deepEqual(calls[0], { method: 'GET', url: '?identity=1', body: null });
  assert.deepEqual(calls[1], { method: 'PUT', url: '?identity=login', body: login });
  assert.deepEqual(
    headers.map((h) => h.Authorization),
    [device, device, ...Array(3).fill(device + '.' + token)],
  );
  assert.equal(store.read(), saved);
  assert(!JSON.stringify(saved).includes(token));
  await assert.rejects(cloudClient(store)('cloudLikes'), /IDENTITY_REQUIRED/);
  const change = { current: login.pin, next: '000891' };
  replies.push(
    { status: 403, error: 'pin_invalid' },
    session,
    { ...session, token: newer },
    { ...session, token: newer },
  );
  await assert.rejects(client('cloudLogin', { actor: 'female', pin: '998877' }), /PIN_INVALID/);
  assert.deepEqual(await client('cloudIdentity'), identity);
  assert.deepEqual(await client('cloudPin', { ...change, actor: 'female' }), identity);
  assert.deepEqual(calls.at(-1), { method: 'PUT', url: '?identity=pin', body: change });
  assert.equal(headers.at(-1).Authorization, device + '.' + token);
  assert.deepEqual(await client('cloudIdentity'), identity);
  assert.equal(headers.at(-1).Authorization, device + '.' + newer);
  assert.equal(store.read(), saved);
  replies.push(initial, empty);
  await client('cloudConnect', { url: 'https://another.invalid', code: 'B'.repeat(43) });
  assert.equal(headers.at(-1).Authorization, 'Bearer ' + 'B'.repeat(43));
  await client('cloudIdentity');
  assert.equal(headers.at(-1).Authorization, 'Bearer ' + 'B'.repeat(43));
  await assert.rejects(client('cloudLikes'), /IDENTITY_REQUIRED/);
});

test('Windows 在失效会话、退出时凭据损坏或同一设备切换身份后不复用旧会话', async (t) => {
  const { client, headers, replies, store, directory } = mockTransfers(t);
  const first = { ...identity, token: 's'.repeat(43) };
  const second = { ...identity, actor: 'female', token: 't'.repeat(43) };
  const empty = { ...identity, actor: '' };
  const stored = structuredClone(store.read());
  const storeSpy = t.mock.method(store, 'write');
  replies.push(first, second, second, empty, first, empty);
  await client('cloudLogin', login);
  await client('cloudLogin', { actor: 'female', pin: '' });
  assert.equal(headers.at(-1).Authorization, device + '.' + first.token);
  assert.equal((await client('cloudIdentity')).actor, 'female');
  assert.equal(headers.at(-1).Authorization, device + '.' + second.token);
  await client('cloudIdentity');
  await assert.rejects(client('cloudLikes'), /IDENTITY_REQUIRED/);
  await client('cloudLogin', login);
  assert.equal(headers.at(-1).Authorization, device);
  const read = store.read;
  store.read = () => {
    throw Error('凭据损坏');
  };
  await assert.rejects(client('cloudLogout'), /凭据损坏/);
  store.read = read;
  await client('cloudIdentity');
  assert.equal(headers.at(-1).Authorization, device);
  assert.equal(storeSpy.mock.callCount(), 0);
  assert.deepEqual(store.read(), stored);
  assert.deepEqual(fs.readdirSync(directory), []);
});

test('Windows 只转发约定的身份错误码，设备拒绝和登录过期分开，退出失败也清掉会话', async (t) => {
  const { client, calls, headers, replies } = mockTransfers(t);
  const session = { ...identity, token: 'z'.repeat(43) };
  replies.push({ error: 'invalid_query' }, session);
  await assert.rejects(client('cloudIdentity'), /^Error: IDENTITY_UNSUPPORTED$/);
  assert.equal(calls.length, 1);
  await client('cloudLogin', login);
  for (const [status, error, expected] of [
    [403, 'pin_required', 'PIN_REQUIRED'],
    [403, 'pin_invalid', 'PIN_INVALID'],
    [403, 'private_requires_pin', 'PRIVATE_REQUIRES_PIN'],
    [403, 'private_exists', 'PRIVATE_EXISTS'],
    [403, 'other-untrusted-details', 'FORBIDDEN'],
    [429, 'pin_limited', 'PIN_LIMITED'],
    [409, 'category_in_use', 'CATEGORY_IN_USE'],
    [409, 'revision_conflict', 'CONFLICT'],
    [403, 'identity_required', 'IDENTITY_REQUIRED'],
  ]) {
    replies.push({ status, error });
    await assert.rejects(client('cloudLikes'), { message: expected });
    assert.equal(headers.at(-1).Authorization, device + '.' + session.token);
  }
  await assert.rejects(client('cloudLikes'), /IDENTITY_REQUIRED/);
  replies.push(session, 503, session, { ok: true }, session, { ...identity, actor: '' });
  for (const success of [false, true]) {
    await client('cloudLogin', login);
    if (success) assert.deepEqual(await client('cloudLogout'), { ok: true });
    else await assert.rejects(client('cloudLogout'), /响应异常/);
    assert.deepEqual(calls.at(-1), { method: 'PUT', url: '?identity=logout', body: {} });
    await assert.rejects(client('cloudLikes'), /IDENTITY_REQUIRED/);
  }
  await client('cloudLogin', login);
  await client('cloudIdentity');
  await assert.rejects(client('cloudLikes'), /IDENTITY_REQUIRED/);
  replies.push({ ...session, token: 'invalid' }, session, 401);
  await assert.rejects(client('cloudLogin', login), /数据不完整/);
  await client('cloudLogin', login);
  await assert.rejects(client('cloudLikes'), /UNAUTHORIZED/);
  await assert.rejects(client('cloudLikes'), /IDENTITY_REQUIRED/);
});

test('Windows 喜好读写按字段传递，作者和时间由服务端决定，不发送会话以外的认证数据', async (t) => {
  const { client, calls, headers, replies } = mockTransfers(t);
  const token = 'x'.repeat(43);
  const categories = [{ id: 'food', title: '口味', icon: 'Coffee' }];
  const item = {
    id: testPhotoId,
    subject: 'female',
    categoryId: 'food',
    attitude: 'like',
    title: '抹茶',
    notes: '少冰',
    private: true,
    pinned: true,
    photoId: '',
  };
  const date = '2026-12-20T08:00:00Z';
  const row = { ...item, author: 'male', editor: 'male', createdAt: date, updatedAt: date };
  const read = { revision: 1, categories, items: [row] };
  const extra = { ...read, token, items: [{ ...row, token }], categories: [{ ...categories[0], token }] };
  const removed = { revision: 2, categories, items: [] };
  replies.push({ ...identity, token }, extra, extra, removed, removed);
  await client('cloudLogin', login);
  assert.deepEqual(await client('cloudLikes'), read);
  assert.deepEqual(
    await client('cloudLikeWrite', {
      action: 'save',
      revision: 0,
      item: { ...row, author: 'female', token },
    }),
    read,
  );
  assert.deepEqual(
    await client('cloudLikeWrite', { action: 'delete', revision: 1, id: testPhotoId }),
    removed,
  );
  assert.deepEqual(
    await client('cloudLikeWrite', { action: 'categories', revision: 2, categories: extra.categories }),
    removed,
  );
  assert.deepEqual(
    calls.slice(1).map((c) => c.body),
    [
      null,
      { action: 'save', revision: 0, item },
      { action: 'delete', revision: 1, id: testPhotoId },
      { action: 'categories', revision: 2, categories },
    ],
  );
  assert(calls.slice(1).every((c) => c.url === '?likes=1'));
  assert(headers.slice(1).every((h) => h.Authorization === device + '.' + token));
  replies.push({ ...read, items: [{ ...row, author: 'female' }] });
  await assert.rejects(client('cloudLikes'), /FORBIDDEN/);
  await assert.rejects(
    client('cloudLikeWrite', { action: 'save', revision: 1, item: { ...item, private: 0 } }),
    /格式/,
  );
  await assert.rejects(client('cloudLikeWrite', { action: 'delete', revision: 1, id: '../' }), /参数/);
  const count = calls.length;
  await client('cloudForget');
  await assert.rejects(client('cloudLikes'), /UNAUTHORIZED/);
  assert.equal(calls.length, count);
});

test('Windows 喜好原图和两种预览全程限定身份及范围，每个分片都携带会话', async (t) => {
  const { client, calls, headers, replies, put, save, directory } = mockTransfers(t);
  const token = 'z'.repeat(43);
  const image = '/9j/AAH/2Q==';
  const bytes = largePng(),
    first = partOf(bytes),
    last = partOf(bytes, 1);
  const scope = 'likes',
    id = testPhotoId;
  for (const method of ['cloudMediaGet', 'cloudOriginalPut', 'cloudOriginalSave']) {
    await assert.rejects(client(method, { id, scope }), /IDENTITY_REQUIRED/);
    await assert.rejects(client(method, { id, scope: 'unknown' }), /范围/);
  }
  replies.push(
    { ...identity, token },
    { ok: true, complete: false },
    { ok: true, complete: true },
    { image },
    { image },
    first,
    last,
  );
  await client('cloudLogin', login);
  await put(0, { ...first, scope });
  await put(1, { ...last, scope });
  for (const thumb of [true, false])
    assert.deepEqual(await client('cloudMediaGet', { id, scope, thumb }), { image });
  const saved = await save({ scope });
  assert.deepEqual(fs.readFileSync(path.join(directory, saved.name)), bytes);
  const chunks = [0, 1].map((i) => '?likeOriginal=' + id + '&index=' + i);
  assert.deepEqual(
    calls.slice(1).map((c) => c.url),
    [...chunks, '?likeThumb=' + id, '?likeMedia=' + id, ...chunks],
  );
  assert(headers.slice(1).every((h) => h.Authorization === device + '.' + token));
  replies.push(first, { status: 403, error: 'identity_required' });
  await assert.rejects(save({ scope }), /IDENTITY_REQUIRED/);
  assert.deepEqual(fs.readdirSync(directory), [saved.name]);
  await assert.rejects(save({ scope }), /IDENTITY_REQUIRED/);
});

test('Windows 仅在旧服务拒绝新版接口时回退，半星不降级，服务升级后直接保留原评分', async (t) => {
  const { calls, replies, client } = mockTransfers(t);
  const oldServer = { error: 'invalid_query' };
  const integer = { revision: 1, actor: 'female', data: { activities: [{ id: 'a', score: 4 }] } };
  const half = { ...integer, data: { activities: [...integer.data.activities, { id: 'b', score: 4.5 }] } };
  replies.push(oldServer, 304);
  assert.equal(await client('cloudRead', { revision: 1 }), null);
  assert.deepEqual(
    calls.map((call) => call.url),
    ['?features=stars', '?features=plans'],
  );
  const saved = { revision: 2, data: integer.data };
  replies.push(oldServer, saved);
  assert.deepEqual(await client('cloudWrite', integer), saved);
  assert.deepEqual(calls.slice(2), [
    { method: 'PUT', url: '?features=stars', body: integer },
    { method: 'PUT', url: '?features=plans', body: integer },
  ]);
  replies.push(oldServer, { error: 'invalid_document' }, 409, { revision: 3, data: half.data });
  await assert.rejects(client('cloudWrite', half), /半星.*升级私人空间服务/);
  await assert.rejects(client('cloudWrite', integer), /记录格式/);
  await assert.rejects(client('cloudWrite', integer), /CONFLICT/);
  assert.deepEqual(await client('cloudWrite', half), { revision: 3, data: half.data });
  assert.equal(calls.length, 8);
  assert.ok(calls.slice(4).every((call) => call.url === '?features=stars'));
  assert.equal(calls.at(-1).body.data.activities[1].score, 4.5);
  replies.push(oldServer, oldServer);
  await assert.rejects(client('cloudRead'), /升级私人空间服务/);
  assert.equal(calls.length, 10);
});

test('Windows 按 2 MiB 上传和下载原始字节，保留扩展名，不覆盖同名文件，切换空间需等待', async (t) => {
  const { directory, calls, replies, client, put, save } = mockTransfers(t);
  const bytes = largePng();
  const first = partOf(bytes),
    last = partOf(bytes, 1);
  replies.push({ ok: true, complete: false }, { ok: true, complete: true }, first, last);
  assert.deepEqual(await put(0, first), { ok: true, complete: false });
  assert.deepEqual(await put(1, last), { ok: true, complete: true });
  const existing = path.join(directory, first.name);
  fs.writeFileSync(existing, 'keep this file');
  const [result] = await Promise.all([
    save({ directory: '../', name: 'wrong.jpg', index: 9 }),
    client('cloudForget'),
  ]);
  assert.deepEqual(result, { ok: true, name: '海边 🐈 (1).PNG', original: true });
  assert.deepEqual(fs.readFileSync(path.join(directory, result.name)), bytes);
  assert.equal(fs.readFileSync(existing, 'utf8'), 'keep this file');
  assert.equal(fs.readdirSync(directory).length, 2);
  assert.equal(await client('cloudInfo'), null);
  assert.deepEqual(
    calls.map((c) => c.method),
    ['PUT', 'PUT', 'GET', 'GET'],
  );
  for (const [i, call] of calls.entries()) {
    assert.equal(call.url, '?original=' + testPhotoId + '&index=' + (i % 2));
    if (i < 2) {
      const { original, ...payload } = i === 0 ? first : last;
      assert.deepEqual(call.body, payload);
    } else assert.equal(call.body, null);
  }
});

test('Windows 预览只转发允许的原图信息，下载过滤路径、设备名、双向控制符和伪造后缀', async (t) => {
  const { directory, replies, client, save } = mockTransfers(t);
  const part = partOf(png);
  const image = '/9j/AAH/2Q==';
  replies.push({ ...part, image, unexpected: 'omitted' }, { image });
  const { name, mime, size } = part;
  assert.deepEqual(await client('cloudMediaGet', { id: testPhotoId, thumb: false }), {
    image,
    original: true,
    name,
    mime,
    size,
  });
  assert.deepEqual(await client('cloudMediaGet', { id: testPhotoId, thumb: false }), { image });
  for (const [name, expected] of [
    ['..\\..\\CON.exe', '_CON.png'],
    ['/tmp/aux.something.bat', '_aux.something.png'],
    ['.\\folder\\海边\u202eexe:恶意.exe', '海边_exe_恶意.png'],
    ['a'.repeat(180), 'a'.repeat(176) + '.png'],
  ]) {
    replies.push({ ...part, name });
    const saved = await save();
    assert.equal(saved.name, expected);
    assert.equal(path.dirname(path.resolve(directory, saved.name)), directory);
    assert.deepEqual(fs.readFileSync(path.join(directory, saved.name)), png);
  }
  const webp = Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA', 'base64');
  replies.push({ ...partOf(webp), mime: 'image/webp', name: '测试.png' });
  assert.equal((await save()).name, '测试.webp');
  assert.deepEqual(fs.readFileSync(path.join(directory, '测试.webp')), webp);
});

test('Windows 拒绝不合法的原图上传，最高允许 50 MiB，服务端必须确认正确的末片状态', async (t) => {
  const { calls, replies, put, save } = mockTransfers(t);
  const part = partOf(png);
  for (const changes of [
    { id: testPhotoId + '&index=1' },
    { id: testPhotoId.toUpperCase() },
    { index: -1 },
    { index: 1 },
    { index: '0' },
    { index: 0.5 },
    { index: 25 },
    { size: 0 },
    { size: part.size - 1 },
    { size: part.size + 0.5 },
    { size: 50 * 1024 * 1024 + 1 },
    { mime: 'image/jpeg' },
    { mime: 'image/svg+xml' },
    { name: 'a'.repeat(181) },
    { name: null },
    { name: ' ' },
    { name: 'broken\ud800.png' },
    { sha256: part.sha256.toUpperCase() },
    { sha256: 'abc' },
    { chunk: 'data:image/png;base64,' + part.chunk },
    { chunk: '!' + part.chunk.slice(1) },
    { chunk: Buffer.alloc(part.size).toString('base64') },
  ])
    await assert.rejects(put(0, { ...part, ...changes }));
  await assert.rejects(save({ id: '../file' }), /编号/);
  assert.equal(calls.length, 0);
  replies.push({ ok: true, complete: true }, { ok: true, complete: false }, { ok: true, complete: true });
  const boundary = { ...part, size: 50 * 1024 * 1024, chunk: Buffer.alloc(chunkSize).toString('base64') };
  assert.deepEqual(await put(24, boundary), { ok: true, complete: true });
  await assert.rejects(put(0, part), /分片/);
  await assert.rejects(put(0, partOf(largePng())), /分片/);
});

test('Windows 在校验前不落盘，拒绝损坏分片、元数据改变、中断和错误摘要', async (t) => {
  const { directory, replies, save } = mockTransfers(t);
  const sample = partOf(png);
  for (const changes of [
    { size: 50 * 1024 * 1024 + 1 },
    { mime: 'image/jpeg' },
    { original: false },
    { original: 1 },
    { sha256: 'invalid' },
    { chunk: sample.chunk.slice(4) },
    { name: ' ' },
  ]) {
    replies.push({ ...sample, ...changes });
    await assert.rejects(save(), /分片/);
  }
  replies.push({ ...sample, sha256: '0'.repeat(64) });
  await assert.rejects(save(), /SHA-256/);
  const bytes = largePng();
  const first = partOf(bytes),
    last = partOf(bytes, 1);
  replies.push(first, { ...last, name: '另一个文件.png' }, first, 401, first, 404);
  await assert.rejects(save(), /不一致/);
  await assert.rejects(save(), /UNAUTHORIZED/);
  await assert.rejects(save(), /未找到/);
  assert.deepEqual(fs.readdirSync(directory), []);
});

test('Windows 下载目录写入失败时不影响已有文件，不遗留照片临时文件', async (t) => {
  const { directory, replies, save } = mockTransfers(t);
  const part = partOf(png);
  const existing = path.join(directory, part.name);
  fs.writeFileSync(existing, 'existing');
  replies.push(part);
  t.mock.method(fs.promises, 'copyFile', async () => {
    throw Object.assign(Error('IO'), { code: 'ENOSPC' });
  });
  await assert.rejects(save(), /保存照片失败/);
  assert.deepEqual(fs.readdirSync(directory), [part.name]);
  assert.equal(fs.readFileSync(existing, 'utf8'), 'existing');
});

test('Windows 更新查询不携带数据令牌，只返回正式版', async () => {
  const sample = { tag_name: 'v1.0.1', assets: [] };
  assert.deepEqual(
    await latest(async (url, options) => {
      assert.equal(url, 'https://api.github.com/repos/GoesM/J-Personal-CP-APP/releases/latest');
      assert.equal(options.headers.Authorization, undefined);
      return Response.json(sample);
    }),
    sample,
  );
  await assert.rejects(
    latest(async () => Response.json({ prerelease: true })),
    /正式版/,
  );
});

test('Windows 下载严格校验地址与哈希，不覆盖已有文件，失败不留半包', async (t) => {
  const dir = temporary(t);
  const bytes = Buffer.from('mock-archive');
  const name = 'J-Personal-CP-1.0.2-win-x64.zip';
  const { updateInfo } = await import('../src/model.mjs');
  const digest = 'sha256:' + createHash('sha256').update(bytes).digest('hex');
  const release = { tag_name: 'v1.0.2', assets: [{ name, digest, size: bytes.length }] };
  const meta = updateInfo(release, '1.0.0', 'windows');
  assert.equal(updateInfo(release, '1.0.2', 'windows'), null);
  const fetch = async (url, options) => {
    assert.equal(url, 'https://github.com/GoesM/J-Personal-CP-APP/releases/download/v1.0.2/' + name);
    assert.equal(options.credentials, 'omit');
    return new Response(bytes);
  };
  await assert.rejects(download(fetch, dir, { ...meta, version: '../fake' }), /版本号/);
  await assert.rejects(download(fetch, dir, { ...meta, sha256: '0'.repeat(64) }), /校验失败/);
  assert.deepEqual(fs.readdirSync(dir), []);
  fs.writeFileSync(path.join(dir, name), 'unchanged');
  const destination = await download(fetch, dir, meta);
  assert.equal(fs.readFileSync(path.join(dir, name), 'utf8'), 'unchanged');
  assert.deepEqual(fs.readFileSync(destination), bytes);
  assert.equal(fs.readdirSync(dir).length, 2);
});

test('Windows 下载持续收到数据时重置空闲计时，连接停滞时中止并清理临时文件', async (t) => {
  const dir = temporary(t);
  const bytes = Buffer.from('ZIP');
  const meta = { version: '1.6.1', sha256: createHash('sha256').update(bytes).digest('hex') };
  let expire;
  const refreshed = Promise.withResolvers();
  const setRealTimeout = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (fn, ms, ...args) => {
    if (ms !== 90000) return setRealTimeout(fn, ms, ...args);
    expire = fn;
    const timer = setRealTimeout(fn, ms, ...args);
    const refresh = timer.refresh.bind(timer);
    timer.refresh = () => {
      refreshed.resolve();
      return refresh();
    };
    return timer;
  });
  const mock = async (url, { signal }) =>
    new Response(
      new ReadableStream({
        start(stream) {
          stream.enqueue(bytes);
          signal.addEventListener('abort', () => stream.error(signal.reason), { once: true });
        },
      }),
    );
  const task = download(mock, dir, meta);
  await refreshed.promise;
  expire();
  await assert.rejects(task, /超时/);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('Windows 每日只提醒一次，休眠错过提醒后可补发，同日合并通知', () => {
  const settings = {
    enabled: true,
    time: '09:00',
    days: [
      { date: '2026-12-24', title: '节日', body: '一起散步' },
      { date: '2026-12-24', title: '提醒', body: '带围巾' },
    ],
  };
  const now = new Date(2026, 11, 24, 9, 30);
  assert.equal(dueReminder(settings, null, new Date(2026, 11, 24, 8, 59)), null);
  assert.equal(dueReminder(settings, null, new Date(2026, 11, 23, 10, 0)), null);
  assert.deepEqual(dueReminder(settings, null, now), {
    date: '2026-12-24',
    title: '节日',
    content: '一起散步\n带围巾',
  });
  assert.equal(dueReminder(settings, '2026-12-24', now), null);
  assert.equal(dueReminder({ ...settings, enabled: false }, null, now), null);
});
