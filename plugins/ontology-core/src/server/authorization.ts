import { resolveGrantedRoles } from '../../../workbench-shell/src/server/roles';

export const ROLE = {
  admin: 'root',
  steward: 'ontology_steward',
  reviewer: 'ontology_reviewer',
  reader: 'ontology_reader',
  integration: 'ontology_integration',
} as const;

export interface Actor {
  id: string;
  roles: string[];
}

export class ActionError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
  }
}

export function requireRole(actor: Actor, ...roles: string[]) {
  if (!actor.id) throw new ActionError(401, 'Sign in to continue');
  if (!roles.some((role) => actor.roles.includes(role))) {
    throw new ActionError(403, 'Your active role cannot perform this action');
  }
}

export const READ_ROLES = Object.values(ROLE);

export function visibleTo(actor: Actor, row: { visibility_roles_json: unknown }) {
  const roles = row.visibility_roles_json;
  return actor.roles.includes(ROLE.admin) || (Array.isArray(roles) &&
    (roles.length === 0 || roles.some(role => typeof role === 'string' && actor.roles.includes(role))));
}

export function resolveActor(
  userId: unknown,
  activeRole: unknown,
  activeRoles: unknown,
  assignedRoles: string[],
  isApiKey = false,
): Actor {
  const id = typeof userId === 'string' || typeof userId === 'number' ? String(userId).trim() : '';
  if (!id || typeof activeRole !== 'string' || !activeRole) return { id, roles: [] };
  return { id, roles: resolveGrantedRoles(activeRole, activeRoles, assignedRoles, isApiKey) };
}
