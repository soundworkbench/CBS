import { createHash } from 'node:crypto';
import fs, {
  chmodSync, closeSync, lstatSync, mkdirSync, openSync, readFileSync,
  realpathSync, rmdirSync, rmSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';

export interface DrawingEntry {
  segments: string[];
  stamp: 'sample' | 'trial' | 'formal';
  bytes: Uint8Array;
  sha256: string;
}

const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const stat = (path: string) => lstatSync(path, { throwIfNoEntry: false });

function validate(entry: DrawingEntry, root: string, destinations: Set<string>) {
  if (!Array.isArray(entry?.segments) || !entry.segments.length ||
      entry.segments.some(s => typeof s !== 'string' || !/^[\p{L}\p{N}_-][\p{L}\p{N}_. -]*$/u.test(s) || /[. ]$/.test(s))) {
    return 'INVALID_DESTINATION_SEGMENT';
  }
  if (!['sample', 'trial', 'formal'].includes(entry.stamp)) return 'INVALID_STAMP_LEVEL';
  if (!(entry.bytes instanceof Uint8Array) || !entry.bytes.length || digest(entry.bytes) !== entry.sha256) {
    return 'INVALID_CONTENT';
  }
  let parent = root;
  for (const name of entry.segments.slice(0, -1)) {
    parent = join(parent, name);
    const info = stat(parent);
    if (info?.isSymbolicLink()) return 'VAULT_SYMLINK_ESCAPE_REJECTED';
    if (info && !info.isDirectory()) return 'INVALID_DESTINATION_SEGMENT';
  }
  const path = join(root, ...entry.segments);
  if (destinations.has(path)) return 'DESTINATION_COLLISION_REJECTED';
  destinations.add(path);
  const current = stat(path);
  if (current?.isSymbolicLink()) return 'DESTINATION_SYMLINK_REJECTED';
  if (current) {
    if (!current.isFile() || current.size !== entry.bytes.length || digest(readFileSync(path)) !== entry.sha256) {
      return 'DESTINATION_COLLISION_REJECTED';
    }
    return 'UNCHANGED';
  }
  return 'READY';
}

/**
 * Host-side import into a dedicated, trusted vault directory. All cooperating writers
 * must use the same lock. Invalid rows are reported independently. An I/O failure
 * unwinds new files and directories in reverse order. Existing files are immutable.
 */
export function publishDrawingBatch(directory: string, entries: readonly DrawingEntry[], apply = false) {
  const root = resolve(directory);
  if (!stat(root)?.isDirectory() || realpathSync(root) !== root) throw new Error('Invalid vault root');
  const lock = join(root, '.drawing.lock');
  const staging = join(root, '.drawing.pending');
  const writing = apply === true;
  const fd = writing ? openSync(lock, 'wx', 0o600) : undefined;
  const created: string[] = [];
  const folders: string[] = [];
  let ownsStage = false;
  try {
    const seen = new Set<string>();
    const rejected: { index: number; code: string }[] = [];
    const ready: DrawingEntry[] = [];
    let unchanged = 0;
    for (const [index, entry] of entries.entries()) {
      const result = validate(entry, root, seen);
      if (result === 'READY') ready.push(entry);
      else if (result === 'UNCHANGED') unchanged++;
      else rejected.push({ index, code: result });
    }
    if (writing) {
      const previous = stat(staging);
      if (previous && !previous.isDirectory()) throw new Error('Invalid staging directory');
      if (previous) rmSync(staging, { recursive: true });
      mkdirSync(staging, { mode: 0o700 });
      ownsStage = true;
      for (const [index, entry] of ready.entries()) {
        const tmp = join(staging, String(index));
        writeFileSync(tmp, entry.bytes, { flag: 'wx', mode: 0o600 });
        if (digest(readFileSync(tmp)) !== entry.sha256) throw new Error('Content changed');
        chmodSync(tmp, 0o444);
        let parent = root;
        for (const part of entry.segments.slice(0, -1)) {
          parent = join(parent, part);
          const info = stat(parent);
          if (!info) {
            mkdirSync(parent, { mode: 0o700 });
            folders.push(parent);
          } else if (!info.isDirectory()) throw new Error('Invalid destination directory');
        }
        const target = join(root, ...entry.segments);
        fs.linkSync(tmp, target);
        created.push(target);
      }
      rmSync(staging, { recursive: true });
      ownsStage = false;
    }
    return { mode: writing ? 'apply' : 'preview', planned: ready.length, written: created.length, unchanged, rejected };
  } catch (error) {
    const errors = [error];
    for (const path of created.reverse()) {
      try { unlinkSync(path); } catch (failure) { errors.push(failure); }
    }
    for (const path of folders.reverse()) {
      try { rmdirSync(path); } catch (failure) { errors.push(failure); }
    }
    if (errors.length > 1) throw new AggregateError(errors, 'Incomplete drawing rollback');
    throw error;
  } finally {
    if (fd !== undefined) {
      try {
        if (ownsStage) rmSync(staging, { recursive: true, force: true });
      } finally {
        closeSync(fd);
        unlinkSync(lock);
      }
    }
  }
}
