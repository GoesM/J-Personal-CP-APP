import test from 'node:test';
import assert from 'node:assert/strict';
import { saveDocument, importRecords, snapshot } from '../src/cloud.mjs';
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
