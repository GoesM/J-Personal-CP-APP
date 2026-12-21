'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');
const { github, latest, download, dueReminder, vault } = require('./bridge.cjs');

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
  store.write('token', 'fixture');
  store.write('token', null);
  assert.deepEqual(fs.readdirSync(dir), ['state.enc']);
  assert.equal(fs.readFileSync(path.join(dir, 'state.enc'), 'utf8'), 'test:{"draft":"电影"}');
  provider.isEncryptionAvailable = () => false;
  assert.throws(() => store.write('state', {}), /加密/);
  assert.deepEqual(store.read('state'), { draft: '电影' });
  fs.writeFileSync(path.join(dir, 'state.enc'), 'broken');
  assert.throws(() => store.read('state'), /无法读取/);
});

test('Windows 同步严格限定路径、请求方法和令牌范围，保留冲突状态码', async () => {
  const root = '/repos/pair/diary';
  const file = root + '/contents/j-couple.json';
  const calls = [];
  const fetch = async (url, options) => {
    calls.push({ url, options });
    return Response.json({ message: 'conflict' }, { status: 409 });
  };
  const body = { content: 'e30=' };
  for (const [method, endpoint] of [
    ['GET', '//untrusted.invalid/'],
    ['GET', root + '?ref=x'],
    ['GET', root + '/contents/token'],
    ['GET', root + '/../../'],
    ['PUT', root],
    ['PUT', file + '?ref=x'],
    ['DELETE', file],
  ])
    assert.throws(() => github(fetch, { path: endpoint, method, body }, 'fixture'));
  assert.equal(calls.length, 0);
  assert.throws(() => github(fetch, { path: root, method: 'GET' }, null), /令牌/);
  const result = await github(fetch, { path: file, method: 'PUT', body }, 'fixture');
  assert.deepEqual(result, { status: 409, data: { message: 'conflict' } });
  assert.equal(calls[0].url, 'https://api.github.com' + file);
  assert.equal(calls[0].options.redirect, 'error');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer fixture');
  assert.equal(calls[0].options.body, JSON.stringify(body));
  await github(fetch, { path: file + '?ref=mine%2Fnotes', method: 'GET' }, 'fixture');
  assert.equal(calls[1].options.body, undefined);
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
