import { esc, act, btn, ib, icon } from './view.mjs';
import { showDate } from './model.mjs';

const modes = { all: '全部', date: '日期', activityId: '活动', eventId: '节日', albumId: '子相册' };
const kinds = { all: '全部', photos: '照片', logs: '日记' };
const lists = { activityId: 'activities', eventId: 'events', albumId: 'albums' };
export const actorName = (value) => (value === 'male' ? '男方' : value === 'female' ? '女方' : '未知使用者');
export const newBook = () => ({ kind: 'all', mode: 'all', group: null });

export function groupName(data, mode, key) {
  if (!key) return '其他';
  if (mode === 'date') return showDate(key, true);
  return data[lists[mode]]?.find((item) => item.id === key)?.title || '其他';
}
export function tags(data, item) {
  return ['date', 'activityId', 'eventId', 'albumId']
    .filter((k) => item[k])
    .map((k) => groupName(data, k, item[k]));
}
export function entries(data, book) {
  const items = [];
  if (book.kind !== 'logs') for (const row of data.photos) items.push({ ...row, kind: 'photos' });
  if (book.kind !== 'photos') for (const row of data.logs) items.push({ ...row, kind: 'logs' });
  return items
    .reverse()
    .filter((item) => book.group === null || item[book.mode] === book.group)
    .sort((a, b) => b.date.localeCompare(a.date));
}
export function groups(data, book) {
  const map = new Map();
  for (const item of entries(data, { ...book, group: null })) {
    const key = item[book.mode] || '';
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(item);
  }
  if (book.mode === 'albumId' && book.kind === 'all')
    for (const album of data.albums) if (!map.has(album.id)) map.set(album.id, []);
  return [...map]
    .map(([key, rows]) => ({ key, title: groupName(data, book.mode, key), rows }))
    .sort(
      (a, b) =>
        Number(!a.key) - Number(!b.key) ||
        (book.mode === 'date' ? b.key.localeCompare(a.key) : a.title.localeCompare(b.title, 'zh')),
    );
}

export const photo = (id, full = false) =>
  `<img data-media="${esc(id)}" ${full ? 'data-full' : ''} alt="照片">`;
const imageTile = (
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
function timeline(data, rows, mode) {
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
    ${mode === 'date' ? '' : `<div class="section"><h3>${date ? showDate(date, true) : '其他'}</h3><small>${count(day)}</small></div>`}
    ${pictures.length ? `<div class="snap-grid">${pictures.map((p) => imageTile(data, p)).join('')}</div>` : ''}
    ${journals
      .map(
        (l) => `<button class="journal" ${act('read-diary', l.id)}>
      <span class="journal-meta">${icon('NotebookPen', 15)} ${actorName(l.author)} · ${esc(tags(data, { ...l, date: '' }).join(' · ') || '日记')} ${icon('ChevronRight', 14)}</span>
      <span class="diary">${esc(l.diary || l.companions || '一起度过的一天')}</span>
    </button>`,
      )
      .join('')}</section>`;
    })
    .join('');
}
export function bookPage(data, book) {
  const opened = book.group !== null;
  const custom = book.mode === 'albumId';
  const subtitle = opened
    ? `<div class="section book-subtitle"><div class="steps">${ib('book-back', '返回分组', 'ChevronLeft')}<h2>${esc(groupName(data, book.mode, book.group))}</h2></div>
   ${custom && book.group ? ib('albums', '编辑子相册', 'Pencil', book.group) : ''}</div>`
    : '';
  const content =
    book.mode === 'all' || opened
      ? timeline(data, entries(data, book), book.mode)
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
          `<button ${act('book-mode', id)} aria-pressed="${book.mode === id}">${id === 'all' ? '时间线' : label}</button>`,
      )
      .join('')}</div>
    ${subtitle}
    ${custom && !opened ? `<div class="section book-subtitle"><h3>自定义子相册</h3>${btn('albums', '新建子相册', 'Plus', 'link')}</div>` : ''}
    ${content ? (!opened && book.mode !== 'all' ? '<div class="folder-grid">' + content + '</div>' : content) : `<div class="empty book-empty"><span>${icon('Images', 38)}</span><h2>${opened ? '这里还没有回忆' : '把两个人的时光放在一起'}</h2><p>照片和日记可以放进同一个子相册。<br>不填标签也可以保存。</p></div>`}
  </section>`;
}

export function tagFields(data, item) {
  const select = (
    key,
    title,
  ) => `<label class="field">${title}<select name="${key}"><option value="">不设置</option>
    ${data[lists[key]].map((r) => `<option value="${esc(r.id)}" ${r.id === item[key] ? 'selected' : ''}>${esc(r.title)}</option>`).join('')}
    ${key === 'albumId' ? '<option value=":new:">＋ 新建子相册</option>' : ''}</select></label>`;
  return `<div class="tag-block"><div class="section"><h3>标签</h3><small>均可选填</small></div>
  <div class="pair-fields">
    <label class="field">日期<input type="date" name="date" min="1901-01-01" max="2099-12-31" value="${esc(item.date)}"></label>
    ${select('activityId', '所属活动')}${select('eventId', '所属节日')}${select('albumId', '所属子相册')}
  </div>
  <label class="field album-inline" hidden>子相册名称<input name="newAlbum" maxlength="40" placeholder="例如，海边的夏天"></label></div>`;
}
export function uploadBody(data, seed) {
  return `<label class="photo-input">${icon('ImagePlus', 27)}<b>选择照片</b><small>JPG、PNG 或 WebP · 每次最多 12 张</small>
  <input type="file" name="pictures" accept="image/jpeg,image/png,image/webp" multiple></label>
  <div class="photo-previews"></div>
  <div class="original-tip">${icon('Cloud', 19)}<div><b>原图上传 · 每张最多 50 MB</b><small>原文件会保留拍摄时间、定位等信息。标签应用到本次选择的所有照片。</small></div></div>
  ${tagFields(data, seed)}
  <div class="transfer" hidden><div class="section"><span role="status"></span><button type="button" class="link">暂停</button></div><progress></progress></div>`;
}
export function coverGrid(data, albumId = '') {
  const rows = data.photos.filter((p) => !albumId || p.albumId === albumId);
  return (
    rows
      .reverse()
      .map((p) => imageTile(data, p, true))
      .join('') || '<p>这个子相册暂无照片。</p>'
  );
}
export function chooseCover(data) {
  if (!data.photos.length)
    return `<div class="empty cover-empty">${icon('Images', 38)}<h3>相册里还没有照片</h3><p>先在回忆册上传照片，再回来选择合照。</p>${btn('go', '去回忆册', 'BookHeart', 'soft', 'logs')}</div>`;
  const albums = data.albums.filter((a) => data.photos.some((p) => p.albumId === a.id));
  return `<p>从相册选择一张照片。首页和加载页将同步使用这张合照。</p>
    ${albums.length ? `<label class="field">所属子相册<select name="coverAlbum"><option value="">全部照片（${data.photos.length}）</option>${albums.map((a) => `<option value="${esc(a.id)}">${esc(a.title)}</option>`).join('')}</select></label>` : '<h3>从相册选择</h3>'}
    <div class="snap-grid small-grid">${coverGrid(data)}</div>`;
}
export function personPicker(actor = '') {
  return `<p>选择这台设备的使用者。之后的照片、日记和操作都会标记为本人，随时可在设置中更换。</p>
    <div class="who-choices">${['male', 'female']
      .map(
        (a) => `<button ${act('set-actor', a)} aria-pressed="${a === actor}">
      <span>${icon('UserRound', 26)}</span><b>${actorName(a)}</b><small>${a === actor ? '当前使用者' : '选择 ' + actorName(a)}</small></button>`,
      )
      .join('')}</div>`;
}
export function identityPage(state) {
  return `<div class="entrance"><div class="card who-intro"><div class="app-sign"><img src="icon.svg" alt="">我们的私人空间</div>
    <h1>谁在使用这台设备？</h1>${personPicker()}
    ${btn('sync', '管理私人空间', 'Cloud', 'link')}</div></div>`;
}
export function auditRows(items) {
  return items
    .map((item) => {
      const date = item.at && new Date(item.at);
      const time =
        item.action === '历史导入'
          ? '原始时间未知'
          : date && Number.isFinite(date.valueOf())
            ? date.toLocaleString('zh-CN', { hour12: false })
            : '历史导入';
      return `<li><span class="person-dot ${item.actor === 'female' ? 'pink' : ''}">${actorName(item.actor)}</span>
      <div class="fill"><b>${esc(item.action)} · ${esc(item.kind)}</b>${item.detail ? '<p>' + esc(item.detail) + '</p>' : ''}<small>${esc(time)}</small></div></li>`;
    })
    .join('');
}
