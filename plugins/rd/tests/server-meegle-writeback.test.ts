import { weeklyBoardSnapshots, weeklyHistory } from '../src/server/weekly';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({ defineCollection: (spec: unknown) => spec }));
vi.mock('@nocobase/server', () => ({ Plugin: class {} }));

import { READONLY_REST_COLLECTION_NAMES, RESTRICTED_REST_COLLECTION_NAMES } from '../src/server/collections';
import { createIpdIssue, listIpdIssues, updateIpdIssue } from '../src/server/ipd-ops/issues-service';
import { createIpdTimesheet, updateIpdTimesheet, deleteIpdTimesheet } from '../src/server/ipd-ops/timesheet-service';
import { createIpdRisk, updateIpdRisk, deleteIpdRisk } from '../src/server/ipd-ops/risks-service';
import { createIpdRequirement, listIpdRequirements, updateIpdRequirement } from '../src/server/ipd-ops/requirements-service';
import {
  IPD_OPS_WAVE2A_DDL_STATEMENTS, rdIpdIssuesCollection, rdIpdTimesheetsCollection,
  rdIpdRequirementsCollection, rdIpdRisksCollection,
} from '../src/server/ipd-ops/collections';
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
    CREATE TABLE "rolesUsers" ("userId" text,"roleName" text);
    INSERT INTO "rolesUsers" VALUES ('23','rd_member'),('1','admin');`);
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
    TRUNCATE rd_ipd_requirements,rd_ipd_risks,rd_ipd_issues,rd_ipd_timesheets,rd_project_weekly_snapshots,rd_projects,rd_workflow_nodes,rd_ipd_tasks,rd_node_audit_logs,rd_meegle_writeback_outbox,rd_meegle_writeback_audit RESTART IDENTITY;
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

  it('restricts every queue table and denies unverified administrators and anonymous workers', async () => {
    for (const table of WRITEBACK_TABLES) {
      expect(RESTRICTED_REST_COLLECTION_NAMES).toContain(table);
      expect(READONLY_REST_COLLECTION_NAMES).not.toContain(table);
    }
    const actions = writebackActions(db);
    const invoke = async (key: keyof typeof actions, id?: number, body = {}, headers = {}) => {
      const ctx: any = { db, headers, request: { method: key.endsWith('Status') ? 'GET' : 'POST', body, headers },
        state: id ? { currentUser: { id, roles: ['admin'] }, currentRole: 'admin' } : {}, status: 200 };
      await actions[key](ctx, async () => {});
      return ctx;
    };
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

  it('publishes only the project name and protects the local release date while consuming upstream workflow fields', async () => {
    await enable();
    await updateIpdProject(db, { projectId: 'P1', expectedLockVersion: 1, name: 'Local', stage: 'B',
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

describe('second batch of controlled work items', () => {
  const v3 = { contractVersion: '2026-12-path-a-v3' };
  const verifyCreate = (kind: string) => vi.stubEnv('RD_MEEGLE_WRITEBACK_' + kind.toUpperCase() + '_CREATE_VERIFIED', 'true');
  const issueCases = [
    ['hardware_dvt', 'issue', '10'], ['software_bug', 'defect', '06'],
  ] as const;
  const sheet = { entryDate: '2026-12-15', projectId: 'P1', projectName: 'Initial', department: 'Test',
    workType: 'testing', category: 'normal', hours: 3.5, transitHours: 1, summary: 'Verify' };
  const risk = { projectId: 'P1', title: 'Delivery', mitigationPlan: 'Check', riskLevel: 'high' };
  const req = { projectId: 'P1', externalItemType: '02', externalWorkItemId: 'R1', title: 'Initial' };
  beforeEach(async () => {
    const verified = {
      issue: 'title,priority,severity,repro_steps', defect: 'title,priority,severity,repro_steps',
      complaint: 'priority', risk: 'title,risk_level,mitigation_plan',
      timesheet: 'entry_date,hours,work_type,category,summary,project_id', requirement: 'title,priority,description',
    };
    for (const [kind, fields] of Object.entries(verified)) {
      vi.stubEnv('RD_MEEGLE_WRITEBACK_' + kind.toUpperCase() + '_FIELDS', fields);
      vi.stubEnv('RD_MEEGLE_WRITEBACK_' + kind.toUpperCase() + '_TYPE_KEY', 'demo_' + kind);
    }
    await ensureWritebackSchema(db);
    await enable();
  });

  it('requires an explicit nonempty list of verified fields', async () => {
    await syncMeegleWorkItemsToDb(db, { requirements: [req] });
    for (const fields of [undefined, '', ' ', 'title,unknown']) {
      vi.stubEnv('RD_MEEGLE_WRITEBACK_REQUIREMENT_FIELDS', fields);
      expect((await listIpdRequirements(db)).items[0].writebackEnabled).toBeFalsy();
      await expect(updateIpdRequirement(db, 1, { lockVersion: 1, title: 'Blocked' }, actor))
        .rejects.toMatchObject({ code: 'MEEGLE_RECORD_READONLY' });
    }
    expect(await jobs()).toEqual([]);
  });

  it('only advertises verified create choices when active', async () => {
    verifyCreate('issue');
    vi.stubEnv('RD_MEEGLE_WRITEBACK_ISSUE_PRIORITY_OPTIONS', 'P0,P2');
    expect((await listIpdIssues(db, { projectId: 'P1' })).createOptions).toEqual({
      hardware_dvt: { priority: ['P0','P2'], severity: ['S0','S1','S2','S3'] },
    });
    await toggleWriteback(db, { enabled: false, version: 1, reason: 'stop' }, '1');
    expect((await listIpdIssues(db)).createOptions).toBeUndefined();
  });

  it('requires a fresh permit and releases only failed fields after terminal failure', async () => {
    await syncMeegleWorkItemsToDb(db, { requirements: [req] });
    await updateIpdRequirement(db, 1, { lockVersion: 1, priority: 'P0', title: 'New' }, actor);
    const [job] = await claimWriteback(db, v3);
    await expect(push(job)).rejects.toThrow();
    expect((await jobs())[0].status).toBe('claimed');
    await claimWriteback(db, { ...v3, ...receipt(job) });
    await ackWriteback(db, { ...receipt(job), success: false, durationMs: 1, errorCode: 'REMOTE_ERROR' });
    const saved = async () => (await rows('SELECT * FROM rd_ipd_requirements'))[0];
    expect((await saved()).local_edited_fields).toEqual(['priority','title']);
    await pg.exec('UPDATE rd_meegle_writeback_outbox SET next_retry_at=now()');
    const [retry] = await claimWriteback(db, v3);
    await expect(push(retry)).rejects.toThrow();
    await updateIpdRequirement(db, 1, { lockVersion: 2, title: 'Later' }, actor);
    await updateIpdRequirement(db, 1, { lockVersion: 3, title: 'New' }, actor);
    await ackWriteback(db, { ...receipt(retry), success: false, durationMs: 1, errorCode: 'UNKNOWN_RESULT' });
    expect((await saved()).local_edited_fields).toEqual(['title']);
    await syncMeegleWorkItemsToDb(db, { requirements: [{ ...req, priority: 'P2' }] });
    expect(await saved()).toMatchObject({ title: 'New', priority: 'P2' });
    await toggleWriteback(db, { enabled: false, version: 1, reason: 'stop' }, '1');
    expect((await saved()).local_edited_fields).toEqual([]);
  });

  it.each([null, ''])('distinguishes omitted requirement links from explicit clears (%s)', async clear => {
    const child = { externalWorkItemId: 'R2', title: 'Child' };
    const sync = (patch: Row) => syncMeegleWorkItemsToDb(db, { requirements: [{ ...child, ...patch }] });
    await syncMeegleWorkItemsToDb(db, { requirements: [req, { ...child, projectId: 'P1',
      parentExternalWorkItemId: 'R1', reqLayer: 'system', source: '内部优化' }] });
    await updateIpdRequirement(db, 2, { priority: 'P0', lockVersion: 1 }, actor);
    const [job] = await claimWriteback(db, v3);
    await claimWriteback(db, { ...v3, ...receipt(job) });
    await push(job);
    const saved = async () => (await rows('SELECT * FROM rd_ipd_requirements WHERE id=2'))[0];
    expect((await sync({ projectId: 'P2' })).streams.requirements.deferredExternalWorkItemIds).toEqual(['R2']);
    expect((await sync({ priority: 'P0' })).streams.requirements.updated).toBe(1);
    expect(await saved()).toMatchObject({ project_id: 'P1', req_layer: 'system', source: '内部优化',
      parent_req_id: 1, local_edited_fields: [] });
    await sync({ projectId: undefined, parentExternalWorkItemId: undefined });
    expect(await saved()).toMatchObject({ project_id: 'P1', parent_req_id: 1 });
    await sync({ parentExternalWorkItemId: clear });
    expect(await saved()).toMatchObject({ project_id: 'P1', parent_req_id: null });
    await sync({ projectId: clear });
    expect((await saved()).project_id).toBeNull();
  });

  it('keeps native creates local by default even with all types enabled', async () => {
    for (const sourceType of ['customer_complaint', 'hardware_dvt', 'software_bug']) {
      await createIpdIssue(db, { title: 'Native', projectId: 'P1', sourceType }, actor);
    }
    await createIpdRisk(db, risk, actor);
    await createIpdTimesheet(db, sheet, actor);
    await createIpdRequirement(db, { projectId: 'P1', title: 'Local' }, actor);
    expect(await jobs()).toEqual([]);
    expect((await rows('SELECT * FROM rd_ipd_issues')).map(row => row.local_edited_fields)).toEqual([[], [], []]);
  });

  it('isolates the old worker and ignores malformed or colliding optional routes', async () => {
    vi.stubEnv('RD_MEEGLE_WRITEBACK_RISK_TYPE_KEY', TYPES.task);
    vi.stubEnv('RD_MEEGLE_WRITEBACK_ISSUE_TYPE_KEY', 'invalid key');
    vi.stubEnv('RD_MEEGLE_WRITEBACK_COMPLAINT_PRIORITY_FIELD_KEY', '_work_item_status');
    vi.stubEnv('RD_MEEGLE_WRITEBACK_TIMESHEET_TYPE_KEY', undefined);
    await ensureWritebackSchema(db);
    await syncMeegleWorkItemsToDb(db, { requirements: [req] });
    await updateIpdRequirement(db, 1, { priority: 'P0', lockVersion: 1 }, actor);
    await edit();
    expect(await writebackStatus(db)).toMatchObject({ effective: true, contractVersion: '2026-12-path-a-v2' });
    const [legacy] = await claimWriteback(db, { limit: 1 });
    expect(legacy.entity_type).toBe('project');
    expect(await claimWriteback(db, {})).toEqual([]);
    expect(await claimWriteback(db, { ...v3, ...receipt(legacy) })).toEqual([]);
    expect(await claimWriteback(db, receipt(legacy))).toMatchObject([{ permit_ms: 500 }]);
    const [next] = await claimWriteback(db, v3);
    expect(next.entity_type).toBe('requirement');
    expect(await claimWriteback(db, receipt(next))).toEqual([]);
    await push(legacy);
    expect((await jobs())[1].status).toBe('succeeded');
  });

  it('keeps native 8D records out of the Meegle priority edit path', async () => {
    const complaint = await createIpdIssue(db, {
      projectId: 'P1', title: 'Native complaint', sourceType: 'customer_complaint',
    }, actor);
    await expect(updateIpdIssue(db, complaint.id, { priority: 'P0', lockVersion: 1 }, actor))
      .rejects.toMatchObject({ code: 'COMPLAINT_REQUIRED' });
    expect(await jobs()).toEqual([]);
    expect(await rows('SELECT lock_version, local_edited_fields FROM rd_ipd_issues'))
      .toEqual([{ lock_version: 1, local_edited_fields: [] }]);
  });

  it('keeps paged complaint facets scoped while returning verified writeback and creation options', async () => {
    verifyCreate('issue');
    vi.stubEnv('RD_MEEGLE_WRITEBACK_ISSUE_PRIORITY_OPTIONS', 'P0,P2');
    await createIpdIssue(db, { projectId: 'P1', sourceType: 'customer_complaint', title: 'Native' }, actor);
    await syncMeegleWorkItemsToDb(db, { issues: ['C1', 'C2'].map(externalWorkItemId => ({
      projectId: 'P1', externalItemType: '11', externalWorkItemId, title: 'Synced', priority: 'P0',
    })) });
    const filter = { sourceType: 'customer_complaint', projectId: 'P1', page: 1, pageSize: 1 } as const;
    const native = await listIpdIssues(db, filter);
    expect(native).toMatchObject({ total: 1, complaintFacets: { projects: { P1: 1 } },
      items: [{ sourceSystem: 'native' }] });
    expect(native.items[0].writebackEnabled).toBeFalsy();
    const synced = await listIpdIssues(db, { ...filter, sourceSystem: 'meegle', page: 2 });
    expect(synced).toMatchObject({ total: 2, complaintFacets: { projects: { P1: 2 } },
      createOptions: { hardware_dvt: { priority: ['P0', 'P2'] } },
      items: [{ sourceSystem: 'meegle', writebackEnabled: true, writebackFields: ['priority'] }] });
    expect(await jobs()).toEqual([]);
  });

  it('only sends verified complaint priority and never uses synthetic text or defaults as echoes', async () => {
    const wire = { projectId: 'P1', externalItemType: '11', externalWorkItemId: 'C1', title: 'Generated' };
    const sync = (fields: Row) => syncMeegleWorkItemsToDb(db, { issues: [{ ...wire, ...fields }] });
    await sync({ priority: 'P0' });
    const change = (patch: Row) => updateIpdIssue(db, 1, { lockVersion: 1, ...patch }, actor);
    for (const patch of [{ title: 'Other' }, { reproSteps: 'Text' }, { rootCause: 'Text' },
      { severity: 'S2' }, { status: 'triaged' }, { priority: 'P3' }]) {
      await expect(change(patch)).rejects.toMatchObject({ code: 'MEEGLE_RECORD_READONLY' });
    }
    await change({ priority: 'P1' });
    const [job] = await claimWriteback(db, v3);
    expect(job).toMatchObject({ entity_type: 'complaint', type_key: 'demo_complaint', operation: 'update' });
    expect(job.after_json).toEqual({ priority: 'P1' });
    expect(job.before_json).toEqual({ priority: 'P0' });
    expect(await claimWriteback(db, { ...v3, ...receipt(job) })).toMatchObject([{ permit_ms: 500 }]);
    await push(job);
    await sync({ title: 'Different', status: 'triaged' });
    expect((await rows('SELECT * FROM rd_ipd_issues'))[0]).toMatchObject({
      title: 'Generated', status: 'triaged', local_edited_fields: ['priority'], last_pushed_fields_json: { priority: 'P1' },
    });
    await sync({ priority: 'P1' });
    expect((await rows('SELECT * FROM rd_ipd_issues'))[0].local_edited_fields).toEqual([]);
    expect(await jobs()).toHaveLength(1);
  });

  it('enforces field, option and update switches before tracking and dispatch', async () => {
    await syncMeegleWorkItemsToDb(db, { requirements: [req] });
    const update = (patch: Row) => updateIpdRequirement(db, 1, { lockVersion: 1, ...patch }, actor);
    vi.stubEnv('RD_MEEGLE_WRITEBACK_REQUIREMENT_UPDATE_ENABLED', 'false');
    await expect(update({ title: 'Denied' })).rejects.toMatchObject({ code: 'MEEGLE_RECORD_READONLY' });
    vi.stubEnv('RD_MEEGLE_WRITEBACK_REQUIREMENT_UPDATE_ENABLED', 'true');
    vi.stubEnv('RD_MEEGLE_WRITEBACK_REQUIREMENT_FIELDS', 'priority');
    vi.stubEnv('RD_MEEGLE_WRITEBACK_REQUIREMENT_PRIORITY_OPTIONS', 'P0,P1');
    await expect(update({ title: 'Denied' })).rejects.toMatchObject({ code: 'MEEGLE_RECORD_READONLY' });
    await expect(update({ priority: 'P2' })).rejects.toMatchObject({ code: 'MEEGLE_RECORD_READONLY' });
    expect((await rows('SELECT * FROM rd_ipd_requirements'))[0].local_edited_fields).toEqual([]);
    const hint = { writebackEnabled: true, writebackFields: ['priority'], writebackOptions: { priority: ['P0','P1'] } };
    expect((await listIpdRequirements(db)).items[0]).toMatchObject(hint);
    expect(await update({ priority: 'P0' })).toMatchObject(hint);
    vi.stubEnv('RD_MEEGLE_WRITEBACK_REQUIREMENT_PRIORITY_OPTIONS', 'P1');
    expect(await claimWriteback(db, v3)).toEqual([]);
    expect((await jobs())[0].status).toBe('dead_letter');
    expect((await rows('SELECT * FROM rd_ipd_requirements'))[0].local_edited_fields).toEqual([]);
    await syncMeegleWorkItemsToDb(db, { requirements: [{ ...req, priority: 'P1' }] });
    expect((await rows('SELECT * FROM rd_ipd_requirements'))[0].priority).toBe('P1');
  });

  it.each(issueCases)('binds %s only to its own type and consumes explicit observations', async (sourceType, kind, code) => {
    verifyCreate(kind);
    const issue = await createIpdIssue(db, { projectId: 'P1', title: 'Fault', sourceType,
      reproSteps: 'Observe', severity: 'S2', priority: 'P0', rootCause: 'Internal', ownerName: 'tester-1' }, actor);
    const [job] = await claimWriteback(db, v3);
    expect(job).toMatchObject({ operation: 'create', type_key: 'demo_' + kind, entity_type: kind, external_id: null });
    expect(job.after_json).toEqual({ name: 'Fault', description: 'Observe', severity: 'S2', priority: 'P0' });
    const wire = { externalWorkItemId: 'I1', externalItemType: code, projectId: 'P1', title: 'Fault' };
    const sync = (fields = {}) => syncMeegleWorkItemsToDb(db, { issues: [{ ...wire, ...fields }] });
    const delayed = (await sync()).streams.issues;
    expect(delayed.skipped).toBe(1);
    expect(delayed.deferredExternalWorkItemIds).toEqual(['I1']);
    await expect(push(job)).rejects.toThrow();
    await expect(push(job, 'I1')).rejects.toThrow();
    expect(await claimWriteback(db, { ...v3, ...receipt(job) })).toMatchObject([{ permit_ms: 500 }]);
    await expect(updateIpdIssue(db, issue.id, { sourceType: 'customer_complaint', lockVersion: 1 }, actor))
      .rejects.toMatchObject({ code: 'WRITEBACK_PENDING' });
    await push(job, 'I1');
    expect((await listIpdIssues(db)).items[0]).toMatchObject({ id: issue.id, writebackEnabled: true });
    expect((await sync({ externalItemType: code === '10' ? '06' : '10' })).streams.issues.skipped).toBe(1);
    await sync({ severity: 'S2' });
    const get = async () => (await rows('SELECT * FROM rd_ipd_issues'))[0];
    expect(await get()).toMatchObject({ priority: 'P0', root_cause: 'Internal', external_item_type: code,
      status: 'open', local_edited_fields: ['priority', 'repro_steps'] });
    await sync({ status: 'open', priority: 'P0', reproSteps: 'Observe' });
    expect((await get()).local_edited_fields).toEqual([]);
    await expect(updateIpdIssue(db, issue.id, { status: 'triaged', lockVersion: 4 }, actor))
      .rejects.toMatchObject({ code: 'MEEGLE_RECORD_READONLY' });
    if (code === '10') {
      await expect(updateIpdIssue(db, issue.id, { priority: 'P3', lockVersion: 4 }, actor))
        .rejects.toMatchObject({ code: 'MEEGLE_RECORD_READONLY' });
    }
    const priority = code === '06' ? 'P3' : 'P2';
    await updateIpdIssue(db, issue.id, { title: 'New', priority, lockVersion: 4 }, actor);
    const [update] = await claimWriteback(db, v3);
    expect(update.after_json).toEqual({ name: 'New', priority });
    expect(await claimWriteback(db, { ...v3, ...receipt(update) })).toMatchObject([{ permit_ms: 500 }]);
    await push(update);
    await sync({ title: 'New', priority, status: 'triaged' });
    await sync({ title: 'New' });
    expect((await get()).status).toBe('triaged');
    expect((await get()).last_echo_fingerprint).toBeNull();
    expect(await jobs()).toHaveLength(2);
  });

  it('updates requirements only and preserves newer edits across a partial echo', async () => {
    await createIpdRequirement(db, { projectId: 'P1', title: 'Local' }, actor);
    expect(await jobs()).toHaveLength(0);
    await syncMeegleWorkItemsToDb(db, { requirements: [req] });
    const update = (lockVersion: number, fields: Row) => updateIpdRequirement(db, 2, { lockVersion, ...fields }, actor);
    await expect(update(1, { projectId: 'other' })).rejects.toMatchObject({ code: 'MEEGLE_RECORD_READONLY' });
    await expect(update(1, { targetVersion: 'v1' })).rejects.toMatchObject({ code: 'MEEGLE_RECORD_READONLY' });
    await update(1, { title: 'Revised', priority: 'P0', description: 'A'.repeat(400) });
    const [job] = await claimWriteback(db, v3);
    expect(job.after_json).toEqual({ name: 'Revised', priority: 'P0', description: 'A'.repeat(400) });
    await update(2, { title: 'Next' });
    expect(await claimWriteback(db, { ...v3, ...receipt(job) })).toMatchObject([{ permit_ms: 500 }]);
    await push(job);
    await syncMeegleWorkItemsToDb(db, { requirements: [{ ...req, title: 'Revised', targetVersion: 'v1', description: '' }] });
    const [saved] = await rows('SELECT * FROM rd_ipd_requirements WHERE id=2');
    expect(saved).toMatchObject({ title: 'Next', target_version: 'v1', priority: 'P0', local_edited_fields: ['description','priority','title'] });
    expect(saved.last_pushed_fields_json).toEqual({ priority: 'P0', description: 'A'.repeat(400) });
    expect((await claimWriteback(db, v3))[0].after_json).toEqual({ name: 'Next' });
    expect(await jobs()).toHaveLength(2);
  });

  it('keeps sheet ownership local, respects the daily limit and merges numeric hour echoes', async () => {
    verifyCreate('timesheet');
    const created = await createIpdTimesheet(db, sheet, actor);
    const [job] = await claimWriteback(db, v3);
    expect(job.after_json).toEqual({ entry_date: sheet.entryDate, hours: 3.5, work_type: 'testing',
      category: 'normal', summary: 'Verify', project_id: 'P1' });
    expect(await claimWriteback(db, { ...v3, ...receipt(job) })).toMatchObject([{ permit_ms: 500 }]);
    await expect(deleteIpdTimesheet(db, created.id, actor)).rejects.toMatchObject({ code: 'WRITEBACK_PENDING' });
    await push(job, 'S1');
    await expect(deleteIpdTimesheet(db, created.id, actor)).rejects.toMatchObject({ code: 'MEEGLE_RECORD_READONLY' });
    const update = { hours: 4, lockVersion: 2 };
    const other = { ...actor, userId: '24' };
    await expect(updateIpdTimesheet(db, created.id, update, other)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(updateIpdTimesheet(db, created.id, update, other, ['admin'])).rejects.toMatchObject({ code: 'FORBIDDEN_WRITE_ROLE' });
    await updateIpdTimesheet(db, created.id, update, actor);
    const [change] = await claimWriteback(db, v3);
    expect(change.after_json).toEqual({ hours: 4 });
    expect(await claimWriteback(db, { ...v3, ...receipt(change) })).toMatchObject([{ permit_ms: 500 }]);
    await push(change);
    const wire = { externalItemType: '05', externalWorkItemId: 'S1' };
    const sync = (fields: Row) => syncMeegleWorkItemsToDb(db, { timesheets: [{ ...wire, ...fields }] });
    await expect(sync({ submittedByUserId: '24' })).rejects.toMatchObject({ code: 'INVALID_SYNC_PAYLOAD' });
    expect((await sync({ externalWorkItemId: 'S2', hours: 1 })).totals.skipped).toBe(1);
    await sync({ hours: 4, entryDate: sheet.entryDate, summary: sheet.summary, projectId: 'P1', workType: 'testing' });
    const get = async () => (await rows('SELECT * FROM rd_ipd_timesheets'))[0];
    expect((await get()).local_edited_fields).toEqual(['category']);
    await sync({ category: 'normal' });
    expect((await get()).last_echo_fingerprint).toBeNull();
    expect((await sync({ hours: 24 })).totals.skipped).toBe(1);
    await sync({ hours: 6 });
    expect(Number((await get()).total_hours)).toBe(7);
    expect((await get()).submitted_by_user_id).toBe('23');
    expect(await jobs()).toHaveLength(2);
  });

  it('rechecks the risk binding, prevents deletes and rejects forged routing, keys and stale versions', async () => {
    vi.stubEnv('RD_MEEGLE_WRITEBACK_RISK_RISK_LEVEL_FIELD_KEY', 'rank');
    verifyCreate('risk');
    const created = await createIpdRisk(db, risk, actor);
    const [job] = await claimWriteback(db, v3);
    expect(job.after_json).toEqual({ name: 'Delivery', rank: 'high', mitigation_plan: 'Check' });
    await claimWriteback(db, { ...v3, ...receipt(job) });
    await expect(deleteIpdRisk(db, created.id)).rejects.toMatchObject({ code: 'WRITEBACK_PENDING' });
    await push(job, 'K1');
    await expect(updateIpdRisk(db, created.id, { status: 'closed', lockVersion: 2 }, actor))
      .rejects.toMatchObject({ code: 'MEEGLE_RECORD_READONLY' });
    await expect(deleteIpdRisk(db, created.id)).rejects.toMatchObject({ code: 'MEEGLE_RECORD_READONLY' });
    const updated = await updateIpdRisk(db, created.id, { mitigationPlan: 'Recheck', lockVersion: 2 }, actor);
    expect(updated).toMatchObject({ writebackEnabled: true, writebackFields: ['title','risk_level','mitigation_plan'],
      writebackOptions: { risk_level: ['high','medium','low'] } });
    await expect(updateIpdRisk(db, created.id, { title: 'Late', lockVersion: 2 }, actor))
      .rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
    const saved = (await jobs())[1];
    for (const patch of [{ operation: 'delete' }, { space_key: 'other' }, { meegle_type_key: 'demo_defect' },
      { after_json: { owner_name: 'tester-1' }, changed_fields_json: ['owner_name'] }]) {
      expect(() => validateEnvelope({ ...saved, ...patch })).toThrow();
    }
    await expect(pg.exec("UPDATE rd_meegle_writeback_outbox SET operation='delete' WHERE id=2")).rejects.toThrow();
    await pg.exec("UPDATE rd_ipd_risks SET external_item_type='10'");
    expect(await claimWriteback(db, v3)).toEqual([]);
    expect(await jobs()).toHaveLength(2);
  });

  it('denies unverified members and rolls back native creation if the outbox rejects an event', async () => {
    verifyCreate('issue');
    verifyCreate('risk');
    await expect(createIpdIssue(db, { projectId: 'P1', title: 'Test' }, { ...actor, userId: '99' }))
      .rejects.toMatchObject({ code: 'FORBIDDEN_WRITE_ROLE' });
    expect(await rows('SELECT * FROM rd_ipd_issues')).toHaveLength(0);
    await pg.exec("ALTER TABLE rd_meegle_writeback_outbox ADD CONSTRAINT test_fail CHECK (status <> 'pending')");
    try {
      await expect(createIpdRisk(db, risk, actor)).rejects.toThrow();
      expect(await rows('SELECT * FROM rd_ipd_risks')).toHaveLength(0);
    } finally {
      await pg.exec('ALTER TABLE rd_meegle_writeback_outbox DROP CONSTRAINT test_fail');
    }
    expect(await jobs()).toHaveLength(0);
  });

  it('requires the route and both switches, excludes native projects and does not replay uncertain creates', async () => {
    verifyCreate('risk');
    await createIpdRisk(db, { ...risk, projectId: 'NAT-1' }, actor);
    vi.stubEnv('RD_MEEGLE_WRITEBACK_RISK_TYPE_KEY', undefined);
    await createIpdRisk(db, risk, actor);
    vi.stubEnv('RD_MEEGLE_WRITEBACK_RISK_TYPE_KEY', 'demo_risk');
    vi.stubEnv('MEEGLE_WRITEBACK_ENABLED', 'false');
    await createIpdRisk(db, risk, actor);
    vi.stubEnv('MEEGLE_WRITEBACK_ENABLED', 'true');
    await toggleWriteback(db, { version: 1, enabled: false, reason: 'stop' }, '1');
    await createIpdRisk(db, risk, actor);
    expect(await jobs()).toHaveLength(0);
    await toggleWriteback(db, { version: 2, enabled: true, reason: 'resume' }, '1');
    await createIpdRisk(db, risk, actor);
    const [job] = await claimWriteback(db, v3);
    await ackWriteback(db, { ...receipt(job), success: false, errorCode: 'TIMEOUT', durationMs: 50 });
    expect((await jobs())[0].status).toBe('dead_letter');
    expect(await claimWriteback(db, v3)).toEqual([]);
  });

  it('upgrades a v2 operation check in place and retains the field and type fences', async () => {
    await edit('Keep');
    await pg.exec(`ALTER TABLE rd_meegle_writeback_outbox DROP CONSTRAINT rd_wb_operation_v5,
      ADD CHECK ((operation='update' AND external_id IS NOT NULL) OR
        (operation='create_subtask' AND entity_type='subtask' AND parent_external_id IS NOT NULL));
      ALTER TABLE rd_meegle_writeback_outbox RENAME CONSTRAINT rd_wb_fields_v5 TO rd_wb_fields_v2`);
    await ensureWritebackSchema(db);
    await ensureWritebackSchema(db);
    expect((await writebackStatus(db)).contractVersion).toBe('2026-12-path-a-v2');
    expect((await writebackStatus(db)).itemContractVersion).toBe('2026-12-path-a-v3');
    verifyCreate('risk');
    await createIpdRisk(db, risk, actor);
    expect((await jobs()).map(j => j.operation)).toEqual(['update', 'create']);
    await expect(pg.exec("UPDATE rd_meegle_writeback_outbox SET meegle_type_key='demo_issue' WHERE id=2"))
      .rejects.toThrow('invalid writeback route');
    await expect(pg.exec(`UPDATE rd_meegle_writeback_outbox SET after_json='{"assignee":"tester-1"}' WHERE id=2`))
      .rejects.toThrow();
  });

  it('keeps bulk issue edits in the original transaction and never publishes the owner', async () => {
    await syncMeegleWorkItemsToDb(db, { issues: [{
      projectId: 'P1', title: 'Fault', externalItemType: '06', externalWorkItemId: 'I9',
    }] });
    await bulkEditWorkItems(db, { entityType: 'issues', ids: [1], patch: { severity: 'S2' } }, actor);
    const [job] = await claimWriteback(db, v3);
    expect(job.entity_type).toBe('defect');
    expect(job.after_json).toEqual({ severity: 'S2' });
    expect(await claimWriteback(db, { ...v3, ...receipt(job) })).toMatchObject([{ permit_ms: 500 }]);
    await push(job);
    expect((await rows('SELECT * FROM rd_ipd_issues'))[0].local_edited_fields).toEqual(['severity']);
    expect(await rows('SELECT * FROM rd_meegle_writeback_audit')).toHaveLength(1);
  });
});

describe('项目周会同步', () => {
  const at = Date.parse(fetchedAt);
  const weekly = { completed: '评审完成', nextPlan: '开始验证', risks: '延期', required: false };
  const wire = { field_90147d: '评审完成', field_e73934: '开始验证', field_ec94b9: '延期', field_9385be: false };
  const sync = (fields: Row, time = fetchedAt) => syncMeegleToDb(db, {
    ...full('Initial'), fetchedAt: time, projects: [{ ...project, ...fields }],
  });
  const save = (changes: Row, expectedLockVersion = 1, time = at) =>
    updateIpdProject(db, { projectId: 'P1', expectedLockVersion, weekly: changes }, actor, time);
  const get = async () => (await rows('SELECT * FROM rd_projects'))[0];

  const v2 = { contractVersion: '2026-12-path-a-v2' };
  const capable = { ...v2, supportsWeekly: true };
  const weeklySwitch = 'RD_MEEGLE_WRITEBACK_WEEKLY_ENABLED';

  it('仅开全局双开关时周会仅落本地与当周快照，混合编辑仍可发送名称', async () => {
    vi.stubEnv(weeklySwitch, undefined);
    await enable();
    expect((await save(weekly)).project.weekly).toEqual(weekly);
    expect(await weeklyHistory(db, 'P1')).toEqual([{ ...weekly, weekStart: '2026-12-14' }]);
    expect(await jobs()).toEqual([]);
    expect(await claimWriteback(db, v2)).toEqual([]);
    expect(await claimWriteback(db, capable)).toEqual([]);
    await updateIpdProject(db, { projectId: 'P1', expectedLockVersion: 2, name: 'Renamed',
      weekly: { required: true } }, actor, at);
    const [job] = await claimWriteback(db, v2);
    expect(job.after_json).toEqual({ name: 'Renamed' });
    expect(job.before_json).toEqual({ name: 'Initial' });
    expect((await get()).weekly_required).toBe(true);
  });

  it('领取和发送前均校验独立开关及显式能力，旧客户端不能领取存量混合任务', async () => {
    vi.stubEnv(weeklySwitch, 'true');
    await enable();
    await updateIpdProject(db, { projectId: 'P1', expectedLockVersion: 1, name: 'Renamed', weekly }, actor, at);
    expect(await claimWriteback(db, {})).toEqual([]);
    expect(await claimWriteback(db, v2)).toEqual([]);
    expect(await claimWriteback(db, { ...v2, supportsWeekly: false })).toEqual([]);
    vi.stubEnv(weeklySwitch, 'false');
    expect(await claimWriteback(db, capable)).toEqual([]);
    expect((await jobs())[0].status).toBe('pending');
    vi.stubEnv(weeklySwitch, 'true');
    const [job] = await claimWriteback(db, capable);
    expect(job.after_json).toEqual({ ...wire, name: 'Renamed' });
    expect(await claimWriteback(db, { ...v2, ...receipt(job) })).toEqual([]);
    vi.stubEnv(weeklySwitch, 'false');
    expect(await claimWriteback(db, { ...capable, ...receipt(job) })).toEqual([]);
    vi.stubEnv(weeklySwitch, 'true');
    expect(await claimWriteback(db, { ...capable, ...receipt(job) })).toMatchObject([{ permit_ms: 500 }]);
  });

  it.each([
    [true, true], [false, false], ['是', true], ['否', false], ['2xwb13xrj', true], ['fk956l6s0', false],
  ] as const)('入站与项目更新统一解析周会选项 %s', async (value, expected) => {
    await sync({ fields: [{ field_key: 'field_9385be', field_value: value }] });
    expect((await get()).weekly_required).toBe(expected);
    await save({ required: !expected }, 2);
    expect((await save({ required: value }, 3)).project.weekly?.required).toBe(expected);
    expect(await weeklyBoardSnapshots(db, '2026-12-14', ['P1'])).toMatchObject([{ projectId: 'P1', required: expected }]);
    expect(await weeklyBoardSnapshots(db, '2026-12-07', ['P1'])).toEqual([]);
    expect(await weeklyBoardSnapshots(db, '2026-12-14', ['P2'])).toEqual([]);
  });

  it('升级旧版 v3 白名单后保留待发项目，并允许四项周会字段入队', async () => {
    vi.stubEnv(weeklySwitch, 'true');
    await enable();
    await edit('Keep');
    await pg.exec(`ALTER TABLE rd_meegle_writeback_outbox
      DROP CONSTRAINT rd_wb_fields_v5,
      ADD CONSTRAINT rd_wb_fields_v3 CHECK (entity_type <> 'project' OR (after_json - 'name') = '{}'::jsonb)`);
    await ensureWritebackSchema(db);
    await ensureWritebackSchema(db);
    await save(weekly, 2);
    expect(await jobs()).toMatchObject([
      { status: 'pending', after_json: { name: 'Keep' } },
      { status: 'pending', after_json: {
        weekly_completed: weekly.completed, weekly_next_plan: weekly.nextPlan,
        weekly_risks: weekly.risks, weekly_required: false,
      } },
    ]);
    await expect(pg.exec(`UPDATE rd_meegle_writeback_outbox SET after_json='{"field_a2baac":"bad"}' WHERE id=2`))
      .rejects.toThrow('rd_wb_fields_v5');
  });

  it('新列均可空且具备原生控件和标题，历史表隔离 REST', async () => {
    const added = RD_PROJECTS_ADDITIVE_FIELDS.filter(f => f.name.startsWith('weekly_'));
    expect(added).toHaveLength(5);
    for (const field of added) {
      expect(field.allowNull).toBe(true);
      expect(field.interface).toBeTruthy();
      expect(field.uiSchema?.title).toBeTruthy();
      expect((await get())[field.name]).toBeNull();
    }
    expect(RESTRICTED_REST_COLLECTION_NAMES).toContain('rd_project_weekly_snapshots');
    expect(READONLY_REST_COLLECTION_NAMES).not.toContain('rd_project_weekly_snapshots');
  });

  it('全量只认键，冲突同名不串号，同周幂等，跨周保留，旧包不回滚', async () => {
    const fields = [
      { field_key: 'field_a2baac', field_name: '下周计划', field_value: '同名干扰' },
      ...Object.entries(wire).map(([field_key, field_value]) => ({ field_key, field_value })),
    ];
    await sync({ fields });
    await sync({ fields });
    expect(await get()).toMatchObject({ weekly_next_plan: '开始验证', lock_version: 2, weekly_required: false });
    expect(await weeklyHistory(db, 'P1')).toEqual([{ ...weekly, weekStart: '2026-12-14' }]);
    await sync({ field_e73934: '试产' }, '2026-12-17T01:00:00Z');
    await sync({ field_9385be: '是', field_ec94b9: null }, '2026-12-20T16:00:00Z');
    await sync({ fields });
    expect(await weeklyHistory(db, 'P1')).toEqual([
      { ...weekly, nextPlan: '试产', required: true, risks: null, weekStart: '2026-12-21' },
      { ...weekly, nextPlan: '试产', weekStart: '2026-12-14' },
    ]);
    expect(await weeklyHistory(db, 'P2')).toEqual([]);
    expect(await get()).toMatchObject({ weekly_required: true, weekly_next_plan: '试产', weekly_risks: null });
    expect(await jobs()).toEqual([]);
  });

  it('回写只发白名单，增量只释放匹配回声，新本地修改保持保护', async () => {
    vi.stubEnv(weeklySwitch, 'true');
    await enable();
    const result = await save(weekly);
    expect(result.project.weekly).toEqual(weekly);
    const [job] = await claimWriteback(db, capable);
    expect(job.after_json).toEqual(wire);
    expect(job.changed_fields_json).toEqual(Object.keys(wire));
    expect(job.before_json).toEqual(Object.fromEntries(Object.keys(wire).map(key => [key, null])));
    await push(job);
    await save({ nextPlan: '复核' }, 2);
    await syncMeegleToDb(db, { mode: 'workflow_patch', fetchedAt, workItemId: 'P1',
      workflow: { stages: ['A'], nodes: [] }, projectPatch: { ...project, field_9385be: 0, field_e73934: '开始验证' } });
    expect(await get()).toMatchObject({
      weekly_next_plan: '复核', weekly_required: false,
      local_edited_fields: ['weekly_completed', 'weekly_next_plan', 'weekly_risks'],
      last_pushed_fields_json: { weekly_completed: weekly.completed, weekly_risks: weekly.risks },
    });
    expect(await weeklyHistory(db, 'P1')).toEqual([{ ...weekly, nextPlan: '复核', weekStart: '2026-12-14' }]);
    const [second] = await claimWriteback(db, capable);
    expect(second.after_json).toEqual({ field_e73934: '复核' });
    await push(second);
    await sync({ ...wire, field_e73934: '复核' });
    expect((await get()).local_edited_fields).toEqual([]);
    expect(await jobs()).toHaveLength(2);
  });

  it('拒绝非法输入、重复键、越界与过期版本，不写审计和快照', async () => {
    for (const change of [{ field_a2baac: '禁止' }, { required: 'false' }, { risks: 'x'.repeat(4001) }]) {
      await expect(save(change)).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    }
    await expect(sync({ ...wire, fields: [{ field_key: 'field_e73934', field_value: '重复' }] }))
      .rejects.toMatchObject({ code: 'INVALID_SYNC_PAYLOAD' });
    await expect(save(weekly, 2)).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
    expect(await rows('SELECT * FROM rd_node_audit_logs')).toEqual([]);
    expect(await weeklyHistory(db, 'P1')).toEqual([]);
  });

  it('本地项目与关闭回写时正常留存长文本和清空记录', async () => {
    await save({ completed: '周'.repeat(300) });
    expect(await jobs()).toEqual([]);
    vi.stubEnv(weeklySwitch, 'true');
    await enable();
    await save({ completed: null }, 2);
    const [job] = await claimWriteback(db, capable);
    expect(job.before_json).toEqual({ field_90147d: '周'.repeat(300) });
    expect(job.after_json).toEqual({ field_90147d: null });
    await pg.exec("UPDATE rd_projects SET source='native',data_source='native'");
    await save(weekly, 3);
    expect(await jobs()).toHaveLength(1);
    expect(await weeklyHistory(db, 'P1')).toEqual([{ ...weekly, weekStart: '2026-12-14' }]);
    expect(await rows('SELECT * FROM rd_node_audit_logs')).toHaveLength(3);
  });
});
