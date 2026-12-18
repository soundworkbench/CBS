import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import {
  extractRoleNames,
  hydrateNocoBaseAuthIfNeeded,
} from '../auth-helpers';
import {
  ACCESS_CONTROL_ADMIN_ROLES,
  AccessControlError,
  parseOptionalNumericId,
  resolveActorRoleLabel,
  toPlainRow,
  type AccessControlActor,
} from './errors';

const GUEST_IDENTIFIERS = new Set(['anonymous', 'guest']);
export const ROLE_CACHE_TTL_MS = 10_000;

export interface CanonicalDbRolesResult {
  roles: string[];
  verifiedFromDb: boolean;
  hasOnlyGuestRole: boolean;
  dbQueryFailed?: boolean;
}

interface RoleCacheEntry {
  result: CanonicalDbRolesResult;
  expiresAt: number;
  generation: number;
}

const CTX_ROLE_CACHE_KEY = Symbol('rd.canonicalDbRoles');
const dbRoleCache = new WeakMap<object, Map<string, RoleCacheEntry>>();
let accessGeneration = 0;

export function getAccessGeneration(): number {
  return accessGeneration;
}

export function invalidateRoleCache(userId?: string): void {
  accessGeneration += 1;
  void userId;
}

function cloneRoleResult(result: CanonicalDbRolesResult): CanonicalDbRolesResult {
  return {
    roles: [...result.roles],
    verifiedFromDb: result.verifiedFromDb,
    hasOnlyGuestRole: result.hasOnlyGuestRole,
    ...(result.dbQueryFailed ? { dbQueryFailed: true } : {}),
  };
}

function getCtxRoleMap(
  ctx?: ActionContext,
): Map<string, { result: CanonicalDbRolesResult; generation: number; db: Database }> | null {
  if (!ctx?.state || typeof ctx.state !== 'object') return null;
  const bag = ctx.state as Record<PropertyKey, unknown>;
  let map = bag[CTX_ROLE_CACHE_KEY] as
    | Map<string, { result: CanonicalDbRolesResult; generation: number; db: Database }>
    | undefined;
  if (!map) {
    map = new Map();
    bag[CTX_ROLE_CACHE_KEY] = map;
  }
  return map;
}

function normalizeRoleStrings(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out = new Set<string>();
  for (const item of raw) {
    if (typeof item === 'string' && item.trim()) {
      out.add(item.trim());
    } else if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      const name = String(obj.name ?? obj.roleName ?? obj.role_name ?? '').trim();
      if (name) out.add(name);
    }
  }
  return Array.from(out);
}

/**
 * Reads canonical user roles strictly from the database (`rolesUsers` first, `users` fallback).
 * NEVER trusts session `currentUser.roles`, `ctx.state.currentRole`, or client `X-Role`.
 */
export async function queryCanonicalDbRoles(
  lookupDb: Database,
  rawUserId: string,
  ctx?: ActionContext,
  options?: { bypassCache?: boolean; nowFn?: () => number },
): Promise<CanonicalDbRolesResult> {
  const bypass = options?.bypassCache === true;
  const now = (options?.nowFn ?? Date.now)();
  const ctxMap = !bypass ? getCtxRoleMap(ctx) : null;

  if (!bypass && ctxMap) {
    const reqEntry = ctxMap.get(rawUserId);
    if (reqEntry && reqEntry.generation === accessGeneration && reqEntry.db === lookupDb) {
      return cloneRoleResult(reqEntry.result);
    }
  }

  let ttlMap: Map<string, RoleCacheEntry> | undefined;
  if (!bypass && lookupDb && typeof lookupDb === 'object') {
    ttlMap = dbRoleCache.get(lookupDb);
    const cached = ttlMap?.get(rawUserId);
    if (cached && cached.generation === accessGeneration && cached.expiresAt > now) {
      if (ctxMap) {
        ctxMap.set(rawUserId, { result: cached.result, generation: accessGeneration, db: lookupDb });
      }
      return cloneRoleResult(cached.result);
    }
  }

  const startGeneration = accessGeneration;
  const rawFound = new Set<string>();
  let verifiedFromDb = false;
  let dbQueryFailed = false;

  const userIdCandidates: Array<string | number> = [rawUserId];
  const numericUserId = parseOptionalNumericId(rawUserId);
  if (numericUserId !== null) {
    userIdCandidates.push(numericUserId);
  }

  const collectRows = (rows: unknown): void => {
    if (!Array.isArray(rows)) return;
    for (const r of rows) {
      const plain = toPlainRow(r);
      const roleName = String(plain.roleName ?? plain.role_name ?? plain.name ?? '').trim();
      if (roleName) rawFound.add(roleName);
    }
  };

  try {
    const rolesUsersCol = lookupDb?.getCollection?.('rolesUsers');
    if (rolesUsersCol?.model && typeof rolesUsersCol.model.findAll === 'function') {
      for (const uid of userIdCandidates) {
        const rows = await rolesUsersCol.model.findAll({ where: { userId: uid } });
        collectRows(rows);
        if (rawFound.size > 0) break;
      }
      if (rawFound.size === 0) {
        for (const uid of userIdCandidates) {
          const rows = await rolesUsersCol.model.findAll({ where: { user_id: uid } });
          collectRows(rows);
          if (rawFound.size > 0) break;
        }
      }
      verifiedFromDb = true;
    } else if (typeof lookupDb?.getRepository === 'function') {
      const rolesUsersRepo = lookupDb.getRepository('rolesUsers');
      if (rolesUsersRepo && typeof rolesUsersRepo.find === 'function') {
        for (const uid of userIdCandidates) {
          const rows = await rolesUsersRepo.find({ filter: { userId: uid } });
          collectRows(rows);
          if (rawFound.size > 0) break;
        }
        if (rawFound.size === 0) {
          for (const uid of userIdCandidates) {
            const rows = await rolesUsersRepo.find({ filter: { user_id: uid } });
            collectRows(rows);
            if (rawFound.size > 0) break;
          }
        }
        verifiedFromDb = true;
      }
    }
  } catch {
    // Do NOT mark verifiedFromDb when primary query throws; fall through to users repo.
    dbQueryFailed = true;
  }

  if (rawFound.size === 0) {
    try {
      const usersRepo =
        typeof lookupDb?.getRepository === 'function' ? lookupDb.getRepository('users') : null;
      if (usersRepo && typeof usersRepo.findOne === 'function') {
        for (const uid of userIdCandidates) {
          const rec = await usersRepo.findOne({ filterByTk: uid, appends: ['roles'] });
          if (rec) {
            for (const r of normalizeRoleStrings(toPlainRow(rec).roles)) {
              rawFound.add(r);
            }
            if (rawFound.size > 0) break;
          }
        }
        verifiedFromDb = true;
      } else {
        const usersCol = lookupDb?.getCollection?.('users');
        if (usersCol?.model && typeof usersCol.model.findOne === 'function') {
          for (const uid of userIdCandidates) {
            const rec = await usersCol.model.findOne({ where: { id: uid } });
            if (rec) {
              for (const r of normalizeRoleStrings(toPlainRow(rec).roles)) {
                rawFound.add(r);
              }
              if (rawFound.size > 0) break;
            }
          }
          verifiedFromDb = true;
        }
      }
    } catch {
      // Fail-closed: leave verifiedFromDb unchanged.
      dbQueryFailed = true;
    }
  }

  const allDbRoles = Array.from(rawFound);
  const nonGuestRoles = allDbRoles.filter((r) => !GUEST_IDENTIFIERS.has(r.toLowerCase()));
  const hasOnlyGuestRole = verifiedFromDb && allDbRoles.length > 0 && nonGuestRoles.length === 0;

  const result: CanonicalDbRolesResult = {
    roles: verifiedFromDb ? nonGuestRoles : [],
    verifiedFromDb,
    hasOnlyGuestRole,
    ...(dbQueryFailed ? { dbQueryFailed: true } : {}),
  };

  // Fail-closed: NEVER cache unverified DB results, guest-only results, empty-role results, or results stale across an invalidation.
  if (verifiedFromDb && !hasOnlyGuestRole && !dbQueryFailed && accessGeneration === startGeneration && lookupDb && typeof lookupDb === 'object') {
    if (nonGuestRoles.length > 0) {
      if (!ttlMap) {
        ttlMap = new Map();
        dbRoleCache.set(lookupDb, ttlMap);
      }
      ttlMap.set(rawUserId, {
        result: cloneRoleResult(result),
        expiresAt: now + ROLE_CACHE_TTL_MS,
        generation: startGeneration,
      });
    }
    if (ctxMap) {
      ctxMap.set(rawUserId, {
        result: cloneRoleResult(result),
        generation: startGeneration,
        db: lookupDb,
      });
    }
  }

  return result;
}

/**
 * Applies `extractRoleNames` narrow-only rules using ONLY the DB-verified assigned role pool.
 * Forged `X-Role` headers or tampered `ctx.state.currentUser.roles` can NEVER escalate roles.
 */
function narrowDbRolesWithContext(ctx: ActionContext, dbRoles: string[]): string[] {
  if (dbRoles.length === 0) return [];
  const syntheticCtx: ActionContext = {
    ...ctx,
    state: {
      ...(ctx.state ?? {}),
      currentUser: {
        ...(ctx.state?.currentUser ?? { id: '' }),
        roles: dbRoles,
      },
    },
  };
  return extractRoleNames(syntheticCtx, { requireActiveRole: false });
}

/**
 * Resolves the authenticated non-guest internal actor and effective roles for `accessProfileMe`
 * and governance endpoints.
 * - Anonymous or guest/guest-only sessions => 401 UNAUTHORIZED
 * - DB roles are queried directly from DB and narrowed via `extractRoleNames` (never widened).
 */
export async function resolveTrustedAccessActor(
  ctx: ActionContext,
  db: Database,
): Promise<AccessControlActor> {
  await hydrateNocoBaseAuthIfNeeded(ctx);

  const user = ctx.state?.currentUser as Record<string, unknown> | undefined;
  if (!user || typeof user !== 'object') {
    throw new AccessControlError(
      'UNAUTHORIZED',
      401,
      '请先登录研发工作台有效内部账号后再访问权限治理服务',
    );
  }

  const rawId = user.id !== undefined && user.id !== null ? String(user.id).trim() : '';
  const rawUsername = String(user.username ?? '').trim().toLowerCase();
  if (
    !rawId ||
    GUEST_IDENTIFIERS.has(rawId.toLowerCase()) ||
    GUEST_IDENTIFIERS.has(rawUsername) ||
    user.isGuest === true
  ) {
    throw new AccessControlError(
      'UNAUTHORIZED',
      401,
      '匿名或访客会话无权访问权限治理服务，请先登录内部账号',
    );
  }

  const lookupDb = (ctx.db as Database | undefined) ?? db;
  const { roles: dbRoles, verifiedFromDb, hasOnlyGuestRole } = await queryCanonicalDbRoles(
    lookupDb,
    rawId,
    ctx,
  );

  if (hasOnlyGuestRole) {
    throw new AccessControlError(
      'UNAUTHORIZED',
      401,
      '当前账号仅具备访客身份，无权访问研发工作台内部服务',
    );
  }

  const effectiveRoles = verifiedFromDb ? narrowDbRolesWithContext(ctx, dbRoles) : [];

  return {
    userId: rawId,
    numericUserId: parseOptionalNumericId(rawId),
    roleLabel: resolveActorRoleLabel(effectiveRoles.length > 0 ? effectiveRoles : dbRoles),
    dbRoles,
    effectiveRoles,
    rolesVerifiedFromDb: verifiedFromDb,
  };
}

/**
 * Strictly requires DB-verified `rd_builder` or `admin` effective role (fail-closed 403).
 * Explicitly rejects `root`, `rd_pmo`, `pmo`, `plm_admin`, `doc_control`, `rd_member`, `rd_viewer`,
 * unverified DB role sources, and forged `X-Role` headers.
 */
export async function requireAccessAdminActor(
  ctx: ActionContext,
  db: Database,
  actionLabel: string,
): Promise<AccessControlActor> {
  const actor = await resolveTrustedAccessActor(ctx, db);

  if (!actor.rolesVerifiedFromDb) {
    throw new AccessControlError(
      'FORBIDDEN',
      403,
      `数据库角色来源不可核验，已按 fail-closed 策略拒绝执行「${actionLabel}」`,
      { requiredRoles: [...ACCESS_CONTROL_ADMIN_ROLES], reason: 'db_role_source_unverified' },
    );
  }

  const hasAdminRole = actor.effectiveRoles.some((role) =>
    (ACCESS_CONTROL_ADMIN_ROLES as readonly string[]).includes(role),
  );
  if (!hasAdminRole) {
    throw new AccessControlError(
      'FORBIDDEN',
      403,
      `当前有效角色无权执行「${actionLabel}」（仅限 rd_builder / admin 系统治理角色）`,
      { requiredRoles: [...ACCESS_CONTROL_ADMIN_ROLES] },
    );
  }

  return actor;
}
