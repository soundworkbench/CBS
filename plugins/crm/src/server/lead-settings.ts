import type { Database } from '@nocobase/database';
import { productLines, validConfigValue } from '../../../workbench-shell/src/shared/platform-config';
import { channelCatalog, defaultChannels, type ChannelGroup } from '../shared/lead-channels';
import { CRM_ROLES } from '../shared/roles';
import { platformConfigRegistry } from '../../../workbench-shell/src/shared/server-registry';
import { ESCALATION_WORK_HOURS, hasContactData, OVERDUE_WORK_HOURS, type WorkCalendar } from '../shared/lead-domain';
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

export const configAdmins = ['root', 'admin', ...CRM_ROLES.filter(role => role === 'crm_admin')];

function validChannels(value: unknown): value is { groups: ChannelGroup[] } {
  const exact = (obj: unknown, fields: string[]): obj is Record<string, unknown> =>
    !!obj && typeof obj === 'object' && !Array.isArray(obj) &&
    Object.keys(obj).length === fields.length && fields.every(key => Object.hasOwn(obj, key));
  if (!exact(value, ['groups']) || !Array.isArray(value.groups) || !value.groups.length || value.groups.length > 100) return false;
  const codes = new Set<string>();
  function validEntry(code: unknown, label: unknown, entry: Record<string, unknown>) {
    if (typeof code !== 'string' || !/^[a-z][a-z0-9_-]{0,59}$/.test(code) || codes.has(code) ||
        /^(constructor|prototype|asr_extract|multimodal_capture)$/.test(code)) return false;
    codes.add(code);
    return typeof label === 'string' && label.length > 0 && label.length <= 60 && label.trim() === label &&
      !/[@\p{C}]|(?:ou|on|oc)_[a-z0-9]{10,}|\d{7}/iu.test((code + ' ' + label).normalize('NFKC').replace(/[ ().-]/g, '')) &&
      !hasContactData([code, label]) && typeof entry.enabled === 'boolean' &&
      typeof entry.sortOrder === 'number' && Number.isInteger(entry.sortOrder) && entry.sortOrder >= 0 && entry.sortOrder <= 999999;
  }
  return value.groups.every((group: unknown) =>
    exact(group, ['groupCode', 'groupLabel', 'items', 'sortOrder', 'enabled']) &&
    validEntry(group.groupCode, group.groupLabel, group) && Array.isArray(group.items) &&
    group.items.length > 0 && group.items.length <= 200 && group.items.every((item: unknown) =>
      exact(item, ['code', 'label', 'sortOrder', 'enabled']) && validEntry(item.code, item.label, item)));
}

const channelDefinition = {
  namespace: 'crm', module: 'lead_channels', title: '线索获知渠道',
  defaultValue: { groups: defaultChannels.groups }, validate: validChannels,
  editableRoles: [...configAdmins, 'crm_marketing'], readRoles: ['root', 'admin', ...CRM_ROLES],
};

export const registerLeadChannels = (db: Database) => platformConfigRegistry(db).register(channelDefinition);

export const registerLeadSla = (db: Database) => platformConfigRegistry(db).register({
  namespace: 'crm', module: 'lead_sla', title: '线索首通时限', defaultValue: DEFAULT_SLA, validate: validSla,
  editableRoles: configAdmins, readRoles: configAdmins,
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
    async channels() {
      const value = await stored('crm', 'lead_channels');
      return validConfigValue(channelDefinition, value)
        ? channelCatalog((value as { groups: ChannelGroup[] }).groups) : defaultChannels;
    },

    async enabledLines(scope: string[]) {
      const value = await stored('platform', 'product_lines');
      if (value === undefined) return scope;
      const parsed = productLines.safeParse(value);
      if (!parsed.success) return [];
      const { items } = parsed.data;
      return items.length ? scope.filter(code => items.some(item => item.enabled && item.code === code)) : scope;
    },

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
