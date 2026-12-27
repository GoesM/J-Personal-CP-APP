import { act, btn, ib, icon, esc } from './view.mjs';
import { personName } from './model.mjs';
import { isType } from './mbti.mjs';

export const choices = {
  love: ['特别喜欢', 'Heart'],
  like: ['喜欢', 'Heart'],
  dislike: ['不喜欢', 'ThumbsDown'],
  caution: ['注意', 'TriangleAlert'],
  info: ['普通信息', 'Info'],
};
export const symbols = {
  Utensils: '餐具',
  Shirt: '衣服',
  Gamepad2: '游戏',
  Gift: '礼物',
  House: '家',
  Heart: '爱心',
  Cat: '猫咪',
  Ruler: '尺子',
  HeartPulse: '健康',
  Tags: '标签',
  Coffee: '咖啡',
  Camera: '相机',
  Music: '音乐',
  Flower2: '花朵',
  BookHeart: '书本',
  MapPin: '地点',
};
const filters = {
  all: '全部',
  pinned: '置顶',
  positive: '喜欢',
  dislike: '不喜欢',
  caution: '注意',
  private: '私密',
};
const people = ['male', 'female'];
export const newLikes = (actor) => ({
  subject: actor === 'male' ? 'female' : 'male',
  filter: 'all',
  query: '',
  category: '',
  folded: new Set(),
  data: null,
  error: '',
});

export function checkLikes(data, actor) {
  const valid = (v) => typeof v === 'string';
  const bad = () => {
    throw Error('喜好数据不完整，请重新加载。');
  };
  if (
    !Number.isSafeInteger(data?.revision) ||
    data.revision < 0 ||
    !Array.isArray(data.categories) ||
    !Array.isArray(data.items)
  )
    bad();
  const groups = new Set();
  for (const c of data.categories) {
    if (!valid(c.id) || !c.id || groups.has(c.id) || !valid(c.title) || !Object.hasOwn(symbols, c.icon))
      bad();
    groups.add(c.id);
  }
  if (!groups.has('other')) bad();
  for (const item of data.items) {
    if (
      !people.includes(item.subject) ||
      !people.includes(item.author) ||
      !people.includes(item.editor) ||
      !groups.has(item.categoryId) ||
      !Object.hasOwn(choices, item.attitude) ||
      typeof item.private !== 'boolean' ||
      typeof item.pinned !== 'boolean' ||
      ![item.id, item.title, item.notes, item.photoId, item.createdAt, item.updatedAt].every(valid) ||
      (item.private && item.author !== actor)
    )
      bad();
  }
  return data;
}
export function selectedLikes(view) {
  const query = view.query.trim().toLowerCase();
  const priority = ['caution', 'love', 'like', 'dislike', 'info'];
  return view.data.items
    .filter((i) => {
      if (view.category && i.categoryId !== view.category) return false;
      if (query && ![i.title, i.notes].some((v) => v.toLowerCase().includes(query))) return false;
      switch (view.filter) {
        case 'all':
          return true;
        case 'positive':
          return ['love', 'like'].includes(i.attitude);
        case 'private':
          return i.private;
        case 'pinned':
          return i.pinned;
        default:
          return view.filter === i.attitude;
      }
    })
    .sort(
      (a, b) =>
        Number(b.pinned) - Number(a.pinned) ||
        priority.indexOf(a.attitude) - priority.indexOf(b.attitude) ||
        b.updatedAt.localeCompare(a.updatedAt),
    );
}
export function personLabel(profile, actor) {
  const name = personName(profile, actor);
  return personName(profile, 'male') === personName(profile, 'female')
    ? name + (actor === 'male' ? ' · 男生' : ' · 女生')
    : name;
}
function avatar(state, subject) {
  const type = state.data.mbti?.[subject];
  return `<span class="like-avatar">${type && isType(type) ? `<img src="mbti/${type.toLowerCase()}.svg" alt="">` : icon('UserRound', 23)}</span>`;
}
export function likeImage(id, full = false) {
  return `<img class="like-image" alt="喜好配图" data-like-media="${esc(id)}" ${full ? 'data-full' : ''}>`;
}
export function attitude(id) {
  const [title, symbol] = choices[id];
  return `<span class="attitude ${id}">${icon(symbol, 14)}${title}</span>`;
}
function itemRow(item) {
  return `<button ${act('like-open', item.id)} class="like-row">
  ${attitude(item.attitude)}
  <span class="like-copy"><b>${esc(item.title)}</b>${item.notes ? `<small>${esc(item.notes.slice(0, 110))}</small>` : ''}</span>
  ${item.private ? `<span class="like-lock" title="仅我可见" aria-label="仅我可见">${icon('LockKeyhole', 15)}</span>` : ''}
  ${item.pinned ? `<span class="like-pin" title="置顶" aria-label="置顶">${icon('Pin', 15)}</span>` : ''}
  ${item.photoId ? likeImage(item.photoId) : ''}
  ${icon('ChevronRight', 15)}</button>`;
}
function column(state, view, subject, items) {
  const label = esc(personLabel(state.data.profile, subject));
  const showPins = !view.category && view.filter === 'all' && !view.query;
  const sections = showPins
    ? [{ id: 'pinned', title: '一定要记得', icon: 'Pin' }, ...view.data.categories]
    : view.data.categories;
  const groups = sections
    .map((c) => {
      const rows = items.filter((i) => (showPins && i.pinned ? 'pinned' : i.categoryId) === c.id);
      if (!rows.length) return '';
      const key = subject + '/' + c.id;
      const closed = view.folded.has(key);
      return `<section class="like-group ${c.id === 'pinned' ? 'remember' : ''}">
    <button ${act('like-fold', key)} aria-expanded="${!closed}" class="like-group-head">${icon(c.icon, 17)}
    <b>${esc(c.title)}</b><small>${rows.length}</small>${icon('ChevronDown', 16)}</button>
    ${closed ? '' : rows.map(itemRow).join('')}</section>`;
    })
    .join('');
  return `<section class="likes-column ${subject}" data-subject="${subject}">
    <div class="like-head">${avatar(state, subject)}
    <div><h2>${label}的喜好</h2><small>${items.length} 条${view.query || view.category || view.filter !== 'all' ? '符合条件' : '记录'}</small></div>
    ${ib('like-new', '为' + personLabel(state.data.profile, subject) + '添加喜好', 'Plus', subject)}</div>
    ${
      groups ||
      `<div class="like-empty">${icon('BookHeart', 33)}<h3>${view.query || view.filter !== 'all' ? '没有符合条件的喜好' : '还没有记下喜好'}</h3>
    ${view.query || view.filter !== 'all' ? btn('like-clear', '清除筛选', null, 'link') : btn('like-new', '记下第一条', 'Plus', 'soft', subject)}</div>`
    }
  </section>`;
}
export function likeResults(state, view) {
  const rows = selectedLikes(view);
  return people
    .map((subject) =>
      column(
        state,
        view,
        subject,
        rows.filter((i) => i.subject === subject),
      ),
    )
    .join('');
}
export function likesPage(state, ui) {
  const view = ui.likes;
  if (!view.data)
    return `<section class="card like-empty" role="status">${icon('BookHeart', 36)}<p>${esc(view.error || '正在打开喜好手册…')}</p>${view.error ? btn('like-reload', '重新加载', 'RefreshCw', 'soft') : ''}</section>`;
  const { items, categories } = view.data;
  const option = (action, id, label, current, symbol) =>
    `<button ${act(action, id)} aria-pressed="${id === current}">${symbol ? icon(symbol, 16) : ''}${esc(label)}</button>`;
  return `<div class="likes-space">
    <div class="like-person-tabs">${people
      .map(
        (
          subject,
        ) => `<button ${act('like-subject', subject)} class="${subject}" aria-pressed="${view.subject === subject}">${avatar(state, subject)}
    <b>${esc(personLabel(state.data.profile, subject))}</b><small>${items.filter((i) => i.subject === subject).length}</small></button>`,
      )
      .join('')}</div>
    <div class="like-controls">
      <label class="like-search">${icon('Search', 18)}<input type="search" name="likeSearch" aria-label="搜索喜好和备注" placeholder="搜索喜好和备注" maxlength="120" autocomplete="off" value="${esc(view.query)}"></label>
      <div class="like-filters" role="group" aria-label="筛选喜好">${Object.entries(filters)
        .map(([id, name]) =>
          option(
            'like-filter',
            id,
            name,
            view.filter,
            id === 'private' ? 'LockKeyhole' : id === 'pinned' ? 'Pin' : '',
          ),
        )
        .join('')}</div>
      ${btn('like-categories', '分类管理', 'Tags', 'link')}
    </div>
    <div class="category-bar">
      <div class="like-category-list" role="group" aria-label="喜好分类">
        ${option('like-category', '', '全部分类', view.category, 'LayoutGrid')}
        ${categories.map((c) => option('like-category', c.id, c.title, view.category, c.icon)).join('')}
      </div>
      ${ib('like-scroll', '查看更多分类', 'ChevronRight')}
    </div>
    <div class="likes-board" data-subject="${view.subject}">${likeResults(state, view)}</div>
    </div>`;
}
