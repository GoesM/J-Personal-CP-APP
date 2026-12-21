import { call } from './bridge.mjs';
import { iconPath, iconKey, createIconUpdater } from './mbti.mjs';
import { picker, updatePicker, changePicker } from './mbti-ui.mjs';
import { validate } from './sync.mjs';
import { showCloud, resolveConflict } from './cloud-ui.mjs';
import { snapshot, isEmpty, importRecords, saveDocument } from './cloud.mjs';
import {
  localDay,
  year,
  month,
  day,
  iso,
  daysIn,
  showDate,
  fresh,
  presets,
  sortedActivities,
  schedule,
  updateInfo,
} from './model.mjs';
import { welcome, page, esc, icon, act, btn, ib, row, hearts, logList, presetBar } from './view.mjs';

const root = document.querySelector('#root'),
  dialog = document.querySelector('#sheet'),
  notice = document.querySelector('#notice');
const applyIcon = createIconUpdater(call, (text) => setTimeout(() => toast(text), 500));
const today = localDay(),
  ui = { section: 'home', tab: 0, filter: 0, today, selected: today };
let state,
  local,
  hasLegacy = false,
  polling = false,
  noticeTimer,
  busy = false,
  refreshTimer,
  downloadInfo;
const render = () => {
  root.innerHTML =
    state.revision === null ? welcome(state, hasLegacy) : page(state, ui, hasLegacy && isEmpty(state.data));
};
function toast(text) {
  notice.textContent = text;
  notice.classList.add('visible');
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => notice.classList.remove('visible'), 3600);
}
function close() {
  dialog.close();
}
function message(error) {
  const target = dialog.open && dialog.querySelector('.error');
  if (target) {
    target.textContent = error.message;
    target.scrollIntoView({ block: 'nearest' });
  } else toast(error.message);
}
function go(section, tab = 0) {
  close();
  ui.section = section;
  ui.tab = tab;
  ui.filter = 0;
  render();
  window.scrollTo(0, 0);
}
async function notify() {
  try {
    const ok = await call(
      'reminders',
      state.revision === null
        ? { enabled: false, time: '09:00', days: [] }
        : schedule(state.data, state.prefs, ui.today),
    );
    if (!ok && state.prefs.enabled) toast('通知权限未开启，请在系统设置中允许通知。');
  } catch {
    toast('本机提醒设置未生效，请检查系统通知权限。');
  }
}
function accept(next) {
  state = next;
  document.querySelector('link[rel=icon]').href = iconPath(state.data.mbti);
  void applyIcon(state.data.mbti);
  render();
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(notify, 240);
}
function unlock(value) {
  accept({ ...state, ...snapshot(value), status: 'online' });
}
function lock(url = '', status = 'offline') {
  ui.section = 'home';
  ui.filter = ui.tab = 0;
  ui.selected = ui.today;
  notice.classList.remove('visible');
  notice.textContent = '';
  accept({ ...fresh(), prefs: state.prefs, url, status });
  if (!dialog.classList.contains('cloud-sheet')) {
    close();
    dialog.replaceChildren();
  }
}
function failed(error) {
  if (error.message === 'UNAUTHORIZED') {
    lock(state.url, 'unauthorized');
    return Error('设备码已失效，请退出后使用新设备码登录。');
  }
  if (state.status !== 'offline' || state.revision === null) {
    state = { ...state, status: 'offline' };
    render();
  }
  return error;
}
async function readCloud(automatic = false) {
  if (
    automatic &&
    (polling || busy || dialog.open || document.hidden || !state.url || state.status === 'unauthorized')
  )
    return;
  const source = state;
  const stale = () => automatic && (state !== source || dialog.open || busy);
  if (automatic) polling = true;
  try {
    const latest = await call('cloudRead', source.revision === null ? {} : { revision: source.revision });
    if (stale()) return;
    if (latest) unlock(latest);
    else if (source.status !== 'online') accept({ ...state, status: 'online' });
    else void applyIcon(source.data.mbti);
  } catch (error) {
    if (stale()) return;
    const problem = failed(error);
    if (!automatic) throw problem;
  } finally {
    if (automatic) polling = false;
  }
}
function space() {
  showCloud({
    dialog,
    esc,
    close,
    toast,
    url: state.url,
    revision: state.revision,
    status: state.status,
    hasLegacy,
    empty: isEmpty(state.data),
    connect: async (url, code) => {
      let result;
      try {
        result = await call('cloudConnect', { url, code });
      } catch (error) {
        if (error.message === 'UNAUTHORIZED') throw Error('设备码无效或已被撤销，请核对后重试。');
        throw error;
      }
      state = { ...state, url: result.url };
      unlock(result);
    },
    forget: async () => {
      await call('cloudForget');
      lock();
      await notify();
    },
    refresh: () => readCloud(false),
    importLegacy: async () => {
      try {
        unlock(await importRecords(call, state, local.data));
      } catch (error) {
        throw failed(error);
      }
    },
  });
}
async function resolve(changes) {
  const editor = [...dialog.childNodes];
  const scroll = dialog.scrollTop;
  try {
    return await resolveConflict({ dialog, changes, esc });
  } finally {
    dialog.replaceChildren(...editor);
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = scroll;
  }
}
async function save(next, preferences = false) {
  if (preferences) {
    const updated = { ...local, prefs: next.prefs };
    await call('save', { state: updated });
    local = updated;
    accept({ ...state, prefs: next.prefs });
    return true;
  }
  validate(next.data);
  const form = dialog.querySelector('form');
  const button = form.querySelector('[type=submit],[data-action=confirm-remove]');
  const original = button.innerHTML;
  button.innerHTML = '正在保存…';
  form.inert = true;
  try {
    const saved = await saveDocument(call, state, next.data, resolve);
    if (!saved) return false;
    unlock(saved);
    return true;
  } catch (error) {
    if (error.message === 'UNAUTHORIZED') throw failed(error);
    if (error.message.includes('无法连接云服务器')) failed(error);
    throw Error(error.message + ' 请保留当前编辑，重试后核对云端记录。');
  } finally {
    form.inert = false;
    button.innerHTML = original;
  }
}
function modal(title, body, foot = '', form = '') {
  dialog.innerHTML = `<div class="modal"><div class="section"><h2 id="heading">${esc(title)}</h2>${ib('close', '关闭', 'X')}</div>
 <form autocomplete="off" data-form="${form}"><div class="fields">${body}</div><div class="error" role="alert"></div>
 ${foot ? `<footer>${foot}</footer>` : ''}</form></div>`;
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
}
const field = (label, name, value = '', type = 'text', extra = '') =>
  `<label class="field">${label}<input type="${type}" name="${name}" value="${esc(value)}" ${extra}></label>`;
const dateField = (label, name, value, required = false, max = '2099-12-31') =>
  field(label, name, value, 'date', `min="1901-01-01" max="${max}" ${required ? 'required' : ''}`);
const check = (name, label, checked) =>
  `<label class="toggle"><span>${label}</span><input type="checkbox" name="${name}" ${checked ? 'checked' : ''}></label>`;
const textarea = (label, name, value, hint) =>
  `<label class="field">${label}<textarea name="${name}" rows="4" maxlength="4000" placeholder="${hint}">${esc(value)}</textarea></label>`;
const pair = (left, right) => `<div class="pair-fields">${left}${right}</div>`;
const companions = (v) =>
  field(
    '同行人 · 留空表示只有我们俩',
    'companions',
    v,
    'text',
    'maxlength="120" placeholder="可以填共友的昵称，用顿号分隔"',
  );
const submit = (label = '保存') =>
  `<button type="submit" class="primary">${icon('Check', 17)}${label}</button>`;
const labels = {
  events: '纪念日',
  activities: '活动',
  logs: '回忆',
  cycles: '经期记录',
  profile: '两人资料',
  preferences: '提醒与周期',
};
const titleField = (t, v, h) => field(t, 'title', v, 'text', `maxlength="60" required placeholder="${h}"`);
const options = (n, selected, unit) =>
  Array.from(
    { length: n },
    (_, i) => `<option value="${i + 1}" ${i + 1 === selected ? 'selected' : ''}>${i + 1} ${unit}</option>`,
  ).join('');
const find = (kind, id) => state.data[kind].find((item) => item.id === id);
function edit(kind, id = '', seed = {}) {
  const { data, prefs: p } = state;
  const v = id ? find(kind, id) : seed;
  let body = '';
  switch (kind) {
    case 'mbti': {
      if (!data.mbti)
        return modal(
          '情侣图标',
          '<p>当前私人空间还不支持 MBTI。请先将服务端升级至 v1.2.0，再重新连接。</p>',
          btn('close', '知道了', null, 'primary'),
        );
      modal(
        '情侣图标',
        picker(),
        btn('mt-reset', '恢复默认', 'RefreshCw', 'plain') + submit('保存并应用'),
        kind,
      );
      updatePicker(
        dialog.querySelector('form'),
        data.mbti,
        data.mbti.male && !data.mbti.female ? 'female' : 'male',
      );
      return;
    }
    case 'profile':
      body =
        pair(
          field('你的昵称', 'nameA', data.profile.nameA, 'text', 'placeholder="我" maxlength="16"'),
          field('对方的昵称', 'nameB', data.profile.nameB, 'text', 'placeholder="你" maxlength="16"'),
        ) +
        dateField('在一起的日子', 'since', data.profile.since, true, ui.today) +
        '<p>这一天算第 1 天。所有纪念日的次数都会从这天重新计算。</p>' +
        (!data.profile.since && !data.events.some((e) => e.title === '恋爱纪念日')
          ? check('anniversary', '同时添加每年的恋爱纪念日', true)
          : '');
      break;
    case 'preferences':
      body =
        check('enabled', '开启系统提醒', p.enabled) +
        field('每日提醒时间', 'time', p.time, 'time', 'required') +
        check('discreet', '在通知中隐藏具体内容', p.discreet) +
        `<p>纪念日提前一个自然月起每天提醒，约会计划在当天提醒。${window.cp.platform === 'android' ? '请允许通知，系统省电策略可能延迟送达。' : '关闭窗口后驻留托盘，完全退出后停止提醒。'}</p>
 <h3>经期预测</h3>` +
        pair(
          field('初始周期（天）', 'interval', p.interval, 'number', 'min="10" max="90" required'),
          field('预计持续（天）', 'length', p.length, 'number', 'min="1" max="20" required'),
        ) +
        field('提前几天提醒', 'lead', p.lead, 'number', 'min="0" max="14" required') +
        '<p>有多次记录后使用最近 6 个间隔中 10～90 天的平均值，缺少可用间隔时使用初始周期。预测仅供参考。</p>';
      break;
    case 'events': {
      const m = v.month || month(ui.today),
        d = v.day || day(ui.today);
      body =
        (!id ? presetBar(data) : '') +
        titleField('纪念日名称', v.title, '例如，第一次牵手') +
        `<label class="field">每年重复<select name="calendar"><option value="solar">公历</option><option value="lunar" ${v.lunar ? 'selected' : ''}>农历（不含闰月）</option></select></label>` +
        pair(
          `<label class="field">月份<select name="month">${options(12, m, '月')}</select></label>`,
          `<label class="field">日期<select name="day">${options(v.lunar ? 30 : daysIn(2000, m), d, '日')}</select></label>`,
        ) +
        check('remind', '提前一个月，每天提醒', v.remind ?? true) +
        `<p>当月没有对应日期时取月末。${p.enabled ? '当前提醒时间为 ' + p.time + '。' : '系统通知已关闭，可在设置中开启。'}</p>`;
      break;
    }
    case 'cycles':
      body =
        dateField('开始日期', 'start', v.start || ui.today, true, ui.today) +
        dateField('结束日期 · 可稍后补填', 'end', v.end, false, ui.today) +
        '<p>月历会用实色标记已记录的日期，用虚线标记预计日期。保存后，已连接私人空间的设备都能查看这条记录。</p>';
      break;
    case 'activities':
      body =
        titleField('想一起做什么', v.title, '例如，去一家有橘猫的猫咖') +
        `<div class="field">共同兴趣值<div class="ratings">${[1, 2, 3, 4, 5].map((n) => `<button ${act('rate', n)} aria-label="${n} 分" class="${n <= (v.score || 3) ? 'lit' : ''}">${icon('Heart', 26)}</button>`).join('')}<b>${v.score || 3} 分</b></div><input type="hidden" name="score" value="${v.score || 3}"></div>` +
        dateField('计划日期 · 选填', 'plan', v.plan) +
        companions(v.companions) +
        textarea('备注 · 选填', 'notes', v.notes, '地址、预算或想做的事…');
      break;
    case 'logs': {
      const parent = find('activities', v.activityId);
      body =
        `<b>${esc(parent.title)}</b><input type="hidden" name="activityId" value="${esc(parent.id)}">` +
        dateField('这次是哪天', 'date', v.date || ui.today, true, ui.today) +
        companions(v.companions ?? parent.companions) +
        textarea('小日记', 'diary', v.diary, '今天有什么想记住的瞬间？') +
        (!id && parent.plan ? check('finish', '完成这次计划，清除计划日期', parent.plan <= ui.today) : '');
      break;
    }
  }
  modal(
    (id ? '编辑' : kind === 'events' || kind === 'activities' ? '添加' : '') + labels[kind],
    body,
    (id ? btn('remove', '删除', 'Trash2', 'danger', id) : btn('close', '取消', null, 'plain')) + submit(),
    kind,
  );
  dialog.querySelector('form').dataset.id = id;
}
async function persist(form) {
  const f = new FormData(form),
    val = (k) => String(f.get(k) || '').trim(),
    num = (k) => Number(val(k)),
    has = (k) => f.has(k);
  const { form: kind, id } = form.dataset,
    next = structuredClone(state),
    data = next.data;
  const r = { id: id || (form.dataset.draftId ??= crypto.randomUUID()) };
  switch (kind) {
    case 'mbti':
      data.mbti = { male: val('male'), female: val('female') };
      if (data.mbti.male === state.data.mbti.male && data.mbti.female === state.data.mbti.female) {
        close();
        return applyIcon(state.data.mbti);
      }
      break;
    case 'preferences':
      next.prefs = {
        time: val('time'),
        enabled: has('enabled'),
        discreet: has('discreet'),
        interval: num('interval'),
        length: num('length'),
        lead: num('lead'),
      };
      if (next.prefs.length >= next.prefs.interval) throw Error('持续天数需要小于周期长度。');
      break;
    case 'profile': {
      const since = val('since');
      data.profile = { nameA: val('nameA'), nameB: val('nameB'), since };
      const previous = state.data.profile.since;
      const existing =
        previous &&
        data.events.find(
          (e) =>
            e.title === '恋爱纪念日' && !e.lunar && e.month === month(previous) && e.day === day(previous),
        );
      if (existing) {
        existing.month = month(since);
        existing.day = day(since);
      }
      if (has('anniversary'))
        data.events.push({
          id: r.id,
          title: '恋爱纪念日',
          month: month(since),
          day: day(since),
          lunar: false,
          remind: true,
        });
      break;
    }
    case 'events':
      Object.assign(r, {
        title: val('title'),
        month: num('month'),
        day: num('day'),
        lunar: val('calendar') === 'lunar',
        remind: has('remind'),
      });
      break;
    case 'cycles':
      Object.assign(r, { start: val('start'), end: val('end') });
      if (r.end && r.end < r.start) throw Error('结束日期不能早于开始日期。');
      if (
        data.cycles.some((c) => c.id !== id && c.start <= (r.end || r.start) && r.start <= (c.end || c.start))
      )
        throw Error('这段日期已有经期记录，请编辑原记录。');
      break;
    case 'activities':
      Object.assign(r, {
        title: val('title'),
        score: num('score'),
        plan: val('plan'),
        companions: val('companions'),
        notes: val('notes'),
      });
      break;
    case 'logs':
      Object.assign(r, {
        activityId: val('activityId'),
        date: val('date'),
        diary: val('diary'),
        companions: val('companions'),
      });
      if (has('finish')) data.activities.find((a) => a.id === r.activityId).plan = '';
      break;
    default:
      return;
  }
  if ('title' in r && !r.title) throw Error('请填写名称。');
  if (Array.isArray(data[kind])) {
    if (id) data[kind] = data[kind].map((item) => (item.id === id ? r : item));
    else data[kind].push(r);
  }
  if (kind === 'activities') ui.filter = 0;
  if (!(await save(next, kind === 'preferences'))) return;
  close();
  if (kind === 'mbti')
    return toast(iconKey(state.data.mbti) ? '已保存，正在应用情侣图标' : '已保存，使用默认爱心图标');
  toast(id ? '修改已保存' : kind === 'logs' ? '已记入回忆册' : '已保存');
  if (kind === 'activities' && form.dataset.createLog && find('activities', r.id))
    edit('logs', '', { activityId: r.id, date: form.dataset.createLog });
}
function remove(kind, id) {
  const n = state.data.logs.filter((l) => l.activityId === id).length;
  modal(
    '删除' + labels[kind],
    `<p>确定删除这条${labels[kind]}吗？${kind === 'activities' && n ? '也会删除关联的 ' + n + ' 篇回忆。' : ''}其他设备上的记录也会删除。</p>`,
    btn('close', '取消', null, 'plain') + btn('confirm-remove', '确认删除', 'Trash2', 'delete', id),
  );
  dialog.querySelector('form').dataset.kind = kind;
}
function detail(id, draw = false) {
  const a = sortedActivities(state.data).find((a) => a.id === id);
  modal(
    draw ? '这次就去…' : '约会详情',
    `<h2>${esc(a.title)}</h2>${hearts(a.score)}<p>${esc(a.companions || '只有我们俩')} · ${showDate(a.plan, true) || '日期待定'}</p><div class="diary">${esc(a.notes)}</div>
 <div class="section"><b>一起做过 ${a.count} 次</b>${draw ? btn('draw', '换一个', 'Dices', 'link', a.id) : ''}</div>
 <div>${logList(state.data, id)}</div>`,
    btn('activities', '编辑活动', 'Pencil', 'plain', id) + btn('add-log', '记一次', 'Plus', 'primary', id),
  );
}
function chooseLog(date) {
  const acts = sortedActivities(state.data);
  modal(
    '为哪次约会写回忆？',
    `<div>${acts.map((a) => row('choose-parent', a.id, 'Heart', 'blue', a.title, '已记录 ' + a.count + ' 次')).join('') || '<p>先给这次活动取个名字，再写下今天的回忆。</p>'}</div>`,
    btn('new-log-parent', '新建活动并记录', 'Plus', 'primary'),
  );
  dialog.querySelector('form').dataset.date = date;
}
function quick(d) {
  modal(
    d ? showDate(d) + ' · 添加' : '添加到我们的小世界',
    `<div>${row(d ? 'date-event' : 'events', '', 'CalendarHeart', 'violet', '纪念日', '每年的重要日子')}
 ${row(d ? 'date-activity' : 'activities', '', 'Heart', 'blue', '约会活动', '记下想一起尝试的事')}
 ${!d || d <= ui.today ? row(d ? 'date-cycle' : 'cycles', '', 'Droplets', 'rose', '经期', '记录开始或结束日期') + row(d ? 'date-log' : 'choose-log', '', 'BookHeart', 'mint', '写回忆', '给一起做过的事写篇小日记') : ''}</div>`,
  );
}
async function updates() {
  modal('检查更新', '<p>正在获取 GitHub 正式版…</p>');
  const token = dialog.querySelector('form');
  try {
    const release = await call('latest');
    if (!token.isConnected || !dialog.open) return;
    downloadInfo = updateInfo(release, APP_VERSION, window.cp.platform);
    const info = downloadInfo;
    if (!info)
      return modal(
        '已是最新版本',
        `<p>当前为 v${APP_VERSION}，暂无新版本。</p>`,
        btn('close', '知道了', null, 'primary'),
      );
    modal(
      '发现新版本 v' + info.version,
      `<p>当前 v${APP_VERSION} · ${(info.size / 1048576).toFixed(1)} MB</p><div class="diary">${esc(info.notes.slice(0, 1500))}</div><p>下载后自动核对 SHA-256。${window.cp.platform === 'android' ? '由系统提示安装。' : '请退出旧版本，将 ZIP 解压到新文件夹后运行。'}</p>`,
      btn('download', '下载更新', 'Download', 'primary'),
    );
  } catch (error) {
    if (token.isConnected && dialog.open)
      modal('暂时无法检查更新', `<p>${esc(error.message)}</p>`, btn('updates', '重试', 'RefreshCw', 'soft'));
  }
}
async function action(a, id, button) {
  const d = ui.selected;
  switch (a) {
    case 'go':
      return go(id);
    case 'close':
      return close();
    case 'event-page':
      return go('calendar', 1);
    case 'cycle-page':
      return go('calendar', 2);
    case 'tab':
      return go('calendar', Number(id));
    case 'filter':
      ui.filter = Number(id);
      return render();
    case 'prev':
    case 'next': {
      const date = iso(year(d), month(d) + (a === 'prev' ? -1 : 1), 1);
      if (year(date) < 1901 || year(date) > 2099) return toast('日历支持 1901 至 2099 年。');
      ui.selected = date;
      return render();
    }
    case 'today':
      ui.selected = ui.today;
      return render();
    case 'date':
    case 'open-day':
      ui.selected = id;
      return a === 'open-day' ? go('calendar') : render();
    case 'profile':
    case 'preferences':
    case 'mbti':
    case 'activities':
    case 'cycles':
    case 'events':
    case 'logs':
      return edit(a, id);
    case 'mt-side':
    case 'mt-type':
    case 'mt-clear':
    case 'mt-reset':
      return changePicker(button.form, a, id);
    case 'date-activity':
      return edit('activities', '', { plan: d });
    case 'date-event':
      return edit('events', '', { month: month(d), day: day(d) });
    case 'date-cycle':
      return edit('cycles', '', { start: d });
    case 'date-log':
    case 'choose-log':
      return chooseLog(a === 'date-log' ? d : ui.today);
    case 'add-log':
    case 'choose-parent':
      return edit('logs', '', {
        activityId: id,
        date: a === 'choose-parent' ? dialog.querySelector('form').dataset.date : ui.today,
      });
    case 'new-log-parent': {
      const date = dialog.querySelector('form').dataset.date;
      edit('activities');
      dialog.querySelector('form').dataset.createLog = date;
      break;
    }
    case 'add':
      return quick();
    case 'day-add':
      return quick(d);
    case 'preset': {
      const [title, m, day, lunar = false] = presets[id];
      return edit('events', '', { title, month: m, day, lunar });
    }
    case 'idea':
      return edit('activities', '', { title: id });
    case 'detail':
      return detail(id);
    case 'draw': {
      const choices = state.data.activities.filter((item) => item.id !== id);
      if (!choices.length) return id ? toast('只有这一个候选活动') : edit('activities');
      return detail(choices[Math.floor(Math.random() * choices.length)].id, true);
    }
    case 'rate':
      dialog.querySelector('[name=score]').value = id;
      dialog.querySelector('.ratings b').textContent = id + ' 分';
      dialog.querySelectorAll('.ratings button').forEach((e, i) => e.classList.toggle('lit', i < Number(id)));
      break;
    case 'remove':
      return remove(button.form.dataset.form, id);
    case 'confirm-remove': {
      const kind = button.form.dataset.kind;
      const next = structuredClone(state);
      next.data[kind] = next.data[kind].filter((r) => r.id !== id);
      if (kind === 'activities') next.data.logs = next.data.logs.filter((l) => l.activityId !== id);
      busy = true;
      try {
        if (!(await save(next))) return;
        close();
        return toast(find(kind, id) ? '已保留云端记录' : '已删除');
      } finally {
        busy = false;
      }
    }
    case 'reminder-list': {
      const result = schedule(state.data, { ...state.prefs, enabled: true, discreet: false }, ui.today);
      const items = result.days.filter((item) => item.date === ui.today);
      return modal(
        '今日提醒',
        `<p>${esc(items[0]?.body || '今天没有需要提醒的事。')}</p><p>${state.prefs.enabled ? '每日提醒时间为 ' + state.prefs.time : '系统通知已关闭，可在提醒设置中开启。'}</p>`,
        btn('preferences', '提醒设置', 'Bell', 'soft'),
      );
    }
    case 'sync':
      return space();
    case 'updates':
      return updates();
    case 'download': {
      const { version, sha256 } = downloadInfo;
      modal(
        '正在下载 v' + version,
        '<p>请保持应用运行，完成后将自动校验安装包。</p>',
        btn('close', '后台下载', null, 'soft'),
      );
      const form = dialog.querySelector('form');
      try {
        await call('download', { version, sha256 });
        if (form.isConnected && dialog.open) close();
        toast(
          window.cp.platform === 'android'
            ? '校验通过，请按系统提示安装。'
            : '校验通过，请解压后打开新版本。',
        );
      } catch (e) {
        if (form.isConnected && dialog.open)
          modal('下载未完成', `<p>${esc(e.message)}</p>`, btn('download', '重试', 'Download', 'soft'));
        else toast(e.message);
      }
      break;
    }
  }
}
document.addEventListener('click', (event) => {
  const target = event.target.closest('button[data-action]');
  if (!target || busy) return;
  action(target.dataset.action, target.dataset.id, target).catch(message);
});
dialog.addEventListener('cancel', (event) => {
  if (busy && !dialog.classList.contains('cloud-review')) event.preventDefault();
});
dialog.addEventListener('submit', async (event) => {
  if (!event.target.matches('form[data-form]')) return;
  event.preventDefault();
  if (busy) return;
  busy = true;
  try {
    await persist(event.target);
  } catch (error) {
    message(error);
  } finally {
    busy = false;
  }
});
dialog.addEventListener('change', (event) => {
  const el = event.target;
  if (!el.matches('form[data-form=events] select[name=month],form[data-form=events] select[name=calendar]'))
    return;
  const fields = el.form.elements;
  const max = fields.calendar.value === 'lunar' ? 30 : daysIn(2000, Number(fields.month.value));
  fields.day.innerHTML = options(max, Math.min(+fields.day.value, max), '日');
});
window.cpBack = () => {
  if (dialog.open) {
    if (dialog.dataset.cloudBusy !== 'true' && (!busy || dialog.classList.contains('cloud-review'))) close();
    return true;
  }
  if (ui.section !== 'home') {
    go('home');
    return true;
  }
  return false;
};
async function start() {
  local = (await call('load')) || {};
  state = fresh();
  state.prefs = { ...state.prefs, ...local.prefs };
  try {
    hasLegacy = !!local.data && !isEmpty(validate(local.data));
  } catch {
    toast('旧版本机数据格式异常，已保留原件，暂时无法导入。');
  }
  let config;
  try {
    config = await call('cloudInfo');
  } catch {
    // A lost OS key must not prevent replacing the device credential.
    toast('无法读取登录凭据，请用设备码重新连接。');
  }
  if (config) {
    state.url = config.url;
    root.innerHTML =
      '<div class="entrance"><div class="app-sign" role="status"><img src="icon.svg" alt="">正在连接私人空间…</div></div>';
    try {
      await readCloud();
    } catch (error) {
      toast(error.message);
    }
  } else {
    render();
    void applyIcon();
    notify();
  }
  const poll = () => void readCloud(true);
  document.addEventListener('visibilitychange', poll);
  window.addEventListener('focus', poll);
  setInterval(poll, 15000);
  setInterval(() => {
    const date = localDay();
    if (date !== ui.today) {
      if (ui.selected === ui.today) ui.selected = date;
      ui.today = date;
      render();
      notify();
    }
  }, 30000);
}
start().catch(() => {
  root.innerHTML =
    '<main><h2>无法读取本机数据</h2><p>请使用 Android 或 Windows 安装包打开应用。为保护已有记录，本次不会覆盖本机数据。</p></main>';
});
