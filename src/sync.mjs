import { isType } from './mbti.mjs';
// Keep the sync document separate from local preferences, credentials and the
// common ancestor. Reject unknown fields rather than publishing them by mistake.
const text = (v) => typeof v === 'string';
const title = (v) => text(v) && Boolean(v.trim());
const identifier = (v) => title(v) && v.length <= 128 && !/[\u0000-\u001f]/.test(v);
const flag = (v) => typeof v === 'boolean';
const integer = (v, min, max) => Number.isInteger(v) && min <= v && v <= max;
const score = (v) => integer(v, 1, 5);
function date(v) {
  if (!text(v) || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(v + 'T00:00:00Z');
  return Number.isFinite(d.valueOf()) && d.toISOString().slice(0, 10) === v;
}
const optionalDate = (v) => v === '' || date(v);
const byStart = (a, b) => a.start.localeCompare(b.start);
const endOf = (cycle) => cycle.end || cycle.start;
const shape = {
  mbti: { male: isType, female: isType },
  profile: { nameA: text, nameB: text, since: optionalDate },
  events: {
    id: identifier,
    title,
    month: (v) => integer(v, 1, 12),
    day: (v) => integer(v, 1, 31),
    lunar: flag,
    remind: flag,
  },
  activities: { id: identifier, title, score, companions: text, plan: optionalDate, notes: text },
  logs: { id: identifier, activityId: identifier, date, diary: text, companions: text },
  cycles: { id: identifier, start: date, end: optionalDate },
};
const lists = ['events', 'activities', 'logs', 'cycles'];
const empty = () => ({ version: 1, profile: {}, events: [], activities: [], logs: [], cycles: [] });
const has = (value, field) => Object.prototype.hasOwnProperty.call(value, field);
const plain = (v) =>
  v != null &&
  typeof v === 'object' &&
  !Array.isArray(v) &&
  [Object.prototype, null].includes(Object.getPrototypeOf(v));
function check(condition) {
  if (!condition) throw Error('情侣数据格式不完整或版本不兼容。请检查文件后重新同步。');
}
function checkFields(kind, row) {
  const fields = shape[kind];
  check(plain(row) && Object.keys(row).length === Object.keys(fields).length);
  for (const [key, valid] of Object.entries(fields)) {
    check(has(row, key) && valid(row[key]));
  }
  if (kind === 'events') {
    const maxDay = row.lunar ? 30 : new Date(Date.UTC(2000, row.month, 0)).getUTCDate();
    check(row.day <= maxDay);
  }
  if (kind === 'cycles') check(!row.end || row.end >= row.start);
}
export function validate(data) {
  check(
    plain(data) &&
      data.version === 1 &&
      Object.keys(data).length === Object.keys(empty()).length + Number(has(data, 'mbti')) &&
      Object.keys(empty()).every((key) => has(data, key)),
  );
  if (has(data, 'mbti')) checkFields('mbti', data.mbti);
  check(plain(data.profile));
  if (Object.keys(data.profile).length) checkFields('profile', data.profile);
  const ids = {};
  for (const kind of lists) {
    check(Array.isArray(data[kind]));
    ids[kind] = new Set();
    for (const row of data[kind]) {
      checkFields(kind, row);
      check(!ids[kind].has(row.id));
      ids[kind].add(row.id);
      if (kind === 'logs') check(ids.activities.has(row.activityId));
    }
  }
  const ordered = [...data.cycles].sort(byStart);
  if (ordered.some((cycle, i) => i && cycle.start <= endOf(ordered[i - 1]))) {
    throw Error('同一份数据中有经期日期重叠，请先核对记录。');
  }
  return data;
}

function equal(a, b) {
  if (a === b) return true;
  if (a == null || b == null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => has(b, key) && equal(a[key], b[key]));
}
const labels = {
  mbti: '情侣图标',
  male: '男生 MBTI · 左侧',
  female: '女生 MBTI · 右侧',
  profile: '两人资料',
  events: '纪念日',
  activities: '活动',
  logs: '活动记录',
  cycles: '经期',
  nameA: '第一位昵称',
  nameB: '第二位昵称',
  since: '在一起的日子',
  title: '名称',
  remind: '每日提醒',
  score: '兴趣值',
  companions: '同行',
  plan: '计划日期',
  notes: '备注',
  date: '记录日期',
  diary: '日记',
};
// Keep dates atomic: a month from one device and a day from another could
// combine into a date that neither person chose, or even a nonexistent date.
const groups = {
  mbti: [['male'], ['female']],
  profile: [['nameA'], ['nameB'], ['since']],
  events: [['title'], ['month', 'day', 'lunar'], ['remind']],
  activities: [['title'], ['score'], ['companions'], ['plan'], ['notes']],
  logs: [['date'], ['diary'], ['companions']],
  cycles: [['start', 'end']],
};
const fieldName = ([key]) => (key === 'month' ? '每年日期' : key === 'start' ? '经期日期' : labels[key]);
function fieldValue([key], row) {
  switch (key) {
    case 'month':
      return (row.lunar ? '农历' : '公历') + row.month + '月' + row.day + '日';
    case 'start':
      return row.start + ' 至 ' + (row.end || '进行中');
    case 'remind':
      return row.remind ? '已开启' : '已关闭';
    case 'score':
      return row.score + ' 分';
    case 'companions':
      return row.companions || '只约两人';
    default:
      return row[key] || '未填写';
  }
}
function summary(kind, row) {
  const lines = groups[kind].map((keys) => fieldName(keys) + ' · ' + fieldValue(keys, row));
  if (kind === 'activities' && row.logs?.length) {
    lines.push('关联记录 ' + row.logs.length + ' 次');
    for (const log of row.logs) lines.push(summary('logs', log));
  }
  return lines.join('\n');
}
function index(data) {
  const maps = {};
  for (const kind of lists) maps[kind] = new Map(data[kind].map((row) => [row.id, row]));
  maps.byActivity = new Map();
  for (const row of data.logs) {
    if (!maps.byActivity.has(row.activityId)) maps.byActivity.set(row.activityId, new Map());
    maps.byActivity.get(row.activityId).set(row.id, row);
  }
  return maps;
}
const union = (left, right) => new Set([...right.keys(), ...left.keys()]);
const select = (obj, keys) => Object.fromEntries(keys.map((key) => [key, obj[key]]));

// Two people can independently log the same cycle under different IDs.
// Link all overlapping records from the two valid, non-overlapping calendars
// so the reviewer chooses one consistent version of just that time period.
function overlappingCycles(left, right) {
  const byId = new Map();
  const sorted = [...left, ...right].sort(byStart);
  let previous;
  for (const cycle of sorted) {
    if (previous && previous.id !== cycle.id && cycle.start <= endOf(previous)) {
      const a = byId.get(previous.id) || new Set([previous.id]);
      const b = byId.get(cycle.id) || new Set([cycle.id]);
      const [large, small] = a.size >= b.size ? [a, b] : [b, a];
      if (small !== large) {
        for (const id of small) large.add(id);
        for (const id of small) byId.set(id, large);
        byId.set(previous.id, large);
        byId.set(cycle.id, large);
      }
    }
    if (!previous || endOf(previous) < endOf(cycle)) previous = cycle;
  }
  return byId;
}

// base is the revision displayed when the editor opened.
// Every call rebuilds the same change IDs so the UI can re-run it after each
// choice. No input is modified and no write is attempted by the review step.
export function merge(base, local, remote, choices = {}) {
  if (base && !remote) throw Error('原有云端记录已消失，请重新加载。');
  const data = [validate(base ?? empty()), validate(local), validate(remote ?? empty())];
  const indexes = data.map(index);
  // Moving a diary to a different parent under the same ID would otherwise
  // be interpreted as an unrelated deletion and insertion.
  const parents = new Map();
  for (const snapshot of data) {
    for (const log of snapshot.logs) {
      check(!parents.has(log.id) || parents.get(log.id) === log.activityId);
      parents.set(log.id, log.activityId);
    }
  }
  const merged = empty(),
    changes = [];
  let unresolved = 0;
  function resolve(kind, title, field, values, format) {
    const [before, left, right] = values;
    if (equal(left, right)) return left;
    const source = equal(left, before) ? 'remote' : equal(right, before) ? 'local' : 'conflict';
    const action = !before ? 'add' : !left || !right ? 'delete' : 'edit';
    const id = 'change-' + changes.length;
    const display = (value) => (value ? format(value) : before ? '已删除' : '无');
    changes.push({
      id,
      kind: labels[kind],
      title,
      field,
      source,
      action,
      deletion: !before ? null : !left ? 'local' : !right ? 'remote' : null,
      base: before ? format(before) : '无',
      local: display(left),
      remote: display(right),
    });
    const choice = source === 'conflict' ? choices[id] : source;
    if (choice !== 'local' && choice !== 'remote') unresolved++;
    return choice === 'remote' ? right : left;
  }
  function row(kind, rows, title) {
    if (rows.some((item) => !item)) {
      const result = resolve(kind, title, '整条记录', rows, (item) => summary(kind, item));
      return result && { ...result };
    }
    const result = { ...rows[0] };
    for (const keys of groups[kind]) {
      const values = rows.map((item) => select(item, keys));
      const chosen = resolve(kind, title, fieldName(keys), values, (value) => fieldValue(keys, value));
      Object.assign(result, chosen);
    }
    return result;
  }
  const profiles = data.map((item) => (Object.keys(item.profile).length ? item.profile : undefined));
  merged.profile = row('profile', profiles, '我们的资料') || {};
  if (data.some((item) => has(item, 'mbti'))) {
    merged.mbti = row(
      'mbti',
      data.map((item) => item.mbti ?? { male: '', female: '' }),
      '我们的 MBTI',
    );
  }
  const linked = overlappingCycles(data[1].cycles, data[2].cycles);
  for (const kind of ['events', 'cycles', 'activities']) {
    const maps = indexes.map((s) => s[kind]);
    for (const id of union(maps[1], maps[2])) {
      if (kind === 'cycles' && linked.has(id)) {
        const group = [...linked.get(id)];
        if (id !== group[0]) continue;
        const values = maps.map((map) => {
          const found = group
            .map((key) => map.get(key))
            .filter(Boolean)
            .sort(byStart);
          return found.length ? found : undefined;
        });
        const kept = resolve(kind, '经期记录有重叠', '选择这段时间的记录', values, (list) =>
          list.map((item) => fieldValue(['start'], item)).join('\n'),
        );
        for (const cycle of kept) merged.cycles.push({ ...cycle });
        continue;
      }
      const rows = maps.map((map) => map.get(id));
      const original = rows.find(Boolean);
      const title = kind === 'cycles' ? original.start : original.title;
      if (kind !== 'activities') {
        const result = row(kind, rows, title);
        if (result) merged[kind].push(result);
        continue;
      }
      const logs = indexes.map((s) => s.byActivity.get(id) || new Map());
      if (!rows[1] || !rows[2]) {
        // A parent deletion conflicts even with a change only to its diary.
        // Resolve the complete family together, never silently orphan a log.
        const family = rows.map((item, i) => item && { ...item, logs: [...logs[i].values()] });
        const chosen = row(kind, family, title);
        if (chosen) {
          const { logs: kept, ...activity } = chosen;
          merged.activities.push(activity);
          for (const entry of kept) merged.logs.push({ ...entry });
        }
      } else {
        merged.activities.push(row(kind, rows, title));
        for (const logId of union(logs[1], logs[2])) {
          const entries = logs.map((map) => map.get(logId));
          const kept = row('logs', entries, title + ' · ' + entries.find(Boolean).date);
          if (kept) merged.logs.push(kept);
        }
      }
    }
  }
  // Preserve remote diary order across activities, avoiding a no-op commit.
  const order = new Map(data[2].logs.map((entry, i) => [entry.id, i]));
  merged.logs.sort((a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity));
  if (linked.size) {
    const position = new Map(data[2].cycles.map((entry, i) => [entry.id, i]));
    merged.cycles.sort((a, b) => (position.get(a.id) ?? Infinity) - (position.get(b.id) ?? Infinity));
  }
  return { merged: validate(merged), changes, unresolved };
}
