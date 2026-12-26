import type { PilotField } from './field-policy';
// ==================== Controlled Doc Templates, RMA Quality Loop & Pilot Batches ====================

export const DOC_CATEGORIES = [
  'spec',
  'design',
  'test_plan',
  'test_report',
  'sop',
  'fmea',
  'manual',
] as const;

export type DocCategory = (typeof DOC_CATEGORIES)[number];

export const DOC_CATEGORY_LABELS: Record<DocCategory, string> = {
  spec: '产品规格书',
  design: '详细设计文档',
  test_plan: '验证测试计划',
  test_report: '测试验证报告',
  sop: '产线/校准 SOP',
  fmea: 'DFMEA 风险分析',
  manual: '产品用户手册',
};

export const DOC_TEMPLATE_STATUSES = ['active', 'deprecated'] as const;

export type DocTemplateStatus = (typeof DOC_TEMPLATE_STATUSES)[number];

export const DOC_TEMPLATE_STATUS_LABELS: Record<DocTemplateStatus, string> = {
  active: '生效受控',
  deprecated: '已废止',
};

import {
  docRmaPilotReadRoles,
  docRmaPilotWriteRoles,
  rdBuilderAdminRoles,
} from '../access-control/roles';

/**
 * Controlled roles authorized to create/edit/seed controlled document templates.
 * Checked strictly against canonical DB roles (never client X-Role headers).
 */
export const DOC_TEMPLATE_ADMIN_ROLES = rdBuilderAdminRoles;

/**
 * Explicit R&D roles permitted to execute domain write actions
 * (allocate controlled doc numbers, create/update/convert RMA feedbacks, upsert pilot batches).
 * Read-only roles (`rd_viewer`, `mcp_readonly`, `readonly`) are strictly excluded.
 */
export const DOC_RMA_PILOT_WRITE_ROLES = docRmaPilotWriteRoles;

/**
 * Explicit workbench roles permitted to read templates, sequences, RMA feedbacks, and pilot batches.
 */
export const DOC_RMA_PILOT_READ_ROLES = docRmaPilotReadRoles;

export const DOC_PREFIX_REGEX = /^[A-Z][A-Z0-9-]{1,23}$/;
export const PRODUCT_SAP_CODE_REGEX = /^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$/;
export const PROJECT_ID_REGEX = /^[A-Za-z0-9][A-Za-z0-9_-]{1,79}$/;

export const RMA_ROOT_CAUSE_CATEGORIES = [
  'design',
  'hardware',
  'firmware',
  'process',
  'supplier',
  'usage',
] as const;

export type RmaRootCauseCategory = (typeof RMA_ROOT_CAUSE_CATEGORIES)[number];

export const RMA_ROOT_CAUSE_LABELS: Record<RmaRootCauseCategory, string> = {
  design: '结构/方案设计',
  hardware: '硬件电路',
  firmware: '嵌入式固件',
  process: '产线工艺',
  supplier: '来料/供应商',
  usage: '现场使用环境',
};

export const RMA_SEVERITIES = ['minor', 'major', 'critical', 'safety'] as const;

export type RmaSeverity = (typeof RMA_SEVERITIES)[number];

export const RMA_SEVERITY_LABELS: Record<RmaSeverity, string> = {
  minor: '轻微',
  major: '严重',
  critical: '致命',
  safety: '安规/防爆安全',
};

export const RMA_STATUSES = [
  'open',
  'analyzing',
  'action_assigned',
  'verified',
  'closed',
] as const;

export type RmaStatus = (typeof RMA_STATUSES)[number];

export const RMA_STATUS_LABELS: Record<RmaStatus, string> = {
  open: '待受理',
  analyzing: '根因分析中',
  action_assigned: '已派发整改',
  verified: '整改已验证',
  closed: '已闭环',
};

export const PILOT_PHASES = ['EVT', 'DVT', 'PVT', 'MP_PILOT'] as const;

export type PilotPhase = (typeof PILOT_PHASES)[number];

export const PILOT_PHASE_LABELS: Record<PilotPhase, string> = {
  EVT: 'EVT 工程样机',
  DVT: 'DVT 设计验证',
  PVT: 'PVT 生产验证',
  MP_PILOT: 'MP 小批试产',
};

export const PILOT_PHASE_ORDER: Record<PilotPhase, number> = {
  EVT: 1,
  DVT: 2,
  PVT: 3,
  MP_PILOT: 4,
};

export const PILOT_BATCH_STATUSES = [
  'planned',
  'building',
  'testing',
  'passed',
  'hold',
] as const;

export type PilotBatchStatus = (typeof PILOT_BATCH_STATUSES)[number];

export const PILOT_BATCH_STATUS_LABELS: Record<PilotBatchStatus, string> = {
  planned: '计划中',
  building: '试制装机中',
  testing: '整机测试中',
  passed: '试制通过',
  hold: '暂停挂起',
};

export const PILOT_OWNER_ROLE_PRESETS = [
  '试产负责人',
  '生产经理',
  '项目经理',
  '工程经理',
  '品质经理',
  'PMC',
] as const;

export interface PilotProjectOption {
  id: number;
  work_item_id: string;
  name: string;
  status?: string;
}

// ==================== Pure Utility Helpers ====================

export function formatControlledDocNo(prefix: string, yearNum: number, seq: number): string {
  const cleanPrefix = prefix.trim().toUpperCase();
  const paddedSeq = String(Math.max(1, Math.trunc(seq))).padStart(4, '0');
  return `${cleanPrefix}-${Math.trunc(yearNum)}-${paddedSeq}`;
}

export function calculateFirstPassYield(passedQty: number, builtQty: number): number {
  if (!Number.isFinite(builtQty) || builtQty <= 0) return 0;
  if (!Number.isFinite(passedQty) || passedQty <= 0) return 0;
  const pct = (passedQty / builtQty) * 100;
  return Math.round(pct * 100) / 100;
}

// An omitted value preserves an existing count on edit. An explicit blank clears it.
export function normalizePilotPassedQty(value: unknown) {
  return value === null || (typeof value === 'string' && !value.trim()) ? 0 : value;
}

export function validatePilotQuantities(
  plannedQty: number,
  builtQty: number,
  passedQty: number,
): string | null {
  if (!Number.isInteger(plannedQty) || plannedQty < 1) {
    return '计划试制数量必须为大于等于 1 的整数';
  }
  if (!Number.isInteger(builtQty) || builtQty < 0) {
    return '实际试制数量必须为大于等于 0 的整数';
  }
  if (!Number.isInteger(passedQty) || passedQty < 0) {
    return '一次通过数量必须为大于等于 0 的整数';
  }
  if (passedQty > builtQty) {
    return `一次通过数量 (${passedQty}) 不能大于实际试制数量 (${builtQty})`;
  }
  if (builtQty > plannedQty * 2) {
    return `实际试制数量 (${builtQty}) 不能超过计划试制数量的 2 倍 (${plannedQty * 2})`;
  }
  return null;
}

// ==================== Domain Records ====================

export interface DocTemplateRecord {
  id: number;
  template_code: string;
  doc_category: DocCategory;
  name: string;
  prefix: string;
  stage_code: string;
  template_outline_md: string;
  version: string;
  status: DocTemplateStatus;
  lock_version: number;
  created_by_name: string;
  created_at: string;
  updated_at: string;
}

export interface DefaultDocTemplateSpec {
  template_code: string;
  doc_category: DocCategory;
  name: string;
  prefix: string;
  stage_code: string;
  version: string;
  template_outline_md: string;
}

export interface DocNumberSequenceRecord {
  id: number;
  prefix: string;
  year_num: number;
  last_seq: number;
  updated_at: string;
}

export interface DocTemplateListFilter {
  q?: string;
  doc_category?: DocCategory | 'ALL';
  status?: DocTemplateStatus | 'ALL';
  stage_code?: string;
}

export interface DocTemplateListResponse {
  rows: DocTemplateRecord[];
  total: number;
  countsByCategory: Record<DocCategory, number>;
  sequences: DocNumberSequenceRecord[];
  defaultTemplates: DefaultDocTemplateSpec[];
}

export interface DocTemplateUpsertInput {
  id?: number;
  template_code: string;
  doc_category: DocCategory;
  name: string;
  prefix: string;
  stage_code: string;
  template_outline_md?: string;
  version?: string;
  status?: DocTemplateStatus;
  expected_lock_version?: number;
}

export interface AllocateDocNoInput {
  template_id?: number;
  template_code?: string;
  prefix?: string;
  year_num?: number;
}

export interface AllocateDocNoResult {
  doc_no: string;
  prefix: string;
  year_num: number;
  seq: number;
  template_id: number | null;
  template_code: string | null;
  template_name: string | null;
  allocated_by_name: string;
  allocated_at: string;
}

export interface RmaFeedbackRecord {
  id: number;
  rma_code: string;
  product_sap_code: string;
  product_model: string;
  serial_no: string;
  batch_code: string;
  failure_symptom: string;
  root_cause_category: RmaRootCauseCategory;
  severity: RmaSeverity;
  status: RmaStatus;
  linked_issue_id: number | null;
  linked_ecr_id: number | null;
  reported_at: string;
  owner_name: string;
  lock_version: number;
  created_by_name: string;
  created_at: string;
  updated_at: string;
}

export interface RmaListFilter {
  q?: string;
  product_sap_code?: string;
  product_model?: string;
  batch_code?: string;
  root_cause_category?: RmaRootCauseCategory | 'ALL';
  severity?: RmaSeverity | 'ALL';
  status?: RmaStatus | 'ALL';
}

export interface RmaListResponse {
  rows: RmaFeedbackRecord[];
  total: number;
  countsByStatus: Record<RmaStatus, number>;
  countsBySeverity: Record<RmaSeverity, number>;
  countsByRootCause: Record<RmaRootCauseCategory, number>;
}

export interface RmaUpsertInput {
  id?: number;
  rma_code?: string;
  product_sap_code: string;
  product_model: string;
  serial_no?: string;
  batch_code?: string;
  failure_symptom: string;
  root_cause_category: RmaRootCauseCategory;
  severity: RmaSeverity;
  status?: RmaStatus;
  reported_at?: string;
  owner_name?: string;
  expected_lock_version?: number;
}

export interface RmaConvertToIssueInput {
  id: number;
  expected_lock_version: number;
  project_id?: string;
  owner_name?: string;
  root_cause_note?: string;
}

export interface RmaConvertedIssueSummary {
  id: number;
  issue_code: string;
  source_type: string;
  severity: string;
  status: string;
  title: string;
  project_id: string;
  product_code: string;
}

export interface RmaConvertToIssueResult {
  rma: RmaFeedbackRecord;
  issue: RmaConvertedIssueSummary;
}

export interface RmaLinkEcrInput {
  id: number;
  ecr_id: number;
  expected_lock_version: number;
}

export interface PilotRunValues {
  run_date: string;
  built_qty: number;
  passed_qty: number;
  notes: string;
}

export interface PilotRunRecord extends PilotRunValues {
  id: number;
  pilot_batch_id: number;
  run_seq: number;
  run_fpy: number;
  created_by_name: string;
  created_at: string;
  updated_at: string;
}

export interface PilotRunDeleteInput {
  id: number;
  pilot_batch_id: number;
  expected_lock_version: number;
}

type PilotPassedQtyInput = number | '' | null;

export interface PilotRunUpsertInput extends Omit<PilotRunValues, 'passed_qty'>, Omit<PilotRunDeleteInput, 'id'> {
  id?: number;
  passed_qty?: PilotPassedQtyInput;
}

export const PILOT_BATCH_FIELDS = {
  batch_code: 'create_and_base', project_id: 'create_and_base', product_sap_code: 'create_and_base',
  phase: 'create_and_base', owner_name: 'create_and_base',
  production_order_code: 'production_order_and_status', status: 'production_order_and_status',
  planned_qty: 'planned_qty', built_qty: 'built_qty', passed_qty: 'passed_qty_and_notes',
  summary_notes: 'passed_qty_and_notes', fw_version: 'sw_versions', image_version: 'sw_versions',
  hw_rev: 'hw_version', mech_rev: 'mech_version',
} as const satisfies Record<string, PilotField>;

// Match the database defaults for fields not assigned to the batch creator.
export const PILOT_CREATE_DEFAULTS = {
  planned_qty: 10, built_qty: 0, passed_qty: 0, status: 'planned', production_order_code: '',
  hw_rev: '', fw_version: '', image_version: '', mech_rev: '', summary_notes: '',
} as const;

export interface PilotBatchRecord {
  shortage_status?: 'kitted' | 'partial_shortage' | 'blocking_shortage';
  shortage_count?: number;
  blocking_shortage_count?: number;
  overdue_shortage_count?: number;
  latest_eta_date?: string | null;
  kitable_qty?: number;
  project_work_item_id?: string | null;
  voided_at?: string | null;
  void_reason?: string;
  voided_by_user_id?: string | null;
  voided_by_name?: string;
  run_count: number;
  remaining_qty: number;
  id: number;
  batch_code: string;
  project_id: number | null;
  project_name: string | null;
  product_sap_code: string;
  phase: PilotPhase;
  planned_qty: number;
  built_qty: number;
  passed_qty: number;
  first_pass_yield: number;
  hw_rev: string;
  fw_version: string;
  image_version: string;
  mech_rev: string;
  production_order_code: string;
  status: PilotBatchStatus;
  summary_notes: string;
  owner_name: string;
  lock_version: number;
  created_by_name: string;
  created_at: string;
  updated_at: string;
}

export type PilotRunResult = Pick<PilotBatchRecord,
  'run_count' | 'remaining_qty' | 'built_qty' | 'passed_qty' | 'first_pass_yield' | 'lock_version'
> & { run_id: number };

export interface PilotBatchListFilter {
  include_voided?: boolean;
  q?: string;
  project_id?: number;
  product_sap_code?: string;
  phase?: PilotPhase | 'ALL';
  status?: PilotBatchStatus | 'ALL';
}

export interface PilotBatchSummary {
  totalPlanned: number;
  totalBuilt: number;
  totalPassed: number;
  avgFirstPassYield: number;
  passedBatchCount: number;
  holdBatchCount: number;
  blockingShortageBatchCount?: number;
}

export interface PilotBatchListResponse {
  voidedCount: number;
  rows: PilotBatchRecord[];
  total: number;
  summary: PilotBatchSummary;
  projects?: PilotProjectOption[];
}

export interface PilotBatchUpsertInput {
  id?: number;
  batch_code: string;
  project_id?: number | null;
  product_sap_code: string;
  phase: PilotPhase;
  planned_qty: number;
  built_qty?: number;
  passed_qty?: PilotPassedQtyInput;
  hw_rev?: string;
  fw_version?: string;
  image_version?: string;
  mech_rev?: string;
  production_order_code?: string;
  status?: PilotBatchStatus;
  summary_notes?: string;
  owner_name?: string;
  expected_lock_version?: number;
}

export interface PilotYieldTrendPoint {
  batch_id: number;
  batch_code: string;
  phase: PilotPhase;
  planned_qty: number;
  built_qty: number;
  passed_qty: number;
  first_pass_yield: number;
  hw_rev: string;
  fw_version: string;
  status: PilotBatchStatus;
  created_at: string;
}

export interface PilotYieldPhaseSummary {
  phase: PilotPhase;
  batchCount: number;
  totalBuilt: number;
  totalPassed: number;
  weightedYield: number;
}

export interface PilotYieldTrendResponse {
  project_id: number | null;
  product_sap_code: string | null;
  points: PilotYieldTrendPoint[];
  byPhase: PilotYieldPhaseSummary[];
  latestYield: number | null;
  deltaFromFirst: number | null;
}
