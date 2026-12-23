import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import {
  ECN_DISPOSITION_WRITE_ROLES,
  ECN_MASS_REPLACE_EXEC_ROLES,
  type DispositionStatus,
  type MassReplaceStatus,
} from '../../shared/ecn-impact/index';
import {
  getQueryString,
  getRequestBody,
  hydrateNocoBaseAuthIfNeeded,
  sendError,
  type WorkbenchActor,
} from '../auth-helpers';
import {
  parseOptionalInt,
  sendJson,
  type ResourcerActionHandler,
} from '../plugin-action-helpers';
import { ECN_IMPACT_RESTRICTED_REST_COLLECTION_NAMES } from './collections';
import {
  deleteEcnDisposition,
  executeMassReplace,
  listEcnDispositions,
  listMassReplaceJobs,
  runMassReplacePreview,
  upsertEcnDisposition,
} from './disposition-mass-service';
import {
  EcnImpactServiceError,
  isUniqueConstraintError,
  sanitizeEcnImpactActorName,
  toPlain,
} from './errors';
import { analyzePartChangeImpact } from './impact-analyzer';

export { ECN_IMPACT_RESTRICTED_REST_COLLECTION_NAMES };

export const ECN_IMPACT_ACTION_NAMES = [
  'ecnImpactAnalyze',
  'ecnDispositionsList',
  'ecnDispositionUpsert',
  'ecnDispositionDelete',
  'ecnMassReplacePreview',
  'ecnMassReplaceExecute',
  'ecnMassReplaceJobsList',
] as const;

export type EcnImpactPluginLike = { db: Database } | Database;

function resolveDb(pluginOrDb: EcnImpactPluginLike): Database {
  if (pluginOrDb && typeof pluginOrDb === 'object' && 'db' in pluginOrDb && pluginOrDb.db) {
    return pluginOrDb.db;
  }
  return pluginOrDb as Database;
}

/**
 * Strictly loads canonical user roles from DB (`rolesUsers` collection -> `rolesUsers` repo -> `users` repo).
 * NEVER trusts client-supplied `X-Role` headers or unverified `ctx.state.currentRole`.
 */
async function lookupCanonicalDbRoles(db: Database, userId: string): Promise<string[]> {
  const roles = new Set<string>();
  const numericId = /^\d+$/.test(userId) ? Number.parseInt(userId, 10) : null;

  try {
    const rolesUsersCol = db.getCollection('rolesUsers');
    if (rolesUsersCol?.model) {
      let rows = await rolesUsersCol.model.findAll({ where: { userId } });
      if (rows.length === 0 && numericId !== null) {
        rows = await rolesUsersCol.model.findAll({ where: { userId: numericId } });
      }
      for (const row of rows) {
        const plain = toPlain(row);
        const name = String(plain.roleName ?? plain.role_name ?? '').trim();
        if (name) roles.add(name);
      }
      if (roles.size > 0) return Array.from(roles);
    }
  } catch {
    // Fall through to repository fallback
  }

  try {
    if (typeof db.getRepository === 'function') {
      const repo = db.getRepository('rolesUsers');
      let rows = (await repo?.find?.({ filter: { userId } })) ?? [];
      if (rows.length === 0 && numericId !== null) {
        rows = (await repo?.find?.({ filter: { userId: numericId } })) ?? [];
      }
      for (const row of rows) {
        const plain = toPlain(row);
        const name = String(plain.roleName ?? plain.role_name ?? '').trim();
        if (name) roles.add(name);
      }
      if (roles.size > 0) return Array.from(roles);
    }
  } catch {
    // Fall through to users repo fallback
  }

  try {
    if (typeof db.getRepository === 'function') {
      const usersRepo = db.getRepository('users');
      const userRec = await usersRepo?.findOne?.({
        filterByTk: numericId ?? userId,
        appends: ['roles'],
      });
      const plain = toPlain(userRec);
      if (Array.isArray(plain.roles)) {
        for (const r of plain.roles) {
          const name =
            typeof r === 'string' ? r.trim() : typeof r?.name === 'string' ? r.name.trim() : '';
          if (name) roles.add(name);
        }
      }
    }
  } catch {
    // Fail closed with empty role set
  }

  return Array.from(roles);
}

async function requireAuthenticatedActor(
  ctx: ActionContext,
  db: Database,
): Promise<{ actor: WorkbenchActor; roles: string[] }> {
  await hydrateNocoBaseAuthIfNeeded(ctx);
  const user = ctx.state?.currentUser;
  const userId =
    user && user.id !== undefined && user.id !== null && String(user.id).trim() !== ''
      ? String(user.id).trim()
      : null;

  if (!userId) {
    throw new EcnImpactServiceError(
      'UNAUTHENTICATED',
      401,
      '请先登录研发工作台后再访问工程变更影响分析与批量替料服务',
    );
  }

  // Strictly resolve canonical roles from DB; NEVER trust X-Role header or unverified state
  const dbRoles = await lookupCanonicalDbRoles(db, userId);

  // P1-9: Strictly derive audit display name from canonical DB roles ONLY (zero raw nickname/username PII)
  const safeName = sanitizeEcnImpactActorName(null, dbRoles);

  return {
    actor: { userId, name: safeName },
    roles: dbRoles,
  };
}

function assertHasRole(
  roles: readonly string[],
  allowed: readonly string[],
  message: string,
): void {
  const ok = roles.some((role) => allowed.includes(role));
  if (!ok) {
    throw new EcnImpactServiceError('FORBIDDEN', 403, message, {
      requiredRoles: allowed,
    });
  }
}

function resolveIntParam(ctx: ActionContext, body: Record<string, unknown>, key: string): number {
  const fromQuery = parseOptionalInt(getQueryString(ctx, key));
  if (fromQuery !== undefined) return fromQuery;
  const raw = body[key];
  if (typeof raw === 'number' && Number.isInteger(raw)) return raw;
  if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) {
    return Number.parseInt(raw.trim(), 10);
  }
  return Number.NaN;
}

function handleEcnImpactError(ctx: ActionContext, error: unknown): void {
  if (error instanceof EcnImpactServiceError) {
    sendError(ctx, error.status, error.code, error.message, error.details);
    return;
  }
  if (isUniqueConstraintError(error)) {
    sendError(ctx, 409, 'DUPLICATE_RECORD', '该 ECN 处置或批量替料作业记录已存在，请刷新后重试');
    return;
  }
  const message = error instanceof Error ? error.message : '工程变更影响分析与批量替料服务内部错误';
  sendError(ctx, 500, 'ECN_IMPACT_INTERNAL_ERROR', message);
}

/**
 * Factory for ECN Impact Analysis, 4-Quadrant Inventory Dispositions & Cross-Product Mass Replace actions.
 * Enforces DB-backed fail-closed 401/RBAC auth across all 7 endpoints.
 */
export function createEcnImpactActions(
  plugin: EcnImpactPluginLike,
): Record<string, ResourcerActionHandler> {
  const db = resolveDb(plugin);

  return {
    ecnImpactAnalyze: async (ctx, next) => {
      try {
        await requireAuthenticatedActor(ctx, db);
        const body = getRequestBody(ctx);
        const partSapCode =
          getQueryString(ctx, 'part_sap_code') ??
          getQueryString(ctx, 'partSapCode') ??
          (typeof body.part_sap_code === 'string' ? body.part_sap_code : undefined) ??
          (typeof body.partSapCode === 'string' ? body.partSapCode : undefined);
        const maxDepth =
          parseOptionalInt(getQueryString(ctx, 'max_depth')) ??
          parseOptionalInt(getQueryString(ctx, 'maxDepth')) ??
          (typeof body.max_depth === 'number' ? body.max_depth : undefined) ??
          (typeof body.maxDepth === 'number' ? body.maxDepth : undefined);

        const result = await analyzePartChangeImpact(db, {
          part_sap_code: partSapCode,
          max_depth: maxDepth,
        });
        sendJson(ctx, result);
      } catch (err) {
        handleEcnImpactError(ctx, err);
      }
      await next();
    },

    ecnDispositionsList: async (ctx, next) => {
      try {
        await requireAuthenticatedActor(ctx, db);
        const result = await listEcnDispositions(db, {
          ecn_no: getQueryString(ctx, 'ecn_no') ?? getQueryString(ctx, 'ecnNo'),
          ecn_id:
            parseOptionalInt(getQueryString(ctx, 'ecn_id')) ??
            parseOptionalInt(getQueryString(ctx, 'ecnId')),
          affected_part_sap_code:
            getQueryString(ctx, 'affected_part_sap_code') ??
            getQueryString(ctx, 'affectedPartSapCode'),
          affected_parent_sap_code:
            getQueryString(ctx, 'affected_parent_sap_code') ??
            getQueryString(ctx, 'affectedParentSapCode'),
          status: getQueryString(ctx, 'status') as DispositionStatus | undefined,
        });
        sendJson(ctx, result);
      } catch (err) {
        handleEcnImpactError(ctx, err);
      }
      await next();
    },

    ecnDispositionUpsert: async (ctx, next) => {
      try {
        const { actor, roles } = await requireAuthenticatedActor(ctx, db);
        assertHasRole(
          roles,
          ECN_DISPOSITION_WRITE_ROLES,
          '当前角色无权维护 ECN 四象限库存处置记录，请联系研发/PLM 管理员授权',
        );
        const result = await upsertEcnDisposition(db, getRequestBody(ctx), actor, roles);
        sendJson(ctx, result, result.created ? 201 : 200);
      } catch (err) {
        handleEcnImpactError(ctx, err);
      }
      await next();
    },

    ecnDispositionDelete: async (ctx, next) => {
      try {
        const { roles } = await requireAuthenticatedActor(ctx, db);
        assertHasRole(
          roles,
          ECN_DISPOSITION_WRITE_ROLES,
          '当前角色无权删除 ECN 四象限库存处置记录',
        );
        const body = getRequestBody(ctx);
        const id = resolveIntParam(ctx, body, 'id');
        const expectedLockVersion =
          parseOptionalInt(getQueryString(ctx, 'expected_lock_version')) ??
          (typeof body.expected_lock_version === 'number'
            ? body.expected_lock_version
            : undefined);
        const result = await deleteEcnDisposition(db, {
          id,
          expected_lock_version: expectedLockVersion,
        });
        sendJson(ctx, result);
      } catch (err) {
        handleEcnImpactError(ctx, err);
      }
      await next();
    },

    ecnMassReplacePreview: async (ctx, next) => {
      try {
        const { actor, roles } = await requireAuthenticatedActor(ctx, db);
        assertHasRole(
          roles,
          ECN_DISPOSITION_WRITE_ROLES,
          '当前角色无权预演跨整机批量替料变更',
        );
        const result = await runMassReplacePreview(db, getRequestBody(ctx), actor, roles);
        sendJson(ctx, result, 201);
      } catch (err) {
        handleEcnImpactError(ctx, err);
      }
      await next();
    },

    ecnMassReplaceExecute: async (ctx, next) => {
      try {
        const { actor, roles } = await requireAuthenticatedActor(ctx, db);
        assertHasRole(
          roles,
          ECN_MASS_REPLACE_EXEC_ROLES,
          '执行跨整机批量替料仅限 rd_builder / admin / plm_admin 角色操作',
        );
        const result = await executeMassReplace(db, getRequestBody(ctx), actor, roles);
        sendJson(ctx, result, 201);
      } catch (err) {
        handleEcnImpactError(ctx, err);
      }
      await next();
    },

    ecnMassReplaceJobsList: async (ctx, next) => {
      try {
        await requireAuthenticatedActor(ctx, db);
        const result = await listMassReplaceJobs(db, {
          ecn_no: getQueryString(ctx, 'ecn_no') ?? getQueryString(ctx, 'ecnNo'),
          old_sap_code:
            getQueryString(ctx, 'old_sap_code') ?? getQueryString(ctx, 'oldSapCode'),
          new_sap_code:
            getQueryString(ctx, 'new_sap_code') ?? getQueryString(ctx, 'newSapCode'),
          status: getQueryString(ctx, 'status') as MassReplaceStatus | undefined,
          limit: parseOptionalInt(getQueryString(ctx, 'limit')),
          offset: parseOptionalInt(getQueryString(ctx, 'offset')),
        });
        sendJson(ctx, result);
      } catch (err) {
        handleEcnImpactError(ctx, err);
      }
      await next();
    },
  };
}
