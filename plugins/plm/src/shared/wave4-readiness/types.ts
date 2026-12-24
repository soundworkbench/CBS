import { z } from 'zod';

// ==================== SAP Writeback Staging (Read-Only Dry-Run) ====================

export const SAP_WRITEBACK_OPERATION_TYPES = [
  'create_material',
  'update_bom',
  'release_ecn',
] as const;

export type SapWritebackOperationType = (typeof SAP_WRITEBACK_OPERATION_TYPES)[number];

export const SAP_WRITEBACK_OPERATION_LABELS: Record<SapWritebackOperationType, string> = {
  create_material: '新建物料主数据预演',
  update_bom: 'EBOM 变更同步预演',
  release_ecn: 'ECN 工程变更发布预演',
};

export const SAP_WRITEBACK_STATUSES = [
  'draft',
  'validated',
  'approved_for_dryrun',
  'dryrun_passed',
  'blocked',
] as const;

export type SapWritebackStatus = (typeof SAP_WRITEBACK_STATUSES)[number];

export const SAP_WRITEBACK_STATUS_LABELS: Record<SapWritebackStatus, string> = {
  draft: '草稿',
  validated: '预检通过待双签',
  approved_for_dryrun: '已双签待预演',
  dryrun_passed: '只读预演通过',
  blocked: '校验阻断',
};

export const SoundWorkbench_SAP_MATERIAL_TYPES = ['FERT', 'HALB', 'HAWA', 'ROH'] as const;

export type SoundWorkbenchSapMaterialType = (typeof SoundWorkbench_SAP_MATERIAL_TYPES)[number];

export const SoundWorkbench_SAP_MATERIAL_TYPE_LABELS: Record<SoundWorkbenchSapMaterialType, string> = {
  'FERT': 'FERT 整机成品',
  'HALB': 'HALB 自制半成品 / PCBA',
  'HAWA': 'HAWA 外购组件',
  'ROH': 'ROH 原料器件',
};

const wave4ReadinessPolicy = {
  sapApprover: ['rd_builder', 'admin'] as const,
};

/**
 * Strictly scoped privileged roles per Wave 4 Lane M specification:
 * ONLY `rd_builder` and `admin` may approve SAP writeback dry-runs or authoritatively
 * certify CAD/ECAD pilot workstations.
 */
export const WAVE4_SAP_APPROVER_ROLES = wave4ReadinessPolicy.sapApprover;

export const SAP_BOM_ITEM_ACTIONS = ['add', 'update', 'delete', 'replace'] as const;
export type SapBomItemAction = (typeof SAP_BOM_ITEM_ACTIONS)[number];

export interface SapValidationErrorItem {
  field: string;
  code: string;
  severity: 'error' | 'warning';
  message: string;
}

export interface SapDryRunFieldDiff {
  field: string;
  localPlmValue: unknown;
  proposedSapValue: unknown;
  changeType: 'add' | 'modify' | 'unchanged' | 'blocked';
}

export interface SapDryRunBomDiffItem {
  childSapCode: string;
  substituteSapCode: string | null;
  plant: string;
  itemNo: string;
  action: SapBomItemAction;
  localQty: number | null;
  proposedQty: number | null;
  unit: string;
  riskFlags: string[];
}

export interface SapComplianceLockEvidence {
  id: number | null;
  partSapCode: string;
  parentSapCode: string | null;
  allowSubstituteWithEcr: boolean;
  lockVersion: number;
}

export interface SapComplianceSnapshot {
  snapshotVersion: 1;
  evaluatedAt: string;
  checkedPartCodes: string[];
  partSnapshots: Array<{
    sapCode: string;
    lifecycle: string | null;
    sapDeletionFlag: boolean;
  }>;
  matchedLocks: SapComplianceLockEvidence[];
  activeCertNos: string[];
  verifiedEcrs: Array<{
    ecrNo: string;
    status: string;
    safetyImpactFlag: boolean;
  }>;
}

export interface SapDryRunDiff {
  mode: 'READ_ONLY_DRYRUN';
  sapLiveWriteEnabled: false;
  sapOutboundHttpCalls: 0;
  targetSapCode: string;
  operationType: SapWritebackOperationType;
  partExistsInLocalPlm: boolean;
  localPartLifecycle: string | null;
  fieldDiffs: SapDryRunFieldDiff[];
  bomDiffs: SapDryRunBomDiffItem[];
  complianceSnapshot?: SapComplianceSnapshot;
  approvalComplianceSnapshot?: SapComplianceSnapshot | null;
  executionComplianceSnapshot?: SapComplianceSnapshot | null;
  summary: string;
  simulatedAt: string;
}

export interface SapWritebackStagingRecord {
  id: number;
  staging_code: string;
  operation_type: SapWritebackOperationType;
  target_sap_code: string;
  payload_json: Record<string, unknown>;
  validation_errors_json: SapValidationErrorItem[];
  dry_run_diff_json: SapDryRunDiff;
  status: SapWritebackStatus;
  submitted_by_user_id: number;
  submitted_by_name: string;
  approved_by_user_id: number | null;
  approved_by_name: string | null;
  lock_version: number;
  created_at: string | null;
  updated_at: string | null;
}

export interface SapWritebackListFilter {
  q?: string;
  operation_type?: SapWritebackOperationType | 'ALL';
  status?: SapWritebackStatus | 'ALL';
  page?: number;
  pageSize?: number;
}

export interface SapWritebackPermissions {
  canApproveSapWriteback: boolean;
  canExecuteDryRun: boolean;
  currentUserId: number;
}

export interface SapWritebackListResponse {
  rows: SapWritebackStagingRecord[];
  total: number;
  countsByStatus: Record<SapWritebackStatus, number>;
  permissions: SapWritebackPermissions;
  sapReadOnlyGuard: {
    mode: 'READ_ONLY_DRYRUN';
    liveWriteEnabled: false;
    bannerText: string;
  };
}

export const SapCreateMaterialPayloadSchema = z
  .object({
    product_type: z.string().trim().max(32).optional().default(''),
    name: z.string().trim().max(200).optional().default(''),
    product_group: z.string().trim().max(80).optional().default(''),
    base_unit: z.string().trim().max(32).optional(),
    unit: z.string().trim().max(32).optional(),
    plants: z.array(z.string().trim().min(1).max(20)).max(20).optional(),
    plants_json: z.array(z.string().trim().min(1).max(20)).max(20).optional(),
    rev: z.string().trim().max(32).optional().default('A.1'),
    spec: z.string().trim().max(500).optional(),
    category: z.string().trim().max(120).optional(),
    is_ex_proof: z.boolean().optional(),
  })
  .strict();

export const SapUpdateBomItemPayloadSchema = z
  .object({
    child_sap_code: z.string().trim().max(80).optional().default(''),
    item_no: z.string().trim().max(32).optional().default(''),
    plant: z.string().trim().max(20).optional(),
    action: z.string().trim().max(32).optional().default('update'),
    qty: z.union([z.number(), z.string()]).optional(),
    unit: z.string().trim().max(32).optional().default('件'),
    substitute_sap_code: z.string().trim().max(80).optional(),
    is_substitute: z.boolean().optional(),
    ex_approval_ecr_no: z.string().trim().max(80).optional(),
  })
  .strict();

export const SapUpdateBomPayloadSchema = z
  .object({
    plant: z.string().trim().max(20).optional().default(''),
    is_ex_proof: z.boolean().optional(),
    ex_approval_ecr_no: z.string().trim().max(80).optional(),
    items: z.array(SapUpdateBomItemPayloadSchema).max(200).optional().default([]),
  })
  .strict();

export const SapReleaseEcnAffectedPartSchema = z
  .object({
    sap_code: z.string().trim().max(80).optional().default(''),
    action: z.string().trim().max(32).optional().default('update'),
    substitute_sap_code: z.string().trim().max(80).optional(),
  })
  .strict();

export const SapReleaseEcnPayloadSchema = z
  .object({
    ecn_no: z.string().trim().max(80).optional().default(''),
    effective_date: z.string().trim().max(32).optional().default(''),
    change_summary: z.string().trim().max(500).optional().default(''),
    ex_approval_ecr_no: z.string().trim().max(80).optional(),
    affected_parts: z.array(SapReleaseEcnAffectedPartSchema).max(200).optional().default([]),
  })
  .strict();

export const SapWritebackCreateSchema = z.object({
  staging_code: z.string().trim().min(3).max(120).optional(),
  operation_type: z.enum(SAP_WRITEBACK_OPERATION_TYPES),
  target_sap_code: z.string().trim().min(2).max(80),
  payload_json: z.record(z.string(), z.unknown()),
  save_as_draft: z.boolean().optional().default(false),
});

export type SapWritebackCreateInput = z.input<typeof SapWritebackCreateSchema>;

export const SapWritebackActionByIdSchema = z.object({
  id: z.coerce.number().int().positive(),
  expected_lock_version: z.coerce.number().int().positive(),
  comment: z.string().trim().max(500).optional(),
});

export type SapWritebackActionByIdInput = z.input<typeof SapWritebackActionByIdSchema>;

// ==================== Feishu Project Sunset Readiness Dashboard ====================

export const FEISHU_SUNSET_CHECK_KEYS = [
  'native_project_creation',
  'stage_gate_review',
  'wbs_tasks',
  'unified_issues',
  'daily_timesheets',
  'vault_real_drawings',
] as const;

export type FeishuSunsetCheckKey = (typeof FEISHU_SUNSET_CHECK_KEYS)[number];

export type SunsetCheckStatus = 'ready' | 'in_progress' | 'not_started' | 'unverified';

export interface FeishuSunsetCheckItem {
  key: FeishuSunsetCheckKey;
  label: string;
  description: string;
  sourceTable: string;
  dataVerified: boolean;
  numerator: number;
  denominator: number;
  attainmentRate: number;
  weight: number;
  status: SunsetCheckStatus;
  evidenceText: string;
}

export interface FeishuSunsetProjectBreakdown {
  totalProductionProjects: number;
  nativeProjectCount: number;
  nativeOpenCount: number;
  nativeClosedCount: number;
  legacyFeishuTotalCount: number;
  legacyFeishuOpenCount: number;
  legacyFeishuClosedCount: number;
  testProjectCount: number;
}

export interface FeishuSunsetReadinessReport {
  canManage?: boolean;
  loginCount?: number | null;
  nativeShare?: number | null;
  reviewProject?: string;
  phases?: Array<{ label: string; progress: number | null }>;
  overallScore: number;
  readinessLevel: 'ready_to_sunset' | 'parallel_transition' | 'early_migration';
  readinessLabel: string;
  unverifiedTables: string[];
  blockingReasons: string[];
  projectBreakdown: FeishuSunsetProjectBreakdown;
  checks: FeishuSunsetCheckItem[];
  computedAt: string;
  dataIntegrityNote: string;
}

// ==================== 4-Tool CAD/ECAD Real-Machine Pilot Ledger ====================

export const CAD_PILOT_TOOLS = [
  'solidworks',
  'ug_nx',
  'orcad_cis',
  'altium_dblib',
] as const;

export type CadPilotTool = (typeof CAD_PILOT_TOOLS)[number];

export const CAD_PILOT_TOOL_LABELS: Record<CadPilotTool, string> = {
  solidworks: 'SolidWorks (机械 3D)',
  ug_nx: 'UG / NX (机械 3D)',
  orcad_cis: 'Cadence OrCAD CIS (原理图)',
  altium_dblib: 'Altium Designer DbLib (原理图/PCB)',
};

export const CAD_PILOT_TOOL_MODES: Record<CadPilotTool, 'desktop_agent' | 'ecad_sql_view'> = {
  solidworks: 'desktop_agent',
  ug_nx: 'desktop_agent',
  orcad_cis: 'ecad_sql_view',
  altium_dblib: 'ecad_sql_view',
};

export const CAD_PILOT_STATUSES = [
  'registered',
  'online',
  'pilot_verified',
  'offline',
] as const;

export type CadPilotStatus = (typeof CAD_PILOT_STATUSES)[number];

export const CAD_PILOT_STATUS_LABELS: Record<CadPilotStatus, string> = {
  registered: '已登记待连机',
  online: '在线心跳正常',
  pilot_verified: '实机试点已验收',
  offline: '离线待检',
};

export interface CadPilotAgentRecord {
  id: number;
  agent_code: string;
  cad_tool: CadPilotTool;
  workstation_alias: string;
  os_version: string;
  cad_version: string;
  plugin_version: string;
  db_view_verified: boolean;
  checkin_smoke_passed: boolean;
  reported_db_view_ok: boolean;
  reported_checkin_smoke_ok: boolean;
  registered_by_user_id: number | null;
  registered_by_name: string;
  verified_by_user_id: number | null;
  verified_by_name: string | null;
  status: CadPilotStatus;
  last_heartbeat_at: string | null;
  notes: string;
  lock_version: number;
  created_at: string | null;
  updated_at: string | null;
}

export interface CadPilotToolCoverageItem {
  cad_tool: CadPilotTool;
  label: string;
  integrationMode: 'desktop_agent' | 'ecad_sql_view';
  totalAgents: number;
  onlineAgents: number;
  verifiedAgents: number;
  offlineAgents: number;
  covered: boolean;
}

export interface CadPilotPermissions {
  canVerifyCadPilot: boolean;
  currentUserId: number;
}

export interface CadPilotDashboardResponse {
  rows: CadPilotAgentRecord[];
  total: number;
  permissions: CadPilotPermissions;
  toolCoverage: CadPilotToolCoverageItem[];
  coveredToolsCount: number;
  totalToolsCount: number;
  coverageRate: number;
}

export const CadPilotRegisterSchema = z.object({
  agent_code: z.string().trim().min(3).max(120),
  cad_tool: z.enum(CAD_PILOT_TOOLS),
  workstation_alias: z.string().trim().min(2).max(160),
  os_version: z.string().trim().max(120).optional().default(''),
  cad_version: z.string().trim().max(120).optional().default(''),
  plugin_version: z.string().trim().max(80).optional().default(''),
  notes: z.string().trim().max(1000).optional().default(''),
});

export type CadPilotRegisterInput = z.input<typeof CadPilotRegisterSchema>;

export const CadPilotHeartbeatSchema = z.object({
  agent_code: z.string().trim().min(3).max(120),
  cad_tool: z.enum(CAD_PILOT_TOOLS).optional(),
  workstation_alias: z.string().trim().min(2).max(160).optional(),
  os_version: z.string().trim().max(120).optional(),
  cad_version: z.string().trim().max(120).optional(),
  plugin_version: z.string().trim().max(80).optional(),
  db_view_verified: z.boolean().optional(),
  checkin_smoke_passed: z.boolean().optional(),
  notes: z.string().trim().max(1000).optional(),
  auto_register: z.boolean().optional().default(false),
});

export type CadPilotHeartbeatInput = z.input<typeof CadPilotHeartbeatSchema>;

export const CadPilotVerifySchema = z.object({
  id: z.coerce.number().int().positive(),
  expected_lock_version: z.coerce.number().int().positive(),
  db_view_verified: z.boolean().optional(),
  checkin_smoke_passed: z.boolean().optional(),
  status: z.enum(CAD_PILOT_STATUSES).optional(),
  notes: z.string().trim().max(1000).optional(),
});

export type CadPilotVerifyInput = z.input<typeof CadPilotVerifySchema>;
