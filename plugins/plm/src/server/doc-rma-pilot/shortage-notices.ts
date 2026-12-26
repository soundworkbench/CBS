import type { Database } from '@nocobase/database';
import { serverNotifications, userId } from '../../../../workbench-shell/src/shared/notifications';
import { PILOT_POSITIONS, type PilotFieldPolicy } from '../../shared/doc-rma-pilot/field-policy';
import { workItemNotificationApp } from '../ipd-ops/work-item-notices';
import { toPlain } from './errors';

// Invoked only after the business transaction commits. No user-entered text crosses channels.
export async function notifyShortage(db: Database, policy: PilotFieldPolicy, batchId: number, id: number, count: number) {
  const app = workItemNotificationApp(db);
  const roles = PILOT_POSITIONS.filter(p => p.key !== 'admin' && policy.update_shortage_eta.includes(p.key))
    .flatMap(p => [...p.roles]);
  const result = { inbox: 0, feishu: 0, failed: 0 };
  if (!app?.resourceManager) return { ...result, failed: 1 };
  if (!roles.length) return result;
  const recipients = new Set<string>();
  const assignments = await db.getCollection('rolesUsers')?.model.findAll({
    attributes: ['userId', 'roleName'], where: { roleName: roles },
  });
  for (const assignment of assignments ?? []) {
    const row = toPlain(assignment);
    const parsed = userId.safeParse(row.userId);
    if (parsed.success && roles.includes(row.roleName)) recipients.add(parsed.data);
  }
  const notices = serverNotifications(app);
  for (const recipientUserId of recipients) {
    for (const channel of ['inbox', 'feishu'] as const) {
      if (channel === 'feishu' && !policy.shortageFeishuNotifyEnabled) continue;
      try {
        const receipt = await notices.send({
          channel, domain: 'rd', eventType: 'reminder', recipientUserId, objectId: 'pilot-shortage:' + id,
          dedupeKey: ['rd', 'pilot-shortage', id, count, channel, recipientUserId].join(':'),
          title: '试制缺料催办', summary: '请跟进试制批次 #' + batchId + ' 的缺料记录 #' + id + ' 并更新到料进度。',
          actionUrl: '/plm/eng/prototypes',
        });
        if (receipt.status === 'sent' || receipt.status === 'queued') result[channel]++;
        else result.failed++;
      } catch {
        result.failed++;
      }
    }
  }
  return result;
}
