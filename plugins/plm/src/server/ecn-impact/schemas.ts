import { z } from 'zod';
import {
  DISPOSITION_STATUSES,
  FIELD_ACTIONS,
  MASS_REPLACE_STATUSES,
  MAX_IMPACT_TRAVERSAL_DEPTH,
  ON_ORDER_ACTIONS,
  STOCK_ACTIONS,
  WIP_ACTIONS,
  type DispositionStatus,
  type EcnDispositionRecord,
  type FieldAction,
  type MassReplaceAppliedParent,
  type MassReplaceExBlockedParent,
  type MassReplaceJobRecord,
  type MassReplaceStatus,
  type OnOrderAction,
  type StockAction,
  type WipAction,
} from '../../shared/ecn-impact/index';
import { normalizeOptionalString, parseJsonArray, toIsoString, toPlain } from './errors';

const trimmedNonEmpty = (maxLen: number, label: string) =>
  z
    .string({ required_error: `${label} 不能为空` })
    .trim()
    .min(1, `${label} 不能为空`)
    .max(maxLen, `${label} 长度不得超过 ${maxLen}`);

const optionalTrimmed = (maxLen: number) =>
  z
    .union([z.string(), z.null(), z.undefined()])
    .transform((v) => normalizeOptionalString(v, maxLen));

const optionalPositiveInt = z
  .union([z.number(), z.string(), z.null(), z.undefined()])
  .transform((v) => {
    if (v === null || v === undefined || v === '') return null;
    const n = typeof v === 'number' ? v : Number.parseInt(String(v).trim(), 10);
    return Number.isInteger(n) && n > 0 ? n : Number.NaN;
  })
  .refine((v) => v === null || (Number.isInteger(v) && v > 0), {
    message: '整数 ID 参数无效',
  });

export const AnalyzeImpactInputSchema = z
  .object({
    part_sap_code: z.string().optional(),
    partSapCode: z.string().optional(),
    max_depth: z.coerce.number().int().min(1).max(MAX_IMPACT_TRAVERSAL_DEPTH).optional(),
    maxDepth: z.coerce.number().int().min(1).max(MAX_IMPACT_TRAVERSAL_DEPTH).optional(),
  })
  .transform((raw) => ({
    part_sap_code: normalizeOptionalString(raw.part_sap_code ?? raw.partSapCode, 80) ?? '',
    max_depth: raw.max_depth ?? raw.maxDepth ?? MAX_IMPACT_TRAVERSAL_DEPTH,
  }))
  .refine((v) => v.part_sap_code.length > 0, {
    message: '请提供需要分析变更影响的 SAP 料号 (part_sap_code)',
  });

export const UpsertDispositionInputSchema = z.object({
  id: optionalPositiveInt.optional(),
  ecn_id: optionalPositiveInt.optional(),
  ecn_no: trimmedNonEmpty(80, 'ECN 变更单号'),
  affected_part_sap_code: trimmedNonEmpty(80, '受影响旧料号'),
  affected_parent_sap_code: trimmedNonEmpty(80, '受影响整机/上级料号'),
  wip_action: z.enum(WIP_ACTIONS).optional().default('use_as_is'),
  stock_action: z.enum(STOCK_ACTIONS).optional().default('use_as_is'),
  on_order_action: z.enum(ON_ORDER_ACTIONS).optional().default('use_as_is'),
  field_action: z.enum(FIELD_ACTIONS).optional().default('none'),
  resulting_part_sap_code: optionalTrimmed(80).optional(),
  notes: optionalTrimmed(2000).optional(),
  status: z.enum(DISPOSITION_STATUSES).optional(),
  expected_lock_version: z.coerce.number().int().min(1).optional(),
});

export const DeleteDispositionInputSchema = z.object({
  id: z.coerce.number().int().positive('无效的库存处置记录 ID'),
  expected_lock_version: z.coerce.number().int().min(1).optional(),
});

export const MassReplaceInputSchema = z.object({
  old_sap_code: trimmedNonEmpty(80, '被替换旧料号'),
  new_sap_code: trimmedNonEmpty(80, '替换新料号'),
  ecn_no: optionalTrimmed(80).optional(),
  target_parents: z
    .array(z.string().trim().min(1).max(80))
    .max(200, '单次批量替料目标整机不得超过 200 个')
    .optional(),
  apply_to_draft_eboms: z.boolean().optional().default(true),
  apply_to_local_substitutes: z.boolean().optional().default(true),
  job_code: optionalTrimmed(80).optional(),
});

export function mapDispositionRecord(raw: unknown): EcnDispositionRecord {
  const row = toPlain(raw);
  const id = Number(row.id ?? 0);
  const ecnIdRaw = row.ecn_id;
  const ecnId =
    ecnIdRaw !== null && ecnIdRaw !== undefined && Number.isFinite(Number(ecnIdRaw))
      ? Number(ecnIdRaw)
      : null;

  const wipAction = WIP_ACTIONS.includes(row.wip_action as WipAction)
    ? (row.wip_action as WipAction)
    : 'use_as_is';
  const stockAction = STOCK_ACTIONS.includes(row.stock_action as StockAction)
    ? (row.stock_action as StockAction)
    : 'use_as_is';
  const onOrderAction = ON_ORDER_ACTIONS.includes(row.on_order_action as OnOrderAction)
    ? (row.on_order_action as OnOrderAction)
    : 'use_as_is';
  const fieldAction = FIELD_ACTIONS.includes(row.field_action as FieldAction)
    ? (row.field_action as FieldAction)
    : 'none';
  const status = DISPOSITION_STATUSES.includes(row.status as DispositionStatus)
    ? (row.status as DispositionStatus)
    : 'draft';

  return {
    id,
    ecn_id: ecnId,
    ecn_no: String(row.ecn_no ?? '').trim(),
    affected_part_sap_code: String(row.affected_part_sap_code ?? '').trim(),
    affected_parent_sap_code: String(row.affected_parent_sap_code ?? '').trim(),
    wip_action: wipAction,
    stock_action: stockAction,
    on_order_action: onOrderAction,
    field_action: fieldAction,
    resulting_part_sap_code: normalizeOptionalString(row.resulting_part_sap_code, 80),
    notes: normalizeOptionalString(row.notes, 2000),
    status,
    lock_version: Math.max(1, Number(row.lock_version ?? 1)),
    updated_by_name: String(row.updated_by_name ?? '研发工程师').trim() || '研发工程师',
    created_at: toIsoString(row.created_at ?? row.createdAt),
    updated_at: toIsoString(row.updated_at ?? row.updatedAt),
  };
}

export function mapMassReplaceJobRecord(raw: unknown): MassReplaceJobRecord {
  const row = toPlain(raw);
  const actorUserIdRaw = row.actor_user_id;
  const actorUserId =
    actorUserIdRaw !== null &&
    actorUserIdRaw !== undefined &&
    Number.isFinite(Number(actorUserIdRaw))
      ? Number(actorUserIdRaw)
      : null;

  const status = MASS_REPLACE_STATUSES.includes(row.status as MassReplaceStatus)
    ? (row.status as MassReplaceStatus)
    : 'previewed';

  return {
    id: Number(row.id ?? 0),
    job_code: String(row.job_code ?? '').trim(),
    ecn_no: normalizeOptionalString(row.ecn_no, 80),
    old_sap_code: String(row.old_sap_code ?? '').trim(),
    new_sap_code: String(row.new_sap_code ?? '').trim(),
    target_parents_json: parseJsonArray<string>(row.target_parents_json)
      .map((s) => String(s ?? '').trim())
      .filter(Boolean),
    ex_blocked_parents_json: parseJsonArray<MassReplaceExBlockedParent>(
      row.ex_blocked_parents_json,
    ),
    applied_parents_json: parseJsonArray<MassReplaceAppliedParent>(row.applied_parents_json),
    status,
    actor_user_id: actorUserId,
    actor_name: String(row.actor_name ?? '研发工程师').trim() || '研发工程师',
    created_at: toIsoString(row.created_at ?? row.createdAt),
  };
}
