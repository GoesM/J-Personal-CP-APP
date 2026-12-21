import {
  createElement,
  RefreshCw,
  Cloud,
  MonitorSmartphone,
  LockKeyhole,
  GitBranch,
  GitMerge,
  Check,
  Settings2,
  X,
  CircleAlert,
  ChevronDown,
  ChevronRight,
  CloudUpload,
  CloudDownload,
  CircleCheck,
  Search,
} from 'lucide';
import { normalizeConfig, pull, merge, push } from './sync.mjs';

const icons = new Map();
function icon(node) {
  if (!icons.has(node)) {
    const svg = createElement(node);
    svg.setAttribute('aria-hidden', 'true');
    icons.set(node, svg.outerHTML);
  }
  return icons.get(node);
}
function button(action, label, kind = '', extra = '') {
  return `<button type="button" data-sync="${action}" class="sy-btn ${kind}" ${extra}>${label}</button>`;
}
const actionName = { add: '新增', edit: '修改', delete: '删除' };
const sides = { local: '本机', remote: '远端' };
const pageSize = 30;
const privacy = '经期、日记和同行信息会同步到私有仓库。删除后仍可从 Git 历史查看。';
const same = (a, b) => a?.repo === b?.repo && a?.branch === b?.branch;

export async function showSync({ state, save, toast, close, dialog, esc }) {
  const controller = new AbortController();
  const options = { signal: controller.signal };
  let current = state,
    snapshot,
    plan;
  let choices = {},
    filter = 'all',
    page = 0,
    search = '';
  let busy = false;
  const find = (selector) => dialog.querySelector(selector);
  const live = () => !controller.signal.aborted && dialog.open;
  const configText = (cfg) =>
    `<span class="sy-path">${icon(GitBranch)}<b>${esc(cfg.repo)}</b><span>${esc(cfg.branch)}</span></span>`;
  const settings = () => button('edit', icon(Settings2) + ' 管理绑定', 'sy-link');
  const note = (text) => `<div class="sy-note">${icon(LockKeyhole)}<span>${esc(text)}</span></div>`;
  function cleanup() {
    controller.abort();
    dialog.classList.remove('sync-sheet');
    delete dialog.dataset.syncBusy;
    const token = find('.sync-panel input[name=token]');
    if (token) token.value = '';
  }
  function finish() {
    cleanup();
    close();
  }
  function lock(value) {
    busy = value;
    if (value) dialog.dataset.syncBusy = 'true';
    else delete dialog.dataset.syncBusy;
  }
  function frame(title, step, body, footer = '', wide = false) {
    const steps = ['拉取', '核对', '推送']
      .map(
        (name, i) =>
          `<span class="${step === i ? 'sy-here' : step > i ? 'sy-done' : ''}" ${step === i ? 'aria-current="step"' : ''}>
        <i>${step > i ? icon(Check) : i + 1}</i>${name}</span>`,
      )
      .join('<em></em>');
    dialog.innerHTML = `<section class="sync-panel${wide ? ' sy-review' : ''}">
      <div class="sy-head">
        <div class="sy-heading"><div class="sy-brand">${icon(GitMerge)}</div><h2 id="heading">${title}</h2>
          ${!busy ? button('close', icon(X), 'sy-dismiss', 'aria-label="关闭同步"') : ''}
        </div>
        ${step >= 0 ? `<div class="sy-steps" aria-label="同步进度">${steps}</div>` : ''}
      </div>
      <div class="sy-body">${body}</div>
      ${footer ? `<div class="sy-foot">${footer}</div>` : ''}
    </section>`;
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
  }
  function bindForm() {
    const cfg = current.config;
    frame(
      cfg ? '管理仓库绑定' : '绑定私有仓库',
      -1,
      `
      <form id="sync-binding" autocomplete="off">
        <div class="sy-box sy-bind">
          <label>GitHub 私有仓库<input required name="repo" spellcheck="false" autocapitalize="off" value="${esc(cfg?.repo || '')}" placeholder="用户名/仓库名 或 HTTPS 地址"></label>
          <label>分支<input required name="branch" spellcheck="false" autocapitalize="off" value="${esc(cfg?.branch || 'main')}"></label>
          <label>访问令牌（Token）<input name="token" type="password" autocomplete="new-password" spellcheck="false" placeholder="${cfg ? '同一仓库留空时沿用本机令牌' : '输入对此仓库有读写权限的令牌'}" ${cfg ? '' : 'required'}></label>
          <p>令牌加密保存在本机。两台设备可使用不同令牌。</p>
          <div class="sy-error" role="alert" hidden></div>
        </div>
        <details class="sy-help"><summary>${icon(ChevronDown)}首次绑定怎么设置？</summary>
          <ol><li>在 GitHub 新建两人专用的私有仓库，可勾选添加 README 来初始化分支。</li>
          <li>创建细粒度个人令牌，仅选择这个仓库，将 Contents 设为 Read and write。</li>
          <li>两台设备填写同一仓库和分支。核对变更并确认后，数据将存入 j-couple.json，文件上限为 1 MB。</li></ol>
        </details>
        ${note(privacy)}
      </form>`,
      `${cfg ? button('unbind', '解除绑定', 'sy-danger') : button('close', '取消')}
      <button type="submit" class="sy-btn sy-primary" data-sync="bind" form="sync-binding">${icon(CloudDownload)}保存并拉取</button>`,
    );
  }
  function confirmUnbind() {
    frame(
      '解除仓库绑定',
      -1,
      `<div class="sy-box">
      ${configText(current.config)}
      <p>本机的令牌和上次同步记录将被清除。保留本机和远端的所有日记、经期、纪念日与活动。再次绑定时会重新比对。</p>
      </div>`,
      button('edit', '取消') + button('confirm-unbind', '确认解除', 'sy-danger'),
    );
  }
  async function unbind() {
    progress('正在解除绑定', -1, true);
    try {
      const next = { ...current, config: null, syncedAt: '', base: null };
      await window.cp.invoke('tokenSet', { token: '' });
      await save(next);
      finish();
      toast('已解除绑定，所有记录仍保留在本机');
    } catch (error) {
      failure(error);
    }
  }
  function progress(title, step, blocking = false) {
    lock(blocking);
    frame(
      '与远程仓库同步',
      step,
      `<div class="sy-wait" role="status">
      <div class="sy-loader">${icon(RefreshCw)}</div>
      <strong>${title}</strong>
      <p>${blocking ? '请保持应用打开' : '正在读取私有仓库，尚未修改任何记录。'}</p>
    </div>`,
    );
  }
  function failure(error, savedRemote = false) {
    if (!live()) return;
    lock(false);
    const title = savedRemote ? '本机未保存成功' : '同步未完成';
    frame(
      title,
      -1,
      `<div class="sy-box">
      ${current.config ? configText(current.config) : ''}
      <div class="sy-error" role="alert">${icon(CircleAlert)}<span>${esc(error.message || '请检查网络与令牌后重试。')}</span></div>
      <p>${savedRemote ? '远端已确认，请重新拉取并核对本机记录。' : '请核对仓库与分支，重新拉取后再确认。'}</p>
      </div>`,
      settings() +
        (current.config
          ? button('pull', icon(RefreshCw) + ' 重新拉取', 'sy-primary')
          : button('close', '关闭')),
    );
  }
  async function load(cfg, token = '', binding = false) {
    progress('正在拉取远端记录', 0);
    try {
      const result = await pull(cfg, token);
      if (!live()) return;
      const next = same(current.config, cfg)
        ? current
        : { ...current, config: cfg, base: null, syncedAt: '' };
      const preview = merge(next.base, next.data, result.data);
      if (binding) {
        progress('正在保存绑定', 0, true);
        if (token) await window.cp.invoke('tokenSet', { token });
        await save(next);
        current = next;
      }
      if (!live()) return;
      lock(false);
      snapshot = result;
      plan = preview;
      choices = {};
      page = 0;
      filter = 'all';
      search = '';
      review();
    } catch (error) {
      if (binding && live() && !busy) {
        bindForm();
        find('[name=repo]').value = cfg.repo;
        find('[name=branch]').value = cfg.branch;
        formError(error);
      } else failure(error);
    }
  }
  function formError(error) {
    const box = find('.sy-error');
    box.hidden = false;
    box.textContent = error.message;
    box.scrollIntoView({ block: 'nearest' });
  }
  async function bind(event) {
    if (event.target.id !== 'sync-binding') return;
    event.preventDefault();
    if (busy) return;
    try {
      const { repo, branch, token } = event.target.elements;
      const cfg = normalizeConfig({ repo: repo.value, branch: branch.value });
      const value = token.value.trim();
      if (!value && cfg.repo !== current.config?.repo) throw Error('请填写此仓库的访问令牌。');
      if (/\s/.test(value)) throw Error('令牌中不能含空格或换行。');
      if (!value && !(await window.cp.invoke('tokenHas'))) throw Error('本机尚未保存令牌，请重新输入。');
      if (!live() || !event.target.isConnected) return;
      await load(cfg, value, true);
    } catch (error) {
      if (live() && event.target.isConnected) formError(error);
    }
  }
  function card(change) {
    const { source, action, title, field, id, kind } = change;
    const conflict = source === 'conflict';
    const status = conflict
      ? '待选择'
      : action === 'delete'
        ? '同步后删除'
        : source === 'local'
          ? '推至远端'
          : '存到本机';
    const heading = esc(title).replace(/\d{4}-\d\d-\d\d/g, '<span class="sy-date">$&</span>');
    const compare = Object.keys(sides)
      .map((side) => {
        const selected = choices[id] === side;
        const tag = conflict ? 'button' : 'div';
        const attrs = conflict
          ? `type="button" data-sync="${side}" data-id="${id}" aria-pressed="${selected}"`
          : '';
        return `<${tag} class="sy-side ${side === source ? 'sy-keep' : ''}" ${attrs}>
        <span class="sy-source">${icon(side === 'local' ? MonitorSmartphone : Cloud)}${sides[side]}
          ${conflict ? `<i>${icon(Check)}</i>` : side === source ? ' · 采用' : ''}</span>
        <span class="sy-value" dir="auto">${esc(change[side])}</span>
      </${tag}>`;
      })
      .join('');
    return `<article class="sy-box sy-card" data-change="${id}" data-deletion="${change.deletion || ''}">
      <div class="sy-card-head"><div><small>${kind} · ${actionName[action]}${field === '整条记录' ? '' : ' · ' + field}</small>
        <h3>${heading}</h3></div><span class="sy-status ${conflict || action === 'delete' ? 'sy-conflict' : ''}">${status}</span>
      </div>
      <div class="sy-compare">${compare}</div>
      ${conflict && action !== 'add' ? `<details class="sy-base"><summary>${icon(ChevronDown)}上次同步的内容</summary><div class="sy-value">${esc(change.base)}</div></details>` : ''}
    </article>`;
  }
  function review() {
    const total = plan.changes.length;
    const conflicts = plan.unresolved;
    const filters = [
      ['all', '全部'],
      ['conflict', '冲突'],
      ['local', '本机改动'],
      ['remote', '远端改动'],
    ]
      .map(([key, label]) => {
        const count = key === 'all' ? total : plan.changes.filter((c) => c.source === key).length;
        return button(
          'filter',
          `${label}<b>${count}</b>`,
          'sy-filter',
          `data-filter="${key}" aria-pressed="${key === 'all'}"`,
        );
      })
      .join('');
    const last = current.syncedAt
      ? new Date(current.syncedAt).toLocaleString('zh-CN', { hour12: false })
      : '';
    const intro = !snapshot.data
      ? '远端尚无数据。确认后会创建 j-couple.json。'
      : !current.base
        ? '首次连接此分支，请核对两边的记录。'
        : last
          ? '上次同步 ' + last
          : '';
    frame(
      '核对同步内容',
      1,
      `
      <div class="sy-info"><div>${configText(current.config)}<p>${esc(intro)}</p></div>${settings()}</div>
      ${
        total
          ? `<div class="sy-toolbar">
          <div class="sy-filters">${filters}</div>
          ${total > 5 ? `<label class="sy-search">${icon(Search)}<input type="search" placeholder="搜索名称、日期或内容" aria-label="搜索改动"></label>` : ''}
          ${
            conflicts
              ? `<div class="sy-batch"><span>点选每处冲突中要保留的内容</span>
            ${conflicts > 1 ? `<div>${button('all-local', '剩余用本机', 'sy-link')}${button('all-remote', '剩余用远端', 'sy-link')}</div>` : ''}
          </div>`
              : ''
          }
        </div>
        <div class="sy-changes"></div>`
          : `<div class="sy-wait">${icon(CircleCheck)}<strong>${snapshot.data ? '两端记录一致' : '暂无记录'}</strong>
          <p>${snapshot.data ? '确认后更新本机同步时间。' : '确认后在私有仓库创建空数据文件。'}</p>
        </div>`
      }
      ${note(privacy)}`,
      `<span class="sy-count" aria-live="polite"></span>
       ${button('apply', icon(CloudUpload) + (total || !snapshot.data ? '确认并同步' : '确认完成'), 'sy-primary')}`,
      true,
    );
    draw();
  }
  const conflictList = () => plan.changes.filter((c) => c.source === 'conflict');
  function draw() {
    const list = find('.sy-changes');
    if (list) {
      const rows = plan.changes.filter(
        (c) =>
          (filter === 'all' || c.source === filter) &&
          (!search ||
            [c.kind, c.title, c.field, c.local, c.remote, c.base].some((v) =>
              v.toLowerCase().includes(search),
            )),
      );
      rows.sort((a, b) => Number(b.source === 'conflict') - Number(a.source === 'conflict'));
      const pages = Math.ceil(rows.length / pageSize);
      const pager =
        pages > 1
          ? `<div class="sy-pager">
        ${button('prev-page', '上一页', 'sy-link', page === 0 ? 'disabled' : '')}
        <span>${page + 1} / ${pages}</span>
        ${button('next-page', '下一页', 'sy-link', page + 1 === pages ? 'disabled' : '')}</div>`
          : '';
      list.innerHTML =
        rows
          .slice(page * pageSize, (page + 1) * pageSize)
          .map(card)
          .join('') + pager || '<div class="sy-none">没有符合条件的改动</div>';
    }
    update();
  }
  function update() {
    const pending = conflictList().filter((c) => !choices[c.id]).length;
    find('[data-sync=apply]').disabled = !!pending;
    const count = find('.sy-count');
    count.innerHTML = pending
      ? button('next', '还有 ' + pending + ' 处待选 ' + icon(ChevronRight), 'sy-link')
      : plan.changes.length
        ? '共 ' + plan.changes.length + ' 项改动'
        : '无需合并';
    dialog.querySelectorAll('.sy-batch button').forEach((btn) => (btn.disabled = !pending));
    for (const el of dialog.querySelectorAll('[data-change]')) {
      const id = el.dataset.change;
      const chosen = choices[id];
      if (!chosen) continue;
      const status = el.querySelector('.sy-status');
      const removing = el.dataset.deletion === chosen;
      status.className = 'sy-status' + (removing ? ' sy-conflict' : '');
      status.textContent = removing ? '同步后删除' : '保留' + sides[chosen];
      el.querySelectorAll('button[data-id]').forEach((btn) => {
        btn.setAttribute('aria-pressed', String(btn.dataset.sync === chosen));
      });
    }
  }
  function setFilter(value, start = 0) {
    filter = value;
    page = start;
    for (const btn of dialog.querySelectorAll('[data-filter]')) {
      btn.setAttribute('aria-pressed', String(btn.dataset.filter === filter));
    }
    draw();
  }
  function nextConflict() {
    const pending = conflictList().find((c) => !choices[c.id]);
    if (!pending) return;
    search = '';
    const input = find('.sy-search input');
    if (input) input.value = '';
    setFilter('conflict', Math.floor(conflictList().indexOf(pending) / pageSize));
    const card = find('[data-change="' + pending.id + '"]');
    card.querySelector('button').focus({ preventScroll: true });
    card.scrollIntoView({ block: 'center' });
  }
  async function apply() {
    let confirmed = false;
    try {
      const reviewed = merge(current.base, current.data, snapshot.data, choices);
      if (reviewed.unresolved) return nextConflict();
      progress('正在确认远端并同步', 2, true);
      const { merged } = reviewed;
      await push(current.config, snapshot.sha, merged);
      confirmed = true;
      const next = {
        ...current,
        data: merged,
        base: JSON.parse(JSON.stringify(merged)),
        syncedAt: new Date().toISOString(),
      };
      await save(next);
      finish();
      toast('同步完成，两端记录已一致');
    } catch (error) {
      failure(error, confirmed);
    }
  }
  function click(event) {
    const btn = event.target.closest('button[data-sync]');
    if (!btn || busy || btn.disabled) return;
    const { sync: action, id } = btn.dataset;
    switch (action) {
      case 'close':
        finish();
        break;
      case 'edit':
        bindForm();
        break;
      case 'unbind':
        confirmUnbind();
        break;
      case 'confirm-unbind':
        void unbind();
        break;
      case 'pull':
        void load(current.config);
        break;
      case 'filter':
        setFilter(btn.dataset.filter);
        break;
      case 'prev-page':
      case 'next-page':
        page += action === 'prev-page' ? -1 : 1;
        draw();
        find('.sy-body').scrollTop = 0;
        break;
      case 'local':
      case 'remote':
        choices[id] = action;
        update();
        break;
      case 'all-local':
      case 'all-remote':
        for (const c of conflictList()) choices[c.id] ||= action.slice(4);
        update();
        break;
      case 'next':
        nextConflict();
        break;
      case 'apply':
        void apply();
        break;
    }
  }
  dialog.classList.add('sync-sheet');
  dialog.addEventListener('click', click, options);
  dialog.addEventListener('submit', bind, options);
  dialog.addEventListener(
    'input',
    (event) => {
      if (event.target.matches('.sy-search input')) {
        search = event.target.value.trim().toLowerCase();
        page = 0;
        draw();
      }
    },
    options,
  );
  dialog.addEventListener(
    'cancel',
    (e) => {
      if (busy) e.preventDefault();
    },
    options,
  );
  dialog.addEventListener('close', cleanup, options);
  if (current.config) await load(current.config);
  else bindForm();
}
