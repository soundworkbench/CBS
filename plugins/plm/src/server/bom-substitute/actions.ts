import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { plmConstraints } from '../rbac-policy';
import {
  BOM_SUBSTITUTE_EX_GUARD_ADMIN_ROLES,
  BOM_SUBSTITUTE_WRITE_ROLES,
  type ExGuardStatus,
  type ExGuardType,
  type SubstituteAuditAction,
  type SubstituteAuditResult,
  type SubstituteScope,
  type SubstituteStatus,
} from '../../shared/bom-substitute/index';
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
  BomSubstituteServiceError,
  isUniqueConstraintError,
  sanitizeBomSubstituteActorName,
} from './errors';
import {
  listBomSubstituteAudits,
  listExGuardLocks,
  upsertExGuardLock,
} from './ex-guard-lock-service';
import { toPlain } from './schemas';
import {
  addBomSubstitute,
  listBomSubstitutes,
  removeBomSubstitute,
  updateBomSubstitute,
} from './substitute-service';

export const BOM_SUBSTITUTE_ACTION_NAMES = [
  'bomSubstitutesList',
  'bomSubstituteAdd',
  'bomSubstituteUpdate',
  'bomSubstituteRemove',
  'exGuardLocksList',
  'exGuardLockUpsert',
  'bomSubstituteAuditsList',
] as const;

export type BomSubstitutePluginLike = { db: Database } | Database;

function resolveDb(pluginOrDb: BomSubstitutePluginLike): Database {
  if (pluginOrDb && typeof pluginOrDb === 'object' && 'db' in pluginOrDb && pluginOrDb.db) {
    return pluginOrDb.db;
  }
  return pluginOrDb as Database;
}

/**
 * Strictly loads canonical user roles from DB (`rolesUsers` / `users`).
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
): Promise<{ actor: WorkbenchActor; roles: string[] }> {
  await hydrateNocoBaseAuthIfNeeded(ctx);
  const user = ctx.state?.currentUser;
  const userId =
    user && user.id !== undefined && user.id !== null && String(user.id).trim() !== ''
      ? String(user.id).trim()
      : null;

  if (!userId) {
    throw new BomSubstituteServiceError(
      'UNAUTHENTICATED',
      401,
      '请先登录研发工作台后再访问 BOM 替代料与防爆隔离服务',
    );
  }

  // Always resolve canonical roles strictly from DB; NEVER trust X-Role header
  const dbRoles = await lookupCanonicalDbRoles(db, userId);

  const rawName =
    (typeof user?.nickname === 'string' && user.nickname.trim()) ||
    (typeof user?.username === 'string' && user.username.trim()) ||
    '';
  const safeName = sanitizeBomSubstituteActorName(rawName, dbRoles);

  return {
    actor: { userId, name: safeName },
    roles: dbRoles,
  };
}

async function requireWorkbenchReader(ctx: ActionContext, db: Database): Promise<void> {
  const { roles } = await requireAuthenticatedActor(ctx, db);
  if (!roles.some(role => plmConstraints.accounts.has(role.toLowerCase()))) {
    throw new BomSubstituteServiceError('FORBIDDEN_WORKBENCH_ROLE', 403, '当前账号角色无权访问研发工作台受控资源');
  }
}

function assertHasRole(
  roles: readonly string[],
  allowed: readonly string[],
  message: string,
): void {
  const ok = roles.some((role) => allowed.includes(role));
  if (!ok) {
    throw new BomSubstituteServiceError('FORBIDDEN', 403, message, {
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

function handleBomSubstituteError(ctx: ActionContext, error: unknown): void {
  if (error instanceof BomSubstituteServiceError) {
    sendError(ctx, error.status, error.code, error.message, error.details);
    return;
  }
  if (isUniqueConstraintError(error)) {
    sendError(ctx, 409, 'DUPLICATE_RECORD', '替代料或防爆锁记录已存在，请刷新后重试');
    return;
  }
  const message = error instanceof Error ? error.message : 'BOM 替代料与防爆隔离服务内部错误';
  sendError(ctx, 500, 'BOM_SUBSTITUTE_INTERNAL_ERROR', message);
}

/**
 * Factory for BOM Substitute & Ex-Proof Guard NocoBase resourcer actions.
 * Enforces DB-backed fail-closed 401/RBAC auth across all 7 endpoints.
 */
export function createBomSubstituteActions(
  plugin: BomSubstitutePluginLike,
): Record<string, ResourcerActionHandler> {
  const db = resolveDb(plugin);

  return {
    bomSubstitutesList: async (ctx, next) => {
      try {
        await requireWorkbenchReader(ctx, db);
        const result = await listBomSubstitutes(db, {
          parent_sap_code:
            getQueryString(ctx, 'parent_sap_code') ?? getQueryString(ctx, 'parentSapCode'),
          primary_sap_code:
            getQueryString(ctx, 'primary_sap_code') ?? getQueryString(ctx, 'primarySapCode'),
          bom_row_id:
            parseOptionalInt(getQueryString(ctx, 'bom_row_id')) ??
            parseOptionalInt(getQueryString(ctx, 'bomRowId')),
          scope: getQueryString(ctx, 'scope') as SubstituteScope | undefined,
          status: getQueryString(ctx, 'status') as SubstituteStatus | undefined,
          include_retired:
            parseOptionalBoolean(getQueryString(ctx, 'include_retired')) ??
            parseOptionalBoolean(getQueryString(ctx, 'includeRetired')),
        });
        sendJson(ctx, result);
      } catch (err) {
        handleBomSubstituteError(ctx, err);
      }
      await next();
    },

    bomSubstituteAdd: async (ctx, next) => {
      try {
        const { actor, roles } = await requireAuthenticatedActor(ctx, db);
        assertHasRole(
          roles,
          BOM_SUBSTITUTE_WRITE_ROLES,
          '当前角色无权维护 BOM 替代料关系，请联系研发/PLM 管理员授权',
        );
        const created = await addBomSubstitute(db, getRequestBody(ctx), actor, roles);
        sendJson(ctx, created, 201);
      } catch (err) {
        handleBomSubstituteError(ctx, err);
      }
      await next();
    },

    bomSubstituteUpdate: async (ctx, next) => {
      try {
        const { actor, roles } = await requireAuthenticatedActor(ctx, db);
        assertHasRole(
          roles,
          BOM_SUBSTITUTE_WRITE_ROLES,
          '当前角色无权更新 BOM 替代料关系，请联系研发/PLM 管理员授权',
        );
        const body = getRequestBody(ctx);
        const id = resolveIntParam(ctx, body, 'id');
        const { id: _ignored, ...patch } = body;
        const updated = await updateBomSubstitute(db, id, patch, actor, roles);
        sendJson(ctx, updated);
      } catch (err) {
        handleBomSubstituteError(ctx, err);
      }
      await next();
    },

    bomSubstituteRemove: async (ctx, next) => {
      try {
        const { actor, roles } = await requireAuthenticatedActor(ctx, db);
        assertHasRole(
          roles,
          BOM_SUBSTITUTE_WRITE_ROLES,
          '当前角色无权移除 BOM 替代料关系，请联系研发/PLM 管理员授权',
        );
        const body = getRequestBody(ctx);
        const id = resolveIntParam(ctx, body, 'id');
        const { id: _ignored, ...opts } = body;
        const result = await removeBomSubstitute(db, id, opts, actor, roles);
        sendJson(ctx, result);
      } catch (err) {
        handleBomSubstituteError(ctx, err);
      }
      await next();
    },

    exGuardLocksList: async (ctx, next) => {
      try {
        await requireWorkbenchReader(ctx, db);
        const result = await listExGuardLocks(db, {
          parent_sap_code:
            getQueryString(ctx, 'parent_sap_code') ?? getQueryString(ctx, 'parentSapCode'),
          part_sap_code:
            getQueryString(ctx, 'part_sap_code') ?? getQueryString(ctx, 'partSapCode'),
          guard_type: (getQueryString(ctx, 'guard_type') ??
            getQueryString(ctx, 'guardType')) as ExGuardType | undefined,
          status: getQueryString(ctx, 'status') as ExGuardStatus | undefined,
        });
        sendJson(ctx, result);
      } catch (err) {
        handleBomSubstituteError(ctx, err);
      }
      await next();
    },

    exGuardLockUpsert: async (ctx, next) => {
      try {
        const { actor, roles } = await requireAuthenticatedActor(ctx, db);
        assertHasRole(
          roles,
          BOM_SUBSTITUTE_EX_GUARD_ADMIN_ROLES,
          '配置或解除防爆/安规禁替锁仅限 rd_builder / admin / plm_admin 角色操作',
        );
        const result = await upsertExGuardLock(db, getRequestBody(ctx), actor, roles);
        sendJson(ctx, result, result.created ? 201 : 200);
      } catch (err) {
        handleBomSubstituteError(ctx, err);
      }
      await next();
    },

    bomSubstituteAuditsList: async (ctx, next) => {
      try {
        await requireWorkbenchReader(ctx, db);
        const result = await listBomSubstituteAudits(db, {
          parent_sap_code:
            getQueryString(ctx, 'parent_sap_code') ?? getQueryString(ctx, 'parentSapCode'),
          primary_sap_code:
            getQueryString(ctx, 'primary_sap_code') ?? getQueryString(ctx, 'primarySapCode'),
          action: getQueryString(ctx, 'action') as SubstituteAuditAction | undefined,
          result: getQueryString(ctx, 'result') as SubstituteAuditResult | undefined,
          limit: parseOptionalInt(getQueryString(ctx, 'limit')),
          offset: parseOptionalInt(getQueryString(ctx, 'offset')),
        });
        sendJson(ctx, result);
      } catch (err) {
        handleBomSubstituteError(ctx, err);
      }
      await next();
    },
  };
}
