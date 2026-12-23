import type { Database } from '@nocobase/database';
import type { UserChannelIdentity } from '../../../workbench-shell/src/shared/server-registry';
import { isCrmRole, type CrmRole } from '../shared/roles';

export class CrmHttpError extends Error {
  constructor(readonly status: number, readonly code: string, message = code) {
    super(message);
  }
}

export class CrmDenied extends CrmHttpError {
  constructor(code = 'CRM_ACCESS_DENIED') {
    super(403, code);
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

export async function previewAs(actor: CrmActor, target: unknown, read: ActorReader): Promise<CrmActor> {
  requireAccess(!actor.impersonating && actor.roles.includes('crm_admin'));
  const id = userId(target);
  requireAccess(actor.id !== id);
  return { ...await read(id), impersonating: true };
}

export function requireWritable(actor: CrmActor) {
  requireAccess(!actor.impersonating, 'IMPERSONATE_READONLY');
  requireAccess(actor.roles.some(role => role !== 'crm_viewer'));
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
      case 'crm_product_lead': return true;
      case 'crm_dept_head': return record.department === actor.department;
      case 'crm_team_lead': return record.department === actor.department && record.team === actor.team;
      case 'crm_marketing':
      case 'crm_ops_channel': return record.region === actor.region;
      default: return userId(record.ownerId) === actor.id;
    }
  }));
}

export function requireApproval(actor: CrmActor, record: SalesRecordScope, applicantId: unknown) {
  requireWritable(actor);
  requireAccess(actor.id !== userId(applicantId) && actor.id !== userId(record.ownerId), 'SELF_APPROVAL');
  const approvers = actor.roles.filter(role =>
    role === 'crm_admin' || role === 'crm_mgmt' || role === 'crm_dept_head' || role === 'crm_team_lead');
  requireRecordAccess({ ...actor, roles: approvers }, record);
}

export function canAccessRecord(actor: CrmActor, record: SalesRecordScope): boolean {
  try {
    requireRecordAccess(actor, record);
    return true;
  } catch {
    return false;
  }
}

export function requireCreateScope(
  actor: CrmActor,
  region: unknown,
  productLine: unknown,
): { region: string; productLine: string } {
  requireWritable(actor);
  const validProductLine = scopeKey(productLine);
  requireAccess(actor.productLines.includes(validProductLine), 'PRODUCT_LINE_LOCKED');
  const validRegion = scopeKey(region);
  const crossRegion = actor.roles.some(
    role => role === 'crm_admin' || role === 'crm_mgmt' || role === 'crm_product_lead',
  );
  if (!crossRegion) {
    requireAccess(validRegion === actor.region, 'REGION_OUT_OF_SCOPE');
  }
  return { region: validRegion, productLine: validProductLine };
}

export function buildLeadScopeWhere(
  actor: CrmActor,
  startParamIndex = 1,
  options?: { view?: 'personal' | 'management' },
): { sql: string; params: unknown[]; nextIndex: number } {
  requireAccess(actor.roles.length > 0 && actor.productLines.length > 0);
  const params: unknown[] = [actor.productLines];
  let idx = startParamIndex;
  const plParam = `$${idx++}`;
  const clauses: string[] = [`product_line = ANY(${plParam}::text[])`];

  const crossRegion = actor.roles.some(
    role => role === 'crm_admin' || role === 'crm_mgmt' || role === 'crm_product_lead',
  );

  if (options?.view === 'personal') {
    params.push(actor.id);
    clauses.push(`owner_id = $${idx++}::bigint`);
    if (!crossRegion) {
      params.push(actor.region);
      clauses.push(`region_code = $${idx++}`);
    }
    return { sql: clauses.join(' AND '), params, nextIndex: idx };
  }

  const rolePredicates: string[] = [];
  let hasGlobal = false;
  for (const role of actor.roles) {
    switch (role) {
      case 'crm_admin':
      case 'crm_mgmt':
      case 'crm_product_lead':
        hasGlobal = true;
        break;
      case 'crm_dept_head': {
        params.push(actor.department);
        rolePredicates.push(`department = $${idx++}`);
        break;
      }
      case 'crm_team_lead': {
        params.push(actor.department, actor.team);
        const deptP = `$${idx++}`;
        const teamP = `$${idx++}`;
        rolePredicates.push(`(department = ${deptP} AND team = ${teamP})`);
        break;
      }
      case 'crm_marketing':
      case 'crm_ops_channel': {
        params.push(actor.region);
        rolePredicates.push(`region_code = $${idx++}`);
        break;
      }
      default: {
        params.push(actor.id, actor.region);
        const ownerP = `$${idx++}`;
        const regionP = `$${idx++}`;
        rolePredicates.push(`(owner_id = ${ownerP}::bigint AND region_code = ${regionP})`);
        break;
      }
    }
  }

  if (!hasGlobal) {
    requireAccess(rolePredicates.length > 0);
    clauses.push(`(${rolePredicates.join(' OR ')})`);
  }
  return { sql: clauses.join(' AND '), params, nextIndex: idx };
}

export interface VerifiedUserScope {
  id: string;
  roles: CrmRole[];
  department: string;
  team: string;
  region: string;
  productLines: string[];
}

export async function readVerifiedUserScope(db: Database, targetUserId: unknown): Promise<VerifiedUserScope> {
  try {
    const id = userId(targetUserId);
    const users = await db.getRepository('users').find({ filter: { id }, fields: ['id'], raw: true });
    requireAccess(users.length === 1 && String(users[0].id) === id);
    const roles = (await readGrants(db, id)).map(grant => grant.roleName).filter(isCrmRole);
    requireAccess(roles.length > 0);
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
      id,
      roles,
      department: scopeKey(rule.dept_id),
      team: scopeKey(scope.team_id),
      region,
      productLines: scope.product_lines.map(scopeKey),
    };
  } catch (error) {
    if (error instanceof CrmDenied) throw error;
    throw new CrmDenied('TARGET_OWNER_INVALID');
  }
}

export async function resolveVerifiedTargetOwner(
  db: Database,
  actor: CrmActor,
  targetOwnerId: unknown,
  scope: { region: string; productLine: string },
  options?: { allowCrossTeamForRouting?: boolean },
): Promise<VerifiedUserScope> {
  requireWritable(actor);
  const validRegion = scopeKey(scope.region);
  const validProductLine = scopeKey(scope.productLine);
  const target = await readVerifiedUserScope(db, targetOwnerId);

  requireAccess(target.roles.some(role => role !== 'crm_viewer'), 'TARGET_OWNER_READONLY');
  requireAccess(target.productLines.includes(validProductLine), 'TARGET_PRODUCT_LINE_LOCKED');
  requireAccess(target.region === validRegion, 'TARGET_REGION_MISMATCH');

  if (target.id === actor.id) {
    return target;
  }

  const allowed = actor.roles.some(role => {
    switch (role) {
      case 'crm_admin':
      case 'crm_mgmt':
        return true;
      case 'crm_dept_head':
        return target.region === actor.region && target.department === actor.department;
      case 'crm_team_lead':
        return target.region === actor.region &&
          target.department === actor.department &&
          target.team === actor.team;
      case 'crm_marketing':
      case 'crm_ops_channel':
        return options?.allowCrossTeamForRouting === true && target.region === actor.region;
      default:
        return false;
    }
  });
  requireAccess(allowed, 'TARGET_OWNER_OUT_OF_SCOPE');
  return target;
}

export async function resolveLeaderForMarketConfirm(
  db: Database,
  actor: CrmActor,
  lead: { regionCode: string; productLine: string; ownerId: string; department: string; team: string },
  explicitLeaderId?: unknown,
): Promise<{ leaderId: string; department: string; team: string }> {
  requireWritable(actor);
  const canConfirm = actor.roles.some(
    role => role === 'crm_admin' || role === 'crm_mgmt' || role === 'crm_marketing' || role === 'crm_ops_channel',
  );
  requireAccess(canConfirm, 'MARKET_CONFIRM_FORBIDDEN');
  requireRecordAccess(actor, {
    ownerId: lead.ownerId,
    department: lead.department,
    team: lead.team,
    region: lead.regionCode,
    productLine: lead.productLine,
  });

  if (explicitLeaderId !== undefined && explicitLeaderId !== null && String(explicitLeaderId).trim() !== '') {
    const candidate = await readVerifiedUserScope(db, explicitLeaderId);
    const isLeader = candidate.roles.some(role => role === 'crm_team_lead' || role === 'crm_dept_head');
    requireAccess(isLeader, 'INVALID_LEADER_ROLE');
    requireAccess(candidate.region === lead.regionCode, 'LEADER_REGION_MISMATCH');
    requireAccess(candidate.productLines.includes(lead.productLine), 'PRODUCT_LINE_LOCKED');
    return { leaderId: candidate.id, department: candidate.department, team: candidate.team };
  }

  let ownerScope: VerifiedUserScope;
  try {
    ownerScope = await readVerifiedUserScope(db, lead.ownerId);
  } catch {
    throw new CrmHttpError(422, 'LEADER_NOT_FOUND');
  }

  const regionalScopes = await db.getRepository('crm_user_scope_ext').find({
    filter: { region: lead.regionCode, enabled: true }, raw: true,
  });

  let teamLeadMatch: VerifiedUserScope | null = null;
  let deptHeadMatch: VerifiedUserScope | null = null;

  for (const row of regionalScopes) {
    let candidate: VerifiedUserScope;
    try {
      candidate = await readVerifiedUserScope(db, row.user_id);
    } catch {
      continue;
    }
    if (candidate.region !== lead.regionCode) continue;
    if (!candidate.productLines.includes(lead.productLine)) continue;
    if (candidate.department !== ownerScope.department) continue;

    if (candidate.roles.includes('crm_team_lead') && candidate.team === ownerScope.team) {
      teamLeadMatch = candidate;
      break;
    }
    if (!deptHeadMatch && candidate.roles.includes('crm_dept_head')) {
      deptHeadMatch = candidate;
    }
  }

  const chosen = teamLeadMatch ?? deptHeadMatch;
  if (!chosen) {
    throw new CrmHttpError(422, 'LEADER_NOT_FOUND');
  }
  return { leaderId: chosen.id, department: chosen.department, team: chosen.team };
}
