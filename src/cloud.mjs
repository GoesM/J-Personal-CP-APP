import { validate, merge } from './sync.mjs';

export const isEmpty = (data) =>
  !Object.keys(data.profile).length &&
  ['events', 'cycles', 'activities', 'logs'].every((k) => data[k].length === 0);

export function snapshot(value) {
  if (!Number.isSafeInteger(value?.revision) || value.revision < 0)
    throw Error('服务器未返回有效的数据版本。');
  return { revision: value.revision, data: validate(value.data) };
}

export async function saveDocument(call, base, desired, resolve) {
  validate(desired);
  let pending = { revision: base.revision, data: desired };
  for (let i = 0; i < 3; i++) {
    try {
      const saved = snapshot(await call('cloudWrite', pending));
      if (saved.revision <= pending.revision) throw Error('服务器未确认新的数据版本。');
      return saved;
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

export async function importRecords(call, base, legacy) {
  if (!isEmpty(base.data) || !legacy || isEmpty(legacy)) throw Error('仅能将已有记录导入空的私人空间。');
  try {
    const data = {...validate(legacy)};
    if (base.data.mbti) data.mbti = base.data.mbti;
    return snapshot(await call('cloudWrite', { revision: base.revision, data }));
  } catch (error) {
    if (error.message === 'CONFLICT') throw Error('云端已经更新。请刷新后再检查导入条件。');
    throw error;
  }
}
