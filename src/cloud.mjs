import { validate, merge, toPlans } from './sync.mjs';

export const isEmpty = (data) =>
  !Object.keys(data.profile).length &&
  ['events', 'cycles', 'activities', 'logs'].every((k) => data[k].length === 0) &&
  !data.albums?.length &&
  !data.photos?.length &&
  !data.plans?.length;

export function snapshot(value) {
  if (!Number.isSafeInteger(value?.revision) || value.revision < 0)
    throw Error('服务器未返回有效的数据版本。');
  return { revision: value.revision, data: validate(value.data) };
}

async function writeDocument(call, pending) {
  const saved = snapshot(await call('cloudWrite', pending));
  if (saved.revision <= pending.revision) throw Error('服务器未确认新的数据版本。');
  if (pending.data.plans) {
    if (!saved.data.plans) throw Error('服务器未返回计划数据，请核对服务器版本后重新加载。');
    const scores = new Map(saved.data.activities.map((activity) => [activity.id, activity.score]));
    if (pending.data.activities.some((activity) => scores.get(activity.id) !== activity.score))
      throw Error('服务器返回的兴趣值与提交的评分不一致，请核对私人空间服务版本并刷新。');
    const confirmed = new Map(saved.data.plans.map((plan) => [plan.id, plan]));
    if (
      pending.data.plans.length !== confirmed.size ||
      pending.data.plans.some(
        (plan) =>
          confirmed.get(plan.id)?.logId !== plan.logId ||
          confirmed.get(plan.id)?.activityId !== plan.activityId,
      )
    )
      throw Error('服务器未确认计划与日记的关联，请刷新后核对记录。');
  }
  if (pending.data.albums && !saved.data.albums)
    throw Error('服务器未返回相册数据，请核对服务器版本后重新加载。');
  return saved;
}

export async function saveDocument(call, base, desired, resolve) {
  validate(desired);
  if (base.data.plans && !desired.plans) throw Error('计划数据缺失，请重新加载后再保存。');
  if (base.data.albums && !desired.albums) throw Error('相册数据缺失，请重新加载后再保存。');
  let pending = { revision: base.revision, data: desired };
  for (let i = 0; i < 3; i++) {
    try {
      return await writeDocument(call, pending);
    } catch (error) {
      if (error.message !== 'CONFLICT') throw error;
    }
    const current = snapshot(await call('cloudRead'));
    // Always compare the user's original edit with the newest server snapshot.
    // Retrying a merge of a previous merge can resurrect unrelated remote edits.
    let result = merge(base.data, desired, current.data);
    if (result.unresolved) {
      const choices = await resolve(result.changes.filter((c) => c.source === 'conflict'));
      if (!choices) return null;
      result = merge(base.data, desired, current.data, choices);
      if (result.unresolved) throw Error('尚有冲突未处理。');
    }
    if (!merge(current.data, result.merged, current.data).changes.length) return current;
    pending = { revision: current.revision, data: result.merged };
  }
  throw Error('云端连续发生变化，本次尚未保存。请重新核对后再试。');
}

export async function importRecords(call, base, legacy, actor = 'male') {
  if (!isEmpty(base.data) || !legacy || isEmpty(legacy)) throw Error('仅能将已有记录导入空的私人空间。');
  try {
    const data = toPlans(legacy, actor);
    if (base.data.mbti) data.mbti = { ...base.data.mbti };
    return await writeDocument(call, { revision: base.revision, data: validate(data) });
  } catch (error) {
    if (error.message === 'CONFLICT') throw Error('云端已经更新。请刷新后再检查导入条件。');
    throw error;
  }
}
