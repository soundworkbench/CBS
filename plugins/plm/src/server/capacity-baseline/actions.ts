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
  getCapacityHeatmap,
  listCapacityBudgets,
  upsertCapacityBudget,
} from './capacity-heatmap-service';
import {
  CAPACITY_BASELINE_RESTRICTED_REST_COLLECTION_NAMES,
  RESTRICTED_REST_COLLECTION_NAMES,
} from './collections';
import {
  CAPACITY_BASELINE_WRITE_ROLES,
  CapacityBaselineError,
  isUniqueConstraintError,
  normalizeRoleList,
  resolveRoleDisplayTitle,
  toPlainRow,
  type CapacityBaselineActor,
} from './errors';
import {
  compareProjectAgainstBaseline,
  freezeProjectBaseline,
  listProjectBaselines,
  parsePositiveBigIntId,
} from './schedule-baseline-service';

export {
  CAPACITY_BASELINE_RESTRICTED_REST_COLLECTION_NAMES,
  RESTRICTED_REST_COLLECTION_NAMES,
};

export const CAPACITY_BASELINE_ACTION_NAMES = [
  'capacityHeatmap',
  'capacityBudgetsList',
  'capacityBudgetUpsert',
  'scheduleBaselinesList',
  'scheduleBaselineFreeze',
  'scheduleBaselineCompare',
] as const;

export type CapacityBaselineActionName = (typeof CAPACITY_BASELINE_ACTION_NAMES)[number];

const GUEST_IDENTIFIERS = new Set(['anonymous', 'guest']);

function extractDb(pluginOrDb: Plugin | { db: Database } | Database): Database {
  if (pluginOrDb && typeof pluginOrDb === 'object' && 'db' in pluginOrDb && pluginOrDb.db) {
    return pluginOrDb.db;
  }
  return pluginOrDb as Database;
}

/**
 * DB-backed fail-closed actor & role resolver.
 * - Rejects unauthenticated or guest/anonymous sessions with 401.
 * - NEVER trusts client-supplied `X-Role` header or unverified `ctx.state.currentRole`.
 * - Resolves canonical roles from `rolesUsers` (camelCase + snake_case) with `users` fallback.
 * - Sanitizes display name with zero email/phone PII fallback.
 */
export async function resolveTrustedCapacityActor(
  ctx: ActionContext,
  db: Database,
): Promise<CapacityBaselineActor> {
  await hydrateNocoBaseAuthIfNeeded(ctx);

  const user = ctx.state?.currentUser;
  if (!user || typeof user !== 'object') {
    throw new CapacityBaselineError(
      'UNAUTHORIZED',
      401,
      '请先登录研发工作台有效账号后再执行此操作',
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
    throw new CapacityBaselineError(
      'UNAUTHORIZED',
      401,
      '访客或匿名会话无权访问产能与计划基线服务，请先登录',
    );
  }

  const dbRoles = new Set<string>();
  let roleStoreQueriedOk = false;

  const lookupDb = (ctx.db as Database | undefined) ?? db;
  const userIdCandidates: Array<string | number> = [rawId];
  const numericId = Number(rawId);
  if (Number.isSafeInteger(numericId) && String(numericId) === rawId) {
    userIdCandidates.push(numericId);
  }

  try {
    const rolesUsersCol = lookupDb?.getCollection?.('rolesUsers');
    if (rolesUsersCol?.model && typeof rolesUsersCol.model.findAll === 'function') {
      for (const uid of userIdCandidates) {
        const rows = await rolesUsersCol.model.findAll({ where: { userId: uid } });
        roleStoreQueriedOk = true;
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
          roleStoreQueriedOk = true;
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
        for (const uid of userIdCandidates) {
          const rows = await rolesUsersRepo.find({ filter: { userId: uid } });
          roleStoreQueriedOk = true;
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
    // Fail-closed: leave dbRoles empty on DB query error
  }

  if (dbRoles.size === 0 && typeof lookupDb?.getRepository === 'function') {
    try {
      const usersRepo = lookupDb.getRepository('users');
      if (usersRepo && typeof usersRepo.findOne === 'function') {
        const userRec = await usersRepo.findOne({
          filterByTk: userIdCandidates[userIdCandidates.length - 1],
          appends: ['roles'],
        });
        roleStoreQueriedOk = true;
        const plain = toPlainRow(userRec);
        for (const r of normalizeRoleList(plain.roles)) {
          dbRoles.add(r);
        }
      }
    } catch {
      // Fail-closed
    }
  }

  // Strictly DB-backed fail-closed: NEVER fall back to session currentUser.roles or X-Role
  const resolvedRoles = Array.from(dbRoles).filter(
    (r) => !GUEST_IDENTIFIERS.has(r.toLowerCase()),
  );

  // Reject guest-only DB role or authenticated user with zero non-guest roles (401)
  if (
    (dbRoles.size > 0 && resolvedRoles.length === 0) ||
    (roleStoreQueriedOk && resolvedRoles.length === 0)
  ) {
    throw new CapacityBaselineError(
      'UNAUTHORIZED',
      401,
      '访客或无有效内部角色的会话无权访问产能与计划基线服务，请先登录内部账号',
    );
  }

  return {
    userId: rawId,
    name: resolveRoleDisplayTitle(resolvedRoles),
    roles: resolvedRoles,
  };
}

function assertHasAuthenticatedRole(actor: CapacityBaselineActor): void {
  if (actor.roles.length === 0) {
    throw new CapacityBaselineError(
      'UNAUTHORIZED',
      401,
      '未核验到有效的内部研发角色，请使用内部账号登录后重试',
    );
  }
}

function assertHasWriteRole(actor: CapacityBaselineActor, actionLabel: string): void {
  const allowed = actor.roles.some((r) =>
    (CAPACITY_BASELINE_WRITE_ROLES as readonly string[]).includes(r),
  );
  if (!allowed) {
    throw new CapacityBaselineError(
      'FORBIDDEN',
      403,
      `当前账号角色无权执行「${actionLabel}」（仅限 ${CAPACITY_BASELINE_WRITE_ROLES.join(' / ')} 权限）`,
      { requiredRoles: [...CAPACITY_BASELINE_WRITE_ROLES] },
    );
  }
}

function handleCapacityBaselineActionError(ctx: ActionContext, error: unknown): void {
  if (error instanceof CapacityBaselineError) {
    sendError(ctx, error.status, error.code, error.message, error.details);
    return;
  }
  if (isUniqueConstraintError(error)) {
    sendError(ctx, 409, 'DUPLICATE_RECORD', '记录唯一键冲突，请刷新后重试');
    return;
  }
  console.error('[capacity-baseline] internal action error:', error);
  sendError(ctx, 500, 'CAPACITY_BASELINE_INTERNAL_ERROR', '研发产能与计划基线服务内部错误');
}

function getRawQueryParam(ctx: ActionContext, key: string): unknown {
  const fromAction = ctx.action?.params?.[key];
  if (fromAction !== undefined) return fromAction;
  const fromQuery = ctx.request?.query?.[key];
  if (Array.isArray(fromQuery)) return fromQuery[0];
  return fromQuery;
}

function parseOptionalBigIntQuery(
  raw: unknown,
  fieldLabel: string,
): number | string | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === 'string' && raw.trim() === '') return undefined;
  return parsePositiveBigIntId(raw, fieldLabel);
}

export function createCapacityBaselineActions(
  pluginOrDb: Plugin | { db: Database } | Database,
): Record<CapacityBaselineActionName, ResourcerActionHandler> {
  const db = extractDb(pluginOrDb);

  return {
    capacityHeatmap: async (ctx, next) => {
      try {
        const actor = await resolveTrustedCapacityActor(ctx, db);
        assertHasAuthenticatedRole(actor);
        const result = await getCapacityHeatmap(db, {
          startMonth: getQueryString(ctx, 'startMonth'),
          months: parseOptionalInt(getQueryString(ctx, 'months')),
          projectId: getQueryString(ctx, 'projectId'),
        });
        sendJson(ctx, result);
      } catch (err) {
        handleCapacityBaselineActionError(ctx, err);
      }
      await next();
    },

    capacityBudgetsList: async (ctx, next) => {
      try {
        const actor = await resolveTrustedCapacityActor(ctx, db);
        assertHasAuthenticatedRole(actor);
        const result = await listCapacityBudgets(db, {
          startMonth: getQueryString(ctx, 'startMonth'),
          months: parseOptionalInt(getQueryString(ctx, 'months')),
          deptCode: getQueryString(ctx, 'deptCode'),
        });
        sendJson(ctx, result);
      } catch (err) {
        handleCapacityBaselineActionError(ctx, err);
      }
      await next();
    },

    capacityBudgetUpsert: async (ctx, next) => {
      try {
        const actor = await resolveTrustedCapacityActor(ctx, db);
        assertHasWriteRole(actor, '维护研发专业组月度 FTE 产能池');
        const body = getRequestBody(ctx);
        const result = await upsertCapacityBudget(db, body, actor);
        sendJson(ctx, result);
      } catch (err) {
        handleCapacityBaselineActionError(ctx, err);
      }
      await next();
    },

    scheduleBaselinesList: async (ctx, next) => {
      try {
        const actor = await resolveTrustedCapacityActor(ctx, db);
        assertHasAuthenticatedRole(actor);
        const result = await listProjectBaselines(db, {
          projectId: parseOptionalBigIntQuery(getRawQueryParam(ctx, 'projectId'), '项目 ID'),
          projectCode: getQueryString(ctx, 'projectCode'),
        });
        sendJson(ctx, result);
      } catch (err) {
        handleCapacityBaselineActionError(ctx, err);
      }
      await next();
    },

    scheduleBaselineFreeze: async (ctx, next) => {
      try {
        const actor = await resolveTrustedCapacityActor(ctx, db);
        assertHasWriteRole(actor, '冻结项目 PDCP/CDCP 计划基线');
        const body = getRequestBody(ctx);
        const result = await freezeProjectBaseline(db, body, actor);
        sendJson(ctx, result, 201);
      } catch (err) {
        handleCapacityBaselineActionError(ctx, err);
      }
      await next();
    },

    scheduleBaselineCompare: async (ctx, next) => {
      try {
        const actor = await resolveTrustedCapacityActor(ctx, db);
        assertHasAuthenticatedRole(actor);
        const result = await compareProjectAgainstBaseline(db, {
          projectId: parseOptionalBigIntQuery(getRawQueryParam(ctx, 'projectId'), '项目 ID'),
          projectCode: getQueryString(ctx, 'projectCode'),
          baselineId: parseOptionalBigIntQuery(getRawQueryParam(ctx, 'baselineId'), '基线 ID'),
          baselineTag: getQueryString(ctx, 'baselineTag'),
        });
        sendJson(ctx, result);
      } catch (err) {
        handleCapacityBaselineActionError(ctx, err);
      }
      await next();
    },
  };
}
