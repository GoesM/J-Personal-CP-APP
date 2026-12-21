const maxFiles = 12;
const encoded = (canvas, q) => canvas.toDataURL('image/jpeg', q).split(',')[1];

function scale(bitmap, limit) {
  const canvas = document.createElement('canvas');
  const factor = Math.min(1, limit / Math.max(bitmap.width, bitmap.height));
  canvas.width = Math.max(1, Math.round(bitmap.width * factor));
  canvas.height = Math.max(1, Math.round(bitmap.height * factor));
  const ctx = canvas.getContext('2d', { alpha: false });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas;
}

export async function encodePhoto(file) {
  if (!file || !file.size || file.size > 50 * 1024 * 1024 || !/^image\/(jpeg|png|webp)$/i.test(file.type))
    throw Error('请选择 50 MB 以内的 JPG、PNG 或 WebP 照片。');
  let bitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    if (bitmap.width * bitmap.height > 80000000) throw Error();
    // Canvas re-encoding removes source metadata, including GPS and device details.
    const thumb = encoded(scale(bitmap, 480), 0.8);
    for (const size of [2560, 1920, 1280]) {
      const canvas = scale(bitmap, size);
      for (const q of [0.9, 0.78, 0.65]) {
        const image = encoded(canvas, q);
        if (image && thumb && image.length + thumb.length < 4 * 1024 * 1024 - 2048) return { image, thumb };
      }
    }
  } catch {
    throw Error('无法解码这张照片，请换用清晰的 JPG、PNG 或 WebP 文件。');
  } finally {
    bitmap?.close();
  }
  throw Error('照片压缩后仍然太大，请缩小尺寸后重试。');
}

const items = new WeakMap();
export function selectFiles(input) {
  const form = input.form;
  const container = form.querySelector('.photo-previews');
  const files = Array.from(input.files);
  if (!files.length) return;
  items.delete(form);
  container.replaceChildren();
  form.querySelector('.photo-input b').textContent = '选择照片';
  if (files.length > maxFiles) {
    input.value = '';
    throw Error('一次最多上传 12 张照片，请分批选择。');
  }
  if (files.some((f) => !/^image\/(jpeg|png|webp)$/i.test(f.type) || f.size > 50 * 1024 * 1024)) {
    input.value = '';
    throw Error('请选择 50 MB 以内的 JPG、PNG 或 WebP。');
  }
  const selected = files.map((file) => ({ file, id: crypto.randomUUID() }));
  items.set(form, selected);
  form.querySelector('.error').textContent = '';
  form.querySelector('.photo-input b').textContent = '已选 ' + selected.length + ' 张 · 重新选择';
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

export function photoLibrary(call, onUnauthorized) {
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
      .then(({ image }) => {
        if (stamp !== epoch) throw Error('登录已变更。');
        jpeg(image);
        remember(key, image);
        return image;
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
    const id = img.dataset.media;
    try {
      const image = await read(id, !img.hasAttribute('data-full'));
      if (!img.isConnected || img.dataset.media !== id) return;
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
    for (const img of scope.querySelectorAll('img[data-media]')) {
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
    const text = button.innerHTML;
    form.inert = true;
    let i = 0;
    try {
      for (const item of selected) {
        i++;
        if (item.done) continue;
        button.textContent = '上传中 ' + i + ' / ' + selected.length;
        const body = await encodePhoto(item.file);
        if (!(await call('cloudMediaPut', { id: item.id, ...body }))?.ok) throw Error('服务器未确认上传。');
        remember('thumb/' + item.id, body.thumb);
        item.done = true;
      }
      return selected.map((item) => item.id);
    } catch (error) {
      if (error.message === 'UNAUTHORIZED') throw error;
      throw Error('第 ' + i + ' 张未上传。' + error.message);
    } finally {
      form.inert = false;
      button.innerHTML = text;
    }
  }
  return { read, paint, reset, upload };
}
