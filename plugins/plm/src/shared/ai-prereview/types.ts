import { z } from 'zod';

/**
 * Wave 3C Lane H — SoundWorkbench AI Pre-Review & One-Page Executive Brief Engine.
 * Shared domain contracts, stage code definitions, RBAC role allowlists, and Zod schemas.
 */

export const PG_BIGINT_MAX = 9223372036854775807n;

export const AI_PREREVIEW_STAGE_CODES = [
  'node_1_13', 'node_2_17', 'node_3_10', 'node_3_22',
  'node_4_9', 'node_4_17', 'node_5_24', 'node_6_15',
] as const;

export type ReviewNodeKey = (typeof AI_PREREVIEW_STAGE_CODES)[number];

export const REVIEW_THRESHOLDS: Record<ReviewNodeKey, number> = {
  node_1_13: 4, node_2_17: 5, node_3_10: 2, node_3_22: 7,
  node_4_9: 2, node_4_17: 3, node_5_24: 5, node_6_15: 3,
};

export function isReviewNodeKey(value: string): value is ReviewNodeKey {
  return Object.hasOwn(REVIEW_THRESHOLDS, value);
}

const LEGACY_STAGES = [
  'CDCP',
  'PDCP',
  'TR1',
  'TR2',
  'TR3',
  'TR4',
  'TR4A',
  'TR5',
  'TR6',
  'GA',
] as const;

export type LegacyStageCode = (typeof LEGACY_STAGES)[number];
export type AiPrereviewStageCode = ReviewNodeKey | LegacyStageCode;

const LEGACY_NODE: Record<LegacyStageCode, ReviewNodeKey> = {
  CDCP: 'node_2_17', TR1: 'node_2_17', TR2: 'node_3_10', PDCP: 'node_3_22',
  TR3: 'node_4_9', TR4: 'node_4_17', TR4A: 'node_4_17', TR5: 'node_5_24',
  TR6: 'node_6_15', GA: 'node_6_15',
};

export function reviewNodeFor(stage: AiPrereviewStageCode): ReviewNodeKey {
  return isReviewNodeKey(stage) ? stage : LEGACY_NODE[stage];
}

export const AI_PREREVIEW_STAGE_LABELS: Record<AiPrereviewStageCode, string> = {
  node_1_13: '1.13 市场立项（任务书评审）',
  node_2_17: '2.17 方案立项（市场评审）',
  node_3_10: '3.10 产品总设计方案评审',
  node_3_22: '3.22 研发立项（计划决策评审）',
  node_4_9: '4.9 详设方案评审',
  node_4_17: '4.17 验证立项（研发决策评审）',
  node_5_24: '5.24 研发交付评审',
  node_6_15: '6.15 推广立项（发布决策评审）',
  CDCP: 'CDCP 概念决策评审',
  TR1: 'TR1 需求与概念评审',
  TR2: 'TR2 总体设计方案评审',
  PDCP: 'PDCP 计划与研发决策评审',
  TR3: 'TR3 详细设计方案评审',
  TR4: 'TR4 EVT 工程样机评审',
  TR4A: 'TR4A 初始样机验证评审',
  TR5: 'TR5 DVT 研发交付评审',
  TR6: 'TR6 PVT 小批试产评审',
  GA: 'GA 量产发布评审',
};

export const REVIEW_NODE_OPTIONS = AI_PREREVIEW_STAGE_CODES.map(value => ({
  value, label: AI_PREREVIEW_STAGE_LABELS[value],
}));

export const AI_PREREVIEW_RUN_MODES = ['deterministic_audit', 'ai_assisted'] as const;
export type AiPrereviewRunMode = (typeof AI_PREREVIEW_RUN_MODES)[number];

export const AI_PREREVIEW_RUN_MODE_LABELS: Record<AiPrereviewRunMode, string> = {
  deterministic_audit: '规则硬审计（零幻觉实查）',
  ai_assisted: 'AI 辅助预审（带全量溯源）',
};

export const AI_PREREVIEW_VERDICTS = ['ready', 'conditional_pass', 'veto_blocked', 'failed', 'pending'] as const;
export type AiPrereviewVerdict = (typeof AI_PREREVIEW_VERDICTS)[number];

export const AI_PREREVIEW_VERDICT_LABELS: Record<AiPrereviewVerdict, string> = {
  ready: '预审通过',
  failed: '评审不通过',
  pending: '待补核验',
  conditional_pass: '有条件通过',
  veto_blocked: '一票否决不通过',
};

export const AI_PREREVIEW_FINDING_SEVERITIES = ['veto', 'critical', 'warning', 'info'] as const;
export type AiPrereviewFindingSeverity = (typeof AI_PREREVIEW_FINDING_SEVERITIES)[number];

export const AI_PREREVIEW_FINDING_STATUSES = [
  'pass',
  'na',
  'fail',
  'warning',
  'pending',
  'empty_table',
  'no_match',
  'unavailable',
  'unlinked_project',
] as const;
export type AiPrereviewFindingStatus = (typeof AI_PREREVIEW_FINDING_STATUSES)[number];

export const AI_PREREVIEW_EVIDENCE_STATUSES = [
  'verified',
  'partial',
  'empty_table',
  'no_match',
  'unlinked_project',
  'unavailable',
  'not_retained',
] as const;
export type AiPrereviewEvidenceStatus = (typeof AI_PREREVIEW_EVIDENCE_STATUSES)[number];

export const AI_PREREVIEW_DIAGNOSTIC_FLAGS = [
  'TABLE_EMPTY',
  'TABLE_MISSING',
  'TABLE_UNREGISTERED',
  'QUERY_ERROR',
  'NO_MATCH',
  'NOT_SEEDED',
  'STAGE_MISMATCH',
  'TEMPLATE_UNAVAILABLE',
  'EVIDENCE_TRUNCATED',
  'UNLINKED_PROJECT',
  'MISSING_DELIVERABLE',
  'KIND_MISMATCH',
  'DUPLICATE_CONFLICT',
  'NOT_RETAINED',
] as const;
export type AiPrereviewDiagnosticFlag = (typeof AI_PREREVIEW_DIAGNOSTIC_FLAGS)[number];

export const AI_PREREVIEW_DIMENSION_KEYS = [
  'deliverables',
  'prereview_checklists',
  'issues_defects',
  'changes_substitutes',
  'certs_compat',
  'workflow_nodes',
] as const;
export type AiPrereviewDimensionKey = (typeof AI_PREREVIEW_DIMENSION_KEYS)[number];

export const AI_PREREVIEW_DIMENSION_LABELS: Record<AiPrereviewDimensionKey, string> = {
  deliverables: '阶段交付件齐套度',
  prereview_checklists: 'PMO 预评审准则与一票否决',
  issues_defects: '阻塞级问题与 DVT 缺陷',
  changes_substitutes: '工程变更与防护禁替拦截',
  certs_compat: '认证有效期与软硬配套',
  workflow_nodes: '项目节点超期核验',
};

export const AI_PREREVIEW_RUN_ROLES = [
  'root',
  'admin',
  'rd_admin',
  'rd_manager',
  'rd_pm',
  'rd_pmo',
  'pmo',
  'PMO',
  'pdt_manager',
  'PDT经理',
  'LPDT',
  'TR评审专家',
  'rd_engineer',
  'rd_builder',
  'rd_member',
  'plm_admin',
  'plm_engineer',
  'qa_lead',
  'quality_admin',
  'member',
  '研发工程师',
  '产品经理',
  '测试负责人',
  '硬件工程师',
  '结构工程师',
  '嵌入式工程师',
] as const;

export const AI_PREREVIEW_READ_ROLES = [
  ...AI_PREREVIEW_RUN_ROLES,
  'viewer',
  'readonly',
  'rd_viewer',
  'planning_lead',
  'rd_lead',
  'procurement_admin',
  'compliance_admin',
  'avl_admin',
  'mcp_readonly',
] as const;

export type SafeBigIntId = number | string;

export interface AiPrereviewFinding {
  findingId: string;
  dimension: AiPrereviewDimensionKey;
  title: string;
  severity: AiPrereviewFindingSeverity;
  status: AiPrereviewFindingStatus;
  isVeto: boolean;
  evidenceStatus: AiPrereviewEvidenceStatus;
  sourceTable: string;
  sourceId: string;
  sourceRecordId?: string | null;
  diagnosticFlag?: AiPrereviewDiagnosticFlag | null;
  evidenceSummary: string;
  ownerRole?: string;
  recommendedAction?: string;
  deductionPoints?: number;
}

export interface AiPrereviewVetoItem {
  itemKey: string;
  stage: string;
  title: string;
  verdict: 'pass' | 'na' | 'fail' | 'conditional_pass' | 'pending' | 'not_seeded' | 'not_retained';
  passed: boolean;
  applicableToStage: boolean;
  sourceTable: string;
  sourceId: string;
  sourceRecordId?: string | null;
  diagnosticFlag?: AiPrereviewDiagnosticFlag | null;
  evidenceSummary: string;
  checkedByRole?: string | null;
}

export interface AiPrereviewDimensionSummary {
  dimension: AiPrereviewDimensionKey;
  label: string;
  sourceTables: string[];
  evidenceStatus: AiPrereviewEvidenceStatus;
  totalChecked: number;
  passedCount: number;
  failedCount: number;
  warningCount: number;
  summary: string;
}

export interface AiPrereviewSnapshotPayload {
  schemaVersion: 1;
  projectName: string;
  projectSource: 'native' | 'meegle';
  dimensions: AiPrereviewDimensionSummary[];
  vetoItems: AiPrereviewVetoItem[];
  topRisks: AiPrereviewFinding[];
  recommendedActions: string[];
  sourceKind?: 'ipd_review_findings';
  reviewRunId?: string;
  reviewSummaryMarkdown?: string;
}

export interface AiPrereviewProjectOption {
  id: SafeBigIntId | null;
  project_code: string;
  name: string;
  source?: 'native' | 'meegle';
  stage?: string;
  line_name?: string;
  planning_product_code?: string | null;
}

export interface AiPrereviewRunRecord {
  id: SafeBigIntId;
  project_id: SafeBigIntId | null;
  project_code: string;
  project_name?: string;
  stage_code: AiPrereviewStageCode;
  run_mode: AiPrereviewRunMode;
  overall_verdict: AiPrereviewVerdict;
  readiness_score: number;
  veto_fail_count: number;
  mandatory_missing_count: number;
  findings_json: AiPrereviewFinding[];
  snapshot_json?: AiPrereviewSnapshotPayload | null;
  brief_markdown: string;
  /** Internal audit user ID stays in DB storage; omitted from executive brief API responses. */
  actor_user_id?: SafeBigIntId | null;
  actor_name: string;
  created_at: string;
}

export interface AiPrereviewRunResponse {
  run: AiPrereviewRunRecord;
  briefMarkdown: string;
  briefSafeText: string;
  briefCsv: string;
  dimensions: AiPrereviewDimensionSummary[];
  vetoItems: AiPrereviewVetoItem[];
  topRisks: AiPrereviewFinding[];
  recommendedActions: string[];
  snapshotStatus?: 'persisted' | 'not_retained';
  replayed?: boolean;
}

export interface AiPrereviewHistoryFilter {
  project_id?: SafeBigIntId;
  project_code?: string;
  stage_code?: AiPrereviewStageCode | 'ALL';
  overall_verdict?: AiPrereviewVerdict | 'ALL';
  limit?: number;
  offset?: number;
}

export interface AiPrereviewHistoryResponse {
  rows: AiPrereviewRunRecord[];
  total: number;
  projects: AiPrereviewProjectOption[];
}

export interface AiPrereviewBriefResponse {
  run: AiPrereviewRunRecord;
  briefMarkdown: string;
  briefSafeText: string;
  briefCsv: string;
  dimensions: AiPrereviewDimensionSummary[];
  vetoItems: AiPrereviewVetoItem[];
  topRisks: AiPrereviewFinding[];
  recommendedActions: string[];
  snapshotStatus: 'persisted' | 'not_retained';
}

const SafeProjectIdSchema = z.union([
  z
    .number()
    .refine(
      (n) => Number.isSafeInteger(n) && n > 0,
      'project_id 数值超出安全整数范围或非正整数，超 53 位 BIGINT 请以十进制字符串传入',
    ),
  z
    .string()
    .trim()
    .min(1)
    .max(120)
    .refine((s) => {
      if (!/^\d+$/.test(s)) return true;
      try {
        const bi = BigInt(s);
        return bi >= 1n && bi <= PG_BIGINT_MAX;
      } catch {
        return false;
      }
    }, 'project_id 超出 PostgreSQL BIGINT 正整数范围 (1..9223372036854775807)'),
]);

export const AiPrereviewRunInputSchema = z
  .object({
    project_id: SafeProjectIdSchema.optional(),
    project_code: z.string().trim().min(1).max(120).optional(),
    stage_code: z.enum([...AI_PREREVIEW_STAGE_CODES, ...LEGACY_STAGES]).optional(),
    nodeKey: z.enum(AI_PREREVIEW_STAGE_CODES).optional(),
    run_mode: z.enum(AI_PREREVIEW_RUN_MODES).optional().default('deterministic_audit'),
    idempotency_key: z.string().trim().min(1).max(120).optional(),
  })
  .refine(data => !!(data.stage_code || data.nodeKey) &&
    (!data.stage_code || !data.nodeKey || reviewNodeFor(data.stage_code) === data.nodeKey),
    '请选择唯一的评审节点')
  .refine(
    (data) =>
      data.project_id !== undefined ||
      (data.project_code !== undefined && data.project_code.length > 0),
    {
      message: '请指定有效的项目 ID（project_id）或项目编号（project_code）',
      path: ['project_id'],
    },
  )
  .transform(({ nodeKey, ...input }) => ({ ...input, stage_code: nodeKey ?? input.stage_code! }));

export type AiPrereviewRunInput = z.input<typeof AiPrereviewRunInputSchema>;
export type ParsedAiPrereviewRunInput = z.output<typeof AiPrereviewRunInputSchema>;
