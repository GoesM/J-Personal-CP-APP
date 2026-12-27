'use strict';

// Only the isolated --cp-test main process requires this module. Sessions
// survive a renderer reload, while all data disappears when the test exits.
const device = { url: 'https://couple.example.invalid/jcp', code: 'T'.repeat(43) };
let connected = false;
let revision = 0;
const media = new Map(),
  audit = [];
const likes = require('./fake-likes.cjs')(record);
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
  plans: [],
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
      likes.logout();
      return { url: device.url, ...snapshot() };
    case 'cloudForget':
      connected = false;
      likes.logout();
      return true;
    case 'cloudIdentity':
    case 'cloudLogin':
    case 'cloudPin':
    case 'cloudLogout':
    case 'cloudLikes':
    case 'cloudLikeWrite':
      if (!connected) throw Error('UNAUTHORIZED');
      return likes.invoke(method, args);
    case 'cloudTrack':
      record(args.actor, '设置', args.action === 'identity' ? '使用者' : '私人空间');
      return { ok: true };
    case 'cloudAudit': {
      const list = audit.filter((item) => !args.before || item.id < args.before);
      return { items: list.slice(0, 6), more: list.length > 6 };
    }
    case 'cloudOriginalPut': {
      const { nativeImage } = require('electron');
      const { createHash } = require('node:crypto');
      const { id, index, chunk, size, sha256, mime, name } = args;
      const store = likes.photoStore(media, args, true);
      const parts = store.get(id)?.parts || [];
      parts[index] = Buffer.from(chunk, 'base64');
      store.set(id, { parts });
      const bytes = Buffer.concat(parts);
      if (bytes.length < size) return { ok: true, complete: false };
      if (bytes.length !== size || createHash('sha256').update(bytes).digest('hex') !== sha256)
        throw Error('原图不一致');
      const pic = nativeImage.createFromBuffer(bytes);
      const image = pic.toJPEG(90).toString('base64');
      const thumb = pic.resize({ width: 300 }).toJPEG(80).toString('base64');
      store.set(id, { parts, sha256, size, mime, name, image, thumb, original: true });
      return { ok: true, complete: true };
    }
    case 'cloudOriginalSave': {
      const { name, original, sha256 } = likes.photoStore(media, args).get(args.id);
      module.exports.downloaded = sha256;
      return { ok: true, name, original };
    }
    case 'cloudMediaPut':
      media.set(args.id, args);
      return { ok: true };
    case 'cloudMediaGet': {
      const { image, thumb, name, size, mime, original } = likes.photoStore(media, args).get(args.id);
      return args.thumb ? { image: thumb } : { image, name, size, mime, original };
    }
    case 'cloudRead':
      if (module.exports.delay) await new Promise((r) => setTimeout(r, module.exports.delay));
      if (!connected) throw Error('UNAUTHORIZED');
      return args.revision === revision ? null : snapshot();
    case 'cloudWrite': {
      if (!connected) throw Error('UNAUTHORIZED');
      if (args.revision !== revision) throw Error('CONFLICT');
      if (!['male', 'female'].includes(args.actor)) throw Error('请选择本机使用者。');
      if (!Array.isArray(args.data?.plans)) throw Error('测试云端缺少约会计划。');
      const { validate } = await import('../src/sync.mjs');
      const next = validate(args.data);
      const labels = {
        photos: '照片',
        logs: '日记',
        plans: '约会计划',
        activities: '活动类型',
        profile: '两人资料',
      };
      const key = Object.keys(labels).find((k) => JSON.stringify(data[k]) !== JSON.stringify(next[k]));
      record(args.actor, '保存', labels[key] || '私人空间');
      data = structuredClone(next);
      revision += 1;
      return snapshot();
    }
    default:
      throw Error('未知测试方法。');
  }
};
module.exports.device = Object.freeze(device);
module.exports.getOriginal = (id) => media.get(id);
