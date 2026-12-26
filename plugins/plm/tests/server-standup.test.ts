import { PGlite, type Transaction } from '@electric-sql/pglite';
import type { Database } from '@nocobase/database';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { RD_WORKBENCH_COLLECTION_NAMES, RESTRICTED_REST_COLLECTION_NAMES } from '../src/server/collections';
import { createIpdOpsActions } from '../src/server/ipd-ops/actions';
import { ensureStandupSchema } from '../src/server/ipd-ops/standup-schema';
import {
  getStandupBoard, saveStandupFocus, saveStandupScope, markStandupItem, quickUpdateStandupItem, createStandupAction,
} from '../src/server/ipd-ops/standup-service';
import { computeMcpCapabilitiesFromRoles, getMcpToolByName } from '../src/server/mcp';
import { LOGGED_IN_ACTIONS, PLM_POLICY_ACTIONS } from '../src/server/plugin-access';
import { WRITE_INVALIDATION_NAMESPACES } from '../src/server/read-cache';
import { createWiringMockDb } from './fixtures/serverWiring';

vi.mock('@nocobase/database', () => ({ defineCollection: (value: unknown) => value }));
vi.mock('@nocobase/server', () => ({ Plugin: class {} }));

const pg = new PGlite();
const now = Date.parse('2026-12-23T15:59:59Z');
const admin = { userId: '9', roles: ['admin'] };
const member = { userId: '7', roles: ['rd_member'] };
const reader = { userId: '7', roles: ['rd_viewer'] };
const lineCode = 'alpha';
const task = { entityType: 'task', entityId: 101, projectId: 'A' };
const focus = { lineCode, focusItems: ['核对样机'], lockVersion: 0 };
const lines = [{ code: 'alpha', label: '甲线', enabled: true, order: 1 },
  { code: 'beta', label: '乙线', enabled: true, order: 2 }];
const privateTables = ['rd_standup_line_settings', 'rd_standup_item_marks'];
const sql = async (query: string, options?: { transaction?: Transaction; bind?: unknown[] }) =>
  [(await (options?.transaction ?? pg).query(query, options?.bind)).rows, {}];

beforeAll(async () => {
  const db = { sequelize: { getDialect: () => 'postgres', query: sql } } as unknown as Database;
  await ensureStandupSchema(db);
  await ensureStandupSchema(db);
});
beforeEach(async () => { await pg.exec('TRUNCATE rd_standup_line_settings, rd_standup_item_marks'); });
afterAll(async () => { await pg.close(); });

function fixture(platform = lines) {
  const host = createWiringMockDb();
  const add = (name: string, rows: Record<string, unknown>[]) => {
    host.collection({ name });
    host._tables.get(name)!.push(...rows);
  };
  const project = (id: string, owner = '7') => ({
    work_item_id: id, name: '样例' + id, line_name: '甲线', project_category: '进行中', source: 'native',
    project_members: [{ userId: owner }], status: 'open', deleted_at: null, template_key: 'std',
  });
  add('rd_projects', [project('A'), project('HIDDEN', '8'), { ...project('B'), line_name: '乙线' },
    { ...project('P'), project_category: '已暂停' }, { ...project('D'), deleted_at: '2026-12-01' }, project('C')]);
  add('rd_ipd_templates', [{ template_key: 'std', phases_json: [{ key: 'concept', label: '概念检查', order: 1 }] }]);
  const base = { project_id: 'A', lock_version: 1, title: '联调', source_system: 'native' };
  add('rd_ipd_tasks', [
    { ...base, id: 101, task_code: 'T-A', assignee_name: '成员甲', status: 'todo', planned_end: '2026-12-20' },
    { ...base, id: 102, project_id: 'HIDDEN', title: '不可见任务', assignee_user_id: '7', status: 'todo' },
    { ...base, id: 103, status: 'done' }, { ...base, id: 104, deleted_at: '2026-12-01' },
  ]);
  add('rd_ipd_risks', [{ ...base, id: 201, status: 'monitoring', risk_level: 'high' },
    { ...base, id: 202, project_id: 'C', status: 'closed', risk_level: 'high' }]);
  add('rd_ipd_issues', [{ ...base, id: 301, status: 'open', severity: 'S1' }]);
  add('rd_ipd_requirements', [{ ...base, id: 401, status: '开发中' }]);
  const node = { project_work_item_id: 'A', node_key: 'node_2_17', stage_key: 'concept', stage_label: '概念',
    node_type: 'gate', source: 'native', status: 'pre_review', lock_version: 1, name: '概念评审', archived: false };
  add('rd_workflow_nodes', [{ ...node, id: 501 }, { ...node, id: 502, node_key: 'other', node_type: 'activity' },
    { ...node, id: 503, node_key: 'removed', archived: true }]);
  for (const name of ['rd_workbox_audit_logs', 'rd_node_audit_logs', 'rd_mcp_audit_logs', 'rd_comments']) add(name, []);
  add('rolesUsers', [{ userId: '7', roleName: 'rd_member' }]);
  add('rd_admin_configs', [{ module: 'product_line', payload: [{ option_code: 'fallback', label: '甲线', enabled: true }] }]);
  // Host models and private SQL share a rollback boundary. Only private tables live in PGlite.
  const db = { ...host, sequelize: {
    ...host.sequelize,
    query: async (query: string, opts?: { transaction?: Transaction; bind?: unknown[] }) => {
      if (query.includes('rd_standup_')) return sql(query, opts);
      if (query.includes("'product_lines'")) return [[{ payload: { items: platform } }], {}];
      return [[], {}];
    },
    transaction: (fn: (tx: Transaction) => Promise<unknown>) => host.sequelize.transaction(() => pg.transaction(fn)),
  } } as unknown as Database;
  return { db, rows: (name: string) => host._tables.get(name)! };
}

it('keeps 119 native collections, idempotent constraints, indexes and six authenticated actions', async () => {
  expect(RD_WORKBENCH_COLLECTION_NAMES).toHaveLength(119);
  for (const table of privateTables) {
    expect(RESTRICTED_REST_COLLECTION_NAMES).toContain(table);
    expect(RD_WORKBENCH_COLLECTION_NAMES).not.toContain(table);
  }
  const indexes = await pg.query<{ indexname: string }>("SELECT indexname FROM pg_indexes WHERE tablename='rd_standup_item_marks'");
  expect(indexes.rows.map(row => row.indexname)).toEqual(expect.arrayContaining([
    'uq_rd_standup_mark_entity', 'idx_rd_standup_mark_proj', 'idx_rd_standup_mark_must',
  ]));
  await expect(pg.query("INSERT INTO rd_standup_line_settings(line_code,focus_items_json) VALUES ('A',$1::jsonb)",
    [JSON.stringify(['甲'.repeat(81)])])).rejects.toMatchObject({ code: '23514' });
  const actions = createIpdOpsActions(fixture().db);
  for (const suffix of ['BoardGet', 'FocusSave', 'ScopeSave', 'ItemMark', 'ItemQuickUpdate', 'ActionCreate']) {
    const name = 'ipdStandup' + suffix;
    expect(actions[name]).toBeTypeOf('function');
    expect(LOGGED_IN_ACTIONS).toContain(name);
    expect(PLM_POLICY_ACTIONS.has(name)).toBe(true);
    if (suffix !== 'BoardGet') expect(WRITE_INVALIDATION_NAMESPACES[name]).toEqual(['projects', 'ipd', 'overview']);
  }
});

it('intersects every child with membership, reads template stages and merges open risk with plan health', async () => {
  const { db, rows } = fixture();
  const board = await getStandupBoard(db, { lineCode }, member, now);
  expect(board.productLines.map(l => l.code)).toEqual(['alpha', 'beta']);
  expect(board.capabilities).toEqual({ canWrite: true, canManageStandup: false });
  expect(board.projects.map(p => p.projectId)).toEqual(['A', 'C']);
  expect(board.projects[0]).toMatchObject({ health: 'red', collapsed: false, stages: [{ stage: '概念检查', total: 2 }] });
  expect(board.projects[1]).toMatchObject({ health: 'green', collapsed: true });
  expect(board.projects[0].items.map(i => i.entityType).sort()).toEqual(['issue', 'requirement', 'review', 'risk', 'task']);
  expect(board.kpis).toEqual({ projects: 2, red: 1, overdue: 1, mustTalk: 0, passed: 0, pending: 4 });
  expect(board.people).toContainEqual(expect.objectContaining({ ownerName: '成员甲', overdue: 1 }));
  expect(JSON.stringify(board)).not.toMatch(/HIDDEN|不可见任务|assignee_user_id|project_members/);
  rows('rd_ipd_risks')[0].risk_level = 'low';
  rows('rd_workflow_nodes')[0].planned_end = '2026-12-02';
  rows('rd_workflow_nodes').push({ project_work_item_id: 'A', node_key: 'node_1_13', planned_end: '2026-12-01',
    status: 'done', actual_end: '2026-12-01' });
  expect((await getStandupBoard(db, {}, member, now)).projects[0]).toMatchObject({ warningLevel: 'level1', health: 'red' });
  expect((await getStandupBoard(fixture([]).db, {}, reader, now)).lineCode).toBe('fallback');
});

it('versions focus and scope together, filters hidden ids, and expires only the weekly focus', async () => {
  const { db } = fixture();
  await expect(saveStandupFocus(db, focus, member)).rejects.toMatchObject({ status: 403 });
  for (const focusItems of [['甲'.repeat(81)], ['甲', '乙', '丙', '丁']]) {
    await expect(saveStandupFocus(db, { ...focus, focusItems }, admin)).rejects.toMatchObject({ status: 400 });
  }
  expect(await saveStandupFocus(db, focus, admin, { now })).toMatchObject({ lockVersion: 1, weekStart: '2026-12-21' });
  await expect(saveStandupFocus(db, focus, admin, { now })).rejects.toMatchObject({ status: 409 });
  const scope = { lineCode, lockVersion: 1, pinnedProjectIds: ['P', 'HIDDEN'], excludedProjectIds: ['C'] };
  await expect(saveStandupScope(db, { ...scope, pinnedProjectIds: ['B'] }, admin)).rejects.toMatchObject({ status: 400 });
  await saveStandupScope(db, scope, admin, { now });
  const board = await getStandupBoard(db, {}, member, now);
  expect(board.settings).toMatchObject({ lockVersion: 2, focusItems: focus.focusItems, pinnedProjectIds: ['P'] });
  expect(board.projects.map(p => p.managedStatus)).toEqual(['pinned', 'default']);
  expect(board.candidates).toContainEqual(expect.objectContaining({ projectId: 'C', managedStatus: 'excluded' }));
  expect((await getStandupBoard(db, {}, member, now + 7 * 86400000)).settings).toMatchObject({
    focusItems: [], pinnedProjectIds: ['P'], excludedProjectIds: ['C'],
  });
});

it('checks the parent even for assigned tasks and resets only visible marks at the Shanghai day boundary', async () => {
  const { db } = fixture();
  const hidden = { ...task, projectId: 'HIDDEN', entityId: 102, passedToday: true };
  await expect(markStandupItem(db, hidden, member)).rejects.toMatchObject({ status: 403 });
  await expect(markStandupItem(db, { ...task, isMustTalk: true }, reader)).rejects.toMatchObject({ status: 403 });
  await markStandupItem(db, hidden, admin, { now });
  await markStandupItem(db, { ...task, isMustTalk: true }, member, { now });
  await markStandupItem(db, { ...task, passedToday: true }, member, { now });
  await markStandupItem(db, { ...task, entityId: 103, isMustTalk: true }, member, { now });
  expect((await getStandupBoard(db, {}, member, now)).kpis).toMatchObject({ passed: 1, mustTalk: 1 });
  expect((await getStandupBoard(db, {}, member, now + 1000)).kpis).toMatchObject({ passed: 0, mustTalk: 1 });
  for (const action of ['clean_closed_must_talk', 'reset_today_passed']) {
    expect(await markStandupItem(db, { lineCode, action }, member, { now })).toMatchObject({ changed: 1 });
    expect(await markStandupItem(db, { lineCode, action }, member, { now })).toMatchObject({ changed: 0 });
  }
  expect((await getStandupBoard(db, {}, admin, now)).kpis).toMatchObject({ passed: 1, mustTalk: 1 });
});

it('delegates updates, locks, review notes and comments without enabling approvals or moving records', async () => {
  const { db, rows } = fixture();
  const update = (entityType: string, entityId: number, patch: object, comment?: string) =>
    quickUpdateStandupItem(db, { projectId: 'A', entityType, entityId, lockVersion: 1, patch, comment }, member);
  await expect(update('review', 501, { status: 'done' })).rejects.toMatchObject({ status: 400 });
  await expect(update('task', 101, { projectId: 'B' })).rejects.toMatchObject({ status: 400 });
  await expect(update('task', 102, { status: 'done' })).rejects.toMatchObject({ status: 404 });
  await update('review', 501, { note: '补充试验报告' });
  expect(rows('rd_workflow_nodes')[0]).toMatchObject({ status: 'pre_review', note: '补充试验报告', lock_version: 2 });
  await update('task', 101, { progress: '完成初检' }, '复核数据');
  expect(rows('rd_comments')[0]).toMatchObject({ entity_type: 'task', entity_id: '101', body: '复核数据' });
  await expect(update('task', 101, { status: 'done' })).rejects.toMatchObject({ status: 409 });
  await update('issue', 301, { status: 'triaged', severity: 'S2' });
  expect(rows('rd_ipd_issues')[0]).toMatchObject({ status: 'triaged', severity: 'S2', lock_version: 3 });
  await update('risk', 201, { mitigationPlan: '增加复测' });
  expect(rows('rd_ipd_risks')[0].mitigation_plan).toBe('增加复测');
  await update('requirement', 401, { targetVersion: '试制版' });
  expect(rows('rd_ipd_requirements')[0].target_version).toBe('试制版');
});

it('rolls back failed comments and audit writes, creates actions with a mark in one transaction', async () => {
  const { db, rows } = fixture();
  await expect(quickUpdateStandupItem(db, { ...task, lockVersion: 1, patch: { progress: '复测' },
    comment: '<script></script>' }, member)).rejects.toMatchObject({ status: 400 });
  expect(rows('rd_ipd_tasks')[0].lock_version).toBe(1);
  const action = { projectId: 'A', title: '核对本周备料', isMustTalk: true };
  await expect(createStandupAction(db, { ...action, projectId: 'HIDDEN' }, member)).rejects.toMatchObject({ status: 403 });
  const audit = db.getCollection('rd_workbox_audit_logs')!.model;
  vi.spyOn(audit, 'create').mockRejectedValueOnce(new Error('audit failed'));
  await expect(createStandupAction(db, action, member)).rejects.toThrow('audit failed');
  expect(rows('rd_ipd_tasks')).toHaveLength(4);
  expect((await pg.query('SELECT * FROM rd_standup_item_marks')).rows).toHaveLength(0);
  const result = await createStandupAction(db, action, member);
  expect((await getStandupBoard(db, {}, member)).projects[0].items).toContainEqual(expect.objectContaining(result));
});

it('executes MCP tools through policy checks and commits the two write audits', async () => {
  const { db, rows } = fixture();
  function call(name: string, args: Record<string, unknown>, viewer = member) {
    const auth = { ...viewer, keyId: 'fixture', keyPrefix: '', keyName: 'fixture', numericUserId: Number(viewer.userId),
      displayName: '测试成员', ...computeMcpCapabilitiesFromRoles(viewer.roles, true) };
    return getMcpToolByName(name)!.execute(db, args, auth, new AbortController().signal);
  }
  await expect(call('plm_standup_focus_save', focus)).rejects.toMatchObject({ status: 403 });
  await expect(call('plm_standup_item_mark', { ...task, isMustTalk: true }, reader)).rejects.toMatchObject({ status: 403 });
  await call('plm_standup_focus_save', focus, admin);
  await call('plm_standup_item_mark', { ...task, isMustTalk: true });
  const board = await call('plm_standup_board_get', { lineCode });
  expect(board.data).toMatchObject({ settings: { focusItems: focus.focusItems }, kpis: { mustTalk: 1 } });
  expect(rows('rd_mcp_audit_logs').map(row => row.tool_name)).toEqual(['plm_standup_focus_save', 'plm_standup_item_mark']);
});
