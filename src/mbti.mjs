export const types = Object.freeze({
  INTJ: '建筑师',
  INTP: '逻辑学家',
  ENTJ: '指挥官',
  ENTP: '辩论家',
  INFJ: '提倡者',
  INFP: '调停者',
  ENFJ: '主人公',
  ENFP: '竞选者',
  ISTJ: '物流师',
  ISFJ: '守卫者',
  ESTJ: '总经理',
  ESFJ: '执政官',
  ISTP: '鉴赏家',
  ISFP: '探险家',
  ESTP: '企业家',
  ESFP: '表演者',
});

export const isType = (value) => typeof value === 'string' && (value === '' || Object.hasOwn(types, value));

export function iconKey(pair) {
  const { male, female } = pair || {};
  if (!male || !female || !isType(male) || !isType(female)) return '';
  return (male + '_' + female).toLowerCase();
}

export function iconPath(pair) {
  const key = iconKey(pair);
  return key ? 'mbti/' + key + '.svg' : 'icon.svg';
}

// A delayed native write for the previous space must never win over logout.
// Retry unsuccessful writes on the next refresh, even on an HTTP 304.
export function createIconUpdater(call, onError) {
  let pending = Promise.resolve(),
    requested,
    applied;
  return (pair) => {
    requested = iconKey(pair);
    const key = requested;
    pending = pending.then(async () => {
      if (key !== requested || key === applied) return;
      try {
        if ((await call('setCoupleIcon', { key })) !== true) throw Error();
        applied = key;
      } catch {
        applied = undefined;
        if (key === requested) onError('本机图标暂未更新，将在下次连接时重试。');
      }
    });
    return pending;
  };
}
