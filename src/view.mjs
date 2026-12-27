import { likesPage } from './likes.mjs';
import { activities } from './plans.mjs';
import { bookPage, imageTile } from './book.mjs';
import { iconPath, iconKey } from './mbti.mjs';
import {
  createElement,
  CalendarDays,
  CalendarPlus,
  CalendarHeart,
  BookHeart,
  Heart,
  Cloud,
  CircleCheck,
  House,
  Settings,
  Plus,
  Pencil,
  Trash2,
  Check,
  X,
  ChevronRight,
  ChevronLeft,
  Droplets,
  Gift,
  MapPin,
  Users,
  Dices,
  Bell,
  Download,
  RefreshCw,
  NotebookPen,
  Cat,
  Coffee,
  Film,
  Camera,
  Music,
  TentTree,
  FolderHeart,
  UserRound,
  ImagePlus,
  Images,
  History,
  Star,
  LayoutGrid,
  List,
  ListFilter,
  LockKeyhole,
  KeyRound,
  ShieldCheck,
  HeartHandshake,
  Search,
  Pin,
  Tags,
  ChevronDown,
  ArrowUp,
  ArrowDown,
  ALargeSmall,
  Utensils,
  Shirt,
  Gamepad2,
  Ruler,
  HeartPulse,
  Flower2,
  TriangleAlert,
  ThumbsDown,
  Info,
  CakeSlice,
} from 'lucide';
import {
  diff,
  personName,
  move,
  day,
  month,
  year,
  iso,
  weekday,
  showDate,
  previousMonth,
  sortedActivities,
  eventsFrom,
  monthMap,
  cycleInfo,
  presets,
} from './model.mjs';
const icons = {
  CalendarDays,
  CalendarPlus,
  CalendarHeart,
  BookHeart,
  Heart,
  Cloud,
  CircleCheck,
  House,
  Settings,
  Plus,
  Pencil,
  Trash2,
  Check,
  X,
  ChevronRight,
  ChevronLeft,
  Droplets,
  Gift,
  MapPin,
  Users,
  Dices,
  Bell,
  Download,
  RefreshCw,
  NotebookPen,
  Cat,
  Coffee,
  Film,
  Camera,
  Music,
  TentTree,
  FolderHeart,
  UserRound,
  ImagePlus,
  Images,
  History,
  Star,
  LayoutGrid,
  List,
  ListFilter,
  LockKeyhole,
  KeyRound,
  ShieldCheck,
  HeartHandshake,
  Search,
  Pin,
  Tags,
  ChevronDown,
  ArrowUp,
  ArrowDown,
  ALargeSmall,
  Utensils,
  Shirt,
  Gamepad2,
  Ruler,
  HeartPulse,
  Flower2,
  TriangleAlert,
  ThumbsDown,
  Info,
  CakeSlice,
};
const cache = {};
export function icon(name, size = 20) {
  const key = name + size;
  if (!cache[key]) {
    const svg = createElement(icons[name]);
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('width', size);
    svg.setAttribute('height', size);
    svg.setAttribute('stroke-width', '1.85');
    cache[key] = svg.outerHTML;
  }
  return cache[key];
}
export const esc = (s = '') =>
  String(s).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
export const act = (action, id = '') => `type="button" data-action="${action}" data-id="${esc(id)}"`;
export const btn = (action, label, ic, cls = 'plain', id = '') =>
  `<button ${act(action, id)} class="${cls}">${ic ? icon(ic, 18) : ''}${esc(label)}</button>`;
export const ib = (action, label, ic, id = '') =>
  `<button ${act(action, id)} class="ib" title="${esc(label)}" aria-label="${esc(label)}">${icon(ic, 19)}</button>`;
export const weekdays = '日一二三四五六';
export const names = {
  home: '我们',
  calendar: '日历',
  activities: '约会清单',
  likes: '喜好',
  logs: '回忆册',
  settings: '设置',
};
const navs = {
  home: 'House',
  calendar: 'CalendarDays',
  activities: 'Heart',
  likes: 'HeartHandshake',
  logs: 'BookHeart',
  settings: 'Settings',
};
export const types = {
  events: ['Heart', 'violet', '纪念日'],
  plans: ['CalendarDays', 'blue', '计划'],
  photos: ['Camera', 'sky', '照片'],
  logs: ['BookHeart', 'mint', '日记'],
  cycles: ['Droplets', 'rose', '经期'],
  predicted: ['Droplets', 'rose', '预计经期'],
};
export const badge = (ic, color = 'blue', size = 21) =>
  `<span class="badge ${color}">${icon(ic, size)}</span>`;
export function row(action, id, ic, tint, title, detail, end = '') {
  return `<button ${act(action, id)} class="row">${badge(ic, tint)}<span class="fill"><b>${esc(title)}</b>${detail ? `<small>${esc(detail)}</small>` : ''}</span>${end || icon('ChevronRight', 16)}</button>`;
}
const empty = (ic, title, text, action, label) =>
  `<div class="empty">${badge(ic, 'blue', 27)}<b>${title}</b><small>${text}</small>${action ? btn(action, label, 'Plus', 'soft') : ''}</div>`;
const section = (title, more = '') => `<div class="section"><h2>${title}</h2>${more}</div>`;
const countdown = (today, date) => {
  const n = diff(today, date);
  return `<span class="countdown ${n < 1 ? 'now' : ''}">${n === 0 ? '今天' : n === 1 ? '明天' : n < 0 ? '已过 ' + -n + ' 天' : `还有 <strong>${n}</strong> 天`}</span>`;
};
export const when = (n) => (n ? `第 ${n} 次` : '');
const eventRow = (e, today) =>
  row(
    'events',
    e.id,
    /生日/.test(e.title) ? 'CakeSlice' : 'Gift',
    'violet',
    e.title,
    [
      showDate(e.date, year(e.date) !== year(today)),
      when(e.n),
      e.lunar ? '农历' : '',
      e.remind ? '' : '已静音',
    ]
      .filter(Boolean)
      .join(' · '),
    countdown(today, e.date),
  );
export function presetBar(data) {
  const choices = presets
    .map(([name], i) =>
      data.events.some((e) => e.title === name) ? '' : btn('preset', name, null, 'chip', i),
    )
    .join('');
  return choices ? `<div class="chips">${choices}</div>` : '';
}
export function hero(data, today) {
  const { since } = data.profile;
  const nick = (s) => esc([...(s || '')].slice(0, 6).join('') + ([...(s || '')].length > 6 ? '…' : ''));
  const label = `${nick(personName(data.profile, 'male'))} <i>${icon('Heart', 16)}</i> ${nick(personName(data.profile, 'female'))}`;
  return `<section class="hero">${data.coverId ? `<img class="cover-art" data-media="${esc(data.coverId)}" data-full alt="首页合照">` : placeholder()}<div class="story"><button class="pair" ${act('profile')}>${label}${icon('Pencil', 14)}</button>
 ${
   since
     ? `<h1>在一起 <strong>${diff(since, today) + 1}</strong> 天</h1><span>${icon('CalendarHeart', 16)} 从 ${showDate(since, true)} 开始</span>`
     : `<h1>相遇的那一天</h1>${btn('profile', '设置在一起的日子', 'Heart', 'primary')}`
 }</div><button class="cover-button" ${act('cover')}>${icon('Camera', 16)}${data.coverId ? '更换合照' : '选择合照'}</button></section>`;
}
function home(state, u) {
  const { data, prefs } = state,
    { today } = u;
  const ev = eventsFrom(data, today),
    c = cycleInfo(data.cycles, prefs);
  const upcoming = [
    ...ev.map((e) => ({ date: e.date, html: eventRow(e, today) })),
    ...data.plans
      .filter((p) => !p.logId && p.date >= today)
      .map((p) => ({
        date: p.date,
        html: row(
          'plans',
          p.id,
          'MapPin',
          'blue',
          data.activities.find((a) => a.id === p.activityId)?.title || '约会',
          showDate(p.date) + ' · ' + (p.companions || '两人约会'),
          countdown(today, p.date),
        ),
      })),
  ];
  if (c)
    upcoming.push({
      date: c.start,
      html: row(
        'cycle-page',
        '',
        'Droplets',
        'rose',
        '预计下次经期',
        showDate(c.start) + ' · 仅供参考',
        countdown(today, c.start),
      ),
    });
  upcoming.sort((a, b) => a.date.localeCompare(b.date));
  const due = ev.filter((e) => e.remind && today >= previousMonth(e.date)).length;
  const acts = sortedActivities(data);
  return (
    hero(data, today) +
    `<div class="shortcuts">${[
      ['events', 'CalendarHeart', 'violet', '加纪念日'],
      ['cycles', 'Droplets', 'rose', '记经期'],
      ['activities', 'Heart', 'blue', '加活动'],
      ['choose-log', 'NotebookPen', 'mint', '写回忆'],
    ]
      .map(([a, ic, t, l]) => `<button ${act(a)}>${badge(ic, t, 20)}${l}${icon('Plus', 16)}</button>`)
      .join('')}</div>
 <button class="likes-home" ${act('open-likes')}><span>${icon('HeartHandshake', 23)}</span><b>喜好手册</b><small>看看我们喜欢什么</small>${icon('ChevronRight', 17)}</button>
 <div class="columns">
 <div class="card">${calendar(state, u, true)}</div>
 <div class="stack"><section class="card upcoming">
 ${section('即将到来', btn('event-page', '纪念日', 'ChevronRight', 'link reverse'))}
 ${due ? `<div class="mini-info">${icon('Bell', 15)} ${due} 个纪念日进入提醒期${prefs.enabled ? '' : btn('preferences', '开启通知', null, 'link')}</div>` : ''}
 ${
   upcoming.length
     ? upcoming
         .slice(0, 4)
         .map((a) => a.html)
         .join('')
     : `<p>选个节日，开始第一次倒数</p>${presetBar(data)}`
 }
 </section>
 <section class="card">${section('约会灵感', acts.length ? btn('draw', '随机选', 'Dices', 'link') : btn('go', '全部', 'ChevronRight', 'link reverse', 'activities'))}
 ${acts.length ? row('detail', acts[0].id, 'Heart', 'blue', acts[0].title, `兴趣 ${acts[0].score} 星 · 一起做过 ${acts[0].count} 次`) : `<p>你们想一起做什么？</p>${ideas()}`}</section>
 </div></div>`
  );
}
// Give room to one readable symbol per date. The order is independent
// of the number of photos or diaries, so an anniversary is never buried.
const markerTypes = ['events', 'plans', 'logs', 'photos'];
const cycleType = (entries) => entries?.find((e) => e.type === 'cycles' || e.type === 'predicted');
function dayMark(items) {
  if (!items.length) return '';
  const first = items[0];
  const [symbol, , label] = types[first.type];
  const caption =
    (first.type === 'events' || first.type === 'plans') && first.title && [...first.title].length <= 4
      ? first.title
      : label;
  const extra = items.length - 1;
  return `<span aria-hidden="true" class="day-mark" data-kind="${first.type}">
    ${icon(symbol, 14)}<span class="day-caption">${esc(caption)}</span>
    ${extra ? `<b class="day-more">${extra > 99 ? '99+' : '+' + extra}</b>` : ''}
  </span>`;
}
function calendarKey(mini, filter) {
  const keys = [...markerTypes, 'cycles', 'predicted'];
  const elements = keys
    .map((kind) => {
      const [symbol, , label] = types[kind];
      const glyph = markerTypes.includes(kind) ? icon(symbol, 15) : '<i aria-hidden="true"></i>';
      if (mini) return `<span data-kind="${kind}">${glyph}${label}</span>`;
      const active = filter === kind;
      const tip = active ? '显示全部标记' : '月历只标出' + label;
      return `<button ${act('calendar-mark', kind)} data-kind="${kind}" aria-pressed="${active}" title="${tip}" aria-label="${label}，${tip}">${glyph}${label}</button>`;
    })
    .join('');
  return `<div class="calendar-key" role="group" aria-label="${mini ? '月历图例' : '筛选月历标记，再点一次显示全部'}">${elements}</div>`;
}

function calendar(state, u, mini) {
  const { data, prefs } = state,
    { selected, today } = u;
  const y = year(selected),
    m = month(selected),
    first = iso(y, m, 1);
  const from = move(first, -((weekday(first) + 6) % 7)),
    cells = diff(from, iso(y, m + 1, 1)) > 35 ? 42 : 35,
    to = move(from, cells - 1);
  const map = monthMap(data, prefs, from, to, today);
  const filter = !mini && u.calendarMark;
  const body = Array.from({ length: cells }, (_, i) => {
    const d = move(from, i),
      entries = map.get(d) || [];
    const cycle = cycleType(entries);
    const showCycle = cycle && (!filter || filter === cycle.type);
    const connects = (offset) => {
      const other = cycleType(map.get(move(d, offset)));
      return other?.id === cycle.id && other?.type === cycle.type;
    };
    const items = entries.filter((e) => markerTypes.includes(e.type) && (!filter || filter === e.type));
    const classes = [
      'cell',
      month(d) !== m && 'muted',
      today === d && 'today',
      selected === d && 'selected',
      showCycle && (cycle.type === 'cycles' ? 'recorded' : 'predicted'),
      showCycle && i % 7 !== 0 && connects(-1) && 'continues-left',
      showCycle && i % 7 !== 6 && connects(1) && 'continues-right',
    ]
      .filter(Boolean)
      .join(' ');
    const titles = entries.filter((e) => e.type !== 'photos').map((e) => e.title);
    const photos = entries.length - titles.length;
    if (photos) titles.push(photos + ' 张照片');
    const title = esc([showDate(d, true), ...titles].join(' · '));
    return `<button ${act(mini ? 'open-day' : 'date', d)} class="${classes}" aria-label="${title}" title="${title}" aria-pressed="${selected === d}" ${today === d ? 'aria-current="date"' : ''}>
      <span class="day-number"><b>${day(d)}</b></span>${dayMark(items)}
    </button>`;
  }).join('');
  const reset = filter
    ? `<button class="reset-mark" ${act('clear-mark', filter)} aria-label="清除月历筛选">${types[filter][2]}${icon('X', 13)}</button>`
    : '';
  return `<div class="calendar ${mini ? 'mini' : ''}">${section(`${y} 年 ${m} 月`, `${reset}<div class="steps">${ib('prev', '上个月', 'ChevronLeft')}${btn('today', '今天', null, 'chip')}${ib('next', '下个月', 'ChevronRight')}</div>`)}
 <div class="grid">${Array.from('一二三四五六日', (s) => `<div>${s}</div>`).join('')}${body}</div>
 ${calendarKey(mini, filter)}</div>`;
}
function datePanel(state, u) {
  const { selected: d, today } = u;
  const entries = monthMap(state.data, state.prefs, d, d, today).get(d) || [];
  const photos = entries.filter((e) => e.type === 'photos').reverse();
  const lines = entries
    .filter((e) => e.type !== 'photos')
    .map((e) => {
      const [ic, t, label] = types[e.type];
      const detail =
        e.type === 'cycles'
          ? e.end
            ? showDate(e.start) + ' – ' + showDate(e.end)
            : '结束日期待补充'
          : e.type === 'predicted'
            ? '根据周期推算，仅供参考'
            : [label, when(e.n), e.diary || e.notes || e.companions].filter(Boolean).join(' · ');
      return row(
        e.type === 'predicted' ? 'cycle-page' : e.type === 'logs' ? 'read-diary' : e.type,
        e.id,
        ic,
        t,
        e.title,
        detail,
      );
    })
    .join('');
  const gallery = photos.length
    ? `<div class="day-gallery">
    <small>${icon('Camera', 15)} 当天照片 · ${photos.length} 张</small>
    <div>${photos.map((p) => imageTile(state.data, p)).join('')}</div>
  </div>`
    : '';
  return `<section class="card day-panel">${section(showDate(d) + ' · 周' + weekdays[weekday(d)], ib('day-add', '添加到这一天', 'Plus'))}
 ${lines || gallery ? lines + gallery : '<p>这一天还没有安排。</p>'}
 <div class="day-actions">${btn('date-activity', '计划一次', 'MapPin', 'soft')}${btn('date-event', '纪念日', 'Gift', 'soft')}${d <= today ? btn('date-cycle', '记经期', 'Droplets', 'soft') + btn('date-log', '写回忆', 'BookHeart', 'soft') : ''}</div></section>`;
}
function calendarPage(state, u) {
  const { data, prefs } = state,
    { today, tab } = u;
  const header = `<div class="tabs">${['月历', '纪念日', '经期'].map((s, i) => btn('tab', s, null, tab === i ? 'active' : '', i)).join('')}</div>`;
  if (tab === 1) {
    const dates = eventsFrom(data, today);
    return (
      header +
      `<div class="columns"><section class="card">${section('每年的重要日子', btn('events', '添加', 'Plus', 'primary'))}
 ${dates.length ? dates.map((e) => eventRow(e, today)).join('') : empty('CalendarHeart', '从一个纪念日开始', '可自定义公历或农历日期')}
 </section><section class="card">${section('常用节日')}${presetBar(data) || '<p>已添加全部常用节日</p>'}
 ${data.profile.since ? '' : btn('profile', '设置在一起的日子', 'Heart', 'soft')}<p>从在一起的那天起计数。每个节日都能单独选择，提前一个月开始每天提醒。</p>${btn('preferences', prefs.enabled ? '提醒时间 · ' + prefs.time : '开启系统通知', 'Bell', 'soft')}</section></div>`
    );
  }
  if (tab === 2) {
    const c = cycleInfo(data.cycles, prefs);
    return (
      header +
      `<div class="columns"><section class="card">${section('经期记录', btn('cycles', '记一次', 'Plus', 'primary'))}
 ${
   [...data.cycles]
     .sort((a, b) => b.start.localeCompare(a.start))
     .map((r) =>
       row(
         'cycles',
         r.id,
         'Droplets',
         'rose',
         showDate(r.start, true) + ' 起',
         r.end
           ? '至 ' + showDate(r.end, true) + ' · 共 ' + (diff(r.start, r.end) + 1) + ' 天'
           : '结束日期待补充',
       ),
     )
     .join('') || empty('Droplets', '还没有记录', '填写最近一次开始日期，就能看到下次预计时间。')
 }</section>
 <section class="card">${section('下一次预测', ib('preferences', '周期与提醒设置', 'Settings'))}
 ${c ? `<h3>${showDate(c.start)} – ${showDate(c.end)}</h3><p>${c.count ? '按最近 ' + c.count + ' 个有效间隔平均计算' : '使用设定的周期长度'}，约 ${c.interval} 天一个周期。预计日期仅供参考。</p>` : '<p>记录后，月历会区分实际日期和预期日期。</p>'}
 ${btn('preferences', '提前 ' + prefs.lead + ' 天 · ' + (prefs.enabled ? prefs.time : '通知已关闭'), 'Bell', 'soft')}
 <p>经期记录保存在私人空间。所有已登录的设备都能查看。</p></section></div>`
    );
  }
  return (
    header +
    `<div class="columns wide"><section class="card">${calendar(state, u, false)}</section><div class="stack">${datePanel(state, u)}
 <section class="card">${section('本月纪念日', ib('event-page', '所有纪念日', 'ChevronRight'))}${
   eventsFrom(data, iso(year(u.selected), month(u.selected), 1))
     .filter((e) => e.date.slice(0, 7) === u.selected.slice(0, 7))
     .map((e) => eventRow(e, today))
     .join('') || '<p>本月暂时没有纪念日。</p>'
 }</section></div></div>`
  );
}
const suggestions = [
  ['Cat', '去猫咖'],
  ['Film', '看电影'],
  ['TentTree', '去露营'],
  ['Coffee', '探店喝咖啡'],
  ['Music', '听一场演唱会'],
  ['Camera', '拍双人照'],
];
export const ideas = (limit = 3) =>
  `<div class="chips">${suggestions
    .slice(0, limit)
    .map(([ic, label]) => btn('idea', label, ic, 'chip', label))
    .join('')}</div>`;
export function logList(data, activityId = '') {
  let group = null;
  return data.logs
    .filter((l) => !activityId || l.activityId === activityId)
    .sort((a, b) => b.date.localeCompare(a.date))
    .map((l) => {
      const ym = l.date.slice(0, 7),
        a = data.activities.find((a) => a.id === l.activityId);
      const title =
        group !== ym ? (!ym ? '<h3>未填日期</h3>' : `<h3>${year(l.date)} 年 ${month(l.date)} 月</h3>`) : '';
      group = ym;
      return (
        title +
        `<button class="entry" ${act('read-diary', l.id)}><span class="stamp">${l.date ? day(l.date) : '—'}<small>${l.date ? '周' + weekdays[weekday(l.date)] : ''}</small></span><span class="fill"><b>${esc(a?.title || '日记')}${data.plans.some((p) => p.logId === l.id) ? ' · 计划已完成' : ''}</b><small>${esc(l.companions || '只有我们俩')}</small><span class="diary">${esc(l.diary)}</span></span>${icon('ChevronRight', 16)}</button>`
      );
    })
    .join('');
}
function settings(state) {
  const { data, url, status, prefs } = state,
    { profile } = data;
  const pair = data.mbti;
  const description = !pair
    ? '请先更新私人空间服务'
    : iconKey(pair)
      ? pair.male + ' × ' + pair.female + ' · 已配对'
      : pair.male || pair.female
        ? (pair.male || '未选') + ' × ' + (pair.female || '未选') + ' · 默认爱心'
        : '选择两人的 MBTI · 默认爱心';
  const male = personName(profile, 'male'),
    female = personName(profile, 'female');
  return `<div class="columns settings-grid"><section class="card">${section('我们俩')}
  <button class="couple-profile" ${act('profile')}>
    <small>两人资料 ${icon('Pencil', 14)}</small>
    <b><span>${esc(male)}</span>${icon('Heart', 20)}<span>${esc(female)}</span></b>
    <small>${profile.since ? showDate(profile.since, true) + ' 在一起' : '设置姓名、爱称和恋爱起始日'}</small>
  </button>
  ${row('identity', '', 'UserRound', 'blue', '本机使用者', personName(profile, state.actor) + ' · 点击切换')}
  ${row('pin-settings', '', 'KeyRound', 'violet', '身份密码', state.locked?.[state.actor] ? '已设置 · 修改或关闭' : '未设置 · 保护我的私密喜好')}
  ${state.locked?.[state.actor] ? row('lock-actor', '', 'LockKeyhole', 'blue', '立即锁定', '保留设备连接，重新验证身份') : ''}
  ${row('cover', '', 'Images', 'mint', '首页合照', '从相册选择，首页和加载页同步更新')}
 <button class="row mt-entry" ${act('mbti')}><img src="${iconPath(pair)}" alt=""><span class="fill"><b>情侣图标</b><small>${esc(description)}</small></span>${icon('ChevronRight', 16)}</button>
 </section><section class="card">${section('管理与提醒')}
 ${row('audit', '', 'History', 'violet', '操作日志', '查看两个人的修改记录')}
 ${row('preferences', '', 'Bell', 'violet', '每日提醒与周期设置', prefs.enabled ? prefs.time + ' · ' + (prefs.discreet ? '隐藏通知详情' : '显示通知详情') : '系统通知已关闭')}
 ${row('sync', '', 'Cloud', 'mint', '私人空间', (status === 'online' ? '已连接 · ' : '离线 · ') + url)}
 ${row('updates', '', 'Download', 'blue', '检查更新', 'J人情侣APP · v' + APP_VERSION)}
 <p>两人资料、日历、回忆册和共享喜好由两人共同维护。私密喜好仅记录者验证身份后可见。</p>
 <p>本机保存使用者选择、提醒偏好、加密的登录凭据和一张加载页合照缩略图。</p></section></div>`;
}
const placeholder = () => '<div class="cover-placeholder"><span>' + icon('Images', 46) + '</span></div>';
export function loading(cover) {
  return (
    '<div class="entrance"><section><div class="snow-scene">' +
    (cover ? '<img class="cached-cover" src="' + esc(cover) + '" alt="首页合照">' : placeholder()) +
    '</div><div class="invitation"><div class="app-sign" role="status"><img src="icon.svg" alt="">正在连接私人空间…</div></div></section></div>'
  );
}
export function welcome({ url, status }, hasLegacy) {
  const description =
    status === 'unauthorized'
      ? '这台设备的授权已失效。请先退出，再用新的设备码登录。'
      : url
        ? '暂时连不上服务器。请检查网络，或打开私人空间重新连接。'
        : '用服务器地址和设备码登录，一起收藏纪念日、约会和小日记。';
  return (
    '<div class="entrance"><section><div class="snow-scene">' +
    placeholder() +
    '</div><div class="invitation"><div class="app-sign"><img src="icon.svg" alt="">J人情侣</div><h1>我们的私人空间</h1><p>' +
    description +
    '</p>' +
    (hasLegacy ? '<small>旧版记录仍在本机，登录后可确认导入。</small>' : '') +
    btn('sync', url ? '管理私人空间' : '连接私人空间', 'Cloud', 'primary') +
    btn('updates', '检查更新 · v' + APP_VERSION, 'Download', 'link') +
    '</div></section></div>'
  );
}
export function page(state, u, canImport) {
  const online = state.status === 'online';
  const { section: current, today } = u;
  const action = {
    home: 'add',
    calendar: ['day-add', 'events', 'cycles'][u.tab],
    likes: 'like-new',
    activities: ['activities', 'pick-plan', 'check-in'][u.tab],
  }[current];
  const main = {
    home,
    calendar: calendarPage,
    activities,
    likes: likesPage,
    settings,
    logs: () => bookPage(state.data, u.book),
  };
  return `<aside><button ${act('mbti')} class="brand" title="更换情侣图标"><img src="${iconPath(state.data.mbti)}" alt="">J人情侣</button><nav>${Object.entries(
    names,
  )
    .map(([k, n]) =>
      btn(
        'go',
        n,
        navs[k],
        current === k ||
          (k === 'home' && current === 'likes' && window.matchMedia('(max-width:800px)').matches)
          ? 'active'
          : '',
        k,
      ),
    )
    .join(
      '',
    )}</nav><div class="side-end">${btn('sync', online ? '私人空间' : '连接中断', online ? 'CircleCheck' : 'Cloud', 'plain')}<small>J人情侣APP · ${APP_VERSION}</small></div></aside>
 <main><header><div><h1>${current === 'likes' ? '喜好手册' : names[current]}</h1><time><span class="year-prefix">${year(today)}年</span>${showDate(today)} · 星期${weekdays[weekday(today)]}</time></div>
 <div>${ib('sync', '私人空间', online ? 'CircleCheck' : 'Cloud')}${ib('reminder-list', '今日提醒', 'Bell')}${action ? btn(action, current === 'activities' ? ['新建类型', '计划一次', '记一次'][u.tab] : '添加', 'Plus', 'primary') : ''}</div></header>
 ${!online ? btn('sync', '网络中断，当前显示上次读取的内容 · 重新连接', 'RefreshCw', 'cloud-banner') : canImport ? btn('sync', '发现本机旧版记录 · 查看导入选项', 'Cloud', 'cloud-banner') : ''}${main[current](state, u)}</main>`;
}
