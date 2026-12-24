// ==================== ECN Impact, 4-Quadrant Disposition & Mass Replace Constants ====================

export const WIP_ACTIONS = ['use_as_is', 'rework', 'scrap', 'freeze'] as const;
export type WipAction = (typeof WIP_ACTIONS)[number];

export const WIP_ACTION_LABELS: Record<WipAction, string> = {
  use_as_is: '按原样用完',
  rework: '产线返工',
  scrap: '报废隔离',
  freeze: '立即冻结',
};

export const STOCK_ACTIONS = ['use_as_is', 'rework', 'scrap', 'freeze'] as const;
export type StockAction = (typeof STOCK_ACTIONS)[number];

export const STOCK_ACTION_LABELS: Record<StockAction, string> = {
  use_as_is: '自然消耗',
  rework: '返工筛选',
  scrap: '报废处置',
  freeze: '锁库冻结',
};

export const ON_ORDER_ACTIONS = ['use_as_is', 'cancel', 'revise_po', 'freeze'] as const;
export type OnOrderAction = (typeof ON_ORDER_ACTIONS)[number];

export const ON_ORDER_ACTION_LABELS: Record<OnOrderAction, string> = {
  use_as_is: '照常收货',
  cancel: '取消订单',
  revise_po: '改单切料',
  freeze: '暂停拉货',
};

export const FIELD_ACTIONS = ['none', 'firmware_ota', 'recall_rework', 'replace_on_rma'] as const;
export type FieldAction = (typeof FIELD_ACTIONS)[number];

export const FIELD_ACTION_LABELS: Record<FieldAction, string> = {
  none: '无需追溯',
  firmware_ota: '固件 OTA 兼容',
  recall_rework: '召回返修',
  replace_on_rma: 'RMA 售后替换',
};

export const DISPOSITION_STATUSES = ['draft', 'confirmed', 'executed'] as const;
export type DispositionStatus = (typeof DISPOSITION_STATUSES)[number];

export const DISPOSITION_STATUS_LABELS: Record<DispositionStatus, string> = {
  draft: '草稿',
  confirmed: '已确认',
  executed: '已执行',
};

export const MASS_REPLACE_STATUSES = ['previewed', 'executed', 'partial_blocked'] as const;
export type MassReplaceStatus = (typeof MASS_REPLACE_STATUSES)[number];

export const MASS_REPLACE_STATUS_LABELS: Record<MassReplaceStatus, string> = {
  previewed: '已预演',
  executed: '已全部执行',
  partial_blocked: '部分防爆拦截',
};

export const ECN_IMPACT_RISK_LEVELS = ['low', 'medium', 'high', 'critical'] as const;
export type EcnImpactRiskLevel = (typeof ECN_IMPACT_RISK_LEVELS)[number];

export const ECN_IMPACT_RISK_LABELS: Record<EcnImpactRiskLevel, string> = {
  low: '低风险',
  medium: '中风险',
  high: '高风险',
  critical: '极高风险（含防爆/关键项）',
};

export const REVIEW_DEPARTMENTS = ['硬件', '结构', '安规防爆', '供应链'] as const;
export type ReviewDepartment = (typeof REVIEW_DEPARTMENTS)[number];

const ecnImpactPolicy = {
  dispositionWrite: [
    'rd_builder',
    'rd_engineer',
    'rd_admin',
    'rd_manager',
    'plm_admin',
    'plm_engineer',
    'pdt_manager',
    'rd_pm',
    'admin',
    'root',
  ] as const,
  massReplaceExec: ['rd_builder', 'admin', 'plm_admin'] as const,
};

export const ECN_DISPOSITION_WRITE_ROLES = ecnImpactPolicy.dispositionWrite;

export const ECN_MASS_REPLACE_EXEC_ROLES = ecnImpactPolicy.massReplaceExec;

export const MAX_IMPACT_TRAVERSAL_DEPTH = 8;

// ==================== Impact Analysis Data Contracts ====================

export interface ImpactedAssemblyNode {
  sap_code: string;
  name: string;
  product_type: string | null;
  category: string | null;
  lifecycle: string | null;
  min_depth: number;
  max_depth: number;
  per_unit_qty: number;
  unit: string;
  is_finished_product: boolean;
  is_top_level: boolean;
  data_sources: string[];
  sample_path: string[];
  ex_protected: boolean;
  ex_signals: string[];
  cert_nos: string[];
  lock_ids: number[];
}

export interface ImpactedProjectRef {
  id: number | null;
  work_item_id: string;
  name: string;
  line_name: string | null;
  stage: string | null;
  status: string | null;
  is_key_project: boolean;
  planned_release_date: string | null;
  matched_by: string[];
}

export interface ImpactedComplianceCertRef {
  id: number | null;
  cert_no: string;
  cert_type: string;
  material: string;
  product_name: string | null;
  authority: string | null;
  status: string;
  safety_critical: boolean;
  is_ex_cert: boolean;
  expires_at: string | null;
}

export interface ImpactedExGuardLockRef {
  id: number;
  parent_sap_code: string | null;
  part_sap_code: string;
  guard_type: string;
  cert_no: string | null;
  allow_substitute_with_ecr: boolean;
  reason: string | null;
  status: string;
}

export interface RecommendedReviewDeptItem {
  dept: ReviewDepartment;
  mandatory: boolean;
  reasons: string[];
}

export interface PartChangeImpactResult {
  part_sap_code: string;
  part_name: string;
  part_rev: string | null;
  part_category: string | null;
  part_tool: string | null;
  part_lifecycle: string | null;
  max_depth_used: number;
  reached_depth: number;
  cycle_detected: boolean;
  cycles_skipped: number;
  truncated: boolean;
  truncation_reasons: string[];
  affected_assemblies: ImpactedAssemblyNode[];
  affected_finished_products: ImpactedAssemblyNode[];
  affected_projects: ImpactedProjectRef[];
  affected_certs: ImpactedComplianceCertRef[];
  affected_ex_locks: ImpactedExGuardLockRef[];
  has_ex_impact: boolean;
  risk_score: number;
  risk_level: EcnImpactRiskLevel;
  recommended_review_depts: RecommendedReviewDeptItem[];
  summary: {
    assembly_count: number;
    finished_product_count: number;
    active_project_count: number;
    cert_count: number;
    ex_cert_count: number;
    ex_lock_count: number;
  };
}

// ==================== 4-Quadrant Inventory Disposition Contracts ====================

export interface EcnDispositionRecord {
  id: number;
  ecn_id: number | null;
  ecn_no: string;
  affected_part_sap_code: string;
  affected_parent_sap_code: string;
  wip_action: WipAction;
  stock_action: StockAction;
  on_order_action: OnOrderAction;
  field_action: FieldAction;
  resulting_part_sap_code: string | null;
  notes: string | null;
  status: DispositionStatus;
  lock_version: number;
  updated_by_name: string;
  created_at: string;
  updated_at: string;
}

export interface EcnDispositionsListFilter {
  ecn_no?: string;
  ecn_id?: number;
  affected_part_sap_code?: string;
  affected_parent_sap_code?: string;
  status?: DispositionStatus;
}

export interface EcnDispositionsListResponse {
  total: number;
  items: EcnDispositionRecord[];
}

export interface EcnDispositionUpsertInput {
  id?: number;
  ecn_id?: number | null;
  ecn_no: string;
  affected_part_sap_code: string;
  affected_parent_sap_code: string;
  wip_action?: WipAction;
  stock_action?: StockAction;
  on_order_action?: OnOrderAction;
  field_action?: FieldAction;
  resulting_part_sap_code?: string | null;
  notes?: string | null;
  status?: DispositionStatus;
  expected_lock_version?: number;
}

export interface EcnDispositionDeleteInput {
  id: number;
  expected_lock_version?: number;
}

// ==================== Cross-Product Mass Replace Contracts ====================

export interface MassReplaceExBlockedParent {
  parent_sap_code: string;
  parent_name: string | null;
  guard_source:
    | 'explicit_lock'
    | 'compliance_cert'
    | 'part_compliance'
    | 'path_truncated'
    | 'unverified_draft_binding';
  guard_type: string;
  cert_no: string | null;
  lock_ids: number[];
  allow_ecn_override: boolean;
  reason: string;
}

export interface MassReplaceAppliedParent {
  parent_sap_code: string;
  parent_name: string | null;
  draft_bom_ids: number[];
  draft_rows_updated: number;
  local_substitute_id: number | null;
  local_substitute_action: 'created' | 'updated' | 'skipped';
  local_substitute_skip_reason?: string | null;
  sap_live_untouched: true;
  override_ecn_no: string | null;
  override_ecr_no: string | null;
}

export interface MassReplaceEligibleParent {
  parent_sap_code: string;
  parent_name: string | null;
  draft_rows_matched: number;
  existing_local_sub_count: number;
  override_ecn_no: string | null;
  override_ecr_no: string | null;
  sap_live_untouched: true;
}

export interface MassReplaceJobRecord {
  id: number;
  job_code: string;
  ecn_no: string | null;
  old_sap_code: string;
  new_sap_code: string;
  target_parents_json: string[];
  ex_blocked_parents_json: MassReplaceExBlockedParent[];
  applied_parents_json: MassReplaceAppliedParent[];
  status: MassReplaceStatus;
  actor_user_id: number | null;
  actor_name: string;
  created_at: string;
}

export interface MassReplaceInput {
  old_sap_code: string;
  new_sap_code: string;
  ecn_no?: string | null;
  target_parents?: string[];
  apply_to_draft_eboms?: boolean;
  apply_to_local_substitutes?: boolean;
  job_code?: string | null;
}

export interface MassReplacePreviewResponse {
  job: MassReplaceJobRecord;
  old_sap_code: string;
  new_sap_code: string;
  ecn_no: string | null;
  ecn_valid_for_override: boolean;
  ecn_validation_note: string | null;
  target_parents: string[];
  eligible_parents: MassReplaceEligibleParent[];
  ex_blocked_parents: MassReplaceExBlockedParent[];
  sap_live_protected_note: string;
}

export interface MassReplaceExecuteResponse {
  job: MassReplaceJobRecord;
  status: MassReplaceStatus;
  applied_parents: MassReplaceAppliedParent[];
  ex_blocked_parents: MassReplaceExBlockedParent[];
  total_draft_rows_updated: number;
  total_local_substitutes_written: number;
  sap_live_untouched: true;
}

export interface MassReplaceJobsListFilter {
  ecn_no?: string;
  old_sap_code?: string;
  new_sap_code?: string;
  status?: MassReplaceStatus;
  limit?: number;
  offset?: number;
}

export interface MassReplaceJobsListResponse {
  total: number;
  items: MassReplaceJobRecord[];
}
