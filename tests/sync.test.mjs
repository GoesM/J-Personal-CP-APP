import test from 'node:test';
import assert from 'node:assert/strict';
import { merge, validate, normalizeConfig, pull, push } from '../src/sync.mjs';

const blank = () => ({ version: 1, profile: {}, events: [], activities: [], logs: [], cycles: [] });
const doc = () => ({
  version: 1,
  profile: { nameA: '小雪', nameB: '小冰', since: '2024-02-14' },
  events: [{ id: 'e', title: '七夕', month: 7, day: 7, lunar: true, remind: true }],
  activities: [{ id: 'a', title: '猫咖', score: 3, companions: '', plan: '', notes: '周末' }],
  logs: [{ id: 'l', activityId: 'a', date: '2025-02-10', diary: '布偶猫 🐈', companions: '小王' }],
  cycles: [{ id: 'c', start: '2025-03-01', end: '' }],
});
const copy = structuredClone;
const config = { repo: 'Couple/Test', branch: 'two/people' };
const root = '/repos/couple/test';
const filePath = root + '/contents/j-couple.json';
const sha = '1'.repeat(40),
  nextSha = '2'.repeat(40);
const info = { status: 200, data: { private: true, full_name: config.repo } };
const missing = { status: 404 };
function file(data, hash = sha) {
  const bytes = Buffer.from(JSON.stringify(data), 'utf8');
  return {
    status: 200,
    data: {
      type: 'file',
      encoding: 'base64',
      sha: hash,
      size: bytes.length,
      content: bytes
        .toString('base64')
        .match(/.{1,60}/g)
        .join('\n'),
    },
  };
}
function bridge(t, ...responses) {
  const calls = [];
  globalThis.window = {
    cp: {
      async invoke(method, args) {
        calls.push({ ...args, op: method });
        const result = responses.shift();
        if (result instanceof Error) throw result;
        return result;
      },
    },
  };
  t.after(() => {
    delete globalThis.window;
  });
  return calls;
}

test('只能绑定 GitHub 仓库和指定分支，令牌不会进入配置', () => {
  assert.deepEqual(normalizeConfig({ repo: ' https://github.com/Couple/Test.git ', token: 'discard' }), {
    repo: 'couple/test',
    branch: 'main',
  });
  assert.equal(normalizeConfig(config).branch, config.branch);
  for (const repo of [
    'user',
    '../r',
    'u/.',
    'u/..',
    'u//r',
    'u/a?b',
    'https://abc@github.com/u/a',
    'https://other.host/u/r',
  ]) {
    assert.throws(() => normalizeConfig({ repo }));
  }
  for (const branch of ['../main', 'private?secret', 'a%2fb', 'xx.lock', 'a//b', 'a/', 'a..b']) {
    assert.throws(() => normalizeConfig({ ...config, branch }));
  }
});

test('拒绝残缺或不兼容的数据，禁止令牌、非法时间、重复标识、孤立日志', () => {
  assert.deepEqual(validate(doc()), doc());
  assert.deepEqual(validate(blank()), blank());
  for (const change of [
    (d) => delete d.activities,
    (d) => (d.token = 'discard'),
    (d) => (d.profile.accessToken = 'discard'),
    (d) => (d.version = 2),
    (d) => d.activities.push(copy(d.activities[0])),
    (d) => (d.logs[0].activityId = 'missing'),
    (d) => (d.logs[0].date = '2023-02-29'),
    (d) => (d.events[0].day = 31),
    (d) => (d.events[0].lunar = 'false'),
    (d) => (d.activities[0].score = 0),
    (d) => (d.activities[0].score = 6),
    (d) => (d.activities[0].score = 2.5),
    (d) => (d.cycles[0].end = '2025-02-28'),
    (d) => (d.cycles[0].start = ''),
    (d) => (d.logs[0].id = ''),
    (d) => (d.logs[0].diary = { text: 'bad' }),
    (d) => (d.profile = { since: '' }),
    (d) => Object.assign(d.events[0], { month: 2, day: 30, lunar: false }),
  ]) {
    const data = doc();
    change(data);
    assert.throws(() => validate(data));
  }
  const leap = doc();
  Object.assign(leap.events[0], { lunar: false, month: 2, day: 29 });
  validate(leap);
});

test('初次上传、加入、双方相同、已有基准的文件消失', () => {
  const local = doc();
  const first = merge(null, local, null);
  assert.deepEqual(first.merged, local);
  assert.equal(first.unresolved, 0);
  assert.ok(first.changes.every((c) => c.source === 'local' && c.action === 'add'));
  const joining = merge(null, blank(), local);
  assert.deepEqual(joining.merged, local);
  assert.ok(joining.changes.every((c) => c.source === 'remote'));
  assert.deepEqual(merge(null, local, local).changes, []);
  assert.deepEqual(merge(local, local, local).changes, []);
  assert.throws(() => merge(local, local, null), /消失/);
});

test('不同活动复用同一篇日记的标识时停止合并，不能静默转移', () => {
  const remote = doc();
  remote.activities.push({ ...remote.activities[0], id: 'other' });
  remote.logs[0].activityId = 'other';
  assert.throws(() => merge(doc(), doc(), remote), /不完整/);
});

test('自动合并不同字段、独立新增和相同修改，不修改输入', () => {
  const base = doc(),
    local = doc(),
    remote = doc();
  local.profile.nameA = '星星';
  remote.profile.nameB = '月亮';
  local.activities[0].score = 5;
  remote.activities[0].notes = '看天气';
  local.events[0].remind = remote.events[0].remind = false;
  local.logs.push({ ...local.logs[0], id: 'local', diary: '左' });
  remote.logs.push({ ...remote.logs[0], id: 'remote', diary: '右' });
  remote.cycles[0].end = '2025-03-07';
  const before = copy([base, local, remote]);
  const { merged, changes, unresolved } = merge(base, local, remote);
  assert.equal(unresolved, 0);
  assert.equal(merged.activities[0].score, 5);
  assert.equal(merged.activities[0].notes, '看天气');
  assert.deepEqual(merged.profile, { ...base.profile, nameA: '星星', nameB: '月亮' });
  assert.equal(merged.events[0].remind, false);
  assert.deepEqual(
    merged.logs.map((l) => l.id),
    ['l', 'remote', 'local'],
  );
  assert.equal(merged.cycles[0].end, '2025-03-07');
  assert.equal(changes.length, 7);
  assert.ok(changes.some((c) => c.field === '兴趣值' && c.local === '5 分' && c.source === 'local'));
  assert.ok(changes.some((c) => c.field === '备注' && c.remote === '看天气' && c.source === 'remote'));
  merged.logs[0].diary = '新日记';
  assert.deepEqual([base, local, remote], before);
});

test('同字段和删改冲突支持逐项选择，其他变更仍保留', () => {
  const base = doc(),
    local = doc(),
    remote = doc();
  local.logs[0].diary = '摸到了猫';
  remote.logs[0].diary = '带了零食';
  remote.logs[0].companions = '';
  local.events = [];
  remote.events[0].title = '七夕节';
  remote.cycles = [];
  const review = merge(base, local, remote);
  assert.equal(review.unresolved, 2);
  const diary = review.changes.find((c) => c.field === '日记');
  const festival = review.changes.find((c) => c.kind === '纪念日');
  assert.equal(diary.base, base.logs[0].diary);
  assert.equal(diary.local, local.logs[0].diary);
  assert.equal(festival.source, 'conflict');
  assert.equal(festival.local, '已删除');
  const choices = { [diary.id]: 'local', [festival.id]: 'no' };
  assert.equal(merge(base, local, remote, choices).unresolved, 1);
  choices[festival.id] = 'remote';
  const reviewed = merge(base, local, remote, choices);
  assert.equal(reviewed.unresolved, 0);
  assert.equal(reviewed.merged.logs[0].diary, local.logs[0].diary);
  assert.equal(reviewed.merged.logs[0].companions, '');
  assert.deepEqual(reviewed.merged.events, remote.events);
  assert.deepEqual(reviewed.merged.cycles, []);
});

test('删除活动与另一方新写的日记冲突，整组保留或删除', () => {
  const local = doc(),
    remote = doc();
  remote.activities = [];
  remote.logs = [];
  assert.deepEqual(merge(doc(), local, remote).merged, remote);
  local.logs.push({ ...local.logs[0], id: 'l2', diary: '拍下合影' });
  const { changes, unresolved } = merge(doc(), local, remote);
  assert.equal(unresolved, 1);
  assert.match(changes[0].local, /拍下合影/);
  assert.equal(changes[0].remote, '已删除');
  for (const side of ['local', 'remote']) {
    const result = merge(doc(), local, remote, { [changes[0].id]: side });
    assert.deepEqual(result.merged, side === 'local' ? local : remote);
    assert.equal(result.unresolved, 0);
  }
});

test('分别修改日期的多个部分时不能自动拼接出错误的日期', () => {
  const local = doc(),
    remote = doc();
  local.events[0].month = 2;
  remote.events[0].day = 30;
  remote.events[0].lunar = false;
  local.cycles[0].start = '2025-03-10';
  remote.cycles[0].end = '2025-03-05';
  const { changes, unresolved } = merge(doc(), local, remote);
  assert.equal(unresolved, 2);
  assert.ok(changes.every((change) => change.source === 'conflict'));
});

test('两端独立记录的重叠经期只提示一次，保留其他日期并阻止无效重叠', () => {
  const local = blank(),
    remote = blank();
  local.cycles.push({ id: 'local', start: '2025-06-03', end: '2025-06-07' });
  remote.cycles.push({ id: 'remote', start: '2025-06-02', end: '2025-06-04' });
  remote.cycles.push({ id: 'other', start: '2025-07-02', end: '' });
  const { changes, unresolved } = merge(null, local, remote);
  assert.equal(unresolved, 1);
  const item = changes.find((c) => c.source === 'conflict');
  assert.match(item.local, /2025-06-07/);
  const kept = merge(null, local, remote, { [item.id]: 'local' });
  assert.equal(kept.unresolved, 0);
  assert.deepEqual(kept.merged.cycles.map((c) => c.id).sort(), ['local', 'other']);
  const theirs = merge(null, local, remote, { [item.id]: 'remote' });
  assert.deepEqual(theirs.merged, remote);
  assert.throws(() => validate({ ...local, cycles: [...local.cycles, ...remote.cycles] }), /重叠/);
});

test('同一经期调整日期与另一端的新增经期重叠时，按关联日期成组处理', () => {
  const local = doc(),
    remote = doc();
  local.cycles[0].start = '2025-04-01';
  local.cycles.push({ id: 'b', start: '2025-03-01', end: '' });
  remote.cycles.push({ id: 'a', start: '2025-04-01', end: '' });
  const plan = merge(doc(), local, remote);
  assert.equal(plan.unresolved, 1);
  assert.equal(plan.changes.length, 1);
  assert.deepEqual(plan.merged.cycles.map((c) => c.id).sort(), ['b', 'c']);
  const merged = merge(doc(), local, remote, { [plan.changes[0].id]: 'remote' }).merged;
  assert.deepEqual(merged, remote);
});

test('验证绑定时两个只读请求携带临时令牌，后续请求不会复用', async (t) => {
  const calls = bridge(t, info, file(doc()), info, file(doc()));
  await pull(config, 'temporary');
  await push(config, sha, doc());
  assert.deepEqual(
    calls.map((c) => c.token),
    ['temporary', 'temporary', undefined, undefined],
  );
});

test('读取私有仓库，处理 GitHub 分行的 UTF-8 Base64 和空文件路径', async (t) => {
  const calls = bridge(t, info, file(doc()), info, missing);
  assert.deepEqual(await pull(config), { sha, data: doc() });
  assert.deepEqual(await pull(config), { sha: null, data: null });
  assert.deepEqual(
    calls.map((c) => c.path),
    [root, filePath + '?ref=two%2Fpeople', root, filePath + '?ref=two%2Fpeople'],
  );
  assert.ok(calls.every((c) => c.op === 'github' && c.method === 'GET'));
});

test('推送首次创建不带 sha，之后更新使用核对过的 sha，内容相同不重复提交', async (t) => {
  const created = { status: 201, data: { content: { sha } } };
  const updated = { status: 200, data: { content: { sha: nextSha } } };
  const calls = bridge(t, info, missing, created, info, file(blank()), updated, info, file(doc(), nextSha));
  assert.equal(await push(config, null, blank()), sha);
  assert.equal(await push(config, sha, doc()), nextSha);
  assert.equal(await push(config, nextSha, doc()), nextSha);
  const writes = calls.filter((c) => c.method === 'PUT');
  assert.equal(writes.length, 2);
  assert.ok(!('sha' in writes[0].body));
  assert.equal(writes[1].body.sha, sha);
  assert.equal(writes[1].body.branch, config.branch);
  assert.equal(writes[1].path, filePath);
  assert.deepEqual(JSON.parse(Buffer.from(writes[1].body.content, 'base64')), doc());
});

test('审阅期间仓库公开、改名或文件改变均停止，服务端并发冲突不会强行重试', async (t) => {
  const calls = bridge(
    t,
    { status: 200, data: { ...info.data, private: false } },
    { status: 200, data: { ...info.data, full_name: 'other/name' } },
    info,
    file(doc(), nextSha),
    info,
    missing,
    info,
    file(doc()),
    info,
    file(blank()),
    { status: 409 },
  );
  await assert.rejects(push(config, sha, doc()), /私有/);
  await assert.rejects(push(config, sha, doc()), /地址/);
  await assert.rejects(push(config, sha, doc()), /变化/);
  await assert.rejects(push(config, sha, doc()), /变化/);
  await assert.rejects(push(config, null, doc()), /变化/);
  assert.ok(calls.every((c) => c.method === 'GET'));
  await assert.rejects(push(config, sha, doc()), /变化/);
  assert.equal(calls.filter((c) => c.method === 'PUT').length, 1);
});

test('两台设备交错同步时保留双方独立改动，过期预览不会覆盖新日记', async (t) => {
  const seed = doc(),
    android = doc(),
    windows = doc();
  android.activities[0].score = 5;
  windows.logs[0].diary = '猫爪印';
  const calls = bridge(
    t,
    info,
    file(seed),
    info,
    file(seed),
    info,
    file(seed),
    { status: 200, data: { content: { sha: nextSha } } },
    info,
    file(windows, nextSha),
    info,
    file(windows, nextSha),
    info,
    file(windows, nextSha),
    { status: 200, data: { content: { sha: '3'.repeat(40) } } },
  );
  const first = await pull(config);
  const second = await pull(config);
  const stale = merge(seed, android, first.data);
  const reviewed = merge(seed, windows, second.data);
  assert.equal(calls.length, 4);
  assert.ok(calls.every((c) => c.method === 'GET'));
  await push(config, second.sha, reviewed.merged);
  await assert.rejects(push(config, first.sha, stale.merged), /变化/);
  const latest = await pull(config);
  const combined = merge(seed, android, latest.data);
  assert.equal(combined.unresolved, 0);
  await push(config, latest.sha, combined.merged);
  const accepted = JSON.parse(Buffer.from(calls.at(-1).body.content, 'base64'));
  assert.equal(accepted.activities[0].score, 5);
  assert.equal(accepted.logs[0].diary, '猫爪印');
  assert.equal(calls.filter((c) => c.method === 'PUT').length, 2);
});

test('损坏、超限文件、授权失败和网络异常均阻止写入且不回显凭据', async (t) => {
  const publicDoc = file(blank());
  const calls = bridge(
    t,
    info,
    file({ version: 2 }),
    info,
    { status: 200, data: { ...publicDoc.data, content: '!!' } },
    info,
    { status: 200, data: { ...publicDoc.data, size: 1_000_001 } },
    { status: 401 },
    { status: 403 },
    { status: 404 },
    new Error('secret'),
  );
  await assert.rejects(pull(config), /不完整/);
  await assert.rejects(pull(config), /无法读取/);
  await assert.rejects(pull(config), /超过/);
  await assert.rejects(pull(config), /令牌/);
  await assert.rejects(pull(config), /权限/);
  await assert.rejects(pull(config), /仓库/);
  await assert.rejects(pull(config), (error) => !error.message.includes('secret'));
  const data = doc();
  data.logs[0].diary = '记录'.repeat(200_000);
  await assert.rejects(push(config, null, data), /超过/);
  assert.ok(calls.every((c) => c.method === 'GET'));
});
