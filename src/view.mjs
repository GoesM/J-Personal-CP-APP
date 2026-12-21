import { bookPage, actorName } from './book.mjs';
import { iconPath, iconKey } from './mbti.mjs';
import {
  createElement,
  CalendarDays,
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
  CakeSlice,
} from 'lucide';
import {
  diff,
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
  logs: '回忆册',
  settings: '设置',
};
const navs = {
  home: 'House',
  calendar: 'CalendarDays',
  activities: 'Heart',
  logs: 'BookHeart',
  settings: 'Settings',
};
export const types = {
  events: ['CalendarHeart', 'violet', '纪念日'],
  activities: ['MapPin', 'blue', '计划'],
  photos: ['Camera', 'sky', '照片'],
  logs: ['BookHeart', 'mint', '回忆'],
  cycles: ['Droplets', 'rose', '经期'],
  predicted: ['Droplets', 'rose', '预计'],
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
  const { since, nameA, nameB } = data.profile;
  const nick = (s) => esc([...(s || '')].slice(0, 6).join('') + ([...(s || '')].length > 6 ? '…' : ''));
  const label = since
    ? `${nick(nameA || '我')} <i>${icon('Heart', 16)}</i> ${nick(nameB || '你')}`
    : '我们的故事';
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
    ...data.activities
      .filter((a) => a.plan && a.plan >= today)
      .map((a) => ({
        date: a.plan,
        html: row(
          'activities',
          a.id,
          'MapPin',
          'blue',
          a.title,
          showDate(a.plan) + ' · ' + (a.companions || '两人约会'),
          countdown(today, a.plan),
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
      ['activities', 'Heart', 'blue', '加心愿'],
      ['choose-log', 'NotebookPen', 'mint', '写回忆'],
    ]
      .map(([a, ic, t, l]) => `<button ${act(a)}>${badge(ic, t, 20)}${l}${icon('Plus', 16)}</button>`)
      .join('')}</div>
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
 ${acts.length ? row('detail', acts[0].id, 'Heart', 'blue', acts[0].title, `兴趣 ${acts[0].score} 分 · 一起做过 ${acts[0].count} 次`) : `<p>你们想一起做什么？</p>${ideas()}`}</section>
 </div></div>`
  );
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
  const body = Array.from({ length: cells }, (_, i) => {
    const d = move(from, i),
      entries = map.get(d) || [];
    const marks = [...new Set(entries.map((e) => e.type))];
    const sub = entries.find((e) => e.type === 'events');
    return `<button ${act(mini ? 'open-day' : 'date', d)} aria-label="${esc([d, ...entries.map((e) => e.title)].join(' '))}" class="cell ${month(d) !== m ? 'muted' : ''} ${today === d ? 'today' : ''} ${selected === d ? 'selected' : ''} ${marks.includes('cycles') ? 'recorded' : marks.includes('predicted') ? 'predicted' : ''}">
   <span>${day(d)}</span>${!mini && sub ? `<small>${esc(sub.title)}</small>` : ''}
   <i>${marks
     .filter((t) => !['cycles', 'predicted'].includes(t))
     .map((t) => `<em class="dot ${types[t][1]}"></em>`)
     .join('')}</i></button>`;
  }).join('');
  return `<div class="calendar ${mini ? 'mini' : ''}">${section(`${y} 年 ${m} 月`, `<div class="steps">${ib('prev', '上个月', 'ChevronLeft')}${btn('today', '今天', null, 'chip')}${ib('next', '下个月', 'ChevronRight')}</div>`)}
 <div class="grid">${Array.from('一二三四五六日', (s) => `<div>${s}</div>`).join('')}${body}</div>
 <div class="legend">${Object.values(types)
   .map(([, t, l]) => `<span><em class="dot ${t} ${l === '预计' ? 'hollow' : ''}"></em>${l}</span>`)
   .join('')}</div></div>`;
}
function datePanel(state, u) {
  const { selected: d, today } = u;
  const entries = monthMap(state.data, state.prefs, d, d, today).get(d) || [];
  return `<section class="card">${section(showDate(d) + ' · 周' + weekdays[weekday(d)], ib('day-add', '添加到这一天', 'Plus'))}
 ${
   entries
     .map((e) => {
       const [ic, t, l] = types[e.type];
       return row(
         e.type === 'predicted' ? 'cycle-page' : e.type === 'activities' ? 'detail' : e.type,
         e.id,
         ic,
         t,
         e.title,
         [l, when(e.n), e.diary || e.companions].filter(Boolean).join(' · '),
       );
     })
     .join('') || `<p>这一天还没有安排。</p>`
 }
 <div class="day-actions">${btn('date-activity', '约个活动', 'MapPin', 'soft')}${btn('date-event', '纪念日', 'Gift', 'soft')}${d <= today ? btn('date-cycle', '记经期', 'Droplets', 'soft') + btn('date-log', '写回忆', 'BookHeart', 'soft') : ''}</div></section>`;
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
export const hearts = (n) =>
  `<span class="hearts" aria-label="兴趣 ${n} 分">${Array.from({ length: 5 }, (_, i) => `<i class="${i < n ? 'lit' : ''}">${icon('Heart', 16)}</i>`).join('')}</span>`;
function activities(state, u) {
  const all = sortedActivities(state.data);
  const list = all.filter(
    (a) => u.filter === 0 || (u.filter === 1 && !a.count) || (u.filter === 2 && a.plan),
  );
  return `<div class="section tools"><div class="tabs">${['全部', '没试过', '已计划'].map((s, i) => btn('filter', s, null, u.filter === i ? 'active' : '', i)).join('')}</div>${btn('draw', '随机选', 'Dices', 'soft')}</div>
 ${
   all.length
     ? `<div class="helper">按共同兴趣从高到低排列 · 记录越多，蓝色越深</div><div class="activity-grid">${list
         .map(
           (
             a,
           ) => `<section class="card activity" style="--strength:${Math.round(92 - 43 * (1 - Math.exp(-a.count / 4)))}%">
 <button ${act('detail', a.id)}><span class="section"><span class="times">${a.count} 次</span>${hearts(a.score)}</span>
 <h2>${esc(a.title)}</h2><small>${icon('Users', 16)} ${esc(a.companions || '两个人')}</small>
 <small>${icon('CalendarDays', 16)} ${a.plan ? showDate(a.plan, true) : '还没定时间'}</small></button>
 <footer>${btn('activities', '编辑', 'Pencil', 'plain', a.id)}${btn('add-log', '记一次', 'Plus', 'soft', a.id)}</footer></section>`,
         )
         .join('')}</div>${!list.length ? empty('Heart', '没有符合条件的活动', '换个筛选条件试试') : ''}`
     : `<section class="card">${empty('Heart', '把下次想做的事记下来', '给每个想法打 1～5 分，最想做的会排在前面。', 'activities', '新建活动')}${ideas(6)}</section>`
 }`;
}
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
        `<button class="entry" ${act('logs', l.id)}><span class="stamp">${l.date ? day(l.date) : '—'}<small>${l.date ? '周' + weekdays[weekday(l.date)] : ''}</small></span><span class="fill"><b>${esc(a?.title || '日记')}</b><small>${esc(l.companions || '只有我们俩')}</small><span class="diary">${esc(l.diary)}</span></span>${icon('Pencil', 16)}</button>`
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
  return `<div class="columns"><section class="card">${section('我们俩')}
 ${row('identity', '', 'UserRound', 'blue', '本机使用者', actorName(state.actor) + ' · 点击切换')}
 ${row('audit', '', 'History', 'violet', '操作日志', '查看两个人的修改记录')}
 ${row('cover', '', 'Images', 'mint', '首页合照', '从相册选择，首页和加载页同步更新')}
 ${row('profile', '', 'Heart', 'blue', profile.since ? (profile.nameA || '我') + ' 和 ' + (profile.nameB || '你') : '设置两人资料', profile.since ? showDate(profile.since, true) + ' 在一起' : '昵称与恋爱起始日')}
 <button class="row mt-entry" ${act('mbti')}><img src="${iconPath(pair)}" alt=""><span class="fill"><b>情侣图标</b><small>${esc(description)}</small></span>${icon('ChevronRight', 16)}</button>
 ${row('preferences', '', 'Bell', 'violet', '每日提醒与周期设置', prefs.enabled ? prefs.time + ' · ' + (prefs.discreet ? '隐藏通知详情' : '显示通知详情') : '系统通知已关闭')}
 ${row('sync', '', 'Cloud', 'mint', '私人空间', (status === 'online' ? '已连接 · ' : '离线 · ') + url)}</section>
 <section class="card">${section('关于应用')}${row('updates', '', 'Download', 'blue', '检查更新', 'J人情侣APP · v' + APP_VERSION)}
 <p>两人资料、MBTI、纪念日、经期、约会、回忆册和操作日志保存在自己的服务器。所有已登录的设备都可以查看和修改。</p>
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
    activities: 'activities',
  }[current];
  const main = {
    home,
    calendar: calendarPage,
    activities,
    settings,
    logs: () => bookPage(state.data, u.book),
  };
  return `<aside><button ${act('mbti')} class="brand" title="更换情侣图标"><img src="${iconPath(state.data.mbti)}" alt="">J人情侣</button><nav>${Object.entries(
    names,
  )
    .map(([k, n]) => btn('go', n, navs[k], current === k ? 'active' : '', k))
    .join(
      '',
    )}</nav><div class="side-end">${btn('sync', online ? '私人空间' : '连接中断', online ? 'CircleCheck' : 'Cloud', 'plain')}<small>J人情侣APP · ${APP_VERSION}</small></div></aside>
 <main><header><div><h1>${names[current]}</h1><time>${showDate(today, true)} · 星期${weekdays[weekday(today)]}</time></div>
 <div>${ib('sync', '私人空间', online ? 'CircleCheck' : 'Cloud')}${ib('reminder-list', '今日提醒', 'Bell')}${action ? btn(action, '添加', 'Plus', 'primary') : ''}</div></header>
 ${!online ? btn('sync', '网络中断，当前显示上次读取的内容 · 重新连接', 'RefreshCw', 'cloud-banner') : canImport ? btn('sync', '发现本机旧版记录 · 查看导入选项', 'Cloud', 'cloud-banner') : ''}${main[current](state, u)}</main>`;
}
