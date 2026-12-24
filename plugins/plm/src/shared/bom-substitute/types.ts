// ==================== BOM Substitute & Ex-Proof Guard Domain Constants ====================

export const SUBSTITUTE_SCOPES = ['local_row', 'global_part'] as const;
export type SubstituteScope = (typeof SUBSTITUTE_SCOPES)[number];

export const SUBSTITUTE_SCOPE_LABELS: Record<SubstituteScope, string> = {
  local_row: '局部替代',
  global_part: '全局替代',
};

export const SUBSTITUTE_STATUSES = ['active', 'suspended', 'retired'] as const;
export type SubstituteStatus = (typeof SUBSTITUTE_STATUSES)[number];

export const SUBSTITUTE_STATUS_LABELS: Record<SubstituteStatus, string> = {
  active: '生效中',
  suspended: '已暂停',
  retired: '已停用',
};

export const EX_GUARD_TYPES = [
  'ex_proof_cdf',
  'safety_critical',
  'precision_calibrated',
] as const;
export type ExGuardType = (typeof EX_GUARD_TYPES)[number];

export const EX_GUARD_TYPE_LABELS: Record<ExGuardType, string> = {
  ex_proof_cdf: '防爆 CDF 关键件',
  safety_critical: '安规关键件',
  precision_calibrated: '校准关键件',
};

export const EX_GUARD_STATUSES = ['locked', 'released'] as const;
export type ExGuardStatus = (typeof EX_GUARD_STATUSES)[number];

export const EX_GUARD_STATUS_LABELS: Record<ExGuardStatus, string> = {
  locked: '禁替锁定中',
  released: '已解除锁定',
};

export const SUBSTITUTE_AUDIT_ACTIONS = [
  'add_substitute',
  'update_substitute',
  'remove_substitute',
  'blocked_by_ex_guard',
  'lock_created',
  'lock_released',
] as const;
export type SubstituteAuditAction = (typeof SUBSTITUTE_AUDIT_ACTIONS)[number];

export const SUBSTITUTE_AUDIT_ACTION_LABELS: Record<SubstituteAuditAction, string> = {
  add_substitute: '新增替代料',
  update_substitute: '更新替代料',
  remove_substitute: '移除替代料',
  blocked_by_ex_guard: '防爆禁替拦截',
  lock_created: '配置防爆锁',
  lock_released: '解除防爆锁',
};

const bomSubstitutePolicy = {
  exGuardAdmin: ['rd_builder', 'admin', 'plm_admin', 'root'] as const,
  write: [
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
};

export const SUBSTITUTE_AUDIT_RESULTS = ['allowed', 'blocked'] as const;
export type SubstituteAuditResult = (typeof SUBSTITUTE_AUDIT_RESULTS)[number];

export const BOM_SUBSTITUTE_EX_GUARD_ADMIN_ROLES = bomSubstitutePolicy.exGuardAdmin;

export const BOM_SUBSTITUTE_WRITE_ROLES = bomSubstitutePolicy.write;

// ==================== Core Data Contracts ====================

export interface BomSubstituteRecord {
  id: number;
  scope: SubstituteScope;
  parent_sap_code: string | null;
  bom_row_id: number | null;
  primary_sap_code: string;
  substitute_sap_code: string;
  priority: number;
  qty_ratio: number;
  effective_from: string | null;
  effective_to: string | null;
  status: SubstituteStatus;
  approval_ecr_no: string | null;
  reason: string | null;
  lock_version: number;
  created_by_name: string;
  created_at: string;
  updated_at: string;
}

export interface ExGuardLockRecord {
  id: number;
  parent_sap_code: string | null;
  part_sap_code: string;
  guard_type: ExGuardType;
  cert_no: string | null;
  allow_substitute_with_ecr: boolean;
  reason: string | null;
  status: ExGuardStatus;
  lock_version: number;
  created_by_name: string;
  created_at: string;
  updated_at: string;
}

export interface SubstituteAuditRecord {
  id: number;
  action: SubstituteAuditAction;
  parent_sap_code: string | null;
  primary_sap_code: string;
  substitute_sap_code: string | null;
  result: SubstituteAuditResult;
  block_reason: string | null;
  actor_user_id: number | null;
  actor_name: string;
  created_at: string;
}

export type BomRowBadgeMode =
  | 'ex_locked'
  | 'local_and_global'
  | 'local_only'
  | 'global_only'
  | 'none';

export interface BomRowSubstituteSummary {
  primary_sap_code: string;
  bom_row_id: number | null;
  local_count: number;
  global_count: number;
  ex_guard_locked: boolean;
  ex_guard_type: ExGuardType | null;
  ex_guard_cert_no: string | null;
  ex_guard_reason: string | null;
  allow_substitute_with_ecr: boolean;
  badge_mode: BomRowBadgeMode;
}

export interface ExGuardEvaluationResult {
  blocked: boolean;
  triggered: boolean;
  source: 'explicit_lock' | 'part_compliance' | 'compliance_cert' | 'none';
  guard_type: ExGuardType | null;
  cert_no: string | null;
  allow_substitute_with_ecr: boolean;
  approved_ecr_no: string | null;
  reason: string | null;
  matched_lock_ids: number[];
}

// ==================== Request / Response Payloads ====================

export interface BomSubstitutesListFilter {
  parent_sap_code?: string;
  primary_sap_code?: string;
  bom_row_id?: number;
  scope?: SubstituteScope;
  status?: SubstituteStatus;
  include_retired?: boolean;
}

export interface BomSubstitutesListResponse {
  parent_sap_code: string | null;
  parent_ex_protected: boolean;
  parent_ex_signals: string[];
  isolated_global_count: number;
  total: number;
  items: BomSubstituteRecord[];
  local_items: BomSubstituteRecord[];
  global_items: BomSubstituteRecord[];
  ex_guards: ExGuardLockRecord[];
  row_summaries: BomRowSubstituteSummary[];
}

export interface BomSubstituteAddInput {
  scope: SubstituteScope;
  parent_sap_code?: string | null;
  bom_row_id?: number | null;
  primary_sap_code: string;
  substitute_sap_code: string;
  priority?: number;
  qty_ratio?: number;
  effective_from?: string | null;
  effective_to?: string | null;
  approval_ecr_no?: string | null;
  reason?: string | null;
}

export interface BomSubstituteUpdateInput {
  id: number;
  priority?: number;
  qty_ratio?: number;
  effective_from?: string | null;
  effective_to?: string | null;
  status?: SubstituteStatus;
  approval_ecr_no?: string | null;
  reason?: string | null;
  expected_lock_version?: number;
}

export interface BomSubstituteRemoveInput {
  id: number;
  reason?: string | null;
  expected_lock_version?: number;
}

export interface ExGuardLocksListFilter {
  parent_sap_code?: string;
  part_sap_code?: string;
  guard_type?: ExGuardType;
  status?: ExGuardStatus;
}

export interface ExGuardLocksListResponse {
  total: number;
  items: ExGuardLockRecord[];
}

export interface ExGuardLockUpsertInput {
  id?: number;
  parent_sap_code?: string | null;
  part_sap_code: string;
  guard_type?: ExGuardType;
  cert_no?: string | null;
  allow_substitute_with_ecr?: boolean;
  reason?: string | null;
  status?: ExGuardStatus;
  expected_lock_version?: number;
}

export interface BomSubstituteAuditsListFilter {
  parent_sap_code?: string;
  primary_sap_code?: string;
  action?: SubstituteAuditAction;
  result?: SubstituteAuditResult;
  limit?: number;
  offset?: number;
}

export interface BomSubstituteAuditsListResponse {
  total: number;
  items: SubstituteAuditRecord[];
}
