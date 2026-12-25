import type { Database } from '@nocobase/database';
import { serverNotifications } from '../../../../workbench-shell/src/shared/notifications';
import { parseJsonArray, requireCollection, toPlainRow } from '../ipd/ipd-error';
import type { NotificationApp } from '../ipd-ops/work-item-notices';
import type { Step } from './approval';
import { REQUESTS } from './collections';
import { planChangeRules, defaultRules } from './rules';

type Row = Record<string, unknown>;
export function currentStep(row: Row) {
  if (row.status === 'pending') return parseJsonArray<Step>(row.approval_steps_json).find(step => !step.decision);
}

export async function notifyPlanChange(app: NotificationApp, row: Row, reminder = false) {
  const pending = row.status === 'pending';
  const recipientUserId = pending ? currentStep(row)?.userId : String(row.applicant_user_id);
  if (!recipientUserId) return false;
  const objectId = 'plan:' + row.request_no;
  const eventType = reminder ? 'reminder' : pending ? 'approval_request' : 'status_change';
  const title = reminder ? '计划变更待审批提醒' : pending ? '计划变更待审批' :
    row.status === 'approved' ? '计划变更已批准' : row.status === 'rejected' ? '计划变更已驳回' : '计划变更已撤回';
  try {
    const { status } = await serverNotifications(app).send({
      channel: 'feishu', domain: 'rd', recipientUserId, objectId, eventType, title,
      summary: title + '，申请单号 ' + row.request_no,
      dedupeKey: [objectId, row.lock_version, eventType, reminder ? new Date(String(row.last_reminded_at ?? row.updated_at)).getTime() : 0].join(':'),
    });
    return status !== 'failed';
  } catch {
    return false;
  }
}

const hour = 3600000;
export async function runPlanChangeReminders(db: Database, app: NotificationApp, now = Date.now()) {
  const model = requireCollection(db, REQUESTS).model;
  const rows = await model.findAll({ where: { status: 'pending' }, raw: true });
  let failed = 0;
  for (const row of rows.map(toPlainRow)) {
    const rules = planChangeRules.safeParse(row.rule_snapshot_json).data ?? defaultRules;
    const since = new Date(String(row.last_reminded_at ?? row.updated_at ?? row.submitted_at)).getTime();
    if (!Number.isFinite(since) || now - since < rules.reminderHours * hour) continue;
    if (!await notifyPlanChange(app, row, true)) { failed++; continue; }
    await model.update({ last_reminded_at: new Date(now) }, {
      where: { request_no: row.request_no, status: 'pending', lock_version: row.lock_version },
    });
  }
  return failed;
}

export function schedulePlanChangeReminders(db: Database, app: NotificationApp, onError: () => void) {
  const timer = setInterval(() => {
    void runPlanChangeReminders(db, app).then(failed => { if (failed) onError(); }, onError);
  }, hour);
  timer.unref?.();
  return () => clearInterval(timer);
}
