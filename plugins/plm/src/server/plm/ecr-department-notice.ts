import { createHash, randomUUID } from 'node:crypto';
import type { Database } from '@nocobase/database';
import { serverNotifications, userId } from '../../../../workbench-shell/src/shared/notifications';
import type { PlmEcr } from '../../shared/plm/change';
import { sanitizeEngineeringText } from '../part-selector/projection';
import { scanZeroPiiStrict } from '../pii-guard';
import { toPlain } from './common';
import { ECR_DEFAULT_NOTIFY_DEPARTMENTS, isEcnAutoNotifyEnabled } from './ecr-review-helpers';
import { activeDirectoryPeople } from './org-directory';
import { deliveryAction, noticeAction, rule } from './signoff-reminders';

export type NotificationApp = Parameters<typeof serverNotifications>[0];

// Imports and API clients can supply free text outside the department picker.
function departmentLabel(name: string) {
  return ECR_DEFAULT_NOTIFY_DEPARTMENTS.includes(name) ? name
    : '部门编号-' + createHash('sha256').update(name).digest('hex').slice(0, 12);
}

function subjectFor(ecr: PlmEcr) {
  const title = sanitizeEngineeringText(ecr.title);
  const names = [ecr.applicant, ecr.evaluator, ...(ecr.reviewNodes ?? []).flatMap(n => [n.assigneeName, n.signedBy])];
  if (!title || scanZeroPiiStrict(title).length || names.some(name => name && title.includes(name)) ||
      !/^[\p{Script=Han}a-zA-Z0-9 （）()、，。·-]{1,96}$/u.test(title) ||
      /token|secret|password|bearer|api.?key|credential|密码|口令|密钥|凭据|工号|账号|\d{7}|[a-z0-9]{20}/i.test(title)) {
    return '工程变更评审';
  }
  return title;
}

function live(policy: { enabled: boolean; dry_run: boolean }) {
  return isEcnAutoNotifyEnabled() && policy.enabled && !policy.dry_run;
}

async function recipients(db: Database, departments: Set<string>) {
  const ids = new Set<string>();
  for (const person of await activeDirectoryPeople(db) ?? []) {
    if (!departments.has(person.departmentName)) continue;
    const parsed = userId.safeParse(person.userId);
    if (parsed.success) ids.add(parsed.data);
  }
  return ids;
}

export async function prepareDepartmentNotice(db: Database, transaction: unknown, ecr: PlmEcr,
  actorId: string | null, approvedAt: string, app?: NotificationApp) {
  const { ecrNo } = ecr;
  const departments = new Set(ecr.notifyDepartments?.map(name => name.trim()).filter(Boolean));
  const { departmentNotice, version } = await rule(db, transaction);
  const validNumber = /^ECR-(?:\d{4}-)?\d{1,8}$/.test(ecrNo);
  const dry_run = !live(departmentNotice) || !departments.size || !validNumber || !actorId;
  const subject = subjectFor(ecr);
  const summary = '全部会签已通过，涉及 ' + ecr.targetMaterials.length + ' 项物料，预计实施周期 ' +
    (Number.isSafeInteger(ecr.cycleDaysEst) && ecr.cycleDaysEst > 0 ? ecr.cycleDaysEst + ' 天' : '待确认') +
    '。生效安排请查看工作台变更单。';
  const actionUrl = '/plm/plm/ecn?subTab=ecr&ecrId=' + encodeURIComponent(ecrNo);
  const targets = { departmentCount: departments.size, departments: [...departments].map(departmentLabel) };
  const payload = validNumber ? { ecrNo, subject, summary, actionUrl, ...targets } : undefined;
  const audit = db.getCollection('rd_workbox_audit_logs')!.model;
  const actor = { actor_user_id: actorId ?? 0, actor_name: '工程变更终审' };
  const event = { ...(payload ?? targets), dry_run, version };
  await audit.create({
    ...actor, action: noticeAction, created_at: new Date(approvedAt),
    detail_json: { ...event, trigger: 'department' },
  }, { transaction });
  if (!payload || !departments.size || !actorId) return { deliver: undefined };

  // The shell marks inbox as sent. A fresh, unbound channel persists a suppressed
  // receipt visible only to the signer, without queueing any adapter or retry.
  const channel = dry_run ? 'rd_ecr_preview_' + randomUUID() : 'inbox';
  return { deliver: async () => {
    const result = { sent: 0, failed: 0, skipped: 0, suppressed: 0 };
    try {
      const row = toPlain(await db.getCollection('rd_plm_ecrs')!.model.findOne({ where: { ecr_no: ecrNo } }));
      if (!row || row.status !== 'approved_pending_notify' || row.is_historical_import ||
          row.notify_status === 'notified' || row.notified_at || row.notify_payload_json?.departmentNotice !== approvedAt ||
          (!dry_run && !live((await rule(db)).departmentNotice))) {
        result.skipped++;
      } else {
        if (!app?.resourceManager) throw new Error('Notification service unavailable');
        const notifications = serverNotifications(app);
        const users = dry_run ? new Set([actorId]) : await recipients(db, departments);
        if (!users.size) result.skipped++;
        for (const recipientUserId of users) {
          try {
            const receipt = await notifications.send({
              domain: 'rd', objectId: ecrNo, eventType: 'status_change', channel, recipientUserId,
              dedupeKey: (dry_run ? 'rd:ecr:preview:' : 'rd:ecr:approved:') + ecrNo + ':' + recipientUserId,
              title: (dry_run ? '预演 · ' : '') + '工程变更通告 ' + ecrNo + ' · ' + subject, summary, actionUrl,
              payload: { ...payload, dryRun: dry_run },
            });
            if (dry_run && receipt.status === 'suppressed') result.suppressed++;
            else if (dry_run) result.failed++;
            else if (receipt.status === 'sent') result.sent++;
            else if (receipt.status === 'failed') result.failed++;
            else result.skipped++;
          } catch {
            result.failed++;
          }
        }
      }
    } catch {
      result.failed++;
    }
    await audit.create({
      ...actor, action: deliveryAction, created_at: new Date(),
      detail_json: { ...event, trigger: 'delivery', ...result },
    }).catch(() => console.warn('工程变更通告回执记录失败'));
  } };
}
