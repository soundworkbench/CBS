import { afterEach, describe, expect, it, vi } from 'vitest';
import { PluginRdWorkbenchServer } from '../src/server/plugin';
import { syncMeegleWorkItemsToDb } from '../src/server/ipd-ops/meegle-workitems-sync-service';
import { createHarness } from './meegle-sync-fixture';

vi.mock('@nocobase/database', () => ({ defineCollection: (value: unknown) => value }));
vi.mock('@nocobase/server', () => ({
  Plugin: class {
    db: any;
    constructor(public app: any) { this.db = app.db; }
  },
}));
const outbound = vi.hoisted(() => vi.fn(() => { throw new Error('Unexpected outbound work'); }));
vi.mock('../src/server/meegle-writeback/enqueue', async original => ({
  ...await original<typeof import('../src/server/meegle-writeback/enqueue')>(),
  enqueueEdits: outbound, activeRoute: outbound, insertEvents: outbound,
}));

const editor = { id: 51, roles: ['rd_member'], nickname: '成员甲' };
const viewer = { id: 52, roles: ['rd_viewer'], nickname: '观察员' };
const other = { id: 53, roles: ['rd_member'], nickname: '成员乙' };

async function setup() {
  const { db, app, rolesUsers, invokeAction } = createHarness();
  await new PluginRdWorkbenchServer(app).load();
  for (const user of [editor, viewer, other]) rolesUsers.push({ userId: user.id, roleName: user.roles[0] });
  const model = (name: string) => db.getCollection(name).model;
  await model('rd_projects').bulkCreate([
    { work_item_id: 'A', source: 'meegle', project_members: [editor.nickname, viewer.nickname] },
    { work_item_id: 'B', source: 'meegle', project_members: [editor.nickname, viewer.nickname, other.nickname] },
    { work_item_id: 'C', source: 'meegle', project_members: [other.nickname] },
  ]);
  vi.stubGlobal('fetch', outbound);
  return { db, model, invokeAction };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('project reassignment is local to the workbench', () => {
  it.each([
    ['tasks', '04', 'ipdTasksUpdate'],
    ['risks', '03', 'ipdRisksUpdate'],
    ['issues', '06', 'ipdIssuesUpdate'],
    ['issues', '10', 'ipdIssuesUpdate'],
  ])('checks both projects for %s %s and merges subsequent imports', async (stream, type, action) => {
    const { db, model, invokeAction } = await setup();
    const table = model('rd_ipd_' + stream);
    const sync = (title: string) => syncMeegleWorkItemsToDb(db, {
      [stream]: [{ projectId: 'A', externalWorkItemId: 'SYNC-1', externalItemType: type, title }],
    });
    await sync('初始条目');
    const { id } = await table.findOne();
    if (stream === 'tasks') {
      // The assignee may see this task without being a project member.
      await table.update({ assignee_user_id: String(other.id) }, { where: { id } });
    }
    const move = (user: typeof editor, projectId: string) =>
      invokeAction(action, { method: 'POST', user, body: { id, lockVersion: 1, projectId } });
    expect((await move(editor, 'C')).status).toBe(403);
    expect((await move(other, 'B')).status).toBe(403);
    expect((await move(viewer, 'B')).status).toBe(403);
    expect(await table.findOne()).toMatchObject({ project_id: 'A', lock_version: 1 });
    expect(await move(editor, 'B')).toMatchObject({ status: 200, body: { projectId: 'B', lockVersion: 2 } });
    expect((await move(editor, 'A')).status).toBe(409);
    await sync('第二次导入');
    await sync('第三次导入');
    expect(await table.findAll()).toMatchObject([{
      project_id: 'B', title: '第三次导入', lock_version: 4,
      local_edited_fields: expect.arrayContaining(['project_id']),
    }]);
    expect(outbound).not.toHaveBeenCalled();
  });

  it.each(['meegle', 'external'])('scopes %s deliverable binding and local document saves', async source => {
    const { model, invokeAction } = await setup();
    await model('rd_projects').update({ source }, { where: { work_item_id: 'A' } });
    await model('rd_workflow_nodes').create({
      project_work_item_id: 'A', node_key: 'node1', status: 'in_progress', source,
      owner_role: 'rd_member', lock_version: 1, raw_json: { dv: [{ n: '说明书', r: 1, f: [] }] },
    });
    const query = { projectId: 'A', nodeKey: 'node1' };
    const drawer = await invokeAction('ipdNodeAgentDrawer', { query, user: editor });
    expect(drawer.body).toMatchObject({ nodeReadonly: false, deliverables: [{ deliverableName: '说明书' }] });
    const post = (user: typeof editor, name: string, data: object) =>
      invokeAction(name, { user, method: 'POST', body: { ...query, ...data } });
    const draft = { deliverableName: '说明书', contentMarkdown: '草稿' };
    const binding = { deliverableName: '验证记录', artifactRefId: 'DOC-7', artifactKind: 'document', expectedLockVersion: 1 };
    for (const user of [viewer, other]) {
      expect((await post(user, 'ipdDeliverableContentSave', draft)).status).toBe(403);
      for (const status of ['verified', 'blocked']) {
        expect((await post(user, 'ipdDeliverableContentSave', { deliverableName: draft.deliverableName, status })).status).toBe(403);
      }
      expect((await post(user, 'ipdDeliverableContentSave', { ...draft,
        file: { filename: '记录.pdf', contentBase64: 'JVBERi0x' } })).status).toBe(403);
      expect((await post(user, 'ipdDeliverableBind', binding)).status).toBe(403);
    }
    expect(await post(editor, 'ipdDeliverableContentSave', draft)).toMatchObject({
      status: 200, body: { eventEmitted: false, deliverable: { lockVersion: 1 } },
    });
    const edit = { ...draft, contentMarkdown: '已确认', expectedLockVersion: 1 };
    expect(await post(editor, 'ipdDeliverableContentSave', edit)).toMatchObject({
      status: 200, body: { deliverable: { contentMarkdown: '已确认', lockVersion: 2 } },
    });
    expect((await post(editor, 'ipdDeliverableContentSave', edit)).status).toBe(409);
    expect(await post(editor, 'ipdDeliverableBind', binding)).toMatchObject({
      status: 200, body: { nodeLockVersion: 2, auditLog: { action: 'deliverable_bound' } },
    });
    expect(outbound).not.toHaveBeenCalled();
  });
});
