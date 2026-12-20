import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { MAX_ATTACHMENT_BYTES } from '../src/shared/attachments';
import { LocalAttachmentStorage, sha256, ThumbnailCachePipeline } from '../src/server/attachment-storage';

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function fixture() {
  const base = await mkdtemp(join(tmpdir(), 'attachment-'));
  roots.push(base);
  const root = join(base, 'objects');
  return { base, root, store: new LocalAttachmentStorage(root) };
}

const bytes = Buffer.from('document');
const png = Buffer.from('89504e470d0a1a0a', 'hex');
const source = { mimeType: 'text/plain', sha256: sha256(bytes), encryptedFlag: false };

it('confines objects to the private root and refuses oversized reads and writes', async () => {
  const { store, root, base } = await fixture();
  for (const key of ['..', '../outside', '/outside', 'a/b', 'a\\b', 'a..b', '']) {
    await expect(store.putIfAbsent(key, bytes)).rejects.toThrow();
    await expect(store.read(key)).rejects.toThrow();
    await expect(store.remove(key)).rejects.toThrow();
  }
  const big = Buffer.alloc(MAX_ATTACHMENT_BYTES + 1);
  await expect(store.putIfAbsent('large', big)).rejects.toThrow();
  expect(await store.putIfAbsent('original', bytes)).toBe(true);
  expect(await store.putIfAbsent('original', png)).toBe(false);
  expect(await store.read('original')).toEqual(bytes);
  await writeFile(join(root, 'large'), big);
  await expect(store.read('large')).rejects.toThrow();
  await writeFile(join(base, 'outside'), bytes);
  await symlink(join(base, 'outside'), join(root, 'escape'));
  await expect(store.read('escape')).rejects.toThrow();
  await expect(store.putIfAbsent('escape', png)).rejects.toThrow();
  await expect(store.remove('escape')).rejects.toThrow();
  await symlink(base, join(root, 'link'));
  await expect(new LocalAttachmentStorage(join(root, 'link')).read('outside')).rejects.toThrow();
  await store.remove('original');
  expect(await store.read('original')).toBeUndefined();
});

it('coalesces concurrent renders and persists variants independently across pipelines', async () => {
  const { store } = await fixture();
  const pipeline = new ThumbnailCachePipeline(store);
  const load = vi.fn(async () => bytes);
  const render = vi.fn(async () => png);
  pipeline.registerRenderer(source.mimeType, render);
  const [first, second] = await Promise.all([pipeline.render(source, load), pipeline.render(source, load)]);
  expect(first).toMatchObject({ status: 'ready', key: 'thumb-' + source.sha256 + '-256-png' });
  expect(second).toEqual(first);
  expect(await new ThumbnailCachePipeline(store).render(source, load)).toEqual(first);
  expect(render).toHaveBeenCalledTimes(1);
  expect(load).toHaveBeenCalledTimes(1);
  expect(await pipeline.render({ ...source, encryptedFlag: true }, load)).toEqual({ status: 'unsupported' });
  expect(await pipeline.render(source, load, { width: 90 })).toMatchObject({ key: 'thumb-' + source.sha256 + '-90-png' });
  expect(await pipeline.render(source, load, { format: 'jpeg' })).toEqual({ status: 'failed' });
  expect(render).toHaveBeenCalledTimes(3);
});

it('fails safely on a bad digest or renderer failure and can retry without a poisoned cache', async () => {
  const { store } = await fixture();
  const pipeline = new ThumbnailCachePipeline(store);
  const load = async () => bytes;
  expect(await pipeline.render(source, load)).toEqual({ status: 'unsupported' });
  const render = vi.fn(async () => png).mockRejectedValueOnce(new Error('renderer unavailable'));
  pipeline.registerRenderer(source.mimeType, render);
  expect(await pipeline.render(source, async () => png)).toEqual({ status: 'failed' });
  expect(render).not.toHaveBeenCalled();
  expect(await pipeline.render(source, load)).toEqual({ status: 'failed' });
  expect(await pipeline.render(source, load)).toMatchObject({ status: 'ready' });
});
