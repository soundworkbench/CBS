import { DESIGN_VIEWER, DESIGN_VIEWER_TITLE, isDesignViewer } from '../shared/design-system';

export interface RoleDatabase {
  getRepository(name: 'roles'): {
    findOne(options: object): Promise<unknown>;
    create(options: object): Promise<unknown>;
  };
}

export async function ensureDesignViewer(db: RoleDatabase) {
  const roles = db.getRepository('roles');
  if (await roles.findOne({ filterByTk: DESIGN_VIEWER, fields: ['name'] })) return;
  await roles.create({ values: {
    name: DESIGN_VIEWER, title: DESIGN_VIEWER_TITLE, default: false,
    allowConfigure: false, allowNewMenu: false, allowNewMobileMenu: false,
    snippets: [], strategy: { actions: [] },
  } });
}

export interface RoleState {
  readOnly?: boolean;
  isReadOnly?: boolean;
  perspective?: unknown;
  isPerspective?: boolean;
  impersonatedBy?: unknown;
  currentRole?: unknown;
  currentRoles?: unknown;
  authTokenRole?: unknown;
  isApiKey?: boolean;
  attachRoles?: { name: string }[];
}

export interface RoleRequest {
  state?: RoleState & { currentUser?: { id?: unknown } };
  headers?: Record<string, unknown>;
}

export interface RoleGrant {
  roleName: string;
  default?: boolean;
}

export function activeRoleScope(state?: RoleState) {
  const tokenRole = state?.authTokenRole;
  return {
    activeRole: tokenRole ?? (state?.isApiKey === true ? undefined : state?.currentRole),
    activeRoles: state?.currentRoles,
    isApiKey: tokenRole != null || state?.isApiKey === true,
  };
}

export async function recoverStaleRoleHeader(
  { state, headers }: RoleRequest, readGrants: (userId: string | number) => Promise<RoleGrant[]>,
) {
  const userId = state?.currentUser?.id;
  const requestedRole = headers?.['x-role'];
  if (!headers || typeof requestedRole !== 'string' || !requestedRole ||
    requestedRole === 'anonymous' || requestedRole === '__union__' ||
    (typeof userId !== 'string' && typeof userId !== 'number') || !String(userId).trim() ||
    activeRoleScope(state).isApiKey || state?.attachRoles?.some(({ name }) => name === requestedRole)) return;

  const grants = await readGrants(userId);
  if (grants.some(({ roleName }) => roleName === requestedRole)) return;

  // NocoBase rejects a stale explicit role before running the resource action.
  const verifiedDefault = grants.find(({ default: isDefault }) => isDefault === true);
  if (verifiedDefault) headers['x-role'] = verifiedDefault.roleName;
  else delete headers['x-role'];
}

export function resolveGrantedRoles(
  activeRole: unknown,
  activeRoles: unknown,
  assignedRoles: string[],
  isApiKey = false,
): string[] {
  if (typeof activeRole !== 'string' || !activeRole || activeRole === 'anonymous') return [];
  if (activeRole === '__union__') {
    const verified = !isApiKey && Array.isArray(activeRoles) ? assignedRoles.filter((role) => activeRoles.includes(role)) : [];
    return isDesignViewer(verified) ? [DESIGN_VIEWER] : verified;
  }
  return assignedRoles.includes(activeRole) ? [activeRole] : [];
}
