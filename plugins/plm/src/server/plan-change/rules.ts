import type { Database } from '@nocobase/database';
import { z } from 'zod';
import { platformConfigRegistry } from '../../../../workbench-shell/src/shared/server-registry';
import { workCalendar } from '../../../../workbench-shell/src/shared/platform-config';
import { PLAN_REVIEWS } from '../../shared/ipd/planCompletionRate';
import { IpdServiceError, parseJsonObject } from '../ipd/ipd-error';

export const reviewKeys: string[] = PLAN_REVIEWS.map(r => r.nodeKey);
const role = z.string().regex(/^[a-z][a-z_]{0,63}$/).refine(key => !['user_id', 'user_name', 'phone'].includes(key));
const unique = (keys: string[]) => keys.length === new Set(keys).size;
const chain = z.array(role).min(1).max(20).refine(unique);
const pct = z.number().min(0).max(100);
const checks = ['cause', 'impact', 'correction', 'correctionDue', 'retrospective'] as const;
export const planChangeRules = z.object({
  controlledReviews: z.array(z.string().refine(key => reviewKeys.includes(key))).min(1).max(6).refine(unique),
  departmentChain: chain, companyChain: chain.refine(keys => keys.at(-1) === 'general_manager'),
  redlinePct: pct, specialApproval: z.object({ pct, amountCny: z.number().nonnegative().finite() }).strict(),
  completionFactor: z.number().positive().max(1), bufferWorkingDays: z.number().int().min(3).max(365),
  reminderHours: z.number().int().positive().max(8760), dedupeSameApprover: z.boolean(),
  checklist: z.array(z.enum(checks)).length(5).refine(unique),
}).strict();

export type Rules = z.infer<typeof planChangeRules>;
export const defaultRules: Rules = {
  controlledReviews: reviewKeys, departmentChain: ['product_line_owner', 'pmo'],
  companyChain: ['product_line_owner', 'pmo', 'general_manager'], redlinePct: 20,
  specialApproval: { pct: 10, amountCny: 50000 }, completionFactor: 0.9,
  bufferWorkingDays: 3, reminderHours: 48, dedupeSameApprover: true, checklist: [...checks],
};

const editors = ['root', 'admin', 'rd_admin', 'rd_builder', 'rd_pmo'];
export function registerPlanChangeRules(db: Database) {
  return platformConfigRegistry(db).register({
    namespace: 'plm', module: 'plan_change_rules', title: '项目计划变更规则',
    editableRoles: editors, readRoles: [...editors, 'rd_member', 'rd_line_owner', 'rd_viewer'],
    defaultValue: defaultRules, validate: value => planChangeRules.safeParse(value).success,
  });
}

// Read before acquiring business locks. A missing shell relation aborts a PostgreSQL transaction.
async function setting(db: Database, namespace: string, module: string) {
  if (!db.sequelize?.query) return;
  try {
    const [rows] = await db.sequelize.query(
      'SELECT payload, version FROM wb_platform_configs WHERE namespace=$1 AND module=$2', { bind: [namespace, module] });
    const row = (rows as { payload: unknown; version: unknown }[])[0];
    if (row) return { payload: parseJsonObject(row.payload), version: Number(row.version) };
  } catch (err) {
    const e = err as { original?: { code?: string }; code?: string };
    if ((e.original?.code ?? e.code) !== '42P01' && !/no such table/i.test(String(err))) throw err;
  }
}

export async function readRules(db: Database) {
  const row = await setting(db, 'plm', 'plan_change_rules');
  const parsed = planChangeRules.safeParse(row?.payload);
  return parsed.success && row && Number.isSafeInteger(row.version) && row.version > 0
    ? { rules: parsed.data, version: row.version } : { rules: defaultRules, version: 0 };
}

export async function readCalendar(db: Database) {
  const row = await setting(db, 'platform', 'work_calendar');
  return workCalendar.safeParse(row?.payload).data ?? { utcOffsetMinutes: 480, holidays: [], workdays: [] };
}

export function guardDelay(rules: Rules, nodeKey: string, previous: string | null, next: string | null | undefined) {
  if (rules.controlledReviews.includes(nodeKey) && previous && next !== undefined && (!next || next > previous)) {
    throw new IpdServiceError('PLAN_CHANGE_APPROVAL_REQUIRED', 409, '受控评审已有排期，延期请提交计划变更申请');
  }
}
