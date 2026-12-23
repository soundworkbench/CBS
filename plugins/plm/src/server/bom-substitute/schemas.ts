import { z } from 'zod';
import {
  EX_GUARD_STATUSES,
  EX_GUARD_TYPES,
  SUBSTITUTE_AUDIT_ACTIONS,
  SUBSTITUTE_AUDIT_RESULTS,
  SUBSTITUTE_SCOPES,
  SUBSTITUTE_STATUSES,
  type BomSubstituteRecord,
  type ExGuardLockRecord,
  type ExGuardStatus,
  type ExGuardType,
  type SubstituteAuditAction,
  type SubstituteAuditRecord,
  type SubstituteAuditResult,
  type SubstituteScope,
  type SubstituteStatus,
} from '../../shared/bom-substitute/index';

export function toPlain(row: unknown): Record<string, any> {
  if (!row || typeof row !== 'object') return {};
  const maybe = row as { toJSON?: () => Record<string, any> };
  return typeof maybe.toJSON === 'function' ? maybe.toJSON() : (row as Record<string, any>);
}

export function toIso(value: unknown, fallback?: string): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString();
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
    return value.trim();
  }
  return fallback ?? new Date().toISOString();
}

export function toNullableIso(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString();
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = new Date(value.trim());
    return Number.isNaN(parsed.getTime()) ? value.trim() : parsed.toISOString();
  }
  return null;
}

export function normalizeSapCode(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim() : '';
}

export function normalizeOptionalString(raw: unknown, maxLen = 400): string | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

const optionalNullableStr = (maxLen: number) =>
  z
    .union([z.string(), z.null(), z.undefined()])
    .transform((v) => normalizeOptionalString(v, maxLen));

const optionalNullableBigInt = z
  .union([z.number(), z.string(), z.null(), z.undefined()])
  .transform((v) => {
    if (v === null || v === undefined || v === '') return null;
    const n = typeof v === 'number' ? v : Number.parseInt(String(v).trim(), 10);
    return Number.isSafeInteger(n) && n > 0 ? n : Number.NaN;
  })
  .refine((v) => v === null || Number.isSafeInteger(v), {
    message: 'bom_row_id 必须为正整数',
  });

export const AddSubstituteInputSchema = z.object({
  scope: z.enum(SUBSTITUTE_SCOPES).default('local_row'),
  parent_sap_code: optionalNullableStr(80),
  bom_row_id: optionalNullableBigInt,
  primary_sap_code: z.string().trim().min(1, '主料 SAP 料号不能为空').max(80),
  substitute_sap_code: z.string().trim().min(1, '替代料 SAP 料号不能为空').max(80),
  priority: z.coerce.number().int().min(1).max(99).default(10),
  qty_ratio: z.coerce
    .number()
    .finite()
    .refine((v) => v > 0 && v <= 100000, '用量换算比例必须大于 0')
    .default(1.0),
  effective_from: optionalNullableStr(64),
  effective_to: optionalNullableStr(64),
  approval_ecr_no: optionalNullableStr(80),
  reason: optionalNullableStr(1000),
});

export const UpdateSubstituteInputSchema = z.object({
  priority: z.coerce.number().int().min(1).max(99).optional(),
  qty_ratio: z.coerce
    .number()
    .finite()
    .refine((v) => v > 0 && v <= 100000, '用量换算比例必须大于 0')
    .optional(),
  effective_from: optionalNullableStr(64).optional(),
  effective_to: optionalNullableStr(64).optional(),
  status: z.enum(SUBSTITUTE_STATUSES).optional(),
  approval_ecr_no: optionalNullableStr(80).optional(),
  reason: optionalNullableStr(1000).optional(),
  expected_lock_version: z.coerce.number().int().min(1).optional(),
  expectedLockVersion: z.coerce.number().int().min(1).optional(),
});

export const RemoveSubstituteInputSchema = z.object({
  reason: optionalNullableStr(1000),
  expected_lock_version: z.coerce.number().int().min(1).optional(),
  expectedLockVersion: z.coerce.number().int().min(1).optional(),
});

export const UpsertExGuardLockInputSchema = z.object({
  id: z.coerce.number().int().min(1).optional(),
  parent_sap_code: optionalNullableStr(80),
  part_sap_code: z.string().trim().min(1, '受控关键件料号不能为空').max(80),
  guard_type: z.enum(EX_GUARD_TYPES).default('ex_proof_cdf'),
  cert_no: optionalNullableStr(120),
  allow_substitute_with_ecr: z.boolean().default(false),
  reason: optionalNullableStr(1000),
  status: z.enum(EX_GUARD_STATUSES).default('locked'),
  expected_lock_version: z.coerce.number().int().min(1).optional(),
  expectedLockVersion: z.coerce.number().int().min(1).optional(),
});

export function mapSubstituteRecord(raw: unknown): BomSubstituteRecord {
  const row = toPlain(raw);
  const scope = (SUBSTITUTE_SCOPES as readonly string[]).includes(row.scope)
    ? (row.scope as SubstituteScope)
    : 'local_row';
  const status = (SUBSTITUTE_STATUSES as readonly string[]).includes(row.status)
    ? (row.status as SubstituteStatus)
    : 'active';
  const bomRowId =
    row.bom_row_id !== null && row.bom_row_id !== undefined && row.bom_row_id !== ''
      ? Number(row.bom_row_id)
      : null;

  return {
    id: Number(row.id),
    scope,
    parent_sap_code: normalizeOptionalString(row.parent_sap_code, 80),
    bom_row_id: bomRowId !== null && Number.isFinite(bomRowId) ? bomRowId : null,
    primary_sap_code: String(row.primary_sap_code ?? ''),
    substitute_sap_code: String(row.substitute_sap_code ?? ''),
    priority: Number.isFinite(Number(row.priority)) ? Number(row.priority) : 10,
    qty_ratio: Number.isFinite(Number(row.qty_ratio)) ? Number(row.qty_ratio) : 1.0,
    effective_from: toNullableIso(row.effective_from),
    effective_to: toNullableIso(row.effective_to),
    status,
    approval_ecr_no: normalizeOptionalString(row.approval_ecr_no, 80),
    reason: normalizeOptionalString(row.reason, 1000),
    lock_version: Number.isFinite(Number(row.lock_version)) ? Number(row.lock_version) : 1,
    created_by_name: String(row.created_by_name ?? '研发工程师'),
    created_at: toIso(row.created_at ?? row.createdAt),
    updated_at: toIso(row.updated_at ?? row.updatedAt),
  };
}

export function mapExGuardLockRecord(raw: unknown): ExGuardLockRecord {
  const row = toPlain(raw);
  const guardType = (EX_GUARD_TYPES as readonly string[]).includes(row.guard_type)
    ? (row.guard_type as ExGuardType)
    : 'ex_proof_cdf';
  const status = (EX_GUARD_STATUSES as readonly string[]).includes(row.status)
    ? (row.status as ExGuardStatus)
    : 'locked';

  return {
    id: Number(row.id),
    parent_sap_code: normalizeOptionalString(row.parent_sap_code, 80),
    part_sap_code: String(row.part_sap_code ?? ''),
    guard_type: guardType,
    cert_no: normalizeOptionalString(row.cert_no, 120),
    allow_substitute_with_ecr: Boolean(row.allow_substitute_with_ecr),
    reason: normalizeOptionalString(row.reason, 1000),
    status,
    lock_version: Number.isFinite(Number(row.lock_version)) ? Number(row.lock_version) : 1,
    created_by_name: String(row.created_by_name ?? '安规工程师'),
    created_at: toIso(row.created_at ?? row.createdAt),
    updated_at: toIso(row.updated_at ?? row.updatedAt),
  };
}

export function mapSubstituteAuditRecord(raw: unknown): SubstituteAuditRecord {
  const row = toPlain(raw);
  const action = (SUBSTITUTE_AUDIT_ACTIONS as readonly string[]).includes(row.action)
    ? (row.action as SubstituteAuditAction)
    : 'add_substitute';
  const result = (SUBSTITUTE_AUDIT_RESULTS as readonly string[]).includes(row.result)
    ? (row.result as SubstituteAuditResult)
    : 'allowed';
  const actorUserId =
    row.actor_user_id !== null && row.actor_user_id !== undefined && row.actor_user_id !== ''
      ? Number(row.actor_user_id)
      : null;

  return {
    id: Number(row.id),
    action,
    parent_sap_code: normalizeOptionalString(row.parent_sap_code, 80),
    primary_sap_code: String(row.primary_sap_code ?? ''),
    substitute_sap_code: normalizeOptionalString(row.substitute_sap_code, 80),
    result,
    block_reason: normalizeOptionalString(row.block_reason, 1000),
    actor_user_id: actorUserId !== null && Number.isFinite(actorUserId) ? actorUserId : null,
    actor_name: String(row.actor_name ?? '研发工程师'),
    created_at: toIso(row.created_at ?? row.createdAt),
  };
}
