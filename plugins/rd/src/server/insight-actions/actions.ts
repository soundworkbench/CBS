import type { Database } from '@nocobase/database';
import type { ActionContext, Plugin } from '@nocobase/server';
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
import {
  INSIGHT_ACTIONS_RESTRICTED_REST_COLLECTION_NAMES,
  RESTRICTED_REST_COLLECTION_NAMES,
} from './collections';
import {
  adoptAndConvertRecommendation,
  dismissRecommendation,
  reopenRecommendation,
  snoozeRecommendation,
} from './conversion-service';
import { getInsightSyncStatus, type DataApiClientDeps } from './data-api-client';
import {
  assertAllowedInsightSection,
  assertInsightReadAuthorized,
  InsightActionsError,
  isUniqueConstraintError,
  normalizeRoleList,
  parseNumericUserId,
  resolveCanonicalRoleTitle,
  toPlainRow,
  type InsightActionsActor,
} from './errors';
import {
  generateRecommendations,
  getRecommendationStats,
  listRecommendations,
} from './recommendation-engine';

export {
  INSIGHT_ACTIONS_RESTRICTED_REST_COLLECTION_NAMES,
  RESTRICTED_REST_COLLECTION_NAMES,
};

export const INSIGHT_ACTIONS_ACTION_NAMES = [
  'insightRecsList',
  'insightRecStats',
  'insightSyncStatus',
  'insightRecsGenerate',
  'insightRecAdoptConvert',
  'insightRecSnooze',
  'insightRecDismiss',
  'insightRecReopen',
] as const;

export type InsightActionsActionName = (typeof INSIGHT_ACTIONS_ACTION_NAMES)[number];

export type InsightActionsPluginLike = Plugin | { db: Database } | Database;

const GUEST_IDENTIFIERS = new Set(['anonymous', 'guest']);

function extractDb(pluginOrDb: InsightActionsPluginLike): Database {
  if (pluginOrDb && typeof pluginOrDb === 'object' && 'db' in pluginOrDb && pluginOrDb.db) {
    return pluginOrDb.db;
  }
  return pluginOrDb as Database;
}

/**
 * Strictly DB-only fail-closed actor & role resolver.
 * - Rejects unauthenticated / guest / anonymous sessions with 401.
 * - NEVER trusts client-supplied `X-Role`, `ctx.state.currentRole`, or session `currentUser.roles`.
 * - Resolves canonical roles ONLY from DB (`rolesUsers` association, `users` fallback).
 * - Derives `actor.name` purely from canonical DB role titles (ZERO OIDC nickname/username PII).
 */
export async function resolveTrustedInsightActionsActor(
  ctx: ActionContext,
  db: Database,
): Promise<InsightActionsActor> {
  await hydrateNocoBaseAuthIfNeeded(ctx);

  const user = ctx.state?.currentUser;
  if (!user || typeof user !== 'object') {
    throw new InsightActionsError(
      'UNAUTHORIZED',
      401,
      '请先登录研发工作台有效内部账号后再访问洞察行动建议',
    );
  }

  const rawId = user.id !== undefined && user.id !== null ? String(user.id).trim() : '';
  const rawUsername = String((user as Record<string, unknown>).username ?? '')
    .trim()
    .toLowerCase();

  if (
    !rawId ||
    GUEST_IDENTIFIERS.has(rawId.toLowerCase()) ||
    GUEST_IDENTIFIERS.has(rawUsername) ||
    (user as Record<string, unknown>).isGuest === true
  ) {
    throw new InsightActionsError(
      'UNAUTHORIZED',
      401,
      '访客或匿名会话无权访问研发洞察行动建议，请先登录内部账号',
    );
  }

  const dbRoles = new Set<string>();

  const numericUserId = parseNumericUserId(rawId);
  const userIdCandidates = numericUserId === null ? [rawId] : [numericUserId, rawId];

  const collectRoleRows = (rows: unknown): void => {
    if (!Array.isArray(rows)) return;
    for (const r of rows) {
      const p = toPlainRow(r);
      const roleName = String(p.roleName ?? p.role_name ?? p.name ?? '').trim();
      if (roleName) dbRoles.add(roleName);
    }
  };

  try {
    const rolesUsersCol = db?.getCollection?.('rolesUsers');
    if (rolesUsersCol?.model && typeof rolesUsersCol.model.findAll === 'function') {
      for (const uid of userIdCandidates) {
        const rows = await rolesUsersCol.model.findAll({ where: { userId: uid } });
        collectRoleRows(rows);
        if (dbRoles.size > 0) break;
      }
    } else if (typeof db?.getRepository === 'function') {
      const rolesUsersRepo = db.getRepository('rolesUsers');
      if (rolesUsersRepo && typeof rolesUsersRepo.find === 'function') {
        for (const uid of userIdCandidates) {
          const rows = await rolesUsersRepo.find({ filter: { userId: uid } });
          collectRoleRows(rows);
          if (dbRoles.size > 0) break;
        }
      }
    }
  } catch {
    throw new InsightActionsError('ROLE_LOOKUP_FAILED', 503, '暂时无法核验数据库角色');
  }

  if (dbRoles.size === 0) {
    try {
      const usersRepo =
        typeof db?.getRepository === 'function' ? db.getRepository('users') : null;
      if (usersRepo && typeof usersRepo.findOne === 'function') {
        for (const uid of userIdCandidates) {
          const rec = await usersRepo.findOne({ filterByTk: uid, appends: ['roles'] });
          if (rec) {
            const plain = toPlainRow(rec);
            for (const r of normalizeRoleList(plain.roles)) dbRoles.add(r);
            if (dbRoles.size > 0) break;
          }
        }
      } else {
        const usersCol = db?.getCollection?.('users');
        if (usersCol?.model && typeof usersCol.model.findOne === 'function') {
          for (const uid of userIdCandidates) {
            const rec = await usersCol.model.findOne({ where: { id: uid } });
            if (rec) {
              const plain = toPlainRow(rec);
              for (const r of normalizeRoleList(plain.roles)) dbRoles.add(r);
              if (dbRoles.size > 0) break;
            }
          }
        }
      }
    } catch {
      throw new InsightActionsError('ROLE_LOOKUP_FAILED', 503, '暂时无法核验数据库角色');
    }
  }

  const allDbRoles = Array.from(dbRoles);
  const nonGuestRoles = allDbRoles.filter((r) => !GUEST_IDENTIFIERS.has(r.toLowerCase()));
  if (allDbRoles.length > 0 && nonGuestRoles.length === 0) {
    throw new InsightActionsError(
      'UNAUTHORIZED',
      401,
      '访客或匿名角色无权访问研发洞察行动建议',
    );
  }

  const actor: InsightActionsActor = {
    userId: rawId,
    numericUserId,
    name: resolveCanonicalRoleTitle(nonGuestRoles),
    roles: nonGuestRoles,
    rolesVerifiedFromDb: true,
  };
  assertInsightReadAuthorized(actor);
  return actor;
}

function handleInsightActionsError(ctx: ActionContext, error: unknown): void {
  if (error instanceof InsightActionsError) {
    sendError(ctx, error.status, error.code, error.message, error.details);
    return;
  }
  if (isUniqueConstraintError(error)) {
    sendError(ctx, 409, 'DUPLICATE_RECORD', '建议编号或幂等去重键冲突，请刷新后重试');
    return;
  }
  console.error('[insight-actions] internal action error');
  sendError(ctx, 500, 'INSIGHT_ACTIONS_INTERNAL_ERROR', '研发洞察行动建议引擎内部错误');
}

export function createInsightActionsActions(
  plugin: InsightActionsPluginLike,
  deps?: DataApiClientDeps,
): Record<InsightActionsActionName, ResourcerActionHandler> {
  const db = extractDb(plugin);

  return {
    insightRecsList: async (ctx, next) => {
      try {
        await resolveTrustedInsightActionsActor(ctx, db);
        const result = await listRecommendations(db, {
          rec_type: getQueryString(ctx, 'rec_type') as any,
          status: getQueryString(ctx, 'status') as any,
          priority: getQueryString(ctx, 'priority') as any,
          product_line: getQueryString(ctx, 'product_line') as any,
          q: getQueryString(ctx, 'q'),
          page: parseOptionalInt(getQueryString(ctx, 'page')),
          pageSize: parseOptionalInt(getQueryString(ctx, 'pageSize')),
        });
        sendJson(ctx, result);
      } catch (err) {
        handleInsightActionsError(ctx, err);
      }
      await next();
    },

    insightRecStats: async (ctx, next) => {
      try {
        await resolveTrustedInsightActionsActor(ctx, db);
        const result = await getRecommendationStats(db);
        sendJson(ctx, result);
      } catch (err) {
        handleInsightActionsError(ctx, err);
      }
      await next();
    },

    insightSyncStatus: async (ctx, next) => {
      try {
        await resolveTrustedInsightActionsActor(ctx, db);
        const result = await getInsightSyncStatus(db, deps);
        sendJson(ctx, result);
      } catch (err) {
        handleInsightActionsError(ctx, err);
      }
      await next();
    },

    insightRecsGenerate: async (ctx, next) => {
      try {
        const actor = await resolveTrustedInsightActionsActor(ctx, db);
        const body = getRequestBody(ctx);
        if (body.sections !== undefined && !Array.isArray(body.sections)) {
          throw new InsightActionsError('INVALID_SCAN_INPUT', 400, 'sections 必须为栏目数组');
        }
        const sections = body.sections?.map(assertAllowedInsightSection);
        const maxPages = body.maxPages;
        if (maxPages !== undefined && (typeof maxPages !== 'number' ||
            !Number.isInteger(maxPages) || maxPages < 1 || maxPages > 5)) {
          throw new InsightActionsError('INVALID_SCAN_INPUT', 400, 'maxPages 必须为 1 至 5 的整数');
        }
        const result = await generateRecommendations(db, { sections, maxPages }, actor, deps);
        sendJson(ctx, result);
      } catch (err) {
        handleInsightActionsError(ctx, err);
      }
      await next();
    },

    insightRecAdoptConvert: async (ctx, next) => {
      try {
        const actor = await resolveTrustedInsightActionsActor(ctx, db);
        const body = getRequestBody(ctx);
        const queryId = parseOptionalInt(getQueryString(ctx, 'id'));
        const payload =
          queryId !== undefined && body.id === undefined ? { ...body, id: queryId } : body;
        const result = await adoptAndConvertRecommendation(db, payload, actor);
        sendJson(ctx, result);
      } catch (err) {
        handleInsightActionsError(ctx, err);
      }
      await next();
    },

    insightRecSnooze: async (ctx, next) => {
      try {
        const actor = await resolveTrustedInsightActionsActor(ctx, db);
        const body = getRequestBody(ctx);
        const queryId = parseOptionalInt(getQueryString(ctx, 'id'));
        const payload =
          queryId !== undefined && body.id === undefined ? { ...body, id: queryId } : body;
        const result = await snoozeRecommendation(db, payload, actor);
        sendJson(ctx, result);
      } catch (err) {
        handleInsightActionsError(ctx, err);
      }
      await next();
    },

    insightRecDismiss: async (ctx, next) => {
      try {
        const actor = await resolveTrustedInsightActionsActor(ctx, db);
        const body = getRequestBody(ctx);
        const queryId = parseOptionalInt(getQueryString(ctx, 'id'));
        const payload =
          queryId !== undefined && body.id === undefined ? { ...body, id: queryId } : body;
        const result = await dismissRecommendation(db, payload, actor);
        sendJson(ctx, result);
      } catch (err) {
        handleInsightActionsError(ctx, err);
      }
      await next();
    },

    insightRecReopen: async (ctx, next) => {
      try {
        const actor = await resolveTrustedInsightActionsActor(ctx, db);
        const body = getRequestBody(ctx);
        const queryId = parseOptionalInt(getQueryString(ctx, 'id'));
        const payload =
          queryId !== undefined && body.id === undefined ? { ...body, id: queryId } : body;
        const result = await reopenRecommendation(db, payload, actor);
        sendJson(ctx, result);
      } catch (err) {
        handleInsightActionsError(ctx, err);
      }
      await next();
    },
  };
}
