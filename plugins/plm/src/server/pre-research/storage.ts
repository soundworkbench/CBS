import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath } from 'node:fs/promises';
import path from 'node:path';
import { McpServiceError } from '../mcp/types';

const invalidPath = () => new McpServiceError('INVALID_PATH', 400, '文件路径无效');
const mismatch = () => new McpServiceError('INTEGRITY_ERROR', 409, '文件校验失败');
const digest = (data: Buffer) => createHash('sha256').update(data).digest('hex');

export function validatePath(relative: string) {
  if (!relative || /[\\:\x00-\x1f]/.test(relative) || path.isAbsolute(relative) ||
      relative.split('/').some(part => !part || part === '.' || part === '..')) throw invalidPath();
}

async function vaultPath(relative: string, create: boolean) {
  validatePath(relative);
  const root = path.resolve(process.env.RD_PRE_RESEARCH_STORAGE_ROOT?.trim() ||
    '/app/nocobase/storage/uploads/pre-research-vault');
  if (root === path.parse(root).root) throw invalidPath();
  if (create) await mkdir(root, { recursive: true, mode: 0o700 });
  if (await realpath(root) !== root) throw invalidPath();
  let directory = root;
  const parts = relative.split('/');
  const filename = parts.pop()!;
  for (const part of parts) {
    directory = path.join(directory, part);
    if (create) {
      try { await mkdir(directory, { mode: 0o700 }); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    }
    if (!(await lstat(directory)).isDirectory() || await realpath(directory) !== directory) throw invalidPath();
  }
  return path.join(directory, filename);
}

export async function readVerifiedFile(relative: string, sha256: string) {
  if (!relative || !sha256) throw new McpServiceError('FILE_UNAVAILABLE', 404, '原件不可用');
  try {
    const file = await vaultPath(relative, false);
    const entry = await lstat(file);
    if (!entry.isFile() || entry.nlink !== 1 || await realpath(file) !== file) throw invalidPath();
    const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const actual = await handle.stat();
      if (actual.dev !== entry.dev || actual.ino !== entry.ino) throw invalidPath();
      // Only serve the bytes actually verified, even if the path is replaced later.
      const bytes = await handle.readFile();
      if (digest(bytes) !== sha256.toLowerCase()) throw mismatch();
      return bytes;
    } finally { await handle.close(); }
  } catch (error) {
    if (error instanceof McpServiceError) throw error;
    throw new McpServiceError('FILE_UNAVAILABLE', 404, '原件不可用');
  }
}

export async function storeFile(base64: string, relative?: string, expected?: string, before?: { sha256?: string; storage_rel_path?: string }) {
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.toString('base64') !== base64) throw new McpServiceError('INVALID_INPUT', 400, '文件编码无效');
  const sha256 = digest(bytes);
  if (expected && expected.toLowerCase() !== sha256) throw mismatch();
  if (!relative && before?.sha256 === sha256) relative = before.storage_rel_path;
  relative ||= randomUUID() + '.blob';
  const file = await vaultPath(relative, true);
  let handle;
  try {
    handle = await open(file, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o444);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    // An idempotent retry may only reuse identical content.
    await readVerifiedFile(relative, sha256);
  }
  if (handle) {
    try {
      await handle.writeFile(bytes);
      await handle.chmod(0o444);
    } finally { await handle.close(); }
  }
  return { storage_rel_path: relative, file_size_bytes: bytes.length, sha256 };
}
