import { coverageStatusFor } from '../../shared/testCoverage';
import { allocationCodes, projectScope } from '../project-scope';
import type { Database } from '@nocobase/database';
import type { IpdIssueRecord } from '../../shared/ipd-ops/types';
import { createIpdIssue } from '../ipd-ops/issues-service';
import { listProjectReviewGates, type ProjectReviewGate } from '../ipd-ops/reviews-service';
import { matchesReviewGate } from './hooks';
import {
  assertCasUpdated,
  assertTestMgmtZeroPii,
  isUniqueConstraintError,
  nextSeqNumber,
  readCollectionRowsSafe,
  requireModel,
  runInTestTx,
  TestMgmtError,
  toIso,
  toNullableIso,
  toPlainRow,
  toWorkbenchActor,
  txOpts,
  type TestMgmtActor,
} from './errors';
export { markLinkedTestRunsRetestNeeded } from './hooks';
import {
  buildTestCoverageCsv,
  CLOSED_ISSUE_RETEST_STATUSES,
  TEST_CASE_PRIORITIES,
  TEST_CASE_STATUSES,
  TEST_CASE_TYPES,
  TEST_PLAN_STAGES,
  TEST_PLAN_STATUSES,
  TestCaseCreateSchema,
  TestCaseUpdateSchema,
  TestPlanAddCasesSchema,
  TestPlanCreateSchema,
  TestPlanRunCreateIssueSchema,
  TestPlanRunRecordSchema,
  TestPlanUpdateSchema,
  TestSuiteCreateSchema,
  TestSuiteUpdateSchema,
  type TestCaseHistoryEntry,
  type TestCaseHistoryResponse,
  type TestCasePriority,
  type TestCaseRecord,
  type TestCasesListFilter,
  type TestCasesListResponse,
  type TestCaseStatus,
  type TestCaseStep,
  type TestCaseType,
  type TestCoverageReportResponse,
  type TestPlanModuleCount,
  type TestPlanRecord,
  type TestPlanRunRecord,
  type TestPlanRunsListFilter,
  type TestPlanRunsListResponse,
  type TestPlansListFilter,
  type TestPlansListResponse,
  type TestPlanStage,
  type TestPlanStatus,
  type TestPlanSummaryCounts,
  type TestRtmLinkedIssue,
  type TestRtmRow,
  type TestRunResult,
  type TestSuiteRecord,
  type TestSuitesListFilter,
  type TestSuitesListResponse,
  type TestSuiteTreeNode,
} from './types';

const RESULT_SEVERITY_ORDER: Record<TestRunResult, number> = {
  fail: 5,
  blocked: 4,
  retest_needed: 3,
  untested: 2,
  pass: 1,
};

function roundPct(numerator: number, denominator: number): number {
  if (denominator <= 0) return 0;
  return Math.round((numerator / denominator) * 1000) / 10;
}

function normalizeSteps(raw: unknown): TestCaseStep[] {
  if (!Array.isArray(raw)) return [];
  const out: TestCaseStep[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const step = String(rec.step ?? '').trim();
    if (!step) continue;
    out.push({
      step,
      expected: String(rec.expected ?? '').trim(),
    });
  }
  return out;
}

function normalizeLinkedReqIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const val = String(item ?? '').trim();
    if (!val || seen.has(val)) continue;
    seen.add(val);
    out.push(val);
  }
  return out;
}

function isIssueOpen(issueStatus: string | null | undefined): boolean {
  const s = String(issueStatus ?? '').trim().toLowerCase();
  if (!s) return true;
  return !CLOSED_ISSUE_RETEST_STATUSES.has(s);
}

function mapSuiteRow(raw: Record<string, any>, caseCount = 0): TestSuiteRecord {
  return {
    id: Number(raw.id ?? 0),
    suiteCode: String(raw.suite_code ?? ''),
    parentId: raw.parent_id !== null && raw.parent_id !== undefined ? Number(raw.parent_id) : null,
    name: String(raw.name ?? ''),
    productLine: String(raw.product_line ?? ''),
    standardTag: String(raw.standard_tag ?? ''),
    sortOrder: Number(raw.sort_order ?? 0),
    createdBy: String(raw.created_by ?? ''),
    caseCount,
    createdAt: toIso(raw.created_at ?? raw.createdAt),
    updatedAt: toIso(raw.updated_at ?? raw.updatedAt),
  };
}

function mapCaseRow(
  raw: Record<string, any>,
  suiteName = '',
  latestResult: TestRunResult | null = null,
): TestCaseRecord {
  return {
    id: Number(raw.id ?? 0),
    caseCode: String(raw.case_code ?? ''),
    suiteId: raw.suite_id !== null && raw.suite_id !== undefined ? Number(raw.suite_id) : null,
    suiteName,
    title: String(raw.title ?? ''),
    caseType: (raw.case_type || 'functional') as TestCaseType,
    priority: (raw.priority || 'P1') as TestCasePriority,
    status: (raw.status || 'active') as TestCaseStatus,
    preconditions: String(raw.preconditions ?? ''),
    steps: normalizeSteps(raw.steps_json),
    linkedReqIds: normalizeLinkedReqIds(raw.linked_req_ids),
    ownerRole: String(raw.owner_role ?? '测试工程师'),
    lockVersion: Number(raw.lock_version ?? 1),
    createdBy: String(raw.created_by ?? ''),
    latestResult,
    createdAt: toIso(raw.created_at ?? raw.createdAt),
    updatedAt: toIso(raw.updated_at ?? raw.updatedAt),
  };
}

export function computePlanSummary(
  runs: ReadonlyArray<Record<string, any>>,
  issuesById: ReadonlyMap<number, Record<string, any>>,
): TestPlanSummaryCounts {
  let passCount = 0;
  let failCount = 0;
  let blockedCount = 0;
  let retestCount = 0;
  let untestedCount = 0;
  const openIssueIds = new Set<number>();

  for (const r of runs) {
    const res = String(r.result ?? 'untested') as TestRunResult;
    if (res === 'pass') passCount += 1;
    else if (res === 'fail') failCount += 1;
    else if (res === 'blocked') blockedCount += 1;
    else if (res === 'retest_needed') retestCount += 1;
    else untestedCount += 1;

    const issueId =
      r.linked_issue_id !== null && r.linked_issue_id !== undefined
        ? Number(r.linked_issue_id)
        : null;
    if (issueId && Number.isFinite(issueId)) {
      const issueRow = issuesById.get(issueId);
      if (issueRow) {
        if (isIssueOpen(issueRow.status)) {
          openIssueIds.add(issueId);
        }
      } else if (res === 'fail' || res === 'blocked') {
        openIssueIds.add(issueId);
      }
    }
  }

  const totalCases = runs.length;
  return {
    totalCases,
    passCount,
    failCount,
    blockedCount,
    retestCount,
    untestedCount,
    passRate: roundPct(passCount, totalCases),
    openDefectCount: openIssueIds.size,
  };
}

function findReviewGates(
  gates: readonly ProjectReviewGate[],
  projectId: string,
  gateKey: string,
): ProjectReviewGate[] {
  const own = gates.filter((gate) => gate.projectId === projectId);
  const exact = own.filter((gate) => gate.nodeKey.toLowerCase() === gateKey.trim().toLowerCase());
  return exact.length ? exact : own.filter((gate) => matchesReviewGate(gateKey, gate));
}

/** Resolves user input to one active review gate of the project, or rejects with 400. */
async function requireReviewGate(
  db: Database,
  rawProjectId: unknown,
  gateKey: string,
): Promise<ProjectReviewGate> {
  const projectId = String(rawProjectId ?? '').trim();
  if (!projectId) {
    throw new TestMgmtError(
      'REVIEW_GATE_PROJECT_REQUIRED',
      400,
      '测试计划尚未关联项目，无法关联评审准出，请先选择所属项目',
    );
  }
  const matched = findReviewGates(await listProjectReviewGates(db, [projectId]), projectId, gateKey);
  if (matched.length === 1) return matched[0]!;
  if (matched.length > 1) {
    throw new TestMgmtError(
      'REVIEW_GATE_AMBIGUOUS',
      400,
      `目标评审节点「${gateKey}」在本项目中对应多个评审节点，请从下拉列表中选择具体节点`,
      { projectId, reviewGateKey: gateKey },
    );
  }
  throw new TestMgmtError(
    'REVIEW_GATE_NOT_MATCHED',
    400,
    `目标评审节点「${gateKey}」未匹配到本项目的有效评审节点，请从本项目评审节点中重新选择`,
    { projectId, reviewGateKey: gateKey },
  );
}

/** Loads gates only for projects whose plans carry a review key. */
function gatesForPlans(
  db: Database,
  plans: ReadonlyArray<Record<string, any>>,
): Promise<ProjectReviewGate[]> {
  return listProjectReviewGates(
    db,
    plans.filter((plan) => plan.review_gate_key).map((plan) => String(plan.project_id ?? '')),
  );
}

function mapPlanRow(
  raw: Record<string, any>,
  summary: TestPlanSummaryCounts,
  gates: readonly ProjectReviewGate[],
): TestPlanRecord {
  const matched = raw.review_gate_key
    ? findReviewGates(gates, String(raw.project_id ?? '').trim(), String(raw.review_gate_key))
    : [];
  const gate = matched.length === 1 ? matched[0]! : null;
  return {
    id: Number(raw.id ?? 0),
    planCode: String(raw.plan_code ?? ''),
    projectId: String(raw.project_id ?? ''),
    stage: (raw.stage || 'DVT') as TestPlanStage,
    testType: String(raw.test_type ?? 'functional'),
    name: String(raw.name ?? ''),
    status: (raw.status || 'draft') as TestPlanStatus,
    ownerRole: String(raw.owner_role ?? '测试负责人'),
    plannedStart: raw.planned_start ? String(raw.planned_start) : null,
    plannedEnd: raw.planned_end ? String(raw.planned_end) : null,
    reviewGateKey: raw.review_gate_key ? String(raw.review_gate_key) : null,
    reviewBound: gate !== null,
    reviewNodeName: gate?.nodeName ?? null,
    lockVersion: Number(raw.lock_version ?? 1),
    createdBy: String(raw.created_by ?? ''),
    createdAt: toIso(raw.created_at ?? raw.createdAt),
    updatedAt: toIso(raw.updated_at ?? raw.updatedAt),
    ...summary,
  };
}

function mapRunRow(
  raw: Record<string, any>,
  caseRow?: Record<string, any>,
  issueRow?: Record<string, any>,
): TestPlanRunRecord {
  const linkedIssueId =
    raw.linked_issue_id !== null && raw.linked_issue_id !== undefined
      ? Number(raw.linked_issue_id)
      : null;
  return {
    id: Number(raw.id ?? 0),
    planId: Number(raw.plan_id ?? 0),
    caseId: Number(raw.case_id ?? 0),
    caseCode: String(raw.case_code ?? ''),
    caseTitle: String(raw.case_title ?? ''),
    suiteName: String(raw.suite_name ?? ''),
    result: (raw.result || 'untested') as TestRunResult,
    actualNote: String(raw.actual_note ?? ''),
    linkedIssueId,
    linkedIssueCode: raw.linked_issue_code ? String(raw.linked_issue_code) : null,
    linkedIssueStatus: issueRow?.status ? String(issueRow.status) : null,
    linkedIssueSeverity: issueRow?.severity ? String(issueRow.severity) : null,
    casePriority: caseRow?.priority ? (String(caseRow.priority) as TestCasePriority) : null,
    caseType: caseRow?.case_type ? (String(caseRow.case_type) as TestCaseType) : null,
    linkedReqIds: normalizeLinkedReqIds(caseRow?.linked_req_ids),
    preconditions: caseRow ? String(caseRow.preconditions ?? '') : '',
    steps: caseRow ? normalizeSteps(caseRow.steps_json) : [],
    executedBy: raw.executed_by ? String(raw.executed_by) : null,
    executedAt: toNullableIso(raw.executed_at),
    lockVersion: Number(raw.lock_version ?? 1),
    createdAt: toIso(raw.created_at ?? raw.createdAt),
    updatedAt: toIso(raw.updated_at ?? raw.updatedAt),
  };
}

function buildSuiteTree(items: readonly TestSuiteRecord[]): TestSuiteTreeNode[] {
  const byId = new Map<number, TestSuiteTreeNode>();
  for (const item of items) {
    byId.set(item.id, { ...item, totalCaseCount: item.caseCount, children: [] });
  }
  const roots: TestSuiteTreeNode[] = [];
  for (const node of byId.values()) {
    if (node.parentId !== null && byId.has(node.parentId)) {
      byId.get(node.parentId)!.children.push(node);
    } else {
      roots.push(node);
    }
  }
  const sortRecursive = (nodes: TestSuiteTreeNode[]): number => {
    nodes.sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
    let sum = 0;
    for (const node of nodes) {
      const childSum = sortRecursive(node.children);
      node.totalCaseCount = node.caseCount + childSum;
      sum += node.totalCaseCount;
    }
    return sum;
  };
  sortRecursive(roots);
  return roots;
}

function collectDescendantSuiteIds(
  rootId: number,
  suites: ReadonlyArray<Record<string, any>>,
): Set<number> {
  const result = new Set<number>([rootId]);
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const s of suites) {
      const sid = Number(s.id ?? 0);
      const pid = s.parent_id !== null && s.parent_id !== undefined ? Number(s.parent_id) : null;
      if (pid !== null && result.has(pid) && !result.has(sid)) {
        result.add(sid);
        expanded = true;
      }
    }
  }
  return result;
}

function runTimestampMs(raw: Record<string, any>): number {
  const val = raw.executed_at ?? raw.updated_at ?? raw.updatedAt ?? raw.created_at ?? raw.createdAt;
  if (!val) return 0;
  const ms = new Date(String(val)).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

// ==================== 1. Test Suites ====================

export async function listTestSuites(
  db: Database,
  filter: TestSuitesListFilter = {},
): Promise<TestSuitesListResponse> {
  const [suiteRows, caseRows] = await Promise.all([
    readCollectionRowsSafe(db, 'rd_test_suites'),
    readCollectionRowsSafe(db, 'rd_test_cases'),
  ]);

  const caseCountBySuite = new Map<number, number>();
  for (const c of caseRows) {
    if (String(c.status ?? '') === 'deprecated') continue;
    const sid = c.suite_id !== null && c.suite_id !== undefined ? Number(c.suite_id) : null;
    if (sid !== null) {
      caseCountBySuite.set(sid, (caseCountBySuite.get(sid) ?? 0) + 1);
    }
  }

  const productLine = (filter.productLine ?? '').trim().toLowerCase();
  const standardTag = (filter.standardTag ?? '').trim().toLowerCase();
  const search = (filter.search ?? '').trim().toLowerCase();

  const mapped = suiteRows
    .map((r) => mapSuiteRow(r, caseCountBySuite.get(Number(r.id ?? 0)) ?? 0))
    .filter((s) => {
      if (productLine && s.productLine.toLowerCase() !== productLine) return false;
      if (standardTag && s.standardTag.toLowerCase() !== standardTag) return false;
      if (filter.parentId !== undefined && s.parentId !== filter.parentId) return false;
      if (search) {
        const hit =
          s.suiteCode.toLowerCase().includes(search) ||
          s.name.toLowerCase().includes(search) ||
          s.productLine.toLowerCase().includes(search) ||
          s.standardTag.toLowerCase().includes(search);
        if (!hit) return false;
      }
      return true;
    })
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);

  return {
    total: mapped.length,
    items: mapped,
    tree: buildSuiteTree(mapped),
  };
}

export async function createTestSuite(
  db: Database,
  input: unknown,
  actor: TestMgmtActor,
): Promise<{ ok: true; suite: TestSuiteRecord }> {
  assertTestMgmtZeroPii(input, '测试套件');
  const parsed = TestSuiteCreateSchema.safeParse(input);
  if (!parsed.success) {
    throw new TestMgmtError('INVALID_TEST_SUITE', 400, '测试套件参数校验失败', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const data = parsed.data;
  const model = requireModel(db, 'rd_test_suites');

  if (data.parentId !== undefined && data.parentId !== null) {
    const parent = await model.findOne({ where: { id: data.parentId } });
    if (!parent) {
      throw new TestMgmtError('TEST_SUITE_NOT_FOUND', 404, `父级测试套件 #${data.parentId} 不存在`);
    }
  }

  for (let attempt = 0; attempt < 3; attempt++) {
    const existing = (await model.findAll()).map(toPlainRow);
    const suiteCode =
      data.suiteCode ??
      `TS-${String(
        nextSeqNumber(
          existing.map((r: any) => String(r.suite_code ?? '')),
          /^TS-(\d+)$/,
        ),
      ).padStart(4, '0')}`;

    if (existing.some((r: any) => String(r.suite_code) === suiteCode)) {
      if (data.suiteCode || attempt === 2) {
        throw new TestMgmtError('DUPLICATE_SUITE_CODE', 409, `测试套件编码已存在：${suiteCode}`, {
          suiteCode,
        });
      }
      continue;
    }

    try {
      const now = new Date();
      const created = await model.create({
        suite_code: suiteCode,
        parent_id: data.parentId ?? null,
        name: data.name,
        product_line: data.productLine,
        standard_tag: data.standardTag,
        sort_order: data.sortOrder,
        created_by: actor.userId,
        created_at: now,
        updated_at: now,
      });
      return { ok: true, suite: mapSuiteRow(toPlainRow(created), 0) };
    } catch (err) {
      if (!data.suiteCode && isUniqueConstraintError(err) && attempt < 2) {
        continue;
      }
      if (isUniqueConstraintError(err)) {
        throw new TestMgmtError('DUPLICATE_SUITE_CODE', 409, `测试套件编码已存在：${suiteCode}`, {
          suiteCode,
        });
      }
      throw err;
    }
  }

  throw new TestMgmtError('DUPLICATE_SUITE_CODE', 409, '测试套件编码分配冲突，请重试');
}

export async function updateTestSuite(
  db: Database,
  id: number,
  input: unknown,
  _actor: TestMgmtActor,
): Promise<{ ok: true; suite: TestSuiteRecord }> {
  if (!Number.isInteger(id) || id <= 0) {
    throw new TestMgmtError('INVALID_SUITE_ID', 400, '测试套件 ID 无效');
  }
  assertTestMgmtZeroPii(input, '测试套件更新');
  const parsed = TestSuiteUpdateSchema.safeParse(input);
  if (!parsed.success) {
    throw new TestMgmtError('INVALID_TEST_SUITE_UPDATE', 400, '更新测试套件参数校验失败', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const data = parsed.data;
  const model = requireModel(db, 'rd_test_suites');
  const row = await model.findOne({ where: { id } });
  if (!row) {
    throw new TestMgmtError('TEST_SUITE_NOT_FOUND', 404, `未找到测试套件 #${id}`);
  }
  const existing = toPlainRow(row);

  if (data.parentId !== undefined && data.parentId !== null) {
    if (data.parentId === id) {
      throw new TestMgmtError('SUITE_CYCLE_DETECTED', 400, '不能将测试套件的父级设为自身');
    }
    const allSuites = (await model.findAll()).map(toPlainRow);
    const byId = new Map<number, Record<string, any>>();
    for (const s of allSuites) byId.set(Number(s.id ?? 0), s);
    if (!byId.has(data.parentId)) {
      throw new TestMgmtError('TEST_SUITE_NOT_FOUND', 404, `目标父级测试套件 #${data.parentId} 不存在`);
    }
    let cursor: number | null = data.parentId;
    const visited = new Set<number>();
    while (cursor !== null) {
      if (cursor === id) {
        throw new TestMgmtError('SUITE_CYCLE_DETECTED', 400, '测试套件父子层级存在循环引用');
      }
      if (visited.has(cursor)) break;
      visited.add(cursor);
      const p = byId.get(cursor);
      cursor = p?.parent_id !== null && p?.parent_id !== undefined ? Number(p.parent_id) : null;
    }
  }

  const updates = {
    parent_id: data.parentId !== undefined ? data.parentId : existing.parent_id ?? null,
    name: data.name ?? existing.name,
    product_line: data.productLine ?? existing.product_line ?? '',
    standard_tag: data.standardTag ?? existing.standard_tag ?? '',
    sort_order: data.sortOrder ?? Number(existing.sort_order ?? 0),
    updated_at: new Date(),
  };

  await model.update(updates, { where: { id } });
  const [refreshed, caseRows] = await Promise.all([
    model.findOne({ where: { id } }),
    readCollectionRowsSafe(db, 'rd_test_cases', { suite_id: id }),
  ]);
  const caseCount = caseRows.filter((c) => String(c.status ?? '') !== 'deprecated').length;
  return {
    ok: true,
    suite: mapSuiteRow(refreshed ? toPlainRow(refreshed) : { ...existing, ...updates }, caseCount),
  };
}

// ==================== 2. Test Cases ====================

export async function listTestCases(
  db: Database,
  filter: TestCasesListFilter = {},
): Promise<TestCasesListResponse> {
  const [caseRows, suiteRows, runRows] = await Promise.all([
    readCollectionRowsSafe(db, 'rd_test_cases'),
    readCollectionRowsSafe(db, 'rd_test_suites'),
    readCollectionRowsSafe(db, 'rd_test_plan_runs'),
  ]);

  const suiteNameById = new Map<number, string>();
  for (const s of suiteRows) {
    suiteNameById.set(Number(s.id ?? 0), String(s.name ?? ''));
  }

  // Latest run result per caseId
  const latestRunByCase = new Map<number, Record<string, any>>();
  for (const r of runRows) {
    const cid = Number(r.case_id ?? 0);
    if (!cid) continue;
    const prev = latestRunByCase.get(cid);
    if (
      !prev ||
      runTimestampMs(r) > runTimestampMs(prev) ||
      (runTimestampMs(r) === runTimestampMs(prev) && Number(r.id ?? 0) > Number(prev.id ?? 0))
    ) {
      latestRunByCase.set(cid, r);
    }
  }

  const allowedSuiteIds =
    filter.suiteId !== undefined
      ? filter.includeSubSuites === false
        ? new Set<number>([filter.suiteId])
        : collectDescendantSuiteIds(filter.suiteId, suiteRows)
      : null;

  const search = (filter.search ?? '').trim().toLowerCase();
  const reqId = (filter.reqId ?? '').trim().toLowerCase();
  const priority = (filter.priority ?? '').trim();
  const caseType = (filter.caseType ?? '').trim();
  const status = (filter.status ?? '').trim();

  const allCases = caseRows
    .map((r) => {
      const sid = r.suite_id !== null && r.suite_id !== undefined ? Number(r.suite_id) : null;
      const latest = latestRunByCase.get(Number(r.id ?? 0));
      return mapCaseRow(
        r,
        sid !== null ? suiteNameById.get(sid) ?? '' : '',
        latest ? (String(latest.result ?? 'untested') as TestRunResult) : null,
      );
    })
    .sort((a, b) => b.id - a.id);

  const baseScoped = allCases.filter((tc) => {
    if (allowedSuiteIds) {
      if (tc.suiteId === null || !allowedSuiteIds.has(tc.suiteId)) return false;
    }
    if (reqId) {
      const hasReq = tc.linkedReqIds.some((id) => id.toLowerCase() === reqId);
      if (!hasReq) return false;
    }
    if (search) {
      const hit =
        tc.caseCode.toLowerCase().includes(search) ||
        tc.title.toLowerCase().includes(search) ||
        tc.suiteName.toLowerCase().includes(search) ||
        tc.preconditions.toLowerCase().includes(search) ||
        tc.linkedReqIds.some((id) => id.toLowerCase().includes(search));
      if (!hit) return false;
    }
    return true;
  });

  const byPriority = {} as Record<TestCasePriority, number>;
  for (const p of TEST_CASE_PRIORITIES) byPriority[p] = 0;
  const byCaseType = {} as Record<TestCaseType, number>;
  for (const t of TEST_CASE_TYPES) byCaseType[t] = 0;
  const byStatus = {} as Record<TestCaseStatus, number>;
  for (const s of TEST_CASE_STATUSES) byStatus[s] = 0;

  for (const tc of baseScoped) {
    if (tc.priority in byPriority) byPriority[tc.priority] += 1;
    if (tc.caseType in byCaseType) byCaseType[tc.caseType] += 1;
    if (tc.status in byStatus) byStatus[tc.status] += 1;
  }

  const filtered = baseScoped.filter((tc) => {
    if (priority && priority !== 'ALL' && tc.priority !== priority) return false;
    if (caseType && caseType !== 'ALL' && tc.caseType !== caseType) return false;
    if (status && status !== 'ALL' && tc.status !== status) return false;
    return true;
  });

  const page = Math.max(1, Math.trunc(filter.page ?? 1));
  const pageSize = Math.min(200, Math.max(1, Math.trunc(filter.pageSize ?? 20)));
  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const offset = (page - 1) * pageSize;

  return {
    total,
    page,
    pageSize,
    totalPages,
    facets: { byPriority, byCaseType, byStatus },
    items: filtered.slice(offset, offset + pageSize),
  };
}

export async function createTestCase(
  db: Database,
  input: unknown,
  actor: TestMgmtActor,
): Promise<{ ok: true; testCase: TestCaseRecord }> {
  assertTestMgmtZeroPii(input, '测试用例');
  const parsed = TestCaseCreateSchema.safeParse(input);
  if (!parsed.success) {
    throw new TestMgmtError('INVALID_TEST_CASE', 400, '测试用例参数校验失败', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const data = parsed.data;
  const model = requireModel(db, 'rd_test_cases');

  let suiteName = '';
  if (data.suiteId !== undefined && data.suiteId !== null) {
    const suiteModel = requireModel(db, 'rd_test_suites');
    const suiteRow = await suiteModel.findOne({ where: { id: data.suiteId } });
    if (!suiteRow) {
      throw new TestMgmtError('TEST_SUITE_NOT_FOUND', 404, `所属测试套件 #${data.suiteId} 不存在`);
    }
    suiteName = String(toPlainRow(suiteRow).name ?? '');
  }

  const steps = data.steps ?? data.stepsJson ?? [];
  const linkedReqIds = normalizeLinkedReqIds(data.linkedReqIds);

  for (let attempt = 0; attempt < 3; attempt++) {
    const existing = (await model.findAll()).map(toPlainRow);
    const caseCode =
      data.caseCode ??
      `TC-${String(
        nextSeqNumber(
          existing.map((r: any) => String(r.case_code ?? '')),
          /^TC-(\d+)$/,
        ),
      ).padStart(4, '0')}`;

    if (existing.some((r: any) => String(r.case_code) === caseCode)) {
      if (data.caseCode || attempt === 2) {
        throw new TestMgmtError('DUPLICATE_CASE_CODE', 409, `测试用例编号已存在：${caseCode}`, {
          caseCode,
        });
      }
      continue;
    }

    try {
      const now = new Date();
      const created = await model.create({
        case_code: caseCode,
        suite_id: data.suiteId ?? null,
        title: data.title,
        case_type: data.caseType,
        priority: data.priority,
        status: data.status,
        preconditions: data.preconditions,
        steps_json: steps,
        linked_req_ids: linkedReqIds,
        owner_role: data.ownerRole,
        lock_version: 1,
        created_by: actor.userId,
        created_at: now,
        updated_at: now,
      });
      return { ok: true, testCase: mapCaseRow(toPlainRow(created), suiteName, null) };
    } catch (err) {
      if (!data.caseCode && isUniqueConstraintError(err) && attempt < 2) {
        continue;
      }
      if (isUniqueConstraintError(err)) {
        throw new TestMgmtError('DUPLICATE_CASE_CODE', 409, `测试用例编号已存在：${caseCode}`, {
          caseCode,
        });
      }
      throw err;
    }
  }

  throw new TestMgmtError('DUPLICATE_CASE_CODE', 409, '测试用例编号分配冲突，请重试');
}

export async function updateTestCase(
  db: Database,
  id: number,
  input: unknown,
  _actor: TestMgmtActor,
): Promise<{ ok: true; testCase: TestCaseRecord }> {
  if (!Number.isInteger(id) || id <= 0) {
    throw new TestMgmtError('INVALID_CASE_ID', 400, '测试用例 ID 无效');
  }
  assertTestMgmtZeroPii(input, '测试用例更新');
  const parsed = TestCaseUpdateSchema.safeParse(input);
  if (!parsed.success) {
    throw new TestMgmtError('INVALID_TEST_CASE_UPDATE', 400, '更新测试用例参数校验失败', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const data = parsed.data;
  const expectedLockVersion = data.lockVersion ?? data.expectedLockVersion!;
  const model = requireModel(db, 'rd_test_cases');

  const row = await model.findOne({ where: { id } });
  if (!row) {
    throw new TestMgmtError('TEST_CASE_NOT_FOUND', 404, `未找到测试用例 #${id}`);
  }
  const existing = toPlainRow(row);
  const currentLockVersion = Number(existing.lock_version ?? 1);
  if (currentLockVersion !== expectedLockVersion) {
    throw new TestMgmtError(
      'VERSION_CONFLICT',
      409,
      `测试用例 ${existing.case_code} 已被其他成员更新（当前 v${currentLockVersion}，提交 v${expectedLockVersion}）`,
      {
        caseId: id,
        currentLockVersion,
        expectedLockVersion,
      },
    );
  }

  const nextSuiteId =
    data.suiteId !== undefined
      ? data.suiteId
      : existing.suite_id !== null && existing.suite_id !== undefined
        ? Number(existing.suite_id)
        : null;

  let suiteName = '';
  if (nextSuiteId !== null) {
    const suiteModel = requireModel(db, 'rd_test_suites');
    const suiteRow = await suiteModel.findOne({ where: { id: nextSuiteId } });
    if (!suiteRow) {
      throw new TestMgmtError('TEST_SUITE_NOT_FOUND', 404, `所属测试套件 #${nextSuiteId} 不存在`);
    }
    suiteName = String(toPlainRow(suiteRow).name ?? '');
  }

  const nextSteps =
    data.steps !== undefined
      ? data.steps
      : data.stepsJson !== undefined
        ? data.stepsJson
        : normalizeSteps(existing.steps_json);
  const nextReqIds =
    data.linkedReqIds !== undefined
      ? normalizeLinkedReqIds(data.linkedReqIds)
      : normalizeLinkedReqIds(existing.linked_req_ids);

  const updates = {
    suite_id: nextSuiteId,
    title: data.title ?? existing.title,
    case_type: data.caseType ?? existing.case_type ?? 'functional',
    priority: data.priority ?? existing.priority ?? 'P1',
    status: data.status ?? existing.status ?? 'active',
    preconditions: data.preconditions ?? existing.preconditions ?? '',
    steps_json: nextSteps,
    linked_req_ids: nextReqIds,
    owner_role: data.ownerRole ?? existing.owner_role ?? '测试工程师',
    lock_version: currentLockVersion + 1,
    updated_at: new Date(),
  };

  const updateRes = await model.update(updates, {
    where: { id, lock_version: expectedLockVersion },
  });
  assertCasUpdated(updateRes, `测试用例 ${existing.case_code}`, expectedLockVersion);

  const refreshed = await model.findOne({ where: { id } });
  return {
    ok: true,
    testCase: mapCaseRow(refreshed ? toPlainRow(refreshed) : { ...existing, ...updates }, suiteName),
  };
}

export async function getTestCaseHistory(
  db: Database,
  caseId: number,
): Promise<TestCaseHistoryResponse> {
  if (!Number.isInteger(caseId) || caseId <= 0) {
    throw new TestMgmtError('INVALID_CASE_ID', 400, '测试用例 ID 无效');
  }
  const caseModel = requireModel(db, 'rd_test_cases');
  const caseRow = await caseModel.findOne({ where: { id: caseId } });
  if (!caseRow) {
    throw new TestMgmtError('TEST_CASE_NOT_FOUND', 404, `未找到测试用例 #${caseId}`);
  }
  const plainCase = toPlainRow(caseRow);

  const [runRows, planRows] = await Promise.all([
    readCollectionRowsSafe(db, 'rd_test_plan_runs', { case_id: caseId }),
    readCollectionRowsSafe(db, 'rd_test_plans'),
  ]);

  const planById = new Map<number, Record<string, any>>();
  for (const p of planRows) planById.set(Number(p.id ?? 0), p);

  const items: TestCaseHistoryEntry[] = runRows
    .map((r) => {
      const plan = planById.get(Number(r.plan_id ?? 0));
      return {
        runId: Number(r.id ?? 0),
        planId: Number(r.plan_id ?? 0),
        planCode: String(plan?.plan_code ?? ''),
        planName: String(plan?.name ?? ''),
        planStage: (plan?.stage || 'DVT') as TestPlanStage,
        planStatus: (plan?.status || 'draft') as TestPlanStatus,
        projectId: String(plan?.project_id ?? ''),
        result: (r.result || 'untested') as TestRunResult,
        actualNote: String(r.actual_note ?? ''),
        linkedIssueId:
          r.linked_issue_id !== null && r.linked_issue_id !== undefined
            ? Number(r.linked_issue_id)
            : null,
        linkedIssueCode: r.linked_issue_code ? String(r.linked_issue_code) : null,
        executedBy: r.executed_by ? String(r.executed_by) : null,
        executedAt: toNullableIso(r.executed_at),
        updatedAt: toIso(r.updated_at ?? r.updatedAt),
      };
    })
    .sort((a, b) => {
      const ta = new Date(a.executedAt ?? a.updatedAt).getTime();
      const tb = new Date(b.executedAt ?? b.updatedAt).getTime();
      if (tb !== ta) return tb - ta;
      return b.runId - a.runId;
    });

  return {
    caseId,
    caseCode: String(plainCase.case_code ?? ''),
    caseTitle: String(plainCase.title ?? ''),
    total: items.length,
    items,
  };
}

// ==================== 3. Test Plans ====================

export async function listTestPlans(
  db: Database,
  filter: TestPlansListFilter = {},
): Promise<TestPlansListResponse> {
  const projectId = (filter.projectId ?? '').trim();
  await projectScope(db)?.requireProject(projectId);
  const [planRows, runRows, issueRows] = await Promise.all([
    readCollectionRowsSafe(db, 'rd_test_plans'),
    readCollectionRowsSafe(db, 'rd_test_plan_runs'),
    readCollectionRowsSafe(db, 'rd_ipd_issues'),
  ]);

  const issuesById = new Map<number, Record<string, any>>();
  for (const iss of issueRows) issuesById.set(Number(iss.id ?? 0), iss);

  const runsByPlan = new Map<number, Array<Record<string, any>>>();
  for (const r of runRows) {
    const pid = Number(r.plan_id ?? 0);
    const list = runsByPlan.get(pid) ?? [];
    list.push(r);
    runsByPlan.set(pid, list);
  }

  const testType = (filter.testType ?? '').trim().toLowerCase();
  const stage = (filter.stage ?? '').trim();
  const status = (filter.status ?? '').trim();
  const search = (filter.search ?? '').trim().toLowerCase();

  const gates = await gatesForPlans(db, planRows);
  const allPlans = planRows
    .map((p) => {
      const pid = Number(p.id ?? 0);
      const summary = computePlanSummary(runsByPlan.get(pid) ?? [], issuesById);
      return mapPlanRow(p, summary, gates);
    })
    .sort((a, b) => b.id - a.id);

  const baseScoped = allPlans.filter((plan) => {
    if (projectId && plan.projectId !== projectId) return false;
    if (testType && testType !== 'all' && plan.testType.toLowerCase() !== testType) return false;
    if (search) {
      const hit =
        plan.planCode.toLowerCase().includes(search) ||
        plan.name.toLowerCase().includes(search) ||
        plan.projectId.toLowerCase().includes(search) ||
        plan.testType.toLowerCase().includes(search) ||
        (plan.reviewGateKey ?? '').toLowerCase().includes(search);
      if (!hit) return false;
    }
    return true;
  });

  const byStatus = {} as Record<TestPlanStatus, number>;
  for (const st of TEST_PLAN_STATUSES) byStatus[st] = 0;
  const byStage = {} as Record<TestPlanStage, number>;
  for (const sg of TEST_PLAN_STAGES) byStage[sg] = 0;
  for (const plan of baseScoped) {
    if (plan.status in byStatus) byStatus[plan.status] += 1;
    if (plan.stage in byStage) byStage[plan.stage] += 1;
  }

  const filtered = baseScoped.filter((plan) => {
    if (status && status !== 'ALL' && plan.status !== status) return false;
    if (stage && stage !== 'ALL' && plan.stage !== stage) return false;
    return true;
  });

  const page = Math.max(1, Math.trunc(filter.page ?? 1));
  const pageSize = Math.min(200, Math.max(1, Math.trunc(filter.pageSize ?? 20)));
  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const offset = (page - 1) * pageSize;

  return {
    total,
    page,
    pageSize,
    totalPages,
    facets: { byStatus, byStage },
    items: filtered.slice(offset, offset + pageSize),
  };
}

export async function createTestPlan(
  db: Database,
  input: unknown,
  actor: TestMgmtActor,
): Promise<{ ok: true; plan: TestPlanRecord }> {
  assertTestMgmtZeroPii(input, '测试计划');
  const parsed = TestPlanCreateSchema.safeParse(input);
  if (!parsed.success) {
    throw new TestMgmtError('INVALID_TEST_PLAN', 400, '测试计划参数校验失败', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const data = parsed.data;
  const model = requireModel(db, 'rd_test_plans');
  const gate = data.reviewGateKey
    ? await requireReviewGate(db, data.projectId, data.reviewGateKey)
    : null;

  for (let attempt = 0; attempt < 3; attempt++) {
    const existing = (await model.findAll()).map(toPlainRow);
    const planCode =
      data.planCode ??
      `TP-${String(
        nextSeqNumber(
          projectScope(db) ? await allocationCodes(db, 'rd_test_plans', 'plan_code') : existing.map((r: any) => String(r.plan_code ?? '')),
          /^TP-(\d+)$/,
        ),
      ).padStart(4, '0')}`;

    if (existing.some((r: any) => String(r.plan_code) === planCode)) {
      if (data.planCode || attempt === 2) {
        throw new TestMgmtError('DUPLICATE_PLAN_CODE', 409, `测试计划编号已存在：${planCode}`, {
          planCode,
        });
      }
      continue;
    }

    try {
      const now = new Date();
      const created = await model.create({
        plan_code: planCode,
        project_id: data.projectId,
        stage: data.stage,
        test_type: data.testType,
        name: data.name,
        status: data.status,
        owner_role: data.ownerRole,
        planned_start: data.plannedStart,
        planned_end: data.plannedEnd,
        review_gate_key: gate?.nodeKey ?? null,
        lock_version: 1,
        created_by: actor.userId,
        created_at: now,
        updated_at: now,
      });
      const zeroSummary: TestPlanSummaryCounts = {
        totalCases: 0,
        passCount: 0,
        failCount: 0,
        blockedCount: 0,
        retestCount: 0,
        untestedCount: 0,
        passRate: 0,
        openDefectCount: 0,
      };
      return { ok: true, plan: mapPlanRow(toPlainRow(created), zeroSummary, gate ? [gate] : []) };
    } catch (err) {
      if (!data.planCode && isUniqueConstraintError(err) && attempt < 2) {
        continue;
      }
      if (isUniqueConstraintError(err)) {
        throw new TestMgmtError('DUPLICATE_PLAN_CODE', 409, `测试计划编号已存在：${planCode}`, {
          planCode,
        });
      }
      throw err;
    }
  }

  throw new TestMgmtError('DUPLICATE_PLAN_CODE', 409, '测试计划编号分配冲突，请重试');
}

export async function updateTestPlan(
  db: Database,
  id: number,
  input: unknown,
  _actor: TestMgmtActor,
): Promise<{ ok: true; plan: TestPlanRecord }> {
  if (!Number.isInteger(id) || id <= 0) {
    throw new TestMgmtError('INVALID_PLAN_ID', 400, '测试计划 ID 无效');
  }
  assertTestMgmtZeroPii(input, '测试计划更新');
  const parsed = TestPlanUpdateSchema.safeParse(input);
  if (!parsed.success) {
    throw new TestMgmtError('INVALID_TEST_PLAN_UPDATE', 400, '更新测试计划参数校验失败', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const data = parsed.data;
  const model = requireModel(db, 'rd_test_plans');

  const row = await model.findOne({ where: { id } });
  if (!row) {
    throw new TestMgmtError('TEST_PLAN_NOT_FOUND', 404, `未找到测试计划 #${id}`);
  }
  const existing = toPlainRow(row);
  const currentLockVersion = Number(existing.lock_version ?? 1);
  const requestedLockVersion = data.lockVersion ?? data.expectedLockVersion;
  if (requestedLockVersion !== undefined && requestedLockVersion !== currentLockVersion) {
    throw new TestMgmtError(
      'VERSION_CONFLICT',
      409,
      `测试计划 ${existing.plan_code} 已被其他成员更新（当前 v${currentLockVersion}，提交 v${requestedLockVersion}）`,
      { planId: id, currentLockVersion, expectedLockVersion: requestedLockVersion },
    );
  }
  const casVersion = requestedLockVersion ?? currentLockVersion;

  // Validate a submitted key, and a kept key when the plan moves to another project.
  // Untouched legacy values stay readable and never block unrelated edits.
  const projectId = data.projectId ?? existing.project_id ?? '';
  const projectChanged = String(projectId).trim() !== String(existing.project_id ?? '').trim();
  let reviewGateKey: string | null =
    data.reviewGateKey !== undefined ? data.reviewGateKey : existing.review_gate_key ?? null;
  if (reviewGateKey && (data.reviewGateKey !== undefined || projectChanged)) {
    reviewGateKey = (await requireReviewGate(db, projectId, reviewGateKey)).nodeKey;
  }

  const updates = {
    project_id: projectId,
    stage: data.stage ?? existing.stage ?? 'DVT',
    test_type: data.testType ?? existing.test_type ?? 'functional',
    name: data.name ?? existing.name,
    status: data.status ?? existing.status ?? 'draft',
    owner_role: data.ownerRole ?? existing.owner_role ?? '测试负责人',
    planned_start: data.plannedStart !== undefined ? data.plannedStart : existing.planned_start ?? null,
    planned_end: data.plannedEnd !== undefined ? data.plannedEnd : existing.planned_end ?? null,
    review_gate_key: reviewGateKey,
    lock_version: currentLockVersion + 1,
    updated_at: new Date(),
  };

  const updateRes = await model.update(updates, { where: { id, lock_version: casVersion } });
  assertCasUpdated(updateRes, `测试计划 ${existing.plan_code}`, casVersion);

  const [refreshed, planRuns, issueRows] = await Promise.all([
    model.findOne({ where: { id } }),
    readCollectionRowsSafe(db, 'rd_test_plan_runs', { plan_id: id }),
    readCollectionRowsSafe(db, 'rd_ipd_issues'),
  ]);
  const issuesById = new Map<number, Record<string, any>>();
  for (const iss of issueRows) issuesById.set(Number(iss.id ?? 0), iss);
  const summary = computePlanSummary(planRuns, issuesById);
  const saved = refreshed ? toPlainRow(refreshed) : { ...existing, ...updates };

  return {
    ok: true,
    plan: mapPlanRow(saved, summary, await gatesForPlans(db, [saved])),
  };
}

// ==================== 4. Test Plan Runs & Inline Execution ====================

export async function addCasesToTestPlan(
  db: Database,
  input: unknown,
  _actor: TestMgmtActor,
): Promise<{
  ok: true;
  planId: number;
  addedCount: number;
  skippedCount: number;
  addedRuns: TestPlanRunRecord[];
  summary: TestPlanSummaryCounts;
}> {
  const parsed = TestPlanAddCasesSchema.safeParse(input);
  if (!parsed.success) {
    throw new TestMgmtError('INVALID_ADD_CASES', 400, '批量关联用例参数校验失败', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const { planId } = parsed.data;
  const uniqueCaseIds = Array.from(new Set(parsed.data.caseIds));

  const planModel = requireModel(db, 'rd_test_plans');
  const caseModel = requireModel(db, 'rd_test_cases');
  const runModel = requireModel(db, 'rd_test_plan_runs');

  const planRow = await planModel.findOne({ where: { id: planId } });
  if (!planRow) {
    throw new TestMgmtError('TEST_PLAN_NOT_FOUND', 404, `未找到测试计划 #${planId}`);
  }

  const [allCases, allSuites] = await Promise.all([
    readCollectionRowsSafe(db, 'rd_test_cases'),
    readCollectionRowsSafe(db, 'rd_test_suites'),
  ]);
  const caseById = new Map<number, Record<string, any>>();
  for (const c of allCases) caseById.set(Number(c.id ?? 0), c);
  const suiteNameById = new Map<number, string>();
  for (const s of allSuites) suiteNameById.set(Number(s.id ?? 0), String(s.name ?? ''));

  const missingCaseIds = uniqueCaseIds.filter((cid) => !caseById.has(cid));
  if (missingCaseIds.length > 0) {
    throw new TestMgmtError(
      'TEST_CASE_NOT_FOUND',
      404,
      `部分测试用例不存在：${missingCaseIds.join(', ')}`,
      { missingCaseIds },
    );
  }

  const addedRuns: TestPlanRunRecord[] = [];
  let skippedCount = 0;

  await runInTestTx(db, async (tx) => {
    const existingRuns = await readCollectionRowsSafe(db, 'rd_test_plan_runs', { plan_id: planId }, tx);
    const existingCaseIds = new Set<number>(existingRuns.map((r) => Number(r.case_id ?? 0)));

    for (const cid of uniqueCaseIds) {
      if (existingCaseIds.has(cid)) {
        skippedCount += 1;
        continue;
      }
      const c = caseById.get(cid)!;
      const sid = c.suite_id !== null && c.suite_id !== undefined ? Number(c.suite_id) : null;
      const suiteName = sid !== null ? suiteNameById.get(sid) ?? '' : '';
      const now = new Date();
      try {
        const created = await runModel.create(
          {
            plan_id: planId,
            case_id: cid,
            case_code: String(c.case_code ?? ''),
            case_title: String(c.title ?? ''),
            suite_name: suiteName,
            result: 'untested',
            actual_note: '',
            linked_issue_id: null,
            linked_issue_code: null,
            executed_by: null,
            executed_at: null,
            lock_version: 1,
            created_at: now,
            updated_at: now,
          },
          txOpts(tx),
        );
        existingCaseIds.add(cid);
        addedRuns.push(mapRunRow(toPlainRow(created), c));
      } catch (err) {
        if (isUniqueConstraintError(err)) {
          skippedCount += 1;
          continue;
        }
        throw err;
      }
    }
  });

  // Ensure caseModel touched only after check (keep linter happy)
  void caseModel;

  const [allPlanRuns, issueRows] = await Promise.all([
    readCollectionRowsSafe(db, 'rd_test_plan_runs', { plan_id: planId }),
    readCollectionRowsSafe(db, 'rd_ipd_issues'),
  ]);
  const issuesById = new Map<number, Record<string, any>>();
  for (const iss of issueRows) issuesById.set(Number(iss.id ?? 0), iss);
  const summary = computePlanSummary(allPlanRuns, issuesById);

  return {
    ok: true,
    planId,
    addedCount: addedRuns.length,
    skippedCount,
    addedRuns,
    summary,
  };
}

export async function listTestPlanRuns(
  db: Database,
  filter: TestPlanRunsListFilter,
): Promise<TestPlanRunsListResponse> {
  if (!Number.isInteger(filter.planId) || filter.planId <= 0) {
    throw new TestMgmtError('INVALID_PLAN_ID', 400, '必须提供有效的测试计划 planId');
  }
  const planModel = requireModel(db, 'rd_test_plans');
  const planRow = await planModel.findOne({ where: { id: filter.planId } });
  if (!planRow) {
    throw new TestMgmtError('TEST_PLAN_NOT_FOUND', 404, `未找到测试计划 #${filter.planId}`);
  }

  const [runRows, caseRows, issueRows] = await Promise.all([
    readCollectionRowsSafe(db, 'rd_test_plan_runs', { plan_id: filter.planId }),
    readCollectionRowsSafe(db, 'rd_test_cases'),
    readCollectionRowsSafe(db, 'rd_ipd_issues'),
  ]);

  const caseById = new Map<number, Record<string, any>>();
  for (const c of caseRows) caseById.set(Number(c.id ?? 0), c);
  const issuesById = new Map<number, Record<string, any>>();
  for (const iss of issueRows) issuesById.set(Number(iss.id ?? 0), iss);

  const summary = computePlanSummary(runRows, issuesById);
  const plainPlan = toPlainRow(planRow);
  const plan = mapPlanRow(plainPlan, summary, await gatesForPlans(db, [plainPlan]));

  // Module / suite counts across ALL runs of the plan
  const moduleMap = new Map<string, TestPlanModuleCount>();
  for (const r of runRows) {
    const key = String(r.suite_name ?? '').trim() || '未分组';
    let entry = moduleMap.get(key);
    if (!entry) {
      entry = {
        suiteName: key,
        total: 0,
        passCount: 0,
        failCount: 0,
        blockedCount: 0,
        retestCount: 0,
        untestedCount: 0,
      };
      moduleMap.set(key, entry);
    }
    entry.total += 1;
    const res = String(r.result ?? 'untested') as TestRunResult;
    if (res === 'pass') entry.passCount += 1;
    else if (res === 'fail') entry.failCount += 1;
    else if (res === 'blocked') entry.blockedCount += 1;
    else if (res === 'retest_needed') entry.retestCount += 1;
    else entry.untestedCount += 1;
  }
  const moduleCounts = Array.from(moduleMap.values()).sort((a, b) =>
    a.suiteName.localeCompare(b.suiteName, 'zh-CN'),
  );

  const suiteFilter = (filter.suiteName ?? '').trim();
  const resultFilter = (filter.result ?? '').trim();
  const search = (filter.search ?? '').trim().toLowerCase();

  const items = runRows
    .map((r) => {
      const cid = Number(r.case_id ?? 0);
      const iid =
        r.linked_issue_id !== null && r.linked_issue_id !== undefined
          ? Number(r.linked_issue_id)
          : null;
      return mapRunRow(r, caseById.get(cid), iid ? issuesById.get(iid) : undefined);
    })
    .filter((run) => {
      if (suiteFilter && suiteFilter !== 'ALL') {
        const effectiveSuite = run.suiteName.trim() || '未分组';
        if (effectiveSuite !== suiteFilter) return false;
      }
      if (resultFilter && resultFilter !== 'ALL' && run.result !== resultFilter) return false;
      if (search) {
        const hit =
          run.caseCode.toLowerCase().includes(search) ||
          run.caseTitle.toLowerCase().includes(search) ||
          run.suiteName.toLowerCase().includes(search) ||
          run.actualNote.toLowerCase().includes(search) ||
          (run.linkedIssueCode ?? '').toLowerCase().includes(search);
        if (!hit) return false;
      }
      return true;
    })
    .sort((a, b) => a.id - b.id);

  return {
    plan,
    summary,
    moduleCounts,
    total: items.length,
    items,
    runs: items,
  };
}

export async function recordTestPlanRun(
  db: Database,
  input: unknown,
  actor: TestMgmtActor,
  nowMs = Date.now(),
): Promise<{ ok: true; run: TestPlanRunRecord; summary: TestPlanSummaryCounts }> {
  assertTestMgmtZeroPii(input, '测试执行结果');
  const parsed = TestPlanRunRecordSchema.safeParse(input);
  if (!parsed.success) {
    throw new TestMgmtError('INVALID_RUN_RECORD', 400, '记录测试执行结果参数校验失败', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const data = parsed.data;
  const runModel = requireModel(db, 'rd_test_plan_runs');

  const row = await runModel.findOne({ where: { id: data.runId } });
  if (!row) {
    throw new TestMgmtError('TEST_RUN_NOT_FOUND', 404, `未找到测试执行记录 #${data.runId}`);
  }
  const existing = toPlainRow(row);
  const currentLockVersion = Number(existing.lock_version ?? 1);
  const requestedLock = data.expectedLockVersion ?? data.lockVersion;
  if (requestedLock !== undefined && requestedLock !== currentLockVersion) {
    throw new TestMgmtError(
      'VERSION_CONFLICT',
      409,
      `执行记录 #${data.runId} 已被其他成员更新（当前 v${currentLockVersion}，提交 v${requestedLock}）`,
      { runId: data.runId, currentLockVersion, expectedLockVersion: requestedLock },
    );
  }
  const casVersion = requestedLock ?? currentLockVersion;
  const now = new Date(nowMs);

  const updates = {
    result: data.result,
    actual_note: data.actualNote !== undefined ? data.actualNote : existing.actual_note ?? '',
    executed_by: data.result === 'untested' ? null : actor.userId,
    executed_at: data.result === 'untested' ? null : now,
    lock_version: currentLockVersion + 1,
    updated_at: now,
  };

  const updateRes = await runModel.update(updates, {
    where: { id: data.runId, lock_version: casVersion },
  });
  assertCasUpdated(updateRes, `执行记录 #${data.runId}`, casVersion);

  const planId = Number(existing.plan_id ?? 0);
  const [refreshed, planRuns, caseRows, issueRows] = await Promise.all([
    runModel.findOne({ where: { id: data.runId } }),
    readCollectionRowsSafe(db, 'rd_test_plan_runs', { plan_id: planId }),
    readCollectionRowsSafe(db, 'rd_test_cases', { id: Number(existing.case_id ?? 0) }),
    readCollectionRowsSafe(db, 'rd_ipd_issues'),
  ]);
  const issuesById = new Map<number, Record<string, any>>();
  for (const iss of issueRows) issuesById.set(Number(iss.id ?? 0), iss);
  const summary = computePlanSummary(planRuns, issuesById);

  const finalPlain = refreshed ? toPlainRow(refreshed) : { ...existing, ...updates };
  const linkedIssueId =
    finalPlain.linked_issue_id !== null && finalPlain.linked_issue_id !== undefined
      ? Number(finalPlain.linked_issue_id)
      : null;

  return {
    ok: true,
    run: mapRunRow(
      finalPlain,
      caseRows[0],
      linkedIssueId ? issuesById.get(linkedIssueId) : undefined,
    ),
    summary,
  };
}

// ==================== 5. Closed Loop 1: Test Run -> IPD Issue ====================

export async function createIssueFromTestPlanRun(
  db: Database,
  input: unknown,
  actor: TestMgmtActor,
  nowMs = Date.now(),
): Promise<{
  ok: true;
  issue: IpdIssueRecord;
  run: TestPlanRunRecord;
  summary: TestPlanSummaryCounts;
}> {
  assertTestMgmtZeroPii(input, '测试提缺陷');
  const parsed = TestPlanRunCreateIssueSchema.safeParse(input);
  if (!parsed.success) {
    throw new TestMgmtError('INVALID_TEST_ISSUE_INPUT', 400, '从测试执行提缺陷参数校验失败', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const data = parsed.data;
  const runModel = requireModel(db, 'rd_test_plan_runs');
  const planModel = requireModel(db, 'rd_test_plans');

  const result = await runInTestTx(db, async (tx) => {
    const runRow = await runModel.findOne({ where: { id: data.runId }, ...txOpts(tx) });
    if (!runRow) {
      throw new TestMgmtError('TEST_RUN_NOT_FOUND', 404, `未找到测试执行记录 #${data.runId}`);
    }
    const existingRun = toPlainRow(runRow);
    if (existingRun.linked_issue_id !== null && existingRun.linked_issue_id !== undefined) {
      throw new TestMgmtError(
        'RUN_ALREADY_LINKED_ISSUE',
        409,
        `测试执行记录 #${data.runId} 已关联缺陷 ${existingRun.linked_issue_code ?? existingRun.linked_issue_id}`,
        {
          runId: data.runId,
          linkedIssueId: Number(existingRun.linked_issue_id),
          linkedIssueCode: existingRun.linked_issue_code ?? null,
        },
      );
    }

    const planId = Number(existingRun.plan_id ?? 0);
    const planRow = await planModel.findOne({ where: { id: planId }, ...txOpts(tx) });
    if (!planRow) {
      throw new TestMgmtError('TEST_PLAN_NOT_FOUND', 404, `所属测试计划 #${planId} 不存在`);
    }
    const existingPlan = toPlainRow(planRow);

    const isHardwareLike =
      ['EVT', 'DVT', 'PVT', '认证'].includes(String(existingPlan.stage ?? '')) ||
      ['hardware', 'emc', 'exproof', 'reliability'].includes(
        String(existingPlan.test_type ?? '').toLowerCase(),
      );
    const sourceType = data.sourceType ?? (isHardwareLike ? 'hardware_dvt' : 'software_bug');
    const title = (
      data.title ??
      `[${existingRun.case_code}] ${existingRun.case_title} 测试未通过`
    ).slice(0, 240);

    const reproParts = [
      `来源测试计划：${existingPlan.plan_code}（${existingPlan.name} / ${existingPlan.stage}）`,
      `关联用例：${existingRun.case_code} ${existingRun.case_title}`,
      data.description ? `问题描述：${data.description}` : null,
      data.reproSteps ? `复现步骤：${data.reproSteps}` : null,
      existingRun.actual_note ? `测试实测记录：${existingRun.actual_note}` : null,
    ].filter(Boolean);

    const issuePayload = {
      sourceType,
      severity: data.severity,
      projectId: String(existingPlan.project_id ?? '').trim() || 'UNASSIGNED',
      productCode: data.productCode ?? '',
      title,
      reproSteps: reproParts.join('\n').slice(0, 4000),
      rootCause: '',
      ownerName: data.assigneeRole ?? String(existingPlan.owner_role ?? actor.roleLabel ?? '测试负责人'),
    };

    const createdIssue = await createIpdIssue(
      db,
      issuePayload,
      toWorkbenchActor(actor),
      nowMs,
      tx,
    );

    const currentLock = Number(existingRun.lock_version ?? 1);
    const now = new Date(nowMs);
    const nextResult: TestRunResult =
      String(existingRun.result ?? 'untested') === 'untested'
        ? 'fail'
        : (existingRun.result as TestRunResult);

    const runUpdates = {
      linked_issue_id: createdIssue.id,
      linked_issue_code: createdIssue.issueCode,
      result: nextResult,
      executed_by: existingRun.executed_by ?? actor.userId,
      executed_at: existingRun.executed_at ?? now,
      lock_version: currentLock + 1,
      updated_at: now,
    };

    const updateRes = await runModel.update(runUpdates, {
      where: { id: data.runId, lock_version: currentLock, linked_issue_id: null },
      ...txOpts(tx),
    });
    assertCasUpdated(updateRes, `执行记录 #${data.runId}`, currentLock);

    const refreshedRun = await runModel.findOne({ where: { id: data.runId }, ...txOpts(tx) });
    return {
      createdIssue,
      planId,
      caseId: Number(existingRun.case_id ?? 0),
      runPlain: refreshedRun ? toPlainRow(refreshedRun) : { ...existingRun, ...runUpdates },
    };
  });

  const [planRuns, caseRows, issueRows] = await Promise.all([
    readCollectionRowsSafe(db, 'rd_test_plan_runs', { plan_id: result.planId }),
    readCollectionRowsSafe(db, 'rd_test_cases', { id: result.caseId }),
    readCollectionRowsSafe(db, 'rd_ipd_issues'),
  ]);
  const issuesById = new Map<number, Record<string, any>>();
  for (const iss of issueRows) issuesById.set(Number(iss.id ?? 0), iss);
  const summary = computePlanSummary(planRuns, issuesById);

  return {
    ok: true,
    issue: result.createdIssue,
    run: mapRunRow(result.runPlain, caseRows[0], issuesById.get(result.createdIssue.id)),
    summary,
  };
}

// ==================== 6. Coverage & RTM Report ====================

export async function getTestCoverageReport(
  db: Database,
  options: { projectId?: string; includeCsv?: boolean } = {},
): Promise<TestCoverageReportResponse> {
  const projectId = (options.projectId ?? '').trim() || null;

  const [reqRows, caseRows, planRows, runRows, issueRows, projectRows] = await Promise.all([
    readCollectionRowsSafe(db, 'rd_ipd_requirements', projectId ? { project_id: projectId } : undefined),
    readCollectionRowsSafe(db, 'rd_test_cases'),
    readCollectionRowsSafe(db, 'rd_test_plans', projectId ? { project_id: projectId } : undefined),
    readCollectionRowsSafe(db, 'rd_test_plan_runs'),
    readCollectionRowsSafe(db, 'rd_ipd_issues'),
    readCollectionRowsSafe(db, 'rd_projects'),
  ]);

  // Requirements may reference a work item or a local project row. Prefer work items on collisions.
  const projectNames = new Map<string, string>();
  for (const project of projectRows) {
    const name = String(project.name ?? '').trim();
    if (!name) continue;
    const localId = String(project.id ?? '').trim();
    const workItemId = String(project.work_item_id ?? '').trim();
    if (localId && !projectNames.has(localId)) projectNames.set(localId, name);
    if (workItemId) projectNames.set(workItemId, name);
  }

  const scopedReqs = projectId
    ? reqRows.filter((r) => String(r.project_id ?? '').trim() === projectId)
    : reqRows;
  const scopedPlans = projectId
    ? planRows.filter((p) => String(p.project_id ?? '').trim() === projectId)
    : planRows;
  const nonArchivedPlans = scopedPlans.filter((p) => String(p.status ?? '') !== 'archived');
  const activePlans = scopedPlans.filter(
    (p) => String(p.status ?? '') === 'running' || String(p.status ?? '') === 'draft',
  ).length;

  const scopedPlanIds = new Set<number>(nonArchivedPlans.map((p) => Number(p.id ?? 0)));
  const scopedRuns = projectId
    ? runRows.filter((r) => scopedPlanIds.has(Number(r.plan_id ?? 0)))
    : runRows.filter((r) => scopedPlanIds.size === 0 || scopedPlanIds.has(Number(r.plan_id ?? 0)));

  const issuesById = new Map<number, Record<string, any>>();
  for (const iss of issueRows) issuesById.set(Number(iss.id ?? 0), iss);

  // Overall pass rate & open test defects across scoped runs
  let totalRuns = 0;
  let passRuns = 0;
  const openDefectIds = new Set<number>();
  for (const r of scopedRuns) {
    totalRuns += 1;
    if (String(r.result ?? '') === 'pass') passRuns += 1;
    const iid =
      r.linked_issue_id !== null && r.linked_issue_id !== undefined
        ? Number(r.linked_issue_id)
        : null;
    if (iid) {
      const iss = issuesById.get(iid);
      if (iss) {
        if (isIssueOpen(iss.status)) openDefectIds.add(iid);
      } else if (String(r.result ?? '') === 'fail' || String(r.result ?? '') === 'blocked') {
        openDefectIds.add(iid);
      }
    }
  }

  // Active/draft test cases mapped by normalized req identifier
  const nonDeprecatedCases = caseRows.filter((c) => String(c.status ?? '') !== 'deprecated');
  const runsByCaseId = new Map<number, Array<Record<string, any>>>();
  for (const r of scopedRuns) {
    const cid = Number(r.case_id ?? 0);
    const list = runsByCaseId.get(cid) ?? [];
    list.push(r);
    runsByCaseId.set(cid, list);
  }

  const rows: TestRtmRow[] = [];
  let coveredCount = 0;
  let uncoveredCount = 0;
  let failingCount = 0;

  for (const req of scopedReqs) {
    const reqIdNum = Number(req.id ?? 0);
    const reqCode = String(req.req_code ?? '').trim();
    const matchTokens = new Set<string>(
      [reqCode.toLowerCase(), String(reqIdNum)].filter((t) => t.length > 0),
    );

    const matchedCases = nonDeprecatedCases.filter((tc) => {
      const linked = normalizeLinkedReqIds(tc.linked_req_ids);
      return linked.some((tok) => matchTokens.has(tok.toLowerCase()));
    });

    const linkedCaseCodes = matchedCases.map((tc) => String(tc.case_code ?? ''));
    const linkedIssueMap = new Map<number, TestRtmLinkedIssue>();
    const perCaseLatestResults: TestRunResult[] = [];
    let pendingRetest = false;

    for (const tc of matchedCases) {
      const cid = Number(tc.id ?? 0);
      const caseRuns = runsByCaseId.get(cid) ?? [];
      if (caseRuns.length === 0) {
        perCaseLatestResults.push('untested');
        continue;
      }
      let latest = caseRuns[0]!;
      for (const r of caseRuns) {
        if (r.result === 'retest_needed') pendingRetest = true;
        if (
          runTimestampMs(r) > runTimestampMs(latest) ||
          (runTimestampMs(r) === runTimestampMs(latest) && Number(r.id ?? 0) > Number(latest.id ?? 0))
        ) {
          latest = r;
        }
        const iid =
          r.linked_issue_id !== null && r.linked_issue_id !== undefined
            ? Number(r.linked_issue_id)
            : null;
        if (iid && !linkedIssueMap.has(iid)) {
          const iss = issuesById.get(iid);
          linkedIssueMap.set(iid, {
            issueId: iid,
            issueCode: String(iss?.issue_code ?? r.linked_issue_code ?? `ISS-#${iid}`),
            status: String(iss?.status ?? 'open'),
            severity: String(iss?.severity ?? 'S1'),
          });
        }
      }
      perCaseLatestResults.push(Object.hasOwn(RESULT_SEVERITY_ORDER, latest.result) ? latest.result : 'untested');
    }

    let latestResult: TestRunResult | null = null;
    if (matchedCases.length > 0) {
      latestResult = perCaseLatestResults.reduce<TestRunResult>(
        (worst, cur) => (RESULT_SEVERITY_ORDER[cur] > RESULT_SEVERITY_ORDER[worst] ? cur : worst),
        'pass',
      );
    }

    const linkedIssues = Array.from(linkedIssueMap.values());
    const coverageStatus = coverageStatusFor(
      matchedCases.length, latestResult, linkedIssues.some(issue => isIssueOpen(issue.status)), pendingRetest,
    );
    if (coverageStatus === 'uncovered') uncoveredCount += 1;
    if (coverageStatus === 'failed') failingCount += 1;
    if (coverageStatus === 'covered') coveredCount += 1;

    const reqProjectId = String(req.project_id ?? '').trim() || null;
    rows.push({
      reqId: reqIdNum,
      reqCode,
      reqTitle: String(req.title ?? ''),
      projectId: reqProjectId,
      projectName: reqProjectId ? projectNames.get(reqProjectId) ?? reqProjectId : null,
      priority: String(req.priority ?? 'P1'),
      reqStatus: String(req.status ?? '待评审'),
      linkedCasesCount: matchedCases.length,
      linkedCaseCodes,
      latestResult,
      linkedIssues,
      coverageStatus,
    });
  }

  rows.sort((a, b) => a.reqCode.localeCompare(b.reqCode));

  const totalRequirements = rows.length;
  const linkedCount = totalRequirements - uncoveredCount;

  const report: TestCoverageReportResponse = {
    projectId,
    kpis: {
      activePlans,
      passedRuns: passRuns,
      totalRuns,
      overallPassRate: roundPct(passRuns, totalRuns),
      linkedRequirementsCount: linkedCount,
      linkedRate: roundPct(linkedCount, totalRequirements),
      reqCoverageRate: roundPct(coveredCount, totalRequirements),
      openTestDefects: openDefectIds.size,
    },
    totalRequirements,
    linkedCount,
    coveredCount,
    uncoveredCount,
    failingCount,
    rows,
  };

  if (options.includeCsv) {
    report.csv = buildTestCoverageCsv(rows);
  }

  return report;
}
