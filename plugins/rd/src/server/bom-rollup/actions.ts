import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import {
  BOM_ROLLUP_COST_ADMIN_ROLES,
  type CostTier,
} from '../../shared/bom-rollup/index';
import {
  getQueryString,
  getRequestBody,
  hydrateNocoBaseAuthIfNeeded,
  sendError,
  type WorkbenchActor,
} from '../auth-helpers';
import {
  parseOptionalBoolean,
  parseOptionalInt,
  sendJson,
  type ResourcerActionHandler,
} from '../plugin-action-helpers';
import {
  calculateBomRollup,
  listBomCostTargets,
  listPartTargetCosts,
  upsertBomCostTarget,
  upsertPartTargetCost,
} from './bom-rollup-service';
import { BOM_ROLLUP_RESTRICTED_REST_COLLECTION_NAMES } from './collections';
import {
  BomRollupServiceError,
  isSerializationConflictError,
  isUniqueConstraintError,
  sanitizeBomRollupActorName,
} from './errors';
import { toPlain } from './schemas';

export { BOM_ROLLUP_RESTRICTED_REST_COLLECTION_NAMES };

export const BOM_ROLLUP_ACTION_NAMES = [
  'bomRollupCalculate',
  'bomRollupSnapshotSave',
  'bomCostTargetsList',
  'bomCostTargetUpsert',
  'partTargetCostsList',
  'partTargetCostUpsert',
] as const;

export type BomRollupPluginLike = { db: Database } | Database;

function resolveDb(pluginOrDb: BomRollupPluginLike): Database {
  if (pluginOrDb && typeof pluginOrDb === 'object' && 'db' in pluginOrDb && pluginOrDb.db) {
    return pluginOrDb.db;
  }
  return pluginOrDb as Database;
}

/**
 * Strictly loads canonical user roles from DB (`rolesUsers` model -> `rolesUsers` repo -> `users` repo).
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
    // Fall through to repository lookup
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
    // Fall through to users lookup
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
): Promise<{ actor: WorkbenchActor; roles: string[]; canManageCosts: boolean }> {
  await hydrateNocoBaseAuthIfNeeded(ctx);
  const user = ctx.state?.currentUser;
  const userId =
    user && user.id !== undefined && user.id !== null && String(user.id).trim() !== ''
      ? String(user.id).trim()
      : null;

  if (!userId) {
    throw new BomRollupServiceError(
      'UNAUTHENTICATED',
      401,
      '请先登录研发工作台后再访问 BOM 目标成本卷算与风险热力图服务',
    );
  }

  // Always resolve canonical roles strictly from DB; NEVER trust X-Role header
  const dbRoles = await lookupCanonicalDbRoles(db, userId);
  const canManageCosts = dbRoles.some((role) =>
    (BOM_ROLLUP_COST_ADMIN_ROLES as readonly string[]).includes(role),
  );

  const rawName =
    (typeof user?.nickname === 'string' && user.nickname.trim()) ||
    (typeof user?.username === 'string' && user.username.trim()) ||
    '';
  const safeName = sanitizeBomRollupActorName(rawName, dbRoles);

  return {
    actor: { userId, name: safeName },
    roles: dbRoles,
    canManageCosts,
  };
}

function assertCostAdmin(canManageCosts: boolean, actionLabel: string): void {
  if (!canManageCosts) {
    throw new BomRollupServiceError(
      'FORBIDDEN',
      403,
      `${actionLabel}仅限 rd_builder / admin / plm_admin 角色操作，普通研发成员仅可只读卷算汇总与风险热力图`,
      { requiredRoles: BOM_ROLLUP_COST_ADMIN_ROLES },
    );
  }
}

function handleBomRollupError(ctx: ActionContext, error: unknown): void {
  if (error instanceof BomRollupServiceError) {
    sendError(ctx, error.status, error.code, error.message, error.details);
    return;
  }
  if (isUniqueConstraintError(error)) {
    sendError(ctx, 409, 'DUPLICATE_RECORD', '目标成本记录已存在，请刷新后重试');
    return;
  }
  if (isSerializationConflictError(error)) {
    sendError(
      ctx,
      409,
      'CONCURRENT_SERIALIZATION_CONFLICT',
      '检测到并发快照事务冲突（PostgreSQL 40001），请刷新后重试',
    );
    return;
  }
  const message = error instanceof Error ? error.message : 'BOM 成本卷算与风险热力图服务内部错误';
  sendError(ctx, 500, 'BOM_ROLLUP_INTERNAL_ERROR', message);
}

/**
 * Factory for PLM BOM Target Cost Rollup & Risk Heatmap NocoBase resourcer actions.
 * Enforces DB-backed fail-closed 401/RBAC auth across all 6 endpoints.
 */
export function createBomRollupActions(
  plugin: BomRollupPluginLike,
): Record<string, ResourcerActionHandler> {
  const db = resolveDb(plugin);

  return {
    bomRollupCalculate: async (ctx, next) => {
      try {
        const { actor, roles, canManageCosts } = await requireAuthenticatedActor(ctx, db);
        const body = getRequestBody(ctx);
        const productSapCode =
          getQueryString(ctx, 'product_sap_code') ??
          getQueryString(ctx, 'productSapCode') ??
          (typeof body.product_sap_code === 'string' ? body.product_sap_code : undefined) ??
          (typeof body.productSapCode === 'string' ? body.productSapCode : undefined) ??
          '';
        const bomKey =
          getQueryString(ctx, 'bom_key') ??
          getQueryString(ctx, 'bomKey') ??
          (typeof body.bom_key === 'string' ? body.bom_key : undefined);
        const plant =
          getQueryString(ctx, 'plant') ??
          (typeof body.plant === 'string' ? body.plant : undefined);
        const maxDepth =
          parseOptionalInt(getQueryString(ctx, 'max_depth') ?? getQueryString(ctx, 'maxDepth')) ??
          (typeof body.max_depth === 'number' ? body.max_depth : undefined);
        const saveSnapshot =
          parseOptionalBoolean(
            getQueryString(ctx, 'save_snapshot') ?? getQueryString(ctx, 'saveSnapshot'),
          ) ?? Boolean(body.save_snapshot ?? body.saveSnapshot);
        const expectedLockVersion =
          parseOptionalInt(
            getQueryString(ctx, 'expected_lock_version') ??
              getQueryString(ctx, 'expectedLockVersion'),
          ) ??
          (typeof body.expected_lock_version === 'number' ? body.expected_lock_version : undefined);

        if (saveSnapshot) {
          assertCostAdmin(canManageCosts, '保存整机 BOM 成本与风险快照');
        }

        const result = await calculateBomRollup(
          db,
          {
            product_sap_code: productSapCode,
            bom_key: bomKey,
            plant,
            max_depth: maxDepth,
            save_snapshot: saveSnapshot,
            expected_lock_version: expectedLockVersion,
          },
          { canManageCosts, actor, roles },
        );
        sendJson(ctx, result);
      } catch (err) {
        handleBomRollupError(ctx, err);
      }
      await next();
    },

    bomRollupSnapshotSave: async (ctx, next) => {
      try {
        const { actor, roles, canManageCosts } = await requireAuthenticatedActor(ctx, db);
        assertCostAdmin(canManageCosts, '保存整机 BOM 成本与风险快照');
        const body = getRequestBody(ctx);
        const productSapCode =
          (typeof body.product_sap_code === 'string' ? body.product_sap_code : undefined) ??
          (typeof body.productSapCode === 'string' ? body.productSapCode : undefined) ??
          getQueryString(ctx, 'product_sap_code') ??
          '';
        const bomKey =
          (typeof body.bom_key === 'string' ? body.bom_key : undefined) ??
          getQueryString(ctx, 'bom_key');
        const plant =
          (typeof body.plant === 'string' ? body.plant : undefined) ??
          getQueryString(ctx, 'plant');
        const maxDepth =
          typeof body.max_depth === 'number'
            ? body.max_depth
            : parseOptionalInt(getQueryString(ctx, 'max_depth'));
        const expectedLockVersion =
          typeof body.expected_lock_version === 'number'
            ? body.expected_lock_version
            : parseOptionalInt(getQueryString(ctx, 'expected_lock_version'));

        const result = await calculateBomRollup(
          db,
          {
            product_sap_code: productSapCode,
            bom_key: bomKey,
            plant,
            max_depth: maxDepth,
            save_snapshot: true,
            expected_lock_version: expectedLockVersion,
          },
          { canManageCosts, actor, roles },
        );
        sendJson(ctx, result);
      } catch (err) {
        handleBomRollupError(ctx, err);
      }
      await next();
    },

    bomCostTargetsList: async (ctx, next) => {
      try {
        const { canManageCosts } = await requireAuthenticatedActor(ctx, db);
        const result = await listBomCostTargets(
          db,
          {
            product_sap_code:
              getQueryString(ctx, 'product_sap_code') ?? getQueryString(ctx, 'productSapCode'),
            q: getQueryString(ctx, 'q'),
            limit: parseOptionalInt(getQueryString(ctx, 'limit')),
            offset: parseOptionalInt(getQueryString(ctx, 'offset')),
          },
          { canManageCosts },
        );
        sendJson(ctx, result);
      } catch (err) {
        handleBomRollupError(ctx, err);
      }
      await next();
    },

    bomCostTargetUpsert: async (ctx, next) => {
      try {
        const { actor, roles, canManageCosts } = await requireAuthenticatedActor(ctx, db);
        assertCostAdmin(canManageCosts, '维护整机目标成本基线');
        const result = await upsertBomCostTarget(db, getRequestBody(ctx), actor, roles);
        sendJson(ctx, result, result.created ? 201 : 200);
      } catch (err) {
        handleBomRollupError(ctx, err);
      }
      await next();
    },

    partTargetCostsList: async (ctx, next) => {
      try {
        const { canManageCosts } = await requireAuthenticatedActor(ctx, db);
        assertCostAdmin(canManageCosts, '查阅物料工程参考价台账');
        const result = await listPartTargetCosts(db, {
          sap_code: getQueryString(ctx, 'sap_code') ?? getQueryString(ctx, 'sapCode'),
          cost_tier: (getQueryString(ctx, 'cost_tier') ??
            getQueryString(ctx, 'costTier')) as CostTier | undefined,
          effective_year: parseOptionalInt(
            getQueryString(ctx, 'effective_year') ?? getQueryString(ctx, 'effectiveYear'),
          ),
          q: getQueryString(ctx, 'q'),
          limit: parseOptionalInt(getQueryString(ctx, 'limit')),
          offset: parseOptionalInt(getQueryString(ctx, 'offset')),
        });
        sendJson(ctx, result);
      } catch (err) {
        handleBomRollupError(ctx, err);
      }
      await next();
    },

    partTargetCostUpsert: async (ctx, next) => {
      try {
        const { actor, roles, canManageCosts } = await requireAuthenticatedActor(ctx, db);
        assertCostAdmin(canManageCosts, '维护物料工程目标参考价');
        const result = await upsertPartTargetCost(db, getRequestBody(ctx), actor, roles);
        sendJson(ctx, result, result.created ? 201 : 200);
      } catch (err) {
        handleBomRollupError(ctx, err);
      }
      await next();
    },
  };
}
