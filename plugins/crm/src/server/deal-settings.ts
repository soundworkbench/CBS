import type { Database } from '@nocobase/database';
import {
  addWorkingDays, canPerformPolicyAction, productLines, workCalendar, workingHoursBetween, type WorkCalendar,
} from '../../../workbench-shell/src/shared/platform-config';
import { platformConfigRegistry } from '../../../workbench-shell/src/shared/server-registry';
import { DEFAULT_DEAL_SETTINGS, isClosed, validDealSettings, type DealSettings, type DealStage } from '../shared/deal-domain';
import { DEFAULT_CALENDAR } from '../shared/lead-domain';
import { CRM_ROLES, isReadOnlyCrmRole } from '../shared/roles';
import { CrmDenied, requireWritable, type CrmActor } from './access';
import { LeadError } from './lead-input';
import { createLeadStore, type LeadStore } from './lead-store';
import type { PoolAction } from './pool-settings';

// Changes, version conflicts and rollbacks are handled by the shared configuration service.
export const registerDealSettings = (db: Database) => platformConfigRegistry(db).register({
  namespace: 'crm', module: 'deal_settings', title: '商机阶段与分级参数', defaultValue: DEFAULT_DEAL_SETTINGS, validate: validDealSettings,
  editableRoles: ['root', 'admin', 'crm_admin'], readRoles: ['root', 'admin', ...CRM_ROLES],
});

export async function seedDealSettings(db: Database) {
  const { run } = createLeadStore(db);
  const [tables] = await run(`SELECT to_regclass('wb_platform_configs') IS NOT NULL AS configs,
    to_regclass('wb_platform_config_snapshots') IS NOT NULL AS snapshots`);
  if (!tables?.configs || !tables.snapshots) return;

  // A missing current row can still have immutable history. Only the winning insert records a snapshot.
  await run(`WITH seeded AS (
    INSERT INTO wb_platform_configs (namespace, module, version, payload)
    SELECT 'crm', 'deal_settings', (
      SELECT coalesce(max(version), 0) + 1 FROM wb_platform_config_snapshots
      WHERE namespace = 'crm' AND module = 'deal_settings'
    ), $1::jsonb
    WHERE NOT EXISTS (SELECT 1 FROM wb_platform_configs WHERE namespace = 'crm' AND module = 'deal_settings')
    ON CONFLICT (namespace, module) DO NOTHING
    RETURNING namespace, module, version, payload
  )
  INSERT INTO wb_platform_config_snapshots (namespace, module, version, payload, previous, operation, actor, time)
  SELECT namespace, module, version, payload, payload, 'change', 'system:crm-deal-settings-seed', now()
  FROM seeded`, [JSON.stringify(DEFAULT_DEAL_SETTINGS)]);
}

export const DEAL_ACTIONS = ['deal.read', 'deal.write', 'deal.stage', 'deal.mark', 'deal.reopen',
  'deal.blocker', 'deal.blocker_resolve', 'deal.nudge', 'deal.mcp_read', 'deal.mcp_write'] as const;
export type DealAction = typeof DEAL_ACTIONS[number];
export type CrmAction = DealAction | PoolAction;
const isRead = (action: CrmAction) => /[._]read$/.test(action);

export function createDealSettings(run: LeadStore['run']) {
  async function stored(namespace: string, module: string): Promise<unknown> {
    const [row] = await run('SELECT payload FROM wb_platform_configs WHERE namespace = $1 AND module = $2', [namespace, module]);
    return row?.payload;
  }

  // Who may do what is stated by platform/rbac_policies alone. Nothing here names a role, so a missing rule,
  // a broken payload and a failing query all refuse.
  async function policy(): Promise<unknown> {
    try {
      return await stored('platform', 'rbac_policies');
    } catch {
      throw new CrmDenied('POLICY_UNAVAILABLE');
    }
  }

  // Role by role, because the shared check rejects a whole list over one unusual name.
  const permitted = <T extends string>(roles: readonly T[], rules: unknown, action: CrmAction) =>
    roles.filter(role => canPerformPolicyAction([role], rules, 'crm', action));

  return {
    async deal(): Promise<DealSettings> {
      try {
        const value = await stored('crm', 'deal_settings');
        return validDealSettings(value) ? value : DEFAULT_DEAL_SETTINGS;
      } catch {
        return DEFAULT_DEAL_SETTINGS;
      }
    },

    async calendar(): Promise<WorkCalendar> {
      try {
        return workCalendar.safeParse(await stored('platform', 'work_calendar')).data ?? DEFAULT_CALENDAR;
      } catch {
        return DEFAULT_CALENDAR;
      }
    },

    // Every line has to be switched on in the shared catalog. While the catalog is empty, the scope of the member decides.
    async requireLines(codes: string[]) {
      let value: unknown;
      try {
        value = await stored('platform', 'product_lines');
      } catch {
        throw new LeadError(503, 'PRODUCT_LINES_UNAVAILABLE');
      }
      if (value === undefined) return;
      const parsed = productLines.safeParse(value);
      if (!parsed.success) throw new LeadError(503, 'PRODUCT_LINES_UNAVAILABLE');
      const { items } = parsed.data;
      if (items.length && codes.some(code => !items.some(item => item.enabled && item.code === code))) {
        throw new LeadError(400, 'PRODUCT_LINE_DISABLED');
      }
    },

    // Keeps only the roles that hold every action, so that a second role never widens what an action may touch.
    async authorize(actor: CrmActor, ...actions: CrmAction[]): Promise<CrmActor> {
      const rules = await policy();
      const roles = actions.reduce((left, action) => permitted(left, rules, action), actor.roles);
      const effective = actions.every(isRead) ? roles : roles.filter(role => !isReadOnlyCrmRole(role));
      if (!effective.length) throw new CrmDenied('CRM_ACTION_DENIED');
      const narrowed = { ...actor, roles: effective };
      if (!actions.every(isRead)) requireWritable(narrowed);
      return narrowed;
    },

    // For colleagues of other departments, who hold no sales role at all.
    async allows(roles: readonly string[], action: DealAction) {
      return permitted(roles, await policy(), action).length > 0;
    },

    async granted<T extends CrmAction>(actor: CrmActor, actions: readonly T[]): Promise<T[]> {
      const rules = await policy();
      const readOnly = actor.impersonating || actor.roles.every(isReadOnlyCrmRole);
      return actions.filter(action => permitted(actor.roles, rules, action).length > 0 && (!readOnly || isRead(action)));
    },
  };
}

export type DealSettingsReader = ReturnType<typeof createDealSettings>;

// The calendar counts whole working days, so 24 working hours are one of them. A passed closing date stays due.
export function dealHealth(deal: { stage: DealStage; stageEnteredAt: string; expectedEndDate: string | null }, now: Date,
  calendar: WorkCalendar, { stagnantWorkdays, closingWorkdays }: DealSettings['health']) {
  const stageWorkdays = Math.floor(workingHoursBetween(deal.stageEnteredAt, now, calendar) / 24);
  const open = !isClosed(deal.stage);
  return {
    stageWorkdays, stagnant: open && stageWorkdays >= stagnantWorkdays,
    closing: open && !!deal.expectedEndDate &&
      Date.parse(deal.expectedEndDate) <= addWorkingDays(now, closingWorkdays, calendar).getTime(),
  };
}

type Offset = Pick<WorkCalendar, 'utcOffsetMinutes'>;
const localDay = (time: number, calendar: Offset) => Math.floor((time / 60_000 + calendar.utcOffsetMinutes) / 1_440);

// A due date includes its whole local day.
export const isPastDue = (dueDate: string, now: Date, calendar: Offset) =>
  localDay(now.getTime(), calendar) > localDay(Date.parse(dueDate), calendar);

const DAY_FROM = 9 * 60;
const DAY_UNTIL = 21 * 60;

// The moment a private message may go out. From 21:00 to 09:00 it waits until 09:05 local time.
export function deliveryTime(now: Date, calendar: Offset): Date {
  const day = localDay(now.getTime(), calendar);
  const minutes = now.getTime() / 60_000 + calendar.utcOffsetMinutes - day * 1_440;
  if (minutes >= DAY_FROM && minutes < DAY_UNTIL) return now;
  const release = day + (minutes >= DAY_UNTIL ? 1 : 0);
  return new Date((release * 1_440 + DAY_FROM + 5 - calendar.utcOffsetMinutes) * 60_000);
}
