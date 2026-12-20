import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { link, lstat, mkdir, open, realpath, unlink } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { digest, MAX_ATTACHMENT_BYTES, thumbnailOptions } from '../shared/attachments';
import type { AttachmentStorage, ThumbnailFormat, ThumbnailRenderer } from '../shared/server-registry';

export const sha256 = (content: Uint8Array) => createHash('sha256').update(content).digest('hex');
export function validSize(content: Uint8Array) {
  return content instanceof Uint8Array && content.byteLength > 0 && content.byteLength <= MAX_ATTACHMENT_BYTES;
}

export function matchesMime(content: Uint8Array, mime: string) {
  const bytes = Buffer.from(content.buffer, content.byteOffset, content.byteLength);
  switch (mime) {
    case 'image/png': return bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a';
    case 'image/jpeg': return bytes.subarray(0, 3).toString('hex') === 'ffd8ff';
    case 'image/webp': return bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP';
    case 'application/pdf': return bytes.toString('latin1', 0, 5) === '%PDF-';
    case 'text/plain': return !bytes.includes(0) && Buffer.from(bytes.toString()).equals(bytes);
    default: return false;
  }
}

function missing(error: unknown) {
  return (error as NodeJS.ErrnoException)?.code === 'ENOENT';
}

// A private, flat directory. Neither user filenames nor entity identifiers form paths.
export class LocalAttachmentStorage implements AttachmentStorage {
  private readonly root: string;
  constructor(root: string) {
    if (!root || root.split(/[\\/]/).includes('..')) throw new Error('Invalid storage root');
    this.root = resolve(root);
    if (this.root === dirname(this.root)) throw new Error('Invalid storage root');
  }

  private async path(key: string) {
    const file = resolve(this.root, key);
    if (!/^[a-z0-9][a-z0-9_-]{0,159}$/.test(key) || dirname(file) !== this.root) {
      throw new Error('Invalid storage key');
    }
    let current = this.root;
    while (current !== dirname(current)) current = dirname(current);
    for (const segment of this.root.slice(current.length).split(sep)) {
      current = resolve(current, segment);
      try {
        if (!(await lstat(current)).isDirectory()) throw new Error('Unsafe storage directory');
      } catch (error) {
        if (!missing(error)) throw error;
        await mkdir(current, { recursive: true, mode: 0o700 });
      }
    }
    if (await realpath(this.root) !== this.root) throw new Error('Unsafe storage root');
    try {
      const stat = await lstat(file);
      if (!stat.isFile() || stat.size > MAX_ATTACHMENT_BYTES) throw new Error('Unsafe storage object');
    } catch (error) {
      if (!missing(error)) throw error;
    }
    return file;
  }

  async read(key: string) {
    const file = await this.path(key);
    try {
      const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const stat = await handle.stat();
        if (!stat.isFile() || !stat.size || stat.size > MAX_ATTACHMENT_BYTES) throw new Error('Invalid object size');
        const bytes = Buffer.alloc(stat.size);
        const { bytesRead } = await handle.read(bytes);
        if (bytesRead !== stat.size) throw new Error('Incomplete object');
        return bytes;
      } finally { await handle.close(); }
    } catch (error) {
      if (missing(error)) return undefined;
      throw error;
    }
  }

  async putIfAbsent(key: string, content: Uint8Array) {
    if (!validSize(content)) throw new Error('Invalid object size');
    const file = await this.path(key);
    const temporary = resolve(this.root, '.' + randomUUID());
    const handle = await open(temporary, 'wx', 0o600);
    try {
      try { await handle.writeFile(content); } finally { await handle.close(); }
      try {
        await link(temporary, file);
        return true;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
        throw error;
      }
    } finally { await unlink(temporary); }
  }

  async remove(key: string) {
    const file = await this.path(key);
    try { await unlink(file); } catch (error) { if (!missing(error)) throw error; }
  }
}

type Preview = { status: 'ready'; key: string; content: Uint8Array } | { status: 'unsupported' | 'failed' };
type Source = { sha256: string; mimeType: string; encryptedFlag: boolean };

export class ThumbnailCachePipeline {
  private readonly pending = new Map<string, Promise<Preview>>();
  constructor(private readonly storage: AttachmentStorage,
    private readonly renderers = new Map<string, ThumbnailRenderer>()) {}

  registerRenderer(mime: string, renderer: ThumbnailRenderer) {
    if (this.renderers.has(mime)) throw new Error('Duplicate renderer');
    this.renderers.set(mime, renderer);
    return () => { if (this.renderers.get(mime) === renderer) this.renderers.delete(mime); };
  }

  async render(source: Source, load: () => Promise<Uint8Array>,
    options: { width?: number; format?: ThumbnailFormat } = {}): Promise<Preview> {
    if (source.encryptedFlag) return { status: 'unsupported' };
    const { width, format } = thumbnailOptions.parse(options);
    const key = 'thumb-' + digest.parse(source.sha256) + '-' + width + '-' + format;
    const flight = this.pending.get(key);
    if (flight) return flight;
    const generate = async (): Promise<Preview> => {
      const cached = await this.storage.read(key);
      const valid = (bytes: Uint8Array) => validSize(bytes) && matchesMime(bytes, 'image/' + format);
      if (cached) return valid(cached) ? { status: 'ready', key, content: cached } : { status: 'failed' };
      const renderer = this.renderers.get(source.mimeType);
      if (!renderer) return { status: 'unsupported' };
      const input = await load();
      if (!validSize(input) || sha256(input) !== source.sha256) return { status: 'failed' };
      const content = await renderer(input, { width, format });
      if (!valid(content)) return { status: 'failed' };
      if (await this.storage.putIfAbsent(key, content)) return { status: 'ready', key, content };
      const winner = await this.storage.read(key);
      return winner && valid(winner) ? { status: 'ready', key, content: winner } : { status: 'failed' };
    };
    const task = generate().catch((): Preview => ({ status: 'failed' })).finally(() => this.pending.delete(key));
    this.pending.set(key, task);
    return task;
  }
}
