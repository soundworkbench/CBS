import { PGlite } from '@electric-sql/pglite';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/server', () => {
  class MockPlugin {
    app: any;
    db: any;
    options: any;
    constructor(app: any, options?: any) {
      this.app = app;
      this.db = app.db;
      this.options = options ?? {};
    }
  }
  return { Plugin: MockPlugin };
});

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

import { COLLAB_SCAN_ALLOWED_ROLES, createCollabOpsActions } from '../src/server/collab-ops';
import {
  RD_WORKBENCH_COLLECTIONS,
  RESTRICTED_REST_COLLECTION_NAMES,
} from '../src/server/collections';
import {
  buildEcrEscalationMetadata,
  ensureIpdOpsWave2aSchema,
  IPD_OPS_WAVE2A_DDL_STATEMENTS,
  normalizeToSixChineseStage,
  syncMeegleWorkItemsToDb,
} from '../src/server/ipd-ops';
import PluginRdWorkbenchServer from '../src/server/plugin';

function createWave2aMockDb() {
  const tables = new Map<string, Array<Record<string, any>>>();
  const nextIds = new Map<string, number>();
  const collections = new Map<string, any>();

  const rowsOf = (name: string): Array<Record<string, any>> => {
    let arr = tables.get(name);
    if (!arr) {
      arr = [];
      tables.set(name, arr);
    }
    return arr;
  };

  const matchesWhere = (row: Record<string, any>, where?: Record<string, any>): boolean => {
    if (!where) return true;
    for (const [k, v] of Object.entries(where)) {
      if (Array.isArray(v)) {
        if (!v.includes(row[k])) return false;
      } else if (row[k] !== v) {
        return false;
      }
    }
    return true;
  };

  const makeModel = (name: string) => ({
    async findAll(opts: any = {}) {
      const list = rowsOf(name).filter((r) => matchesWhere(r, opts.where));
      return list.map((r) => ({ ...r, toJSON: () => ({ ...r }) }));
    },
    async findOne(opts: any = {}) {
      const found = rowsOf(name).find((r) => matchesWhere(r, opts.where));
      return found ? { ...found, toJSON: () => ({ ...found }) } : null;
    },
    async create(values: Record<string, any>) {
      const id = values.id ?? (nextIds.get(name) ?? 0) + 1;
      nextIds.set(name, Math.max(nextIds.get(name) ?? 0, Number(id)));
      const now = new Date().toISOString();
      const row = {
        ...values,
        id,
        createdAt: values.createdAt ?? values.created_at ?? now,
        updatedAt: values.updatedAt ?? values.updated_at ?? now,
      };
      rowsOf(name).push(row);
      return { ...row, toJSON: () => ({ ...row }) };
    },
    async bulkCreate(items: Array<Record<string, any>>) {
      const out = [];
      for (const item of items) out.push(await this.create(item));
      return out;
    },
    async update(values: Record<string, any>, opts: any = {}) {
      let count = 0;
      const now = new Date().toISOString();
      for (const row of rowsOf(name)) {
        if (matchesWhere(row, opts.where)) {
          Object.assign(row, values, { updatedAt: now });
          count += 1;
        }
      }
      return [count];
    },
    async destroy(opts: any = {}) {
      const arr = rowsOf(name);
      let count = 0;
      for (let i = arr.length - 1; i >= 0; i--) {
        if (matchesWhere(arr[i]!, opts.where)) {
          arr.splice(i, 1);
          count += 1;
        }
      }
      return count;
    },
  });

  const registerCol = (def: any) => {
    const col = {
      name: def.name,
      def: { ...def, fields: [...(def.fields ?? [])] },
      model: makeModel(def.name),
      hasField: (fName: string) => col.def.fields.some((f: any) => f.name === fName),
      setField: (fName: string, fDef: any) => {
        if (!col.def.fields.some((f: any) => f.name === fName)) {
          col.def.fields.push({ ...fDef, name: fName });
        }
      },
    };
    collections.set(def.name, col);
    return col;
  };

  // Register NocoBase rolesUsers table for DB-backed RBAC verification
  registerCol({ name: 'rolesUsers', fields: [] });

  return {
    _tables: tables,
    _rows: rowsOf,
    _collections: collections,
    collection: registerCol,
    getCollection(name: string) {
      return collections.get(name) ?? null;
    },
    sequelize: {
      getDialect: () => 'sqlite',
      async transaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
        return fn({ tx: true });
      },
    },
  };
}

function createWave2aMockApp(db: ReturnType<typeof createWave2aMockDb>) {
  const resources = new Map<string, Record<string, any>>();
  const aclRules: Array<{ resource: string; actions: string[]; condition: string }> = [];

  return {
    db,
    log: { info: () => {}, warn: () => {}, error: () => {} },
    resourcer: {
      define(def: { name: string; actions: Record<string, any> }) {
        resources.set(def.name, def.actions);
      },
    },
    resourceManager: {
      registerActionHandlers: () => {},
    },
    acl: {
      allow(resource: string, actions: string[], condition: string) {
        aclRules.push({ resource, actions: [...actions], condition });
      },
    },
    _resources: resources,
    _aclRules: aclRules,
    async invokeAction(
      actionName: string,
      opts: {
        method?: string;
        user?: Record<string, any>;
        currentRole?: string;
        headers?: Record<string, string>;
        query?: Record<string, string>;
        body?: Record<string, any>;
      } = {},
    ) {
      const handler = resources.get('rdWorkbench')?.[actionName];
      if (!handler) throw new Error(`Action not registered: ${actionName}`);
      const ctx: any = {
        db,
        headers: opts.headers ?? {},
        request: {
          method: opts.method ?? 'GET',
          headers: opts.headers ?? {},
          query: opts.query ?? {},
          body: opts.body ?? {},
        },
        action: {
          params: {
            ...(opts.query ?? {}),
            values: opts.body ?? {},
          },
        },
        state: {
          ...(opts.user ? { currentUser: opts.user } : {}),
          ...(opts.currentRole ? { currentRole: opts.currentRole } : {}),
        },
        status: 200,
        body: undefined,
      };
      await handler(ctx, async () => {});
      return { status: ctx.status, body: ctx.body?.data ?? ctx.body, raw: ctx.body };
    },
  };
}

describe('Wave 2A IPD-8 Server: PGlite Schema Bootstrap Idempotency', () => {
  it('idempotently creates rd_ipd_requirements & rd_ipd_risks and adds nullable columns on legacy PG tables without data loss', async () => {
    const pg = new PGlite();
    try {
      // Simulate pre-Wave2A live PG16 tables without additive columns
      await pg.exec(`
        CREATE TABLE "rd_ipd_tasks" (
          "id" BIGSERIAL PRIMARY KEY,
          "task_code" VARCHAR(64) NOT NULL UNIQUE,
          "parent_task_id" INTEGER,
          "project_id" VARCHAR(128) NOT NULL,
          "phase" VARCHAR(64) NOT NULL DEFAULT '开发',
          "title" VARCHAR(255) NOT NULL,
          "task_type" VARCHAR(32) NOT NULL DEFAULT 'dev',
          "priority" VARCHAR(16) NOT NULL DEFAULT 'P1',
          "status" VARCHAR(32) NOT NULL DEFAULT 'todo',
          "owner_role" VARCHAR(64) NOT NULL DEFAULT '研发工程师',
          "assignee_name" VARCHAR(64) NOT NULL DEFAULT '',
          "planned_start" VARCHAR(32),
          "planned_end" VARCHAR(32),
          "actual_end" VARCHAR(32),
          "lock_version" INTEGER NOT NULL DEFAULT 1
        );
        INSERT INTO "rd_ipd_tasks" ("task_code", "project_id", "title") VALUES ('TSK-LEGACY-001', 'PRJ-1', '历史任务');

        CREATE TABLE "rd_ipd_issues" (
          "id" BIGSERIAL PRIMARY KEY,
          "issue_code" VARCHAR(64) NOT NULL UNIQUE,
          "source_type" VARCHAR(32) NOT NULL DEFAULT 'hardware_dvt',
          "severity" VARCHAR(16) NOT NULL DEFAULT 'S1',
          "project_id" VARCHAR(128) NOT NULL,
          "product_code" VARCHAR(64) NOT NULL DEFAULT '',
          "title" VARCHAR(255) NOT NULL,
          "repro_steps" TEXT NOT NULL DEFAULT '',
          "root_cause" TEXT NOT NULL DEFAULT '',
          "status" VARCHAR(32) NOT NULL DEFAULT 'open',
          "owner_name" VARCHAR(64) NOT NULL DEFAULT '',
          "linked_ecr_no" VARCHAR(64),
          "lock_version" INTEGER NOT NULL DEFAULT 1
        );
        INSERT INTO "rd_ipd_issues" ("issue_code", "source_type", "project_id", "title") VALUES ('ISS-LEGACY-001', 'risk', 'PRJ-1', '历史风险条目');

        CREATE TABLE "rd_ipd_timesheets" (
          "id" BIGSERIAL PRIMARY KEY,
          "entry_date" VARCHAR(32) NOT NULL,
          "project_id" VARCHAR(128) NOT NULL,
          "project_name" VARCHAR(128) NOT NULL,
          "department" VARCHAR(64) NOT NULL,
          "work_type" VARCHAR(32) NOT NULL DEFAULT 'design',
          "category" VARCHAR(32) NOT NULL DEFAULT 'normal',
          "hours" DOUBLE PRECISION NOT NULL,
          "onsite_type" VARCHAR(32) NOT NULL DEFAULT 'none',
          "transit_hours" DOUBLE PRECISION NOT NULL DEFAULT 0,
          "onsite_allowance_eligible" BOOLEAN NOT NULL DEFAULT FALSE,
          "total_hours" DOUBLE PRECISION NOT NULL,
          "summary" TEXT NOT NULL DEFAULT '',
          "submitted_by_user_id" VARCHAR(64) NOT NULL,
          "lock_version" INTEGER NOT NULL DEFAULT 1
        );
      `);

      const pgDbAdapter = {
        sequelize: {
          getDialect: () => 'postgres',
          async query(sql: string) {
            const res = await pg.query(sql);
            return [res.rows];
          },
        },
      } as any;

      const run1 = await ensureIpdOpsWave2aSchema(pgDbAdapter);
      const run2 = await ensureIpdOpsWave2aSchema(pgDbAdapter);
      expect(run1.executed).toBe(IPD_OPS_WAVE2A_DDL_STATEMENTS.length);
      expect(run2.executed).toBe(IPD_OPS_WAVE2A_DDL_STATEMENTS.length);

      // Verify both new tables exist
      const tablesRes = await pg.query<{ tablename: string }>(
        `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename IN ('rd_ipd_requirements', 'rd_ipd_risks') ORDER BY tablename`,
      );
      expect(tablesRes.rows.map((r) => r.tablename)).toEqual([
        'rd_ipd_requirements',
        'rd_ipd_risks',
      ]);

      // Verify all additive columns exist on tasks, issues, timesheets
      const colsRes = await pg.query<{ table_name: string; column_name: string }>(
        `SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name IN ('rd_ipd_tasks', 'rd_ipd_issues', 'rd_ipd_timesheets')`,
      );
      const byTable = new Map<string, Set<string>>();
      for (const row of colsRes.rows) {
        if (!byTable.has(row.table_name)) byTable.set(row.table_name, new Set());
        byTable.get(row.table_name)!.add(row.column_name);
      }

      for (const col of [
        'estimated_hours',
        'logged_hours',
        'assignee_user_id',
        'requirement_id',
        'source_system',
        'external_work_item_id',
        'external_parent_work_item_id',
        'external_item_type',
        'synced_at',
      ]) {
        expect(byTable.get('rd_ipd_tasks')?.has(col), `rd_ipd_tasks.${col}`).toBe(true);
      }
      for (const col of ['source_system', 'external_work_item_id', 'external_item_type', 'synced_at']) {
        expect(byTable.get('rd_ipd_issues')?.has(col), `rd_ipd_issues.${col}`).toBe(true);
      }
      for (const col of ['task_id', 'task_code']) {
        expect(byTable.get('rd_ipd_timesheets')?.has(col), `rd_ipd_timesheets.${col}`).toBe(true);
      }

      // Legacy rows preserved with default source_system = 'native'
      const legacyTask = await pg.query<{ task_code: string; source_system: string }>(
        `SELECT task_code, source_system FROM "rd_ipd_tasks" WHERE task_code = 'TSK-LEGACY-001'`,
      );
      expect(legacyTask.rows).toEqual([{ task_code: 'TSK-LEGACY-001', source_system: 'native' }]);

      // All index names strictly <= 60B
      for (const colDef of RD_WORKBENCH_COLLECTIONS) {
        for (const idx of colDef.indexes ?? []) {
          const idxName = idx.name || `idx_${colDef.name}_${(idx.fields ?? []).join('_')}`;
          expect(Buffer.byteLength(idxName, 'utf8')).toBeLessThanOrEqual(60);
        }
      }
      expect(RESTRICTED_REST_COLLECTION_NAMES).toContain('rd_ipd_requirements');
      expect(RESTRICTED_REST_COLLECTION_NAMES).toContain('rd_ipd_risks');
    } finally {
      await pg.close();
    }
  });
});

describe('Wave 2A IPD-8 Server: Requirements, Risks, Reviews, Schedule & Sync', () => {
  const savedSyncToken = process.env.RD_SYNC_TOKEN;

  afterEach(() => {
    if (savedSyncToken === undefined) {
      delete process.env.RD_SYNC_TOKEN;
    } else {
      process.env.RD_SYNC_TOKEN = savedSyncToken;
    }
  });

  async function setupPlugin() {
    const db = createWave2aMockDb();
    const app = createWave2aMockApp(db);
    await new PluginRdWorkbenchServer(app as any).load();

    // Seed DB-backed rolesUsers
    db._rows('rolesUsers').push(
      { userId: 101, roleName: 'rd_viewer' },
      { userId: 102, roleName: 'rd_member' },
      { userId: 103, roleName: 'rd_pmo' },
      { userId: 104, roleName: 'rd_builder' },
      { userId: 105, roleName: 'admin' },
    );

    for (const code of ['NAT-2026-001', 'PRJ-X']) {
      await db.getCollection('rd_projects').model.create({
        work_item_id: code, project_members: ['只读观察者', '软件工程师'],
      });
    }
    const viewer = { id: 101, nickname: '只读观察者', roles: ['rd_viewer'] };
    const member = { id: 102, nickname: '软件工程师', roles: ['rd_member'] };
    const pmo = { id: 103, nickname: 'PMO治理专员', roles: ['rd_pmo'] };
    const builder = { id: 104, nickname: '系统架构师', roles: ['rd_builder'] };
    const admin = { id: 105, nickname: '平台管理员', roles: ['admin'] };

    return { db, app, viewer, member, pmo, builder, admin };
  }

  it('enforces ACL split (all 11 actions in loggedIn, zero in public) and CRUD/RBAC/optimistic-lock/meegle-409 on requirements & risks', async () => {
    const { db, app, viewer, member, pmo } = await setupPlugin();

    const loggedInRule = app._aclRules.find(
      (r) => r.resource === 'rdWorkbench' && r.condition === 'loggedIn',
    );
    const publicRule = app._aclRules.find(
      (r) => r.resource === 'rdWorkbench' && r.condition === 'public',
    );

    const wave2aLoggedIn = [
      'ipdRequirementsList',
      'ipdRequirementsCreate',
      'ipdRequirementsUpdate',
      'ipdRequirementsDelete',
      'ipdRisksList',
      'ipdRisksCreate',
      'ipdRisksUpdate',
      'ipdRisksDelete',
      'ipdReviewFlowsList',
      'ipdReviewCriteriaList',
      'ipdScheduleWeeklyLoad',
    ];
    for (const action of wave2aLoggedIn) {
      expect(loggedInRule?.actions).toContain(action);
      expect(publicRule?.actions).not.toContain(action);
      // Anonymous & guest => 401
      expect((await app.invokeAction(action)).status).toBe(401);
      expect(
        (await app.invokeAction(action, { user: { id: 'guest', isGuest: true } })).status,
      ).toBe(401);
    }

    // Viewer can read requirements & risks, but is rejected 403 on writes (even with forged X-Role: admin!)
    expect((await app.invokeAction('ipdRequirementsList', { user: viewer })).status).toBe(200);
    expect((await app.invokeAction('ipdRisksList', { user: viewer })).status).toBe(200);
    expect(
      (
        await app.invokeAction('ipdRequirementsCreate', {
          method: 'POST',
          user: viewer,
          currentRole: 'admin',
          headers: { 'x-role': 'admin' },
          body: { title: '未授权需求' },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await app.invokeAction('ipdRisksCreate', {
          method: 'POST',
          user: viewer,
          currentRole: 'admin',
          headers: { 'x-role': 'admin' },
          body: { title: '未授权风险' },
        })
      ).status,
    ).toBe(403);

    // Member creates parent & child requirements
    const reqParent = await app.invokeAction('ipdRequirementsCreate', {
      method: 'POST',
      user: member,
      currentRole: 'rd_member',
      body: {
        projectId: 'NAT-2026-001',
        title: '高采样率声学采集能力',
        reqLayer: 'customer',
        source: '客户需求',
        priority: 'P0',
        status: '待评审',
      },
    });
    expect(reqParent.status).toBe(201);
    expect(reqParent.body.reqCode).toMatch(/^REQ-\d{4}-001$/);
    expect(reqParent.body.lockVersion).toBe(1);

    const reqChild = await app.invokeAction('ipdRequirementsCreate', {
      method: 'POST',
      user: pmo,
      currentRole: 'rd_pmo',
      body: {
        parentReqId: reqParent.body.id,
        projectId: 'NAT-2026-001',
        title: 'FPGA 高速 DMA 通道实现',
        reqLayer: 'system',
        source: '内部优化',
        priority: 'P1',
        status: '开发中',
      },
    });
    expect(reqChild.status).toBe(201);

    // Stale lockVersion => 409 VERSION_CONFLICT
    const reqUpdated = await app.invokeAction('ipdRequirementsUpdate', {
      method: 'POST',
      user: member,
      currentRole: 'rd_member',
      body: { id: reqParent.body.id, status: '已规划', lockVersion: 1 },
    });
    expect(reqUpdated.status).toBe(200);
    expect(reqUpdated.body.lockVersion).toBe(2);

    const reqStale = await app.invokeAction('ipdRequirementsUpdate', {
      method: 'POST',
      user: member,
      currentRole: 'rd_member',
      body: { id: reqParent.body.id, status: '开发中', lockVersion: 1 },
    });
    expect(reqStale.status).toBe(409);
    expect(reqStale.raw.code).toBe('VERSION_CONFLICT');

    // Deleting parent with children => 409 REQUIREMENT_HAS_CHILDREN
    const delParentBlocked = await app.invokeAction('ipdRequirementsDelete', {
      method: 'POST',
      user: member,
      currentRole: 'rd_member',
      body: { id: reqParent.body.id },
    });
    expect(delParentBlocked.status).toBe(409);
    expect(delParentBlocked.raw.code).toBe('REQUIREMENT_HAS_CHILDREN');

    // List with filters + facets
    const reqList = await app.invokeAction('ipdRequirementsList', {
      user: viewer,
      query: { projectId: 'NAT-2026-001', reqLayer: 'customer' },
    });
    expect(reqList.status).toBe(200);
    expect(reqList.body.total).toBe(1);
    expect(reqList.body.facets.byLayer.customer).toBe(1);
    expect(reqList.body.facets.byLayer.system).toBe(1);

    // Meegle-sourced requirement & risk reject updates/deletes with 409 MEEGLE_RECORD_READONLY
    const meegleReq = await db.getCollection('rd_ipd_requirements').model.create({
      req_code: 'REQ-MG-9001', project_id: 'NAT-2026-001',
      title: '外部同步需求',
      req_layer: 'product',
      source: '客户需求',
      priority: 'P1',
      status: '待评审',
      owner_name: '产品经理',
      source_system: 'meegle',
      external_work_item_id: '9001',
      external_item_type: '02',
      lock_version: 1,
    });
    const updMeegleReq = await app.invokeAction('ipdRequirementsUpdate', {
      method: 'POST',
      user: member,
      currentRole: 'rd_member',
      body: { id: meegleReq.id, title: '试图篡改', lockVersion: 1 },
    });
    expect(updMeegleReq.status).toBe(409);
    expect(updMeegleReq.raw.code).toBe('MEEGLE_RECORD_READONLY');

    const delMeegleReq = await app.invokeAction('ipdRequirementsDelete', {
      method: 'POST',
      user: member,
      currentRole: 'rd_member',
      body: { id: meegleReq.id },
    });
    expect(delMeegleReq.status).toBe(409);
    expect(delMeegleReq.raw.code).toBe('MEEGLE_RECORD_READONLY');

    // Risks CRUD + optimistic lock + meegle 409 + delete
    const riskCreated = await app.invokeAction('ipdRisksCreate', {
      method: 'POST',
      user: member,
      currentRole: 'rd_member',
      body: {
        projectId: 'NAT-2026-001',
        title: '核心 ADC 芯片交期延长风险',
        riskLevel: 'high',
        mitigationPlan: '启动国产替代料验证',
        dueDate: '2026-08-30',
        status: 'mitigating',
      },
    });
    expect(riskCreated.status).toBe(201);
    expect(riskCreated.body.riskCode).toMatch(/^RSK-\d{4}-001$/);

    const riskUpdated = await app.invokeAction('ipdRisksUpdate', {
      method: 'POST',
      user: pmo,
      currentRole: 'rd_pmo',
      body: { id: riskCreated.body.id, status: 'monitoring', lockVersion: 1 },
    });
    expect(riskUpdated.status).toBe(200);
    expect(riskUpdated.body.lockVersion).toBe(2);

    const riskStale = await app.invokeAction('ipdRisksUpdate', {
      method: 'POST',
      user: pmo,
      currentRole: 'rd_pmo',
      body: { id: riskCreated.body.id, status: 'closed', lockVersion: 1 },
    });
    expect(riskStale.status).toBe(409);

    const riskList = await app.invokeAction('ipdRisksList', {
      user: viewer,
      query: { riskLevel: 'high' },
    });
    expect(riskList.status).toBe(200);
    expect(riskList.body.total).toBe(1);
    expect(riskList.body.highRiskCount).toBe(1);
    expect(riskList.body.facets.byLevel.high).toBe(1);

    const riskDeleted = await app.invokeAction('ipdRisksDelete', {
      method: 'POST',
      user: member,
      currentRole: 'rd_member',
      body: { id: riskCreated.body.id, lockVersion: 2 },
    });
    expect(riskDeleted.status).toBe(200);
    expect(riskDeleted.body.deletedId).toBe(riskCreated.body.id);

    const meegleRisk = await db.getCollection('rd_ipd_risks').model.create({
      risk_code: 'RSK-MG-8001', project_id: 'NAT-2026-001',
      title: '飞书只读风险',
      risk_level: 'medium',
      status: 'monitoring',
      source_system: 'meegle',
      external_work_item_id: '8001',
      external_item_type: '03',
      lock_version: 1,
    });
    expect(
      (
        await app.invokeAction('ipdRisksUpdate', {
          method: 'POST',
          user: member,
          currentRole: 'rd_member',
          body: { id: meegleRisk.id, status: 'closed', lockVersion: 1 },
        })
      ).status,
    ).toBe(409);
  });

  it('supports excludeRisk & rd_issue filter on ipdIssuesList, mine filter on ipdTasksList, and taskId/taskCode on timesheets', async () => {
    const { db, app, member, viewer } = await setupPlugin();

    await db.getCollection('rd_ipd_issues').model.create({
      issue_code: 'ISS-2026-001',
      source_type: 'risk',
      severity: 'S1',
      project_id: 'PRJ-X',
      title: '历史风险遗留记录',
      status: 'open',
      lock_version: 1,
    });
    await db.getCollection('rd_ipd_issues').model.create({
      issue_code: 'ISS-2026-002',
      source_type: 'hardware_dvt',
      severity: 'S1',
      project_id: 'PRJ-X',
      title: '电源纹波超标',
      status: 'open',
      external_item_type: '10',
      lock_version: 1,
    });
    await db.getCollection('rd_ipd_issues').model.create({
      issue_code: 'ISS-2026-003',
      source_type: 'software_bug',
      severity: 'S2',
      project_id: 'PRJ-X',
      title: '固件重启偶发卡死',
      status: 'open',
      external_item_type: '06',
      lock_version: 1,
    });

    const allIssues = await app.invokeAction('ipdIssuesList', { user: viewer });
    expect(allIssues.body.total).toBe(3);

    const withoutRisk = await app.invokeAction('ipdIssuesList', {
      user: viewer,
      query: { excludeRisk: 'true' },
    });
    expect(withoutRisk.body.total).toBe(2);
    expect(withoutRisk.body.items.every((i: any) => i.sourceType !== 'risk')).toBe(true);

    const rdIssueOnly = await app.invokeAction('ipdIssuesList', {
      user: viewer,
      query: { sourceType: 'rd_issue', excludeRisk: 'true' },
    });
    expect(rdIssueOnly.body.total).toBe(1);
    expect(rdIssueOnly.body.items[0].issueCode).toBe('ISS-2026-002');

    // Create task with additive fields + mine filter + timesheet task binding
    const t1 = await app.invokeAction('ipdTasksCreate', {
      method: 'POST',
      user: member,
      currentRole: 'rd_member',
      body: {
        projectId: 'NAT-2026-001',
        title: '核心驱动开发',
        estimatedHours: 24,
        loggedHours: 8,
        assigneeUserId: '102',
        requirementId: 'REQ-2026-001',
      },
    });
    expect(t1.status).toBe(201);
    expect(t1.body.estimatedHours).toBe(24);
    expect(t1.body.loggedHours).toBe(8);
    expect(t1.body.assigneeUserId).toBe('102');

    const mineTasks = await app.invokeAction('ipdTasksList', {
      user: member,
      query: { mine: 'true' },
    });
    expect(mineTasks.body.total).toBe(1);

    const ts = await app.invokeAction('ipdTimesheetCreate', {
      method: 'POST',
      user: member,
      currentRole: 'rd_member',
      body: {
        entryDate: '2026-06-15',
        projectId: 'NAT-2026-001',
        projectName: '声学平台研发',
        department: '软件与算法组',
        workType: 'coding',
        hours: 4,
        summary: '完成驱动初始化与单测',
        taskId: t1.body.id,
        taskCode: t1.body.taskCode,
      },
    });
    expect(ts.status).toBe(201);
    expect(ts.body.taskId).toBe(t1.body.id);
    expect(ts.body.taskCode).toBe(t1.body.taskCode);
  });

  it('aggregates ipdReviewFlowsList and returns 6 pure Chinese stages in ipdReviewCriteriaList', async () => {
    const { db, app, viewer } = await setupPlugin();

    await db.getCollection('rd_projects').model.create({
      work_item_id: 'NAT-2026-010', project_members: ['只读观察者'],
      name: '便携声学仪 Pro',
      line_name: '便携仪器',
      source: 'native',
      data_source: 'native',
    });
    await db.getCollection('rd_workflow_nodes').model.create({
      project_work_item_id: 'NAT-2026-010',
      node_key: 'gate_tr5',
      stage_key: 'verify',
      stage_label: 'DVT',
      lane_key: 'gate',
      node_type: 'gate',
      name: 'TR5 样机验证评审',
      code: 'TR5',
      status: 'pre_review',
      owner_role: 'TR评审专家',
      owner_name: '质量代表',
      delay_days: 2,
    });
    await db.getCollection('rd_workflow_nodes').model.create({
      project_work_item_id: 'NAT-2026-010',
      node_key: 'activity_dev_1',
      stage_label: '开发',
      lane_key: 'eng',
      node_type: 'activity',
      name: '普通研发活动',
      status: 'in_progress',
    });
    await db.getCollection('rd_node_deliverables').model.create({
      project_work_item_id: 'NAT-2026-010',
      node_key: 'gate_tr5',
      deliverable_name: 'BOM清单',
      artifact_kind: 'ebom_baseline',
      artifact_ref_id: 'BOM-001',
      is_required: true,
      last_verified_status: 'pass',
    });
    await db.getCollection('rd_node_deliverables').model.create({
      project_work_item_id: 'NAT-2026-010',
      node_key: 'gate_tr5',
      deliverable_name: 'DVT 测试报告',
      artifact_kind: 'dvt_report',
      artifact_ref_id: 'DVT-001',
      is_required: true,
      last_verified_status: 'pending',
    });
    await db.getCollection('rd_prereview_checklists').model.create({
      project_work_item_id: 'NAT-2026-010',
      node_key: 'gate_tr5',
      item_key: 'crit_dvt_03',
      stage: 'DVT',
      title: '致命缺陷清零',
      is_veto: true,
      verdict: 'fail',
    });
    await db.getCollection('rd_feishu_approval_cards').model.create({
      card_token: 'tok-review-001',
      target_type: 'ipd_review',
      target_id: 'NAT-2026-010:gate_tr5',
      title: 'TR5 评审审批',
      status: 'pending',
    });

    const flows = await app.invokeAction('ipdReviewFlowsList', {
      user: viewer,
      query: { stage: '验证' },
    });
    expect(flows.status).toBe(200);
    expect(flows.body.total).toBe(1);
    const gate = flows.body.items[0];
    expect(gate.stage).toBe('验证');
    expect(gate.deliverables.completenessPct).toBe(50);
    expect(gate.prereview.vetoStatus).toBe('veto_blocked');
    expect(gate.prereview.vetoFailedCount).toBe(1);
    expect(gate.approval.status).toBe('pending');
    expect(flows.body.facets.byStage['验证']).toBe(1);

    const criteria = await app.invokeAction('ipdReviewCriteriaList', {
      user: viewer,
      query: { vetoOnly: 'true' },
    });
    expect(criteria.status).toBe(200);
    expect(criteria.body.stages).toEqual(['概念', '计划', '开发', '验证', '试产', '发布']);
    expect(criteria.body.byStage).toHaveLength(6);
    expect(criteria.body.criteria.length).toBeGreaterThan(0);
    expect(criteria.body.criteria.every((c: any) => c.isVeto === true)).toBe(true);
  });

  it('projects 6-week member & team load heatmap with normal/full/overload classification and task breakdown', async () => {
    const { db, app, viewer } = await setupPlugin();

    await db.getCollection('rd_projects').model.create({
      work_item_id: 'PRJ-SCH-1', project_members: ['只读观察者'],
      name: '声呐主机迭代',
      source: 'native',
    });
    await db.getCollection('rd_dept_capacity_budgets').model.create({
      dept_code: 'software',
      dept_name: '软件与算法组',
      year_month: '2026-06',
      headcount_fte: 1,
      available_hours: 168,
    });
    // Week 1 (2026-06-08 ~ 2026-06-14): 50h => 125% overload (>100%)
    // Week 2 (2026-06-15 ~ 2026-06-21): 36h => 90% full (85%-100%)
    // Week 3 (2026-06-22 ~ 2026-06-28): 20h => 50% normal (<=85%)
    await db.getCollection('rd_ipd_tasks').model.create({
      task_code: 'TSK-SCH-1',
      project_id: 'PRJ-SCH-1',
      title: '算法管线优化',
      status: 'in_progress',
      priority: 'P0',
      owner_role: '软件工程师',
      assignee_name: '架构工程师A',
      assignee_user_id: '201',
      planned_start: '2026-06-08',
      planned_end: '2026-06-12',
      estimated_hours: 50,
    });
    await db.getCollection('rd_ipd_tasks').model.create({
      task_code: 'TSK-SCH-2',
      project_id: 'PRJ-SCH-1',
      title: '接口联调',
      status: 'todo',
      priority: 'P1',
      owner_role: '软件工程师',
      assignee_name: '架构工程师A',
      assignee_user_id: '201',
      planned_start: '2026-06-15',
      planned_end: '2026-06-19',
      estimated_hours: 36,
    });
    await db.getCollection('rd_ipd_tasks').model.create({
      task_code: 'TSK-SCH-3',
      project_id: 'PRJ-SCH-1',
      title: '性能压测',
      status: 'todo',
      priority: 'P2',
      owner_role: '软件工程师',
      assignee_name: '架构工程师A',
      assignee_user_id: '201',
      planned_start: '2026-06-22',
      planned_end: '2026-06-26',
      estimated_hours: 20,
    });

    const memberLoad = await app.invokeAction('ipdScheduleWeeklyLoad', {
      user: viewer,
      query: { startDate: '2026-06-08', groupBy: 'member' },
    });
    expect(memberLoad.status).toBe(200);
    expect(memberLoad.body.weeks).toHaveLength(6);
    expect(memberLoad.body.rows).toHaveLength(1);

    const row = memberLoad.body.rows[0];
    expect(row.cells[0].loadLevel).toBe('overload');
    expect(row.cells[0].utilizationPct).toBe(125);
    expect(row.cells[0].tasks).toHaveLength(1);
    expect(row.cells[0].tasks[0].taskCode).toBe('TSK-SCH-1');
    expect(row.cells[1].loadLevel).toBe('full');
    expect(row.cells[1].utilizationPct).toBe(90);
    expect(row.cells[2].loadLevel).toBe('normal');
    expect(row.cells[2].utilizationPct).toBe(50);

    const teamLoad = await app.invokeAction('ipdScheduleWeeklyLoad', {
      user: viewer,
      query: { startDate: '2026-06-08', groupBy: 'team', deptCode: 'software' },
    });
    expect(teamLoad.status).toBe(200);
    expect(teamLoad.body.rows).toHaveLength(1);
    expect(teamLoad.body.rows[0].budgetConfigured).toBe(true);
    expect(teamLoad.body.rows[0].cells[0].loadLevel).toBe('overload');
  });

  it('enforces syncMeegleWorkItems auth (405/401/403/token/admin), cross-batch 04->12 linking, 06/10/11 3-in-1 upsert, NAT-* protection, strict whitelist & Zero-PII 400 PII_REJECTED', async () => {
    const { db, app, member, pmo, builder, admin } = await setupPlugin();
    process.env.RD_SYNC_TOKEN = 'test-sync-token-wave2a-secret';

    // 1. Non-POST => 405
    expect(
      (
        await app.invokeAction('syncMeegleWorkItems', {
          method: 'GET',
          headers: { authorization: 'Bearer test-sync-token-wave2a-secret' },
        })
      ).status,
    ).toBe(405);

    // 2. Anonymous without token => 401
    expect(
      (await app.invokeAction('syncMeegleWorkItems', { method: 'POST', body: {} })).status,
    ).toBe(401);

    // 3. Ordinary rd_member & rd_pmo without token (even with forged X-Role: admin) => 403
    expect(
      (
        await app.invokeAction('syncMeegleWorkItems', {
          method: 'POST',
          user: member,
          headers: { 'x-role': 'admin' },
          body: {},
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await app.invokeAction('syncMeegleWorkItems', {
          method: 'POST',
          user: pmo,
          body: {},
        })
      ).status,
    ).toBe(403);

    // 4. DB-verified admin / rd_builder => 200
    expect(
      (
        await app.invokeAction('syncMeegleWorkItems', {
          method: 'POST',
          user: admin,
          body: { batchId: 'b-admin', watermark: 'wm-0' },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await app.invokeAction('syncMeegleWorkItems', {
          method: 'POST',
          user: builder,
          body: { batchId: 'b-builder', watermark: 'wm-1' },
        })
      ).status,
    ).toBe(200);

    // 5. Seed native project & native task to verify hard native protection
    await db.getCollection('rd_ipd_tasks').model.create({
      task_code: 'TSK-NATIVE-KEEP',
      project_id: 'NAT-2026-999',
      title: '受保护原生任务',
      source_system: 'native',
      lock_version: 1,
    });

    // 6. Batch 1 via RD_SYNC_TOKEN: 02 requirement + 03 risk + 04 parent task + 06/10/11 issues + NAT-* skip
    const batch1 = await app.invokeAction('syncMeegleWorkItems', {
      method: 'POST',
      headers: { authorization: 'Bearer test-sync-token-wave2a-secret' },
      body: {
        batchId: 'batch-001',
        watermark: '2026-06-15T10:00:00Z',
        requirements: [
          {
            externalWorkItemId: 'MG-REQ-1',
            externalItemType: '02',
            projectId: 'PRJ-MG-100',
            title: '支持多通道并发采集',
            reqLayer: 'product',
            source: '客户需求',
            priority: 'P0',
            status: '已规划',
            ownerName: '产品经理',
          },
          {
            externalWorkItemId: 'MG-REQ-NAT',
            externalItemType: '02',
            projectId: 'NAT-2026-999',
            title: '试图写入原生项目需求',
          },
        ],
        risks: [
          {
            externalWorkItemId: 'MG-RSK-1',
            externalItemType: '03',
            projectId: 'PRJ-MG-100',
            title: '关键物料供货周期风险',
            riskLevel: 'high',
            status: 'mitigating',
          },
        ],
        tasks: [
          {
            externalWorkItemId: 'MG-T04-100',
            externalItemType: '04',
            projectId: 'PRJ-MG-100',
            title: '一级任务：整机联调',
            priority: 'P0',
            status: 'in_progress',
            estimatedHours: 40,
          },
          {
            externalWorkItemId: 'MG-T-NAT',
            externalItemType: '04',
            projectId: 'NAT-2026-999',
            taskCode: 'TSK-NATIVE-KEEP',
            title: '试图覆盖原生任务',
          },
        ],
        issues: [
          {
            externalWorkItemId: 'MG-ISS-06',
            externalItemType: '06',
            projectId: 'PRJ-MG-100',
            title: '上位机波形渲染抖动',
            severity: 'S1',
          },
          {
            externalWorkItemId: 'MG-ISS-10',
            externalItemType: '10',
            projectId: 'PRJ-MG-100',
            title: '整机EMC辐射余量不足',
            severity: 'S0',
          },
          {
            externalWorkItemId: 'MG-ISS-11',
            externalItemType: '11',
            projectId: 'PRJ-MG-100',
            productCode: 'PRD-X100',
            title: '现场使用高温漂移反馈',
            severity: 'S1',
            reproSteps: '环境温度 55C 连续运行 4 小时后出现漂移',
          },
        ],
      },
    });
    expect(batch1.status).toBe(200);
    expect(batch1.body.batchId).toBe('batch-001');
    expect(batch1.body.watermark).toBe('2026-06-15T10:00:00Z');
    expect(batch1.body.streams.requirements).toEqual({ inserted: 1, updated: 0, skipped: 1 });
    expect(batch1.body.streams.risks).toEqual({ inserted: 1, updated: 0, skipped: 0 });
    expect(batch1.body.streams.tasks).toMatchObject({ inserted: 1, updated: 0, skipped: 1 });
    expect(batch1.body.streams.issues).toEqual({ inserted: 3, updated: 0, skipped: 0 });

    // Verify 3-in-1 source_type mapping
    const syncedIssues = await db.getCollection('rd_ipd_issues').model.findAll({});
    const issueMap = new Map<string, Record<string, any>>(
      syncedIssues.map((r: any) => [String(r.external_item_type), r]),
    );
    expect(issueMap.get('06')?.source_type).toBe('software_bug');
    expect(issueMap.get('10')?.source_type).toBe('hardware_dvt');
    expect(issueMap.get('11')?.source_type).toBe('customer_complaint');

    // Verify native task untouched
    const nativeTask = await db.getCollection('rd_ipd_tasks').model.findOne({
      where: { task_code: 'TSK-NATIVE-KEEP' },
    });
    expect(nativeTask?.title).toBe('受保护原生任务');
    expect(nativeTask?.source_system).toBe('native');

    // 7. Batch 2 (Cross-batch 04 -> 12 parent linking + non-destructive preservation of Batch 1!)
    const batch2 = await app.invokeAction('syncMeegleWorkItems', {
      method: 'POST',
      headers: { authorization: 'Bearer test-sync-token-wave2a-secret' },
      body: {
        batchId: 'batch-002',
        tasks: [
          {
            externalWorkItemId: 'MG-T12-101',
            externalItemType: '12',
            externalParentWorkItemId: 'MG-T04-100',
            projectId: 'PRJ-MG-100',
            title: '二级子任务：电源模块复测',
            estimatedHours: 12,
          },
          // Also arrive out-of-order: subtask arrives before its parent MG-T04-200
          {
            externalWorkItemId: 'MG-T12-201',
            externalItemType: '12',
            externalParentWorkItemId: 'MG-T04-200',
            projectId: 'PRJ-MG-100',
            title: '二级子任务：先到后挂接',
          },
        ],
      },
    });
    expect(batch2.status).toBe(200);
    expect(batch2.body.streams.tasks).toEqual({
      inserted: 2,
      updated: 0,
      skipped: 0,
      linkedParents: 1,
    });

    const parentTask100 = await db.getCollection('rd_ipd_tasks').model.findOne({
      where: { external_work_item_id: 'MG-T04-100' },
    });
    const childTask101 = await db.getCollection('rd_ipd_tasks').model.findOne({
      where: { external_work_item_id: 'MG-T12-101' },
    });
    expect(childTask101?.parent_task_id).toBe(parentTask100?.id);

    // Batch 3: Parent MG-T04-200 arrives later => retroactively links MG-T12-201!
    const batch3 = await app.invokeAction('syncMeegleWorkItems', {
      method: 'POST',
      headers: { authorization: 'Bearer test-sync-token-wave2a-secret' },
      body: {
        tasks: [
          {
            externalWorkItemId: 'MG-T04-200',
            externalItemType: '04',
            projectId: 'PRJ-MG-100',
            title: '一级任务：后到达父任务',
          },
        ],
      },
    });
    expect(batch3.status).toBe(200);
    expect(batch3.body.streams.tasks.linkedParents).toBe(1);
    const parentTask200 = await db.getCollection('rd_ipd_tasks').model.findOne({
      where: { external_work_item_id: 'MG-T04-200' },
    });
    const childTask201 = await db.getCollection('rd_ipd_tasks').model.findOne({
      where: { external_work_item_id: 'MG-T12-201' },
    });
    expect(childTask201?.parent_task_id).toBe(parentTask200?.id);
    // Batch 1 requirement & risk still exist (strictly non-destructive!)
    expect((await db.getCollection('rd_ipd_requirements').model.findAll({})).length).toBe(1);
    expect((await db.getCollection('rd_ipd_risks').model.findAll({})).length).toBe(1);

    // 8. Cycle prevention during task sync
    const cycleRes = await app.invokeAction('syncMeegleWorkItems', {
      method: 'POST',
      headers: { authorization: 'Bearer test-sync-token-wave2a-secret' },
      body: {
        tasks: [
          {
            externalWorkItemId: 'MG-CYC-A',
            externalItemType: '12',
            externalParentWorkItemId: 'MG-CYC-B',
            projectId: 'PRJ-MG-100',
            title: '循环节点A',
          },
          {
            externalWorkItemId: 'MG-CYC-B',
            externalItemType: '12',
            externalParentWorkItemId: 'MG-CYC-A',
            projectId: 'PRJ-MG-100',
            title: '循环节点B',
          },
        ],
      },
    });
    expect(cycleRes.status).toBe(200);
    const cycA = await db.getCollection('rd_ipd_tasks').model.findOne({
      where: { external_work_item_id: 'MG-CYC-A' },
    });
    const cycB = await db.getCollection('rd_ipd_tasks').model.findOne({
      where: { external_work_item_id: 'MG-CYC-B' },
    });
    expect(cycA?.parent_task_id === cycB?.id && cycB?.parent_task_id === cycA?.id).toBe(false);

    // 9. Zero-PII Gate (400 PII_REJECTED) on 11 complaints: forbidden keys & embedded patterns
    const piiKeyComplaint = await app.invokeAction('syncMeegleWorkItems', {
      method: 'POST',
      headers: { authorization: 'Bearer test-sync-token-wave2a-secret' },
      body: {
        issues: [
          {
            externalWorkItemId: 'MG-ISS-11-PII1',
            externalItemType: '11',
            projectId: 'PRJ-MG-100',
            title: '客诉记录含禁用字段',
            customer_name: '脱敏前客户名',
          },
        ],
      },
    });
    expect(piiKeyComplaint.status).toBe(400);
    expect(piiKeyComplaint.raw.code).toBe('PII_REJECTED');

    // Construct sensitive test patterns dynamically to keep repo privacy-hygiene clean
    const fakePhone = ['138', '0013', '8000'].join('');
    const fakeEmail = ['client', '@', 'example', '.com'].join('');
    const fakeCnId = ['110101', '19900101', '1234'].join('');
    const fakeOpenId = ['ou', '_', 'a1b2c3d4e5f6g7'].join('');

    for (const badText of [
      `联系号码 ${fakePhone}`,
      `反馈邮箱 ${fakeEmail}`,
      `证件号 ${fakeCnId}`,
      `飞书标识 ${fakeOpenId}`,
    ]) {
      const piiTextRes = await app.invokeAction('syncMeegleWorkItems', {
        method: 'POST',
        headers: { authorization: 'Bearer test-sync-token-wave2a-secret' },
        body: {
          issues: [
            {
              externalWorkItemId: 'MG-ISS-11-PII2',
              externalItemType: '11',
              projectId: 'PRJ-MG-100',
              title: '客诉记录含正文PII',
              reproSteps: badText,
            },
          ],
        },
      });
      expect(piiTextRes.status).toBe(400);
      expect(piiTextRes.raw.code).toBe('PII_REJECTED');
    }

    // 10. Strict whitelist (.strict()) rejects unwhitelisted free-text blobs on 11 complaints & 10 issues
    const unknownKeyComplaint = await app.invokeAction('syncMeegleWorkItems', {
      method: 'POST',
      headers: { authorization: 'Bearer test-sync-token-wave2a-secret' },
      body: {
        issues: [
          {
            externalWorkItemId: 'MG-ISS-11-EXTRA',
            externalItemType: '11',
            projectId: 'PRJ-MG-100',
            title: '客诉含未白名单备注字段',
            rawCustomerMemo: '未经允许的附加备注',
          },
        ],
      },
    });
    expect(unknownKeyComplaint.status).toBe(400);
    expect(unknownKeyComplaint.raw.code).toBe('INVALID_SYNC_PAYLOAD');

    // 11. Batch cap enforcement (>500 per stream)
    const oversizedTasks = Array.from({ length: 501 }, (_, i) => ({
      externalWorkItemId: `OVER-${i}`,
      externalItemType: '04',
      projectId: 'PRJ-MG-100',
      title: `超限任务 ${i}`,
    }));
    await expect(syncMeegleWorkItemsToDb(db as any, { tasks: oversizedTasks })).rejects.toMatchObject({
      status: 400,
      code: 'BATCH_LIMIT_EXCEEDED',
    });
  });

  it('aligns COLLAB_SCAN_ALLOWED_ROLES so admin/rd_builder/rd_pmo/root can run escalationScanRun while rd_member/rd_viewer get 403', async () => {
    expect([...COLLAB_SCAN_ALLOWED_ROLES]).toEqual(['rd_pmo', 'rd_builder', 'admin', 'root']);
    const { db, viewer, member, pmo, builder, admin } = await setupPlugin();
    const collabActions = createCollabOpsActions({ db } as any, { env: {} });

    const invokeScan = async (user: Record<string, any>) => {
      const ctx: any = {
        db,
        headers: {},
        request: { method: 'POST', headers: {}, query: {}, body: { dryRun: true } },
        action: { params: { values: { dryRun: true } } },
        state: { currentUser: user },
        status: 200,
        body: undefined,
      };
      await collabActions.escalationScanRun(ctx, async () => {});
      return ctx.status;
    };

    expect(await invokeScan(viewer)).toBe(403);
    expect(await invokeScan(member)).toBe(403);
    expect(await invokeScan(pmo)).toBe(200);
    expect(await invokeScan(builder)).toBe(200);
    expect(await invokeScan(admin)).toBe(200);
  });

  it('[P1-1 & P2-1] normalizes stages with word-boundary regexes (no GATE/FPGA/Sample/Compliance false matches) and scopes approval cards strictly by projectId', async () => {
    // P1-1: GATE-*, FPGA, Sample, Compliance must NEVER misclassify as 发布
    expect(normalizeToSixChineseStage('概念', 'GATE-01 需求评审')).toBe('概念');
    expect(normalizeToSixChineseStage('开发', 'FPGA 详细设计评审')).toBe('开发');
    expect(normalizeToSixChineseStage('验证', 'Sample 样机评审')).toBe('验证');
    expect(normalizeToSixChineseStage('计划', 'Compliance 合规评审')).toBe('计划');
    expect(normalizeToSixChineseStage('', 'GATE-01 FPGA Sample Compliance')).toBe('概念');
    // Word-boundary ASCII tokens still map cleanly
    expect(normalizeToSixChineseStage('MP')).toBe('发布');
    expect(normalizeToSixChineseStage('GA')).toBe('发布');
    expect(normalizeToSixChineseStage('PVT')).toBe('试产');
    expect(normalizeToSixChineseStage('', 'TR6')).toBe('试产');
    expect(normalizeToSixChineseStage('DVT')).toBe('验证');
    expect(normalizeToSixChineseStage('EVT')).toBe('开发');
    expect(normalizeToSixChineseStage('PDCP')).toBe('计划');

    // P2-1: Unscoped nodeKey approval card must NOT bleed across projects
    const { db, app, viewer } = await setupPlugin();
    await db.getCollection('rd_projects').model.create({
      work_item_id: 'NAT-P1', project_members: ['只读观察者'],
      name: '项目一',
      source: 'native',
    });
    await db.getCollection('rd_projects').model.create({
      work_item_id: 'NAT-P2', project_members: ['只读观察者'],
      name: '项目二',
      source: 'native',
    });
    await db.getCollection('rd_workflow_nodes').model.create({
      project_work_item_id: 'NAT-P1',
      node_key: 'gate_tr5',
      stage_label: '验证',
      lane_key: 'gate',
      node_type: 'gate',
      name: 'TR5 评审',
      code: 'TR5',
      status: 'pre_review',
    });
    await db.getCollection('rd_workflow_nodes').model.create({
      project_work_item_id: 'NAT-P2',
      node_key: 'gate_tr5',
      stage_label: '验证',
      lane_key: 'gate',
      node_type: 'gate',
      name: 'TR5 评审',
      code: 'TR5',
      status: 'pre_review',
    });
    // Unscoped card with target_id = 'gate_tr5' only + project-scoped card for NAT-P1 only
    await db.getCollection('rd_feishu_approval_cards').model.create({
      card_token: 'tok-unscoped',
      target_type: 'ipd_review',
      target_id: 'gate_tr5',
      title: '无项目前缀卡片',
      status: 'approved',
    });
    await db.getCollection('rd_feishu_approval_cards').model.create({
      card_token: 'tok-p1-scoped',
      target_type: 'ipd_review',
      target_id: 'NAT-P1:gate_tr5',
      title: '项目一 TR5 审批',
      status: 'pending',
    });

    const flows = await app.invokeAction('ipdReviewFlowsList', { user: viewer });
    const byProj = new Map<string, any>(flows.body.items.map((f: any) => [f.projectId, f]));
    expect(byProj.get('NAT-P1')?.approval.status).toBe('pending');
    expect(byProj.get('NAT-P2')?.approval.status).toBe('none');
  });

  it('[P1-2, P1-3 & P2-4] rejects PII (including hyphen/space formatted CN mobile) on ipdIssuesUpdate/Transition and blocks ECR escalation on meegle issues with 409', async () => {
    const { db, app, member } = await setupPlugin();

    const created = await app.invokeAction('ipdIssuesCreate', {
      method: 'POST',
      user: member,
      currentRole: 'rd_member',
      body: {
        projectId: 'NAT-2026-001',
        sourceType: 'customer_complaint',
        severity: 'S1',
        title: '现场采集噪声偏高',
      },
    });
    expect(created.status).toBe(201);

    // P2-4: formatted CN mobile numbers (hyphenated & spaced, built dynamically for hygiene)
    const hyphenPhone = ['138', '0013', '8000'].join('-');
    const spacedPhone = ['139', '1234', '5678'].join(' ');

    // P1-2: updateIpdIssue & transitionIpdIssue enforce Zero-PII -> 400 PII_REJECTED
    const updHyphen = await app.invokeAction('ipdIssuesUpdate', {
      method: 'POST',
      user: member,
      currentRole: 'rd_member',
      body: {
        id: created.body.id,
        rootCause: `回访电话 ${hyphenPhone}`,
        lockVersion: 1,
      },
    });
    expect(updHyphen.status).toBe(400);
    expect(updHyphen.raw.code).toBe('PII_REJECTED');

    const transSpaced = await app.invokeAction('ipdIssuesTransition', {
      method: 'POST',
      user: member,
      currentRole: 'rd_member',
      body: {
        id: created.body.id,
        targetStatus: 'triaged',
        rootCause: `现场联系 ${spacedPhone}`,
        lockVersion: 1,
      },
    });
    expect(transSpaced.status).toBe(400);
    expect(transSpaced.raw.code).toBe('PII_REJECTED');

    // P1-3: meegle-sourced issue is ineligible in metadata & blocked 409 on escalateIpdIssueToEcr
    const meegleIssue = await db.getCollection('rd_ipd_issues').model.create({
      issue_code: 'ISS-MG11-9001',
      owner_user_id: String(member.id),
      source_type: 'customer_complaint',
      severity: 'S1',
      project_id: 'PRJ-MG-100',
      title: '外部同步客诉',
      status: 'open',
      source_system: 'meegle',
      external_work_item_id: '9001',
      external_item_type: '11',
      lock_version: 1,
    });
    const meta = buildEcrEscalationMetadata({
      id: meegleIssue.id,
      issueCode: 'ISS-MG11-9001',
      sourceType: 'customer_complaint',
      severity: 'S1',
      projectId: 'PRJ-MG-100',
      productCode: '',
      title: '外部同步客诉',
      reproSteps: '',
      rootCause: '',
      status: 'open',
      ownerName: '',
      linkedEcrNo: null,
      sourceSystem: 'meegle',
      lockVersion: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    expect(meta.eligible).toBe(false);

    const escRes = await app.invokeAction('ipdIssuesEscalateEcr', {
      method: 'POST',
      user: member,
      currentRole: 'rd_member',
      body: { id: meegleIssue.id, lockVersion: 1 },
    });
    expect(escRes.status).toBe(409);
    expect(escRes.raw.code).toBe('MEEGLE_RECORD_READONLY');
  });

  it('[P1-4 & P2-3] clears stale/cross-project parents on incremental re-sync and skips reserved NAT-* record codes across all 4 streams', async () => {
    const { db } = await setupPlugin();

    // Seed parent + child requirement & parent + child task in PRJ-MG-A
    await syncMeegleWorkItemsToDb(db as any, {
      requirements: [
        {
          externalWorkItemId: 'REQ-P1',
          externalItemType: '02',
          projectId: 'PRJ-MG-A',
          title: '父需求 A',
        },
        {
          externalWorkItemId: 'REQ-C1',
          externalItemType: '02',
          parentExternalWorkItemId: 'REQ-P1',
          projectId: 'PRJ-MG-A',
          title: '子需求 A1',
        },
        {
          externalWorkItemId: 'REQ-C2',
          externalItemType: '02',
          parentExternalWorkItemId: 'REQ-P1',
          projectId: 'PRJ-MG-A',
          title: '子需求 A2',
        },
      ],
      tasks: [
        {
          externalWorkItemId: 'T04-P1',
          externalItemType: '04',
          projectId: 'PRJ-MG-A',
          title: '父任务 A',
        },
        {
          externalWorkItemId: 'T12-C1',
          externalItemType: '12',
          externalParentWorkItemId: 'T04-P1',
          projectId: 'PRJ-MG-A',
          title: '子任务 A1',
        },
        {
          externalWorkItemId: 'T12-C2',
          externalItemType: '12',
          externalParentWorkItemId: 'T04-P1',
          projectId: 'PRJ-MG-A',
          title: '子任务 A2',
        },
      ],
    });

    const reqP1 = await db.getCollection('rd_ipd_requirements').model.findOne({
      where: { external_work_item_id: 'REQ-P1' },
    });
    const reqC1Before = await db.getCollection('rd_ipd_requirements').model.findOne({
      where: { external_work_item_id: 'REQ-C1' },
    });
    const reqC2Before = await db.getCollection('rd_ipd_requirements').model.findOne({
      where: { external_work_item_id: 'REQ-C2' },
    });
    expect(reqC1Before?.parent_req_id).toBe(reqP1?.id);
    expect(reqC2Before?.parent_req_id).toBe(reqP1?.id);

    const taskP1 = await db.getCollection('rd_ipd_tasks').model.findOne({
      where: { external_work_item_id: 'T04-P1' },
    });
    const taskC1Before = await db.getCollection('rd_ipd_tasks').model.findOne({
      where: { external_work_item_id: 'T12-C1' },
    });
    const taskC2Before = await db.getCollection('rd_ipd_tasks').model.findOne({
      where: { external_work_item_id: 'T12-C2' },
    });
    expect(taskC1Before?.parent_task_id).toBe(taskP1?.id);
    expect(taskC2Before?.parent_task_id).toBe(taskP1?.id);

    // Re-sync: detach C1 (parent -> null), move C2 to PRJ-MG-B (cross-project!)
    await syncMeegleWorkItemsToDb(db as any, {
      requirements: [
        {
          externalWorkItemId: 'REQ-C1',
          externalItemType: '02',
          parentExternalWorkItemId: null,
          projectId: 'PRJ-MG-A',
          title: '子需求 A1（已解除父级）',
        },
        {
          externalWorkItemId: 'REQ-C2',
          externalItemType: '02',
          parentExternalWorkItemId: 'REQ-P1',
          projectId: 'PRJ-MG-B',
          title: '子需求 A2（跨项目迁移）',
        },
      ],
      tasks: [
        {
          externalWorkItemId: 'T12-C1',
          externalItemType: '12',
          externalParentWorkItemId: null,
          projectId: 'PRJ-MG-A',
          title: '子任务 A1（已解除父级）',
        },
        {
          externalWorkItemId: 'T12-C2',
          externalItemType: '12',
          externalParentWorkItemId: 'T04-P1',
          projectId: 'PRJ-MG-B',
          title: '子任务 A2（跨项目迁移）',
        },
      ],
    });

    expect(
      (await db.getCollection('rd_ipd_requirements').model.findOne({
        where: { external_work_item_id: 'REQ-C1' },
      }))?.parent_req_id,
    ).toBeNull();
    expect(
      (await db.getCollection('rd_ipd_requirements').model.findOne({
        where: { external_work_item_id: 'REQ-C2' },
      }))?.parent_req_id,
    ).toBeNull();
    expect(
      (await db.getCollection('rd_ipd_tasks').model.findOne({
        where: { external_work_item_id: 'T12-C1' },
      }))?.parent_task_id,
    ).toBeNull();
    expect(
      (await db.getCollection('rd_ipd_tasks').model.findOne({
        where: { external_work_item_id: 'T12-C2' },
      }))?.parent_task_id,
    ).toBeNull();

    // P2-3: Reserved NAT-* codes skipped across all 4 streams
    const natCodeRes = await syncMeegleWorkItemsToDb(db as any, {
      requirements: [
        {
          externalWorkItemId: 'MG-NAT-CODE-1',
          externalItemType: '02',
          reqCode: 'NAT-REQ-001',
          projectId: 'PRJ-MG-A',
          title: '尝试抢占原生需求号',
        },
      ],
      risks: [
        {
          externalWorkItemId: 'MG-NAT-CODE-2',
          externalItemType: '03',
          riskCode: 'nat-rsk-001',
          projectId: 'PRJ-MG-A',
          title: '尝试抢占原生风险号',
        },
      ],
      tasks: [
        {
          externalWorkItemId: 'MG-NAT-CODE-3',
          externalItemType: '04',
          taskCode: 'NAT-TSK-001',
          projectId: 'PRJ-MG-A',
          title: '尝试抢占原生任务号',
        },
      ],
      issues: [
        {
          externalWorkItemId: 'MG-NAT-CODE-4',
          externalItemType: '06',
          issueCode: 'NAT-ISS-001',
          projectId: 'PRJ-MG-A',
          title: '尝试抢占原生问题号',
        },
      ],
    });
    expect(natCodeRes.totals).toEqual({ inserted: 0, updated: 0, skipped: 4 });
  });

  it('[P2-2] validates numeric-string and invalid lockVersion on delete actions and enforces conditional native destroy', async () => {
    const { app, member } = await setupPlugin();

    const req = await app.invokeAction('ipdRequirementsCreate', {
      method: 'POST',
      user: member,
      currentRole: 'rd_member',
      body: { title: '可删需求', projectId: 'NAT-2026-001' },
    });
    const risk = await app.invokeAction('ipdRisksCreate', {
      method: 'POST',
      user: member,
      currentRole: 'rd_member',
      body: { title: '可删风险', projectId: 'NAT-2026-001' },
    });
    expect(req.status).toBe(201);
    expect(risk.status).toBe(201);

    // Invalid / non-positive lockVersion => 400 INVALID_LOCK_VERSION
    for (const badLock of ['abc', '0', '-2', 0]) {
      const badReqDel = await app.invokeAction('ipdRequirementsDelete', {
        method: 'POST',
        user: member,
        currentRole: 'rd_member',
        body: { id: req.body.id, lockVersion: badLock },
      });
      expect(badReqDel.status).toBe(400);
      expect(badReqDel.raw.code).toBe('INVALID_LOCK_VERSION');
    }

    // Valid numeric-string lockVersion ('1') succeeds cleanly
    const okReqDel = await app.invokeAction('ipdRequirementsDelete', {
      method: 'POST',
      user: member,
      currentRole: 'rd_member',
      body: { id: req.body.id, lockVersion: '1' },
    });
    expect(okReqDel.status).toBe(200);
    expect(okReqDel.body.deletedId).toBe(req.body.id);

    const okRiskDel = await app.invokeAction('ipdRisksDelete', {
      method: 'POST',
      user: member,
      currentRole: 'rd_member',
      body: { id: risk.body.id, lockVersion: '1' },
    });
    expect(okRiskDel.status).toBe(200);
    expect(okRiskDel.body.deletedId).toBe(risk.body.id);
  });
});
