import type { Database } from '@nocobase/database';
import { z } from 'zod';
import type { PlmAvlSupplier } from '../../shared/plm/parts.js';
import {
  hasFormulaInjectionPrefix,
  PART_AUDIT_SOURCES,
  PART_ENG_CATEGORIES,
  PART_PREFERRED_GRADES,
  PLM_ENGINEERING_WHITELIST_FIELDS,
  RD_PART_MASTER_EDIT_ROLES,
  SAP_LOCKED_FIELD_SET,
  type PartAuditDiffEntry,
  type PartAuditLogEntry,
  type PartAuditSource,
  type PartEngCategory,
  type PartEngineeringPatch,
  type PartMasterEnrichedRecord,
  type PartPreferredGrade,
  type PlmEngineeringFieldKey,
} from '../../shared/part-master/index.js';
import type { WorkbenchActor } from '../auth-helpers.js';
import { scanMeegleSyncPii } from '../pii-guard.js';
import { isPostgresDb, runPgSelect } from '../sap-plm-service.js';

// ==================== Error & Actor Types ====================

export interface PartMasterActor extends WorkbenchActor {
  roles?: readonly string[];
}

export class PartMasterServiceError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(
    code: string,
    status: number,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'PartMasterServiceError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

// ==================== Zod Schemas ====================

export const PlmAvlSupplierSchema = z
  .object({
    vendor: z.string().trim().min(1).max(120),
    role: z.enum(['主', '备', '优选', '内部']),
    mpn: z.string().trim().max(80).optional(),
    status: z.enum(['approved', 'pending_ecn', 'restricted']).default('approved'),
    note: z.string().trim().max(240).optional(),
  })
  .strict();

const NullableShortText = (maxLen: number) =>
  z
    .string()
    .trim()
    .max(maxLen)
    .nullable()
    .optional()
    .transform((val) => {
      if (val === undefined) return undefined;
      if (val === null || val === '') return null;
      return val;
    });

export const PartEngineeringPatchSchema = z
  .object({
    spec: z.string().trim().max(1000).optional(),
    eng_category: z.enum(PART_ENG_CATEGORIES).nullable().optional(),
    mfr_brand: NullableShortText(120),
    mpn: NullableShortText(120),
    package_spec: NullableShortText(160),
    preferred_grade: z.enum(PART_PREFERRED_GRADES).nullable().optional(),
    compliance_tags_json: z.array(z.string().trim().min(1).max(60)).max(24).optional(),
    datasheet_file_id: NullableShortText(120),
    owner_name: NullableShortText(80),
    avl_json: z.array(PlmAvlSupplierSchema).max(30).optional(),
  })
  .strict();

export const UpdatePartEngineeringInputSchema = PartEngineeringPatchSchema.extend({
  expectedLockVersion: z.number().int().min(1).max(1_000_000),
  source: z.enum(PART_AUDIT_SOURCES).default('manual'),
  reason: z.string().trim().max(400).optional(),
}).strict();

export const BulkEnrichEnvelopeSchema = z
  .object({
    rows: z.array(z.record(z.string(), z.unknown())).min(1),
    dryRun: z.boolean().default(false),
    source: z.enum(PART_AUDIT_SOURCES).default('excel_import'),
    reason: z.string().trim().max(400).optional(),
  })
  .strict();

export const WHITELIST_FIELD_SET: ReadonlySet<string> = new Set<string>(
  PLM_ENGINEERING_WHITELIST_FIELDS,
);

export const PII_PHONE_SKIP_KEYS = new Set([
  'sap_code',
  'mpn',
  'datasheet_file_id',
  'package_spec',
]);

// ==================== Auth, PII & Security Guards ====================

const ROLE_DISPLAY_FALLBACKS: ReadonlyArray<readonly [string, string]> = [
  ['root', '研发管理员'],
  ['admin', '研发管理员'],
  ['rd_admin', '研发管理员'],
  ['plm_admin', 'PLM管理员'],
  ['pdt_manager', 'PDT经理'],
  ['rd_pm', '研发项目经理'],
  ['rd_builder', '研发工程师'],
  ['rd_engineer', '研发工程师'],
];

/**
 * Ensures `actor_name` written to `rd_plm_part_audit_logs` NEVER leaks personal PII
 * (emails, mobile numbers, Feishu open_id/union_id, Meegle user_key).
 */
export function sanitizeAuditActorName(
  rawName: string | null | undefined,
  userId: string,
  roles: readonly string[],
): string {
  const trimmed = typeof rawName === 'string' ? rawName.trim() : '';
  if (trimmed && scanMeegleSyncPii(trimmed).length === 0) {
    return trimmed;
  }
  for (const [roleCode, label] of ROLE_DISPLAY_FALLBACKS) {
    if (roles.includes(roleCode)) {
      return `${label}#${userId}`;
    }
  }
  return `用户#${userId}`;
}

export function assertAuthorizedPartMasterEditor(actor: PartMasterActor): {
  userId: string;
  name: string;
  roles: string[];
} {
  const userId = actor?.userId ? String(actor.userId).trim() : '';
  if (!userId) {
    throw new PartMasterServiceError(
      'UNAUTHENTICATED',
      401,
      '请先登录研发工作台后再编辑物料工程属性',
    );
  }
  const roles = Array.isArray(actor.roles)
    ? actor.roles.map((r) => String(r).trim()).filter(Boolean)
    : [];
  const allowed = roles.some((role) =>
    (RD_PART_MASTER_EDIT_ROLES as readonly string[]).includes(role),
  );
  if (!allowed) {
    throw new PartMasterServiceError(
      'FORBIDDEN_ROLE',
      403,
      '当前角色无权修改 PLM 物料工程主数据（需要研发工程师、研发主管或管理员角色）',
      { roles },
    );
  }
  const name = sanitizeAuditActorName(actor.name, userId, roles);
  return { userId, name, roles };
}

export function findSapLockedKeys(
  payload: Record<string, unknown>,
  options: { allowSapCodeIdentifier?: boolean } = {},
): string[] {
  const forbidden: string[] = [];
  for (const key of Object.keys(payload)) {
    if (options.allowSapCodeIdentifier && key === 'sap_code') continue;
    if (SAP_LOCKED_FIELD_SET.has(key)) {
      forbidden.push(key);
    }
  }
  return forbidden;
}

export function findFormulaInjectionField(
  value: unknown,
  path = '',
): { field: string; value: string } | null {
  if (typeof value === 'string') {
    if (hasFormulaInjectionPrefix(value)) {
      return { field: path || 'value', value };
    }
    return null;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const hit = findFormulaInjectionField(value[i], `${path}[${i}]`);
      if (hit) return hit;
    }
    return null;
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const hit = findFormulaInjectionField(v, path ? `${path}.${k}` : k);
      if (hit) return hit;
    }
  }
  return null;
}

const CURRENCY_AMOUNT_RE = /[¥￥]\s*\d+(?:\.\d+)?/;
const PRICE_TERM_AMOUNT_RE =
  /(?:含税单价|未税单价|采购单价|采购价格|采购成本|标准成本|物料单价|物料成本|unit\s*price|standard\s*cost)\s*[:：=]?\s*(?:[¥￥$€]|RMB|CNY|USD|EUR)?\s*\d+(?:\.\d+)?/i;

export function findFinancialPriceViolation(
  value: unknown,
  path = '',
): { field: string; detail: string } | null {
  if (typeof value === 'string') {
    if (CURRENCY_AMOUNT_RE.test(value) || PRICE_TERM_AMOUNT_RE.test(value)) {
      return {
        field: path || 'value',
        detail: '检测到财务单价/成本金额表述（工程主数据禁止写入采购价格或财务成本）',
      };
    }
    return null;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const hit = findFinancialPriceViolation(value[i], `${path}[${i}]`);
      if (hit) return hit;
    }
    return null;
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const hit = findFinancialPriceViolation(v, path ? `${path}.${k}` : k);
      if (hit) return hit;
    }
  }
  return null;
}

// ==================== Row Mapping & DB Helpers ====================

export function toPlain<T = Record<string, any>>(row: any): T {
  if (!row) return row;
  return typeof row.toJSON === 'function' ? row.toJSON() : { ...row };
}

export function toIso(val: unknown, fallbackMs = Date.now()): string {
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'string' && val.trim()) return val;
  return new Date(fallbackMs).toISOString();
}

export function parseJsonArray<T>(val: unknown): T[] {
  if (Array.isArray(val)) return val as T[];
  if (typeof val === 'string' && val.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(val);
      return Array.isArray(parsed) ? (parsed as T[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}

export function parseJsonObject(val: unknown): Record<string, unknown> {
  if (val && typeof val === 'object' && !Array.isArray(val)) {
    return val as Record<string, unknown>;
  }
  if (typeof val === 'string' && val.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(val);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  return {};
}

export function dedupeTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const tag of tags) {
    const clean = tag.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

export function normalizeComplianceTagsInput(
  raw: unknown,
): string[] | undefined | { error: string } {
  if (raw === undefined || raw === null || raw === '') return undefined;
  if (Array.isArray(raw)) {
    const out: string[] = [];
    for (const item of raw) {
      if (typeof item !== 'string') {
        return { error: 'compliance_tags_json 数组元素必须为字符串' };
      }
      const clean = item.trim();
      if (clean) out.push(clean);
    }
    return dedupeTags(out);
  }
  if (typeof raw === 'string') {
    const split = raw
      .split(/[,，;；|]/)
      .map((s) => s.trim())
      .filter(Boolean);
    return dedupeTags(split);
  }
  return { error: 'compliance_tags_json 必须为字符串数组或逗号分隔文本' };
}

function normalizeExistingFieldValue(
  row: Record<string, any>,
  field: PlmEngineeringFieldKey,
): unknown {
  switch (field) {
    case 'spec':
      return String(row.spec ?? '');
    case 'eng_category':
      return row.eng_category ? String(row.eng_category) : null;
    case 'mfr_brand':
      return row.mfr_brand ? String(row.mfr_brand) : null;
    case 'mpn':
      return row.mpn ? String(row.mpn) : null;
    case 'package_spec':
      return row.package_spec ? String(row.package_spec) : null;
    case 'preferred_grade':
      return row.preferred_grade ? String(row.preferred_grade) : null;
    case 'compliance_tags_json':
      return dedupeTags(parseJsonArray<string>(row.compliance_tags_json).map(String));
    case 'datasheet_file_id':
      return row.datasheet_file_id ? String(row.datasheet_file_id) : null;
    case 'owner_name':
      return row.owner_name ? String(row.owner_name) : null;
    case 'avl_json':
      return parseJsonArray<PlmAvlSupplier>(row.avl_json);
  }
}

export function mapRowToPartMasterEnriched(raw: Record<string, any>): PartMasterEnrichedRecord {
  const lockVer = Number(raw.eng_lock_version);
  return {
    sap_code: String(raw.sap_code),
    name: String(raw.name ?? ''),
    product_type: raw.product_type ? String(raw.product_type) : null,
    product_group: raw.product_group ? String(raw.product_group) : null,
    base_unit: raw.base_unit ? String(raw.base_unit) : raw.unit ? String(raw.unit) : null,
    plants_json: parseJsonArray<string>(raw.plants_json).map(String),
    lifecycle: String(raw.lifecycle ?? 'WIP'),
    sap_sync_status: String(raw.sap_sync_status ?? '未同步'),
    sap_changed_at: raw.sap_changed_at ? String(raw.sap_changed_at) : null,
    data_source: String(raw.data_source ?? 'seed'),
    product_old_id: raw.product_old_id ? String(raw.product_old_id) : null,
    material_shelf: raw.material_shelf ? String(raw.material_shelf) : null,
    custom_attr1: raw.custom_attr1 ? String(raw.custom_attr1) : null,
    low_level_code: raw.low_level_code ? String(raw.low_level_code) : null,
    procurement_type: raw.procurement_type ? String(raw.procurement_type) : null,
    sap_deletion_flag: Boolean(raw.sap_deletion_flag),
    serial_profile: raw.serial_profile ? String(raw.serial_profile) : null,
    batch_managed: Boolean(raw.batch_managed),
    purchase_text: raw.purchase_text ? String(raw.purchase_text) : null,
    spec: String(raw.spec ?? ''),
    eng_category: (raw.eng_category ? String(raw.eng_category) : null) as PartEngCategory | null,
    mfr_brand: raw.mfr_brand ? String(raw.mfr_brand) : null,
    mpn: raw.mpn ? String(raw.mpn) : null,
    package_spec: raw.package_spec ? String(raw.package_spec) : null,
    preferred_grade: (
      raw.preferred_grade ? String(raw.preferred_grade) : null
    ) as PartPreferredGrade | null,
    compliance_tags_json: dedupeTags(parseJsonArray<string>(raw.compliance_tags_json).map(String)),
    datasheet_file_id: raw.datasheet_file_id ? String(raw.datasheet_file_id) : null,
    owner_name: raw.owner_name ? String(raw.owner_name) : null,
    avl_json: parseJsonArray<PlmAvlSupplier>(raw.avl_json),
    eng_lock_version: Number.isInteger(lockVer) && lockVer >= 1 ? lockVer : 1,
    updated_at: toIso(raw.updatedAt ?? raw.updated_at),
  };
}

export function mapAuditRow(raw: Record<string, any>): PartAuditLogEntry {
  return {
    id: raw.id !== undefined ? Number(raw.id) : undefined,
    sap_code: String(raw.sap_code),
    source: (raw.source || 'manual') as PartAuditSource,
    actor_user_id: raw.actor_user_id ? String(raw.actor_user_id) : null,
    actor_name: String(raw.actor_name ?? ''),
    before_json: parseJsonObject(raw.before_json),
    after_json: parseJsonObject(raw.after_json),
    diff_json: parseJsonArray<PartAuditDiffEntry>(raw.diff_json),
    changed_fields_json: parseJsonArray<string>(raw.changed_fields_json).map(String),
    lock_version_before: Number(raw.lock_version_before ?? 1),
    lock_version_after: Number(raw.lock_version_after ?? 1),
    batch_id: raw.batch_id ? String(raw.batch_id) : null,
    reason: raw.reason ? String(raw.reason) : null,
    changed_at: toIso(raw.changed_at ?? raw.createdAt),
  };
}

export function computeEngineeringDiff(
  existingRow: Record<string, any>,
  patch: PartEngineeringPatch,
): {
  updateColumns: Record<string, unknown>;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  diff: PartAuditDiffEntry[];
  changedFields: PlmEngineeringFieldKey[];
} {
  const updateColumns: Record<string, unknown> = {};
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};
  const diff: PartAuditDiffEntry[] = [];
  const changedFields: PlmEngineeringFieldKey[] = [];

  for (const field of PLM_ENGINEERING_WHITELIST_FIELDS) {
    if (!(field in patch) || patch[field] === undefined) continue;
    const prevVal = normalizeExistingFieldValue(existingRow, field);
    let nextVal: unknown = patch[field];
    if (field === 'compliance_tags_json' && Array.isArray(nextVal)) {
      nextVal = dedupeTags(nextVal.map(String));
    }
    if (JSON.stringify(prevVal) === JSON.stringify(nextVal)) continue;
    updateColumns[field] = nextVal;
    before[field] = prevVal;
    after[field] = nextVal;
    diff.push({ field, before: prevVal, after: nextVal });
    changedFields.push(field);
  }

  return { updateColumns, before, after, diff, changedFields };
}

export async function pgUpdatePartEngineeringCas(
  db: Database,
  sapCode: string,
  expectedVersion: number,
  nextVersion: number,
  updateColumns: Record<string, unknown>,
  nowDate: Date,
  transaction: unknown,
): Promise<Record<string, any> | null> {
  const setClauses: string[] = [];
  const params: unknown[] = [];

  for (const [col, val] of Object.entries(updateColumns)) {
    if (!WHITELIST_FIELD_SET.has(col)) continue;
    params.push(col === 'compliance_tags_json' || col === 'avl_json' ? JSON.stringify(val) : val);
    const idx = params.length;
    const cast = col === 'compliance_tags_json' || col === 'avl_json' ? '::jsonb' : '';
    setClauses.push(`"${col}" = $${idx}${cast}`);
  }

  params.push(nextVersion);
  const nextVerIdx = params.length;
  setClauses.push(`"eng_lock_version" = $${nextVerIdx}`);

  params.push(nowDate);
  const updatedAtIdx = params.length;
  setClauses.push(`"updatedAt" = $${updatedAtIdx}`);

  params.push(sapCode);
  const sapIdx = params.length;
  params.push(expectedVersion);
  const expVerIdx = params.length;

  const sql = `
    UPDATE rd_plm_parts
    SET ${setClauses.join(', ')}
    WHERE sap_code = $${sapIdx}
      AND COALESCE(eng_lock_version, 1) = $${expVerIdx}
    RETURNING *
  `;
  const rows = await runPgSelect(db, sql, params, transaction);
  return rows[0] ?? null;
}

export async function insertAuditLogRecord(
  db: Database,
  entry: Omit<PartAuditLogEntry, 'id'>,
  nowDate: Date,
  transaction: unknown,
): Promise<PartAuditLogEntry> {
  if (isPostgresDb(db)) {
    const rows = await runPgSelect(
      db,
      `INSERT INTO rd_plm_part_audit_logs (
        sap_code, source, actor_user_id, actor_name,
        before_json, after_json, diff_json, changed_fields_json,
        lock_version_before, lock_version_after, batch_id, reason, changed_at,
        "createdAt", "updatedAt"
      ) VALUES (
        $1, $2, $3, $4,
        $5::jsonb, $6::jsonb, $7::jsonb, $8::jsonb,
        $9, $10, $11, $12, $13,
        $14, $15
      ) RETURNING *`,
      [
        entry.sap_code,
        entry.source,
        entry.actor_user_id,
        entry.actor_name,
        JSON.stringify(entry.before_json),
        JSON.stringify(entry.after_json),
        JSON.stringify(entry.diff_json),
        JSON.stringify(entry.changed_fields_json),
        entry.lock_version_before,
        entry.lock_version_after,
        entry.batch_id,
        entry.reason,
        new Date(entry.changed_at),
        nowDate,
        nowDate,
      ],
      transaction,
    );
    return rows[0] ? mapAuditRow(rows[0]) : entry;
  }

  const auditModel = db.getCollection('rd_plm_part_audit_logs')?.model;
  if (!auditModel) {
    throw new PartMasterServiceError(
      'AUDIT_COLLECTION_MISSING',
      500,
      '审计表 rd_plm_part_audit_logs 未注册，无法落库工程修改记录',
    );
  }
  const created = await auditModel.create(
    {
      ...entry,
      changed_at: new Date(entry.changed_at),
    },
    { transaction },
  );
  return mapAuditRow(toPlain(created));
}
