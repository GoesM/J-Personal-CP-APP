import { isType } from './mbti.mjs';
import { legacyPlans, personName } from './model.mjs';
// Keep the sync document separate from local preferences, credentials and the
// common ancestor. Reject unknown fields rather than publishing them by mistake.
const text = (v) => typeof v === 'string';
const title = (v) => text(v) && Boolean(v.trim());
const identifier = (v) => title(v) && v.length <= 128 && !/[\u0000-\u001f]/.test(v);
const flag = (v) => typeof v === 'boolean';
const integer = (v, min, max) => Number.isInteger(v) && min <= v && v <= max;
const wholeStars = (v) => integer(v, 1, 5);
const stars = (v) => typeof v === 'number' && integer(v * 2, 1, 10);
function date(v) {
  if (!text(v) || !/^\d{4}-\d{2}-\d{2}$/.test(v) || v.startsWith('0000')) return false;
  const d = new Date(v + 'T00:00:00Z');
  return Number.isFinite(d.valueOf()) && d.toISOString().slice(0, 10) === v;
}
const optionalDate = (v) => v === '' || date(v);
const tag = (v) => v === '' || identifier(v);
const author = (v) => v === 'male' || v === 'female';
const photoId = (v) => text(v) && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(v);
const memory = { date: optionalDate, activityId: tag, eventId: tag, albumId: tag, author };
const links = { activityId: 'activities', eventId: 'events', albumId: 'albums' };
const references = { ...links, coverId: 'photos', logId: 'logs' };
const byStart = (a, b) => a.start.localeCompare(b.start);
const endOf = (cycle) => cycle.end || cycle.start;
const shape = {
  mbti: { male: isType, female: isType },
  profile: { nameA: text, nameB: text, since: optionalDate },
  people: { nameA: text, nameB: text, nickA: text, nickB: text, since: optionalDate },
  events: {
    id: identifier,
    title,
    month: (v) => integer(v, 1, 12),
    day: (v) => integer(v, 1, 31),
    lunar: flag,
    remind: flag,
  },
  activities: { id: identifier, title, score: wholeStars, companions: text, plan: optionalDate, notes: text },
  ideas: { id: identifier, title, score: stars, companions: text, notes: text },
  plans: { id: identifier, activityId: identifier, date, companions: text, notes: text, logId: tag },
  logs: { id: identifier, activityId: identifier, date, diary: text, companions: text },
  diaries: { id: identifier, ...memory, diary: text, companions: text },
  photos: { id: photoId, ...memory },
  albums: { id: identifier, title: (v) => title(v) && [...v].length <= 40 },
  cycles: { id: identifier, start: date, end: optionalDate },
};
const lists = ['events', 'activities', 'logs', 'cycles'];
const memoryLists = [...lists, 'albums', 'photos'];
const planLists = [...memoryLists, 'plans'];
function schema(kind, memories, plans) {
  if (kind === 'logs' && memories) return 'diaries';
  if (kind === 'activities' && plans) return 'ideas';
  if (kind === 'profile' && plans) return 'people';
  return kind;
}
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
  check(plain(data));
  const memories = has(data, 'albums'),
    plans = has(data, 'plans');
  check(!plans || memories);
  const keys = Object.keys(empty());
  if (plans) keys.push('plans');
  if (memories) keys.push('mbti', 'albums', 'photos', 'coverId');
  else if (has(data, 'mbti')) keys.push('mbti');
  check(
    data.version === 1 && Object.keys(data).length === keys.length && keys.every((key) => has(data, key)),
  );
  if (has(data, 'mbti')) checkFields('mbti', data.mbti);
  check(plain(data.profile));
  if (Object.keys(data.profile).length) checkFields(schema('profile', memories, plans), data.profile);
  const ids = {};
  for (const kind of plans ? planLists : memories ? memoryLists : lists) {
    check(Array.isArray(data[kind]));
    ids[kind] = new Set();
    for (const row of data[kind]) {
      checkFields(schema(kind, memories, plans), row);
      check(!ids[kind].has(row.id));
      ids[kind].add(row.id);
      if (!memories && kind === 'logs') check(ids.activities.has(row.activityId));
    }
  }
  if (memories) {
    check(data.coverId === '' || ids.photos.has(data.coverId));
    for (const [field, parent] of Object.entries(links))
      for (const kind of ['logs', 'photos'])
        for (const row of data[kind]) check(row[field] === '' || ids[parent].has(row[field]));
  }
  if (plans) {
    const activities = new Map(data.logs.map((log) => [log.id, log.activityId]));
    const claimed = new Set();
    for (const plan of data.plans) {
      check(ids.activities.has(plan.activityId));
      if (!plan.logId) continue;
      check(activities.get(plan.logId) === plan.activityId && !claimed.has(plan.logId));
      claimed.add(plan.logId);
    }
  }
  const ordered = [...data.cycles].sort(byStart);
  if (ordered.some((cycle, i) => i && cycle.start <= endOf(ordered[i - 1]))) {
    throw Error('同一份数据中有经期日期重叠，请先核对记录。');
  }
  return data;
}

// Upgrade only complete, validated old documents. A partial new document
// could contain lost photos or tags and must never be filled in implicitly.
export function toMemories(data, actor = 'male') {
  check(author(actor));
  const result = structuredClone(validate(data));
  if (has(result, 'albums')) return result;
  result.mbti ??= { male: '', female: '' };
  result.albums = [];
  result.photos = [];
  result.coverId = '';
  for (const log of result.logs) Object.assign(log, { author: actor, eventId: '', albumId: '' });
  return result;
}

export function toPlans(data, actor = 'male') {
  const result = toMemories(data, actor);
  if (has(result, 'plans')) return result;
  if (Object.keys(result.profile).length) Object.assign(result.profile, { nickA: '', nickB: '' });
  result.plans = legacyPlans(result.activities);
  for (const activity of result.activities) delete activity.plan;
  return result;
}

// Mutate the editor's draft only. Tags never own the linked diary or photo.
export function removeRecord(data, kind, id) {
  check(planLists.includes(kind) && Array.isArray(data[kind]) && identifier(id));
  if (kind === 'activities' && !has(data, 'albums') && data.logs.some((log) => log.activityId === id))
    Object.assign(data, toMemories(data));
  data[kind] = data[kind].filter((item) => item.id !== id);
  if (kind === 'activities' && data.plans) data.plans = data.plans.filter((plan) => plan.activityId !== id);
  if (kind === 'logs') for (const plan of data.plans ?? []) if (plan.logId === id) plan.logId = '';
  if (kind === 'photos' && data.coverId === id) data.coverId = '';
  for (const [field, parent] of Object.entries(links)) {
    if (kind !== parent) continue;
    for (const rows of [data.logs, data.photos ?? []])
      for (const row of rows) if (row[field] === id) row[field] = '';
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
  people: '两人资料',
  events: '纪念日',
  activities: '活动',
  ideas: '活动',
  plans: '计划',
  logId: '完成日记',
  logs: '活动记录',
  diaries: '日记',
  albums: '子相册',
  photos: '照片',
  cover: '相册',
  coverId: '封面照片',
  albumId: '所属子相册',
  activityId: '关联活动',
  eventId: '关联纪念日',
  author: '记录人',
  cycles: '经期',
  nameA: '男生姓名',
  nameB: '女生姓名',
  nickA: '男生爱称',
  nickB: '女生爱称',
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
  people: [['nameA'], ['nameB'], ['nickA'], ['nickB'], ['since']],
  events: [['title'], ['month', 'day', 'lunar'], ['remind']],
  activities: [['title'], ['score'], ['companions'], ['plan'], ['notes']],
  ideas: [['title'], ['score'], ['companions'], ['notes']],
  plans: [['activityId'], ['date'], ['companions'], ['notes'], ['logId']],
  logs: [['date'], ['diary'], ['companions']],
  diaries: [['date'], ['diary'], ['companions'], ['activityId'], ['eventId'], ['albumId'], ['author']],
  photos: [['date'], ['activityId'], ['eventId'], ['albumId'], ['author']],
  albums: [['title']],
  cover: [['coverId']],
  cycles: [['start', 'end']],
};
function fieldName([key], kind) {
  if (kind === 'plans' && key === 'date') return '计划日期';
  return key === 'month' ? '每年日期' : key === 'start' ? '经期日期' : labels[key];
}
function memoryTitle(row, profile) {
  const hint = has(row, 'diary') ? row.diary.slice(0, 28) : '#' + row.id.slice(-8);
  return [row.date || '未标日期', personName(profile, row.author), hint].filter(Boolean).join(' · ');
}
function fieldValue([key], row, maps) {
  if (has(references, key)) {
    if (key === 'logId' && !row[key]) return '待实现';
    if (!row[key]) return key === 'coverId' ? '默认封面' : '未关联';
    const item = maps[references[key]].get(row[key]);
    if (!item) return '已解除关联';
    return key === 'coverId' || key === 'logId' ? memoryTitle(item, maps.profile) : item.title;
  }
  switch (key) {
    case 'author':
      return personName(maps.profile, row.author);
    case 'month':
      return (row.lunar ? '农历' : '公历') + row.month + '月' + row.day + '日';
    case 'start':
      return row.start + ' 至 ' + (row.end || '进行中');
    case 'remind':
      return row.remind ? '已开启' : '已关闭';
    case 'score':
      return row.score + ' 星';
    case 'companions':
      return row.companions || '只约两人';
    default:
      return row[key] || '未填写';
  }
}
function summary(kind, row, maps) {
  const lines = groups[kind].map((keys) => fieldName(keys, kind) + ' · ' + fieldValue(keys, row, maps));
  if (kind === 'activities' && row.logs?.length) {
    lines.push('关联记录 ' + row.logs.length + ' 次');
    for (const log of row.logs) lines.push(summary('logs', log));
  }
  return lines.join('\n');
}
function index(data) {
  const maps = { profile: data.profile };
  for (const kind of planLists) {
    if (data[kind]) maps[kind] = new Map(data[kind].map((row) => [row.id, row]));
  }
  if (maps.albums) return maps;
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

// A diary counts even when no plan references it. Resolving two completions
// by choosing just one logId would still publish both diaries and count twice.
function mergePlans(indexes, merged, row) {
  const activities = new Map(merged.activities.map((item) => [item.id, item]));
  const logs = new Map(merged.logs.map((item) => [item.id, item]));
  const claimed = new Set();
  for (const id of union(indexes[1].plans, indexes[2].plans)) {
    const rows = indexes.map((maps) => maps.plans.get(id));
    const [before, left, right] = rows;
    const completed = (plan) => plan?.logId && plan.logId !== before?.logId;
    if (completed(left) && completed(right) && left.logId !== right.logId)
      throw Error('同一计划已在另一台设备记过一次。请刷新后核对日记，避免重复计数。');
    if (before && ((!left && completed(right)) || (!right && completed(left))))
      throw Error('计划在完成时被删除，请刷新后核对计划和日记。');

    // A cascading deletion follows the activity choice. If an editor keeps
    // the activity, its unchanged plans and their diary links stay intact.
    if (before) {
      for (const side of [1, 2])
        if (!rows[side] && !indexes[side].activities.has(before.activityId)) rows[side] = before;
    }
    const original = rows.find(Boolean);
    const activity = indexes[rows.indexOf(original)].activities.get(original.activityId);
    const plan = row('plans', rows, activity.title + ' · ' + original.date);
    if (!plan) continue;
    if (!activities.has(plan.activityId)) {
      if (!equal(plan, before)) throw Error('计划所属活动已删除，请刷新后核对再试。');
      continue;
    }
    if (plan.logId) {
      const log = logs.get(plan.logId);
      if (!log && plan.logId === before?.logId) plan.logId = '';
      else if (log?.activityId !== plan.activityId || claimed.has(plan.logId))
        throw Error('计划和日记的关联已变化，请刷新后核对再试。');
      else claimed.add(plan.logId);
    }
    merged.plans.push(plan);
  }
}

// base is the revision displayed when the editor opened.
// Every call rebuilds the same change IDs so the UI can re-run it after each
// choice. No input is modified and no write is attempted by the review step.
export function merge(base, local, remote, choices = {}) {
  if (base && !remote) throw Error('原有云端记录已消失，请重新加载。');
  const originals = [validate(base ?? empty()), validate(local), validate(remote ?? empty())];
  if (base?.plans && (!local.plans || !remote.plans))
    throw Error('计划数据缺失，请检查应用和服务器版本后重新加载。');
  // Once an editor has seen albums, a response without them is not a
  // request to delete every photo or to clear all diary metadata.
  if (base?.albums && (!local.albums || !remote.albums))
    throw Error('相册数据缺失，请检查应用和服务器版本后重新加载。');
  const memories = originals.some((item) => has(item, 'albums'));
  const plans = originals.some((item) => has(item, 'plans'));
  const data = originals.map((item) => {
    if (plans && !item.plans) return toPlans(item);
    return memories && !item.albums ? toMemories(item) : item;
  });
  const indexes = data.map(index);
  // Only the old format owned diaries through their parent activity.
  if (!memories) {
    const parents = new Map();
    for (const snapshot of data) {
      for (const log of snapshot.logs) {
        check(!parents.has(log.id) || parents.get(log.id) === log.activityId);
        parents.set(log.id, log.activityId);
      }
    }
  }
  const merged = plans ? toPlans(empty()) : memories ? toMemories(empty()) : empty(),
    changes = [];
  let unresolved = 0;
  function resolve(kind, title, field, values, format) {
    const [before, left, right] = values;
    if (equal(left, right)) return left;
    const source = equal(left, before) ? 'remote' : equal(right, before) ? 'local' : 'conflict';
    const action = !before ? 'add' : !left || !right ? 'delete' : 'edit';
    const id = 'change-' + changes.length;
    const display = (value, side) => (value ? format(value, indexes[side]) : before ? '已删除' : '无');
    changes.push({
      id,
      kind: labels[kind],
      title,
      field,
      source,
      action,
      deletion: !before ? null : !left ? 'local' : !right ? 'remote' : null,
      base: before ? format(before, indexes[0]) : '无',
      local: display(left, 1),
      remote: display(right, 2),
    });
    const choice = source === 'conflict' ? choices[id] : source;
    if (choice !== 'local' && choice !== 'remote') unresolved++;
    return choice === 'remote' ? right : left;
  }
  function row(kind, rows, title) {
    if (rows.some((item) => !item)) {
      const result = resolve(kind, title, '整条记录', rows, (item, maps) => summary(kind, item, maps));
      return result && { ...result };
    }
    const result = { ...rows[0] };
    for (const keys of groups[kind]) {
      const values = rows.map((item) => select(item, keys));
      // Clearing a link as part of deleting its parent is not a separate
      // edit. A concurrent move wins, and keeping a parent keeps its links.
      const key = keys[0];
      if (has(references, key) && values[0][key]) {
        for (const side of [1, 2])
          if (!values[side][key] && !indexes[side][references[key]].has(values[0][key]))
            values[side][key] = values[0][key];
      }
      const chosen = resolve(kind, title, fieldName(keys, kind), values, (value, maps) =>
        fieldValue(keys, value, maps),
      );
      Object.assign(result, chosen);
    }
    return result;
  }
  const profiles = data.map((item) => (Object.keys(item.profile).length ? item.profile : undefined));
  if (plans && !profiles[0] && profiles[1] && profiles[2])
    profiles[0] = { nameA: '', nameB: '', nickA: '', nickB: '', since: '' };
  merged.profile = row(schema('profile', memories, plans), profiles, '我们的资料') || {};
  if (data.some((item) => has(item, 'mbti'))) {
    merged.mbti = row(
      'mbti',
      data.map((item) => item.mbti ?? { male: '', female: '' }),
      '我们的 MBTI',
    );
  }
  const linked = overlappingCycles(data[1].cycles, data[2].cycles);
  const kinds = memories
    ? ['events', 'cycles', 'activities', 'albums', 'logs', 'photos']
    : ['events', 'cycles', 'activities'];
  for (const kind of kinds) {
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
      const title =
        original.start || original.title || memoryTitle(original, data[rows.indexOf(original)].profile);
      if (memories || kind !== 'activities') {
        const result = row(schema(kind, memories, plans), rows, title);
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
  if (memories) {
    merged.coverId = row(
      'cover',
      data.map(({ coverId }) => ({ coverId })),
      '我们的相册',
    ).coverId;
    // Resolve references after all choices, including concurrent inserts:
    // deleting a tag must never erase someone else's photo or diary.
    for (const [field, parent] of Object.entries(links)) {
      const kept = new Set(merged[parent].map((item) => item.id));
      for (const rows of [merged.logs, merged.photos])
        for (const item of rows) if (item[field] && !kept.has(item[field])) item[field] = '';
    }
    if (!merged.photos.some((item) => item.id === merged.coverId)) merged.coverId = '';
    if (plans) mergePlans(indexes, merged, row);
  } else {
    // Preserve remote diary order across activities, avoiding a no-op commit.
    const order = new Map(data[2].logs.map((entry, i) => [entry.id, i]));
    merged.logs.sort((a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity));
  }
  if (linked.size) {
    const position = new Map(data[2].cycles.map((entry, i) => [entry.id, i]));
    merged.cycles.sort((a, b) => (position.get(a.id) ?? Infinity) - (position.get(b.id) ?? Infinity));
  }
  return { merged: validate(merged), changes, unresolved };
}
