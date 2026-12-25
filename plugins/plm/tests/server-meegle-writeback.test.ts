import { PGlite } from '@electric-sql/pglite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock("@nocobase/database", () => ({ defineCollection: (c: any) => c }));
vi.mock('@nocobase/server', () => ({ Plugin: class {} }));

import { READONLY_REST_COLLECTION_NAMES, RESTRICTED_REST_COLLECTION_NAMES } from '../src/server/collections';
import { IPD_OPS_WAVE2A_DDL_STATEMENTS, rdIpdIssuesCollection, rdIpdTimesheetsCollection, rdIpdRequirementsCollection, rdIpdRisksCollection } from '../src/server/ipd-ops/collections';
import * as nodeSpace from '../src/server/meegle-writeback/node-space';
import { applyIpdAdditiveSchemaMigration, RD_PROJECTS_ADDITIVE_FIELDS, RD_WORKFLOW_NODES_ADDITIVE_FIELDS } from '../src/server/ipd/collections';
import { updateIpdProject, updateWorkflowNode } from '../src/server/ipd/ipd-engine-service';
import { createIpdTask, updateIpdTask } from '../src/server/ipd-ops/tasks-service';
import { bulkEditWorkItems } from '../src/server/power-ux/bulk-edit-service';
import { syncMeegleToDb } from '../src/server/rd-service';
import { syncMeegleWorkItemsToDb } from '../src/server/ipd-ops/meegle-workitems-sync-service';
import { ensureWritebackSchema, WRITEBACK_TABLES } from '../src/server/meegle-writeback/schema';
import { validateEnvelope, fingerprint, type Row } from '../src/server/meegle-writeback/contract';
import { enqueueEdits, tagMcpAction } from '../src/server/meegle-writeback/enqueue';
import { writebackActions } from '../src/server/meegle-writeback/actions';
import { ackWriteback, claimWriteback, toggleWriteback, writebackStatus } from '../src/server/meegle-writeback/worker';
import { registerReadAccess } from '../src/server/plugin-access';
import { createMockAccessDb, makeAccessCtx } from './fixtures/access-control-db';
import { registerWorkItemCases } from './registerWorkItemCases';

const pg = new PGlite();
const SPACE = 'space_demo_test_01';
const TYPES = { project: 'type_demo_01', task: 'type_demo_04', subtask: 'type_demo_12' };
function configureRoute() {
  vi.stubEnv('RD_MEEGLE_WRITEBACK_SPACE_KEY', SPACE);
  vi.stubEnv('RD_MEEGLE_WRITEBACK_PROJECT_TYPE_KEY', TYPES.project);
  vi.stubEnv('RD_MEEGLE_WRITEBACK_TASK_TYPE_KEY', TYPES.task);
  vi.stubEnv('RD_MEEGLE_WRITEBACK_SUBTASK_TYPE_KEY', TYPES.subtask);
  vi.stubEnv('RD_MEEGLE_WRITEBACK_SUBTASK_RELATION_KEY', 'demo_link');
}
const actor = { userId: '23', role: 'PMO', name: 'test', ownerUserId: 23, roles: ['rd_member'] };
const project = { id: 'P1', n: 'Initial', tpl: 'Test', st: 'A', fin: 0, ln: 'L', lv: 'L',
  rt: 0, up: '2026-12-16', tst: 0, hasWf: 0, ws: null, rel: null, od: 0 };
const fetchedAt = '2026-12-16T12:00:00Z';
const full = (name: string) => ({ mode: 'full', fetchedAt, roadmap: [], workflows: {}, projects: [{ ...project, n: name }] });
const task = { projectId: 'P1', externalItemType: '04', externalWorkItemId: 'T1', title: 'Parent' };
const rows = async (sql: string) => (await pg.query<Row>(sql)).rows;
const jobs = () => rows('SELECT * FROM rd_meegle_writeback_outbox ORDER BY id');
const receipt = (job: Row) => ({ id: job.id, claimToken: job.claim_token });
const push = (job: Row, externalId?: string) => ackWriteback(db, {
  ...receipt(job), success: true, durationMs: 25, externalId,
});
const enable = () => toggleWriteback(db, { version: 0, enabled: true, reason: 'test' }, '1');
const edit = (name = 'Changed', expectedLockVersion = 1) =>
  updateIpdProject(db, { projectId: 'P1', expectedLockVersion, name }, actor);

// A small Sequelize adapter keeps the actual domain services, outbox and audit on one PG transaction.
function model(table: string) {
  const where = (args: Row, offset = 0) => Object.keys(args)
    .map((key, i) => `"${key}"=$${i + 1 + offset}`).join(' AND ') || 'true';
  const findAll = async ({ transaction = pg, where: filter = {} }: Row = {}) =>
    (await transaction.query(`SELECT * FROM ${table} WHERE ${where(filter)}`, Object.values(filter))).rows;
  return {
    findAll,
    findOne: async (opts: Row) => (await findAll(opts))[0],
    destroy: async () => 0,
    async create(fields: Row, { transaction }: Row) {
      const keys = Object.keys(fields);
      return (await transaction.query(`INSERT INTO ${table} (${keys.join(',')})
        SELECT ${keys.join(',')} FROM jsonb_populate_record(NULL::${table},$1::jsonb) RETURNING *`,
      [JSON.stringify(fields)])).rows[0];
    },
    async update(fields: Row, { transaction, where: filter }: Row) {
      const keys = Object.keys(fields);
      const result = await transaction.query(`UPDATE ${table} SET (${keys.join(',')}) =
        (SELECT ${keys.join(',')} FROM jsonb_populate_record(NULL::${table},$1::jsonb))
        WHERE ${where(filter, 1)}`, [JSON.stringify(fields), ...Object.values(filter)]);
      return [result.affectedRows];
    },
  };
}
const db: any = {
  sequelize: {
    getDialect: () => 'postgres',
    transaction: (fn: any) => pg.transaction(fn),
    async query(sql: string, { transaction = pg, bind = [], replacements }: Row = {}) {
      if (replacements) return [[], {}]; // single PGlite connection needs no advisory mutex
      const result = await transaction.query(sql, bind);
      return [result.rows, result];
    },
  },
  getCollection: (name: string) => ({ model: model(name === 'rolesUsers' ? '"rolesUsers"' : name) }),
};

beforeAll(async () => {
  await pg.exec(`
    CREATE TABLE rd_projects (
      work_item_id text PRIMARY KEY, name text, source text, data_source text, lock_version int,
      stage text, status text, grade text, line_name text, planned_release_date text, pvt_date text,
      is_key_project boolean, lpdt_role_code text, template_name text, is_test boolean, overdue_days int,
      missing_deliverables_count int, feishu_url text, synced_at timestamptz, raw_json jsonb,
      local_edited_fields jsonb DEFAULT '[]',local_edited_at timestamptz,local_edited_by text);
    CREATE TABLE rd_workflow_nodes (
      id serial PRIMARY KEY, project_work_item_id text, node_key text, node_type text, status text,
      source text, lock_version int, owner_role text, owner_name text, planned_start text, planned_end text,
      name text, code text, stage_key text, stage_label text, lane_key text, delay_days int, progress_done int,
      progress_total int, raw_json jsonb,
      UNIQUE(project_work_item_id,node_key));
    INSERT INTO rd_workflow_nodes (project_work_item_id,node_key) VALUES ('P1','legacy');
    CREATE TABLE rd_node_audit_logs (id serial,project_work_item_id text,node_key text,action text,
      actor_user_id text,actor_role text,source_channel text,before_json jsonb,after_json jsonb,idempotency_key text);
    CREATE TABLE rd_ipd_tasks (
      id serial PRIMARY KEY, project_id text, task_code text, title text, task_type text, phase text,
      priority text, status text, owner_role text, assignee_name text, assignee_user_id text,
      parent_task_id int, planned_start text, planned_end text, actual_end text, estimated_hours real,
      logged_hours real, requirement_id text, source_system text, lock_version int, synced_at timestamptz,
      external_work_item_id text UNIQUE, external_item_type text, external_parent_work_item_id text,
      local_edited_fields jsonb DEFAULT '[]',local_edited_at timestamptz,local_edited_by text);
    CREATE TABLE rd_ipd_issues (
      id serial PRIMARY KEY, project_id text, issue_code text UNIQUE, source_type text, severity text,
      product_code text, title text, repro_steps text, root_cause text, status text, owner_name text,
      linked_ecr_no text, lock_version int);
    CREATE TABLE rd_ipd_timesheets (
      id serial PRIMARY KEY, entry_date text, project_id text, project_name text, department text, work_type text,
      category text, hours numeric, onsite_type text, transit_hours numeric, onsite_allowance_eligible boolean,
      total_hours numeric, summary text, submitted_by_user_id text, lock_version int);
    CREATE TABLE users (id text, nickname text);
    CREATE TABLE "rolesUsers" ("userId" text,"roleName" text);
    INSERT INTO "rolesUsers" VALUES ('23','rd_member'),('1','admin'),('2','root'),('3','rd_meegle_sync');`);
  await applyIpdAdditiveSchemaMigration(db);
  for (const statement of IPD_OPS_WAVE2A_DDL_STATEMENTS) await pg.exec(statement);
  vi.stubEnv('RD_MEEGLE_WRITEBACK_SPACE_KEY', undefined);
  await applyIpdAdditiveSchemaMigration(db);
  await ensureWritebackSchema(db);
  expect(await rows('SELECT node_key,local_edited_fields,last_pushed_fields_json FROM rd_workflow_nodes'))
    .toEqual([{ node_key: 'legacy', local_edited_fields: [], last_pushed_fields_json: {} }]);
  await expect(pg.exec('INSERT INTO rd_meegle_writeback_outbox DEFAULT VALUES'))
    .rejects.toThrow('invalid writeback route');
  configureRoute();
  await ensureWritebackSchema(db);
}, 90000);
beforeEach(async () => {
  configureRoute();
  vi.stubEnv('MEEGLE_WRITEBACK_ENABLED', 'true');
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('network forbidden'); }));
  await pg.exec(`
    TRUNCATE users;
    TRUNCATE rd_requirement_acceptance_audit,rd_ipd_requirements,rd_ipd_risks,rd_ipd_issues,rd_ipd_timesheets,rd_project_weekly_snapshots,rd_projects,rd_workflow_nodes,rd_ipd_tasks,rd_node_audit_logs,rd_meegle_writeback_outbox,rd_meegle_writeback_audit RESTART IDENTITY;
    UPDATE rd_meegle_writeback_config SET enabled=false,version=0;
    INSERT INTO rd_projects (work_item_id,name,source,data_source,lock_version,stage,status)
      VALUES ('P1','Initial','meegle','live',1,'A','open');`);
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
afterAll(async () => { await pg.close(); });

describe('controlled synced workflow nodes', () => {
  const nodeSwitch = 'RD_MEEGLE_WRITEBACK_NODE_ENABLED';
  const projectList = 'RD_MEEGLE_WRITEBACK_NODE_PROJECT_IDS';
  const v2 = { contractVersion: '2026-12-path-a-v2' };
  const capable = { ...v2, supportsNode: true };
  const input = { projectId: 'P1', nodeKey: 'step_1', expectedLockVersion: 1 };
  const node = { k: 'step_1', n: 'Activity', pk: 'DEV', st: 'A', bd: 'eng', s: 'doing',
    g: 0, t: 'DEV', rl: 'PMO', ow: [], es: '2030-01-01', ef: '2030-01-10', as: null, af: null,
    du: null, dl: 0, sp: 0, rc: 0, rf: 0, dv: [], pr: [], nx: [] };
  const patch = (changes: Row) => syncMeegleToDb(db, { mode: 'workflow_patch', workItemId: 'P1',
    fetchedAt, workflow: { stages: ['A'], nodes: [{ ...node, ...changes }] } });
  const read = async () => (await rows('SELECT * FROM rd_workflow_nodes'))[0];
  beforeEach(async () => {
    vi.stubEnv(nodeSwitch, undefined);
    vi.stubEnv(projectList, undefined);
    await pg.exec(`INSERT INTO rd_workflow_nodes
      (project_work_item_id,node_key,node_type,status,source,lock_version,planned_start,planned_end)
      VALUES ('P1','step_1','activity','doing','meegle',1,'2030-01-01','2030-01-10')`);
  });

  it('adds nullable node writeback columns with field interfaces and titles', async () => {
    const columns = await rows(`SELECT column_name FROM information_schema.columns
      WHERE table_name='rd_workflow_nodes' AND is_nullable='YES'`);
    for (const name of ['local_edited_fields', 'note', 'sync_order', 'last_pushed_fields_json',
      'last_pushed_at', 'last_echo_fingerprint']) {
      expect(columns).toContainEqual({ column_name: name });
      expect(RD_WORKFLOW_NODES_ADDITIVE_FIELDS.find(field => field.name === name)).toMatchObject({
        allowNull: true, interface: expect.stringMatching(/\S/), uiSchema: { title: expect.stringMatching(/\S/) },
      });
    }
  });

  it('denies unverified callers, viewers, forged metadata, template changes and wrong spaces', async () => {
    const update = { ...input, note: 'Ready' };
    expect(nodeSpace.isNodeSpace(SPACE)).toBe(false);
    for (const role of [undefined, 'rd_viewer']) {
      await expect(updateWorkflowNode(db, update, actor, role)).rejects.toMatchObject({ code: 'ACTOR_UNAUTHORIZED' });
    }
    for (const extras of [{ ownerRole: 'PMO' }, { isTailoredOut: true }, { actualEnd: null },
      { template: 'new' }, { delete: true }, { plannedStart: '2030-02-01' }, { sourceChannel: 'mcp' }]) {
      await expect(updateWorkflowNode(db, { ...update, ...extras } as any, actor, 'admin'))
        .rejects.toMatchObject({ code: 'INVALID_INPUT' });
    }
    await expect(updateWorkflowNode(db, { ...input, note: ['test', 'example.org'].join('@') }, actor, 'admin'))
      .rejects.toMatchObject({ code: 'PII_VIOLATION' });
    await enable();
    vi.stubEnv(nodeSwitch, 'true');
    await expect(updateWorkflowNode(db, update, actor, 'admin')).rejects.toThrow('INVALID_WRITEBACK_ENVELOPE');
    expect(await read()).toMatchObject({ lock_version: 1, note: null });
    expect(await jobs()).toEqual([]);
    expect(await rows('SELECT * FROM rd_node_audit_logs')).toEqual([]);
  });

  it('protects local edits with either switch off and preserves the gate approval rule', async () => {
    await updateWorkflowNode(db, { ...input, note: 'First' }, actor, 'admin');
    await enable();
    vi.stubEnv('MEEGLE_WRITEBACK_ENABLED', 'false');
    await updateWorkflowNode(db, { ...input, expectedLockVersion: 2, plannedEnd: null }, actor, 'rd_member');
    await patch({ note: 'Stale' });
    expect(await read()).toMatchObject({ planned_end: null, note: 'First', raw_json: { ef: null, note: 'First' } });
    expect(await jobs()).toEqual([]);
    await pg.exec("UPDATE rd_workflow_nodes SET node_type='gate'");
    await expect(updateWorkflowNode(db, { ...input, expectedLockVersion: 3, status: 'done' }, actor, 'admin'))
      .rejects.toMatchObject({ code: 'TR_GATE_REQUIRES_APPROVAL' });
  });

  it.each([
    [undefined, undefined], ['false', 'P1'], ['TRUE', undefined], ['1', undefined],
    ['true', 'P10, P2'], ['true', ' , '],
  ])('keeps edits local with both global switches on, node switch %s and list %s', async (enabled, ids) => {
    await enable();
    vi.stubEnv(nodeSwitch, enabled);
    vi.stubEnv(projectList, ids);
    await updateWorkflowNode(db, { ...input, plannedEnd: '2030-01-15', status: 'done', note: 'Local' }, actor, 'rd_member');
    expect(await read()).toMatchObject({ planned_end: '2030-01-15', status: 'finished', note: 'Local', lock_version: 2 });
    expect(await rows('SELECT * FROM rd_node_audit_logs')).toHaveLength(1);
    expect(await jobs()).toEqual([]);
    expect(await claimWriteback(db, v2)).toEqual([]);
    expect(await claimWriteback(db, capable)).toEqual([]);
  });

  it('removes the original anonymous check1 blocking node notes and all four weekly fields', async () => {
    const pin = vi.spyOn(nodeSpace, 'isNodeSpace').mockImplementation(space => space === SPACE);
    vi.stubEnv(nodeSwitch, 'true');
    vi.stubEnv(projectList, 'P1');
    vi.stubEnv('RD_MEEGLE_WRITEBACK_WEEKLY_ENABLED', 'true');
    const allowed = `(CASE WHEN entity_type='project'
      THEN ARRAY['name','stage','status','planned_release_date','pvt_date','lpdt_role_code']
      ELSE ARRAY['title','status','priority','owner_role','planned_start','planned_end','actual_end'] END)`;
    const checks = () => rows(`SELECT conname FROM pg_constraint
      WHERE conrelid='rd_meegle_writeback_outbox'::regclass AND contype='c'
        AND conname ~ '^rd_meegle_writeback_outbox_check[0-9]*$' ORDER BY conname`);
    const saveNode = () => updateWorkflowNode(db, { ...input, note: 'Ready' }, actor, 'rd_member');
    const saveWeekly = () => updateIpdProject(db, { projectId: 'P1', expectedLockVersion: 1,
      weekly: { completed: 'Done', nextPlan: 'Plan', risks: 'None', required: false } }, actor);
    try {
      await ensureWritebackSchema(db);
      await enable();
      // Let PostgreSQL choose the suffix. The first anonymous check is unrelated.
      await pg.exec(`ALTER TABLE rd_meegle_writeback_outbox
        ADD CHECK (retry_count >= 0 AND local_version > 0),
        ADD CHECK (jsonb_typeof(after_json)='object' AND after_json <> '{}'::jsonb
          AND jsonb_typeof(before_json)='object' AND jsonb_typeof(changed_fields_json)='array'
          AND jsonb_array_length(changed_fields_json)>0
          AND (after_json - ${allowed})='{}'::jsonb AND (before_json - ${allowed})='{}'::jsonb
          AND changed_fields_json <@ to_jsonb(${allowed}))`);
      const unrelated = { conname: 'rd_meegle_writeback_outbox_check' };
      const constraint = 'rd_meegle_writeback_outbox_check1';
      expect(await checks()).toEqual([unrelated, { conname: constraint }]);
      for (const save of [saveNode, saveWeekly]) {
        await expect(save()).rejects.toMatchObject({ code: '23514', constraint });
      }
      expect(await jobs()).toEqual([]);
      await pg.exec(`ALTER TABLE rd_meegle_writeback_outbox ADD CHECK (
        (operation='update' AND external_id IS NOT NULL AND length(external_id)>0) OR
        (operation='create_subtask' AND entity_type='subtask' AND parent_external_id IS NOT NULL))`);
      await ensureWritebackSchema(db);
      expect(await checks()).toEqual([unrelated]);
      await saveNode();
      await saveWeekly();
      const pending = await jobs();
      expect(pending).toMatchObject([
        { operation: 'update_node', after_json: { note: 'Ready' } },
        { operation: 'update', after_json: { weekly_completed: 'Done', weekly_next_plan: 'Plan',
          weekly_risks: 'None', weekly_required: false } },
      ]);
      await ensureWritebackSchema(db);
      expect(await jobs()).toEqual(pending);
      expect(await checks()).toEqual([unrelated]);
    } finally {
      pin.mockRestore();
      await pg.exec('ALTER TABLE rd_meegle_writeback_outbox DROP CONSTRAINT IF EXISTS rd_meegle_writeback_outbox_check');
      await ensureWritebackSchema(db);
    }
  });

  it.each(['v3', 'v4', 'v3+v4', 'fresh', 'restart'])('installs both v5 checks on %s queues', async state => {
    const pin = vi.spyOn(nodeSpace, 'isNodeSpace').mockImplementation(space => space === SPACE);
    vi.stubEnv(nodeSwitch, 'true');
    vi.stubEnv('RD_MEEGLE_WRITEBACK_WEEKLY_ENABLED', 'true');
    try {
      await enable();
      if (state === 'fresh') {
        await pg.exec('DROP TABLE rd_meegle_writeback_audit, rd_meegle_writeback_outbox');
      } else {
        await edit('Keep');
        if (state !== 'restart') {
          await pg.exec(`ALTER TABLE rd_meegle_writeback_outbox
            DROP CONSTRAINT rd_wb_operation_v5, DROP CONSTRAINT rd_wb_fields_v5,
            ADD CONSTRAINT rd_wb_operation_v3 CHECK (operation IN ('update','create_subtask','create'))`);
          for (const version of state.split('+')) {
            await pg.exec(`ALTER TABLE rd_meegle_writeback_outbox ADD CONSTRAINT rd_wb_fields_${version}
              CHECK (entity_type <> 'node' AND (entity_type <> 'project' OR (after_json - 'name') = '{}'::jsonb))`);
          }
        }
        await pg.exec('CREATE TEMP TABLE rd_meegle_writeback_jobs (LIKE rd_meegle_writeback_outbox INCLUDING CONSTRAINTS)');
      }
      await ensureWritebackSchema(db);
      await updateWorkflowNode(db, { ...input, plannedEnd: '2030-01-15', status: 'done', note: 'Ready' }, actor, 'rd_member');
      await updateIpdProject(db, { projectId: 'P1', expectedLockVersion: state === 'fresh' ? 1 : 2,
        weekly: { completed: 'Done', nextPlan: 'Plan', risks: 'None', required: false } }, actor);
      const pending = await jobs();
      expect(pending).toHaveLength(state === 'fresh' ? 2 : 3);
      expect(pending.slice(-2)).toMatchObject([
        { operation: 'update_node', after_json: { planned_start: node.es, planned_end: '2030-01-15', status: 'finished', note: 'Ready' } },
        { operation: 'update', after_json: { weekly_completed: 'Done', weekly_next_plan: 'Plan', weekly_risks: 'None', weekly_required: false } },
      ]);
      if (state !== 'fresh') await pg.exec('INSERT INTO rd_meegle_writeback_jobs SELECT * FROM rd_meegle_writeback_outbox');
      await ensureWritebackSchema(db);
      expect(await jobs()).toEqual(pending);
      for (const table of state === 'fresh' ? ['rd_meegle_writeback_outbox'] :
        ['rd_meegle_writeback_outbox', 'rd_meegle_writeback_jobs']) {
        expect(await rows(`SELECT conname FROM pg_constraint WHERE conrelid='${table}'::regclass
          AND conname ~ '^rd_wb_(operation|fields)_' ORDER BY conname`))
          .toEqual([{ conname: 'rd_wb_fields_v5' }, { conname: 'rd_wb_operation_v5' }]);
      }
      await expect(pg.exec("UPDATE rd_meegle_writeback_outbox SET operation='update' WHERE entity_type='node'"))
        .rejects.toThrow('rd_wb_operation_v5');
      await expect(pg.exec("UPDATE rd_meegle_writeback_outbox SET after_json='{}' WHERE entity_type='node'"))
        .rejects.toThrow('rd_wb_fields_v5');
    } finally {
      pin.mockRestore();
      await pg.exec('DROP TABLE IF EXISTS pg_temp.rd_meegle_writeback_jobs');
      await ensureWritebackSchema(db);
    }
  });

  it('queues a scoped update_node, protects newer edits and consumes only observed matching echoes', async () => {
    // Substitute a synthetic tenant at the isolation boundary only.
    const pin = vi.spyOn(nodeSpace, 'isNodeSpace').mockImplementation(space => space === SPACE);
    try {
      vi.stubEnv(nodeSwitch, 'true');
      await ensureWritebackSchema(db);
      await enable();
      const update = { ...input, plannedEnd: '2030-01-15', note: 'Ready', status: 'done' as const };
      await updateWorkflowNode(db, update, actor, 'rd_member');
      await expect(updateWorkflowNode(db, update, actor, 'admin')).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
      expect(await jobs()).toHaveLength(1);
      expect(await claimWriteback(db, {})).toEqual([]);
      expect(await claimWriteback(db, v2)).toEqual([]);
      expect(await claimWriteback(db, { ...v2, supportsWeekly: true })).toEqual([]);
      expect(await claimWriteback(db, { contractVersion: '2026-12-path-a-v3', supportsNode: true })).toEqual([]);
      vi.stubEnv(projectList, 'P10');
      expect(await claimWriteback(db, capable)).toEqual([]);
      vi.stubEnv(projectList, 'P2, P1');
      vi.stubEnv(nodeSwitch, 'false');
      expect(await claimWriteback(db, capable)).toEqual([]);
      vi.stubEnv(nodeSwitch, 'true');
      const [job] = await claimWriteback(db, capable);
      expect(job).toMatchObject({ operation: 'update_node', entity_type: 'node', node_id: 'step_1',
        type_key: TYPES.project, work_item_id: 'P1', permit_ms: 0 });
      expect(job.after_json).toEqual({ status: 'finished', is_completed: true,
        schedule: { start_time: node.es, end_time: update.plannedEnd }, remark: 'Ready' });
      expect(job).not.toHaveProperty('actor_user_id');
      const [event] = await jobs();
      for (const tamper of [{ operation: 'delete' }, { project_id: 'P2' }, { space_key: 'other' },
        { after_json: { template: 'test' } }]) {
        expect(() => validateEnvelope({ ...event, ...tamper })).toThrow();
      }
      expect(await claimWriteback(db, { ...v2, ...receipt(job) })).toEqual([]);
      await expect(push(job)).rejects.toThrow();
      const permit = { ...capable, ...receipt(job) };
      vi.stubEnv(nodeSwitch, 'false');
      expect(await claimWriteback(db, permit)).toEqual([]);
      vi.stubEnv(nodeSwitch, 'true');
      vi.stubEnv(projectList, 'P2');
      expect(await claimWriteback(db, permit)).toEqual([]);
      vi.stubEnv(projectList, 'P1');
      expect(await claimWriteback(db, permit)).toMatchObject([{ permit_ms: 500 }]);
      await push(job);
      await updateWorkflowNode(db, { ...input, expectedLockVersion: 2, note: 'Newer' }, actor, 'admin');
      await patch({ s: 'finished', note: 'Ready' });
      expect(await read()).toMatchObject({ id: 1, status: 'finished', planned_end: '2030-01-15',
        note: 'Newer', local_edited_fields: ['note', 'planned_end'],
        last_pushed_fields_json: { planned_end: '2030-01-15' } });
      const [second] = await claimWriteback(db, capable);
      await claimWriteback(db, { ...capable, ...receipt(second) });
      await push(second);
      await syncMeegleToDb(db, { ...full('Initial'), workflows: { P1: { stages: ['A'],
        nodes: [{ ...node, ef: update.plannedEnd, note: 'Newer' }] } } });
      const row = await read();
      expect(row).toMatchObject({ id: 1, status: 'doing', local_edited_fields: [], last_echo_fingerprint: null });
      expect(row.last_pushed_fields_json).toEqual({});
      expect(await jobs()).toHaveLength(2);
      await expect(pg.exec('DELETE FROM rd_node_audit_logs')).rejects.toThrow('immutable');
      await expect(pg.exec('DELETE FROM rd_meegle_writeback_audit')).rejects.toThrow('immutable');
    } finally {
      pin.mockRestore();
      await ensureWritebackSchema(db);
    }
  });
});

describe('writeback read middleware', () => {
  const role = 'rd_meegle_sync';
  const statusAction = 'meegleWritebackStatus';

  function request(resourceName: string, actionName: string, database = db) {
    const use = vi.fn();
    registerReadAccess({ db: database, app: { acl: { allow: vi.fn() }, resourcer: { use } } } as any);
    const ctx = makeAccessCtx(database, { user: { id: 3, roles: [role] }, currentRole: role,
      body: actionName === 'meegleWritebackToggle' ? {} : undefined });
    Object.assign(ctx.action, { resourceName, actionName });
    return { ctx, middleware: use.mock.calls[0][0] };
  }

  it('lets the sync-only account reach the GET status handler', async () => {
    const { ctx, middleware } = request('plmWorkbench', statusAction);
    const next = vi.fn(() => writebackActions(db).meegleWritebackStatus(ctx, async () => {}));
    await middleware(ctx, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(ctx.status).toBe(200);
    expect(ctx.body).toMatchObject({ data: { enabled: false } });
  });

  it.each([
    ['plmWorkbench', 'meegleWritebackToggle'],
    ['plmWorkbench', 'plmParts'],
    ['rd_projects', 'list'],
    ['rd_projects', statusAction],
  ])('blocks the sync-only account before %s:%s', async (resourceName, actionName) => {
    const { ctx, middleware } = request(resourceName, actionName);
    const next = vi.fn();
    await middleware(ctx, next);
    expect(next).not.toHaveBeenCalled();
    expect(ctx.status).toBe(403);
    expect(ctx.body).toMatchObject({ code: 'FORBIDDEN' });
  });

  it.each(['guest', 'signoff', 'revoked'])('denies status for a %s session claiming the sync role', async kind => {
    const { db: accessDb } = createMockAccessDb({
      rolesUsers: kind === 'revoked' ? [] : [{ userId: 3, roleName: role }],
    });
    const { ctx, middleware } = request('plmWorkbench', statusAction, accessDb);
    if (kind === 'guest') ctx.state.currentUser!.isGuest = true;
    if (kind === 'signoff') ctx.state.feishuOidcSignoff = { userId: 3 };
    const next = vi.fn();
    await middleware(ctx, next);
    expect(next).not.toHaveBeenCalled();
    expect(ctx.status).toBe(403);
    expect(ctx.body).toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('Path A server outbox', () => {
  it('keeps project membership nullable and preserves existing assignments on repeated migration', async () => {
    expect(RD_PROJECTS_ADDITIVE_FIELDS.find(field => field.name === 'project_members')).toMatchObject({
      allowNull: true, interface: 'json', uiSchema: { title: '项目成员' },
    });
    await pg.exec(`UPDATE rd_projects SET project_members = '["成员甲"]' WHERE work_item_id = 'P1';
      INSERT INTO rd_projects (work_item_id, project_members) VALUES ('P2', NULL)`);
    await applyIpdAdditiveSchemaMigration(db);
    expect(await rows('SELECT work_item_id, project_members FROM rd_projects ORDER BY work_item_id')).toEqual([
      { work_item_id: 'P1', project_members: ['成员甲'] },
      { work_item_id: 'P2', project_members: null },
    ]);
  });

  it('upgrades four populated work item tables without tracking columns and preserves edits on restart', async () => {
    const collections = [rdIpdIssuesCollection, rdIpdTimesheetsCollection, rdIpdRequirementsCollection, rdIpdRisksCollection];
    // Temporary tables shadow the migrated fixtures on this connection.
    try {
      for (const { name, fields } of collections) {
        await pg.exec(`CREATE TEMP TABLE ${name} (id int PRIMARY KEY);
          INSERT INTO ${name} VALUES (1), (2);`);
        // db.sync must tolerate old rows before the writeback migration runs.
        expect(fields.filter(field => field.name === 'local_edited_fields')).toEqual([
          expect.objectContaining({ type: 'jsonb', allowNull: true, defaultValue: [] }),
        ]);
      }
      await ensureWritebackSchema(db);
      for (const { name } of collections) {
        expect(await rows(`SELECT local_edited_fields FROM ${name}`)).toEqual([
          { local_edited_fields: [] }, { local_edited_fields: [] },
        ]);
        await pg.exec(`ALTER TABLE ${name} ALTER COLUMN local_edited_fields DROP DEFAULT;
          UPDATE ${name} SET local_edited_fields = NULL WHERE id = 1;
          UPDATE ${name} SET local_edited_fields = '["priority"]' WHERE id = 2;`);
      }
      await ensureWritebackSchema(db);
      for (const { name } of collections) {
        await pg.exec(`INSERT INTO ${name} (id) VALUES (3)`);
        expect(await rows(`SELECT id, local_edited_fields FROM ${name} ORDER BY id`)).toEqual([
          { id: 1, local_edited_fields: [] },
          { id: 2, local_edited_fields: ['priority'] },
          { id: 3, local_edited_fields: [] },
        ]);
      }
    } finally {
      for (const { name } of collections) await pg.exec(`DROP TABLE IF EXISTS pg_temp.${name}`);
    }
  });

  const actions = writebackActions(db);
  const invoke = async (key: keyof typeof actions, id?: number, body = {}, headers = {}, role = 'admin') => {
    const ctx: any = { db, headers, request: { method: key.endsWith('Status') ? 'GET' : 'POST', body, headers },
      state: id ? { currentUser: { id, roles: [role] }, currentRole: role } : {}, status: 200 };
    await actions[key](ctx, async () => {});
    return ctx;
  };

  it.each([
    { id: 1, role: 'admin', status: 200, toggle: 200 },
    { id: 2, role: 'root', status: 200, toggle: 200 },
    { id: 3, role: 'rd_meegle_sync', status: 200, toggle: 403 },
    { id: 23, role: 'rd_member', status: 403, toggle: 403 },
  ])('checks database role $role for writeback status and toggle', async ({ id, role, status, toggle }) => {
    const read = await invoke('meegleWritebackStatus', id, {}, {}, role);
    expect(read.status).toBe(status);
    if (status === 200) expect(read.body.data.enabled).toBe(false);
    const write = await invoke('meegleWritebackToggle', id, { enabled: true, version: 0, reason: 'test' }, {}, role);
    expect(write.status).toBe(toggle);
    expect(await writebackStatus(db)).toMatchObject({ enabled: toggle === 200, version: toggle === 200 ? 1 : 0 });
  });

  it('rejects a forged sync role in the header and session for a database member', async () => {
    const role = 'rd_meegle_sync';
    const read = await invoke('meegleWritebackStatus', 23, {}, { 'X-Role': role }, role);
    expect(read.status).toBe(403);
  });

  it('restricts every queue table and denies unverified administrators and anonymous workers', async () => {
    for (const table of WRITEBACK_TABLES) {
      expect(RESTRICTED_REST_COLLECTION_NAMES).toContain(table);
      expect(READONLY_REST_COLLECTION_NAMES).not.toContain(table);
    }
    expect((await invoke('meegleWritebackToggle', 23)).status).toBe(403);
    expect((await invoke('meegleWritebackStatus', 23)).status).toBe(403);
    expect((await invoke('meegleWritebackClaim')).status).toBe(403);
    expect((await invoke('meegleWritebackAck')).status).toBe(403);
    expect((await invoke('meegleWritebackToggle', 1, { enabled: true, version: 0, reason: 'test' })).status).toBe(200);
    const status = (await invoke('meegleWritebackStatus', 1)).body.data;
    expect(status.effective).toBe(true);
    expect(status.contractVersion).toBe('2026-12-path-a-v2');
    vi.stubEnv('RD_SYNC_TOKEN', 'synthetic-test');
    const authorized = await invoke('meegleWritebackClaim', undefined, {}, { authorization: 'Bearer synthetic-test' });
    expect(authorized.body.data).toEqual([]);
  });

  it('requires both switches and a valid route and revokes leased work without replay', async () => {
    await edit();
    expect(await jobs()).toHaveLength(0);
    await enable();
    vi.stubEnv('MEEGLE_WRITEBACK_ENABLED', undefined);
    await edit('Disabled', 2);
    expect(await jobs()).toHaveLength(0);
    vi.stubEnv('MEEGLE_WRITEBACK_ENABLED', 'true');
    await edit('Enabled', 3);
    const [pending] = await jobs();
    let version = 4;
    for (const [key, value] of [
      ['RD_MEEGLE_WRITEBACK_SPACE_KEY', undefined],
      ['RD_MEEGLE_WRITEBACK_SPACE_KEY', ' '],
      ['RD_MEEGLE_WRITEBACK_PROJECT_TYPE_KEY', undefined],
      ['RD_MEEGLE_WRITEBACK_TASK_TYPE_KEY', "invalid'key"],
      ['RD_MEEGLE_WRITEBACK_SUBTASK_TYPE_KEY', TYPES.task],
    ] as const) {
      vi.stubEnv(key, value);
      expect((await writebackStatus(db)).effective).toBe(false);
      await edit(`Local ${version}`, version);
      version += 1;
      expect(await jobs()).toHaveLength(1);
      expect(await claimWriteback(db, {})).toEqual([]);
      expect(() => validateEnvelope(pending)).toThrow('INVALID_WRITEBACK_ENVELOPE');
      configureRoute();
    }
    vi.stubEnv('MEEGLE_WRITEBACK_ENABLED', 'false');
    expect(await claimWriteback(db, {})).toEqual([]);
    vi.stubEnv('MEEGLE_WRITEBACK_ENABLED', 'true');
    const [job] = await claimWriteback(db, {});
    expect(await claimWriteback(db, receipt(job))).toMatchObject([{ permit_ms: 500 }]);
    expect(await claimWriteback(db, receipt(job))).toEqual([]);
    await toggleWriteback(db, { enabled: false, version: 1, reason: 'stop' }, '1');
    expect(await claimWriteback(db, receipt(job))).toEqual([]);
    await toggleWriteback(db, { enabled: true, version: 2, reason: 'start' }, '1');
    expect(await claimWriteback(db, {})).toEqual([]);
    expect((await jobs())[0].status).toBe('cancelled');
  });

  it('rolls back the business write and audit on outbox failure and deduplicates versions', async () => {
    await enable();
    await pg.exec("ALTER TABLE rd_meegle_writeback_outbox ADD CONSTRAINT test_fail CHECK (status <> 'pending')");
    try {
      await expect(edit()).rejects.toThrow();
      expect((await rows('SELECT * FROM rd_projects'))[0].name).toBe('Initial');
      expect(await rows('SELECT * FROM rd_node_audit_logs')).toHaveLength(0);
    } finally {
      await pg.exec('ALTER TABLE rd_meegle_writeback_outbox DROP CONSTRAINT test_fail');
    }
    await edit();
    await pg.transaction(tx => enqueueEdits(db, tx, actor, [{
      kind: 'project', row: { source: 'meegle', data_source: 'live', work_item_id: 'P1', name: 'Initial' },
      patch: { name: 'Changed', lock_version: 2 },
    }]));
    expect(await jobs()).toHaveLength(1);
    await expect(edit('Stale')).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
  });

  it('rejects writeback enqueue and dispatch for a deleted project and protects restore audits', async () => {
    await enable();
    await edit();
    await pg.exec("UPDATE rd_projects SET deleted_at=now()");
    await pg.transaction(tx => enqueueEdits(db, tx, actor, [{
      kind: 'project', row: { source: 'meegle', data_source: 'live', work_item_id: 'P1', name: 'Changed' },
      patch: { name: 'Next', lock_version: 3 },
    }]));
    expect(await jobs()).toHaveLength(1);
    expect(await claimWriteback(db, {})).toEqual([]);
    await pg.exec("INSERT INTO rd_node_audit_logs (action) VALUES ('project_restored')");
    await expect(pg.exec("UPDATE rd_node_audit_logs SET action='update' WHERE action='project_restored'"))
      .rejects.toThrow('immutable deletion');
    await expect(pg.exec("DELETE FROM rd_node_audit_logs WHERE action='project_restored'"))
      .rejects.toThrow('immutable deletion');
  });

  it('rejects wrong space, type, delete and non-allowlisted fields in PG and before dispatch', async () => {
    await enable();
    await updateIpdProject(db, { projectId: 'P1', expectedLockVersion: 1, name: 'New', grade: 'S' }, actor);
    const [job] = await jobs();
    expect(job).toMatchObject({ space_key: SPACE, entity_type: 'project', meegle_type_key: TYPES.project, after_json: { name: 'New' } });
    expect(job.changed_fields_json).toEqual(['name']);
    for (const patch of [{ space_key: 'other' }, { meegle_type_key: TYPES.task }, { operation: 'delete' },
      { entity_type: 'workflow' }, { after_json: { permissions: 'write' } }, { changed_fields_json: ['members'] }]) {
      expect(() => validateEnvelope({ ...job, ...patch })).toThrow();
      const key = Object.keys(patch)[0];
      await expect(pg.query(`UPDATE rd_meegle_writeback_outbox SET ${key}=$1`, [
        key.endsWith('_json') ? JSON.stringify(Object.values(patch)[0]) : Object.values(patch)[0],
      ])).rejects.toThrow();
    }
    expect(() => validateEnvelope({ ...job, after_json: { name: ['sample', 'example.invalid'].join('@') },
      echo_fingerprint: fingerprint({ name: ['sample', 'example.invalid'].join('@') }) })).toThrow();
  });

  it('ignores native and unbound targets and rejects an unsupported operation at enqueue', async () => {
    await enable();
    await createIpdTask(db, { projectId: 'P1', title: 'Local root' }, actor);
    await pg.exec("UPDATE rd_projects SET source='native',data_source='native'");
    await edit();
    await pg.transaction(tx => enqueueEdits(db, tx, actor, [{
      kind: 'task', row: { id: 1, source_system: 'meegle', external_item_type: '04', project_id: 'P1' },
      patch: { title: 'Unbound', lock_version: 2 },
    }]));
    await expect(pg.transaction(tx => enqueueEdits(db, tx, actor, [{
      kind: 'delete' as never, row: {}, patch: {},
    }]))).rejects.toThrow('INVALID_WRITEBACK_OPERATION');
    expect(await jobs()).toHaveLength(0);
  });

  it('converges full and workflow patches once, without synthetic fallback echoes or re-enqueue', async () => {
    await enable();
    await edit();
    const [job] = await claimWriteback(db, {});
    expect(await claimWriteback(db, {})).toEqual([]);
    expect(job).not.toHaveProperty('actor_user_id');
    await push(job);
    await push(job);
    const get = async () => (await rows('SELECT * FROM rd_projects'))[0];
    expect(await get()).toMatchObject({ last_pushed_fields_json: { name: 'Changed' },
      last_echo_fingerprint: job.echo_fingerprint, local_edited_fields: ['name'] });
    const patch = { mode: 'workflow_patch', workItemId: 'P1', fetchedAt, workflow: { stages: ['A'], nodes: [] } };
    await syncMeegleToDb(db, patch);
    expect((await get()).local_edited_fields).toEqual(['name']);
    await syncMeegleToDb(db, full('Changed'));
    expect(await get()).toMatchObject({ last_pushed_fields_json: {}, last_echo_fingerprint: null, local_edited_fields: [] });
    await edit('Third', 2);
    await push((await claimWriteback(db, {}))[0]);
    await syncMeegleToDb(db, { ...patch, projectPatch: { ...project, n: 'Third' } });
    expect((await get()).last_echo_fingerprint).toBeNull();
    await syncMeegleToDb(db, full('Remote'));
    expect((await get()).name).toBe('Remote');
    expect(await jobs()).toHaveLength(2);
    expect(await rows('SELECT * FROM rd_meegle_writeback_audit')).toHaveLength(2);
    await expect(pg.exec('UPDATE rd_meegle_writeback_audit SET duration_ms=0')).rejects.toThrow(/immutable/);
    await expect(pg.exec('DELETE FROM rd_meegle_writeback_audit')).rejects.toThrow(/immutable/);
  });

  it('preserves newer edits and serializes attempts per target', async () => {
    await enable();
    await edit();
    const [first] = await claimWriteback(db, {});
    await edit('Newer', 2);
    expect(await claimWriteback(db, {})).toEqual([]);
    await push(first);
    await syncMeegleToDb(db, full('Changed'));
    expect((await rows('SELECT * FROM rd_projects'))[0]).toMatchObject({
      name: 'Newer', local_edited_fields: ['name'], last_pushed_fields_json: {},
    });
    expect((await claimWriteback(db, {}))[0].after_json).toEqual({ name: 'Newer' });
  });

  it('checks the administrator switch before examining a legacy value', async () => {
    await pg.query('UPDATE rd_projects SET name=$1', ['x'.repeat(241)]);
    await edit();
    expect((await rows('SELECT name FROM rd_projects'))[0].name).toBe('Changed');
    expect(await jobs()).toEqual([]);
    await enable();
    await pg.query('UPDATE rd_projects SET name=$1', ['x'.repeat(241)]);
    await expect(edit('Second', 2)).rejects.toThrow('INVALID_WRITEBACK_ENVELOPE');
  });

  it('keeps list edits local through repeated inbound syncs even with writeback enabled', async () => {
    await pg.exec("INSERT INTO users VALUES ('41','local')");
    await enable();
    await updateIpdProject(db, {
      projectId: 'P1', expectedLockVersion: 1, localOnly: true, name: 'Local', productLine: '公研',
      stage: '验证', isKeyProject: true, projectCategory: '维护中', lpdtRoleCode: '41',
    }, actor);
    for (const upstream of ['Remote', 'Next']) {
      await syncMeegleToDb(db, full(upstream));
      expect((await rows('SELECT * FROM rd_projects'))[0]).toMatchObject({
        name: 'Local', line_name: '公研', stage: '验证', is_key_project: true, lpdt_role_code: 'local',
        project_category: '维护中', lock_version: 2,
        local_edited_fields: ['is_key_project', 'line_name', 'lpdt_role_code', 'name', 'project_category', 'stage'],
        raw_json: { project: { st: '验证', lv: '公司级', n: 'Local' } },
      });
    }
    expect(await jobs()).toEqual([]);
  });

  it('publishes only the project name and protects the local release date while consuming upstream workflow fields', async () => {
    await pg.exec("INSERT INTO users VALUES ('41','local')");
    await enable();
    await updateIpdProject(db, { projectId: 'P1', expectedLockVersion: 1, name: 'Local', stage: '验证',
      status: 'done', plannedReleaseDate: '2027-03-03', pvtDate: '2027-02-02', lpdtRoleCode: 'local' }, actor);
    const [job] = await claimWriteback(db, {});
    expect(job.type_key).toBe(TYPES.project);
    expect(job.after_json).toEqual({ name: 'Local' });
    expect(job.before_json).toEqual({ name: 'Initial' });
    expect(job.changed_fields_json).toEqual(['name']);
    const incoming = full('Upstream');
    await syncMeegleToDb(db, { ...incoming, projects: [{ ...incoming.projects[0],
      role_owners: [{ role_id: 'role_ce644c', owners: ['远端经理'] }] }] });
    expect((await rows('SELECT * FROM rd_projects'))[0]).toMatchObject({
      name: 'Local', stage: 'A', status: 'open', planned_release_date: '2027-03-03',
      lpdt_role_code: 'local', local_edited_fields: expect.arrayContaining(['lpdt_role_code', 'planned_release_date']),
    });
    expect(await jobs()).toHaveLength(1);
  });

  it('sends a single configured schedule and mapped P3 while keeping local echo values', async () => {
    vi.stubEnv('RD_MEEGLE_WRITEBACK_TASK_PRIORITY_FIELD_KEY', 'rank');
    vi.stubEnv('RD_MEEGLE_WRITEBACK_TASK_PRIORITY_P3_KEY', 'demo_low');
    vi.stubEnv('RD_MEEGLE_WRITEBACK_TASK_SCHEDULE_FIELD_KEY', 'span');
    await enable();
    const start = '2027-01-01';
    const end = '2027-01-15';
    await syncMeegleWorkItemsToDb(db, { tasks: [{ ...task, plannedStart: start }] });
    await updateIpdTask(db, 1, { status: 'done', ownerRole: 'test', actualEnd: end, lockVersion: 1 }, actor);
    expect(await jobs()).toEqual([]);
    await bulkEditWorkItems(db, { entityType: 'tasks', ids: [1], patch: { priority: 'P3', plannedEnd: end } }, actor);
    const [job] = await claimWriteback(db, {});
    expect(job.changed_fields_json).toEqual(['rank', 'span']);
    expect(job.before_json).toEqual({ rank: 'P1', span: { start_time: start, end_time: null } });
    expect(job.after_json).toEqual({ rank: 'demo_low', span: { start_time: start, end_time: end } });
    expect((await claimWriteback(db, receipt(job)))[0].after_json).toEqual(job.after_json);
    await push(job);
    const get = async () => (await rows('SELECT * FROM rd_ipd_tasks'))[0];
    expect((await get()).last_pushed_fields_json).toEqual({ priority: 'P3', planned_start: start, planned_end: end });
    await syncMeegleWorkItemsToDb(db, { tasks: [{ ...task, priority: 'P3', plannedStart: start, plannedEnd: end }] });
    expect((await get()).last_pushed_fields_json).toEqual({});
    vi.stubEnv('RD_MEEGLE_WRITEBACK_TASK_SCHEDULE_FIELD_KEY', undefined);
    await updateIpdTask(db, 1, { title: 'Changed', plannedStart: null, lockVersion: (await get()).lock_version }, actor);
    expect((await claimWriteback(db, {}))[0].after_json).toEqual({
      name: 'Changed', schedule: { start_time: null, end_time: end },
    });
  });

  it('uses a separate child option map and single date, and only creates with a relation key', async () => {
    vi.stubEnv('RD_MEEGLE_WRITEBACK_SUBTASK_PRIORITY_FIELD_KEY', 'child_rank');
    vi.stubEnv('RD_MEEGLE_WRITEBACK_SUBTASK_PRIORITY_P2_KEY', 'demo_normal');
    vi.stubEnv('RD_MEEGLE_WRITEBACK_SUBTASK_PLANNED_END_FIELD_KEY', 'due');
    vi.stubEnv('RD_MEEGLE_WRITEBACK_SUBTASK_RELATION_KEY', undefined);
    await enable();
    await syncMeegleWorkItemsToDb(db, { tasks: [task] });
    const input = { title: 'Child', parentTaskId: 1, projectId: 'P1', priority: 'P2',
      plannedStart: '2027-01-01', plannedEnd: '2027-01-02' };
    await createIpdTask(db, input, actor);
    expect(await jobs()).toEqual([]);
    vi.stubEnv('RD_MEEGLE_WRITEBACK_SUBTASK_RELATION_KEY', 'demo_child_link');
    const child = await createIpdTask(db, input, actor);
    const [job] = await claimWriteback(db, {});
    expect(job).toMatchObject({ type_key: TYPES.subtask, relation_key: 'demo_child_link', relation_type: 1,
      parent_external_id: 'T1', operation: 'create_subtask' });
    expect(job.after_json).toEqual({ name: 'Child', child_rank: 'demo_normal', due: '2027-01-02' });
    expect(job.before_json).toEqual({});
    await push(job, 'T2');
    await expect(updateIpdTask(db, child.id, { priority: 'P3', lockVersion: 2 }, actor))
      .rejects.toMatchObject({ code: 'INVALID_IPD_TASK_UPDATE' });
    await updateIpdTask(db, child.id, { plannedStart: null, status: 'done', lockVersion: 2 }, actor);
    expect(await jobs()).toHaveLength(1);
    await updateIpdTask(db, child.id, { plannedEnd: null, lockVersion: 3 }, actor);
    const [update] = await claimWriteback(db, {});
    expect(update.after_json).toEqual({ due: null });
    expect(update).not.toHaveProperty('relation_key');
    await expect(pg.exec("UPDATE rd_meegle_writeback_outbox SET changed_fields_json='[\"planned_start\"]'"))
      .rejects.toThrow();
  });

  it('routes 04 and 12 separately for single, bulk and child create and binds the returned ID', async () => {
    await enable();
    await syncMeegleWorkItemsToDb(db, { tasks: [task] });
    await updateIpdTask(db, 1, { title: 'Renamed', priority: 'P0', lockVersion: 1 }, actor);
    const [parent] = await claimWriteback(db, {});
    expect(parent).toMatchObject({ entity_type: 'task', meegle_type_key: TYPES.task, external_id: 'T1' });
    await push(parent);
    await syncMeegleWorkItemsToDb(db, { tasks: [{ ...task, title: 'Renamed' }] });
    expect((await rows('SELECT * FROM rd_ipd_tasks'))[0]).toMatchObject({
      priority: 'P0', local_edited_fields: ['priority'], last_pushed_fields_json: { priority: 'P0' },
    });
    await syncMeegleWorkItemsToDb(db, { tasks: [{ ...task, title: 'Renamed', priority: 'P0' }] });
    expect((await rows('SELECT * FROM rd_ipd_tasks'))[0].local_edited_fields).toEqual([]);
    const child = await createIpdTask(db, {
      title: 'Child', parentTaskId: 1, projectId: 'P1', description: 'Local notes', progress: 'Local progress',
    }, actor);
    const [create] = await claimWriteback(db, {});
    expect(create).toMatchObject({ entity_type: 'subtask', operation: 'create_subtask',
      meegle_type_key: TYPES.subtask, external_id: null, parent_external_id: 'T1' });
    expect(create.after_json).not.toHaveProperty('assignee_name');
    expect(create.after_json).not.toHaveProperty('description');
    expect(create.after_json).not.toHaveProperty('progress');
    const early = await syncMeegleWorkItemsToDb(db, { tasks: [{
      ...task, title: 'Child', externalItemType: '12', externalWorkItemId: 'T2', externalParentWorkItemId: 'T1',
    }] });
    expect(early.streams.tasks.skipped).toBe(1);
    await expect(push(create)).rejects.toThrow();
    await push(create, 'T2');
    const childRow = async () => (await rows("SELECT * FROM rd_ipd_tasks WHERE external_work_item_id='T2'"))[0];
    expect(await childRow()).toMatchObject({ id: child.id, source_system: 'meegle', external_item_type: '12' });
    await bulkEditWorkItems(db, { entityType: 'tasks', ids: [child.id, child.id, 999],
      patch: { priority: 'P2' } }, { ...actor, sourceChannel: 'mcp' });
    const [bulk] = await claimWriteback(db, {});
    expect(bulk).toMatchObject({ entity_type: 'subtask', external_id: 'T2', operation: 'update',
      source_channel: 'mcp', after_json: { priority: 'P2' } });
    await push(bulk);
    const wire = { ...task, title: 'Child', externalItemType: '12', externalWorkItemId: 'T2',
      externalParentWorkItemId: 'T1', priority: 'P2', status: 'todo', ownerRole: '研发工程师',
      plannedStart: null, plannedEnd: null, actualEnd: null };
    for (let i = 0; i < 3; i++) await syncMeegleWorkItemsToDb(db, {
      tasks: [{ ...wire, description: 'Remote', progress: 'Remote' }],
    });
    expect(await childRow()).toMatchObject({
      description: 'Local notes', progress: 'Local progress', local_edited_fields: ['description', 'progress'],
    });
    expect((await childRow()).last_echo_fingerprint).toBeNull();
    expect(await jobs()).toHaveLength(3);
  });

  it('attributes direct MCP calls without leaking channel state into other actions', async () => {
    await enable();
    const handler = tagMcpAction(async (_, next) => {
      await edit('From MCP');
      await next();
    });
    await handler({} as any, async () => { await edit('From UI', 2); });
    expect((await jobs()).map(job => job.source_channel)).toEqual(['mcp', 'workbench']);
  });

  it('does not retry an ambiguous child creation or attach a second external ID', async () => {
    await enable();
    await syncMeegleWorkItemsToDb(db, { tasks: [task] });
    await createIpdTask(db, { title: 'Child', parentTaskId: 1, projectId: 'P1' }, actor);
    const [job] = await claimWriteback(db, {});
    await ackWriteback(db, { ...receipt(job), success: false, errorCode: 'TIMEOUT', durationMs: 1000 });
    expect((await jobs())[0].status).toBe('dead_letter');
    expect((await rows('SELECT * FROM rd_ipd_tasks WHERE id=2'))[0].source_system).toBe('native');
  });

  it('backs off exponentially, rejects stale leases and dead-letters the fifth failure', async () => {
    await enable();
    await edit();
    let old: Row | undefined;
    for (let count = 1; count <= 5; count++) {
      const [job] = await claimWriteback(db, {});
      if (old) await expect(push(old)).rejects.toThrow();
      old = job;
      const request = { ...receipt(job), success: false, durationMs: 10, errorCode: 'RATE_LIMIT' };
      await ackWriteback(db, request);
      await ackWriteback(db, request);
      const [saved] = await jobs();
      expect(saved.retry_count).toBe(count);
      expect(+saved.next_retry_at - +saved.updated_at).toBe(1000 * 2 ** (count - 1));
      expect(await claimWriteback(db, {})).toEqual([]);
      await pg.exec('UPDATE rd_meegle_writeback_outbox SET next_retry_at=now()');
    }
    expect(await claimWriteback(db, {})).toEqual([]);
    expect((await writebackStatus(db)).deadLetters).toHaveLength(1);
    expect(await rows('SELECT * FROM rd_meegle_writeback_audit')).toHaveLength(5);
  });
});

const fixture = { pg, TYPES, actor, project, fetchedAt, full, task, rows, jobs, receipt, push, enable, edit, db };
export type WritebackFixture = typeof fixture;
registerWorkItemCases(fixture);
