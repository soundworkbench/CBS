import { describe, expect, it, vi } from 'vitest';
import { createMockDb } from './ipd-ops-fixture';
import { createDeleteActions } from '../src/server/ipd-ops/delete-actions';
import {
  batchDeleteIpdProjects, deleteIpdProject, listIpdProjectRecycleBin, restoreIpdProject,
} from '../src/server/ipd-ops/soft-delete';
import { withPlmPolicy, canPlmAction, plmRoles } from '../src/server/rbac-policy';
import { forProjectViewer } from '../src/server/project-scope';
import { enqueueProjectRefresh, syncMeegleToDb } from '../src/server/rd-service';
import { syncMeegleWorkItemsToDb } from '../src/server/ipd-ops/meegle-workitems-sync-service';

vi.mock('@nocobase/database', () => ({ defineCollection: (c: unknown) => c }));

const pmo = { actorId: '7', actorRoles: ['rd_pmo'] };
const project = { projectId: 'A', confirmName: '合成项目', lockVersion: 1 };
const restore = { projectId: 'A', lockVersion: 2 };
const blockers = [
  'rd_ipd_formal_review_rounds', 'rd_ipd_formal_review_items', 'rd_ipd_project_contexts',
  'rd_ipd_review_findings', 'rd_plm_draft_boms', 'rd_gtm_launch_plans', 'rd_gtm_value_propositions',
  'rd_gtm_sales_kits', 'rd_gtm_first_orders',
];
type Row = Record<string, any>;

async function setup(source = 'native') {
  const db = createMockDb(['rd_projects', 'rd_workflow_nodes', 'rd_node_audit_logs', 'rd_refresh_requests',
    'rd_ipd_requirements', 'rd_ipd_risks', 'rd_prereview_checklists', 'users', 'rolesUsers', ...blockers]);
  const model = (name: string) => db.getCollection(name).model;
  const projects = model('rd_projects');
  const nodes = model('rd_workflow_nodes');
  const logs = model('rd_node_audit_logs');
  const row = await projects.create({ source, data_source: source === 'native' ? 'native' : 'live',
    work_item_id: 'A', name: project.confirmName, lock_version: 1, raw_json: { internal: true } });
  const node = await nodes.create({ source, project_work_item_id: 'A', status: 'not_started', archived: false });
  const archived = await nodes.create({ source, project_work_item_id: 'A', status: 'archived', archived: true });
  await model('rd_prereview_checklists').create({ project_work_item_id: 'A', is_checked: false, verdict: 'pending' });
  await model('users').create({ id: '7', nickname: '示例甲' });
  await model('rolesUsers').create({ userId: '7', roleName: 'rd_pmo' });

  // Exercise active scopes and the unique work item key, including reads after deletion.
  const create = projects.create.bind(projects);
  projects.create = async (values: Row) => {
    if (await projects.findOne({ where: { work_item_id: values.work_item_id } })) throw new Error('duplicate project');
    return create(values);
  };
  const find = projects.findAll.bind(projects);
  projects.findAll = async (opts: Row = {}) => {
    if (opts.where?.deleted_at?.[Symbol.for('ne')] === null) {
      return (await find({ order: opts.order })).filter((r: Row) => r.deleted_at != null);
    }
    return find(opts);
  };
  for (const [table, all] of [['rd_projects', projects], ['rd_workflow_nodes', nodes]] as const) {
    const active = Object.create(all);
    active.unscoped = () => all;
    active.findAll = async (opts: Row) => (await all.findAll(opts)).filter((r: Row) => !r.deleted_at);
    db.getCollection(table).model = active;
  }
  return { db, row, model, projects, nodes, logs, node, archived };
}

describe('project recycle bin', () => {
  it('allows PMO deletion and versioned restoration of only newly hidden nodes', async () => {
    const { db, logs, model, nodes, archived, node, projects } = await setup();
    expect(plmRoles('ipd.admin')).toEqual(['root', 'admin', 'rd_admin']);
    expect(plmRoles('ipd.project_delete')).toEqual(['root', 'admin', 'rd_admin', 'rd_pmo']);
    expect(canPlmAction('ipd.admin', pmo.actorRoles)).toBe(false);
    const actions = createDeleteActions(db, (_, error) => { throw error; });
    async function invoke(action: string, method: string, body: Row = {}, sourceChannel = 'workbench') {
      const ctx: any = { db, state: { sourceChannel, currentUser: { id: '7' }, currentRole: 'rd_pmo' },
        request: { method, body, query: {} } };
      await actions[action](ctx, async () => {});
      return ctx.body.data;
    }
    await expect(invoke('ipdProjectDelete', 'GET')).rejects.toMatchObject({ status: 405 });
    await expect(invoke('ipdProjectDelete', 'POST', project, 'mcp')).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await invoke('ipdProjectDelete', 'POST', project)).toEqual({ projectId: 'A', hiddenNodes: 1 });
    expect(await model('rd_projects').findAll()).toHaveLength(0);
    expect(await logs.findOne()).toMatchObject({ action: 'project_deleted', actor_role: 'rd_pmo',
      after_json: { hiddenNodeIds: [node.id] } });
    for (const method of ['GET', 'POST']) {
      const bin = await invoke('ipdProjectRecycleBinList', method);
      expect(bin).toMatchObject({ total: 1, items: [{ work_item_id: 'A', lock_version: 2,
        deleted_by_user_id: '7', deleted_by_nickname: '示例甲' }] });
      expect(bin.items[0]).not.toHaveProperty('raw_json');
    }
    await expect(invoke('ipdProjectRestore', 'POST', { ...restore, lockVersion: 1 }))
      .rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
    expect(await invoke('ipdProjectRestore', 'POST', restore)).toMatchObject({ lockVersion: 3 });
    expect(await projects.findOne()).toMatchObject({ deleted_at: null, deleted_by_user_id: null, lock_version: 3 });
    expect(await nodes.findOne({ where: { id: node.id } })).toMatchObject({ archived: false, deleted_at: null });
    const prior = await nodes.findOne({ where: { id: archived.id } });
    expect(prior.archived).toBe(true);
    expect(prior.deleted_at).toBeUndefined();
    expect(await logs.findOne({ where: { action: 'project_restored' } })).toMatchObject({
      actor_user_id: '7', after_json: { restoredNodeIds: [node.id] },
    });
    expect(await model('rd_refresh_requests').findAll()).toHaveLength(0);
    await nodes.update({ archived: true }, { where: { id: node.id } });
    await deleteIpdProject(db, { ...project, lockVersion: 3 }, pmo);
    await restoreIpdProject(db, { ...restore, lockVersion: 4 }, pmo);
    expect((await nodes.findOne({ where: { id: node.id } })).archived).toBe(true);
  });

  it('applies policy replacement without granting administration or foreign project access', async () => {
    const { db, projects } = await setup();
    const actor = { actorId: '8', actorRoles: ['rd_member'] };
    await expect(deleteIpdProject(db, project, actor)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    db.sequelize.query = async () => [[{ payload: { rules: [
      { domain: 'rd', action: 'ipd.project_delete', allowedRoles: ['rd_member'] },
    ] } }]];
    await withPlmPolicy(db, async () => {
      await expect(deleteIpdProject(db, project, pmo)).rejects.toMatchObject({ code: 'FORBIDDEN' });
      expect(canPlmAction('ipd.admin', actor.actorRoles)).toBe(false);
      await projects.update({ created_by_user_id: '8' }, { where: { work_item_id: 'A' } });
      const own = forProjectViewer(db, { userId: '8', roles: actor.actorRoles });
      const other = forProjectViewer(db, { userId: '9', roles: actor.actorRoles });
      await deleteIpdProject(own, project, actor);
      const stranger = { ...actor, actorId: '9' };
      expect((await listIpdProjectRecycleBin(other, {}, stranger)).total).toBe(0);
      await expect(restoreIpdProject(other, restore, stranger)).rejects.toMatchObject({ code: 'NOT_FOUND' });
      await expect(restoreIpdProject(own, restore, actor)).resolves.toMatchObject({ lockVersion: 3 });
    });
  });

  it('ignores cancelled tasks alone and preserves them when the project is hidden', async () => {
    const { db, model } = await setup();
    const tasks = model('rd_ipd_tasks');
    await tasks.create({ project_id: 'A', status: 'cancelled' });
    const active = await tasks.create({ project_id: 'A', status: 'done' });
    await expect(deleteIpdProject(db, project, pmo)).rejects.toMatchObject({ code: 'PROJECT_NOT_EMPTY' });
    await tasks.update({ deleted_at: new Date() }, { where: { id: active.id } });
    await expect(deleteIpdProject(db, project, pmo)).resolves.toMatchObject({ projectId: 'A' });
    expect(await tasks.findOne({ where: { status: 'cancelled' } })).toMatchObject({ project_id: 'A', status: 'cancelled' });
  });

  it.each(blockers)('blocks a project with data in %s', async table => {
    const { db, row, model } = await setup();
    await model(table).create({ project_id: table.startsWith('rd_gtm_') ? row.id : 'A' });
    await expect(deleteIpdProject(db, project, pmo)).rejects.toMatchObject({ code: 'PROJECT_NOT_EMPTY' });
  });

  it('requires matching explicit confirmation, caps the batch and isolates failures', async () => {
    const { db, model, projects } = await setup();
    await projects.create({ work_item_id: 'B', name: '占用', source: 'native', data_source: 'native', lock_version: 1 });
    await model('rd_ipd_tasks').create({ project_id: 'B' });
    const items = [{ projectId: 'B', confirmName: '占用', lockVersion: 1 }, project];
    const many = Array.from({ length: 21 }, (_, i) => ({ ...project, projectId: String(i) }));
    for (const invalid of [{ items }, { items, confirmIds: ['A', 'C'] }, { items, confirmIds: ['A', 'A'] },
      { items: many, confirmIds: many.map(i => i.projectId) }]) {
      await expect(batchDeleteIpdProjects(db, invalid, pmo)).rejects.toMatchObject({ code: 'INVALID_BATCH' });
    }
    expect(db.txCount).toBe(0);
    const result = await batchDeleteIpdProjects(db, { items, confirmIds: ['A', 'B'] }, pmo);
    expect(db.txCount).toBe(2);
    expect(result).toMatchObject({ deleted: [{ id: 'A' }], failed: [
      { id: 'B', name: '占用', code: 'PROJECT_NOT_EMPTY', reason: expect.stringContaining('任务') },
    ] });
  });

  it('keeps a deleted Meegle ID reserved across full, partial and work item imports until restore', async () => {
    const { db, projects, model, nodes } = await setup('meegle');
    await deleteIpdProject(db, project, pmo);
    const fetchedAt = '2026-12-16T01:00:00Z';
    const remote = { id: 'A', n: '更新', tpl: '流程', st: '开发', fin: 0, ln: '示例线', lv: '产品线级',
      rt: 0, up: '2026-12-16', tst: 0, hasWf: 1, ws: null, rel: null, od: 0 };
    const workflow = { stages: ['开发'], nodes: [] };
    const policy = { legacySync: true, nativeOnly: true };
    const full = { mode: 'full', fetchedAt, projects: [remote], roadmap: [], workflows: { A: workflow } };
    const patch = { mode: 'workflow_patch', fetchedAt, workItemId: 'A', workflow, projectPatch: remote };
    const merge = vi.spyOn(model('rd_workflow_nodes'), 'findAll');
    for (const input of [patch, full]) {
      expect(await syncMeegleToDb(db, input, Date.now(), policy))
        .toMatchObject({ skippedDeleted: 1, projectsCount: 0, workflowNodesCount: 0 });
    }
    expect(merge).not.toHaveBeenCalled();
    await syncMeegleToDb(db, { ...full, projects: [{ ...remote, id: 'B' }], workflows: {} });
    expect(await projects.findOne({ where: { work_item_id: 'A' } }))
      .toMatchObject({ name: project.confirmName, lock_version: 2, deleted_at: expect.any(Date) });
    expect(await nodes.findAll()).toHaveLength(2);
    await expect(enqueueProjectRefresh(db, 'A', '7')).rejects.toMatchObject({ code: 'PROJECT_DELETED' });
    const item = { projectId: 'A', title: '同步条目' };
    const synced = await syncMeegleWorkItemsToDb(db, {
      requirements: [{ ...item, externalWorkItemId: 'req', externalItemType: '02' }],
      risks: [{ ...item, externalWorkItemId: 'risk', externalItemType: '03' }],
      tasks: [{ ...item, externalWorkItemId: 'task' }, { ...item, projectId: 'B', externalWorkItemId: 'allowed' }],
      issues: [{ ...item, externalWorkItemId: 'issue', externalItemType: '06' }],
      timesheets: [{ projectId: 'A', externalWorkItemId: 'sheet', externalItemType: '05', hours: 2 }],
    });
    expect(synced.totals).toEqual({ inserted: 1, skipped: 5, updated: 0 });
    expect(await model('rd_ipd_tasks').findAll()).toMatchObject([{ project_id: 'B' }]);
    expect(await restoreIpdProject(db, restore, pmo)).toMatchObject({ refreshQueued: true });
    expect(await model('rd_refresh_requests').findAll()).toMatchObject([{ work_item_id: 'A', status: 'pending' }]);
  });
});
