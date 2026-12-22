import test from 'node:test';
import assert from 'node:assert/strict';
import { merge, validate, toMemories, toPlans, removeRecord } from '../src/sync.mjs';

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
const photoId = (suffix) => 'a2d9ca3e-e325-4d67-8d0c-0647b076269' + suffix;
function memories() {
  const data = toMemories(doc(), 'female');
  data.albums.push({ id: 'x', title: '夏天' });
  Object.assign(data.logs[0], { albumId: 'x', eventId: 'e' });
  data.photos.push({ id: photoId(1), albumId: 'x', author: 'male', date: '', activityId: 'a', eventId: 'e' });
  data.coverId = photoId(1);
  return data;
}

function planned() {
  const data = memories();
  data.activities[0].plan = '2027-02-14';
  return toPlans(data);
}
function complete(data, id) {
  data.logs.push({ ...data.logs[0], id, diary: id });
  data.plans[0].logId = id;
}

test('升级旧约会保留姓名原文和活动备注，有日期才拆出独立计划，再次转换结果不变', () => {
  const old = memories();
  old.profile.nameA = ' 原来的姓名 ';
  old.activities.push({ ...old.activities[0], id: 'b', companions: '小林', plan: '2027-02-14' });
  const before = copy(old);
  const upgraded = validate(toPlans(old));
  assert.deepEqual(upgraded.profile, { ...old.profile, nickA: '', nickB: '' });
  assert.deepEqual(upgraded.plans, [
    { id: 'b', activityId: 'b', date: '2027-02-14', companions: '小林', notes: '', logId: '' },
  ]);
  assert.ok(upgraded.activities.every((a) => !Object.hasOwn(a, 'plan')));
  assert.equal(upgraded.activities[1].notes, '周末');
  assert.deepEqual(upgraded.photos, old.photos);
  assert.deepEqual(upgraded.logs, old.logs);
  assert.deepEqual(toPlans(upgraded), upgraded);
  assert.deepEqual(toPlans(blank()).profile, {});
  assert.equal(toPlans(doc(), 'female').logs[0].author, 'female');
  upgraded.logs[0].diary = '改写';
  assert.deepEqual(before, old);
});

test('新版活动支持 0.5 到 5 星，拒绝越界、非半星步长与隐式转换', () => {
  const data = planned();
  for (let score = 0.5; score <= 5; score += 0.5) {
    data.activities[0].score = score;
    assert.equal(toPlans(validate(copy(data))).activities[0].score, score);
  }
  for (const score of [0, -0.5, 5.5, 1.25, 4.50001, '4.5', true, null, Infinity, NaN]) {
    data.activities[0].score = score;
    assert.throws(() => validate(data));
  }
});

test('半星冲突展示双方原始兴趣值，保留选择的精度', () => {
  const base = planned(),
    local = copy(base),
    remote = copy(base);
  local.activities[0].score = 4.5;
  remote.activities[0].score = 0.5;
  const { unresolved, changes } = merge(base, local, remote);
  assert.equal(unresolved, 1);
  const [rating] = changes;
  assert.equal(rating.field, '兴趣值');
  assert.equal(rating.local, '4.5 星');
  assert.equal(rating.remote, '0.5 星');
  const result = merge(base, local, remote, { [rating.id]: 'local' });
  assert.equal(result.unresolved, 0);
  assert.equal(result.merged.activities[0].score, 4.5);
});

test('计划必须引用存在的活动，完成日记必须唯一且属于同一活动，拒绝旧版字段混入新版', () => {
  const data = planned();
  data.plans[0].logId = 'l';
  data.activities.push({ ...data.activities[0], id: 'b' });
  data.plans.push({ ...data.plans[0], id: 'p2', logId: '' });
  validate(data);
  for (const change of [
    (d) => delete d.profile.nickB,
    (d) => (d.profile.nickA = false),
    (d) => (d.activities[0].plan = ''),
    (d) => delete d.plans,
    (d) => delete d.albums,
    (d) => (d.plans[0].logId = 'missing'),
    (d) => (d.plans[0].activityId = 'b'),
    (d) => (d.plans[1].activityId = 'missing'),
    (d) => (d.plans[1].logId = 'l'),
    (d) => (d.plans[1].id = 'a'),
    (d) => (d.plans[0].date = ''),
    (d) => (d.plans[0].date = '2027-02-29'),
    (d) => (d.plans[0].companions = 0),
    (d) => (d.plans[0].notes = null),
    (d) => (d.plans[0].unexpected = 'private'),
  ]) {
    const bad = copy(data);
    change(bad);
    assert.throws(() => validate(bad));
    assert.throws(() => toPlans(bad));
  }
});

test('删除计划保留日记，删除完成日记恢复待实现状态，删除活动同时删除计划并保留回忆', () => {
  const base = planned();
  base.plans[0].logId = 'l';
  const noPlan = validate(removeRecord(copy(base), 'plans', 'a'));
  assert.deepEqual(noPlan.logs, base.logs);
  assert.equal(noPlan.activities.length, 1);
  assert.deepEqual(noPlan.plans, []);
  const noLog = validate(removeRecord(copy(base), 'logs', 'l'));
  assert.equal(noLog.plans[0].logId, '');
  const noActivity = validate(removeRecord(copy(base), 'activities', 'a'));
  assert.deepEqual(noActivity.plans, []);
  assert.equal(noActivity.photos[0].activityId, '');
  assert.equal(noActivity.logs[0].activityId, '');
  assert.deepEqual(merge(base, noActivity, base).merged, noActivity);
  assert.deepEqual(merge(base, base, noLog).merged, noLog);
});

test('昵称、姓名、独立计划与活动改动按字段合并，日记冲突标题显示昵称', () => {
  const base = planned();
  base.profile.nickB = ' 雪球 ';
  const local = copy(base),
    remote = copy(base);
  local.profile.nickA = '小蓝';
  remote.profile.nameA = '蓝蓝';
  local.activities[0].notes = '不怕猫';
  local.plans[0].companions = '小明';
  remote.plans[0].notes = '提前订位';
  remote.plans[0].logId = 'l';
  local.logs[0].diary = '很开心';
  remote.logs[0].diary = '今天很开心';
  const result = merge(base, local, remote);
  assert.equal(result.unresolved, 1);
  const conflict = result.changes.find((c) => c.source === 'conflict');
  assert.match(conflict.title, /雪球/);
  const { merged } = merge(base, local, remote, { [conflict.id]: 'remote' });
  assert.equal(merged.profile.nickA, '小蓝');
  assert.equal(merged.profile.nameA, '蓝蓝');
  assert.deepEqual(merged.activities, local.activities);
  assert.deepEqual(merged.plans, [{ ...remote.plans[0], companions: '小明' }]);
  assert.deepEqual(merged.logs, remote.logs);
  assert.deepEqual(merge(base, base, base).changes, []);
});

test('同一计划双端分别记一次时中止合并，两个计划不能抢用同一篇日记', () => {
  const base = planned(),
    local = planned(),
    remote = planned();
  complete(local, 'new-local');
  complete(remote, 'new-remote');
  assert.throws(() => merge(base, local, remote), /重复计数/);
  assert.throws(() => merge(base, local, removeRecord(planned(), 'plans', 'a')), /被删除/);
  assert.throws(() => merge(base, removeRecord(planned(), 'activities', 'a'), remote), /被删除/);
  const same = merge(base, local, copy(local));
  assert.equal(same.unresolved, 0);
  assert.deepEqual(same.merged, local);
  const a = planned(),
    b = planned();
  a.plans[0].logId = 'l';
  b.plans.push({ ...b.plans[0], id: 'other', logId: 'l' });
  assert.throws(() => merge(base, a, b), /关联已变化/);
  assert.throws(() => merge(base, a, removeRecord(planned(), 'logs', 'l')), /关联已变化/);
});

test('保留冲突日记或所属活动时保留已完成关联，选择删除日记时恢复待实现', () => {
  const base = planned();
  base.plans[0].logId = 'l';
  for (const [kind, id] of [
    ['logs', 'l'],
    ['activities', 'a'],
  ]) {
    const local = removeRecord(copy(base), kind, id),
      remote = copy(base);
    if (kind === 'logs') remote.logs[0].diary = '加一行';
    else remote.activities[0].title = '新猫咖';
    const result = merge(base, local, remote);
    assert.equal(result.unresolved, 1);
    const conflict = result.changes.find((c) => c.source === 'conflict');
    assert.deepEqual(merge(base, local, remote, { [conflict.id]: 'remote' }).merged, remote);
    assert.deepEqual(merge(base, local, remote, { [conflict.id]: 'local' }).merged, local);
  }
});

test('混合旧快照和新版计划时迁移后合并，基准已含计划时拒绝降级', () => {
  const base = memories();
  base.activities[0].plan = '2027-02-14';
  const local = copy(base),
    remote = toPlans(base);
  local.activities[0].plan = '2027-03-14';
  remote.plans[0].notes = '约好早上去';
  assert.deepEqual(merge(base, local, remote).merged.plans, [{ ...remote.plans[0], date: '2027-03-14' }]);
  assert.throws(() => merge(remote, remote, base), /计划数据缺失/);
});

test('旧日记迁移补全标签与记录人，不修改源数据或重写已有记录人', () => {
  const before = doc();
  const data = toMemories(before, 'female');
  assert.deepEqual(data.logs[0], { ...before.logs[0], author: 'female', albumId: '', eventId: '' });
  assert.deepEqual(data.mbti, { male: '', female: '' });
  assert.deepEqual(toMemories(validate(data), 'male'), data);
  assert.equal(toMemories(before).logs[0].author, 'male');
  assert.throws(() => toMemories(before, 'unknown'));
  data.activities[0].title = '另一个活动';
  assert.deepEqual(before, doc());
  const remote = toMemories(before);
  remote.logs[0].diary = '新版写的日记';
  const local = doc();
  local.logs[0].companions = '小贝';
  const result = merge(before, local, remote);
  assert.equal(result.unresolved, 0);
  assert.deepEqual(result.merged.logs[0], { ...remote.logs[0], companions: '小贝' });
});

test('照片和日记允许空标签，拒绝残缺字段、非法照片标识、重复项和悬空关联', () => {
  const data = memories();
  for (const item of [data.logs[0], data.photos[0]])
    Object.assign(item, { date: '', albumId: '', activityId: '', eventId: '' });
  data.albums[0].title = '🌊'.repeat(40);
  validate(data);
  const invalid = [
    (d) => delete d.mbti,
    (d) => delete d.albums,
    (d) => delete d.photos,
    (d) => delete d.coverId,
    (d) => (d.coverId = photoId(8)),
    (d) => (d.logs[0].author = 'other'),
    (d) => delete d.logs[0].eventId,
    (d) => (d.photos[0].date = '2026-02-29'),
    (d) => (d.photos[0].author = ''),
    (d) => (d.photos[0].bytes = 'payload'),
    (d) => (d.albums[0].title = ' '),
    (d) => (d.albums[0].title = '🌊'.repeat(41)),
    (d) => d.albums.push(copy(d.albums[0])),
    (d) => d.photos.push(copy(d.photos[0])),
    (d) => (d.coverId = d.photos[0].id = photoId(1).toUpperCase()),
    (d) => (d.coverId = d.photos[0].id = '../photo'),
  ];
  for (const kind of ['logs', 'photos'])
    for (const field of ['activityId', 'eventId', 'albumId'])
      invalid.push((d) => (d[kind][0][field] = 'missing'));
  for (const change of invalid) {
    const bad = memories();
    change(bad);
    assert.throws(() => validate(bad));
    assert.throws(() => toMemories(bad));
  }
});

test('删除标签保留记录和封面，删除封面照片才清空封面', () => {
  const data = memories();
  removeRecord(data, 'activities', 'a');
  removeRecord(data, 'events', 'e');
  removeRecord(data, 'albums', 'x');
  for (const item of [data.photos[0], data.logs[0]])
    assert.deepEqual([item.activityId, item.eventId, item.albumId], ['', '', '']);
  assert.equal(validate(data).coverId, photoId(1));
  removeRecord(data, 'photos', photoId(1));
  assert.equal(validate(data).coverId, '');
  assert.equal(data.logs[0].diary, doc().logs[0].diary);
  const legacy = doc();
  removeRecord(legacy, 'activities', 'a');
  assert.equal(validate(legacy).logs[0].activityId, '');
});

test('并发删除标签与新增及修改回忆，自动保留双方日记和照片，去除失效关联', () => {
  const base = memories(),
    local = memories(),
    remote = memories();
  removeRecord(local, 'albums', 'x');
  removeRecord(local, 'events', 'e');
  removeRecord(local, 'activities', 'a');
  remote.logs[0].diary = '新的文字';
  remote.photos[0].date = '2026-12-01';
  remote.logs.push({ ...remote.logs[0], id: 'other' });
  remote.photos.push({ ...remote.photos[0], id: photoId(2) });
  remote.coverId = photoId(2);
  const snapshots = copy([base, local, remote]);
  for (const [left, right] of [
    [local, remote],
    [remote, local],
  ]) {
    const { merged, unresolved } = merge(base, left, right);
    assert.equal(unresolved, 0);
    assert.equal(merged.logs.length, 2);
    assert.equal(merged.photos.length, 2);
    assert.equal(merged.logs[0].diary, '新的文字');
    assert.equal(merged.photos[0].date, '2026-12-01');
    assert.equal(merged.coverId, photoId(2));
    for (const row of [...merged.logs, ...merged.photos])
      assert.deepEqual([row.albumId, row.eventId, row.activityId], ['', '', '']);
  }
  assert.deepEqual([base, local, remote], snapshots);
});

test('日记可迁移活动，另一端删除原活动或修改正文均不丢失迁移', () => {
  const base = memories(),
    local = memories(),
    remote = memories();
  local.activities.push({ ...local.activities[0], id: 'b', title: '滑雪' });
  local.logs[0].activityId = 'b';
  remote.logs[0].diary = '大雪纷飞';
  removeRecord(remote, 'activities', 'a');
  const { merged, unresolved } = merge(base, local, remote);
  assert.equal(unresolved, 0);
  assert.deepEqual(merged.logs, [{ ...local.logs[0], diary: '大雪纷飞' }]);
  assert.equal(merged.photos[0].activityId, '');
});

test('并发选择不同封面或转移日记到不同活动，显示可辨认的标题并可分别选择', () => {
  const base = memories(),
    local = memories(),
    remote = memories();
  for (const [d, id, title, n] of [
    [local, 'b', '爬山', 2],
    [remote, 'c', '游泳', 3],
  ]) {
    d.activities.push({ ...d.activities[0], id, title });
    d.logs[0].activityId = id;
    d.photos.push({ ...d.photos[0], id: photoId(n), date: '2026-10-0' + n });
    d.coverId = photoId(n);
  }
  const result = merge(base, local, remote);
  assert.equal(result.unresolved, 2);
  const link = result.changes.find((item) => item.field === '关联活动');
  const cover = result.changes.find((item) => item.field === '封面照片');
  assert.deepEqual([link.base, link.local, link.remote], ['猫咖', '爬山', '游泳']);
  assert.match(cover.local, /2026-10-02/);
  assert.match(cover.remote, /2026-10-03/);
  const reviewed = merge(base, local, remote, { [link.id]: 'remote', [cover.id]: 'local' });
  assert.equal(reviewed.unresolved, 0);
  assert.equal(reviewed.merged.coverId, photoId(2));
  assert.equal(reviewed.merged.photos.length, 3);
  assert.equal(reviewed.merged.logs[0].activityId, 'c');
});

test('删除与编辑照片或子相册冲突，选择保留时还原其封面和标签', () => {
  const base = memories(),
    local = memories(),
    remote = memories();
  removeRecord(local, 'albums', 'x');
  removeRecord(local, 'photos', photoId(1));
  remote.photos[0].date = '2026-03-01';
  remote.albums[0].title = '春游';
  const { changes, unresolved } = merge(base, local, remote);
  assert.equal(unresolved, 2);
  for (const side of ['local', 'remote']) {
    const choices = Object.fromEntries(
      changes.filter((c) => c.source === 'conflict').map((c) => [c.id, side]),
    );
    const result = merge(base, local, remote, choices);
    assert.equal(result.unresolved, 0);
    assert.deepEqual(result.merged, side === 'local' ? local : remote);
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
  assert.ok(changes.some((c) => c.field === '兴趣值' && c.local === '5 星' && c.source === 'local'));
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
