import type { Database } from '@nocobase/database';
import { dispatchFeishuCardSafely } from '../collab-ops/feishu-dispatch-guard';
import { hasFeishuAppDirectAuth } from '../collab-ops/feishu-open-client';
import { getOrgConfig } from '../org-config';
import { rule } from '../plm/signoff-reminders';
import { toPlain } from './errors';

type Row = Record<string, any>;
const enabled = () => process.env.RD_TASK_ASSIGNMENT_ENABLED === 'true';
function identity(row: Row) {
  if (row.assignee_user_id) return String(row.assignee_user_id);
  return row.assignee_name ? JSON.stringify([row.assignee_name, row.assignee_department_name]) : '';
}

/** Resolves to true if this card will be sent, so that the caller skips its own reminder. */
export async function onTaskAssigned(db: Database, transaction: unknown, task: Row) {
  if (task.source_system !== 'native' || Number(task.lock_version ?? 1) !== 1 || task.deleted_at) return false;
  const assigned = identity(task);
  if (!assigned) return false;
  const audit = db.getCollection('rd_workbox_audit_logs')!.model;
  const policy = await rule(db, transaction);
  const dry_run = !enabled() || !policy.taskAssignment || policy.taskDryRun || !task.assignee_user_id;
  const event = { taskId: task.id, version: task.lock_version, trigger: 'assign',
    dry_run, enabled: enabled(), configured: policy.taskAssignment };
  await audit.create({
    action: 'ipd_task_assignment', actor_name: '任务指派通知', actor_user_id: 0,
    detail_json: event, created_at: new Date(),
  }, { transaction });
  if (dry_run) return false;
  const tx = transaction as { afterCommit?: (fn: () => void) => void } | undefined;
  tx?.afterCommit?.(() => {
    void send(db, task).catch(() => 'failed').then(result => audit.create({
      action: 'ipd_task_delivery', actor_name: '任务指派通知', actor_user_id: 0,
      detail_json: { ...event, ...(result === 'unlinked' ? { result: 'skipped', reason: 'feishu_unbound' } : { result }) },
      created_at: new Date(),
    })).catch(() => console.warn('任务指派通知结果记录失败'));
  });
  return !!tx?.afterCommit;
}

async function directRecipient(db: Database, id: unknown) {
  if (!id) return null;
  const users = db.getCollection('users')!.model;
  const attributes = ['id', 'feishuOpenId', 'feishu_open_id'].filter(k => !users.rawAttributes || users.rawAttributes[k]);
  const user = toPlain(await users.findOne({ where: { id }, attributes }));
  return user?.feishuOpenId ?? user?.feishu_open_id ?? null;
}

async function send(db: Database, task: Row) {
  if (!enabled() || !hasFeishuAppDirectAuth(process.env)) return 'disabled';
  const policy = await rule(db);
  if (!policy.taskAssignment || policy.taskDryRun) return 'disabled';
  const recipientOpenId = await directRecipient(db, task.assignee_user_id);
  if (!recipientOpenId) return 'unlinked';
  const current = toPlain(await db.getCollection('rd_ipd_tasks')!.model.findOne({ where: { id: task.id } }));
  if (current.deleted_at || current.source_system !== 'native' || identity(current) !== identity(task) ||
      current.lock_version !== task.lock_version) return 'superseded';
  const deepLink = new URL('/plm/ipd/tasks', process.env.RD_APP_BASE_URL || getOrgConfig().defaultHostUrl).href;
  const outcome = await dispatchFeishuCardSafely(db, {
    dedupeKey: JSON.stringify(['task_assignment', task.id, task.lock_version]),
    entityType: 'task', entityId: String(task.id), escalationLevel: 'L1_soon',
    recipientName: '执行人', recipientOpenId, deepLink, metadata: { trigger: 'task_assignment' },
    card: {
      schema: '2.0', config: { wide_screen_mode: true },
      header: { template: 'blue', title: { tag: 'plain_text', content: '研发任务指派通知' } },
      body: { elements: [
        { tag: 'markdown', content: '有研发任务指派给你，请登录工作台查看。' },
        { tag: 'button', type: 'primary', text: { tag: 'plain_text', content: '查看任务' },
          behaviors: [{ type: 'open_url', default_url: deepLink }] },
      ] },
    },
  });
  return outcome.sent ? 'sent' : 'skipped';
}
