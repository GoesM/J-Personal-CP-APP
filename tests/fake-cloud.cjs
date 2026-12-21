'use strict';

// Only the isolated --cp-test main process requires this module. Sessions
// survive a renderer reload, while all data disappears when the test exits.
const device = { url: 'https://couple.example.invalid/jcp', code: 'T'.repeat(43) };
let connected = false;
let revision = 0;
let data = {
  version: 1,
  profile: {},
  mbti: { male: '', female: '' },
  events: [],
  activities: [],
  logs: [],
  cycles: [],
};
const snapshot = () => ({ revision, data: structuredClone(data) });

module.exports = async (method, args = {}) => {
  if (module.exports.error && ['cloudRead', 'cloudWrite'].includes(method)) throw Error(module.exports.error);
  switch (method) {
    case 'cloudInfo':
      return connected ? { url: device.url } : null;
    case 'cloudConnect':
      if (args.url !== device.url || args.code !== device.code) throw Error('UNAUTHORIZED');
      connected = true;
      return { url: device.url, ...snapshot() };
    case 'cloudForget':
      connected = false;
      return true;
    case 'cloudRead':
      if (!connected) throw Error('UNAUTHORIZED');
      return args.revision === revision ? null : snapshot();
    case 'cloudWrite':
      if (!connected) throw Error('UNAUTHORIZED');
      if (args.revision !== revision) throw Error('CONFLICT');
      if (!args.data || args.data.version !== 1) throw Error('测试云端收到无效的数据结构。');
      data = structuredClone({ mbti: data.mbti, ...args.data });
      revision += 1;
      return snapshot();
    default:
      throw Error('未知测试方法。');
  }
};
module.exports.device = Object.freeze(device);
