import type { Database } from '@nocobase/database';
import { isCrmRole, type CrmRole } from '../shared/roles';
import {
  CrmDenied,
  normalizeOrgPath,
  readGrants,
  requireRecordAccess,
  userId,
  type CrmActor,
  type SalesRecordScope,
} from './access';

export class CrmLeadError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message?: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message ?? code);
  }
}

export interface LeadScopeLike {
  ownerId: string | null;
  department: string;
  team: string;
  regionCode: string;
  productLine: string;
}

export function requireLeadAccess(actor: CrmActor, lead: LeadScopeLike): void {
  if (lead.ownerId !== null) {
    const scope: SalesRecordScope = {
      ownerId: lead.ownerId,
      department: lead.department,
      team: lead.team,
      region: lead.regionCode,
      productLine: lead.productLine,
    };
    requireRecordAccess(actor, scope);
    return;
  }
  const nonOwnerRoles = actor.roles.filter(role => role !== 'crm_sales' && role !== 'crm_viewer');
  if (nonOwnerRoles.length === 0) {
    throw new CrmDenied('CRM_ACCESS_DENIED');
  }
  requireRecordAccess(
    { ...actor, roles: nonOwnerRoles },
    {
      ownerId: '1',
      department: lead.department,
      team: lead.team,
      region: lead.regionCode,
      productLine: lead.productLine,
    },
  );
}

export function canAccessLeadScope(actor: CrmActor, lead: LeadScopeLike): boolean {
  try {
    requireLeadAccess(actor, lead);
    return true;
  } catch {
    return false;
  }
}

export type LeadPersonaView = 'personal' | 'team' | 'management';

export function buildLeadScopeSql(
  actor: CrmActor,
  bind: unknown[],
  alias = 'l',
  view?: LeadPersonaView,
): string {
  const push = (value: unknown) => {
    bind.push(value);
    return '$' + bind.length;
  };
  const prefix = alias ? alias + '.' : '';
  const productLineParam = push(actor.productLines);
  const roleClauses: string[] = [];

  for (const role of actor.roles) {
    switch (role) {
      case 'crm_admin':
      case 'crm_mgmt':
      case 'crm_product_lead':
        roleClauses.push('TRUE');
        break;
      case 'crm_dept_head':
        roleClauses.push(`${prefix}department = ${push(actor.department)}`);
        break;
      case 'crm_team_lead':
        roleClauses.push(`(${prefix}department = ${push(actor.department)} AND ${prefix}team = ${push(actor.team)})`);
        break;
      case 'crm_marketing':
      case 'crm_ops_channel':
        roleClauses.push(`${prefix}region_code = ${push(actor.region)}`);
        break;
      default:
        roleClauses.push(`${prefix}owner_id = ${push(actor.id)}::bigint`);
        break;
    }
  }

  const roleSql = roleClauses.length ? `(${roleClauses.join(' OR ')})` : 'FALSE';
  const clauses = [`${prefix}product_line = ANY(${productLineParam}::text[])`, roleSql];

  if (view === 'personal') {
    const selfId = push(actor.id);
    clauses.push(`(${prefix}owner_id = ${selfId}::bigint OR ${prefix}leader_id = ${selfId}::bigint OR (${prefix}owner_id IS NULL AND ${prefix}created_by = ${selfId}::bigint))`);
  } else if (view === 'team') {
    clauses.push(`(${prefix}department = ${push(actor.department)} AND ${prefix}team = ${push(actor.team)})`);
  }

  return clauses.join(' AND ');
}

export interface ResolvedLeader {
  leaderId: string;
  department: string;
  team: string;
  region: string;
  productLines: string[];
}

export interface ResolvedOwner {
  ownerId: string;
  department: string;
  team: string;
  region: string;
  roles: CrmRole[];
  productLines: string[];
}

export interface LeaderResolver {
  resolveTeamLeader(input: {
    region: string;
    productLine: string;
    team?: string;
    leaderId?: string;
    excludeUserId?: string;
  }): Promise<ResolvedLeader>;
  resolveAssignableOwner(input: {
    ownerId: string;
    productLine: string;
  }): Promise<ResolvedOwner>;
  isUserActiveInScope(userIdRaw: string, productLine: string): Promise<boolean>;
}

const ASSIGNABLE_ROLES = new Set<CrmRole>([
  'crm_sales',
  'crm_team_lead',
  'crm_dept_head',
  'crm_product_lead',
  'crm_mgmt',
  'crm_admin',
]);

async function resolveUserOrgScope(db: Database, targetUserId: string): Promise<{
  region: string;
  department: string;
  team: string;
  productLines: string[];
} | null> {
  const users = await db.getRepository('users').find({
    filter: { id: targetUserId },
    fields: ['id'],
    raw: true,
  });
  if (users.length !== 1 || String(users[0].id) !== targetUserId) return null;

  const scopes = await db.getRepository('crm_user_scope_ext').find({
    filter: { user_id: targetUserId, enabled: true },
    raw: true,
  });
  const scope = scopes[0];
  if (scopes.length !== 1 || String(scope.user_id) !== targetUserId || scope.enabled !== true) return null;
  if (typeof scope.region !== 'string' || typeof scope.team_id !== 'string' || !Array.isArray(scope.product_lines)) {
    return null;
  }
  let pattern: string;
  try {
    pattern = normalizeOrgPath(scope.org_path);
  } catch {
    return null;
  }
  const rules = await db.getRepository('crm_org_norm_rules').find({
    filter: { pattern, region: scope.region, enabled: true },
    raw: true,
  });
  const rule = rules[0];
  if (rules.length !== 1 || rule.enabled !== true || rule.pattern !== pattern || rule.region !== scope.region) {
    return null;
  }
  if (typeof rule.dept_id !== 'string' || !rule.dept_id.trim()) return null;

  const productLines = scope.product_lines.filter((item): item is string => typeof item === 'string' && item.length > 0);
  if (productLines.length === 0) return null;

  return {
    region: scope.region,
    department: rule.dept_id,
    team: scope.team_id,
    productLines,
  };
}

/**
 * Real DB-backed leader & owner resolver backed by users, rolesUsers,
 * crm_user_scope_ext, and crm_org_norm_rules.
 */
export function createDbLeaderResolver(db: Database): LeaderResolver {
  return {
    async resolveTeamLeader({ region, productLine, team, leaderId, excludeUserId }) {
      const roleRows = await db.getRepository('rolesUsers').find({
        filter: { roleName: 'crm_team_lead' },
        fields: ['userId', 'roleName'],
        raw: true,
      });

      const seen = new Set<string>();
      const candidates: ResolvedLeader[] = [];

      for (const row of roleRows) {
        if (row.roleName !== 'crm_team_lead') continue;
        let candidateId: string;
        try {
          candidateId = userId(row.userId);
        } catch {
          continue;
        }
        if (seen.has(candidateId)) continue;
        seen.add(candidateId);
        if (excludeUserId && candidateId === excludeUserId) continue;

        const orgScope = await resolveUserOrgScope(db, candidateId);
        if (!orgScope) continue;
        if (orgScope.region !== region) continue;
        if (!orgScope.productLines.includes(productLine)) continue;
        if (team && orgScope.team !== team) continue;

        candidates.push({
          leaderId: candidateId,
          department: orgScope.department,
          team: orgScope.team,
          region: orgScope.region,
          productLines: orgScope.productLines,
        });
      }

      if (leaderId !== undefined) {
        let normalizedTarget: string;
        try {
          normalizedTarget = userId(leaderId);
        } catch {
          throw new CrmLeadError(400, 'INVALID_LEADER_ID');
        }
        if (excludeUserId && normalizedTarget === excludeUserId) {
          throw new CrmLeadError(422, 'LEADER_CANNOT_BE_MARKETING_ACTOR');
        }
        const matched = candidates.find(candidate => candidate.leaderId === normalizedTarget);
        if (!matched) {
          throw new CrmLeadError(422, 'LEADER_NOT_FOUND', 'Target sales team leader not found in scope');
        }
        return matched;
      }

      if (candidates.length === 0) {
        throw new CrmLeadError(422, 'LEADER_NOT_FOUND', 'No eligible sales team leader found for region and product line');
      }
      if (candidates.length > 1) {
        throw new CrmLeadError(409, 'LEADER_AMBIGUOUS', 'Multiple sales team leaders match target scope', {
          candidateCount: candidates.length,
        });
      }
      return candidates[0];
    },

    async resolveAssignableOwner({ ownerId, productLine }) {
      let targetId: string;
      try {
        targetId = userId(ownerId);
      } catch {
        throw new CrmLeadError(400, 'INVALID_OWNER_ID');
      }
      const grants = await readGrants(db, targetId);
      const roles = grants.map(grant => grant.roleName).filter(isCrmRole);
      if (!roles.some(role => ASSIGNABLE_ROLES.has(role))) {
        throw new CrmLeadError(422, 'OWNER_NOT_ELIGIBLE', 'Target user does not hold an assignable sales role');
      }
      const orgScope = await resolveUserOrgScope(db, targetId);
      if (!orgScope) {
        throw new CrmLeadError(422, 'OWNER_SCOPE_INVALID', 'Target user lacks active scope or org normalization rule');
      }
      if (!orgScope.productLines.includes(productLine)) {
        throw new CrmLeadError(403, 'OWNER_PRODUCT_LINE_MISMATCH', 'Target owner is not authorized for lead product line');
      }
      return {
        ownerId: targetId,
        department: orgScope.department,
        team: orgScope.team,
        region: orgScope.region,
        roles,
        productLines: orgScope.productLines,
      };
    },

    async isUserActiveInScope(userIdRaw, productLine) {
      let targetId: string;
      try {
        targetId = userId(userIdRaw);
      } catch {
        return false;
      }
      const grants = await readGrants(db, targetId);
      const roles = grants.map(grant => grant.roleName).filter(isCrmRole);
      if (!roles.some(role => ASSIGNABLE_ROLES.has(role))) return false;
      const orgScope = await resolveUserOrgScope(db, targetId);
      return Boolean(orgScope && orgScope.productLines.includes(productLine));
    },
  };
}
