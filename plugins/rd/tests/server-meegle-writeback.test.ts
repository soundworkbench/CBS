import { weeklyHistory } from '../src/server/weekly';
import { RD_PROJECTS_ADDITIVE_FIELDS } from '../src/server/ipd/collections';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({ defineCollection: (spec: unknown) => spec }));
vi.mock('@nocobase/server', () => ({ Plugin: class {} }));

import { READONLY_REST_COLLECTION_NAMES, RESTRICTED_REST_COLLECTION_NAMES } from '../src/server/collections';
import { updateIpdProject } from '../src/server/ipd/ipd-engine-service';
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
    CREATE TABLE rd_node_audit_logs (id serial,project_work_item_id text,node_key text,action text,
      actor_user_id text,actor_role text,source_channel text,before_json jsonb,after_json jsonb,idempotency_key text);
    CREATE TABLE rd_ipd_tasks (
      id serial PRIMARY KEY, project_id text, task_code text, title text, task_type text, phase text,
      priority text, status text, owner_role text, assignee_name text, assignee_user_id text,
      parent_task_id int, planned_start text, planned_end text, actual_end text, estimated_hours real,
      logged_hours real, requirement_id text, source_system text, lock_version int, synced_at timestamptz,
      external_work_item_id text UNIQUE, external_item_type text, external_parent_work_item_id text,
      local_edited_fields jsonb DEFAULT '[]',local_edited_at timestamptz,local_edited_by text);
    CREATE TABLE "rolesUsers" ("userId" text,"roleName" text);
    INSERT INTO "rolesUsers" VALUES ('23','rd_member'),('1','admin');`);
  vi.stubEnv('RD_MEEGLE_WRITEBACK_SPACE_KEY', undefined);
  await ensureWritebackSchema(db);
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
    TRUNCATE rd_project_weekly_snapshots,rd_projects,rd_ipd_tasks,rd_node_audit_logs,rd_meegle_writeback_outbox,rd_meegle_writeback_audit RESTART IDENTITY;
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

describe('Path A server outbox', () => {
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
    const child = await createIpdTask(db, { title: 'Child', parentTaskId: 1, projectId: 'P1' }, actor);
    const [create] = await claimWriteback(db, {});
    expect(create).toMatchObject({ entity_type: 'subtask', operation: 'create_subtask',
      meegle_type_key: TYPES.subtask, external_id: null, parent_external_id: 'T1' });
    expect(create.after_json).not.toHaveProperty('assignee_name');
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
    for (let i = 0; i < 3; i++) await syncMeegleWorkItemsToDb(db, { tasks: [wire] });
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
    await enable();
    const result = await save(weekly);
    expect(result.project.weekly).toEqual(weekly);
    const [job] = await claimWriteback(db, {});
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
    const [second] = await claimWriteback(db, {});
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
    await enable();
    await save({ completed: null }, 2);
    const [job] = await claimWriteback(db, {});
    expect(job.before_json).toEqual({ field_90147d: '周'.repeat(300) });
    expect(job.after_json).toEqual({ field_90147d: null });
    await pg.exec("UPDATE rd_projects SET source='native',data_source='native'");
    await save(weekly, 3);
    expect(await jobs()).toHaveLength(1);
    expect(await weeklyHistory(db, 'P1')).toEqual([{ ...weekly, weekStart: '2026-12-14' }]);
    expect(await rows('SELECT * FROM rd_node_audit_logs')).toHaveLength(3);
  });
});
