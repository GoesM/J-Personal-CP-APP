'use strict';

// Only the isolated --cp-test main process requires this module. Sessions
// survive a renderer reload, while all data disappears when the test exits.
const device = { url: 'https://couple.example.invalid/jcp', code: 'T'.repeat(43) };
let connected = false;
let revision = 0;
const media = new Map(),
  audit = [];
function record(actor, action, kind) {
  audit.unshift({ id: audit.length + 1, actor, action, kind, at: new Date().toISOString(), detail: '' });
}
let data = {
  version: 1,
  profile: {},
  albums: [],
  photos: [],
  coverId: '',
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
    case 'cloudTrack':
      record(args.actor, '设置', args.action === 'identity' ? '使用者' : '私人空间');
      return { ok: true };
    case 'cloudAudit': {
      const list = audit.filter((item) => !args.before || item.id < args.before);
      return { items: list.slice(0, 6), more: list.length > 6 };
    }
    case 'cloudMediaPut':
      media.set(args.id, args);
      return { ok: true };
    case 'cloudMediaGet':
      return { image: media.get(args.id)[args.thumb ? 'thumb' : 'image'] };
    case 'cloudRead':
      if (module.exports.delay) await new Promise((r) => setTimeout(r, module.exports.delay));
      if (!connected) throw Error('UNAUTHORIZED');
      return args.revision === revision ? null : snapshot();
    case 'cloudWrite':
      if (!connected) throw Error('UNAUTHORIZED');
      if (args.revision !== revision) throw Error('CONFLICT');
      if (!args.data || args.data.version !== 1) throw Error('测试云端收到无效的数据结构。');
      record(
        args.actor || 'male',
        '保存',
        args.data.photos?.length > data.photos.length
          ? '照片'
          : args.data.logs.length > data.logs.length
            ? '日记'
            : '私人空间',
      );
      data = structuredClone({ mbti: data.mbti, albums: [], photos: [], coverId: '', ...args.data });
      revision += 1;
      return snapshot();
    default:
      throw Error('未知测试方法。');
  }
};
module.exports.device = Object.freeze(device);
