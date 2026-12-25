import type { Database } from '@nocobase/database';
import type { ActionContext, Plugin } from '@nocobase/server';
import { getProjectQuery, getQueryString, getRequestBody, sendError } from '../auth-helpers';
import { IpdOpsServiceError } from '../ipd-ops/errors';
import { buildTestCasesImportTemplate } from './excel-codec';
import { adoptTestCaseAiFindings, runTestCaseAiReview } from './ai-review-service';
import { listTestEvidence, uploadTestEvidence } from './evidence';
import {
  parseOptionalBoolean,
  parseOptionalInt,
  sendJson,
  type ResourcerActionHandler,
} from '../plugin-action-helpers';
import {
  assertTestMgmtReadAccess,
  assertTestMgmtWriteAccess,
  isUniqueConstraintError,
  resolveTestMgmtActor,
  TestMgmtError,
  type TestMgmtActor,
} from './errors';
import {
  addCasesToTestPlan,
  archiveOrRestoreTestPlan,
  batchDeleteTestCases,
  batchMoveTestCases,
  createTestPlanRound,
  exportTestCases,
  listTestPlanRounds,
  createIssueFromTestPlanRun,
  createTestCase,
  createTestPlan,
  createTestSuite,
  getTestCaseHistory,
  getTestCoverageReport,
  getTestPlanFullReport,
  parseAndImportTestCases,
  listTestCases,
  listTestPlanRuns,
  listTestPlans,
  listTestSuites,
  recordTestPlanRun,
  updateTestCase,
  updateTestPlan,
  updateTestSuite,
} from './service';

export const TEST_MGMT_READ_ACTION_NAMES = [
  'testSuitesList',
  'testCasesList',
  'testCaseHistory',
  'testPlansList',
  'testPlanRunsList',
  'testPlanRoundsList',
  'testCasesExport',
  'testCoverageReport',
] as const;

export const TEST_MGMT_LIVE_READ_ACTION_NAMES = [
  'testCasesImportTemplate', 'testPlanReportGet', 'testCaseAiReviewRun', 'testPlanRunEvidenceList',
] as const;

export const TEST_MGMT_EXTENDED_WRITE_ACTION_NAMES = [
  'testCasesBatchImport', 'testCaseAiReviewAdopt', 'testPlanRunEvidenceUpload',
] as const;

export const TEST_MGMT_WRITE_ACTION_NAMES = [
  'testSuiteCreate',
  'testSuiteUpdate',
  'testCaseCreate',
  'testCaseUpdate',
  'testPlanCreate',
  'testPlanUpdate',
  'testPlanAddCases',
  'testPlanRoundCreate',
  'testPlanArchive',
  'testCasesBatchMove',
  'testCasesBatchDelete',
  'testPlanRunRecord',
  'testPlanRunCreateIssue',
] as const;

export const TEST_MGMT_ACTION_NAMES = [
  ...TEST_MGMT_READ_ACTION_NAMES,
  ...TEST_MGMT_WRITE_ACTION_NAMES,
] as const;

export const ALL_TEST_MGMT_ACTION_NAMES = [
  ...TEST_MGMT_ACTION_NAMES,
  ...TEST_MGMT_LIVE_READ_ACTION_NAMES,
  ...TEST_MGMT_EXTENDED_WRITE_ACTION_NAMES,
] as const;

export type TestMgmtActionName = (typeof ALL_TEST_MGMT_ACTION_NAMES)[number];
export type TestMgmtPluginLike = Plugin | { db: Database } | Database;

function resolveDb(pluginOrDb: TestMgmtPluginLike): Database {
  if (pluginOrDb && typeof pluginOrDb === 'object' && 'db' in pluginOrDb && pluginOrDb.db) {
    return pluginOrDb.db;
  }
  return pluginOrDb as Database;
}

function handleTestMgmtError(ctx: ActionContext, error: unknown): void {
  if (error instanceof TestMgmtError || error instanceof IpdOpsServiceError) {
    sendError(ctx, error.status, error.code, error.message, error.details);
    return;
  }
  if (isUniqueConstraintError(error)) {
    sendError(ctx, 409, 'DUPLICATE_RECORD', '测试记录编号或唯一键冲突，请刷新后重试');
    return;
  }
  if (error instanceof Error && 'status' in error && typeof error.status === 'number' &&
      [400, 401, 403, 404, 409, 413].includes(error.status)) {
    sendError(ctx, error.status, 'TEST_REQUEST_REJECTED', '操作无法完成，请检查参数和访问权限');
    return;
  }
  sendError(ctx, 500, 'TEST_MGMT_INTERNAL_ERROR', '研发测试管理服务内部错误');
}

function resolveIntParam(
  ctx: ActionContext,
  body: Record<string, unknown>,
  keys: readonly string[],
): number {
  for (const key of keys) {
    const bVal = getQueryString(ctx, key) ?? body[key];
    if (typeof bVal === 'number' && Number.isSafeInteger(bVal)) return bVal;
    if (typeof bVal === 'string' && /^\d+$/.test(bVal.trim())) {
      const parsed = Number.parseInt(bVal.trim(), 10);
      if (Number.isSafeInteger(parsed)) return parsed;
    }
  }
  return Number.NaN;
}

function omitKeys(
  body: Record<string, unknown>,
  keys: readonly string[],
): Record<string, unknown> {
  const drop = new Set(keys);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(body)) {
    if (!drop.has(k)) out[k] = v;
  }
  return out;
}

function wrapGuarded(
  db: Database,
  access: 'read' | 'write',
  label: string,
  fn: (ctx: ActionContext, lookupDb: Database, actor: TestMgmtActor) => Promise<unknown>,
  successStatus = 200,
): ResourcerActionHandler {
  return async (ctx, next) => {
    try {
      const lookupDb = (ctx.db as Database | undefined) ?? db;
      const actor = await resolveTestMgmtActor(ctx, lookupDb);
      if (access === 'read') assertTestMgmtReadAccess(actor, label);
      else assertTestMgmtWriteAccess(actor, label);

      const data = await fn(ctx, lookupDb, actor);
      if (Buffer.isBuffer(data)) {
        ctx.withoutDataWrapping = true;
        ctx.status = successStatus;
        ctx.set?.('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        ctx.set?.('Content-Disposition', 'attachment; filename="test-cases.xlsx"');
        ctx.set?.('Cache-Control', 'private, no-store');
        ctx.body = data;
      } else sendJson(ctx, data, successStatus);
    } catch (err) {
      handleTestMgmtError(ctx, err);
    }
    await next();
  };
}

export function createTestMgmtActions(
  pluginOrDb: TestMgmtPluginLike,
  resourceManager?: object,
): Record<TestMgmtActionName, ResourcerActionHandler> {
  const db = resolveDb(pluginOrDb);
  function attachments(ctx: ActionContext): object {
    const manager = resourceManager ?? ctx.app?.resourceManager;
    if (!manager) throw new TestMgmtError('ATTACHMENTS_UNAVAILABLE', 503, '共享附件服务不可用');
    return manager;
  }

  return {
    // ---- Suites ----
    testSuitesList: wrapGuarded(db, 'read', '查看测试套件列表', (ctx, lookupDb) =>
      listTestSuites(lookupDb, {
        productLine: getQueryString(ctx, 'productLine') ?? getQueryString(ctx, 'product_line'),
        standardTag: getQueryString(ctx, 'standardTag') ?? getQueryString(ctx, 'standard_tag'),
        parentId:
          parseOptionalInt(getQueryString(ctx, 'parentId')) ??
          parseOptionalInt(getQueryString(ctx, 'parent_id')),
        search: getQueryString(ctx, 'search') ?? getQueryString(ctx, 'q'),
      }),
    ),

    testSuiteCreate: wrapGuarded(
      db,
      'write',
      '创建测试套件',
      (ctx, lookupDb, actor) => createTestSuite(lookupDb, getRequestBody(ctx), actor),
      201,
    ),

    testSuiteUpdate: wrapGuarded(db, 'write', '更新测试套件', (ctx, lookupDb, actor) => {
      const body = getRequestBody(ctx);
      const id = resolveIntParam(ctx, body, ['id', 'suiteId', 'suite_id']);
      return updateTestSuite(lookupDb, id, omitKeys(body, ['id', 'suiteId', 'suite_id']), actor);
    }),

    // ---- Cases ----
    testCasesImportTemplate: wrapGuarded(db, 'read', '下载导入模板', () => buildTestCasesImportTemplate()),
    testCasesBatchImport: wrapGuarded(db, 'write', '导入用例', (ctx, db, actor) =>
      parseAndImportTestCases(db, getRequestBody(ctx), actor)),
    testCaseAiReviewRun: wrapGuarded(db, 'read', '评审用例', (ctx, db) => {
      const input = { ...getRequestBody(ctx) };
      const project = getProjectQuery(ctx);
      if (project) input.projectId = project;
      for (const key of ['planId', 'suiteId']) {
        const value = getQueryString(ctx, key);
        if (value !== undefined) input[key] = Number(value);
      }
      return runTestCaseAiReview(db, input);
    }),
    testCaseAiReviewAdopt: wrapGuarded(db, 'write', '采纳用例', (ctx, db, actor) =>
      adoptTestCaseAiFindings(db, getRequestBody(ctx), actor)),
    testCasesList: wrapGuarded(db, 'read', '查看测试用例列表', (ctx, lookupDb) =>
      listTestCases(lookupDb, {
        projectId: getProjectQuery(ctx),
        suiteId:
          parseOptionalInt(getQueryString(ctx, 'suiteId')) ??
          parseOptionalInt(getQueryString(ctx, 'suite_id')),
        includeSubSuites: parseOptionalBoolean(getQueryString(ctx, 'includeSubSuites')),
        search: getQueryString(ctx, 'search') ?? getQueryString(ctx, 'q'),
        priority: getQueryString(ctx, 'priority'),
        caseType: getQueryString(ctx, 'caseType') ?? getQueryString(ctx, 'case_type'),
        status: getQueryString(ctx, 'status'),
        reqId: getQueryString(ctx, 'reqId') ?? getQueryString(ctx, 'req_id'),
        page: parseOptionalInt(getQueryString(ctx, 'page')),
        pageSize:
          parseOptionalInt(getQueryString(ctx, 'pageSize')) ??
          parseOptionalInt(getQueryString(ctx, 'page_size')),
      }),
    ),

    testCaseCreate: wrapGuarded(
      db,
      'write',
      '创建测试用例',
      (ctx, lookupDb, actor) => createTestCase(lookupDb, getRequestBody(ctx), actor),
      201,
    ),

    testCaseUpdate: wrapGuarded(db, 'write', '更新测试用例', (ctx, lookupDb, actor) => {
      const body = getRequestBody(ctx);
      const id = resolveIntParam(ctx, body, ['id', 'caseId', 'case_id']);
      return updateTestCase(lookupDb, id, omitKeys(body, ['id', 'caseId', 'case_id']), actor);
    }),

    testCaseHistory: wrapGuarded(db, 'read', '查看测试用例执行历史', (ctx, lookupDb) => {
      const body = getRequestBody(ctx);
      const caseId = resolveIntParam(ctx, body, ['caseId', 'case_id', 'id']);
      return getTestCaseHistory(lookupDb, caseId);
    }),

    testCasesBatchMove: wrapGuarded(db, 'write', '批量移动测试用例', (ctx, lookupDb, actor) =>
      batchMoveTestCases(lookupDb, getRequestBody(ctx), actor),
    ),
    testCasesBatchDelete: wrapGuarded(db, 'write', '批量删除测试用例', (ctx, lookupDb, actor) =>
      batchDeleteTestCases(lookupDb, getRequestBody(ctx), actor),
    ),
    testCasesExport: wrapGuarded(db, 'read', '导出测试用例', (ctx, lookupDb) => {
      const body = getRequestBody(ctx);
      const suite = getQueryString(ctx, 'suiteId');
      const ids = getQueryString(ctx, 'caseIds');
      return exportTestCases(lookupDb, {
        ...body,
        ...(suite !== undefined && { suiteId: Number(suite) }),
        ...(ids !== undefined && { caseIds: ids.split(',').map(Number) }),
      });
    }),

    // ---- Plans ----
    testPlanReportGet: wrapGuarded(db, 'read', '查看完整测试报告', (ctx, db) =>
      getTestPlanFullReport(db, resolveIntParam(ctx, getRequestBody(ctx), ['planId', 'plan_id']))),
    testPlanRunEvidenceUpload: wrapGuarded(db, 'write', '上传测试证据', ctx =>
      uploadTestEvidence(ctx, attachments(ctx), getRequestBody(ctx)), 201),
    testPlanRunEvidenceList: wrapGuarded(db, 'read', '查询测试证据', ctx =>
      listTestEvidence(ctx, attachments(ctx), resolveIntParam(ctx, getRequestBody(ctx), ['runId']),
        Number(getQueryString(ctx, 'offset') ?? 0))),
    testPlansList: wrapGuarded(db, 'read', '查看测试计划列表', (ctx, lookupDb) =>
      listTestPlans(lookupDb, {
        projectId: getProjectQuery(ctx),
        includeArchived: parseOptionalBoolean(getQueryString(ctx, 'includeArchived')),
        testType: getQueryString(ctx, 'testType') ?? getQueryString(ctx, 'test_type'),
        stage: getQueryString(ctx, 'stage'),
        status: getQueryString(ctx, 'status'),
        search: getQueryString(ctx, 'search') ?? getQueryString(ctx, 'q'),
        page: parseOptionalInt(getQueryString(ctx, 'page')),
        pageSize:
          parseOptionalInt(getQueryString(ctx, 'pageSize')) ??
          parseOptionalInt(getQueryString(ctx, 'page_size')),
      }),
    ),

    testPlanCreate: wrapGuarded(
      db,
      'write',
      '创建测试计划',
      (ctx, lookupDb, actor) => createTestPlan(lookupDb, getRequestBody(ctx), actor),
      201,
    ),

    testPlanUpdate: wrapGuarded(db, 'write', '更新测试计划', (ctx, lookupDb, actor) => {
      const body = getRequestBody(ctx);
      const id = resolveIntParam(ctx, body, ['id', 'planId', 'plan_id']);
      return updateTestPlan(lookupDb, id, omitKeys(body, ['id', 'planId', 'plan_id']), actor);
    }),

    testPlanAddCases: wrapGuarded(db, 'write', '批量关联测试用例至测试计划', (ctx, lookupDb, actor) =>
      addCasesToTestPlan(lookupDb, getRequestBody(ctx), actor),
    ),

    testPlanRoundsList: wrapGuarded(db, 'read', '查看回归轮次', (ctx, lookupDb) =>
      listTestPlanRounds(lookupDb, resolveIntParam(ctx, getRequestBody(ctx), ['planId', 'plan_id'])),
    ),
    testPlanRoundCreate: wrapGuarded(db, 'write', '创建回归轮次', (ctx, lookupDb, actor) =>
      createTestPlanRound(lookupDb, getRequestBody(ctx), actor), 201,
    ),
    testPlanArchive: wrapGuarded(db, 'write', '归档或恢复测试计划', (ctx, lookupDb, actor) => {
      const body = getRequestBody(ctx);
      const planId = resolveIntParam(ctx, body, ['planId', 'id']);
      return archiveOrRestoreTestPlan(lookupDb, { ...omitKeys(body, ['id']), planId }, actor);
    }),

    // ---- Plan Runs & Closed Loop 1 ----
    testPlanRunsList: wrapGuarded(db, 'read', '查看测试计划执行列表', (ctx, lookupDb) => {
      const body = getRequestBody(ctx);
      const planId = resolveIntParam(ctx, body, ['planId', 'plan_id']);
      const round = getQueryString(ctx, 'roundNo') ?? body.roundNo;
      return listTestPlanRuns(lookupDb, {
        planId, roundNo: round === undefined ? undefined : Number(round),
        suiteName: getQueryString(ctx, 'suiteName') ?? getQueryString(ctx, 'suite_name'),
        result: getQueryString(ctx, 'result'),
        search: getQueryString(ctx, 'search') ?? getQueryString(ctx, 'q'),
      });
    }),

    testPlanRunRecord: wrapGuarded(db, 'write', '记录测试执行结论', (ctx, lookupDb, actor) =>
      recordTestPlanRun(lookupDb, getRequestBody(ctx), actor),
    ),

    testPlanRunCreateIssue: wrapGuarded(
      db,
      'write',
      '从测试执行一键提缺陷',
      (ctx, lookupDb, actor) => createIssueFromTestPlanRun(lookupDb, getRequestBody(ctx), actor),
      201,
    ),

    // ---- Coverage & RTM ----
    testCoverageReport: wrapGuarded(db, 'read', '查看测试覆盖率与需求追踪矩阵', (ctx, lookupDb) => {
      const format = (getQueryString(ctx, 'format') ?? '').trim().toLowerCase();
      const includeCsv =
        format === 'csv' || parseOptionalBoolean(getQueryString(ctx, 'includeCsv')) === true;
      return getTestCoverageReport(lookupDb, {
        projectId: getQueryString(ctx, 'projectId') ?? getQueryString(ctx, 'project_id'),
        includeCsv,
      });
    }),
  };
}
