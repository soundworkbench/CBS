import type { Database } from '@nocobase/database';
import { platformConfigRegistry } from '../../../workbench-shell/src/shared/server-registry';
import { ESCALATION_WORK_HOURS, OVERDUE_WORK_HOURS, type WorkCalendar } from '../shared/lead-domain';
import { readCalendars, type LeadStore } from './lead-store';

export interface LeadSla {
  ownerHours: number;
  leaderHours: number;
}

const DEFAULT_SLA: LeadSla = { ownerHours: OVERDUE_WORK_HOURS, leaderHours: ESCALATION_WORK_HOURS };

function validSla(value: unknown): value is LeadSla {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 2) return false;
  const { ownerHours, leaderHours } = value as Partial<LeadSla>;
  return Number.isInteger(ownerHours) && Number.isInteger(leaderHours) &&
    ownerHours! >= 1 && leaderHours! > ownerHours! && leaderHours! <= 720;
}

export const registerLeadSla = (db: Database) => platformConfigRegistry(db).register({
  namespace: 'crm', module: 'lead_sla', title: '线索首通时限', defaultValue: DEFAULT_SLA, validate: validSla,
  editableRoles: ['root', 'admin', 'crm_admin'], readRoles: ['root', 'admin', 'crm_admin'],
});

// Thresholds and holidays live in the shared platform configuration. Defaults apply while nothing is stored there.
export function createLeadSettings(db: Database, store: LeadStore) {
  async function stored(namespace: string, module: string): Promise<unknown> {
    try {
      const [row] = await store.run('SELECT payload FROM wb_platform_configs WHERE namespace = $1 AND module = $2',
        [namespace, module]);
      return row?.payload;
    } catch {
      return undefined;
    }
  }

  return {
    async sla(): Promise<LeadSla> {
      const value = await stored('crm', 'lead_sla');
      return validSla(value) ? value : DEFAULT_SLA;
    },

    async calendars() {
      const value = await stored('platform', 'work_calendar');
      const valid = value !== undefined && platformConfigRegistry(db).get('platform', 'work_calendar')?.validate(value);
      return readCalendars(store, valid ? value as WorkCalendar : null);
    },
  };
}
