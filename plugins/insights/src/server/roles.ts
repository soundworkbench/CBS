import { activeRoleScope, resolveGrantedRoles, type RoleState } from '../../../workbench-shell/src/server/roles';
import { canPerformPolicyAction, rbacPolicies, type RbacPolicies } from '../../../workbench-shell/src/shared/platform-config';
import { adminRoles, readConfig, readRoles } from './settings';
import type { NativeDatabase } from './sync/native-storage';

export type InsightsPolicy = RbacPolicies | null;

export async function readInsightsPolicy(db: NativeDatabase): Promise<InsightsPolicy> {
  try {
    const payload = await readConfig(db, 'platform', 'rbac_policies');
    if (payload === undefined) return { rules: [] };
    const { rules } = rbacPolicies.parse(payload);
    return { rules: rules.filter(rule => rule.domain === 'insights' && ['read', 'admin'].includes(rule.action)) };
  } catch {
    return null;
  }
}

function allowed(roles: readonly string[], policy: InsightsPolicy, action: 'read' | 'admin') {
  if (!policy) return false;
  if (policy.rules.some(rule => rule.domain === 'insights' && rule.action === action)) {
    return canPerformPolicyAction(roles, policy, 'insights', action);
  }
  const defaults = action === 'admin' ? adminRoles : readRoles;
  return roles.some(role => defaults.includes(role));
}

export function canReadInsights(roles: readonly string[], policy: InsightsPolicy = { rules: [] }) {
  return allowed(roles, policy, 'read');
}

async function verifiedAccess(db: NativeDatabase, userId: string, scope: (assigned: string[]) => string[]) {
  try {
    const grants = await db.getRepository?.('rolesUsers')?.find({
      filter: { userId }, fields: ['roleName'], raw: true,
    });
    if (!grants) return null;
    const roles = scope(grants.map(row => row.roleName));
    if (!roles.length) return null;
    const policy = await readInsightsPolicy(db);
    if (!canReadInsights(roles, policy)) return null;
    return { admin: allowed(roles, policy, 'admin') };
  } catch {
    // Never fall back to session grants when the host cannot verify membership.
    return null;
  }
}

export function insightsAccess(db: NativeDatabase, userId: string, state?: RoleState) {
  const { activeRole, activeRoles, isApiKey } = activeRoleScope(state);
  return verifiedAccess(db, userId, assigned => resolveGrantedRoles(activeRole, activeRoles, assigned, isApiKey));
}

export function insightsMcpAccess(db: NativeDatabase, userId: string, roles: readonly string[]) {
  return verifiedAccess(db, userId, assigned => assigned.filter(role => roles.includes(role)));
}
