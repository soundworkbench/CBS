import type { Database } from '@nocobase/database';
import type { UserChannelIdentity } from '../../../workbench-shell/src/shared/server-registry';
import { isCrmRole, isReadOnlyCrmRole, type CrmRole } from '../shared/roles';

export class CrmDenied extends Error {
  readonly status = 403;
  constructor(readonly code = 'CRM_ACCESS_DENIED') {
    super(code);
  }
}

function requireAccess(ok: unknown, code?: string): asserts ok {
  if (!ok) throw new CrmDenied(code);
}

export function userId(value: unknown): string {
  requireAccess(typeof value === 'string' || typeof value === 'number' && Number.isSafeInteger(value));
  const id = String(value);
  requireAccess(/^[1-9][0-9]{0,18}$/.test(id) && BigInt(id) <= 9223372036854775807n);
  return id;
}

export function scopeKey(raw: unknown): string {
  requireAccess(typeof raw === 'string' && /^[\p{L}\p{N}_.-]{1,80}$/u.test(raw));
  requireAccess(raw.normalize('NFKC').toLowerCase() !== 'all');
  return raw;
}

export function normalizeOrgPath(raw: unknown) {
  requireAccess(typeof raw === 'string' && raw.length <= 255 && !/[\u0000-\u001f]/.test(raw));
  const parts = raw.normalize('NFKC').split(/[/>]/).map(part => part.trim());
  requireAccess(parts.every(part => part.length > 0));
  return parts.join('/');
}

export interface CrmActor {
  id: string;
  roles: CrmRole[];
  department: string;
  team: string;
  region: string;
  productLines: string[];
  impersonating: boolean;
}

type IdentityLookup = (id: string) => Promise<UserChannelIdentity | null>;

export async function readGrants(db: Database, id: string) {
  const rows = await db.getRepository('rolesUsers').find({
    filter: { userId: id }, fields: ['userId', 'roleName', 'default'], raw: true,
  });
  return rows.flatMap(row => String(row.userId) === id && typeof row.roleName === 'string'
    ? [{ roleName: row.roleName, default: row.default === true }] : []);
}

// Only the authenticated subject comes from the request. Active roles can
// narrow a live grant, never manufacture one. No identity or scope cache.
export function createActorReader(db: Database, identity: IdentityLookup) {
  return async function readActor(subject: unknown, activeRoles?: readonly string[]): Promise<CrmActor> {
    try {
      const id = userId(subject);
      const binding = await identity(id);
      requireAccess(binding?.userId === id && binding.channel === 'feishu' && binding.externalId?.trim());
      const users = await db.getRepository('users').find({ filter: { id }, fields: ['id'], raw: true });
      requireAccess(users.length === 1 && String(users[0].id) === id);
      const roles = (await readGrants(db, id)).map(grant => grant.roleName).filter(isCrmRole)
        .filter(role => !activeRoles || activeRoles.includes(role));
      requireAccess(roles.length);
      const scopes = await db.getRepository('crm_user_scope_ext').find({
        filter: { user_id: id, enabled: true }, raw: true,
      });
      const scope = scopes[0];
      requireAccess(scopes.length === 1 && String(scope.user_id) === id && scope.enabled === true);
      const region = scopeKey(scope.region);
      const pattern = normalizeOrgPath(scope.org_path);
      const rules = await db.getRepository('crm_org_norm_rules').find({
        filter: { pattern, region, enabled: true }, raw: true,
      });
      const rule = rules[0];
      requireAccess(rules.length === 1 && rule.enabled === true && rule.pattern === pattern && rule.region === region);
      requireAccess(Array.isArray(scope.product_lines) && scope.product_lines.length > 0);
      return {
        id, roles, department: scopeKey(rule.dept_id), team: scopeKey(scope.team_id), region,
        productLines: scope.product_lines.map(scopeKey), impersonating: false,
      };
    } catch {
      throw new CrmDenied();
    }
  };
}

export type ActorReader = ReturnType<typeof createActorReader>;

// The live host roles of a member who may belong to any department. It takes the same proof of identity as above
// but no sales scope, and it opens nothing by itself.
export function createColleagueReader(db: Database, identity: IdentityLookup) {
  return async function readColleague(subject: unknown): Promise<string[] | null> {
    try {
      const id = userId(subject);
      const binding = await identity(id);
      const users = await db.getRepository('users').find({ filter: { id }, fields: ['id'], raw: true });
      if (binding?.userId !== id || !binding.externalId?.trim() || users.length !== 1 || String(users[0].id) !== id) return null;
      return (await readGrants(db, id)).map(grant => grant.roleName);
    } catch {
      return null;
    }
  };
}

export type ColleagueReader = ReturnType<typeof createColleagueReader>;

export async function previewAs(actor: CrmActor, target: unknown, read: ActorReader): Promise<CrmActor> {
  requireAccess(!actor.impersonating && actor.roles.includes('crm_admin'));
  const id = userId(target);
  requireAccess(actor.id !== id);
  return { ...await read(id), impersonating: true };
}

export function withoutReadOnlyRoles(actor: CrmActor): CrmActor {
  return { ...actor, roles: actor.roles.filter(role => !isReadOnlyCrmRole(role)) };
}

export function requireWritable(actor: CrmActor) {
  requireAccess(!actor.impersonating, 'IMPERSONATE_READONLY');
  requireAccess(actor.roles.some(role => !isReadOnlyCrmRole(role)));
}

export interface SalesRecordScope {
  ownerId: string;
  department: string;
  team: string;
  region: string;
  productLine: string;
}

export function requireRecordAccess(actor: CrmActor, record: SalesRecordScope) {
  // The product line constraint always applies, even for mixed roles.
  requireAccess(actor.productLines.includes(scopeKey(record.productLine)), 'PRODUCT_LINE_LOCKED');
  requireAccess(actor.roles.some(role => {
    switch (role) {
      case 'crm_admin':
      case 'crm_mgmt':
      case 'crm_product_lead':
      case 'crm_global_viewer': return true;
      case 'crm_dept_head': return record.department === actor.department;
      case 'crm_team_lead': return record.department === actor.department && record.team === actor.team;
      case 'crm_marketing':
      case 'crm_ops_channel': return record.region === actor.region;
      default: return userId(record.ownerId) === actor.id;
    }
  }));
}

export function requireWritableRecordAccess(actor: CrmActor, record: SalesRecordScope) {
  requireWritable(actor);
  requireRecordAccess(withoutReadOnlyRoles(actor), record);
}

// Evaluate the record scope through the listed roles only, so that a second role
// held by the same member never widens what an action may touch.
export function requireRoleAccess(actor: CrmActor, allowed: readonly CrmRole[], record: SalesRecordScope) {
  requireWritable(actor);
  requireRecordAccess({ ...actor, roles: actor.roles.filter(role => !isReadOnlyCrmRole(role) && allowed.includes(role)) }, record);
}

export function requireCreateScope(actor: CrmActor, region: unknown, productLine: unknown) {
  requireWritable(actor);
  const scope = { region: scopeKey(region ?? actor.region), productLine: scopeKey(productLine) };
  requireAccess(actor.productLines.includes(scope.productLine), 'PRODUCT_LINE_LOCKED');
  requireAccess(scope.region === actor.region ||
    actor.roles.some(role => role === 'crm_admin' || role === 'crm_mgmt'), 'REGION_LOCKED');
  return scope;
}

export function requireApproval(actor: CrmActor, record: SalesRecordScope, applicantId: unknown) {
  requireWritable(actor);
  requireAccess(actor.id !== userId(applicantId) && actor.id !== userId(record.ownerId), 'SELF_APPROVAL');
  const approvers = actor.roles.filter(role =>
    role === 'crm_admin' || role === 'crm_mgmt' || role === 'crm_dept_head' || role === 'crm_team_lead');
  requireRecordAccess({ ...actor, roles: approvers }, record);
}
