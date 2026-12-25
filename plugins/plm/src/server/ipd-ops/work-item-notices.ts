import { createHash } from 'node:crypto';
import type { Database } from '@nocobase/database';
import { serverNotifications, userId, type NotificationInput } from '../../../../workbench-shell/src/shared/notifications';
import type { IpdLinkEntityType } from '../../shared/ipd-ops/links';
import { safeDisplayName } from '../pii-guard';
import { projectScope } from '../project-scope';
import { toPlain } from './errors';

type Row = Record<string, any>;
export type NotificationApp = Parameters<typeof serverNotifications>[0];

const apps = new WeakMap<Database, NotificationApp>();
export function registerWorkItemNotices(app: NotificationApp, db: Database) {
  apps.set(db, app);
  return () => { apps.delete(db); };
}

export function workItemNotificationApp(db: Database) {
  return apps.get(projectScope(db)?.source ?? db);
}

const labels = { task: '研发任务', risk: '项目风险', issue: '研发问题' };
const listPath = { task: '/plm/ipd/tasks', risk: '/plm/ipd/risks', issue: '/plm/ipd/issues' };

const codeOf = (type: IpdLinkEntityType, row: Row) => String(row[type + '_code'] ?? '');

export function workItemPath(type: IpdLinkEntityType, row: Row) {
  if (type === 'risk') return listPath.risk + '?riskId=' + Number(row.id);
  return listPath[type] + (type === 'task' ? '?taskCode=' : '?q=') + encodeURIComponent(codeOf(type, row));
}

/** Number and title. A complaint title may identify the customer, so only its number is sent. */
export function workItemSubject(type: IpdLinkEntityType, row: Row) {
  const title = row.source_type === 'customer_complaint' ? '' : String(row.title ?? '');
  return (codeOf(type, row) + ' ' + title).trim();
}

export function projectLabel(project: Row, code: unknown) {
  return String(project.name || code || '未关联项目').slice(0, 160);
}

function newAssignee(type: IpdLinkEntityType, before: Row | undefined, after: Row, actorId: string) {
  const prefix = type === 'task' ? 'assignee' : 'owner';
  const key = prefix + '_user_id';
  const id = userId.safeParse(after[key]);
  if (id.success) return id.data !== actorId && id.data !== String(before?.[key] ?? '') ? id.data : undefined;
  const name = prefix + '_name';
  const department = prefix + '_department_name';
  if (after[name] && (!before || before[key] || before[name] !== after[name] || before[department] !== after[department])) {
    return null;
  }
}

// Shell receipts require a real recipient. Keep skips in the existing PLM delivery log without names or channel IDs.
export async function recordAssignmentSkip(db: Database, type: IpdLinkEntityType, rows: Row[],
  reason: 'missing_recipient_user_id' | 'feishu_unbound' | 'feishu_suppressed' | 'channel_unavailable',
  deliveryId?: string) {
  const audit = db.getCollection('rd_workbox_audit_logs')!.model;
  for (const row of rows) {
    await audit.create({
      action: 'ipd_' + type + '_delivery', actor_name: labels[type] + '指派通知', actor_user_id: 0,
      created_at: new Date(), detail_json: {
        [type + 'Id']: row.id, version: row.lock_version ?? 1, trigger: 'assign', channel: 'feishu',
        result: 'skipped', reason, ...(deliveryId && { deliveryId }),
      },
    });
  }
}

export async function sendFeishuNotice(app: NotificationApp, message: NotificationInput) {
  const notifications = serverNotifications(app);
  const receipt = await notifications.send(message);
  if (receipt.status !== 'suppressed') return;
  // A dry run or allowlist can also suppress delivery. Only label a confirmed missing binding as such.
  let reason: 'feishu_suppressed' | 'feishu_unbound' = 'feishu_suppressed';
  try {
    if (await notifications.resolveUserChannelIdentity(message.recipientUserId, 'feishu') === null) reason = 'feishu_unbound';
  } catch {
    // The receipt still applies when the host cannot resolve the channel.
  }
  return { reason, deliveryId: receipt.id };
}

export async function sendAssignmentNotice(db: Database, app: NotificationApp, type: IpdLinkEntityType,
  rows: Row[], message: NotificationInput) {
  const skip = await sendFeishuNotice(app, message);
  if (skip) await recordAssignmentSkip(db, type, rows, skip.reason, skip.deliveryId);
}

/**
 * Tells new assignees about their records once the transaction has committed. Delivery runs in
 * the background and never fails the write. Several records for one person become one message.
 */
export function notifyAssignees(db: Database, transaction: unknown, type: IpdLinkEntityType,
  actor: { userId?: string | null; name: string }, changes: { before?: Row; after: Row }[]) {
  const source = projectScope(db)?.source ?? db;
  const app = apps.get(source);
  const byPerson = new Map<string, Row[]>();
  const missing: Row[] = [];
  for (const { before, after } of changes) {
    const person = newAssignee(type, before, after, String(actor.userId ?? ''));
    if (person === null) missing.push(after);
    else if (person && app) byPerson.set(person, [...byPerson.get(person) ?? [], after]);
  }
  if (!byPerson.size && !missing.length) return;
  const operator = safeDisplayName(actor.name) ?? '工作台成员';

  async function send(recipientUserId: string, rows: Row[]) {
    const [row] = rows;
    const single = rows.length === 1;
    const codes = [...new Set(rows.map(item => String(item.project_id ?? '')))];
    const project = toPlain(codes[0] && await source.getCollection('rd_projects')?.model.findOne({
      where: { work_item_id: codes[0] }, attributes: ['name'],
    }));
    const versions = rows.map(item => item.id + ':' + (item.lock_version ?? 1)).join(',');
    await sendAssignmentNotice(source, app!, type, rows, {
      channel: 'feishu', domain: 'rd', eventType: 'status_change', recipientUserId,
      objectId: single ? String(row.id) : 'bulk',
      dedupeKey: ['rd', type, 'assign', single ? versions
        : createHash('sha256').update(versions).digest('hex').slice(0, 32), recipientUserId].join(':'),
      title: labels[type] + '指派提醒' + (single ? '' : `（${rows.length} 项）`),
      summary: [
        '项目：' + projectLabel(project, codes[0]) + (codes.length > 1 ? ` 等 ${codes.length} 个项目` : ''),
        single ? workItemSubject(type, row)
          : rows.slice(0, 5).map(item => codeOf(type, item)).join('、') + (rows.length > 5 ? ' 等' : ''),
        '操作人：' + operator,
      ].join('\n').slice(0, 1000),
      actionUrl: single ? workItemPath(type, row) : listPath[type],
    });
  }

  const deliver = () => {
    if (missing.length) void recordAssignmentSkip(source, type, missing, 'missing_recipient_user_id')
      .catch(() => console.warn('研发单据指派提醒回执记录失败'));
    for (const [person, rows] of byPerson) {
      void send(person, rows).catch(() => console.warn('研发单据指派提醒发送失败'));
    }
  };
  const tx = transaction as { afterCommit?: (fn: () => void) => void } | undefined;
  if (tx?.afterCommit) tx.afterCommit(deliver);
  else deliver();
}
