import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import type { LabTestDomain } from '../../shared/dfmea-lab/index';
import {
  getQueryString,
  getRequestBody,
  hydrateNocoBaseAuthIfNeeded,
  sendError,
} from '../auth-helpers';
import {
  parseOptionalBoolean,
  parseOptionalInt,
  sendJson,
  type ResourcerActionHandler,
} from '../plugin-action-helpers';
import {
  DFMEA_LAB_RESTRICTED_REST_COLLECTION_NAMES,
  RESTRICTED_REST_COLLECTION_NAMES,
} from './collections';
import {
  convertDfmeaToIpdTask,
  createDfmeaItem,
  deleteDfmeaItem,
  getDfmeaItem,
  listDfmeaItems,
  listDfmeaProjectOptions,
  updateDfmeaItem,
} from './dfmea-service';
import {
  assertDfmeaReadAuthorized,
  deriveCanonicalRoleLabel,
  DfmeaLabError,
  isUniqueConstraintError,
  normalizeRoleList,
  parseNumericUserId,
  parseSafeBigIntId,
  toPlain,
  type DfmeaLabActor,
} from './errors';
import {
  compareLabMetricsAcrossRevs,
  createLabTestMetric,
  deleteLabTestMetric,
  getLabMetricTemplates,
  getLabTestMetric,
  listLabTestMetrics,
  updateLabTestMetric,
} from './lab-metrics-service';

export { DFMEA_LAB_RESTRICTED_REST_COLLECTION_NAMES, RESTRICTED_REST_COLLECTION_NAMES };

export const DFMEA_LAB_ACTION_NAMES = [
  'dfmeaProjectOptions',
  'dfmeaList',
  'dfmeaGet',
  'dfmeaCreate',
  'dfmeaUpdate',
  'dfmeaDelete',
  'dfmeaConvertToTask',
  'labMetricTemplates',
  'labMetricsList',
  'labMetricGet',
  'labMetricCreate',
  'labMetricUpdate',
  'labMetricDelete',
  'labMetricsCompare',
] as const;

export type DfmeaLabActionName = (typeof DFMEA_LAB_ACTION_NAMES)[number];

export type DfmeaLabPluginLike = { db: Database } | Database;

const GUEST_IDENTIFIERS = new Set(['anonymous', 'guest']);

function resolvePluginDb(pluginOrDb: DfmeaLabPluginLike): Database {
  if (pluginOrDb && typeof pluginOrDb === 'object' && 'db' in pluginOrDb && pluginOrDb.db) {
    return pluginOrDb.db;
  }
  return pluginOrDb as Database;
}

/**
 * Loads canonical roles directly from DB (`rolesUsers` model -> `rolesUsers` repo -> `users` repo).
 * Strictly NEVER reads `X-Role` header, `ctx.state.currentRole`, or unverified `user.roles`.
 * Fail-closed: returns empty array (causing 403) when DB lookup fails or finds no roles.
 */
async function queryCanonicalDbRoles(
  lookupDb: Database,
  userId: string,
): Promise<string[]> {
  const dbRoles = new Set<string>();
  const userIdCandidates: Array<string | number> = [userId];
  const safeNum = parseNumericUserId(userId);
  if (safeNum !== null && String(safeNum) === userId) {
    userIdCandidates.push(safeNum);
  }

  const collectFromRows = (rows: unknown) => {
    if (!Array.isArray(rows)) return;
    for (const r of rows) {
      const p = toPlain(r);
      const roleName = String(p.roleName ?? p.role_name ?? '').trim();
      if (roleName) dbRoles.add(roleName);
    }
  };

  try {
    const rolesUsersCol = lookupDb?.getCollection?.('rolesUsers');
    if (rolesUsersCol?.model && typeof rolesUsersCol.model.findAll === 'function') {
      for (const uid of userIdCandidates) {
        collectFromRows(await rolesUsersCol.model.findAll({ where: { userId: uid } }));
        if (dbRoles.size > 0) break;
      }
      if (dbRoles.size === 0) {
        for (const uid of userIdCandidates) {
          collectFromRows(await rolesUsersCol.model.findAll({ where: { user_id: uid } }));
          if (dbRoles.size > 0) break;
        }
      }
    }
  } catch {
    // Fall through to repository fallback; ultimate empty set fails closed with 403
  }

  if (dbRoles.size === 0 && typeof lookupDb?.getRepository === 'function') {
    try {
      const rolesUsersRepo = lookupDb.getRepository('rolesUsers');
      if (rolesUsersRepo && typeof rolesUsersRepo.find === 'function') {
        for (const uid of userIdCandidates) {
          collectFromRows(await rolesUsersRepo.find({ filter: { userId: uid } }));
          if (dbRoles.size > 0) break;
        }
        if (dbRoles.size === 0) {
          for (const uid of userIdCandidates) {
            collectFromRows(await rolesUsersRepo.find({ filter: { user_id: uid } }));
            if (dbRoles.size > 0) break;
          }
        }
      }
    } catch {
      // Fall through to users repo fallback
    }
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
      // Fail closed with empty role set
    }
  }

  return Array.from(dbRoles);
}

/**
 * DB-backed fail-closed authentication, authorization, and Zero-PII actor resolver.
 * - Rejects unauthenticated / guest / anonymous sessions with 401.
 * - Ignores client-supplied `X-Role`, `ctx.state.currentRole`, and `user.roles`.
 * - Enforces authorized read role matrix (fail-closed 403 on empty/unauthorized roles or DB failure).
 * - Derives `actor.name` STRICTLY from canonical DB roles (never OIDC nickname/username/email).
 */
async function resolveTrustedDfmeaActor(
  ctx: ActionContext,
  db: Database,
): Promise<DfmeaLabActor> {
  await hydrateNocoBaseAuthIfNeeded(ctx);

  const user = ctx.state?.currentUser;
  if (!user || typeof user !== 'object') {
    throw new DfmeaLabError(
      'UNAUTHORIZED',
      401,
      '请先登录研发工作台有效账号后再访问 DFMEA 与型式试验指标库',
    );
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
    throw new DfmeaLabError(
      'UNAUTHORIZED',
      401,
      '访客或匿名会话无权访问 DFMEA 与型式试验指标库',
    );
  }

  const lookupDb = (ctx.db as Database | undefined) ?? db;
  const rawDbRoles = await queryCanonicalDbRoles(lookupDb, rawId);
  const nonGuestRoles = rawDbRoles.filter((r) => !GUEST_IDENTIFIERS.has(r.toLowerCase()));

  if (rawDbRoles.length > 0 && nonGuestRoles.length === 0) {
    throw new DfmeaLabError(
      'UNAUTHORIZED',
      401,
      '访客或匿名角色无权访问 DFMEA 与型式试验指标库',
    );
  }
  if (nonGuestRoles.length === 0) {
    throw new DfmeaLabError(
      'FORBIDDEN',
      403,
      '当前账号未分配有效的研发工作台业务角色（或角色表不可用），拒绝访问',
    );
  }

  const actor: DfmeaLabActor = {
    userId: rawId,
    numericUserId: parseNumericUserId(rawId),
    name: deriveCanonicalRoleLabel(nonGuestRoles),
    roles: nonGuestRoles,
  };
  assertDfmeaReadAuthorized(actor);
  return actor;
}

function handleDfmeaLabActionError(ctx: ActionContext, error: unknown): void {
  if (error instanceof DfmeaLabError) {
    sendError(ctx, error.status, error.code, error.message, error.details);
    return;
  }
  if (isUniqueConstraintError(error)) {
    sendError(ctx, 409, 'DUPLICATE_RECORD', 'DFMEA 或型式试验编号唯一键冲突，请刷新后重试');
    return;
  }
  console.error('[dfmea-lab] internal action error:', error);
  sendError(ctx, 500, 'DFMEA_LAB_INTERNAL_ERROR', 'DFMEA 与型式试验指标库服务内部错误');
}

function resolveOptionalSafeIdParam(
  ctx: ActionContext,
  body?: Record<string, unknown>,
): number | undefined {
  if (body?.id !== undefined && body?.id !== null && body?.id !== '') {
    return parseSafeBigIntId(body.id, 'id');
  }
  const qId = getQueryString(ctx, 'id');
  if (qId !== undefined && qId.trim() !== '') {
    return parseSafeBigIntId(qId, 'id');
  }
  const tk = ctx.action?.params?.filterByTk;
  if (tk !== undefined && tk !== null && String(tk).trim() !== '') {
    return parseSafeBigIntId(tk, 'id');
  }
  return undefined;
}

function parseOptionalSafeQueryBigInt(ctx: ActionContext, key: string): number | undefined {
  const raw = getQueryString(ctx, key);
  if (raw === undefined || raw.trim() === '') return undefined;
  return parseSafeBigIntId(raw, key);
}

export function createDfmeaLabActions(
  plugin: DfmeaLabPluginLike,
): Record<DfmeaLabActionName, ResourcerActionHandler> {
  const db = resolvePluginDb(plugin);

  return {
    dfmeaProjectOptions: async (ctx, next) => {
      try {
        const actor = await resolveTrustedDfmeaActor(ctx, db);
        const projects = await listDfmeaProjectOptions(db, actor);
        sendJson(ctx, { projects });
      } catch (err) {
        handleDfmeaLabActionError(ctx, err);
      }
      await next();
    },

    dfmeaList: async (ctx, next) => {
      try {
        const actor = await resolveTrustedDfmeaActor(ctx, db);
        const result = await listDfmeaItems(
          db,
          {
            q: getQueryString(ctx, 'q'),
            product_sap_code: getQueryString(ctx, 'product_sap_code'),
            project_id: parseOptionalSafeQueryBigInt(ctx, 'project_id'),
            subsystem: getQueryString(ctx, 'subsystem') as any,
            status: getQueryString(ctx, 'status') as any,
            high_risk_only: parseOptionalBoolean(getQueryString(ctx, 'high_risk_only')),
            min_rpn: parseOptionalInt(getQueryString(ctx, 'min_rpn')),
            page: parseOptionalInt(getQueryString(ctx, 'page')),
            pageSize: parseOptionalInt(getQueryString(ctx, 'pageSize')),
          },
          actor,
        );
        sendJson(ctx, result);
      } catch (err) {
        handleDfmeaLabActionError(ctx, err);
      }
      await next();
    },

    dfmeaGet: async (ctx, next) => {
      try {
        const actor = await resolveTrustedDfmeaActor(ctx, db);
        const id = resolveOptionalSafeIdParam(ctx);
        const record = await getDfmeaItem(db, id ?? -1, actor);
        sendJson(ctx, record);
      } catch (err) {
        handleDfmeaLabActionError(ctx, err);
      }
      await next();
    },

    dfmeaCreate: async (ctx, next) => {
      try {
        const actor = await resolveTrustedDfmeaActor(ctx, db);
        const body = getRequestBody(ctx);
        const created = await createDfmeaItem(db, body, actor);
        sendJson(ctx, created, 201);
      } catch (err) {
        handleDfmeaLabActionError(ctx, err);
      }
      await next();
    },

    dfmeaUpdate: async (ctx, next) => {
      try {
        const actor = await resolveTrustedDfmeaActor(ctx, db);
        const body = getRequestBody(ctx);
        const id = resolveOptionalSafeIdParam(ctx, body);
        const payload = id !== undefined && body.id === undefined ? { ...body, id } : body;
        const updated = await updateDfmeaItem(db, payload, actor);
        sendJson(ctx, updated);
      } catch (err) {
        handleDfmeaLabActionError(ctx, err);
      }
      await next();
    },

    dfmeaDelete: async (ctx, next) => {
      try {
        const actor = await resolveTrustedDfmeaActor(ctx, db);
        const body = getRequestBody(ctx);
        const id = resolveOptionalSafeIdParam(ctx, body);
        const queryLock = parseOptionalInt(getQueryString(ctx, 'expected_lock_version'));
        const payload = {
          ...body,
          ...(id !== undefined && body.id === undefined ? { id } : {}),
          ...(queryLock !== undefined && body.expected_lock_version === undefined
            ? { expected_lock_version: queryLock }
            : {}),
        };
        const result = await deleteDfmeaItem(db, payload, actor);
        sendJson(ctx, result);
      } catch (err) {
        handleDfmeaLabActionError(ctx, err);
      }
      await next();
    },

    dfmeaConvertToTask: async (ctx, next) => {
      try {
        const actor = await resolveTrustedDfmeaActor(ctx, db);
        const body = getRequestBody(ctx);
        const id = resolveOptionalSafeIdParam(ctx, body);
        const payload = id !== undefined && body.id === undefined ? { ...body, id } : body;
        const result = await convertDfmeaToIpdTask(db, payload, actor);
        sendJson(ctx, result, 201);
      } catch (err) {
        handleDfmeaLabActionError(ctx, err);
      }
      await next();
    },

    labMetricTemplates: async (ctx, next) => {
      try {
        await resolveTrustedDfmeaActor(ctx, db);
        const domain = getQueryString(ctx, 'test_domain') as LabTestDomain | undefined;
        const templates = getLabMetricTemplates(domain || undefined);
        sendJson(ctx, { templates });
      } catch (err) {
        handleDfmeaLabActionError(ctx, err);
      }
      await next();
    },

    labMetricsList: async (ctx, next) => {
      try {
        const actor = await resolveTrustedDfmeaActor(ctx, db);
        const result = await listLabTestMetrics(
          db,
          {
            q: getQueryString(ctx, 'q'),
            product_sap_code: getQueryString(ctx, 'product_sap_code'),
            project_id: parseOptionalSafeQueryBigInt(ctx, 'project_id'),
            test_domain: getQueryString(ctx, 'test_domain') as any,
            test_standard: getQueryString(ctx, 'test_standard'),
            hw_rev: getQueryString(ctx, 'hw_rev'),
            overall_result: getQueryString(ctx, 'overall_result') as any,
            page: parseOptionalInt(getQueryString(ctx, 'page')),
            pageSize: parseOptionalInt(getQueryString(ctx, 'pageSize')),
          },
          actor,
        );
        sendJson(ctx, result);
      } catch (err) {
        handleDfmeaLabActionError(ctx, err);
      }
      await next();
    },

    labMetricGet: async (ctx, next) => {
      try {
        const actor = await resolveTrustedDfmeaActor(ctx, db);
        const id = resolveOptionalSafeIdParam(ctx);
        const record = await getLabTestMetric(db, id ?? -1, actor);
        sendJson(ctx, record);
      } catch (err) {
        handleDfmeaLabActionError(ctx, err);
      }
      await next();
    },

    labMetricCreate: async (ctx, next) => {
      try {
        const actor = await resolveTrustedDfmeaActor(ctx, db);
        const body = getRequestBody(ctx);
        const created = await createLabTestMetric(db, body, actor);
        sendJson(ctx, created, 201);
      } catch (err) {
        handleDfmeaLabActionError(ctx, err);
      }
      await next();
    },

    labMetricUpdate: async (ctx, next) => {
      try {
        const actor = await resolveTrustedDfmeaActor(ctx, db);
        const body = getRequestBody(ctx);
        const id = resolveOptionalSafeIdParam(ctx, body);
        const payload = id !== undefined && body.id === undefined ? { ...body, id } : body;
        const updated = await updateLabTestMetric(db, payload, actor);
        sendJson(ctx, updated);
      } catch (err) {
        handleDfmeaLabActionError(ctx, err);
      }
      await next();
    },

    labMetricDelete: async (ctx, next) => {
      try {
        const actor = await resolveTrustedDfmeaActor(ctx, db);
        const body = getRequestBody(ctx);
        const id = resolveOptionalSafeIdParam(ctx, body);
        const queryLock = parseOptionalInt(getQueryString(ctx, 'expected_lock_version'));
        const payload = {
          ...body,
          ...(id !== undefined && body.id === undefined ? { id } : {}),
          ...(queryLock !== undefined && body.expected_lock_version === undefined
            ? { expected_lock_version: queryLock }
            : {}),
        };
        const result = await deleteLabTestMetric(db, payload, actor);
        sendJson(ctx, result);
      } catch (err) {
        handleDfmeaLabActionError(ctx, err);
      }
      await next();
    },

    labMetricsCompare: async (ctx, next) => {
      try {
        const actor = await resolveTrustedDfmeaActor(ctx, db);
        const productSap = String(
          getQueryString(ctx, 'product_sap_code') ??
            getQueryString(ctx, 'productSapCode') ??
            '',
        ).trim();
        const domain = getQueryString(ctx, 'test_domain') as LabTestDomain | undefined;
        const rawRevs = getQueryString(ctx, 'hw_revs');
        const hwRevs = rawRevs
          ? rawRevs
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : undefined;
        const result = await compareLabMetricsAcrossRevs(
          db,
          {
            product_sap_code: productSap,
            test_domain: domain || undefined,
            hw_revs: hwRevs,
          },
          actor,
        );
        sendJson(ctx, result);
      } catch (err) {
        handleDfmeaLabActionError(ctx, err);
      }
      await next();
    },
  };
}
