'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { latest } = require('./bridge.cjs');
const { updateNetwork, assetBase, releasePage } = require('./updates.cjs');

const api = 'https://api.github.com/repos/GoesM/J-Personal-CP-APP/releases/latest';
const checksums = 'https://github.com/GoesM/J-Personal-CP-APP/releases/latest/download/SHA256SUMS.txt';
const digest = '0123456789abcdef'.repeat(4);
const name = 'J-Personal-CP-1.6.0-win-x64.zip';
const windows = digest + '  ' + name;
const android = 'a'.repeat(64) + '  J-Personal-CP-1.6.0-android.apk';
const privateDetail = 'https://user:private-password@proxy.invalid/?token=private-token';

// Inspect calls outside the mock so a catch in the updater cannot hide assertion failures.
function query(...replies) {
  const requests = [];
  const result = latest(async (url, options) => {
    const reply = replies[requests.length];
    requests.push({ url, options });
    if (reply instanceof Error) throw reply;
    return reply;
  });
  return {
    result,
    verify() {
      assert.deepEqual(
        requests.map((r) => r.url),
        [api, checksums].slice(0, replies.length),
      );
      for (const { options } of requests) {
        assert.equal(options.credentials, 'omit');
        const headers = new Headers(options.headers);
        assert.equal(headers.has('authorization'), false);
        assert.equal(headers.has('cookie'), false);
      }
    },
  };
}

test('Windows 正常检查时只访问 GitHub API，保留版本说明和安装包信息', async () => {
  const release = {
    tag_name: 'v1.6.0',
    body: '本次更新说明',
    assets: [{ name, digest: 'sha256:' + digest, size: 12345 }],
  };
  const check = query(Response.json(release));
  assert.deepEqual(await check.result, release);
  check.verify();
});

test('Windows API 受限、网关错误或网络失败时改用最新正式版的校验清单', async () => {
  const { updateInfo } = await import('../src/model.mjs');
  for (const [status, manifest] of [
    [403, windows + '\n'],
    [429, android + '\n' + windows + '\n'],
    [502, android + '\r\n' + windows + '\r\n'],
    [0, windows],
  ]) {
    const first = status ? new Response(null, { status }) : Error(privateDetail);
    const check = query(first, new Response(manifest));
    const release = await check.result;
    check.verify();
    const info = updateInfo(release, '1.5.0', 'windows');
    assert.equal(info.version, '1.6.0');
    assert.equal(info.sha256, digest);
    assert.equal(updateInfo(release, '1.6.0', 'windows'), null);
  }
});

test('Windows 更新会话刷新代理后重试，保留系统路由，不回显地址和凭据', async () => {
  const steps = [];
  let blocked = true;
  const ses = {
    webRequest: { onBeforeRequest() {} },
    async closeAllConnections() {
      steps.push('close');
    },
    async forceReloadProxyConfig() {
      steps.push('reload');
    },
    async resolveProxy() {
      return 'PROXY ' + privateDetail;
    },
    async fetch(url) {
      steps.push(url);
      if (blocked) throw Error('net::ERR_TUNNEL_CONNECTION_FAILED ' + privateDetail);
      return Response.json({ tag_name: 'v1.6.0', assets: [] });
    },
  };
  const run = updateNetwork(ses);
  await assert.rejects(run(latest), (e) => {
    assert.match(e.message, /代理连接失败/);
    assert.match(e.message, /github\.com · 系统配置了代理/);
    assert.doesNotMatch(e.message, /proxy\.invalid|private-password|private-token/);
    return true;
  });
  blocked = false;
  assert.equal((await run(latest)).tag_name, 'v1.6.0');
  assert.deepEqual(steps, ['close', 'reload', api, checksums, 'close', 'reload', api]);
});

test('Windows 重叠检查不会打断正在进行的更新，阻止重定向离开已知的 HTTPS 来源', async () => {
  let before;
  let closed = 0;
  const run = updateNetwork({
    webRequest: {
      onBeforeRequest(cb) {
        before = cb;
      },
    },
    async closeAllConnections() {
      closed++;
    },
    async forceReloadProxyConfig() {},
  });
  const { promise, resolve } = Promise.withResolvers();
  const pending = run(() => promise);
  await assert.rejects(run(latest), /正在访问/);
  resolve();
  await pending;
  assert.equal(closed, 1);
  assert.equal(releasePage, 'https://github.com/GoesM/J-Personal-CP-APP/releases/latest');
  const isBlocked = (url) => {
    let result;
    before({ url }, (v) => (result = v));
    return result.cancel;
  };
  for (const url of [
    api,
    checksums,
    assetBase + 'v1.6.0/' + name,
    assetBase + 'v1.6.0/SHA256SUMS.txt',
    'https://release-assets.githubusercontent.com/asset?sample=1',
    'https://objects.githubusercontent.com/asset',
  ]) {
    assert.equal(isBlocked(url), false);
  }
  for (const url of [
    privateDetail,
    'file:///example',
    'http://release-assets.githubusercontent.com/file',
    'https://github.com.example.invalid/',
    'https://github.com/other/repo/releases/latest',
    'https://release-assets.githubusercontent.com:8080/x',
    assetBase + 'v1.5.0/' + name,
  ]) {
    assert.equal(isBlocked(url), true);
  }
});

test('Windows 代理需要认证与下载来源异常时明确中止', async () => {
  const auth = query(new Response(null, { status: 407 }));
  await assert.rejects(auth.result, /代理需要认证.*407/);
  auth.verify();
  const rejected = query(Object.defineProperty(Response.json({}), 'url', { value: privateDetail }));
  await assert.rejects(rejected.result, /不受信任/);
  rejected.verify();
});

test('Windows API 明确无正式版本时不切换至校验清单', async () => {
  for (const response of [
    new Response(null, { status: 404 }),
    Response.json({ tag_name: 'v1.6.0', draft: true }),
    Response.json({ tag_name: 'v1.6.0', prerelease: true }),
  ]) {
    const check = query(response);
    await assert.rejects(check.result, /正式/);
    check.verify();
  }
});

test('Windows 拒绝无效摘要、歧义版本、非预期路径、外来内容和过长清单', async () => {
  for (const manifest of [
    windows.slice(1),
    'z' + windows.slice(1),
    android,
    windows + '\n' + windows,
    windows + '\n' + windows.replace('1.6.0', '1.7.0'),
    android.replace('1.6.0', '1.5.0') + '\n' + windows,
    '<html>unexpected</html>\n' + windows,
    windows + '\ninvalid',
    windows.replace(name, '../' + name),
    windows.replace('x64', 'arm64'),
    windows.padEnd(4097, '\n'),
  ]) {
    const check = query(new Response(null, { status: 502 }), new Response(manifest));
    await assert.rejects(check.result, manifest.slice(0, 100));
    check.verify();
  }
});

test('Windows 两条路径都失败时保留两个 HTTP 状态、区分限流并隐藏响应原文', async () => {
  for (const [status, headers] of [
    [403, { 'x-ratelimit-remaining': '0' }],
    [429, {}],
    [502, {}],
  ]) {
    const check = query(
      new Response(privateDetail, { status, headers }),
      new Response(privateDetail, { status: 503 }),
    );
    await assert.rejects(check.result, (error) => {
      assert.match(error.message, new RegExp(String(status)));
      assert.match(error.message, /503/);
      if (status !== 502) assert.match(error.message, /限流/);
      assert.doesNotMatch(error.message, /https?:|proxy\.invalid|private-password|private-token/);
      return true;
    });
    check.verify();
  }
});

test('Windows 更新错误不包含底层异常中的代理凭据和 URL', async () => {
  const check = query(Error('net::ERR_PROXY_CONNECTION_FAILED ' + privateDetail), Error(privateDetail));
  await assert.rejects(check.result, (error) => {
    assert.doesNotMatch(error.message, /https?:|proxy\.invalid|private-password|private-token/);
    return true;
  });
  check.verify();
});
