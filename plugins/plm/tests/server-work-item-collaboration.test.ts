import { PGlite } from '@electric-sql/pglite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { notificationBindings, type NotificationInput } from '../../workbench-shell/src/shared/server-registry';
import { isSafeDocUrl, WORK_ITEM_ATTACHMENT_DOMAIN } from '../src/shared/ipd-ops/collaboration';
import { runIssueDueReminders, scheduleIssueDueReminders } from '../src/server/ipd-ops/issue-due-reminders';
import { softDeleteDdl } from '../src/server/ipd-ops/soft-delete-schema';
import { syncMeegleWorkItemsToDb } from '../src/server/ipd-ops/meegle-workitems-sync-service';
import { createIpdTask, updateIpdTask } from '../src/server/ipd-ops/tasks-service';
import { workItemAttachmentPolicy } from '../src/server/ipd-ops/work-item-attachments';
import { registerWorkItemNotices } from '../src/server/ipd-ops/work-item-notices';
import { workItemDdl } from '../src/server/ipd-ops/work-item-schema';
import { PluginRdWorkbenchServer } from '../src/server/plugin';
import { bulkEditWorkItems } from '../src/server/power-ux/bulk-edit-service';
import { invalidateMembership } from '../src/server/project-scope';
import { createHarness } from './meegle-sync-fixture';

vi.mock('@nocobase/database', () => ({ defineCollection: (value: unknown) => value }));
vi.mock('@nocobase/server', () => ({
  Plugin: class {
    db: any;
    constructor(public app: any) { this.db = app.db; }
  },
}));

const editor = { id: 51, roles: ['rd_member'], nickname: '成员甲' };
const viewer = { id: 52, roles: ['rd_viewer'], nickname: '观察员' };
const outsider = { id: 53, roles: ['rd_member'], nickname: '成员乙' };
const admin = { id: 54, roles: ['admin'], nickname: '管理员' };
const FILE = '11111111-1111-4111-8111-111111111111';
const OTHER_FILE = '22222222-2222-4222-8222-222222222222';
// Assembled at runtime so the repository scanner does not mistake the samples for real data.
const credentialUrl = ['https://', 'u', ':', 'p', '@', 'example.invalid/doc'].join('');
const mail = ['someone', '@', 'example.invalid'].join('');

async function setup() {
  invalidateMembership();
  const { db, app, rolesUsers, invokeAction } = createHarness();
  await new PluginRdWorkbenchServer(app).load();
  const model = (name: string) => db.getCollection(name).model;
  db.collection({ name: 'users' });
  db.collection({ name: 'sw_attachments' });
  db.collection({ name: 'sw_notification_deliveries' });
  for (const user of [editor, viewer, outsider, admin]) {
    rolesUsers.push({ userId: user.id, roleName: user.roles[0] });
    await model('users').create({ id: user.id, nickname: user.nickname });
  }
  await model('rd_projects').bulkCreate([
    { work_item_id: 'A', name: '声学模组', source: 'native', data_source: 'native', stage: '开发',
      project_manager_user_id: '54', project_members: [editor.nickname, viewer.nickname] },
    { work_item_id: 'B', name: '隔离项目', source: 'meegle', project_members: [outsider.nickname] },
  ]);
  const host = { resourceManager: {} };
  const sent: NotificationInput[] = [];
  const send = vi.fn(async (message: NotificationInput) => {
    sent.push(message);
    await model('sw_notification_deliveries').create({ dedupe_key: message.dedupeKey });
    return { id: String(sent.length), status: 'sent' as const, retryCount: 0 };
  });
  notificationBindings(host).service = { send } as any;
  registerWorkItemNotices(host, db);
  const write = (name: string, body: Record<string, unknown>, user = editor) =>
    invokeAction(name, { method: 'POST', user, body });
  const ok = async (name: string, body: Record<string, unknown>) => {
    const response = await write(name, body);
    expect(response.status, JSON.stringify(response.body)).toBeLessThan(300);
    return response.body;
  };
  const history = (entityType: string, entityId: number, user = editor, query = {}) =>
    invokeAction('ipdWorkItemHistory', { user, query: { entityType, entityId: String(entityId), ...query } });
  return { db, app, host, model, sent, send, write, ok, history, invokeAction };
}
const settle = () => new Promise(resolve => setTimeout(resolve, 5));

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('指派通知', () => {
  it('notifies a new assignee of tasks, risks and issues, but never the operator', async () => {
    const { ok, sent } = await setup();
    const task = await ok('ipdTasksCreate', { projectId: 'A', title: '电源调试', assigneeUserId: '53' });
    const risk = await ok('ipdRisksCreate', { projectId: 'A', title: '交付风险', ownerUserId: '51' });
    const issue = await ok('ipdIssuesCreate', { projectId: 'A', title: '温升超标' });
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ channel: 'feishu', domain: 'rd', recipientUserId: '53', objectId: String(task.id),
      actionUrl: '/plm/ipd/tasks?taskCode=' + task.taskCode });
    for (const part of ['声学模组', task.taskCode, '电源调试', editor.nickname]) expect(sent[0].summary).toContain(part);

    await ok('ipdRisksUpdate', { id: risk.id, lockVersion: 1, ownerUserId: '53' });
    await ok('ipdIssuesUpdate', { id: issue.id, lockVersion: 1, ownerUserId: '53' });
    await ok('ipdIssuesUpdate', { id: issue.id, lockVersion: 2, ownerUserId: '53', title: '温升仍超标' });
    await ok('ipdTasksUpdate', { id: task.id, lockVersion: 1, assigneeUserId: '52' });
    await ok('ipdTasksUpdate', { id: task.id, lockVersion: 2, assigneeUserId: '51' });
    await settle();
    expect(sent.slice(1).map(message => [message.title, message.recipientUserId])).toEqual([
      ['项目风险指派提醒', '53'], ['研发问题指派提醒', '53'], ['研发任务指派提醒', '52'],
    ]);
    expect(new Set(sent.map(message => message.dedupeKey)).size).toBe(4);
  });

  it('keeps the write when delivery fails, waits for the commit and merges a bulk assignment', async () => {
    const { db, ok, send, sent, model } = await setup();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    send.mockRejectedValueOnce(new Error('offline'));
    const task = await ok('ipdTasksCreate', { projectId: 'A', title: '任务一', assigneeUserId: '53' });
    await vi.waitFor(() => expect(warn).toHaveBeenCalledOnce());
    expect(await model('rd_ipd_tasks').findOne({ where: { id: task.id } })).toMatchObject({ assignee_user_id: '53' });

    const committed: (() => void)[] = [];
    db.sequelize.transaction = async (fn: any) => fn({ afterCommit: (hook: () => void) => committed.push(hook) });
    const actor = { userId: '51', ownerUserId: 51, name: editor.nickname, roles: ['admin'] };
    const ids = [task.id];
    for (const title of ['任务二', '任务三']) ids.push((await createIpdTask(db, { projectId: 'A', title }, actor)).id);
    const result = await bulkEditWorkItems(db, { entityType: 'tasks', ids, patch: { assigneeUserId: '52' } }, actor);
    expect(result.updatedIds).toEqual(ids);
    await settle();
    expect(sent).toHaveLength(0);
    for (const hook of committed) hook();
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ recipientUserId: '52', title: '研发任务指派提醒（3 项）', actionUrl: '/plm/ipd/tasks' });
  });

  it('leaves the reminder of an MCP reassignment to the tool', async () => {
    const { db, sent } = await setup();
    const actor = { userId: '51', name: editor.nickname };
    const task = await createIpdTask(db, { projectId: 'A', title: '任务', assigneeUserId: '53' }, actor,
      undefined, undefined, false);
    await updateIpdTask(db, task.id, { lockVersion: 1, assigneeUserId: '52' }, actor);
    await settle();
    expect(sent).toHaveLength(0);
  });
});

describe('历史留痕', () => {
  it('records status, assignee, content and progress with their author, and nothing without a change', async () => {
    const { ok, history, model } = await setup();
    const task = await ok('ipdTasksCreate', { projectId: 'A', title: '电源调试' });
    await ok('ipdTasksUpdate', { id: task.id, lockVersion: 1, title: '电源联调', status: 'in_progress', assigneeUserId: '53' });
    await ok('ipdTasksUpdate', { id: task.id, lockVersion: 2, progress: '完成首轮上电' });
    await ok('ipdTasksUpdate', { id: task.id, lockVersion: 3, progress: '完成首轮上电', status: 'in_progress' });
    const { body } = await history('task', task.id);
    expect(body.hasMore).toBe(false);
    expect(body.items.map((item: any) => item.type)).toEqual(['progress', 'content', 'assignee', 'status', 'created']);
    const [progress, content, assignee, status] = body.items;
    expect(progress).toMatchObject({ progress: '完成首轮上电', actorName: editor.nickname, actorUserId: '51', lockVersion: 3 });
    expect(content.changes).toEqual([{ field: 'title', label: '标题', before: '电源调试', after: '电源联调' }]);
    expect(assignee.changes[0]).toMatchObject({ before: editor.nickname, after: outsider.nickname });
    expect(status.changes[0]).toMatchObject({ before: 'todo', after: 'in_progress' });
    expect(Number.isNaN(Date.parse(status.createdAt))).toBe(false);
    expect((await history('task', task.id, editor, { limit: '2' })).body).toMatchObject({ hasMore: true });
    expect((await history('task', task.id, editor, { limit: 'x' })).status).toBe(400);
    expect(await model('rd_node_audit_logs').count({ where: { node_key: 'work_item:task:' + task.id } })).toBe(5);
  });

  it('covers risks, issue transitions and derived marks, and enforces the project scope', async () => {
    const { ok, history } = await setup();
    const risk = await ok('ipdRisksCreate', { projectId: 'A', title: '交付风险' });
    await ok('ipdRisksUpdate', { id: risk.id, lockVersion: 1, mitigationPlan: '备料'.repeat(300) });
    await ok('ipdRiskDeriveIssue', { id: risk.id, lockVersion: 2 });
    const items = (await history('risk', risk.id)).body.items;
    expect(items.map((item: any) => item.type)).toEqual(['status', 'content', 'created']);
    expect(items[0].changes[0]).toMatchObject({ after: 'triggered' });
    expect(items[1].changes[0].after.length).toBeLessThan(210);
    const issue = await ok('ipdIssuesCreate', { projectId: 'A', title: '温升超标', severity: 'S2' });
    await ok('ipdIssuesTransition', { id: issue.id, lockVersion: 1, targetStatus: 'fixing' });
    expect((await history('issue', issue.id, viewer)).body.items[0].changes[0]).toMatchObject({ before: 'open', after: 'fixing' });
    expect((await history('issue', issue.id, outsider)).status).toBe(403);
    expect((await history('issue', 9999)).status).toBe(404);
    expect((await history('project', issue.id)).status).toBe(400);
  });

  it('is immutable in the database and installs repeatedly', async () => {
    const pg = new PGlite();
    try {
      await pg.exec(`CREATE TABLE rd_ipd_issues (id bigserial primary key);
        CREATE TABLE rd_node_audit_logs (id bigserial primary key, node_key text, action text)`);
      for (const sql of [...softDeleteDdl, ...workItemDdl, ...softDeleteDdl, ...workItemDdl]) await pg.exec(sql);
      await pg.query('SELECT due_date, doc_links, attachment_ids FROM rd_ipd_issues');
      await pg.exec(`INSERT INTO rd_node_audit_logs(node_key, action) VALUES ('work_item:task:1','work_item_status'), ('n','x')`);
      await expect(pg.exec(`UPDATE rd_node_audit_logs SET action='x' WHERE id=1`)).rejects.toThrow(/immutable/);
      await expect(pg.exec('DELETE FROM rd_node_audit_logs WHERE id=1')).rejects.toThrow(/immutable/);
      await pg.exec('DELETE FROM rd_node_audit_logs WHERE id=2');
    } finally {
      await pg.close();
    }
  });
});

describe('文档链接与附件', () => {
  it('accepts plain web links only', async () => {
    const { ok, write } = await setup();
    expect(['https://example.invalid/a?b=1', 'http://example.invalid'].every(isSafeDocUrl)).toBe(true);
    const unsafe = ['javascript:alert(1)', 'java\nscript:alert(1)', 'data:text/html,x', '//example.invalid', 'https:example.invalid',
      'ftp://example.invalid', 'https://', credentialUrl, 'https://example.invalid/a b'];
    expect(unsafe.filter(isSafeDocUrl)).toEqual([]);
    const link = { title: '测试报告', url: 'https://example.invalid/doc' };
    const issue = await ok('ipdIssuesCreate', { projectId: 'A', title: '温升超标', docLinks: [link], dueDate: '2027-01-05' });
    expect(issue).toMatchObject({ docLinks: [link], attachmentIds: [], dueDate: '2027-01-05' });
    const update = (body: object) => write('ipdIssuesUpdate', { id: issue.id, lockVersion: 1, ...body });
    for (const url of [...unsafe, 'https://example.invalid/' + mail]) {
      expect((await update({ docLinks: [{ title: '链接', url }] })).status, url).toBe(400);
    }
    expect((await update({ dueDate: '2027-02-30' })).status).toBe(400);
    expect((await update({ dueDate: '', docLinks: [] })).body).toMatchObject({ dueDate: null, docLinks: [], lockVersion: 2 });
  });

  it('references only files of the same record that project members can open', async () => {
    const { ok, write, model, history } = await setup();
    const issue = await ok('ipdIssuesCreate', { projectId: 'A', title: '温升超标' });
    const task = await ok('ipdTasksCreate', { projectId: 'A', title: '电源调试' });
    const file = { domain: WORK_ITEM_ATTACHMENT_DOMAIN, visibility: 'domain', deleted_at: null };
    await model('sw_attachments').bulkCreate([
      { ...file, id: FILE, entity_type: 'issue', entity_id: String(issue.id) },
      { ...file, id: OTHER_FILE, entity_type: 'task', entity_id: String(task.id) },
    ]);
    const attach = (id: string) => write('ipdIssuesUpdate', { id: issue.id, lockVersion: 1, attachmentIds: [id] });
    expect((await attach(OTHER_FILE)).status).toBe(400);
    expect((await attach(FILE)).body).toMatchObject({ attachmentIds: [FILE] });

    const docLinks = [{ title: '波形', url: 'https://example.invalid/wave' }];
    const progress = (body: object) => write('ipdTasksUpdate', { id: task.id, lockVersion: 1, ...body });
    expect((await progress({ docLinks })).status).toBe(400);
    expect((await progress({ progress: '已测', attachmentIds: [FILE] })).status).toBe(400);
    expect((await progress({ progress: '已测', docLinks, attachmentIds: [OTHER_FILE] })).status).toBe(200);
    expect((await history('task', task.id)).body.items[0]).toMatchObject({
      type: 'progress', progress: '已测', docLinks, attachmentIds: [OTHER_FILE],
    });
  });

  it('grants files by record access and keeps the referenced ones', async () => {
    const { db, ok, model } = await setup();
    const { id } = await ok('ipdIssuesCreate', { projectId: 'A', title: '温升超标' });
    await model('rd_ipd_issues').update({ attachment_ids: [FILE] }, { where: { id } });
    const policy = workItemAttachmentPolicy(db);
    const can = async (user: typeof editor, action: any, extra = {}, source: 'session' | 'mcp' = 'session') => {
      try {
        return await policy.canAccess({ userId: String(user.id), roles: user.roles, action, source },
          { domain: WORK_ITEM_ATTACHMENT_DOMAIN, entityType: 'issue', entityId: String(id), ...extra });
      } catch { return false; }
    };
    expect(await can(editor, 'register')).toBe(true);
    expect(await can(viewer, 'get')).toBe(true);
    expect(await can(viewer, 'register')).toBe(false);
    expect(await can(outsider, 'get')).toBe(false);
    expect(await can(outsider, 'register')).toBe(false);
    expect(await can(editor, 'get', {}, 'mcp')).toBe(false);
    expect(await can(editor, 'get', { entityType: 'risk' })).toBe(false);
    expect(await can(editor, 'register', { entityId: '9999' })).toBe(false);
    expect(await can(editor, 'delete', { id: FILE })).toBe(false);
    expect(await can(editor, 'delete', { id: OTHER_FILE })).toBe(true);
  });

  it('keeps the new columns of a synced issue local and safe from the next import', async () => {
    const { db, model, write } = await setup();
    await model('rd_projects').create({ work_item_id: 'C', source: 'meegle', project_members: [editor.nickname] });
    invalidateMembership();
    const item = { projectId: 'C', title: '同步缺陷', externalWorkItemId: 'EXT-9', externalItemType: '10' };
    await syncMeegleWorkItemsToDb(db, { issues: [item] } as any);
    const row = await model('rd_ipd_issues').findOne({ where: { external_work_item_id: 'EXT-9' } });
    expect(row).toMatchObject({ source_system: 'meegle' });
    const docLinks = [{ title: '记录', url: 'https://example.invalid/log' }];
    const result = await write('ipdIssuesUpdate', { id: row.id, lockVersion: row.lock_version ?? 1,
      title: row.title, dueDate: '2027-01-05', docLinks });
    expect(result.status, JSON.stringify(result.body)).toBe(200);
    // Upstream fields stay closed without a writeback route.
    expect((await write('ipdIssuesUpdate', { id: row.id, lockVersion: result.body.lockVersion,
      title: '改名', dueDate: '2027-01-06' })).status).toBe(409);
    await syncMeegleWorkItemsToDb(db, { issues: [{ ...item, title: '上游新标题' }] } as any);
    const after = await model('rd_ipd_issues').findOne({ where: { id: row.id } });
    expect(after).toMatchObject({ title: '上游新标题', due_date: '2027-01-05', doc_links: docLinks });
    expect(after.local_edited_fields).toEqual(expect.arrayContaining(['doc_links', 'due_date']));
  });
});

describe('问题截止提醒', () => {
  const now = Date.parse('2027-01-02T01:00:00.000Z');

  it('reminds the owner and the project manager once per due date', async () => {
    const { db, host, model, sent, send } = await setup();
    const base = { project_id: 'A', status: 'open', owner_user_id: '53', source_type: 'hardware_dvt' };
    await model('rd_ipd_issues').bulkCreate([
      { ...base, id: 901, issue_code: 'ISS-901', title: '临近', due_date: '2027-01-05' },
      { ...base, id: 902, issue_code: 'ISS-902', title: '更晚', due_date: '2027-01-06' },
      { ...base, id: 903, issue_code: 'ISS-903', title: '已关', due_date: '2027-01-03', status: 'closed' },
      { ...base, id: 904, issue_code: 'ISS-904', title: '逾期', due_date: '2027-01-01', owner_user_id: '54' },
      { ...base, id: 905, issue_code: 'ISS-905', title: '已删', due_date: '2027-01-03', deleted_at: new Date() },
      { ...base, id: 906, issue_code: 'ISS-906', title: '无日期' },
    ]);
    expect(await runIssueDueReminders(db, host, now)).toMatchObject({ matched: 2, sent: 3, alreadyReminded: 0, failed: 0 });
    expect(sent.map(message => [message.objectId, message.recipientUserId])).toEqual([
      ['issue:901', '53'], ['issue:901', '54'], ['issue:904', '54'],
    ]);
    expect(sent[0]).toMatchObject({ channel: 'feishu', eventType: 'reminder', actionUrl: '/plm/ipd/issues?q=ISS-901' });
    expect(sent[0].title).toContain('还有 3 天');
    expect(sent[2].title).toContain('已逾期 1 天');
    expect(await runIssueDueReminders(db, host, now + 86_400_000)).toMatchObject({ sent: 2, alreadyReminded: 3 });
    expect(send).toHaveBeenCalledTimes(5);
    await model('rd_ipd_issues').update({ due_date: '2027-01-04' }, { where: { id: 901 } });
    expect(await runIssueDueReminders(db, host, now)).toMatchObject({ sent: 2, alreadyReminded: 1 });
  });

  it('counts failures without stopping, and lets only administrators run it', async () => {
    const { db, host, app, model, send, invokeAction, write } = await setup();
    await model('rd_ipd_issues').create({ id: 901, issue_code: 'ISS-901', title: '临近', project_id: 'A', status: 'open',
      owner_user_id: '53', due_date: '2027-01-03' });
    send.mockRejectedValueOnce(new Error('offline'));
    expect(await runIssueDueReminders(db, host, now)).toMatchObject({ failed: 1, sent: 1 });
    expect((await write('ipdIssueDueRemindersRun', {})).status).toBe(403);
    expect((await invokeAction('ipdIssueDueRemindersRun', { user: admin })).status).toBe(405);
    expect((await write('ipdIssueDueRemindersRun', {}, admin)).status).toBe(503);
    app.resourceManager = host.resourceManager;
    expect(await write('ipdIssueDueRemindersRun', {}, admin)).toMatchObject({ status: 200 });
  });

  it('runs daily at nine and stops with the plugin', async () => {
    const { db, host, model } = await setup();
    vi.useFakeTimers({ now: Date.parse('2027-01-02T00:59:00.000Z') });
    const read = vi.spyOn(model('rd_ipd_issues'), 'findAll');
    const failed = vi.fn();
    const stop = scheduleIssueDueReminders(db, host, failed);
    await vi.advanceTimersByTimeAsync(59_000);
    expect(read).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(read).toHaveBeenCalledOnce();
    stop();
    await vi.advanceTimersByTimeAsync(2 * 86_400_000);
    expect(read).toHaveBeenCalledOnce();
    expect(failed).not.toHaveBeenCalled();
  });
});
