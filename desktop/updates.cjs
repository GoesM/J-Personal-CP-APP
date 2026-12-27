'use strict';

const source = 'GoesM/J-Personal-CP-APP';
const latestApi = 'https://api.github.com/repos/' + source + '/releases/latest';
const releasePage = 'https://github.com/' + source + '/releases/latest';
const checksums = releasePage + '/download/SHA256SUMS.txt';
const assetBase = 'https://github.com/' + source + '/releases/download/';
const tag = /^v(\d{1,9}\.\d{1,9}\.\d{1,9})$/;

class UpdateError extends Error {}

// Electron's Response.url can be empty. Check every request, including the
// redirected asset requests, in the isolated update session.
function allowed(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return false;
    if (url === latestApi || url === checksums) return true;
    if (['release-assets.githubusercontent.com', 'objects.githubusercontent.com'].includes(u.hostname))
      return true;
    if (!url.startsWith(assetBase)) return false;
    const [version, name, extra] = url.slice(assetBase.length).split('/');
    return (
      extra === undefined &&
      tag.test(version) &&
      (name === 'SHA256SUMS.txt' || name === 'J-Personal-CP-' + version.slice(1) + '-win-x64.zip')
    );
  } catch {
    return false;
  }
}

function httpError(response) {
  const status = response.status;
  const quota = response.headers.get('x-ratelimit-remaining');
  const retry = response.headers.get('retry-after');
  let reason = 'GitHub 请求未成功';
  if (status === 429 || (status === 403 && (quota === '0' || retry)))
    reason = 'GitHub 对当前网络出口限流，请稍后重试';
  else if (status === 403) reason = '访问被拒绝，请检查代理节点或网络策略';
  else if (status === 407) reason = '代理需要认证，请先在代理软件中完成登录';
  else if (status >= 500) reason = 'GitHub 或网关暂时不可用';
  return new UpdateError(reason + '（HTTP ' + status + '）');
}

// Never display a proxy endpoint, signed download URL or upstream error body.
function connectionError(error) {
  if (error instanceof UpdateError) return error;
  const code = String(error?.code || '') + ' ' + String(error?.message || '');
  if (/ERR_PROXY|ERR_TUNNEL|ERR_SOCKS/.test(code))
    return new UpdateError('代理连接失败，请检查代理是否已启动，或切换节点后重试');
  if (/ERR_CERT|ERR_SSL/.test(code))
    return new UpdateError('无法验证 HTTPS 连接，请检查系统时间和代理的证书设置');
  if (/ERR_NAME_NOT_RESOLVED|ENOTFOUND/.test(code))
    return new UpdateError('无法解析 GitHub 域名，请检查网络和 DNS 设置');
  if (['AbortError', 'TimeoutError'].includes(error?.name) || /TIMED_OUT|ETIMEDOUT/.test(code))
    return new UpdateError('连接 GitHub 超时，请检查网络或切换代理节点');
  return new UpdateError('无法连接 GitHub，请检查网络或代理设置后重试');
}

async function request(fetch, url, options) {
  const response = await fetch(url, { cache: 'no-store', credentials: 'omit', ...options });
  if (response.url && (url === latestApi ? response.url !== latestApi : !allowed(response.url))) {
    await response.body?.cancel().catch(() => {});
    throw Object.assign(new UpdateError('更新地址不受信任，已停止请求'), { blocked: true });
  }
  if (response.status !== 200) {
    await response.body?.cancel().catch(() => {});
    const error = httpError(response);
    error.status = response.status;
    throw error;
  }
  return response;
}

async function fromChecksums(fetch) {
  const response = await request(fetch, checksums, { signal: AbortSignal.timeout(20000) });
  const malformed = () => new UpdateError('正式版校验清单格式不正确');
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 4096) throw malformed();
    chunks.push(chunk);
  }
  const lines = Buffer.concat(chunks)
    .toString('utf8')
    .replace(/\r?\n$/, '')
    .split(/\r?\n/);
  const assets = [];
  let version;
  for (const line of lines) {
    const match =
      /^([a-fA-F0-9]{64})  (J-Personal-CP-(\d{1,9}\.\d{1,9}\.\d{1,9})-(?:android\.apk|win-x64\.zip))$/.exec(
        line,
      );
    if (!match) throw malformed();
    const [, digest, name, number] = match;
    if ((version && version !== number) || assets.some((a) => a.name === name)) throw malformed();
    version = number;
    assets.push({ name, digest: 'sha256:' + digest.toLowerCase() });
  }
  if (!assets.some((a) => a.name.endsWith('-win-x64.zip'))) throw malformed();
  return {
    tag_name: 'v' + version,
    assets,
    draft: false,
    prerelease: false,
    body: '已从 GitHub 正式版校验清单确认版本。更新说明暂时不可用，下载后仍会校验安装包。',
  };
}

async function latest(fetch) {
  let data;
  try {
    const response = await request(fetch, latestApi, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'J-Personal-CP-APP' },
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    data = await response.json().catch(() => null);
    if (!data?.draft && !data?.prerelease && (!tag.test(data?.tag_name) || !Array.isArray(data?.assets)))
      throw new UpdateError('GitHub 返回了无法识别的版本信息');
  } catch (error) {
    if (error.status === 404) throw Error('暂未找到正式发布版本。');
    if (error.status === 407 || error.blocked) throw error;
    // Public API quota is shared by exit IP. The official latest-release
    // checksum asset does not require the release API or any GitHub token.
    try {
      return await fromChecksums(fetch);
    } catch (other) {
      const api = connectionError(error).message;
      const backup = connectionError(other).message;
      throw new UpdateError(
        api === backup ? api + '。' : api + '。\n备用校验清单也未能获取，' + backup + '。',
      );
    }
  }
  if (data.draft || data.prerelease) throw Error('GitHub 未返回有效的正式版信息。');
  return data;
}

async function routeLabel(ses, url) {
  let timer;
  try {
    const rules = await Promise.race([
      ses.resolveProxy(url),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(''), 1800);
      }),
    ]);
    if (rules === 'DIRECT') return '系统规则为直连';
    if (rules) return '系统配置了代理';
  } catch {
    // A failed diagnostic must not replace the original error.
  } finally {
    clearTimeout(timer);
  }
  return '未能读取系统代理规则';
}

function updateNetwork(ses) {
  let busy = false;
  let destination;
  ses.webRequest.onBeforeRequest(({ url }, respond) => {
    const valid = allowed(url);
    if (valid) destination = url;
    respond({ cancel: !valid });
  });
  return async function run(job) {
    if (busy) throw Error('正在访问更新服务，请稍后重试。');
    busy = true;
    destination = null;
    try {
      // Reset only idle update connections, never a pending download or
      // requests belonging to the app window or the couple's server.
      try {
        await ses.closeAllConnections();
        await ses.forceReloadProxyConfig();
      } catch {
        throw new UpdateError('重新读取 Windows 代理配置失败，请检查系统网络设置。');
      }
      return await job((url, options) => {
        if (!allowed(url)) throw new UpdateError('更新地址不受信任，已停止请求');
        destination = url;
        return ses.fetch(url, options);
      });
    } catch (error) {
      if (!(error instanceof UpdateError) || !destination) throw error;
      const label = await routeLabel(ses, destination);
      throw Error(error.message + '\n' + new URL(destination).hostname + ' · ' + label);
    } finally {
      destination = null;
      busy = false;
    }
  };
}

module.exports = { assetBase, releasePage, latest, updateNetwork, request, connectionError };
