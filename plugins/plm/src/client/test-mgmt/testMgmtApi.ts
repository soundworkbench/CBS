import {
  CLOSED_ISSUE_RETEST_STATUSES, COVERAGE_LABELS, coverageStatusFor, type TestCoverageStatus,
} from '../../shared/testCoverage';
export { TEST_COVERAGE_STATUSES, type TestCoverageStatus } from '../../shared/testCoverage';
import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import { errorText } from '../api/feedback';
import { registerTransport } from '../api/injectAllApiClients';
import { useDictionary } from '../admin-config/runtime';
import { buildAuthHeaders, createWorkbenchActionRequester } from '../part-selector/partSelectorApi';
import { csvCell } from '../plm/csvCell';
import testMgmtCss from './test-mgmt.css?raw';

const TEST_MGMT_STYLE_ID = 'swb-rd-test-mgmt-styles';

export function ensureTestMgmtStyles(): void {
  if (typeof document === 'undefined' || !document.head) return;
  const existing = document.getElementById(TEST_MGMT_STYLE_ID);
  if (existing) {
    if (existing.textContent !== testMgmtCss) existing.textContent = testMgmtCss;
    return;
  }
  const style = document.createElement('style');
  style.id = TEST_MGMT_STYLE_ID;
  style.textContent = testMgmtCss;
  document.head.appendChild(style);
}

export function useTestMgmtStyles(): void {
  useLayoutEffect(() => {
    ensureTestMgmtStyles();
  }, []);
}

export class TestMgmtApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'TestMgmtApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export type TestRunResult = 'pass' | 'fail' | 'block' | 'untested';
export type ServerTestRunResult = 'untested' | 'pass' | 'fail' | 'blocked' | 'retest_needed';
export type TestPriority = 'P0' | 'P1' | 'P2' | 'P3';
export type TestCaseTypeCode =
  | 'functional'
  | 'regression'
  | 'firmware_regression'
  | 'hardware'
  | 'emc'
  | 'exproof'
  | 'reliability';
export type TestPlanStatus = 'draft' | 'in_progress' | 'blocked' | 'completed' | 'cancelled' | 'archived';
export type ServerTestPlanStatus = 'draft' | 'running' | 'completed' | 'cancelled' | 'archived';
export type TestPlanStage = 'EVT' | 'DVT' | 'PVT' | '回归' | '认证' | '其他';
export type TestPlanRoundScope = 'failed_blocked' | 'all';

export interface TestEmployeeOption {
  userId: string | null;
  name: string;
  departmentName?: string;
}

export interface TestCaseStep {
  no: number;
  action: string;
  expected: string;
  minValue?: number;
  maxValue?: number;
  unit?: string;
}

export type TestCaseSource = 'manual' | 'excel_import' | 'ai_adopted' | string;

export interface StepReadingInput {
  stepIndex: number;
  measuredValue?: number | null;
  minValue?: number;
  maxValue?: number;
  unit?: string;
  note?: string;
}

export interface StepResultRecord extends StepReadingInput {
  autoVerdict: 'pass' | 'fail' | 'na';
  deviation: number | null;
}

export interface TestRunEvidenceItem {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  url?: string;
  createdAt?: string;
}

export interface TestRequirementOption {
  id: number | string;
  reqCode: string;
  title: string;
  priority?: string;
  status?: string;
  projectId?: string;
}

export interface TestCaseImportInput {
  filename: string;
  contentBase64: string;
  defaultSuiteId?: number | string | null;
  projectId?: string | null;
  dryRun: boolean;
}

export interface TestCaseImportErrorItem {
  rowNumber: number;
  reason: string;
}

export interface TestCaseImportPreviewRow {
  rowNumber: number;
  valid: boolean;
  title?: string;
  path?: string;
  suiteId?: number | null;
  createSuite?: boolean;
  reason?: string;
}

export interface TestCaseImportResponse {
  dryRun: boolean;
  total: number;
  validCount: number;
  importedCount: number;
  createdSuiteCount?: number;
  errors: TestCaseImportErrorItem[];
  rows: TestCaseImportPreviewRow[];
}

export interface TestCaseAiDraft {
  title: string;
  projectId?: string | null;
  suiteId?: number | null;
  caseType: TestCaseTypeCode;
  priority: TestPriority;
  ownerRole?: string;
  preconditions?: string;
  linkedReqIds: string[];
  steps: Array<{ step: string; expected: string; minValue?: number; maxValue?: number; unit?: string }>;
}

export interface TestCaseAiFinding {
  kind: 'coverage' | 'boundary' | 'recovery' | 'firmware' | 'preconditions' | 'expected' | string;
  severity: 'high' | 'medium' | 'low';
  message: string;
  draft: TestCaseAiDraft;
}

export interface TestCaseAiReviewResponse {
  score: number;
  coverageRate: number;
  summary: {
    requirements: number;
    covered: number;
    cases: number;
    findings: number;
  };
  findings: TestCaseAiFinding[];
}

export interface TestCaseAiAdoptResponse {
  ok: boolean;
  createdCount: number;
  skippedCount: number;
  caseIds: number[];
}

export interface TestPlanFullReportRound {
  id: number | string;
  roundNo: number;
  name: string;
  scope: string;
  changeNote: string;
  hwVersion: string;
  fwVersion: string;
  swVersion: string;
  startedAt: string | null;
  summary: TestPlanStats;
  passRateDelta: number | null;
}

export interface TestPlanFullReportIssue {
  id: number | string;
  issueCode: string;
  title: string;
  status: string;
  severity: string;
}

export interface TestPlanFullReportDeviation extends StepResultRecord {
  runId: number | string;
  caseCode: string;
  roundNo: number;
}

export interface TestPlanFullReportResponse {
  plan: TestPlanRecord;
  rounds: TestPlanFullReportRound[];
  openIssues: TestPlanFullReportIssue[];
  releaseRecommendation: {
    eligible: boolean;
    blockingCount: number;
    unresolvedCount: number;
    threshold: number;
    advice: string;
  };
  deviations: TestPlanFullReportDeviation[];
  signOff: Array<{ role: string; signature: string | null; signedAt: string | null }>;
}

export interface TestSuiteRecord {
  id: number | string;
  suiteCode: string;
  name: string;
  parentId: number | string | null;
  productLine: string;
  standardTag: string;
  description: string;
  caseCount: number;
  sortOrder: number;
  lockVersion?: number;
}

export interface TestSuiteListResponse {
  items: TestSuiteRecord[];
  total: number;
}

export interface TestCaseRecord {
  id: number | string;
  caseCode: string;
  source?: TestCaseSource;
  suiteId: number | string | null;
  suiteName: string;
  title: string;
  priority: TestPriority;
  caseType: TestCaseTypeCode;
  caseTypeLabel: string;
  precondition: string;
  steps: TestCaseStep[];
  linkedReqCodes: string[];
  projectId: string | null;
  status: string;
  updatedAt: string;
  lockVersion?: number;
}

export interface TestCaseListResponse {
  items: TestCaseRecord[];
  total: number;
  page: number;
  pageSize: number;
}

export interface TestCaseHistoryRecord {
  id: number | string;
  planId: number | string;
  planName: string;
  result: TestRunResult;
  retestRequired: boolean;
  executedBy: string;
  executedAt: string;
  actualNote: string;
  linkedIssueCode: string | null;
}

export interface TestCaseHistoryResponse {
  items: TestCaseHistoryRecord[];
  total: number;
}

export interface TestPlanStats {
  total: number;
  executed: number;
  pass: number;
  fail: number;
  block: number;
  untested: number;
  retest: number;
  passRate: number;
}

export interface TestPlanRecord {
  id: number | string;
  planCode: string;
  name: string;
  projectId: string;
  projectName: string;
  stage: TestPlanStage;
  testType: string;
  ownerUserId?: string | null;
  ownerName: string;
  ownerRole?: string;
  plannedStart?: string | null;
  plannedEnd?: string | null;
  hwVersion?: string;
  fwVersion?: string;
  swVersion?: string;
  archivedAt?: string | null;
  archivedPrevStatus?: TestPlanStatus | null;
  currentRound?: number;
  status: TestPlanStatus;
  targetReviewNode: string;
  /** Server-verified: the target resolves to an active review node of this project. */
  reviewBound: boolean;
  reviewNodeName?: string;
  stats: TestPlanStats;
  updatedAt: string;
  lockVersion?: number;
}

export interface TestPlanRoundDiffItem {
  caseId: number | string;
  caseCode: string;
  from: TestRunResult;
  to: TestRunResult;
}

export interface TestPlanRoundRecord {
  id: number | string;
  planId: number | string;
  roundNo: number;
  name: string;
  scope: TestPlanRoundScope | string;
  changeNote: string;
  hwVersion: string;
  fwVersion: string;
  swVersion: string;
  startedAt: string | null;
  createdBy: string;
  summary: TestPlanStats;
  diff: TestPlanRoundDiffItem[];
}

export interface TestPlanRoundsListResponse {
  planId: number | string;
  currentRound: number;
  total: number;
  items: TestPlanRoundRecord[];
}

export interface TestPlanRoundCreateInput {
  planId: number | string;
  name?: string;
  scope: TestPlanRoundScope;
  hwVersion?: string;
  fwVersion?: string;
  swVersion?: string;
  changeNote?: string;
  expectedLockVersion?: number;
}

export interface TestPlanRoundCreateResponse {
  ok: boolean;
  planId: number | string;
  currentRound: number;
  round: TestPlanRoundRecord;
  copiedCount: number;
  lockVersion: number;
}

export interface ProjectReviewNode {
  nodeKey: string;
  nodeCode: string;
  nodeName: string;
}

export interface TestPlanListResponse {
  items: TestPlanRecord[];
  total: number;
  page: number;
  pageSize: number;
}

export interface TestPlanRunRecord {
  id: number | string;
  planId: number | string;
  roundNo?: number;
  caseId: number | string;
  caseCode: string;
  title: string;
  suiteName: string;
  priority: TestPriority;
  caseType: string;
  linkedReqCodes: string[];
  precondition: string;
  steps: TestCaseStep[];
  stepResults?: StepResultRecord[];
  evidenceAttachmentIds?: string[];
  result: TestRunResult;
  retestRequired: boolean;
  actualNote: string;
  linkedIssueId: number | string | null;
  linkedIssueCode: string | null;
  linkedIssueStatus: string | null;
  executedBy: string;
  executedAt: string;
  lockVersion?: number;
}

export interface TestPlanRunsListResponse {
  roundNo?: number;
  plan?: TestPlanRecord;
  items: TestPlanRunRecord[];
  summary: TestPlanStats;
  total: number;
}

export interface TestCoverageRtmItem {
  reqId: string;
  reqCode: string;
  title: string;
  projectId: string;
  projectName: string;
  linkedCaseCount: number;
  latestResult: TestRunResult | 'retest_needed' | 'uncovered';
  linkedIssues: string[];
  coverageStatus: TestCoverageStatus;
  latestPlanId: number | string | null;
}

export interface TestCoverageKpis {
  activePlans: number;
  totalPlans: number;
  completedPlans: number;
  overallPassRate: number;
  passedRuns: number;
  totalRuns: number;
  reqCoverageRate: number;
  linkedRequirementsCount: number;
  coveredRequirements: number;
  totalRequirements: number;
  openIssuesFromTests: number;
}

export interface TestCoverageReportResponse {
  kpis: TestCoverageKpis;
  rtm: TestCoverageRtmItem[];
  total: number;
}

export interface TestSuiteCreateInput {
  name: string;
  parentId?: number | string | null;
  productLine?: string;
  standardTag?: string;
  description?: string;
}

export interface TestSuiteUpdateInput {
  id: number | string;
  name?: string;
  parentId?: number | string | null;
  productLine?: string;
  standardTag?: string;
}

export interface TestCaseCreateInput {
  projectId?: string | null;
  suiteId?: number | string | null;
  suiteName?: string;
  title: string;
  priority: TestPriority;
  caseType: string;
  precondition?: string;
  steps?: TestCaseStep[];
  linkedReqCodes?: string[];
  ownerRole?: string;
}

export interface TestCaseUpdateInput {
  id: number | string;
  projectId?: string | null;
  suiteId?: number | string | null;
  title?: string;
  priority?: TestPriority;
  caseType?: string;
  precondition?: string;
  steps?: TestCaseStep[];
  linkedReqCodes?: string[];
  expectedLockVersion?: number;
}

export interface TestPlanCreateInput {
  name: string;
  projectId?: string;
  projectName?: string;
  stage?: string;
  testType: string;
  ownerUserId?: string | null;
  ownerName?: string | null;
  plannedStart?: string | null;
  plannedEnd?: string | null;
  hwVersion?: string;
  fwVersion?: string;
  swVersion?: string;
  targetReviewNode?: string;
  status?: TestPlanStatus;
}

export interface TestPlanUpdateInput {
  id: number | string;
  name?: string;
  projectId?: string;
  stage?: string;
  testType?: string;
  ownerUserId?: string | null;
  ownerName?: string | null;
  plannedStart?: string | null;
  plannedEnd?: string | null;
  hwVersion?: string;
  fwVersion?: string;
  swVersion?: string;
  status?: TestPlanStatus;
  targetReviewNode?: string;
  reviewBound?: boolean;
  reviewGateKey?: string | null;
  expectedLockVersion?: number;
}

export interface TestPlanRunRecordInput {
  runId: number | string;
  result: TestRunResult;
  actualNote?: string;
  stepResults?: StepReadingInput[];
  evidenceAttachmentIds?: string[];
  expectedLockVersion?: number;
}

export interface TestPlanRunCreateIssueInput {
  runId: number | string;
  title?: string;
  severity?: string;
  description?: string;
  reproSteps?: string;
  assigneeRole?: string;
  evidenceAttachmentIds?: string[];
}

export interface TestPlanRunCreateIssueResponse {
  run?: TestPlanRunRecord;
  issueId?: number | string | null;
  issueCode: string;
}

export interface TestMgmtApiClient {
  listSuites(filter?: { productLine?: string; search?: string }): Promise<TestSuiteListResponse>;
  createSuite(input: TestSuiteCreateInput): Promise<TestSuiteRecord>;
  updateSuite(input: TestSuiteUpdateInput): Promise<TestSuiteRecord>;
  listCases(filter?: {
    suiteId?: number | string;
    search?: string;
    priority?: string;
    caseType?: string;
    page?: number;
    pageSize?: number;
  }): Promise<TestCaseListResponse>;
  createCase(input: TestCaseCreateInput): Promise<TestCaseRecord>;
  updateCase(input: TestCaseUpdateInput): Promise<TestCaseRecord>;
  getCaseHistory(caseId: number | string): Promise<TestCaseHistoryResponse>;
  listPlans(filter?: {
    includeArchived?: boolean;
    projectId?: string;
    testType?: string;
    status?: string;
    search?: string;
    page?: number;
    pageSize?: number;
  }): Promise<TestPlanListResponse>;
  createPlan(input: TestPlanCreateInput): Promise<TestPlanRecord>;
  updatePlan(input: TestPlanUpdateInput): Promise<TestPlanRecord>;
  listTestPlanRounds(planId: number | string): Promise<TestPlanRoundsListResponse>;
  createTestPlanRound(input: TestPlanRoundCreateInput): Promise<TestPlanRoundCreateResponse>;
  archiveOrRestoreTestPlan(input: {
    planId: number | string;
    restore: boolean;
    expectedLockVersion?: number;
  }): Promise<TestPlanRecord>;
  batchMoveTestCases(input: {
    caseIds: Array<number | string>;
    targetSuiteId: number | string | null;
  }): Promise<{ movedCount: number }>;
  batchDeleteTestCases(input: {
    caseIds: Array<number | string>;
  }): Promise<{ deletedCount: number }>;
  exportTestCasesExcel(input: {
    suiteId?: number | string;
    caseIds?: Array<number | string>;
    filename?: string;
  }): Promise<void>;
  listEmployees(params?: { q?: string; limit?: number }): Promise<TestEmployeeOption[]>;
  listReviewNodes(projectId: string): Promise<ProjectReviewNode[]>;
  addCasesToPlan(input: {
    planId: number | string;
    caseIds: Array<number | string>;
    roundNo?: number;
  }): Promise<{ addedCount: number }>;
  listPlanRuns(filter: {
    planId: number | string;
    roundNo?: number;
    suiteName?: string;
    result?: string;
    search?: string;
  }): Promise<TestPlanRunsListResponse>;
  recordPlanRun(input: TestPlanRunRecordInput): Promise<TestPlanRunRecord>;
  createIssueFromRun(input: TestPlanRunCreateIssueInput): Promise<TestPlanRunCreateIssueResponse>;
  getCoverageReport(filter?: { projectId?: string }): Promise<TestCoverageReportResponse>;
  downloadTestCaseImportTemplate(filename?: string): Promise<void>;
  importTestCases(input: TestCaseImportInput): Promise<TestCaseImportResponse>;
  searchProjectRequirements(params: { projectId?: string; search?: string }): Promise<TestRequirementOption[]>;
  uploadTestRunEvidence(input: {
    runId: number | string;
    filename: string;
    contentBase64: string;
    mimeType?: string;
  }): Promise<TestRunEvidenceItem>;
  listTestRunEvidence(runId: number | string, offset?: number): Promise<TestRunEvidenceItem[]>;
  getTestPlanFullReport(planId: number | string): Promise<TestPlanFullReportResponse>;
  runTestCaseAiReview(input: {
    projectId?: string | null;
    suiteId?: number | string | null;
    planId?: number | string;
  }): Promise<TestCaseAiReviewResponse>;
  adoptTestCaseAiFindings(input: {
    projectId?: string | null;
    suiteId?: number | string | null;
    items: Array<TestCaseAiFinding | TestCaseAiDraft>;
  }): Promise<TestCaseAiAdoptResponse>;
}

// ==================== Labels & Enum Mapping ====================

export const TEST_CASE_TYPE_LABELS: Record<TestCaseTypeCode, string> = {
  functional: '功能测试',
  regression: '软件回归',
  firmware_regression: '固件回归',
  hardware: '硬件测试',
  emc: 'EMC 认证',
  exproof: '防爆与安规',
  reliability: '环境可靠性',
};

export const TEST_CASE_TYPE_OPTIONS: ReadonlyArray<{ value: TestCaseTypeCode; label: string }> = [
  { value: 'functional', label: '功能测试' },
  { value: 'regression', label: '软件回归' },
  { value: 'firmware_regression', label: '固件回归' },
  { value: 'hardware', label: '硬件测试' },
  { value: 'emc', label: 'EMC 认证' },
  { value: 'exproof', label: '防爆与安规' },
  { value: 'reliability', label: '环境可靠性' },
];

export const TEST_PLAN_TYPE_LABELS: Readonly<Record<string, string>> = {
  hardware: '硬件功能',
  firmware: '固件软件',
  firmware_regression: '固件回归',
  software: '软件测试',
  reliability: '环境可靠性',
  certification: '型式认证',
  functional: '功能测试',
  regression: '软件回归',
  emc: 'EMC 认证',
  exproof: '防爆与安规',
  integration: '集成测试',
  system: '系统测试',
  acceptance: '验收测试',
  performance: '性能测试',
  acoustic: '声学测试',
  safety: '安规测试',
  pilot: '量产准出',
  production: '量产准出',
};

export const DEFAULT_TEST_TYPE_CHOICES: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'functional', label: '功能测试' },
  { value: 'regression', label: '软件回归' },
  { value: 'firmware_regression', label: '固件回归' },
  { value: 'hardware', label: '硬件测试' },
  { value: 'emc', label: 'EMC 认证' },
  { value: 'exproof', label: '防爆与安规' },
  { value: 'reliability', label: '环境可靠性' },
];

export function useTestTypeDictionary() {
  const dict = useDictionary('test_type');
  return useMemo(() => {
    const fallback = DEFAULT_TEST_TYPE_CHOICES.map((item) => ({ ...item }));
    return {
      items: dict.items,
      labelOf: (code?: string | null) => {
        const raw = (code ?? '').trim();
        if (!raw) return '—';
        return dict.label(raw, formatTestPlanTypeLabel(raw));
      },
      choices: (previous?: string) => dict.choices(fallback, previous),
    };
  }, [dict]);
}

export function formatTestPlanTypeLabel(testType?: string | null): string {
  const raw = (testType ?? '').trim();
  if (!raw) return '—';
  const mapped = TEST_PLAN_TYPE_LABELS[raw.toLowerCase()];
  return mapped ?? TEST_CASE_TYPE_LABELS[raw as TestCaseTypeCode] ?? raw;
}

export const PLAN_STATUS_LABELS: Record<TestPlanStatus, { label: string; tone: 'quiet' | 'info' | 'warn' | 'ok' | 'danger' }> = {
  draft: { label: '草稿', tone: 'quiet' },
  in_progress: { label: '进行中', tone: 'info' },
  blocked: { label: '阻塞中', tone: 'warn' },
  completed: { label: '已完成', tone: 'ok' },
  cancelled: { label: '已取消', tone: 'danger' },
  archived: { label: '已归档', tone: 'quiet' },
};

export const RUN_RESULT_LABELS: Record<TestRunResult | 'retest_needed' | 'uncovered', { label: string; tone: 'ok' | 'danger' | 'warn' | 'quiet' }> = {
  pass: { label: '通过', tone: 'ok' },
  fail: { label: '失败', tone: 'danger' },
  block: { label: '阻塞', tone: 'warn' },
  untested: { label: '未测', tone: 'quiet' },
  retest_needed: { label: '待复测', tone: 'warn' },
  uncovered: { label: '未关联', tone: 'quiet' },
};

export const COVERAGE_STATUS_LABELS: Record<TestCoverageStatus, { label: string; tone: 'ok' | 'warn' | 'danger' }> = {
  covered: { label: COVERAGE_LABELS.covered, tone: 'ok' },
  pending_retest: { label: COVERAGE_LABELS.pending_retest, tone: 'warn' },
  untested: { label: COVERAGE_LABELS.untested, tone: 'warn' },
  failed: { label: COVERAGE_LABELS.failed, tone: 'danger' },
  uncovered: { label: COVERAGE_LABELS.uncovered, tone: 'danger' },
};

export const PRIORITY_TONE: Record<TestPriority, 'danger' | 'warn' | 'quiet'> = {
  P0: 'danger',
  P1: 'warn',
  P2: 'quiet',
  P3: 'quiet',
};

export const TEST_CASE_SOURCE_LABELS: Record<string, { label: string; tone: 'neutral' | 'info' | 'ok' }> = {
  manual: { label: '手工', tone: 'neutral' },
  excel_import: { label: 'Excel导入', tone: 'info' },
  ai_adopted: { label: 'AI采纳', tone: 'ok' },
};

export function formatTestCaseSource(source?: string | null): { label: string; tone: 'neutral' | 'info' | 'ok' } {
  const key = String(source ?? 'manual').trim().toLowerCase();
  return TEST_CASE_SOURCE_LABELS[key] ?? TEST_CASE_SOURCE_LABELS.manual;
}

export function evaluateStepReading(
  step: { minValue?: number; maxValue?: number; unit?: string },
  measuredValue: number | null | undefined,
): { autoVerdict: 'pass' | 'fail' | 'na'; deviation: number | null } {
  const { minValue, maxValue } = step;
  if (measuredValue == null || !Number.isFinite(measuredValue) || (minValue == null && maxValue == null)) {
    return { autoVerdict: 'na', deviation: null };
  }
  const deviation =
    minValue != null && measuredValue < minValue
      ? Number((measuredValue - minValue).toFixed(4))
      : maxValue != null && measuredValue > maxValue
        ? Number((measuredValue - maxValue).toFixed(4))
        : 0;
  return { autoVerdict: deviation === 0 ? 'pass' : 'fail', deviation };
}

export const DEFAULT_TEST_TYPES = [
  '硬件型式试验',
  '量产准出',
  '软件回归',
  '固件回归',
  '防爆与安规',
  '硬件冒烟',
  '自动化校准',
  '声学性能',
  '环境可靠性',
  '功能测试',
] as const;

export const DEFAULT_STAGES: readonly TestPlanStage[] = ['EVT', 'DVT', 'PVT', '回归', '认证', '其他'];

// ==================== Normalization Helpers ====================

function asRecord(value: unknown): Record<string, any> {
  return value && typeof value === 'object' ? (value as Record<string, any>) : {};
}

function asString(value: unknown, fallback = ''): string {
  if (value === undefined || value === null) return fallback;
  return String(value);
}

function asNumber(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function toPositiveIntOrNull(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

export function normalizeCaseTypeCode(raw: unknown): TestCaseTypeCode {
  const s = String(raw ?? '').trim().toLowerCase();
  if (
    s === 'functional' ||
    s === 'regression' ||
    s === 'firmware_regression' ||
    s === 'hardware' ||
    s === 'emc' ||
    s === 'exproof' ||
    s === 'reliability'
  ) {
    return s;
  }
  if (s.includes('固件') && s.includes('回归')) return 'firmware_regression';
  if (s.includes('回归')) return 'regression';
  if (s.includes('防爆') || s.includes('安规')) return 'exproof';
  if (s.includes('emc') || s.includes('电磁')) return 'emc';
  if (s.includes('可靠') || s.includes('环境') || s.includes('高低温')) return 'reliability';
  if (s.includes('硬件') || s.includes('声学') || s.includes('校准') || s.includes('型式')) return 'hardware';
  return 'functional';
}

export function normalizeStage(raw: unknown): TestPlanStage {
  const s = String(raw ?? '').trim();
  if ((DEFAULT_STAGES as readonly string[]).includes(s)) return s as TestPlanStage;
  if (s === '量产') return 'PVT';
  return 'DVT';
}

export function toServerRunResult(result: TestRunResult): ServerTestRunResult {
  if (result === 'block') return 'blocked';
  return result;
}

export function toServerPlanStatus(status?: TestPlanStatus): ServerTestPlanStatus | undefined {
  if (!status) return undefined;
  if (status === 'in_progress' || status === 'blocked') return 'running';
  if (status === 'completed') return 'completed';
  if (status === 'cancelled') return 'cancelled';
  if (status === 'archived') return 'archived';
  return 'draft';
}

export function normalizeRunResult(raw: unknown): TestRunResult {
  const s = String(raw ?? '').trim().toLowerCase();
  if (s === 'pass' || s === 'passed' || s === '通过') return 'pass';
  if (s === 'fail' || s === 'failed' || s === '失败' || s === 'retest_needed' || s === 'retest') return 'fail';
  if (s === 'block' || s === 'blocked' || s === '阻塞') return 'block';
  return 'untested';
}

export function normalizePriority(raw: unknown): TestPriority {
  const s = String(raw ?? '').trim().toUpperCase();
  if (s === 'P0' || s === 'P1' || s === 'P2' || s === 'P3') return s;
  return 'P1';
}

export function normalizePlanStatus(raw: unknown, blockedCount = 0): TestPlanStatus {
  const s = String(raw ?? '').trim().toLowerCase();
  if (s === 'archived' || s === '已归档') return 'archived';
  if (s === 'cancelled' || s === 'canceled' || s === '已取消') return 'cancelled';
  if (s === 'completed' || s === 'done' || s === 'finished' || s === '已完成') return 'completed';
  if (s === 'blocked' || s === '阻塞中' || s === '已阻塞') return 'blocked';
  if (s === 'draft' || s === 'not_started' || s === '未开始' || s === '草稿') return 'draft';
  if (blockedCount > 0 && (s === 'running' || s === 'in_progress' || s === '进行中')) return 'blocked';
  return 'in_progress';
}

function asOptionalNumber(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

export function normalizeSteps(raw: unknown): TestCaseStep[] {
  let list: unknown[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) list = parsed;
    } catch {
      return raw
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line, index) => ({ no: index + 1, action: line, expected: '' }));
    }
  }
  return list.map((item, idx) => {
    const rec = asRecord(item);
    const minValue = asOptionalNumber(rec.minValue ?? rec.min_value);
    const maxValue = asOptionalNumber(rec.maxValue ?? rec.max_value);
    const unit = asString(rec.unit, '').trim() || undefined;
    return {
      no: asNumber(rec.no ?? rec.stepNo ?? rec.step_no, idx + 1),
      action: asString(rec.step ?? rec.action ?? rec.description, ''),
      expected: asString(rec.expected ?? rec.expectedResult ?? rec.expected_result, ''),
      ...(minValue !== undefined ? { minValue } : {}),
      ...(maxValue !== undefined ? { maxValue } : {}),
      ...(unit ? { unit } : {}),
    };
  });
}

function normalizeStepResults(raw: unknown): StepResultRecord[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item, idx) => {
    const rec = asRecord(item);
    const minValue = asOptionalNumber(rec.minValue ?? rec.min_value);
    const maxValue = asOptionalNumber(rec.maxValue ?? rec.max_value);
    const measuredRaw = rec.measuredValue ?? rec.measured_value;
    const measuredValue = measuredRaw === null || measuredRaw === undefined || measuredRaw === '' ? null : asOptionalNumber(measuredRaw) ?? null;
    const unit = asString(rec.unit, '').trim() || undefined;
    const verdictRaw = String(rec.autoVerdict ?? rec.auto_verdict ?? '').trim().toLowerCase();
    const computed = evaluateStepReading({ minValue, maxValue, unit }, measuredValue);
    const autoVerdict: 'pass' | 'fail' | 'na' =
      verdictRaw === 'pass' || verdictRaw === 'fail' || verdictRaw === 'na' ? verdictRaw : computed.autoVerdict;
    const deviation =
      rec.deviation === null || rec.deviation === undefined ? computed.deviation : asOptionalNumber(rec.deviation) ?? computed.deviation;
    return {
      stepIndex: asNumber(rec.stepIndex ?? rec.step_index, idx),
      measuredValue,
      ...(minValue !== undefined ? { minValue } : {}),
      ...(maxValue !== undefined ? { maxValue } : {}),
      ...(unit ? { unit } : {}),
      ...(asString(rec.note, '').trim() ? { note: asString(rec.note, '').trim() } : {}),
      autoVerdict,
      deviation,
    };
  });
}

function normalizeEvidenceItem(raw: unknown): TestRunEvidenceItem {
  const r = asRecord(raw);
  return {
    id: String(r.id ?? r.attachmentId ?? r.attachment_id ?? ''),
    filename: asString(r.filename ?? r.name ?? r.originalName, '未命名附件'),
    mimeType: asString(r.mimeType ?? r.mime_type, 'application/octet-stream'),
    sizeBytes: asNumber(r.sizeBytes ?? r.size_bytes ?? r.size, 0),
    url: asString(r.url ?? r.downloadUrl ?? r.download_url, '') || undefined,
    createdAt: asString(r.createdAt ?? r.created_at, '').slice(0, 19) || undefined,
  };
}

function normalizeStringArray(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw
      .map((x) => {
        if (x && typeof x === 'object') {
          const rec = x as Record<string, unknown>;
          return String(rec.issueCode ?? rec.issue_code ?? rec.code ?? rec.id ?? '').trim();
        }
        return String(x ?? '').trim();
      })
      .filter(Boolean);
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return normalizeStringArray(parsed);
    } catch {
      return raw.split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean);
    }
  }
  return [];
}

export function computeRunsStats(runs: ReadonlyArray<{ result: TestRunResult; retestRequired?: boolean }>): TestPlanStats {
  const total = runs.length;
  let pass = 0;
  let fail = 0;
  let block = 0;
  let untested = 0;
  let retest = 0;
  for (const r of runs) {
    if (r.retestRequired) retest += 1;
    if (r.result === 'pass') pass += 1;
    else if (r.result === 'fail') fail += 1;
    else if (r.result === 'block') block += 1;
    else untested += 1;
  }
  const executed = total - untested;
  const passRate = total > 0 ? Math.round((pass / total) * 100) : 0;
  return { total, executed, pass, fail, block, untested, retest, passRate };
}

function normalizeSuite(raw: unknown): TestSuiteRecord {
  const r = asRecord(raw);
  return {
    id: r.id ?? r.suiteId ?? r.suite_id ?? '',
    suiteCode: asString(r.suiteCode ?? r.suite_code, ''),
    name: asString(r.name ?? r.title, '未命名目录'),
    parentId: r.parentId ?? r.parent_id ?? null,
    productLine: asString(r.productLine ?? r.product_line, ''),
    standardTag: asString(r.standardTag ?? r.standard_tag ?? r.description, ''),
    description: asString(r.description ?? r.standardTag ?? r.standard_tag, ''),
    caseCount: asNumber(r.caseCount ?? r.case_count ?? r.totalCaseCount, 0),
    sortOrder: asNumber(r.sortOrder ?? r.sort_order, 0),
    lockVersion: r.lockVersion ?? r.lock_version,
  };
}

function normalizeCase(raw: unknown): TestCaseRecord {
  const r = asRecord(raw);
  const linked = normalizeStringArray(
    r.linkedReqIds ?? r.linked_req_ids ?? r.linkedReqCodes ?? r.linked_req_codes ?? r.reqCodes ?? r.reqId ?? r.req_code,
  );
  const code = normalizeCaseTypeCode(r.caseType ?? r.case_type ?? r.type);
  const rawTypeLabel = asString(r.caseType ?? r.case_type ?? r.type, '');
  const caseTypeLabel = TEST_CASE_TYPE_LABELS[code] || rawTypeLabel || '功能测试';
  return {
    id: r.id ?? r.caseId ?? r.case_id ?? '',
    caseCode: asString(r.caseCode ?? r.case_code ?? r.code, String(r.id ?? '')),
    source: asString(r.source, 'manual'),
    suiteId: r.suiteId ?? r.suite_id ?? null,
    suiteName: asString(r.suiteName ?? r.suite_name ?? r.dir ?? r.module, '未分组'),
    title: asString(r.title ?? r.name, ''),
    priority: normalizePriority(r.priority),
    caseType: code,
    caseTypeLabel,
    precondition: asString(r.preconditions ?? r.precondition, ''),
    steps: normalizeSteps(r.steps ?? r.stepsJson),
    linkedReqCodes: linked,
    projectId: r.projectId ?? r.project_id ?? null,
    status: asString(r.status, 'active'),
    updatedAt: asString(r.updatedAt ?? r.updated_at, '').slice(0, 10),
    lockVersion: r.lockVersion ?? r.lock_version,
  };
}

function normalizePlan(raw: unknown): TestPlanRecord {
  const r = asRecord(raw);
  const st = asRecord(r.stats ?? r.summary);
  const total = asNumber(st.total ?? st.totalCases ?? r.totalCases ?? r.total_cases ?? r.caseCount ?? r.case_count, 0);
  const pass = asNumber(st.pass ?? st.passCount ?? st.passed ?? r.passCount ?? r.pass_count ?? r.passedCount ?? r.passed_count, 0);
  const fail = asNumber(st.fail ?? st.failCount ?? st.failed ?? r.failCount ?? r.fail_count ?? r.failedCount ?? r.failed_count, 0);
  const block = asNumber(st.block ?? st.blockedCount ?? st.blocked ?? r.blockedCount ?? r.blockCount ?? r.block_count ?? r.blocked_count, 0);
  const retest = asNumber(st.retest ?? st.retestCount ?? r.retestCount ?? r.retest_count, 0);
  const untestedRaw = st.untested ?? st.untestedCount ?? r.untestedCount ?? r.untested_count;
  const untested = untestedRaw !== undefined ? asNumber(untestedRaw, 0) : Math.max(0, total - pass - fail - block - retest);
  const executed = asNumber(st.executed ?? r.executedCount ?? r.executed_count, Math.max(0, total - untested));
  const passRate = st.passRate !== undefined
    ? asNumber(st.passRate, 0)
    : r.passRate !== undefined
      ? asNumber(r.passRate, 0)
      : r.pass_rate !== undefined
        ? asNumber(r.pass_rate, 0)
        : total > 0
          ? Math.round((pass / total) * 100)
          : 0;
  const reviewGateKey = asString(
    r.reviewGateKey ?? r.review_gate_key ?? r.targetReviewNode ?? r.target_review_node ?? r.targetGate ?? r.boundReviewNodeName,
    '',
  );
  const plannedStartRaw = r.plannedStart ?? r.planned_start;
  const plannedEndRaw = r.plannedEnd ?? r.planned_end;
  const archivedAtRaw = r.archivedAt ?? r.archived_at;
  const archivedPrevRaw = r.archivedPrevStatus ?? r.archived_prev_status;
  return {
    id: r.id ?? r.planId ?? r.plan_id ?? '',
    planCode: asString(r.planCode ?? r.plan_code ?? r.code, String(r.id ?? '')),
    name: asString(r.name ?? r.title, ''),
    projectId: asString(r.projectId ?? r.project_id, ''),
    projectName: asString(r.projectName ?? r.project_name ?? r.project, ''),
    stage: normalizeStage(r.stage ?? r.phase),
    testType: asString(r.testType ?? r.test_type ?? r.type, '功能测试'),
    ownerUserId: r.ownerUserId ?? r.owner_user_id ?? null,
    ownerName: asString(r.ownerName ?? r.owner_name ?? r.ownerRole ?? r.owner_role ?? r.owner, '—'),
    ownerRole: asString(r.ownerRole ?? r.owner_role, ''),
    plannedStart: plannedStartRaw ? String(plannedStartRaw).slice(0, 10) : null,
    plannedEnd: plannedEndRaw ? String(plannedEndRaw).slice(0, 10) : null,
    hwVersion: asString(r.hwVersion ?? r.hw_version, ''),
    fwVersion: asString(r.fwVersion ?? r.fw_version, ''),
    swVersion: asString(r.swVersion ?? r.sw_version, ''),
    archivedAt: archivedAtRaw ? String(archivedAtRaw) : null,
    archivedPrevStatus: archivedPrevRaw ? normalizePlanStatus(archivedPrevRaw) : null,
    currentRound: Math.max(1, asNumber(r.currentRound ?? r.current_round, 1)),
    status: normalizePlanStatus(r.status, block),
    targetReviewNode: reviewGateKey,
    // A stored key alone proves nothing: legacy values were free text.
    reviewBound: Boolean(r.reviewBound ?? r.review_bound),
    reviewNodeName: asString(r.reviewNodeName ?? r.review_node_name, ''),
    stats: { total, executed, pass, fail, block, untested, retest, passRate },
    updatedAt: asString(r.updatedAt ?? r.updated_at, '').slice(0, 10),
    lockVersion: r.lockVersion ?? r.lock_version,
  };
}

function normalizePlanRound(raw: unknown): TestPlanRoundRecord {
  const r = asRecord(raw);
  const diffRaw = Array.isArray(r.diff) ? r.diff : [];
  const diff: TestPlanRoundDiffItem[] = diffRaw.map((entry) => {
    const item = asRecord(entry);
    return {
      caseId: item.caseId ?? item.case_id ?? '',
      caseCode: asString(item.caseCode ?? item.case_code, ''),
      from: normalizeRunResult(item.from),
      to: normalizeRunResult(item.to),
    };
  });
  return {
    id: r.id ?? r.roundNo ?? r.round_no ?? '',
    planId: r.planId ?? r.plan_id ?? '',
    roundNo: Math.max(1, asNumber(r.roundNo ?? r.round_no, 1)),
    name: asString(r.name, `第 ${Math.max(1, asNumber(r.roundNo ?? r.round_no, 1))} 轮`),
    scope: asString(r.scope, 'all'),
    changeNote: asString(r.changeNote ?? r.change_note, ''),
    hwVersion: asString(r.hwVersion ?? r.hw_version, ''),
    fwVersion: asString(r.fwVersion ?? r.fw_version, ''),
    swVersion: asString(r.swVersion ?? r.sw_version, ''),
    startedAt: r.startedAt ?? r.started_at ? String(r.startedAt ?? r.started_at).slice(0, 10) : null,
    createdBy: asString(r.createdBy ?? r.created_by, ''),
    summary: r.summary ? normalizePlan({ stats: r.summary }).stats : computeRunsStats([]),
    diff,
  };
}

function normalizeRun(raw: unknown): TestPlanRunRecord {
  const r = asRecord(raw);
  const resultRaw = String(r.result ?? r.status ?? 'untested').trim().toLowerCase();
  const linkedIssueStatus = r.linkedIssueStatus ?? r.linked_issue_status ?? null;
  const issueClosed = typeof linkedIssueStatus === 'string' &&
    ['closed', 'resolved', 'done', 'verified', '已关闭', '已解决'].includes(linkedIssueStatus.toLowerCase());
  const retestRequired = Boolean(
    r.retestRequired ?? r.retest_required ?? r.needsRetest ?? r.needs_retest ??
    (resultRaw === 'retest_needed' || resultRaw === 'retest' || resultRaw === 'retest_pending' ||
    (issueClosed && normalizeRunResult(resultRaw) !== 'pass')),
  );
  const caseTypeCode = normalizeCaseTypeCode(r.caseType ?? r.case_type ?? r.type);
  return {
    id: r.id ?? r.runId ?? r.run_id ?? '',
    planId: r.planId ?? r.plan_id ?? '',
    roundNo: Math.max(1, asNumber(r.roundNo ?? r.round_no, 1)),
    caseId: r.caseId ?? r.case_id ?? '',
    caseCode: asString(r.caseCode ?? r.case_code ?? r.code, String(r.caseId ?? r.id ?? '')),
    title: asString(r.caseTitle ?? r.case_title ?? r.title, ''),
    suiteName: asString(r.suiteName ?? r.suite_name ?? r.module, '未分组'),
    priority: normalizePriority(r.casePriority ?? r.priority),
    caseType: TEST_CASE_TYPE_LABELS[caseTypeCode] ?? asString(r.caseType ?? r.case_type ?? r.type, '功能测试'),
    linkedReqCodes: normalizeStringArray(
      r.linkedReqIds ?? r.linked_req_ids ?? r.linkedReqCodes ?? r.linked_req_codes ?? r.reqId ?? r.reqCode ?? r.req_code,
    ),
    precondition: asString(r.preconditions ?? r.precondition, ''),
    steps: normalizeSteps(r.steps ?? r.stepsJson),
    stepResults: normalizeStepResults(r.stepResultsJson ?? r.step_results_json ?? r.stepResults),
    evidenceAttachmentIds: normalizeStringArray(r.evidenceAttachmentIds ?? r.evidence_attachment_ids),
    result: normalizeRunResult(resultRaw),
    retestRequired,
    actualNote: asString(r.actualNote ?? r.actual_note ?? r.actual, ''),
    linkedIssueId: r.linkedIssueId ?? r.linked_issue_id ?? null,
    linkedIssueCode: r.linkedIssueCode ?? r.linked_issue_code ?? r.bugId ?? null,
    linkedIssueStatus: linkedIssueStatus ? String(linkedIssueStatus) : null,
    executedBy: asString(r.executedBy ?? r.executed_by ?? r.ownerName, ''),
    executedAt: asString(r.executedAt ?? r.executed_at ?? r.updatedAt ?? r.updated_at, '').slice(0, 10),
    lockVersion: r.lockVersion ?? r.lock_version,
  };
}

function normalizeHistory(raw: unknown): TestCaseHistoryRecord {
  const r = asRecord(raw);
  const resultRaw = String(r.result ?? r.status ?? 'untested').trim().toLowerCase();
  return {
    id: r.runId ?? r.run_id ?? r.id ?? Math.random().toString(36).slice(2),
    planId: r.planId ?? r.plan_id ?? '',
    planName: asString(r.planName ?? r.plan_name ?? r.plan, '测试计划'),
    result: normalizeRunResult(resultRaw),
    retestRequired: Boolean(
      r.retestRequired ?? r.retest_required ?? (resultRaw === 'retest_needed' || resultRaw === 'retest_pending'),
    ),
    executedBy: asString(r.executedBy ?? r.executed_by ?? r.owner ?? r.ownerName, '—'),
    executedAt: asString(r.executedAt ?? r.executed_at ?? r.date ?? r.updatedAt, '').slice(0, 10),
    actualNote: asString(r.actualNote ?? r.actual_note ?? r.actual, ''),
    linkedIssueCode: r.linkedIssueCode ?? r.linked_issue_code ?? null,
  };
}

export function normalizeSuiteListResponse(raw: unknown): TestSuiteListResponse {
  const rec = asRecord(raw);
  const list = Array.isArray(raw) ? raw : Array.isArray(rec.items) ? rec.items : [];
  const items = list.map(normalizeSuite);
  return { items, total: asNumber(rec.total, items.length) };
}

export function normalizePlanListResponse(raw: unknown): TestPlanListResponse {
  const rec = asRecord(raw);
  const list = Array.isArray(raw) ? raw : Array.isArray(rec.items) ? rec.items : [];
  const items = list.map(normalizePlan);
  return {
    items,
    total: asNumber(rec.total, items.length),
    page: asNumber(rec.page, 1),
    pageSize: asNumber(rec.pageSize ?? rec.page_size, 20),
  };
}

function normalizeCoverageReport(raw: unknown): TestCoverageReportResponse {
  const r = asRecord(raw);
  const rawRtm = Array.isArray(r.rows)
    ? r.rows
    : Array.isArray(r.rtm)
      ? r.rtm
      : Array.isArray(r.items)
        ? r.items
        : Array.isArray(r.matrix)
          ? r.matrix
          : [];
  const rtm: TestCoverageRtmItem[] = rawRtm.map((item) => {
    const rec = asRecord(item);
    const linkedCaseCount = asNumber(
      rec.linkedCasesCount ?? rec.linkedCaseCount ?? rec.linked_case_count ?? rec.linkedCases ?? rec.caseCount,
      0,
    );
    const rawLatest = String(rec.latestResult ?? rec.latest_result ?? rec.latest ?? '').trim().toLowerCase();
    const latestResult = !linkedCaseCount ? 'uncovered'
      : ['retest_needed', 'retest', 'retest_pending', '待复测'].includes(rawLatest)
        ? 'retest_needed' : normalizeRunResult(rawLatest);
    const rawIssues = rec.linkedIssues ?? rec.linked_issues ?? rec.bugs ?? rec.issueCodes;
    const linkedIssues = normalizeStringArray(rawIssues);
    const openIssue = Array.isArray(rawIssues)
      ? rawIssues.some(issue => !CLOSED_ISSUE_RETEST_STATUSES.has(String(asRecord(issue).status ?? '').trim().toLowerCase()))
      : linkedIssues.length > 0;
    const status = String(rec.coverageStatus ?? rec.coverage_status ?? '').trim().toLowerCase();
    // Legacy servers could report "covered" for an unexecuted case or a pending retest.
    const coverageStatus = coverageStatusFor(
      linkedCaseCount, latestResult,
      openIssue || status === 'failed' || (latestResult === 'pass' && ['failing', 'open_loop', 'pending', '待闭环'].includes(status)),
      status === 'pending_retest' || status === 'retest_needed',
    );
    const reqCode = asString(rec.reqCode ?? rec.req_code ?? rec.reqId ?? rec.req_id, '');
    return {
      reqId: asString(rec.reqId ?? rec.req_id ?? reqCode, ''),
      reqCode,
      title: asString(rec.reqTitle ?? rec.req_title ?? rec.title, reqCode),
      projectId: asString(rec.projectId ?? rec.project_id, ''),
      projectName: asString(rec.projectName ?? rec.project_name ?? rec.project ?? rec.projectId, '—'),
      linkedCaseCount,
      latestResult,
      linkedIssues,
      coverageStatus,
      latestPlanId: rec.latestPlanId ?? rec.latest_plan_id ?? null,
    };
  });

  const k = asRecord(r.kpis ?? r.summary);
  const totalReqs = asNumber(k.totalRequirements ?? k.total_requirements ?? r.totalRequirements, rtm.length);
  const complete = rtm.length === totalReqs;
  const passedRows = rtm.filter(item => item.coverageStatus === 'covered').length;
  const linkedRows = rtm.filter(item => item.linkedCaseCount > 0).length;
  const coveredReqs = complete ? passedRows : asNumber(
    k.coveredRequirements ?? k.covered_requirements ?? r.coveredCount ?? r.passedCount, passedRows,
  );
  const linkedRequirementsCount = complete ? linkedRows : asNumber(
    k.linkedRequirementsCount ?? k.linked_requirements_count ?? r.linkedCount ?? r.linkedRequirementsCount,
    r.uncoveredCount != null ? totalReqs - asNumber(r.uncoveredCount, 0)
      : Math.max(linkedRows, coveredReqs + asNumber(r.failingCount, 0)),
  );
  const passedRuns = asNumber(k.passedRuns ?? k.passed_runs ?? r.passedRuns ?? k.totalPass, 0);
  const totalRuns = asNumber(
    k.totalRuns ?? k.total_runs ?? r.totalRuns ?? k.executedRuns ?? k.executed_runs ?? r.executedRuns ?? k.totalCases,
    0,
  );
  const overallPassRate = totalRuns > 0
    ? Math.round((passedRuns / totalRuns) * 1000) / 10
    : asNumber(k.overallPassRate ?? k.overall_pass_rate, 0);
  const reqCoverageRate = totalReqs > 0
    ? Math.round((coveredReqs / totalReqs) * 1000) / 10
    : 0;

  return {
    kpis: {
      activePlans: asNumber(k.activePlans ?? k.active_plans, 0),
      totalPlans: asNumber(k.totalPlans ?? k.total_plans, asNumber(k.activePlans ?? k.active_plans, 0)),
      completedPlans: asNumber(k.completedPlans ?? k.completed_plans, 0),
      overallPassRate,
      passedRuns,
      totalRuns,
      reqCoverageRate,
      linkedRequirementsCount,
      coveredRequirements: coveredReqs,
      totalRequirements: totalReqs,
      openIssuesFromTests: asNumber(
        k.openTestDefects ?? k.openIssuesFromTests ?? k.open_issues_from_tests ?? k.openIssues ?? k.open_issues,
        0,
      ),
    },
    rtm,
    total: asNumber(r.total, rtm.length),
  };
}

// ==================== CSV Export ====================

export function buildCoverageReportCsv(report: TestCoverageReportResponse): string {
  const header = ['需求编号', '需求名称', '关联项目', '关联用例数', '最新执行结果', '关联问题', '覆盖状态'];
  const rows = report.rtm.map((item) => [
    item.reqCode,
    item.title,
    item.projectName,
    item.linkedCaseCount,
    RUN_RESULT_LABELS[item.latestResult].label,
    item.linkedIssues.join(' / ') || '无',
    COVERAGE_STATUS_LABELS[item.coverageStatus].label,
  ]);
  const lines = [
    header.map(csvCell).join(','),
    ...rows.map((row) => row.map(csvCell).join(',')),
  ];
  return '\uFEFF' + lines.join('\r\n');
}

export function triggerCsvDownload(csvContent: string, filename: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return;
  }
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ==================== Project Review Nodes ====================

export function reviewNodeLabel(node: ProjectReviewNode): string {
  return node.nodeCode && !node.nodeName.toLowerCase().startsWith(node.nodeCode.toLowerCase())
    ? `${node.nodeCode} · ${node.nodeName}`
    : node.nodeName;
}

/** Maps a stored key, code or hand-typed name to a real node. Ambiguous text stays unmatched. */
export function findReviewNode(nodes: readonly ProjectReviewNode[], raw: string): ProjectReviewNode | undefined {
  const value = raw.trim().toLowerCase();
  if (!value) return undefined;
  const exact = nodes.find((node) => node.nodeKey.toLowerCase() === value);
  if (exact) return exact;
  const loose = nodes.filter((node) =>
    [node.nodeCode, node.nodeName, reviewNodeLabel(node)].some((text) => text.toLowerCase() === value));
  return loose.length === 1 ? loose[0] : undefined;
}

interface ReviewNodesState {
  projectId: string;
  nodes: ProjectReviewNode[];
  error: string;
}

const NO_REVIEW_NODES: ProjectReviewNode[] = [];

export function useProjectReviewNodes(api: TestMgmtApiClient, projectId: string, enabled: boolean) {
  const [state, setState] = useState<ReviewNodesState | null>(null);
  useEffect(() => {
    if (!enabled || !projectId) return undefined;
    let stale = false;
    setState(null);
    api.listReviewNodes(projectId).then(
      (nodes) => { if (!stale) setState({ projectId, nodes, error: '' }); },
      (err) => {
        if (!stale) setState({ projectId, nodes: [], error: errorText(err, '') || '评审节点加载失败' });
      },
    );
    return () => { stale = true; };
  }, [api, projectId, enabled]);

  const active = Boolean(enabled && projectId);
  const current = active && state?.projectId === projectId ? state : null;
  return {
    nodes: current?.nodes ?? NO_REVIEW_NODES,
    loading: active && !current,
    error: current?.error ?? '',
  };
}

/** Options for a review node select. A legacy value stays visible, marked as unmatched. */
export function reviewNodeOptions(
  source: { nodes: readonly ProjectReviewNode[]; loading: boolean; error: string },
  projectId: string,
  value: string,
): Array<{ value: string; label: string }> {
  const { nodes, loading, error } = source;
  let placeholder = '请选择目标评审节点';
  if (!projectId) placeholder = '请先选择关联项目';
  else if (loading) placeholder = '正在加载评审节点…';
  else if (error) placeholder = error;
  else if (!nodes.length) placeholder = '本项目暂无评审节点';
  const legacy = value && !nodes.some((node) => node.nodeKey === value)
    ? [{ value, label: loading || error ? value : `${value}（历史填写，未匹配）` }]
    : [];
  return [
    { value: '', label: placeholder },
    ...legacy,
    ...nodes.map((node) => ({ value: node.nodeKey, label: reviewNodeLabel(node) })),
  ];
}

// ==================== Transport Registration & API Client ====================

let activeHostClient: APIClientLike | null = null;

export function setTestMgmtApiClient(client: APIClientLike | null): void {
  activeHostClient = client;
}

registerTransport(setTestMgmtApiClient);

export function createTestMgmtApi(
  hostClient: APIClientLike | null = activeHostClient,
): TestMgmtApiClient {
  const request = createWorkbenchActionRequester({
    getClient: () => hostClient ?? activeHostClient,
    codePrefix: 'TEST_MGMT_HTTP',
    createError: (status, code, message, details) =>
      new TestMgmtApiError(status, code, message, details),
  });

  return {
    listSuites: async (filter = {}) => {
      const raw = await request<unknown>({ action: 'testSuitesList', method: 'GET', params: filter });
      return normalizeSuiteListResponse(raw);
    },

    createSuite: async (input) => {
      const payload: Record<string, unknown> = {
        name: input.name.trim(),
      };
      const parentId = toPositiveIntOrNull(input.parentId);
      if (parentId !== null) payload.parentId = parentId;
      if (input.productLine?.trim()) payload.productLine = input.productLine.trim();
      const tag = (input.standardTag ?? input.description ?? '').trim();
      if (tag) payload.standardTag = tag.slice(0, 64);
      const raw = await request<unknown>({ action: 'testSuiteCreate', method: 'POST', data: payload });
      const rec = asRecord(raw);
      return normalizeSuite(rec.suite ?? rec.item ?? raw);
    },

    updateSuite: async (input) => {
      const payload: Record<string, unknown> = {
        id: toPositiveIntOrNull(input.id) ?? input.id,
      };
      if (input.name !== undefined) payload.name = input.name.trim();
      if (input.parentId !== undefined) payload.parentId = toPositiveIntOrNull(input.parentId);
      if (input.productLine !== undefined) payload.productLine = input.productLine.trim();
      if (input.standardTag !== undefined) payload.standardTag = input.standardTag.trim().slice(0, 64);
      const raw = await request<unknown>({ action: 'testSuiteUpdate', method: 'POST', data: payload });
      const rec = asRecord(raw);
      return normalizeSuite(rec.suite ?? rec.item ?? raw);
    },

    listCases: async (filter = {}) => {
      const raw = await request<unknown>({ action: 'testCasesList', method: 'GET', params: filter });
      const rec = asRecord(raw);
      const list = Array.isArray(raw) ? raw : Array.isArray(rec.items) ? rec.items : [];
      const items = list.map(normalizeCase);
      return {
        items,
        total: asNumber(rec.total, items.length),
        page: asNumber(rec.page, 1),
        pageSize: asNumber(rec.pageSize ?? rec.page_size, 50),
      };
    },

    createCase: async (input) => {
      const steps = (input.steps ?? [])
        .map((s) => ({
          step: s.action.trim(),
          expected: s.expected.trim(),
          ...(s.minValue !== undefined && Number.isFinite(s.minValue) ? { minValue: s.minValue } : {}),
          ...(s.maxValue !== undefined && Number.isFinite(s.maxValue) ? { maxValue: s.maxValue } : {}),
          ...(s.unit?.trim() ? { unit: s.unit.trim() } : {}),
        }))
        .filter((s) => s.step.length > 0);
      const payload: Record<string, unknown> = {
        suiteId: toPositiveIntOrNull(input.suiteId),
        title: input.title.trim(),
        caseType: normalizeCaseTypeCode(input.caseType),
        priority: normalizePriority(input.priority),
        preconditions: (input.precondition ?? '').trim(),
        steps,
        linkedReqIds: (input.linkedReqCodes ?? []).map((x) => x.trim()).filter(Boolean),
      };
      if (input.projectId !== undefined) payload.projectId = input.projectId?.trim() || null;
      if (input.ownerRole?.trim()) payload.ownerRole = input.ownerRole.trim();
      const raw = await request<unknown>({ action: 'testCaseCreate', method: 'POST', data: payload });
      const rec = asRecord(raw);
      return normalizeCase(rec.testCase ?? rec.case ?? rec.item ?? raw);
    },

    updateCase: async (input) => {
      const payload: Record<string, unknown> = {
        id: toPositiveIntOrNull(input.id) ?? input.id,
        expectedLockVersion: input.expectedLockVersion ?? 1,
      };
      if (input.projectId !== undefined) payload.projectId = input.projectId?.trim() || null;
      if (input.suiteId !== undefined) payload.suiteId = toPositiveIntOrNull(input.suiteId);
      if (input.title !== undefined) payload.title = input.title.trim();
      if (input.caseType !== undefined) payload.caseType = normalizeCaseTypeCode(input.caseType);
      if (input.priority !== undefined) payload.priority = normalizePriority(input.priority);
      if (input.precondition !== undefined) payload.preconditions = input.precondition.trim();
      if (input.steps !== undefined) {
        payload.steps = input.steps
          .map((s) => ({
            step: s.action.trim(),
            expected: s.expected.trim(),
            ...(s.minValue !== undefined && Number.isFinite(s.minValue) ? { minValue: s.minValue } : {}),
            ...(s.maxValue !== undefined && Number.isFinite(s.maxValue) ? { maxValue: s.maxValue } : {}),
            ...(s.unit?.trim() ? { unit: s.unit.trim() } : {}),
          }))
          .filter((s) => s.step.length > 0);
      }
      if (input.linkedReqCodes !== undefined) {
        payload.linkedReqIds = input.linkedReqCodes.map((x) => x.trim()).filter(Boolean);
      }
      const raw = await request<unknown>({ action: 'testCaseUpdate', method: 'POST', data: payload });
      const rec = asRecord(raw);
      return normalizeCase(rec.testCase ?? rec.case ?? rec.item ?? raw);
    },

    getCaseHistory: async (caseId) => {
      const raw = await request<unknown>({
        action: 'testCaseHistory',
        method: 'GET',
        params: { caseId: toPositiveIntOrNull(caseId) ?? caseId },
      });
      const rec = asRecord(raw);
      const list = Array.isArray(raw) ? raw : Array.isArray(rec.items) ? rec.items : [];
      const items = list.map(normalizeHistory);
      return { items, total: asNumber(rec.total, items.length) };
    },

    listPlans: async (filter = {}) => {
      const raw = await request<unknown>({ action: 'testPlansList', method: 'GET', params: filter });
      return normalizePlanListResponse(raw);
    },

    createPlan: async (input) => {
      const payload: Record<string, unknown> = {
        name: input.name.trim(),
        projectId: (input.projectId ?? '').trim(),
        stage: normalizeStage(input.stage),
        testType: (input.testType || 'functional').trim(),
        status: toServerPlanStatus(input.status) ?? 'running',
      };
      if (input.ownerUserId !== undefined) payload.ownerUserId = input.ownerUserId?.trim() || null;
      if (input.ownerName?.trim()) {
        payload.ownerName = input.ownerName.trim();
        payload.ownerRole = input.ownerName.trim();
      }
      if (input.plannedStart !== undefined) payload.plannedStart = input.plannedStart?.trim() || null;
      if (input.plannedEnd !== undefined) payload.plannedEnd = input.plannedEnd?.trim() || null;
      if (input.hwVersion?.trim()) payload.hwVersion = input.hwVersion.trim();
      if (input.fwVersion?.trim()) payload.fwVersion = input.fwVersion.trim();
      if (input.swVersion?.trim()) payload.swVersion = input.swVersion.trim();
      if (input.targetReviewNode?.trim()) payload.reviewGateKey = input.targetReviewNode.trim();
      const raw = await request<unknown>({ action: 'testPlanCreate', method: 'POST', data: payload });
      const rec = asRecord(raw);
      return normalizePlan(rec.plan ?? rec.item ?? raw);
    },

    updatePlan: async (input) => {
      const payload: Record<string, unknown> = {
        id: toPositiveIntOrNull(input.id) ?? input.id,
      };
      if (input.name !== undefined) payload.name = input.name.trim();
      if (input.projectId !== undefined) payload.projectId = input.projectId.trim();
      if (input.stage !== undefined) payload.stage = normalizeStage(input.stage);
      if (input.testType !== undefined) payload.testType = input.testType.trim();
      if (input.ownerUserId !== undefined) payload.ownerUserId = input.ownerUserId?.trim() || null;
      if (input.ownerName !== undefined) {
        const trimmedOwner = input.ownerName?.trim() || null;
        payload.ownerName = trimmedOwner;
        if (trimmedOwner) payload.ownerRole = trimmedOwner;
      }
      if (input.plannedStart !== undefined) payload.plannedStart = input.plannedStart?.trim() || null;
      if (input.plannedEnd !== undefined) payload.plannedEnd = input.plannedEnd?.trim() || null;
      if (input.hwVersion !== undefined) payload.hwVersion = input.hwVersion.trim();
      if (input.fwVersion !== undefined) payload.fwVersion = input.fwVersion.trim();
      if (input.swVersion !== undefined) payload.swVersion = input.swVersion.trim();
      if (input.status !== undefined) payload.status = toServerPlanStatus(input.status);
      if (input.reviewGateKey !== undefined) {
        payload.reviewGateKey = input.reviewGateKey;
      } else if (input.reviewBound === true) {
        const target = input.targetReviewNode?.trim();
        if (!target) throw new TestMgmtApiError(400, 'REVIEW_NODE_REQUIRED', '请先选择目标评审节点');
        payload.reviewGateKey = target;
      } else if (input.reviewBound === false) {
        payload.reviewGateKey = null;
      } else if (input.targetReviewNode !== undefined) {
        payload.reviewGateKey = input.targetReviewNode.trim() || null;
      }
      if (input.expectedLockVersion !== undefined) {
        payload.expectedLockVersion = input.expectedLockVersion;
      }
      const raw = await request<unknown>({ action: 'testPlanUpdate', method: 'POST', data: payload });
      const rec = asRecord(raw);
      return normalizePlan(rec.plan ?? rec.item ?? raw);
    },

    listTestPlanRounds: async (planId) => {
      const raw = await request<unknown>({
        action: 'testPlanRoundsList',
        method: 'GET',
        params: { planId: toPositiveIntOrNull(planId) ?? planId },
      });
      const rec = asRecord(raw);
      const list = Array.isArray(raw) ? raw : Array.isArray(rec.items) ? rec.items : [];
      const items = list.map(normalizePlanRound);
      return {
        planId: rec.planId ?? rec.plan_id ?? planId,
        currentRound: Math.max(1, asNumber(rec.currentRound ?? rec.current_round, items.at(-1)?.roundNo ?? 1)),
        total: asNumber(rec.total, items.length),
        items,
      };
    },

    createTestPlanRound: async (input) => {
      const payload: Record<string, unknown> = {
        planId: toPositiveIntOrNull(input.planId) ?? Number(input.planId),
        scope: input.scope,
      };
      if (input.name?.trim()) payload.name = input.name.trim();
      if (input.hwVersion !== undefined) payload.hwVersion = input.hwVersion.trim();
      if (input.fwVersion !== undefined) payload.fwVersion = input.fwVersion.trim();
      if (input.swVersion !== undefined) payload.swVersion = input.swVersion.trim();
      if (input.changeNote !== undefined) payload.changeNote = input.changeNote.trim();
      if (input.expectedLockVersion !== undefined) payload.expectedLockVersion = input.expectedLockVersion;
      const raw = await request<unknown>({ action: 'testPlanRoundCreate', method: 'POST', data: payload });
      const rec = asRecord(raw);
      return {
        ok: Boolean(rec.ok ?? true),
        planId: rec.planId ?? rec.plan_id ?? input.planId,
        currentRound: Math.max(1, asNumber(rec.currentRound ?? rec.current_round, 2)),
        round: normalizePlanRound(rec.round ?? rec.item ?? raw),
        copiedCount: asNumber(rec.copiedCount ?? rec.copied_count, 0),
        lockVersion: asNumber(rec.lockVersion ?? rec.lock_version, (input.expectedLockVersion ?? 1) + 1),
      };
    },

    archiveOrRestoreTestPlan: async (input) => {
      const payload: Record<string, unknown> = {
        planId: toPositiveIntOrNull(input.planId) ?? Number(input.planId),
        restore: Boolean(input.restore),
      };
      if (input.expectedLockVersion !== undefined) {
        payload.expectedLockVersion = input.expectedLockVersion;
      }
      const raw = await request<unknown>({ action: 'testPlanArchive', method: 'POST', data: payload });
      const rec = asRecord(raw);
      return normalizePlan(rec.plan ?? rec.item ?? raw);
    },

    batchMoveTestCases: async (input) => {
      const payload = {
        caseIds: input.caseIds.map((id) => toPositiveIntOrNull(id) ?? Number(id)),
        targetSuiteId: toPositiveIntOrNull(input.targetSuiteId),
      };
      const raw = await request<unknown>({ action: 'testCasesBatchMove', method: 'POST', data: payload });
      const rec = asRecord(raw);
      return { movedCount: asNumber(rec.movedCount ?? rec.moved_count, input.caseIds.length) };
    },

    batchDeleteTestCases: async (input) => {
      const payload = {
        caseIds: input.caseIds.map((id) => toPositiveIntOrNull(id) ?? Number(id)),
      };
      const raw = await request<unknown>({ action: 'testCasesBatchDelete', method: 'POST', data: payload });
      const rec = asRecord(raw);
      return { deletedCount: asNumber(rec.deletedCount ?? rec.deleted_count, input.caseIds.length) };
    },

    exportTestCasesExcel: async (input) => {
      const params: Record<string, string> = {};
      if (input.caseIds && input.caseIds.length > 0) {
        params.caseIds = input.caseIds.map((id) => String(toPositiveIntOrNull(id) ?? Number(id))).join(',');
      } else if (input.suiteId !== undefined && input.suiteId !== null && String(input.suiteId) !== '') {
        params.suiteId = String(toPositiveIntOrNull(input.suiteId) ?? Number(input.suiteId));
      } else {
        throw new TestMgmtApiError(400, 'INVALID_EXPORT', '请选择一个目录或勾选用例');
      }
      const client = hostClient ?? activeHostClient;
      let blob: Blob;
      if (client?.request) {
        const response = await client.request<Blob>({
          url: 'plmWorkbench:testCasesExport',
          method: 'get',
          params,
          responseType: 'blob',
        });
        const data = response?.data;
        blob = data instanceof Blob
          ? data
          : new Blob([data as BlobPart], {
              type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            });
      } else {
        const qs = new URLSearchParams(params).toString();
        const res = await fetch(`/api/plmWorkbench:testCasesExport?${qs}`, {
          method: 'GET',
          credentials: 'include',
          headers: buildAuthHeaders(client, { authenticator: true, role: 'client-and-storage' }),
        });
        if (!res.ok) throw new TestMgmtApiError(res.status, 'TEST_MGMT_EXPORT_FAILED', '导出测试用例失败');
        blob = await res.blob();
      }
      if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
        return;
      }
      const filename = input.filename?.trim() || `test-cases-${new Date().toISOString().slice(0, 10)}.xlsx`;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    },

    listEmployees: async (params = {}) => {
      const raw = await request<unknown>({
        action: 'ipdEmployeeDirectory',
        method: 'GET',
        params: {
          ...(params.q ? { q: params.q } : {}),
          ...(params.limit ? { limit: params.limit } : {}),
        },
      });
      const rec = asRecord(raw);
      const list = Array.isArray(raw) ? raw : Array.isArray(rec.items) ? rec.items : [];
      return list
        .map(asRecord)
        .filter((item) => Boolean(asString(item.name).trim()))
        .map((item) => ({
          userId: item.userId ? String(item.userId) : item.user_id ? String(item.user_id) : null,
          name: asString(item.name).trim(),
          departmentName: asString(item.departmentName ?? item.department_name, '') || undefined,
        }));
    },

    listReviewNodes: async (projectId) => {
      const raw = await request<unknown>({ action: 'ipdReviewFlowsList', method: 'GET', params: { projectId } });
      const items = asRecord(raw).items;
      return (Array.isArray(items) ? items : [])
        .map(asRecord)
        .filter((item) => item.nodeKey && asString(item.projectId, projectId) === projectId)
        .map((item) => ({
          nodeKey: asString(item.nodeKey),
          nodeCode: asString(item.nodeCode),
          nodeName: asString(item.nodeName) || asString(item.nodeKey),
        }));
    },

    addCasesToPlan: async (input) => {
      const payload: Record<string, unknown> = {
        planId: toPositiveIntOrNull(input.planId) ?? Number(input.planId),
        caseIds: input.caseIds.map((id) => toPositiveIntOrNull(id) ?? Number(id)),
      };
      if (input.roundNo !== undefined) {
        payload.roundNo = toPositiveIntOrNull(input.roundNo) ?? Number(input.roundNo);
      }
      const raw = await request<unknown>({ action: 'testPlanAddCases', method: 'POST', data: payload });
      const rec = asRecord(raw);
      return { addedCount: asNumber(rec.addedCount ?? rec.added_count ?? rec.createdCount ?? rec.count, input.caseIds.length) };
    },

    listPlanRuns: async (filter) => {
      const params: Record<string, unknown> = {
        ...filter,
        planId: toPositiveIntOrNull(filter.planId) ?? filter.planId,
      };
      if (filter.roundNo === undefined) delete params.roundNo;
      const raw = await request<unknown>({
        action: 'testPlanRunsList',
        method: 'GET',
        params,
      });
      const rec = asRecord(raw);
      const list = Array.isArray(raw) ? raw : Array.isArray(rec.items) ? rec.items : Array.isArray(rec.runs) ? rec.runs : [];
      const items = list.map(normalizeRun);
      const summary = rec.summary ? normalizePlan({ stats: rec.summary }).stats : computeRunsStats(items);
      return {
        roundNo: rec.roundNo !== undefined ? asNumber(rec.roundNo, 1) : filter.roundNo,
        plan: rec.plan ? normalizePlan(rec.plan) : undefined,
        items,
        summary,
        total: asNumber(rec.total, items.length),
      };
    },

    recordPlanRun: async (input) => {
      const payload: Record<string, unknown> = {
        runId: toPositiveIntOrNull(input.runId) ?? Number(input.runId),
        result: toServerRunResult(input.result),
      };
      if (input.actualNote !== undefined) payload.actualNote = input.actualNote;
      if (input.stepResults !== undefined) payload.stepResults = input.stepResults;
      if (input.evidenceAttachmentIds !== undefined) payload.evidenceAttachmentIds = input.evidenceAttachmentIds;
      if (input.expectedLockVersion !== undefined) payload.expectedLockVersion = input.expectedLockVersion;
      const raw = await request<unknown>({ action: 'testPlanRunRecord', method: 'POST', data: payload });
      const rec = asRecord(raw);
      return normalizeRun(rec.run ?? rec.item ?? raw);
    },

    createIssueFromRun: async (input) => {
      const payload: Record<string, unknown> = {
        runId: toPositiveIntOrNull(input.runId) ?? Number(input.runId),
      };
      if (input.title?.trim()) payload.title = input.title.trim();
      if (input.severity?.trim()) payload.severity = input.severity.trim();
      if (input.description?.trim()) payload.description = input.description.trim();
      if (input.reproSteps?.trim()) payload.reproSteps = input.reproSteps.trim();
      if (input.assigneeRole?.trim()) payload.assigneeRole = input.assigneeRole.trim();
      if (input.evidenceAttachmentIds && input.evidenceAttachmentIds.length > 0) {
        payload.evidenceAttachmentIds = input.evidenceAttachmentIds;
      }
      const raw = await request<unknown>({ action: 'testPlanRunCreateIssue', method: 'POST', data: payload });
      const rec = asRecord(raw);
      const issue = asRecord(rec.issue);
      const run = rec.run ? normalizeRun(rec.run) : undefined;
      const issueCode = asString(
        rec.issueCode ?? rec.issue_code ?? issue.issueCode ?? issue.issue_code ?? run?.linkedIssueCode,
        '',
      );
      return {
        run,
        issueId: rec.issueId ?? rec.issue_id ?? issue.id ?? null,
        issueCode,
      };
    },

    getCoverageReport: async (filter = {}) => {
      const raw = await request<unknown>({ action: 'testCoverageReport', method: 'GET', params: filter });
      return normalizeCoverageReport(raw);
    },

    downloadTestCaseImportTemplate: async (filename = 'test-cases-import-template.xlsx') => {
      const client = hostClient ?? activeHostClient;
      let blob: Blob;
      if (client?.request) {
        const response = await client.request<Blob>({
          url: 'plmWorkbench:testCasesImportTemplate',
          method: 'get',
          responseType: 'blob',
        });
        const data = response?.data;
        blob = data instanceof Blob
          ? data
          : new Blob([data as BlobPart], {
              type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            });
      } else {
        const res = await fetch('/api/plmWorkbench:testCasesImportTemplate', {
          method: 'GET',
          credentials: 'include',
          headers: buildAuthHeaders(client, { authenticator: true, role: 'client-and-storage' }),
        });
        if (!res.ok) throw new TestMgmtApiError(res.status, 'TEST_MGMT_TEMPLATE_FAILED', '下载导入模板失败');
        blob = await res.blob();
      }
      if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
        return;
      }
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    },

    importTestCases: async (input) => {
      const payload: Record<string, unknown> = {
        filename: input.filename,
        contentBase64: input.contentBase64,
        dryRun: Boolean(input.dryRun),
      };
      const suiteId = toPositiveIntOrNull(input.defaultSuiteId);
      if (suiteId !== null) payload.defaultSuiteId = suiteId;
      if (input.projectId?.trim()) payload.projectId = input.projectId.trim();
      const raw = await request<unknown>({ action: 'testCasesBatchImport', method: 'POST', data: payload });
      const rec = asRecord(raw);
      return {
        dryRun: Boolean(rec.dryRun ?? input.dryRun),
        total: asNumber(rec.total, 0),
        validCount: asNumber(rec.validCount ?? rec.valid_count, 0),
        importedCount: asNumber(rec.importedCount ?? rec.imported_count, 0),
        createdSuiteCount: asNumber(rec.createdSuiteCount ?? rec.created_suite_count, 0),
        errors: Array.isArray(rec.errors)
          ? rec.errors.map((e) => {
              const item = asRecord(e);
              return { rowNumber: asNumber(item.rowNumber ?? item.row_number, 0), reason: asString(item.reason, '') };
            })
          : [],
        rows: Array.isArray(rec.rows)
          ? rec.rows.map((r) => {
              const item = asRecord(r);
              return {
                rowNumber: asNumber(item.rowNumber ?? item.row_number, 0),
                valid: Boolean(item.valid),
                title: asString(item.title, '') || undefined,
                path: asString(item.path, '') || undefined,
                suiteId: item.suiteId ?? null,
                createSuite: Boolean(item.createSuite),
                reason: asString(item.reason, '') || undefined,
              };
            })
          : [],
      };
    },

    searchProjectRequirements: async (params = {}) => {
      const query: Record<string, unknown> = {};
      if (params.projectId?.trim()) query.projectId = params.projectId.trim();
      if (params.search?.trim()) query.search = params.search.trim();
      const raw = await request<unknown>({ action: 'ipdRequirementsList', method: 'GET', params: query });
      const rec = asRecord(raw);
      const list = Array.isArray(raw)
        ? raw
        : Array.isArray(rec.items)
          ? rec.items
          : Array.isArray(rec.rows)
            ? rec.rows
            : [];
      return list
        .map(asRecord)
        .filter((item) => Boolean(asString(item.reqCode ?? item.req_code ?? item.code ?? item.id).trim()))
        .map((item) => ({
          id: item.id ?? item.reqId ?? item.req_id ?? '',
          reqCode: asString(item.reqCode ?? item.req_code ?? item.code, String(item.id ?? '')),
          title: asString(item.title ?? item.reqTitle ?? item.req_title ?? item.name, ''),
          priority: asString(item.priority, '') || undefined,
          status: asString(item.status, '') || undefined,
          projectId: asString(item.projectId ?? item.project_id, '') || undefined,
        }));
    },

    uploadTestRunEvidence: async (input) => {
      const payload: Record<string, unknown> = {
        runId: toPositiveIntOrNull(input.runId) ?? Number(input.runId),
        filename: input.filename,
        contentBase64: input.contentBase64,
      };
      if (input.mimeType) payload.mimeType = input.mimeType;
      const raw = await request<unknown>({ action: 'testPlanRunEvidenceUpload', method: 'POST', data: payload });
      const rec = asRecord(raw);
      return normalizeEvidenceItem(rec.attachment ?? rec.item ?? raw);
    },

    listTestRunEvidence: async (runId, offset = 0) => {
      const raw = await request<unknown>({
        action: 'testPlanRunEvidenceList',
        method: 'GET',
        params: { runId: toPositiveIntOrNull(runId) ?? runId, offset },
      });
      const rec = asRecord(raw);
      const list = Array.isArray(raw) ? raw : Array.isArray(rec.items) ? rec.items : [];
      return list.map(normalizeEvidenceItem);
    },

    getTestPlanFullReport: async (planId) => {
      const raw = await request<unknown>({
        action: 'testPlanReportGet',
        method: 'GET',
        params: { planId: toPositiveIntOrNull(planId) ?? planId },
      });
      const rec = asRecord(raw);
      const rel = asRecord(rec.releaseRecommendation ?? rec.release_recommendation);
      const roundsRaw = Array.isArray(rec.rounds) ? rec.rounds : [];
      const issuesRaw = Array.isArray(rec.openIssues ?? rec.open_issues) ? (rec.openIssues ?? rec.open_issues) : [];
      const devsRaw = Array.isArray(rec.deviations) ? rec.deviations : [];
      const signRaw = Array.isArray(rec.signOff ?? rec.sign_off) ? (rec.signOff ?? rec.sign_off) : [];
      return {
        plan: normalizePlan(rec.plan ?? {}),
        rounds: roundsRaw.map((entry: unknown) => {
          const item = asRecord(entry);
          const roundNo = Math.max(1, asNumber(item.roundNo ?? item.round_no, 1));
          return {
            id: item.id ?? roundNo,
            roundNo,
            name: asString(item.name, `第 ${roundNo} 轮`),
            scope: asString(item.scope, 'all'),
            changeNote: asString(item.changeNote ?? item.change_note, ''),
            hwVersion: asString(item.hwVersion ?? item.hw_version, ''),
            fwVersion: asString(item.fwVersion ?? item.fw_version, ''),
            swVersion: asString(item.swVersion ?? item.sw_version, ''),
            startedAt: item.startedAt ?? item.started_at ? String(item.startedAt ?? item.started_at).slice(0, 10) : null,
            summary: item.summary ? normalizePlan({ stats: item.summary }).stats : computeRunsStats([]),
            passRateDelta: item.passRateDelta === null || item.passRateDelta === undefined
              ? null
              : asNumber(item.passRateDelta, 0),
          };
        }),
        openIssues: issuesRaw.map((entry: unknown) => {
          const item = asRecord(entry);
          return {
            id: item.id ?? '',
            issueCode: asString(item.issueCode ?? item.issue_code, ''),
            title: asString(item.title, ''),
            status: asString(item.status, 'open'),
            severity: asString(item.severity, 'S1'),
          };
        }),
        releaseRecommendation: {
          eligible: Boolean(rel.eligible),
          blockingCount: asNumber(rel.blockingCount ?? rel.blocking_count, 0),
          unresolvedCount: asNumber(rel.unresolvedCount ?? rel.unresolved_count, 0),
          threshold: asNumber(rel.threshold, 95),
          advice: asString(rel.advice, rel.eligible ? '建议发布' : '暂缓发布'),
        },
        deviations: devsRaw.map((entry: unknown) => {
          const item = asRecord(entry);
          const [normalized] = normalizeStepResults([item]);
          return {
            ...(normalized ?? { stepIndex: 0, measuredValue: null, autoVerdict: 'fail' as const, deviation: null }),
            runId: item.runId ?? item.run_id ?? '',
            caseCode: asString(item.caseCode ?? item.case_code, ''),
            roundNo: Math.max(1, asNumber(item.roundNo ?? item.round_no, 1)),
          };
        }),
        signOff: signRaw.map((entry: unknown) => {
          const item = asRecord(entry);
          return {
            role: asString(item.role, ''),
            signature: item.signature ? String(item.signature) : null,
            signedAt: item.signedAt ? String(item.signedAt) : null,
          };
        }),
      };
    },

    runTestCaseAiReview: async (input = {}) => {
      const payload: Record<string, unknown> = {};
      if (input.projectId?.trim()) payload.projectId = input.projectId.trim();
      const suiteId = toPositiveIntOrNull(input.suiteId);
      if (suiteId !== null) payload.suiteId = suiteId;
      const planId = toPositiveIntOrNull(input.planId);
      if (planId !== null) payload.planId = planId;
      const raw = await request<unknown>({ action: 'testCaseAiReviewRun', method: 'POST', data: payload });
      const rec = asRecord(raw);
      const sum = asRecord(rec.summary);
      const findingsRaw = Array.isArray(rec.findings) ? rec.findings : [];
      return {
        score: asNumber(rec.score, 0),
        coverageRate: asNumber(rec.coverageRate ?? rec.coverage_rate, 0),
        summary: {
          requirements: asNumber(sum.requirements, 0),
          covered: asNumber(sum.covered, 0),
          cases: asNumber(sum.cases, 0),
          findings: asNumber(sum.findings, findingsRaw.length),
        },
        findings: findingsRaw.map((entry: unknown) => {
          const item = asRecord(entry);
          const draft = asRecord(item.draft);
          const sevRaw = String(item.severity ?? 'medium').toLowerCase();
          const severity: 'high' | 'medium' | 'low' =
            sevRaw === 'high' || sevRaw === 'low' ? sevRaw : 'medium';
          const stepsRaw = Array.isArray(draft.steps) ? draft.steps : [];
          return {
            kind: asString(item.kind, 'coverage'),
            severity,
            message: asString(item.message, ''),
            draft: {
              title: asString(draft.title, ''),
              projectId: draft.projectId ?? null,
              suiteId: toPositiveIntOrNull(draft.suiteId),
              caseType: normalizeCaseTypeCode(draft.caseType),
              priority: normalizePriority(draft.priority),
              ownerRole: asString(draft.ownerRole, '测试工程师'),
              preconditions: asString(draft.preconditions, ''),
              linkedReqIds: normalizeStringArray(draft.linkedReqIds),
              steps: stepsRaw.map((s: unknown) => {
                const sr = asRecord(s);
                return {
                  step: asString(sr.step ?? sr.action, ''),
                  expected: asString(sr.expected, ''),
                  ...(asOptionalNumber(sr.minValue) !== undefined ? { minValue: asOptionalNumber(sr.minValue) } : {}),
                  ...(asOptionalNumber(sr.maxValue) !== undefined ? { maxValue: asOptionalNumber(sr.maxValue) } : {}),
                  ...(asString(sr.unit, '').trim() ? { unit: asString(sr.unit, '').trim() } : {}),
                };
              }),
            },
          };
        }),
      };
    },

    adoptTestCaseAiFindings: async (input) => {
      const payload: Record<string, unknown> = {
        items: input.items,
      };
      if (input.projectId?.trim()) payload.projectId = input.projectId.trim();
      const suiteId = toPositiveIntOrNull(input.suiteId);
      if (suiteId !== null) payload.suiteId = suiteId;
      const raw = await request<unknown>({ action: 'testCaseAiReviewAdopt', method: 'POST', data: payload });
      const rec = asRecord(raw);
      return {
        ok: Boolean(rec.ok ?? true),
        createdCount: asNumber(rec.createdCount ?? rec.created_count, 0),
        skippedCount: asNumber(rec.skippedCount ?? rec.skipped_count, 0),
        caseIds: Array.isArray(rec.caseIds) ? rec.caseIds.map((v) => asNumber(v, 0)).filter((v) => v > 0) : [],
      };
    },
  };
}

export function useTestMgmtApi(explicitClient?: APIClientLike | null): TestMgmtApiClient {
  useEffect(() => {
    if (explicitClient) setTestMgmtApiClient(explicitClient);
  }, [explicitClient]);

  return useMemo(() => createTestMgmtApi(explicitClient ?? activeHostClient), [explicitClient]);
}
