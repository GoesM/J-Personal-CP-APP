import { sortedActivities, showDate, day, month, year, personName } from './model.mjs';
import { icon, ib, btn, esc, act, hearts, ideas, row } from './view.mjs';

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

function activityCard(a, count) {
  return `<section class="card activity" style="--strength:${Math.round(92 - 43 * (1 - Math.exp(-a.count / 4)))}%">
  <div class="section"><div class="interest">${hearts(a.score)}</div>${ib('activities', '编辑活动类型', 'Pencil', a.id)}</div>
  <button class="activity-main" ${act('detail', a.id)}><h2>${esc(a.title)}${icon('ChevronRight', 17)}</h2>
    <small>${icon('Users', 16)} ${esc(a.companions || '两个人')}</small>
    <span class="activity-stats"><span class="times">一起做过 ${a.count} 次</span>${count ? `<span>${count} 个待实现</span>` : ''}</span>
  </button>
  <footer>${activityButtons(a.id)}</footer></section>`;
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
    all = sortedActivities(data);
  const counts = new Map();
  const pending = data.plans.filter((p) => !p.logId).sort(byDate);
  for (const p of pending) counts.set(p.activityId, (counts.get(p.activityId) || 0) + 1);
  const finished = completedOutings(data);
  const tabs = ['活动类型', '待实现', '已实现']
    .map(
      (label, i) =>
        `<button ${act('activity-tab', i)} aria-pressed="${ui.tab === i}" class="${ui.tab === i ? 'active' : ''}">${label}<small>${[all, pending, finished][i].length}</small></button>`,
    )
    .join('');
  const header = `<div class="tabs plan-tabs">${tabs}</div>`;
  if (ui.tab) {
    const list = ui.tab === 1 ? pending.map((plan) => ({ plan })) : finished;
    return (
      header +
      `<div class="card plan-list">${
        list.map((entry) => outingRow(data, entry, ui.today)).join('') ||
        `<div class="empty">${icon('CalendarHeart', 34)}<h3>${ui.tab === 1 ? '还没有待实现的计划' : '还没有约会记录'}</h3><p>${ui.tab === 1 ? '挑一个喜欢的活动，约好下一次见面。' : '直接「记一次」或完成一条计划，都能在这里看到。'}</p>${btn('activity-tab', '查看活动类型', 'Heart', 'soft', 0)}</div>`
      }</div>`
    );
  }
  if (!all.length)
    return (
      header +
      `<section class="card"><div class="empty">${icon('Heart', 34)}<h2>你们想一起做什么？</h2><p>先添加活动类型，再为每次约会定日期。</p>${btn('activities', '添加活动类型', 'Plus', 'soft')}</div>${ideas(6)}</section>`
    );
  const list = ui.filter ? all.filter((a) => !a.count) : all;
  return (
    header +
    `<div class="section activity-tools"><small>按共同兴趣排序</small><div>${btn('filter', ui.filter ? '显示全部' : '只看没试过', null, ui.filter ? 'soft' : 'link', ui.filter ? 0 : 1)}${btn('draw', '随机选', 'Dices', 'soft')}</div></div>
    <div class="activity-grid">${list.map((a) => activityCard(a, counts.get(a.id))).join('') || '<section class="card"><h3>都已经尝试过了</h3><p>点「显示全部」再挑一次吧。</p></section>'}</div>`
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
  const warning = linked && linked.id !== id ? '保存后，原计划将回到「待实现」。' : '';
  if (!selected) return warning;
  const status = selected.logId ? '这次计划已实现。' : '保存日记后会将这次计划标为已实现。';
  return [status, warning, selected.notes].filter(Boolean).join('\n');
}

export function syncPlanLink(data, log, chosen) {
  const old = data.plans.find((p) => p.logId === log.id);
  if (old && old.id !== chosen) old.logId = '';
  if (!chosen) return;
  const plan = data.plans.find((p) => p.id === chosen);
  if (!plan || plan.activityId !== log.activityId) throw Error('请重新选择该活动的计划。');
  if (plan.logId && plan.logId !== log.id) throw Error('这个计划已经实现，请打开已有日记。');
  plan.logId = log.id;
}

export function planDetail(data, p) {
  const log = p.logId && data.logs.find((l) => l.id === p.logId);
  return `<div class="plan-overview"><span>${icon('CalendarHeart', 18)} ${showDate(p.date, true)}</span>
    <h2>${esc(activityTitle(data, p.activityId))}</h2>
    <p>${esc(p.companions || '只有我们俩')}</p>
    ${p.notes ? `<div class="diary">${esc(p.notes)}</div>` : ''}</div>
    ${log ? row('read-diary', log.id, 'CircleCheck', 'mint', '已实现 · ' + (log.date ? showDate(log.date, true) : '日期未填'), log.diary || '查看这次记录') : ''}`;
}
