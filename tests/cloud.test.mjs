import test from 'node:test';
import assert from 'node:assert/strict';
import { saveDocument, importRecords, snapshot, isEmpty } from '../src/cloud.mjs';
import { toMemories, toPlans, removeRecord } from '../src/sync.mjs';
import { fresh } from '../src/model.mjs';

function pair() {
  const data = fresh().data;
  data.profile = { nameA: 'A', nameB: 'B', since: '2025-05-01' };
  const base = { revision: 2, data };
  let remote = structuredClone(base);
  remote.revision++;
  remote.data.profile.nameB = '云端';
  const call = async (method, payload) => {
    if (method === 'cloudRead') return structuredClone(remote);
    if (payload.revision !== remote.revision) throw Error('CONFLICT');
    remote = { revision: payload.revision + 1, data: payload.data };
    return remote;
  };
  return { call, base, desired: structuredClone(data) };
}
test('同一份资料不同字段并发编辑自动合并', async () => {
  const { call, base, desired } = pair();
  desired.profile.nameA = '新的昵称';
  const result = await saveDocument(call, base, desired, assert.fail);
  assert.equal(result.data.profile.nameA, '新的昵称');
  assert.equal(result.data.profile.nameB, '云端');
  assert.equal(result.revision, 4);
});
test('选择云端或取消均不推送，选择本次编辑才写入', async () => {
  const { call, base, desired } = pair();
  desired.profile.nameB = '本次编辑';
  assert.equal(await saveDocument(call, base, desired, () => null), null);
  const choose = (key) => (changes) => ({ [changes[0].id]: key });
  assert.equal((await saveDocument(call, base, desired, choose('remote'))).revision, 3);
  assert.equal((await saveDocument(call, base, desired, choose('local'))).data.profile.nameB, '本次编辑');
});
test('旧记录导入带版本保护，拒绝覆盖非空或已变化的云端', async () => {
  const { call, base, desired } = pair();
  await assert.rejects(importRecords(call, base, desired), /空的私人空间/);
  await assert.rejects(importRecords(call, { revision: 0, data: fresh().data }, desired), /刷新/);
  assert.equal((await call('cloudRead')).revision, 3);
});

test('仅有子相册或无标签照片也视为非空，拒绝旧版导入', async () => {
  const legacy = pair().desired;
  for (const collection of [
    { albums: [{ id: 'album', title: '未来的旅行' }] },
    {
      photos: [
        {
          id: '11111111-1111-1111-1111-111111111111',
          date: '',
          activityId: '',
          eventId: '',
          albumId: '',
          author: 'female',
        },
      ],
    },
  ]) {
    const data = { ...toMemories(fresh().data), ...collection };
    assert.equal(isEmpty(data), false);
    await assert.rejects(importRecords(assert.fail, { revision: 4, data }, legacy), /空的私人空间/);
  }
});

test('导入旧版活动时按当前身份记录日记，保留云端 MBTI 和原始数据', async () => {
  const data = toMemories(fresh().data);
  data.mbti = { male: 'INTJ', female: 'INFP' };
  const legacy = fresh().data;
  legacy.mbti = { male: '', female: 'ESFP' };
  legacy.activities.push({ id: 'a', title: '读书', score: 4, notes: '', plan: '', companions: '' });
  legacy.logs.push({ id: 'note', activityId: 'a', date: '2025-05-03', diary: '图书馆', companions: '' });
  const result = await importRecords(
    async (method, request) => {
      assert.equal(method, 'cloudWrite');
      assert.equal(request.revision, 5);
      return { ...request, revision: 6 };
    },
    { revision: 5, data },
    legacy,
    'female',
  );
  assert.deepEqual(result.data.mbti, data.mbti);
  assert.deepEqual(result.data.logs[0], { ...legacy.logs[0], author: 'female', eventId: '', albumId: '' });
  assert.deepEqual(result.data.photos, []);
  assert.ok(!Object.hasOwn(legacy.logs[0], 'author'));
  assert.deepEqual(data.logs, []);
  await assert.rejects(importRecords(assert.fail, { revision: 5, data }, legacy, 'other'));
});

test('在空计划空间导入旧记录，拆出原计划、沿用姓名并保留云端图标', async () => {
  const legacy = pair().desired;
  legacy.activities = [
    { id: 'a', title: '猫咖', score: 4, notes: '周末', companions: '小林', plan: '2027-05-03' },
  ];
  const base = { revision: 5, data: toPlans(fresh().data) };
  base.data.mbti = { male: 'ISTJ', female: 'ENFP' };
  const result = await importRecords(
    async (method, request) => {
      assert.equal(method, 'cloudWrite');
      return { ...request, revision: request.revision + 1 };
    },
    base,
    legacy,
    'female',
  );
  assert.deepEqual(result.data.plans, [
    { id: 'a', activityId: 'a', date: '2027-05-03', companions: '小林', notes: '', logId: '' },
  ]);
  assert.deepEqual(result.data.profile, { ...legacy.profile, nickA: '', nickB: '' });
  assert.deepEqual(result.data.mbti, base.data.mbti);
  assert.equal(Object.hasOwn(result.data.activities[0], 'plan'), false);
  assert.equal(result.data.activities[0].score, 4);
  assert.equal(legacy.activities[0].plan, '2027-05-03');
});

function planPair() {
  const data = toPlans(fresh().data);
  data.activities = [{ id: 'a', title: '猫咖', score: 4, notes: '', companions: '' }];
  data.plans = [{ id: 'p', activityId: 'a', date: '2027-05-02', companions: '', notes: '', logId: '' }];
  const complete = (id) => {
    const result = structuredClone(data);
    result.plans[0].logId = id;
    result.logs.push({
      id,
      activityId: 'a',
      eventId: '',
      albumId: '',
      date: '2027-05-02',
      diary: id,
      companions: '',
      author: 'male',
    });
    return result;
  };
  return { base: { revision: 1, data }, local: complete('ours'), remote: complete('theirs') };
}

test('半星保存时合并其他设备的日记，服务器确认整星时不能提示保存成功', async () => {
  const { base, remote } = planPair();
  const desired = structuredClone(base.data);
  desired.activities[0].score = 4.5;
  const saved = await saveDocument(
    async (method, payload) => {
      if (method === 'cloudRead') return { revision: 2, data: remote };
      assert.equal(payload.data.activities[0].score, 4.5);
      if (payload.revision === 1) throw Error('CONFLICT');
      return { ...payload, revision: 3 };
    },
    base,
    desired,
    assert.fail,
  );
  assert.equal(saved.data.activities[0].score, 4.5);
  assert.deepEqual(saved.data.logs, remote.logs);
  await assert.rejects(
    saveDocument(async () => ({ revision: 2, data: base.data }), base, desired, assert.fail),
    /兴趣值/,
  );
});

test('两端同时记一次时只读回最新版本，阻止重复写入，草稿及已完成日记保持原样', async () => {
  const { base, local, remote } = planPair();
  const calls = [];
  await assert.rejects(
    saveDocument(
      async (method) => {
        calls.push(method);
        if (method === 'cloudRead') return { revision: 2, data: remote };
        throw Error('CONFLICT');
      },
      base,
      local,
      assert.fail,
    ),
    /重复计数/,
  );
  assert.deepEqual(calls, ['cloudWrite', 'cloudRead']);
  assert.deepEqual({ base, local, remote }, planPair());
});

test('计划完成后遭遇独立并发编辑，保留云端完成日记和本次修改', async () => {
  const { base, remote } = planPair();
  const desired = structuredClone(base.data);
  desired.plans[0].notes = '已订好位置';
  const saved = await saveDocument(
    async (method, payload) => {
      if (method === 'cloudRead') return { revision: 2, data: remote };
      if (payload.revision === 1) throw Error('CONFLICT');
      return { ...payload, revision: 3 };
    },
    base,
    desired,
    assert.fail,
  );
  assert.deepEqual(saved.data.logs, remote.logs);
  assert.deepEqual(saved.data.plans, [{ ...remote.plans[0], notes: '已订好位置' }]);
});

test('拒绝计划数据降级，服务器未保留确认的完成关联也不能提示保存成功', async () => {
  const { base, local } = planPair();
  const old = toMemories(fresh().data);
  await assert.rejects(saveDocument(assert.fail, base, old, assert.fail), /计划/);
  await assert.rejects(
    saveDocument(async () => ({ revision: 2, data: old }), base, local, assert.fail),
    /计划/,
  );
  const missing = structuredClone(local);
  missing.plans[0].logId = '';
  await assert.rejects(
    saveDocument(async () => ({ revision: 2, data: missing }), base, local, assert.fail),
    /关联/,
  );
  let attempts = 0;
  await assert.rejects(
    saveDocument(
      async (method) => {
        if (method === 'cloudRead') return { revision: 2, data: old };
        attempts++;
        throw Error('CONFLICT');
      },
      base,
      local,
      assert.fail,
    ),
    /计划/,
  );
  assert.equal(attempts, 1);
});

test('保存时遭遇连续并发更新，以最新云端为准合并，不复活已删照片或覆盖新日记', async () => {
  const data = toMemories(fresh().data);
  data.albums.push({ id: 'x', title: '暑假' });
  const desired = structuredClone(data);
  removeRecord(desired, 'albums', 'x');
  const remote = structuredClone(data);
  const tags = { activityId: '', albumId: 'x', eventId: '', date: '', author: 'female' };
  remote.photos.push({ ...tags, id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' });
  remote.logs.push({ ...tags, id: 'note', diary: '海岛', companions: '' });
  let revision = 3;
  const result = await saveDocument(
    async (method, request) => {
      if (method === 'cloudRead') return { revision, data: structuredClone(remote) };
      assert.equal(method, 'cloudWrite');
      if (request.revision === 3) {
        revision++;
        remote.photos = [];
        remote.logs[0].diary = '海岛的奇遇';
      }
      if (revision !== request.revision) throw Error('CONFLICT');
      return { revision: revision + 1, data: request.data };
    },
    { revision: 2, data },
    desired,
    assert.fail,
  );
  assert.equal(result.revision, 5);
  assert.deepEqual(result.data.photos, []);
  assert.deepEqual(result.data.albums, []);
  assert.deepEqual(result.data.logs, [{ ...remote.logs[0], albumId: '' }]);
});
test('服务错误不得确认保存，错误版本和意外字段均拒绝', async () => {
  const { base, desired } = pair();
  await assert.rejects(
    saveDocument(
      async () => {
        throw Error('UNAUTHORIZED');
      },
      base,
      desired,
      assert.fail,
    ),
    /UNAUTHORIZED/,
  );
  assert.throws(() => snapshot({ ...base, revision: -1 }));
  assert.throws(() => snapshot({ ...base, data: { ...base.data, token: 'fixture' } }));
});

test('已升级相册后遇到旧格式响应，不能将缺失的回忆当作删除或确认保存', async () => {
  const base = { revision: 3, data: toMemories(fresh().data) };
  base.data.albums.push({ id: 'x', title: '合影' });
  const old = { revision: 4, data: fresh().data };
  await assert.rejects(saveDocument(assert.fail, base, old.data, assert.fail), /相册/);
  await assert.rejects(
    saveDocument(async () => old, base, base.data, assert.fail),
    /相册/,
  );
  let writes = 0;
  await assert.rejects(
    saveDocument(
      async (method) => {
        if (method === 'cloudRead') return old;
        writes++;
        throw Error('CONFLICT');
      },
      base,
      base.data,
      assert.fail,
    ),
    /相册/,
  );
  assert.equal(writes, 1);
});
