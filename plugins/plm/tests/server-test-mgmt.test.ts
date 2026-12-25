import JSZip from 'jszip';
import { defaults } from '../src/server/admin-config/runtime';
import { forProjectViewer } from '../src/server/project-scope';
import { PLM_POLICY_ACTIONS } from '../src/server/plugin-access';
import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

vi.mock('@nocobase/server', () => ({
  Plugin: class MockPlugin {
    app: any;
    db: any;
    constructor(app: any) {
      this.app = app;
      this.db = app?.db;
    }
  },
}));

import { RD_FINANCIAL_VIEW_ROLES } from '../src/shared/access-control/types';
import {
  RD_WORKBENCH_COLLECTION_NAMES,
  READONLY_REST_COLLECTION_NAMES,
} from '../src/server/collections';
import { transitionIpdIssue, updateIpdIssue } from '../src/server/ipd-ops/issues-service';
import { listIpdReviewFlows } from '../src/server/ipd-ops/reviews-service';
import { PluginRdWorkbenchServer } from '../src/server/plugin';
import {
  CACHED_READ_ACTION_SPECS,
  RD_CACHE_NAMESPACES,
  isReadOnlyAction,
  RdReadCache,
  WRITE_INVALIDATION_NAMESPACES,
} from '../src/server/read-cache';
import {
  createTestMgmtActions,
  TEST_MGMT_ACTION_NAMES,
  TEST_MGMT_READ_ACTION_NAMES,
  TEST_MGMT_WRITE_ACTION_NAMES,
} from '../src/server/test-mgmt/actions';
import {
  registerTestMgmtCollections,
  TEST_MGMT_COLLECTION_NAMES,
  TEST_MGMT_COLLECTIONS,
} from '../src/server/test-mgmt/collections';
import {
  ensureTestMgmtTables,
  TEST_MGMT_DDL_STATEMENTS,
  TEST_MGMT_INDEX_NAMES,
} from '../src/server/test-mgmt/ddl';
import { getTestCoverageReport } from '../src/server/test-mgmt/service';
import { buildTestCoverageCsv, escapeTestCsvCell } from '../src/server/test-mgmt/types';

function matchesWhere(row: Record<string, any>, where?: Record<string, any>): boolean {
  if (!where) return true;
  for (const [k, v] of Object.entries(where)) {
    if (v === null) {
      if (row[k] !== null && row[k] !== undefined) return false;
    } else if (Array.isArray(v)) {
      if (!v.includes(row[k])) return false;
    } else if (row[k] !== v) {
      return false;
    }
  }
  return true;
}

function createTestMgmtDb(pg?: PGlite) {
  const tables = new Map<string, Array<Record<string, any>>>();
  const collections = new Map<string, any>();
  let seqId = 1;

  function ensureTable(name: string): Array<Record<string, any>> {
    if (!tables.has(name)) tables.set(name, []);
    return tables.get(name)!;
  }

  function makeModel(name: string) {
    const wrap = (row: Record<string, any>) => ({
      ...row,
      toJSON: () => structuredClone(row),
    });
    return {
      async findAll(opts: Record<string, any> = {}) {
        return ensureTable(name)
          .filter((r) => matchesWhere(r, opts.where))
          .map(wrap);
      },
      async findOne(opts: Record<string, any> = {}) {
        const found = ensureTable(name).find((r) => matchesWhere(r, opts.where));
        return found ? wrap(found) : null;
      },
      async create(values: Record<string, any>) {
        const now = new Date('2026-12-16T00:00:00.000Z');
        const row: Record<string, any> = {
          id: values.id ?? seqId++,
          ...structuredClone(values),
          created_at: values.created_at ?? now,
          updated_at: values.updated_at ?? now,
        };
        if (
          name === 'rd_test_plan_runs' &&
          ensureTable(name).some((r) => r.plan_id === row.plan_id && (r.round_no ?? 1) === (row.round_no ?? 1) && r.case_id === row.case_id)
        ) {
          const err: any = new Error('duplicate (plan_id, round_no, case_id)');
          err.code = '23505';
          throw err;
        }
        if (
          name === 'rd_test_suites' &&
          ensureTable(name).some((r) => r.suite_code === row.suite_code)
        ) {
          const err: any = new Error('duplicate suite_code');
          err.code = '23505';
          throw err;
        }
        if (
          name === 'rd_test_cases' &&
          ensureTable(name).some((r) => r.case_code === row.case_code)
        ) {
          const err: any = new Error('duplicate case_code');
          err.code = '23505';
          throw err;
        }
        if (
          name === 'rd_test_plans' &&
          ensureTable(name).some((r) => r.plan_code === row.plan_code)
        ) {
          const err: any = new Error('duplicate plan_code');
          err.code = '23505';
          throw err;
        }
        ensureTable(name).push(row);
        return wrap(row);
      },
      async update(values: Record<string, any>, opts: Record<string, any> = {}) {
        let affected = 0;
        for (const row of ensureTable(name)) {
          if (matchesWhere(row, opts.where)) {
            Object.assign(row, structuredClone(values));
            affected += 1;
          }
        }
        return [affected];
      },
      async destroy(opts: Record<string, any> = {}) {
        const rows = ensureTable(name);
        const kept = rows.filter((r) => !matchesWhere(r, opts.where));
        tables.set(name, kept);
        return rows.length - kept.length;
      },
    };
  }

  const db: any = {
    tables,
    sequelize: {
      getDialect: () => (pg ? 'postgres' : 'sqlite'),
      query: async (sql: string, opts?: { bind?: unknown[] }) => {
        if (pg) {
          const res = await pg.query(sql, opts?.bind);
          return [res.rows, res];
        }
        return [[], {}];
      },
      transaction: async <T>(cb: (tx: unknown) => Promise<T>) => cb({ txId: Date.now() }),
    },
    collection(def: { name: string }) {
      const col = { name: def.name, model: makeModel(def.name) };
      collections.set(def.name, col);
      return col;
    },
    getCollection(name: string) {
      if (!collections.has(name)) {
        collections.set(name, { name, model: makeModel(name) });
      }
      return collections.get(name);
    },
    getRepository(name: string) {
      const model = db.getCollection(name).model;
      return {
        find: async ({ filter }: { filter?: Record<string, any> } = {}) =>
          model.findAll({ where: filter }),
        findOne: async ({ filter }: { filter?: Record<string, any> } = {}) =>
          model.findOne({ where: filter }),
      };
    },
    seedRole(userId: string | number, roleName: string) {
      ensureTable('rolesUsers').push({ userId: String(userId), roleName });
    },
  };

  registerTestMgmtCollections(db);
  for (const colName of [
    'rd_projects',
    'rd_workflow_nodes',
    'rd_node_deliverables',
    'rd_prereview_checklists',
    'rd_feishu_approval_cards',
    'rd_ipd_requirements',
    'rd_ipd_issues',
    'rolesUsers',
  ]) {
    db.getCollection(colName);
  }
  return db;
}

function makeCtx(
  db: any,
  user: Record<string, any> | null,
  options: {
    method?: 'GET' | 'POST';
    body?: Record<string, any>;
    query?: Record<string, any>;
    headers?: Record<string, string>;
  } = {},
): any {
  const body = options.body ?? {};
  const query = options.query ?? {};
  const headers = options.headers ?? {};
  return {
    db,
    status: 200,
    set: vi.fn(),
    body: undefined as any,
    headers,
    state: user ? { currentUser: user } : {},
    request: {
      method: options.method ?? 'POST',
      headers,
      body,
      query,
    },
    action: {
      params: { ...query, values: body },
    },
  };
}

async function invokeAction(
  actions: Record<string, any>,
  name: string,
  db: any,
  user: Record<string, any> | null,
  options: {
    method?: 'GET' | 'POST';
    body?: Record<string, any>;
    query?: Record<string, any>;
    headers?: Record<string, string>;
  } = {},
) {
  const ctx = makeCtx(db, user, options);
  await actions[name](ctx, async () => {});
  return ctx;
}

describe('Native Test Management: PG16 Idempotent DDL & Plugin Wiring', () => {
  it('backfills rounds twice after db.sync() creates required timestamps without defaults', async () => {
    const pg = new PGlite();
    try {
      await pg.exec(`
        CREATE TABLE rd_test_plan_rounds (
          id BIGSERIAL PRIMARY KEY, plan_id BIGINT NOT NULL, round_no INTEGER NOT NULL,
          name VARCHAR(64), scope VARCHAR(32), hw_version VARCHAR(64), fw_version VARCHAR(64),
          sw_version VARCHAR(64), change_note TEXT, started_at TIMESTAMPTZ, created_by VARCHAR(128),
          created_at TIMESTAMPTZ NOT NULL, updated_at TIMESTAMPTZ NOT NULL
        );
        CREATE TABLE rd_test_plans (
          id BIGSERIAL PRIMARY KEY, plan_code VARCHAR(64) NOT NULL, project_id VARCHAR(128),
          status VARCHAR(24), review_gate_key VARCHAR(128), hw_version VARCHAR(64),
          fw_version VARCHAR(64), sw_version VARCHAR(64), created_by VARCHAR(128),
          created_at TIMESTAMPTZ, updated_at TIMESTAMPTZ
        );
        INSERT INTO rd_test_plans (plan_code, hw_version, created_at, updated_at) VALUES
          ('TP-A', 'HW-A', '2025-01-01T00:00:00Z', '2025-01-02T00:00:00Z'),
          ('TP-B', NULL, '2025-01-01T00:00:00Z', NULL),
          ('TP-C', NULL, NULL, NULL);
      `);
      const db = createTestMgmtDb(pg);
      const readRounds = async () => (await pg.query('SELECT * FROM rd_test_plan_rounds ORDER BY plan_id')).rows;
      await ensureTestMgmtTables(db);
      const first = await readRounds();
      const created = new Date('2025-01-01T00:00:00Z');
      expect(first).toMatchObject([
        { plan_id: 1, hw_version: 'HW-A', created_at: created, updated_at: new Date('2025-01-02T00:00:00Z') },
        { plan_id: 2, created_at: created, updated_at: created },
        {
          plan_id: 3, round_no: 1, name: '第 1 轮', scope: 'all',
          hw_version: '', fw_version: '', sw_version: '', created_by: '',
          started_at: expect.any(Date), created_at: expect.any(Date), updated_at: expect.any(Date),
        },
      ]);
      await ensureTestMgmtTables(db);
      expect(await readRounds()).toEqual(first);

      const next = await pg.query(`INSERT INTO rd_test_plan_rounds (plan_id, round_no)
        VALUES (1, 2) RETURNING created_at, updated_at`);
      expect(next.rows).toEqual([{ created_at: expect.any(Date), updated_at: expect.any(Date) }]);
    } finally {
      await pg.close();
    }
  });

  it('creates all 5 rd_test_* tables & <=60B indexes idempotently on real PGlite PG16 and enforces unique (plan_id, round_no, case_id)', async () => {
    for (const idx of TEST_MGMT_INDEX_NAMES) {
      expect(Buffer.byteLength(idx, 'utf8')).toBeLessThanOrEqual(60);
    }
    expect(TEST_MGMT_COLLECTION_NAMES).toEqual([
      'rd_test_suites',
      'rd_test_cases',
      'rd_test_plans',
      'rd_test_plan_rounds',
      'rd_test_plan_runs',
    ]);
    expect(TEST_MGMT_COLLECTIONS).toHaveLength(5);

    // Zero hard-delete actions exposed
    for (const actionName of TEST_MGMT_ACTION_NAMES) {
      expect(PLM_POLICY_ACTIONS.has(actionName)).toBe(true);
      if (actionName === 'testCasesBatchDelete') {
        expect(TEST_MGMT_WRITE_ACTION_NAMES).toContain(actionName);
      } else expect(actionName.toLowerCase()).not.toMatch(/delete|remove|destroy/);
    }
    expect(TEST_MGMT_ACTION_NAMES).toHaveLength(21);

    const pg = new PGlite();
    const db = createTestMgmtDb(pg);

    const first = await ensureTestMgmtTables(db);
    expect(first.executed).toBe(TEST_MGMT_DDL_STATEMENTS.length);

    // Simulate an upgrade with an existing plan and the legacy uniqueness rule.
    await pg.exec(`INSERT INTO rd_test_plans (plan_code, name) VALUES ('TP-OLD', '旧计划');
      DROP INDEX uq_rd_test_run_plan_round_case;
      CREATE UNIQUE INDEX uq_rd_test_run_plan_case ON rd_test_plan_runs(plan_id, case_id);
      ALTER TABLE rd_test_plan_runs DROP COLUMN round_no;
      INSERT INTO rd_test_plan_runs (plan_id,case_id,case_code,case_title) VALUES (1,1,'TC-A','原有记录');`);

    // Second run must be 100% idempotent
    const second = await ensureTestMgmtTables(db);
    expect(second.executed).toBe(TEST_MGMT_DDL_STATEMENTS.length);

    await ensureTestMgmtTables(db);
    expect((await pg.query('SELECT round_no, scope FROM rd_test_plan_rounds')).rows)
      .toEqual([{ round_no: 1, scope: 'all' }]);
    expect((await pg.query('SELECT round_no, step_results_json, evidence_attachment_ids FROM rd_test_plan_runs')).rows)
      .toEqual([{ round_no: 1, step_results_json: [], evidence_attachment_ids: [] }]);
    await expect(pg.query('INSERT INTO rd_test_plan_rounds(plan_id,round_no) VALUES (1,1)')).rejects.toThrow();

    // Verify all 5 tables exist in PG16
    const tblRes = await pg.query<{ tablename: string }>(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'rd_test_%' ORDER BY tablename`,
    );
    expect(tblRes.rows.map((r) => r.tablename)).toEqual([
      'rd_test_cases',
      'rd_test_plan_rounds',
      'rd_test_plan_runs',
      'rd_test_plans',
      'rd_test_suites',
    ]);

    // Verify all 15 indexes exist in PG16
    const idxRes = await pg.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename LIKE 'rd_test_%'`,
    );
    const createdIndexNames = new Set(idxRes.rows.map((r) => r.indexname));
    for (const idx of TEST_MGMT_INDEX_NAMES) {
      expect(createdIndexNames.has(idx), `missing index ${idx}`).toBe(true);
    }

    expect(createdIndexNames.has('uq_rd_test_run_plan_case')).toBe(false);
    await pg.query(`INSERT INTO rd_test_plan_runs (plan_id,round_no,case_id,case_code,case_title)
      VALUES (1,2,1,'TC-A','回归')`);
    // Verify DB-level unique constraint on (plan_id, round_no, case_id)
    await pg.query(
      `INSERT INTO "rd_test_plan_runs" ("plan_id", "case_id", "case_code", "case_title") VALUES (10, 20, 'TC-0001', '声学采样测试')`,
    );
    await expect(
      pg.query(
        `INSERT INTO "rd_test_plan_runs" ("plan_id", "case_id", "case_code", "case_title") VALUES (10, 20, 'TC-0001', '声学采样测试')`,
      ),
    ).rejects.toThrow();

    await pg.close();
  }, 30_000);

  it('registers rd_test_* in RD_WORKBENCH_COLLECTION_NAMES, READONLY_REST_COLLECTION_NAMES, and mounts all 21 actions under loggedIn only', async () => {
    for (const col of TEST_MGMT_COLLECTION_NAMES) {
      expect(RD_WORKBENCH_COLLECTION_NAMES).toContain(col);
      expect(READONLY_REST_COLLECTION_NAMES).toContain(col);
    }
    expect(RD_CACHE_NAMESPACES).toContain('tests');
    for (const readAction of TEST_MGMT_READ_ACTION_NAMES) {
      expect(isReadOnlyAction(readAction)).toBe(true);
      if (readAction === 'testCasesExport') expect(CACHED_READ_ACTION_SPECS[readAction]).toBeUndefined();
      else expect(CACHED_READ_ACTION_SPECS[readAction]?.namespaces).toContain('tests');
    }
    for (const writeAction of TEST_MGMT_WRITE_ACTION_NAMES) {
      expect(WRITE_INVALIDATION_NAMESPACES[writeAction]).toContain('tests');
    }
    expect(WRITE_INVALIDATION_NAMESPACES.testPlanRunCreateIssue).toEqual(
      expect.arrayContaining(['tests', 'ipd', 'overview', 'inbox']),
    );
    expect(WRITE_INVALIDATION_NAMESPACES.ipdIssuesTransition).toContain('tests');

    // Financial view roles must remain untouched
    expect(RD_FINANCIAL_VIEW_ROLES).toBeDefined();
    expect(RD_FINANCIAL_VIEW_ROLES.length).toBeGreaterThan(0);

    // Mount PluginRdWorkbenchServer and check ACL rules
    const collections = new Map<string, any>();
    const actions: Record<string, any> = {};
    const aclCalls: Array<[string, string[], string]> = [];
    const app: any = {
      db: {
        collection: (def: { name: string }) => {
          collections.set(def.name, def);
        },
        getCollection: (name: string) => collections.get(name),
        sequelize: { getDialect: () => 'postgres', query: vi.fn(async () => [[]]) },
      },
      resourceManager: {},
      resourcer: {
        define: (def: { actions: Record<string, any> }) => Object.assign(actions, def.actions),
      },
      acl: {
        allow: (res: string, act: string[], cond: string) => aclCalls.push([res, act, cond]),
      },
    };

    const plugin = new PluginRdWorkbenchServer(app);
    await plugin.load();

    const loggedInRule = aclCalls.find(([r, , c]) => r === 'plmWorkbench' && c === 'loggedIn');
    const publicRule = aclCalls.find(([r, , c]) => r === 'plmWorkbench' && c === 'public');
    for (const name of TEST_MGMT_ACTION_NAMES) {
      expect(typeof actions[name]).toBe('function');
      expect(loggedInRule?.[1]).toContain(name);
      expect(publicRule?.[1]).not.toContain(name);
    }
  });
});

describe('Native Test Management: Suites, Cases, Plans, Bulk Attach & Inline Execution', () => {
  it('supports suite tree CRUD with cycle detection, case CRUD with CAS lockVersion, bulk idempotent attach, inline run toggle & case history', async () => {
    const db = createTestMgmtDb();
    db.seedRole('101', 'rd_engineer');
    const engineer = { id: '101', username: 'eng_101' };
    const actions = createTestMgmtActions(db);

    // 1. Create parent & child test suites
    const sParent = await invokeAction(actions, 'testSuiteCreate', db, engineer, {
      body: {
        name: '声学算法与采集',
        productLine: '手持声学成像仪',
        standardTag: '软件回归',
        sortOrder: 1,
      },
    });
    expect(sParent.status).toBe(201);
    expect(sParent.body.data.suite.suiteCode).toBe('TS-0001');
    const parentId = sParent.body.data.suite.id;

    const sChild = await invokeAction(actions, 'testSuiteCreate', db, engineer, {
      body: {
        parentId,
        name: '防爆与EMC专项',
        productLine: '手持声学成像仪',
        standardTag: '防爆认证',
        sortOrder: 2,
      },
    });
    expect(sChild.status).toBe(201);
    const childId = sChild.body.data.suite.id;

    // Cycle check: setting parent's parentId to childId must fail 400
    const cycleRes = await invokeAction(actions, 'testSuiteUpdate', db, engineer, {
      body: { id: parentId, parentId: childId },
    });
    expect(cycleRes.status).toBe(400);
    expect(cycleRes.body.code).toBe('SUITE_CYCLE_DETECTED');

    // Valid update on child suite
    const updSuite = await invokeAction(actions, 'testSuiteUpdate', db, engineer, {
      body: { id: childId, standardTag: 'EMC' },
    });
    expect(updSuite.status).toBe(200);
    expect(updSuite.body.data.suite.standardTag).toBe('EMC');

    // 2. Create 2 test cases in parent & child suites
    const c1 = await invokeAction(actions, 'testCaseCreate', db, engineer, {
      body: {
        suiteId: parentId,
        title: '频谱采样率 48kHz 稳定性验证',
        caseType: 'functional',
        priority: 'P0',
        preconditions: '设备完成固件烧录且电量 >= 80%',
        steps: [
          { step: '开启 48kHz 连续采集模式 30 分钟', expected: '无丢帧且噪底 <= -65dB' },
          { step: '导出原始频谱数据包', expected: 'CRC32 校验全部通过' },
        ],
        linkedReqIds: ['REQ-001'],
        ownerRole: '测试工程师',
      },
    });
    expect(c1.status).toBe(201);
    expect(c1.body.data.testCase.caseCode).toBe('TC-0001');
    const case1Id = c1.body.data.testCase.id;

    const c2 = await invokeAction(actions, 'testCaseCreate', db, engineer, {
      body: {
        suiteId: childId,
        title: '防爆壳体静电放电 8kV 抗扰测试',
        caseType: 'exproof',
        priority: 'P0',
        steps: [{ step: '按 IEC 61000-4-2 施加接触放电 8kV', expected: '系统无重启且采样正常' }],
        linkedReqIds: ['REQ-002'],
      },
    });
    expect(c2.status).toBe(201);
    expect(c2.body.data.testCase.caseCode).toBe('TC-0002');
    const case2Id = c2.body.data.testCase.id;

    // Suite tree reflects recursive totalCaseCount = 2 on parent
    const suitesList = await invokeAction(actions, 'testSuitesList', db, engineer, {
      method: 'GET',
    });
    expect(suitesList.status).toBe(200);
    expect(suitesList.body.data.total).toBe(2);
    expect(suitesList.body.data.tree).toHaveLength(1);
    expect(suitesList.body.data.tree[0].totalCaseCount).toBe(2);

    // Case update CAS: stale version -> 409, valid version -> 200 & increments lockVersion
    const staleCaseUpd = await invokeAction(actions, 'testCaseUpdate', db, engineer, {
      body: { id: case1Id, title: '过期更新', lockVersion: 99 },
    });
    expect(staleCaseUpd.status).toBe(409);
    expect(staleCaseUpd.body.code).toBe('VERSION_CONFLICT');

    const okCaseUpd = await invokeAction(actions, 'testCaseUpdate', db, engineer, {
      body: { id: case1Id, priority: 'P1', lockVersion: 1 },
    });
    expect(okCaseUpd.status).toBe(200);
    expect(okCaseUpd.body.data.testCase.priority).toBe('P1');
    expect(okCaseUpd.body.data.testCase.lockVersion).toBe(2);

    // List cases under parent suite (includes sub-suite by default)
    const listCases = await invokeAction(actions, 'testCasesList', db, engineer, {
      method: 'GET',
      query: { suiteId: String(parentId), page: '1', pageSize: '10' },
    });
    expect(listCases.status).toBe(200);
    expect(listCases.body.data.total).toBe(2);
    expect(listCases.body.data.facets.byCaseType.exproof).toBe(1);

    // 3. Create Test Plan & update reviewGateKey
    const pRes = await invokeAction(actions, 'testPlanCreate', db, engineer, {
      body: {
        projectId: 'NAT-2026-087',
        stage: 'DVT',
        testType: 'hardware',
        name: '声学仪 DVT 整机验证计划',
        status: 'running',
        plannedStart: '2026-12-16',
        plannedEnd: '2026-12-30',
      },
    });
    expect(pRes.status).toBe(201);
    expect(pRes.body.data.plan.planCode).toBe('TP-0001');
    const planId = pRes.body.data.plan.id;

    await db.getCollection('rd_workflow_nodes').model.create({
      project_work_item_id: 'NAT-2026-087', node_key: 'gate_tr5', code: 'TR5', name: 'TR5 样机验证评审', node_type: 'gate',
    });
    const pUpd =await invokeAction(actions, 'testPlanUpdate', db, engineer, {
      body: { id: planId, reviewGateKey: 'gate_tr5' },
    });
    expect(pUpd.status).toBe(200);
    expect(pUpd.body.data.plan.reviewGateKey).toBe('gate_tr5');

    // 4. Bulk attach cases (first call adds 2, second call is 100% idempotent)
    const add1 = await invokeAction(actions, 'testPlanAddCases', db, engineer, {
      body: { planId, caseIds: [case1Id, case2Id] },
    });
    expect(add1.status).toBe(200);
    expect(add1.body.data.addedCount).toBe(2);
    expect(add1.body.data.skippedCount).toBe(0);
    expect(add1.body.data.summary.totalCases).toBe(2);
    expect(add1.body.data.summary.untestedCount).toBe(2);

    const run1Id = add1.body.data.addedRuns[0].id;
    const run2Id = add1.body.data.addedRuns[1].id;

    // 5. Record inline run results -> passRate recalculates immediately
    const rec1 = await invokeAction(actions, 'testPlanRunRecord', db, engineer, {
      body: {
        runId: run1Id,
        result: 'pass',
        actualNote: '30分钟连续采样零丢帧',
        expectedLockVersion: 1,
      },
    });
    expect(rec1.status).toBe(200);
    expect(rec1.body.data.run.result).toBe('pass');
    expect(rec1.body.data.summary.passCount).toBe(1);
    expect(rec1.body.data.summary.passRate).toBe(50);

    // Re-attaching same cases must NOT reset run1 result!
    const add2 = await invokeAction(actions, 'testPlanAddCases', db, engineer, {
      body: { planId, caseIds: [case1Id, case2Id] },
    });
    expect(add2.status).toBe(200);
    expect(add2.body.data.addedCount).toBe(0);
    expect(add2.body.data.skippedCount).toBe(2);
    expect(add2.body.data.summary.passCount).toBe(1);

    // Stale expectedLockVersion on run1 -> 409
    const staleRun = await invokeAction(actions, 'testPlanRunRecord', db, engineer, {
      body: { runId: run1Id, result: 'fail', expectedLockVersion: 1 },
    });
    expect(staleRun.status).toBe(409);

    // Record fail on run2
    const rec2 = await invokeAction(actions, 'testPlanRunRecord', db, engineer, {
      body: { runId: run2Id, result: 'fail', actualNote: '8kV 放电时屏幕闪烁重启' },
    });
    expect(rec2.status).toBe(200);
    expect(rec2.body.data.summary).toMatchObject({
      totalCases: 2,
      passCount: 1,
      failCount: 1,
      passRate: 50,
    });

    // List runs with module counts & filters
    const runsList = await invokeAction(actions, 'testPlanRunsList', db, engineer, {
      method: 'GET',
      query: { planId: String(planId) },
    });
    expect(runsList.status).toBe(200);
    expect(runsList.body.data.total).toBe(2);
    expect(runsList.body.data.moduleCounts).toHaveLength(2);
    expect(runsList.body.data.runs).toHaveLength(2);
    expect(runsList.body.data.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ caseId: case1Id, linkedReqIds: ['REQ-001'] }),
      expect.objectContaining({ caseId: case2Id, linkedReqIds: ['REQ-002'] }),
    ]));
    expect(rec2.body.data.run.linkedReqIds).toEqual(['REQ-002']);

    // Case history
    const hist = await invokeAction(actions, 'testCaseHistory', db, engineer, {
      method: 'GET',
      query: { caseId: String(case1Id) },
    });
    expect(hist.status).toBe(200);
    expect(hist.body.data.caseCode).toBe('TC-0001');
    expect(hist.body.data.items).toHaveLength(1);
    expect(hist.body.data.items[0].planCode).toBe('TP-0001');
    expect(hist.body.data.items[0].result).toBe('pass');

    // Exact suite filtering (includeSubSuites=false) & reqId filtering
    const exactParentCases = await invokeAction(actions, 'testCasesList', db, engineer, {
      method: 'GET',
      query: { suiteId: String(parentId), includeSubSuites: 'false' },
    });
    expect(exactParentCases.body.data.total).toBe(1);
    expect(exactParentCases.body.data.items[0].caseCode).toBe('TC-0001');

    const byReq = await invokeAction(actions, 'testCasesList', db, engineer, {
      method: 'GET',
      query: { reqId: 'REQ-002' },
    });
    expect(byReq.body.data.total).toBe(1);
    expect(byReq.body.data.items[0].caseCode).toBe('TC-0002');

    // Filtered testPlansList & testPlanRunsList
    const plansList = await invokeAction(actions, 'testPlansList', db, engineer, {
      method: 'GET',
      query: { projectId: 'NAT-2026-087', status: 'running' },
    });
    expect(plansList.status).toBe(200);
    expect(plansList.body.data.total).toBe(1);
    expect(plansList.body.data.items[0]).toMatchObject({
      planCode: 'TP-0001',
      totalCases: 2,
      passCount: 1,
      failCount: 1,
      passRate: 50,
    });

    const filteredRuns = await invokeAction(actions, 'testPlanRunsList', db, engineer, {
      method: 'GET',
      query: { planId: String(planId), result: 'fail' },
    });
    expect(filteredRuns.status).toBe(200);
    expect(filteredRuns.body.data.total).toBe(1);
    expect(filteredRuns.body.data.runs[0].caseCode).toBe('TC-0002');
  });
});

describe('Closed Loop 1 (Issue <-> Retest), Closed Loop 2 (Review Readiness), RTM & CSV Escaping', () => {
  it('counts links separately from verified passes through case creation, retest and defect closure', async () => {
    const db = createTestMgmtDb();
    const model = (name: string) => db.getCollection(name).model;
    const report = () => getTestCoverageReport(db, { projectId: 'P', includeCsv: true });
    const plan = await model('rd_test_plans').create({ project_id: 'P', plan_code: 'TP' });
    const runs = model('rd_test_plan_runs');
    const cases = model('rd_test_cases');
    for (const code of ['A', 'B', 'C']) {
      await model('rd_ipd_requirements').create({ project_id: 'P', req_code: code });
      if (code === 'C') continue;
      const tc = await cases.create({ case_code: code, linked_req_ids: [code] });
      await runs.create({ plan_id: plan.id, case_id: tc.id, result: 'fail' });
    }
    const failed = await report();
    expect(failed).toMatchObject({
      totalRequirements: 3, linkedCount: 2, coveredCount: 0, failingCount: 2, uncoveredCount: 1,
      kpis: { linkedRate: 66.7, reqCoverageRate: 0 },
      rows: [{ coverageStatus: 'failed' }, { coverageStatus: 'failed' }, { coverageStatus: 'uncovered' }],
    });
    expect(failed.csv).toContain('失败,,未通过');
    expect(failed.csv).not.toContain('已通过');
    const third = await cases.create({ case_code: 'C', linked_req_ids: ['C'] });
    const untested = await report();
    expect(untested).toMatchObject({ linkedCount: 3, coveredCount: 0, kpis: { reqCoverageRate: 0 } });
    expect(untested.rows[2]).toMatchObject({ latestResult: 'untested', coverageStatus: 'untested' });
    expect(untested.csv).toContain('未测,,未测试');
    const run = await runs.create({ plan_id: plan.id, case_id: third.id, result: 'retest_needed' });
    const pending = await report();
    expect(pending.rows[2].coverageStatus).toBe('pending_retest');
    expect(pending.coveredCount).toBe(0);
    expect(pending.csv).toContain('待复测,,待复测');
    const issue = await model('rd_ipd_issues').create({ status: 'open' });
    await runs.update({ result: 'pass', linked_issue_id: issue.id }, { where: { id: run.id } });
    expect((await report()).rows[2].coverageStatus).toBe('failed');
    await model('rd_ipd_issues').update({ status: 'closed' }, { where: { id: issue.id } });
    expect(await report()).toMatchObject({ coveredCount: 1, kpis: { reqCoverageRate: 33.3 } });
    const later = await model('rd_test_plans').create({ project_id: 'P', plan_code: 'TP2' });
    await runs.create({ plan_id: later.id, case_id: third.id, result: 'blocked' });
    expect((await report()).rows[2]).toMatchObject({ latestResult: 'blocked', coverageStatus: 'failed' });
  });

  it('counts a failed run and its linked requirement once and resolves numeric project references', async () => {
    const db = createTestMgmtDb();
    db.seedRole('201', 'qa_lead');
    const actions = createTestMgmtActions(db);
    await db.getCollection('rd_projects').model.create({ id: 41, work_item_id: '8102', name: '验证样机' });
    await db.getCollection('rd_ipd_requirements').model.create({ req_code: 'REQ-QA93', project_id: '8102' });
    await db.getCollection('rd_ipd_requirements').model.create({ req_code: 'REQ-QA94', project_id: '41' });
    const cases = db.getCollection('rd_test_cases').model;
    const tc = await cases.create({ case_code: 'TC-A', linked_req_ids: ['REQ-QA93'] });
    await cases.create({ case_code: 'TC-B', linked_req_ids: ['REQ-QA93'] });
    const plan = await db.getCollection('rd_test_plans').model.create({ project_id: '8102', status: 'running' });
    await db.getCollection('rd_test_plan_runs').model.create({ plan_id: plan.id, case_id: tc.id, result: 'fail' });

    const res = await invokeAction(actions, 'testCoverageReport', db, { id: '201' }, { method: 'GET' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      kpis: { passedRuns: 0, totalRuns: 1, overallPassRate: 0, linkedRequirementsCount: 1, linkedRate: 50, reqCoverageRate: 0 },
      totalRequirements: 2, coveredCount: 0, failingCount: 1, uncoveredCount: 1,
      rows: [
        { projectId: '8102', projectName: '验证样机', linkedCasesCount: 2, latestResult: 'fail' },
        { projectId: '41', projectName: '验证样机', linkedCasesCount: 0 },
      ],
    });
  });

  it('creates a real rd_ipd_issues row from failing run, auto-marks retest_needed on issue close, feeds review testReadiness, and builds RTM + safe CSV', async () => {
    const db = createTestMgmtDb();
    db.seedRole('201', 'qa_lead');
    const qaLead = { id: '201', username: 'qa_201' };
    const actions = createTestMgmtActions(db);

    // Seed project + TR5 review gate node + 3 requirements (including formula-injection title!)
    await db.getCollection('rd_projects').model.create({
      work_item_id: 'NAT-2026-099',
      name: '防爆声学检测终端',
      line_name: '工业声学',
      source: 'native',
    });
    await db.getCollection('rd_workflow_nodes').model.create({
      project_work_item_id: 'NAT-2026-099',
      node_key: 'gate_tr5',
      code: 'TR5',
      name: 'TR5 样机验证评审',
      node_type: 'gate',
      stage_label: '验证',
      status: 'in_progress',
      owner_role: 'PMO',
    });
    await db.getCollection('rd_ipd_requirements').model.create({
      req_code: 'REQ-101',
      project_id: 'NAT-2026-099',
      title: '支持 48kHz 实时采集',
      priority: 'P0',
      status: '开发中',
    });
    await db.getCollection('rd_ipd_requirements').model.create({
      req_code: 'REQ-102',
      project_id: 'NAT-2026-099',
      title: '=SUM(A1:A10),"静电防护要求"',
      priority: 'P0',
      status: '开发中',
    });
    await db.getCollection('rd_ipd_requirements').model.create({
      req_code: 'REQ-103',
      project_id: 'NAT-2026-099',
      title: '低温 -20C 冷启动',
      priority: 'P1',
      status: '已规划',
    });

    // Create suite, 2 cases linked to REQ-101 & REQ-102 (REQ-103 left uncovered)
    const suiteRes = await invokeAction(actions, 'testSuiteCreate', db, qaLead, {
      body: { name: 'DVT 认证套件', standardTag: 'EMC' },
    });
    const suiteId = suiteRes.body.data.suite.id;

    const tc1 = await invokeAction(actions, 'testCaseCreate', db, qaLead, {
      body: { suiteId, title: '采集通道一致性', linkedReqIds: ['REQ-101'] },
    });
    const tc2 = await invokeAction(actions, 'testCaseCreate', db, qaLead, {
      body: { suiteId, title: '静电 8kV 接触放电', caseType: 'emc', priority: 'P0', linkedReqIds: ['REQ-102'] },
    });

    const planRes = await invokeAction(actions, 'testPlanCreate', db, qaLead, {
      body: {
        projectId: 'NAT-2026-099',
        stage: 'DVT',
        testType: 'emc',
        name: 'DVT EMC 专项验证',
        status: 'running',
        reviewGateKey: 'gate_tr5',
      },
    });
    const planId = planRes.body.data.plan.id;

    const addRes = await invokeAction(actions, 'testPlanAddCases', db, qaLead, {
      body: { planId, caseIds: [tc1.body.data.testCase.id, tc2.body.data.testCase.id] },
    });
    const [runPass, runFail] = addRes.body.data.addedRuns;

    await invokeAction(actions, 'testPlanRunRecord', db, qaLead, {
      body: { runId: runPass.id, result: 'pass' },
    });
    await invokeAction(actions, 'testPlanRunRecord', db, qaLead, {
      body: { runId: runFail.id, result: 'fail', actualNote: '静电 8kV 触发复位' },
    });

    // Closed Loop 1A: Create real rd_ipd_issues row from failing run
    const issueCreateRes = await invokeAction(actions, 'testPlanRunCreateIssue', db, qaLead, {
      body: {
        runId: runFail.id,
        severity: 'S1',
        description: '壳体接地阻抗偏高导致复位',
        assigneeRole: '硬件工程师',
      },
    });
    expect(issueCreateRes.status).toBe(201);
    const createdIssue = issueCreateRes.body.data.issue;
    expect(createdIssue.issueCode).toMatch(/^ISS-\d{4}-\d{3}$/);
    expect(issueCreateRes.body.data.run.linkedIssueId).toBe(createdIssue.id);
    expect(issueCreateRes.body.data.run.linkedIssueCode).toBe(createdIssue.issueCode);
    expect(issueCreateRes.body.data.summary.openDefectCount).toBe(1);

    // Duplicate issue creation on same run blocked with 409
    const dupIssueRes = await invokeAction(actions, 'testPlanRunCreateIssue', db, qaLead, {
      body: { runId: runFail.id, severity: 'S1' },
    });
    expect(dupIssueRes.status).toBe(409);
    expect(dupIssueRes.body.code).toBe('RUN_ALREADY_LINKED_ISSUE');

    // Verify real row exists in rd_ipd_issues
    const issueRow = await db.getCollection('rd_ipd_issues').model.findOne({
      where: { id: createdIssue.id },
    });
    expect(issueRow).not.toBeNull();
    expect(issueRow.project_id).toBe('NAT-2026-099');

    // Closed Loop 2: Review readiness reflects linked plan passRate=50 & openHighPriorityDefects=1
    const flowsBefore = await listIpdReviewFlows(db, { projectId: 'NAT-2026-099' });
    expect(flowsBefore.items).toHaveLength(1);
    expect(flowsBefore.items[0]!.testReadiness).toMatchObject({
      planCount: 1,
      passRate: 50,
      openHighPriorityDefects: 1,
    });
    expect(flowsBefore.items[0]!.testReadiness.plans[0]).toMatchObject({
      planCode: 'TP-0001',
      passRate: 50,
      openDefectCount: 1,
      openHighPriorityDefects: 1,
    });

    // Coverage & RTM report before issue close
    const covRes = await invokeAction(actions, 'testCoverageReport', db, qaLead, {
      method: 'GET',
      query: { projectId: 'NAT-2026-099', format: 'csv' },
    });
    expect(covRes.status).toBe(200);
    const cov = covRes.body.data;
    expect(cov.kpis).toEqual({
      activePlans: 1,
      passedRuns: 1,
      totalRuns: 2,
      overallPassRate: 50,
      linkedRequirementsCount: 2,
      linkedRate: 66.7,
      reqCoverageRate: 33.3,
      openTestDefects: 1,
    });
    expect(cov.coveredCount).toBe(1);
    expect(cov.failingCount).toBe(1);
    expect(cov.uncoveredCount).toBe(1);

    const byCode = new Map<string, any>(cov.rows.map((r: any) => [r.reqCode, r]));
    expect(byCode.get('REQ-101').coverageStatus).toBe('covered');
    expect(byCode.get('REQ-102').coverageStatus).toBe('failed');
    expect(byCode.get('REQ-102').projectName).toBe('防爆声学检测终端');
    expect(cov.csv).toContain('防爆声学检测终端');
    expect(byCode.get('REQ-102').linkedIssues).toHaveLength(1);
    expect(byCode.get('REQ-103').coverageStatus).toBe('uncovered');
    expect(byCode.get('REQ-103').latestResult).toBeNull();

    // CSV formula-injection neutralization check
    expect(cov.csv).toContain(`"'=SUM(A1:A10),""静电防护要求"""`);

    // Closed Loop 1B: Closing the linked issue automatically marks the failing run as `retest_needed`!
    const closedIssue = await transitionIpdIssue(
      db,
      createdIssue.id,
      {
        targetStatus: 'closed',
        rootCause: '增加 TVS 管并降低接地螺钉阻抗',
        lockVersion: createdIssue.lockVersion,
      },
      { userId: '201', name: 'qa_lead' },
    );
    expect(closedIssue.status).toBe('closed');

    const runsAfterClose = await invokeAction(actions, 'testPlanRunsList', db, qaLead, {
      method: 'GET',
      query: { planId: String(planId) },
    });
    const updatedRunFail = runsAfterClose.body.data.runs.find((r: any) => r.id === runFail.id);
    const untouchedRunPass = runsAfterClose.body.data.runs.find((r: any) => r.id === runPass.id);
    expect(updatedRunFail.result).toBe('retest_needed');
    expect(untouchedRunPass.result).toBe('pass');
    expect(runsAfterClose.body.data.summary.retestCount).toBe(1);
    expect(runsAfterClose.body.data.summary.openDefectCount).toBe(0);

    // Review readiness openHighPriorityDefects drops to 0 after issue close
    const flowsAfter = await listIpdReviewFlows(db, { projectId: 'NAT-2026-099' });
    expect(flowsAfter.items[0]!.testReadiness.openHighPriorityDefects).toBe(0);

    // Also verify updateIpdIssue closing a linked issue on a `blocked` run transitions it to `retest_needed`
    await invokeAction(actions, 'testPlanRunRecord', db, qaLead, {
      body: { runId: runFail.id, result: 'blocked' },
    });
    const reopened = await updateIpdIssue(
      db,
      createdIssue.id,
      { status: 'open', lockVersion: closedIssue.lockVersion },
      { userId: '201', name: 'qa_lead' },
    );
    await updateIpdIssue(
      db,
      createdIssue.id,
      { status: 'closed', rootCause: '二次复核闭环', lockVersion: reopened.lockVersion },
      { userId: '201', name: 'qa_lead' },
    );
    const runsAfterSecondClose = await invokeAction(actions, 'testPlanRunsList', db, qaLead, {
      method: 'GET',
      query: { planId: String(planId) },
    });
    expect(
      runsAfterSecondClose.body.data.runs.find((r: any) => r.id === runFail.id).result,
    ).toBe('retest_needed');
  });

  it('links a plan only to an active review gate of its own project and rejects everything else with 400', async () => {
    const db = createTestMgmtDb();
    db.seedRole('211', 'qa_lead');
    const user = { id: '211', username: 'qa_211' };
    const actions = createTestMgmtActions(db);
    const nodes = db.getCollection('rd_workflow_nodes').model;
    const node = (project: string, key: string, code: string, name: string, extra = {}) =>
      nodes.create({ project_work_item_id: project, node_key: key, code, name, node_type: 'gate', stage_label: '验证', ...extra });
    await node('PRJ-A', 'gate_tr4a', 'TR4A', 'TR4A 准出评审');
    await node('PRJ-A', 'task_dvt', 'DVT', 'DVT 测试任务', { node_type: 'task' });
    await node('PRJ-A', 'gate_cut', 'TR9', '已裁剪评审', { is_tailored_out: true });
    await node('PRJ-A', 'gate_old', 'TR8', '已归档评审', { archived: true });
    await node('PRJ-A', 'gate_dup1', 'TRX', '重复评审一');
    await node('PRJ-A', 'gate_dup2', 'TRX', '重复评审二');
    await node('PRJ-B', 'gate_tr6', 'TR6', 'TR6 量产评审');

    const plansTable = db.getCollection('rd_test_plans').model;
    const legacy = await plansTable.create({
      plan_code: 'TP-0900', name: '历史计划', project_id: 'PRJ-A', stage: 'DVT', test_type: 'functional',
      status: 'running', review_gate_key: 'TR4A / DVT 准出评审', lock_version: 1,
    });
    const update = (body: Record<string, any>) =>
      invokeAction(actions, 'testPlanUpdate', db, user, { body: { id: legacy.id, ...body } });

    // A legacy free-text value stays readable but is not reported as linked.
    const listed = await invokeAction(actions, 'testPlansList', db, user, { method: 'GET' });
    expect(listed.body.data.items[0]).toMatchObject({
      reviewGateKey: 'TR4A / DVT 准出评审', reviewBound: false, reviewNodeName: null,
    });

    for (const key of ['TR4A / DVT 准出评审', 'DVT_EXIT', 'gate_tr6', 'PRJ-B:gate_tr6', 'task_dvt', 'gate_cut', 'gate_old']) {
      const res = await update({ reviewGateKey: key });
      expect(res.status, key).toBe(400);
      expect(res.body.code, key).toBe('REVIEW_GATE_NOT_MATCHED');
      expect(res.body.message, key).toContain(`「${key}」未匹配到本项目的有效评审节点`);
    }
    expect((await update({ reviewGateKey: 'TRX' })).body.code).toBe('REVIEW_GATE_AMBIGUOUS');
    expect(await plansTable.findOne({ where: { id: legacy.id } })).toMatchObject({
      review_gate_key: 'TR4A / DVT 准出评审', lock_version: 1,
    });

    // Unrelated edits still work on legacy rows.
    const renamed = await update({ name: '历史计划改名' });
    expect(renamed.status).toBe(200);
    expect(renamed.body.data.plan.reviewBound).toBe(false);

    // A match is stored by node key, whichever accepted identity was submitted.
    for (const key of ['gate_tr4a', 'tr4a', 'PRJ-A:gate_tr4a']) {
      const res = await update({ reviewGateKey: key });
      expect(res.status, key).toBe(200);
      expect(res.body.data.plan, key).toMatchObject({
        reviewGateKey: 'gate_tr4a', reviewBound: true, reviewNodeName: 'TR4A 准出评审',
      });
    }
    const runs = await invokeAction(actions, 'testPlanRunsList', db, user, { method: 'GET', query: { planId: String(legacy.id) } });
    expect(runs.body.data.plan.reviewBound).toBe(true);
    const flows = await listIpdReviewFlows(db, { projectId: 'PRJ-A' });
    expect(flows.items.find((flow) => flow.nodeKey === 'gate_tr4a')!.testReadiness.planCount).toBe(1);

    // Moving the plan cannot carry over a gate of the previous project. Clearing it can.
    expect((await update({ projectId: 'PRJ-B' })).status).toBe(400);
    const moved = await update({ projectId: 'PRJ-B', reviewGateKey: null });
    expect(moved.status).toBe(200);
    expect(moved.body.data.plan).toMatchObject({ reviewGateKey: null, reviewBound: false });

    // Creation follows the same rule and leaves no row behind on failure.
    const create = (body: Record<string, any>) =>
      invokeAction(actions, 'testPlanCreate', db, user, { body: { name: '新计划', ...body } });
    expect((await create({ projectId: 'PRJ-A', reviewGateKey: 'gate_tr6' })).status).toBe(400);
    const orphan = await create({ reviewGateKey: 'gate_tr4a' });
    expect(orphan.status).toBe(400);
    expect(orphan.body.code).toBe('REVIEW_GATE_PROJECT_REQUIRED');
    expect(db.tables.get('rd_test_plans')).toHaveLength(1);
    const created = await create({ projectId: 'PRJ-A', reviewGateKey: 'TR4A' });
    expect(created.status).toBe(201);
    expect(created.body.data.plan).toMatchObject({ reviewGateKey: 'gate_tr4a', reviewBound: true });

    // A failed node lookup must surface as an error, never as a successful link.
    nodes.findAll = async () => { throw new Error('db down'); };
    expect((await update({ reviewGateKey: 'gate_tr6' })).status).toBe(500);
  });

  it('escapes all spreadsheet formula-injection prefixes in CSV export helper', () => {
    for (const prefix of ["'", '=', '+', '-', '@', '\t', '\r']) {
      const cell = escapeTestCsvCell(`${prefix}PAYLOAD`);
      const unquoted = cell.startsWith('"') && cell.endsWith('"') ? cell.slice(1, -1) : cell;
      expect(unquoted.startsWith(`'${prefix}`), `prefix ${JSON.stringify(prefix)}`).toBe(true);
    }
    expect(escapeTestCsvCell('正常文本')).toBe('正常文本');
    expect(escapeTestCsvCell('含,逗号"引号')).toBe('"含,逗号""引号"');
    const csv = buildTestCoverageCsv([
      {
        reqId: 1,
        reqCode: 'REQ-01',
        reqTitle: '+SUM(A1:A2)',
        projectId: 'P1',
        projectName: null,
        priority: 'P0',
        reqStatus: '开发中',
        linkedCasesCount: 1,
        linkedCaseCodes: ['TC-0001'],
        latestResult: 'pass',
        linkedIssues: [],
        coverageStatus: 'covered',
      },
    ]);
    expect(csv.split('\r\n')[1]).toContain("'+SUM(A1:A2)");
  });
});

describe('Security: DB-Verified RBAC, Forged Header Rejection, Zero-PII & Cache Invalidation', () => {
  it('enforces 401 for anonymous/guest, 403 for rd_viewer/mcp_readonly & forged X-Role on all 13 write actions, and 400 on PII', async () => {
    const db = createTestMgmtDb();
    db.seedRole('301', 'rd_viewer');
    db.seedRole('302', 'mcp_readonly');
    db.seedRole('303', 'rd_engineer');

    const viewer = { id: '301', username: 'viewer_301', roles: ['admin'] }; // tampered session roles!
    const mcpRo = { id: '302', username: 'mcp_302' };
    const engineer = { id: '303', username: 'eng_303' };
    const actions = createTestMgmtActions(db);

    // 1. Anonymous & guest rejected with 401 on reads and writes
    for (const name of TEST_MGMT_ACTION_NAMES) {
      const anonRes = await invokeAction(actions, name, db, null);
      expect(anonRes.status, `anon ${name}`).toBe(401);
      const guestRes = await invokeAction(actions, name, db, {
        id: 'guest',
        username: 'guest',
        isGuest: true,
      });
      expect(guestRes.status, `guest ${name}`).toBe(401);
    }

    // 2. rd_viewer & mcp_readonly can read (200), but get 403 on ALL 13 writes even with forged X-Role: admin!
    const viewerRead = await invokeAction(actions, 'testSuitesList', db, viewer, { method: 'GET' });
    expect(viewerRead.status).toBe(200);
    const mcpRead = await invokeAction(actions, 'testPlansList', db, mcpRo, { method: 'GET' });
    expect(mcpRead.status).toBe(200);

    for (const writeName of TEST_MGMT_WRITE_ACTION_NAMES) {
      const resViewer = await invokeAction(actions, writeName, db, viewer, {
        body: { name: '非法写入' },
        headers: { 'x-role': 'admin' },
      });
      expect(resViewer.status, `viewer ${writeName}`).toBe(403);
      expect(resViewer.body.code).toBe('FORBIDDEN_WRITE_ROLE');

      const resMcp = await invokeAction(actions, writeName, db, mcpRo, {
        body: { name: '只读MCP非法写入' },
        headers: { 'x-role': 'rd_engineer' },
      });
      expect(resMcp.status, `mcp_readonly ${writeName}`).toBe(403);
    }

    // 3. Zero-PII guard blocks phone/email/forbidden keys on writes (400 PII_REJECTED)
    const syntheticPhone = ['138', '0013', '8000'].join('');
    const syntheticEmail = ['tester', '@', 'example.org'].join('');
    const piiSuite = await invokeAction(actions, 'testSuiteCreate', db, engineer, {
      body: { name: `联系 ${syntheticPhone}` },
    });
    expect(piiSuite.status).toBe(400);
    expect(piiSuite.body.code).toBe('PII_REJECTED');

    const piiCase = await invokeAction(actions, 'testCaseCreate', db, engineer, {
      body: { title: `联系 ${syntheticEmail}` },
    });
    expect(piiCase.status).toBe(400);
    expect(piiCase.body.code).toBe('PII_REJECTED');

    // 4. RdReadCache caches testPlansList and invalidates on testPlanCreate
    const cache = new RdReadCache();
    let listExecutions = 0;
    const wrappedList = cache.wrap(
      'testPlansList',
      async (ctx, next) => {
        listExecutions += 1;
        await actions.testPlansList(ctx, next);
      },
      db,
    );
    const wrappedCreate = cache.wrap('testPlanCreate', actions.testPlanCreate, db);

    const ctxR1 = makeCtx(db, engineer, { method: 'GET' });
    await wrappedList(ctxR1, async () => {});
    const ctxR2 = makeCtx(db, engineer, { method: 'GET' });
    await wrappedList(ctxR2, async () => {});
    expect(listExecutions).toBe(1);

    const ctxW = makeCtx(db, engineer, { body: { name: '缓存失效验证计划' } });
    await wrappedCreate(ctxW, async () => {});
    expect(ctxW.status).toBe(201);

    const ctxR3 = makeCtx(db, engineer, { method: 'GET' });
    await wrappedList(ctxR3, async () => {});
    expect(listExecutions).toBe(2);
    expect(ctxR3.body.data.total).toBe(1);
  });
});

describe('Regression plans, library operations and spreadsheet download', () => {
  function setup() {
    const db = createTestMgmtDb();
    db.seedRole('71', 'rd_engineer');
    const actions = createTestMgmtActions(db);
    const model = (table: string) => db.getCollection(table).model;
    const post = (name: string, body: Record<string, unknown>) =>
      invokeAction(actions, name, db, { id: '71' }, { body });
    const get = (name: string, query: Record<string, unknown> = {}) =>
      invokeAction(actions, name, db, { id: '71' }, { method: 'GET', query });
    return { db, model, post, get };
  }

  it('binds a directory account, validates editable text and restores the pre-archive status', async () => {
    const { model, post, get } = setup();
    expect(defaults().test_type).toContainEqual(expect.objectContaining({
      option_code: 'firmware_regression', label: '固件回归',
    }));
    await model('users').create({ id: 72, nickname: '示例乙' });
    const owner = { ownerUserId: '72', ownerName: '示例乙' };
    const created = await post('testPlanCreate', { name: '验证计划', testType: 'firmware_regression', ...owner });
    expect(created.status).toBe(201);
    expect(created.body.data.plan).toMatchObject({ ...owner, currentRound: 1, status: 'draft' });
    const planId = created.body.data.plan.id;
    const update = (patch: Record<string, unknown>) => post('testPlanUpdate', { planId, ...patch });
    expect((await update({ ownerUserId: '72', ownerName: '示例甲' })).status).toBe(400);
    const address = ['sample', 'example.invalid'].join('@');
    expect((await update({ ...owner, fwVersion: address })).body.code).toBe('PII_REJECTED');
    expect((await update({ ownerName: address })).body.code).toBe('PII_REJECTED');
    expect((await update({ plannedStart: '2026-03-02', plannedEnd: '2026-03-01' })).status).toBe(400);
    const patch = { status: 'cancelled', plannedStart: '2026-04-01', plannedEnd: '2026-05-01',
      hwVersion: 'H1', fwVersion: 'F1', swVersion: 'S1', ...owner };
    expect((await update(patch)).body.data.plan).toMatchObject(patch);
    expect((await post('testPlanArchive', { planId, lockVersion: 1 })).status).toBe(409);
    expect((await post('testPlanArchive', { planId })).body.data.plan).toMatchObject({
      status: 'archived', archivedPrevStatus: 'cancelled', archivedAt: expect.any(String),
    });
    expect((await get('testPlansList')).body.data.total).toBe(0);
    expect((await get('testPlansList', { includeArchived: 'true' })).body.data.total).toBe(1);
    expect((await post('testPlanRoundCreate', { planId })).status).toBe(409);
    expect((await post('testPlanArchive', { planId, restore: true })).body.data.plan).toMatchObject({
      ...patch, archivedAt: null, archivedPrevStatus: null,
    });
    expect((await update({ ownerUserId: null })).body.data.plan).toMatchObject({ ownerName: null, ownerUserId: null });
  });

  it('isolates versions, results, attachments, summary and diff per round with idempotent bulk add', async () => {
    const { post, get } = setup();
    const planId = (await post('testPlanCreate', { name: '回归计划', fwVersion: 'F0' })).body.data.plan.id;
    const caseIds: number[] = [];
    for (const title of ['样机甲', '样机乙', '样机丙', '样机丁']) {
      const res = await post('testCaseCreate', { title, caseType: 'firmware_regression' });
      expect(res.status).toBe(201);
      caseIds.push(res.body.data.testCase.id);
    }
    expect((await post('testPlanUpdate', { planId, fwVersion: 'F1', status: 'running' })).status).toBe(200);
    const first = await post('testPlanAddCases', { planId, caseIds: caseIds.slice(0, 3) });
    expect(first.body.data).toMatchObject({ addedCount: 3, roundNo: 1 });
    for (const [index, result] of ['fail', 'pass', 'blocked'].entries()) {
      const runId = first.body.data.addedRuns[index].id;
      expect((await post('testPlanRunRecord', { runId, result, actualNote: '首轮' })).status).toBe(200);
    }
    const versions = { hwVersion: 'H2', fwVersion: 'F2', swVersion: 'S2' };
    const input = { planId, scope: 'failed_blocked', changeNote: '修订', ...versions };
    expect((await post('testPlanRoundCreate', { ...input, expectedLockVersion: 1 })).status).toBe(409);
    const second = await post('testPlanRoundCreate', { ...input, expectedLockVersion: 2 });
    expect(second.status).toBe(201);
    expect(second.body.data).toMatchObject({ currentRound: 2, copiedCount: 2, round: versions });
    const current = (await get('testPlanRunsList', { planId })).body.data;
    expect(current).toMatchObject({ roundNo: 2, total: 2, plan: versions, summary: { untestedCount: 2 } });
    expect(current.items.map((r: any) => r.caseId)).toEqual([caseIds[0], caseIds[2]]);
    expect(current.items[0]).toMatchObject({ actualNote: '', stepResultsJson: [], evidenceAttachmentIds: [], linkedIssueId: null });
    await post('testPlanRunRecord', { runId: current.items[0].id, result: 'pass' });
    expect((await post('testPlanAddCases', { planId, roundNo: 2, caseIds: [...caseIds, caseIds[0]] })).body.data)
      .toMatchObject({ addedCount: 2, skippedCount: 2, summary: { totalCases: 4, passCount: 1 } });
    expect((await post('testPlanAddCases', { planId, roundNo: 3, caseIds })).status).toBe(400);
    expect((await get('testPlanRunsList', { planId, roundNo: '1' })).body.data)
      .toMatchObject({ total: 3, plan: { fwVersion: 'F1' }, summary: { failCount: 1, passCount: 1 } });
    expect((await get('testPlanRoundsList', { planId })).body.data.items).toMatchObject([
      { roundNo: 1, fwVersion: 'F1', summary: { totalCases: 3, blockedCount: 1 }, diff: [] },
      { roundNo: 2, ...versions, summary: { totalCases: 4 }, diff: expect.arrayContaining([
        expect.objectContaining({ caseId: caseIds[0], from: 'fail', to: 'pass' }),
      ]) },
    ]);
    expect((await post('testPlanRoundCreate', { planId, scope: 'all' })).body.data)
      .toMatchObject({ currentRound: 3, copiedCount: 4, round: versions });
    expect((await get('testPlansList')).body.data.items[0]).toMatchObject({ totalCases: 4, untestedCount: 4 });
    expect((await get('testCoverageReport')).body.data.kpis.totalRuns).toBe(4);
  });

  it('limits round and case access by membership, respecting bound IDs over namesakes', async () => {
    const { db, model } = setup();
    for (const key of ['A', 'B']) {
      await model('rd_projects').create({ work_item_id: key });
      const plan = await model('rd_test_plans').create({ project_id: key, plan_code: key,
        owner_user_id: key === 'A' ? '71' : '72', owner_name: '示例乙', current_round: 1, lock_version: 1 });
      await model('rd_test_plan_rounds').create({ plan_id: plan.id, round_no: 1 });
      await model('rd_test_cases').create({ case_code: key, project_id: key });
    }
    const view = forProjectViewer(db, { userId: '71', displayName: '示例乙', roles: ['rd_member'] });
    const rounds = await view.getCollection('rd_test_plan_rounds')!.model.findAll({ attributes: ['id'] });
    expect(rounds).toHaveLength(1);
    const foreign = db.tables.get('rd_test_plans')[1].id;
    const actions = createTestMgmtActions(view);
    const invoke = (action: string, body: Record<string, unknown>) =>
      invokeAction(actions, action, view, { id: '71' }, { body });
    for (const action of ['testPlanRoundsList', 'testPlanRoundCreate', 'testPlanArchive']) {
      expect((await invoke(action, { planId: foreign })).status).toBe(403);
    }
    const caseIds = db.tables.get('rd_test_cases').map((c: any) => c.id);
    for (const action of ['testCasesBatchDelete', 'testCasesExport']) {
      expect((await invoke(action, { caseIds })).status).toBe(404);
    }
    expect(db.tables.get('rd_test_cases').some((c: any) => c.deleted_at)).toBe(false);
    expect((await invoke('testPlanCreate', { name: '同事务首轮', projectId: 'A' })).status).toBe(201);
    expect(db.tables.get('rd_test_plan_rounds')).toHaveLength(3);
  });

  it('moves atomically, exports descendants or selection as text, and excludes soft-deleted cases everywhere', async () => {
    const { model, post, get, db } = setup();
    const parent = await model('rd_test_suites').create({ suite_code: 'A', name: '+父目录' });
    const child = await model('rd_test_suites').create({ suite_code: 'B', name: '-子目录', parent_id: parent.id });
    const cases = model('rd_test_cases');
    const first = await cases.create({
      case_code: '@公式', title: '=1+1', suite_id: child.id, preconditions: ' +前置',
      owner_role: '-责任', steps_json: [{ step: '<启动>', expected: 'A&B' }], linked_req_ids: ['@需求'], lock_version: 1,
    });
    const other = await cases.create({ case_code: 'OTHER', title: '另一条', lock_version: 1 });
    const caseIds = [other.id, other.id];
    const move = (targetSuiteId: number | null) => post('testCasesBatchMove', { caseIds, targetSuiteId });
    expect((await move(999)).status).toBe(404);
    expect((await move(parent.id)).body.data.movedCount).toBe(1);
    expect((await cases.findOne({ where: { id: other.id } })).suite_id).toBe(parent.id);
    const sheet = async (body: Record<string, unknown>) => {
      const ctx = await post('testCasesExport', body);
      expect(ctx.status).toBe(200);
      expect(ctx.set).toHaveBeenCalledWith('Content-Disposition', expect.stringContaining('.xlsx'));
      expect(ctx.set).toHaveBeenCalledWith('Cache-Control', 'private, no-store');
      const zip = await JSZip.loadAsync(ctx.body);
      expect(zip.file('xl/workbook.xml')).toBeTruthy();
      return zip.file('xl/worksheets/sheet1.xml')!.async('string');
    };
    const xml = await sheet({ suiteId: parent.id });
    expect(xml).toContain('OTHER');
    for (const text of ['@公式', '-子目录', '=1+1', ' +前置', '@需求', '-责任']) {
      expect(xml).toContain(">'" + text + '</t>');
    }
    expect(xml).toContain('&lt;启动&gt;');
    expect(xml).toContain('A&amp;B');
    expect(xml).not.toContain('<f>');
    expect(await sheet({ caseIds: [first.id] })).not.toContain('OTHER');
    expect((await post('testCasesExport', {})).status).toBe(400);
    expect((await post('testCasesExport', { caseIds, suiteId: parent.id })).status).toBe(400);
    expect((await move(null)).body.data.movedCount).toBe(1);
    expect(await sheet({ suiteId: parent.id })).not.toContain('OTHER');
    const planId = (await post('testPlanCreate', { name: '删除测试' })).body.data.plan.id;
    const attach = { planId, caseIds: [first.id] };
    const runId = (await post('testPlanAddCases', attach)).body.data.addedRuns[0].id;
    const destroy = vi.spyOn(cases, 'destroy');
    const deleted = await post('testCasesBatchDelete', { caseIds: [first.id, first.id] });
    expect(deleted.body.data.deletedCount).toBe(1);
    expect(destroy).not.toHaveBeenCalled();
    expect(await cases.findOne({ where: { id: first.id } })).toMatchObject({
      deleted_by_user_id: '71', deleted_at: expect.any(Date), lock_version: 2,
    });
    expect(db.tables.get('rd_workbox_audit_logs').at(-1)).toMatchObject({ action: 'testCasesBatchDelete' });
    expect((await get('testSuitesList')).body.data.tree[0].totalCaseCount).toBe(0);
    expect((await get('testCasesList')).body.data.total).toBe(1);
    expect((await get('testCaseHistory', { caseId: first.id })).status).toBe(404);
    expect((await get('testPlanRunsList', { planId })).body.data.total).toBe(0);
    expect((await get('testPlanRoundsList', { planId })).body.data.items[0].summary.totalCases).toBe(0);
    expect((await get('testPlansList')).body.data.items[0].totalCases).toBe(0);
    expect((await get('testCoverageReport')).body.data.kpis.totalRuns).toBe(0);
    expect((await post('testPlanRunRecord', { runId, result: 'pass' })).status).toBe(404);
    expect((await post('testPlanAddCases', attach)).status).toBe(404);
    expect((await post('testCasesExport', { caseIds: [first.id] })).status).toBe(404);
    expect(await sheet({ suiteId: parent.id })).not.toContain('@公式');
  });
});
