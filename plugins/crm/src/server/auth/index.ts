import { activeRoleScope, resolveGrantedRoles } from '../../../../workbench-shell/src/server/roles';
import { crmRoles, entryRoles, type CrmRole } from '../../shared/roles';
import type { CrmDatabase, Session } from '../host';

export class CrmAccessError extends Error {
  constructor(readonly status: 401 | 403, readonly code: string) {
    super(code);
  }
}

function deny(code = 'CRM_FORBIDDEN'): never {
  throw new CrmAccessError(403, code);
}

function validId(value: unknown): value is string | number {
  return (typeof value === 'number' && Number.isSafeInteger(value) && value > 0)
    || (typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value));
}

export function assertApproverNotRequester(approver: unknown, requester: unknown) {
  if (!validId(approver) || !validId(requester) || String(approver) === String(requester)) {
    deny('SELF_APPROVAL_FORBIDDEN');
  }
}

type Action = 'read' | 'write' | 'approve' | 'configure';
type Scope = 'self' | 'team' | 'department' | 'line';
export const policy: Record<CrmRole, { scope: Scope; actions: Action[] }> = {
  crm_sales: { scope: 'self', actions: ['read', 'write'] },
  crm_team_lead: { scope: 'team', actions: ['read', 'write'] },
  crm_manager: { scope: 'department', actions: ['read', 'write', 'approve'] },
  crm_director: { scope: 'line', actions: ['read', 'approve'] },
  crm_marketing: { scope: 'self', actions: ['read', 'write'] },
  crm_operations: { scope: 'line', actions: ['read', 'configure'] },
  crm_approver: { scope: 'department', actions: ['read', 'approve'] },
  crm_reader: { scope: 'self', actions: ['read'] },
  crm_admin: { scope: 'line', actions: ['read', 'configure'] },
};

type Org = { department: string; team: string };
type Rule = { kind: keyof Org; alias: string; canonical: string };
type Grant = Org & { role_name: string; product_line: string };
type Target = Org & { ownerId: string | number; productLine: string; requesterId?: string | number };
type Check = { action: 'enter' } | { action: Action; target: Target };

function orgKey(raw: string) {
  if (typeof raw !== 'string' || !raw.trim()) deny();
  return raw.normalize('NFKC').trim().replace(/\s+/gu, ' ');
}

// Only explicit, unambiguous aliases can equate names across sites.
export function normalizeOrg(org: Org, rules: Rule[]): Org {
  function resolve(kind: keyof Org) {
    const key = orgKey(org[kind]);
    const matches = rules.filter(rule => rule.kind === kind && orgKey(rule.alias) === key);
    if (matches.length > 1) deny('AMBIGUOUS_ORG');
    return matches.length ? orgKey(matches[0].canonical) : key;
  }
  return { department: resolve('department'), team: resolve('team') };
}

export async function readGrants(db: CrmDatabase, userId: string | number) {
  try {
    return await db.getRepository('rolesUsers').find({
      filter: { userId }, fields: ['roleName', 'default'], raw: true,
    });
  } catch {
    deny('CRM_MEMBERSHIP_UNAVAILABLE');
  }
}

// Callers supply the record from trusted storage, never the submitted ownership fields.
export async function authorizeCrm(db: CrmDatabase, state: Session, check: Check) {
  const userId = state.currentUser?.id;
  if (!validId(userId) || state.currentUser?.isGuest) throw new CrmAccessError(401, 'LOGIN_REQUIRED');
  const { activeRole, activeRoles, isApiKey } = activeRoleScope(state);
  if (isApiKey || state.apiKey || state.currentUser?.apiKey) deny();
  if (check.action !== 'enter' && check.action !== 'read' && (state.impersonating || state.impersonatorId != null)) {
    deny('IMPERSONATE_READONLY');
  }
  try {
    const assigned = (await readGrants(db, userId)).map(row => row.roleName);
    const roles = resolveGrantedRoles(activeRole, activeRoles, assigned).filter(role => entryRoles.includes(role));
    if (!roles.length) deny();
    if (check.action === 'enter') return;
    const { action, target } = check;
    if (action === 'approve') assertApproverNotRequester(userId, target.requesterId);
    if (typeof target.productLine !== 'string' || !target.productLine.trim()
        || /^(all|\*)$/i.test(target.productLine.trim())) deny();
    const [grants] = await db.sequelize.query(
      'SELECT role_name, product_line, department, team FROM crm_user_scope_ext WHERE enabled AND user_id = $1 AND product_line = $2',
      { bind: [userId, target.productLine] },
    );
    const [rules] = await db.sequelize.query('SELECT kind, alias, canonical FROM crm_org_norm_rules WHERE enabled');
    const expected = normalizeOrg(target, rules as Rule[]);
    const allowed = (grants as Grant[]).some(grant => {
      const role = grant.role_name;
      if (!roles.includes(role) || !Object.hasOwn(crmRoles, role) || grant.product_line !== target.productLine) return false;
      const { scope, actions } = policy[role as CrmRole];
      if (!actions.includes(action)) return false;
      if (scope === 'line') return true;
      const org = normalizeOrg(grant, rules as Rule[]);
      if (org.department !== expected.department) return false;
      if (scope === 'department') return true;
      return org.team === expected.team && (scope === 'team' ||
        (validId(target.ownerId) && String(target.ownerId) === String(userId)));
    });
    if (!allowed) deny();
  } catch (error) {
    if (error instanceof CrmAccessError) throw error;
    deny('CRM_SCOPE_UNAVAILABLE');
  }
}
