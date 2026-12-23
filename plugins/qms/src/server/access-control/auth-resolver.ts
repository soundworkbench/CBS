import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import type { RbacPolicies } from '../../../../workbench-shell/src/shared/platform-config';
import {
  canQmsAction,
  computeQmsCapabilities,
  hasAnyQmsAccessRole,
  resolveQmsRoleLabel,
  type QmsCapabilities,
  type QmsPolicyAction,
} from '../../shared/roles';
import { readRbacPolicies } from '../platform-settings';
import { parseOptionalNumericId, QmsAccessError, redactPiiText, toPlainRow } from './errors';

const GUEST_IDENTIFIERS = new Set(['anonymous', 'guest']);
const CTX_QMS_ROLE_CACHE_KEY = Symbol('qms.canonicalDbRoles');
const CTX_QMS_POLICY_CACHE_KEY = Symbol('qms.rbacPolicies');

export interface CanonicalDbRolesResult {
  readonly roles: string[];
  readonly verifiedFromDb: boolean;
  readonly hasOnlyGuestRole: boolean;
  readonly dbQueryFailed?: boolean;
}

export interface TrustedQmsActor {
  readonly userId: string;
  readonly numericUserId: number | null;
  readonly displayName: string;
  readonly effectiveRoles: readonly string[];
  readonly rolesVerifiedFromDb: boolean;
  readonly roleLabel: string;
  readonly capabilities: QmsCapabilities;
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
): Map<string, { result: CanonicalDbRolesResult; db: Database }> | null {
  if (!ctx?.state || typeof ctx.state !== 'object') return null;
  const bag = ctx.state as Record<PropertyKey, unknown>;
  let map = bag[CTX_QMS_ROLE_CACHE_KEY] as
    | Map<string, { result: CanonicalDbRolesResult; db: Database }>
    | undefined;
  if (!map) {
    map = new Map();
    bag[CTX_QMS_ROLE_CACHE_KEY] = map;
  }
  return map;
}

function normalizeRoleStrings(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out = new Set<string>();
  for (const item of raw) {
    if (typeof item === 'string' && item.trim()) {
      out.add(item.trim().toLowerCase());
    } else if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      const name = String(obj.name ?? obj.roleName ?? obj.role_name ?? '').trim().toLowerCase();
      if (name) out.add(name);
    }
  }
  return Array.from(out);
}

/**
 * Reads canonical user roles strictly from the database (`rolesUsers` first, `users` fallback).
 * NEVER trusts session `currentUser.roles`, `ctx.state.currentRole`, or client `X-Role` headers.
 * Memoizes verified results strictly within the current HTTP request (`ctx.state`) only;
 * never caches across requests so DB-side role revocations take effect immediately.
 */
export async function queryCanonicalDbRoles(
  lookupDb: Database,
  rawUserId: string,
  ctx?: ActionContext,
): Promise<CanonicalDbRolesResult> {
  const ctxMap = getCtxRoleMap(ctx);
  if (ctxMap) {
    const reqEntry = ctxMap.get(rawUserId);
    if (reqEntry && reqEntry.db === lookupDb) {
      return cloneRoleResult(reqEntry.result);
    }
  }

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
    for (const row of rows) {
      const plain = toPlainRow(row);
      const roleName = String(plain.roleName ?? plain.role_name ?? plain.name ?? '').trim().toLowerCase();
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
    dbQueryFailed = true;
  }

  if (rawFound.size === 0) {
    try {
      const usersRepo = typeof lookupDb?.getRepository === 'function' ? lookupDb.getRepository('users') : null;
      if (usersRepo && typeof usersRepo.findOne === 'function') {
        for (const uid of userIdCandidates) {
          const rec = await usersRepo.findOne({ filterByTk: uid, appends: ['roles'] });
          if (rec) {
            for (const role of normalizeRoleStrings(toPlainRow(rec).roles)) {
              rawFound.add(role);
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
              for (const role of normalizeRoleStrings(toPlainRow(rec).roles)) {
                rawFound.add(role);
              }
              if (rawFound.size > 0) break;
            }
          }
          verifiedFromDb = true;
        }
      }
    } catch {
      dbQueryFailed = true;
    }
  }

  const allRoles = Array.from(rawFound);
  const nonGuestRoles = allRoles.filter((role) => !GUEST_IDENTIFIERS.has(role));
  const hasOnlyGuestRole = allRoles.length > 0 && nonGuestRoles.length === 0;

  const result: CanonicalDbRolesResult = {
    roles: nonGuestRoles,
    verifiedFromDb,
    hasOnlyGuestRole,
    ...(dbQueryFailed && !verifiedFromDb ? { dbQueryFailed: true } : {}),
  };

  if (ctxMap && verifiedFromDb) {
    ctxMap.set(rawUserId, { result: cloneRoleResult(result), db: lookupDb });
  }

  return result;
}

interface AuthenticatedCurrentUser {
  id?: string | number;
  isGuest?: boolean;
  displayName?: unknown;
  nickname?: unknown;
  username?: unknown;
  name?: unknown;
}

function extractAuthenticatedUser(ctx: ActionContext): {
  userId: string;
  user: AuthenticatedCurrentUser;
} {
  const user = (ctx?.state as Record<string, unknown> | undefined)?.currentUser as
    | AuthenticatedCurrentUser
    | undefined;
  if (!user || user.isGuest === true) {
    throw new QmsAccessError('UNAUTHENTICATED', 401, '请先登录后再访问质量工作台');
  }
  const rawId = user.id !== undefined && user.id !== null ? String(user.id).trim() : '';
  const username = typeof user.username === 'string' ? user.username.trim().toLowerCase() : '';
  if (!rawId || GUEST_IDENTIFIERS.has(rawId.toLowerCase()) || GUEST_IDENTIFIERS.has(username)) {
    throw new QmsAccessError('UNAUTHENTICATED', 401, '请先登录后再访问质量工作台');
  }
  return { userId: rawId, user };
}

function pickTrustedNameCandidate(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const cleaned = redactPiiText(raw).slice(0, 120);
  if (!cleaned || GUEST_IDENTIFIERS.has(cleaned.toLowerCase())) return '';
  return cleaned;
}

function resolveTrustedActorDisplayName(
  user: AuthenticatedCurrentUser,
  userId: string,
  roleLabel: string,
): string {
  const candidates = [user.displayName, user.nickname, user.username, user.name];
  for (const candidate of candidates) {
    const picked = pickTrustedNameCandidate(candidate);
    if (picked) return picked;
  }
  const safeUserId = redactPiiText(userId).slice(0, 80);
  return safeUserId ? `用户#${safeUserId}` : redactPiiText(roleLabel).slice(0, 120);
}

/** Read once per request and never shared between requests, so that a changed policy applies immediately. */
async function requestPolicy(ctx: ActionContext, db: Database): Promise<RbacPolicies | null> {
  const bag = ctx.state as Record<PropertyKey, unknown>;
  const cached = bag[CTX_QMS_POLICY_CACHE_KEY] as { db: Database; policy: RbacPolicies | null } | undefined;
  if (cached?.db === db) return cached.policy;
  const policy = await readRbacPolicies(db);
  bag[CTX_QMS_POLICY_CACHE_KEY] = { db, policy };
  return policy;
}

export async function resolveTrustedQmsActor(
  ctx: ActionContext,
  db: Database,
): Promise<TrustedQmsActor> {
  const { userId, user } = extractAuthenticatedUser(ctx);
  const dbRoles = await queryCanonicalDbRoles(db, userId, ctx);

  if (dbRoles.hasOnlyGuestRole) {
    throw new QmsAccessError('UNAUTHENTICATED', 401, '访客身份无权访问质量工作台');
  }

  const effectiveRoles = dbRoles.verifiedFromDb ? dbRoles.roles : [];
  const roleLabel = resolveQmsRoleLabel(effectiveRoles);
  const capabilities = computeQmsCapabilities(effectiveRoles, true, await requestPolicy(ctx, db));
  const displayName = resolveTrustedActorDisplayName(user, userId, roleLabel);

  return {
    userId,
    numericUserId: parseOptionalNumericId(userId),
    displayName,
    effectiveRoles,
    rolesVerifiedFromDb: dbRoles.verifiedFromDb,
    roleLabel,
    capabilities,
  };
}

async function requireVerifiedActor(ctx: ActionContext, db: Database): Promise<TrustedQmsActor> {
  const actor = await resolveTrustedQmsActor(ctx, db);
  if (!actor.rolesVerifiedFromDb) {
    throw new QmsAccessError('FORBIDDEN', 403, '角色核验失败，请稍后重试或联系管理员');
  }
  return actor;
}

function requirePermission(permitted: boolean) {
  if (!permitted) throw new QmsAccessError('FORBIDDEN', 403, '当前账号无权执行该操作');
}

export async function requireQmsAction(
  ctx: ActionContext,
  db: Database,
  action: QmsPolicyAction,
): Promise<TrustedQmsActor> {
  const actor = await requireVerifiedActor(ctx, db);
  requirePermission(canQmsAction(actor.effectiveRoles, action, await requestPolicy(ctx, db)));
  return actor;
}

/** Entry to the workbench itself, which by default includes inspection readers. */
export async function requireQmsEntry(ctx: ActionContext, db: Database): Promise<TrustedQmsActor> {
  const actor = await requireVerifiedActor(ctx, db);
  requirePermission(actor.capabilities.canAccessWorkbench);
  return actor;
}

/** Compares fixed role names. Business actions use requireQmsAction, which follows the configured policy. */
export async function requireQmsRole(
  ctx: ActionContext,
  db: Database,
  allowedRoles?: readonly string[],
): Promise<TrustedQmsActor> {
  const actor = await requireVerifiedActor(ctx, db);
  const allowed = allowedRoles
    ? new Set(allowedRoles.map((role) => role.trim().toLowerCase()))
    : null;
  requirePermission(allowed
    ? actor.effectiveRoles.some((role) => allowed.has(role))
    : hasAnyQmsAccessRole(actor.effectiveRoles, await requestPolicy(ctx, db)));
  return actor;
}
