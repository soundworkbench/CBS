// ==================== PLM BOM Cost Rollup & Risk Heatmap Domain Constants ====================

export const COST_TIERS = ['low', 'medium', 'high', 'key_component'] as const;
export type CostTier = (typeof COST_TIERS)[number];

export const COST_TIER_LABELS: Record<CostTier, string> = {
  low: '低价通用件',
  medium: '常规组件',
  high: '高值器件',
  key_component: '核心关键件',
};

export const COST_SOURCE_BASES = [
  'engineering_estimate',
  'market_public',
  'target_budget',
] as const;
export type CostSourceBasis = (typeof COST_SOURCE_BASES)[number];

export const COST_SOURCE_BASIS_LABELS: Record<CostSourceBasis, string> = {
  engineering_estimate: '工程估算',
  market_public: '公开行情参考',
  target_budget: '立项目标预算',
};

export const BOM_RISK_FLAGS = [
  'eol_frozen',
  'single_source',
  'ex_critical',
  'missing_cost',
] as const;
export type BomRiskFlag = (typeof BOM_RISK_FLAGS)[number];

export const BOM_RISK_FLAG_LABELS: Record<BomRiskFlag, string> = {
  eol_frozen: '停产/冻结件',
  single_source: '单供无替代',
  ex_critical: '防爆/安规锁件',
  missing_cost: '缺参考价',
};

export type BomRiskSeverity = 'critical' | 'high' | 'medium' | 'low' | 'healthy';

export type BomHealthGrade = 'A' | 'B' | 'C' | 'D';

export type BomRollupStatus =
  | 'complete'
  | 'cycle_detected'
  | 'depth_truncated'
  | 'empty_bom'
  | 'product_not_found';

export type CostShareBand = 'high' | 'medium' | 'low';

export type CostVarianceBand =
  | 'under_target'
  | 'on_target'
  | 'over_minor'
  | 'over_major'
  | 'unbaselined';

export const COST_SOURCE_APPROVAL_STATUSES = [
  'pending',
  'approved',
  'rejected',
  'revoked',
] as const;
export type CostSourceApprovalStatus = (typeof COST_SOURCE_APPROVAL_STATUSES)[number];

export const MAX_BOM_ROLLUP_DEPTH = 8;

const bomRollupPolicy = {
  costAdmin: ['rd_builder', 'admin', 'plm_admin', 'root'] as const,
};

/**
 * Only `rd_builder`, `admin`, `plm_admin` (and NocoBase superuser `root`) may maintain
 * engineering target reference costs, product BOM cost baselines, or save rollup snapshots.
 * Ordinary R&D members have strictly read-only access to redacted rollup summaries & risk heatmaps.
 */
export const BOM_ROLLUP_COST_ADMIN_ROLES = bomRollupPolicy.costAdmin;

// ==================== Persistent Table Record Interfaces ====================

export interface CostSourceApprovalRecord {
  id: number;
  basis_ref: string;
  target_type: 'part' | 'bom';
  sap_code: string;
  source_basis: CostSourceBasis;
  approved_cost_cny: number;
  status: CostSourceApprovalStatus;
  approved_by_name: string;
  approved_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface PartTargetCostRecord {
  id: number;
  sap_code: string;
  target_unit_cost_cny: number;
  cost_tier: CostTier;
  source_basis: CostSourceBasis;
  basis_ref: string | null;
  effective_year: number;
  notes: string | null;
  lock_version: number;
  updated_by_name: string;
  created_at: string;
  updated_at: string;
}

export interface BomCostTargetRecord {
  id: number;
  product_sap_code: string;
  target_bom_cost_cny: number | null;
  source_basis: CostSourceBasis | null;
  basis_ref: string | null;
  last_rollup_cost_cny: number | null;
  cost_coverage_pct: number | null;
  risk_score: number | null;
  single_source_count: number;
  eol_part_count: number;
  ex_critical_count: number;
  cbb_reuse_pct: number | null;
  snapshot_at: string | null;
  lock_version: number;
  updated_by_name: string;
  created_at: string;
  updated_at: string;
}

// ==================== Rollup Computation Output Interfaces ====================

export interface BomRollupSubAssemblySummary {
  sap_code: string;
  name: string;
  level: number;
  qty_per_unit: number;
  /** Redacted to null for ordinary R&D when k-anonymity or complement-protection would be breached. */
  rolled_up_cost_cny: number | null;
  /** Visible only to cost admins (`can_manage_costs === true`); null for ordinary R&D. */
  cost_share_pct: number | null;
  leaf_part_count: number;
  costed_leaf_count: number;
  risk_count: number;
}

export interface BomRollupTopContributor {
  sap_code: string;
  name: string;
  category: string | null;
  cost_tier: CostTier | null;
  source_basis: CostSourceBasis | null;
  total_qty_per_unit: number;
  unit: string;
  /** Visible only to cost admins (`can_manage_costs === true`); null for ordinary R&D. */
  target_unit_cost_cny: number | null;
  /** Visible only to cost admins (`can_manage_costs === true`); null for ordinary R&D. */
  extended_cost_cny: number | null;
  /** Visible only to cost admins (`can_manage_costs === true`); null for ordinary R&D to block algebraic inversion. */
  cost_share_pct: number | null;
  /** Coarse relative band safe for ordinary R&D ranking display without exact unit-cost leakage. */
  share_band: CostShareBand;
  risk_flags: BomRiskFlag[];
}

export interface BomRollupPartItem {
  sap_code: string;
  name: string;
  unit: string;
  category: string | null;
  reuse_grade: string | null;
  preferred_grade: string | null;
  lifecycle: string | null;
  min_level: number;
  max_level: number;
  occurrences: number;
  total_qty_per_unit: number;
  /** Visible only to cost admins; null for ordinary R&D or missing/invalid cost records. */
  target_unit_cost_cny: number | null;
  /** Visible only to cost admins; null for ordinary R&D or missing/invalid cost records. */
  extended_cost_cny: number | null;
  /** Visible only to cost admins; null for ordinary R&D to block `total * share / qty` inversion. */
  cost_share_pct: number | null;
  cost_tier: CostTier | null;
  source_basis: CostSourceBasis | null;
  effective_year: number | null;
  /** Visible only to cost admins; strictly stripped (null) for ordinary R&D. */
  notes: string | null;
  cost_lock_version: number | null;
  valid_avl_count: number;
  active_substitute_count: number;
  is_eol_frozen: boolean;
  is_single_source: boolean;
  is_ex_critical: boolean;
  is_missing_cost: boolean;
  is_cbb_reuse: boolean;
  ex_signals: string[];
  risk_flags: BomRiskFlag[];
  risk_severity: BomRiskSeverity;
}

export interface BomRollupSummary {
  product_sap_code: string;
  product_name: string;
  bom_status: BomRollupStatus;
  selected_bom_key: string | null;
  selected_plant: string | null;
  depth_truncated: boolean;
  max_depth_reached: number;
  cycle_detected: boolean;
  cycle_paths: string[];
  invalid_cost_codes: string[];
  total_bom_lines: number;
  unique_leaf_parts: number;
  costed_leaf_parts: number;
  missing_cost_count: number;
  /** Null for ordinary R&D members (exact CNY restricted to rd_builder/admin/plm_admin). */
  rolled_up_target_cost_cny: number | null;
  cost_redacted_reason: 'role_restricted_exact_cost' | null;
  target_bom_cost_cny: number | null;
  cost_variance_cny: number | null;
  cost_variance_pct: number | null;
  cost_variance_band: CostVarianceBand;
  cost_coverage_pct: number;
  risk_score: number;
  health_grade: BomHealthGrade;
  eol_part_count: number;
  single_source_count: number;
  ex_critical_count: number;
  cbb_reuse_pct: number;
  computed_at: string;
}

export interface BomRollupResult {
  summary: BomRollupSummary;
  target_record: BomCostTargetRecord | null;
  sub_assemblies: BomRollupSubAssemblySummary[];
  top_cost_contributors: BomRollupTopContributor[];
  heatmap_items: BomRollupPartItem[];
  can_manage_costs: boolean;
  snapshot_saved: boolean;
}

// ==================== API Request & Response Contracts ====================

export interface BomRollupCalculateInput {
  product_sap_code: string;
  bom_key?: string;
  plant?: string;
  max_depth?: number;
  save_snapshot?: boolean;
  expected_lock_version?: number;
}

export interface PartTargetCostUpsertInput {
  sap_code: string;
  target_unit_cost_cny: number;
  cost_tier: CostTier;
  source_basis: CostSourceBasis;
  /** Traceable non-procurement engineering/budget/public reference ID (e.g. EST-2026-001). */
  basis_ref: string;
  /** Explicit attestation that this value is NOT a real procurement/contract/settlement price. */
  confirm_non_procurement: true;
  effective_year?: number;
  notes?: string | null;
  expected_lock_version?: number;
}

export interface BomCostTargetUpsertInput {
  product_sap_code: string;
  target_bom_cost_cny: number;
  source_basis: CostSourceBasis;
  /** Traceable non-procurement project budget / engineering review reference ID (e.g. BUDGET-2026-001). */
  basis_ref: string;
  /** Explicit attestation that this baseline is NOT derived from real procurement contract prices. */
  confirm_non_procurement: true;
  expected_lock_version?: number;
}

export interface PartTargetCostsListFilter {
  sap_code?: string;
  cost_tier?: CostTier;
  effective_year?: number;
  q?: string;
  limit?: number;
  offset?: number;
}

export interface PartTargetCostsListResponse {
  total: number;
  items: PartTargetCostRecord[];
}

export interface BomCostTargetsListFilter {
  product_sap_code?: string;
  q?: string;
  limit?: number;
  offset?: number;
}

export interface BomCostTargetsListResponse {
  total: number;
  items: BomCostTargetRecord[];
}
