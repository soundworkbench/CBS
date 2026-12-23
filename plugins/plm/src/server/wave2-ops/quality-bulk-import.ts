import { createHash } from 'node:crypto';
import { PLM_CERT_TYPES as CERT_TYPE_VALUES } from '../../shared/plm/certReports';
import type { Database } from '@nocobase/database';
import { z } from 'zod';
import type { PlmAvlSupplier, PlmCertType, PlmRevisionEntry } from '../../shared/plm/index';
import type {
  AvlSupplierRole,
  AvlSupplierStatus,
  BulkAvlImportResponse,
  BulkAvlImportRowPreview,
  BulkCertImportResponse,
  BulkCertImportRowPreview,
} from '../../shared/wave2-ops/index';
import { parseJsonArray, toPlain } from '../plm/common';
import { computeCertExpiryState } from '../plm/compliance-service';
import {
  assertWave2HasAllowedRole,
  WAVE2_AVL_IMPORT_ALLOWED_ROLES,
  WAVE2_CERT_IMPORT_ALLOWED_ROLES,
  Wave2OpsError,
  type Wave2AuthenticatedActor,
} from './errors';
import {
  assertNoCsvFormulaInjection,
  assertNoForbiddenFieldsOrPii,
  parseRfc4180Csv,
} from './import-guards';

export { parseRfc4180Csv } from './import-guards';

export const MAX_CERT_IMPORT_ROWS = 500;
export const MAX_AVL_IMPORT_ROWS = 1000;
export const MAX_CSV_TEXT_BYTES = 2 * 1024 * 1024; // 2 MB

const AVL_ROLE_VALUES = ['主', '备', '优选', '内部'] as const;
const AVL_STATUS_VALUES = ['approved', 'pending_ecn', 'restricted'] as const;

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidCalendarDate(dateStr: string): boolean {
  if (!ISO_DATE_RE.test(dateStr)) return false;
  const [yStr, mStr, dStr] = dateStr.split('-');
  const y = Number.parseInt(yStr!, 10);
  const m = Number.parseInt(mStr!, 10);
  const d = Number.parseInt(dStr!, 10);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

const StrictIsoDateSchema = z
  .string()
  .trim()
  .refine(isValidCalendarDate, '日期格式须为有效 YYYY-MM-DD（例如 2026-12-31）');

const BulkCertRowSchema = z
  .object({
    certNo: z.string().trim().min(2, '证书编号至少 2 位').max(80, '证书编号过长'),
    certType: z.enum(CERT_TYPE_VALUES, {
      errorMap: () => ({
        message: `认证类型无效，仅支持：${CERT_TYPE_VALUES.join(' / ')}`,
      }),
    }),
    material: z.string().trim().min(1, '关联 SAP 料号不能为空').max(80, '料号过长'),
    productName: z.string().trim().min(1, '适用产品型号不能为空').max(160, '产品型号过长'),
    authority: z.string().trim().min(1, '发证机构不能为空').max(160, '发证机构过长'),
    issuedAt: StrictIsoDateSchema,
    expiresAt: StrictIsoDateSchema,
    safetyCritical: z.boolean().optional(),
    fileId: z.string().trim().max(80).nullable().optional(),
    note: z.string().trim().max(500).optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.expiresAt < val.issuedAt) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['expiresAt'],
        message: '到期日期不得早于发证日期',
      });
    }
  });

const BulkAvlRowSchema = z
  .object({
    sapCode: z.string().trim().min(1, 'SAP 料号不能为空').max(80, 'SAP 料号过长'),
    vendor: z.string().trim().min(1, '供应商名称不能为空').max(160, '供应商名称过长'),
    role: z.enum(AVL_ROLE_VALUES, {
      errorMap: () => ({
        message: `主备等级无效，仅支持：${AVL_ROLE_VALUES.join(' / ')}`,
      }),
    }),
    mpn: z.string().trim().max(120, '原厂料号 MPN 过长').optional(),
    status: z.enum(AVL_STATUS_VALUES, {
      errorMap: () => ({
        message: `供应商状态无效，仅支持：${AVL_STATUS_VALUES.join(' / ')}`,
      }),
    }),
    note: z.string().trim().max(300, '备注过长').optional(),
  })
  .strict();

const BulkImportEnvelopeSchema = z
  .object({
    rows: z.array(z.record(z.string(), z.unknown())).optional(),
    csvText: z.string().max(MAX_CSV_TEXT_BYTES, 'CSV 文件体积超过 2MB 上限').optional(),
    dryRun: z.boolean().optional(),
  })
  .strict();

function parseOptionalBooleanCell(val: unknown): boolean | undefined {
  if (val === undefined || val === null || val === '') return undefined;
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val !== 0;
  const s = String(val).trim().toLowerCase();
  if (s === '') return undefined;
  if (s === 'true' || s === '1' || s === 'yes' || s === 'y' || s === '是') return true;
  if (s === 'false' || s === '0' || s === 'no' || s === 'n' || s === '否') return false;
  return undefined;
}

const CERT_HEADER_MAP: Record<string, string> = {
  certno: 'certNo',
  cert_no: 'certNo',
  证书编号: 'certNo',
  certtype: 'certType',
  cert_type: 'certType',
  认证类型: 'certType',
  证书类型: 'certType',
  material: 'material',
  sapcode: 'material',
  sap_code: 'material',
  关联料号: 'material',
  关联sap料号: 'material',
  sap料号: 'material',
  料号: 'material',
  productname: 'productName',
  product_name: 'productName',
  适用产品型号: 'productName',
  产品型号: 'productName',
  产品名称: 'productName',
  authority: 'authority',
  发证机构: 'authority',
  认证机构: 'authority',
  issuedat: 'issuedAt',
  issued_at: 'issuedAt',
  发证日期: 'issuedAt',
  expiresat: 'expiresAt',
  expires_at: 'expiresAt',
  到期日期: 'expiresAt',
  有效期至: 'expiresAt',
  safetycritical: 'safetyCritical',
  safety_critical: 'safetyCritical',
  安规关键件: 'safetyCritical',
  是否安规关键件: 'safetyCritical',
  fileid: 'fileId',
  file_id: 'fileId',
  电子仓文件id: 'fileId',
  关联电子仓证书id: 'fileId',
  note: 'note',
  备注: 'note',
  认证备注: 'note',
};

const AVL_HEADER_MAP: Record<string, string> = {
  sapcode: 'sapCode',
  sap_code: 'sapCode',
  material: 'sapCode',
  sap料号: 'sapCode',
  料号: 'sapCode',
  物料编号: 'sapCode',
  vendor: 'vendor',
  supplier: 'vendor',
  suppliername: 'vendor',
  supplier_name: 'vendor',
  供应商: 'vendor',
  供应商名称: 'vendor',
  role: 'role',
  grade: 'role',
  tier: 'role',
  主备等级: 'role',
  供应等级: 'role',
  主供备选: 'role',
  mpn: 'mpn',
  manufacturerpartno: 'mpn',
  manufacturer_part_no: 'mpn',
  原厂料号: 'mpn',
  status: 'status',
  supplierstatus: 'status',
  supplier_status: 'status',
  供应商状态: 'status',
  状态: 'status',
  note: 'note',
  备注: 'note',
};

function mapHeaderToCanonical(rawKey: string, headerMap: Record<string, string>): string {
  const trimmedKey = rawKey.replace(/^\uFEFF/, '').trim();
  if (!trimmedKey) return '';
  const lookupKey = trimmedKey.toLowerCase().replace(/[\s/\\-]+/g, '');
  return (
    headerMap[trimmedKey] ??
    headerMap[trimmedKey.toLowerCase()] ??
    headerMap[lookupKey] ??
    trimmedKey
  );
}

function assertNoDuplicateCanonicalHeaders(
  headers: string[],
  headerMap: Record<string, string>,
): void {
  const seen = new Map<string, string>();
  for (const h of headers) {
    const canonical = mapHeaderToCanonical(h, headerMap);
    if (!canonical) continue;
    const prev = seen.get(canonical);
    if (prev) {
      throw new Wave2OpsError(
        'INVALID_CSV_STRUCTURE',
        400,
        `CSV 表头存在重复语义列：「${prev}」与「${h}」均映射至 ${canonical}`,
        { canonical, headers: [prev, h] },
      );
    }
    seen.set(canonical, h);
  }
}

function canonicalizeRowKeys(
  rawRow: Record<string, unknown>,
  headerMap: Record<string, string>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [rawKey, value] of Object.entries(rawRow)) {
    const canonical = mapHeaderToCanonical(rawKey, headerMap);
    if (!canonical) continue;
    out[canonical] = typeof value === 'string' ? value.trim() : value;
  }
  return out;
}

async function runInOptionalTransaction<T>(
  db: Database,
  work: (transaction?: any) => Promise<T>,
): Promise<T> {
  const seq = (db as any)?.sequelize;
  if (seq && typeof seq.transaction === 'function') {
    return seq.transaction(async (tx: any) => work(tx));
  }
  return work(undefined);
}

function extractRawBatch(
  rawInput: unknown,
  maxRows: number,
  label: string,
  headerMap: Record<string, string>,
): { rawHeaders: string[]; headers: string[]; rawRows: Record<string, unknown>[]; dryRun: boolean } {
  const parsedEnvelope = BulkImportEnvelopeSchema.safeParse(rawInput);
  if (!parsedEnvelope.success) {
    const msg = parsedEnvelope.error.issues[0]?.message ?? '导入参数格式无效';
    throw new Wave2OpsError('INVALID_BULK_IMPORT_INPUT', 400, `${label}参数校验失败：${msg}`, {
      issues: parsedEnvelope.error.issues.slice(0, 6),
    });
  }
  const { rows, csvText, dryRun = false } = parsedEnvelope.data;
  const hasRows = Array.isArray(rows) && rows.length > 0;
  const hasCsv = typeof csvText === 'string' && csvText.trim().length > 0;

  // P2-2: Reject ambiguous dual-source payloads providing both rows and csvText
  if (hasRows && hasCsv) {
    throw new Wave2OpsError(
      'INVALID_BULK_IMPORT_INPUT',
      400,
      `${label}不可同时提供 rows 与 csvText，请仅选择一种导入数据源`,
    );
  }

  let rawHeaders: string[] = [];
  let headers: string[] = [];
  let rawRows: Record<string, unknown>[] = [];

  if (hasRows) {
    rawRows = rows!;
  } else if (hasCsv) {
    const parsedCsv = parseRfc4180Csv(csvText!);
    rawHeaders = parsedCsv.rawHeaders;
    headers = parsedCsv.headers;
    rawRows = parsedCsv.records;
  }

  if (rawRows.length === 0) {
    throw new Wave2OpsError('EMPTY_IMPORT_BATCH', 400, `${label}数据为空，请提供至少 1 行有效记录`);
  }
  if (rawRows.length > maxRows) {
    throw new Wave2OpsError(
      'BATCH_LIMIT_EXCEEDED',
      400,
      `${label}单批上限为 ${maxRows} 条，当前提交 ${rawRows.length} 条，请分批导入`,
      { maxRows, actualRows: rawRows.length },
    );
  }

  // P0-2: Check CSV formula injection BEFORE trimming
  assertNoCsvFormulaInjection(rawHeaders, rawRows, label);

  // P0-3: Fail-closed zero PII & zero price column/value guard BEFORE canonicalization
  assertNoForbiddenFieldsOrPii(headers, rawRows, label);

  // Check duplicate semantic headers after security scans
  if (headers.length > 0) {
    assertNoDuplicateCanonicalHeaders(headers, headerMap);
  }

  return { rawHeaders, headers, rawRows, dryRun };
}

async function loadPartsByExactSapCodes(
  partCol: any,
  sapCodes: string[],
): Promise<Map<string, Record<string, any>>> {
  const partsBySapCode = new Map<string, Record<string, any>>();
  const uniqueCodes = Array.from(new Set(sapCodes.filter(Boolean)));
  const CHUNK_SIZE = 50;

  for (let i = 0; i < uniqueCodes.length; i += CHUNK_SIZE) {
    const chunk = uniqueCodes.slice(i, i + CHUNK_SIZE);
    const foundRows = await Promise.all(
      chunk.map((sap) => partCol.model.findOne({ where: { sap_code: sap } })),
    );
    foundRows.forEach((row, idx) => {
      if (row) {
        partsBySapCode.set(chunk[idx]!, toPlain(row));
      }
    });
  }

  return partsBySapCode;
}

// ==================== 1. Compliance Certificates Bulk Import ====================

// The wizard resubmits the same batch. Retain only a short-lived digest per database.
const certPrechecks = new WeakMap<Database, Map<string, number>>();
const precheckLifetimeMs = 5 * 60_000;

function checkCertBatch(db: Database, userId: string, rows: unknown[], dryRun: boolean, nowMs: number) {
  const key = createHash('sha256').update(JSON.stringify([userId, rows])).digest('hex');
  const cache = certPrechecks.get(db) ?? new Map<string, number>();
  if (dryRun) {
    for (const [digest, expires] of cache) {
      if (expires <= nowMs) cache.delete(digest);
    }
    cache.delete(key);
    if (cache.size >= 512) cache.delete(cache.keys().next().value!);
    cache.set(key, nowMs + precheckLifetimeMs);
    certPrechecks.set(db, cache);
    return;
  }
  // Consume before the first write so concurrent confirmations cannot share a preview.
  const expires = cache.get(key);
  cache.delete(key);
  if (!expires || expires <= nowMs) {
    throw new Wave2OpsError('CERT_PRECHECK_REQUIRED', 409, '请重新预检本批认证数据，并在五分钟内确认落库');
  }
}

export async function bulkImportComplianceCerts(
  db: Database,
  rawInput: unknown,
  actor: Wave2AuthenticatedActor,
  nowMs = Date.now(),
): Promise<BulkCertImportResponse> {
  // P0-1: Defense-in-depth auth & RBAC verification at service layer
  const verifiedActor = assertWave2HasAllowedRole(actor, WAVE2_CERT_IMPORT_ALLOWED_ROLES, '合规认证证书批量导入', 'import');

  const col = db.getCollection('rd_plm_compliance_certs');
  if (!col) {
    throw new Wave2OpsError('COLLECTION_MISSING', 500, '缺少 rd_plm_compliance_certs 数据表定义');
  }

  const { rawRows, dryRun } = extractRawBatch(
    rawInput,
    MAX_CERT_IMPORT_ROWS,
    '合规认证证书批量导入',
    CERT_HEADER_MAP,
  );

  // Load existing certs indexed by cert_no for idempotent upsert classification
  const existingRows = (await col.model.findAll()).map(toPlain);
  const existingByCertNo = new Map<string, Record<string, any>>();
  for (const r of existingRows) {
    const certNo = String(r.cert_no ?? '').trim();
    if (certNo) existingByCertNo.set(certNo, r);
  }

  const previews: BulkCertImportRowPreview[] = [];
  const validPayloads: Array<{
    action: 'insert' | 'update';
    data: z.infer<typeof BulkCertRowSchema>;
    expiryStatus: 'valid' | 'expiring_soon' | 'expired';
    hasFileId: boolean;
    hasNote: boolean;
  }> = [];
  const seenCertNos = new Set<string>();

  let insertCount = 0;
  let updateCount = 0;
  let errorCount = 0;
  let expiringSoonCount = 0;
  let expiredCount = 0;

  rawRows.forEach((rawRow, idx) => {
    const rowIndex = idx + 1;
    const mapped = canonicalizeRowKeys(rawRow, CERT_HEADER_MAP);

    const hasFileId =
      Object.prototype.hasOwnProperty.call(mapped, 'fileId') && mapped.fileId !== undefined;
    const hasNote =
      Object.prototype.hasOwnProperty.call(mapped, 'note') && mapped.note !== undefined;

    const normalized: Record<string, unknown> = { ...mapped };
    if ('safetyCritical' in normalized) {
      const parsedBool = parseOptionalBooleanCell(normalized.safetyCritical);
      if (parsedBool !== undefined) {
        normalized.safetyCritical = parsedBool;
      } else if (normalized.safetyCritical === '' || normalized.safetyCritical === null) {
        delete normalized.safetyCritical;
      }
    }
    if (normalized.fileId === '') {
      normalized.fileId = null;
    }
    if (normalized.note === undefined || normalized.note === null) {
      delete normalized.note;
    }

    const parsed = BulkCertRowSchema.safeParse(normalized);
    if (!parsed.success) {
      const errs = parsed.error.issues.map((iss) => {
        const field = iss.path.length > 0 ? `${iss.path.join('.')}: ` : '';
        return `${field}${iss.message}`;
      });
      errorCount++;
      previews.push({
        rowIndex,
        certNo: String(normalized.certNo ?? '').trim(),
        material: String(normalized.material ?? '').trim() || undefined,
        productName: String(normalized.productName ?? '').trim() || undefined,
        action: 'error',
        errors: errs,
      });
      return;
    }

    const data = parsed.data;
    if (seenCertNos.has(data.certNo)) {
      errorCount++;
      previews.push({
        rowIndex,
        certNo: data.certNo,
        certType: data.certType as PlmCertType,
        material: data.material,
        productName: data.productName,
        authority: data.authority,
        issuedAt: data.issuedAt,
        expiresAt: data.expiresAt,
        safetyCritical: Boolean(data.safetyCritical),
        action: 'error',
        errors: [`批内证书编号 ${data.certNo} 重复`],
      });
      return;
    }
    seenCertNos.add(data.certNo);

    const { status: expiryStatus, daysRemaining } = computeCertExpiryState(data.expiresAt, nowMs);
    if (expiryStatus === 'expiring_soon') expiringSoonCount++;
    if (expiryStatus === 'expired') expiredCount++;

    const action: 'insert' | 'update' = existingByCertNo.has(data.certNo) ? 'update' : 'insert';
    if (action === 'insert') insertCount++;
    else updateCount++;

    validPayloads.push({ action, data, expiryStatus, hasFileId, hasNote });
    previews.push({
      rowIndex,
      certNo: data.certNo,
      certType: data.certType as PlmCertType,
      material: data.material,
      productName: data.productName,
      authority: data.authority,
      issuedAt: data.issuedAt,
      expiresAt: data.expiresAt,
      safetyCritical: Boolean(data.safetyCritical),
      action,
      expiryStatus,
      daysRemaining,
      expiringWithin90Days: expiryStatus === 'expiring_soon',
      errors: [],
    });
  });

  const processedAt = new Date(nowMs).toISOString();
  const baseResponse: BulkCertImportResponse = {
    kind: 'compliance_certs',
    dryRun,
    totalRows: rawRows.length,
    validRows: validPayloads.length,
    insertCount,
    updateCount,
    errorCount,
    expiringSoonCount,
    expiredCount,
    committedCount: 0,
    processedAt,
    rows: previews,
  };

  if (errorCount === 0) checkCertBatch(db, verifiedActor.userId, rawRows, dryRun, nowMs);
  if (dryRun) {
    return baseResponse;
  }

  if (errorCount > 0) {
    throw new Wave2OpsError(
      'IMPORT_VALIDATION_FAILED',
      400,
      `合规认证证书导入校验未通过：共 ${errorCount} 行存在错误，已中止落库`,
      { preview: baseResponse },
    );
  }

  let committedCount = 0;
  await runInOptionalTransaction(db, async (transaction) => {
    const txOpt = transaction ? { transaction } : {};
    const lockOpt = transaction
      ? { transaction, lock: transaction.LOCK?.UPDATE ?? 'UPDATE' }
      : {};

    for (const item of validPayloads) {
      const { data, expiryStatus, hasFileId, hasNote } = item;
      const existingLocked = await col.model.findOne({
        where: { cert_no: data.certNo },
        ...lockOpt,
      });

      if (existingLocked) {
        const existingPlain = toPlain(existingLocked);
        // P1-3: Preserve existing file_id and note when omitted from import template
        const updateFields: Record<string, unknown> = {
          cert_type: data.certType,
          material: data.material,
          product_name: data.productName,
          authority: data.authority,
          issued_at: new Date(`${data.issuedAt}T00:00:00.000Z`),
          expires_at: new Date(`${data.expiresAt}T00:00:00.000Z`),
          safety_critical:
            data.safetyCritical !== undefined
              ? Boolean(data.safetyCritical)
              : Boolean(existingPlain.safety_critical),
          status: expiryStatus,
          file_id: hasFileId ? (data.fileId ?? null) : (existingPlain.file_id ?? null),
          note: hasNote ? (data.note?.trim() ?? '') : String(existingPlain.note ?? ''),
        };
        await col.model.update(updateFields, {
          where: { cert_no: data.certNo },
          ...txOpt,
        });
      } else {
        await col.model.create(
          {
            cert_no: data.certNo,
            cert_type: data.certType,
            material: data.material,
            product_name: data.productName,
            authority: data.authority,
            issued_at: new Date(`${data.issuedAt}T00:00:00.000Z`),
            expires_at: new Date(`${data.expiresAt}T00:00:00.000Z`),
            safety_critical: Boolean(data.safetyCritical),
            status: expiryStatus,
            file_id: data.fileId ?? null,
            note: data.note?.trim() ?? '',
          },
          txOpt,
        );
      }
      committedCount++;
    }
  });

  return {
    ...baseResponse,
    committedCount,
  };
}

// ==================== 2. Procurement AVL Suppliers Bulk Import ====================

function avlDedupKey(vendor: string, mpn?: string): string {
  return `${vendor.trim().toLowerCase()}::${(mpn ?? '').trim().toLowerCase()}`;
}

function mergeAvlEntries(
  existingAvl: PlmAvlSupplier[],
  deltas: Array<z.infer<typeof BulkAvlRowSchema>>,
): PlmAvlSupplier[] {
  const next = existingAvl.map((entry) => ({ ...entry }));
  for (const data of deltas) {
    const targetKey = avlDedupKey(data.vendor, data.mpn);
    const existingIdx = next.findIndex(
      (entry) => avlDedupKey(entry.vendor, entry.mpn) === targetKey,
    );
    if (existingIdx >= 0) {
      const prev = next[existingIdx]!;
      next[existingIdx] = {
        ...prev,
        vendor: data.vendor,
        role: data.role,
        ...(data.mpn ? { mpn: data.mpn } : prev.mpn ? { mpn: prev.mpn } : {}),
        status: data.status,
        ...(data.note !== undefined
          ? { note: data.note }
          : prev.note !== undefined
            ? { note: prev.note }
            : {}),
      };
    } else {
      next.push({
        vendor: data.vendor,
        role: data.role,
        ...(data.mpn ? { mpn: data.mpn } : {}),
        status: data.status,
        ...(data.note ? { note: data.note } : {}),
      });
    }
  }
  return next;
}

export async function bulkImportAvlSuppliers(
  db: Database,
  rawInput: unknown,
  actor: Wave2AuthenticatedActor,
  nowMs = Date.now(),
): Promise<BulkAvlImportResponse> {
  // P0-1: Strict RBAC verification at service layer
  const verifiedActor = assertWave2HasAllowedRole(
    actor,
    WAVE2_AVL_IMPORT_ALLOWED_ROLES,
    '采购 AVL 优选清单批量导入',
    'import',
  );

  const partCol = db.getCollection('rd_plm_parts');
  if (!partCol) {
    throw new Wave2OpsError('COLLECTION_MISSING', 500, '缺少 rd_plm_parts 数据表定义');
  }

  const { rawRows, dryRun } = extractRawBatch(
    rawInput,
    MAX_AVL_IMPORT_ROWS,
    '采购 AVL 优选清单批量导入',
    AVL_HEADER_MAP,
  );

  // P1-3: Targeted query ONLY for unique sapCodes present in this batch (no full-table scan)
  const canonicalRows = rawRows.map((row) => canonicalizeRowKeys(row, AVL_HEADER_MAP));
  const batchSapCodes = canonicalRows
    .map((r) => String(r.sapCode ?? '').trim())
    .filter(Boolean);
  const partsBySapCode = await loadPartsByExactSapCodes(partCol, batchSapCodes);

  const previewAvlBySap = new Map<string, PlmAvlSupplier[]>();
  const deltasBySap = new Map<string, Array<z.infer<typeof BulkAvlRowSchema>>>();
  const batchSeenKeys = new Set<string>();
  const previews: BulkAvlImportRowPreview[] = [];

  let insertCount = 0;
  let updateCount = 0;
  let errorCount = 0;
  let validRows = 0;

  canonicalRows.forEach((mapped, idx) => {
    const rowIndex = idx + 1;
    const normalized: Record<string, unknown> = { ...mapped };
    if (normalized.mpn === '' || normalized.mpn === null) {
      delete normalized.mpn;
    }
    if (normalized.note === '' || normalized.note === null) {
      delete normalized.note;
    }

    const parsed = BulkAvlRowSchema.safeParse(normalized);
    if (!parsed.success) {
      const errs = parsed.error.issues.map((iss) => {
        const field = iss.path.length > 0 ? `${iss.path.join('.')}: ` : '';
        return `${field}${iss.message}`;
      });
      errorCount++;
      previews.push({
        rowIndex,
        sapCode: String(normalized.sapCode ?? '').trim(),
        vendor: String(normalized.vendor ?? '').trim(),
        action: 'error',
        errors: errs,
      });
      return;
    }

    const data = parsed.data;
    const partRow = partsBySapCode.get(data.sapCode);
    if (!partRow) {
      errorCount++;
      previews.push({
        rowIndex,
        sapCode: data.sapCode,
        vendor: data.vendor,
        role: data.role as AvlSupplierRole,
        mpn: data.mpn,
        status: data.status as AvlSupplierStatus,
        action: 'error',
        errors: [`SAP 料号 ${data.sapCode} 在物料主数据中不存在`],
      });
      return;
    }

    const batchKey = `${data.sapCode}::${avlDedupKey(data.vendor, data.mpn)}`;
    if (batchSeenKeys.has(batchKey)) {
      errorCount++;
      previews.push({
        rowIndex,
        sapCode: data.sapCode,
        partName: String(partRow.name ?? ''),
        vendor: data.vendor,
        role: data.role as AvlSupplierRole,
        mpn: data.mpn,
        status: data.status as AvlSupplierStatus,
        action: 'error',
        errors: [`批内存在重复的料号/供应商/MPN 组合（${data.sapCode} / ${data.vendor}）`],
      });
      return;
    }
    batchSeenKeys.add(batchKey);

    let workingAvl = previewAvlBySap.get(data.sapCode);
    if (!workingAvl) {
      workingAvl = parseJsonArray<PlmAvlSupplier>(partRow.avl_json).map((entry) => ({ ...entry }));
      previewAvlBySap.set(data.sapCode, workingAvl);
    }

    const targetKey = avlDedupKey(data.vendor, data.mpn);
    const existingIdx = workingAvl.findIndex(
      (entry) => avlDedupKey(entry.vendor, entry.mpn) === targetKey,
    );

    let action: 'insert' | 'update';
    if (existingIdx >= 0) {
      action = 'update';
      updateCount++;
    } else {
      action = 'insert';
      insertCount++;
    }

    const mergedPreview = mergeAvlEntries(workingAvl, [data]);
    previewAvlBySap.set(data.sapCode, mergedPreview);

    const sapDeltas = deltasBySap.get(data.sapCode) ?? [];
    sapDeltas.push(data);
    deltasBySap.set(data.sapCode, sapDeltas);

    validRows++;
    previews.push({
      rowIndex,
      sapCode: data.sapCode,
      partName: String(partRow.name ?? ''),
      vendor: data.vendor,
      role: data.role as AvlSupplierRole,
      mpn: data.mpn,
      status: data.status as AvlSupplierStatus,
      action,
      errors: [],
    });
  });

  const processedAt = new Date(nowMs).toISOString();
  const baseResponse: BulkAvlImportResponse = {
    kind: 'avl_suppliers',
    dryRun,
    totalRows: rawRows.length,
    validRows,
    affectedPartsCount: deltasBySap.size,
    insertCount,
    updateCount,
    errorCount,
    committedPartsCount: 0,
    processedAt,
    rows: previews,
  };

  if (dryRun) {
    return baseResponse;
  }

  if (errorCount > 0) {
    throw new Wave2OpsError(
      'IMPORT_VALIDATION_FAILED',
      400,
      `采购 AVL 批量导入校验未通过：共 ${errorCount} 行存在错误，已中止落库`,
      { preview: baseResponse },
    );
  }

  const today = processedAt.slice(0, 10);
  let committedPartsCount = 0;

  // P1-3: Lock target part rows deterministically inside transaction & merge against latest avl_json
  const sortedSapCodes = Array.from(deltasBySap.keys()).sort();

  await runInOptionalTransaction(db, async (transaction) => {
    const txOpt = transaction ? { transaction } : {};
    const lockOpt = transaction
      ? { transaction, lock: transaction.LOCK?.UPDATE ?? 'UPDATE' }
      : {};

    for (const sapCode of sortedSapCodes) {
      const deltas = deltasBySap.get(sapCode);
      if (!deltas || deltas.length === 0) continue;

      const lockedRow = await partCol.model.findOne({
        where: { sap_code: sapCode },
        ...lockOpt,
      });
      if (!lockedRow) {
        throw new Wave2OpsError(
          'PART_NOT_FOUND_DURING_COMMIT',
          409,
          `落库期间物料 ${sapCode} 已不存在，事务已回滚`,
        );
      }

      const latestPart = toPlain(lockedRow);
      const latestAvl = parseJsonArray<PlmAvlSupplier>(latestPart.avl_json);
      const nextAvl = mergeAvlEntries(latestAvl, deltas);

      const history = parseJsonArray<PlmRevisionEntry>(latestPart.history_json);
      history.push({
        rev: String(latestPart.rev ?? 'A.1'),
        date: today,
        summary: `批量导入安全合并采购 AVL 优选清单（共 ${nextAvl.length} 家供应商 · 操作人ID:${verifiedActor.userId} · 角色:${verifiedActor.roles.join(',')}）`,
        actor: verifiedActor.name,
      });

      await partCol.model.update(
        {
          avl_json: nextAvl,
          history_json: history,
        },
        {
          where: { sap_code: sapCode },
          ...txOpt,
        },
      );
      committedPartsCount++;
    }
  });

  return {
    ...baseResponse,
    committedPartsCount,
  };
}
