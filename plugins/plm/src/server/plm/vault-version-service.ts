import { computeWorkbenchCapabilities } from '../../shared/access-control';
import { probeLocalEncryptedPreview } from '../preview/response';
import { auditVault, vaultVisibility } from './vault-access';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { Database } from '@nocobase/database';
import type {
  PlmVaultFile,
  PlmVaultFileLifecycle,
  PlmVaultFilesListResponse,
  PlmVaultHistoryResponse,
} from '../../shared/plm/index';
import type { WorkbenchActor } from '../auth-helpers';
import { isPostgresDb, runPgSelect } from '../sap-plm-service';
import {
  createVaultStorageAdapter,
  getVaultRootDir,
  resolveSafeStoragePath,
} from '../vault-storage-adapter';
import { authorizePackageFileDownload } from '../drawing-pkg/drawing-package-workflow';
import type { DrawingPkgActor } from '../drawing-pkg/drawing-package-service';
import {
  assertActiveEcnForMaterial,
  PlmServiceError,
  toPlain,
  unwrapStateMachineResult,
} from './common';
import {
  evaluateVaultFileTransition,
  evaluateVaultRevisionGuard,
} from './state-machines';
import {
  compareVaultRevisionsAsc,
  type CreateVaultRevisionParams,
  deriveDefaultDocMasterId,
  findRowsByDocMasterId,
  loadBundledSampleStepBuffer,
  mapVaultFileRow,
  mustForceAttachment,
  nextMajorLetter,
  parseVersionParts,
  resolveBundledSampleStep,
  SAFE_EXTENSION_MIME,
  sanitizeVaultFileName,
  SUPPORTED_3D_EXTENSIONS,
  VaultHistoryQuerySchema,
  VaultReleaseInputSchema,
} from './vault-common';

export async function resolveNextRevisionPlan(
  db: Database,
  params: {
    sapCode: string;
    docMasterId?: string;
    requestedVersion?: string;
    revAction?: 'minor' | 'major';
    ecnNo?: string;
  },
  fileId: string,
  transaction?: any,
): Promise<{
  docMasterId: string;
  sapCode: string;
  majorRev: string;
  minorIter: number;
  version: string;
  ecnNo: string | null;
  supersedeWipFileId: string | null;
}> {
  const cleanSap = params.sapCode.trim();
  const cleanMaster = params.docMasterId?.trim();
  if (!cleanMaster) {
    const parsedVer = parseVersionParts(params.requestedVersion || 'A.1');
    return {
      docMasterId: deriveDefaultDocMasterId(cleanSap, fileId),
      sapCode: cleanSap,
      majorRev: parsedVer.majorRev,
      minorIter: parsedVer.minorIter,
      version: params.requestedVersion?.trim() || `${parsedVer.majorRev}.${parsedVer.minorIter}`,
      ecnNo: params.ecnNo?.trim() || null,
      supersedeWipFileId: null,
    };
  }

  const txOpts = transaction
    ? { transaction, lock: transaction?.LOCK?.UPDATE ?? 'UPDATE' }
    : {};
  const existingRows = await findRowsByDocMasterId(db, cleanMaster, txOpts, Boolean(transaction));

  if (existingRows.length === 0) {
    const parsedVer = parseVersionParts(params.requestedVersion || 'A.1');
    return {
      docMasterId: cleanMaster,
      sapCode: cleanSap,
      majorRev: parsedVer.majorRev,
      minorIter: parsedVer.minorIter,
      version: params.requestedVersion?.trim() || `${parsedVer.majorRev}.${parsedVer.minorIter}`,
      ecnNo: params.ecnNo?.trim() || null,
      supersedeWipFileId: null,
    };
  }

  const mapped = existingRows.map((r) => mapVaultFileRow(r)).sort(compareVaultRevisionsAsc);
  const latest = mapped[mapped.length - 1]!;
  const canonicalSapCode = latest.sapCode;

  const revGuardPlan = unwrapStateMachineResult(
    evaluateVaultRevisionGuard({
      docMasterId: cleanMaster,
      providedSapCode: cleanSap,
      canonicalSapCode,
      latestFileId: latest.fileId,
      latestVersion: latest.version,
      latestMajorRev: latest.majorRev,
      latestMinorIter: latest.minorIter,
      latestLifecycle: latest.lifecycle,
      latestEcnNo: latest.ecnNo,
      revAction: params.revAction,
      requestedEcnNo: params.ecnNo,
      nextMajorRev: nextMajorLetter(latest.majorRev),
    }),
  );

  let verifiedEcnNo = revGuardPlan.ecnNo;
  if (revGuardPlan.requiresActiveEcn) {
    verifiedEcnNo = await assertActiveEcnForMaterial(
      db,
      canonicalSapCode,
      params.ecnNo,
      transaction,
    );
  }

  return {
    docMasterId: cleanMaster,
    sapCode: canonicalSapCode,
    majorRev: revGuardPlan.majorRev,
    minorIter: revGuardPlan.minorIter,
    version: revGuardPlan.version,
    ecnNo: verifiedEcnNo,
    supersedeWipFileId: revGuardPlan.supersedeWipFileId,
  };
}

export async function createVaultFileRevisionInTx(
  db: Database,
  params: CreateVaultRevisionParams,
  actor: WorkbenchActor,
  nowMs: number,
): Promise<PlmVaultFile> {
  return db.sequelize.transaction(async (transaction: any) => {
    const model = db.getCollection('rd_plm_files')!.model;
    const plan = await resolveNextRevisionPlan(
      db,
      {
        sapCode: params.sapCode,
        docMasterId: params.docMasterId,
        requestedVersion: params.requestedVersion,
        revAction: params.revAction,
        ecnNo: params.ecnNo,
      },
      params.fileId,
      transaction,
    );

    if (plan.supersedeWipFileId) {
      await model.update(
        {
          is_latest: false,
          superseded_by_file_id: params.fileId,
        },
        { where: { file_id: plan.supersedeWipFileId }, transaction },
      );
    }

    const created = await model.create(
      {
        file_id: params.fileId,
        sap_code: plan.sapCode,
        file_name: params.safeName,
        file_category: params.fileCategory,
        cad_tool: params.cadTool,
        version: plan.version,
        doc_master_id: plan.docMasterId,
        major_rev: plan.majorRev,
        minor_iter: plan.minorIter,
        is_latest: true,
        superseded_by_file_id: null,
        ecn_no: plan.ecnNo,
        mime_type: params.mimeType,
        size_bytes: params.sizeBytes,
        sha256: params.sha256,
        storage_key: params.storageKey,
        lifecycle: 'WIP',
        drawing_package_id: null,
        signoff_locked: false,
        uploaded_by: actor.name,
        uploaded_by_user_id: actor.userId,
        uploaded_at: new Date(nowMs),
        note: params.note,
      },
      { transaction },
    );
    return mapVaultFileRow(toPlain(created));
  });
}

// ==================== Vault File Actions ====================

export const VAULT_DEFAULT_PAGE_SIZE = 50;
export const VAULT_MAX_PAGE_SIZE = 200;
export const VAULT_MAX_PAGE = 100_000;

/**
 * Escapes PostgreSQL LIKE/ILIKE wildcards (`\`, `%`, `_`) so user search input
 * is matched literally against parameterized `ESCAPE '\'` predicates.
 */
export function escapeVaultLikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export interface ListVaultFilesFilter {
  sapCode?: string;
  fileCategory?: string;
  category?: string;
  lifecycle?: string;
  lifecycleState?: string;
  status?: string;
  docMasterId?: string;
  latestOnly?: boolean;
  q?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}

export async function listVaultFiles(
  db: Database,
  filter: ListVaultFilesFilter = {},
  roles: readonly string[] = [],
): Promise<PlmVaultFilesListResponse> {
  const visibility = vaultVisibility(roles);
  const sapCode = (filter.sapCode ?? '').trim();
  const fileCategory = (filter.fileCategory ?? filter.category ?? '').trim();
  const lifecycle = (filter.lifecycle ?? filter.lifecycleState ?? filter.status ?? '').trim();
  const docMasterId = (filter.docMasterId ?? '').trim();
  const latestOnly = filter.latestOnly === true;
  const q = (filter.q ?? filter.search ?? '').trim();

  const rawPage = Number(filter.page);
  const page =
    Number.isFinite(rawPage) && rawPage >= 1
      ? Math.min(VAULT_MAX_PAGE, Math.floor(rawPage))
      : 1;
  const rawPageSize = Number(filter.pageSize);
  const pageSize =
    Number.isFinite(rawPageSize) && rawPageSize >= 1
      ? Math.min(VAULT_MAX_PAGE_SIZE, Math.floor(rawPageSize))
      : VAULT_DEFAULT_PAGE_SIZE;
  const offset = (page - 1) * pageSize;

  let rawRows: Record<string, any>[] = [];
  let total = 0;
  let totalAll = 0;

  if (isPostgresDb(db)) {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (sapCode) {
      params.push(sapCode);
      clauses.push(`sap_code = $${params.length}`);
    }
    if (fileCategory && fileCategory !== 'ALL') {
      params.push(fileCategory);
      clauses.push(`file_category = $${params.length}`);
    }
    if (lifecycle && lifecycle !== 'ALL') {
      params.push(lifecycle);
      clauses.push(`lifecycle = $${params.length}`);
    }
    if (docMasterId) {
      params.push(docMasterId);
      clauses.push(`doc_master_id = $${params.length}`);
    }
    if (latestOnly) {
      clauses.push(`COALESCE(is_latest, TRUE) = TRUE`);
    }
    if (q) {
      params.push(`%${escapeVaultLikePattern(q)}%`);
      const idx = params.length;
      clauses.push(
        `(file_id ILIKE $${idx} ESCAPE '\\' OR sap_code ILIKE $${idx} ESCAPE '\\' OR file_name ILIKE $${idx} ESCAPE '\\' OR COALESCE(doc_master_id, '') ILIKE $${idx} ESCAPE '\\' OR COALESCE(drawing_no, '') ILIKE $${idx} ESCAPE '\\' OR COALESCE(drawing_package_id, '') ILIKE $${idx} ESCAPE '\\' OR COALESCE(note, '') ILIKE $${idx} ESCAPE '\\')`,
      );
    }
    if (visibility.predicate) clauses.push(visibility.predicate);
    const visibleWhere = visibility.predicate ? 'WHERE ' + visibility.predicate : '';
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const limitIdx = params.length + 1;
    const offsetIdx = params.length + 2;
    const pageParams = [...params, pageSize, offset];

    // Single-statement CTE snapshot so total, totalAll, and paged rows are read from one consistent MVCC snapshot
    const snapshotSql =
      clauses.length > 0
        ? `WITH
  all_count AS (SELECT COUNT(*)::int AS total_all FROM rd_plm_files ${visibleWhere}),
  filtered AS (SELECT * FROM rd_plm_files ${whereSql}),
  filtered_count AS (SELECT COUNT(*)::int AS total FROM filtered),
  paged AS (SELECT * FROM filtered ORDER BY uploaded_at DESC, id DESC LIMIT $${limitIdx} OFFSET $${offsetIdx})
SELECT
  (SELECT total FROM filtered_count) AS total,
  (SELECT total_all FROM all_count) AS total_all,
  COALESCE((SELECT json_agg(row_to_json(p) ORDER BY p.uploaded_at DESC, p.id DESC) FROM paged p), '[]'::json) AS rows`
        : `WITH
  filtered AS (SELECT * FROM rd_plm_files),
  filtered_count AS (SELECT COUNT(*)::int AS total FROM filtered),
  paged AS (SELECT * FROM filtered ORDER BY uploaded_at DESC, id DESC LIMIT $${limitIdx} OFFSET $${offsetIdx})
SELECT
  (SELECT total FROM filtered_count) AS total,
  (SELECT total FROM filtered_count) AS total_all,
  COALESCE((SELECT json_agg(row_to_json(p) ORDER BY p.uploaded_at DESC, p.id DESC) FROM paged p), '[]'::json) AS rows`;

    const snapshotRows = await runPgSelect<{
      total: number;
      total_all: number;
      rows: unknown;
    }>(db, snapshotSql, pageParams);

    const snap = snapshotRows[0];
    total = Number(snap?.total ?? 0);
    totalAll = Number(snap?.total_all ?? total);
    if (Array.isArray(snap?.rows)) {
      rawRows = snap.rows as Record<string, any>[];
    } else if (typeof snap?.rows === 'string' && snap.rows.trim()) {
      try {
        const parsed = JSON.parse(snap.rows);
        rawRows = Array.isArray(parsed) ? parsed : [];
      } catch {
        rawRows = [];
      }
    } else {
      rawRows = [];
    }
  } else {
    const col = db.getCollection('rd_plm_files');
    const all = col ? await col.model.findAll({ order: [['id', 'DESC']] }) : [];
    const allPlain = all.map(toPlain).filter(visibility.accepts);
    totalAll = allPlain.length;
    const qLower = q.toLowerCase();
    const filteredRows = allPlain.filter((r) => {
      if (sapCode && String(r.sap_code) !== sapCode) return false;
      if (fileCategory && fileCategory !== 'ALL' && String(r.file_category) !== fileCategory) {
        return false;
      }
      if (lifecycle && lifecycle !== 'ALL' && String(r.lifecycle) !== lifecycle) return false;
      if (docMasterId && String(r.doc_master_id ?? '') !== docMasterId) return false;
      if (latestOnly && r.is_latest === false) return false;
      if (qLower) {
        const hit =
          String(r.file_id ?? '').toLowerCase().includes(qLower) ||
          String(r.sap_code ?? '').toLowerCase().includes(qLower) ||
          String(r.file_name ?? '').toLowerCase().includes(qLower) ||
          String(r.doc_master_id ?? '').toLowerCase().includes(qLower) ||
          String(r.drawing_no ?? '').toLowerCase().includes(qLower) ||
          String(r.drawing_package_id ?? '').toLowerCase().includes(qLower) ||
          String(r.note ?? '').toLowerCase().includes(qLower);
        if (!hit) return false;
      }
      return true;
    });
    total = filteredRows.length;
    rawRows = filteredRows.slice(offset, offset + pageSize);
  }

  const visibleRows = rawRows.filter(visibility.accepts);
  total -= rawRows.length - visibleRows.length;
  totalAll -= rawRows.length - visibleRows.length;
  const items = visibleRows.map((row) => {
    const mapped = mapVaultFileRow(row);
    const hasDrawingPkg = Boolean(
      (typeof row.drawing_package_id === 'string' && row.drawing_package_id.trim()) ||
        row.signoff_locked === true,
    );
    if (hasDrawingPkg && row.signoff_locked !== false) {
      return {
        ...mapped,
        note: mapped.note || '[结构图纸包受控 · 先签后下锁定]',
      };
    }
    return mapped;
  });
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  return {
    total,
    totalAll,
    page,
    pageSize,
    totalPages,
    items,
    files: items,
  };
}

export async function getVaultFileHistory(
  db: Database,
  docMasterIdRaw: string,
  roles: readonly string[] = [],
): Promise<PlmVaultHistoryResponse> {
  const parsed = VaultHistoryQuerySchema.safeParse({ docMasterId: docMasterIdRaw });
  if (!parsed.success) {
    throw new PlmServiceError('INVALID_DOC_MASTER_ID', 400, '缺少有效的 docMasterId 参数');
  }
  const docMasterId = parsed.data.docMasterId;
  const rows = (await findRowsByDocMasterId(db, docMasterId)).filter(vaultVisibility(roles).accepts);

  if (rows.length === 0) {
    throw new PlmServiceError(
      'DOC_MASTER_NOT_FOUND',
      404,
      `未找到文档主对象的版本履历：${docMasterId}`,
    );
  }

  const items = rows.map((r) => mapVaultFileRow(r)).sort(compareVaultRevisionsAsc);
  const latestReleased =
    [...items].reverse().find((item) => item.lifecycle === '已发布' && item.isLatest) ??
    [...items].reverse().find((item) => item.lifecycle === '已发布') ??
    null;
  const latestOverall = items[items.length - 1] ?? null;

  return {
    docMasterId,
    total: items.length,
    latestFileId: latestOverall?.fileId ?? null,
    latestReleasedFileId: latestReleased?.fileId ?? null,
    items,
  };
}


// ==================== On-Read Integrity Verification & Download ====================

export interface VaultDownloadPayload {
  file: PlmVaultFile;
  buffer: Buffer;
  contentType: string;
  contentDisposition: string;
  headers: Record<string, string>;
  encryptedPreview?: { sizeBytes: number };
}

export async function readAndVerifyVaultBlob(
  plain: Record<string, any>,
  file: PlmVaultFile,
  env: Record<string, string | undefined> = process.env,
): Promise<{ buffer: Buffer; effectiveSha256: string; isSeedSynthetic: boolean }> {
  const storageKey = String(plain.storage_key ?? '');
  const vaultRoot = getVaultRootDir(env);
  const matchedSampleStep = resolveBundledSampleStep(file.fileId, storageKey, file.fileName);

  if (matchedSampleStep) {
    const spec = matchedSampleStep;
    const targetKey =
      !storageKey || storageKey.startsWith('seed/') ? spec.materializedKey : storageKey;
    const targetPath = resolveSafeStoragePath(vaultRoot, targetKey);
    let buffer: Buffer;
    if (existsSync(targetPath)) {
      buffer = readFileSync(targetPath);
    } else {
      buffer = loadBundledSampleStepBuffer(spec.bundledFileName);
      writeFileSync(targetPath, buffer);
    }
    if (file.lifecycle === '已发布') {
      try {
        chmodSync(targetPath, 0o444);
      } catch {
        // ignore on filesystems without POSIX mode bits
      }
    }
    const effectiveSha256 = createHash('sha256').update(buffer).digest('hex');
    const expectedSha256 = String(plain.sha256 ?? '').trim().toLowerCase();
    if (expectedSha256 && effectiveSha256 !== expectedSha256) {
      throw new PlmServiceError(
        'VAULT_INTEGRITY_MISMATCH',
        500,
        '受控文件完整性校验失败（SHA-256 不一致），已阻断下载',
        { fileId: file.fileId, expectedSha256, actualSha256: effectiveSha256 },
      );
    }
    return { buffer, effectiveSha256, isSeedSynthetic: false };
  }

  if (storageKey.startsWith('seed/')) {
    const syntheticText = [
      `SoundWorkbench PLM 受控电子仓示范文件`,
      `文件编号: ${file.fileId}`,
      `SAP 料号: ${file.sapCode}`,
      `文件名称: ${file.fileName}`,
      `受控版本: ${file.version} (${file.lifecycle})`,
      `SHA-256: ${file.sha256}`,
      `备注: ${file.note || '受控文档'}`,
    ].join('\n');
    return {
      buffer: Buffer.from(syntheticText, 'utf8'),
      effectiveSha256: file.sha256,
      isSeedSynthetic: true,
    };
  }

  const adapter = createVaultStorageAdapter(env);
  const buffer = await adapter.getObject(storageKey);

  // Pillar 2: Strict On-Read SHA-256 Integrity Verification for all real disk files!
  const actualSha256 = createHash('sha256').update(buffer).digest('hex');
  const expectedSha256 = String(plain.sha256 ?? '').trim().toLowerCase();
  if (expectedSha256 && actualSha256 !== expectedSha256) {
    throw new PlmServiceError(
      'VAULT_INTEGRITY_MISMATCH',
      500,
      '受控文件完整性校验失败（SHA-256 不一致），已阻断下载',
      { fileId: file.fileId, expectedSha256, actualSha256 },
    );
  }

  return { buffer, effectiveSha256: actualSha256, isSeedSynthetic: false };
}

export async function downloadVaultFile(
  db: Database,
  fileId: string,
  inline = false,
  env: Record<string, string | undefined> = process.env,
  actor?: WorkbenchActor & { roles?: string[] },
  preview = false,
  fastEncryptedPreview = false,
): Promise<VaultDownloadPayload> {
  const roles = actor?.roles ?? [];
  if (!preview && !computeWorkbenchCapabilities(roles).capabilities.canDownloadVault) {
    throw new PlmServiceError('VAULT_DOWNLOAD_DENIED', 403, '无权下载受控原件');
  }
  const cleanId = fileId.trim();
  if (!cleanId) {
    throw new PlmServiceError('INVALID_FILE_ID', 400, '缺少 fileId 参数');
  }
  const model = db.getCollection('rd_plm_files')!.model;
  const row = await model.findOne({ where: { file_id: cleanId } });
  if (!row) {
    throw new PlmServiceError('VAULT_FILE_NOT_FOUND', 404, `未找到受控电子仓文件：${cleanId}`);
  }
  const plain = toPlain(row);

  if (!vaultVisibility(roles).accepts(plain)) {
    throw new PlmServiceError('VAULT_PREVIEW_DENIED', 403, '无权预览该密级图档');
  }

  // P0-1 Security Redline: Enforce structural drawing package sign-before-download lock even via generic vault endpoint
  let effectivePlain = plain;
  const drawingPackageId =
    typeof plain.drawing_package_id === 'string' ? plain.drawing_package_id.trim() : '';
  if (drawingPackageId) {
    const drawingActor: DrawingPkgActor = {
      userId: actor?.userId ?? null,
      name: actor?.name ?? '研发用户',
      roles: actor?.roles ?? [],
    };
    // WIP inspection is confined to the dedicated drawing package workflow.
    const authz = await authorizePackageFileDownload(db, drawingPackageId, cleanId, drawingActor, {
      allowWipInspection: false,
    });
    if (authz.file.stamped_storage_path) {
      effectivePlain = {
        ...plain,
        storage_key: authz.preferredStoragePath,
        sha256: authz.file.stamped_sha256 ?? '',
      };
    }
  } else if (plain.signoff_locked === true) {
    throw new PlmServiceError(
      'SIGNOFF_REQUIRED_BEFORE_DOWNLOAD',
      403,
      '该受控图档已启用「先签后下」锁，完成会签并盖章签发后方可下载',
      { fileId: cleanId },
    );
  }

  const file = mapVaultFileRow(effectivePlain);
  const { safeName, ext } = sanitizeVaultFileName(file.fileName);

  if (preview && (!/^[a-f0-9]{64}$/i.test(String(effectivePlain.sha256)) ||
      String(effectivePlain.storage_key).startsWith('seed/') ||
      resolveBundledSampleStep(file.fileId, effectivePlain.storage_key, file.fileName))) {
    throw new PlmServiceError('PREVIEW_UNVERIFIED', 409, '缺少可校验的图档原件');
  }
  if (fastEncryptedPreview) {
    const storageKey = String(effectivePlain.storage_key ?? '').trim();
    const adapter = createVaultStorageAdapter(env);
    const resolveRead =
      typeof adapter.resolveReadPath === 'function'
        ? adapter.resolveReadPath.bind(adapter)
        : typeof adapter.resolveLocalPath === 'function'
          ? adapter.resolveLocalPath.bind(adapter)
          : null;
    if (resolveRead) {
      const localPath = resolveRead(storageKey);
      if (existsSync(localPath)) {
        const probed = await probeLocalEncryptedPreview(localPath);
        if (probed.encrypted) {
          return {
            file: { ...file, sizeBytes: probed.sizeBytes },
            buffer: Buffer.alloc(0),
            contentType: 'application/json; charset=utf-8',
            contentDisposition: 'inline',
            headers: {},
            encryptedPreview: { sizeBytes: probed.sizeBytes },
          };
        }
      }
    }
  }
  const { buffer, effectiveSha256 } = await readAndVerifyVaultBlob(effectivePlain, file, env);

  const contentType = SUPPORTED_3D_EXTENSIONS.has(ext)
    ? 'application/octet-stream'
    : (SAFE_EXTENSION_MIME[ext] ?? 'application/octet-stream');
  const asciiFallback = safeName.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');
  const dispositionType = inline && !mustForceAttachment(ext) ? 'inline' : 'attachment';
  const contentDisposition = `${dispositionType}; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(safeName)}`;

  return {
    file: { ...file, sizeBytes: buffer.length, sha256: effectiveSha256 },
    buffer,
    contentType,
    contentDisposition,
    headers: {
      'Content-Type': contentType,
      'Content-Disposition': contentDisposition,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': 'sandbox',
      'Cache-Control': 'private, no-store',
      'X-PLM-File-SHA256': effectiveSha256,
    },
  };
}

export async function transitionVaultFileLifecycle(
  db: Database,
  input: unknown,
  actor: WorkbenchActor,
  env: Record<string, string | undefined> = process.env,
): Promise<PlmVaultFile> {
  const parsed = VaultReleaseInputSchema.safeParse(input);
  if (!parsed.success) {
    throw new PlmServiceError('INVALID_VAULT_RELEASE', 400, '图档状态流转参数无效', {
      issues: parsed.error.issues.slice(0, 6),
    });
  }
  const { fileId, action, note, overrideReason } = parsed.data;

  let releasedStorageKey: string | null = null;

  const updatedFile = await db.sequelize.transaction(async (transaction: any) => {
    const model = db.getCollection('rd_plm_files')!.model;
    const row = await model.findOne({
      where: { file_id: fileId },
      transaction,
      lock: transaction?.LOCK?.UPDATE ?? 'UPDATE',
    });
    if (!row) {
      throw new PlmServiceError('VAULT_FILE_NOT_FOUND', 404, `未找到受控图档：${fileId}`);
    }
    const plain = toPlain(row);
    if (
      (typeof plain.drawing_package_id === 'string' && plain.drawing_package_id.trim()) ||
      plain.signoff_locked === true
    ) {
      throw new PlmServiceError(
        'DRAWING_PACKAGE_GOVERNED_FILE',
        409,
        '该图档归属受控结构图纸发布包，必须经由图纸包会签与矢量红章签发流程发布，禁止通过通用电子仓流转接口绕过',
        { fileId, drawingPackageId: plain.drawing_package_id ?? null },
      );
    }
    const current = String(plain.lifecycle ?? 'WIP') as PlmVaultFileLifecycle;

    const transitionPlan = unwrapStateMachineResult(
      evaluateVaultFileTransition({
        fileId,
        currentLifecycle: current,
        action,
        isLatest: plain.is_latest !== false,
        supersededByFileId: plain.superseded_by_file_id ? String(plain.superseded_by_file_id) : null,
        createdByUserId: plain.uploaded_by_user_id ? String(plain.uploaded_by_user_id) : null,
        actor,
        overrideReason,
        env,
        illegalTransitionStatus: 409,
        allowIdempotentObsolete: true,
      }),
    );

    await auditVault(db, 'plmVaultRelease', true, transaction);
    const nextLifecycle = transitionPlan.nextLifecycle as PlmVaultFileLifecycle;
    const sodAuditNote = transitionPlan.sodAuditNote;

    const noteParts = [
      String(plain.note ?? '').trim(),
      note?.trim() ? `[${actor.name}] ${note.trim()}` : '',
      sodAuditNote ?? '',
    ].filter(Boolean);
    const nextNote = noteParts.join(' · ');

    // Pillar 1: On release, automatically supersede any active prior revision of the same doc_master_id
    if (nextLifecycle === '已发布') {
      const hasExplicitMaster = Boolean(plain.doc_master_id && String(plain.doc_master_id).trim());
      const docMasterId = hasExplicitMaster ? String(plain.doc_master_id).trim() : `DOC-${fileId}`;
      const parsedVer = parseVersionParts(String(plain.version ?? 'A.1'));

      const siblings = await findRowsByDocMasterId(
        db,
        docMasterId,
        { transaction, lock: transaction?.LOCK?.UPDATE ?? 'UPDATE' },
        true,
      );
      for (const sibPlain of siblings) {
        const sibId = String(sibPlain.file_id);
        if (sibId === fileId) continue;
        // P2-1: Only supersede revisions that are still marked is_latest !== false (never re-append notes onto already-superseded history)
        if (sibPlain.is_latest !== false) {
          const sibNoteParts = [
            String(sibPlain.note ?? '').trim(),
            String(sibPlain.lifecycle ?? '') === '已发布'
              ? `[自动替代] 已被新发布版本 ${String(plain.version ?? '')} (${fileId}) 替代`
              : '',
          ].filter(Boolean);
          await model.update(
            {
              is_latest: false,
              superseded_by_file_id: sibPlain.superseded_by_file_id || fileId,
              note: sibNoteParts.join(' · '),
            },
            { where: { file_id: sibId }, transaction },
          );
        }
      }

      const updateFields: Record<string, unknown> = {
        lifecycle: nextLifecycle,
        is_latest: true,
        note: nextNote,
      };
      if (!hasExplicitMaster) {
        updateFields.doc_master_id = docMasterId;
        updateFields.major_rev = parsedVer.majorRev;
        updateFields.minor_iter = parsedVer.minorIter;
      }

      await model.update(updateFields, { where: { file_id: fileId }, transaction });

      const storageKey = String(plain.storage_key ?? '');
      if (storageKey && !storageKey.startsWith('seed/')) {
        releasedStorageKey = storageKey;
      }

      return mapVaultFileRow({
        ...plain,
        ...updateFields,
      });
    }

    await model.update(
      { lifecycle: nextLifecycle, note: nextNote },
      { where: { file_id: fileId }, transaction },
    );

    return mapVaultFileRow({ ...plain, lifecycle: nextLifecycle, note: nextNote });
  });

  // Pillar 2: Physical OS read-only lock (chmod 0444) immediately after commit for real released disk files
  if (releasedStorageKey) {
    const adapter = createVaultStorageAdapter(env);
    await adapter.lockReadOnly(releasedStorageKey);
  }

  return updatedFile;
}
