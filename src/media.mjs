import { checkFile, fileSize, sendOriginal } from './original.mjs';

const maxFiles = 12;
const items = new WeakMap();
export function selectFiles(input) {
  const form = input.form;
  const container = form.querySelector('.photo-previews');
  const files = Array.from(input.files);
  if (!files.length) return;
  items.delete(form);
  form.querySelector('.transfer').hidden = true;
  form.querySelector('[type=submit]').textContent = '上传原图';
  container.replaceChildren();
  form.querySelector('.photo-input b').textContent = '选择照片';
  if (files.length > maxFiles) {
    input.value = '';
    throw Error('一次最多上传 12 张照片，请分批选择。');
  }
  try {
    files.forEach(checkFile);
  } catch (error) {
    input.value = '';
    throw error;
  }
  const selected = files.map((file) => ({ file, id: crypto.randomUUID() }));
  items.set(form, selected);
  form.querySelector('.error').textContent = '';
  form.querySelector('.photo-input b').textContent =
    '已选 ' +
    selected.length +
    ' 张 · ' +
    fileSize(files.reduce((sum, f) => sum + f.size, 0)) +
    ' · 重新选择';
  for (const { file } of selected) {
    const img = document.createElement('img');
    const src = URL.createObjectURL(file);
    img.alt = '待上传照片';
    img.onload = img.onerror = () => URL.revokeObjectURL(src);
    img.src = src;
    container.appendChild(img);
  }
}

export function jpeg(value) {
  if (
    typeof value !== 'string' ||
    value.length > 4194304 ||
    !value.startsWith('/9j/') ||
    /[^a-zA-Z0-9+/=]/.test(value)
  )
    throw Error('照片内容不完整。');
  return 'data:image/jpeg;base64,' + value;
}

export function photoLibrary(call, onUnauthorized, attribute = 'data-media') {
  const cache = new Map(),
    waiting = new Map();
  let epoch = 0;
  function remember(key, value) {
    cache.delete(key);
    cache.set(key, value);
    const full = key.startsWith('full/');
    const keys = Array.from(cache.keys()).filter((k) => k.startsWith('full/') === full);
    if (keys.length > (full ? 2 : 90)) cache.delete(keys[0]);
  }
  function read(id, thumb = true) {
    const key = (thumb ? 'thumb/' : 'full/') + id;
    if (cache.has(key)) return Promise.resolve(cache.get(key));
    if (waiting.has(key)) return waiting.get(key);
    const stamp = epoch;
    const task = call('cloudMediaGet', { id, thumb })
      .then((result) => {
        if (stamp !== epoch) throw Error('登录已变更。');
        jpeg(result.image);
        remember(key, result);
        return result;
      })
      .catch((error) => {
        if (stamp === epoch && error.message === 'UNAUTHORIZED') onUnauthorized(error);
        throw error;
      })
      .finally(() => {
        if (stamp === epoch) waiting.delete(key);
      });
    waiting.set(key, task);
    return task;
  }
  async function load(img) {
    if (!img.isConnected) return;
    const id = img.getAttribute(attribute);
    try {
      const { image } = await read(id, !img.hasAttribute('data-full'));
      if (!img.isConnected || img.getAttribute(attribute) !== id) return;
      img.src = jpeg(image);
      img.classList.add('ready');
    } catch {
      if (img.isConnected) {
        img.alt = '加载失败';
        img.classList.add('unavailable');
      }
    }
  }
  const queue = [];
  let running = 0;
  function drain() {
    while (queue.length && running < 2) {
      const next = queue.shift();
      if (!next.isConnected) continue;
      running++;
      load(next).finally(() => {
        running--;
        drain();
      });
    }
  }
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries)
        if (entry.isIntersecting) {
          observer.unobserve(entry.target);
          queue.push(entry.target);
        }
      drain();
    },
    { rootMargin: '150px' },
  );
  function paint(scope) {
    if (scope.id === 'root') observer.disconnect();
    for (const img of scope.querySelectorAll(`img[${attribute}]`)) {
      if (img.hasAttribute('data-full')) void load(img);
      else observer.observe(img);
    }
  }
  function reset() {
    epoch++;
    observer.disconnect();
    queue.length = 0;
    cache.clear();
    waiting.clear();
  }
  async function upload(form) {
    const selected = items.get(form);
    if (!selected?.length) throw Error('请先选择照片。');
    const button = form.querySelector('[type=submit]');
    const transfer = form.querySelector('.transfer');
    const progress = transfer.querySelector('progress');
    const label = transfer.querySelector('span');
    const pause = transfer.querySelector('button');
    const controls = [...form.querySelectorAll('.fields > :not(.transfer), footer')];
    const controller = new AbortController();
    const total = selected.reduce((sum, { file }) => sum + file.size, 0);
    const done = () => selected.reduce((sum, item) => (item.done ? sum + item.file.size : sum), 0);
    const update = (loaded) => {
      progress.value = loaded;
      label.textContent =
        '第 ' + i + ' / ' + selected.length + ' 张 · ' + fileSize(loaded) + ' / ' + fileSize(total);
    };
    let i = 0;
    controls.forEach((el) => (el.inert = true));
    form.querySelector('.error').textContent = '';
    button.textContent = '正在上传…';
    transfer.hidden = false;
    progress.max = total;
    pause.hidden = false;
    pause.disabled = false;
    pause.onclick = () => {
      controller.abort();
      pause.disabled = true;
      button.textContent = '正在暂停…';
    };
    transfer.scrollIntoView({ block: 'nearest' });
    try {
      for (const item of selected) {
        i++;
        if (item.done) continue;
        const sent = done();
        update(sent);
        await sendOriginal(call, item, (amount) => update(sent + amount), controller.signal);
        item.done = true;
        if (controller.signal.aborted) throw Error('已暂停。点继续上传即可重试。');
      }
      label.textContent = '原图已校验 · 正在保存标签';
      button.textContent = '保存';
      return selected.map((item) => item.id);
    } catch (error) {
      label.textContent =
        '已完成 ' + selected.filter((item) => item.done).length + ' / ' + selected.length + ' 张';
      button.textContent = '继续上传';
      if (error.message === 'UNAUTHORIZED' || controller.signal.aborted) throw error;
      throw Error('第 ' + i + ' 张上传失败。' + error.message);
    } finally {
      controls.forEach((el) => (el.inert = false));
      pause.hidden = true;
      pause.onclick = null;
    }
  }
  return { read, paint, reset, upload };
}
