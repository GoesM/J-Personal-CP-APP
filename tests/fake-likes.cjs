'use strict';

// In-process test fixture only. Renderer tests see the same shape as the native
// bridge, including separate media and private revisions for each identity.
module.exports = function fakeLikes(record) {
  let actor = '';
  const pins = { male: '', female: '' };
  const versions = { male: 0, female: 0 };
  const rows = new Map();
  const pictures = new Map();
  let categories = [
    ['food', '饮食口味', 'Utensils'],
    ['style', '穿搭配饰', 'Shirt'],
    ['fun', '兴趣娱乐', 'Gamepad2'],
    ['gift', '鲜花礼物', 'Gift'],
    ['daily', '生活习惯', 'House'],
    ['love', '恋爱偏好', 'Heart'],
    ['pet', '动植物', 'Cat'],
    ['size', '尺码信息', 'Ruler'],
    ['health', '健康注意', 'HeartPulse'],
    ['other', '其他', 'Tags'],
  ].map(([id, title, icon]) => ({ id, title, icon }));
  const identity = () => ({ actor, locked: { male: !!pins.male, female: !!pins.female } });
  const logout = () => {
    actor = '';
  };
  const visible = (item) => !item.private || item.author === actor;
  function snapshot() {
    return structuredClone({
      revision: versions[actor],
      categories,
      items: [...rows.values()].filter(visible),
    });
  }

  function write(args) {
    if (args.revision !== versions[actor]) throw Error('CONFLICT');
    let shared = true;
    if (args.action === 'categories') {
      for (const item of rows.values()) {
        if (!args.categories.some((c) => c.id === item.categoryId)) throw Error('CATEGORY_IN_USE');
      }
      categories = structuredClone(args.categories);
    } else {
      const item = args.item;
      const id = item?.id || args.id;
      const old = rows.get(id);
      if (old && !visible(old)) throw Error('FORBIDDEN');
      if (args.action === 'save') {
        if (item.private && !pins[actor]) throw Error('PRIVATE_REQUIRES_PIN');
        if (item.private && old && old.author !== actor) throw Error('FORBIDDEN');
        if (item.photoId && !pictures.has(item.photoId)) throw Error('Missing liking photo');
        const now = new Date().toISOString();
        rows.set(id, {
          ...item,
          author: old?.author || actor,
          editor: actor,
          createdAt: old?.createdAt || now,
          updatedAt: now,
        });
        shared = !item.private || old?.private === false;
      } else if (args.action === 'delete' && old) {
        rows.delete(id);
        shared = !old.private;
      } else throw Error('Unknown liking action');
    }
    versions[actor]++;
    if (shared) {
      versions[actor === 'male' ? 'female' : 'male']++;
      record(
        actor,
        args.action === 'delete' ? '删除' : '保存',
        args.action === 'categories' ? '喜好分类' : '喜好',
      );
    }
    return snapshot();
  }

  function invoke(method, args) {
    if (method === 'cloudIdentity') return identity();
    if (method === 'cloudLogout') {
      logout();
      return { ok: true };
    }
    if (method === 'cloudLogin') {
      if (!Object.hasOwn(pins, args.actor)) throw Error('FORBIDDEN');
      if (pins[args.actor] && !args.pin) throw Error('PIN_REQUIRED');
      if (pins[args.actor] !== args.pin) throw Error('PIN_INVALID');
      actor = args.actor;
      return identity();
    }
    if (!actor) throw Error('IDENTITY_REQUIRED');
    if (method === 'cloudPin') {
      if (args.current !== pins[actor] || !/^(?:[0-9]{6})?$/.test(args.next)) throw Error('PIN_INVALID');
      if (!args.next && [...rows.values()].some((row) => row.private && row.author === actor))
        throw Error('PRIVATE_EXISTS');
      pins[actor] = args.next;
      return identity();
    }
    if (method === 'cloudLikes') return snapshot();
    if (method === 'cloudLikeWrite') return write(args);
    throw Error('Unknown liking request');
  }

  function photoStore(album, args, uploading = false) {
    if (args.scope !== 'likes') return album;
    if (!actor) throw Error('IDENTITY_REQUIRED');
    if (!uploading && ![...rows.values()].some((row) => visible(row) && row.photoId === args.id))
      throw Error('FORBIDDEN');
    return pictures;
  }
  return { invoke, logout, photoStore };
};
