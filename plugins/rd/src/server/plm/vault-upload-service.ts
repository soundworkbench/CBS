import { createHash, randomUUID } from 'node:crypto';
import {
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { isSafeFileName } from '../../shared/drawing-pkg/types';
import type { Database } from '@nocobase/database';
import type {
  PlmVaultFile,
  PlmVaultFileCategory,
  PlmVaultUploadChunkResponse,
  PlmVaultUploadInitResponse,
} from '../../shared/plm/index';
import type { DrawingUploadTarget } from '../../shared/drawing-pkg/types';
import {
  assertDrawingUploadAllowed, attachDrawingFile, MAX_DRAWING_UPLOAD_BYTES,
  verifyReadOnlyLock, type DrawingPkgActor,
} from '../drawing-pkg/drawing-package-service';
import {
  buildCanonicalSourceStorageKey, mapPackageRow, requireCollection, toPlainRow,
} from '../drawing-pkg/drawing-package-helpers';
import type { WorkbenchActor } from '../auth-helpers';
import {
  createVaultStorageAdapter,
  getVaultRootDir,
  resolveSafeStoragePath,
  type VaultStorageAdapter,
} from '../vault-storage-adapter';
import { PlmServiceError } from './common';
import {
  decodeBase64Payload,
  mapVaultFileRow,
  DEFAULT_VAULT_CHUNK_BYTES,
  MAX_CHUNKED_VAULT_UPLOAD_BYTES,
  MAX_VAULT_CHUNK_DECODED_BYTES,
  MAX_VAULT_UPLOAD_BYTES,
  SAFE_EXTENSION_MIME,
  sanitizeVaultFileName,
  STALE_CHUNK_TTL_MS,
  STRICT_UUID_REGEX,
  VaultUploadChunkInputSchema,
  VaultUploadCompleteInputSchema,
  VaultUploadInitInputSchema,
  VaultUploadInputSchema,
} from './vault-common';
import {
  createVaultFileRevisionInTx,
  resolveNextRevisionPlan,
} from './vault-version-service';

export async function uploadVaultFile(
  db: Database,
  input: unknown,
  actor: WorkbenchActor,
  nowMs = Date.now(),
  env: Record<string, string | undefined> = process.env,
): Promise<PlmVaultFile> {
  const parsed = VaultUploadInputSchema.safeParse(input);
  if (!parsed.success) {
    throw new PlmServiceError('INVALID_VAULT_UPLOAD', 400, '上传图档参数校验失败', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }

  const data = parsed.data;
  const { safeName, ext } = sanitizeVaultFileName(data.fileName);
  const buffer = decodeBase64Payload(data.contentBase64, MAX_VAULT_UPLOAD_BYTES);
  const sha256 = createHash('sha256').update(buffer).digest('hex');

  const fileId = `VLT-${new Date(nowMs).toISOString().slice(0, 10).replace(/-/g, '')}-${randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()}`;
  const storageKey = `${randomUUID()}${ext}`;
  const adapter = createVaultStorageAdapter(env);

  await adapter.putObject(storageKey, buffer);

  const resolvedMime = SAFE_EXTENSION_MIME[ext] ?? 'application/octet-stream';
  try {
    return await createVaultFileRevisionInTx(
      db,
      {
        fileId,
        sapCode: data.sapCode,
        safeName,
        fileCategory: data.fileCategory,
        cadTool: data.cadTool?.trim() || '',
        requestedVersion: data.version,
        mimeType: resolvedMime,
        sizeBytes: buffer.length,
        sha256,
        storageKey,
        note: data.note?.trim() || '',
        docMasterId: data.docMasterId,
        revAction: data.revAction,
        ecnNo: data.ecnNo,
      },
      actor,
      nowMs,
    );
  } catch (err) {
    try {
      await adapter.deleteObject(storageKey);
    } catch {
      // best-effort orphan cleanup
    }
    throw err;
  }
}

// ==================== Chunked Streaming Large-File Upload (Up to 200MB) ====================

interface ChunkedUploadMeta {
  drawing?: DrawingUploadTarget;
  uploadId: string;
  ownerUserId: string | null;
  ownerName: string;
  sapCode: string;
  fileName: string;
  ext: string;
  fileCategory: PlmVaultFileCategory;
  totalSize: number;
  totalChunks: number;
  cadTool: string;
  version?: string;
  mimeType: string;
  note: string;
  docMasterId?: string;
  revAction?: 'minor' | 'major';
  ecnNo?: string;
  createdAtMs: number;
}

function resolveChunkSessionDir(vaultRoot: string, uploadId: string): string {
  const cleanId = uploadId.trim();
  if (!STRICT_UUID_REGEX.test(cleanId)) {
    throw new PlmServiceError(
      'INVALID_UPLOAD_ID',
      400,
      '非法的分片上传会话 ID（必须为标准 UUID 格式）',
    );
  }
  return resolveSafeStoragePath(vaultRoot, path.join('.chunks', cleanId));
}

function assertUploadSessionOwner(meta: ChunkedUploadMeta, actor: WorkbenchActor): void {
  const metaUid = meta.ownerUserId?.trim();
  const actorUid = actor.userId?.trim();
  // P2-5: Never fall back to display-name comparison when session has a bound ownerUserId
  const matched = metaUid ? Boolean(actorUid && metaUid === actorUid) : meta.ownerName === actor.name;
  if (!matched) {
    throw new PlmServiceError(
      'UPLOAD_OWNER_MISMATCH',
      403,
      '权限校验失败：仅分片上传发起人本人可写入或提交该上传会话',
    );
  }
}

function computeExistingChunksBytes(sessionDir: string, excludeChunkIndex?: number): number {
  let total = 0;
  const excludeName =
    excludeChunkIndex !== undefined ? `chunk-${excludeChunkIndex}.part` : null;
  for (const entry of readdirSync(sessionDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    if (!/^chunk-\d+\.part$/.test(entry.name)) continue;
    if (excludeName && entry.name === excludeName) continue;
    try {
      total += statSync(path.join(sessionDir, entry.name)).size;
    } catch {
      // ignore races on concurrent delete
    }
  }
  return total;
}

export function pruneStaleChunkDirs(
  vaultRoot: string,
  nowMs = Date.now(),
  ttlMs = STALE_CHUNK_TTL_MS,
): number {
  const chunksRoot = resolveSafeStoragePath(vaultRoot, '.chunks');
  if (!existsSync(chunksRoot)) return 0;
  let pruned = 0;
  try {
    const entries = readdirSync(chunksRoot, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (!STRICT_UUID_REGEX.test(entry.name)) continue;
      const dirPath = resolveSafeStoragePath(vaultRoot, path.join('.chunks', entry.name));
      let createdAtMs = 0;
      const metaPath = path.join(dirPath, 'meta.json');
      try {
        if (existsSync(metaPath)) {
          const parsedMeta = JSON.parse(readFileSync(metaPath, 'utf8')) as Partial<ChunkedUploadMeta>;
          if (typeof parsedMeta.createdAtMs === 'number' && Number.isFinite(parsedMeta.createdAtMs)) {
            createdAtMs = parsedMeta.createdAtMs;
          }
        }
        if (!createdAtMs) {
          createdAtMs = statSync(dirPath).mtimeMs;
        }
        if (nowMs - createdAtMs > ttlMs) {
          rmSync(dirPath, { recursive: true, force: true });
          pruned++;
        }
      } catch {
        // best-effort pruning
      }
    }
  } catch {
    // ignore fs read errors
  }
  return pruned;
}

export async function initVaultChunkedUpload(
  db: Database,
  input: unknown,
  actor: DrawingPkgActor,
  nowMs = Date.now(),
  env: Record<string, string | undefined> = process.env,
): Promise<PlmVaultUploadInitResponse> {
  const parsed = VaultUploadInitInputSchema.safeParse(input);
  if (!parsed.success) {
    throw new PlmServiceError('INVALID_CHUNK_UPLOAD_INIT', 400, '分片上传初始化参数校验失败', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }

  const data = parsed.data;
  if (data.totalChunks > data.totalSize) {
    throw new PlmServiceError(
      'INVALID_CHUNK_UPLOAD_INIT',
      400,
      '分片数量不能大于文件总字节数',
    );
  }
  const { safeName, ext } = sanitizeVaultFileName(data.fileName);

  if (data.drawing) {
    if (!isSafeFileName(safeName) || Buffer.byteLength(safeName) + 22 > 255) {
      throw new PlmServiceError('INVALID_FILE_NAME', 400, '图档文件名不合法或过长');
    }
    if (data.totalSize > MAX_DRAWING_UPLOAD_BYTES) {
      throw new PlmServiceError('FILE_TOO_LARGE', 413, '图档文件超出 50 MiB 上限');
    }
    if (data.docMasterId || data.revAction || data.ecnNo) {
      throw new PlmServiceError('INVALID_CHUNK_UPLOAD_INIT', 400, '图纸包附件不能同时修订电子仓文档');
    }
    const row = await requireCollection(db, 'rd_plm_drawing_packages').model.findOne({
      where: { package_code: data.drawing.drawing_package_id },
    });
    if (!row) throw new PlmServiceError('PACKAGE_NOT_FOUND', 404, '图纸包不存在');
    assertDrawingUploadAllowed(mapPackageRow(toPlainRow(row)), actor, data.drawing.expected_lock_version);
  }

  // Fail fast if docMasterId / ECN governance rules would reject on complete
  if (data.docMasterId) {
    await resolveNextRevisionPlan(
      db,
      {
        sapCode: data.sapCode,
        docMasterId: data.docMasterId,
        requestedVersion: data.version,
        revAction: data.revAction,
        ecnNo: data.ecnNo,
      },
      'PRECHECK',
    );
  }

  const vaultRoot = getVaultRootDir(env);
  pruneStaleChunkDirs(vaultRoot, nowMs);

  const uploadId = randomUUID();
  const sessionDir = resolveChunkSessionDir(vaultRoot, uploadId);
  mkdirSync(sessionDir, { recursive: true });

  const resolvedMime = SAFE_EXTENSION_MIME[ext] ?? 'application/octet-stream';
  const meta: ChunkedUploadMeta = {
    uploadId,
    drawing: data.drawing,
    ownerUserId: actor.userId,
    ownerName: actor.name,
    sapCode: data.sapCode,
    fileName: safeName,
    ext,
    fileCategory: data.fileCategory,
    totalSize: data.totalSize,
    totalChunks: data.totalChunks,
    cadTool: data.cadTool?.trim() || '',
    version: data.version?.trim() || undefined,
    mimeType: resolvedMime,
    note: data.note?.trim() || '',
    docMasterId: data.docMasterId,
    revAction: data.revAction,
    ecnNo: data.ecnNo,
    createdAtMs: nowMs,
  };
  writeFileSync(path.join(sessionDir, 'meta.json'), JSON.stringify(meta), 'utf8');

  return {
    uploadId,
    chunkSize: DEFAULT_VAULT_CHUNK_BYTES,
    totalChunks: data.totalChunks,
    maxBytes: data.drawing ? MAX_DRAWING_UPLOAD_BYTES : MAX_CHUNKED_VAULT_UPLOAD_BYTES,
  };
}

export async function uploadVaultChunk(
  input: unknown,
  actor: WorkbenchActor,
  env: Record<string, string | undefined> = process.env,
): Promise<PlmVaultUploadChunkResponse> {
  const parsed = VaultUploadChunkInputSchema.safeParse(input);
  if (!parsed.success) {
    throw new PlmServiceError('INVALID_CHUNK_UPLOAD', 400, '分片上传参数校验失败', {
      issues: parsed.error.issues.slice(0, 6),
    });
  }

  const { uploadId, chunkIndex, chunkBase64 } = parsed.data;
  const vaultRoot = getVaultRootDir(env);
  const sessionDir = resolveChunkSessionDir(vaultRoot, uploadId);
  const metaPath = path.join(sessionDir, 'meta.json');
  if (!existsSync(metaPath)) {
    throw new PlmServiceError('UPLOAD_SESSION_NOT_FOUND', 404, `未找到分片上传会话：${uploadId}`);
  }

  const meta = JSON.parse(readFileSync(metaPath, 'utf8')) as ChunkedUploadMeta;
  assertUploadSessionOwner(meta, actor);

  if (existsSync(path.join(sessionDir, '.completing'))) {
    throw new PlmServiceError(
      'UPLOAD_ALREADY_COMPLETING',
      409,
      '该分片上传会话正在合并提交中，禁止继续写入分片',
    );
  }

  if (chunkIndex < 0 || chunkIndex >= meta.totalChunks) {
    throw new PlmServiceError(
      'INVALID_CHUNK_INDEX',
      400,
      `分片序号 ${chunkIndex} 越界（允许范围 0..${meta.totalChunks - 1}）`,
    );
  }

  const chunkBuffer = decodeBase64Payload(chunkBase64, MAX_VAULT_CHUNK_DECODED_BYTES);

  // P1-4: Enforce per-session cumulative byte quota (<= 200MB hard cap & <= declared totalSize) BEFORE writing to disk
  const existingBytes = computeExistingChunksBytes(sessionDir, chunkIndex);
  const projectedBytes = existingBytes + chunkBuffer.length;
  const sessionBudget = Math.min(MAX_CHUNKED_VAULT_UPLOAD_BYTES, meta.totalSize);
  if (projectedBytes > sessionBudget) {
    throw new PlmServiceError(
      'CHUNK_QUOTA_EXCEEDED',
      413,
      `分片累计大小 ${projectedBytes} 字节超出本次上传配额上限（${sessionBudget} 字节）`,
      {
        projectedBytes,
        sessionBudget,
        maxBytes: MAX_CHUNKED_VAULT_UPLOAD_BYTES,
      },
    );
  }

  const tmpPath = path.join(sessionDir, `chunk-${chunkIndex}.${randomUUID().slice(0, 8)}.tmp`);
  const finalChunkPath = path.join(sessionDir, `chunk-${chunkIndex}.part`);
  writeFileSync(tmpPath, chunkBuffer);
  renameSync(tmpPath, finalChunkPath);

  return {
    ok: true,
    uploadId,
    chunkIndex,
    bytesWritten: chunkBuffer.length,
  };
}

async function streamAssembleChunksToStorage(
  sessionDir: string,
  totalChunks: number,
  targetPath: string,
  checkPdf: boolean,
): Promise<{ sizeBytes: number; sha256: string }> {
  const hash = createHash('sha256');
  let totalBytes = 0;
  const magic = Buffer.from('%PDF-');

  async function* chunks() {
    for (let i = 0; i < totalChunks; i++) {
      const chunkPath = path.join(sessionDir, `chunk-${i}.part`);
      for await (const data of createReadStream(chunkPath, { highWaterMark: 256 * 1024 })) {
        const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
        if (checkPdf && totalBytes < magic.length) {
          const prefix = magic.subarray(totalBytes, totalBytes + buf.length);
          if (!buf.subarray(0, prefix.length).equals(prefix)) {
            throw new PlmServiceError('INVALID_PDF_CONTENT', 400, 'PDF 图档文件头校验失败');
          }
        }
        totalBytes += buf.length;
        if (totalBytes > MAX_CHUNKED_VAULT_UPLOAD_BYTES) {
          throw new PlmServiceError('FILE_TOO_LARGE', 413, '合并后文件大小超过 200MB 上限', {
            maxBytes: MAX_CHUNKED_VAULT_UPLOAD_BYTES, actualBytes: totalBytes,
          });
        }
        hash.update(buf);
        yield buf;
      }
    }
    if (checkPdf && totalBytes < magic.length) {
      throw new PlmServiceError('INVALID_PDF_CONTENT', 400, 'PDF 图档文件头不完整');
    }
  }

  try {
    await pipeline(chunks(), createWriteStream(targetPath, { flags: 'wx' }));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') throw err;
    try {
      if (existsSync(targetPath)) rmSync(targetPath, { force: true });
    } catch {
      // ignore cleanup error
    }
    throw err;
  }

  if (totalBytes === 0) {
    try {
      if (existsSync(targetPath)) rmSync(targetPath, { force: true });
    } catch {
      // ignore
    }
    throw new PlmServiceError('INVALID_FILE_CONTENT', 400, '分片合并结果为空文件');
  }

  return { sizeBytes: totalBytes, sha256: hash.digest('hex') };
}

export async function completeVaultChunkedUpload(
  db: Database,
  input: unknown,
  actor: DrawingPkgActor,
  nowMs = Date.now(),
  env: Record<string, string | undefined> = process.env,
): Promise<PlmVaultFile> {
  const parsed = VaultUploadCompleteInputSchema.safeParse(input);
  if (!parsed.success) {
    throw new PlmServiceError('INVALID_CHUNK_COMPLETE', 400, '分片合并提交参数校验失败', {
      issues: parsed.error.issues.slice(0, 6),
    });
  }

  const { uploadId } = parsed.data;
  const vaultRoot = getVaultRootDir(env);
  const sessionDir = resolveChunkSessionDir(vaultRoot, uploadId);
  const metaPath = path.join(sessionDir, 'meta.json');
  if (!existsSync(metaPath)) {
    throw new PlmServiceError('UPLOAD_SESSION_NOT_FOUND', 404, `未找到分片上传会话：${uploadId}`);
  }

  const meta = JSON.parse(readFileSync(metaPath, 'utf8')) as ChunkedUploadMeta;
  assertUploadSessionOwner(meta, actor);

  // P1-4: Atomic exclusive lock so concurrent plmVaultUploadComplete calls cannot double-create files
  const lockPath = path.join(sessionDir, '.completing');
  try {
    writeFileSync(
      lockPath,
      JSON.stringify({ pid: process.pid, at: nowMs, by: actor.userId ?? actor.name }),
      { flag: 'wx' },
    );
  } catch (err: any) {
    if (err?.code === 'EEXIST' || err?.code === 'ENOENT') {
      throw new PlmServiceError(
        'UPLOAD_ALREADY_COMPLETING',
        409,
        '该分片上传会话正在合并提交中，禁止重复并发提交',
      );
    }
    throw err;
  }

  const releaseLock = () => {
    try {
      if (existsSync(lockPath)) rmSync(lockPath, { force: true });
    } catch {
      // ignore
    }
  };

  const missingChunks: number[] = [];
  for (let i = 0; i < meta.totalChunks; i++) {
    if (!existsSync(path.join(sessionDir, `chunk-${i}.part`))) {
      missingChunks.push(i);
    }
  }
  if (missingChunks.length > 0) {
    releaseLock();
    throw new PlmServiceError(
      'MISSING_UPLOAD_CHUNKS',
      400,
      `分片不完整，缺失分片序号：${missingChunks.slice(0, 10).join(', ')}`,
      { missingChunks },
    );
  }

  const fileId = `VLT-${new Date(nowMs).toISOString().slice(0, 10).replace(/-/g, '')}-${randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()}`;
  const drawing = meta.drawing;
  const storageKey = drawing
    ? buildCanonicalSourceStorageKey(drawing.drawing_package_id, fileId, meta.fileName)
    : `${randomUUID()}${meta.ext}`;
  const adapter = createVaultStorageAdapter(env);
  const targetPath = resolveSafeStoragePath(vaultRoot, storageKey);

  let sizeBytes: number;
  let sha256: string;
  try {
    if (drawing) mkdirSync(path.dirname(targetPath), { recursive: true });
    const assembled = await streamAssembleChunksToStorage(
      sessionDir,
      meta.totalChunks,
      targetPath,
      Boolean(drawing && meta.ext === '.pdf'),
    );
    sizeBytes = assembled.sizeBytes;
    sha256 = assembled.sha256;
  } catch (err) {
    if (
      err instanceof PlmServiceError &&
      (err.code === 'FILE_TOO_LARGE' || err.code === 'INVALID_FILE_CONTENT')
    ) {
      try {
        rmSync(sessionDir, { recursive: true, force: true });
      } catch {
        // best-effort cleanup of invalid/oversized chunk session
      }
    } else {
      releaseLock();
    }
    throw err;
  }

  try {
    const attachToPackage = async (target: DrawingUploadTarget) => {
      if (sizeBytes !== meta.totalSize || sizeBytes > MAX_DRAWING_UPLOAD_BYTES) {
        throw new PlmServiceError('INVALID_FILE_CONTENT', 400, '图档分片合并大小与声明不符');
      }
      if (meta.ext !== '.pdf') {
        verifyReadOnlyLock(adapter, storageKey, await adapter.lockReadOnly(storageKey));
      }
      // The drawing service rechecks ownership, draft state and version under a row lock.
      // Only it creates the file row so there is no unprotected intermediate revision.
      const { drawing_package_id, ...fields } = target;
      const attached = await attachDrawingFile(db, drawing_package_id, {
        ...fields, file_id: fileId, file_name: meta.fileName, size_bytes: sizeBytes, sha256,
        version: meta.version,
      }, actor);
      return mapVaultFileRow({ ...attached, uploaded_by_user_id: actor.userId });
    };
    const file = drawing ? await attachToPackage(drawing) : await createVaultFileRevisionInTx(
      db,
      {
        fileId,
        sapCode: meta.sapCode,
        safeName: meta.fileName,
        fileCategory: meta.fileCategory,
        cadTool: meta.cadTool,
        requestedVersion: meta.version,
        mimeType: meta.mimeType,
        sizeBytes,
        sha256,
        storageKey,
        note: meta.note,
        docMasterId: meta.docMasterId,
        revAction: meta.revAction,
        ecnNo: meta.ecnNo,
      },
      actor,
      nowMs,
    );

    try {
      rmSync(sessionDir, { recursive: true, force: true });
    } catch {
      // best-effort temp cleanup
    }
    pruneStaleChunkDirs(vaultRoot, nowMs);

    return file;
  } catch (err) {
    try {
      await adapter.deleteObject(storageKey);
    } catch {
      // best-effort orphan cleanup
    }
    releaseLock();
    throw err;
  }
}
