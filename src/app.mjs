import { createLikes } from './like-actions.mjs';
import { identityForms, identityError } from './identity.mjs';
import { createUpdater } from './update-ui.mjs';
import { fileSize } from './original.mjs';
import {
  activityButtons,
  activityOrder,
  orderChoices,
  pendingFor,
  planDetail,
  planChoices,
  planDescription,
  syncPlanLink,
} from './plans.mjs';
import { call } from './bridge.mjs';
import { iconPath, iconKey, createIconUpdater } from './mbti.mjs';
import { picker, updatePicker, changePicker } from './mbti-ui.mjs';
import { photoLibrary, selectFiles, jpeg } from './media.mjs';
import {
  newBook,
  entries,
  groupKey,
  identityPage,
  personPicker,
  auditRows,
  photo,
  tags,
  uploadBody,
  tagFields,
  chooseCover,
  coverGrid,
} from './book.mjs';
import { validate, removeRecord } from './sync.mjs';
import { showCloud, resolveConflict } from './cloud-ui.mjs';
import { snapshot, isEmpty, importRecords, saveDocument } from './cloud.mjs';
import {
  localDay,
  personName,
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
} from './model.mjs';
import { ratingEditor, rate, stars, bindRating } from './rating.mjs';
import { outingArt } from './outing-art.mjs';
import { loading, welcome, page, esc, icon, act, btn, ib, row, logList, presetBar } from './view.mjs';

const root = document.querySelector('#root'),
  dialog = document.querySelector('#sheet'),
  notice = document.querySelector('#notice');
const applyIcon = createIconUpdater(call, (text) => setTimeout(() => toast(text), 500));
const today = localDay(),
  ui = { activityView: 'cards', book: newBook(), section: 'home', tab: 0, filter: 0, today, selected: today };
let state,
  local,
  hasLegacy = false,
  polling = false,
  noticeTimer,
  busy = false,
  refreshTimer;
const updater = createUpdater({ dialog, call, toast, platform: window.cp.platform, installed: APP_VERSION });
const library = photoLibrary(call, failed);
let writing = Promise.resolve();
function writeLocal(patch) {
  const task = writing.then(async () => {
    const next = { ...local, ...patch };
    await call('save', { state: next });
    local = next;
  });
  writing = task.catch(() => {});
  return task;
}
const writeCloud = (method, args = {}) =>
  call(method, method === 'cloudWrite' ? { ...args, actor: state.actor } : args);
async function track(action) {
  if (!state.actor || state.revision === null) return;
  try {
    await call('cloudTrack', { actor: state.actor, action });
  } catch (error) {
    if (error.message === 'UNAUTHORIZED') failed(error);
    else toast('本机设置已保存，操作日志未能同步。');
  }
}
async function cacheCover() {
  const {
    url,
    data: { coverId: id },
  } = state;
  if (!id || !url) {
    if (local.cover) await writeLocal({ cover: null });
    return;
  }
  if (local.cover?.id === id && local.cover.url === url) return;
  await writeLocal({ cover: null });
  const { image } = await library.read(id, true);
  if (state.url === url && state.data.coverId === id) await writeLocal({ cover: { id, url, image } });
}
const render = () => {
  const offsets = ['.like-category-list', '.like-filters'].map((selector) => [
    selector,
    root.querySelector(selector)?.scrollLeft,
  ]);
  root.innerHTML =
    state.revision === null
      ? welcome(state, hasLegacy)
      : !state.actor
        ? identityPage(state)
        : page(state, ui, hasLegacy && isEmpty(state.data));
  library.paint(root);
  if (ui.section === 'likes') {
    handbook.paint(root);
    for (const [selector, offset] of offsets) {
      const strip = root.querySelector(selector);
      if (!strip) continue;
      if (offset) strip.scrollLeft = offset;
      const active = strip.querySelector('[aria-pressed=true]');
      if (active && active.offsetWidth <= strip.clientWidth) {
        const left = active.getBoundingClientRect().left - strip.getBoundingClientRect().left;
        if (left < 0 || left + active.offsetWidth > strip.clientWidth) strip.scrollLeft += left - 12;
      }
    }
  }
};
function toast(text) {
  notice.textContent = text;
  notice.classList.add('visible');
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => notice.classList.remove('visible'), 3600);
}
function close() {
  if (pendingLikeEditor) {
    dialog.replaceChildren(pendingLikeEditor.editor);
    dialog.scrollTop = pendingLikeEditor.scroll;
    pendingLikeEditor = null;
    return;
  }
  dialog.close();
}
function message(error) {
  if (['UNAUTHORIZED', 'IDENTITY_REQUIRED'].includes(error.message)) {
    if (error.message === 'UNAUTHORIZED') toast(failed(error).message);
    else {
      dropIdentity();
      toast(identityError(error).message);
    }
    return;
  }
  error = identityError(error);
  const target = dialog.open && dialog.querySelector('.error');
  if (target) {
    target.textContent = error.message;
    target.scrollIntoView({ block: 'nearest' });
  } else toast(error.message);
}
function go(section, tab = 0) {
  close();
  ui.section = section;
  ui.calendarMark = '';
  handbook.clear();
  ui.book = newBook();
  ui.tab = tab;
  ui.filter = 0;
  render();
  window.scrollTo(0, 0);
  if (section === 'likes') return handbook.refresh();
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
  if (ui.book.group && ui.book.mode !== 'month') {
    const list = { activityId: 'activities', eventId: 'events' }[ui.book.mode];
    if (!state.data[list]?.some((r) => r.id === ui.book.group)) ui.book.group = null;
  }
  if (state.revision !== null) void cacheCover().catch(() => {});
  document.querySelector('link[rel=icon]').href = iconPath(state.data.mbti);
  void applyIcon(state.data.mbti);
  render();
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(notify, 240);
}
function unlock(value) {
  const next = snapshot(value);
  if (!Array.isArray(next.data.plans)) throw Error('请先升级私人空间并启用约会计划，再连接。');
  accept({ ...state, ...next, status: 'online' });
}
function lock(url = '', status = 'offline') {
  pendingLikeEditor = null;
  handbook.clear();
  ui.section = 'home';
  ui.calendarMark = '';
  ui.book = newBook();
  library.reset();
  void writeLocal({ cover: null }).catch(() => toast('清理合照缓存失败，请检查本机存储。'));
  ui.filter = ui.tab = 0;
  ui.selected = ui.today;
  notice.classList.remove('visible');
  notice.textContent = '';
  accept({ ...fresh(), actor: '', prefs: state.prefs, url, status });
  if (!dialog.classList.contains('cloud-sheet')) {
    close();
    dialog.replaceChildren();
  }
}
function failed(error) {
  if (error.message === 'IDENTITY_REQUIRED') {
    dropIdentity();
    return identityError(error);
  }
  if (error.message === 'IDENTITY_UNSUPPORTED') {
    lock(state.url);
    return identityError(error);
  }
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
    if (source.revision === null && latest) {
      const auth = await resumeIdentity();
      if (stale()) return;
      state = { ...state, ...auth };
    } else if (source.actor) {
      const auth = await call('cloudIdentity');
      if (stale()) return;
      if (auth.actor !== source.actor) {
        state = { ...state, locked: auth.locked };
        dropIdentity();
        return;
      }
      state = { ...state, locked: auth.locked };
    }
    if (latest) unlock(latest);
    else if (source.status !== 'online') accept({ ...state, status: 'online' });
    else void applyIcon(source.data.mbti);
    if (ui.section === 'likes') await handbook.refresh(automatic);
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
    hasLegacy: hasLegacy && !!state.actor,
    empty: isEmpty(state.data),
    connect: async (url, code) => {
      let result;
      try {
        result = await call('cloudConnect', { url, code });
      } catch (error) {
        if (error.message === 'UNAUTHORIZED') throw Error('设备码无效或已被撤销，请核对后重试。');
        throw error;
      }
      library.reset();
      handbook.clear();
      let auth;
      try {
        auth = await resumeIdentity();
      } catch (e) {
        lock(result.url);
        throw identityError(e);
      }
      state = { ...state, ...auth, url: result.url };
      unlock(result);
      await track('login');
    },
    forget: async () => {
      if (state.status === 'online') await track('logout');
      await call('cloudForget');
      lock();
      await notify();
    },
    refresh: () => readCloud(false),
    importLegacy: async () => {
      try {
        unlock(await importRecords(writeCloud, state, local.data, state.actor));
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
    await writeLocal({ prefs: next.prefs });
    accept({ ...state, prefs: next.prefs });
    await track('preferences');
    return true;
  }
  validate(next.data);
  const form = dialog.querySelector('form');
  const button = form.querySelector('[type=submit],[data-action=confirm-remove]');
  const original = button.innerHTML;
  button.innerHTML = '正在保存…';
  form.inert = true;
  try {
    const saved = await saveDocument(writeCloud, state, next.data, resolve);
    if (!saved) return false;
    unlock(saved);
    return true;
  } catch (error) {
    if (error.message === 'UNAUTHORIZED') throw failed(error);
    if (error.message.includes('无法连接云服务器')) failed(error);
    if (error.message === 'IDENTITY_REQUIRED') throw error;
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
  library.paint(dialog);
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
  activities: '活动类型',
  plans: '约会计划',
  logs: '日记',
  photos: '照片',
  upload: '上传照片',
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
        picker(data.profile),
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
    case 'profile': {
      const fields = (gender, side) =>
        `<section class="profile-fields"><h3>${icon('UserRound', 17)}${gender}</h3>${pair(
          field(
            '姓名',
            'name' + side,
            data.profile['name' + side],
            'text',
            'maxlength="16" placeholder="填写姓名"',
          ),
          field(
            '爱称',
            'nick' + side,
            data.profile['nick' + side],
            'text',
            'maxlength="16" placeholder="选填，优先显示"',
          ),
        )}</section>`;
      body =
        fields('男生', 'A') +
        fields('女生', 'B') +
        '<small>优先显示爱称，留空时使用姓名。两台设备会同步更新。</small>' +
        dateField('在一起的日子 · 选填', 'since', data.profile.since, false, ui.today) +
        (!data.profile.since && !data.events.some((e) => e.title === '恋爱纪念日')
          ? check('anniversary', '填写日期后添加每年的恋爱纪念日', true)
          : '');
      break;
    }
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
        titleField('活动类型', v.title, '例如，去一家有橘猫的猫咖') +
        ratingEditor(v.score || 3) +
        companions(v.companions) +
        textarea('备注 · 选填', 'notes', v.notes, '地址、预算或想做的事…');
      break;
    case 'plans': {
      const parent = find('activities', v.activityId);
      if (!parent) throw Error('请先添加活动类型。');
      if (v.logId) return showPlan(id);
      body =
        `<div class="plan-parent">${icon('Heart', 19)}<b>${esc(parent.title)}</b></div>
        <input type="hidden" name="activityId" value="${esc(parent.id)}">` +
        dateField('计划日期', 'date', v.date || ui.today, true) +
        companions(v.companions ?? parent.companions) +
        textarea('这次的安排 · 选填', 'notes', v.notes, '时间、地点、想带的东西…');
      break;
    }
    case 'logs': {
      const parent = find('activities', v.activityId);
      const chosen = v.planId || (id && data.plans.find((p) => p.logId === id)?.id) || '';
      body =
        (id
          ? '<small>' + esc(personName(data.profile, v.author)) + ' 写下的日记</small>'
          : parent
            ? '<div class="plan-parent">' + icon('Heart', 18) + '<b>' + esc(parent.title) + '</b></div>'
            : '') +
        '<div class="plan-choice">' +
        planChoices(data, v.activityId, id, chosen) +
        '</div>' +
        '<small class="plan-note">' +
        esc(planDescription(data, chosen, id)) +
        '</small>' +
        textarea(
          '小日记' + (parent ? ' · 可留空' : ''),
          'diary',
          v.diary,
          parent ? '可以直接保存记一次，也可以写点什么…' : '今天有什么想记住的瞬间？',
        ) +
        tagFields(data, v) +
        companions(v.companions ?? parent?.companions);
      break;
    }
    case 'photos':
      body = '<div class="tag-photo">' + photo(id) + '</div>' + tagFields(data, v);
      break;
    case 'upload':
      body = uploadBody(data, v);
      break;
  }
  modal(
    !id && kind === 'plans'
      ? '计划一次'
      : !id && kind === 'logs' && v.activityId
        ? '记一次'
        : (id ? '编辑' : kind === 'events' || kind === 'activities' ? '添加' : '') + labels[kind],
    body,
    (id ? btn('remove', '删除', 'Trash2', 'danger', id) : btn('close', '取消', null, 'plain')) +
      (kind === 'upload' ? submit('上传原图') : submit()),
    kind,
  );
  const form = dialog.querySelector('form');
  form.dataset.id = id;
  if (kind === 'logs') {
    const defaults = find('activities', v.activityId)?.companions ?? '';
    form.dataset.originalDate = v.planId ? ui.today : v.date || '';
    form.dataset.defaultCompanions = defaults;
    form.dataset.originalCompanions = v.planId ? defaults : (v.companions ?? defaults);
    form.dataset.selectedPlan = form.elements.planId?.value || '';
    if (v.planId) form.querySelector('[type=submit]').textContent = '保存并完成计划';
  }
}
async function persist(form) {
  if (form.dataset.form.startsWith('like-')) return handbook.save(form);
  if (['login-pin', 'pin-edit', 'pin-remove'].includes(form.dataset.form)) return pins.save(form);
  const f = new FormData(form),
    val = (k) => String(f.get(k) || '').trim(),
    num = (k) => Number(val(k)),
    has = (k) => f.has(k);
  const { form: kind, id } = form.dataset,
    next = structuredClone(state),
    data = next.data;
  function readTags() {
    // Preserve historical album links without displaying the retired field.
    const albumId = id ? find(kind, id).albumId : '';
    return {
      date: val('date'),
      activityId: val('activityId'),
      eventId: val('eventId'),
      albumId,
      author: id ? find(kind, id).author : state.actor,
    };
  }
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
      data.profile = {
        nameA: val('nameA'),
        nameB: val('nameB'),
        nickA: val('nickA'),
        nickB: val('nickB'),
        since,
      };
      if (!Object.values(data.profile).some(Boolean)) data.profile = {};
      const previous = state.data.profile.since;
      const existing =
        previous &&
        data.events.find(
          (e) =>
            e.title === '恋爱纪念日' && !e.lunar && e.month === month(previous) && e.day === day(previous),
        );
      if (existing && since) {
        existing.month = month(since);
        existing.day = day(since);
      }
      if (since && has('anniversary'))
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
    case 'interest': {
      const item = data.activities.find((a) => a.id === id);
      if (!item) throw Error('活动类型已删除，请刷新清单。');
      if (item.score === num('score')) return close();
      item.score = num('score');
      break;
    }
    case 'activities':
      Object.assign(r, {
        title: val('title'),
        score: num('score'),
        companions: val('companions'),
        notes: val('notes'),
      });
      break;
    case 'plans':
      Object.assign(r, {
        activityId: val('activityId'),
        date: val('date'),
        companions: val('companions'),
        notes: val('notes'),
        logId: '',
      });
      if (!r.date) throw Error('请选择计划日期。');
      if (id && find('plans', id).logId) throw Error('这份计划已经实现。');
      break;
    case 'cover':
      data.coverId = val('coverId');
      break;
    case 'upload': {
      const metadata = readTags();
      const ids = await library.upload(form);
      data.photos.push(...ids.map((id) => ({ id, ...metadata })));
      break;
    }
    case 'photos':
      Object.assign(r, readTags());
      break;
    case 'logs': {
      Object.assign(r, readTags(), { diary: val('diary'), companions: val('companions') });
      if (!r.diary && !r.activityId && !id) throw Error('请写下日记，或选择一项活动记一次。');
      syncPlanLink(data, r, val('planId'));
      break;
    }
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
  if (ui.section === 'logs' && !id && ['upload', 'logs'].includes(kind)) {
    const type = kind === 'upload' ? 'photos' : kind;
    const { mode, group } = ui.book;
    const item = kind === 'upload' ? data.photos.at(-1) : r;
    if (group === null || groupKey(item, mode) !== group) ui.book = newBook();
    else if (ui.book.kind !== 'all') ui.book.kind = type;
    render();
  }
  if (kind === 'activities' && form.dataset.createPlan && find('activities', r.id))
    return edit('plans', '', { activityId: r.id, date: form.dataset.createPlan });
  if (kind === 'plans') return toast(id ? '计划已修改' : '已加入「待完成的计划」');
  if (kind === 'logs' && val('planId') && !id && state.data.plans.some((p) => p.logId === r.id))
    return toast('打卡成功，计划已完成');
  if (kind === 'upload') return toast('照片已加入回忆册');
  if (kind === 'cover') return toast('首页合照已更新');
  if (kind === 'mbti')
    return toast(iconKey(state.data.mbti) ? '已保存，正在应用情侣图标' : '已保存，使用默认爱心图标');
  toast(id ? '修改已保存' : kind === 'logs' ? '已记入回忆册' : '已保存');
  if (kind === 'activities' && form.dataset.createLog && find('activities', r.id))
    edit('logs', '', { activityId: r.id, date: form.dataset.createLog });
}
function remove(kind, id) {
  const planCount = kind === 'activities' ? state.data.plans.filter((p) => p.activityId === id).length : 0;
  const note =
    kind === 'activities'
      ? (planCount ? '同时移除 ' + planCount + ' 份相关计划。' : '') + '关联的日记和照片会保留。'
      : kind === 'logs' && state.data.plans.some((p) => p.logId === id)
        ? '关联的计划会回到「待完成的计划」。'
        : kind === 'plans' && find(kind, id).logId
          ? '已记录的日记仍会保留。'
          : kind === 'events'
            ? '关联的日记和照片会保留。'
            : kind === 'photos' && state.data.coverId === id
              ? '首页和加载页会恢复默认相框。'
              : '';
  modal(
    '删除' + labels[kind],
    '<p>确定从私人空间删除这条' + labels[kind] + '吗？所有设备都会同步这次删除。' + note + '</p>',
    btn('close', '取消', null, 'plain') + btn('confirm-remove', '确认删除', 'Trash2', 'delete', id),
  );
  dialog.querySelector('form').dataset.kind = kind;
}
function detail(id, draw = false) {
  const a = sortedActivities(state.data).find((a) => a.id === id);
  const queue = pendingFor(state.data, id);
  modal(
    draw ? '这次就去…' : '活动类型',
    `<div class="outing-head outing-detail">${outingArt(a.title)}<div class="outing-title"><h2>${esc(a.title)}</h2>${stars(a.score)}</div>${ib('activities', '编辑活动类型', 'Pencil', id)}</div>
   <p>${icon('Users', 16)} ${esc(a.companions || '只有我们俩')}</p>${a.notes ? '<div class="diary">' + esc(a.notes) + '</div>' : ''}
   ${queue.length ? '<div><b>待完成的计划 · ' + queue.length + '</b>' + queue.map((p) => row('plans', p.id, 'CalendarDays', 'blue', showDate(p.date, true), [p.companions || '只有我们俩', p.notes].filter(Boolean).join(' · '))).join('') + '</div>' : ''}
   <div class="section"><b>打卡记录 · ${a.count} 次</b>${draw ? btn('draw', '换一个', 'Dices', 'link', id) : ''}</div>
   <div>${logList(state.data, id)}</div>`,
    activityButtons(id),
  );
}
function showPlan(id) {
  const p = find('plans', id);
  modal(
    p.logId ? '已完成的计划' : '约会计划',
    planDetail(state.data, p),
    p.logId
      ? btn('remove', '删除计划', 'Trash2', 'danger', id) +
          btn('read-diary', '看日记', 'BookHeart', 'primary', p.logId)
      : btn('edit-plan', '编辑计划', 'Pencil', 'plain', id) +
          btn('fulfill', '记一次', 'NotebookPen', 'primary', id),
    'plans',
  );
}
function pickPlan(date) {
  const acts = sortedActivities(state.data, ui.activityOrder, ui.activityAscending);
  modal(
    '选择活动类型',
    acts.length
      ? '<div>' +
          acts
            .map((a) => row('pick-type', a.id, 'Heart', 'blue', a.title, '已记录 ' + a.count + ' 次'))
            .join('') +
          '</div>'
      : '<p>先添加一个活动类型，再安排约会。</p>',
    btn('new-plan-type', '新建类型并计划', 'Plus', 'primary'),
  );
  dialog.querySelector('form').dataset.date = date;
}
function chooseLog(date, checkIn = false) {
  const acts = sortedActivities(state.data, ui.activityOrder, ui.activityAscending);
  modal(
    checkIn ? '选择要打卡的活动' : '写回忆',
    `<div>${checkIn ? '' : row('direct-log', '', 'NotebookPen', 'mint', '直接写日记', '活动和日期都可以留空')}${acts.map((a) => row('choose-parent', a.id, 'Heart', 'blue', a.title, '已记录 ' + a.count + ' 次')).join('')}</div>`,
    btn('new-log-parent', '新建活动并记录', 'Plus', 'primary'),
  );
  dialog.querySelector('form').dataset.date = date;
}
function quick(d) {
  modal(
    d ? showDate(d) + ' · 添加' : '添加到我们的小世界',
    `<div>${row(d ? 'date-event' : 'events', '', 'CalendarHeart', 'violet', '纪念日', '每年的重要日子')}
 ${row(d ? 'date-activity' : 'activities', '', 'Heart', 'blue', d ? '计划一次' : '活动类型', d ? '选一个活动，安排这一天' : '记下想一起尝试的事')}
 ${row(d ? 'date-upload' : 'upload', '', 'ImagePlus', 'blue', '上传照片', '收藏两个人的照片')}
 ${!d || d <= ui.today ? row(d ? 'date-cycle' : 'cycles', '', 'Droplets', 'rose', '经期', '记录开始或结束日期') + row(d ? 'date-log' : 'choose-log', '', 'BookHeart', 'mint', '写回忆', '给一起做过的事写篇小日记') : ''}</div>`,
  );
}
function openPhoto(id) {
  const data = state.data;
  const p = find('photos', id);
  const rows = entries(data, ui.section === 'logs' ? ui.book : newBook()).filter(
    (i) => i.kind === 'photos' && (ui.section !== 'calendar' || i.date === ui.selected),
  );
  const n = rows.findIndex((i) => i.id === id);
  const arrows =
    n >= 0 && rows.length > 1
      ? ib('photos', '上一张', 'ChevronLeft', rows[(n + rows.length - 1) % rows.length].id) +
        ib('photos', '下一张', 'ChevronRight', rows[(n + 1) % rows.length].id)
      : '';
  modal(
    n < 0 ? '照片' : n + 1 + ' / ' + rows.length,
    '<div class="photo-view">' +
      photo(id, true) +
      arrows +
      '</div><div class="photo-meta"><b>' +
      esc(tags(data, p).join(' · ') || '其他') +
      '</b><small>' +
      esc(personName(data.profile, p.author)) +
      ' 上传' +
      (data.coverId === id ? ' · 首页合照' : '') +
      '</small></div><div class="original-row"><div><b>正在读取照片信息…</b><small></small></div>' +
      btn('save-photo', '下载原图', 'Download', 'soft', id) +
      '</div>',
    '<div class="viewer-controls">' +
      btn('remove', '删除', 'Trash2', 'danger', id) +
      btn('edit-photo', '编辑标签', 'Pencil', 'soft', id) +
      (data.coverId === id
        ? btn('clear-cover', '取消合照', 'Heart', 'plain')
        : btn('cover-choose', '设为合照', 'Heart', 'primary', id)) +
      '</div>',
    'photos',
  );
  const panel = dialog.querySelector('.original-row');
  const button = panel.querySelector('button');
  button.disabled = true;
  library
    .read(id, false)
    .then((info) => {
      if (!panel.isConnected) return;
      if (typeof info.original !== 'boolean') {
        panel.querySelector('b').textContent = '旧版服务器';
        panel.querySelector('small').textContent = '升级服务器后可下载';
        button.hidden = true;
        return;
      }
      panel.querySelector('b').textContent = info.original
        ? '原图 · ' + fileSize(info.size)
        : '旧版照片 · ' + fileSize(info.size);
      panel.querySelector('small').textContent = info.original ? info.name : '仅保存了旧版上传的 JPEG';
      if (!info.original) button.innerHTML = icon('Download', 17) + '下载照片';
      button.disabled = false;
    })
    .catch(() => {
      if (!panel.isConnected) return;
      panel.querySelector('b').textContent = '照片信息加载失败';
      button.innerHTML = icon('RefreshCw', 17) + '重试';
      button.dataset.action = 'photos';
      button.disabled = false;
    });
}
async function savePhoto(id, button) {
  const html = button.innerHTML;
  const panel = button.closest('.original-row');
  busy = true;
  button.disabled = true;
  button.innerHTML = icon('Download', 17) + '下载中…';
  button.form.querySelector('.error').textContent = '';
  try {
    const result = await call('cloudOriginalSave', { id });
    if (result?.cancelled) return;
    if (!result?.ok) throw Error('没有收到照片保存结果。');
    const target = window.cp.platform === 'windows' ? '已保存到下载文件夹' : '已保存到本机';
    panel.querySelector('small').textContent = target + ' · ' + result.name;
    toast(target);
  } catch (error) {
    throw error.message === 'UNAUTHORIZED' ? failed(error) : error;
  } finally {
    button.innerHTML = html;
    button.disabled = false;
    busy = false;
  }
}
function editCover(id = '') {
  modal(
    id ? '设为首页合照' : '取消首页合照',
    (id ? '<div class="photo-view">' + photo(id, true) + '</div>' : '') +
      '<input type="hidden" name="coverId" value="' +
      esc(id) +
      '"><p>' +
      (id ? '首页和加载页将显示这张照片。' : '两台设备将恢复默认相框，照片仍在回忆册。') +
      '</p>',
    btn('cover', '返回', null, 'plain') + submit('确认修改'),
    'cover',
  );
}
async function audit(before = 0) {
  if (!before)
    modal(
      '操作日志',
      '<p>按操作时间倒序显示。无法确定时间的旧记录标注为历史导入。</p><ol class="audit-list"></ol>',
      btn('audit-more', '加载更早记录', 'History', 'soft'),
    );
  const form = dialog.querySelector('form');
  const next = form.querySelector('[data-action=audit-more]');
  next.disabled = true;
  next.textContent = '加载中…';
  form.querySelector('.error').textContent = '';
  try {
    const result = await call('cloudAudit', { before });
    if (!form.isConnected || !dialog.open) return;
    const list = form.querySelector('ol');
    list.insertAdjacentHTML('beforeend', auditRows(result.items, state.data.profile));
    if (!list.childElementCount) list.textContent = '还没有操作记录。';
    if (!result.more) form.querySelector('footer').remove();
    else next.dataset.id = result.items.at(-1).id;
  } catch (error) {
    if (error.message === 'UNAUTHORIZED') throw failed(error);
    if (form.isConnected && dialog.open) message(error);
  } finally {
    next.textContent = '加载更早记录';
    next.disabled = false;
  }
}
const handbook = createLikes({
  ui,
  getState: () => state,
  call,
  root,
  dialog,
  modal,
  submit,
  close,
  render,
  toast,
  handleError: message,
});
let pendingLikeEditor;
const pins = identityForms({
  call,
  dialog,
  modal,
  submit,
  getState: () => state,
  switched,
  unlocked(auth, text) {
    state = { ...state, locked: auth.locked };
    if (pendingLikeEditor) {
      const { editor, scroll } = pendingLikeEditor;
      pendingLikeEditor = null;
      dialog.replaceChildren(editor);
      const box = dialog.querySelector('input[name=private]');
      box.disabled = false;
      box.checked = true;
      dialog.querySelector('.privacy-hint').textContent = '仅自己能查看私密条目和配图，分类名称始终共享。';
      dialog.scrollTop = scroll;
      render();
      toast('已设置密码，本条已选「仅我可见」');
      return;
    }
    close();
    dialog.replaceChildren();
    render();
    toast(text);
  },
});

async function resumeIdentity() {
  const status = await call('cloudIdentity');
  const preferred = local.actor;
  if (['male', 'female'].includes(preferred) && status.locked?.[preferred] === false) {
    try {
      return await call('cloudLogin', { actor: preferred, pin: '' });
    } catch (e) {
      if (e.message !== 'PIN_REQUIRED') throw e;
    }
  }
  // A renderer restart must not silently reopen a protected account.
  if (status.actor) await call('cloudLogout');
  return { actor: '', locked: status.locked };
}
function dropIdentity() {
  pendingLikeEditor = null;
  handbook.clear();
  state = { ...state, actor: '' };
  ui.section = 'home';
  ui.calendarMark = '';
  ui.book = newBook();
  ui.tab = ui.filter = 0;
  close();
  dialog.replaceChildren();
  notice.textContent = '';
  notice.classList.remove('visible');
  render();
}
async function switched(actor, auth) {
  if (auth.actor !== actor) throw Error('未确认当前使用者，请重试。');
  state = { ...state, actor, locked: auth.locked };
  handbook.clear();
  try {
    await writeLocal({ actor });
  } catch {
    toast('未能在本机记住身份，下次需要重新选择。');
  }
  await track('identity');
  dialog.replaceChildren();
  go('home');
}
async function action(a, id, button) {
  const d = ui.selected;
  if (a === 'like-setup-pin') {
    pendingLikeEditor = { editor: dialog.firstElementChild, scroll: dialog.scrollTop };
    pins.settings();
    dialog.querySelector('form [data-action=close]').textContent = '返回编辑';
    return;
  }
  if (a.startsWith('like-')) {
    busy = true;
    try {
      return await handbook.action(a, id, button);
    } finally {
      busy = false;
    }
  }
  switch (a) {
    case 'open-likes':
      return go('likes');
    case 'identity':
      return modal('本机使用者', personPicker(state.actor, state.data.profile, state.locked));
    case 'pin-settings':
      return pins.settings();
    case 'pin-remove':
      return pins.settings(true);
    case 'lock-actor':
      busy = true;
      try {
        dropIdentity();
        await call('cloudLogout');
      } finally {
        busy = false;
      }
      return;
    case 'set-actor':
      if (!['male', 'female'].includes(id)) return;
      if (state.actor === id) return close();
      if (state.locked?.[id]) return pins.login(id);
      busy = true;
      try {
        await switched(id, await call('cloudLogin', { actor: id, pin: '' }));
      } catch (e) {
        if (e.message === 'PIN_REQUIRED') return pins.login(id);
        throw e;
      } finally {
        busy = false;
      }
      return;
    case 'audit':
    case 'audit-more':
      return audit(Number(id));
    case 'book-kind':
      ui.book.kind = id;
      return render();
    case 'book-mode':
      ui.book.mode = id;
      ui.book.group = null;
      return render();
    case 'book-open':
    case 'book-back':
      ui.book.group = a === 'book-open' ? id : null;
      render();
      return window.scrollTo(0, 0);
    case 'upload':
    case 'new-diary': {
      const { mode, group } = ui.book;
      return edit(
        a === 'upload' ? 'upload' : 'logs',
        '',
        group === null || mode === 'month' ? {} : { [mode]: group },
      );
    }
    case 'date-upload':
      return edit('upload', '', { date: d });
    case 'photos':
      return openPhoto(id);
    case 'save-photo':
      return savePhoto(id, button);
    case 'read-diary': {
      const entry = find('logs', id);
      const linked = state.data.plans.find((p) => p.logId === id);
      return modal(
        '日记',
        '<div class="photo-meta"><b>' +
          esc(tags(state.data, entry).join(' · ') || '其他') +
          '</b><small>' +
          esc(personName(state.data.profile, entry.author)) +
          ' 写下' +
          (entry.companions ? ' · 同行 ' + esc(entry.companions) : '') +
          '</small></div>' +
          '<article class="diary diary-reader">' +
          esc(entry.diary || '一起度过的一天') +
          '</article>' +
          (linked
            ? row(
                'plans',
                linked.id,
                'CircleCheck',
                'mint',
                '已完成的计划 · ' + showDate(linked.date, true),
                linked.notes || '查看原计划',
              )
            : ''),
        btn('remove', '删除', 'Trash2', 'danger', id) + btn('logs', '编辑日记', 'Pencil', 'soft', id),
        'logs',
      );
    }
    case 'edit-photo':
      return edit('photos', id);
    case 'cover':
      return modal(
        '首页合照',
        chooseCover(state.data),
        state.data.coverId ? btn('clear-cover', '取消首页合照', 'X', 'plain') : '',
      );
    case 'cover-choose':
    case 'clear-cover':
      return editCover(id);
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
    case 'clear-mark':
    case 'calendar-mark':
      ui.calendarMark = ui.calendarMark === id ? '' : id;
      render();
      root.querySelector('.calendar-key [data-kind="' + id + '"]')?.focus({ preventScroll: true });
      return;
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
      if (a === 'open-day') go('calendar');
      else render();
      root.querySelector('.cell.selected')?.focus({ preventScroll: true });
      // Reveal the day heading and its first item above the bottom navigation.
      if (window.matchMedia('(max-width:800px)').matches) {
        const panel = root.querySelector('.day-panel').getBoundingClientRect();
        const bottom = root.querySelector('aside').getBoundingClientRect().top;
        const offset = panel.top + Math.min(panel.height, 124) - bottom;
        if (offset > 0) window.scrollBy(0, offset);
      }
      return;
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
    case 'activity-order':
      modal('活动排序', orderChoices(ui));
      dialog.querySelector('[data-action=choose-order][aria-pressed=true]')?.focus({ preventScroll: true });
      return;
    case 'choose-order':
    case 'reverse-order': {
      if (a === 'choose-order') {
        close();
        if (ui.activityOrder === id || activityOrder(id) !== id) return;
        ui.activityOrder = id;
        ui.activityAscending = id === 'name';
      } else ui.activityAscending = !ui.activityAscending;
      render();
      const control = a === 'choose-order' ? 'activity-order' : 'reverse-order';
      root.querySelector('[data-action=' + control + ']')?.focus({ preventScroll: true });
      return writeLocal({ activityOrder: ui.activityOrder, activityAscending: ui.activityAscending });
    }
    case 'activity-view':
      if (!['compact', 'cards'].includes(id) || ui.activityView === id) return;
      ui.activityView = id;
      render();
      root.querySelector('[data-action=activity-view][aria-pressed=true]')?.focus({ preventScroll: true });
      return writeLocal({ activityView: id });
    case 'activity-tab':
      return go('activities', Number(id));
    case 'plan-once':
      return edit('plans', '', { activityId: id, date: ui.today });
    case 'plans':
      return showPlan(id);
    case 'edit-plan':
      return edit('plans', id);
    case 'fulfill': {
      const p = find('plans', id);
      if (p.logId) return showPlan(id);
      return edit('logs', '', {
        activityId: p.activityId,
        date: p.date > ui.today ? ui.today : p.date,
        companions: p.companions,
        planId: p.id,
      });
    }
    case 'date-activity':
    case 'pick-plan':
      return pickPlan(a === 'date-activity' ? d : ui.today);
    case 'pick-type':
      return edit('plans', '', { activityId: id, date: button.form.dataset.date });
    case 'new-plan-type': {
      const date = button.form.dataset.date;
      edit('activities');
      dialog.querySelector('form').dataset.createPlan = date;
      return;
    }
    case 'date-event':
      return edit('events', '', { month: month(d), day: day(d) });
    case 'date-cycle':
      return edit('cycles', '', { start: d });
    case 'check-in':
      return chooseLog(ui.today, true);
    case 'date-log':
    case 'choose-log':
      return chooseLog(a === 'date-log' ? d : ui.today);
    case 'direct-log':
      return edit('logs', '', { date: button.form.dataset.date });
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
      const choices = sortedActivities(state.data).filter(
        (item) => item.id !== id && (!ui.filter || !item.count),
      );
      if (!choices.length) return id ? toast('只有这一个候选活动') : edit('activities');
      return detail(choices[Math.floor(Math.random() * choices.length)].id, true);
    }
    case 'rate-activity': {
      const item = find('activities', id);
      modal(
        '修改共同兴趣值',
        `<div class="outing-head outing-detail">${outingArt(item.title)}<h2>${esc(item.title)}</h2></div>` +
          ratingEditor(item.score),
        btn('close', '取消') + submit('保存评分'),
        'interest',
      );
      dialog.querySelector('form').dataset.id = id;
      return;
    }
    case 'rate':
      return rate(button);
    case 'remove':
      return remove(button.form.dataset.form, id);
    case 'confirm-remove': {
      const kind = button.form.dataset.kind;
      const next = structuredClone(state);
      removeRecord(next.data, kind, id);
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
      return updater.check();
    case 'open-releases':
      return updater.openReleases();
    case 'download':
      return updater.download();
  }
}
document.addEventListener('click', (event) => {
  const target = event.target.closest('button[data-action]');
  if (!target || busy) return;
  action(target.dataset.action, target.dataset.id, target).catch(message);
});
bindRating(dialog);
dialog.addEventListener('close', () => {
  if (
    !dialog.open &&
    dialog.querySelector('form[data-form^="like-"],form[data-form^="pin-"],form[data-form="login-pin"]')
  )
    dialog.replaceChildren();
});
dialog.addEventListener('cancel', (event) => {
  if (busy && !dialog.classList.contains('cloud-review')) event.preventDefault();
  else if (pendingLikeEditor) {
    event.preventDefault();
    close();
  }
});
dialog.addEventListener('submit', async (event) => {
  if (!event.target.matches('form[data-form]')) return;
  event.preventDefault();
  if (busy) return;
  busy = true;
  try {
    await persist(event.target);
  } catch (error) {
    message(error.message === 'UNAUTHORIZED' ? failed(error) : error);
  } finally {
    busy = false;
  }
});
dialog.addEventListener('change', (event) => {
  const el = event.target;
  if (el.name === 'likePicture') {
    try {
      handbook.picture(el);
    } catch (error) {
      message(error);
    }
    return;
  }
  if (el.name === 'coverMonth') {
    const grid = el.form.querySelector('.small-grid');
    grid.innerHTML = coverGrid(state.data, el.value);
    grid.scrollTop = 0;
    library.paint(grid);
    return;
  }
  if (el.name === 'pictures') {
    try {
      selectFiles(el);
    } catch (e) {
      message(e);
    }
    return;
  }
  if (el.form?.dataset.form === 'logs' && ['activityId', 'planId'].includes(el.name)) {
    const form = el.form,
      fields = form.elements,
      data = state.data,
      id = form.dataset.id;
    if (el.name === 'activityId') {
      const parent = find('activities', el.value);
      form.querySelector('.plan-choice').innerHTML = planChoices(data, el.value, id, '');
      const heading = form.querySelector('.plan-parent b');
      if (heading) heading.textContent = parent?.title || '日记';
      const previous = form.dataset.defaultCompanions;
      const next = parent?.companions || '';
      if (!id && form.dataset.originalCompanions === previous) form.dataset.originalCompanions = next;
      if (!id && !form.dataset.selectedPlan && fields.companions.value === previous)
        fields.companions.value = next;
      form.dataset.defaultCompanions = next;
    }
    const chosen = fields.planId?.value || '',
      p = chosen && find('plans', chosen);
    form.querySelector('.plan-note').textContent = planDescription(data, chosen, id);
    if (!form.dataset.selectedPlan) {
      form.dataset.originalDate = fields.date.value;
      form.dataset.originalCompanions = fields.companions.value;
    }
    if (!id) {
      fields.date.value = p ? (p.date > ui.today ? ui.today : p.date) : form.dataset.originalDate;
      fields.companions.value = p ? p.companions : form.dataset.originalCompanions;
    }
    form.dataset.selectedPlan = chosen;
    form.querySelector('[type=submit]').textContent = p && !p.logId ? '保存并完成计划' : '保存';
    return;
  }
  if (!el.matches('form[data-form=events] select[name=month],form[data-form=events] select[name=calendar]'))
    return;
  const fields = el.form.elements;
  const max = fields.calendar.value === 'lunar' ? 30 : daysIn(2000, Number(fields.month.value));
  fields.day.innerHTML = options(max, Math.min(+fields.day.value, max), '日');
});
// Closing to the Windows tray or leaving via Android Back is an explicit exit.
window.cpLock = () => {
  if (!state?.actor || !state.locked?.[state.actor]) return;
  if (busy || dialog.dataset.cloudBusy) {
    setTimeout(window.cpLock, 200);
    return;
  }
  dropIdentity();
  void call('cloudLogout').catch(() => {});
};
window.cpBack = () => {
  if (dialog.open) {
    if (dialog.dataset.cloudBusy !== 'true' && (!busy || dialog.classList.contains('cloud-review'))) close();
    return true;
  }
  if (ui.section === 'logs' && ui.book.group !== null) {
    ui.book.group = null;
    render();
    return true;
  }
  if (ui.section !== 'home') {
    go('home');
    return true;
  }
  window.cpLock();
  return false;
};
async function start() {
  local = (await call('load')) || {};
  ui.activityView = local.activityView === 'compact' ? 'compact' : 'cards';
  ui.activityOrder = activityOrder(local.activityOrder);
  ui.activityAscending =
    typeof local.activityAscending === 'boolean' ? local.activityAscending : ui.activityOrder === 'name';
  state = fresh();
  state.actor = '';
  handbook.clear();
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
    let cached = '';
    if (local.cover?.url === config.url)
      try {
        cached = jpeg(local.cover.image);
      } catch {}
    root.innerHTML = loading(cached);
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
