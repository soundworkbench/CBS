/**
 * Shared contracts for:
 *   1. Lightweight DFMEA Risk & Preventive Action Library (rd_plm_dfmea_items)
 *   2. Structured Type-Test Lab Metrics Library (rd_plm_lab_test_metrics)
 */

export const DFMEA_SUBSYSTEMS = [
  'acoustic',
  'electronics',
  'firmware',
  'mechanical',
  'ex_safety',
  'power',
] as const;
export type DfmeaSubsystem = (typeof DFMEA_SUBSYSTEMS)[number];

export const DFMEA_SUBSYSTEM_LABELS: Record<DfmeaSubsystem, string> = {
  acoustic: '传感阵列',
  electronics: '硬件电子',
  firmware: '嵌入式固件',
  mechanical: '结构机械',
  ex_safety: '防爆本安',
  power: '电源管理',
};

export const DFMEA_STATUSES = [
  'open',
  'action_assigned',
  'mitigated',
  'accepted',
] as const;
export type DfmeaStatus = (typeof DFMEA_STATUSES)[number];

export const DFMEA_STATUS_LABELS: Record<DfmeaStatus, string> = {
  open: '待处理',
  action_assigned: '已派发措施',
  mitigated: '已缓解闭环',
  accepted: '风险可接受',
};

export const LAB_TEST_DOMAINS = [
  'acoustic',
  'emc',
  'ex_proof',
  'ip_ingress',
  'reliability_env',
] as const;
export type LabTestDomain = (typeof LAB_TEST_DOMAINS)[number];

export const LAB_TEST_DOMAIN_LABELS: Record<LabTestDomain, string> = {
  acoustic: '测量性能',
  emc: 'EMC 电磁兼容',
  ex_proof: '防爆认证 (Ex)',
  ip_ingress: '防护等级 (IP)',
  reliability_env: '环境可靠性',
};

export const LAB_OVERALL_RESULTS = ['pass', 'conditional', 'fail'] as const;
export type LabOverallResult = (typeof LAB_OVERALL_RESULTS)[number];

export const LAB_OVERALL_RESULT_LABELS: Record<LabOverallResult, string> = {
  pass: '通过',
  conditional: '条件通过',
  fail: '不通过',
};

export const DFMEA_SOD_MIN = 1;
export const DFMEA_SOD_MAX = 10;
export const DFMEA_HIGH_RISK_RPN_THRESHOLD = 100;
export const DFMEA_HIGH_RISK_SEVERITY_THRESHOLD = 9;

const dfmeaLabPolicy = {
  read: [
    'rd_member',
    'rd_engineer',
    'rd_builder',
    'rd_admin',
    'rd_manager',
    'rd_pm',
    'rd_pmo',
    'pmo',
    'rd_viewer',
    'pdt_manager',
    'plm_admin',
    'plm_engineer',
    'qa_engineer',
    'test_engineer',
    'test_lead',
    'lab_engineer',
    'admin',
    'root',
  ] as const,
  write: [
    'rd_member',
    'rd_builder',
    'admin',
    'root',
    'pmo',
    'rd_pmo',
    'plm_admin',
    'plm_engineer',
    'rd_engineer',
    'rd_admin',
    'rd_manager',
    'rd_pm',
    'pdt_manager',
    'qa_engineer',
    'test_engineer',
    'test_lead',
    'lab_engineer',
  ] as const,
  deleteAdmin: ['rd_builder', 'admin', 'root'] as const,
};

const dfmeaControlledOwnerTitles = [
  '研发工程师',
  '研发构建工程师',
  '硬件工程师',
  '结构工程师',
  '测量工程师',
  '嵌入式工程师',
  '软件工程师',
  '测试工程师',
  '测试负责人',
  '质量工程师',
  '防爆工程师',
  'EMC工程师',
  '实验室工程师',
  'PLM工程师',
  'PLM管理员',
  'PDT经理',
  '项目经理',
  '研发经理',
  '研发管理员',
  'PMO专员',
  '只读评审角色',
  '系统管理员',
] as const;

/**
 * Controlled role/job-title whitelist for runtime Zero-PII enforcement.
 * Personal names, emails, phones, and Feishu personal IDs are strictly rejected.
 */
export const DFMEA_CONTROLLED_OWNER_ROLES = dfmeaControlledOwnerTitles;
export type DfmeaControlledOwnerRole = (typeof DFMEA_CONTROLLED_OWNER_ROLES)[number];

/**
 * Tightened RBAC Role Matrix (DB-backed fail-closed):
 * - Read: strictly authorized R&D / review / management roles (no arbitrary unknown roles).
 * - Write: includes live Feishu OIDC roles `rd_member`, `rd_builder`, `admin`, `pmo`, `plm_admin`.
 * - Delete: strictly restricted to `rd_builder`, `admin`, `root`.
 */
export const DFMEA_LAB_READ_ROLES = dfmeaLabPolicy.read;

export const DFMEA_LAB_WRITE_ROLES = dfmeaLabPolicy.write;

export const DFMEA_LAB_DELETE_ADMIN_ROLES = dfmeaLabPolicy.deleteAdmin;

// ==================== Project Reference Contract ====================

export interface DfmeaProjectOption {
  id: number;
  work_item_id: string;
  name: string;
}

// ==================== DFMEA Contracts ====================

export interface DfmeaItemRecord {
  id: number;
  dfmea_code: string;
  project_id: number | null;
  product_sap_code: string;
  subsystem: DfmeaSubsystem;
  function_desc: string;
  failure_mode: string;
  failure_effect: string;
  failure_cause: string;
  severity_s: number;
  occurrence_o: number;
  detection_d: number;
  rpn_initial: number;
  recommended_action: string;
  owner_name: DfmeaControlledOwnerRole;
  post_s: number | null;
  post_o: number | null;
  post_d: number | null;
  rpn_residual: number | null;
  status: DfmeaStatus;
  linked_task_id: number | null;
  lock_version: number;
  created_by_user_id: number | null;
  created_by_name: string;
  updated_by_user_id: number | null;
  updated_by_name: string;
  created_at: string;
  updated_at: string;
  /** Computed convenience flag: rpn_initial >= 100 or severity_s >= 9 */
  is_high_risk: boolean;
}

export interface DfmeaListFilter {
  q?: string;
  product_sap_code?: string;
  project_id?: number;
  subsystem?: DfmeaSubsystem | 'ALL';
  status?: DfmeaStatus | 'ALL';
  high_risk_only?: boolean;
  min_rpn?: number;
  page?: number;
  pageSize?: number;
}

export interface DfmeaListSummary {
  total: number;
  highRiskCount: number;
  openCount: number;
  actionAssignedCount: number;
  mitigatedCount: number;
  acceptedCount: number;
  maxRpnInitial: number;
}

export interface DfmeaListResponse {
  rows: DfmeaItemRecord[];
  total: number;
  page: number;
  pageSize: number;
  summary: DfmeaListSummary;
}

export interface DfmeaCreateInput {
  dfmea_code?: string;
  project_id?: number | null;
  product_sap_code: string;
  subsystem: DfmeaSubsystem;
  function_desc: string;
  failure_mode: string;
  failure_effect: string;
  failure_cause: string;
  severity_s: number;
  occurrence_o: number;
  detection_d: number;
  recommended_action?: string;
  owner_name?: DfmeaControlledOwnerRole;
  post_s?: number | null;
  post_o?: number | null;
  post_d?: number | null;
  status?: DfmeaStatus;
}

export interface DfmeaUpdateInput {
  id: number;
  expected_lock_version: number;
  project_id?: number | null;
  product_sap_code?: string;
  subsystem?: DfmeaSubsystem;
  function_desc?: string;
  failure_mode?: string;
  failure_effect?: string;
  failure_cause?: string;
  severity_s?: number;
  occurrence_o?: number;
  detection_d?: number;
  recommended_action?: string;
  owner_name?: DfmeaControlledOwnerRole;
  post_s?: number | null;
  post_o?: number | null;
  post_d?: number | null;
  status?: DfmeaStatus;
}

export interface DfmeaDeleteInput {
  id: number;
  expected_lock_version: number;
}

export interface DfmeaConvertToTaskInput {
  id: number;
  expected_lock_version: number;
  /** Real rd_projects.id (number) or rd_projects.work_item_id (string) */
  project_id?: number | string;
  phase?: string;
  priority?: 'P0' | 'P1' | 'P2';
  owner_role?: DfmeaControlledOwnerRole;
  assignee_name?: DfmeaControlledOwnerRole;
  planned_start?: string | null;
  planned_end?: string | null;
}

export interface DfmeaConvertedTaskSummary {
  id: number;
  task_code: string;
  project_id: string;
  phase: string;
  title: string;
  task_type: string;
  priority: 'P0' | 'P1' | 'P2';
  status: string;
  owner_role: string;
  assignee_name: string;
}

export interface DfmeaConvertToTaskResult {
  dfmea: DfmeaItemRecord;
  task: DfmeaConvertedTaskSummary;
}

// ==================== Lab Test Metrics Contracts ====================

export interface LabMetricItem {
  key: string;
  label: string;
  targetSpec: string;
  measuredValue: string;
  unit: string;
  margin: string;
  passed: boolean;
}

/**
 * Template preset definition item: ONLY carries metric definition & target limit;
 * measuredValue/margin are empty and passed is null so templates can never be saved as real test results.
 */
export interface LabMetricTemplateItem {
  key: string;
  label: string;
  targetSpec: string;
  measuredValue: '';
  unit: string;
  margin: '';
  passed: null;
}

export interface LabMetricDraftItem {
  key: string;
  label: string;
  targetSpec: string;
  measuredValue: string;
  unit: string;
  margin: string;
  passed: boolean | null;
}

export interface LabMetricTemplatePreset {
  domain: LabTestDomain;
  domainLabel: string;
  defaultStandard: string;
  description: string;
  metrics: LabMetricTemplateItem[];
}

export interface LabTestMetricRecord {
  id: number;
  report_code: string;
  product_sap_code: string;
  project_id: number | null;
  test_domain: LabTestDomain;
  test_standard: string;
  hw_rev: string;
  fw_version: string;
  metrics_json: LabMetricItem[];
  overall_result: LabOverallResult;
  vault_file_id: number | null;
  tested_at: string;
  lab_name: string;
  lock_version: number;
  created_by_user_id: number | null;
  created_by_name: string;
  updated_by_user_id: number | null;
  updated_by_name: string;
  created_at: string;
  updated_at: string;
}

export interface LabTestMetricListFilter {
  q?: string;
  product_sap_code?: string;
  project_id?: number;
  test_domain?: LabTestDomain | 'ALL';
  test_standard?: string;
  hw_rev?: string;
  overall_result?: LabOverallResult | 'ALL';
  page?: number;
  pageSize?: number;
}

export interface LabTestMetricListResponse {
  rows: LabTestMetricRecord[];
  total: number;
  page: number;
  pageSize: number;
  countsByDomain: Record<LabTestDomain, number>;
  countsByResult: Record<LabOverallResult, number>;
}

export interface LabTestMetricCreateInput {
  report_code?: string;
  product_sap_code: string;
  project_id?: number | null;
  test_domain: LabTestDomain;
  test_standard: string;
  hw_rev: string;
  fw_version?: string;
  metrics_json: LabMetricItem[];
  overall_result: LabOverallResult;
  vault_file_id?: number | null;
  /** Explicit test date (YYYY-MM-DD or ISO-8601) — required; server never backfills current time */
  tested_at: string;
  lab_name?: string;
}

export interface LabTestMetricUpdateInput {
  id: number;
  expected_lock_version: number;
  product_sap_code?: string;
  project_id?: number | null;
  test_domain?: LabTestDomain;
  test_standard?: string;
  hw_rev?: string;
  fw_version?: string;
  metrics_json?: LabMetricItem[];
  overall_result?: LabOverallResult;
  vault_file_id?: number | null;
  tested_at?: string;
  lab_name?: string;
}

export interface LabTestMetricDeleteInput {
  id: number;
  expected_lock_version: number;
}

export interface LabMetricTrendPoint {
  report_id: number;
  report_code: string;
  hw_rev: string;
  fw_version: string;
  tested_at: string;
  measuredValue: string;
  unit: string;
  numericValue: number | null;
  normalizedValue: number | null;
  normalizedUnit: string | null;
  targetSpec: string;
  margin: string;
  numericMargin: number | null;
  passed: boolean;
}

export interface LabMetricTrendSeries {
  group_key: string;
  test_domain: LabTestDomain;
  test_standard: string;
  key: string;
  label: string;
  unit: string;
  targetSpec: string;
  points: LabMetricTrendPoint[];
  comparable: boolean;
  comparable_rev_count: number;
  /** True when targetSpec/limit changed across compared hardware revisions (blocks improved=true) */
  limit_changed: boolean;
  delta: number | null;
  deltaSummary: string;
  improved: boolean | null;
}

export interface LabMetricsCompareFilter {
  product_sap_code: string;
  test_domain?: LabTestDomain;
  hw_revs?: string[];
}

export interface LabMetricsCompareResponse {
  product_sap_code: string;
  test_domain: LabTestDomain | null;
  hw_revs: string[];
  reports: LabTestMetricRecord[];
  series: LabMetricTrendSeries[];
}
