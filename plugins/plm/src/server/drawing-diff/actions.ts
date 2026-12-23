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
import { PlmServiceError } from '../plm/common';
import {
  DRAWING_DIFF_RESTRICTED_REST_COLLECTION_NAMES,
  RESTRICTED_REST_COLLECTION_NAMES,
} from './collections';
import { analyzeDrawingDiff } from './diff-analyzer';
import {
  assertDrawingDiffAuthenticated,
  type DrawingDiffActor,
  DrawingDiffError,
  isUniqueConstraintError,
  normalizeRoleList,
  parseNumericUserId,
  sanitizeDrawingDiffActorName,
  toPlain,
} from './errors';
import {
  convertMarkupToDefect,
  convertMarkupToEcr,
  createDrawingMarkup,
  listDrawingCompareCandidates,
  listDrawingDiffSessions,
  listDrawingMarkups,
  updateDrawingMarkupStatus,
} from './markup-service';
import { loadAndAuthorizeVaultFile } from './vault-access-guard';
import { loadVaultPreviewBytes } from './vault-content-loader';

export { DRAWING_DIFF_RESTRICTED_REST_COLLECTION_NAMES, RESTRICTED_REST_COLLECTION_NAMES };

export const DRAWING_DIFF_ACTION_NAMES = [
  'drawingDiffCandidates',
  'drawingDiffPreview',
  'drawingDiffAnalyze',
  'drawingDiffSessions',
  'drawingMarkupsList',
  'drawingMarkupCreate',
  'drawingMarkupStatusUpdate',
  'drawingMarkupConvertDefect',
  'drawingMarkupConvertEcr',
] as const;

export type DrawingDiffActionName = (typeof DRAWING_DIFF_ACTION_NAMES)[number];

export type DrawingDiffPluginLike = { db: Database } | Database;

const GUEST_IDENTIFIERS = new Set(['anonymous', 'guest']);

function resolvePluginDb(pluginOrDb: DrawingDiffPluginLike): Database {
  if (pluginOrDb && typeof pluginOrDb === 'object' && 'db' in pluginOrDb && pluginOrDb.db) {
    return pluginOrDb.db;
  }
  return pluginOrDb as Database;
}

async function queryCanonicalDbRoles(
  lookupDb: Database,
  userId: string,
): Promise<{ hasDbRoleSource: boolean; roles: string[] }> {
  const dbRoles = new Set<string>();
  let hasDbRoleSource = false;

  const userIdCandidates: Array<string | number> = [userId];
  const numericId = Number(userId);
  if (Number.isInteger(numericId) && String(numericId) === userId) {
    userIdCandidates.push(numericId);
  }

  try {
    const rolesUsersCol = lookupDb?.getCollection?.('rolesUsers');
    if (rolesUsersCol?.model && typeof rolesUsersCol.model.findAll === 'function') {
      hasDbRoleSource = true;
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
        hasDbRoleSource = true;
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
    // Fail closed when rolesUsers lookup throws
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
        const plain = toPlain(userRec);
        for (const r of normalizeRoleList(plain.roles)) {
          dbRoles.add(r);
        }
      }
    } catch {
      // Fail closed
    }
  }

  return { hasDbRoleSource, roles: Array.from(dbRoles) };
}

/**
 * Resolves authenticated actor and canonical DB-backed roles (strictly fail-closed):
 * - Rejects unauthenticated / guest / anonymous sessions with 401.
 * - NEVER reads client-supplied `X-Role`, `ctx.state.currentRole`, or unverified `user.roles`.
 * - Normalizes actor name strictly to canonical role titles / anonymous IDs (zero PII).
 */
async function resolveTrustedDrawingDiffActor(
  ctx: ActionContext,
  db: Database,
): Promise<DrawingDiffActor> {
  await hydrateNocoBaseAuthIfNeeded(ctx);

  const user = ctx.state?.currentUser;
  if (!user || typeof user !== 'object') {
    throw new DrawingDiffError('UNAUTHORIZED', 401, '请先登录研发工作台有效账号后再执行此操作');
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
    throw new DrawingDiffError('UNAUTHORIZED', 401, '访客或匿名会话无权访问 2D/ECAD 图纸比对服务');
  }

  const lookupDb = (ctx.db as Database | undefined) ?? db;
  const { roles: rawDbRoles } = await queryCanonicalDbRoles(lookupDb, rawId);

  const nonGuestRoles = rawDbRoles.filter((r) => !GUEST_IDENTIFIERS.has(r.toLowerCase()));
  if (rawDbRoles.length > 0 && nonGuestRoles.length === 0) {
    throw new DrawingDiffError('UNAUTHORIZED', 401, '访客或匿名角色无权访问 2D/ECAD 图纸比对服务');
  }
  if (nonGuestRoles.length === 0) {
    throw new DrawingDiffError(
      'FORBIDDEN',
      403,
      '当前账号未分配有效的研发工作台业务角色（或角色表不可用），拒绝访问',
    );
  }

  const rawDisplayName =
    (typeof user.nickname === 'string' && user.nickname.trim()) ||
    (typeof user.username === 'string' && user.username.trim()) ||
    '';

  const actor: DrawingDiffActor = {
    userId: rawId,
    numericUserId: parseNumericUserId(rawId),
    name: sanitizeDrawingDiffActorName(rawDisplayName, rawId, nonGuestRoles),
    roles: nonGuestRoles,
  };
  assertDrawingDiffAuthenticated(actor);
  return actor;
}

function handleDrawingDiffActionError(ctx: ActionContext, error: unknown): void {
  if (error instanceof DrawingDiffError || error instanceof PlmServiceError) {
    sendError(ctx, error.status, error.code, error.message, error.details);
    return;
  }
  if (isUniqueConstraintError(error)) {
    sendError(ctx, 409, 'DUPLICATE_RECORD', '审图批注或单据编号发生唯一键冲突，请刷新后重试');
    return;
  }
  console.error('[drawing-diff] internal action error:', error);
  sendError(ctx, 500, 'DRAWING_DIFF_INTERNAL_ERROR', '2D/ECAD 审图比对服务内部错误');
}

export function createDrawingDiffActions(
  plugin: DrawingDiffPluginLike,
): Record<DrawingDiffActionName, ResourcerActionHandler> {
  const db = resolvePluginDb(plugin);

  return {
    drawingDiffCandidates: async (ctx, next) => {
      try {
        const actor = await resolveTrustedDrawingDiffActor(ctx, db);
        const result = await listDrawingCompareCandidates(
          db,
          {
            q: getQueryString(ctx, 'q'),
            drawing_kind: getQueryString(ctx, 'drawing_kind') as any,
            sap_code: getQueryString(ctx, 'sap_code'),
            page: parseOptionalInt(getQueryString(ctx, 'page')),
            pageSize: parseOptionalInt(getQueryString(ctx, 'pageSize')),
            cursor: parseOptionalInt(getQueryString(ctx, 'cursor')),
          },
          actor,
        );
        sendJson(ctx, result);
      } catch (err) {
        handleDrawingDiffActionError(ctx, err);
      }
      await next();
    },

    drawingDiffPreview: async (ctx, next) => {
      try {
        const actor = await resolveTrustedDrawingDiffActor(ctx, db);
        const fileId = parseOptionalInt(getQueryString(ctx, 'file_id') ?? getQueryString(ctx, 'id'));
        if (!fileId || fileId <= 0) {
          throw new DrawingDiffError('INVALID_INPUT', 400, '请提供有效的图档数值 ID（file_id）');
        }
        const file = await loadAndAuthorizeVaultFile(db, fileId, actor);
        const { buffer, contentType, sha256 } = await loadVaultPreviewBytes(db, file);
        ctx.withoutDataWrapping = true;
        ctx.status = 200;
        (ctx as any).type = contentType;
        if (typeof (ctx as any).set === 'function') {
          (ctx as any).set('Content-Type', contentType);
          (ctx as any).set('Cache-Control', 'private, no-store');
          (ctx as any).set('X-Content-Type-Options', 'nosniff');
          (ctx as any).set('Content-Security-Policy', 'sandbox');
          (ctx as any).set('Content-Disposition', 'inline');
          (ctx as any).set('X-PLM-File-SHA256', sha256);
        }
        ctx.body = buffer;
      } catch (err) {
        handleDrawingDiffActionError(ctx, err);
      }
      await next();
    },

    drawingDiffAnalyze: async (ctx, next) => {
      try {
        const actor = await resolveTrustedDrawingDiffActor(ctx, db);
        const body = getRequestBody(ctx);
        const result = await analyzeDrawingDiff(db, body, actor);
        sendJson(ctx, result, result.session ? 201 : 200);
      } catch (err) {
        handleDrawingDiffActionError(ctx, err);
      }
      await next();
    },

    drawingDiffSessions: async (ctx, next) => {
      try {
        const actor = await resolveTrustedDrawingDiffActor(ctx, db);
        const result = await listDrawingDiffSessions(
          db,
          {
            base_file_id: parseOptionalInt(getQueryString(ctx, 'base_file_id')),
            compare_file_id: parseOptionalInt(getQueryString(ctx, 'compare_file_id')),
            drawing_kind: getQueryString(ctx, 'drawing_kind') as any,
            page: parseOptionalInt(getQueryString(ctx, 'page')),
            pageSize: parseOptionalInt(getQueryString(ctx, 'pageSize')),
            cursor: parseOptionalInt(getQueryString(ctx, 'cursor')),
          },
          actor,
        );
        sendJson(ctx, result);
      } catch (err) {
        handleDrawingDiffActionError(ctx, err);
      }
      await next();
    },

    drawingMarkupsList: async (ctx, next) => {
      try {
        const actor = await resolveTrustedDrawingDiffActor(ctx, db);
        const result = await listDrawingMarkups(
          db,
          {
            base_file_id: parseOptionalInt(getQueryString(ctx, 'base_file_id')),
            compare_file_id: parseOptionalInt(getQueryString(ctx, 'compare_file_id')),
            drawing_kind: getQueryString(ctx, 'drawing_kind') as any,
            page_number: parseOptionalInt(getQueryString(ctx, 'page_number')),
            diff_layer: getQueryString(ctx, 'diff_layer') as any,
            severity: getQueryString(ctx, 'severity') as any,
            status: getQueryString(ctx, 'status') as any,
            page: parseOptionalInt(getQueryString(ctx, 'page')),
            pageSize: parseOptionalInt(getQueryString(ctx, 'pageSize')),
            cursor: parseOptionalInt(getQueryString(ctx, 'cursor')),
          },
          actor,
        );
        sendJson(ctx, result);
      } catch (err) {
        handleDrawingDiffActionError(ctx, err);
      }
      await next();
    },

    drawingMarkupCreate: async (ctx, next) => {
      try {
        const actor = await resolveTrustedDrawingDiffActor(ctx, db);
        const body = getRequestBody(ctx);
        const created = await createDrawingMarkup(db, body, actor);
        sendJson(ctx, created, 201);
      } catch (err) {
        handleDrawingDiffActionError(ctx, err);
      }
      await next();
    },

    drawingMarkupStatusUpdate: async (ctx, next) => {
      try {
        const actor = await resolveTrustedDrawingDiffActor(ctx, db);
        const body = getRequestBody(ctx);
        const queryId = parseOptionalInt(getQueryString(ctx, 'id'));
        const payload =
          queryId !== undefined && body.id === undefined ? { ...body, id: queryId } : body;
        const updated = await updateDrawingMarkupStatus(db, payload, actor);
        sendJson(ctx, updated);
      } catch (err) {
        handleDrawingDiffActionError(ctx, err);
      }
      await next();
    },

    drawingMarkupConvertDefect: async (ctx, next) => {
      try {
        const actor = await resolveTrustedDrawingDiffActor(ctx, db);
        const body = getRequestBody(ctx);
        const queryId = parseOptionalInt(getQueryString(ctx, 'id'));
        const payload =
          queryId !== undefined && body.id === undefined ? { ...body, id: queryId } : body;
        const result = await convertMarkupToDefect(db, payload, actor);
        sendJson(ctx, result);
      } catch (err) {
        handleDrawingDiffActionError(ctx, err);
      }
      await next();
    },

    drawingMarkupConvertEcr: async (ctx, next) => {
      try {
        const actor = await resolveTrustedDrawingDiffActor(ctx, db);
        const body = getRequestBody(ctx);
        const queryId = parseOptionalInt(getQueryString(ctx, 'id'));
        const payload =
          queryId !== undefined && body.id === undefined ? { ...body, id: queryId } : body;
        const result = await convertMarkupToEcr(db, payload, actor);
        sendJson(ctx, result);
      } catch (err) {
        handleDrawingDiffActionError(ctx, err);
      }
      await next();
    },
  };
}
