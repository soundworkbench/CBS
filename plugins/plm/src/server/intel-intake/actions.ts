import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import {
  getQueryString,
  getRequestBody,
  hydrateNocoBaseAuthIfNeeded,
  sendError,
} from '../auth-helpers';
import {
  parseOptionalInt,
  sendJson,
  type ResourcerActionHandler,
} from '../plugin-action-helpers';
import { INTEL_INTAKE_RESTRICTED_REST_COLLECTION_NAMES } from './collections';
import {
  assertIntelAuthenticated,
  IntelIntakeError,
  isUniqueConstraintError,
  normalizeRoleList,
  parseNumericUserId,
  sanitizeIntelActorName,
  toPlain,
  type IntelIntakeActor,
} from './errors';
import type { InsightAdapterDeps } from './insight-adapter';
import {
  convertIntelSignal,
  listIntelSignals,
  scoreIntelSignal,
  syncFromInsightCenter,
  upsertIntelSignal,
} from './intel-service';

export const INTEL_INTAKE_ACTION_NAMES = [
  'intelSignalsList',
  'intelSignalUpsert',
  'intelSignalScore',
  'intelSignalConvert',
  'intelSyncFromInsightCenter',
] as const;

export type IntelIntakeActionName = (typeof INTEL_INTAKE_ACTION_NAMES)[number];

export { INTEL_INTAKE_RESTRICTED_REST_COLLECTION_NAMES };

export type IntelIntakePluginLike = { db: Database } | Database;

const GUEST_IDENTIFIERS = new Set(['anonymous', 'guest']);

function resolvePluginDb(pluginOrDb: IntelIntakePluginLike): Database {
  if (pluginOrDb && typeof pluginOrDb === 'object' && 'db' in pluginOrDb && pluginOrDb.db) {
    return pluginOrDb.db;
  }
  return pluginOrDb as Database;
}

async function queryCanonicalDbRoles(
  lookupDb: Database,
  userId: string,
): Promise<string[]> {
  const dbRoles = new Set<string>();

  const userIdCandidates: Array<string | number> = [userId];
  const numericId = Number(userId);
  if (Number.isInteger(numericId) && String(numericId) === userId) {
    userIdCandidates.push(numericId);
  }

  try {
    const rolesUsersCol = lookupDb?.getCollection?.('rolesUsers');
    if (rolesUsersCol?.model && typeof rolesUsersCol.model.findAll === 'function') {
      for (const uid of userIdCandidates) {
        const rows = await rolesUsersCol.model.findAll({ where: { userId: uid } });
        for (const r of rows) {
          const p = toPlain(r);
          const roleName = String(p.roleName ?? p.role_name ?? '').trim();
          if (roleName) dbRoles.add(roleName);
        }
        if (dbRoles.size > 0) break;
      }
      if (dbRoles.size === 0) {
        for (const uid of userIdCandidates) {
          const rows = await rolesUsersCol.model.findAll({ where: { user_id: uid } });
          for (const r of rows) {
            const p = toPlain(r);
            const roleName = String(p.roleName ?? p.role_name ?? '').trim();
            if (roleName) dbRoles.add(roleName);
          }
          if (dbRoles.size > 0) break;
        }
      }
    } else if (typeof lookupDb?.getRepository === 'function') {
      const rolesUsersRepo = lookupDb.getRepository('rolesUsers');
      if (rolesUsersRepo && typeof rolesUsersRepo.find === 'function') {
        for (const uid of userIdCandidates) {
          const rows = await rolesUsersRepo.find({ filter: { userId: uid } });
          if (Array.isArray(rows)) {
            for (const r of rows) {
              const p = toPlain(r);
              const roleName = String(p.roleName ?? p.role_name ?? '').trim();
              if (roleName) dbRoles.add(roleName);
            }
          }
          if (dbRoles.size > 0) break;
        }
      }
    }
  } catch {
    // Fail closed if rolesUsers query errors
  }

  if (dbRoles.size === 0 && typeof lookupDb?.getRepository === 'function') {
    try {
      const usersRepo = lookupDb.getRepository('users');
      if (usersRepo && typeof usersRepo.findOne === 'function') {
        const userRec = await usersRepo.findOne({
          filterByTk: userIdCandidates[userIdCandidates.length - 1],
          appends: ['roles'],
        });
        const plain = toPlain(userRec);
        for (const r of normalizeRoleList(plain.roles)) {
          dbRoles.add(r);
        }
      }
    } catch {
      // Fail closed
    }
  }

  return Array.from(dbRoles);
}

/**
 * Resolves the authenticated actor and canonical DB-backed roles.
 * Strictly Fail-Closed:
 * - Rejects unauthenticated / guest / anonymous sessions with 401.
 * - NEVER reads client-supplied `X-Role`, `ctx.state.currentRole`, or `currentUser.roles`.
 * - Read-only roles (including `mcp_readonly` / `viewer`) may read `intelSignalsList` (200),
 *   while all 4 write actions enforce `INTEL_INTAKE_WRITE_ROLES` and return 403.
 * - Sanitizes display name to guarantee zero PII in persisted `created_by_name`.
 */
async function resolveTrustedIntelActor(
  ctx: ActionContext,
  db: Database,
): Promise<IntelIntakeActor> {
  await hydrateNocoBaseAuthIfNeeded(ctx);

  const user = ctx.state?.currentUser;
  if (!user || typeof user !== 'object') {
    throw new IntelIntakeError('UNAUTHORIZED', 401, '请先登录研发工作台有效账号后再访问洞察情报池');
  }

  const rawId =
    user.id !== undefined && user.id !== null && String(user.id).trim() !== ''
      ? String(user.id).trim()
      : null;
  const rawUsername = String((user as any).username ?? '').trim().toLowerCase();

  if (
    !rawId ||
    GUEST_IDENTIFIERS.has(rawId.toLowerCase()) ||
    GUEST_IDENTIFIERS.has(rawUsername) ||
    (user as any).isGuest === true
  ) {
    throw new IntelIntakeError('UNAUTHORIZED', 401, '访客或匿名会话无权访问洞察情报池');
  }

  const lookupDb = (ctx.db as Database | undefined) ?? db;
  const rawDbRoles = await queryCanonicalDbRoles(lookupDb, rawId);

  const nonGuestRoles = rawDbRoles.filter((r) => !GUEST_IDENTIFIERS.has(r.toLowerCase()));
  if (rawDbRoles.length > 0 && nonGuestRoles.length === 0) {
    throw new IntelIntakeError('UNAUTHORIZED', 401, '访客或匿名角色无权访问洞察情报池');
  }
  if (nonGuestRoles.length === 0) {
    throw new IntelIntakeError(
      'FORBIDDEN',
      403,
      '当前账号未分配有效的研发工作台业务角色（或角色表不可用），拒绝访问',
    );
  }

  const rawDisplayName =
    (typeof user.nickname === 'string' && user.nickname.trim()) ||
    (typeof user.username === 'string' && user.username.trim()) ||
    '';

  const actor: IntelIntakeActor = {
    userId: rawId,
    numericUserId: parseNumericUserId(rawId),
    name: sanitizeIntelActorName(rawDisplayName, rawId, nonGuestRoles),
    roles: nonGuestRoles,
  };
  assertIntelAuthenticated(actor);
  return actor;
}

function handleIntelIntakeActionError(ctx: ActionContext, error: unknown): void {
  if (error instanceof IntelIntakeError) {
    sendError(ctx, error.status, error.code, error.message, error.details);
    return;
  }
  if (isUniqueConstraintError(error)) {
    sendError(ctx, 409, 'DUPLICATE_RECORD', '情报编号或上游唯一标识冲突，请刷新后重试');
    return;
  }
  console.error('[intel-intake] internal action error:', error);
  sendError(ctx, 500, 'INTEL_INTAKE_INTERNAL_ERROR', '洞察情报接入与价值评分服务内部错误');
}

export function createIntelIntakeActions(
  plugin: IntelIntakePluginLike,
  deps?: InsightAdapterDeps,
): Record<IntelIntakeActionName, ResourcerActionHandler> {
  const db = resolvePluginDb(plugin);

  return {
    intelSignalsList: async (ctx, next) => {
      try {
        await resolveTrustedIntelActor(ctx, db);
        const result = await listIntelSignals(db, {
          product_line: getQueryString(ctx, 'product_line') as any,
          source_channel: getQueryString(ctx, 'source_channel') as any,
          category: getQueryString(ctx, 'category') as any,
          status: getQueryString(ctx, 'status') as any,
          q: getQueryString(ctx, 'q'),
          page: parseOptionalInt(getQueryString(ctx, 'page')),
          pageSize: parseOptionalInt(getQueryString(ctx, 'pageSize')),
        });
        sendJson(ctx, result);
      } catch (err) {
        handleIntelIntakeActionError(ctx, err);
      }
      await next();
    },

    intelSignalUpsert: async (ctx, next) => {
      try {
        const actor = await resolveTrustedIntelActor(ctx, db);
        const body = getRequestBody(ctx);
        const queryId = parseOptionalInt(getQueryString(ctx, 'id'));
        const payload =
          queryId !== undefined && body.id === undefined ? { ...body, id: queryId } : body;
        const isCreate = payload.id === undefined || payload.id === null || payload.id === '';
        const record = await upsertIntelSignal(db, payload, actor);
        sendJson(ctx, record, isCreate ? 201 : 200);
      } catch (err) {
        handleIntelIntakeActionError(ctx, err);
      }
      await next();
    },

    intelSignalScore: async (ctx, next) => {
      try {
        const actor = await resolveTrustedIntelActor(ctx, db);
        const body = getRequestBody(ctx);
        const queryId = parseOptionalInt(getQueryString(ctx, 'id'));
        const payload =
          queryId !== undefined && body.id === undefined ? { ...body, id: queryId } : body;
        const updated = await scoreIntelSignal(db, payload, actor);
        sendJson(ctx, updated);
      } catch (err) {
        handleIntelIntakeActionError(ctx, err);
      }
      await next();
    },

    intelSignalConvert: async (ctx, next) => {
      try {
        const actor = await resolveTrustedIntelActor(ctx, db);
        const body = getRequestBody(ctx);
        const queryId = parseOptionalInt(getQueryString(ctx, 'id'));
        const payload =
          queryId !== undefined && body.id === undefined ? { ...body, id: queryId } : body;
        const converted = await convertIntelSignal(db, payload, actor);
        sendJson(ctx, converted);
      } catch (err) {
        handleIntelIntakeActionError(ctx, err);
      }
      await next();
    },

    intelSyncFromInsightCenter: async (ctx, next) => {
      try {
        const actor = await resolveTrustedIntelActor(ctx, db);
        const body = getRequestBody(ctx);
        const limit = parseOptionalInt(getQueryString(ctx, 'limit'));
        const payload = {
          ...body,
          ...(limit !== undefined && body.limit === undefined ? { limit } : {}),
        };
        const result = await syncFromInsightCenter(db, payload as any, actor, deps);
        sendJson(ctx, result);
      } catch (err) {
        handleIntelIntakeActionError(ctx, err);
      }
      await next();
    },
  };
}
