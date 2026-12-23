import { z } from 'zod';
import {
  COST_SOURCE_BASES,
  COST_TIERS,
  MAX_BOM_ROLLUP_DEPTH,
  type BomCostTargetRecord,
  type CostSourceBasis,
  type CostTier,
  type PartTargetCostRecord,
} from '../../shared/bom-rollup/index';
import { BomRollupServiceError, sanitizeBomRollupActorName } from './errors';

/**
 * Approved traceable non-procurement reference ID pattern:
 * Must start with a sanctioned engineering/review/budget/public-catalog prefix
 * (e.g. `EST-2026-001`, `BUDGET-2026-Q4`, `PUB-CATALOG-2026`, `TR2-2026-01`, `DCP-2026-01`).
 * Procurement/PO/Contract/Invoice/SAP/ERP references are strictly rejected.
 */
export const APPROVED_BASIS_REF_PATTERN =
  /^(?:EST|BUDGET|PUB|TR[1-6]|DCP|PRJ|RD|ENG|CAT|CBB)-[A-Z0-9][A-Z0-9._-]{2,48}$/i;

const BasisRefSchema = z
  .string({
    required_error: '必须提供可追溯的工程估算/立项预算/公开目录依据编号（如 EST-2026-001）',
  })
  .trim()
  .min(6, '依据编号长度不得少于 6 个字符')
  .max(60, '依据编号长度不得超过 60 个字符')
  .regex(
    APPROVED_BASIS_REF_PATTERN,
    '依据编号必须以合规工程/立项/公开目录前缀开头（EST-/BUDGET-/PUB-/TR1~6-/DCP-/PRJ-/RD-/ENG-/CAT-/CBB-），禁止填写采购订单或合同编号',
  );

const NonProcurementAttestationSchema = z.literal(true, {
  errorMap: () => ({
    message: '必须明确确认该数值为脱敏工程目标参考成本而非真实采购合同底价/财务结算价（confirm_non_procurement: true）',
  }),
});

export function toPlain(row: unknown): Record<string, any> {
  if (!row || typeof row !== 'object') return {};
  const maybe = row as { toJSON?: () => Record<string, any> };
  if (typeof maybe.toJSON === 'function') return maybe.toJSON();
  return row as Record<string, any>;
}

export function normalizeSapCode(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().slice(0, 80);
}

export function normalizeOptionalString(raw: unknown, maxLen = 500): string | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = String(raw).trim();
  return trimmed ? trimmed.slice(0, maxLen) : null;
}

/**
 * Strictly validates persisted numeric cost values: rejects null, undefined, NaN, ±Infinity, and negatives.
 * Legitimate `0` is preserved as `0`.
 */
export function parseValidNonNegativeNumber(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'boolean') return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return null;
  return n;
}

/**
 * Output-boundary cleanup for accumulated quantities: preserves extreme precision (e.g. 1e-9)
 * without premature mid-tree truncation, while stripping IEEE-754 binary noise.
 */
export function cleanQtyOutput(val: number): number {
  if (!Number.isFinite(val)) return 0;
  if (val === 0) return 0;
  return Number(val.toPrecision(12));
}

export function roundUnitCost(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.round((val + Number.EPSILON) * 10_000) / 10_000;
}

export function roundMoney(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

export function roundPct(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

function toIsoOrNull(raw: unknown): string | null {
  if (raw === null || raw === undefined || raw === '') return null;
  if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : raw.toISOString();
  const parsed = Date.parse(String(raw));
  return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
}

function toIsoRequired(raw: unknown): string {
  return toIsoOrNull(raw) ?? new Date(0).toISOString();
}

function parseFiniteNonNegativeNumber(val: unknown): unknown {
  if (typeof val === 'string' && val.trim() !== '') {
    const n = Number(val.trim());
    return Number.isFinite(n) ? n : val;
  }
  return val;
}

export const PartTargetCostUpsertSchema = z.object({
  sap_code: z
    .string()
    .trim()
    .min(1, 'SAP 料号不能为空')
    .max(80, 'SAP 料号长度不得超过 80 个字符'),
  target_unit_cost_cny: z.preprocess(
    parseFiniteNonNegativeNumber,
    z
      .number({ invalid_type_error: '工程目标参考单价必须为有效数字' })
      .finite('工程目标参考单价必须为有限数值')
      .min(0, '工程目标参考单价不得为负数')
      .max(10_000_000, '工程目标参考单价超出合理上限'),
  ),
  cost_tier: z.enum(COST_TIERS, {
    required_error: '必须明确指定成本区间档位',
    invalid_type_error: '成本区间档位无效',
  }),
  source_basis: z.enum(COST_SOURCE_BASES, {
    required_error: '必须明确声明工程参考来源依据（engineering_estimate / market_public / target_budget）',
    invalid_type_error: '工程参考来源依据无效',
  }),
  basis_ref: BasisRefSchema,
  confirm_non_procurement: NonProcurementAttestationSchema,
  effective_year: z
    .preprocess(
      (v) => (v === undefined || v === null || v === '' ? new Date().getUTCFullYear() : Number(v)),
      z
        .number()
        .int('适用年度必须为整数')
        .min(2020, '适用年度不得早于 2020')
        .max(2099, '适用年度不得晚于 2099'),
    )
    .default(2026),
  notes: z
    .string()
    .trim()
    .max(500, '工程估算说明长度不得超过 500 个字符')
    .nullable()
    .optional(),
  expected_lock_version: z.number().int().positive().optional(),
});

export const BomCostTargetUpsertSchema = z.object({
  product_sap_code: z
    .string()
    .trim()
    .min(1, '整机 SAP 料号不能为空')
    .max(80, '整机 SAP 料号长度不得超过 80 个字符'),
  target_bom_cost_cny: z.preprocess(
    parseFiniteNonNegativeNumber,
    z
      .number({ invalid_type_error: '整机目标成本基线必须为有效数字' })
      .finite('整机目标成本基线必须为有限数值')
      .min(0, '整机目标成本基线不得为负数')
      .max(100_000_000, '整机目标成本基线超出合理上限'),
  ),
  source_basis: z.enum(COST_SOURCE_BASES, {
    required_error: '必须明确声明整机目标成本基线来源依据（engineering_estimate / market_public / target_budget）',
    invalid_type_error: '整机基线来源依据无效',
  }),
  basis_ref: BasisRefSchema,
  confirm_non_procurement: NonProcurementAttestationSchema,
  expected_lock_version: z.number().int().positive().optional(),
});

export const BomRollupCalculateSchema = z.object({
  product_sap_code: z
    .string()
    .trim()
    .min(1, '请提供整机 SAP 料号')
    .max(80, '整机 SAP 料号长度不得超过 80 个字符'),
  bom_key: z.string().trim().max(120).optional(),
  plant: z.string().trim().max(40).optional(),
  max_depth: z
    .preprocess(
      (v) => (v === undefined || v === null || v === '' ? MAX_BOM_ROLLUP_DEPTH : Number(v)),
      z.number().int().min(1).max(MAX_BOM_ROLLUP_DEPTH),
    )
    .default(MAX_BOM_ROLLUP_DEPTH),
  save_snapshot: z.boolean().optional().default(false),
  expected_lock_version: z.number().int().positive().optional(),
});

export function parseOrThrow<S extends z.ZodTypeAny>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (!result.success) {
    const first = result.error.issues[0];
    const msg = first?.message || '请求参数校验失败';
    throw new BomRollupServiceError('INVALID_INPUT', 400, msg, {
      issues: result.error.issues.map((i) => ({
        path: i.path.join('.'),
        message: i.message,
      })),
    });
  }
  return result.data;
}

export function mapPartTargetCostRecordStrict(raw: unknown): PartTargetCostRecord | null {
  const p = toPlain(raw);
  const validCost = parseValidNonNegativeNumber(p.target_unit_cost_cny);
  if (validCost === null) return null;
  const tier = COST_TIERS.includes(p.cost_tier) ? (p.cost_tier as CostTier) : 'medium';
  const basis = COST_SOURCE_BASES.includes(p.source_basis)
    ? (p.source_basis as CostSourceBasis)
    : 'engineering_estimate';
  return {
    id: Number(p.id ?? 0),
    sap_code: String(p.sap_code ?? ''),
    target_unit_cost_cny: roundUnitCost(validCost),
    cost_tier: tier,
    source_basis: basis,
    basis_ref: normalizeOptionalString(p.basis_ref, 120),
    effective_year: Number(p.effective_year ?? 2026),
    notes: normalizeOptionalString(p.notes, 500),
    lock_version: Number(p.lock_version ?? 1),
    updated_by_name: sanitizeBomRollupActorName(p.updated_by_name, [], 'PLM管理员'),
    created_at: toIsoRequired(p.created_at ?? p.createdAt),
    updated_at: toIsoRequired(p.updated_at ?? p.updatedAt),
  };
}

export function mapPartTargetCostRecord(raw: unknown): PartTargetCostRecord {
  const mapped = mapPartTargetCostRecordStrict(raw);
  if (!mapped) {
    const p = toPlain(raw);
    throw new BomRollupServiceError(
      'CORRUPT_COST_RECORD',
      500,
      `物料 ${String(p.sap_code ?? '')} 存在异常非有限工程参考价数据`,
    );
  }
  return mapped;
}

export function mapBomCostTargetRecord(raw: unknown): BomCostTargetRecord {
  const p = toPlain(raw);
  const targetVal = parseValidNonNegativeNumber(p.target_bom_cost_cny);
  const rollupVal = parseValidNonNegativeNumber(p.last_rollup_cost_cny);
  const coverageVal = parseValidNonNegativeNumber(p.cost_coverage_pct);
  const cbbVal = parseValidNonNegativeNumber(p.cbb_reuse_pct);
  const riskRaw = p.risk_score === null || p.risk_score === undefined ? null : Number(p.risk_score);
  const riskScore =
    riskRaw !== null && Number.isFinite(riskRaw)
      ? Math.max(0, Math.min(100, Math.round(riskRaw)))
      : null;
  const basis = COST_SOURCE_BASES.includes(p.source_basis)
    ? (p.source_basis as CostSourceBasis)
    : null;

  return {
    id: Number(p.id ?? 0),
    product_sap_code: String(p.product_sap_code ?? ''),
    target_bom_cost_cny: targetVal === null ? null : roundMoney(targetVal),
    source_basis: basis,
    basis_ref: normalizeOptionalString(p.basis_ref, 120),
    last_rollup_cost_cny: rollupVal === null ? null : roundMoney(rollupVal),
    cost_coverage_pct: coverageVal === null ? null : roundPct(coverageVal),
    risk_score: riskScore,
    single_source_count: Math.max(0, Math.round(Number(p.single_source_count ?? 0))),
    eol_part_count: Math.max(0, Math.round(Number(p.eol_part_count ?? 0))),
    ex_critical_count: Math.max(0, Math.round(Number(p.ex_critical_count ?? 0))),
    cbb_reuse_pct: cbbVal === null ? null : roundPct(cbbVal),
    snapshot_at: toIsoOrNull(p.snapshot_at),
    lock_version: Number(p.lock_version ?? 1),
    updated_by_name: sanitizeBomRollupActorName(p.updated_by_name, [], 'PLM管理员'),
    created_at: toIsoRequired(p.created_at ?? p.createdAt),
    updated_at: toIsoRequired(p.updated_at ?? p.updatedAt),
  };
}
