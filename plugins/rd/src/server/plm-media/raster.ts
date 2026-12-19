import { createHash } from 'node:crypto';
import path from 'node:path';
import { LocalVaultStorageAdapter } from '../vault-storage-adapter';
import { fail } from './common';

export const MAX_BYTES = 5 * 1024 * 1024;
export function storage(env: NodeJS.ProcessEnv = process.env) {
  const root = path.resolve(env.RD_PLM_VAULT_DIR?.trim() || 'storage/private/rd-plm');
  if (root.split(path.sep).some(segment => ['uploads','public','static'].includes(segment.toLowerCase()))) {
    fail(503, 'PRIVATE_STORAGE_REQUIRED', '请配置私有文件存储目录');
  }
  return new LocalVaultStorageAdapter({
    RD_PLM_VAULT_DIR: root,
    RD_PLM_VAULT_FALLBACK_READ_DIRS: env.RD_PLM_VAULT_FALLBACK_READ_DIRS,
  });
}
const formats = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/avif': 'avif',
};

export function detectMime(b: Buffer): keyof typeof formats | undefined {
  if (b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png';
  if (b.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return 'image/jpeg';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  if (b.toString('latin1', 4, 8) === 'ftyp') {
    for (let i = 8; i + 4 <= Math.min(64, b.length, b.readUInt32BE(0)); i += 4) {
      if (i !== 12 && ['avif','avis'].includes(b.toString('latin1', i, i + 4))) return 'image/avif';
    }
  }
}

export function raster(bytes: Buffer, declared: string) {
  if (!bytes.length || bytes.length > MAX_BYTES) fail(400, 'IMAGE_SIZE', '图片上限为 5 MiB');
  const mime = detectMime(bytes);
  if (!mime || mime !== declared.split(';')[0].trim().toLowerCase()) {
    fail(400, 'IMAGE_MAGIC_MISMATCH', '文件内容与允许的图片类型不符');
  }
  const sha = createHash('sha256').update(bytes).digest('hex');
  return { bytes, mime, sha, key: `part-images/${sha.slice(0, 2)}/${sha}.${formats[mime]}` };
}

export function decodeImage(content: string, mime: string) {
  if (content.length > Math.ceil(MAX_BYTES / 3) * 4 || content.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(content)) {
    fail(400, 'INVALID_IMAGE_ENCODING', '请上传有效的图片文件');
  }
  return raster(Buffer.from(content, 'base64'), mime);
}
