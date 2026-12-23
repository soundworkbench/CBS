import { describe, expect, it, vi } from 'vitest';
vi.mock("@nocobase/database", () => ({ defineCollection: (c: any) => c }));
import { createMockDb } from './ipd-ops-fixture';
import { deleteIpdProject, deleteIpdIssue, deleteIpdRisk, deleteIpdTask } from '../src/server/ipd-ops/soft-delete';
import { createIpdTask, listIpdTasks, updateIpdTask } from '../src/server/ipd-ops/tasks-service';
import { listIpdIssues } from '../src/server/ipd-ops/issues-service';
import { listIpdRisks } from '../src/server/ipd-ops/risks-service';
import { installActiveScopes } from '../src/server/ipd-ops/soft-delete-schema';
import { createDeleteActions } from '../src/server/ipd-ops/delete-actions';
import { saveRule, reminderSettings } from '../src/server/plm/signoff-reminders';
import { onTaskAssigned } from '../src/server/ipd-ops/task-notification';
import { syncMeegleWorkItemsToDb } from '../src/server/ipd-ops/meegle-workitems-sync-service';
import { bulkEditWorkItems } from '../src/server/power-ux/bulk-edit-service';
import { searchCommandPalette } from '../src/server/power-ux/command-search-service';
import { forProjectViewer, invalidateMembership, ProjectScope } from '../src/server/project-scope';

const creator = { actorId: '1', actorRoles: ['rd_member'], expectedLockVersion: 1 };
const admin = { ...creator, actorId: '9', actorRoles: ['admin'] };
const manager = { ...creator, actorId: '3' };
const project = { projectId: 'A', confirmName: '样机验证', lockVersion: 1 };
const input = { source_system: 'native', project_id: 'A', created_by_user_id: '1', lock_version: 1 };
const tables = ['rd_projects', 'rd_ipd_risks', 'rd_ipd_requirements', 'rd_node_audit_logs', 'rd_workflow_nodes', 'users',
  'rd_prereview_checklists', 'rd_prereview_runs', 'rd_plm_files', 'rd_node_deliverables', 'rd_plm_ecns',
  'rd_feishu_approval_cards', 'rd_plm_bom_baselines', 'rolesUsers'];
async function setup(source: unknown = 'native', dataSource: unknown = source, explicit = false) {
  const db = createMockDb(tables);
  const model = (name: string) => db.getCollection(name).model;
  await model('rd_projects').create({
    source: explicit ? source : (source ?? null),
    data_source: explicit ? dataSource : (dataSource ?? null),
    work_item_id: 'A', lock_version: 1, name: project.confirmName, lpdt_role_code: '示例丙',
  });
  await model('rd_workflow_nodes').create({ project_work_item_id: 'A', node_key: 'gate', status: 'in_progress', source });
  await model('rd_prereview_checklists').create({ project_work_item_id: 'A', verdict: 'pending' });
  await model('users').create({ id: 3, nickname: '示例丙' });
  return { db, model };
}
describe('本地工作项删除', () => {
  for (const [table, remove, list] of [
    ['rd_ipd_tasks', deleteIpdTask, listIpdTasks], ['rd_ipd_issues', deleteIpdIssue, listIpdIssues],
    ['rd_ipd_risks', deleteIpdRisk, listIpdRisks],
  ] as const) {
    it(table + ' rejects external records and unrelated users, including an assignee', async () => {
      const { db, model } = await setup();
      const { id } = await model(table).create({ ...input, owner_user_id: '2', assignee_user_id: '2' });
      await expect(remove(db, id, { ...creator, actorId: '2', actorRoles: ['pdt_manager'] }))
        .rejects.toMatchObject({ status: 403 });
      await expect(remove(db, id, { ...creator, expectedLockVersion: 2 })).rejects.toMatchObject({ status: 409 });
      for (const fields of [
        { source_system: 'meegle' }, { source_system: null }, { source_system: undefined },
        { source_system: '' }, { source_system: 'unknown' },
        { external_work_item_id: 'B' }, { external_record_id: 'C' },
      ]) {
        const other = await model(table).create({ ...input, ...fields });
        await expect(remove(db, other.id, admin)).rejects.toMatchObject({ status: 403, message: expect.stringContaining('关闭或取消') });
      }
      expect(await model('rd_workbox_audit_logs').findAll()).toHaveLength(0);
    });
    it(table + ' retains the row and audit for creator, unique project manager and administrator', async () => {
      const { db, model } = await setup();
      const destroy = vi.spyOn(model(table), 'destroy');
      for (const actor of [creator, manager, admin]) {
        const { id } = await model(table).create(input);
        await remove(db, id, actor);
        expect(await model(table).findOne({ where: { id } })).toMatchObject({
          deleted_at: expect.any(Date), deleted_by_user_id: actor.actorId, lock_version: 2,
        });
        expect((await list(db)).total).toBe(0);
      }
      expect(destroy).not.toHaveBeenCalled();
      expect(await model('rd_workbox_audit_logs').findAll()).toHaveLength(3);
    });
  }
  it('rejects duplicate manager names and a synced child before writing a cascade', async () => {
    const { db, model } = await setup();
    await model('users').create({ nickname: '示例丙' });
    const tasks = model('rd_ipd_tasks');
    const { id } = await tasks.create(input);
    await expect(deleteIpdTask(db, id, manager)).rejects.toMatchObject({ status: 403 });
    await tasks.create({ ...input, parent_task_id: id, source_system: 'meegle' });
    await expect(deleteIpdTask(db, id, { ...admin, cascade: true })).rejects.toMatchObject({ status: 403 });
    expect((await tasks.findOne({ where: { id } })).deleted_at).toBeUndefined();
  });
  it('denies synced project creator fallback lpdt_role_code from deleting others local items without manager ID', async () => {
    const { db, model } = await setup('meegle', 'meegle', true);
    for (const [table, remove] of [
      ['rd_ipd_tasks', deleteIpdTask], ['rd_ipd_issues', deleteIpdIssue], ['rd_ipd_risks', deleteIpdRisk],
    ] as const) {
      const { id } = await model(table).create(input);
      await expect(remove(db, id, manager)).rejects.toMatchObject({ status: 403 });
      expect((await model(table).findOne({ where: { id } })).deleted_at).toBeUndefined();
    }
    // Explicit project_manager_user_id on a synced project is still authorized
    await model('rd_projects').update({ project_manager_user_id: '3' }, { where: { work_item_id: 'A' } });
    const { id: taskId } = await model('rd_ipd_tasks').create(input);
    await deleteIpdTask(db, taskId, manager);
    expect((await model('rd_ipd_tasks').findOne({ where: { id: taskId } })).deleted_at).toBeInstanceOf(Date);
  });
  it('rejects a forged session administrator at the named action', async () => {
    const { db, model } = await setup();
    await model('rolesUsers').create({ userId: '2', roleName: 'rd_member' });
    const { id } = await model('rd_ipd_issues').create(input);
    const handle = vi.fn();
    await createDeleteActions(db, handle).ipdIssuesDelete({
      db, request: { method: 'POST', body: { id, lockVersion: 1 } },
      state: { currentUser: { id: '2', roles: ['admin'] }, currentRole: 'admin' },
    } as any, async () => {});
    expect(handle).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ status: 403 }));
  });
});

describe('空项目删除', () => {
  it('requires exact confirmation, administrator and native origin, preserves default nodes and audit', async () => {
    const { db, model } = await setup();
    await expect(deleteIpdProject(db, project, creator)).rejects.toMatchObject({ status: 403 });
    for (const [src, ds] of [
      ['meegle', 'meegle'], [null, 'native'], ['', 'native'], ['unknown', 'native'],
      ['native', null], ['native', ''], ['native', 'live'], [undefined, undefined],
    ]) {
      const { db: badDb, model: badModel } = await setup();
      await badModel('rd_projects').update({ source: src, data_source: ds }, { where: { work_item_id: 'A' } });
      await expect(deleteIpdProject(badDb, project, admin))
        .rejects.toMatchObject({ status: 403, message: expect.stringContaining('关闭或取消') });
    }
    await expect(deleteIpdProject(db, { ...project, confirmName: project.confirmName + ' ' }, admin))
      .rejects.toMatchObject({ status: 400 });
    await expect(deleteIpdProject(db, { ...project, lockVersion: 2 }, admin)).rejects.toMatchObject({ status: 409 });
    expect(await deleteIpdProject(db, project, admin)).toEqual({ projectId: 'A', hiddenNodes: 1 });
    expect(await model('rd_projects').findOne()).toMatchObject({ deleted_at: expect.any(Date), lock_version: 2 });
    expect(await model('rd_workflow_nodes').findOne()).toMatchObject({ archived: true, deleted_by_user_id: '9' });
    expect(await model('rd_node_audit_logs').findOne()).toMatchObject({ action: 'project_deleted', actor_user_id: '9' });
  });
  it.each([
    ['rd_ipd_tasks', { project_id: 'A' }, '任务'],
    ['rd_ipd_requirements', { project_id: 'A' }, '需求'],
    ['rd_ipd_risks', { project_id: 'A' }, '风险'],
    ['rd_ipd_issues', { project_id: 'A' }, '问题'],
    ['rd_feishu_approval_cards', { target_type: 'ipd_review', target_id: 'A:gate' }, '审批评审'],
    ['rd_prereview_runs', { project_work_item_id: 'A' }, '审批评审'],
    ['rd_ipd_timesheets', { project_id: 'A' }, '工时'],
    ['rd_node_deliverables', { project_work_item_id: 'A' }, 'BOM'],
    ['rd_plm_files', { sap_code: 'A' }, '图档'],
    ['rd_plm_bom_baselines', { product_id: 'A' }, 'BOM'],
    ['rd_plm_ecrs', { affected_products_json: ['A'] }, 'ECR'],
    ['rd_plm_ecns', { feishu_proj_id: 'A' }, 'ECN'],
  ] as const)('blocks %s', async (table, row, label) => {
    const { db, model } = await setup();
    await model(table).create(row);
    await expect(deleteIpdProject(db, project, admin)).rejects.toMatchObject({
      status: 409, message: expect.stringContaining(label),
    });
    expect((await model('rd_projects').findOne()).deleted_at).toBeUndefined();
  });
  it('allows deleting a native project when its tasks, risks and issues are already soft-deleted', async () => {
    const { db, model } = await setup();
    const deletedAt = new Date();
    for (const table of ['rd_ipd_tasks', 'rd_ipd_risks', 'rd_ipd_issues']) {
      await model(table).create({ project_id: 'A', deleted_at: deletedAt });
    }
    expect(await deleteIpdProject(db, project, admin)).toEqual({ projectId: 'A', hiddenNodes: 1 });
  });
  it('allows deleting a B-grade empty project with template auto-skipped nodes, while blocking real node progress', async () => {
    const { db, model } = await setup();
    for (let i = 1; i <= 5; i++) {
      await model('rd_workflow_nodes').create({
        project_work_item_id: 'A', node_key: `skip_${i}`, status: 'skipped',
        source: 'native', is_summary: true, actual_end: null, progress_done: 0,
      });
    }
    await model('rd_workflow_nodes').create({
      project_work_item_id: 'A', node_key: 'pending_1', status: 'not_started',
      source: 'native', is_summary: false, actual_end: null, progress_done: 0,
    });
    expect(await deleteIpdProject(db, project, admin)).toEqual({ projectId: 'A', hiddenNodes: 7 });

    // Real manual progress still blocks deletion (second leaf in_progress, done, or actual_end set)
    for (const extraNode of [
      { project_work_item_id: 'A', node_key: 'n2', status: 'in_progress', source: 'native', is_summary: false, progress_done: 0 },
      { project_work_item_id: 'A', node_key: 'n3', status: 'done', source: 'native', is_summary: false, progress_done: 1 },
      { project_work_item_id: 'A', node_key: 'n4', status: 'skipped', source: 'native', actual_end: '2026-12-19', progress_done: 0 },
    ]) {
      const { db: bDb, model: bModel } = await setup();
      await bModel('rd_workflow_nodes').create(extraNode);
      await expect(deleteIpdProject(bDb, project, admin)).rejects.toMatchObject({
        status: 409, code: 'PROJECT_NOT_EMPTY', message: expect.stringContaining('已有流程进展'),
      });
    }
  });
  it('excludes soft-deleted projects, tasks and issues from global command search', async () => {
    const { db, model } = await setup();
    const t = await model('rd_ipd_tasks').create({ ...input, task_code: 'TSK-DEL-1', title: '待删任务' });
    const iss = await model('rd_ipd_issues').create({ ...input, issue_code: 'ISS-DEL-1', title: '待删问题' });
    await deleteIpdTask(db, t.id, admin);
    await deleteIpdIssue(db, iss.id, admin);
    await deleteIpdProject(db, project, admin);
    const res = await searchCommandPalette(db, { q: '样机验证' }, { userId: '9', ownerUserId: 9, name: '管理员', roles: ['admin'] });
    expect(res.groups.projects).toHaveLength(0);
    const resWork = await searchCommandPalette(db, { q: '待删' }, { userId: '9', ownerUserId: 9, name: '管理员', roles: ['admin'] });
    expect(resWork.groups.tasks).toHaveLength(0);
    expect(resWork.groups.issues).toHaveLength(0);
  });
  it('applies the active filter before ORM pagination and counts', async () => {
    const { db, model } = await setup();
    const names = ['rd_projects', 'rd_workflow_nodes', 'rd_ipd_tasks', 'rd_ipd_risks', 'rd_ipd_issues'];
    for (const name of names) model(name).addScope = vi.fn();
    installActiveScopes(db);
    for (const name of names) expect(model(name).addScope).toHaveBeenCalledWith(
      'defaultScope', { where: { deleted_at: null } }, { override: true });
  });
});

it('triggers task notification strictly on native create with assignee; 0 triggers on edit, reassign, duplicate or sync', async () => {
  const { db, model } = await setup();
  const actor = { userId: '1', ownerUserId: 1, name: '示例甲', roles: ['rd_member'] };
  await model('users').create({ id: 2, nickname: '示例乙' });
  // Create without explicit assignee -> 0 triggers
  await createIpdTask(db, { projectId: 'A', title: '无执行人任务', ownerRole: '' }, actor);
  expect(await model('rd_workbox_audit_logs').findAll()).toHaveLength(0);
  // Create with explicit assignee -> 1 trigger (assign, dry_run=true)
  const task = await createIpdTask(db, { projectId: 'A', taskCode: 'TSK-2026-099', title: '测试标题', ownerRole: '', assigneeUserId: '2' }, actor);
  expect(task).toMatchObject({ ownerRole: '', assigneeUserId: '2' });
  // Duplicate submission -> 409, 0 new triggers
  await expect(createIpdTask(db, { projectId: 'A', taskCode: 'TSK-2026-099', title: '重复提交', assigneeUserId: '2' }, actor))
    .rejects.toMatchObject({ status: 409 });
  // Edit role & reassign assignee & bulk reassign -> 0 new triggers
  await updateIpdTask(db, task.id, { ownerRole: '软件代表', assigneeUserId: '2', lockVersion: 1 }, actor);
  await updateIpdTask(db, task.id, { assigneeUserId: '3', lockVersion: 2 }, actor);
  await bulkEditWorkItems(db, { entityType: 'tasks', ids: [task.id], patch: { assigneeUserId: '2' } }, actor);
  // External sync import with assignee -> 0 new triggers
  await syncMeegleWorkItemsToDb(db, {
    tasks: [{ projectId: 'A', title: '同步导入任务', externalWorkItemId: 'EXT-1', assigneeName: '示例乙' }],
  });
  const logs = await model('rd_workbox_audit_logs').findAll();
  expect(logs.map((r: any) => r.detail_json.trigger)).toEqual(['assign']);
  expect(logs.every((r: any) => r.detail_json.dry_run)).toBe(true);
  expect(JSON.stringify(logs)).not.toMatch(/示例|测试标题|assignee|open_id/i);
});

it('keeps the task switch independent of ECR, dry-run by default and no dispatch before commit or for non-native/updated tasks', async () => {
  const { db } = await setup();
  const { rule } = await reminderSettings(db);
  expect(rule).toMatchObject({ taskAssignment: false, taskDryRun: true });
  const afterCommit = vi.fn();
  vi.stubEnv('RD_TASK_ASSIGNMENT_ENABLED', 'true');
  try {
    await saveRule(db, { ...rule, taskAssignment: true }, '9');
    const task = { id: 1, source_system: 'native', assignee_user_id: '3', lock_version: 1 };
    await onTaskAssigned(db, { afterCommit }, task);
    expect(afterCommit).not.toHaveBeenCalled();
    await saveRule(db, { ...rule, version: 1, taskAssignment: true, taskDryRun: false }, '9');
    await onTaskAssigned(db, { afterCommit }, { ...task, source_system: 'meegle' });
    await onTaskAssigned(db, { afterCommit }, { ...task, lock_version: 2 });
    expect(afterCommit).not.toHaveBeenCalled();
    await onTaskAssigned(db, { afterCommit }, task);
    expect(afterCommit).toHaveBeenCalledOnce();
  } finally { vi.unstubAllEnvs(); }
});

it('does not expand project access or action permissions when selecting task ownerRole and assignee', async () => {
  invalidateMembership();
  const { db, model } = await setup();
  await model('rd_projects').create({ source: 'native', data_source: 'native', work_item_id: 'B', lock_version: 1, name: '隔离项目' });
  await model('users').create({ id: 1, nickname: '示例甲' });
  await model('users').create({ id: 2, nickname: '示例乙' });
  const outsider = { userId: '2', name: '示例乙' };
  const outsiderDb = forProjectViewer(db, { userId: '2', displayName: '示例乙', roles: ['rd_member'] });
  // Outsider cannot create a task in project A even when selecting 项目经理 and themselves
  await expect(createIpdTask(outsiderDb, { projectId: 'A', title: '越权任务', ownerRole: '项目经理', assigneeUserId: '2' }, outsider))
    .rejects.toMatchObject({ status: 403, code: 'PROJECT_FORBIDDEN' });
  // Project manager creates a task assigned to outsider 示例乙 and another task assigned to 示例丙
  const created = await createIpdTask(db, { projectId: 'A', title: '正常任务', ownerRole: '项目经理', assigneeUserId: '2' },
    { userId: '3', name: '示例丙' });
  const otherTask = await createIpdTask(db, { projectId: 'A', title: '同项目他人任务', ownerRole: '软件代表', assigneeUserId: '3' },
    { userId: '3', name: '示例丙' });
  invalidateMembership();
  // Task assignment must NEVER expand project visibility or expose other tasks in the same project
  const visible = await new ProjectScope(db, { userId: '2', displayName: '示例乙', roles: ['rd_member'] }).visible();
  expect(visible.codes.has('A')).toBe(false);
  expect(visible.codes.has('B')).toBe(false);
  const outsiderProjects = await outsiderDb.getCollection('rd_projects')!.model.findAll();
  expect(outsiderProjects.map((r: any) => r.work_item_id)).not.toContain('A');
  await expect(outsiderDb.getCollection('rd_projects')!.model.findOne({ where: { work_item_id: 'A' } }))
    .rejects.toMatchObject({ status: 403, code: 'PROJECT_FORBIDDEN' });
  await expect(listIpdTasks(outsiderDb, { projectId: 'A' }))
    .rejects.toMatchObject({ status: 403, code: 'PROJECT_FORBIDDEN' });
  const visibleTasks = await listIpdTasks(outsiderDb, {});
  expect(visibleTasks.flat.map(t => t.id)).toEqual([created.id]);
  expect(visibleTasks.flat.map(t => t.id)).not.toContain(otherTask.id);
  await expect(outsiderDb.getCollection('rd_ipd_tasks')!.model.findOne({ where: { id: otherTask.id } }))
    .rejects.toMatchObject({ status: 403, code: 'PROJECT_FORBIDDEN' });
  await expect(deleteIpdTask(db, created.id, { actorId: '2', actorRoles: ['rd_member'], expectedLockVersion: 1 }))
    .rejects.toMatchObject({ status: 403 });
  await expect(deleteIpdProject(db, project, { actorId: '2', actorRoles: ['rd_member'] }))
    .rejects.toMatchObject({ status: 403 });
  // Soft-deleting the task removes even the assignee's single-task visibility
  await deleteIpdTask(db, created.id, { actorId: '3', actorRoles: ['rd_member'], expectedLockVersion: 1 });
  invalidateMembership();
  const afterDelete = await new ProjectScope(db, { userId: '2', displayName: '示例乙', roles: ['rd_member'] }).visible();
  expect(afterDelete.codes.has('A')).toBe(false);
  expect((await listIpdTasks(outsiderDb, {})).flat).toHaveLength(0);
});
