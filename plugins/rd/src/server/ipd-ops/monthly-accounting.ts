import type { Database } from '@nocobase/database';
import { z } from 'zod';
import type { IpdTimesheetRecord, MonthlyAccounting, ReminderResult } from '../../shared/ipd-ops';
import { decideFeishuDeliveryMode, dispatchFeishuCardSafely, readFeishuGuardPolicy,
  type FeishuDispatchOptions } from '../collab-ops/feishu-dispatch-guard';
import { hasFeishuAppDirectAuth } from '../collab-ops/feishu-open-client';
import { canManageSunset, memberIds, readSunsetState, requireManager } from '../wave4-readiness/sunset-controls';
import { getModelOrThrow, type Wave4ReadinessActor } from '../wave4-readiness/errors';
import { IpdOpsServiceError, roundHours, toPlain } from './errors';
import { accountingEntries } from './timesheet-service';

function calendar(now = new Date()) {
  const day = new Date(now.getTime() + 8 * 3600000);
  const today = day.toISOString().slice(0, 10);
  day.setUTCDate(day.getUTCDate() - 1);
  return { today, month: today.slice(0, 7), yesterday: day.toISOString().slice(0, 10) };
}

function ownerScope(actor: Wave4ReadinessActor) {
  return canManageSunset(actor) || actor.roles.includes('rd_timesheet_export') ? undefined : actor.userId;
}

function aggregate(entries: IpdTimesheetRecord[]) {
  const groups = new Map<string, { entry: IpdTimesheetRecord; hours: number; transit: number; days: number }>();
  const claims = new Map<string, Map<string, number>>();
  for (const entry of entries) {
    const key = JSON.stringify([entry.submittedByUserId, entry.projectId]);
    const group = groups.get(key) ?? { entry, hours: 0, transit: 0, days: 0 };
    group.hours += entry.hours;
    group.transit += entry.transitHours;
    groups.set(key, group);
    if (!entry.onsiteAllowanceEligible || entry.onsiteType === 'none') continue;
    const day = JSON.stringify([entry.submittedByUserId, entry.entryDate]);
    const projects = claims.get(day) ?? new Map<string, number>();
    projects.set(key, (projects.get(key) ?? 0) + entry.hours);
    claims.set(day, projects);
  }
  // One allowance per person-day, attributed to the longest eligible project.
  for (const projects of claims.values()) {
    const [winner] = [...projects].sort(([a, x], [b, y]) => y - x || a.localeCompare(b));
    groups.get(winner[0])!.days++;
  }
  return { groups, onsiteDays: claims.size };
}

export function csvCell(value: string | number) {
  const text = String(value);
  const prefix = /^[\s\uFEFF]*[=+@\-\t\r\n]/.test(text) ? "'" : '';
  return '"' + prefix + text.replace(/"/g, '""') + '"';
}

export async function exportAccounting(db: Database, actor: Wave4ReadinessActor, month = calendar().month) {
  const owner = ownerScope(actor);
  if (!/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month)) {
    throw new IpdOpsServiceError('INVALID_MONTH', 400, '月份格式应为 YYYY-MM');
  }
  const { groups } = aggregate(await accountingEntries(db, month, owner));
  const lines = [['月份', '项目编号', '项目名称', '用户编号', '部门', '实际工时', '在途工时', '合计工时', '驻场补贴人天']
    .map(csvCell).join(',')];
  for (const { entry, hours, transit, days } of groups.values()) {
    lines.push([month, entry.projectId, entry.projectName, entry.submittedByUserId, entry.department,
      roundHours(hours), roundHours(transit), roundHours(hours + transit), days].map(csvCell).join(','));
  }
  return { month, csv: '\uFEFF' + lines.join('\r\n') + '\r\n' };
}

async function accountingSnapshot(db: Database, actor: Wave4ReadinessActor, options: FeishuDispatchOptions) {
  const owner = ownerScope(actor);
  const { today, yesterday, month } = calendar(options.now);
  const [roster, entries, policy] = await Promise.all([
    owner ? new Set([owner]) : memberIds(db, true),
    accountingEntries(db, month, owner, yesterday),
    readSunsetState(db),
  ]);
  const monthly = entries.filter(row => row.entryDate.startsWith(month));
  const submitted = new Set(monthly.filter(row => row.entryDate <= today && roster.has(row.submittedByUserId))
    .map(row => row.submittedByUserId)).size;
  const missing = new Set(roster);
  for (const row of entries) if (row.entryDate === yesterday) missing.delete(row.submittedByUserId);
  // A group webhook cannot guarantee delivery to a specific member.
  const direct = !!options.transport || hasFeishuAppDirectAuth(options.env ?? process.env);
  const live = policy.flags.liveCards && direct && !readFeishuGuardPolicy(options.env).safeDefaultActive;
  const summary: MonthlyAccounting = {
    month, scope: owner ? 'self' : 'all', expected: roster.size, submitted,
    coverage: roster.size ? Math.round(submitted / roster.size * 1000) / 10 : null,
    yesterday, missingCount: missing.size, onsiteDays: aggregate(monthly).onsiteDays,
    live, canRemind: canManageSunset(actor),
  };
  return { summary, missing };
}

export async function monthlyAccounting(db: Database, actor: Wave4ReadinessActor, options: FeishuDispatchOptions = {}) {
  return (await accountingSnapshot(db, actor, options)).summary;
}

export async function remindMissing(db: Database, actor: Wave4ReadinessActor, body: unknown,
  options: FeishuDispatchOptions = {}) {
  requireManager(actor);
  const parsed = z.object({ dry_run: z.boolean().default(true) }).strict().safeParse(body);
  if (!parsed.success) throw new IpdOpsServiceError('INVALID_REMINDER', 400, '提醒参数无效');
  const { summary, missing } = await accountingSnapshot(db, actor, options);
  const result: ReminderResult = { missingCount: missing.size, sent: 0, skipped: 0, dryRun: 0 };
  const preview = parsed.data.dry_run || !summary.live;
  if (!missing.size || preview) return { ...result, dryRun: missing.size };
  const users = getModelOrThrow(db, 'users');
  const fields = ['id', 'feishuOpenId', 'feishu_open_id'].filter(key => !users.rawAttributes || users.rawAttributes[key]);
  const rows = await users.findAll({ where: { id: [...missing] }, attributes: fields });
  const bindings = new Map<string, string>();
  for (const raw of rows) {
    const user = toPlain(raw);
    bindings.set(String(user.id), String(user.feishuOpenId ?? user.feishu_open_id ?? '').trim());
  }
  for (const userId of missing) {
    const recipientOpenId = bindings.get(userId);
    const decision = decideFeishuDeliveryMode({ recipientOpenId, env: options.env });
    if (!decision.shouldTransmit || !recipientOpenId) {
      result.skipped++;
      continue;
    }
    const outcome = await dispatchFeishuCardSafely(db, {
      dedupeKey: 'timesheet:' + summary.yesterday + ':' + userId,
      entityType: 'timesheet', entityId: summary.yesterday, escalationLevel: 'L2_overdue',
      recipientName: '研发成员', recipientOpenId, deepLink: '/plm/ipd/timesheet',
      metadata: { actorId: actor.userId },
      card: {
        schema: '2.0', config: { wide_screen_mode: true },
        header: { template: 'blue', title: { tag: 'plain_text', content: '每日工时提醒' } },
        body: { elements: [{ tag: 'markdown', content: '请在研发工作台补填 ' + summary.yesterday + ' 的工时。' }] },
      },
    }, options);
    if (outcome.sent) result.sent++;
    else result.skipped++;
  }
  return result;
}
