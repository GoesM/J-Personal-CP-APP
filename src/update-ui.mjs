import { btn, ib, esc, icon } from './view.mjs';
import { updateInfo } from './model.mjs';
import { fileSize } from './original.mjs';
import { releaseNotes } from './release-notes.mjs';

// Keep the installed version, the release on GitHub and a verified download separate.
// Starting Android's installer is not confirmation that an upgrade was installed.
export function createUpdater({ dialog, call, toast, platform, installed }) {
  const android = platform === 'android';
  const device = android ? 'Android' : 'Windows';
  let info,
    downloading = false,
    ready;
  const present = () => dialog.open && dialog.querySelector('.update-panel');
  const button = (label, ic, action = 'close') => btn(action, label, ic, 'primary');

  function panel(title, subtitle, body, actions = '', glyph = 'Download') {
    dialog.innerHTML = `<section class="update-panel">
    <div class="update-top">
      <span class="update-symbol">${icon(glyph, 22)}</span>
      <div><h2 id="heading">${esc(title)}</h2><small>${esc(subtitle)}</small></div>
      ${ib('close', '关闭', 'X')}
    </div>
    <div class="update-content" role="region" aria-label="更新详情" tabindex="0">${body}</div>
    ${actions ? '<div class="update-actions">' + actions + '</div>' : ''}
  </section>`;
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    return dialog.firstElementChild;
  }
  const current = `当前版本 v${installed} · ${device}`;
  function failure(title, error, retry) {
    const manual = android
      ? ''
      : `<div class="update-file">${icon('Info', 18)}<div><b>也可以用浏览器下载</b>
        <small>在 GitHub 的 Assets 中选择以 <code>-win-x64.zip</code> 结尾的文件。</small>
        <div class="error" role="alert"></div></div></div>`;
    panel(
      title,
      current,
      '<p>' + esc(error.message).replaceAll('\n', '<br>') + '</p>' + manual,
      (android ? '' : btn('open-releases', '打开发布页', null, 'soft')) + button('重试', 'RefreshCw', retry),
      'RefreshCw',
    );
  }
  async function openReleases() {
    const active = present();
    const open = active && active.querySelector('[data-action="open-releases"]');
    if (android || !open || open.disabled) return;
    const error = active.querySelector('.error');
    error.textContent = '';
    open.disabled = true;
    try {
      await call('openReleases');
    } catch {
      error.textContent = '无法打开发布页，请检查 Windows 默认浏览器设置。';
    } finally {
      open.disabled = false;
    }
  }
  function progress() {
    panel(
      '正在准备 v' + info.version,
      current,
      '<div class="update-busy" role="status"><p>正在获取并校验安装包，请保持应用运行。</p><progress aria-label="正在准备安装包"></progress></div>',
      btn('close', '收起', null, 'soft'),
    );
  }
  function showReady() {
    const { filename, installerOpened } = ready;
    const saved = filename
      ? `<div class="update-file">${icon('Download', 18)}<div><b>已保存至「下载」目录</b><small>${esc(filename)}</small></div></div>`
      : '<p>安装包仅保存在应用内，可在下方重新打开安装器。</p>';
    panel(
      '等待安装 v' + info.version,
      current,
      `<p>安装包已通过校验。${installerOpened ? '请在系统安装界面点「更新」或「安装」。' : '系统未能打开安装器，请检查此应用的安装权限后重试。'}</p>
    ${saved}
    <p>${filename ? '也可以在文件管理器中打开上面的新安装包。' : ''}安装后重新打开应用，在「设置」中确认版本。</p>`,
      btn('close', '稍后', null, 'plain') + button('重新打开安装器', 'RefreshCw', 'download'),
      'CircleCheck',
    );
  }
  async function check() {
    if (downloading) return progress();
    const token = panel('检查更新', current, '<p role="status">正在获取最新正式版…</p>');
    try {
      const release = await call('latest');
      if (!token.isConnected || !dialog.open) return;
      info = updateInfo(release, installed, platform);
      if (!info) {
        const notes = release.tag_name === 'v' + installed && release.body;
        return panel(
          '已是最新版本',
          current,
          (notes && releaseNotes(notes, installed)) || '<p>暂无新版本。</p>',
          button('知道了', 'Check'),
          'CircleCheck',
        );
      }
      if (ready?.sha256 === info.sha256 && ready.version === info.version) return showReady();
      ready = null;
      const size = Number.isFinite(info.size) && info.size > 0 ? ' · ' + fileSize(info.size) : '';
      panel(
        '发现新版本 v' + info.version,
        current + size,
        releaseNotes(info.notes, info.version) || '<p>此版本未提供更新说明。</p>',
        '<small>' +
          (android
            ? '下载并校验后会打开系统安装器，请确认更新。'
            : '下载后请退出旧版，将 ZIP 解压到新目录再运行。') +
          '</small>' +
          button('下载 v' + info.version, 'Download', 'download'),
      );
    } catch (error) {
      if (token.isConnected && dialog.open) failure('暂时无法检查更新', error, 'updates');
    }
  }
  async function download() {
    if (!info || downloading) return;
    const { version, sha256 } = info;
    downloading = true;
    progress();
    try {
      const result = await call('download', { version, sha256 });
      if (android) {
        ready = { version, sha256, filename: result?.filename, installerOpened: result?.installerOpened };
        if (present()) showReady();
        else toast('v' + version + ' 已校验，可从「检查更新」重新打开安装器。');
      } else {
        if (present())
          panel(
            '已下载 v' + version,
            current,
            '<p>已校验安装包，请从托盘退出旧版，将 ZIP 解压到新目录后运行。</p><div class="update-file">' +
              icon('Download', 18) +
              '<b>' +
              esc(String(result).split(/[\\/]/).pop()) +
              '</b></div>',
            button('知道了', 'Check'),
            'CircleCheck',
          );
        else toast('校验通过，请解压后打开新版本。');
      }
    } catch (error) {
      if (present()) failure('未能准备 v' + version, error, 'download');
      else toast(error.message);
    } finally {
      downloading = false;
    }
  }
  return { check, download, openReleases };
}
