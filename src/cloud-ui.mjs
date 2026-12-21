import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  Cloud,
  CloudOff,
  CloudUpload,
  createElement,
  KeyRound,
  LockKeyhole,
  LogOut,
  MonitorSmartphone,
  RefreshCw,
  Server,
  ShieldCheck,
  TriangleAlert,
  X,
} from 'lucide';

function icon(node) {
  const svg = createElement(node);
  svg.setAttribute('aria-hidden', 'true');
  return svg.outerHTML;
}
const button = (action, title, variant = 'plain', symbol) =>
  `<button type="button" class="${variant}" data-cloud="${action}">${symbol ? icon(symbol) : ''}${title}</button>`;
const note = (message) => `<div class="cl-note">${icon(LockKeyhole)}<span>${message}</span></div>`;

// The host reuses its dialog when switching from an editor to a conflict.
// Ignore delayed close events from a previous use of the same element.
function mount(dialog, onDismiss) {
  const controller = new AbortController();
  const { signal } = controller;
  dialog.classList.add('cloud-sheet');
  function cleanup() {
    controller.abort();
    delete dialog.dataset.cloudBusy;
    dialog.classList.remove('cloud-sheet', 'cloud-review');
    dialog.replaceChildren();
  }
  dialog.addEventListener(
    'cancel',
    (event) => {
      if (dialog.dataset.cloudBusy === 'true') event.preventDefault();
    },
    { signal },
  );
  dialog.addEventListener(
    'close',
    () => {
      if (dialog.open) return;
      cleanup();
      onDismiss?.();
    },
    { signal },
  );
  function frame(symbol, title, content, controls) {
    dialog.innerHTML = `<section class="cloud-panel">
      <div class="cl-head">
        <span class="cl-mark">${icon(symbol)}</span><h2 id="heading">${title}</h2>
        <button type="button" class="ib" data-cloud="close" aria-label="关闭">${icon(X)}</button>
      </div>
      <div class="cl-body">${content}<div class="cl-error" role="alert" hidden></div></div>
      <div class="cl-foot">${controls}</div>
    </section>`;
    if (!dialog.open) dialog.showModal();
  }
  return { signal, cleanup, frame };
}

const statuses = {
  online: ['已连接', '更改会保存到云端，其他已登录的设备也能看到。'],
  offline: ['连接中断', '请检查网络和服务器地址，再重新连接。'],
  unauthorized: ['需要重新登录', '设备码已失效或已被撤销。请先退出，再用新的设备码登录。'],
  conflict: ['有改动待核对', '云端记录已经更新，请先核对你们各自的改动。'],
};

export function showCloud({
  dialog,
  esc,
  close,
  toast,
  url,
  revision,
  status,
  hasLegacy,
  empty,
  connect,
  refresh,
  forget,
  importLegacy,
}) {
  const { signal, cleanup, frame } = mount(dialog);
  const find = (selector) => dialog.querySelector(selector);
  const canImport = hasLegacy && empty && status === 'online';
  const finish = () => {
    cleanup();
    close();
  };

  function login() {
    frame(
      Cloud,
      '连接私人空间',
      `
      <p>登录后即可查看你们的日历和回忆。</p>
      <form id="cloud-login" autocomplete="off">
        <label class="field">服务器地址
          <span class="cl-input">${icon(Server)}
            <input name="url" required type="url" placeholder="https://example.com/jcp" autocomplete="off"
              autocapitalize="none" spellcheck="false" inputmode="url" enterkeyhint="next">
          </span>
        </label>
        <label class="field">设备码
          <span class="cl-input">${icon(KeyRound)}
            <input name="code" required type="password" placeholder="粘贴此设备专用的完整设备码"
              autocomplete="new-password" autocapitalize="none" spellcheck="false" enterkeyhint="go">
          </span>
        </label>
      </form>
      ${note('本机会加密保存设备码，下次自动登录。每台设备的授权都可单独撤销。')}
      <details class="cl-details"><summary>${icon(ChevronDown)}如何获取设备码？</summary>
        <p>向服务器管理员获取 HTTPS 地址和设备码。若设备码以 jcp1. 开头，请完整复制，保留其中的证书指纹。</p>
      </details>
      ${hasLegacy ? '<p class="cl-migration">旧版记录可在登录后导入空的云空间。</p>' : ''}
    `,
      button('cancel', '取消') +
        `
      <button type="submit" form="cloud-login" class="primary" data-cloud="connect">${icon(ShieldCheck)}连接并登录</button>`,
    );
  }
  function manage() {
    const online = status === 'online';
    const [title, description] = statuses[status] || statuses.offline;
    const migration = canImport
      ? button('import', '导入旧版记录', 'soft', CloudUpload)
      : hasLegacy
        ? `<p class="cl-migration">${
            online
              ? '云端已有记录。旧版记录保留在本机，避免覆盖云端内容。'
              : '旧版记录保留在本机。连接后可导入空的云空间。'
          }</p>`
        : '';
    frame(
      Cloud,
      '私人空间',
      `
      <div class="cl-status ${online ? 'cl-online' : ''}">
        <strong>${icon(online ? ShieldCheck : status === 'offline' ? CloudOff : TriangleAlert)}${title}</strong>
        <p>${description}</p>
      </div>
      <dl class="cl-address">
        <dt>服务器地址</dt><dd dir="ltr">${esc(url)}</dd>
        <dt>数据版本</dt><dd>${Number.isSafeInteger(revision) ? '第 ' + revision + ' 版' : '暂未获取'}</dd>
      </dl>
      ${migration}
      <p>要更换服务器或设备码，请先退出当前登录。</p>
    `,
      button('forget', '退出登录', 'danger', LogOut) +
        button('refresh', online ? '立即刷新' : '重新连接', 'primary', RefreshCw),
    );
  }
  function confirm(importing) {
    frame(
      importing ? CloudUpload : LogOut,
      importing ? '导入旧版记录' : '退出当前登录？',
      `
      <div class="cl-destination">${icon(Server)}<b dir="ltr">${esc(url)}</b></div>
      ${
        importing
          ? '<p>将本机旧版的两人资料、纪念日、经期、约会和日记写入上面的云空间。连接该空间的其他设备也能看到这些内容。</p>' +
            note('请核实服务器地址。只有云空间为空时才能导入。')
          : '<p>本机会清除登录凭据并停止提醒。云端的记录和其他已登录设备不受影响。</p>' +
            note('再次连接时需要输入设备码。退出前，请确认你还能获取设备码。')
      }
    `,
      button('back', '返回', 'plain', ArrowLeft) +
        (importing
          ? button('confirm-import', '确认导入', 'primary', CloudUpload)
          : button('confirm-forget', '确认退出', 'delete', LogOut)),
    );
  }

  function error(text) {
    const alert = find('.cl-error');
    alert.textContent = text;
    alert.hidden = false;
    alert.scrollIntoView({ block: 'nearest' });
  }
  async function run(trigger, task, label, success, secret = '') {
    if (dialog.dataset.cloudBusy) return;
    dialog.dataset.cloudBusy = 'true';
    const original = trigger.innerHTML;
    trigger.innerHTML = icon(RefreshCw) + label;
    trigger.setAttribute('aria-busy', 'true');
    const controls = dialog.querySelectorAll('input,button');
    controls.forEach((item) => (item.disabled = true));
    find('.cl-error').hidden = true;
    try {
      await task();
    } catch (err) {
      if (signal.aborted) return;
      delete dialog.dataset.cloudBusy;
      controls.forEach((item) => (item.disabled = false));
      trigger.removeAttribute('aria-busy');
      trigger.innerHTML = original;
      let message = err?.message || '操作未完成，请重试。';
      if (secret && message.includes(secret.split('.').pop()))
        message = '登录未成功，请核对服务器地址和设备码。';
      error(message);
      return;
    }
    if (signal.aborted) return;
    finish();
    toast(success);
  }

  dialog.addEventListener(
    'submit',
    (event) => {
      if (event.target.id !== 'cloud-login') return;
      event.preventDefault();
      const form = event.target.elements;
      const address = form.url.value.trim();
      const code = form.code.value.trim();
      if (!/^https:\/\//i.test(address)) return error('请输入以 https:// 开头的服务器地址。');
      if (!code || /\s/.test(code)) return error('请输入完整的设备码，码内不能有空格或换行。');
      void run(
        find('[data-cloud=connect]'),
        () => connect(address, code),
        '正在连接',
        hasLegacy ? '登录成功，可在「私人空间」查看旧版记录导入选项' : '已连接到私人空间',
        code,
      );
    },
    { signal },
  );
  dialog.addEventListener(
    'click',
    (event) => {
      const target = event.target.closest('button[data-cloud]');
      if (!target || dialog.dataset.cloudBusy) return;
      switch (target.dataset.cloud) {
        case 'cancel':
        case 'close':
          finish();
          break;
        case 'back':
          manage();
          break;
        case 'refresh':
          void run(target, refresh, '正在刷新', '已获取云端记录');
          break;
        case 'forget':
          confirm(false);
          break;
        case 'confirm-forget':
          void run(target, forget, '正在退出', '本机已退出登录');
          break;
        case 'import':
          if (canImport) confirm(true);
          break;
        case 'confirm-import':
          if (canImport) void run(target, importLegacy, '正在导入', '旧版记录已导入云端');
          break;
      }
    },
    { signal },
  );
  if (url) manage();
  else login();
}

export async function resolveConflict({ dialog, changes, esc }) {
  if (!changes.length) return {};
  return new Promise((resolve) => {
    const { signal, cleanup, frame } = mount(dialog, () => resolve(null));
    const choices = {};
    let index = 0;
    dialog.classList.add('cloud-review');
    const remaining = () => changes.length - Object.keys(choices).length;
    const finish = (result) => {
      cleanup();
      dialog.close();
      resolve(result);
    };
    function draw() {
      const change = changes[index];
      const content = ['local', 'remote']
        .map(
          (side) => `
        <button type="button" class="cl-option" data-cloud="${side}" data-id="${esc(change.id)}">
          <span>${side === 'local' ? icon(MonitorSmartphone) + '本次编辑' : icon(Cloud) + '云端内容'}
            <i></i></span>
          <span class="cl-value" dir="auto">${esc(change[side])}</span>
        </button>`,
        )
        .join('');
      const pager =
        changes.length === 1
          ? button('cancel', '返回编辑')
          : `
        <div class="cl-pages">
          <button type="button" class="ib" data-cloud="prev" aria-label="上一项" ${index ? '' : 'disabled'}>${icon(ArrowLeft)}</button>
          <span>${index + 1} / ${changes.length}</span>
          <button type="button" class="ib" data-cloud="next" aria-label="下一项" ${index + 1 < changes.length ? '' : 'disabled'}>${icon(ArrowRight)}</button>
        </div>`;
      frame(
        Cloud,
        '选择要保留的内容',
        `
        <p>另一台设备也修改了这条记录。请对比两边的内容，再选择要保存的版本。</p>
        <div class="cl-change">
          <small>${esc(change.kind)} · ${esc(change.field)}</small>
          <h3>${esc(change.title)}</h3>
        </div>
        <div class="cl-options">${content}</div>
        ${
          change.action !== 'add'
            ? `<details class="cl-details">
          <summary>${icon(ChevronDown)}编辑前的内容</summary>
          <div class="cl-value">${esc(change.base)}</div></details>`
            : ''
        }
        <div class="cl-verdict" aria-live="polite"></div>
      `,
        pager + '<div class="cl-confirm"></div>',
      );
      update();
    }
    function update() {
      const change = changes[index];
      const choice = choices[change.id];
      for (const target of dialog.querySelectorAll('.cl-option')) {
        const chosen = target.dataset.cloud === choice;
        target.setAttribute('aria-pressed', String(chosen));
        target.querySelector('i').innerHTML = chosen ? icon(Check) : '';
      }
      const message = dialog.querySelector('.cl-verdict');
      const deleted = !!choice && choice === change.deletion;
      message.textContent = deleted
        ? '这个选择会删除该记录和关联内容。'
        : choice
          ? choice === 'local'
            ? '已选择本次编辑'
            : '已选择云端内容'
          : '请点选上方的一项。';
      message.classList.toggle('cl-warning', deleted);
      const actions = dialog.querySelector('.cl-confirm');
      if (remaining() && choice) {
        actions.innerHTML = button('pending', '下一项待选 · ' + remaining(), 'soft', ArrowRight);
      } else {
        actions.innerHTML = button('apply', '确认保存', 'primary', Check);
        actions.querySelector('button').disabled = !!remaining();
      }
    }
    dialog.addEventListener(
      'click',
      (event) => {
        const target = event.target.closest('button[data-cloud]');
        if (!target || target.disabled) return;
        const action = target.dataset.cloud;
        switch (action) {
          case 'cancel':
          case 'close':
            finish(null);
            break;
          case 'apply':
            if (!remaining()) finish(choices);
            break;
          case 'local':
          case 'remote':
            choices[changes[index].id] = action;
            update();
            break;
          case 'prev':
          case 'next':
            index += action === 'prev' ? -1 : 1;
            draw();
            break;
          case 'pending':
            index = changes.findIndex((item) => !choices[item.id]);
            draw();
            break;
        }
      },
      { signal },
    );
    draw();
  });
}
