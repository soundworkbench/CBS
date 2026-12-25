import type { Database } from '@nocobase/database';
import { rbacPolicies, validConfigValue } from '../../../workbench-shell/src/shared/platform-config';
import { platformConfigRegistry } from '../../../workbench-shell/src/shared/server-registry';
import { CRM_ROLES, isReadOnlyCrmRole, type CrmRole } from '../shared/roles';
import { APPROVERS } from './lead-people';
import { createLeadStore } from './lead-store';

const writable = CRM_ROLES.filter(role => !isReadOnlyCrmRole(role));
const defaults: Record<string, CrmRole[]> = {
  'quote.read': CRM_ROLES,
  'quote.products': writable,
  'quote.preview': writable,
  'quote.save': writable,
  'quote.submit': writable,
  'quote.revise': writable,
  'quote.void': writable,
  'quote.export': writable,
  'quote.send': writable,
  'quote.approve': APPROVERS,
  'channel.read': CRM_ROLES,
  'channel.check': writable,
  'channel.submit': writable,
  'channel.approve': APPROVERS,
  'channel.reject': APPROVERS,
  'account.read': CRM_ROLES,
  'account.write': writable,
  'account.collaborator': writable,
  'account.export': APPROVERS,
  'account.reveal': APPROVERS,
  'account.transfer': APPROVERS,
  'account.merge': ['crm_admin', 'crm_mgmt'],
};

export async function seedCrmRbac(db: Database) {
  const { run } = createLeadStore(db);
  await db.sequelize.transaction(async tx => {
    const [tables] = await run(`SELECT to_regclass('wb_platform_configs') IS NOT NULL AS configs,
      to_regclass('wb_platform_config_snapshots') IS NOT NULL AS snapshots`, [], tx);
    if (!tables?.configs) return;

    const key = ['platform', 'rbac_policies'];
    const rows = await run(`SELECT payload, version FROM wb_platform_configs
      WHERE namespace = $1 AND module = $2 FOR UPDATE`, key, tx);
    if (rows.length !== 1) return;
    const { payload, version } = rows[0];
    const current = rbacPolicies.safeParse(payload);
    if (!current.success) return;

    // An empty role list is an explicit denial. Only absence permits a default.
    const { rules } = current.data;
    const existing = new Set(rules.filter(rule => rule.domain === 'crm').map(rule => rule.action));
    const missing = Object.entries(defaults)
      .filter(([action]) => !existing.has(action))
      .map(([action, allowedRoles]) => ({ domain: 'crm', action, allowedRoles }));
    if (!missing.length) return;
    const next = { rules: [...rules, ...missing] };
    const definition = platformConfigRegistry(db).get('platform', 'rbac_policies');
    if (!definition || !validConfigValue(definition, next)) return;

    const value = JSON.stringify(next);
    const [updated] = await run(`UPDATE wb_platform_configs SET payload = $3, version = version + 1
      WHERE namespace = $1 AND module = $2 AND version = $4 RETURNING version`, [...key, value, version], tx);
    if (updated && tables.snapshots) {
      await run(`INSERT INTO wb_platform_config_snapshots
        (namespace, module, version, payload, previous, operation, actor, time)
        VALUES ($1, $2, $3, $4, $5, 'change', 'system:crm-rbac-seed', now())`,
      [...key, updated.version, value, JSON.stringify(payload)], tx);
    }
  });
}
