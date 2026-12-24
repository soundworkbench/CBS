import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it, vi } from 'vitest';
import { attachmentBindings, notificationBindings } from '../../../../workbench-shell/src/shared/server-registry';
import { notification } from '../../../../workbench-shell/src/shared/notifications';
import { createHarness } from '../../../tests/meegle-sync-fixture';
import { PluginRdWorkbenchServer } from '../plugin';
import { createMockDb } from '../../../tests/ipd-ops-fixture';
import { workItemAttachmentDomain as domain } from '../../shared/ipd-ops/collaboration';
import { forProjectViewer } from '../project-scope';
import { createIpdTask, updateIpdTask } from './tasks-service';
import { createIpdRisk, updateIpdRisk } from './risks-service';
import { createIpdIssue, listIpdIssues, transitionIpdIssue, updateIpdIssue } from './issues-service';
import { bindWorkItemNotifications, checkIpdIssueDueReminders } from './work-item-notifications';
import { registerWorkItemFiles } from './work-item-files';
import { workItemHistory } from './work-item-history';
import { workItemHistoryGuards } from './wave2a-collections';
import { syncMeegleWorkItemsToDb } from './meegle-workitems-sync-service';

vi.mock('@nocobase/database', () => ({ defineCollection: (definition: unknown) => definition }));

vi.mock('@nocobase/server', () => ({
  Plugin: class {
    db: any;
    constructor(public app: any) { this.db = app.db; }
  },
}));

const actor = { userId: '1', name: '示例甲' };
const base = { projectId: 'A', title: '样件验证' };
const docLinks = [{ title: '验收文档', url: 'https://example.org/test' }];
const file = 'acaafebe-fadc-4baf-afca-eaffbabcedee';
async function setup() {
  const db = createMockDb(['rd_ipd_risks', 'rd_projects', 'sw_attachments', 'users']);
  const model = (key: string) => db.getCollection(key).model;
  await model('rd_projects').create({ work_item_id: 'A', project_manager_user_id: '3' });
  for (const [id, nickname] of ['示例甲', '示例乙', '示例丙'].entries()) {
    await model('users').create({ id: id + 1, nickname });
  }
  const app = { resourceManager: {} };
  const send = vi.fn(async (input: unknown) => {
    notification.parse(input);
    return { id: 'delivery', status: 'sent' as const, retryCount: 0 };
  });
  notificationBindings(app).service = { send } as any;
  bindWorkItemNotifications(db, app);
  const callbacks: Array<() => void> = [];
  db.sequelize.transaction = (fn: (tx: object) => unknown) =>
    fn({ afterCommit: (callback: () => void) => callbacks.push(callback) });
  const commit = async () => {
    callbacks.splice(0).forEach(fn => fn());
    await new Promise(resolve => setImmediate(resolve));
  };
  return { db, app, model, send, commit };
}

describe('IPD 工作项协作', () => {
  it('serves history through the registered read action only to an authorized project viewer', async () => {
    const { db, app, rolesUsers, invokeAction } = createHarness();
    await new PluginRdWorkbenchServer(app).load();
    const member = { id: 71, nickname: '示例甲', roles: ['rd_viewer'] };
    const other = { id: 72, nickname: '示例乙', roles: ['rd_viewer'] };
    for (const user of [member, other]) rolesUsers.push({ userId: user.id, roleName: user.roles[0] });
    await db.getCollection('rd_projects').model.create({ work_item_id: 'A', project_members: [member.nickname] });
    const task = await createIpdTask(db, { ...base, progress: '测试通过' }, actor);
    const query = { entityType: 'task', entityId: String(task.id) };
    const read = (user?: typeof member) => invokeAction('ipdWorkItemHistory', { user, query });
    expect((await read()).status).toBe(401);
    expect((await read(other)).status).toBe(403);
    expect((await read(member)).body.items.at(-1)).toMatchObject({ progress: '测试通过', actor });
  });

  it('notifies only new responsible users after commit and tolerates transport failure', async () => {
    const { db, send, commit } = await setup();
    const task = await createIpdTask(db, { ...base, assigneeUserId: '2' }, actor);
    const issue = await createIpdIssue(db, { ...base, ownerUserId: '2' }, actor);
    const risk = await createIpdRisk(db, { ...base, ownerUserId: '2' }, actor);
    await createIpdTask(db, { ...base, assigneeUserId: '1' }, actor);
    expect(send).not.toHaveBeenCalled();
    await commit();
    expect(send).toHaveBeenCalledTimes(3);
    for (const [input] of send.mock.calls) {
      expect(notification.parse(input)).toMatchObject({ recipientUserId: '2', channel: 'feishu',
        actionUrl: expect.stringMatching(/^\/plm\/ipd\//), summary: expect.stringContaining(actor.name) });
    }
    await updateIpdTask(db, task.id, { assigneeUserId: '2', lockVersion: 1 }, actor);
    await updateIpdTask(db, task.id, { assigneeUserId: '3', lockVersion: 2 }, actor);
    await updateIpdRisk(db, risk.id, { ownerUserId: '3', status: 'closed', lockVersion: 1 }, actor);
    await updateIpdIssue(db, issue.id, { ownerUserId: '3', lockVersion: 1 }, actor);
    send.mockRejectedValueOnce(new Error('delivery failed'));
    await commit();
    expect(send).toHaveBeenCalledTimes(6);
    expect((await workItemHistory(db, 'risk', risk.id)).items.map(e => e.type))
      .toEqual(['created', 'status', 'assignment']);
    expect((await workItemHistory(db, 'task', task.id)).items.at(-1)?.after.assigneeUserId).toBe('3');
  });

  it('checks dates at Shanghai midnight and deduplicates recipients, retries and overlapping scans', async () => {
    const { db, model, app, send } = await setup();
    const now = Date.parse('2026-12-23T16:00:00Z');
    const run = () => checkIpdIssueDueReminders(db, app, now);
    const issue = await createIpdIssue(db, { ...base, ownerUserId: '2', dueDate: '2026-12-27' }, actor);
    await createIpdIssue(db, { ...base, ownerUserId: '3', dueDate: '2026-12-22' }, actor);
    await createIpdIssue(db, { ...base, dueDate: '2026-12-28' }, actor);
    for (const patch of [{ status: 'closed' }, { deleted_at: new Date() }, { status: '暂时关闭' }]) {
      await model('rd_ipd_issues').create({ project_id: 'A', due_date: '2026-12-25', ...patch });
    }
    await Promise.all([run(), run()]);
    expect(send).toHaveBeenCalledTimes(3);
    expect(send.mock.calls.map(([msg]) => notification.parse(msg).recipientUserId)).toEqual(['2', '3', '3']);
    expect((await run()).sent).toBe(0);
    await updateIpdIssue(db, issue.id, { dueDate: '2026-12-25', lockVersion: 1 }, actor);
    expect((await run()).sent).toBe(2);
    await updateIpdIssue(db, issue.id, { dueDate: '2026-12-27', lockVersion: 2 }, actor);
    expect((await run()).sent).toBe(0);
    expect(send).toHaveBeenCalledTimes(5);
  });

  it('retains full progress and scopes references, attachments and history to the project', async () => {
    const { db, app, model } = await setup();
    const unregister = registerWorkItemFiles(app.resourceManager, db);
    const policy = attachmentBindings(app).domains.get(domain)!;
    const viewer = { userId: '3', roles: ['rd_member'], source: 'session' as const, action: 'get' as const };
    const record = { domain, id: file, entityType: 'task', entityId: 'A', visibility: 'domain' as const };
    await model('sw_attachments').create({ id: file, entity_type: 'task', entity_id: 'A', domain,
      visibility: 'domain', uploaded_by: '1', deleted_at: null });
    expect(await policy.canAccess(viewer, record)).toBe(false);
    const task = await createIpdTask(db, { ...base, progress: '初验', docLinks, attachmentIds: [file] }, actor);
    expect(await policy.canAccess(viewer, record)).toBe(true);
    expect(await policy.canAccess({ ...viewer, source: 'mcp' }, record)).toBe(false);
    await updateIpdTask(db, task.id, { progress: '复验', lockVersion: 1 }, actor);
    await expect(updateIpdTask(db, task.id, { progress: '过期', lockVersion: 1 }, actor))
      .rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
    const scoped = forProjectViewer(db, viewer);
    const history = await workItemHistory(scoped, 'task', task.id);
    expect(history.items.filter(item => item.type === 'progress')).toMatchObject([
      { progress: '初验', docLinks, attachmentIds: [file] }, { progress: '复验', docLinks: [], attachmentIds: [] },
    ]);
    await expect(workItemHistory(forProjectViewer(db, { ...viewer, userId: '4' }), 'task', task.id))
      .rejects.toMatchObject({ code: 'PROJECT_FORBIDDEN' });
    await expect(createIpdIssue(db, { ...base, attachmentIds: [file] }, actor))
      .rejects.toMatchObject({ code: 'INVALID_ATTACHMENT' });
    await expect(createIpdTask(db, { ...base, projectId: 'B', progress: '验证', attachmentIds: [file] }, actor))
      .rejects.toMatchObject({ code: 'INVALID_ATTACHMENT' });
    unregister();
  });

  it('validates links and calendar dates, stores issue references, and records transitions', async () => {
    const { db, model } = await setup();
    const issue = await createIpdIssue(db, base, actor);
    for (const invalid of [{ dueDate: '2026-02-29' }, { history_json: [] },
      { docLinks: [{ title: '测试', url: 'javascript:alert(1)' }] }]) {
      await expect(updateIpdIssue(db, issue.id, { ...invalid, lockVersion: 1 }, actor))
        .rejects.toMatchObject({ code: 'INVALID_IPD_ISSUE_UPDATE' });
    }
    await model('sw_attachments').create({ id: file, entity_type: 'issue', entity_id: 'A', domain,
      visibility: 'domain', uploaded_by: '1', deleted_at: null });
    const refs = { docLinks, attachmentIds: [file], dueDate: '2028-02-29' };
    await updateIpdIssue(db, issue.id, { ...refs, lockVersion: 1 }, actor);
    await transitionIpdIssue(db, issue.id, { targetStatus: 'triaged', lockVersion: 2 }, actor);
    expect((await listIpdIssues(db)).items[0]).toMatchObject(refs);
    expect((await workItemHistory(db, 'issue', issue.id)).items.at(-1))
      .toMatchObject({ type: 'status', before: { status: 'open' }, after: { status: 'triaged' } });
  });

  it('preserves local fields during subsequent inbound sync without outbound events', async () => {
    const { db, model } = await setup();
    const issue = { ...base, externalItemType: '06', externalWorkItemId: 'EXT-123', status: 'open' };
    await syncMeegleWorkItemsToDb(db, { issues: [issue] });
    const { id } = await model('rd_ipd_issues').findOne();
    const patch = { dueDate: '2026-12-27', docLinks };
    await updateIpdIssue(db, id, { ...patch, lockVersion: 1 }, actor);
    await syncMeegleWorkItemsToDb(db, { issues: [{ ...issue, title: '新标题' }] });
    expect((await listIpdIssues(db)).items[0]).toMatchObject(patch);
    expect((await workItemHistory(db, 'issue', id)).items[0].after.dueDate).toBe(patch.dueDate);
  });

  it('protects appended history on existing databases after repeated migration', async () => {
    const pg = new PGlite();
    try {
      await pg.exec("CREATE TABLE rd_ipd_issues (history_json jsonb); INSERT INTO rd_ipd_issues VALUES (NULL)");
      for (const sql of [...workItemHistoryGuards, ...workItemHistoryGuards]) await pg.exec(sql);
      await pg.exec("UPDATE rd_ipd_issues SET history_json='[1]'; UPDATE rd_ipd_issues SET history_json='[1,2]'");
      await expect(pg.exec("UPDATE rd_ipd_issues SET history_json='[2,1]'")).rejects.toThrow('immutable');
      await expect(pg.exec("UPDATE rd_ipd_issues SET history_json=NULL")).rejects.toThrow('immutable');
    } finally { await pg.close(); }
  });
});
