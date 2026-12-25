import type { Database } from '@nocobase/database';
import { platformConfigRegistry } from '../../../../../workbench-shell/src/shared/server-registry';
import { workCalendar, type WorkCalendar } from '../../../../../workbench-shell/src/shared/platform-config';
import { DEAL_STAGES, DEAL_STAGE_KEYS, type DealStage } from '../../../shared/deal-domain';
import { DEFAULT_CALENDAR } from '../../../shared/lead-domain';
import { CRM_ROLES } from '../../../shared/roles';
import { LeadError } from '../../lead-input';
import type { AccountStore } from '../../account-store';
import type { Row, Tx } from '../../lead-store';

const defaults = {
  stages: DEAL_STAGES.map(({ key, label }) => ({ key, label: String(label) })),
  kinds: { loan: '借测', demo: '客户演示' },
  statuses: { loaned: '借出中', demonstrated: '演示完成', overdue: '超期未还', returned: '已归还' },
  reminderWorkdays: 3, cooldownHours: 72, quietStart: 21, quietEnd: 9, releaseMinute: 5,
};

function valid(value: unknown): value is typeof defaults {
  if (!value || typeof value !== 'object') return false;
  const config = value as typeof defaults;
  const label = (s: unknown) => typeof s === 'string' && s.length <= 40 && !!s.trim();
  const dictionary = (a: Row, b: Row) => a && Object.keys(a).length === Object.keys(b).length &&
    Object.keys(b).every(key => label(a[key]));
  return Object.keys(config).length === Object.keys(defaults).length &&
    Array.isArray(config.stages) && config.stages.length === DEAL_STAGE_KEYS.length &&
    config.stages.every(stage => stage && Object.keys(stage).length === 2 && label(stage.label)) &&
    DEAL_STAGE_KEYS.every(key => config.stages.some(stage => stage.key === key)) &&
    dictionary(config.kinds, defaults.kinds) && dictionary(config.statuses, defaults.statuses) &&
    Number.isInteger(config.reminderWorkdays) && config.reminderWorkdays >= 1 && config.reminderWorkdays <= 60 &&
    Number.isInteger(config.cooldownHours) && config.cooldownHours >= 72 && config.cooldownHours <= 720 &&
    Number.isInteger(config.quietStart) && config.quietStart >= 18 && config.quietStart <= 21 &&
    Number.isInteger(config.quietEnd) && config.quietEnd >= 9 && config.quietEnd <= 12 &&
    Number.isInteger(config.releaseMinute) && config.releaseMinute >= 5 && config.releaseMinute < 60;
}

export const registerConfig = (db: Database) => platformConfigRegistry(db).register({
  namespace: 'crm', module: 'deal_samples', title: '商机漏斗顺序、样机字典与提醒', defaultValue: defaults,
  validate: valid, editableRoles: ['root', 'admin', 'crm_admin'], readRoles: ['root', 'admin', ...CRM_ROLES],
});

// Read all three revisions in the same statement, including after a rollback.
export async function loadConfig({ run }: Pick<AccountStore, 'run'>, tx?: Tx) {
  const rows = await run(`SELECT module, version, payload FROM wb_platform_configs
    WHERE (namespace='crm' AND module IN ('deal_settings','deal_samples'))
    OR (namespace='platform' AND module='work_calendar')`, [], tx);
  const get = (name: string) => rows.find(row => row.module === name);
  const settings = get('deal_samples');
  const calendar = get('work_calendar');
  const config = settings ? settings.payload : defaults;
  const parsed = workCalendar.safeParse(calendar ? calendar.payload : DEFAULT_CALENDAR);
  if (!valid(config) || !parsed.success) throw new LeadError(503, 'INVALID_SAMPLE_CONFIG');
  // Do not let the legacy deal defaults hide an absent or broken probability.
  const odds = (get('deal_settings')?.payload as Row | undefined)?.stageProbabilities as Row | undefined;
  function probability(key: DealStage) {
    const n = odds?.[key];
    return typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 100 ? n : null;
  }
  return { ...config, calendar: parsed.data, probability,
    configVersion: ['deal_settings', 'deal_samples', 'work_calendar'].map(key => get(key)?.version ?? 0).join('.') };
}
export type Config = Awaited<ReturnType<typeof loadConfig>>;
export const localDate = (time: Date, calendar: WorkCalendar) =>
  new Date(time.getTime() + calendar.utcOffsetMinutes * 60000).toISOString().slice(0, 10);
