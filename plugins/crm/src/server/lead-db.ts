import type { Database } from '@nocobase/database';
import { isCrmRole, type CrmRole } from '../shared/roles';
import { normalizeOrgPath, readGrants, userId } from './access';

export interface LeadSqlClient {
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<T[]>;
}

export interface LeadSqlAdapter extends LeadSqlClient {
  transaction<T>(fn: (tx: LeadSqlClient) => Promise<T>): Promise<T>;
}

interface SequelizeLike {
  transaction<T>(fn: (tx: object) => Promise<T>): Promise<T>;
  query(sql: string, options?: { bind?: readonly unknown[]; transaction?: object }): Promise<unknown>;
}

function unwrapRows<T extends Record<string, unknown>>(result: unknown): T[] {
  if (!result) return [];
  if (Array.isArray(result)) {
    const first = result[0];
    if (Array.isArray(first)) return first as T[];
    return result as T[];
  }
  if (typeof result === 'object' && 'rows' in result && Array.isArray((result as { rows: unknown }).rows)) {
    return (result as { rows: T[] }).rows;
  }
  return [];
}

export function createSequelizeSqlAdapter(db: Database): LeadSqlAdapter {
  const seq = db.sequelize as unknown as SequelizeLike;
  const run = async <T extends Record<string, unknown>>(
    sql: string,
    params: readonly unknown[] = [],
    transaction?: object,
  ): Promise<T[]> => {
    const options: { bind?: readonly unknown[]; transaction?: object } = {};
    if (params.length > 0) options.bind = params;
    if (transaction) options.transaction = transaction;
    const raw = await seq.query(sql, options);
    return unwrapRows<T>(raw);
  };
  return {
    query: (sql, params) => run(sql, params),
    transaction: fn => seq.transaction(tx => fn({
      query: (sql, params) => run(sql, params, tx),
    })),
  };
}

export interface ResolvedSalesLeader {
  leaderId: string;
  department: string;
  team: string;
  region: string;
  roles: CrmRole[];
}

export interface LeaderResolveRequest {
  region: string;
  productLine: string;
  excludeUserId?: string;
  preferredTeam?: string;
  explicitLeaderId?: string;
}

export type SalesLeaderResolver = (req: LeaderResolveRequest) => Promise<ResolvedSalesLeader>;

export interface ResolvedOwnerScope {
  userId: string;
  roles: CrmRole[];
  department: string;
  team: string;
  region: string;
  productLines: string[];
}

export type OwnerScopeResolver = (targetUserId: string) => Promise<ResolvedOwnerScope | null>;

export class LeaderResolutionError extends Error {
  constructor(readonly status: number, readonly code: string, message?: string) {
    super(message ?? code);
  }
}

export function createDbOwnerScopeResolver(db: Database): OwnerScopeResolver {
  return async function resolveOwnerScope(targetUserId: string): Promise<ResolvedOwnerScope | null> {
    let id: string;
    try {
      id = userId(targetUserId);
    } catch {
      return null;
    }
    const users = await db.getRepository('users').find({ filter: { id }, fields: ['id'], raw: true });
    if (users.length !== 1 || String(users[0].id) !== id) return null;

    const roles = (await readGrants(db, id)).map(g => g.roleName).filter(isCrmRole);
    if (!roles.length) return null;

    const scopes = await db.getRepository('crm_user_scope_ext').find({
      filter: { user_id: id, enabled: true }, raw: true,
    });
    const scope = scopes[0];
    if (scopes.length !== 1 || String(scope.user_id) !== id || scope.enabled !== true) return null;
    if (!Array.isArray(scope.product_lines) || scope.product_lines.length === 0) return null;

    const region = typeof scope.region === 'string' ? scope.region : '';
    const team = typeof scope.team_id === 'string' ? scope.team_id : '';
    if (!region || !team) return null;

    let pattern: string;
    try {
      pattern = normalizeOrgPath(scope.org_path);
    } catch {
      return null;
    }
    const rules = await db.getRepository('crm_org_norm_rules').find({
      filter: { pattern, region, enabled: true }, raw: true,
    });
    const rule = rules[0];
    if (rules.length !== 1 || rule.enabled !== true || typeof rule.dept_id !== 'string') return null;

    return {
      userId: id,
      roles,
      department: rule.dept_id,
      team,
      region,
      productLines: scope.product_lines.map(String),
    };
  };
}

/**
 * Resolves the target sales team leader from host users + rolesUsers +
 * crm_user_scope_ext + crm_org_norm_rules. Never falls back to a marketing user.
 */
export function createDbLeaderResolver(db: Database): SalesLeaderResolver {
  const resolveOwner = createDbOwnerScopeResolver(db);

  return async function resolveSalesLeader(req: LeaderResolveRequest): Promise<ResolvedSalesLeader> {
    if (req.explicitLeaderId !== undefined) {
      const target = await resolveOwner(req.explicitLeaderId);
      if (!target) throw new LeaderResolutionError(422, 'LEADER_NOT_FOUND');
      if (req.excludeUserId && target.userId === req.excludeUserId) {
        throw new LeaderResolutionError(422, 'LEADER_SELF_DISPATCH_FORBIDDEN');
      }
      const isSalesLeader = target.roles.includes('crm_team_lead') || target.roles.includes('crm_dept_head');
      if (!isSalesLeader || target.region !== req.region || !target.productLines.includes(req.productLine)) {
        throw new LeaderResolutionError(422, 'LEADER_SCOPE_INVALID');
      }
      return {
        leaderId: target.userId,
        department: target.department,
        team: target.team,
        region: target.region,
        roles: target.roles,
      };
    }

    const scopes = await db.getRepository('crm_user_scope_ext').find({
      filter: { region: req.region, enabled: true }, raw: true,
    });

    const candidates: ResolvedSalesLeader[] = [];
    for (const scope of scopes) {
      if (scope.enabled !== true) continue;
      if (!Array.isArray(scope.product_lines) || !scope.product_lines.includes(req.productLine)) continue;
      const cid = String(scope.user_id ?? '');
      if (!cid || cid === req.excludeUserId) continue;
      if (req.preferredTeam && String(scope.team_id) !== req.preferredTeam) continue;

      const resolved = await resolveOwner(cid);
      if (!resolved) continue;
      if (resolved.region !== req.region) continue;
      if (!resolved.productLines.includes(req.productLine)) continue;
      const isTeamLead = resolved.roles.includes('crm_team_lead');
      const isDeptHead = resolved.roles.includes('crm_dept_head');
      if (!isTeamLead && !isDeptHead) continue;

      candidates.push({
        leaderId: resolved.userId,
        department: resolved.department,
        team: resolved.team,
        region: resolved.region,
        roles: resolved.roles,
      });
    }

    const teamLeads = candidates.filter(c => c.roles.includes('crm_team_lead'));
    const narrowed = teamLeads.length > 0 ? teamLeads : candidates;

    if (narrowed.length === 0) {
      throw new LeaderResolutionError(422, 'LEADER_NOT_FOUND');
    }
    if (narrowed.length > 1) {
      throw new LeaderResolutionError(409, 'LEADER_CONFLICT');
    }
    return narrowed[0];
  };
}
