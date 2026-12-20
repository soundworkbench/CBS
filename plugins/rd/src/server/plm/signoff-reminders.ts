import type { Database } from '@nocobase/database';
import { z } from 'zod';
import type { PlmEcr, PlmEcrReviewNode } from '../../shared/plm/change';
import { runInIpdOpsTransaction } from '../ipd-ops/errors';
import { dispatchFeishuCardSafely, type FeishuDispatchOptions } from '../collab-ops/feishu-dispatch-guard';
import { hasFeishuAppDirectAuth } from '../collab-ops/feishu-open-client';
import { getOrgConfig } from '../org-config';
import { safeDisplayName } from '../pii-guard';
import { PlmServiceError, toPlain } from './common';
import { mapEcrRow } from './ecr-mapper';
import { isEcnAutoNotifyEnabled, isValidAssigneeName } from './ecr-review-helpers';

const ruleAction = 'ecr_signoff_rule';
const runAction = 'ecr_signoff_reminder';
export const noticeAction = 'ecr_department_notice';
export const deliveryAction = 'ecr_department_delivery';
const audit = (db: Database) => db.getCollection('rd_workbox_audit_logs')!.model;
const enabled = (env: NodeJS.ProcessEnv | FeishuDispatchOptions['env'] = process.env) =>
  env.RD_ECR_SIGNOFF_REMINDER_ENABLED === 'true';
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

async function recipient(db: Database, node: PlmEcrReviewNode) {
  let id = node.assigneeUserId;
  if (node.assigneeMemberKey) {
    const [rows] = await db.sequelize.query(
      'SELECT linked_user_id FROM rd_org_directory_members WHERE active AND member_key=$1',
      { bind: [node.assigneeMemberKey] });
    if (!rows.length) return null;
    const linkedId = String(rows[0].linked_user_id ?? '');
    if (id && String(id) !== linkedId) return null;
    id = linkedId;
    // Optional server-side directory adapter for employees without a local user.
    if (!id) return db.resolveFeishuRecipient?.(node.assigneeMemberKey) ?? null;
  }
  return directRecipient(db, id);
}

export async function directRecipient(db: Database, id: unknown) {
  if (!id) return null;
  const users = db.getCollection('users')!.model;
  const attributes = ['id', 'feishuOpenId', 'feishu_open_id'].filter(k => !users.rawAttributes || users.rawAttributes[k]);
  const user = toPlain(await users.findOne({ where: { id }, attributes }));
  return user?.feishuOpenId ?? user?.feishu_open_id ?? null;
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
  input: { ecrNo?: string; actorId?: string; dry_run?: boolean } = {}, options: FeishuDispatchOptions = {}) {
  const env = options.env ?? process.env;
  const automatic = trigger !== 'manual';
  if (automatic && !enabled(env)) return;
  const policy = await rule(db);
  const now = options.now ?? new Date();
  if ((trigger === 'immediate' && (!policy.immediate || !input.ecrNo)) ||
      (trigger === 'daily' && (!policy.daily || (policy.workdaysOnly && isWeekend(now.getTime()))))) return;
  const dry_run = !enabled(env) || policy.dry_run || (!automatic && input.dry_run !== false);
  const day = new Date(now.getTime() + chinaOffset).toISOString().slice(0, 10);
  const model = db.getCollection('rd_plm_ecrs')!.model;
  const where = { status: 'in_review', ...(input.ecrNo && { ecr_no: input.ecrNo }) };
  const result = { trigger, dry_run, pending: 0, sent: 0, skipped: 0, failed: 0, ecrNo: input.ecrNo };
  for (const row of await model.findAll({ where })) {
    const ecr = mapEcrRow(toPlain(row));
    if (ecr.isHistoricalImport || ecr.status !== 'in_review') continue;
    for (const node of ecr.reviewNodes ?? []) {
      if (node.status !== 'pending' || !isValidAssigneeName(node.assigneeName) ||
          (!node.assigneeUserId && !node.assigneeMemberKey)) continue;
      result.pending++;
      if (dry_run) continue;
      try {
        const recipientOpenId = await recipient(db, node);
        if (!recipientOpenId || (!options.transport && !hasFeishuAppDirectAuth(env))) {
          result.skipped++;
          continue;
        }
        const latest = await model.findOne({ where: { ecr_no: ecr.ecrNo, status: 'in_review' } });
        const current = latest ? mapEcrRow(toPlain(latest)) : null;
        if (!current || current.status !== 'in_review' || current.isHistoricalImport ||
            !current.reviewNodes?.some(n => n.nodeId === node.nodeId && n.status === 'pending' &&
              n.assigneeMemberKey === node.assigneeMemberKey && n.assigneeUserId === node.assigneeUserId)) {
          result.skipped++;
          continue;
        }
        const path = '/plm/plm/ecn/signoff/' + encodeURIComponent(ecr.ecrNo);
        const deepLink = new URL(path, env.RD_APP_BASE_URL || getOrgConfig().defaultHostUrl).href;
        const outcome = await dispatchFeishuCardSafely(db, {
          dedupeKey: JSON.stringify(['ecr', day, ecr.id, node.nodeId]),
          entityType: 'ecr', entityId: ecr.ecrNo, escalationLevel: 'L1_soon',
          recipientName: '会签人', recipientOpenId, deepLink, metadata: { trigger },
          card: {
            schema: '2.0', config: { wide_screen_mode: true },
            header: { template: 'blue', title: { tag: 'plain_text', content: '工程变更待会签' } },
            body: { elements: [
              { tag: 'markdown', content: '请核对设计变更评审单并填写会签意见。' },
              { tag: 'button', type: 'primary', text: { tag: 'plain_text', content: '前往签批' },
                behaviors: [{ type: 'open_url', default_url: deepLink }] },
            ] },
          },
        }, options);
        if (outcome.sent) result.sent++;
        else result.skipped++;
      } catch {
        result.failed++;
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
export function remindOnSubmit(db: Database, ecr: PlmEcr) {
  if (ecr.status !== 'in_review' || !enabled()) return;
  void runReminders(db, 'immediate', { ecrNo: ecr.ecrNo }).catch(() =>
    console.warn('工程变更即时提醒执行失败'));
}

export function scheduleReminders(db: Database, onError: () => void) {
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
      void runReminders(db, 'daily').catch(onError);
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
