import { COVERAGE_LABELS, type TestCoverageStatus } from '../../shared/testCoverage';
export { TEST_COVERAGE_STATUSES, CLOSED_ISSUE_RETEST_STATUSES, type TestCoverageStatus } from '../../shared/testCoverage';
import { z } from 'zod';
import { attachmentIdsSchema } from '../../shared/ipd-ops/collaboration';
import { IPD_ISSUE_SEVERITIES, isValidCalendarDate } from '../../shared/ipd-ops/types';

// ==================== Domain Enums & Constants ====================

export const TEST_CASE_TYPES = [
  'functional',
  'regression',
  'firmware_regression',
  'hardware',
  'emc',
  'exproof',
  'reliability',
] as const;
export type TestCaseType = (typeof TEST_CASE_TYPES)[number];

export const TEST_CASE_PRIORITIES = ['P0', 'P1', 'P2', 'P3'] as const;
export type TestCasePriority = (typeof TEST_CASE_PRIORITIES)[number];

export const TEST_CASE_STATUSES = ['active', 'draft', 'deprecated'] as const;
export type TestCaseStatus = (typeof TEST_CASE_STATUSES)[number];

export const TEST_PLAN_STAGES = ['EVT', 'DVT', 'PVT', '回归', '认证', '其他'] as const;
export type TestPlanStage = (typeof TEST_PLAN_STAGES)[number];

export const TEST_PLAN_STATUSES = ['draft', 'running', 'completed', 'cancelled', 'archived'] as const;
export type TestPlanStatus = (typeof TEST_PLAN_STATUSES)[number];

export const TEST_RUN_RESULTS = [
  'untested',
  'pass',
  'fail',
  'blocked',
  'retest_needed',
] as const;
export type TestRunResult = (typeof TEST_RUN_RESULTS)[number];

// ==================== Shared Field Schemas ====================

const IsoDateStringSchema = z
  .string()
  .trim()
  .refine(isValidCalendarDate, '日期必须为有效的 YYYY-MM-DD 公历日期');

const OptionalDateSchema = z
  .union([IsoDateStringSchema, z.literal(''), z.null()])
  .optional()
  .transform((val) => (val === '' || val === undefined ? null : val));

const PartialDateSchema = z
  .union([IsoDateStringSchema, z.literal(''), z.null()])
  .optional()
  .transform((val) => (val === undefined ? undefined : val === '' ? null : val));

const OptionalNullableTrimmedString = (max: number) =>
  z
    .union([z.string().trim().max(max), z.null()])
    .optional()
    .transform((val) => (val === '' || val === undefined ? null : val));

const PartialNullableTrimmedString = (max: number) =>
  z
    .union([z.string().trim().max(max), z.null()])
    .optional()
    .transform((val) => (val === undefined ? undefined : val === '' ? null : val));

const limits = {
  minValue: z.number().finite().optional(),
  maxValue: z.number().finite().optional(),
  unit: z.string().trim().max(32).optional(),
};
const ordered = ({ minValue, maxValue }: { minValue?: number; maxValue?: number }) =>
  minValue == null || maxValue == null || minValue <= maxValue;

export const TestCaseStepSchema = z
  .object({
    ...limits,
    step: z.string().trim().min(1).max(1000),
    expected: z.string().trim().max(1000).default(''),
  })
  .strict().refine(ordered, '下限不能大于上限');

export const StepResultSchema = z.object({
  ...limits,
  stepIndex: z.number().int().min(0).max(99),
  measuredValue: z.number().finite().nullable().optional(),
  note: z.string().trim().max(1000).optional(),
}).strict().refine(ordered, '下限不能大于上限');
export type StepReading = z.infer<typeof StepResultSchema>;
export type StepResult = StepReading & { autoVerdict: 'pass' | 'fail' | 'na'; deviation: number | null };

export type TestCaseStep = z.infer<typeof TestCaseStepSchema>;

const LinkedReqIdItemSchema = z
  .union([z.string().trim().min(1).max(128), z.number().int().positive()])
  .transform((v) => String(v).trim());

// ==================== Input Schemas ====================

export const TestSuiteCreateSchema = z
  .object({
    suiteCode: z.string().trim().min(2).max(64).optional(),
    parentId: z.number().int().positive().nullable().optional(),
    name: z.string().trim().min(1).max(200),
    productLine: z.string().trim().max(128).default(''),
    standardTag: z.string().trim().max(64).default(''),
    sortOrder: z.number().int().min(-10000).max(100000).default(0),
  })
  .strict();

export type TestSuiteCreateInput = z.input<typeof TestSuiteCreateSchema>;

export const TestSuiteUpdateSchema = z
  .object({
    id: z.number().int().positive().optional(),
    parentId: z.number().int().positive().nullable().optional(),
    name: z.string().trim().min(1).max(200).optional(),
    productLine: z.string().trim().max(128).optional(),
    standardTag: z.string().trim().max(64).optional(),
    sortOrder: z.number().int().min(-10000).max(100000).optional(),
  })
  .strict();

export type TestSuiteUpdateInput = z.input<typeof TestSuiteUpdateSchema>;

export const TestCaseCreateSchema = z
  .object({
    projectId: PartialNullableTrimmedString(128),
    caseCode: z.string().trim().min(2).max(64).optional(),
    suiteId: z.number().int().positive().nullable().optional(),
    title: z.string().trim().min(1).max(255),
    caseType: z.enum(TEST_CASE_TYPES).default('functional'),
    priority: z.enum(TEST_CASE_PRIORITIES).default('P1'),
    status: z.enum(TEST_CASE_STATUSES).default('active'),
    preconditions: z.string().trim().max(4000).default(''),
    steps: z.array(TestCaseStepSchema).max(100).optional(),
    stepsJson: z.array(TestCaseStepSchema).max(100).optional(),
    linkedReqIds: z.array(LinkedReqIdItemSchema).max(100).default([]),
    ownerRole: z.string().trim().max(128).default('测试工程师'),
  })
  .strict();

export type TestCaseCreateInput = z.input<typeof TestCaseCreateSchema>;

export const TestCaseUpdateSchema = z
  .object({
    projectId: PartialNullableTrimmedString(128),
    id: z.number().int().positive().optional(),
    suiteId: z.number().int().positive().nullable().optional(),
    title: z.string().trim().min(1).max(255).optional(),
    caseType: z.enum(TEST_CASE_TYPES).optional(),
    priority: z.enum(TEST_CASE_PRIORITIES).optional(),
    status: z.enum(TEST_CASE_STATUSES).optional(),
    preconditions: z.string().trim().max(4000).optional(),
    steps: z.array(TestCaseStepSchema).max(100).optional(),
    stepsJson: z.array(TestCaseStepSchema).max(100).optional(),
    linkedReqIds: z.array(LinkedReqIdItemSchema).max(100).optional(),
    ownerRole: z.string().trim().max(128).optional(),
    lockVersion: z.number().int().positive().optional(),
    expectedLockVersion: z.number().int().positive().optional(),
  })
  .strict()
  .refine(
    (data) => data.lockVersion !== undefined || data.expectedLockVersion !== undefined,
    '更新测试用例必须提供乐观锁版本 lockVersion',
  );

export type TestCaseUpdateInput = z.input<typeof TestCaseUpdateSchema>;

const positiveId = z.number().int().positive().safe();
const caseIds = z.array(positiveId).min(1).max(500).transform(ids => [...new Set(ids)]);
const versions = {
  hwVersion: z.string().trim().max(64).optional(),
  fwVersion: z.string().trim().max(64).optional(),
  swVersion: z.string().trim().max(64).optional(),
};
const planFields = {
  ...versions,
  ownerUserId: PartialNullableTrimmedString(128),
  ownerName: PartialNullableTrimmedString(128),
};
const locks = { expectedLockVersion: positiveId.optional(), lockVersion: positiveId.optional() };

export const TestCasesBatchMoveSchema = z.object({ caseIds, targetSuiteId: positiveId.nullable() }).strict();
export const TestCasesBatchDeleteSchema = z.object({ caseIds }).strict();
export const TestCasesExportSchema = z.union([
  z.object({ suiteId: positiveId }).strict(),
  z.object({ caseIds }).strict(),
]);
export const TestPlanRoundCreateSchema = z.object({
  planId: positiveId, ...versions, ...locks,
  name: z.string().trim().min(1).max(64).optional(),
  scope: z.enum(['failed_blocked', 'all']).default('failed_blocked'),
  changeNote: z.string().trim().max(4000).default(''),
}).strict();
export const TestPlanArchiveSchema = z.object({
  planId: positiveId, ...locks, restore: z.boolean().default(false),
}).strict();

export const TestPlanCreateSchema = z
  .object({
    planCode: z.string().trim().min(2).max(64).optional(),
    projectId: z.string().trim().max(128).default(''),
    stage: z.enum(TEST_PLAN_STAGES).default('DVT'),
    testType: z.string().trim().min(1).max(64).default('functional'),
    name: z.string().trim().min(1).max(255),
    status: z.enum(TEST_PLAN_STATUSES).default('draft'),
    ownerRole: z.string().trim().max(128).default('测试负责人'),
    ...planFields,
    plannedStart: OptionalDateSchema,
    plannedEnd: OptionalDateSchema,
    reviewGateKey: OptionalNullableTrimmedString(128),
  })
  .strict();

export type TestPlanCreateInput = z.input<typeof TestPlanCreateSchema>;

export const TestPlanUpdateSchema = z
  .object({
    id: z.number().int().positive().optional(),
    projectId: z.string().trim().max(128).optional(),
    stage: z.enum(TEST_PLAN_STAGES).optional(),
    testType: z.string().trim().min(1).max(64).optional(),
    name: z.string().trim().min(1).max(255).optional(),
    status: z.enum(TEST_PLAN_STATUSES).optional(),
    ownerRole: z.string().trim().max(128).optional(),
    ...planFields,
    plannedStart: PartialDateSchema,
    plannedEnd: PartialDateSchema,
    reviewGateKey: PartialNullableTrimmedString(128),
    lockVersion: z.number().int().positive().optional(),
    expectedLockVersion: z.number().int().positive().optional(),
  })
  .strict();

export type TestPlanUpdateInput = z.input<typeof TestPlanUpdateSchema>;

export const TestPlanAddCasesSchema = z
  .object({
    planId: z.number().int().positive(),
    caseIds,
    roundNo: positiveId.optional(),
  })
  .strict();

export type TestPlanAddCasesInput = z.input<typeof TestPlanAddCasesSchema>;

export const TestPlanRunRecordSchema = z
  .object({
    stepResults: z.array(StepResultSchema).max(100).optional(),
    evidenceAttachmentIds: attachmentIdsSchema.optional(),
    runId: z.number().int().positive(),
    result: z.enum(TEST_RUN_RESULTS),
    actualNote: z.string().trim().max(4000).optional(),
    expectedLockVersion: z.number().int().positive().optional(),
    lockVersion: z.number().int().positive().optional(),
  })
  .strict();

export type TestPlanRunRecordInput = z.input<typeof TestPlanRunRecordSchema>;

export const TestPlanRunCreateIssueSchema = z
  .object({
    evidenceAttachmentIds: attachmentIdsSchema.optional(),
    runId: z.number().int().positive(),
    title: z.string().trim().min(1).max(240).optional(),
    severity: z.enum(IPD_ISSUE_SEVERITIES).default('S1'),
    description: z.string().trim().max(3000).optional(),
    reproSteps: z.string().trim().max(3000).optional(),
    assigneeRole: z.string().trim().max(80).optional(),
    productCode: z.string().trim().max(80).optional(),
    sourceType: z.enum(['software_bug', 'hardware_dvt', 'customer_complaint']).optional(),
  })
  .strict();

export type TestPlanRunCreateIssueInput = z.input<typeof TestPlanRunCreateIssueSchema>;

// ==================== Response Records & DTOs ====================

export interface TestSuiteRecord {
  id: number;
  suiteCode: string;
  parentId: number | null;
  name: string;
  productLine: string;
  standardTag: string;
  sortOrder: number;
  createdBy: string;
  caseCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface TestSuiteTreeNode extends TestSuiteRecord {
  totalCaseCount: number;
  children: TestSuiteTreeNode[];
}

export interface TestSuitesListFilter {
  productLine?: string;
  standardTag?: string;
  parentId?: number;
  search?: string;
}

export interface TestSuitesListResponse {
  total: number;
  items: TestSuiteRecord[];
  tree: TestSuiteTreeNode[];
}

export interface TestCaseRecord {
  source: string;
  projectId: string | null;
  id: number;
  caseCode: string;
  suiteId: number | null;
  suiteName: string;
  title: string;
  caseType: TestCaseType;
  priority: TestCasePriority;
  status: TestCaseStatus;
  preconditions: string;
  steps: TestCaseStep[];
  linkedReqIds: string[];
  ownerRole: string;
  lockVersion: number;
  createdBy: string;
  latestResult: TestRunResult | null;
  createdAt: string;
  updatedAt: string;
}

export interface TestCasesListFilter {
  projectId?: string;
  suiteId?: number;
  includeSubSuites?: boolean;
  search?: string;
  priority?: string;
  caseType?: string;
  status?: string;
  reqId?: string;
  page?: number;
  pageSize?: number;
}

export interface TestCasesListResponse {
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  facets: {
    byPriority: Record<TestCasePriority, number>;
    byCaseType: Record<TestCaseType, number>;
    byStatus: Record<TestCaseStatus, number>;
  };
  items: TestCaseRecord[];
}

export interface TestCaseHistoryEntry {
  roundNo: number;
  runId: number;
  planId: number;
  planCode: string;
  planName: string;
  planStage: TestPlanStage;
  planStatus: TestPlanStatus;
  projectId: string;
  result: TestRunResult;
  actualNote: string;
  linkedIssueId: number | null;
  linkedIssueCode: string | null;
  executedBy: string | null;
  executedAt: string | null;
  updatedAt: string;
}

export interface TestCaseHistoryResponse {
  caseId: number;
  caseCode: string;
  caseTitle: string;
  total: number;
  items: TestCaseHistoryEntry[];
}

export interface TestPlanSummaryCounts {
  totalCases: number;
  passCount: number;
  failCount: number;
  blockedCount: number;
  retestCount: number;
  untestedCount: number;
  passRate: number;
  openDefectCount: number;
}

export interface TestPlanRecord extends TestPlanSummaryCounts {
  id: number;
  planCode: string;
  projectId: string;
  stage: TestPlanStage;
  testType: string;
  name: string;
  status: TestPlanStatus;
  ownerRole: string;
  ownerUserId: string | null;
  ownerName: string | null;
  hwVersion: string;
  fwVersion: string;
  swVersion: string;
  archivedAt: string | null;
  archivedPrevStatus: TestPlanStatus | null;
  currentRound: number;
  plannedStart: string | null;
  plannedEnd: string | null;
  reviewGateKey: string | null;
  /** True only when reviewGateKey resolves to one active review gate of the plan's own project. */
  reviewBound: boolean;
  reviewNodeName: string | null;
  lockVersion: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface TestPlansListFilter {
  includeArchived?: boolean;
  projectId?: string;
  testType?: string;
  stage?: string;
  status?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}

export interface TestPlansListResponse {
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  facets: {
    byStatus: Record<TestPlanStatus, number>;
    byStage: Record<TestPlanStage, number>;
  };
  items: TestPlanRecord[];
}

export interface TestPlanRunRecord {
  roundNo: number;
  stepResultsJson: StepResult[];
  evidenceAttachmentIds: (number | string)[];
  id: number;
  planId: number;
  caseId: number;
  caseCode: string;
  caseTitle: string;
  suiteName: string;
  result: TestRunResult;
  actualNote: string;
  linkedIssueId: number | null;
  linkedIssueCode: string | null;
  linkedIssueStatus: string | null;
  linkedIssueSeverity: string | null;
  casePriority: TestCasePriority | null;
  caseType: TestCaseType | null;
  linkedReqIds: string[];
  preconditions: string;
  steps: TestCaseStep[];
  executedBy: string | null;
  executedAt: string | null;
  lockVersion: number;
  createdAt: string;
  updatedAt: string;
}

export interface TestPlanModuleCount {
  suiteName: string;
  total: number;
  passCount: number;
  failCount: number;
  blockedCount: number;
  retestCount: number;
  untestedCount: number;
}

export interface TestPlanRunsListFilter {
  roundNo?: number;
  planId: number;
  suiteName?: string;
  result?: string;
  search?: string;
}

export interface TestPlanRunsListResponse {
  roundNo: number;
  plan: TestPlanRecord;
  summary: TestPlanSummaryCounts;
  moduleCounts: TestPlanModuleCount[];
  total: number;
  items: TestPlanRunRecord[];
  runs: TestPlanRunRecord[];
}

export interface TestRtmLinkedIssue {
  issueId: number;
  issueCode: string;
  status: string;
  severity: string;
}

export interface TestRtmRow {
  reqId: number;
  reqCode: string;
  reqTitle: string;
  projectId: string | null;
  projectName: string | null;
  priority: string;
  reqStatus: string;
  linkedCasesCount: number;
  linkedCaseCodes: string[];
  latestResult: TestRunResult | null;
  linkedIssues: TestRtmLinkedIssue[];
  coverageStatus: TestCoverageStatus;
}

export interface TestCoverageReportResponse {
  projectId: string | null;
  kpis: {
    activePlans: number;
    passedRuns: number;
    totalRuns: number;
    overallPassRate: number;
    linkedRequirementsCount: number;
    linkedRate: number;
    reqCoverageRate: number;
    openTestDefects: number;
  };
  totalRequirements: number;
  linkedCount: number;
  coveredCount: number;
  uncoveredCount: number;
  failingCount: number;
  rows: TestRtmRow[];
  csv?: string;
}

/**
 * Neutralizes spreadsheet formula injection by prefixing values starting with
 * ', =, +, -, @, \t, or \r (ignoring leading UTF-8 BOM) with a leading single quote,
 * then applies RFC 4180 CSV quoting.
 */
export function escapeTestCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const trimmedBom = raw.replace(/^\uFEFF/, '');
  const safe = /^['=+\-@\t\r]/.test(trimmedBom) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

/**
 * Builds a formula-injection-safe UTF-8 CSV report for the Requirement Traceability Matrix (RTM).
 */
export function buildTestCoverageCsv(rows: readonly TestRtmRow[]): string {
  const resultLabels: Record<TestRunResult, string> = {
    pass: '通过', fail: '失败', blocked: '阻塞', untested: '未测', retest_needed: '待复测',
  };
  const headers = [
    '需求编号',
    '需求标题',
    '所属项目',
    '优先级',
    '需求状态',
    '关联用例数',
    '关联用例编号',
    '最新执行结果',
    '关联缺陷编号',
    '覆盖状态',
  ];
  const lines: string[] = [headers.map(escapeTestCsvCell).join(',')];
  for (const row of rows) {
    lines.push(
      [
        row.reqCode,
        row.reqTitle,
        row.projectName ?? row.projectId ?? '',
        row.priority,
        row.reqStatus,
        row.linkedCasesCount,
        row.linkedCaseCodes.join('; '),
        row.latestResult ? resultLabels[row.latestResult] : '未关联',
        row.linkedIssues.map((i) => `${i.issueCode}(${i.status})`).join('; '),
        COVERAGE_LABELS[row.coverageStatus],
      ]
        .map(escapeTestCsvCell)
        .join(','),
    );
  }
  return lines.join('\r\n');
}
