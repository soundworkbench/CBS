import { activeRoleScope, resolveGrantedRoles, type RoleState } from '../../../workbench-shell/src/server/roles';
import type { NativeDatabase } from './sync/native-storage';

const adminRoles = new Set(['root', 'admin', 'insights_admin']);
const readRoles = new Set([...adminRoles, 'insights_reader', 'insights_viewer']);

export function canReadInsights(roles: readonly string[]) {
  return roles.some(role => readRoles.has(role));
}

export async function insightsAccess(db: NativeDatabase, userId: string, state?: RoleState) {
  const { activeRole, activeRoles, isApiKey } = activeRoleScope(state);
  try {
    const grants = await db.getRepository?.('rolesUsers')?.find({
      filter: { userId }, fields: ['roleName'], raw: true,
    });
    if (!grants) return null;
    const roles = resolveGrantedRoles(activeRole, activeRoles, grants.map(row => row.roleName), isApiKey);
    if (!canReadInsights(roles)) return null;
    return { admin: roles.some(role => adminRoles.has(role)) };
  } catch {
    // Never fall back to session grants when the host cannot verify membership.
    return null;
  }
}
