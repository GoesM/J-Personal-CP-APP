'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const https = require('node:https');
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
  const client = cloudClient(store);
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
  assert.equal(calls[0].url, '/jcp/v1/data?features=memories');
  status = 304;
  assert.equal(await client('cloudRead', { revision: 0 }), null);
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
  await assert.rejects(client('cloudRead'), /更新私人空间服务/);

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
  await assert.rejects(client('cloudMediaPut', { id, image, thumb }), /UNAUTHORIZED/);
  const sent = calls.length;
  await assert.rejects(client('cloudWrite', initial), /本机身份/);
  await assert.rejects(client('cloudWrite', { ...initial, actor: 'both' }), /本机身份/);
  await assert.rejects(client('cloudTrack', { actor: 'male', action: 'delete' }), /操作类型/);
  await assert.rejects(client('cloudTrack', { actor: 'both', action: 'login' }), /本机身份/);
  for (const before of [-1, 0.5, '0', 2 ** 53]) await assert.rejects(client('cloudAudit', { before }), /页码/);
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
