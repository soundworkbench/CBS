import type { Database } from '@nocobase/database';
import { describe, expect, it, vi } from 'vitest';
import { notification } from '../../workbench-shell/src/shared/notifications';
import { notificationBindings, type NotificationInput } from '../../workbench-shell/src/shared/server-registry';
import { createCollabOpsActions } from '../src/server/collab-ops/actions';
import { rdCommentsCollection } from '../src/server/collab-ops/collections';
import { listComments } from '../src/server/collab-ops/comments-service';
import { registerWorkItemNotices } from '../src/server/ipd-ops/work-item-notices';
import { computeMcpCapabilitiesFromRoles, getMcpToolByName, rdMcpAuditLogsCollection } from '../src/server/mcp';
import { rdWorkboxAuditLogsCollection } from '../src/server/workbox/collections';
import { reviewNodeCommentId } from '../src/shared/collab-ops/reviewNode';
import { createSchemaEnforcingMockDb } from './server-ipd-engine-test-helpers';

vi.mock('@nocobase/database', () => ({ defineCollection: (value: unknown) => value }));
vi.mock('@nocobase/server', () => ({ Plugin: class {} }));

const projectId = 'P-1';
const nodeKey = 'node_2_17';
const thread = { projectId, entityType: 'review_node', entityId: reviewNodeCommentId(projectId, nodeKey) };
const flush = () => new Promise<void>(resolve => setImmediate(resolve));

async function fixture(source: 'Web' | 'MCP') {
  const db = createSchemaEnforcingMockDb();
  const database = db as unknown as Database;
  for (const col of [rdCommentsCollection, rdMcpAuditLogsCollection, rdWorkboxAuditLogsCollection]) db.collection(col);
  db.collection({ name: 'users', fields: [
    { name: 'nickname', type: 'string' }, { name: 'disabled', type: 'boolean' },
  ] });
  const model = (name: string) => db.getCollection(name).model;
  await model('users').bulkCreate([
    { id: 7, nickname: '示例甲' }, { id: 8, nickname: '示例乙' }, { id: 9, nickname: '示例丙' },
    { id: 10, nickname: '示例丁' }, { id: 11, nickname: '示例丁', disabled: true },
    { id: 12, nickname: '重名' }, { id: 13, nickname: '重名' },
  ]);
  await model('rolesUsers').create({ userId: 7, roleName: 'rd_member' });
  await model('rd_projects').create({
    work_item_id: projectId, source: 'native', project_members: [{ userId: '7' }],
    name: '样机项目', lpdt_role_code: '示例丙',
  });
  await model('rd_workflow_nodes').bulkCreate([
    { project_work_item_id: 'P-2', node_key: nodeKey, owner_name: '示例丁' },
    { project_work_item_id: projectId, node_key: nodeKey, name: '方案评审', stage_label: '概念', owner_name: '示例乙' },
  ]);
  const app = { resourceManager: {} };
  const send = vi.fn(async (message: NotificationInput) => {
    notification.parse(message);
    return { id: 'receipt', status: 'sent', retryCount: 0 };
  });
  Object.assign(notificationBindings(app), { service: { send, resolveUserChannelIdentity: async () => null } });
  if (source === 'Web') registerWorkItemNotices(app, database);
  const roles = ['rd_ipd_agent'];
  const actor = { userId: '7', numericUserId: 7, displayName: '研发成员', roles, keyId: 'fixture',
    keyPrefix: '', keyName: 'fixture', ...computeMcpCapabilitiesFromRoles(roles, true) };
  async function post(body: string, extra = {}) {
    if (source === 'Web') {
      const ctx = {
        state: { currentUser: { id: 7, nickname: '示例甲' } }, status: 200,
        request: { body: { ...thread, body, ...extra } },
      };
      await createCollabOpsActions(database).commentsCreate(ctx as any, async () => {});
      expect(ctx.status).toBe(201);
    } else {
      await getMcpToolByName('ipd_node_comment_create')!.execute(database,
        { project_id: projectId, node_key: nodeKey, body, ...extra }, actor, new AbortController().signal, app);
    }
    await flush();
  }
  const messages = () => send.mock.calls.map(([message]) => message);
  const logs = () => db._tables.get('rd_workbox_audit_logs')!;
  return { post, messages, logs, model, database, send };
}

describe.each(['Web', 'MCP'] as const)('%s 阶段评审节点评论', source => {
  it('只通知被提及的在职同事，排除作者及重复提及', async () => {
    const { post, messages, logs } = await fixture(source);
    await post('@示例丁 @示例甲 @示例丁 请复核', source === 'Web' ? {
      mentions: [{ userId: '10', displayName: '示例丁', feishuOpenId: 'ignored' }],
    } : {});
    expect(messages()).toMatchObject([{ channel: 'feishu', eventType: 'mention', recipientUserId: '10' }]);
    await post('@重名 @示例甲 请确认');
    expect(messages()).toHaveLength(1);
    expect(logs()).toMatchObject([{ detail_json: { result: 'skipped', reason: 'missing_recipient_user_id' } }]);
    expect(JSON.stringify(logs())).not.toMatch(/重名|示例甲|请确认/);
  });

  it('无提及时通知节点负责人和项目经理，卡片与讨论区使用真实称谓和同一条评论', async () => {
    const { post, messages, database, logs } = await fixture(source);
    await post('请核对图纸' + '。'.repeat(300) + '末尾', source === 'MCP' ? { mention_roles: ['PMO'] } : {});
    const [comment] = (await listComments(database, thread)).items;
    expect(comment.authorName).toBe('示例甲');
    const prefix = source === 'MCP' ? '[AI 评审意见] ' : '';
    expect(messages().map(m => m.recipientUserId).sort()).toEqual(['8', '9']);
    for (const message of messages()) {
      expect(notification.parse(message)).toMatchObject({
        channel: 'feishu', domain: 'rd', eventType: 'status_change',
        actionUrl: '/plm/ipd/projects/P-1?projectId=P-1&node=node_2_17&commentId=' + comment.id,
        dedupeKey: 'rd:node-comment:' + comment.id + ':' + message.recipientUserId,
      });
      expect(message.summary).toContain('项目：样机项目\n节点：概念 · 方案评审\n评论人：示例甲\n评论：' + prefix + '请核对图纸');
      expect(message.summary).not.toContain('末尾');
    }
    expect(logs()).toHaveLength(0);
  });

  it('多负责人和经理按账号去重，过滤作者、停用账号和重名', async () => {
    const { post, messages, model } = await fixture(source);
    await model('rd_workflow_nodes').update({ owner_name: '示例甲、重名、示例丙' },
      { where: { project_work_item_id: projectId } });
    await post('请核对结论');
    expect(messages().map(m => m.recipientUserId)).toEqual(['9']);
    await model('rd_projects').update({ raw_json: { project_manager_user_id: '11' } }, { where: { work_item_id: projectId } });
    await model('rd_workflow_nodes').update({ owner_name: '示例甲' }, { where: { project_work_item_id: projectId } });
    await post('已确认');
    expect(messages()).toHaveLength(1);
  });
});

it('Web 仅结构化提及按账号发送，预演不外发，通道抑制留痕', async () => {
  const { post, send, messages, logs } = await fixture('Web');
  await post('预演', { dryRun: true });
  expect(send).not.toHaveBeenCalled();
  send.mockResolvedValueOnce({ id: 'unbound', status: 'suppressed', retryCount: 0 });
  await post('请复核', { mentions: [{ userId: '12', displayName: '重名' }, { userId: '7', displayName: '示例甲' }] });
  expect(messages()).toMatchObject([{ recipientUserId: '12' }]);
  expect(logs()).toMatchObject([
    { detail_json: { result: 'skipped', reason: 'dry_run' } },
    { detail_json: { result: 'skipped', reason: 'feishu_unbound', deliveryId: 'unbound' } },
  ]);
});

it('MCP 审计失败回滚时不会发送节点通知', async () => {
  const { post, model, send } = await fixture('MCP');
  vi.spyOn(model('rd_mcp_audit_logs'), 'create').mockRejectedValueOnce(new Error('audit unavailable'));
  await expect(post('待提交')).rejects.toThrow();
  await flush();
  expect(await model('rd_comments').count()).toBe(0);
  expect(send).not.toHaveBeenCalled();
});
