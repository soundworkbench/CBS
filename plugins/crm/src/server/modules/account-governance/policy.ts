import type { Database } from '@nocobase/database';
import { canPerformPolicyAction, productLines, workCalendar } from '../../../../../workbench-shell/src/shared/platform-config';
import { platformConfigRegistry } from '../../../../../workbench-shell/src/shared/server-registry';
import { COLLABORATION_LEVELS, CONTACT_DECISIONS, EXPORT_DAILY_LIMIT, EXPORT_ROW_LIMIT } from '../../../shared/account-domain';
import { DEFAULT_CALENDAR } from '../../../shared/lead-domain';
import { CRM_ROLES, isCrmRole, isReadOnlyCrmRole } from '../../../shared/roles';
import { CrmDenied, requireWritable, type ActorReader, type CrmActor } from '../../access';
import type { AccountStore } from '../../account-store';
import { configAdmins } from '../../lead-settings';
import { Binds, hasManagementView, inPool, scopeFilter, type LeadView, type Tx } from '../../lead-store';

export const columns = {
  name: '客户名称', accountCode: '客户编号', grade: '分级', status: '状态', productLine: '产品线',
  ownershipType: '股权类型', lastFollowAt: '最近跟进', lastDealAt: '最近成交', historicalDealAmount: '历史成交额',
  owner: '负责人', region: '区域',
};
export type Column = keyof typeof columns;
export const defaults = {
  rowLimit: EXPORT_ROW_LIMIT, dailyRows: EXPORT_ROW_LIMIT * EXPORT_DAILY_LIMIT,
  decisionRoles: [...CONTACT_DECISIONS], levels: [...COLLABORATION_LEVELS],
  columnGrants: Object.fromEntries(Object.keys(columns).map(key => [key, CRM_ROLES.filter(role => !isReadOnlyCrmRole(role))])),
};

const subset = (value: unknown, valid: readonly string[]) => Array.isArray(value) && value.length > 0 &&
  new Set(value).size === value.length && value.every(item => valid.includes(item));

export function validSettings(raw: unknown): raw is typeof defaults {
  if (!raw || typeof raw !== 'object' || Object.keys(raw).some(key => !Object.hasOwn(defaults, key))) return false;
  const { rowLimit, dailyRows, decisionRoles, levels, columnGrants } = raw as typeof defaults;
  return Number.isSafeInteger(rowLimit) && rowLimit > 0 && rowLimit <= 10000 &&
    Number.isSafeInteger(dailyRows) && dailyRows > 0 && dailyRows <= 10000000 &&
    subset(decisionRoles, CONTACT_DECISIONS) && subset(levels, COLLABORATION_LEVELS) &&
    !!columnGrants && typeof columnGrants === 'object' && !Array.isArray(columnGrants) &&
    Object.entries(columnGrants).every(([key, roles]) => Object.hasOwn(columns, key) &&
      Array.isArray(roles) && roles.every(isCrmRole));
}

export const registerSettings = (db: Database) => platformConfigRegistry(db).register({
  namespace: 'crm', module: 'account_governance', title: '客户协作、决策角色与导出限制',
  defaultValue: defaults, validate: validSettings, editableRoles: configAdmins, readRoles: configAdmins,
});

export type Permission = 'account.read' | 'account.write' | 'account.collaborator' | 'account.merge' |
  'account.export' | 'account.reveal' | 'account.transfer' | 'deal.write';

export function governancePolicy(store: AccountStore, read: ActorReader) {
  async function config(namespace: string, module: string, tx?: Tx) {
    try {
      const rows = await store.run('SELECT payload FROM wb_platform_configs WHERE namespace = $1 AND module = $2' +
        (tx ? ' FOR SHARE' : ''), [namespace, module], tx);
      if (rows.length > 1 || (rows.length && rows[0].payload == null)) throw new CrmDenied();
      return rows[0]?.payload;
    } catch {
      throw new CrmDenied('POLICY_UNAVAILABLE');
    }
  }

  async function authorize(session: CrmActor, permission: Permission, tx?: Tx) {
    const actor = await read(session.id, session.roles);
    const policy = await config('platform', 'rbac_policies', tx);
    const roles = actor.roles.filter(role => session.roles.includes(role) &&
      (permission === 'account.read' || !isReadOnlyCrmRole(role)) &&
      canPerformPolicyAction([role], policy, 'crm', 'account.read') &&
      canPerformPolicyAction([role], policy, 'crm', permission));
    if (!roles.length) throw new CrmDenied();
    const catalog = await config('platform', 'product_lines', tx);
    const items = productLines.safeParse(catalog === undefined ? { items: [] } : catalog).data?.items;
    if (!items) throw new CrmDenied();
    const lines = actor.productLines.filter(code => !items.length || items.some(item => item.enabled && item.code === code));
    if (!lines.length) throw new CrmDenied();
    const current = { ...actor, roles, productLines: lines, impersonating: session.impersonating || actor.impersonating };
    if (permission !== 'account.read') requireWritable(current);
    return current;
  }

  return {
    authorize,
    async settings(tx?: Tx) {
      const value = (await config('crm', 'account_governance', tx)) ?? defaults;
      if (!validSettings(value)) throw new CrmDenied('INVALID_ACCOUNT_SETTINGS');
      return value;
    },
    async offset(tx: Tx) {
      const calendar = workCalendar.safeParse((await config('platform', 'work_calendar', tx)) ?? DEFAULT_CALENDAR);
      if (!calendar.success) throw new CrmDenied('INVALID_WORK_CALENDAR');
      return calendar.data.utcOffsetMinutes;
    },
  };
}

export type Policy = ReturnType<typeof governancePolicy>;

// Delegated access never supplies the authority for an edit, merge or export.
export function independentScope(actor: CrmActor, binds: Binds, view: LeadView = hasManagementView(actor) ? 'management' : 'personal') {
  return '(' + scopeFilter(actor, view, binds) + ') AND NOT ' + inPool('crm_accounts.id');
}

export async function independentAccount(store: AccountStore, actor: CrmActor, id: string, tx?: Tx) {
  const binds = new Binds();
  const [row] = await store.run('SELECT id FROM crm_accounts WHERE id = ' + binds.add(id) + '::bigint AND ' +
    independentScope(actor, binds) + (tx ? ' FOR UPDATE' : ''), binds.values, tx);
  if (!row) throw new CrmDenied();
}
