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

const creator = { actorId: '1', actorRoles: ['rd_member'], expectedLockVersion: 1 };
const admin = { ...creator, actorId: '9', actorRoles: ['admin'] };
const manager = { ...creator, actorId: '3' };
const project = { projectId: 'A', confirmName: '样机验证', lockVersion: 1 };
const input = { source_system: 'native', project_id: 'A', created_by_user_id: '1', lock_version: 1 };
const tables = ['rd_projects', 'rd_ipd_risks', 'rd_node_audit_logs', 'rd_workflow_nodes', 'users',
  'rd_prereview_checklists', 'rd_prereview_runs', 'rd_plm_files', 'rd_node_deliverables', 'rd_plm_ecns',
  'rd_feishu_approval_cards', 'rd_plm_bom_baselines', 'rolesUsers'];
async function setup(source = 'native') {
  const db = createMockDb(tables);
  const model = (name: string) => db.getCollection(name).model;
  await model('rd_projects').create({ source, data_source: source, work_item_id: 'A', lock_version: 1,
    name: project.confirmName, lpdt_role_code: '示例丙' });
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
      for (const fields of [{ source_system: 'meegle' }, { external_work_item_id: 'B' }, { external_record_id: 'C' }]) {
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
    await expect(deleteIpdProject((await setup('meegle')).db, project, admin)).rejects.toMatchObject({ status: 403 });
    await expect(deleteIpdProject(db, { ...project, confirmName: project.confirmName + ' ' }, admin))
      .rejects.toMatchObject({ status: 400 });
    await expect(deleteIpdProject(db, { ...project, lockVersion: 2 }, admin)).rejects.toMatchObject({ status: 409 });
    expect(await deleteIpdProject(db, project, admin)).toEqual({ projectId: 'A', hiddenNodes: 1 });
    expect(await model('rd_projects').findOne()).toMatchObject({ deleted_at: expect.any(Date), lock_version: 2 });
    expect(await model('rd_workflow_nodes').findOne()).toMatchObject({ archived: true, deleted_by_user_id: '9' });
    expect(await model('rd_node_audit_logs').findOne()).toMatchObject({ action: 'project_deleted', actor_user_id: '9' });
  });
  it.each([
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
  it('applies the active filter before ORM pagination and counts', async () => {
    const { db, model } = await setup();
    const names = ['rd_projects', 'rd_workflow_nodes', 'rd_ipd_tasks', 'rd_ipd_risks', 'rd_ipd_issues'];
    for (const name of names) model(name).addScope = vi.fn();
    installActiveScopes(db);
    for (const name of names) expect(model(name).addScope).toHaveBeenCalledWith(
      'defaultScope', { where: { deleted_at: null } }, { override: true });
  });
});

it('audits explicit assignment and reassignment only, preserving a blank role without personal data', async () => {
  const { db, model } = await setup();
  const actor = { userId: '1', name: '示例甲' };
  await model('users').create({ id: 2, nickname: '示例乙' });
  const task = await createIpdTask(db, { projectId: 'A', title: '测试标题', ownerRole: '', assigneeUserId: '2' }, actor);
  expect(task).toMatchObject({ ownerRole: '', assigneeUserId: '2' });
  await updateIpdTask(db, task.id, { ownerRole: '软件代表', assigneeUserId: '2', lockVersion: 1 }, actor);
  await updateIpdTask(db, task.id, { assigneeUserId: '3', lockVersion: 2 }, actor);
  const logs = await model('rd_workbox_audit_logs').findAll();
  expect(logs.map((r: any) => r.detail_json.trigger)).toEqual(['assign', 'reassign']);
  expect(logs.every((r: any) => r.detail_json.dry_run)).toBe(true);
  expect(JSON.stringify(logs)).not.toMatch(/示例|测试标题|assignee|open_id/i);
});

it('keeps the task switch independent of ECR, dry-run by default and no dispatch before commit', async () => {
  const { db } = await setup();
  const { rule } = await reminderSettings(db);
  expect(rule).toMatchObject({ taskAssignment: false, taskDryRun: true });
  const afterCommit = vi.fn();
  vi.stubEnv('RD_TASK_ASSIGNMENT_ENABLED', 'true');
  try {
    await saveRule(db, { ...rule, taskAssignment: true }, '9');
    const task = { id: 1, assignee_user_id: '3', lock_version: 1 };
    await onTaskAssigned(db, { afterCommit }, task);
    expect(afterCommit).not.toHaveBeenCalled();
    await saveRule(db, { ...rule, version: 1, taskAssignment: true, taskDryRun: false }, '9');
    await onTaskAssigned(db, { afterCommit }, task);
    expect(afterCommit).toHaveBeenCalledOnce();
  } finally { vi.unstubAllEnvs(); }
});
