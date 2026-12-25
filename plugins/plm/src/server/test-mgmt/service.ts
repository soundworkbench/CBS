import { buildTestCasesXlsx } from './excel-codec';
import { attachmentIdsSchema } from '../../shared/ipd-ops/collaboration';
import { assertRunEvidence } from './evidence';
import { deviations, evaluateSteps } from './measurements';
import { caseValues, checkLinks, projectRequirements } from './case-import';
export { parseAndImportTestCases } from './case-import';
import { resolvePerson } from '../ipd-ops/responsible-person';
import {
  computePlanSummary, isIssueOpen, planVersions, readPlan, roundInfo, roundPct, selectedRound, startRound, newRun,
} from './rounds-service';
export { computePlanSummary, createTestPlanRound, listTestPlanRounds } from './rounds-service';
import { coverageStatusFor } from '../../shared/testCoverage';
import { allocationCodes, projectScope } from '../project-scope';
import type { Database } from '@nocobase/database';
import type { IpdIssueRecord } from '../../shared/ipd-ops/types';
import { createIpdIssue } from '../ipd-ops/issues-service';
import { listProjectReviewGates, type ProjectReviewGate } from '../ipd-ops/reviews-service';
import { matchesReviewGate } from './hooks';
import {
  activeRuns,
  assertCasUpdated,
  assertTestMgmtWriteAccess,
  auditTestWrite,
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
  TEST_CASE_PRIORITIES,
  TEST_CASE_STATUSES,
  TEST_CASE_TYPES,
  TEST_PLAN_STAGES,
  TEST_PLAN_STATUSES,
  TestCaseCreateSchema,
  TestCaseUpdateSchema,
  TestPlanAddCasesSchema,
  TestPlanArchiveSchema,
  TestCasesBatchDeleteSchema,
  TestCasesBatchMoveSchema,
  TestCasesExportSchema,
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
      ...(typeof rec.minValue === 'number' && { minValue: rec.minValue }),
      ...(typeof rec.maxValue === 'number' && { maxValue: rec.maxValue }),
      ...(typeof rec.unit === 'string' && { unit: rec.unit }),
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
    source: String(raw.source ?? 'manual'),
    projectId: raw.project_id ? String(raw.project_id) : null,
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
    ownerUserId: raw.owner_user_id ? String(raw.owner_user_id) : null,
    ownerName: raw.owner_name ?? null,
    hwVersion: raw.hw_version ?? '',
    fwVersion: raw.fw_version ?? '',
    swVersion: raw.sw_version ?? '',
    currentRound: selectedRound(raw),
    archivedAt: toNullableIso(raw.archived_at),
    archivedPrevStatus: raw.archived_prev_status ?? null,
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
    roundNo: Number(raw.round_no ?? 1),
    stepResultsJson: raw.step_results_json ?? [],
    evidenceAttachmentIds: raw.evidence_attachment_ids ?? [],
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
  await projectScope(db)?.requireProject(filter.projectId);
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
    if (filter.projectId && tc.projectId !== filter.projectId) return false;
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

  await projectScope(db)?.requireProject(data.projectId);
  if (data.linkedReqIds.length) checkLinks(data.linkedReqIds, await projectRequirements(db, data.projectId));

  for (let attempt = 0; attempt < 3; attempt++) {
    const existing = (await model.findAll()).map(toPlainRow);
    const caseCode =
      data.caseCode ??
      `TC-${String(
        nextSeqNumber(
          projectScope(db) ? await allocationCodes(db, 'rd_test_cases', 'case_code') : existing.map((r: any) => String(r.case_code ?? '')),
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
      const created = await runInTestTx(db, async tx => {
        const row = await model.create(caseValues(data, caseCode, actor, 'manual'), txOpts(tx));
        await auditTestWrite(db, tx, actor, 'testCaseCreate', { caseCode, projectId: data.projectId });
        return row;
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
  actor: TestMgmtActor,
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

  const row = await model.findOne({ where: { id, deleted_at: null } });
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

  const projectId = data.projectId === undefined ? existing.project_id ?? null : data.projectId;
  await projectScope(db)?.requireProject(projectId);
  if (nextReqIds.length && (data.linkedReqIds || data.projectId !== undefined)) {
    checkLinks(nextReqIds, await projectRequirements(db, projectId));
  }
  const updates = {
    project_id: projectId,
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

  await runInTestTx(db, async tx => {
    const updateRes = await model.update(updates, {
      where: { id, deleted_at: null, lock_version: expectedLockVersion }, ...txOpts(tx),
    });
    assertCasUpdated(updateRes, `测试用例 ${existing.case_code}`, expectedLockVersion);
    await auditTestWrite(db, tx, actor, 'testCaseUpdate', { id, projectId, expectedLockVersion });
  });

  const refreshed = await model.findOne({ where: { id, deleted_at: null } });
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
  const caseRow = await caseModel.findOne({ where: { id: caseId, deleted_at: null } });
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
        roundNo: Number(r.round_no ?? 1),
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
  for (const r of await activeRuns(db, runRows)) {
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
      const summary = computePlanSummary((runsByPlan.get(pid) ?? []).filter(r => Number(r.round_no ?? 1) === selectedRound(p)), issuesById);
      return mapPlanRow(p, summary, gates);
    })
    .sort((a, b) => b.id - a.id);

  const baseScoped = allPlans.filter((plan) => {
    if (!filter.includeArchived && status !== 'archived' && plan.status === 'archived') return false;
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

async function planOwner(db: Database, data: { ownerName?: string | null; ownerUserId?: string | null }) {
  const { ownerName, ownerUserId, ...fields } = data;
  // Scan the value separately. Only a verified directory binding may populate the reserved name field.
  assertTestMgmtZeroPii([fields, ownerName, ownerUserId], '测试计划');
  if (ownerName === undefined && ownerUserId === undefined) return {};
  if (!ownerName && !ownerUserId) return { owner_user_id: null, owner_name: null };
  const person = await resolvePerson(db, undefined, ownerName ?? undefined, ownerUserId);
  if (!person.userId) throw new TestMgmtError('INVALID_RESPONSIBLE_PERSON', 400, '请选择绑定账号的员工');
  return { owner_user_id: person.userId, owner_name: person.name };
}

function checkPlanDates(start?: string | null, end?: string | null) {
  if (start && end && start > end) throw new TestMgmtError('INVALID_PLAN_DATES', 400, '计划结束日期不能早于开始日期');
}

export async function createTestPlan(
  db: Database,
  input: unknown,
  actor: TestMgmtActor,
): Promise<{ ok: true; plan: TestPlanRecord }> {
  assertTestMgmtWriteAccess(actor, '创建测试计划');
  const parsed = TestPlanCreateSchema.safeParse(input);
  if (!parsed.success) {
    throw new TestMgmtError('INVALID_TEST_PLAN', 400, '测试计划参数校验失败', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const data = parsed.data;
  const model = requireModel(db, 'rd_test_plans');
  const owner = await planOwner(db, data);
  checkPlanDates(data.plannedStart, data.plannedEnd);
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
      const created = await runInTestTx(db, async tx => {
        const row = await model.create({
          plan_code: planCode,
          project_id: data.projectId,
          stage: data.stage,
          test_type: data.testType,
          name: data.name,
          status: data.status,
          owner_role: data.ownerRole,
          ...owner,
          ...planVersions(data),
          current_round: 1,
          archived_at: data.status === 'archived' ? now : null,
          archived_prev_status: data.status === 'archived' ? 'draft' : null,
          planned_start: data.plannedStart,
          planned_end: data.plannedEnd,
          review_gate_key: gate?.nodeKey ?? null,
          lock_version: 1,
          created_by: actor.userId,
          created_at: now,
          updated_at: now,
        }, txOpts(tx));
        const plan = toPlainRow(row);
        await startRound(db, tx, plan, actor);
        await auditTestWrite(db, tx, actor, 'testPlanCreate', { planId: plan.id });
        return plan;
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
  actor: TestMgmtActor,
): Promise<{ ok: true; plan: TestPlanRecord }> {
  if (!Number.isInteger(id) || id <= 0) {
    throw new TestMgmtError('INVALID_PLAN_ID', 400, '测试计划 ID 无效');
  }
  assertTestMgmtWriteAccess(actor, '更新测试计划');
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

  const status = data.status ?? existing.status ?? 'draft';
  const archive = status === 'archived' && existing.status !== 'archived';
  const restore = status !== 'archived' && existing.status === 'archived';
  const updates = {
    ...await planOwner(db, data),
    ...planVersions(data, existing),
    ...(archive && { archived_at: new Date(), archived_prev_status: existing.status ?? 'draft' }),
    ...(restore && { archived_at: null, archived_prev_status: null }),
    project_id: projectId,
    stage: data.stage ?? existing.stage ?? 'DVT',
    test_type: data.testType ?? existing.test_type ?? 'functional',
    name: data.name ?? existing.name,
    status,
    owner_role: data.ownerRole ?? existing.owner_role ?? '测试负责人',
    planned_start: data.plannedStart !== undefined ? data.plannedStart : existing.planned_start ?? null,
    planned_end: data.plannedEnd !== undefined ? data.plannedEnd : existing.planned_end ?? null,
    review_gate_key: reviewGateKey,
    lock_version: currentLockVersion + 1,
    updated_at: new Date(),
  };

  checkPlanDates(updates.planned_start, updates.planned_end);
  await runInTestTx(db, async tx => {
    const updateRes = await model.update(updates, { where: { id, lock_version: casVersion }, ...txOpts(tx) });
    assertCasUpdated(updateRes, `测试计划 ${existing.plan_code}`, casVersion);
    if (data.hwVersion !== undefined || data.fwVersion !== undefined || data.swVersion !== undefined) {
      await requireModel(db, 'rd_test_plan_rounds').update({
        ...planVersions(data, existing), updated_at: updates.updated_at,
      }, { where: { plan_id: id, round_no: selectedRound(existing) }, ...txOpts(tx) });
    }
    await auditTestWrite(db, tx, actor, archive || restore ? 'testPlanArchive' : 'testPlanUpdate', {
      planId: id, status, version: updates.lock_version,
    });
  });

  const [refreshed, planRuns, issueRows] = await Promise.all([
    model.findOne({ where: { id } }),
    readCollectionRowsSafe(db, 'rd_test_plan_runs', { plan_id: id }),
    readCollectionRowsSafe(db, 'rd_ipd_issues'),
  ]);
  const issuesById = new Map<number, Record<string, any>>();
  for (const iss of issueRows) issuesById.set(Number(iss.id ?? 0), iss);
  const current = planRuns.filter(r => Number(r.round_no ?? 1) === selectedRound(existing));
  const summary = computePlanSummary(await activeRuns(db, current), issuesById);
  const saved = refreshed ? toPlainRow(refreshed) : { ...existing, ...updates };

  return {
    ok: true,
    plan: mapPlanRow(saved, summary, await gatesForPlans(db, [saved])),
  };
}

export async function archiveOrRestoreTestPlan(db: Database, input: unknown, actor: TestMgmtActor) {
  assertTestMgmtWriteAccess(actor, '归档或恢复测试计划');
  const parsed = TestPlanArchiveSchema.safeParse(input);
  if (!parsed.success) throw new TestMgmtError('INVALID_ARCHIVE', 400, '归档或恢复参数无效');
  const { planId, restore, lockVersion, expectedLockVersion } = parsed.data;
  const plan = await readPlan(db, planId);
  if (restore !== (plan.status === 'archived')) {
    throw new TestMgmtError('INVALID_PLAN_STATUS', 409, '计划状态已变化，请刷新后重试');
  }
  return updateTestPlan(db, planId, {
    status: restore ? plan.archived_prev_status || 'draft' : 'archived',
    lockVersion: lockVersion ?? expectedLockVersion ?? Number(plan.lock_version ?? 1),
  }, actor);
}

// ==================== 4. Test Plan Runs & Inline Execution ====================

export async function addCasesToTestPlan(db: Database, input: unknown, actor: TestMgmtActor) {
  assertTestMgmtWriteAccess(actor, '批量添加测试用例');
  const parsed = TestPlanAddCasesSchema.safeParse(input);
  if (!parsed.success) {
    throw new TestMgmtError('INVALID_ADD_CASES', 400, '批量关联用例参数校验失败', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const { planId, caseIds } = parsed.data;
  return runInTestTx(db, async tx => {
    // Serialize attachment and round creation on the same plan before selecting the default round.
    const plan = await readPlan(db, planId, tx);
    if (plan.status === 'archived') throw new TestMgmtError('INACTIVE_PLAN', 409, '请先恢复计划');
    const roundNo = selectedRound(plan, parsed.data.roundNo);
    const runModel = requireModel(db, 'rd_test_plan_runs');
    const [cases, suites, runs, issues] = await Promise.all([
      selectedCases(db, caseIds, tx),
      readCollectionRowsSafe(db, 'rd_test_suites', undefined, tx),
      runModel.findAll({ where: { plan_id: planId, round_no: roundNo }, ...txOpts(tx) }),
      readCollectionRowsSafe(db, 'rd_ipd_issues', undefined, tx),
    ]);
    const existing = await activeRuns(db, runs.map(toPlainRow), tx);
    const linked = new Set(existing.map(r => Number(r.case_id)));
    const suiteNames = new Map(suites.map(s => [Number(s.id), String(s.name)]));
    const addedRuns: TestPlanRunRecord[] = [];
    for (const c of cases) {
      if (c.project_id && c.project_id !== plan.project_id) {
        throw new TestMgmtError('CASE_PROJECT_MISMATCH', 400, '项目用例只能加入所属项目的计划');
      }
      if (linked.has(Number(c.id))) continue;
      const snapshot = newRun(planId, roundNo, c, suiteNames.get(Number(c.suite_id)) ?? '');
      const created = toPlainRow(await runModel.create(snapshot, txOpts(tx)));
      existing.push(created);
      addedRuns.push(mapRunRow(created, c));
    }
    if (addedRuns.length) {
      await auditTestWrite(db, tx, actor, 'testPlanAddCases', {
        planId, roundNo, caseIds: addedRuns.map(r => r.caseId),
      });
    }
    return {
      ok: true, planId, roundNo, addedRuns, addedCount: addedRuns.length, skippedCount: caseIds.length - addedRuns.length,
      summary: computePlanSummary(existing, new Map(issues.map(i => [Number(i.id), i]))),
    };
  });
}

export async function listTestPlanRuns(
  db: Database,
  filter: TestPlanRunsListFilter,
): Promise<TestPlanRunsListResponse> {
  const plainPlan = await readPlan(db, filter.planId);
  const roundNo = selectedRound(plainPlan, filter.roundNo);
  const [runs, caseRows, issueRows, metadata] = await Promise.all([
    readCollectionRowsSafe(db, 'rd_test_plan_runs', { plan_id: filter.planId, round_no: roundNo }),
    readCollectionRowsSafe(db, 'rd_test_cases'),
    readCollectionRowsSafe(db, 'rd_ipd_issues'),
    readCollectionRowsSafe(db, 'rd_test_plan_rounds', { plan_id: filter.planId, round_no: roundNo }),
  ]);

  const caseById = new Map<number, Record<string, any>>();
  for (const c of caseRows) caseById.set(Number(c.id ?? 0), c);
  const issuesById = new Map<number, Record<string, any>>();
  for (const iss of issueRows) issuesById.set(Number(iss.id ?? 0), iss);

  const runRows = runs.filter(run => caseById.has(Number(run.case_id)));
  const summary = computePlanSummary(runRows, issuesById);
  const plan = mapPlanRow({ ...plainPlan, ...planVersions({}, metadata[0] ?? plainPlan) },
    summary, await gatesForPlans(db, [plainPlan]));

  // Module counts for the selected round before search filters.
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
    roundNo,
    summary,
    moduleCounts,
    total: items.length,
    items,
    runs: items,
  };
}

async function requireActiveRun(db: Database, run: Record<string, any>, tx?: unknown) {
  if (!(await activeRuns(db, [run], tx)).length) {
    throw new TestMgmtError('TEST_CASE_NOT_FOUND', 404, '测试用例不存在');
  }
  const plan = await readPlan(db, Number(run.plan_id), tx);
  if (plan.status === 'archived' || plan.status === 'cancelled' || selectedRound(plan) !== Number(run.round_no ?? 1)) {
    throw new TestMgmtError('INACTIVE_RUN', 409, '该轮次已结束或计划已停用');
  }
}

export async function recordTestPlanRun(
  db: Database,
  input: unknown,
  actor: TestMgmtActor,
  nowMs = Date.now(),
  outerTx?: unknown,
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

  const write = async (tx: unknown) => {
    await requireActiveRun(db, existing, tx);
    await assertRunEvidence(db, tx, data.runId, data.evidenceAttachmentIds);
    if (data.evidenceAttachmentIds) Object.assign(updates, { evidence_attachment_ids: data.evidenceAttachmentIds });
    let failed = deviations(existing).length > 0;
    if (data.stepResults) {
      const testCase = await requireModel(db, 'rd_test_cases').findOne({
        where: { id: existing.case_id, deleted_at: null }, lock: true, ...txOpts(tx),
      });
      if (!testCase) throw new TestMgmtError('TEST_CASE_NOT_FOUND', 404, '测试用例不存在');
      const results = evaluateSteps(normalizeSteps(toPlainRow(testCase).steps_json), data.stepResults);
      Object.assign(updates, { step_results_json: results });
      failed = results.some(s => s.autoVerdict === 'fail');
    }
    if (updates.result === 'pass' && failed) updates.result = 'fail';
    const updateRes = await runModel.update(updates, {
      where: { id: data.runId, lock_version: casVersion }, ...txOpts(tx),
    });
    assertCasUpdated(updateRes, `执行记录 #${data.runId}`, casVersion);
    if (!outerTx) {
      await auditTestWrite(db, tx, actor, 'testPlanRunRecord', { runId: data.runId, result: updates.result });
    }
  };
  // The MCP write tool already owns the transaction and the audit entry.
  if (outerTx) await write(outerTx);
  else await runInTestTx(db, write);

  const planId = Number(existing.plan_id ?? 0);
  const [refreshed, planRuns, caseRows, issueRows] = await Promise.all([
    runModel.findOne({ where: { id: data.runId } }),
    readCollectionRowsSafe(db, 'rd_test_plan_runs', { plan_id: planId }),
    readCollectionRowsSafe(db, 'rd_test_cases', { id: Number(existing.case_id ?? 0) }),
    readCollectionRowsSafe(db, 'rd_ipd_issues'),
  ]);
  const issuesById = new Map<number, Record<string, any>>();
  for (const iss of issueRows) issuesById.set(Number(iss.id ?? 0), iss);
  const summary = computePlanSummary(await activeRuns(db,
    planRuns.filter(r => Number(r.round_no ?? 1) === Number(existing.round_no ?? 1))), issuesById);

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
    await requireActiveRun(db, existingRun, tx);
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

    const selected = attachmentIdsSchema.safeParse(data.evidenceAttachmentIds ?? existingRun.evidence_attachment_ids ?? []);
    if (!selected.success) throw new TestMgmtError('INVALID_EVIDENCE', 400, '证据编号无效');
    await assertRunEvidence(db, tx, data.runId, selected.data);
    const reproParts = [
      `来源测试计划：${existingPlan.plan_code}（${existingPlan.name} / ${existingPlan.stage}）`,
      `关联用例：${existingRun.case_code} ${existingRun.case_title}`,
      `第 ${existingRun.round_no ?? 1} 轮，硬件 ${existingPlan.hw_version || '-'}，固件 ${existingPlan.fw_version || '-'}，软件 ${existingPlan.sw_version || '-'}`,
      ...deviations(existingRun).map(s =>
        `步骤 ${s.stepIndex + 1} 实测 ${s.measuredValue}${s.unit ?? ''}，范围 [${s.minValue ?? '-∞'}, ${s.maxValue ?? '∞'}]，偏差 ${s.deviation}${s.unit ?? ''}`),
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
      false,
      selected.data,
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
    await auditTestWrite(db, tx, actor, 'testPlanRunCreateIssue', {
      runId: data.runId, issueId: createdIssue.id, evidenceCount: selected.data.length,
    });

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
  const summary = computePlanSummary(await activeRuns(db,
    planRuns.filter(r => Number(r.round_no ?? 1) === Number(result.runPlain.round_no ?? 1))), issuesById);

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
  const nonArchivedPlans = scopedPlans.filter(p => !['archived', 'cancelled'].includes(p.status));
  const activePlans = scopedPlans.filter(
    (p) => String(p.status ?? '') === 'running' || String(p.status ?? '') === 'draft',
  ).length;

  const current = new Map(nonArchivedPlans.map(p => [Number(p.id), selectedRound(p)]));
  const liveCases = new Set(caseRows.map(c => Number(c.id)));
  const scopedRuns = runRows.filter(r => current.get(Number(r.plan_id)) === Number(r.round_no ?? 1)
    && liveCases.has(Number(r.case_id)));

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
      if (tc.project_id && tc.project_id !== req.project_id) return false;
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

type CaseRow = Record<string, any>;

async function selectedCases(db: Database, ids: number[], tx?: unknown): Promise<CaseRow[]> {
  const rows: CaseRow[] = await requireModel(db, 'rd_test_cases').findAll({
    where: { id: ids, deleted_at: null }, order: [['id', 'ASC']], ...txOpts(tx), lock: !!tx,
  });
  const byId = new Map(rows.map(toPlainRow).map(row => [Number(row.id), row]));
  const missingCaseIds = ids.filter(id => !byId.has(id));
  if (missingCaseIds.length) {
    throw new TestMgmtError('TEST_CASE_NOT_FOUND', 404, '部分测试用例不存在', { missingCaseIds });
  }
  return ids.map(id => byId.get(id)!);
}

async function changeCases(db: Database, actor: TestMgmtActor, caseIds: number[], targetSuiteId?: number | null) {
  return runInTestTx(db, async tx => {
    if (targetSuiteId != null && !await requireModel(db, 'rd_test_suites').findOne({
      where: { id: targetSuiteId }, ...txOpts(tx),
    })) throw new TestMgmtError('TEST_SUITE_NOT_FOUND', 404, '目标测试目录不存在');
    const cases = await selectedCases(db, caseIds, tx);
    const model = requireModel(db, 'rd_test_cases');
    const now = new Date();
    const deleting = targetSuiteId === undefined;
    const patch = deleting
      ? { deleted_at: now, deleted_by_user_id: actor.userId }
      : { suite_id: targetSuiteId };
    for (const row of cases) {
      const version = Number(row.lock_version ?? 1);
      const result = await model.update({ ...patch, lock_version: version + 1, updated_at: now }, {
        where: { id: row.id, lock_version: version, deleted_at: null }, ...txOpts(tx),
      });
      assertCasUpdated(result, '测试用例', version);
    }
    await auditTestWrite(db, tx, actor, deleting ? 'testCasesBatchDelete' : 'testCasesBatchMove', {
      caseIds, targetSuiteId, previousSuiteIds: cases.map(c => c.suite_id),
    });
    return cases.length;
  });
}

export async function batchMoveTestCases(db: Database, input: unknown, actor: TestMgmtActor) {
  assertTestMgmtWriteAccess(actor, '批量移动测试用例');
  const parsed = TestCasesBatchMoveSchema.safeParse(input);
  if (!parsed.success) throw new TestMgmtError('INVALID_MOVE', 400, '批量移动参数无效');
  const { caseIds, targetSuiteId } = parsed.data;
  return { ok: true, movedCount: await changeCases(db, actor, caseIds, targetSuiteId) };
}

export async function batchDeleteTestCases(db: Database, input: unknown, actor: TestMgmtActor) {
  assertTestMgmtWriteAccess(actor, '批量删除测试用例');
  const parsed = TestCasesBatchDeleteSchema.safeParse(input);
  if (!parsed.success) throw new TestMgmtError('INVALID_DELETE', 400, '批量删除参数无效');
  return { ok: true, deletedCount: await changeCases(db, actor, parsed.data.caseIds) };
}

export async function exportTestCases(db: Database, input: unknown) {
  const parsed = TestCasesExportSchema.safeParse(input);
  if (!parsed.success) throw new TestMgmtError('INVALID_EXPORT', 400, '请选择一个目录或勾选用例');
  const suites: CaseRow[] = (await requireModel(db, 'rd_test_suites').findAll()).map(toPlainRow);
  const names = new Map(suites.map(s => [Number(s.id), String(s.name)]));
  let cases: CaseRow[];
  if ('caseIds' in parsed.data) {
    cases = await selectedCases(db, parsed.data.caseIds);
  } else {
    const { suiteId } = parsed.data;
    if (!names.has(suiteId)) throw new TestMgmtError('TEST_SUITE_NOT_FOUND', 404, '测试目录不存在');
    cases = (await requireModel(db, 'rd_test_cases').findAll({
      where: { suite_id: [...collectDescendantSuiteIds(suiteId, suites)], deleted_at: null },
      order: [['id', 'ASC']],
    })).map(toPlainRow);
  }
  return buildTestCasesXlsx(cases.map(c => mapCaseRow(c, names.get(Number(c.suite_id)))));
}

export async function getTestPlanFullReport(db: Database, planId: number) {
  const plan = await readPlan(db, planId);
  await projectScope(db)?.requireProject(plan.project_id);
  const current = selectedRound(plan);
  const where = { plan_id: planId };
  // A failed lookup must not turn a missing defect list into a release recommendation.
  const [metadata, records, gates] = await Promise.all([
    requireModel(db, 'rd_test_plan_rounds').findAll({ where }) as Promise<unknown[]>,
    requireModel(db, 'rd_test_plan_runs').findAll({ where }) as Promise<unknown[]>,
    gatesForPlans(db, [plan]),
  ]);
  const runs = await activeRuns(db, records.map(toPlainRow));
  const linked = [...new Set(runs.map(r => Number(r.linked_issue_id)).filter(Boolean))];
  const issues: unknown[] = linked.length ? await requireModel(db, 'rd_ipd_issues').findAll({
    where: { id: linked, project_id: plan.project_id || 'UNASSIGNED' },
  }) : [];
  const byId = new Map(issues.map(toPlainRow).filter(i => !i.deleted_at).map(i => [Number(i.id), i]));
  const openIssues = [...byId.values()].filter(i => isIssueOpen(i.status)).map(i => ({
    id: Number(i.id), issueCode: i.issue_code, title: i.title, status: i.status, severity: i.severity,
  }));
  const grouped = new Map<number, Record<string, any>[]>();
  const meta = new Map(metadata.map(toPlainRow).map(r => [Number(r.round_no), r]));
  for (const run of runs) {
    const n = Number(run.round_no ?? 1);
    if (!grouped.has(n)) grouped.set(n, []);
    grouped.get(n)!.push(run);
  }
  const numbers = [...new Set([current, ...meta.keys(), ...grouped.keys()])].sort((a, b) => a - b);
  let previous: number | undefined;
  const rounds = numbers.map(roundNo => {
    const summary = computePlanSummary(grouped.get(roundNo) ?? [], byId);
    const passRateDelta = previous === undefined ? null : Number((summary.passRate - previous).toFixed(1));
    previous = summary.passRate;
    const row = meta.get(roundNo) ?? { id: 0, plan_id: planId, round_no: roundNo,
      name: '第 ' + roundNo + ' 轮', ...planVersions({}, plan) };
    return { ...roundInfo(row), summary, passRateDelta };
  });
  const summary = rounds.find(r => r.roundNo === current)!.summary;
  const blockingCount = openIssues.filter(i => i.severity === 'S0' || i.severity === 'S1').length;
  const unresolvedCount = linked.length - byId.size;
  const eligible = summary.totalCases > 0 && summary.passCount * 100 >= summary.totalCases * 95 &&
    blockingCount === 0 && unresolvedCount === 0;
  return {
    plan: mapPlanRow(plan, summary, gates), rounds, openIssues,
    releaseRecommendation: { eligible, blockingCount, unresolvedCount, threshold: 95,
      advice: eligible ? '建议发布' : '暂缓发布' },
    deviations: runs.flatMap(run => deviations(run).map(step => ({
      runId: Number(run.id), caseCode: run.case_code, roundNo: Number(run.round_no ?? 1), ...step,
    }))),
    signOff: ['测试负责人', '质量负责人', '项目负责人'].map(role => ({ role, signature: null, signedAt: null })),
  };
}
