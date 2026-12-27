import { esc, act, btn, ib, icon } from './view.mjs';
import { showDate, personName } from './model.mjs';

const modes = { all: '时间线', month: '月相册', activityId: '活动', eventId: '节日' };
const kinds = { all: '全部', photos: '照片', logs: '日记' };
const lists = { activityId: 'activities', eventId: 'events' };
export const groupKey = (item, mode) => (mode === 'month' ? item.date.slice(0, 7) : item[mode] || '');
export const newBook = () => ({ kind: 'all', mode: 'all', group: null });

export function groupName(data, mode, key) {
  if (!key) return '其他';
  if (mode === 'month') return key.slice(0, 4) + ' 年 ' + Number(key.slice(5)) + ' 月';
  if (mode === 'date') return showDate(key, true);
  return data[lists[mode]]?.find((item) => item.id === key)?.title || '其他';
}
export function tags(data, item) {
  return ['date', 'activityId', 'eventId'].filter((k) => item[k]).map((k) => groupName(data, k, item[k]));
}
export function entries(data, book) {
  const items = [];
  if (book.kind !== 'logs') for (const row of data.photos) items.push({ ...row, kind: 'photos' });
  if (book.kind !== 'photos') for (const row of data.logs) items.push({ ...row, kind: 'logs' });
  return items
    .reverse()
    .filter((item) => book.group === null || groupKey(item, book.mode) === book.group)
    .sort((a, b) => b.date.localeCompare(a.date));
}
export function groups(data, book) {
  const map = new Map();
  for (const item of entries(data, { ...book, group: null })) {
    const key = groupKey(item, book.mode);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(item);
  }
  return [...map]
    .map(([key, rows]) => ({ key, title: groupName(data, book.mode, key), rows }))
    .sort(
      (a, b) =>
        Number(!a.key) - Number(!b.key) ||
        (book.mode === 'month' ? b.key.localeCompare(a.key) : a.title.localeCompare(b.title, 'zh')),
    );
}

export const photo = (id, full = false) =>
  `<img data-media="${esc(id)}" ${full ? 'data-full' : ''} alt="照片">`;
export const imageTile = (
  data,
  p,
  choose = false,
) => `<button class="snap" ${act(choose ? 'cover-choose' : 'photos', p.id)} aria-label="${esc(tags(data, p).join(' · ') || '未分类照片')}">
  ${photo(p.id)}${p.id === data.coverId ? '<span class="is-cover">' + icon('Heart', 13) + ' 首页</span>' : ''}
</button>`;
const count = (rows) => {
  const n = rows.filter((r) => r.kind === 'photos').length;
  return (
    [n ? n + ' 张照片' : '', rows.length > n ? rows.length - n + ' 篇日记' : '']
      .filter(Boolean)
      .join(' · ') || '还没有内容'
  );
};
function folder(data, { key, title, rows }) {
  const lead = rows.find((r) => r.kind === 'photos');
  return `<button class="folder" ${act('book-open', key)}>
    <span class="folder-art">${lead ? photo(lead.id) : icon(rows.length ? 'NotebookPen' : 'FolderHeart', 32)}</span>
    <span class="fill"><b>${esc(title)}</b><small>${count(rows)}</small></span>${icon('ChevronRight', 16)}</button>`;
}
function timeline(data, rows) {
  const days = new Map();
  for (const row of rows) {
    if (!days.has(row.date)) days.set(row.date, []);
    days.get(row.date).push(row);
  }
  return [...days]
    .map(([date, day]) => {
      const pictures = day.filter((r) => r.kind === 'photos');
      const journals = day.filter((r) => r.kind === 'logs');
      return `<section class="memory-day">
    <div class="section"><h3>${date ? showDate(date, true) : '其他'}</h3><small>${count(day)}</small></div>
    ${pictures.length ? `<div class="snap-grid">${pictures.map((p) => imageTile(data, p)).join('')}</div>` : ''}
    ${journals
      .map(
        (l) => `<button class="journal" ${act('read-diary', l.id)}>
      <span class="journal-meta">${icon('NotebookPen', 15)} ${esc(personName(data.profile, l.author))} · ${esc(tags(data, { ...l, date: '' }).join(' · ') || '日记')} ${icon('ChevronRight', 14)}</span>
      <span class="diary">${esc(l.diary || l.companions || '一起度过的一天')}</span>
    </button>`,
      )
      .join('')}</section>`;
    })
    .join('');
}
export function bookPage(data, book) {
  const opened = book.group !== null;
  const subtitle = opened
    ? `<div class="section book-subtitle"><div class="steps">${ib('book-back', '返回分组', 'ChevronLeft')}<h2>${esc(groupName(data, book.mode, book.group))}</h2></div>
   </div>`
    : '';
  const content =
    book.mode === 'all' || opened
      ? timeline(data, entries(data, book))
      : groups(data, book)
          .map((g) => folder(data, g))
          .join('');
  return `<section class="book card">
    <div class="book-head"><div class="book-kinds">${Object.entries(kinds)
      .map(
        ([id, name]) =>
          `<button ${act('book-kind', id)} aria-pressed="${book.kind === id}">${name}<small>${id === 'all' ? data.photos.length + data.logs.length : data[id].length}</small></button>`,
      )
      .join('')}</div>
    <div class="steps">${btn('upload', '上传照片', 'ImagePlus', 'primary')}${btn('new-diary', '写日记', 'NotebookPen', 'soft')}</div></div>
    <div class="book-modes" aria-label="分组查看">${Object.entries(modes)
      .map(
        ([id, label]) =>
          `<button ${act('book-mode', id)} aria-pressed="${book.mode === id}">${label}</button>`,
      )
      .join('')}</div>
    ${subtitle}
    ${content ? (!opened && book.mode !== 'all' ? '<div class="folder-grid">' + content + '</div>' : content) : `<div class="empty book-empty"><span>${icon('Images', 38)}</span><h2>${opened ? '这里还没有回忆' : '把两个人的时光放在一起'}</h2><p>照片和日记会按月份自动归集。<br>不填标签也可以保存。</p></div>`}
  </section>`;
}

export function tagFields(data, item) {
  const select = (
    key,
    title,
  ) => `<label class="field">${title}<select name="${key}"><option value="">不设置</option>
    ${data[lists[key]].map((r) => `<option value="${esc(r.id)}" ${r.id === item[key] ? 'selected' : ''}>${esc(r.title)}</option>`).join('')}
    </select></label>`;
  return `<div class="tag-block"><div class="section"><h3>标签</h3><small>按日期自动归入月相册</small></div>
    <label class="field">日期<input type="date" name="date" min="1901-01-01" max="2099-12-31" value="${esc(item.date)}"></label>
    <div class="pair-fields">${select('activityId', '所属活动')}${select('eventId', '所属节日')}</div>
  </div>`;
}
export function uploadBody(data, seed) {
  return `<label class="photo-input">${icon('ImagePlus', 27)}<b>选择照片</b><small>JPG、PNG 或 WebP · 每次最多 12 张</small>
  <input type="file" name="pictures" accept="image/jpeg,image/png,image/webp" multiple></label>
  <div class="photo-previews"></div>
  <div class="original-tip">${icon('Cloud', 19)}<div><b>原图上传 · 每张最多 50 MB</b><small>原文件会保留拍摄时间、定位等信息。标签应用到本次选择的所有照片。</small></div></div>
  ${tagFields(data, seed)}
  <div class="transfer" hidden><div class="section"><span role="status"></span><button type="button" class="link">暂停</button></div><progress></progress></div>`;
}
export function coverGrid(data, month = 'all') {
  const rows = entries(data, { kind: 'photos', mode: 'month', group: month === 'all' ? null : month });
  return rows.map((p) => imageTile(data, p, true)).join('');
}
export function chooseCover(data) {
  if (!data.photos.length)
    return `<div class="empty cover-empty">${icon('Images', 38)}<h3>相册里还没有照片</h3><p>先在回忆册上传照片，再回来选择合照。</p>${btn('go', '去回忆册', 'BookHeart', 'soft', 'logs')}</div>`;
  const months = groups(data, { kind: 'photos', mode: 'month', group: null });
  return `<p>从相册选择一张照片。首页和加载页将同步使用这张合照。</p>
    <label class="field">月相册<select name="coverMonth"><option value="all">全部照片（${data.photos.length}）</option>${months.map((m) => `<option value="${esc(m.key)}">${esc(m.title)}（${m.rows.length}）</option>`).join('')}</select></label>
    <div class="snap-grid small-grid">${coverGrid(data)}</div>`;
}
export function personPicker(actor, profile, locked = {}) {
  const same = personName(profile, 'male') === personName(profile, 'female');
  return `<p>选择本机使用者。设置过身份密码的人需要输入 6 位数字才能进入。</p>
  <div class="who-choices">${['male', 'female'].map((a) => `<button ${act('set-actor', a)} aria-pressed="${a === actor}"><span>${icon(locked[a] ? 'LockKeyhole' : 'UserRound', 26)}</span><b>${esc(personName(profile, a))}</b><small>${same ? (a === 'male' ? '男生 · ' : '女生 · ') : ''}${a === actor ? '当前使用者' : locked[a] ? '需要密码' : '选择此身份'}</small></button>`).join('')}</div>`;
}
export function identityPage(state) {
  return `<div class="entrance"><div class="card who-intro"><div class="app-sign"><img src="icon.svg" alt="">我们的私人空间</div>
    <h1>谁在使用这台设备？</h1>${personPicker('', state.data.profile, state.locked)}
    ${btn('sync', '管理私人空间', 'Cloud', 'link')}</div></div>`;
}
export function auditRows(items, profile) {
  return items
    .map((item) => {
      const date = item.at && new Date(item.at);
      const time =
        item.action === '历史导入'
          ? '原始时间未知'
          : date && Number.isFinite(date.valueOf())
            ? date.toLocaleString('zh-CN', { hour12: false })
            : '历史导入';
      return `<li><span class="person-dot ${item.actor === 'female' ? 'pink' : ''}">${esc(personName(profile, item.actor))}</span>
      <div class="fill"><b>${esc(item.action)} · ${esc(item.kind)}</b>${item.detail ? '<p>' + esc(item.detail) + '</p>' : ''}<small>${esc(time)}</small></div></li>`;
    })
    .join('');
}
