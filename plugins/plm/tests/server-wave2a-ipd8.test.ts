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

import {
  RD_WORKBENCH_COLLECTIONS,
  RESTRICTED_REST_COLLECTION_NAMES,
} from '../src/server/collections';
import {
  ensureIpdOpsWave2aSchema,
  IPD_OPS_WAVE2A_DDL_STATEMENTS,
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
      const handler = resources.get('plmWorkbench')?.[actionName];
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
      await pg.exec(`INSERT INTO rd_ipd_risks (risk_code, title) VALUES ('RSK-OLD', '历史记录')`);
      const run2 = await ensureIpdOpsWave2aSchema(pgDbAdapter);
      expect((await pg.query('SELECT probability, impact, linked_task_id, linked_task_code FROM rd_ipd_risks')).rows)
        .toEqual([{ probability: null, impact: null, linked_task_id: null, linked_task_code: null }]);
      await pg.exec('UPDATE rd_ipd_tasks SET source_risk_id = 1');
      await expect(pg.exec(`INSERT INTO rd_ipd_tasks (task_code, project_id, title, source_risk_id)
        VALUES ('TSK-DUP', 'PRJ-1', '重复处置', 1)`)).rejects.toMatchObject({ code: '23505' });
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


import { registerScheduleAndSync } from './registerScheduleAndSync';
import { registerWave2aRegressions } from './registerWave2aRegressions';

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

export type SetupPlugin = typeof setupPlugin;

describe('Wave 2A IPD-8 Server: Requirements, Risks, Reviews, Schedule & Sync', () => {
  const savedSyncToken = process.env.RD_SYNC_TOKEN;

  afterEach(() => {
    if (savedSyncToken === undefined) {
      delete process.env.RD_SYNC_TOKEN;
    } else {
      process.env.RD_SYNC_TOKEN = savedSyncToken;
    }
  });

  it('enforces ACL split (all 11 actions in loggedIn, zero in public) and CRUD/RBAC/optimistic-lock/meegle-409 on requirements & risks', async () => {
    const { db, app, viewer, member, pmo } = await setupPlugin();

    const loggedInRule = app._aclRules.find(
      (r) => r.resource === 'plmWorkbench' && r.condition === 'loggedIn',
    );
    const publicRule = app._aclRules.find(
      (r) => r.resource === 'plmWorkbench' && r.condition === 'public',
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

    // Synced requirements retain their writeback and delete guards.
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
      title: '飞书同步风险',
      risk_level: 'medium',
      status: 'monitoring',
      source_system: 'meegle',
      external_work_item_id: '8001',
      external_item_type: '03',
      lock_version: 1,
    });
    const local = await app.invokeAction('ipdRisksUpdate', {
      method: 'POST', user: member, currentRole: 'rd_member',
      body: { id: meegleRisk.id, status: 'closed', lockVersion: 1 },
    });
    expect(local.status).toBe(200);
    expect(local.body).toMatchObject({ status: 'closed', localEditedFields: ['status'], lockVersion: 2 });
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

  registerScheduleAndSync(setupPlugin);
  registerWave2aRegressions(setupPlugin);
});
