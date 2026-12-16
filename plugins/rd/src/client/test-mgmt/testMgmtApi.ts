import { useEffect, useLayoutEffect, useMemo } from 'react';
import type { APIClientLike } from '@nocobase/client';
import { canceled } from '../api/feedback';
import { registerTransport } from '../api/injectAllApiClients';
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
export type TestCaseTypeCode = 'functional' | 'regression' | 'hardware' | 'emc' | 'exproof' | 'reliability';
export type TestPlanStatus = 'draft' | 'in_progress' | 'blocked' | 'completed';
export type ServerTestPlanStatus = 'draft' | 'running' | 'completed' | 'archived';
export type TestPlanStage = 'EVT' | 'DVT' | 'PVT' | '回归' | '认证' | '其他';
export type TestCoverageStatus = 'passed' | 'open_loop' | 'uncovered';

export interface TestCaseStep {
  no: number;
  action: string;
  expected: string;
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
  ownerName: string;
  status: TestPlanStatus;
  targetReviewNode: string;
  reviewBound: boolean;
  stats: TestPlanStats;
  updatedAt: string;
  lockVersion?: number;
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
  caseId: number | string;
  caseCode: string;
  title: string;
  suiteName: string;
  priority: TestPriority;
  caseType: string;
  linkedReqCodes: string[];
  precondition: string;
  steps: TestCaseStep[];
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
  latestResult: TestRunResult | 'uncovered';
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
  ownerName?: string;
  targetReviewNode?: string;
  status?: TestPlanStatus;
}

export interface TestPlanUpdateInput {
  id: number | string;
  name?: string;
  projectId?: string;
  stage?: string;
  testType?: string;
  ownerName?: string;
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
  expectedLockVersion?: number;
}

export interface TestPlanRunCreateIssueInput {
  runId: number | string;
  title?: string;
  severity?: string;
  description?: string;
  reproSteps?: string;
  assigneeRole?: string;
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
    projectId?: string;
    testType?: string;
    status?: string;
    search?: string;
    page?: number;
    pageSize?: number;
  }): Promise<TestPlanListResponse>;
  createPlan(input: TestPlanCreateInput): Promise<TestPlanRecord>;
  updatePlan(input: TestPlanUpdateInput): Promise<TestPlanRecord>;
  addCasesToPlan(input: { planId: number | string; caseIds: Array<number | string> }): Promise<{ addedCount: number }>;
  listPlanRuns(filter: {
    planId: number | string;
    suiteName?: string;
    result?: string;
    search?: string;
  }): Promise<TestPlanRunsListResponse>;
  recordPlanRun(input: TestPlanRunRecordInput): Promise<TestPlanRunRecord>;
  createIssueFromRun(input: TestPlanRunCreateIssueInput): Promise<TestPlanRunCreateIssueResponse>;
  getCoverageReport(filter?: { projectId?: string }): Promise<TestCoverageReportResponse>;
}

// ==================== Labels & Enum Mapping ====================

export const TEST_CASE_TYPE_LABELS: Record<TestCaseTypeCode, string> = {
  functional: '功能测试',
  regression: '软件回归',
  hardware: '硬件测试',
  emc: 'EMC 认证',
  exproof: '防爆与安规',
  reliability: '环境可靠性',
};

export const TEST_CASE_TYPE_OPTIONS: ReadonlyArray<{ value: TestCaseTypeCode; label: string }> = [
  { value: 'functional', label: '功能测试' },
  { value: 'regression', label: '软件回归' },
  { value: 'hardware', label: '硬件测试' },
  { value: 'emc', label: 'EMC 认证' },
  { value: 'exproof', label: '防爆与安规' },
  { value: 'reliability', label: '环境可靠性' },
];

export const TEST_PLAN_TYPE_LABELS: Readonly<Record<string, string>> = {
  hardware: '硬件功能',
  firmware: '固件软件',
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

export function formatTestPlanTypeLabel(testType?: string | null): string {
  const raw = (testType ?? '').trim();
  if (!raw) return '—';
  const mapped = TEST_PLAN_TYPE_LABELS[raw.toLowerCase()];
  return mapped ?? TEST_CASE_TYPE_LABELS[raw as TestCaseTypeCode] ?? raw;
}

export const PLAN_STATUS_LABELS: Record<TestPlanStatus, { label: string; tone: 'quiet' | 'info' | 'warn' | 'ok' }> = {
  draft: { label: '草稿', tone: 'quiet' },
  in_progress: { label: '进行中', tone: 'info' },
  blocked: { label: '阻塞中', tone: 'warn' },
  completed: { label: '已完成', tone: 'ok' },
};

export const RUN_RESULT_LABELS: Record<TestRunResult | 'uncovered', { label: string; tone: 'ok' | 'danger' | 'warn' | 'quiet' }> = {
  pass: { label: '通过', tone: 'ok' },
  fail: { label: '失败', tone: 'danger' },
  block: { label: '阻塞', tone: 'warn' },
  untested: { label: '未测', tone: 'quiet' },
  uncovered: { label: '未覆盖', tone: 'quiet' },
};

export const COVERAGE_STATUS_LABELS: Record<TestCoverageStatus, { label: string; tone: 'ok' | 'warn' | 'danger' }> = {
  passed: { label: '已通过', tone: 'ok' },
  open_loop: { label: '待闭环', tone: 'warn' },
  uncovered: { label: '未覆盖', tone: 'danger' },
};

export const PRIORITY_TONE: Record<TestPriority, 'danger' | 'warn' | 'quiet'> = {
  P0: 'danger',
  P1: 'warn',
  P2: 'quiet',
  P3: 'quiet',
};

export const DEFAULT_TEST_TYPES = [
  '硬件型式试验',
  '量产准出',
  '软件回归',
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
  if (s === 'functional' || s === 'regression' || s === 'hardware' || s === 'emc' || s === 'exproof' || s === 'reliability') {
    return s;
  }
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
  if (s === 'completed' || s === 'done' || s === 'finished' || s === 'archived' || s === '已完成') return 'completed';
  if (s === 'blocked' || s === '阻塞中' || s === '已阻塞') return 'blocked';
  if (s === 'draft' || s === 'not_started' || s === '未开始' || s === '草稿') return 'draft';
  if (blockedCount > 0 && (s === 'running' || s === 'in_progress' || s === '进行中')) return 'blocked';
  return 'in_progress';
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
    return {
      no: asNumber(rec.no ?? rec.stepNo ?? rec.step_no, idx + 1),
      action: asString(rec.step ?? rec.action ?? rec.description, ''),
      expected: asString(rec.expected ?? rec.expectedResult ?? rec.expected_result, ''),
    };
  });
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
  return {
    id: r.id ?? r.planId ?? r.plan_id ?? '',
    planCode: asString(r.planCode ?? r.plan_code ?? r.code, String(r.id ?? '')),
    name: asString(r.name ?? r.title, ''),
    projectId: asString(r.projectId ?? r.project_id, ''),
    projectName: asString(r.projectName ?? r.project_name ?? r.project, ''),
    stage: normalizeStage(r.stage ?? r.phase),
    testType: asString(r.testType ?? r.test_type ?? r.type, '功能测试'),
    ownerName: asString(r.ownerName ?? r.owner_name ?? r.ownerRole ?? r.owner_role ?? r.owner, '—'),
    status: normalizePlanStatus(r.status, block),
    targetReviewNode: reviewGateKey,
    reviewBound: Boolean(r.reviewBound ?? r.review_bound ?? r.reviewGateKey ?? r.review_gate_key ?? r.boundReviewNodeKey ?? r.bound_review_node_key),
    stats: { total, executed, pass, fail, block, untested, retest, passRate },
    updatedAt: asString(r.updatedAt ?? r.updated_at, '').slice(0, 10),
    lockVersion: r.lockVersion ?? r.lock_version,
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

function normalizeCoverageStatus(
  raw: unknown,
  linkedCaseCount: number,
  latest: TestRunResult | 'uncovered',
  issues: string[],
): TestCoverageStatus {
  const s = String(raw ?? '').trim().toLowerCase();
  if (s === 'passed' || s === 'covered' || s === '已通过') return 'passed';
  if (s === 'uncovered' || s === '未覆盖') return 'uncovered';
  if (s === 'open_loop' || s === 'failing' || s === 'pending' || s === '待闭环') return 'open_loop';
  if (linkedCaseCount === 0 || latest === 'uncovered') return 'uncovered';
  if (latest === 'pass' && issues.length === 0) return 'passed';
  return 'open_loop';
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
    const rawLatestVal = rec.latestResult ?? rec.latest_result ?? rec.latest;
    const rawLatest = rawLatestVal === null || rawLatestVal === undefined
      ? (linkedCaseCount === 0 ? 'uncovered' : 'untested')
      : String(rawLatestVal).trim().toLowerCase();
    const latestResult: TestRunResult | 'uncovered' =
      rawLatest === 'uncovered' || rawLatest === '未覆盖' || linkedCaseCount === 0
        ? 'uncovered'
        : normalizeRunResult(rawLatest);
    const linkedIssues = normalizeStringArray(rec.linkedIssues ?? rec.linked_issues ?? rec.bugs ?? rec.issueCodes);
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
      coverageStatus: normalizeCoverageStatus(rec.coverageStatus ?? rec.coverage_status, linkedCaseCount, latestResult, linkedIssues),
      latestPlanId: rec.latestPlanId ?? rec.latest_plan_id ?? null,
    };
  });

  const k = asRecord(r.kpis ?? r.summary);
  const totalReqs = asNumber(k.totalRequirements ?? k.total_requirements ?? r.totalRequirements, rtm.length);
  const coveredReqs = asNumber(
    k.coveredRequirements ?? k.covered_requirements ?? r.coveredCount,
    rtm.filter((item) => item.coverageStatus === 'passed').length,
  );
  const linkedRequirementsCount = asNumber(
    k.linkedRequirementsCount ?? k.linked_requirements_count ?? r.linkedRequirementsCount,
    r.uncoveredCount != null
      ? totalReqs - asNumber(r.uncoveredCount, 0)
      : rtm.length === totalReqs
        ? rtm.filter((item) => item.linkedCaseCount > 0).length
        : coveredReqs + asNumber(r.failingCount, 0),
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
    ? Math.round((linkedRequirementsCount / totalReqs) * 1000) / 10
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

// ==================== Transport Registration & API Client ====================

let activeHostClient: APIClientLike | null = null;

export function setTestMgmtApiClient(client: APIClientLike | null): void {
  activeHostClient = client;
}

registerTransport(setTestMgmtApiClient);

function getAuthHeaders(hostClient: APIClientLike | null): Record<string, string> {
  const headers: Record<string, string> = {};
  const authApi = (
    hostClient as unknown as {
      auth?: {
        getToken?: () => string;
        authenticator?: string;
        getAuthenticator?: () => string;
      };
    } | null
  )?.auth;

  try {
    const token = authApi?.getToken?.();
    if (typeof token === 'string' && token.trim()) {
      headers.Authorization = `Bearer ${token.trim()}`;
    }
    const authenticator = authApi?.getAuthenticator?.() ?? authApi?.authenticator;
    if (typeof authenticator === 'string' && authenticator.trim()) {
      headers['X-Authenticator'] = authenticator.trim();
    }
  } catch {
    // Ignore client auth lookup errors
  }

  if (typeof window !== 'undefined' && window.localStorage) {
    if (!headers.Authorization) {
      const stored = window.localStorage.getItem('NOCOBASE_TOKEN');
      if (stored) headers.Authorization = `Bearer ${stored}`;
    }
    if (!headers['X-Authenticator']) {
      const storedAuth = window.localStorage.getItem('NOCOBASE_AUTH');
      if (storedAuth) headers['X-Authenticator'] = storedAuth;
    }
  }
  return headers;
}

function unwrapData<T>(payload: unknown): T {
  if (
    payload &&
    typeof payload === 'object' &&
    'data' in (payload as Record<string, unknown>) &&
    (payload as Record<string, unknown>).data !== undefined
  ) {
    return (payload as Record<string, unknown>).data as T;
  }
  return payload as T;
}

function extractError(
  status: number,
  payload: unknown,
  fallbackMessage: string,
): { code: string; message: string; details?: Record<string, unknown> } {
  const obj = (payload && typeof payload === 'object' ? payload : null) as Record<string, any> | null;
  const nested = obj?.error && typeof obj.error === 'object' ? obj.error : null;
  const firstNb = Array.isArray(obj?.errors) ? obj.errors[0] : null;
  const code =
    (typeof nested?.code === 'string' && nested.code) ||
    (typeof obj?.code === 'string' && obj.code) ||
    (typeof firstNb?.code === 'string' && firstNb.code) ||
    `TEST_MGMT_HTTP_${status}`;
  const message =
    (typeof nested?.message === 'string' && nested.message) ||
    (typeof obj?.message === 'string' && obj.message) ||
    (typeof firstNb?.message === 'string' && firstNb.message) ||
    fallbackMessage;
  const details =
    (nested?.details && typeof nested.details === 'object' ? nested.details : undefined) ??
    (obj?.details && typeof obj.details === 'object' ? obj.details : undefined);
  return { code, message, details };
}

export function createTestMgmtApi(
  hostClient: APIClientLike | null = activeHostClient,
): TestMgmtApiClient {
  async function request<T>(options: {
    action: string;
    method?: 'GET' | 'POST';
    params?: Record<string, unknown>;
    data?: unknown;
  }): Promise<T> {
    const method = options.method ?? 'GET';
    const client = hostClient ?? activeHostClient;

    if (client && typeof client.request === 'function') {
      try {
        const res = await client.request({
          url: `rdWorkbench:${options.action}`,
          method: method.toLowerCase(),
          params: options.params,
          data: options.data,
        });
        return unwrapData<T>(res.data);
      } catch (err: any) {
        if (canceled(err)) throw err;
        const status = Number(err?.response?.status ?? err?.status ?? 500);
        const { code, message, details } = extractError(
          status,
          err?.response?.data,
          err?.message || `请求失败 (${status})`,
        );
        throw new TestMgmtApiError(status, code, message, details);
      }
    }

    const search = new URLSearchParams();
    if (options.params) {
      for (const [k, v] of Object.entries(options.params)) {
        if (v !== undefined && v !== null && v !== '') {
          search.set(k, String(v));
        }
      }
    }
    const qs = search.toString();
    const endpoint = `/api/rdWorkbench:${options.action}${qs ? `?${qs}` : ''}`;
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...getAuthHeaders(client),
    };
    const init: RequestInit = { method, credentials: 'same-origin', headers };
    if (method === 'POST' && options.data !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(options.data);
    }

    const response = await fetch(endpoint, init);
    let raw: unknown = null;
    try {
      raw = await response.json();
    } catch {
      raw = null;
    }
    if (!response.ok) {
      const { code, message, details } = extractError(
        response.status,
        raw,
        `请求失败 (${response.status})`,
      );
      throw new TestMgmtApiError(response.status, code, message, details);
    }
    return unwrapData<T>(raw);
  }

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
        .map((s) => ({ step: s.action.trim(), expected: s.expected.trim() }))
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
      if (input.suiteId !== undefined) payload.suiteId = toPositiveIntOrNull(input.suiteId);
      if (input.title !== undefined) payload.title = input.title.trim();
      if (input.caseType !== undefined) payload.caseType = normalizeCaseTypeCode(input.caseType);
      if (input.priority !== undefined) payload.priority = normalizePriority(input.priority);
      if (input.precondition !== undefined) payload.preconditions = input.precondition.trim();
      if (input.steps !== undefined) {
        payload.steps = input.steps
          .map((s) => ({ step: s.action.trim(), expected: s.expected.trim() }))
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
      if (input.ownerName?.trim()) payload.ownerRole = input.ownerName.trim();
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
      if (input.ownerName !== undefined) payload.ownerRole = input.ownerName.trim();
      if (input.status !== undefined) payload.status = toServerPlanStatus(input.status);
      if (input.reviewGateKey !== undefined) {
        payload.reviewGateKey = input.reviewGateKey;
      } else if (input.reviewBound === true) {
        payload.reviewGateKey = (input.targetReviewNode || 'TR4A').trim();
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

    addCasesToPlan: async (input) => {
      const payload = {
        planId: toPositiveIntOrNull(input.planId) ?? Number(input.planId),
        caseIds: input.caseIds.map((id) => toPositiveIntOrNull(id) ?? Number(id)),
      };
      const raw = await request<unknown>({ action: 'testPlanAddCases', method: 'POST', data: payload });
      const rec = asRecord(raw);
      return { addedCount: asNumber(rec.addedCount ?? rec.added_count ?? rec.createdCount ?? rec.count, input.caseIds.length) };
    },

    listPlanRuns: async (filter) => {
      const raw = await request<unknown>({
        action: 'testPlanRunsList',
        method: 'GET',
        params: { ...filter, planId: toPositiveIntOrNull(filter.planId) ?? filter.planId },
      });
      const rec = asRecord(raw);
      const list = Array.isArray(raw) ? raw : Array.isArray(rec.items) ? rec.items : Array.isArray(rec.runs) ? rec.runs : [];
      const items = list.map(normalizeRun);
      const summary = rec.summary ? normalizePlan({ stats: rec.summary }).stats : computeRunsStats(items);
      return {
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
  };
}

export function useTestMgmtApi(explicitClient?: APIClientLike | null): TestMgmtApiClient {
  useEffect(() => {
    if (explicitClient) setTestMgmtApiClient(explicitClient);
  }, [explicitClient]);

  return useMemo(() => createTestMgmtApi(explicitClient ?? activeHostClient), [explicitClient]);
}
