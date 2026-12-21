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
      Object.keys(data).length === Object.keys(empty()).length &&
      Object.keys(empty()).every((key) => has(data, key)),
  );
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

// Only an owner/name pair (or the corresponding HTTPS clone URL) can reach
// the native GitHub bridge. No tokens, arbitrary hosts or extra paths.
export function normalizeConfig({ repo, branch } = {}) {
  const name = String(repo ?? '')
    .trim()
    .replace(/^https:\/\/github\.com\//i, '')
    .replace(/\/$/, '')
    .replace(/\.git$/i, '');
  const ref = String(branch ?? '').trim() || 'main';
  if (!/^[a-z0-9-]+\/[\w.-]+$/i.test(name) || /\/\.+$|\.git$/i.test(name)) {
    throw Error('请输入 GitHub 仓库名「用户名/仓库名」或对应的 HTTPS 地址。');
  }
  if (!/^[a-zA-Z0-9_][a-zA-Z0-9_./-]{0,199}$/.test(ref) || /\.\.|\/\.|\/\/|[/.]$|\.lock($|\/)/.test(ref)) {
    throw Error('请检查分支名，建议使用 main。');
  }
  return { repo: name.toLowerCase(), branch: ref };
}

// The JSON form of GitHub's Contents API provides Base64 content up to 1 MB.
const maxBytes = 1_000_000;
const tooLarge = '同步文件超过 1 MB，已停止同步，请先备份并精简日记内容。';
const changed = '远端已发生变化，请重新拉取并核对改动。';
const isSha = (s) => text(s) && /^[0-9a-f]{40}$/i.test(s);
function encode(data) {
  const bytes = new TextEncoder().encode(JSON.stringify(validate(data)));
  if (bytes.length > maxBytes) throw Error(tooLarge);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 16384) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 16384));
  }
  return btoa(binary);
}
function decode(file) {
  check(file?.type === 'file' && isSha(file.sha));
  if (file.size > maxBytes) throw Error(tooLarge);
  check(file.encoding === 'base64' && text(file.content) && file.content.length <= maxBytes * 1.5);
  let data;
  try {
    const bytes = Uint8Array.from(atob(file.content), (c) => c.charCodeAt(0));
    if (bytes.length !== file.size) throw Error();
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw Error('远端 j-couple.json 无法读取。请先检查文件完整性。');
  }
  return validate(data);
}
async function request(path, body, missingAllowed = false, token) {
  let response;
  try {
    response = await window.cp.invoke(
      'github',
      body ? { path, method: 'PUT', body } : { path, method: 'GET', ...(token ? { token } : {}) },
    );
  } catch {
    throw Error('GitHub 连接失败。请检查网络和本机令牌后重试。');
  }
  const { status, data } = response || {};
  if (status === 200 || (body && status === 201)) {
    check(plain(data));
    return data;
  }
  if (missingAllowed && status === 404) return null;
  if (status === 401) throw Error('令牌无效或已过期，请重新绑定。');
  if (status === 403 || status === 429) throw Error('访问受限，请检查令牌的 Contents 读写权限或稍后再试。');
  if (status === 404) throw Error('找不到仓库或分支，请核对名称、访问权限和令牌。');
  if (status === 409 || status === 422) throw Error(changed + '同时请检查分支是否已初始化、是否允许写入。');
  throw Error('GitHub 请求失败，请检查网络后重试。');
}
export async function pull(config, token) {
  const { repo, branch } = normalizeConfig(config);
  const root = '/repos/' + repo;
  const info = await request(root, null, false, token);
  if (info?.private !== true || (info.visibility && info.visibility !== 'private')) {
    throw Error('仅支持私有仓库。请先创建两人专用的私有数据仓库。');
  }
  if (!text(info.full_name) || info.full_name.toLowerCase() !== repo)
    throw Error('仓库地址已变更，请重新核对绑定。');
  const file = await request(
    root + '/contents/j-couple.json?ref=' + encodeURIComponent(branch),
    null,
    true,
    token,
  );
  if (file === null) return { sha: null, data: null };
  return { sha: file?.sha, data: decode(file) };
}
export async function push(config, sha, merged) {
  const { repo, branch } = normalizeConfig(config);
  const content = encode(merged);
  // Check visibility again after a long review. Supplying the reviewed blob
  // SHA to PUT protects the remaining race between this final read and write.
  const current = await pull({ repo, branch });
  if (current.sha !== sha) throw Error(changed);
  if (equal(current.data, merged)) return sha;
  const result = await request('/repos/' + repo + '/contents/j-couple.json', {
    branch,
    message: 'Sync J-Personal-CP',
    content,
    ...(sha ? { sha } : {}),
  });
  if (!isSha(result?.content?.sha)) throw Error('未收到完整的推送结果，请重新拉取确认。');
  return result.content.sha;
}

function equal(a, b) {
  if (a === b) return true;
  if (a == null || b == null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => has(b, key) && equal(a[key], b[key]));
}
const labels = {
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

// base is the last successfully synchronized document for this repo + branch.
// Every call rebuilds the same change IDs so the UI can re-run it after each
// choice. No input is modified and no write is attempted by the review step.
export function merge(base, local, remote, choices = {}) {
  if (base && !remote) throw Error('原有远端数据文件已消失，请检查仓库和分支，避免覆盖历史记录。');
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
