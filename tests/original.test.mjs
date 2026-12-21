import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { sendOriginal, partSize, checkFile } from '../src/original.mjs';

const digest = (b) => createHash('sha256').update(b).digest('hex');

test('原图上传保留每一字节及 EXIF，分片边界和进度准确', async () => {
  for (const [size, type] of [
    [768, 'jpeg'],
    [partSize, 'png'],
    [partSize * 2 + 19, 'webp'],
  ]) {
    const data = Buffer.alloc(size, 255);
    data.write('Exif\0\0Camera original', 20);
    const file = new File([data], '第一次约会.' + type, { type: 'image/' + type });
    const id = randomUUID();
    const received = [],
      progress = [];
    await sendOriginal(
      async (method, args) => {
        assert.equal(method, 'cloudOriginalPut');
        assert.equal(args.id, id);
        assert.equal(args.index, received.length);
        assert.equal(args.size, size);
        assert.equal(args.name, file.name);
        assert.equal(args.mime, file.type);
        assert.equal(args.sha256, digest(data));
        const bytes = Buffer.from(args.chunk, 'base64');
        assert.equal(bytes.length, Math.min(partSize, size - received.length * partSize));
        received.push(bytes);
        return { ok: true, complete: received.length === Math.ceil(size / partSize) };
      },
      { file, id },
      (amount) => progress.push(amount),
    );
    assert.deepEqual(data, Buffer.concat(received));
    assert.deepEqual(
      progress,
      received.map((_, i) => Math.min((i + 1) * partSize, size)),
    );
  }
});

test('未确认完整的原件不能作为成功上传，拒绝超限或不支持的文件', async () => {
  const entry = { file: new File(['x'], '合照.jpg', { type: 'image/jpeg' }), id: randomUUID() };
  for (const result of [null, { ok: false, complete: true }, { ok: true, complete: false }, { ok: true }]) {
    await assert.rejects(
      sendOriginal(async () => result, entry),
      /完整性/,
    );
  }
  for (const file of [
    { size: 0, type: 'image/jpeg' },
    { size: 4, type: 'image/svg+xml' },
    { size: 52428801, type: 'image/png' },
  ])
    assert.throws(() => checkFile(file), /50 MB/);
  checkFile({ size: 52428800, type: 'image/png' });
});

test('暂停后以原 id 重试，发送内容不变，超长文件名在 180 字节内', async () => {
  const controller = new AbortController();
  const entry = {
    file: new File([Buffer.alloc(partSize + 1)], '照片'.repeat(120) + '.png', { type: 'image/png' }),
    id: randomUUID(),
  };
  let first;
  await assert.rejects(
    sendOriginal(
      async (_, args) => {
        first = args;
        controller.abort();
        return { ok: true, complete: false };
      },
      entry,
      undefined,
      controller.signal,
    ),
    /暂停/,
  );
  assert.ok(Buffer.byteLength(first.name) <= 180);
  assert.ok(first.name.endsWith('.png'));
  await sendOriginal(async (_, args) => {
    if (!args.index) assert.deepEqual(args, first);
    return { ok: true, complete: args.index === 1 };
  }, entry);
});
