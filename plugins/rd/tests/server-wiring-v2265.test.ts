import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

import { PluginRdWorkbenchServer } from '../src/server/plugin';
import {
  RD_WORKBENCH_COLLECTION_NAMES,
  READONLY_REST_COLLECTION_NAMES,
  RESTRICTED_REST_COLLECTION_NAMES,
} from '../src/server/collections';
import { buildPlanningBundleFromMcp } from '../src/server/planning-service';
import { getCbbShelf, resetCbbShelfCacheForTests } from '../src/server/cbb-shelf-service';
import { createIpdTask } from '../src/server/ipd-ops/tasks-service';
import { createIpdOpsActions } from '../src/server/ipd-ops/actions';
import { PlmServiceError } from '../src/server/plm/common';
import { IpdTimesheetUpdateSchema } from '../src/shared/ipd-ops/index';
import { signCardAction } from '../src/server/ipd/feishu-card-service';
import { resolveProjectEligibleMaterialCodes } from '../src/server/ipd/plm-link-verifier';
import {
  buildSnapshotFromDb,
  buildZeroPiiHubSummary,
  enqueueProjectRefresh,
  syncMeegleToDb,
} from '../src/server/rd-service';

function matchesWhere(row: Record<string, any>, where?: Record<string, any>): boolean {
  if (!where) return true;
  for (const [k, v] of Object.entries(where)) {
    if (Array.isArray(v)) {
      if (!v.includes(row[k])) return false;
    } else if (row[k] !== v) {
      return false;
    }
  }
  return true;
}

function createWiringMockDb(
  dialect: 'sqlite' | 'postgres' = 'sqlite',
  existingPgTables?: Set<string>,
) {
  const collections = new Map<string, any>();
  const tables = new Map<string, Array<Record<string, any>>>();
  const executedSqls: string[] = [];
  const syncedCollections: Array<{ name: string; options: Record<string, unknown> }> = [];
  const rolesUsersRows: Array<{ userId: string; roleName: string }> = [
    { userId: 'u-pdt-1', roleName: 'pdt_manager' },
    { userId: 'u-pmo-1', roleName: 'rd_pmo' },
    { userId: 'u-qa-1', roleName: 'qa_lead' },
  ];
  const pgTables = existingPgTables ?? new Set<string>();
  let autoId = 1;
  let txCount = 0;

  function makeModel(name: string) {
    const getRows = () => {
      if (!tables.has(name)) tables.set(name, []);
      return tables.get(name)!;
    };
    const wrap = (row: Record<string, any>) => ({
      ...row,
      toJSON: () => structuredClone(row),
    });

    return {
      async findAll(options: Record<string, any> = {}) {
        let rows = getRows().filter((r) => matchesWhere(r, options.where));
        if (Array.isArray(options.order)) {
          rows = [...rows].sort((a, b) => {
            for (const [field, dir] of options.order) {
              const av = a[field];
              const bv = b[field];
              const mult = String(dir).toUpperCase() === 'DESC' ? -1 : 1;
              if (av === bv) continue;
              if (av instanceof Date && bv instanceof Date) {
                return (av.getTime() - bv.getTime()) * mult;
              }
              return (av > bv ? 1 : -1) * mult;
            }
            return 0;
          });
        }
        if (typeof options.limit === 'number') rows = rows.slice(0, options.limit);
        return rows.map(wrap);
      },
      async findOne(options: Record<string, any> = {}) {
        const found = getRows().find((r) => matchesWhere(r, options.where));
        return found ? wrap(found) : null;
      },
      async count(options: Record<string, any> = {}) {
        return getRows().filter((r) => matchesWhere(r, options.where)).length;
      },
      async create(values: Record<string, any>) {
        const now = new Date();
        // Materialize collection field defaultValues just like real Sequelize + Postgres
        const defaults: Record<string, any> = {};
        const colDef = collections.get(name)?.def;
        if (Array.isArray(colDef?.fields)) {
          for (const field of colDef.fields) {
            if (field?.name && field.defaultValue !== undefined) {
              defaults[field.name] =
                typeof field.defaultValue === 'object' && field.defaultValue !== null
                  ? structuredClone(field.defaultValue)
                  : field.defaultValue;
            }
          }
        }
        const row = {
          id: autoId++,
          createdAt: now,
          updatedAt: now,
          ...defaults,
          ...structuredClone(values),
        };
        getRows().push(row);
        return wrap(row);
      },
      async bulkCreate(items: Array<Record<string, any>>) {
        const out: any[] = [];
        for (const item of items) out.push(await this.create(item));
        return out;
      },
      async update(values: Record<string, any>, options: Record<string, any> = {}) {
        let count = 0;
        const rows = getRows();
        for (let i = 0; i < rows.length; i++) {
          if (matchesWhere(rows[i]!, options.where)) {
            rows[i] = { ...rows[i]!, ...structuredClone(values), updatedAt: new Date() };
            count++;
          }
        }
        return [count];
      },
      async destroy(options: Record<string, any> = {}) {
        const rows = getRows();
        const kept = rows.filter((r) => !matchesWhere(r, options.where));
        const removed = rows.length - kept.length;
        tables.set(name, kept);
        return removed;
      },
    };
  }

  return {
    sequelize: {
      getDialect: () => dialect,
      async query(sql: string, options?: { bind?: unknown[] }) {
        executedSqls.push(sql);
        if (sql.includes('SELECT to_regclass($1)')) {
          const tblName = String(options?.bind?.[0] ?? '');
          return [[{ rel: pgTables.has(tblName) ? tblName : null }], {}];
        }
        const createMatch = /CREATE TABLE IF NOT EXISTS "([A-Za-z0-9_]+)"/.exec(sql);
        if (createMatch?.[1]) {
          pgTables.add(createMatch[1]);
        }
        return [[], {}];
      },
      async transaction<T>(fn: (tx: any) => Promise<T>): Promise<T> {
        txCount++;
        const snapshot = new Map<string, Array<Record<string, any>>>();
        for (const [k, v] of tables.entries()) snapshot.set(k, structuredClone(v));
        const tx = { LOCK: { UPDATE: 'UPDATE' }, id: txCount };
        try {
          return await fn(tx);
        } catch (err) {
          tables.clear();
          for (const [k, v] of snapshot.entries()) tables.set(k, v);
          throw err;
        }
      },
    },
    collection(def: any) {
      const col = {
        name: def.name,
        def,
        model: makeModel(def.name),
        async sync(options: Record<string, unknown> = {}) {
          syncedCollections.push({ name: def.name, options });
          pgTables.add(def.name);
        },
      };
      collections.set(def.name, col);
      if (!tables.has(def.name)) tables.set(def.name, []);
      return col;
    },
    getCollection(name: string) {
      return collections.get(name);
    },
    getRepository(name: string) {
      if (name === 'rolesUsers') {
        return {
          async find(options: { filter?: { userId?: string | number } } = {}) {
            const uid = options.filter?.userId;
            return rolesUsersRows
              .filter((r) => uid === undefined || String(r.userId) === String(uid))
              .map((r) => ({ ...r, toJSON: () => ({ ...r }) }));
          },
        };
      }
      return undefined;
    },
    async sync() {},
    _collections: collections,
    _tables: tables,
    _executedSqls: executedSqls,
    _syncedCollections: syncedCollections,
    _pgTables: pgTables,
    _rolesUsers: rolesUsersRows,
    _getTxCount: () => txCount,
  };
}

function createWiringMockApp(db: any) {
  const resources = new Map<string, Record<string, any>>();
  const aclRules: Array<{ resource: string; actions: string[]; condition: string }> = [];

  return {
    db,
    log: { info: () => {}, warn: () => {}, error: () => {} },
    resourcer: {
      use: vi.fn(),
      define(def: { name: string; actions: Record<string, any> }) {
        resources.set(def.name, def.actions);
      },
    },
    acl: {
      allow(resource: string, actions: string[], condition: string) {
        aclRules.push({ resource, actions: [...actions], condition });
      },
    },
    on: () => {},
    _resources: resources,
    _aclRules: aclRules,
    async invokeAction(
      actionName: string,
      opts: {
        user?: { id: string | number; nickname?: string; roles?: string[] } | null;
        query?: Record<string, string>;
        body?: Record<string, unknown>;
        rawBody?: string;
        headers?: Record<string, string>;
      } = {},
    ) {
      const actions = resources.get('rdWorkbench');
      const handler = actions?.[actionName];
      if (!handler) throw new Error(`Action rdWorkbench:${actionName} not registered`);
      const ctx: any = {
        db,
        status: 200,
        body: undefined,
        headers: opts.headers ?? {},
        responseHeaders: {} as Record<string, string>,
        set(k: string, v: string) {
          this.responseHeaders[k] = v;
        },
        state: {
          currentUser:
            opts.user === undefined
              ? { id: 'u-pmo-1', nickname: 'PMO', roles: ['rd_pmo'] }
              : opts.user,
          currentRole: opts.user?.roles?.[0] ?? (opts.user === undefined ? 'rd_pmo' : undefined),
        },
        request: {
          query: opts.query ?? {},
          body: opts.body ?? {},
          ...(opts.rawBody !== undefined ? { rawBody: opts.rawBody } : {}),
          headers: opts.headers ?? {},
        },
        action: {
          params: {
            ...(opts.query ?? {}),
            values: opts.body,
          },
        },
      };
      await handler(ctx, async () => {});
      const unwrapped =
        ctx.body && typeof ctx.body === 'object' && 'data' in ctx.body && !Buffer.isBuffer(ctx.body)
          ? ctx.body.data
          : ctx.body;
      return {
        status: ctx.status,
        rawBody: ctx.body,
        body: unwrapped,
        headers: ctx.responseHeaders,
      };
    },
  };
}

describe('v2.2.65 E2E Backend Wiring — 30 Collections, Read-Only REST ACLs & All Domain Actions', () => {
  let db: any;
  let app: any;
  let plugin: PluginRdWorkbenchServer;
  let tempVaultDir: string;
  const savedEnv = { ...process.env };

  beforeEach(async () => {
    process.env.RD_GOVERNED_READS = 'true';
    tempVaultDir = mkdtempSync(path.join(os.tmpdir(), 'soundworkbench-v2265-vault-'));
    process.env.RD_PLM_VAULT_DIR = tempVaultDir;
    delete process.env.RD_FEISHU_CARD_HMAC_SECRET;
    delete process.env.RD_FEISHU_ENCRYPT_KEY;
    delete process.env.RD_FEISHU_WEBHOOK_URL;
    resetCbbShelfCacheForTests();

    db = createWiringMockDb('sqlite');
    app = createWiringMockApp(db);
    plugin = new PluginRdWorkbenchServer(app as any);
    await plugin.load();
    await plugin.install();
  });

  afterEach(() => {
    process.env = { ...savedEnv };
    rmSync(tempVaultDir, { recursive: true, force: true });
  });

  it('registers all native collections, additive fields, PMO Pre-Review V2.0 seed, and strictly read-only REST ACL on all governed tables + rd_insights_issues', async () => {
    expect(RD_WORKBENCH_COLLECTION_NAMES).toHaveLength(104);
    expect(db._collections.size).toBe(104);

    const projFields = db.getCollection('rd_projects').def.fields.map((f: any) => f.name);
    expect(projFields).toEqual(
      expect.arrayContaining([
        'source',
        'grade',
        'planning_product_code',
        'template_key',
        'lpdt_role_code',
        'lock_version',
      ]),
    );
    const nodeFields = db.getCollection('rd_workflow_nodes').def.fields.map((f: any) => f.name);
    expect(nodeFields).toEqual(
      expect.arrayContaining([
        'source',
        'lock_version',
        'is_tailored_out',
        'planned_start',
        'planned_end',
        'actual_start',
        'actual_end',
      ]),
    );
    const fileFields = db.getCollection('rd_plm_files').def.fields.map((f: any) => f.name);
    expect(fileFields).toEqual(
      expect.arrayContaining([
        'drawing_package_id',
        'craft_subfolder',
        'drawing_no',
        'cad_format',
        'stamp_level',
        'stamped_storage_path',
        'signoff_locked',
        'legacy_source_id',
      ]),
    );

    // Only 25 collections allow loggedIn list/get. rd_ipd_issues now holds complaint
    // details and collaborators, so even governed reads must use workbench actions.
    expect(READONLY_REST_COLLECTION_NAMES).toHaveLength(25);
    expect(RESTRICTED_REST_COLLECTION_NAMES).toEqual(
      expect.arrayContaining([
        'rd_ipd_issues',
        'rd_ipd_timesheets',
        'rd_saved_views',
        'rd_approval_delegations',
        'rd_feishu_approval_cards',
        'rd_comments',
        'rd_workbox_audit_logs',
        'rd_escalation_logs',
      ]),
    );
    expect(READONLY_REST_COLLECTION_NAMES).not.toContain('rd_ipd_timesheets');
    expect(READONLY_REST_COLLECTION_NAMES).not.toContain('rd_ipd_issues');
    expect(app._aclRules.filter((r: any) => r.resource === 'rd_ipd_issues')).toHaveLength(0);
    for (const colName of READONLY_REST_COLLECTION_NAMES) {
      const matchingRules = app._aclRules.filter((r: any) => r.resource === colName);
      expect(matchingRules.length).toBeGreaterThanOrEqual(1);
      for (const rule of matchingRules) {
        expect(rule.condition).toBe('loggedIn');
        expect(rule.actions).toEqual(['list', 'get']);
        expect(rule.actions).not.toContain('create');
        expect(rule.actions).not.toContain('update');
        expect(rule.actions).not.toContain('destroy');
      }
    }
    const timesheetRestRules = app._aclRules.filter((r: any) => r.resource === 'rd_ipd_timesheets');
    expect(timesheetRestRules).toHaveLength(0);

    // Verify PMO Pre-Review V2.0 seed populated idempotently (8 gates / 56 deliverables / 99 criteria / 9 vetoes / 9 guardrails)
    const tplRes = await app.invokeAction('ipdTemplates');
    expect(tplRes.status).toBe(200);
    expect(tplRes.body.templates).toHaveLength(2);
    expect(tplRes.body.defaultTemplateKey).toBe('ipd_product_dev_flow_20260923');
    const newTpl = tplRes.body.templates.find((t: any) => t.templateKey === 'ipd_product_dev_flow_20260923');
    expect(newTpl.nodes).toHaveLength(148);
    expect(newTpl.deliverables).toHaveLength(193);
    const tpl = tplRes.body.templates.find((t: any) => t.templateKey === 'pdp_demo_v1');
    expect(tpl.deliverables).toHaveLength(64);
    expect(tpl.criteria).toHaveLength(104);
    expect(tpl.criteria.filter((c: any) => c.isVeto)).toHaveLength(16);
    expect(tpl.guardrails).toHaveLength(16);
  });

  it('P0-3: hot-upgrade creates all 28 missing Postgres tables non-destructively (15 via col.sync + 13 Wave 3 via idempotent DDL), runs ALTER TABLE IF EXISTS, and is 100% idempotent on repeat restart', async () => {
    // Simulate live v2.2.64 Postgres DB containing the 19 legacy tables and MISSING all 28 newer native tables
    const legacy19 = new Set(RD_WORKBENCH_COLLECTION_NAMES.slice(0, 19));
    const wave1And2Fifteen = RD_WORKBENCH_COLLECTION_NAMES.slice(19, 34);
    const wave3Thirteen = RD_WORKBENCH_COLLECTION_NAMES.slice(34, 47);
    const wave4TwentySix = RD_WORKBENCH_COLLECTION_NAMES.slice(47, 73);
    expect(wave1And2Fifteen).toHaveLength(15);
    expect(wave3Thirteen).toHaveLength(13);
    expect(wave4TwentySix).toHaveLength(26);

    const pgDb = createWiringMockDb('postgres', legacy19);
    const pgApp = createWiringMockApp(pgDb);
    const pgPlugin = new PluginRdWorkbenchServer(pgApp as any);
    await pgPlugin.load();
    await pgPlugin.afterStart();

    // All 15 Wave 1+2 missing tables created via col.sync({ force: false, alter: false })
    expect(pgDb._syncedCollections.map((c: any) => c.name)).toEqual(
      expect.arrayContaining(wave1And2Fifteen),
    );
    expect(pgDb._syncedCollections).toHaveLength(15);
    // All 13 Wave 3 tables created via idempotent CREATE TABLE IF NOT EXISTS DDL
    for (const w3Table of wave3Thirteen) {
      expect(
        pgDb._executedSqls.some((s: string) => s.includes(`CREATE TABLE IF NOT EXISTS "${w3Table}"`)),
      ).toBe(true);
    }
    for (const item of pgDb._syncedCollections) {
      expect(item.options).toEqual({ force: false, alter: false });
      expect(legacy19.has(item.name)).toBe(true); // now registered as existing in pgTables
    }

    // All additive column migrations use ALTER TABLE IF EXISTS
    expect(
      pgDb._executedSqls.some((s: string) =>
        s.includes('ALTER TABLE IF EXISTS rd_projects ADD COLUMN IF NOT EXISTS source'),
      ),
    ).toBe(true);
    expect(
      pgDb._executedSqls.some((s: string) =>
        s.includes('ALTER TABLE IF EXISTS rd_workflow_nodes ADD COLUMN IF NOT EXISTS lock_version'),
      ),
    ).toBe(true);
    expect(
      pgDb._executedSqls.some((s: string) =>
        s.includes('ALTER TABLE IF EXISTS rd_plm_files ADD COLUMN IF NOT EXISTS drawing_package_id'),
      ),
    ).toBe(true);
    expect(
      pgDb._executedSqls.some((s: string) =>
        s.includes(
          'ALTER TABLE IF EXISTS rd_plm_files ADD COLUMN IF NOT EXISTS signoff_locked BOOLEAN NOT NULL DEFAULT FALSE',
        ),
      ),
    ).toBe(true);
    expect(
      pgDb._executedSqls.some((s: string) =>
        s.includes('ALTER TABLE IF EXISTS rd_plm_files ALTER COLUMN signoff_locked SET DEFAULT FALSE'),
      ),
    ).toBe(true);
    expect(
      pgDb._executedSqls.some((s: string) =>
        s.includes("UPDATE rd_plm_files SET signoff_locked = FALSE WHERE (drawing_package_id IS NULL OR drawing_package_id = '') AND signoff_locked = TRUE"),
      ),
    ).toBe(true);

    // Second restart / upgrade(): zero tables re-synced (100% idempotent)
    const syncedBefore = pgDb._syncedCollections.length;
    await pgPlugin.upgrade();
    expect(pgDb._syncedCollections.length).toBe(syncedBefore);
  });

  it('wires full Native IPD Engine flow (create -> detail -> node update -> comment -> TR evaluate -> Feishu card preview & fail-closed callback)', async () => {
    const createRes = await app.invokeAction('ipdProjectCreate', {
      user: { id: 'u-pdt-1', nickname: 'PDT经理', roles: ['pdt_manager'] },
      body: {
        name: 'UNIT8337 新一代光测仪原生项目',
        lineName: '光测产品线',
        grade: 'A',
        templateKey: 'pdp_demo_v1',
        plannedReleaseDate: '2027-06-30',
      },
    });
    expect(createRes.status).toBe(201);
    const projectId = createRes.body.project.workItemId;
    expect(projectId).toMatch(/^NAT-/);
    expect(createRes.body.checklistItemCount).toBeGreaterThan(80);

    const snapRes = await app.invokeAction('snapshot');
    expect(snapRes.status).toBe(200);
    const nativeProj = snapRes.body.projects.find((p: any) => p.id === projectId);
    expect(nativeProj).toBeTruthy();
    expect(nativeProj.source).toBe('native');
    expect(snapRes.body.workflows[projectId]).toBeTruthy();

    const detailRes = await app.invokeAction('ipdProjectDetail', {
      query: { projectId },
    });
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.project.workItemId).toBe(projectId);
    const firstNode = detailRes.body.nodes.find((n: any) => n.nodeKey === 'charter_biz_brief');
    expect(firstNode).toBeTruthy();

    const updRes = await app.invokeAction('ipdNodeUpdate', {
      user: { id: 'u-pmo-1', nickname: 'PMO', roles: ['rd_pmo'] },
      body: {
        projectId,
        nodeKey: 'charter_biz_brief',
        expectedLockVersion: firstNode.lockVersion,
        plannedEnd: '2027-01-15',
      },
    });
    expect(updRes.status).toBe(200);
    expect(updRes.body.node.lockVersion).toBe(2);

    const commentRes = await app.invokeAction('ipdCommentCreate', {
      user: { id: 'u-pmo-1', nickname: 'PMO', roles: ['rd_pmo'] },
      body: {
        projectId,
        nodeKey: 'charter_biz_brief',
        body: '已完成市场容量复核，请准备立项预评审',
        mentionRoles: ['产品经理'],
      },
    });
    expect(commentRes.status).toBe(201);

    const trRes = await app.invokeAction('ipdTrEvaluate', {
      query: { projectId, nodeKey: 'gate_charter' },
    });
    expect(trRes.status).toBe(200);
    expect(trRes.body.canPass).toBe(false);
    expect(trRes.body.blockers.length).toBeGreaterThan(0);

    const previewRes = await app.invokeAction('ipdFeishuCardPreview', {
      query: { projectId, nodeKey: 'gate_charter', cardKind: 'tr_review' },
    });
    expect(previewRes.status).toBe(200);
    expect(previewRes.body.card.schema).toBe('2.0');

    const sendAnon = await app.invokeAction('ipdFeishuCardSend', { user: null });
    expect(sendAnon.status).toBe(401);
    const cbFailClosed = await app.invokeAction('ipdFeishuCardCallback', { user: null, body: {} });
    expect(cbFailClosed.status).toBe(401);
  });

  it('wires IPD-Ops actions with REAL PLM ECR escalation hook and enforces PR #31 P2 fixes (required lockVersion + retry outside tx)', async () => {
    await db.getCollection('rd_projects').model.create({
      work_item_id: 'PRJ-UNIT8337', project_members: ['测试负责人'],
    });
    expect(IpdTimesheetUpdateSchema.safeParse({ hours: 6 }).success).toBe(false);
    expect(IpdTimesheetUpdateSchema.safeParse({ hours: 6, lockVersion: 1 }).success).toBe(true);

    const tasksCol = db.getCollection('rd_ipd_tasks');
    const origCreate = tasksCol.model.create.bind(tasksCol.model);
    let injectedConflict = false;
    tasksCol.model.create = async (values: any) => {
      if (!injectedConflict) {
        injectedConflict = true;
        const err: any = new Error('duplicate key value violates unique constraint');
        err.code = '23505';
        throw err;
      }
      return origCreate(values);
    };
    const txBefore = db._getTxCount();
    const createdTask = await createIpdTask(
      db,
      { projectId: 'PRJ-RETRY-01', title: '事务外冲突重试任务' },
      { userId: 'u-hw-1', name: '硬件工程师' },
    );
    expect(createdTask.taskCode).toMatch(/^TSK-/);
    expect(db._getTxCount()).toBeGreaterThanOrEqual(txBefore + 2);
    tasksCol.model.create = origCreate;

    const issueRes = await app.invokeAction('ipdIssuesCreate', {
      user: { id: 'u-qa-1', nickname: '测试负责人', roles: ['qa_lead'] },
      body: {
        projectId: 'PRJ-UNIT8337',
        productCode: 'FERT-UNIT8337',
        sourceType: 'hardware_dvt',
        severity: 'S1',
        title: 'DVT 高低温跌落外壳卡扣微裂纹',
        rootCause: '壁厚局部偏薄',
      },
    });
    expect(issueRes.status).toBe(201);

    const escRes = await app.invokeAction('ipdIssuesEscalateEcr', {
      user: { id: 'u-qa-1', nickname: '测试负责人', roles: ['qa_lead'] },
      query: { id: String(issueRes.body.id) },
      body: { id: issueRes.body.id, lockVersion: 1, note: '需结构改模加固' },
    });
    expect(escRes.status).toBe(200);
    expect(escRes.body.ecrNo).toMatch(/^ECR-\d{4}-\d{4}$/);
    expect(escRes.body.issue.linkedEcrNo).toBe(escRes.body.ecrNo);

    const ecrsRes = await app.invokeAction('plmEcrs');
    expect(ecrsRes.status).toBe(200);
    expect(ecrsRes.body.items.some((e: any) => e.ecrNo === escRes.body.ecrNo)).toBe(true);
  });

  it('wires Drawing Packages end-to-end (create -> attach PDF -> sign-before-download 403 -> signoff -> vector red-stamp release -> binary PDF download)', async () => {
    const owner = { id: 'u-me-1', nickname: '结构工程师', roles: ['rd_engineer'] };
    const reviewer = { id: 'u-qa-2', nickname: '工艺审核', roles: ['doc_control'] };
    const outsider = { id: 'u-other-9', nickname: '外协观察员', roles: ['member'] };

    db._rolesUsers.push({ userId: owner.id, roleName: 'rd_engineer' },
      { userId: reviewer.id, roleName: 'doc_control' });
    const createRes = await app.invokeAction('drawingPkgCreate', {
      user: owner,
      body: {
        package_code: 'PKG-UNIT5757-V01',
        product_code: 'UNIT5757',
        product_name: '示例控制单元',
        package_name: 'UNIT5757 试产结构图纸包',
        version: 'V0.1',
        sign_before_download: true,
      },
    });
    expect(createRes.status).toBe(201);

    const pdfDoc = await PDFDocument.create();
    pdfDoc.addPage([400, 300]);
    const pdfBytes = await pdfDoc.save();
    const pdfBase64 = Buffer.from(pdfBytes).toString('base64');

    // P1-2: Upload real PDF bytes via drawingPkgAttachFile (no manual writeFileSync!)
    const attachRes = await app.invokeAction('drawingPkgAttachFile', {
      user: owner,
      body: {
        package_code: 'PKG-UNIT5757-V01',
        file_id: 'DRW-HOUSING-01',
        file_name: 'UNIT5757-Housing.pdf',
        craft_subfolder: '压铸件',
        drawing_no: 'CS-5620-001',
        content_base64: pdfBase64,
      },
    });
    expect(attachRes.status).toBe(201);
    expect(attachRes.body.size_bytes).toBe(pdfBytes.byteLength);
    expect(attachRes.body.sha256).toMatch(/^[0-9a-f]{64}$/);

    // P0-1: Both drawingPkgDownload AND generic plmVaultDownload MUST 403 before signoff!
    const lockedDl = await app.invokeAction('drawingPkgDownload', {
      user: outsider,
      query: { package_code: 'PKG-UNIT5757-V01', file_id: 'DRW-HOUSING-01' },
    });
    expect(lockedDl.status).toBe(403);
    expect(lockedDl.body.code).toBe('SIGNOFF_REQUIRED_BEFORE_DOWNLOAD');

    const vaultBypassDl = await app.invokeAction('plmVaultDownload', {
      user: outsider,
      query: { fileId: 'DRW-HOUSING-01' },
    });
    expect(vaultBypassDl.status).toBe(403);
    expect(vaultBypassDl.body.code).toBe('SIGNOFF_REQUIRED_BEFORE_DOWNLOAD');

    // P0-1: Generic plmVaultRelease MUST NOT bypass drawing package signoff workflow!
    const vaultBypassRelease = await app.invokeAction('plmVaultRelease', {
      user: reviewer,
      body: { fileId: 'DRW-HOUSING-01', action: 'release' },
    });
    expect(vaultBypassRelease.status).toBe(409);
    expect(vaultBypassRelease.body.code).toBe('DRAWING_PACKAGE_GOVERNED_FILE');

    const subRes = await app.invokeAction('drawingPkgSubmitSignoff', {
      user: owner,
      body: {
        package_code: 'PKG-UNIT5757-V01',
        signers: [{ signer_role: '工艺审核', signer_user_id: 'u-qa-2', signer_name: '工艺审核' }],
      },
    });
    expect(subRes.status).toBe(200);

    const decideRes = await app.invokeAction('drawingPkgDecideSignoff', {
      user: reviewer,
      body: { package_code: 'PKG-UNIT5757-V01', decision: 'approved', comment: '尺寸公差核验通过' },
    });
    expect(decideRes.status).toBe(200);
    expect(decideRes.body.package.status).toBe('approved');

    const releaseRes = await app.invokeAction('drawingPkgRelease', {
      user: owner,
      body: { package_code: 'PKG-UNIT5757-V01' },
    });
    expect(releaseRes.status).toBe(200);
    expect(releaseRes.body.package.status).toBe('released');
    expect(releaseRes.body.stamped_files).toHaveLength(1);
    expect(releaseRes.body.stamped_files[0].stamp_level).toBe('trial');

    const dlRes = await app.invokeAction('drawingPkgDownload', {
      user: outsider,
      query: { package_code: 'PKG-UNIT5757-V01', file_id: 'DRW-HOUSING-01' },
    });
    expect(dlRes.status).toBe(200);
    expect(dlRes.headers['Content-Type']).toBe('application/pdf');
    expect(dlRes.headers['X-Content-Type-Options']).toBe('nosniff');
    expect(dlRes.headers['X-Drawing-Package']).toBe('PKG-UNIT5757-V01');
    expect(dlRes.headers['X-Stamp-Level']).toBe('trial');
    expect(Number(dlRes.headers['Content-Length'])).toBeGreaterThan(pdfBytes.byteLength);

    // Fully consume streamed PDF response & verify real stamped PDF magic header
    const chunks: Buffer[] = [];
    if (Buffer.isBuffer(dlRes.rawBody)) {
      chunks.push(dlRes.rawBody);
    } else if (dlRes.rawBody && typeof dlRes.rawBody[Symbol.asyncIterator] === 'function') {
      for await (const chunk of dlRes.rawBody) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
    }
    const streamedPdf = Buffer.concat(chunks);
    expect(streamedPdf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(streamedPdf.byteLength).toBe(Number(dlRes.headers['Content-Length']));
  });

  it('extracts Planning Center companyCbbs / data.companyCbbs / company_cbbs / cbbs / kind=cbb and merges into CBB Shelf', async () => {
    const { bundle } = buildPlanningBundleFromMcp(
      [
        {
          view: 'imaging',
          payload: {
            revision: 7,
            data: {
              companyCbbs: [
                {
                  id: 'CBB-SAP-5016000001',
                  name: '通用铝合金声腔前壳',
                  status: '现有',
                  linkedPlatforms: ['V2-成像平台'],
                },
              ],
            },
            company_cbbs: [
              { id: 'CBB-SAP-5013000002', name: '128 路数字麦克风阵 PCBA', status: '现有' },
            ],
            cbbs: [{ id: 'CBB-PLAN-003', name: '通用防爆电源模块', status: '规划中' }],
            nodes: [{ id: 'CBB-PLAN-004', kind: 'cbb', name: '声学传感器校准接口' }],
          },
        },
      ],
      [],
    );

    expect(bundle.cbbs).toHaveLength(4);
    expect(bundle.cbbs?.map((c) => c.id)).toEqual(
      expect.arrayContaining([
        'CBB-SAP-5016000001',
        'CBB-SAP-5013000002',
        'CBB-PLAN-003',
        'CBB-PLAN-004',
      ]),
    );

    const shelf = await getCbbShelf(db, { forceRefresh: true, planningBundle: bundle });
    expect(shelf.summary.planningCbbCount).toBe(4);
    expect(shelf.items.some((i) => i.planningCbbId === 'CBB-SAP-5016000001')).toBe(true);
    expect(shelf.items.some((i) => i.planningCbbId === 'CBB-SAP-5013000002')).toBe(true);
  });

  it('P1-3, P1-5, P2-1, P2-2 & P2-3: protects native projects from Meegle workflow_patch/refresh, bridges model code to SAP code in PLM binding, serializes concurrent ECR escalations & preserves 4xx PlmServiceError, filters tailored-out nodes & synthesizes native roadmap/hubSummary', async () => {
    // Seed rd_plm_parts mapping model code UNIT8261 -> SAP 5010001735 + baseline + files
    await db.getCollection('rd_plm_parts').model.create({
      sap_code: '5010001735',
      name: 'UNIT8261 工业光学成像仪整机',
      rev: 'A.1',
      tool: 'SolidWorks',
      lifecycle: '已发布',
    });
    await db.getCollection('rd_plm_bom_baselines').model.create({
      baseline_no: 'BL-UNIT8261-DVT-01',
      material: '5010001735',
      product_id: 'UNIT8261',
      name: 'UNIT8261 DVT 冻结基线',
      stage_tag: 'DVT',
      snapshot_json: [],
    });
    await db.getCollection('rd_plm_files').model.create({
      file_id: 'VLT-5010001735-01',
      sap_code: '5010001735',
      file_name: 'UNIT8261-Enclosure.step',
      file_category: 'step_3d',
      version: 'A.1',
      lifecycle: '已发布',
      storage_key: 'seed/demo.step',
    });
    await db.getCollection('rd_plm_files').model.create({
      file_id: 'VLT-UNRELATED-99',
      sap_code: '5011999999',
      file_name: 'OTHER-Product.step',
      file_category: 'step_3d',
      version: 'A.1',
      lifecycle: '已发布',
      storage_key: 'seed/other.step',
    });

    const createRes = await app.invokeAction('ipdProjectCreate', {
      user: { id: 'u-pdt-1', nickname: 'PDT经理', roles: ['pdt_manager'] },
      body: {
        name: 'UNIT8261 光测仪二代',
        lineName: '便携仪器',
        grade: 'B',
        templateKey: 'pdp_demo_v1',
        planningProductCode: 'UNIT8261',
        plannedReleaseDate: '2027-08-15',
        tailoredOutNodeKeys: ['verify_3'],
      },
    });
    expect(createRes.status).toBe(201);
    const projectId = createRes.body.project.workItemId;

    // P1-3: workflow_patch & enqueueProjectRefresh MUST reject native IPD projects and leave nodes untouched
    const nodesBefore = await db
      .getCollection('rd_workflow_nodes')
      .model.count({ where: { project_work_item_id: projectId } });
    await expect(
      syncMeegleToDb(db, {
        mode: 'workflow_patch',
        fetchedAt: new Date().toISOString(),
        workItemId: projectId,
        workflow: { stages: ['立项'], nodes: [] },
      }),
    ).rejects.toMatchObject({ code: 'NATIVE_PROJECT_PROTECTED', status: 409 });
    await expect(enqueueProjectRefresh(db, projectId, 'tester')).rejects.toMatchObject({
      code: 'NATIVE_PROJECT_PROTECTED',
      status: 409,
    });
    const nodesAfter = await db
      .getCollection('rd_workflow_nodes')
      .model.count({ where: { project_work_item_id: projectId } });
    expect(nodesAfter).toBe(nodesBefore);

    // P1-5: ipdProjectDetail filters availableArtifacts strictly to UNIT8261 / 5010001735 with previewStatus=pass
    const detailRes = await app.invokeAction('ipdProjectDetail', { query: { projectId } });
    expect(detailRes.status).toBe(200);
    const availIds = detailRes.body.availableArtifacts.map((a: any) => a.artifactRefId);
    expect(availIds).toContain('BL-UNIT8261-DVT-01');
    expect(availIds).toContain('VLT-5010001735-01');
    expect(availIds).not.toContain('VLT-UNRELATED-99');
    const blCandidate = detailRes.body.availableArtifacts.find(
      (a: any) => a.artifactRefId === 'BL-UNIT8261-DVT-01',
    );
    expect(blCandidate.previewStatus).toBe('pass');

    // P1-5: Binding SAP-code baseline to model-code UNIT8261 project succeeds; unrelated SAP file fails 409
    const tr5Node = detailRes.body.nodes.find((n: any) => n.nodeKey === 'gate_tr5');
    const bindOk = await app.invokeAction('ipdDeliverableBind', {
      user: { id: 'u-pdt-1', nickname: 'PDT经理', roles: ['pdt_manager'] },
      body: {
        projectId,
        nodeKey: tr5Node.nodeKey,
        deliverableName: 'DVT 冻结 EBOM',
        artifactKind: 'ebom_baseline',
        artifactRefId: 'BL-UNIT8261-DVT-01',
        autoCheckRule: 'ebom_frozen',
        isRequired: true,
      },
    });
    expect(bindOk.status).toBe(200);

    const bindBad = await app.invokeAction('ipdDeliverableBind', {
      user: { id: 'u-pdt-1', nickname: 'PDT经理', roles: ['pdt_manager'] },
      body: {
        projectId,
        nodeKey: tr5Node.nodeKey,
        deliverableName: '无关产品3D',
        artifactKind: 'vault_file_3d',
        artifactRefId: 'VLT-UNRELATED-99',
        isRequired: true,
      },
    });
    expect(bindBad.status).toBe(409);
    expect(bindBad.body.code).toBe('ARTIFACT_NOT_ELIGIBLE');

    // P2-2 & P2-3: buildSnapshotFromDb filters out is_tailored_out nodes, synthesizes roadmap, and hubSummary counts native PDP
    const nodeRead = vi.spyOn(db.getCollection('rd_workflow_nodes')!.model, 'findAll');
    const compact = await buildSnapshotFromDb(db, Date.now(), 'projects');
    expect(nodeRead).not.toHaveBeenCalled();
    nodeRead.mockRestore();
    expect(compact.workflows).toEqual({});
    expect(compact.roadmap).toEqual([]);
    const snap = await buildSnapshotFromDb(db);
    expect(compact.projects.map(({ id, n }) => [id, n])).toEqual(snap.projects.map(({ id, n }) => [id, n]));
    expect(JSON.stringify(compact).length).toBeLessThan(JSON.stringify(snap).length);
    expect(snap.workflows[projectId]?.nodes.some((n) => n.k === 'verify_3')).toBe(false);
    expect(snap.roadmap.some((r) => r.id === projectId && r.ln === '便携仪器')).toBe(true);
    const hub = buildZeroPiiHubSummary(snap, 'https://example.org');
    expect(hub.formalPdpInProgress).toBeGreaterThanOrEqual(1);

    // P2-1: Concurrent ipdIssuesEscalateEcr serializes ECR numbers cleanly AND 4xx PlmServiceError is preserved (not 500)
    await db.getCollection('rd_projects').model.update(
      { project_members: ['测试负责人'] }, { where: { work_item_id: projectId } },
    );
    const i1 = await app.invokeAction('ipdIssuesCreate', {
      user: { id: 'u-qa-1', nickname: '测试负责人', roles: ['qa_lead'] },
      body: {
        projectId,
        productCode: '5010001735',
        sourceType: 'hardware_dvt',
        severity: 'S1',
        title: '外壳密封圈尺寸公差偏大',
      },
    });
    expect(i1.status).toBe(201);
    const i2 = await app.invokeAction('ipdIssuesCreate', {
      user: { id: 'u-qa-1', nickname: '测试负责人', roles: ['qa_lead'] },
      body: {
        projectId,
        productCode: '5010001735',
        sourceType: 'hardware_dvt',
        severity: 'S1',
        title: '按键防水硅胶回弹不足',
      },
    });
    expect(i2.status).toBe(201);
    const [e1, e2] = await Promise.all([
      app.invokeAction('ipdIssuesEscalateEcr', {
        user: { id: 'u-qa-1', nickname: '测试负责人', roles: ['qa_lead'] },
        query: { id: String(i1.body.id) },
        body: { id: i1.body.id, lockVersion: 1 },
      }),
      app.invokeAction('ipdIssuesEscalateEcr', {
        user: { id: 'u-qa-1', nickname: '测试负责人', roles: ['qa_lead'] },
        query: { id: String(i2.body.id) },
        body: { id: i2.body.id, lockVersion: 1 },
      }),
    ]);
    expect(e1.status).toBe(200);
    expect(e2.status).toBe(200);
    expect(e1.body.ecrNo).not.toBe(e2.body.ecrNo);

    // Verify 4xx PlmServiceError thrown inside createEcrHook propagates as 422 (NEVER swallowed into 500!)
    const i3 = await app.invokeAction('ipdIssuesCreate', {
      user: { id: 'u-qa-1', nickname: '测试负责人', roles: ['qa_lead'] },
      body: {
        projectId,
        sourceType: 'hardware_dvt',
        severity: 'S2',
        title: '验证 PlmServiceError 4xx 透传',
      },
    });
    expect(i3.status).toBe(201);
    const customOpsActions = createIpdOpsActions(db as any, {
      createEcrHook: async () => {
        throw new PlmServiceError('INVALID_ECR_MATERIAL', 422, '目标料号未归档');
      },
    });
    const fakeCtx: any = {
      db,
      status: 200,
      body: undefined,
      headers: {},
      state: { currentUser: { id: 'u-qa-1', nickname: '测试负责人', roles: ['qa_lead'] } },
      request: {
        query: { id: String(i3.body.id) },
        body: { id: i3.body.id, lockVersion: 1 },
        headers: {},
      },
      action: { params: { id: String(i3.body.id), values: { id: i3.body.id, lockVersion: 1 } } },
    };
    await customOpsActions.ipdIssuesEscalateEcr!(fakeCtx, async () => {});
    expect(fakeCtx.status).toBe(422);
    expect(fakeCtx.body?.error?.code).toBe('INVALID_ECR_MATERIAL');
  });

  it('P0-NEW-1 & P2-NEW-1: generic vault files (DEMO-3D-SAMPLE & plmVaultUpload) have signoff_locked=false and work across preview/download/release/releasePkg/IPD deliverables, while drawing-pkg files stay 403/409 locked; Postgres 27k rd_plm_parts uses parameterized pre-filter', async () => {
    // 1. Verify field defaultValue is strictly false on rd_plm_files
    const signoffField = db
      .getCollection('rd_plm_files')
      .def.fields.find((f: any) => f.name === 'signoff_locked');
    expect(signoffField?.defaultValue).toBe(false);

    // 2. Seeded DEMO-3D-SAMPLE inline 3D STEP preview works (200 OK, NOT 403!)
    const sampleDl = await app.invokeAction('plmVaultDownload', {
      user: { id: 'u-eng-1', nickname: '硬件工程师', roles: ['rd_engineer'] },
      query: { fileId: 'VLT-DEMO-3D-SAMPLE', inline: '1' },
    });
    expect(sampleDl.status).toBe(200);

    // 3. Generic plmVaultUpload -> plmVaultFiles (no locked tag) -> plmVaultDownload -> plmVaultRelease -> plmReleasePkgCreate ALL SUCCEED
    const pdfDoc = await PDFDocument.create();
    pdfDoc.addPage([300, 200]);
    const pdfBytes = await pdfDoc.save();
    const pdfBase64 = Buffer.from(pdfBytes).toString('base64');

    const upRes = await app.invokeAction('plmVaultUpload', {
      user: { id: 'u-eng-1', nickname: '硬件工程师', roles: ['rd_engineer'] },
      body: {
        sapCode: '5010001735',
        fileName: 'UNIT8261-Schematic-RevA.pdf',
        fileCategory: 'pdf_2d',
        cadTool: 'Altium',
        version: 'A.1',
        contentBase64: pdfBase64,
      },
    });
    expect(upRes.status).toBe(201);
    const genericFileId = upRes.body.file.fileId;

    const listRes = await app.invokeAction('plmVaultFiles', {
      query: { sapCode: '5010001735' },
    });
    expect(listRes.status).toBe(200);
    const listedGeneric = listRes.body.items.find((f: any) => f.fileId === genericFileId);
    expect(listedGeneric).toBeTruthy();
    expect(listedGeneric.note).not.toContain('先签后下锁定');

    const dlGeneric = await app.invokeAction('plmVaultDownload', {
      user: { id: 'u-eng-2', nickname: '结构工程师', roles: ['rd_engineer'] },
      query: { fileId: genericFileId },
    });
    expect(dlGeneric.status).toBe(200);

    const relGeneric = await app.invokeAction('plmVaultRelease', {
      user: { id: 'u-eng-2', nickname: '结构工程师', roles: ['rd_engineer'] },
      body: { fileId: genericFileId, action: 'release', note: '归档发布' },
    });
    expect(relGeneric.status).toBe(200);
    expect(relGeneric.body.file.lifecycle).toBe('已发布');

    const pkgCreateRes = await app.invokeAction('plmReleasePkgCreate', {
      user: { id: 'u-eng-2', nickname: '结构工程师', roles: ['rd_engineer'] },
      body: {
        supplierName: '示例协作方',
        fileIds: [genericFileId],
        expiresDays: 7,
        maxDownloads: 3,
      },
    });
    expect(pkgCreateRes.status).toBe(201);

    // 4. Native IPD project availableArtifacts includes the generic vault file!
    const projRes = await app.invokeAction('ipdProjectCreate', {
      user: { id: 'u-pdt-1', nickname: 'PDT经理', roles: ['pdt_manager'] },
      body: {
        name: 'UNIT8261 普通图档联调验证',
        lineName: '便携仪器',
        grade: 'A',
        templateKey: 'pdp_demo_v1',
        planningProductCode: '5010001735',
      },
    });
    expect(projRes.status).toBe(201);
    const detailRes = await app.invokeAction('ipdProjectDetail', {
      query: { projectId: projRes.body.project.workItemId },
    });
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.availableArtifacts.some((a: any) => a.artifactRefId === genericFileId)).toBe(true);

    // 5. P2-NEW-1: Postgres dialect uses parameterized pre-filtering on rd_plm_parts (NEVER full findAll!)
    const pgDb = createWiringMockDb('postgres');
    const pgApp = createWiringMockApp(pgDb);
    const pgPlugin = new PluginRdWorkbenchServer(pgApp as any);
    await pgPlugin.load();
    const partsFindAllSpy = vi.spyOn(pgDb.getCollection('rd_plm_parts').model, 'findAll');
    const origQuery = pgDb.sequelize.query.bind(pgDb.sequelize);
    pgDb.sequelize.query = async (sql: string, opts?: any) => {
      if (sql.includes('FROM rd_plm_parts')) {
        pgDb._executedSqls.push(sql);
        return [[{ sap_code: '5010001735', name: 'UNIT8261 工业光学成像仪', used_in_json: [] }], {}];
      }
      return origQuery(sql, opts);
    };
    const resolvedCodes = await resolveProjectEligibleMaterialCodes(pgDb as any, 'UNIT8261');
    expect(partsFindAllSpy).not.toHaveBeenCalled();
    expect(resolvedCodes.has('UNIT8261')).toBe(true);
    expect(resolvedCodes.has('5010001735')).toBe(true);
    expect(
      pgDb._executedSqls.some(
        (s: string) => s.includes('FROM rd_plm_parts') && s.includes('LIMIT 200'),
      ),
    ).toBe(true);
  });
});
