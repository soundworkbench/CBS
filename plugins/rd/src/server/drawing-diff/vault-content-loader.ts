import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import type { Database } from '@nocobase/database';
import { PDFDocument } from 'pdf-lib';
import { MAX_DRAWING_DIFF_INPUT_BYTES } from '../../shared/drawing-diff/index';
import { getVaultRootDir, resolveSafeStoragePath } from '../vault-storage-adapter';
import { assertCombinedVaultBytesWithinLimit } from './diff-limits';
import { DrawingDiffError, toPlain } from './errors';

const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;

const SAFE_PREVIEW_MIME_BY_EXT: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

const TEXT_DIFF_EXTENSIONS = new Set([
  '.dxf',
  '.csv',
  '.tsv',
  '.txt',
  '.json',
  '.net',
  '.bom',
  '.asc',
  '.dsn',
  '.schdoc',
  '.pcbdoc',
  '.brd',
]);

export function resolvePreviewMimeForFile(file: Record<string, any>): string | null {
  const name = String(file.file_name ?? '').trim().toLowerCase();
  const ext = path.extname(name);
  if (ext && ext in SAFE_PREVIEW_MIME_BY_EXT) {
    return SAFE_PREVIEW_MIME_BY_EXT[ext]!;
  }
  const mime = String(file.mime_type ?? '').trim().toLowerCase();
  if (
    mime === 'application/pdf' ||
    mime === 'image/png' ||
    mime === 'image/jpeg' ||
    mime === 'image/webp'
  ) {
    return mime;
  }
  return null;
}

export function isVisualPreviewFile(file: Record<string, any>): boolean {
  return resolvePreviewMimeForFile(file) !== null;
}

function resolveSafeKeyOnDisk(
  storageKey: string | null | undefined,
  env: Record<string, string | undefined> = process.env,
): string | null {
  const clean = typeof storageKey === 'string' ? storageKey.trim() : '';
  if (!clean) return null;
  try {
    const rootDir = getVaultRootDir(env);
    const fullPath = resolveSafeStoragePath(rootDir, clean);
    if (!existsSync(fullPath)) return null;
    const st = statSync(fullPath);
    if (!st.isFile()) return null;
    return fullPath;
  } catch {
    return null;
  }
}

/**
 * Resolves the authoritative on-disk file for a vault row.
 * Fail-closed copy selection: when `stamped_storage_path` is configured, ONLY checks
 * the stamped copy and NEVER falls back to the unstamped raw `storage_key`.
 */
export function resolveSafeVaultFileOnDisk(
  file: Record<string, any>,
  env: Record<string, string | undefined> = process.env,
): string | null {
  const stampedPath =
    typeof file.stamped_storage_path === 'string' && file.stamped_storage_path.trim()
      ? file.stamped_storage_path.trim()
      : null;
  if (stampedPath) {
    return resolveSafeKeyOnDisk(stampedPath, env);
  }
  return resolveSafeKeyOnDisk(file.storage_key, env);
}

export function hasMaterializedVaultBlob(
  file: Record<string, any>,
  env: Record<string, string | undefined> = process.env,
): boolean {
  return resolveSafeVaultFileOnDisk(file, env) !== null;
}

function verifyBufferIntegrity(
  buffer: Buffer,
  expectedSha256: string | null | undefined,
  fileId: number,
  requireValidDigest: boolean,
): string {
  const actualSha256 = createHash('sha256').update(buffer).digest('hex');
  const expected = typeof expectedSha256 === 'string' ? expectedSha256.trim().toLowerCase() : '';

  if (requireValidDigest) {
    if (!expected || !SHA256_HEX_RE.test(expected)) {
      throw new DrawingDiffError(
        'STAMPED_RECEIPT_INVALID',
        500,
        `受控盖章副本（id=${fileId}）缺少有效 64 位 SHA-256 签发回执，已阻断预览`,
        { file_id: fileId },
      );
    }
    if (actualSha256 !== expected) {
      throw new DrawingDiffError(
        'VAULT_INTEGRITY_MISMATCH',
        500,
        `受控盖章副本（id=${fileId}）完整性校验失败（SHA-256 摘要不匹配），已阻断预览`,
        { file_id: fileId },
      );
    }
    return actualSha256;
  }

  if (expected) {
    if (!SHA256_HEX_RE.test(expected) || actualSha256 !== expected) {
      throw new DrawingDiffError(
        'VAULT_INTEGRITY_MISMATCH',
        500,
        `受控图档（id=${fileId}）完整性校验失败（SHA-256 摘要不匹配或格式非法），已拦截读取`,
        { file_id: fileId },
      );
    }
  }
  return actualSha256;
}

/**
 * Loads UTF-8 text for a pair of authorized vault files, enforcing a unified 5 MiB
 * COMBINED byte budget BEFORE reading either file into memory (P0), plus SHA-256 verification.
 */
export function loadVaultTextPairForDiff(
  baseFile: Record<string, any>,
  compFile: Record<string, any>,
  env: Record<string, string | undefined> = process.env,
): { baseText: string | null; compText: string | null } {
  const basePath = resolveSafeKeyOnDisk(baseFile.storage_key, env);
  const compPath = resolveSafeKeyOnDisk(compFile.storage_key, env);
  if (!basePath || !compPath) {
    return { baseText: null, compText: null };
  }

  const baseExt = path.extname(String(baseFile.file_name ?? '').toLowerCase());
  const compExt = path.extname(String(compFile.file_name ?? '').toLowerCase());
  if (
    (baseExt && !TEXT_DIFF_EXTENSIONS.has(baseExt)) ||
    (compExt && !TEXT_DIFF_EXTENSIONS.has(compExt))
  ) {
    return { baseText: null, compText: null };
  }

  const baseSize = statSync(basePath).size;
  const compSize = statSync(compPath).size;
  assertCombinedVaultBytesWithinLimit(baseSize, compSize);

  const baseBuf = readFileSync(basePath);
  const compBuf = readFileSync(compPath);
  verifyBufferIntegrity(baseBuf, baseFile.sha256, Number(baseFile.id), false);
  verifyBufferIntegrity(compBuf, compFile.sha256, Number(compFile.id), false);

  if (baseBuf.subarray(0, 1024).includes(0) || compBuf.subarray(0, 1024).includes(0)) {
    return { baseText: null, compText: null };
  }
  return {
    baseText: baseBuf.toString('utf8'),
    compText: compBuf.toString('utf8'),
  };
}

/**
 * Extracts real PDF page count via bundled `pdf-lib` when the PDF exists in the vault.
 */
export async function inspectVaultPdfPageCount(
  file: Record<string, any>,
  env: Record<string, string | undefined> = process.env,
): Promise<number | null> {
  const fullPath = resolveSafeVaultFileOnDisk(file, env);
  if (!fullPath) return null;
  const st = statSync(fullPath);
  if (st.size <= 0 || st.size > 50 * 1024 * 1024) return null;
  try {
    const bytes = readFileSync(fullPath);
    const pdfDoc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    return Math.max(1, pdfDoc.getPageCount());
  } catch {
    return null;
  }
}

/**
 * Resolves the authoritative preview target matching `vault-version-service.ts`:
 * - When `stamped_storage_path` is configured, it is strictly fail-closed:
 *   1) Missing stamped file on disk -> 404 `STAMPED_BLOB_MISSING` (NEVER falls back to unstamped `storage_key`).
 *   2) Missing package, missing digest receipt, or malformed SHA-256 -> 500 `STAMPED_RECEIPT_INVALID`.
 */
async function resolvePreferredPreviewTarget(
  db: Database,
  file: Record<string, any>,
  env: Record<string, string | undefined>,
): Promise<{ storageKey: string; expectedSha256: string | null; isStampedCopy: boolean }> {
  const fileId = Number(file.id);
  const stampedPath =
    typeof file.stamped_storage_path === 'string' && file.stamped_storage_path.trim()
      ? file.stamped_storage_path.trim()
      : null;

  if (stampedPath) {
    if (!resolveSafeKeyOnDisk(stampedPath, env)) {
      throw new DrawingDiffError(
        'STAMPED_BLOB_MISSING',
        404,
        `受控图档（id=${fileId}）已配置盖章副本但实体文件缺失，严禁回退至未盖章原稿`,
        { file_id: fileId },
      );
    }

    const pkgCode =
      typeof file.drawing_package_id === 'string' && file.drawing_package_id.trim()
        ? file.drawing_package_id.trim()
        : null;
    if (!pkgCode) {
      throw new DrawingDiffError(
        'STAMPED_RECEIPT_INVALID',
        500,
        `受控盖章副本（id=${fileId}）缺少关联签发包记录，无法核验服务端盖章摘要`,
        { file_id: fileId },
      );
    }

    const pkgCol = db.getCollection('rd_plm_drawing_packages');
    const pkgRaw = pkgCol?.model
      ? await pkgCol.model.findOne({ where: { package_code: pkgCode } })
      : null;
    if (!pkgRaw) {
      throw new DrawingDiffError(
        'STAMPED_RECEIPT_INVALID',
        500,
        `受控盖章副本（id=${fileId}）对应的签发包记录缺失，已阻断预览`,
        { file_id: fileId },
      );
    }

    const pkg = toPlain(pkgRaw);
    let digests = pkg.stamped_digests_json;
    if (typeof digests === 'string') {
      try {
        digests = JSON.parse(digests);
      } catch {
        digests = null;
      }
    }
    const receipt =
      digests && typeof digests === 'object'
        ? (digests as Record<string, any>)[String(file.file_id ?? '')]
        : null;
    const stampedSha =
      typeof receipt?.stamped_sha256 === 'string' ? receipt.stamped_sha256.trim() : '';

    if (!stampedSha || !SHA256_HEX_RE.test(stampedSha)) {
      throw new DrawingDiffError(
        'STAMPED_RECEIPT_INVALID',
        500,
        `受控盖章副本（id=${fileId}）缺少有效 64 位 SHA-256 签发回执，已阻断预览`,
        { file_id: fileId },
      );
    }

    return { storageKey: stampedPath, expectedSha256: stampedSha, isStampedCopy: true };
  }

  return {
    storageKey: String(file.storage_key ?? '').trim(),
    expectedSha256: typeof file.sha256 === 'string' ? file.sha256.trim() : null,
    isStampedCopy: false,
  };
}

/**
 * Loads controlled preview bytes & safe MIME type for `drawingDiffPreview`:
 * - Strictly enforces fail-closed stamped copy selection (never falls back to unstamped original).
 * - Strictly enforces SHA-256 integrity verification (rejects missing/malformed receipts on stamped copies).
 */
export async function loadVaultPreviewBytes(
  db: Database,
  file: Record<string, any>,
  env: Record<string, string | undefined> = process.env,
): Promise<{
  buffer: Buffer;
  contentType: string;
  fileName: string;
  sha256: string;
  isStampedCopy: boolean;
}> {
  const fileName = String(file.file_name ?? `file-${Number(file.id)}`);
  const contentType = resolvePreviewMimeForFile(file);
  if (!contentType) {
    throw new DrawingDiffError(
      'PREVIEW_FORMAT_UNSUPPORTED',
      415,
      `当前图档格式不支持可视化预览流，仅支持 PDF/PNG/JPG/WEBP`,
    );
  }

  const target = await resolvePreferredPreviewTarget(db, file, env);
  const fullPath = resolveSafeKeyOnDisk(target.storageKey, env);
  if (!fullPath) {
    throw new DrawingDiffError(
      'VAULT_BLOB_MISSING',
      404,
      `受控电子仓中尚未找到该图档的可视化预览实体（id=${Number(file.id)}）`,
    );
  }
  const st = statSync(fullPath);
  if (st.size > 50 * 1024 * 1024) {
    throw new DrawingDiffError('PAYLOAD_TOO_LARGE', 413, '预览文件体积超出 50MB 安全上限');
  }
  const buffer = readFileSync(fullPath);
  const sha256 = verifyBufferIntegrity(
    buffer,
    target.expectedSha256,
    Number(file.id),
    target.isStampedCopy,
  );

  return {
    buffer,
    contentType,
    fileName,
    sha256,
    isStampedCopy: target.isStampedCopy,
  };
}

export { MAX_DRAWING_DIFF_INPUT_BYTES };
