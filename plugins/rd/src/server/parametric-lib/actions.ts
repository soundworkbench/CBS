import { ZodError } from 'zod';
import { getCategoryRegistry } from '../plm/category-registry';
import { adminActions, categoryAdmin, type AdminAction } from './category-admin';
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
import {
  assertParametricAuthenticated,
  assertParametricBatchAuthorized,
  isUniqueConstraintError,
  normalizeRoleList,
  ParametricLibError,
  parseNumericUserId,
  sanitizeParametricActorName,
  toPlain,
  type ParametricLibActor,
} from './errors';
import { lookupExternalCatalogByMpn } from './external-catalog';
import {
  batchAutoParseSapParts,
  getCategoryTemplates,
  getParametricCategoryTree,
  getPartParametricValues,
  savePartParametricValues,
  searchPartsByParams,
} from './parametric-service';
import { parseSapPartText } from './sap-part-auto-parser';
import {
  PARAMETRIC_LIB_RESTRICTED_REST_COLLECTION_NAMES,
  RESTRICTED_REST_COLLECTION_NAMES,
} from './schema';

export {
  PARAMETRIC_LIB_RESTRICTED_REST_COLLECTION_NAMES,
  RESTRICTED_REST_COLLECTION_NAMES,
};

export const PARAMETRIC_LIB_ACTION_NAMES = [
  ...adminActions,
  'parametricCategoryTree',
  'parametricTemplatesList',
  'parametricPartGet',
  'parametricPartSave',
  'parametricPartAutoParse',
  'parametricSearch',
  'parametricBatchAutoParse',
  'parametricExternalLookup',
] as const;

export type ParametricLibActionName = (typeof PARAMETRIC_LIB_ACTION_NAMES)[number];

export type ParametricLibPluginLike = { db: Database } | Database;

const GUEST_IDENTIFIERS = new Set(['anonymous', 'guest']);

function resolvePluginDb(pluginOrDb: ParametricLibPluginLike): Database {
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
    // Fail closed when rolesUsers lookup fails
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
 * Strictly fail-closed:
 * - Rejects unauthenticated / guest / anonymous sessions with 401.
 * - NEVER reads client-supplied `X-Role` header, `ctx.state.currentRole`, or unverified `user.roles`.
 * - Sanitizes actor display name so emails/phones/Feishu IDs are never persisted.
 */
async function resolveTrustedParametricActor(
  ctx: ActionContext,
  db: Database,
): Promise<ParametricLibActor> {
  await hydrateNocoBaseAuthIfNeeded(ctx);

  const user = ctx.state?.currentUser;
  if (!user || typeof user !== 'object') {
    throw new ParametricLibError('UNAUTHORIZED', 401, '请先登录研发工作台有效账号后再执行此操作');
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
    throw new ParametricLibError('UNAUTHORIZED', 401, '访客或匿名会话无权访问参数化规格库');
  }

  const lookupDb = (ctx.db as Database | undefined) ?? db;
  const rawDbRoles = await queryCanonicalDbRoles(lookupDb, rawId);

  const nonGuestRoles = rawDbRoles.filter((r) => !GUEST_IDENTIFIERS.has(r.toLowerCase()));
  if (rawDbRoles.length > 0 && nonGuestRoles.length === 0) {
    throw new ParametricLibError('UNAUTHORIZED', 401, '访客或匿名角色无权访问参数化规格库');
  }
  if (nonGuestRoles.length === 0) {
    throw new ParametricLibError(
      'FORBIDDEN',
      403,
      '当前账号未分配有效的研发工作台业务角色（或角色表不可用），拒绝访问',
    );
  }

  // Zero-PII: NEVER persist raw user.nickname / user.username into actor display name
  const actor: ParametricLibActor = {
    userId: rawId,
    numericUserId: parseNumericUserId(rawId),
    name: sanitizeParametricActorName('', rawId, nonGuestRoles),
    roles: nonGuestRoles,
  };
  assertParametricAuthenticated(actor);
  return actor;
}

function handleParametricActionError(ctx: ActionContext, error: unknown): void {
  if (error instanceof ZodError) {
    sendError(ctx, 400, 'INVALID_CONFIG', '分类或模板输入无效');
    return;
  }
  if (error instanceof ParametricLibError) {
    sendError(ctx, error.status, error.code, error.message, error.details);
    return;
  }
  if (isUniqueConstraintError(error)) {
    sendError(ctx, 409, 'DUPLICATE_RECORD', '分类参数模板或物料参数唯一键冲突，请刷新后重试');
    return;
  }
  console.error('[parametric-lib] internal action error:', error);
  sendError(ctx, 500, 'PARAMETRIC_LIB_INTERNAL_ERROR', 'PLM 分类参数化规格库服务内部错误');
}

export function createParametricLibActions(
  plugin: ParametricLibPluginLike,
): Record<ParametricLibActionName, ResourcerActionHandler> {
  const db = resolvePluginDb(plugin);

  const configure = (action: AdminAction): ResourcerActionHandler => async (ctx, next) => {
    try {
      const actor = await resolveTrustedParametricActor(ctx, db);
      assertParametricBatchAuthorized(actor, '物料分类配置');
      const method = action === 'parametricCategoryList' ? 'GET' : 'POST';
      if (ctx.request.method && ctx.request.method.toUpperCase() !== method) {
        throw new ParametricLibError('METHOD_NOT_ALLOWED', 405, '请求方法无效');
      }
      sendJson(ctx, await categoryAdmin(db, actor, action, getRequestBody(ctx)));
    } catch (error) {
      handleParametricActionError(ctx, error);
    }
    await next();
  };

  return {
    parametricCategoryList: configure('parametricCategoryList'),
    parametricCategoryUpsert: configure('parametricCategoryUpsert'),
    parametricTemplateUpsert: configure('parametricTemplateUpsert'),
    parametricParseRuleTest: configure('parametricParseRuleTest'),
    parametricCategoryReorder: configure('parametricCategoryReorder'),
    parametricCategoryTree: async (ctx, next) => {
      try {
        await resolveTrustedParametricActor(ctx, db);
        const result = await getParametricCategoryTree(db);
        sendJson(ctx, result);
      } catch (err) {
        handleParametricActionError(ctx, err);
      }
      await next();
    },

    parametricTemplatesList: async (ctx, next) => {
      try {
        await resolveTrustedParametricActor(ctx, db);
        const categoryCode = String(
          getQueryString(ctx, 'category_code') ?? getQueryString(ctx, 'categoryCode') ?? '',
        ).trim();
        const templates = await getCategoryTemplates(db, categoryCode);
        sendJson(ctx, { category_code: categoryCode, templates });
      } catch (err) {
        handleParametricActionError(ctx, err);
      }
      await next();
    },

    parametricPartGet: async (ctx, next) => {
      try {
        await resolveTrustedParametricActor(ctx, db);
        const sapCode = String(
          getQueryString(ctx, 'sap_code') ??
            getQueryString(ctx, 'sapCode') ??
            ctx.action?.params?.filterByTk ??
            '',
        ).trim();
        const result = await getPartParametricValues(db, sapCode);
        sendJson(ctx, result);
      } catch (err) {
        handleParametricActionError(ctx, err);
      }
      await next();
    },

    parametricPartSave: async (ctx, next) => {
      try {
        const actor = await resolveTrustedParametricActor(ctx, db);
        const body = getRequestBody(ctx);
        const result = await savePartParametricValues(db, body, actor);
        sendJson(ctx, result);
      } catch (err) {
        handleParametricActionError(ctx, err);
      }
      await next();
    },

    parametricPartAutoParse: async (ctx, next) => {
      try {
        await resolveTrustedParametricActor(ctx, db);
        const body = getRequestBody(ctx);
        const name = String(body.name ?? getQueryString(ctx, 'name') ?? '').trim();
        const spec = String(body.spec ?? getQueryString(ctx, 'spec') ?? '').trim();
        const mpn = String(body.mpn ?? getQueryString(ctx, 'mpn') ?? '').trim();
        const categoryHint = String(
          body.category_hint ?? getQueryString(ctx, 'category_hint') ?? '',
        ).trim();
        if (!name && !mpn && !spec) {
          throw new ParametricLibError('INVALID_INPUT', 400, '请提供物料名称、规格说明或 MPN');
        }
        const parsed = parseSapPartText({
          name: name || mpn || spec,
          spec: spec || undefined,
          mpn: mpn || undefined,
          category_hint: categoryHint || undefined,
        }, await getCategoryRegistry(db));
        sendJson(ctx, parsed);
      } catch (err) {
        handleParametricActionError(ctx, err);
      }
      await next();
    },

    parametricSearch: async (ctx, next) => {
      try {
        await resolveTrustedParametricActor(ctx, db);
        const body = getRequestBody(ctx);
        const payload =
          Object.keys(body).length > 0
            ? body
            : {
                category_code: getQueryString(ctx, 'category_code') ?? '',
                reuse_grade: getQueryString(ctx, 'reuse_grade'),
                lifecycle: getQueryString(ctx, 'lifecycle'),
                keyword: getQueryString(ctx, 'keyword'),
                page: parseOptionalInt(getQueryString(ctx, 'page')),
                pageSize: parseOptionalInt(getQueryString(ctx, 'pageSize')),
              };
        const result = await searchPartsByParams(db, payload);
        sendJson(ctx, result);
      } catch (err) {
        handleParametricActionError(ctx, err);
      }
      await next();
    },

    parametricBatchAutoParse: async (ctx, next) => {
      try {
        const actor = await resolveTrustedParametricActor(ctx, db);
        const body = getRequestBody(ctx);
        const result = await batchAutoParseSapParts(db, body, actor);
        sendJson(ctx, result);
      } catch (err) {
        handleParametricActionError(ctx, err);
      }
      await next();
    },

    parametricExternalLookup: async (ctx, next) => {
      try {
        await resolveTrustedParametricActor(ctx, db);
        const body = getRequestBody(ctx);
        const mpn = String(body.mpn ?? getQueryString(ctx, 'mpn') ?? '').trim();
        const partName = String(
          body.part_name ?? getQueryString(ctx, 'part_name') ?? '',
        ).trim();
        const providerRaw = String(body.provider ?? getQueryString(ctx, 'provider') ?? 'auto').trim();
        const provider =
          providerRaw === 'lcsc' || providerRaw === 'digikey' ? providerRaw : 'auto';
        const result = await lookupExternalCatalogByMpn({
          mpn,
          part_name: partName || undefined,
          provider,
        }, { registry: await getCategoryRegistry(db) });
        sendJson(ctx, result);
      } catch (err) {
        handleParametricActionError(ctx, err);
      }
      await next();
    },
  };
}
