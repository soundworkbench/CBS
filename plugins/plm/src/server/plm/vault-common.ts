import { parseVaultFileNote } from '../../shared/plm/vault';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Database } from '@nocobase/database';
import { z } from 'zod';
import { DrawingUploadTargetSchema } from '../../shared/drawing-pkg/types';
import type {
  PlmReleasePackage,
  PlmReleasePackageAuditEntry,
  PlmReleasePackageStatus,
  PlmVaultFile,
  PlmVaultFileCategory,
  PlmVaultFileLifecycle,
} from '../../shared/plm/index';
import { isPostgresDb, runPgSelect } from '../sap-plm-service';
import { resolveBundledDataPath } from '../seed';
import { getVaultRootDir, resolveSafeStoragePath } from '../vault-storage-adapter';
import { parseJsonArray, PlmServiceError, toIso, toPlain } from './common';

export const MAX_VAULT_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MB (direct Base64 upload)
export const MAX_CHUNKED_VAULT_UPLOAD_BYTES = 200 * 1024 * 1024; // 200 MB (chunked streaming CAD upload)
export const DEFAULT_VAULT_CHUNK_BYTES = 2 * 1024 * 1024; // 2 MB recommended chunk size
export const MAX_VAULT_CHUNK_DECODED_BYTES = 4 * 1024 * 1024; // 4 MB max decoded bytes per chunk
export const STALE_CHUNK_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

export const STRICT_UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const SUPPORTED_3D_EXTENSIONS = new Set<string>([
  '.step',
  '.stp',
  '.iges',
  '.igs',
  '.brep',
  '.stl',
  '.obj',
]);

export const ALLOWED_VAULT_EXTENSIONS = new Set<string>([
  '.pdf',
  '.step',
  '.stp',
  '.iges',
  '.igs',
  '.brep',
  '.stl',
  '.obj',
  '.dxf',
  '.dwg',
  '.zip',
  '.rar',
  '.7z',
  '.gerber',
  '.gbr',
  '.pho',
  '.rep',
  '.drl',
  '.lst',
  '.gtl',
  '.gbl',
  '.png',
  '.jpg',
  '.jpeg',
  '.svg',
  '.csv',
  '.xlsx',
  '.xls',
  '.docx',
  '.pptx',
  '.txt',
  '.log',
  '.sldprt',
  '.sldasm',
  '.prt',
  '.dsn',
  '.brd',
  '.pcb',
  '.pcbdoc',
  '.schdoc',
  '.cry',
]);

export const SAFE_EXTENSION_MIME: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.step': 'application/octet-stream',
  '.stp': 'application/octet-stream',
  '.iges': 'application/octet-stream',
  '.igs': 'application/octet-stream',
  '.brep': 'application/octet-stream',
  '.stl': 'application/octet-stream',
  '.obj': 'application/octet-stream',
  '.dxf': 'application/octet-stream',
  '.dwg': 'application/acad',
  '.zip': 'application/zip',
  '.rar': 'application/vnd.rar',
  '.7z': 'application/x-7z-compressed',
  '.gerber': 'application/octet-stream',
  '.gbr': 'application/octet-stream',
  '.pho': 'application/octet-stream',
  '.rep': 'application/octet-stream',
  '.drl': 'application/octet-stream',
  '.lst': 'application/octet-stream',
  '.gtl': 'application/octet-stream',
  '.gbl': 'application/octet-stream',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.csv': 'text/csv; charset=utf-8',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.xls': 'application/vnd.ms-excel',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.txt': 'text/plain; charset=utf-8',
  '.log': 'text/plain; charset=utf-8',
  '.sldprt': 'application/octet-stream',
  '.sldasm': 'application/octet-stream',
  '.prt': 'application/octet-stream',
  '.dsn': 'application/octet-stream',
  '.brd': 'application/octet-stream',
  '.pcb': 'application/octet-stream',
  '.pcbdoc': 'application/octet-stream',
  '.schdoc': 'application/octet-stream',
  '.cry': 'application/octet-stream',
};

/**
 * Archive & proprietary engineering formats MUST always be served with
 * `Content-Disposition: attachment` (never `inline`) to prevent XSS / active content rendering.
 */
export const FORCE_ATTACHMENT_EXTENSIONS = new Set<string>([
  '.txt',
  '.log',
  '.zip',
  '.rar',
  '.7z',
  '.dsn',
  '.brd',
  '.pcb',
  '.pcbdoc',
  '.schdoc',
  '.pho',
  '.rep',
  '.drl',
  '.lst',
  '.gtl',
  '.gbl',
  '.gerber',
  '.gbr',
  '.cry',
  '.dwg',
  '.dxf',
  '.docx',
  '.pptx',
  '.xls',
  '.xlsx',
]);

export function mustForceAttachment(fileNameOrExt: string): boolean {
  const trimmed = fileNameOrExt.trim().toLowerCase();
  if (!trimmed) return false;
  const ext =
    trimmed.startsWith('.') && !trimmed.includes('/') && !trimmed.includes('\\')
      ? trimmed
      : path.extname(trimmed).toLowerCase();
  return FORCE_ATTACHMENT_EXTENSIONS.has(ext);
}

export interface BundledSampleStepSpec {
  fileId: string;
  sapCode: string;
  fileName: string;
  bundledFileName: string;
  materializedKey: string;
  legacySeedKey: string;
}

// One build-time description for the single seeded sample. Download resolution
// uses the same six public fields, including the key written by older seeds.
interface DemoSampleSpec {
  step: Readonly<BundledSampleStepSpec>;
  docMasterId: string;
  owner: string;
  note: string;
  sizeBytes: number;
  sha256: string;
}

export const DEMO_3D_SAMPLE = {
  step: {
    fileId: 'VLT-DEMO-3D-SAMPLE',
    sapCode: 'DEMO-3D-SAMPLE',
    fileName: '演示样件-网格结构3D示例.step',
    bundledFileName: 'sample-demo-x1.step',
    materializedKey: 'demo-3d-sample-grid.step',
    legacySeedKey: 'seed/demo-3d-sample-grid.step',
  },
  docMasterId: 'DOC-DEMO-3D-SAMPLE',
  owner: '演示样件',
  note: '[演示样件] 仅供体验浏览器 3D 剖切、爆炸、测距与批注，非公司真实生产图纸',
  sizeBytes: 9282,
  sha256: '20c5e41059b86a6432a89ba9aed63b210cfd8f9a6d87fb3286ff744c29770998',
} as const satisfies DemoSampleSpec;

// Preserve existing named imports and their literal types.
export const {
  step: {
    fileId: DEMO_3D_SAMPLE_FILE_ID,
    sapCode: DEMO_3D_SAMPLE_SAP_CODE,
    fileName: DEMO_3D_SAMPLE_FILE_NAME,
    bundledFileName: SAMPLE_STEP_FILE_NAME,
    materializedKey: SAMPLE_STEP_MATERIALIZED_KEY,
  },
  docMasterId: DEMO_3D_SAMPLE_DOC_MASTER_ID,
  note: DEMO_3D_SAMPLE_NOTE,
  owner: DEMO_3D_SAMPLE_OWNER,
  sizeBytes: SAMPLE_STEP_FALLBACK_SIZE,
  sha256: SAMPLE_STEP_FALLBACK_SHA256,
} = DEMO_3D_SAMPLE;

export const BUNDLED_SAMPLE_STEPS: readonly BundledSampleStepSpec[] = [
  DEMO_3D_SAMPLE.step,
  {
    fileId: 'VLT-20261201-DEMOX1B',
    sapCode: 'DEMO-X1-010',
    fileName: 'DEMO_X1_HSG_A3.step',
    bundledFileName: SAMPLE_STEP_FILE_NAME,
    materializedKey: SAMPLE_STEP_MATERIALIZED_KEY,
    legacySeedKey: 'seed/DEMO_X1_HSG_A3.step',
  },
  {
    fileId: 'VLT-20261202-DEMODAQB2',
    sapCode: 'DEMO-DAQ-001',
    fileName: 'DEMO_DAQ_GO_B2.step',
    bundledFileName: 'sample-demo-daq.step',
    materializedKey: 'seed-demo-daq-go-b2.step',
    legacySeedKey: 'seed/DEMO_DAQ_GO_B2.step',
  },
  {
    fileId: 'VLT-20261203-DEMOA1A3',
    sapCode: 'DEMO-A1-001',
    fileName: 'DEMO_A1_ARRAY_A3.step',
    bundledFileName: 'sample-demo-a1.step',
    materializedKey: 'seed-demo-a1-array-a3.step',
    legacySeedKey: 'seed/DEMO_A1_ARRAY_A3.step',
  },
];

export function resolveBundledSampleStep(
  fileId: string,
  storageKey: string,
  fileName?: string,
): BundledSampleStepSpec | null {
  const cleanId = (fileId || '').trim();
  const cleanKey = (storageKey || '').trim();
  const cleanName = (fileName || '').trim().toLowerCase();

  for (const spec of BUNDLED_SAMPLE_STEPS) {
    if (
      cleanId === spec.fileId ||
      cleanKey === spec.materializedKey ||
      cleanKey === spec.legacySeedKey
    ) {
      return spec;
    }
  }
  if (cleanKey.startsWith('seed/') && cleanName) {
    const byName = BUNDLED_SAMPLE_STEPS.find((s) => s.fileName.toLowerCase() === cleanName);
    if (byName) return byName;
  }
  return null;
}

export function is3dCadFileName(fileName: string): boolean {
  const ext = path.extname(fileName.trim()).toLowerCase();
  return SUPPORTED_3D_EXTENSIONS.has(ext);
}

export function loadBundledSampleStepBuffer(
  bundledFileName: string = SAMPLE_STEP_FILE_NAME,
): Buffer {
  const fullPath = resolveBundledDataPath(bundledFileName);
  return readFileSync(fullPath);
}

export function ensureSampleStepMaterialized(
  env: Record<string, string | undefined> = process.env,
  spec: BundledSampleStepSpec = DEMO_3D_SAMPLE.step,
): { buffer: Buffer; fullPath: string; sha256: string; storageKey: string } {
  const vaultRoot = getVaultRootDir(env);
  const fullPath = resolveSafeStoragePath(vaultRoot, spec.materializedKey);
  let buffer: Buffer;
  if (existsSync(fullPath)) {
    buffer = readFileSync(fullPath);
  } else {
    buffer = loadBundledSampleStepBuffer(spec.bundledFileName);
    writeFileSync(fullPath, buffer);
  }
  try {
    chmodSync(fullPath, 0o444);
  } catch {
    // ignore on filesystems without POSIX mode bits
  }
  const sha256 = createHash('sha256').update(buffer).digest('hex');
  return { buffer, fullPath, sha256, storageKey: spec.materializedKey };
}

// ==================== Revision Parsing & Ordering Helpers ====================

export function parseVersionParts(version?: string | null): {
  majorRev: string;
  minorIter: number;
} {
  const raw = (version ?? '').trim();
  const match = /^([A-Z]+)\.(\d+)/i.exec(raw);
  if (match?.[1] && match[2]) {
    const iter = Number.parseInt(match[2], 10);
    return {
      majorRev: match[1].toUpperCase(),
      minorIter: Number.isFinite(iter) && iter > 0 ? iter : 1,
    };
  }
  const letterOnly = /^([A-Z]+)$/i.exec(raw);
  if (letterOnly?.[1]) {
    return { majorRev: letterOnly[1].toUpperCase(), minorIter: 1 };
  }
  return { majorRev: 'A', minorIter: 1 };
}

export function nextMajorLetter(majorRev: string): string {
  const clean = majorRev.trim().toUpperCase();
  if (!/^[A-Z]+$/.test(clean)) return 'B';
  const chars = clean.split('');
  let carry = true;
  for (let i = chars.length - 1; i >= 0 && carry; i--) {
    const code = chars[i]!.charCodeAt(0);
    if (code < 90) {
      chars[i] = String.fromCharCode(code + 1);
      carry = false;
    } else {
      chars[i] = 'A';
    }
  }
  if (carry) chars.unshift('A');
  return chars.join('');
}

export function compareMajorRev(a: string, b: string): number {
  const ca = a.trim().toUpperCase();
  const cb = b.trim().toUpperCase();
  if (ca.length !== cb.length) return ca.length - cb.length;
  return ca.localeCompare(cb);
}

export function compareVaultRevisionsAsc(a: PlmVaultFile, b: PlmVaultFile): number {
  const majorCmp = compareMajorRev(a.majorRev, b.majorRev);
  if (majorCmp !== 0) return majorCmp;
  if (a.minorIter !== b.minorIter) return a.minorIter - b.minorIter;
  return a.id - b.id;
}

export function deriveDefaultDocMasterId(sapCode: string, fileId: string): string {
  const cleanSap = sapCode
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .slice(0, 32);
  const suffix = fileId.replace(/[^A-Z0-9]/gi, '').slice(-6).toUpperCase();
  return `DOC-${cleanSap || 'VAULT'}-${suffix}`;
}

// ==================== Zod Schemas ====================

const VaultFileCategorySchema = z.enum([
  'native_cad',
  'step_3d',
  'pdf_2d',
  'gerber',
  'spec',
  'cert',
  'avl_report',
  'cad_3d_native',
  'cad_2d',
  'bom_sheet',
  'doc_other',
  'ecad_sch',
  'ecad_pcb',
  'ecad_gerber',
  'ecad_assembly',
  'ecad_fab_spec',
  'ecad_archive',
]);

export const VaultUploadInputSchema = z
  .object({
    sapCode: z.string().trim().min(1).max(80),
    fileName: z.string().trim().min(1).max(200),
    fileCategory: VaultFileCategorySchema,
    cadTool: z.string().trim().max(64).optional(),
    version: z.string().trim().min(1).max(32).optional(),
    mimeType: z.string().trim().max(120).optional(),
    contentBase64: z.string().min(1).max(22_000_000),
    note: z.string().trim().max(400).optional(),
    docMasterId: z.string().trim().min(1).max(120).optional(),
    revAction: z.enum(['minor', 'major']).optional(),
    ecnNo: z.string().trim().min(1).max(80).optional(),
  })
  .strict();

export const VaultUploadInitInputSchema = z
  .object({
    sapCode: z.string().trim().min(1).max(80),
    fileName: z.string().trim().min(1).max(200),
    fileCategory: VaultFileCategorySchema,
    totalSize: z.number().int().min(1).max(MAX_CHUNKED_VAULT_UPLOAD_BYTES),
    totalChunks: z.number().int().min(1).max(512),
    drawing: DrawingUploadTargetSchema.optional(),
    cadTool: z.string().trim().max(64).optional(),
    version: z.string().trim().min(1).max(32).optional(),
    mimeType: z.string().trim().max(120).optional(),
    note: z.string().trim().max(400).optional(),
    docMasterId: z.string().trim().min(1).max(120).optional(),
    revAction: z.enum(['minor', 'major']).optional(),
    ecnNo: z.string().trim().min(1).max(80).optional(),
  })
  .strict();

export const VaultUploadChunkInputSchema = z
  .object({
    uploadId: z.string().trim().min(1).max(80),
    chunkIndex: z.number().int().min(0).max(511),
    chunkBase64: z.string().min(1).max(6_000_000),
  })
  .strict();

export const VaultUploadCompleteInputSchema = z
  .object({
    uploadId: z.string().trim().min(1).max(80),
  })
  .strict();

export const VaultHistoryQuerySchema = z
  .object({
    docMasterId: z.string().trim().min(1).max(120),
  })
  .strict();

export const VaultReleaseInputSchema = z
  .object({
    fileId: z.string().trim().min(1).max(80),
    action: z.enum(['release', 'obsolete']),
    note: z.string().trim().max(400).optional(),
    overrideReason: z.string().trim().max(300).optional(),
  })
  .strict();

export const ReleasePkgCreateInputSchema = z
  .object({
    supplierName: z.string().trim().min(1).max(160),
    fileIds: z.array(z.string().trim().min(1).max(80)).min(1).max(50),
    expiresDays: z.number().int().min(1).max(365).optional(),
    maxDownloads: z.number().int().min(1).max(100).optional(),
  })
  .strict();

export const ReleasePkgFileDownloadQuerySchema = z
  .object({
    pkgNo: z.string().trim().min(1).max(80),
    fileId: z.string().trim().min(1).max(80),
  })
  .strict();

// ==================== Vault Path & Sanitization Security ====================

export function sanitizeVaultFileName(rawName: string): { safeName: string; ext: string } {
  const trimmed = rawName.trim();
  if (
    !trimmed ||
    trimmed.includes('\0') ||
    trimmed.includes('..') ||
    trimmed.includes('/') ||
    trimmed.includes('\\')
  ) {
    throw new PlmServiceError(
      'INVALID_FILE_NAME',
      400,
      '文件名非法：禁止包含路径分隔符、控制字符或相对路径（..）',
    );
  }
  const base = path.basename(trimmed).replace(/[\r\n"<>|:*?]/g, '_');
  const ext = path.extname(base).toLowerCase();
  if (!ext || !ALLOWED_VAULT_EXTENSIONS.has(ext)) {
    throw new PlmServiceError(
      'INVALID_FILE_EXTENSION',
      400,
      `不支持的图档文件扩展名：${ext || '(无扩展名)'}`,
      { allowedExtensions: Array.from(ALLOWED_VAULT_EXTENSIONS) },
    );
  }
  return { safeName: base, ext };
}

export function decodeBase64Payload(raw: string, maxBytes = MAX_VAULT_UPLOAD_BYTES): Buffer {
  const cleaned = raw.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
  if (!cleaned) {
    throw new PlmServiceError('INVALID_FILE_CONTENT', 400, '上传文件内容不能为空');
  }
  const estBytes = Math.floor((cleaned.length * 3) / 4);
  if (estBytes > maxBytes + 1024) {
    throw new PlmServiceError(
      'FILE_TOO_LARGE',
      413,
      `上传内容超过大小上限（${Math.round(maxBytes / (1024 * 1024))}MB）`,
      { maxBytes },
    );
  }
  const buf = Buffer.from(cleaned, 'base64');
  if (buf.length === 0) {
    throw new PlmServiceError('INVALID_FILE_CONTENT', 400, 'Base64 内容解码后为空');
  }
  if (buf.length > maxBytes) {
    throw new PlmServiceError(
      'FILE_TOO_LARGE',
      413,
      `上传内容大小 ${buf.length} 字节，超过 ${Math.round(maxBytes / (1024 * 1024))}MB 上限`,
      { maxBytes, actualBytes: buf.length },
    );
  }
  return buf;
}

export function mapVaultFileRow(raw: Record<string, any>): PlmVaultFile {
  const versionStr = String(raw.version ?? 'A.1');
  const parsedVer = parseVersionParts(versionStr);
  const fileId = String(raw.file_id);
  const hasExplicitMaster = Boolean(raw.doc_master_id && String(raw.doc_master_id).trim());
  const docMasterId = hasExplicitMaster ? String(raw.doc_master_id).trim() : `DOC-${fileId}`;
  // For un-backfilled legacy rows (doc_master_id NULL/empty), ignore column defaults ('A'/1) and parse version directly
  const majorRev =
    hasExplicitMaster && raw.major_rev && String(raw.major_rev).trim()
      ? String(raw.major_rev).trim().toUpperCase()
      : parsedVer.majorRev;
  const minorIterRaw = Number(raw.minor_iter);
  const minorIter =
    hasExplicitMaster && Number.isFinite(minorIterRaw) && minorIterRaw > 0
      ? Math.floor(minorIterRaw)
      : parsedVer.minorIter;
  const isLatest =
    raw.is_latest === undefined || raw.is_latest === null ? true : Boolean(raw.is_latest);

  return {
    id: Number(raw.id ?? 0),
    fileId,
    sapCode: String(raw.sap_code),
    fileName: String(raw.file_name),
    fileCategory: (raw.file_category || 'pdf_2d') as PlmVaultFileCategory,
    ...(raw.file_category === 'cert' && {
      standaloneCert: !raw.drawing_package_id && !raw.signoff_locked,
    }),
    cadTool: String(raw.cad_tool ?? ''),
    version: versionStr,
    docMasterId,
    majorRev,
    minorIter,
    isLatest,
    supersededByFileId: raw.superseded_by_file_id ? String(raw.superseded_by_file_id) : null,
    ecnNo: raw.ecn_no ? String(raw.ecn_no) : null,
    mimeType: String(raw.mime_type ?? 'application/octet-stream'),
    sizeBytes: Number(raw.size_bytes ?? 0),
    sha256: String(raw.sha256 ?? ''),
    lifecycle: (raw.lifecycle || 'WIP') as PlmVaultFileLifecycle,
    uploadedBy: String(raw.uploaded_by ?? ''),
    uploadedByUserId: raw.uploaded_by_user_id ? String(raw.uploaded_by_user_id) : null,
    uploadedAt: toIso(raw.uploaded_at ?? raw.createdAt ?? new Date()),
    note: /[{}]|versionDigest|nodeHash|objectHash/i.test(String(raw.note ?? '')) ? '' : String(raw.note ?? ''),
    metadata: parseVaultFileNote(raw.note, String(raw.file_name ?? '')),
  };
}

export function computeEffectivePkgStatus(
  rawStatus: string,
  expiresAtIso: string,
  nowMs: number,
): PlmReleasePackageStatus {
  if (rawStatus === 'revoked') return 'revoked';
  if (rawStatus === 'expired') return 'expired';
  const expMs = Date.parse(expiresAtIso);
  if (Number.isFinite(expMs) && nowMs >= expMs) return 'expired';
  return 'active';
}

export function mapReleasePackageRow(raw: Record<string, any>, nowMs = Date.now()): PlmReleasePackage {
  const expiresAt = toIso(raw.expires_at ?? new Date(nowMs));
  return {
    id: Number(raw.id ?? 0),
    pkgNo: String(raw.pkg_no),
    supplierName: String(raw.supplier_name),
    sapCodes: parseJsonArray<string>(raw.sap_codes_json).map(String),
    fileIds: parseJsonArray<string>(raw.file_ids_json).map(String),
    watermarkText: String(raw.watermark_text ?? ''),
    expiresAt,
    downloadCount: Number(raw.download_count ?? 0),
    maxDownloads: Number(raw.max_downloads ?? 5),
    status: computeEffectivePkgStatus(String(raw.status ?? 'active'), expiresAt, nowMs),
    createdBy: String(raw.created_by ?? ''),
    createdByUserId: raw.created_by_user_id ? String(raw.created_by_user_id) : null,
    createdAt: toIso(raw.created_at ?? raw.createdAt ?? new Date(nowMs)),
    auditLog: parseJsonArray<PlmReleasePackageAuditEntry>(raw.audit_log_json),
  };
}

// ==================== Revision Chain Insertion Helper ====================

export interface CreateVaultRevisionParams {
  fileId: string;
  sapCode: string;
  safeName: string;
  fileCategory: PlmVaultFileCategory;
  cadTool: string;
  requestedVersion?: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  storageKey: string;
  note: string;
  docMasterId?: string;
  revAction?: 'minor' | 'major';
  ecnNo?: string;
}

export async function findRowsByDocMasterId(
  db: Database,
  cleanMaster: string,
  txOpts: Record<string, any> = {},
  backfillInTx = false,
): Promise<Array<Record<string, any>>> {
  const model = db.getCollection('rd_plm_files')!.model;
  const matched = await model.findAll({
    where: { doc_master_id: cleanMaster },
    ...txOpts,
  });
  const plainRows = matched.map((r) => toPlain(r));

  // Backward-compatibility: include & optionally backfill legacy rows whose doc_master_id was NULL/empty
  if (cleanMaster.startsWith('DOC-')) {
    const legacyFileId = cleanMaster.slice(4);
    if (legacyFileId && !plainRows.some((r) => String(r.file_id) === legacyFileId)) {
      const legacyRow = await model.findOne({
        where: { file_id: legacyFileId },
        ...txOpts,
      });
      if (legacyRow) {
        const lp = toPlain(legacyRow);
        const hasNoMaster = !lp.doc_master_id || !String(lp.doc_master_id).trim();
        if (hasNoMaster) {
          const pv = parseVersionParts(String(lp.version ?? 'A.1'));
          const normalizedIsLatest =
            lp.is_latest === undefined || lp.is_latest === null ? true : Boolean(lp.is_latest);
          if (backfillInTx && txOpts.transaction) {
            await model.update(
              {
                doc_master_id: cleanMaster,
                major_rev: pv.majorRev,
                minor_iter: pv.minorIter,
                is_latest: normalizedIsLatest,
              },
              { where: { file_id: legacyFileId }, transaction: txOpts.transaction },
            );
          }
          plainRows.push({
            ...lp,
            doc_master_id: cleanMaster,
            major_rev: pv.majorRev,
            minor_iter: pv.minorIter,
            is_latest: normalizedIsLatest,
          });
        }
      }
    }
  }

  return plainRows;
}
