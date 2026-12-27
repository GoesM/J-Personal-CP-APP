import test from 'node:test';
import assert from 'node:assert/strict';
import { groups, entries, tags, newBook } from '../src/book.mjs';
import { completedOutings, planChoices, syncPlanLink, pendingFor, planDescription } from '../src/plans.mjs';

test('打卡记录以活动日记为准，包含空记、补记，按实际日期排序，每次只显示一次', () => {
  const direct = { id: 'direct', activityId: 'cat', date: '2026-12-20', diary: '' };
  const linked = { id: 'linked', activityId: 'cat', date: '2026-12-01', diary: '晚饭后散步' };
  const unknown = { id: 'unknown', activityId: 'tea', date: '', diary: '' };
  const data = {
    logs: [linked, { id: 'other', activityId: '', date: '2026-12-24' }, direct, unknown],
    plans: [
      { id: 'done', activityId: 'cat', date: '2026-12-23', logId: 'linked' },
      { id: 'future', activityId: 'cat', date: '2026-12-30', logId: '' },
    ],
  };
  const original = structuredClone(data);
  assert.deepEqual(
    completedOutings(data).map(({ log, plan }) => [log.id, plan?.id]),
    [
      ['direct', undefined],
      ['linked', 'done'],
      ['unknown', undefined],
    ],
  );
  assert.deepEqual(data, original);
  assert.deepEqual(
    pendingFor(data, 'cat').map((p) => p.id),
    ['future'],
  );
  syncPlanLink(data, direct, 'future');
  assert.equal(completedOutings(data).length, 3);
  assert.equal(pendingFor(data, 'cat').length, 0);
  syncPlanLink(data, direct, '');
  assert.equal(completedOutings(data).length, 3);
  direct.activityId = '';
  assert.equal(completedOutings(data).length, 2);
});

const data = {
  photos: [
    { id: 'old', date: '2023-12-31' },
    { id: 'jan1', date: '2024-01-01', albumId: 'archive' },
    { id: 'loose', date: '', albumId: 'archive' },
  ],
  logs: [
    { id: 'jan2', date: '2024-01-31' },
    { id: 'x', date: '' },
    { id: 'feb', date: '2024-02-29' },
  ],
  albums: [{ id: 'archive', title: '存档' }],
};
test('照片与日记按年月聚合，跨年、闰日和无日期记录保持顺序', () => {
  const book = { ...newBook(), mode: 'month' };
  const list = groups(data, book);
  assert.deepEqual(
    list.map((g) => [g.title, g.rows.length]),
    [
      ['2024 年 2 月', 1],
      ['2024 年 1 月', 2],
      ['2023 年 12 月', 1],
      ['其他', 2],
    ],
  );
  assert.deepEqual(
    entries(data, { ...book, group: '2024-01' }).map((e) => e.id),
    ['jan2', 'jan1'],
  );
  assert.deepEqual(
    entries(data, { ...book, group: '', kind: 'logs' }).map((e) => e.id),
    ['x'],
  );
  assert.deepEqual(
    groups(data, { ...book, kind: 'photos' }).map((g) => g.key),
    ['2024-01', '2023-12', ''],
  );
  assert.deepEqual(tags(data, data.photos[2]), []);
  assert.equal(data.photos[1].albumId, 'archive');
});
test('记一次只关联选择的计划，取消关联恢复待完成，已完成计划不能重复使用', () => {
  const book = {
    plans: ['2026-03-08', '2026-02-03'].map((date, i) => ({
      id: 'p' + i,
      date,
      activityId: 'cat',
      notes: '<备注>',
      companions: '',
      logId: '',
    })),
  };
  const log = { id: 'diary', activityId: 'cat' };
  assert.deepEqual(
    pendingFor(book, 'cat').map((p) => p.id),
    ['p1', 'p0'],
  );
  syncPlanLink(book, log, 'p1');
  assert.doesNotMatch(planChoices(book, 'cat', '', ''), /p1|<备注>/);
  assert.match(planChoices(book, 'cat', log.id, 'p1'), /value="p1" selected/);
  assert.throws(() => syncPlanLink(book, { ...log, id: 'other' }, 'p1'), /已经完成/);
  assert.match(planDescription(book, 'p0', log.id), /回到/);
  syncPlanLink(book, log, 'p0');
  assert.deepEqual(
    pendingFor(book, 'cat').map((p) => p.id),
    ['p1'],
  );
  syncPlanLink(book, log, '');
  assert.equal(pendingFor(book, 'cat').length, 2);
});
