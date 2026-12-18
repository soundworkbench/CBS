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

import { applyIpdAdditiveSchemaMigration } from '../src/server/ipd/collections';
import { ensureIpdOpsWave2aSchema } from '../src/server/ipd-ops/collections';
import { syncMeegleWorkItemsToDb } from '../src/server/ipd-ops/meegle-workitems-sync-service';
import { PluginRdWorkbenchServer } from '../src/server/plugin';
import { buildSnapshotFromDb, completeRefreshJob, enqueueProjectRefresh, syncMeegleToDb } from '../src/server/rd-service';
import { projectRows } from '../src/client/components/projectModel';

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

function createHarness() {
  const tables = new Map<string, Array<Record<string, any>>>();
  const collections = new Map<string, any>();
  const rolesUsers: Array<{ userId: string | number; roleName: string }> = [];
  let seqId = 1;

  const ensure = (name: string) => {
    if (!tables.has(name)) tables.set(name, []);
    return tables.get(name)!;
  };

  function makeModel(name: string) {
    const wrap = (row: Record<string, any>) => ({
      ...row,
      toJSON: () => structuredClone(row),
    });
    return {
      async findAll(opts: Record<string, any> = {}) {
        const list =
          name === 'rolesUsers'
            ? rolesUsers.filter((r) => matchesWhere(r, opts.where))
            : ensure(name).filter((r) => matchesWhere(r, opts.where));
        return list.map((r) => (opts.raw ? structuredClone(r) : wrap(r)));
      },
      async findOne(opts: Record<string, any> = {}) {
        const hit = ensure(name).find((r) => matchesWhere(r, opts.where));
        return hit ? wrap(hit) : null;
      },
      async count(opts: Record<string, any> = {}) {
        return ensure(name).filter((r) => matchesWhere(r, opts.where)).length;
      },
      async create(values: Record<string, any>) {
        const now = new Date('2026-12-16T00:00:00.000Z');
        const row = {
          id: values.id ?? seqId++,
          ...structuredClone(values),
          created_at: values.created_at ?? now,
          updated_at: values.updated_at ?? now,
        };
        ensure(name).push(row);
        return wrap(row);
      },
      async bulkCreate(rows: Array<Record<string, any>>) {
        const out = [];
        for (const r of rows) out.push(await this.create(r));
        return out;
      },
      async update(values: Record<string, any>, opts: Record<string, any> = {}) {
        let affected = 0;
        for (const row of ensure(name)) {
          if (matchesWhere(row, opts.where)) {
            Object.assign(row, structuredClone(values));
            affected += 1;
          }
        }
        return [affected];
      },
      async destroy(opts: Record<string, any> = {}) {
        const list = ensure(name);
        const kept = list.filter((r) => !matchesWhere(r, opts.where));
        const removed = list.length - kept.length;
        tables.set(name, kept);
        return removed;
      },
    };
  }

  const db: any = {
    sequelize: {
      getDialect: () => 'sqlite',
      async transaction(fn: (tx: unknown) => Promise<any>) {
        return fn({ LOCK: { UPDATE: 'UPDATE' } });
      },
    },
    collection(def: any) {
      const col = {
        name: def.name,
        def: { ...def, fields: [...(def.fields ?? [])] },
        model: makeModel(def.name),
        hasField(fieldName: string) {
          return this.def.fields.some((f: any) => f.name === fieldName);
        },
        setField(fieldName: string, fieldDef: any) {
          if (!this.hasField(fieldName)) this.def.fields.push({ ...fieldDef, name: fieldName });
        },
      };
      collections.set(def.name, col);
      return col;
    },
    getCollection(name: string) {
      if (name === 'rolesUsers') {
        return { name, model: makeModel('rolesUsers') };
      }
      return collections.get(name);
    },
    getRepository(name: string) {
      if (name === 'rolesUsers') {
        return {
          async find({ filter }: any = {}) {
            return rolesUsers.filter((r) => matchesWhere(r, filter));
          },
        };
      }
      return null;
    },
  };

  let registeredActions: Record<string, any> = {};
  const app: any = {
    db,
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    resourcer: {
      define(def: { name: string; actions: Record<string, any> }) {
        if (def.name === 'rdWorkbench') registeredActions = def.actions;
      },
    },
    acl: { allow: vi.fn() },
    on: vi.fn(),
  };

  const invokeAction = async (
    name: string,
    opts: {
      method?: string;
      user?: { id: number | string; nickname?: string; roles?: string[] };
      currentRole?: string;
      headers?: Record<string, string>;
      query?: Record<string, string>;
      body?: Record<string, unknown>;
    } = {},
  ) => {
    const handler = registeredActions[name];
    if (!handler) throw new Error(`Action ${name} not registered`);
    const ctx: any = {
      db,
      request: {
        method: opts.method ?? 'GET',
        headers: opts.headers ?? {},
        query: opts.query ?? {},
        body: opts.body ?? {},
      },
      headers: opts.headers ?? {},
      action: { params: { ...(opts.query ?? {}), values: opts.body ?? {} } },
      state: {
        currentUser: opts.user,
        currentRole: opts.currentRole ?? opts.user?.roles?.[0],
        currentRoles: opts.user?.roles,
      },
      status: 200,
      body: undefined,
    };
    await handler(ctx, async () => {});
    const unwrapped =
      ctx.body && typeof ctx.body === 'object' && 'data' in ctx.body && ctx.body.data !== undefined
        ? ctx.body.data
        : ctx.body;
    return { status: ctx.status as number, body: unwrapped, raw: ctx.body };
  };

  return { db, app, rolesUsers, invokeAction };
}

describe('Meegle project manager mapping', () => {
  const project = {
    id: 'MG-A', n: '示例项目', tpl: '产品开发流程', st: '开发', fin: 0, ln: '示例线', lv: '产品线级',
    rt: 0, up: '2026-12-16', tst: 0, hasWf: 0, ws: null, rel: null, od: 0, owner: '创建者',
  };
  const fetchedAt = '2026-12-16T01:00:00Z';
  const workflow = { stages: ['开发'], nodes: [] };
  const full = (role_owners?: unknown) => ({
    mode: 'full', fetchedAt, projects: [{ ...project, role_owners }], roadmap: [], workflows: {},
  });
  function setup() {
    const { db } = createHarness();
    const projects = db.collection({ name: 'rd_projects' }).model;
    db.collection({ name: 'rd_workflow_nodes' });
    db.collection({ name: 'rd_refresh_requests' });
    return { db, projects };
  }

  it('preserves locally edited project members during subsequent full and workflow syncs', async () => {
    const { db, projects } = setup();
    const remote = { ...project, project_members: ['成员甲'] };
    await syncMeegleToDb(db, { ...full(), projects: [remote] });
    expect((await projects.findOne()).project_members).toEqual(['成员甲']);
    await projects.update({ project_members: ['成员乙'], local_edited_fields: ['project_members'] },
      { where: { work_item_id: project.id } });
    await syncMeegleToDb(db, { ...full(), projects: [remote] });
    await syncMeegleToDb(db, { mode: 'workflow_patch', fetchedAt, workItemId: project.id, workflow, projectPatch: remote });
    const current = await projects.findOne();
    expect(current.project_members).toEqual(['成员乙']);
    expect(current.raw_json.project.projectMembers).toEqual(['成员乙']);
  });

  it('resolves review dates per project across synced WBS and workflow in all snapshot views', async () => {
    const { db, projects } = setup();
    const nodes = db.getCollection('rd_workflow_nodes').model;
    const tasks = db.collection({ name: 'rd_ipd_tasks' }).model;
    for (const id of ['A', 'B', 'C', 'D']) {
      await projects.create({
        work_item_id: id, source: 'meegle', status: 'open', stage: '发布',
        planned_release_date: '2021-01-01', overdue_days: 123,
        raw_json: { project: { rel: '2021-01-01' }, roadmap: { rel: '2021-01-01', od: 123 } },
      });
    }
    const gate = { stage_label: '发布', node_type: 'gate', name: 'MP 发布评审', planned_end: '2028-02-28' };
    await nodes.bulkCreate([
      { ...gate, project_work_item_id: 'A' },
      { ...gate, project_work_item_id: 'B', name: '评审', code: 'TR6·GA' },
      { ...gate, project_work_item_id: 'C', name: '样机发布评审', stage_label: '验证' },
      { ...gate, project_work_item_id: 'C', name: '发布评审', is_tailored_out: true },
      { ...gate, project_work_item_id: 'C', name: '发布评审', planned_end: null, actual_end: '2028-02-22' },
      { ...gate, project_work_item_id: 'D', name: '发布评审', planned_end: null, raw_json: { ef: '2028-03-02' } },
    ]);
    const review = { title: '发布评审', source_system: 'meegle', planned_end: '2028-02-29' };
    await tasks.bulkCreate([
      { ...review, project_id: 'A' },
      { ...review, project_id: 'B', planned_end: '2028-02-30' },
      { ...review, project_id: 'C', source_system: 'native' },
      { ...review, project_id: 'C', status: 'cancelled' },
    ]);
    const midnight = Date.parse('2028-02-29T16:00:00Z');
    expect((await buildSnapshotFromDb(db, midnight - 1)).projects[0]).toMatchObject({ rel: '2028-02-29', od: 0 });
    const expected = [
      { id: 'A', rel: '2028-02-29', od: 1 }, { id: 'B', rel: '2028-02-28', od: 2 },
      { id: 'C', rel: null, od: 0 }, { id: 'D', rel: '2028-03-02', od: 0 },
    ];
    for (const view of ['projects', 'roadmap', 'full'] as const) {
      const snap = await buildSnapshotFromDb(db, midnight, view);
      expect(snap.projects).toMatchObject(expected);
      if (view !== 'projects') expect(snap.roadmap).toMatchObject(expected);
      if (view !== 'full') expect(snap.workflows).toEqual({});
    }
  });

  it('keeps undated seed projects unscheduled without fetching workflow nodes or tasks', async () => {
    const { db, projects } = setup();
    await projects.create({ work_item_id: 'sample', data_source: 'seed', planned_release_date: null });
    const nodes = vi.spyOn(db.getCollection('rd_workflow_nodes').model, 'findAll');
    const tasks = vi.spyOn(db.collection({ name: 'rd_ipd_tasks' }).model, 'findAll');

    const snap = await buildSnapshotFromDb(db, Date.now(), 'projects');
    expect(snap.projects).toMatchObject([{ id: 'sample', rel: null, od: 0 }]);
    expect(nodes).not.toHaveBeenCalled();
    expect(tasks).not.toHaveBeenCalled();
  });

  it('resolves manual, current and pre-rematch release plans without reviving archived nodes', async () => {
    const { db, projects } = setup();
    const nodes = db.getCollection('rd_workflow_nodes').model;
    for (const id of ['manual', 'current', 'native', 'history', 'closed', 'pending', 'task']) {
      await projects.create({
        work_item_id: id, source: id === 'native' ? 'native' : 'meegle', status: 'open',
        project_category: id === 'closed' ? '已结项' : '进行中',
        planned_release_date: id === 'native' ? null : '2028-03-05',
        local_edited_fields: id === 'manual' ? ['planned_release_date'] : [],
        overdue_days: 99, raw_json: { roadmap: { rel: '2021-01-01', od: 99 } },
      });
    }
    const old = { node_key: 'archived::rematch::ga', archived: true, name: '发布评审',
      raw_json: { ef: '2028-02-27' } };
    const gate = { node_key: 'node_6_15', name: '推广立项（发布决策评审）', code: '6.15',
      stage_label: '发布', node_type: 'gate', planned_end: '2028-02-29' };
    await nodes.bulkCreate([
      ...['manual', 'current', 'history', 'closed', 'task'].map(project_work_item_id => ({ ...old, project_work_item_id })),
      { ...gate, project_work_item_id: 'manual' },
      { ...gate, project_work_item_id: 'current', node_key: 'gate', code: '' },
      { ...gate, project_work_item_id: 'native', name: '新关口', planned_end: '2028-02-28' },
      { ...gate, project_work_item_id: 'history', planned_end: null, actual_end: '2028-02-25' },
      { ...old, project_work_item_id: 'pending', is_tailored_out: true },
      { ...old, project_work_item_id: 'pending', node_key: 'archived::rematch::sample', name: '样机发布评审' },
    ]);
    await db.collection({ name: 'rd_ipd_tasks' }).model.create({
      project_id: 'task', source_system: 'meegle', title: 'MP 发布评审', planned_end: '2028-03-01',
    });
    const expected = [
      { id: 'manual', rel: '2028-03-05', od: 0 },
      { id: 'current', rel: '2028-02-29', od: 1 },
      { id: 'native', rel: '2028-02-28', od: 2 },
      { id: 'history', rel: '2028-02-27', od: 3 },
      { id: 'closed', rel: '2028-02-27', od: 0 },
      { id: 'pending', rel: null, od: 0 },
      { id: 'task', rel: '2028-03-01', od: 0 },
    ];
    for (const view of ['projects', 'roadmap', 'full'] as const) {
      const snap = await buildSnapshotFromDb(db, Date.parse('2028-02-29T16:00:00Z'), view);
      expect(snap.projects).toMatchObject(expected);
      expect(snap.projects.map(p => p.releaseSource)).toEqual([
        'manual', 'review', 'review', 'review', 'review', undefined, 'review',
      ]);
      if (view !== 'projects') expect(snap.roadmap).toMatchObject(expected);
      if (view === 'full') {
        expect(snap.workflows.history.nodes.map(n => n.k)).toEqual(['node_6_15']);
        expect(snap.workflows.closed).toBeUndefined();
      }
    }
  });

  it('keeps manual dates and suppresses delay on closed projects', async () => {
    const { db, projects } = setup();
    const statuses = ['done', 'archived', 'released', 'cancelled', '已完成', '已结项', '已发布', '已取消'];
    for (const status of statuses) {
      await projects.create({ work_item_id: status, status, local_edited_fields: ['planned_release_date'],
        planned_release_date: '2027-01-01', overdue_days: 90 });
    }
    await projects.create({ work_item_id: 'native', source: 'native', status: 'open',
      planned_release_date: '2027-01-01T16:30:00Z' });
    const snap = await buildSnapshotFromDb(db, Date.parse('2027-01-03T16:00:00Z'));
    expect(snap.projects).toMatchObject([
      ...statuses.map(id => ({ id, rel: '2027-01-01', od: 0 })),
      { id: 'native', rel: '2027-01-02', od: 2 },
    ]);
  });

  it('prefers resolved managers by ID or exact name and shows them without a roadmap', async () => {
    const { db, projects } = setup();
    await syncMeegleToDb(db, full([
      { role_name: '副项目经理', owners: ['旁观者'] },
      { role_id: 'role_ce644c', owners: [{ name: ' 经理甲 ' }, '经理乙'] },
      { role_name: '项目经理', owner_names: ['经理乙', ' ', '经理丙'] },
    ]));
    const owner = '经理甲、经理乙、经理丙';
    const row = await projects.findOne();
    expect(row.lpdt_role_code).toBe(owner);
    expect(row.raw_json.project.lpdtRoleCode).toBe(owner);
    expect(row.raw_json.project).not.toHaveProperty('role_owners');
    expect(row.raw_json.project).not.toHaveProperty('owner');
    const snap = await buildSnapshotFromDb(db, Date.now(), 'projects');
    expect(projectRows(snap.projects, snap.roadmap, snap.workflows)[0].owner).toBe(owner);
  });

  it('matches managers by project ID when roadmap entries arrive in reverse order', async () => {
    const { db } = setup();
    const projects = [
      { ...project, id: 'MG-0', role_owners: [{ role_id: 'role_ce644c', owners: ['经理甲'] }] },
      { ...project, id: 'MG-1', owner: null },
    ];
    const roadmap = projects.map(({ id, n, ln, lv, st, rt, rel, od, hasWf }) => ({
      id, n, sn: n, ln, lv, st, rt, rel, od, hasWf, owner: id === 'MG-0' ? '原负责人' : '经理乙',
      doing: [], pvt: null, dvt: null, dlv: null, left: null,
    })).reverse();
    await syncMeegleToDb(db, { ...full(), projects, roadmap });
    const snap = await buildSnapshotFromDb(db);
    const expected = { 'MG-0': '经理甲', 'MG-1': '经理乙' };
    expect(Object.fromEntries(snap.projects.map(p => [p.id, p.lpdtRoleCode]))).toEqual(expected);
    expect(Object.fromEntries(snap.roadmap.map(r => [r.id, r.owner]))).toEqual(expected);
  });

  it('falls back to the creator for missing, unrelated or empty manager roles', async () => {
    const { db, projects } = setup();
    for (const roles of [undefined, [], [{ role_name: '产品经理', owners: ['其他'] }],
      [{ role_id: 'role_ce644c', owners: [' '] }]]) {
      await syncMeegleToDb(db, full(roles));
      expect((await projects.findOne()).lpdt_role_code).toBe('创建者');
    }
  });

  it('maps both initial patch and refresh completion and preserves a local clear', async () => {
    const { db, projects } = setup();
    const patch = { mode: 'workflow_patch', workItemId: project.id, fetchedAt, workflow };
    await syncMeegleToDb(db, { ...patch, projectPatch: project });
    expect((await projects.findOne()).lpdt_role_code).toBe('创建者');
    const job = await enqueueProjectRefresh(db, project.id, 'test');
    const projectPatch = { ...project, role_owners: [{ role_name: '项目经理', names: ['经理丁'] }] };
    await completeRefreshJob(db, job.id, { status: 'done', workflow, projectPatch });
    await syncMeegleToDb(db, patch);
    expect((await projects.findOne()).lpdt_role_code).toBe('经理丁');
    await projects.update({ lpdt_role_code: null, local_edited_fields: ['lpdt_role_code'] });
    await syncMeegleToDb(db, { ...patch, projectPatch });
    expect(await projects.findOne()).toMatchObject({
      lpdt_role_code: null, local_edited_fields: ['lpdt_role_code'], raw_json: { project: { lpdtRoleCode: null } },
    });
    const snap = await buildSnapshotFromDb(db);
    expect(projectRows(snap.projects, [], snap.workflows)[0].owner).toBe('待分配');
  });

  it('rejects contact data and personal identifiers before writing any role data', async () => {
    const { db, projects } = setup();
    for (const person of [{ name: '示例', open_id: 'demo' }, 'ou_' + 'x'.repeat(16),
      'demo' + '@example.invalid', '13' + '0'.repeat(9)]) {
      await expect(syncMeegleToDb(db, full([{ role_name: '项目经理', owners: [person] }])))
        .rejects.toMatchObject({ code: 'PII_DETECTED' });
    }
    expect(await projects.count()).toBe(0);
  });
});

describe('Meegle Editable Projects & Tasks + Field-Level Sync Protection', () => {
  it('idempotently adds local_edited_fields/at/by columns on legacy PG16 rd_projects and rd_ipd_tasks via PGlite', async () => {
    const pg = new PGlite();
    try {
      await pg.exec(`
        CREATE TABLE rd_projects (
          id BIGSERIAL PRIMARY KEY,
          work_item_id VARCHAR(120) NOT NULL UNIQUE,
          name VARCHAR(255) NOT NULL
        );
        CREATE TABLE rd_workflow_nodes (
          id BIGSERIAL PRIMARY KEY,
          project_work_item_id VARCHAR(120) NOT NULL,
          node_key VARCHAR(120) NOT NULL
        );
        CREATE TABLE rd_ipd_tasks (
          id BIGSERIAL PRIMARY KEY,
          task_code VARCHAR(64) NOT NULL UNIQUE,
          parent_task_id INTEGER,
          project_id VARCHAR(128) NOT NULL,
          phase VARCHAR(64) NOT NULL DEFAULT '开发',
          title VARCHAR(255) NOT NULL,
          task_type VARCHAR(32) NOT NULL DEFAULT 'dev',
          priority VARCHAR(16) NOT NULL DEFAULT 'P1',
          status VARCHAR(32) NOT NULL DEFAULT 'todo',
          owner_role VARCHAR(64) NOT NULL DEFAULT '研发工程师',
          assignee_name VARCHAR(64) NOT NULL DEFAULT '',
          planned_start VARCHAR(32),
          planned_end VARCHAR(32),
          actual_end VARCHAR(32),
          lock_version INTEGER NOT NULL DEFAULT 1
        );
        CREATE TABLE rd_ipd_issues (
          id BIGSERIAL PRIMARY KEY,
          issue_code VARCHAR(64) NOT NULL UNIQUE,
          project_id VARCHAR(128) NOT NULL,
          title VARCHAR(255) NOT NULL,
          lock_version INTEGER NOT NULL DEFAULT 1
        );
        CREATE TABLE rd_ipd_timesheets (
          id BIGSERIAL PRIMARY KEY,
          entry_date VARCHAR(32) NOT NULL,
          project_id VARCHAR(128) NOT NULL,
          lock_version INTEGER NOT NULL DEFAULT 1
        );
        INSERT INTO rd_projects (work_item_id, name) VALUES ('MG-PG-1', '存量飞书项目');
        INSERT INTO rd_ipd_tasks (task_code, project_id, title) VALUES ('TSK-MG-1', 'MG-PG-1', '存量飞书任务');
      `);

      const pgAdapter: any = {
        sequelize: {
          getDialect: () => 'postgres',
          async query(sql: string) {
            const res = await pg.query(sql);
            return [res.rows, res];
          },
        },
      };

      // Run both additive migrations twice to verify 100% idempotency
      await applyIpdAdditiveSchemaMigration(pgAdapter);
      await applyIpdAdditiveSchemaMigration(pgAdapter);
      await ensureIpdOpsWave2aSchema(pgAdapter);
      expect((await pg.query('SELECT description, progress FROM rd_ipd_tasks')).rows)
        .toEqual([{ description: null, progress: null }]);
      await pg.exec("UPDATE rd_ipd_tasks SET description='校验', progress='已完成'");
      await ensureIpdOpsWave2aSchema(pgAdapter);
      expect((await pg.query('SELECT description, progress FROM rd_ipd_tasks')).rows)
        .toEqual([{ description: '校验', progress: '已完成' }]);

      const projRow = await pg.query<{
        work_item_id: string;
        local_edited_fields: unknown;
        local_edited_at: unknown;
        local_edited_by: unknown;
      }>(`SELECT work_item_id, local_edited_fields, local_edited_at, local_edited_by FROM rd_projects WHERE work_item_id = 'MG-PG-1'`);
      expect(projRow.rows[0]).toEqual({
        work_item_id: 'MG-PG-1',
        local_edited_fields: [],
        local_edited_at: null,
        local_edited_by: null,
      });

      const taskRow = await pg.query<{
        task_code: string;
        local_edited_fields: unknown;
        local_edited_at: unknown;
        local_edited_by: unknown;
      }>(`SELECT task_code, local_edited_fields, local_edited_at, local_edited_by FROM rd_ipd_tasks WHERE task_code = 'TSK-MG-1'`);
      expect(taskRow.rows[0]).toEqual({
        task_code: 'TSK-MG-1',
        local_edited_fields: [],
        local_edited_at: null,
        local_edited_by: null,
      });
    } finally {
      await pg.close();
    }
  }, 20_000);

  it('restricts synced node writes to the active DB-backed writer and returns the saved detail', async () => {
    const { db, app, rolesUsers, invokeAction } = createHarness();
    await new PluginRdWorkbenchServer(app).load();
    await db.getCollection('rd_projects').model.create({
      work_item_id: 'P-173', name: 'Sample', source: 'meegle', data_source: 'live', status: 'open',
      project_members: ['成员甲'],
    });
    await db.getCollection('rd_workflow_nodes').model.create({
      project_work_item_id: 'P-173', node_key: 'A', source: 'meegle', lock_version: 1,
      status: 'doing', node_type: 'activity', raw_json: { es: '2031-02-01', ef: '2031-02-14' },
    });
    const user = { id: 71, nickname: '成员甲', roles: ['rd_member', 'rd_viewer'] };
    rolesUsers.push({ userId: 71, roleName: 'rd_viewer' }, { userId: 71, roleName: 'rd_member' },
      { userId: 73, roleName: 'rd_member' });
    const body = { projectId: 'P-173', nodeKey: 'A', expectedLockVersion: 1, note: 'Sample progress' };
    const write = (currentRole: string, identity: { id: number; nickname?: string; roles: string[] } = user) => invokeAction('ipdNodeUpdate', {
      method: 'POST', user: identity, currentRole, body,
    });
    expect((await write('rd_viewer')).status).toBe(403);
    expect((await write('admin', { id: 72, roles: ['admin'] })).status).toBe(403);
    expect(await write('rd_member', { id: 73, nickname: '成员乙', roles: ['rd_member'] }))
      .toMatchObject({ status: 403, body: { code: 'PROJECT_FORBIDDEN' } });
    expect(await db.getCollection('rd_workflow_nodes').model.findOne({ where: { project_work_item_id: 'P-173' } }))
      .toMatchObject({ lock_version: 1, status: 'doing' });
    expect(await db.getCollection('rd_node_audit_logs').model.count({ where: { project_work_item_id: 'P-173' } })).toBe(0);
    expect((await write('rd_member')).status).toBe(200);
    const detail = await invokeAction('ipdProjectDetail', { user, query: { projectId: body.projectId } });
    expect(detail.body.nodes[0]).toMatchObject({ syncedEditable: true, lockVersion: 2,
      plannedStart: '2031-02-01', plannedEnd: '2031-02-14', note: 'Sample progress', syncState: 'local' });
  });

  it('allows authorized edits on synced projects, enforces RBAC/financial isolation/CAS, invalidates caches, and preserves local edits across repeated full & workflow_patch syncs', async () => {
    const { db, app, rolesUsers, invokeAction } = createHarness();
    const plugin = new PluginRdWorkbenchServer(app);
    await plugin.load();

    const editor = { id: 101, nickname: '研发成员甲', roles: ['rd_member'] };
    const viewer = { id: 102, nickname: '只读观察者', roles: ['rd_viewer'] };
    rolesUsers.push({ userId: 101, roleName: 'rd_member' });
    rolesUsers.push({ userId: 102, roleName: 'rd_viewer' });

    const makeFullPayload = (overrides: Partial<{
      name: string;
      stage: string;
      rel: string;
      od: number;
      line: string;
      omitProject: boolean;
    }> = {}) => ({
      mode: 'full' as const,
      today: '2026-12-16',
      fetchedAt: '2026-12-16T01:00:00.000Z',
      roadmap: overrides.omitProject
        ? []
        : [
            {
              id: 'MG-PRJ-100',
              n: overrides.name ?? '飞书存量整机 A',
              sn: '存量整机 A',
              ln: overrides.line ?? '光测产品线',
              lv: '产品线级',
              st: overrides.stage ?? '开发',
              rt: 40,
              doing: ['硬件设计'],
              rel: overrides.rel ?? '2027-06-30',
              pvt: '2027-05-15',
              dvt: '2027-04-01',
              dlv: '2027-06-01',
              od: overrides.od ?? 0,
              left: 120,
              hasWf: 1,
            },
          ],
      projects: overrides.omitProject
        ? [
            {
              id: 'MG-PRJ-OTHER',
              n: '其他飞书项目',
              tpl: '产品开发流程',
              st: '概念',
              fin: 0,
              ln: '光测产品线',
              lv: '产品线级',
              rt: 10,
              up: '2026-12-16',
              tst: 0,
              hasWf: 0,
              ws: null,
              rel: '2027-09-01',
              od: 0,
            },
          ]
        : [
            {
              id: 'MG-PRJ-100',
              n: overrides.name ?? '飞书存量整机 A',
              tpl: '产品开发流程',
              owner: '创建者', project_members: [editor.nickname],
              role_owners: [{ role_id: 'role_ce644c', owners: ['远端经理'] }],
              st: overrides.stage ?? '开发',
              fin: 0,
              ln: overrides.line ?? '光测产品线',
              lv: '产品线级',
              rt: 40,
              up: '2026-12-16',
              tst: 0,
              hasWf: 1,
              ws: null,
              rel: overrides.rel ?? '2027-06-30',
              od: overrides.od ?? 0,
            },
          ],
      workflows: overrides.omitProject
        ? {}
        : {
            'MG-PRJ-100': {
              stages: ['立项', '概念', '计划', '开发', '验证', '发布'],
              hidden_dummy: 0,
              nodes: [
                {
                  k: 'node_ga', n: '发布评审', pk: 'GA', st: '发布', bd: 'gate', s: 'not_started',
                  g: 1, t: 'GA', rl: 'PDT经理', ow: [], es: null, ef: overrides.rel ?? '2027-06-30',
                  as: null, af: null, du: null, dl: 0, sp: 0, rc: 0, rf: 0, dv: [], pr: [], nx: [],
                },
                {
                  k: 'node_dev_1',
                  n: '硬件原理图设计',
                  pk: '硬件设计',
                  st: '开发',
                  bd: 'eng' as const,
                  s: 'doing' as const,
                  g: 0,
                  t: 'DEV1',
                  rl: 'PDT经理',
                  ow: ['飞书默认负责人'],
                  es: '2026-12-01',
                  ef: '2027-02-01',
                  as: '2026-12-01',
                  af: null,
                  du: 60,
                  dl: 0,
                  sp: 0,
                  rc: 1,
                  rf: 0,
                  dv: [],
                  pr: [],
                  nx: [],
                },
              ],
            },
          },
    });

    // 1. Initial inbound Meegle full sync
    await syncMeegleToDb(db, makeFullPayload());

    // Prime snapshot cache BEFORE local edit
    const snapBefore = await invokeAction('snapshot', { user: editor });
    expect(snapBefore.status).toBe(200);
    const projBefore = snapBefore.body.projects.find((p: any) => p.id === 'MG-PRJ-100');
    expect(snapBefore.body.roadmap[0].owner).toBe('远端经理');
    expect(projBefore).toMatchObject({
      id: 'MG-PRJ-100',
      source: 'meegle',
      st: '开发',
      rel: '2027-06-30',
      lockVersion: 1,
    });

    // 2. Unauthorized viewer (rd_viewer) blocked with 403
    const viewerRes = await invokeAction('ipdProjectUpdate', {
      method: 'POST',
      user: viewer,
      body: { projectId: 'MG-PRJ-100', expectedLockVersion: 1, stage: '验证' },
    });
    expect(viewerRes.status).toBe(403);
    expect(viewerRes.body.code).toBe('FORBIDDEN_WRITE_ROLE');

    // 3. Financial isolation remains strictly enforced for rd_member
    const finRes = await invokeAction('businessCasesList', {
      method: 'GET',
      user: editor,
    });
    expect(finRes.status).toBe(403);
    expect(finRes.body.code).toBe('FORBIDDEN_FINANCIAL_ACCESS');

    // 4. Stale expectedLockVersion rejected with 409 VERSION_CONFLICT
    const staleRes = await invokeAction('ipdProjectUpdate', {
      method: 'POST',
      user: editor,
      body: { projectId: 'MG-PRJ-100', expectedLockVersion: 99, stage: '验证' },
    });
    expect(staleRes.status).toBe(409);
    expect(staleRes.body.code).toBe('VERSION_CONFLICT');

    // 5. Authorized editor updates stage, plannedReleaseDate, lpdtRoleCode, isKeyProject
    const editRes = await invokeAction('ipdProjectUpdate', {
      method: 'POST',
      user: editor,
      body: {
        projectId: 'MG-PRJ-100',
        expectedLockVersion: 1,
        stage: '验证',
        plannedReleaseDate: '2027-08-15',
        lpdtRoleCode: 'LPDT-整机A',
        isKeyProject: true,
      },
    });
    expect(editRes.status).toBe(200);
    expect(editRes.body.project).toMatchObject({
      workItemId: 'MG-PRJ-100',
      stage: '验证',
      plannedReleaseDate: '2027-08-15',
      lpdtRoleCode: 'LPDT-整机A',
      isKeyProject: true,
      lockVersion: 2,
      localEditedFields: ['is_key_project', 'lpdt_role_code', 'planned_release_date', 'stage'],
    });
    expect(editRes.body.auditLog.action).toBe('project_updated');

    // Snapshot cache was automatically invalidated and reflects edited fields immediately
    const snapAfterEdit = await invokeAction('snapshot', { user: editor });
    const projAfterEdit = snapAfterEdit.body.projects.find((p: any) => p.id === 'MG-PRJ-100');
    const rmAfterEdit = snapAfterEdit.body.roadmap.find((r: any) => r.id === 'MG-PRJ-100');
    expect(projAfterEdit).toMatchObject({
      st: '验证',
      rel: '2027-08-15',
      lv: '公司级',
      lpdtRoleCode: 'LPDT-整机A',
      lockVersion: 2,
      localEditedFields: ['is_key_project', 'lpdt_role_code', 'planned_release_date', 'stage'],
    });
    expect(rmAfterEdit).toMatchObject({
      st: '验证',
      rel: '2027-08-15',
      owner: 'LPDT-整机A',
      lockVersion: 2,
    });

    // 6. Re-run FULL sync twice with different upstream values: untouched fields update, locally edited fields stay intact!
    await syncMeegleToDb(
      db,
      makeFullPayload({
        name: '飞书存量整机 A（远端改名）',
        stage: '立项',
        rel: '2027-01-01',
        od: 14,
      }),
    );
    await syncMeegleToDb(
      db,
      makeFullPayload({
        name: '飞书存量整机 A（第二次远端改名）',
        stage: '概念',
        rel: '2027-02-02',
        od: 21,
      }),
    );

    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2027-08-16T16:00:00Z'));
    const snapAfterFullSync = await invokeAction('snapshot', { user: editor, query: { refresh: '1' } })
      .finally(() => clock.mockRestore());
    expect((await db.getCollection('rd_projects').model.findOne()).overdue_days).toBe(21);
    const projAfterFull = snapAfterFullSync.body.projects.find((p: any) => p.id === 'MG-PRJ-100');
    expect(projAfterFull).toMatchObject({
      n: '飞书存量整机 A（第二次远端改名）', // untouched -> updated from Meegle
      od: 2, // Beijing calendar days since the local release date
      releaseSource: 'manual',
      st: '验证', // locally edited -> preserved!
      rel: '2027-08-15', // locally edited -> preserved!
      lv: '公司级', // locally edited -> preserved!
      lpdtRoleCode: 'LPDT-整机A', // locally edited -> preserved!
      lockVersion: 2, // lockVersion preserved
      localEditedFields: ['is_key_project', 'lpdt_role_code', 'planned_release_date', 'stage'],
    });

    // 7. Re-run workflow_patch sync (single-project refresh path) with conflicting projectPatch -> local edits STILL preserved!
    await syncMeegleToDb(db, {
      mode: 'workflow_patch',
      fetchedAt: '2026-12-16T03:00:00.000Z',
      workItemId: 'MG-PRJ-100',
      workflow: makeFullPayload().workflows['MG-PRJ-100'],
      projectPatch: {
        id: 'MG-PRJ-100',
        n: '飞书存量整机 A（单项目刷新）',
        role_owners: [{ role_name: '项目经理', owners: ['新经理'] }],
        tpl: '产品开发流程',
        st: '立项',
        fin: 0,
        ln: '射频产品线',
        lv: '产品线级',
        rt: 55,
        up: '2026-12-16',
        tst: 0,
        hasWf: 1,
        ws: null,
        rel: '2027-03-03',
        od: 7,
      },
    });

    const snapAfterPatch = await invokeAction('snapshot', { user: editor, query: { refresh: '1' } });
    const projAfterPatch = snapAfterPatch.body.projects.find((p: any) => p.id === 'MG-PRJ-100');
    expect(snapAfterPatch.body.roadmap[0].owner).toBe('LPDT-整机A');
    expect(projAfterPatch).toMatchObject({
      n: '飞书存量整机 A（单项目刷新）', // untouched -> updated
      ln: '射频产品线', // untouched -> updated
      st: '验证', // preserved
      rel: '2027-08-15', // preserved
      lv: '公司级', // preserved
      lpdtRoleCode: 'LPDT-整机A', // preserved
    });

    const clear = await invokeAction('ipdProjectUpdate', {
      method: 'POST', user: editor,
      body: { projectId: 'MG-PRJ-100', expectedLockVersion: 2, plannedReleaseDate: null },
    });
    expect(clear.status).toBe(200);
    expect(clear.body.project).toMatchObject({ plannedReleaseDate: null, lockVersion: 3 });
    await syncMeegleToDb(db, makeFullPayload({ rel: '2027-04-20' }));
    expect(await db.getCollection('rd_projects').model.findOne()).toMatchObject({
      planned_release_date: null, local_edited_fields: expect.arrayContaining(['planned_release_date']),
    });
    const afterClear = await buildSnapshotFromDb(db, Date.parse('2027-04-20T16:00:00Z'), 'projects');
    expect(afterClear.projects[0]).toMatchObject({ rel: '2027-04-20', releaseSource: 'review', od: 1 });
    const detail = await invokeAction('ipdProjectDetail', { user: editor, query: { projectId: 'MG-PRJ-100' } });
    expect(detail.body.project).toMatchObject({ plannedReleaseDate: '2027-04-20', od: expect.any(Number) });

    // 8. Full sync omitting locally-edited project soft-archives it instead of hard-deleting
    const archiveSync = await syncMeegleToDb(db, makeFullPayload({ omitProject: true }));
    expect(archiveSync.archivedCount).toBe(1);
    const archivedRow = await db
      .getCollection('rd_projects')
      .model.findOne({ where: { work_item_id: 'MG-PRJ-100' } });
    expect(archivedRow).toBeTruthy();
    expect(archivedRow.status).toBe('archived');
    expect(archivedRow.stage).toBe('验证');
  });

  it('intersects product lines with project membership before computing the task tree and totals', async () => {
    const { db, app, rolesUsers, invokeAction } = createHarness();
    await new PluginRdWorkbenchServer(app).load();
    const user = { id: 301, nickname: '研发甲', roles: ['rd_member'] };
    const other = { id: 302, nickname: '研发乙', roles: ['rd_member'] };
    for (const member of [user, other]) rolesUsers.push({ userId: member.id, roleName: 'rd_member' });
    await db.getCollection('rd_projects').model.bulkCreate([
      { work_item_id: 'A', line_name: '甲线', project_members: [user.nickname] },
      { work_item_id: 'B', product_line: '乙,线', project_members: [user.nickname] },
      { work_item_id: 'C', line_name: '甲线', project_members: [other.nickname] },
      { work_item_id: 'D', line_name: '丙线', project_members: [user.nickname] },
    ]);
    await db.getCollection('rd_ipd_tasks').model.bulkCreate(['A', 'B', 'C', 'D'].map(project_id => ({
      task_code: 'T-' + project_id, project_id, title: project_id, description: '描述' + project_id,
      progress: '进展' + project_id, status: project_id === 'C' ? 'blocked' : 'todo',
    })));
    const query = { productLines: JSON.stringify(['甲线', '乙,线']) };
    const list = await invokeAction('ipdTasksList', { user, query });
    expect(list.status).toBe(200);
    expect(list.body.flat.map((t: any) => t.projectId)).toEqual(['A', 'B']);
    expect(list.body.tree.map((t: any) => t.progress)).toEqual(['进展A', '进展B']);
    expect(list.body.summary).toMatchObject({ total: 2, blocked: 0 });
    const second = await invokeAction('ipdTasksList', { user: other, query });
    expect(second.body.flat.map((t: any) => t.projectId)).toEqual(['C']);
    const mismatch = await invokeAction('ipdTasksList', { user, query: { ...query, projectId: 'D' } });
    expect(mismatch.body).toMatchObject({ total: 0, flat: [], tree: [] });
    const invalid = await invokeAction('ipdTasksList', { user, query: { productLines: '[1]' } });
    expect(invalid.status).toBe(400);
  });

  it('preserves only locally changed task text, including a clear, across incremental syncs', async () => {
    const { db, app, rolesUsers, invokeAction } = createHarness();
    await new PluginRdWorkbenchServer(app).load();
    const user = { id: 303, nickname: '研发甲', roles: ['rd_member'] };
    rolesUsers.push({ userId: user.id, roleName: 'rd_member' });
    await db.getCollection('rd_projects').model.create({ work_item_id: 'P', project_members: [user.nickname] });
    const task = { externalWorkItemId: 'T-04', projectId: 'P', title: '同步任务' };
    const sync = async (text: Record<string, string>) => {
      await syncMeegleWorkItemsToDb(db, { tasks: [{ ...task, ...text }] });
      return (await invokeAction('ipdTasksList', { user })).body.flat[0];
    };
    const original = await sync({ description: '远端描述', progress: '初始进展' });
    expect(original).toMatchObject({ description: '远端描述', progress: '初始进展' });
    const edit = await invokeAction('ipdTasksUpdate', { method: 'POST', user,
      body: { id: original.id, lockVersion: original.lockVersion, description: '本地\n描述', progress: '初始进展' } });
    expect(edit.body.localEditedFields).toEqual(['description']);
    const updated = await sync({ description: '新描述', progress: '新进展' });
    expect(updated).toMatchObject({ description: '本地\n描述', progress: '新进展' });
    const partial = await sync({});
    expect(partial.progress).toBe('新进展');
    const clear = await invokeAction('ipdTasksUpdate', { method: 'POST', user,
      body: { id: original.id, lockVersion: partial.lockVersion, progress: '' } });
    expect(clear.body.localEditedFields).toEqual(['description', 'progress']);
    expect(await sync({ description: '远端', progress: '完成' })).toMatchObject({
      description: '本地\n描述', progress: null, localEditedFields: ['description', 'progress'],
    });
  });

  it('allows authorized single & bulk edits on synced tasks, blocks viewer & synced delete, and preserves local edits across Pass 1 & Pass 2 syncs', async () => {
    const { db, app, rolesUsers, invokeAction } = createHarness();
    const plugin = new PluginRdWorkbenchServer(app);
    await plugin.load();

    const editor = { id: 201, nickname: '研发成员乙', roles: ['rd_member'] };
    const viewer = { id: 202, nickname: '只读观察者乙', roles: ['rd_viewer'] };
    rolesUsers.push({ userId: 201, roleName: 'rd_member' });
    rolesUsers.push({ userId: 202, roleName: 'rd_viewer' });

    await db.getCollection('rd_projects').model.create({
      work_item_id: 'MG-PRJ-200', project_members: [editor.nickname],
    });
    // 1. Initial sync of parent task (04) + child task (12)
    await syncMeegleWorkItemsToDb(db, {
      fetchedAt: '2026-12-16T01:00:00.000Z',
      tasks: [
        {
          externalWorkItemId: 'T04-PARENT-1',
          externalItemType: '04',
          projectId: 'MG-PRJ-200',
          phase: '开发',
          title: '整机主板开发',
          taskType: 'dev',
          priority: 'P1',
          status: 'todo',
          ownerRole: '硬件工程师',
          assigneeName: '硬件甲',
          plannedEnd: '2027-03-01',
        },
        {
          externalWorkItemId: 'T12-CHILD-1',
          externalParentWorkItemId: 'T04-PARENT-1',
          externalItemType: '12',
          projectId: 'MG-PRJ-200',
          phase: '开发',
          title: '电源模块联调',
          taskType: 'dev',
          priority: 'P2',
          status: 'todo',
          ownerRole: '硬件工程师',
          assigneeName: '硬件乙',
          plannedEnd: '2027-02-20',
        },
      ],
    });

    const initialList = await invokeAction('ipdTasksList', {
      user: editor,
      query: { projectId: 'MG-PRJ-200' },
    });
    expect(initialList.status).toBe(200);
    const parentTask = initialList.body.flat.find((t: any) => t.externalWorkItemId === 'T04-PARENT-1');
    const childTask = initialList.body.flat.find((t: any) => t.externalWorkItemId === 'T12-CHILD-1');
    expect(childTask.parentTaskId).toBe(parentTask.id);

    // 2. Viewer blocked with 403
    const viewerEdit = await invokeAction('ipdTasksUpdate', {
      method: 'POST',
      user: viewer,
      body: { id: childTask.id, title: '越权修改', lockVersion: childTask.lockVersion },
    });
    expect(viewerEdit.status).toBe(403);

    // 3. Delete on synced task remains blocked with 409 MEEGLE_RECORD_READONLY
    const delRes = await invokeAction('ipdTasksDelete', {
      method: 'POST',
      user: editor,
      body: { id: childTask.id, lockVersion: childTask.lockVersion },
    });
    expect(delRes.status).toBe(409);
    expect(delRes.body.code).toBe('MEEGLE_RECORD_READONLY');

    // 4. Authorized editor updates child task title, status->done, and unlinks parentTaskId->null
    const editTaskRes = await invokeAction('ipdTasksUpdate', {
      method: 'POST',
      user: editor,
      body: {
        id: childTask.id,
        title: '电源模块联调（本地修正）',
        status: 'done',
        parentTaskId: null,
        lockVersion: childTask.lockVersion,
      },
    });
    expect(editTaskRes.status).toBe(200);
    expect(editTaskRes.body.title).toBe('电源模块联调（本地修正）');
    expect(editTaskRes.body.status).toBe('done');
    expect(editTaskRes.body.parentTaskId).toBeNull();
    expect(editTaskRes.body.localEditedFields).toEqual(
      expect.arrayContaining(['title', 'status', 'actual_end', 'parent_task_id']),
    );

    // 5. Authorized bulkEditWorkItems updates parent task priority & plannedEnd and records local_edited_fields
    const bulkRes = await invokeAction('bulkEditWorkItems', {
      method: 'POST',
      user: editor,
      body: {
        entityType: 'tasks',
        ids: [parentTask.id],
        patch: { priority: 'P0', plannedEnd: '2027-04-10' },
      },
    });
    expect(bulkRes.status).toBe(200);
    expect(bulkRes.body.updatedIds).toEqual([parentTask.id]);

    // 6. Re-sync TWICE via syncMeegleWorkItemsToDb with conflicting upstream values (Pass 1 & Pass 2)
    for (const cycle of [1, 2]) {
      await syncMeegleWorkItemsToDb(db, {
        fetchedAt: `2026-12-16T0${cycle + 1}:00:00.000Z`,
        tasks: [
          {
            externalWorkItemId: 'T04-PARENT-1',
            externalItemType: '04',
            projectId: 'MG-PRJ-200',
            phase: `验证-R${cycle}`,
            title: `整机主板开发-远端R${cycle}`,
            taskType: 'dev',
            priority: 'P2',
            status: 'in_progress',
            ownerRole: '硬件工程师',
            assigneeName: '硬件甲',
            plannedEnd: '2027-01-15',
          },
          {
            externalWorkItemId: 'T12-CHILD-1',
            externalParentWorkItemId: 'T04-PARENT-1',
            externalItemType: '12',
            projectId: 'MG-PRJ-200',
            phase: `验证-R${cycle}`,
            title: `远端覆盖尝试R${cycle}`,
            taskType: 'dev',
            priority: 'P1',
            status: 'todo',
            ownerRole: '硬件工程师',
            assigneeName: '硬件乙',
            plannedEnd: '2027-02-28',
          },
        ],
      });
    }

    // 7. Verify untouched fields updated while EVERY locally edited field (single & bulk, Pass 1 & Pass 2) survived!
    const afterSyncList = await invokeAction('ipdTasksList', {
      user: editor,
      query: { projectId: 'MG-PRJ-200', refresh: '1' },
    });
    expect(afterSyncList.status).toBe(200);
    const parentAfter = afterSyncList.body.flat.find((t: any) => t.id === parentTask.id);
    const childAfter = afterSyncList.body.flat.find((t: any) => t.id === childTask.id);

    expect(parentAfter).toMatchObject({
      phase: '验证-R2', // untouched -> updated from Meegle
      title: '整机主板开发-远端R2', // untouched -> updated from Meegle
      status: 'in_progress', // untouched -> updated from Meegle
      priority: 'P0', // bulk-edited -> preserved!
      plannedEnd: '2027-04-10', // bulk-edited -> preserved!
      localEditedFields: ['planned_end', 'priority'],
    });

    expect(childAfter).toMatchObject({
      phase: '验证-R2', // untouched -> updated from Meegle
      priority: 'P1', // untouched -> updated from Meegle
      plannedEnd: '2027-02-28', // untouched -> updated from Meegle
      title: '电源模块联调（本地修正）', // locally edited -> preserved!
      status: 'done', // locally edited -> preserved!
      parentTaskId: null, // locally unlinked -> NOT relinked by Pass 2!
    });
    expect(childAfter.actualEnd).toBeTruthy();
  });
});
