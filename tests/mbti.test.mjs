import test from 'node:test';
import assert from 'node:assert/strict';
import { types, isType, iconKey, iconPath, createIconUpdater } from '../src/mbti.mjs';
import { validate, merge } from '../src/sync.mjs';
import { fresh } from '../src/model.mjs';
import { importRecords, isEmpty } from '../src/cloud.mjs';
import { pairs } from '../desktop/couple-icon.cjs';

const document = (male = '', female = '') => ({ ...fresh().data, mbti: { male, female } });

test('16 × 16 包含所有方向和同型，资源键与原生白名单一致', () => {
  const all = new Set();
  for (const male of Object.keys(types))
    for (const female of Object.keys(types)) {
      const { mbti } = validate(document(male, female));
      all.add(iconKey(mbti));
      assert.equal(iconPath(mbti), 'mbti/' + male.toLowerCase() + '_' + female.toLowerCase() + '.svg');
    }
  assert.equal(all.size, 256);
  assert.deepEqual(all, new Set(pairs));
});

test('缺少任一方显示默认，旧快照不强行加新键，拒绝非规范类型和意外属性', () => {
  for (const pair of [undefined, {}, { male: 'INTJ', female: '' }, { male: '', female: 'INFP' }])
    assert.equal(iconPath(pair), 'icon.svg');
  const old = fresh().data;
  assert.deepEqual(merge(old, old, old).merged, old);
  for (const bad of ['../../ICON', 'Intj', 'INFF', false, {}, null, 0, [], undefined, 'toString', 'INTJ ']) {
    assert.equal(isType(bad), false);
    assert.throws(() => validate({ ...old, mbti: { male: bad, female: 'ENFP' } }));
    assert.equal(iconPath({ male: bad, female: 'ENFP' }), 'icon.svg');
  }
  for (const mbti of [null, {}, { male: '' }, { male: '', female: '', token: 'fixture' }])
    assert.throws(() => validate({ ...old, mbti }));
});

test('首次各选一方能合并，同一侧冲突逐项选择，清空后使用默认图标', () => {
  const first = merge(fresh().data, document('INTJ'), document('', 'ENFP'));
  assert.equal(first.unresolved, 0);
  assert.equal(iconKey(first.merged.mbti), 'intj_enfp');
  const args = [first.merged, document('', 'ENFP'), document('ISTJ', 'ENFP')];
  const result = merge(...args);
  assert.equal(result.unresolved, 1);
  assert.equal(result.changes[0].field, '男生 MBTI · 左侧');
  const id = result.changes[0].id;
  assert.equal(iconPath(merge(...args, { [id]: 'local' }).merged.mbti), 'icon.svg');
  assert.equal(iconKey(merge(...args, { [id]: 'remote' }).merged.mbti), 'istj_enfp');
});

test('先设 MBTI 不影响导入旧版记录，导入时保留当前云端图标', async () => {
  const data = document('ENTP', 'ISFJ');
  assert.ok(isEmpty(data));
  const legacy = fresh().data;
  legacy.profile = { nameA: '一', nameB: '二', since: '2023-01-02' };
  const result = await importRecords(
    async (method, item) => {
      assert.equal(method, 'cloudWrite');
      return { ...item, revision: item.revision + 1 };
    },
    { revision: 12, data },
    legacy,
  );
  assert.deepEqual(result.data.mbti, data.mbti);
  assert.ok(!Object.hasOwn(legacy, 'mbti'));
});

test('相同图标不重复应用，快速切换以最新为准，失败后重试，退出恢复爱心', async () => {
  const log = [],
    errors = [];
  let fail = true;
  const apply = createIconUpdater(
    async (method, { key }) => {
      assert.equal(method, 'setCoupleIcon');
      log.push(key);
      if (fail) {
        fail = false;
        throw Error('temporary');
      }
      return true;
    },
    (msg) => errors.push(msg),
  );
  const pair = document('INTP', 'ENFP').mbti;
  await apply(pair);
  await apply(pair);
  await apply(pair);
  assert.equal(errors.length, 1);
  await Promise.all([apply(document('ENTJ', 'INFJ').mbti), apply(document('INTJ', 'INTJ').mbti)]);
  await apply();
  assert.deepEqual(log, ['intp_enfp', 'intp_enfp', 'intj_intj', '']);
});
