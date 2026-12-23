import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { isWorkboxSource, type DelegationStatus } from '../../shared/workbox/index.js';
import {
  getQueryString,
  getRequestBody,
  hydrateNocoBaseAuthIfNeeded,
  sendError,
} from '../auth-helpers.js';
import {
  parseOptionalInt,
  sendJson,
  type ResourcerActionHandler,
} from '../plugin-action-helpers.js';
import {
  listDelegations,
  revokeDelegation,
  upsertDelegation,
} from './delegation-service.js';
import {
  sanitizeWorkboxActorName,
  toPlain,
  WorkboxServiceError,
  type WorkboxActor,
} from './errors.js';
import { getWorkboxSummary, probeWorkboxSource } from './workbox-service.js';

export const WORKBOX_ACTION_NAMES = [
  'workboxSummary',
  'workboxDelegationsList',
  'workboxDelegationUpsert',
  'workboxDelegationRevoke',
] as const;

export type WorkboxPluginOrDb = { db: Database } | Database;

const GUEST_IDENTIFIERS = new Set(['guest', 'anonymous', 'anon', 'public']);

function resolveDb(pluginOrDb: WorkboxPluginOrDb): Database {
  if (pluginOrDb && typeof pluginOrDb === 'object' && 'db' in pluginOrDb && pluginOrDb.db) {
    return pluginOrDb.db;
  }
  return pluginOrDb as Database;
}

function resolveEffectiveDb(ctx: ActionContext, pluginOrDb: WorkboxPluginOrDb): Database {
  return (ctx.db as Database | undefined) ?? resolveDb(pluginOrDb);
}

function normalizeRoleList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const roles = new Set<string>();
  for (const r of raw) {
    if (typeof r === 'string' && r.trim()) roles.add(r.trim());
    else if (r && typeof r === 'object' && typeof (r as any).name === 'string' && (r as any).name.trim()) {
      roles.add((r as any).name.trim());
    }
  }
  return Array.from(roles);
}

/**
 * Queries canonical role bindings from `rolesUsers` (camelCase `userId` & snake_case `user_id`)
 * and `users` (`appends: ['roles']`).
 *
 * Strictly FAIL-CLOSED (P1-2): as soon as any DB role source exists, `foundSource` is set to
 * `true` BEFORE executing the query. If the DB query throws (e.g. pool error / timeout), it
 * returns `{ foundSource: true, roles: [] }` and NEVER falls back to untrusted `currentUser.roles`.
 */
async function lookupCanonicalDbRoles(
  db: Database,
  userId: string,
): Promise<{ foundSource: boolean; roles: string[] }> {
  const roles = new Set<string>();
  let hasDbRoleSource = false;

  const userIdCandidates: Array<string | number> = [userId];
  const numericId = Number(userId);
  if (Number.isSafeInteger(numericId) && String(numericId) === userId) {
    userIdCandidates.push(numericId);
  }

  const collectRoleNames = (rows: unknown[]) => {
    for (const row of rows) {
      const plain = toPlain(row);
      const name = String(plain.roleName ?? plain.role_name ?? '').trim();
      if (name) roles.add(name);
    }
  };

  try {
    const rolesUsersCol = db?.getCollection?.('rolesUsers');
    if (rolesUsersCol?.model && typeof rolesUsersCol.model.findAll === 'function') {
      hasDbRoleSource = true;
      for (const uid of userIdCandidates) {
        const rows = await rolesUsersCol.model.findAll({ where: { userId: uid } });
        collectRoleNames(rows);
        if (roles.size > 0) break;
      }
      if (roles.size === 0) {
        for (const uid of userIdCandidates) {
          const rows = await rolesUsersCol.model.findAll({ where: { user_id: uid } });
          collectRoleNames(rows);
          if (roles.size > 0) break;
        }
      }
    } else if (typeof db?.getRepository === 'function') {
      const repo = db.getRepository('rolesUsers');
      if (repo && typeof repo.find === 'function') {
        hasDbRoleSource = true;
        for (const uid of userIdCandidates) {
          const rows = (await repo.find({ filter: { userId: uid } })) ?? [];
          collectRoleNames(rows);
          if (roles.size > 0) break;
        }
        if (roles.size === 0) {
          for (const uid of userIdCandidates) {
            const rows = (await repo.find({ filter: { user_id: uid } })) ?? [];
            collectRoleNames(rows);
            if (roles.size > 0) break;
          }
        }
      }
    }
  } catch {
    // Fail-closed: `hasDbRoleSource` remains true so caller will NOT trust `currentUser.roles`
  }

  if (roles.size === 0 && typeof db?.getRepository === 'function') {
    try {
      const usersRepo = db.getRepository('users');
      if (usersRepo && typeof usersRepo.findOne === 'function') {
        hasDbRoleSource = true;
        const userRec = await usersRepo.findOne({
          filterByTk: userIdCandidates[0],
          appends: ['roles'],
        });
        const plain = toPlain(userRec);
        for (const r of normalizeRoleList(plain.roles)) {
          roles.add(r);
        }
      }
    } catch {
      // Fail-closed
    }
  }

  return { foundSource: hasDbRoleSource, roles: Array.from(roles) };
}

/**
 * Resolves the authenticated actor strictly from server-verified NocoBase session & DB.
 * - Rejects unauthenticated, `isGuest === true`, and `guest`/`anonymous` sessions (401).
 * - NEVER trusts client-supplied `X-Role` headers or unverified `ctx.state.currentRole`.
 * - Strictly fail-closed when DB `rolesUsers` / `users` query errors.
 * - NEVER falls back to `user.email` (zero-PII audit invariant).
 */
export async function resolveVerifiedWorkboxActor(
  ctx: ActionContext,
  db: Database,
): Promise<WorkboxActor> {
  await hydrateNocoBaseAuthIfNeeded(ctx);
  const user = ctx.state?.currentUser;
  const userId =
    user && user.id !== undefined && user.id !== null && String(user.id).trim() !== ''
      ? String(user.id).trim()
      : null;

  const rawUsername = typeof user?.username === 'string' ? user.username.trim().toLowerCase() : '';
  const isGuestSession =
    !user ||
    typeof user !== 'object' ||
    !userId ||
    (user as any).isGuest === true ||
    GUEST_IDENTIFIERS.has(userId.toLowerCase()) ||
    GUEST_IDENTIFIERS.has(rawUsername);

  if (isGuestSession || !userId) {
    return { userId: null, name: '未登录用户', roles: [], dbRolesVerified: false };
  }

  const canonical = await lookupCanonicalDbRoles(db, userId);
  const roles = canonical.foundSource ? canonical.roles : normalizeRoleList((user as any).roles);

  // Zero-PII: never read `user.email` as actor display name
  const rawName =
    (typeof user?.nickname === 'string' && user.nickname.trim()) ||
    (typeof user?.username === 'string' && user.username.trim()) ||
    '';
  const name = sanitizeWorkboxActorName(rawName, userId, roles);

  return { userId, name, roles, dbRolesVerified: canonical.foundSource };
}

function handleWorkboxActionError(ctx: ActionContext, error: unknown): void {
  if (error instanceof WorkboxServiceError) {
    sendError(ctx, error.status, error.code, error.message, error.details);
    return;
  }
  const message = error instanceof Error ? error.message : '个人工作台服务内部错误';
  sendError(ctx, 500, 'WORKBOX_INTERNAL_ERROR', message);
}

/**
 * Factory for Personal Workbox & Business-Trip Delegation NocoBase resourcer actions.
 * Accepts either the NocoBase `Plugin` instance (with `.db`) or a `Database` directly.
 * All 4 actions enforce fail-closed authentication (401 for unauthenticated/guest).
 */
export function createWorkboxActions(
  pluginOrDb: WorkboxPluginOrDb,
): Record<string, ResourcerActionHandler> {
  return {
    workboxSummary: async (ctx, next) => {
      try {
        const db = resolveEffectiveDb(ctx, pluginOrDb);
        const actor = await resolveVerifiedWorkboxActor(ctx, db);
        if (!actor.userId) {
          sendError(ctx, 401, 'UNAUTHENTICATED', '请先登录研发工作台后再访问个人工作台');
          await next();
          return;
        }
        const source = getQueryString(ctx, 'source');
        if (source !== undefined) {
          if (isWorkboxSource(source)) sendJson(ctx, await probeWorkboxSource(db, actor, source));
          else sendError(ctx, 400, 'WORKBOX_INVALID_SOURCE', '无法识别个人工作台来源');
          await next();
          return;
        }
        const dueSoonDays = parseOptionalInt(getQueryString(ctx, 'dueSoonDays'));
        const summary = await getWorkboxSummary(db, actor, {
          dueSoonDays:
            dueSoonDays !== undefined && dueSoonDays >= 1 && dueSoonDays <= 30
              ? dueSoonDays
              : undefined,
        });
        sendJson(ctx, summary);
      } catch (err) {
        handleWorkboxActionError(ctx, err);
      }
      await next();
    },

    workboxDelegationsList: async (ctx, next) => {
      try {
        const db = resolveEffectiveDb(ctx, pluginOrDb);
        const actor = await resolveVerifiedWorkboxActor(ctx, db);
        if (!actor.userId) {
          sendError(ctx, 401, 'UNAUTHENTICATED', '请先登录研发工作台后再查看代理转签配置');
          await next();
          return;
        }
        const delegatorUserId = getQueryString(ctx, 'delegatorUserId');
        const status = getQueryString(ctx, 'status') as DelegationStatus | undefined;
        const result = await listDelegations(db, actor, { delegatorUserId, status });
        sendJson(ctx, result);
      } catch (err) {
        handleWorkboxActionError(ctx, err);
      }
      await next();
    },

    workboxDelegationUpsert: async (ctx, next) => {
      try {
        const db = resolveEffectiveDb(ctx, pluginOrDb);
        const actor = await resolveVerifiedWorkboxActor(ctx, db);
        if (!actor.userId) {
          sendError(ctx, 401, 'UNAUTHENTICATED', '请先登录研发工作台后再配置出差代理转签');
          await next();
          return;
        }
        const body = getRequestBody(ctx);
        const isUpdate = body.id !== undefined && body.id !== null;
        const saved = await upsertDelegation(db, body, actor);
        sendJson(ctx, saved, isUpdate ? 200 : 201);
      } catch (err) {
        handleWorkboxActionError(ctx, err);
      }
      await next();
    },

    workboxDelegationRevoke: async (ctx, next) => {
      try {
        const db = resolveEffectiveDb(ctx, pluginOrDb);
        const actor = await resolveVerifiedWorkboxActor(ctx, db);
        if (!actor.userId) {
          sendError(ctx, 401, 'UNAUTHENTICATED', '请先登录研发工作台后再撤销出差代理转签');
          await next();
          return;
        }
        const body = getRequestBody(ctx);
        const queryId = parseOptionalInt(getQueryString(ctx, 'id'));
        const payload =
          body.id !== undefined ? body : queryId !== undefined ? { ...body, id: queryId } : body;
        const revoked = await revokeDelegation(db, payload, actor);
        sendJson(ctx, revoked);
      } catch (err) {
        handleWorkboxActionError(ctx, err);
      }
      await next();
    },
  };
}
