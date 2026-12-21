const MiB = 1024 * 1024;
export const partSize = 2 * MiB;
const maxSize = 50 * MiB;
const suffix = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

export function fileSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < MiB) return Math.ceil(bytes / 1024) + ' KB';
  return (bytes / MiB).toFixed(1) + ' MB';
}

export function checkFile(file) {
  if (!file || !file.size || file.size > maxSize || !Object.hasOwn(suffix, file.type.toLowerCase()))
    throw Error('请选择 50 MB 以内、非空的 JPG、PNG 或 WebP 照片。');
}

function displayName(file, mime) {
  // Keep visible names short enough on all supported file systems. The
  // original file contents, including metadata, are never re-encoded.
  const value = file.name.replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '_').trim();
  const stem = value.replace(/\.[^.]*$/, '').trim() || 'photo';
  const encoder = new TextEncoder();
  if (value && encoder.encode(value).length <= 180) return value;
  let compact = '';
  for (const c of stem) {
    if (encoder.encode(compact + c).length > 174) break;
    compact += c;
  }
  return compact + '.' + suffix[mime];
}

function bytesToBase64(bytes) {
  if (bytes.toBase64) return bytes.toBase64();
  // Avoid exceeding the argument limit in older Android WebViews.
  const parts = [];
  for (let i = 0; i < bytes.length; i += 16384)
    parts.push(String.fromCharCode(...bytes.subarray(i, i + 16384)));
  return btoa(parts.join(''));
}

// Work on just one file at a time. Each chunk is a view over the same
// bytes that were hashed. A retry uses the same ID and identical chunks.
export async function sendOriginal(call, { file, id }, progress = () => {}, signal) {
  checkFile(file);
  const mime = file.type.toLowerCase();
  const name = displayName(file, mime);
  const size = file.size;
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length !== size) throw Error('无法完整读取照片，请重新选择。');
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  const sha256 = Array.from(new Uint8Array(hash), (v) => v.toString(16).padStart(2, '0')).join('');
  const count = Math.ceil(size / partSize);
  for (let index = 0; index < count; index++) {
    if (signal?.aborted) throw Error('已暂停。点继续上传即可重试。');
    const start = index * partSize;
    const end = Math.min(start + partSize, size);
    const chunk = bytesToBase64(bytes.subarray(start, end));
    const reply = await call('cloudOriginalPut', { id, index, chunk, size, sha256, name, mime });
    if (reply?.ok !== true || reply.complete !== (index === count - 1))
      throw Error('服务器未确认原图完整性，请重试。');
    progress(end);
  }
}
