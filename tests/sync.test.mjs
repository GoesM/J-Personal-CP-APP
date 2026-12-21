import test from 'node:test';
import assert from 'node:assert/strict';
import { merge, validate } from '../src/sync.mjs';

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
