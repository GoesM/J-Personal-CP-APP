import { sortedActivities, showDate, day, month, year, personName } from './model.mjs';
import { icon, ib, btn, esc, act, ideas, row } from './view.mjs';
import { stars } from './rating.mjs';
import { outingArt } from './outing-art.mjs';

export const byDate = (a, b) => a.date.localeCompare(b.date);
export const pendingFor = (data, id) =>
  data.plans.filter((p) => p.activityId === id && !p.logId).sort(byDate);
const dateLabel = (d, today) => (d === today ? '今天' : showDate(d, year(d) !== year(today)));
const activityTitle = (data, id) => data.activities.find((a) => a.id === id)?.title || '约会';

export function activityButtons(id) {
  return (
    btn('add-log', '记一次', 'NotebookPen', 'soft', id) +
    btn('plan-once', '计划一次', 'CalendarPlus', 'primary', id)
  );
}

function counter(count) {
  const tint = Math.round(96 - 24 * (1 - Math.exp(-count / 5)));
  return `<span class="outing-count" style="--tint:${tint}%">一起 ${count} 次</span>`;
}

const orderOptions = {
  score: ['喜爱程度', 'Star', '按两人共同打的星数', '高', '低'],
  count: ['打卡次数', 'CircleCheck', '按一起做过的次数，直接记录也计入', '多', '少'],
  pending: ['待完成计划数', 'CalendarDays', '包括已到期但还没打卡的计划', '多', '少'],
  name: ['活动名称', 'ALargeSmall', '中文按拼音，数字按大小', '后', '前'],
};

export function activityOrder(value) {
  return typeof value === 'string' && Object.hasOwn(orderOptions, value) ? value : 'score';
}
function direction(key, ascending) {
  const [, , , high, low] = orderOptions[key];
  return ascending ? '从' + low + '到' + high : '从' + high + '到' + low;
}
export function orderChoices(ui) {
  return (
    '<div class="order-choices">' +
    Object.entries(orderOptions)
      .map(([key, [label, symbol, note]]) => {
        const selected = key === ui.activityOrder;
        return `<button ${act('choose-order', key)} aria-pressed="${selected}">
      <span class="order-symbol">${icon(symbol, 20)}</span>
      <span class="fill"><b>${label}</b><small>${note}</small></span>${selected ? icon('Check', 20) : ''}
    </button>`;
      })
      .join('') +
    '</div>'
  );
}
function orderSwitch(ui) {
  const key = activityOrder(ui.activityOrder);
  const [label] = orderOptions[key];
  const directionText = direction(key, ui.activityAscending);
  const reverse = '切换为' + direction(key, !ui.activityAscending);
  const current = label + '，' + directionText;
  return `<div class="order-switch" role="group" aria-label="活动排序">
    <button ${act('activity-order')} aria-haspopup="dialog" aria-label="排序方式，${current}" title="${current}">${key === 'pending' ? '待完成数' : label}${icon('ChevronDown', 15)}</button>
    <button ${act('reverse-order')} aria-label="当前${directionText}，${reverse}" title="${reverse}">${icon(ui.activityAscending ? 'ArrowUp' : 'ArrowDown', 17)}</button>
  </div>`;
}

function compactRow(a, order) {
  const metric =
    order === 'pending'
      ? `<small class="pending-metric">待完成 ${a.pendingCount} 项</small>`
      : order === 'score'
        ? `<small class="score-metric" aria-label="${a.score} 星">${icon('Star', 12)}${a.score.toFixed(1)}</small>`
        : '';
  return `<div class="compact-row">
    <button class="activity-main" ${act('detail', a.id)}>${outingArt(a.title)}<span class="compact-name"><b>${esc(a.title)}</b>${metric}</span>${counter(a.count)}</button>
    ${ib('add-log', '记一次', 'NotebookPen', a.id)}${ib('plan-once', '计划一次', 'CalendarPlus', a.id)}
  </div>`;
}

// Plans and diaries carry dates independently of the activity type. Prefer the
// next scheduled outing to overdue plans and keep the latest dated memory.
function cardContext(pending, finished, today) {
  const context = new Map();
  function entry(id) {
    if (!context.has(id)) context.set(id, {});
    return context.get(id);
  }
  for (const p of pending) {
    const item = entry(p.activityId);
    if (!item.plan || item.plan.date < today) item.plan = p;
  }
  for (const { log } of finished) entry(log.activityId).last ??= log;
  return context;
}
function activityCard(a, today, order, { plan, last } = {}) {
  const pendingCount = a.pendingCount;
  const note = a.notes || plan?.notes || last?.diary;
  const withCompany = a.companions || '我们俩';
  const date = plan?.date || last?.date || '';
  const label = plan ? (date < today ? '到期' : '下次') : '上次';
  const cardDate = date && year(date) !== year(today) ? date.replaceAll('-', '/') : showDate(date);
  const when = date === today ? (plan ? '今天有约' : '今天已记录') : `${label} ${cardDate}`;
  const schedule =
    order === 'pending'
      ? `<span class="outing-when ${plan ? 'scheduled' : ''}">${icon('CalendarDays', 15)}待完成 ${pendingCount} 项${plan ? ' · ' + esc(when) : ''}</span>`
      : date
        ? `<span class="outing-when ${plan ? 'scheduled' : ''}">${icon(plan ? 'CalendarDays' : 'History', 15)}${esc(when)}${pendingCount > 1 ? ` · 另 ${pendingCount - 1} 次` : ''}</span>`
        : '';
  return `<article class="activity">
    <div class="outing-head">
      ${outingArt(a.title)}
      <div class="outing-title">
        <button class="activity-main" ${act('detail', a.id)} title="${esc(a.title)}">${esc(a.title)}</button>
        <button class="quick-score" ${act('rate-activity', a.id)} aria-label="修改${esc(a.title)}的共同兴趣值，当前 ${a.score} 星" title="修改共同兴趣值">${stars(a.score)}</button>
      </div>
      ${counter(a.count)}
      ${ib('activities', '编辑活动类型', 'Pencil', a.id)}
    </div>
    <div class="outing-meta"><span>${icon('Users', 15)}<span>${esc(withCompany)}</span></span>${schedule}</div>
    ${note ? `<p class="outing-note">${esc(note.slice(0, 140))}</p>` : ''}
    <footer>${activityButtons(a.id)}</footer>
  </article>`;
}

function viewSwitch(view) {
  return `<div class="view-switch" role="group" aria-label="活动视图">${[
    ['cards', '卡片', 'LayoutGrid'],
    ['compact', '紧凑', 'List'],
  ]
    .map(
      ([id, label, symbol]) =>
        `<button ${act('activity-view', id)} aria-pressed="${view === id}" aria-label="${label}" title="${label}视图">${icon(symbol, 16)}<span>${label}</span></button>`,
    )
    .join('')}</div>`;
}

// A completed outing is a diary with an activity, whether or not a plan preceded it.
export function completedOutings(data) {
  const linked = new Map(data.plans.filter((p) => p.logId).map((p) => [p.logId, p]));
  return data.logs
    .filter((log) => log.activityId)
    .reverse()
    .sort((a, b) => byDate(b, a))
    .map((log) => ({ log, plan: linked.get(log.id) }));
}

function outingRow(data, { plan, log }, today) {
  const item = log || plan;
  const date = item.date;
  const hint = log
    ? [plan ? '按计划完成' : '直接记录', personName(data.profile, log.author), log.diary || log.companions]
        .filter(Boolean)
        .join(' · ')
    : [date < today ? '已到期' : '', plan.companions || '只有我们俩', plan.notes].filter(Boolean).join(' · ');
  const stamp = date ? `${day(date)}<small>${month(date)} 月</small>` : icon('BookHeart', 21);
  return `<section class="plan-row">
    <button class="plan-info" ${plan ? act('plans', plan.id) : act('read-diary', log.id)}>
      <span class="plan-date">${stamp}</span>
      <span class="fill"><small>${date ? esc(dateLabel(date, today)) : '未填日期'}</small><b>${esc(activityTitle(data, item.activityId))}</b>
      <small>${esc(hint)}</small></span>
    </button>
    ${log ? btn('read-diary', '看日记', 'BookHeart', 'soft', log.id) : btn('fulfill', '记一次', 'NotebookPen', 'soft', plan.id)}
  </section>`;
}

export function activities(state, ui) {
  const data = state.data,
    all = sortedActivities(data, ui.activityOrder, ui.activityAscending);
  const pending = data.plans.filter((p) => !p.logId).sort(byDate);
  const finished = completedOutings(data);
  const tabs = ['活动类型', '待完成的计划', '打卡记录']
    .map(
      (label, i) =>
        `<button ${act('activity-tab', i)} aria-pressed="${ui.tab === i}" class="${ui.tab === i ? 'active' : ''}">${label}<small>${[all, pending, finished][i].length}</small></button>`,
    )
    .join('');
  const header = `<div class="tabs plan-tabs" role="group" aria-label="约会清单栏目">${tabs}</div>`;
  if (ui.tab) {
    const list = ui.tab === 1 ? pending.map((plan) => ({ plan })) : finished;
    return (
      header +
      `<div class="card plan-list">${
        list.map((entry) => outingRow(data, entry, ui.today)).join('') ||
        `<div class="empty">${icon('CalendarHeart', 34)}<h3>${ui.tab === 1 ? '暂无待完成的计划' : '还没有打卡记录'}</h3><p>${ui.tab === 1 ? '挑一个喜欢的活动，约好下一次见面。' : '直接「记一次」或完成一条计划，都能在这里看到。'}</p>${btn('activity-tab', '查看活动类型', 'Heart', 'soft', 0)}</div>`
      }</div>`
    );
  }
  if (!all.length)
    return (
      header +
      `<section class="card"><div class="empty">${icon('Heart', 34)}<h2>你们想一起做什么？</h2><p>先添加活动类型，再为每次约会定日期。</p>${btn('activities', '添加活动类型', 'Plus', 'soft')}</div>${ideas(6)}</section>`
    );
  const list = ui.filter ? all.filter((a) => !a.count) : all;
  const compact = ui.activityView === 'compact';
  const context = !compact && cardContext(pending, finished, ui.today);
  const tools = `<div class="activity-tools">
    ${orderSwitch(ui)}
    <button ${act('filter', ui.filter ? 0 : 1)} aria-label="${ui.filter ? '显示全部' : '只看没试过'}" title="${ui.filter ? '显示全部' : '只看没试过'}" aria-pressed="${!!ui.filter}">${icon('ListFilter', 17)}<span>${ui.filter ? '显示全部' : '<span>只看</span>没试过'}</span></button>
    <button ${act('draw')} aria-label="随机选" title="随机选" ${!list.length ? 'disabled' : ''}>${icon('Dices', 18)}<span>随机选</span></button>
    ${viewSwitch(compact ? 'compact' : 'cards')}
  </div>`;
  const toolbar = `<div class="outing-bar">${header}${tools}</div>`;
  if (!list.length)
    return (
      toolbar +
      `<section class="card empty"><h3>都已经尝试过了</h3>${btn('filter', '显示全部', null, 'soft', 0)}</section>`
    );
  if (compact)
    return (
      toolbar + `<div class="compact-list">${list.map((a) => compactRow(a, ui.activityOrder)).join('')}</div>`
    );
  return (
    toolbar +
    `<div class="activity-grid">${list.map((a) => activityCard(a, ui.today, ui.activityOrder, context.get(a.id))).join('')}</div>`
  );
}

export function planChoices(data, activityId, logId, selected) {
  const plans = data.plans
    .filter((p) => p.activityId === activityId && (!p.logId || p.logId === logId))
    .sort(byDate);
  if (!plans.length) return '';
  return `<label class="field">关联计划<select name="planId">
    <option value="">直接记录，不关联计划</option>
    ${plans.map((p) => `<option value="${esc(p.id)}" ${selected === p.id ? 'selected' : ''}>${esc([showDate(p.date, true), p.companions || '两个人', p.notes.slice(0, 30)].filter(Boolean).join(' · '))}</option>`).join('')}
  </select></label>`;
}

export function planDescription(data, id, logId) {
  const selected = id && data.plans.find((p) => p.id === id);
  const linked = logId && data.plans.find((p) => p.logId === logId);
  const warning = linked && linked.id !== id ? '保存后，原计划将回到「待完成的计划」。' : '';
  if (!selected) return warning;
  const status = selected.logId ? '这次计划已完成。' : '保存日记后会将这次计划标为已完成。';
  return [status, warning, selected.notes].filter(Boolean).join('\n');
}

export function syncPlanLink(data, log, chosen) {
  const old = data.plans.find((p) => p.logId === log.id);
  if (old && old.id !== chosen) old.logId = '';
  if (!chosen) return;
  const plan = data.plans.find((p) => p.id === chosen);
  if (!plan || plan.activityId !== log.activityId) throw Error('请重新选择该活动的计划。');
  if (plan.logId && plan.logId !== log.id) throw Error('这个计划已经完成，请打开已有日记。');
  plan.logId = log.id;
}

export function planDetail(data, p) {
  const log = p.logId && data.logs.find((l) => l.id === p.logId);
  return `<div class="plan-overview"><span>${icon('CalendarHeart', 18)} ${showDate(p.date, true)}</span>
    <h2>${esc(activityTitle(data, p.activityId))}</h2>
    <p>${esc(p.companions || '只有我们俩')}</p>
    ${p.notes ? `<div class="diary">${esc(p.notes)}</div>` : ''}</div>
    ${log ? row('read-diary', log.id, 'CircleCheck', 'mint', '已完成 · ' + (log.date ? showDate(log.date, true) : '日期未填'), log.diary || '查看这次记录') : ''}`;
}
