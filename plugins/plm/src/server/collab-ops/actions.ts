import { policyRoles } from '../rbac-policy';
import { listMentionCandidates } from '../access-control/member-service';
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
  createComment,
  deleteComment,
  listComments,
  type CollabActor,
} from './comments-service';
import {
  CollabOpsError,
  isCollabUniqueConstraintError,
  normalizeRoleList,
  resolveSafeAuthorName,
  toPlainRow,
} from './errors';
import { listEscalationLogs, runEscalationScan } from './escalation-service';
import type { FeishuDispatchOptions } from './feishu-dispatch-guard';

export const COLLAB_OPS_ACTION_NAMES = [
  'commentsList',
  'commentsCreate',
  'commentsDelete',
  'escalationScanRun',
  'escalationLogsList',
] as const;

export type CollabOpsActionName = (typeof COLLAB_OPS_ACTION_NAMES)[number];

const GUEST_IDENTIFIERS = new Set(['anonymous', 'guest']);

function extractDb(pluginOrDb: Plugin | { db: Database } | Database): Database {
  if (pluginOrDb && typeof pluginOrDb === 'object' && 'db' in pluginOrDb && pluginOrDb.db) {
    return pluginOrDb.db;
  }
  return pluginOrDb as Database;
}

/**
 * Resolves the authenticated actor and canonical DB-backed roles (fail-closed).
 * NEVER trusts client-supplied `X-Role` headers or unverified `ctx.state.currentRole`,
 * and NEVER falls back to `user.email` for `authorName`.
 */
async function resolveTrustedCollabActor(
  ctx: ActionContext,
  db: Database,
): Promise<CollabActor> {
  await hydrateNocoBaseAuthIfNeeded(ctx);

  const user = ctx.state?.currentUser;
  if (!user || typeof user !== 'object') {
    throw new CollabOpsError('UNAUTHORIZED', 401, '请先登录研发工作台有效账号后再执行此操作');
  }

  const rawId = user.id !== undefined && user.id !== null ? String(user.id).trim() : '';
  const rawUsername = String((user as Record<string, unknown>).username ?? '').trim().toLowerCase();
  if (
    !rawId ||
    GUEST_IDENTIFIERS.has(rawId.toLowerCase()) ||
    GUEST_IDENTIFIERS.has(rawUsername) ||
    (user as Record<string, unknown>).isGuest === true
  ) {
    throw new CollabOpsError('UNAUTHORIZED', 401, '访客或匿名会话无权执行此操作，请先登录');
  }

  const dbRoles = new Set<string>();
  let hasDbRoleSource = false;

  const lookupDb = (ctx.db as Database | undefined) ?? db;
  const userIdCandidates: Array<string | number> = [rawId];
  const numericId = Number(rawId);
  if (Number.isInteger(numericId) && String(numericId) === rawId) {
    userIdCandidates.push(numericId);
  }

  try {
    const rolesUsersCol = lookupDb?.getCollection?.('rolesUsers');
    if (rolesUsersCol?.model && typeof rolesUsersCol.model.findAll === 'function') {
      hasDbRoleSource = true;
      for (const uid of userIdCandidates) {
        const rows = await rolesUsersCol.model.findAll({ where: { userId: uid } });
        for (const r of rows) {
          const p = toPlainRow(r);
          const roleName = String(p.roleName ?? p.role_name ?? '').trim();
          if (roleName) dbRoles.add(roleName);
        }
        if (dbRoles.size > 0) break;
      }
      if (dbRoles.size === 0) {
        for (const uid of userIdCandidates) {
          const rows = await rolesUsersCol.model.findAll({ where: { user_id: uid } });
          for (const r of rows) {
            const p = toPlainRow(r);
            const roleName = String(p.roleName ?? p.role_name ?? '').trim();
            if (roleName) dbRoles.add(roleName);
          }
          if (dbRoles.size > 0) break;
        }
      }
    } else if (typeof lookupDb?.getRepository === 'function') {
      const rolesUsersRepo = lookupDb.getRepository('rolesUsers');
      if (rolesUsersRepo && typeof rolesUsersRepo.find === 'function') {
        hasDbRoleSource = true;
        for (const uid of userIdCandidates) {
          const rows = await rolesUsersRepo.find({ filter: { userId: uid } });
          if (Array.isArray(rows)) {
            for (const r of rows) {
              const p = toPlainRow(r);
              const roleName = String(p.roleName ?? p.role_name ?? '').trim();
              if (roleName) dbRoles.add(roleName);
            }
          }
          if (dbRoles.size > 0) break;
        }
      }
    }
  } catch {
    // Fail closed if DB role query errors
  }

  if (dbRoles.size === 0 && typeof lookupDb?.getRepository === 'function') {
    try {
      const usersRepo = lookupDb.getRepository('users');
      if (usersRepo && typeof usersRepo.findOne === 'function') {
        hasDbRoleSource = true;
        const userRec = await usersRepo.findOne({
          filterByTk: userIdCandidates[userIdCandidates.length - 1],
          appends: ['roles'],
        });
        const plain = toPlainRow(userRec);
        for (const r of normalizeRoleList(plain.roles)) {
          dbRoles.add(r);
        }
      }
    } catch {
      // Fail closed
    }
  }

  const resolvedRoles = (
    hasDbRoleSource ? Array.from(dbRoles) : normalizeRoleList((user as Record<string, unknown>).roles)
  ).filter((r) => !GUEST_IDENTIFIERS.has(r.toLowerCase()));

  return {
    userId: rawId,
    name: resolveSafeAuthorName(user as Record<string, unknown>, rawId),
    roles: resolvedRoles,
  };
}

function assertHasAllowedRole(
  actor: CollabActor,
  allowedRoles: readonly string[],
  actionLabel: string,
): void {
  const allowed = actor.roles.some((r) => allowedRoles.includes(r));
  if (!allowed) {
    throw new CollabOpsError(
      'FORBIDDEN',
      403,
      `当前账号角色无权执行「${actionLabel}」（需具备 ${allowedRoles.join(' / ')} 权限）`,
      { requiredRoles: [...allowedRoles] },
    );
  }
}

function resolveCommentId(ctx: ActionContext, body: Record<string, unknown>): number {
  const fromQuery = parseOptionalInt(getQueryString(ctx, 'id'));
  if (fromQuery !== undefined) return fromQuery;
  const rawBodyId = body.id;
  if (typeof rawBodyId === 'number' && Number.isInteger(rawBodyId)) return rawBodyId;
  if (typeof rawBodyId === 'string') {
    const parsed = Number.parseInt(rawBodyId, 10);
    if (Number.isFinite(parsed)) return parsed;
  }
  return NaN;
}

function handleCollabOpsActionError(ctx: ActionContext, error: unknown): void {
  if (error instanceof CollabOpsError) {
    sendError(ctx, error.status, error.code, error.message, error.details);
    return;
  }
  if (isCollabUniqueConstraintError(error)) {
    sendError(ctx, 409, 'DUPLICATE_RECORD', '记录唯一键冲突，请刷新后重试');
    return;
  }
  console.error('[collab-ops] internal action error:', error);
  sendError(ctx, 500, 'COLLAB_OPS_INTERNAL_ERROR', '协同评论与超期催办服务内部错误');
}

export interface CreateCollabOpsActionsOptions extends FeishuDispatchOptions {
  baseUrl?: string;
}

export function createCollabOpsActions(
  pluginOrDb: Plugin | { db: Database } | Database,
  options: CreateCollabOpsActionsOptions = {},
): Record<CollabOpsActionName, ResourcerActionHandler> {
  const db = extractDb(pluginOrDb);

  return {
    commentsList: async (ctx, next) => {
      try {
        const actor = await resolveTrustedCollabActor(ctx, db);
        const entityType = getQueryString(ctx, 'entityType');
        const result = await listComments(db, {
          entityType,
          entityId: getQueryString(ctx, 'entityId'),
          page: getQueryString(ctx, 'page'),
          pageSize: getQueryString(ctx, 'pageSize'),
        });
        if (entityType === 'review_node' && actor.roles.some(role =>
          ['rd_builder', 'rd_pmo', 'rd_member', 'rd_viewer', 'admin', 'root'].includes(role))) {
          result.mentionCandidates = await listMentionCandidates(db, actor.userId).catch(() => []);
        }
        sendJson(ctx, result);
      } catch (err) {
        handleCollabOpsActionError(ctx, err);
      }
      await next();
    },

    commentsCreate: async (ctx, next) => {
      try {
        const actor = await resolveTrustedCollabActor(ctx, db);
        const body = getRequestBody(ctx);
        const result = await createComment(db, body, actor, options);
        sendJson(ctx, result, 201);
      } catch (err) {
        handleCollabOpsActionError(ctx, err);
      }
      await next();
    },

    commentsDelete: async (ctx, next) => {
      try {
        const actor = await resolveTrustedCollabActor(ctx, db);
        const body = getRequestBody(ctx);
        const commentId = resolveCommentId(ctx, body);
        const result = await deleteComment(db, commentId, actor);
        sendJson(ctx, result);
      } catch (err) {
        handleCollabOpsActionError(ctx, err);
      }
      await next();
    },

    escalationScanRun: async (ctx, next) => {
      try {
        const actor = await resolveTrustedCollabActor(ctx, db);
        assertHasAllowedRole(actor, policyRoles('collab.scan'), '超期与临期催办扫描');
        const body = getRequestBody(ctx);
        const result = await runEscalationScan(db, body, {
          ...options,
          actorName: actor.name,
        });
        sendJson(ctx, result);
      } catch (err) {
        handleCollabOpsActionError(ctx, err);
      }
      await next();
    },

    escalationLogsList: async (ctx, next) => {
      try {
        await resolveTrustedCollabActor(ctx, db);
        const result = await listEscalationLogs(
          db,
          {
            escalationLevel: getQueryString(ctx, 'escalationLevel'),
            deliveryMode: getQueryString(ctx, 'deliveryMode'),
            entityType: getQueryString(ctx, 'entityType'),
            entityId: getQueryString(ctx, 'entityId'),
            q: getQueryString(ctx, 'q'),
            page: getQueryString(ctx, 'page'),
            pageSize: getQueryString(ctx, 'pageSize'),
          },
          { env: options.env },
        );
        sendJson(ctx, result);
      } catch (err) {
        handleCollabOpsActionError(ctx, err);
      }
      await next();
    },
  };
}
