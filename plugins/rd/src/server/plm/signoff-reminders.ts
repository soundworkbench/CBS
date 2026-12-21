import { createHash, randomUUID } from 'node:crypto';
import type { Database } from '@nocobase/database';
import { z } from 'zod';
import { serverNotifications, userId } from '../../../../workbench-shell/src/shared/notifications';
import type { PlmEcr, PlmEcrReviewNode } from '../../shared/plm/change';
import { runInIpdOpsTransaction } from '../ipd-ops/errors';
import { safeDisplayName, scanZeroPiiStrict } from '../pii-guard';
import { PlmServiceError, toPlain } from './common';
import { mapEcrRow } from './ecr-mapper';
import { isEcnAutoNotifyEnabled } from './ecr-review-helpers';
import { directoryDisplayName, memberKey } from './org-directory';

const ruleAction = 'ecr_signoff_rule';
const runAction = 'ecr_signoff_reminder';
export const noticeAction = 'ecr_department_notice';
export const deliveryAction = 'ecr_department_delivery';
const audit = (db: Database) => db.getCollection('rd_workbox_audit_logs')!.model;
type NotificationApp = Parameters<typeof serverNotifications>[0];
type ReminderOptions = { app?: NotificationApp; now?: Date; env?: Record<string, string | undefined> };
const enabled = (env: ReminderOptions['env'] = process.env) =>
  env.RD_ECR_SIGNOFF_REMINDER_ENABLED === 'true';
const validEcrNo = /^ECR-(?:\d{4}-)?\d{1,8}$/;
const config = z.object({
  version: z.number().int().nonnegative(), immediate: z.boolean(), daily: z.boolean(), dry_run: z.boolean(),
  workdaysOnly: z.boolean().default(true),
  taskAssignment: z.boolean().default(false), taskDryRun: z.boolean().default(true),
  departmentNotice: z.object({ enabled: z.boolean(), dry_run: z.boolean() }).strict()
    .default({ enabled: false, dry_run: true }),
}).strict();
const reschedule = new WeakMap<Database, () => void>();
export const manualRun = z.object({ dry_run: z.boolean().default(true) }).strict();

export async function rule(db: Database, transaction?: unknown) {
  const last = await audit(db).findOne({ where: { action: ruleAction }, order: [['id', 'DESC']], transaction });
  return last ? config.parse(toPlain(last).detail_json)
    : config.parse({ version: 0, immediate: true, daily: true, dry_run: true });
}

export async function reminderSettings(db: Database) {
  const rows = await audit(db).findAll({
    where: { action: [ruleAction, runAction, noticeAction, deliveryAction] }, order: [['id', 'DESC']], limit: 40,
  });
  return { enabled: enabled(), departmentEnabled: isEcnAutoNotifyEnabled(),
    taskEnabled: process.env.RD_TASK_ASSIGNMENT_ENABLED === 'true', rule: await rule(db), logs: rows.map(raw => {
    const row = toPlain(raw);
    return { id: String(row.id), time: row.created_at, operator: row.actor_name, ...row.detail_json };
  }) };
}

export async function saveRule(db: Database, body: unknown, actorId: string, actorName = '') {
  const parsed = config.safeParse(body);
  if (!parsed.success) throw new PlmServiceError('INVALID_REMINDER', 400, '催办配置无效');
  await runInIpdOpsTransaction(db, ruleAction, async transaction => {
    if (!transaction) throw new PlmServiceError('NO_TRANSACTION', 503, '暂时无法保存');
    const before = await rule(db, transaction);
    if (before.version !== parsed.data.version) {
      throw new PlmServiceError('VERSION_CONFLICT', 409, '规则已更新，请刷新后重试');
    }
    // The append-only event is both the new configuration and its audit record.
    await audit(db).create({
      action: ruleAction, actor_user_id: actorId, actor_name: safeDisplayName(actorName) ?? '治理管理员', created_at: new Date(),
      detail_json: { ...parsed.data, version: before.version + 1 },
    }, { transaction });
  });
  reschedule.get(db)?.();
}

function platformId(value: unknown) {
  const id = userId.safeParse(value);
  return id.success && !scanZeroPiiStrict(id.data).length ? id.data : null;
}

async function recipient(db: Database, node: PlmEcrReviewNode) {
  const bound = platformId(node.assigneeUserId);
  if (node.assigneeUserId && !bound) return null;
  const key = node.assigneeMemberKey;
  if (!key && bound) return bound;
  const reference = key ? memberKey.safeParse(key) : directoryDisplayName.safeParse(node.assigneeName);
  if (!reference.success) return null;
  // Include inactive names in the uniqueness check so a namesake cannot inherit an old assignment.
  const [rows] = await db.sequelize.query(
    key ? 'SELECT active, linked_user_id FROM rd_org_directory_members WHERE member_key=$1'
      : 'SELECT active, linked_user_id FROM rd_org_directory_members WHERE display_name=$1 LIMIT 2',
    { bind: [reference.data], logging: false });
  if (rows.length !== 1 || rows[0].active !== true) return null;
  const linked = platformId(rows[0].linked_user_id);
  return bound && bound !== linked ? null : linked;
}

type Trigger = 'immediate' | 'daily' | 'manual';
const dayMs = 86400000;
const chinaOffset = 8 * 3600000;
function isWeekend(time: number) {
  const day = new Date(time + chinaOffset).getUTCDay();
  return day === 0 || day === 6;
}

export function nextReminderDelay(now: number, workdaysOnly = true) {
  const today = Math.floor((now + chinaOffset) / dayMs) * dayMs;
  let next = today + 9 * 3600000 - chinaOffset;
  if (next <= now) next += dayMs;
  while (workdaysOnly && isWeekend(next)) next += dayMs;
  return next - now;
}

export async function runReminders(db: Database, trigger: Trigger,
  input: { ecrNo?: string; actorId?: string; dry_run?: boolean } = {}, options: ReminderOptions = {}) {
  const env = options.env ?? process.env;
  const automatic = trigger !== 'manual';
  if (automatic && !enabled(env)) return;
  const policy = await rule(db);
  const now = options.now ?? new Date();
  if ((input.ecrNo !== undefined && !validEcrNo.test(input.ecrNo)) ||
      (trigger === 'immediate' && (!policy.immediate || !input.ecrNo)) ||
      (trigger === 'daily' && (!policy.daily || (policy.workdaysOnly && isWeekend(now.getTime()))))) return;
  const dry_run = !enabled(env) || policy.dry_run || (!automatic && input.dry_run !== false);
  const day = new Date(now.getTime() + chinaOffset).toISOString().slice(0, 10);
  const model = db.getCollection('rd_plm_ecrs')!.model;
  const where = { status: 'in_review', ...(input.ecrNo && { ecr_no: input.ecrNo }) };
  // A fresh unregistered channel yields a suppressed shell receipt without invoking any adapter.
  // Separate preview objects keep the shell's reminder cooldown off live requests.
  const channel = dry_run ? 'rd_ecr_preview_' + randomUUID() : 'feishu';
  const notifications = options.app?.resourceManager && serverNotifications(options.app);
  const result = { trigger, dry_run, pending: 0, sent: 0, skipped: 0, failed: 0, suppressed: 0, queued: 0,
    missing_recipient_user_id: 0, ecrNo: input.ecrNo };
  function missingRecipient() {
    result.skipped++;
    result.missing_recipient_user_id++;
  }
  for (const row of await model.findAll({ where })) {
    const ecr = mapEcrRow(toPlain(row));
    if (ecr.isHistoricalImport || ecr.status !== 'in_review' || !validEcrNo.test(ecr.ecrNo)) continue;
    for (const node of ecr.reviewNodes ?? []) {
      if (node.status !== 'pending') continue;
      result.pending++;
      try {
        const recipientUserId = await recipient(db, node);
        if (!recipientUserId) {
          missingRecipient();
          continue;
        }
        const latest = await model.findOne({ where: { ecr_no: ecr.ecrNo, status: 'in_review' } });
        const current = latest ? mapEcrRow(toPlain(latest)) : null;
        if (!current || current.status !== 'in_review' || current.isHistoricalImport ||
            !current.reviewNodes?.some(n => n.nodeId === node.nodeId && n.status === 'pending' &&
              n.assigneeMemberKey === node.assigneeMemberKey && n.assigneeUserId === node.assigneeUserId &&
              n.assigneeName === node.assigneeName)) {
          result.skipped++;
          continue;
        }
        if (!notifications) {
          result.failed++;
          continue;
        }
        // Share one daily reservation across triggers. Node IDs can contain arbitrary text.
        const key = createHash('sha256').update(JSON.stringify([channel, day, ecr.ecrNo, node.nodeId])).digest('hex');
        const receipt = await notifications.send({
          channel, domain: 'rd', objectId: dry_run ? 'preview:' + ecr.ecrNo : ecr.ecrNo,
          eventType: trigger === 'immediate' ? 'approval_request' : 'reminder',
          dedupeKey: 'rd:ecr:signoff:' + key, recipientUserId,
          title: (dry_run ? '预演 · ' : '') + '工程变更待会签',
          summary: '请核对设计变更评审单并填写会签意见。',
          actionUrl: '/plm/plm/ecn/signoff/' + encodeURIComponent(ecr.ecrNo),
        });
        if (dry_run && receipt.status !== 'suppressed') result.failed++;
        else result[receipt.status]++;
      } catch (error) {
        const status = error instanceof Error && 'status' in error ? error.status : undefined;
        if (status === 401 || status === 403) missingRecipient();
        else if (status === 409) result.skipped++; // Cross-trigger duplicate or shell cooldown.
        else result.failed++;
      }
    }
  }
  await audit(db).create({
    action: runAction, actor_user_id: input.actorId ?? 0, actor_name: automatic ? '自动提醒' : '治理管理员',
    detail_json: result, created_at: now,
  });
  return result;
}

// The ECR transaction has committed before the action calls this hook.
export function remindOnSubmit(db: Database, ecr: PlmEcr, app: NotificationApp) {
  if (ecr.status !== 'in_review' || !enabled()) return;
  void runReminders(db, 'immediate', { ecrNo: ecr.ecrNo }, { app }).catch(() =>
    console.warn('工程变更即时提醒执行失败'));
}

export function scheduleReminders(db: Database, onError: () => void, app?: NotificationApp) {
  let timer: ReturnType<typeof setTimeout>;
  let revision = 0;
  async function schedule() {
    const current = ++revision;
    clearTimeout(timer);
    // On read failure wake up tomorrow and recheck the policy before dispatch.
    const policy = await rule(db).catch(onError);
    if (current !== revision) return;
    timer = setTimeout(() => {
      void schedule();
      void runReminders(db, 'daily', {}, { app }).catch(onError);
    }, nextReminderDelay(Date.now(), policy?.workdaysOnly ?? false));
    timer.unref?.();
  }
  reschedule.set(db, schedule);
  void schedule();
  return () => {
    revision++;
    reschedule.delete(db);
    clearTimeout(timer);
  };
}
