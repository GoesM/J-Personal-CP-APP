import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  fresh,
  eventsFrom,
  occurrence,
  ordinal,
  monthMap,
  cycleInfo,
  schedule,
  sortedActivities,
  previousMonth,
  updateInfo,
  personName,
} from '../src/model.mjs';
const festival = { title: '七夕', month: 7, day: 7, lunar: true, remind: true };
test('使用者显示优先昵称、姓名、默认称呼，去掉首尾空白并保留原文供界面转义', () => {
  const profile = { nameA: '  男生姓名  ', nameB: '\t女方姓名 ', nickA: ' <小蓝&雪> ', nickB: '  ' };
  assert.equal(personName(profile, 'male'), '<小蓝&雪>');
  assert.equal(personName(profile, 'female'), '女方姓名');
  assert.equal(personName({ ...profile, nickA: '' }, 'male'), '男生姓名');
  assert.equal(personName({}, 'male'), '男生');
  assert.equal(personName(undefined, 'female'), '女生');
  assert.equal(personName(profile, 'unknown'), '未知使用者');
});

test('同一活动可有多个独立计划，完成后仅按日记日期展示并取消计划提醒', () => {
  const { data, prefs } = fresh();
  const today = '2027-01-03';
  data.activities = [{ id: 'a', title: '猫咖', score: 5 }];
  const plan = { activityId: 'a', date: today, companions: '小明', notes: '带零食', logId: '' };
  data.plans = [
    { ...plan, id: 'p1' },
    { ...plan, id: 'p2', date: '2027-01-04', logId: 'l' },
    { ...plan, id: 'p3', date: '2027-01-06' },
  ];
  data.logs = [{ id: 'l', activityId: 'a', date: '2027-01-05' }];
  const map = monthMap(data, prefs, today, '2027-01-06');
  assert.deepEqual(map.get(today), [{ ...data.plans[0], title: '猫咖', type: 'plans' }]);
  assert.equal(map.has('2027-01-04'), false);
  assert.equal(map.get('2027-01-05')[0].type, 'logs');
  assert.equal(map.get('2027-01-06')[0].id, 'p3');
  assert.equal(sortedActivities(data)[0].count, 1);
  const visible = schedule(data, { ...prefs, enabled: true, discreet: false }, today);
  assert.deepEqual(
    visible.days.map((d) => d.date),
    [today, '2027-01-06'],
  );
  assert.ok(visible.days.every((d) => d.body.includes('猫咖')));
  const discreet = schedule(data, { ...prefs, enabled: true }, today);
  assert.doesNotMatch(JSON.stringify(discreet), /猫咖|小明|零食/);
  assert.deepEqual(schedule(data, prefs, today).days, []);
});

test('半星与整星按兴趣值降序排列，次数仍按活动分别统计', () => {
  const { data } = fresh();
  data.activities = [4, 0.5, 4.5, 5].map((score) => ({ id: String(score), title: String(score), score }));
  data.logs = [{ id: 'l', activityId: '4.5' }];
  assert.deepEqual(
    sortedActivities(data).map(({ score, count }) => [score, count]),
    [
      [5, 0],
      [4.5, 1],
      [4, 0],
      [0.5, 0],
    ],
  );
});

test('活动类型可双向排序，数字同值按中文名称自然序，同名同值保留原顺序', () => {
  const { data } = fresh();
  data.activities = [
    { id: 'walk', title: '散步', score: 4.5 },
    { id: 'ten', title: '电影 10', score: 5 },
    { id: 'two', title: '电影 2', score: 5 },
    { id: 'bike', title: '骑行', score: 0.5 },
    { id: 'again', title: '电影 2', score: 5 },
  ];
  data.logs = [{ activityId: 'walk' }, { activityId: 'walk' }, { activityId: 'bike' }, { activityId: '' }];
  data.plans = [
    { activityId: 'ten', date: '2000-01-01', logId: '' },
    { activityId: 'bike', date: '2099-01-01', logId: '' },
    { activityId: 'bike', date: '2099-02-02', logId: '' },
  ];
  const original = structuredClone(data);
  const ids = (...options) => sortedActivities(data, ...options).map((a) => a.id);
  assert.deepEqual(ids(), ['two', 'again', 'ten', 'walk', 'bike']);
  assert.deepEqual(ids('score', true), ['bike', 'walk', 'two', 'again', 'ten']);
  assert.deepEqual(ids('name'), ['two', 'again', 'ten', 'bike', 'walk']);
  assert.deepEqual(ids('name', false), ['walk', 'bike', 'ten', 'two', 'again']);
  assert.deepEqual(ids('count'), ['walk', 'bike', 'two', 'again', 'ten']);
  assert.deepEqual(ids('count', true), ['two', 'again', 'ten', 'bike', 'walk']);
  assert.deepEqual(ids('pending'), ['bike', 'ten', 'two', 'again', 'walk']);
  assert.deepEqual(ids('pending', true), ['two', 'again', 'walk', 'ten', 'bike']);
  assert.deepEqual(data, original);
});

test('直接记录、完成计划与取消关联时独立更新打卡次数和待完成计划数', () => {
  const { data } = fresh();
  for (const order of ['score', 'name', 'count', 'pending'])
    assert.deepEqual(sortedActivities(data, order), []);
  data.activities = [{ id: 'a', title: '猫咖', score: 4.5, plan: '2020-01-01' }];
  const totals = () => sortedActivities(data).map(({ count, pendingCount }) => [count, pendingCount]);
  assert.deepEqual(totals(), [[0, 1]]);
  data.plans = [];
  assert.deepEqual(totals(), [[0, 0]]);
  data.plans.push({ id: 'p', date: '2020-01-01', activityId: 'a', logId: '' });
  data.logs.push({ id: 'direct', date: '', activityId: 'a' });
  assert.deepEqual(totals(), [[1, 1]]);
  data.logs.push({ id: 'linked', date: '2020-01-03', activityId: 'a' });
  data.plans[0].logId = 'linked';
  assert.deepEqual(totals(), [[2, 0]]);
  data.plans[0].logId = '';
  assert.deepEqual(totals(), [[2, 1]]);
  data.logs.pop();
  assert.deepEqual(totals(), [[1, 1]]);
});

test('同兴趣活动的排序与日期无关，旧计划仍可在日历和提醒中读取', () => {
  const { data, prefs } = fresh();
  data.activities = [
    { id: 'b', title: 'B', score: 4, plan: '2027-01-01' },
    { id: 'a', title: 'A', score: 4, plan: '' },
  ];
  assert.deepEqual(
    sortedActivities(data).map((a) => a.id),
    ['a', 'b'],
  );
  const old = monthMap(data, prefs, '2027-01-01', '2027-01-01').get('2027-01-01')[0];
  assert.equal(old.type, 'plans');
  assert.equal(old.activityId, 'b');
  assert.equal(schedule(data, { ...prefs, enabled: true }, '2027-01-01').days.length, 1);
});
test('农历跨年、起点当天、第几次', () => {
  assert.equal(occurrence(festival, 2026), '2026-08-19');
  assert.equal(ordinal(festival, '2025-08-30', '2026-08-19'), 1);
  assert.equal(ordinal(festival, '2025-08-29', '2026-08-19'), 2);
  const { data } = fresh();
  data.events = [{ ...festival, month: 12, day: 29 }];
  assert.equal(eventsFrom(data, '2026-01-01')[0].date, '2026-02-16');
});
test('平年闰日和上个自然月按月末截断', () => {
  assert.equal(occurrence({ month: 2, day: 29 }, 2025), '2025-02-28');
  assert.equal(previousMonth('2024-03-31'), '2024-02-29');
  assert.equal(previousMonth('2027-01-31'), '2026-12-31');
});
test('每日提醒跨年且不泄露隐私，禁用立即清空', () => {
  const { data, prefs } = fresh();
  data.events = [{ title: '元旦', month: 1, day: 1, remind: true }];
  prefs.enabled = true;
  const { days } = schedule(data, prefs, '2026-11-30');
  assert.equal(days[0].date, '2026-12-01');
  assert.equal(days[31].date, '2027-01-01');
  assert.doesNotMatch(JSON.stringify(days), /元旦/);
  assert.deepEqual(schedule(data, { ...prefs, enabled: false }, '2026-11-30').days, []);
});
test('经期跨月标注、按起始间隔预测、提前提醒', () => {
  const { data, prefs } = fresh();
  prefs.enabled = true;
  data.cycles = [
    { start: '2026-03-01', end: '2026-03-04' },
    { start: '2026-03-31', end: '2026-04-04' },
  ];
  assert.equal(cycleInfo(data.cycles, prefs).start, '2026-04-30');
  const map = monthMap(data, prefs, '2026-04-01', '2026-04-30');
  assert.equal(map.get('2026-04-03')[0].type, 'cycles');
  assert.equal(map.get('2026-04-30')[0].type, 'predicted');
  assert.equal(schedule(data, prefs, '2026-04-01').days[0].date, '2026-04-27');
});
test('按照共同兴趣排序，删除记录即时减数', () => {
  const { data } = fresh();
  data.activities = [
    { id: 'a', score: 2 },
    { id: 'b', score: 5 },
  ];
  data.logs = [{ activityId: 'b' }, { activityId: 'b' }];
  assert.deepEqual(
    sortedActivities(data).map((a) => a.count),
    [2, 0],
  );
  data.logs.pop();
  assert.equal(sortedActivities(data)[0].count, 1);
});

test('日历只标注有日期的日记和照片，活动次数只看关联日记', () => {
  const { data, prefs } = fresh();
  data.activities = [{ id: 'a', title: '徒步', score: 4 }];
  data.albums = [{ id: 'x', title: '北京' }];
  const date = '2026-05-03';
  data.logs = [
    { id: 'one', date, activityId: 'a' },
    { id: 'two', date: '', activityId: 'a' },
    { id: 'other', date, activityId: '' },
  ];
  data.photos = [
    { id: 'p', date, activityId: 'a' },
    { id: 'q', date: '', activityId: 'a' },
    { id: 'r', date, albumId: 'x' },
    { id: 's', date },
    { id: 't', date: '2026-06-01' },
  ];
  const map = monthMap(data, prefs, '2026-05-01', '2026-05-31');
  assert.deepEqual([...map.keys()], [date]);
  assert.deepEqual(
    map.get(date).map((row) => [row.id, row.type, row.title]),
    [
      ['one', 'logs', '徒步'],
      ['other', 'logs', '日记'],
      ['p', 'photos', '徒步'],
      ['r', 'photos', '北京'],
      ['s', 'photos', '照片'],
    ],
  );
  assert.equal(sortedActivities(data)[0].count, 2);
  data.logs[1].activityId = '';
  assert.equal(sortedActivities(data)[0].count, 1);
  data.plans = [];
  assert.equal(
    monthMap(data, prefs, date, date)
      .get(date)
      .find((item) => item.id === 'r').title,
    '照片',
  );
});

test('正式版从 1.3.0 接续 0.0.1，忽略此前旧安装包', () => {
  const build = (version) => ({
    tag_name: 'v' + version,
    assets: [{ name: 'J-Personal-CP-' + version + '-win-x64.zip', digest: 'sha256:' + '1'.repeat(64) }],
  });
  for (const version of ['1.0.0', '1.2.0', '0.1.0', '0.0.1'])
    assert.equal(updateInfo(build(version), '0.0.1', 'windows'), null);
  assert.equal(updateInfo(build('0.0.1'), '1.2.0', 'windows'), null);
  for (const from of ['0.0.1', '1.2.0'])
    assert.equal(updateInfo(build('1.3.0'), from, 'windows').version, '1.3.0');
  assert.equal(updateInfo(build('1.3.1'), '1.3.0', 'windows').version, '1.3.1');
  for (const to of ['1.2.0', '0.0.1', '1.3.0']) assert.equal(updateInfo(build(to), '1.3.0', 'windows'), null);
  assert.equal(updateInfo(build('0.0.10'), '0.0.9', 'windows').version, '0.0.10');
  assert.throws(() => updateInfo({ ...build('0.0.2'), prerelease: true }, '0.0.1', 'windows'));
});
test('更新只匹配更高的稳定版本、正确平台与完整校验码', () => {
  const release = {
    tag_name: 'v1.10.0',
    assets: [{ name: 'J-Personal-CP-1.10.0-android.apk', digest: 'sha256:' + 'a'.repeat(64) }],
  };
  assert.equal(updateInfo(release, '1.9.0', 'android').version, '1.10.0');
  assert.equal(updateInfo(release, '2.0.0', 'android'), null);
  assert.throws(() => updateInfo(release, '1.9.0', 'windows'));
  release.assets[0].digest = '';
  assert.throws(() => updateInfo(release, '1.9.0', 'android'));
});
