import { personName } from './model.mjs';
import { act, btn, ib, esc, icon } from './view.mjs';
import {
  newLikes,
  checkLikes,
  personLabel,
  likeResults,
  likeImage,
  attitude,
  symbols,
  choices,
} from './likes.mjs';
import { identityError } from './identity.mjs';
import { checkFile, sendOriginal, fileSize } from './original.mjs';
import { photoLibrary } from './media.mjs';

const time = (value) =>
  new Date(value).toLocaleString('zh-CN', {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
const options = (values, chosen) =>
  values
    .map(
      ([key, title]) =>
        `<option value="${esc(key)}" ${chosen === key ? 'selected' : ''}>${esc(title)}</option>`,
    )
    .join('');
const select = (label, name, values, chosen) =>
  `<label class="field">${label}<select name="${name}">${options(values, chosen)}</select></label>`;
const toggle = (key, label, on, disabled = false) =>
  `<label class="toggle"><span>${label}</span><input type="checkbox" name="${key}" ${on ? 'checked' : ''} ${disabled ? 'disabled' : ''}></label>`;

export function createLikes({
  ui,
  getState,
  call,
  dialog,
  root,
  modal,
  submit,
  render,
  close,
  toast,
  handleError,
}) {
  const uploads = new WeakMap();
  const scoped = (method, args) => call(method, { ...args, scope: 'likes' });
  const photos = photoLibrary(
    async (method, args) => {
      const view = ui.likes;
      try {
        return await scoped(method, args);
      } catch (error) {
        if (view === ui.likes && error.message === 'IDENTITY_REQUIRED') handleError(error);
        throw error;
      }
    },
    handleError,
    'data-like-media',
  );
  const item = (id) => ui.likes.data.items.find((i) => i.id === id);
  const category = (id) => ui.likes.data.categories.find((c) => c.id === id);
  function clear() {
    photos.reset();
    ui.likes = newLikes(getState().actor);
  }
  function paint(element) {
    photos.paint(element);
  }
  function results() {
    const board = root.querySelector('.likes-board');
    if (!board) return;
    board.innerHTML = likeResults(getState(), ui.likes);
    photos.paint(root);
  }
  function update(view, data) {
    view.data = checkLikes(data, getState().actor);
    view.error = '';
    if (view.category && !category(view.category)) view.category = '';
    photos.reset();
  }
  async function refresh(auto = false) {
    const view = ui.likes;
    if (ui.section !== 'likes' || !getState().actor) return;
    const source = view.data;
    try {
      const data = await call('cloudLikes');
      if (view !== ui.likes || view.data !== source || (auto && dialog.open)) return;
      if (data.revision === source?.revision) return;
      update(view, data);
      render();
    } catch (error) {
      if (view !== ui.likes) return;
      if (['IDENTITY_REQUIRED', 'UNAUTHORIZED'].includes(error.message)) return handleError(error);
      view.error = identityError(error).message;
      if (!source) render();
      else if (!auto) toast(view.error);
    }
  }
  function show(title, body, actions, kind, id = '') {
    modal(title, body, actions, kind);
    const form = dialog.querySelector('form');
    form.dataset.id = id;
    paint(dialog);
  }
  function edit(id = '', subject = '') {
    const { data, actor, locked } = getState(),
      view = ui.likes;
    const v = item(id) || {
      subject: subject || view.subject,
      categoryId: view.category || view.data.categories[0].id,
      attitude: 'like',
      author: actor,
    };
    const mine = actor === v.author;
    const canHide = mine && locked[actor];
    const hint = !mine
      ? '只有记录者可以更改可见性。'
      : !canHide
        ? '仅自己可见需要身份密码。' + btn('like-setup-pin', '设置密码', null, 'link')
        : v.private
          ? '改为共享后，对方也能看到内容和图片。'
          : '仅自己能查看私密条目和配图，分类名称始终共享。';
    show(
      id ? '编辑喜好' : '记一条喜好',
      `<div class="pair-fields">${select(
        '关于谁',
        'subject',
        ['male', 'female'].map((k) => [k, personLabel(data.profile, k)]),
        v.subject,
      )}
      ${select(
        '分类',
        'categoryId',
        view.data.categories.map((c) => [c.id, c.title]),
        v.categoryId,
      )}</div>
      <label class="field">喜好内容<input name="title" required maxlength="120" value="${esc(v.title)}" placeholder="例如，奶茶三分糖，去冰"></label>
      <div class="attitude-picker" role="group" aria-label="喜好态度">
        ${Object.keys(choices)
          .map(
            (k) =>
              `<button ${act('like-attitude', k)} aria-pressed="${k === v.attitude}">${attitude(k)}</button>`,
          )
          .join('')}
      </div><input type="hidden" name="attitude" value="${v.attitude}">
      <label class="field">备注 · 选填<textarea name="notes" maxlength="4000" placeholder="还想记住哪些小细节？">${esc(v.notes)}</textarea></label>
      <div class="like-photo-field">
        <label>${icon('ImagePlus', 19)}<b>${v.photoId ? '更换原图' : '添加原图'}</b><input type="file" name="likePicture" accept="image/jpeg,image/png,image/webp"></label>
        <span class="like-preview">${v.photoId ? likeImage(v.photoId) : ''}</span>
        <button class="ib" ${act('like-detach')} aria-label="移除配图" ${v.photoId ? '' : 'hidden'}>${icon('X', 17)}</button>
      </div>
      <div class="like-switches">${toggle('pinned', icon('Pin', 16) + '置顶', v.pinned)}
      ${toggle('private', icon('LockKeyhole', 16) + '仅我可见', v.private, !canHide)}</div>
      <small class="privacy-hint">${hint}</small>`,
      btn('close', '取消') + submit('保存喜好'),
      'like-edit',
      id,
    );
  }
  function detail(id) {
    const v = item(id);
    const { profile } = getState().data;
    const who = (k) => esc(personName(profile, k));
    const c = category(v.categoryId);
    show(
      personLabel(profile, v.subject) + '的喜好',
      `<div class="like-detail">
      <div>${attitude(v.attitude)}<span>${icon(c.icon, 16)} ${esc(c.title)}</span>${v.private ? `<span>${icon('LockKeyhole', 15)}仅我可见</span>` : ''}${v.pinned ? icon('Pin', 15) : ''}</div>
      <h2>${esc(v.title)}</h2>
      ${v.notes ? `<p>${esc(v.notes)}</p>` : ''}
      ${
        v.photoId
          ? `<div class="like-attachment">${likeImage(v.photoId, true)}${btn('like-download', '保存原图到本机', 'Download', 'soft', id)}
      <small>保存的副本可在应用外查看，不受身份密码保护。</small></div>`
          : ''
      }
      <small>${who(v.author)} 记录于 ${esc(time(v.createdAt))}</small>
      ${v.updatedAt !== v.createdAt ? `<small>${who(v.editor)} 更新于 ${esc(time(v.updatedAt))}</small>` : ''}</div>`,
      btn('like-delete', '删除', 'Trash2', 'danger', id) + btn('like-edit', '编辑', 'Pencil', 'primary', id),
      'like-detail',
      id,
    );
  }
  function picture(input) {
    const file = input.files[0];
    if (!file) return;
    const form = input.form;
    try {
      checkFile(file);
    } catch (e) {
      input.value = '';
      throw e;
    }
    uploads.set(form, { file, id: crypto.randomUUID() });
    const img = document.createElement('img');
    const url = URL.createObjectURL(file);
    img.alt = '选中的喜好配图';
    img.onload = img.onerror = () => URL.revokeObjectURL(url);
    img.src = url;
    form.querySelector('.like-preview').replaceChildren(img);
    form.querySelector('.like-photo-field b').textContent = '更换原图 · ' + fileSize(file.size);
    form.querySelector('[data-action=like-detach]').hidden = false;
    form.querySelector('.error').textContent = '';
  }
  function categories() {
    const list = ui.likes.data.categories;
    show(
      '分类管理',
      `<p>两人共用这些分类。可以调整顺序，点名称编辑。</p>
      <div class="like-manage">${list
        .map(
          (c, i) => `<div>
      ${btn('like-category-edit', c.title, c.icon, 'link', c.id)}
      <button ${act('like-up', c.id)} aria-label="上移" class="ib" ${i ? '' : 'disabled'}>${icon('ArrowUp', 17)}</button>
      <button ${act('like-down', c.id)} aria-label="下移" class="ib" ${i + 1 < list.length ? '' : 'disabled'}>${icon('ArrowDown', 17)}</button>
      </div>`,
        )
        .join('')}</div>`,
      btn('close', '完成') + btn('like-category-add', '新建分类', 'Plus', 'primary'),
      'like-categories',
    );
  }
  function editCategory(id) {
    const c = category(id) || { title: '', icon: 'Tags' };
    show(
      id ? '编辑分类' : '新建分类',
      `<label class="field">分类名<input name="title" required maxlength="16" placeholder="例如，周末出行" value="${esc(c.title)}"></label>
      <div class="like-symbols">${Object.entries(symbols)
        .map(
          ([key, title]) =>
            `<button class="ib" ${act('like-symbol', key)} title="${title}" aria-label="${title}" aria-pressed="${key === c.icon}">${icon(key, 21)}</button>`,
        )
        .join('')}</div>
      <input type="hidden" name="icon" value="${c.icon}"><small>两人都能看到分类名称，请避免写入惊喜内容。</small>`,
      (id && id !== 'other'
        ? btn('like-category-remove', '删除分类', null, 'danger', id)
        : btn('like-categories', '返回')) + submit(),
      'like-category',
      id,
    );
  }

  async function write(body) {
    const view = ui.likes;
    const send = (revision) => call('cloudLikeWrite', { revision, ...body });
    let next;
    try {
      next = await send(view.data.revision);
    } catch (e) {
      if (e.message !== 'CONFLICT') throw e;
      const latest = checkLikes(await call('cloudLikes'), getState().actor);
      if (ui.likes !== view) return;
      const id = body.item?.id || body.id;
      const same =
        JSON.stringify(latest.categories) === JSON.stringify(view.data.categories) &&
        JSON.stringify(latest.items.find((i) => i.id === id)) === JSON.stringify(item(id));
      if (!same) {
        const error = dialog.querySelector('.error');
        error.innerHTML = `对方也修改了这条喜好或分类。请保留需要的文字，再重新打开。
          ${btn('like-discard', '放弃本次编辑并刷新', 'RefreshCw', 'link')}`;
        error.scrollIntoView({ block: 'nearest' });
        return;
      }
      next = await send(latest.revision);
    }
    if (ui.likes !== view) return;
    update(view, next);
    if (body.action === 'save') {
      const { subject, categoryId } = body.item;
      view.subject = subject;
      view.filter = 'all';
      view.query = '';
      if (view.category) view.category = categoryId;
      view.folded.delete(subject + '/' + categoryId);
    }
    render();
    if (body.action === 'categories') categories();
    else {
      close();
      toast(body.action === 'delete' ? '喜好已删除' : '已记入喜好手册');
    }
  }
  function saveCategories(categories) {
    const names = categories.map((c) => c.title.toLowerCase());
    if (names.some((v) => !v) || new Set(names).size !== names.length) throw Error('请填写不重复的分类名。');
    if (categories.length > 30) throw Error('最多可设置 30 个分类。');
    return write({ action: 'categories', categories });
  }
  async function save(form) {
    const { id, form: kind } = form.dataset;
    const fields = form.elements;
    const value = (k) => fields.namedItem(k).value.trim();
    if (kind === 'like-delete') return write({ action: 'delete', id });
    if (kind === 'like-category-delete')
      return saveCategories(ui.likes.data.categories.filter((c) => c.id !== id));
    if (kind === 'like-category') {
      const categories = [...ui.likes.data.categories];
      const c = { id: id || crypto.randomUUID(), title: value('title'), icon: value('icon') };
      if (id) categories[categories.findIndex((v) => v.id === id)] = c;
      else categories.push(c);
      return saveCategories(categories);
    }
    if (kind !== 'like-edit') return;
    const original = item(id);
    const draft = {
      id: id || (form.dataset.draft ||= crypto.randomUUID()),
      subject: value('subject'),
      categoryId: value('categoryId'),
      attitude: value('attitude'),
      title: value('title'),
      notes: value('notes'),
      private: fields.private.checked,
      pinned: fields.pinned.checked,
      photoId: form.dataset.detach ? '' : original?.photoId || '',
    };
    if (!draft.title) throw Error('请填写想记住的喜好。');
    if (original?.private && !draft.private && !form.querySelector('[name=shareConfirmed]')?.checked) {
      if (!form.querySelector('[name=shareConfirmed]'))
        form
          .querySelector('.fields')
          .insertAdjacentHTML('beforeend', toggle('shareConfirmed', '确认将此条内容和配图分享给对方', false));
      throw Error('这条记录原来仅你可见。请确认公开范围后再保存。');
    }
    const upload = uploads.get(form);
    const button = form.querySelector('[type=submit]');
    const label = button.innerHTML;
    form.inert = true;
    try {
      if (upload) {
        if (!upload.done) {
          button.textContent = '正在上传原图…';
          await sendOriginal(
            scoped,
            upload,
            (n) => (button.textContent = '上传 ' + Math.floor((100 * n) / upload.file.size) + '%'),
          );
          upload.done = true;
        }
        draft.photoId = upload.id;
      }
      button.textContent = '正在保存…';
      await write({ action: 'save', item: draft });
    } finally {
      form.inert = false;
      button.innerHTML = label;
    }
  }
  async function action(name, id, button) {
    const view = ui.likes;
    if (name === 'like-reload') return refresh();
    if (!view.data) return toast('请等待喜好加载完成。');
    const form = button.form;
    switch (name) {
      case 'like-new':
        return edit('', id);
      case 'like-edit':
        return edit(id);
      case 'like-open':
        return detail(id);
      case 'like-categories':
        return categories();
      case 'like-category-add':
      case 'like-category-edit':
        return editCategory(id);
      case 'like-discard':
        close();
        return refresh();
      case 'like-download': {
        const photoId = item(id).photoId;
        if (!photoId) return;
        const original = button.innerHTML;
        button.disabled = true;
        button.textContent = '正在下载原图…';
        try {
          const result = await scoped('cloudOriginalSave', { id: photoId });
          if (result?.ok) toast('原图已保存到本机');
        } finally {
          button.disabled = false;
          button.innerHTML = original;
        }
        return;
      }
      case 'like-delete':
        return show(
          '删除喜好',
          `<p>确定删除「${esc(item(id).title)}」和关联配图吗？删除后无法撤销。</p>`,
          btn('close', '取消') + submit('确认删除'),
          'like-delete',
          id,
        );
      case 'like-category-remove':
        return show(
          '删除分类',
          `<p>确定删除「${esc(category(id).title)}」吗？仍有记录的分类无法删除。</p>`,
          btn('like-categories', '返回') + submit('确认删除'),
          'like-category-delete',
          id,
        );
      case 'like-up':
      case 'like-down': {
        const categories = [...view.data.categories];
        const pos = categories.findIndex((c) => c.id === id);
        const next = pos + (name === 'like-up' ? -1 : 1);
        const scroll = dialog.scrollTop;
        if (!categories[next]) return;
        [categories[pos], categories[next]] = [categories[next], categories[pos]];
        await saveCategories(categories);
        dialog.scrollTop = scroll;
        return;
      }
      case 'like-symbol':
      case 'like-attitude':
        form.elements.namedItem(name === 'like-symbol' ? 'icon' : 'attitude').value = id;
        for (const b of button.parentNode.querySelectorAll('button'))
          b.setAttribute('aria-pressed', String(b === button));
        return;
      case 'like-detach':
        uploads.delete(form);
        form.elements.likePicture.value = '';
        form.dataset.detach = '1';
        button.hidden = true;
        form.querySelector('.like-preview').replaceChildren();
        form.querySelector('.like-photo-field b').textContent = '添加原图';
        return;
      case 'like-fold':
        if (view.folded.has(id)) view.folded.delete(id);
        else view.folded.add(id);
        results();
        return;
      case 'like-scroll': {
        const bar = root.querySelector('.like-category-list');
        bar.scrollTo({
          left:
            bar.scrollLeft + bar.clientWidth >= bar.scrollWidth - 2
              ? 0
              : bar.scrollLeft + bar.clientWidth * 0.8,
          behavior: 'smooth',
        });
        return;
      }
      case 'like-subject':
        view.subject = id;
        break;
      case 'like-category':
        view.category = id;
        break;
      case 'like-filter':
        view.filter = id;
        break;
      case 'like-clear':
        view.query = view.category = '';
        view.filter = 'all';
        break;
      default:
        return;
    }
    view.folded.clear();
    render();
  }
  root.addEventListener('input', (e) => {
    if (e.target.name !== 'likeSearch') return;
    ui.likes.query = e.target.value;
    ui.likes.folded.clear();
    results();
  });
  let start;
  root.addEventListener(
    'touchstart',
    (e) => {
      const touch = e.touches[0];
      start =
        e.touches.length === 1 && e.target.closest('.likes-board')
          ? { x: touch.clientX, y: touch.clientY }
          : null;
    },
    { passive: true },
  );
  root.addEventListener(
    'touchend',
    (e) => {
      if (!start || ui.section !== 'likes') return;
      const dx = e.changedTouches[0].clientX - start.x,
        dy = e.changedTouches[0].clientY - start.y;
      start = null;
      if (
        Math.abs(dx) < 65 ||
        Math.abs(dx) < Math.abs(dy) * 2 ||
        !window.matchMedia('(max-width:800px)').matches
      )
        return;
      ui.likes.subject = dx < 0 ? 'female' : 'male';
      render();
    },
    { passive: true },
  );
  return { clear, paint, save, refresh, action, picture };
}
