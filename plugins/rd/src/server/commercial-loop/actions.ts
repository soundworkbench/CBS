import type { Database } from '@nocobase/database';
import { checkPolicyGate, touchesBusinessPolicy, type RdPolicyGateRegistry } from '../policy-gate';
import type { ActionContext, Plugin } from '@nocobase/server';
import {
  COMMERCIAL_FINANCIAL_READ_ROLES,
  COMMERCIAL_FINANCIAL_WRITE_ROLES,
  COMMERCIAL_LOOP_FREEZE_ROLES,
  ROADMAP_DEP_READ_ROLES,
  ROADMAP_DEP_WRITE_ROLES,
  type BusinessCaseScenario,
  type BusinessCaseStatus,
  type PlrReviewWindow,
  type PlrVerdict,
  type RoadmapDependencyStatus,
  type RoadmapRiskLevel,
} from '../../shared/commercial-loop/index';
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
  compareBusinessCaseScenarios,
  createBusinessCase,
  freezeBusinessCaseBaseline,
  getBusinessCase,
  listBusinessCases,
  updateBusinessCase,
} from './business-case-service';
import {
  COMMERCIAL_LOOP_RESTRICTED_REST_COLLECTION_NAMES,
  RESTRICTED_REST_COLLECTION_NAMES,
} from './collections';
import {
  CommercialLoopError,
  isUniqueConstraintError,
  normalizeRoleList,
  resolveSafeCommercialActorName,
  toPlainRow,
  type CommercialLoopActor,
} from './errors';
import {
  createPostLaunchReview,
  createRoadmapDependency,
  deleteRoadmapDependency,
  listPostLaunchReviews,
  listRoadmapDependencies,
  updatePostLaunchReview,
  updateRoadmapDependency,
} from './roadmap-plr-service';

export {
  COMMERCIAL_LOOP_RESTRICTED_REST_COLLECTION_NAMES,
  RESTRICTED_REST_COLLECTION_NAMES,
};

export const COMMERCIAL_LOOP_ACTION_NAMES = [
  'businessCasesList',
  'businessCaseGet',
  'businessCaseCreate',
  'businessCaseUpdate',
  'businessCaseFreeze',
  'businessCaseCompare',
  'roadmapDepsList',
  'roadmapDepCreate',
  'roadmapDepUpdate',
  'roadmapDepDelete',
  'plrList',
  'plrCreate',
  'plrUpdate',
] as const;

export type CommercialLoopActionName = (typeof COMMERCIAL_LOOP_ACTION_NAMES)[number];
export type CommercialLoopPluginLike = Plugin | { db: Database } | Database;

const GUEST_IDENTIFIERS = new Set(['anonymous', 'guest']);

function extractDb(pluginOrDb: CommercialLoopPluginLike): Database {
  if (pluginOrDb && typeof pluginOrDb === 'object' && 'db' in pluginOrDb && pluginOrDb.db) {
    return pluginOrDb.db;
  }
  return pluginOrDb as Database;
}

/**
 * Strictly loads canonical user roles from DB (`rolesUsers` with `users` fallback).
 * NEVER trusts client-supplied `X-Role` headers or unverified `ctx.state.currentRole`.
 * Fail-closed: returns `[]` if no DB role assignment exists.
 */
async function lookupCanonicalDbRoles(lookupDb: Database, userId: string): Promise<string[]> {
  const roles = new Set<string>();
  const userIdCandidates: Array<string | number> = [userId];
  const numericId = /^\d+$/.test(userId) ? Number.parseInt(userId, 10) : null;
  if (numericId !== null && Number.isSafeInteger(numericId)) {
    userIdCandidates.push(numericId);
  }

  try {
    const rolesUsersCol = lookupDb?.getCollection?.('rolesUsers');
    if (rolesUsersCol?.model && typeof rolesUsersCol.model.findAll === 'function') {
      for (const uid of userIdCandidates) {
        const rows = await rolesUsersCol.model.findAll({ where: { userId: uid } });
        for (const r of rows) {
          const p = toPlainRow(r);
          const roleName = String(p.roleName ?? p.role_name ?? '').trim();
          if (roleName) roles.add(roleName);
        }
        if (roles.size > 0) break;
      }
      if (roles.size === 0) {
        for (const uid of userIdCandidates) {
          const rows = await rolesUsersCol.model.findAll({ where: { user_id: uid } });
          for (const r of rows) {
            const p = toPlainRow(r);
            const roleName = String(p.roleName ?? p.role_name ?? '').trim();
            if (roleName) roles.add(roleName);
          }
          if (roles.size > 0) break;
        }
      }
      if (roles.size > 0) {
        return Array.from(roles).filter((r) => !GUEST_IDENTIFIERS.has(r.toLowerCase()));
      }
    }
  } catch {
    // Fall through to repository fallback
  }

  try {
    if (typeof lookupDb?.getRepository === 'function') {
      const repo = lookupDb.getRepository('rolesUsers');
      if (repo && typeof repo.find === 'function') {
        for (const uid of userIdCandidates) {
          const rows = await repo.find({ filter: { userId: uid } });
          if (Array.isArray(rows)) {
            for (const r of rows) {
              const p = toPlainRow(r);
              const roleName = String(p.roleName ?? p.role_name ?? '').trim();
              if (roleName) roles.add(roleName);
            }
          }
          if (roles.size > 0) break;
        }
      }
      if (roles.size > 0) {
        return Array.from(roles).filter((r) => !GUEST_IDENTIFIERS.has(r.toLowerCase()));
      }
    }
  } catch {
    // Fall through to users repository fallback
  }

  try {
    if (typeof lookupDb?.getRepository === 'function') {
      const usersRepo = lookupDb.getRepository('users');
      if (usersRepo && typeof usersRepo.findOne === 'function') {
        const userRec = await usersRepo.findOne({
          filterByTk: numericId ?? userId,
          appends: ['roles'],
        });
        const plain = toPlainRow(userRec);
        for (const roleName of normalizeRoleList(plain.roles)) {
          roles.add(roleName);
        }
      }
    }
  } catch {
    // Fail closed with empty role set
  }

  return Array.from(roles).filter((r) => !GUEST_IDENTIFIERS.has(r.toLowerCase()));
}

async function resolveTrustedActor(
  ctx: ActionContext,
  db: Database,
): Promise<CommercialLoopActor> {
  await hydrateNocoBaseAuthIfNeeded(ctx);

  const user = ctx.state?.currentUser as Record<string, unknown> | undefined;
  if (!user || typeof user !== 'object') {
    throw new CommercialLoopError('UNAUTHENTICATED', 401, '请先登录研发工作台后再访问商业闭环服务');
  }

  const rawId = user.id !== undefined && user.id !== null ? String(user.id).trim() : '';
  const rawUsername = String(user.username ?? '').trim().toLowerCase();
  if (
    !rawId ||
    GUEST_IDENTIFIERS.has(rawId.toLowerCase()) ||
    GUEST_IDENTIFIERS.has(rawUsername) ||
    user.isGuest === true
  ) {
    throw new CommercialLoopError('UNAUTHENTICATED', 401, '访客或匿名会话无权访问商业闭环服务');
  }

  const lookupDb = (ctx.db as Database | undefined) ?? db;
  const dbRoles = await lookupCanonicalDbRoles(lookupDb, rawId);
  const safeName = resolveSafeCommercialActorName(user, dbRoles, rawId);

  return {
    userId: rawId,
    name: safeName,
    roles: dbRoles,
  };
}

function assertHasAllowedRole(
  actor: CommercialLoopActor,
  allowedRoles: readonly string[],
  actionLabel: string,
  code: 'FORBIDDEN' | 'FORBIDDEN_FINANCIAL_ACCESS' = 'FORBIDDEN',
): void {
  const allowedLower = new Set(allowedRoles.map((r) => r.toLowerCase()));
  const allowed = actor.roles.some((r) => allowedLower.has(r.trim().toLowerCase()));
  if (!allowed) {
    throw new CommercialLoopError(
      code,
      403,
      code === 'FORBIDDEN_FINANCIAL_ACCESS'
        ? `当前账号无经营与财务数据访问权限，已拒绝执行「${actionLabel}」`
        : `当前账号角色无权执行「${actionLabel}」（需具备 ${allowedRoles.join(' / ')} 权限）`,
      { requiredRoles: [...allowedRoles] },
    );
  }
}

function assertFinancialRole(
  actor: CommercialLoopActor,
  allowedRoles: readonly string[],
  actionLabel: string,
): void {
  assertHasAllowedRole(actor, allowedRoles, actionLabel, 'FORBIDDEN_FINANCIAL_ACCESS');
}

function resolveIntParam(ctx: ActionContext, body: Record<string, unknown>, key: string): number {
  const rawQuery = getQueryString(ctx, key);
  if (rawQuery !== undefined) {
    const trimmed = rawQuery.trim();
    if (/^\d+$/.test(trimmed)) {
      const parsed = Number(trimmed);
      if (Number.isSafeInteger(parsed)) return parsed;
    }
    return Number.NaN;
  }
  const raw = body[key];
  if (typeof raw === 'number' && Number.isSafeInteger(raw)) return raw;
  if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) {
    const parsed = Number(raw.trim());
    if (Number.isSafeInteger(parsed)) return parsed;
  }
  return Number.NaN;
}

function handleCommercialLoopError(ctx: ActionContext, error: unknown): void {
  if (error instanceof CommercialLoopError) {
    sendError(ctx, error.status, error.code, error.message, error.details);
    return;
  }
  if (isUniqueConstraintError(error)) {
    sendError(ctx, 409, 'DUPLICATE_RECORD', '记录唯一键冲突，请刷新后重试');
    return;
  }
  const message = error instanceof Error ? error.message : '商业闭环服务内部错误';
  sendError(ctx, 500, 'COMMERCIAL_LOOP_INTERNAL_ERROR', message);
}

/**
 * Factory for Planning × R&D Commercial Loop NocoBase resourcer actions.
 * Enforces DB-backed fail-closed 401/RBAC authentication across all 13 endpoints.
 */
export function createCommercialLoopActions(
  pluginOrDb: CommercialLoopPluginLike,
  policyGate?: RdPolicyGateRegistry,
): Record<CommercialLoopActionName, ResourcerActionHandler> {
  const db = extractDb(pluginOrDb);

  return {
    businessCasesList: async (ctx, next) => {
      try {
        const actor = await resolveTrustedActor(ctx, db);
        assertFinancialRole(actor, COMMERCIAL_FINANCIAL_READ_ROLES, '查看商业论证台账');
        const result = await listBusinessCases(db, {
          project_id:
            parseOptionalInt(getQueryString(ctx, 'project_id')) ??
            parseOptionalInt(getQueryString(ctx, 'projectId')),
          project_code:
            getQueryString(ctx, 'project_code') ?? getQueryString(ctx, 'projectCode'),
          product_line:
            getQueryString(ctx, 'product_line') ?? getQueryString(ctx, 'productLine'),
          scenario: getQueryString(ctx, 'scenario') as BusinessCaseScenario | undefined,
          status: getQueryString(ctx, 'status') as BusinessCaseStatus | undefined,
          q: getQueryString(ctx, 'q'),
        });
        sendJson(ctx, result);
      } catch (err) {
        handleCommercialLoopError(ctx, err);
      }
      await next();
    },

    businessCaseGet: async (ctx, next) => {
      try {
        const actor = await resolveTrustedActor(ctx, db);
        assertFinancialRole(actor, COMMERCIAL_FINANCIAL_READ_ROLES, '查看商业论证详情');
        const id = resolveIntParam(ctx, getRequestBody(ctx), 'id');
        const result = await getBusinessCase(db, id);
        sendJson(ctx, result);
      } catch (err) {
        handleCommercialLoopError(ctx, err);
      }
      await next();
    },

    businessCaseCreate: async (ctx, next) => {
      try {
        const actor = await resolveTrustedActor(ctx, db);
        assertFinancialRole(actor, COMMERCIAL_FINANCIAL_WRITE_ROLES, '创建商业论证');
        const created = await createBusinessCase(db, getRequestBody(ctx), actor);
        sendJson(ctx, created, 201);
      } catch (err) {
        handleCommercialLoopError(ctx, err);
      }
      await next();
    },

    businessCaseUpdate: async (ctx, next) => {
      try {
        const actor = await resolveTrustedActor(ctx, db);
        assertFinancialRole(actor, COMMERCIAL_FINANCIAL_WRITE_ROLES, '更新商业论证');
        const body = getRequestBody(ctx);
        const id = resolveIntParam(ctx, body, 'id');
        const { id: _ignored, ...patch } = body;
        if (policyGate?.enabled && touchesBusinessPolicy(patch) && !await checkPolicyGate(
          policyGate, ctx, db, 'rd.business_case.transition', String(id),
          { ...patch, id, action: patch.status === undefined ? 'update' : 'transition' },
          COMMERCIAL_FINANCIAL_WRITE_ROLES,
        )) return next();
        const updated = await updateBusinessCase(db, id, patch, actor);
        sendJson(ctx, updated);
      } catch (err) {
        handleCommercialLoopError(ctx, err);
      }
      await next();
    },

    businessCaseFreeze: async (ctx, next) => {
      try {
        const actor = await resolveTrustedActor(ctx, db);
        assertFinancialRole(actor, COMMERCIAL_LOOP_FREEZE_ROLES, '冻结商业论证基线');
        const body = getRequestBody(ctx);
        const id = resolveIntParam(ctx, body, 'id');
        const { id: _ignored, ...payload } = body;
        if (policyGate?.enabled && !await checkPolicyGate(
          policyGate, ctx, db, 'rd.business_case.transition', String(id),
          { ...payload, id, action: 'freeze', status: 'baseline_frozen' },
          COMMERCIAL_LOOP_FREEZE_ROLES,
        )) return next();
        const frozen = await freezeBusinessCaseBaseline(db, id, payload, actor);
        sendJson(ctx, frozen);
      } catch (err) {
        handleCommercialLoopError(ctx, err);
      }
      await next();
    },

    businessCaseCompare: async (ctx, next) => {
      try {
        const actor = await resolveTrustedActor(ctx, db);
        assertFinancialRole(actor, COMMERCIAL_FINANCIAL_READ_ROLES, '查看多情景财务对比');
        const projectCode =
          getQueryString(ctx, 'project_code') ?? getQueryString(ctx, 'projectCode');
        const result = await compareBusinessCaseScenarios(db, projectCode);
        sendJson(ctx, result);
      } catch (err) {
        handleCommercialLoopError(ctx, err);
      }
      await next();
    },

    roadmapDepsList: async (ctx, next) => {
      try {
        const actor = await resolveTrustedActor(ctx, db);
        assertHasAllowedRole(actor, ROADMAP_DEP_READ_ROLES, '查看路标依赖红线');
        const result = await listRoadmapDependencies(db, {
          project_id:
            parseOptionalInt(getQueryString(ctx, 'project_id')) ??
            parseOptionalInt(getQueryString(ctx, 'projectId')),
          upstream_project_id:
            parseOptionalInt(getQueryString(ctx, 'upstream_project_id')) ??
            parseOptionalInt(getQueryString(ctx, 'upstreamProjectId')),
          downstream_project_id:
            parseOptionalInt(getQueryString(ctx, 'downstream_project_id')) ??
            parseOptionalInt(getQueryString(ctx, 'downstreamProjectId')),
          risk_level: (getQueryString(ctx, 'risk_level') ??
            getQueryString(ctx, 'riskLevel')) as RoadmapRiskLevel | undefined,
          status: getQueryString(ctx, 'status') as RoadmapDependencyStatus | undefined,
        });
        sendJson(ctx, result);
      } catch (err) {
        handleCommercialLoopError(ctx, err);
      }
      await next();
    },

    roadmapDepCreate: async (ctx, next) => {
      try {
        const actor = await resolveTrustedActor(ctx, db);
        assertHasAllowedRole(actor, ROADMAP_DEP_WRITE_ROLES, '新增跨项目路标依赖');
        const created = await createRoadmapDependency(db, getRequestBody(ctx), actor);
        sendJson(ctx, created, 201);
      } catch (err) {
        handleCommercialLoopError(ctx, err);
      }
      await next();
    },

    roadmapDepUpdate: async (ctx, next) => {
      try {
        const actor = await resolveTrustedActor(ctx, db);
        assertHasAllowedRole(actor, ROADMAP_DEP_WRITE_ROLES, '更新跨项目路标依赖');
        const body = getRequestBody(ctx);
        const id = resolveIntParam(ctx, body, 'id');
        const { id: _ignored, ...patch } = body;
        const updated = await updateRoadmapDependency(db, id, patch, actor);
        sendJson(ctx, updated);
      } catch (err) {
        handleCommercialLoopError(ctx, err);
      }
      await next();
    },

    roadmapDepDelete: async (ctx, next) => {
      try {
        const actor = await resolveTrustedActor(ctx, db);
        assertHasAllowedRole(actor, ROADMAP_DEP_WRITE_ROLES, '移除跨项目路标依赖');
        const body = getRequestBody(ctx);
        const id = resolveIntParam(ctx, body, 'id');
        const result = await deleteRoadmapDependency(db, id);
        sendJson(ctx, result);
      } catch (err) {
        handleCommercialLoopError(ctx, err);
      }
      await next();
    },

    plrList: async (ctx, next) => {
      try {
        const actor = await resolveTrustedActor(ctx, db);
        assertFinancialRole(actor, COMMERCIAL_FINANCIAL_READ_ROLES, '查看上市后商业复盘');
        const result = await listPostLaunchReviews(db, {
          project_id:
            parseOptionalInt(getQueryString(ctx, 'project_id')) ??
            parseOptionalInt(getQueryString(ctx, 'projectId')),
          product_id:
            parseOptionalInt(getQueryString(ctx, 'product_id')) ??
            parseOptionalInt(getQueryString(ctx, 'productId')),
          product_version_id:
            parseOptionalInt(getQueryString(ctx, 'product_version_id')) ??
            parseOptionalInt(getQueryString(ctx, 'productVersionId')),
          business_case_id:
            parseOptionalInt(getQueryString(ctx, 'business_case_id')) ??
            parseOptionalInt(getQueryString(ctx, 'businessCaseId')),
          review_window: (getQueryString(ctx, 'review_window') ??
            getQueryString(ctx, 'reviewWindow')) as PlrReviewWindow | undefined,
          verdict: getQueryString(ctx, 'verdict') as PlrVerdict | undefined,
        });
        sendJson(ctx, result);
      } catch (err) {
        handleCommercialLoopError(ctx, err);
      }
      await next();
    },

    plrCreate: async (ctx, next) => {
      try {
        const actor = await resolveTrustedActor(ctx, db);
        assertFinancialRole(actor, COMMERCIAL_FINANCIAL_WRITE_ROLES, '创建上市后商业复盘');
        const created = await createPostLaunchReview(db, getRequestBody(ctx), actor);
        sendJson(ctx, created, 201);
      } catch (err) {
        handleCommercialLoopError(ctx, err);
      }
      await next();
    },

    plrUpdate: async (ctx, next) => {
      try {
        const actor = await resolveTrustedActor(ctx, db);
        assertFinancialRole(actor, COMMERCIAL_FINANCIAL_WRITE_ROLES, '更新上市后商业复盘');
        const body = getRequestBody(ctx);
        const id = resolveIntParam(ctx, body, 'id');
        const { id: _ignored, ...patch } = body;
        const updated = await updatePostLaunchReview(db, id, patch, actor);
        sendJson(ctx, updated);
      } catch (err) {
        handleCommercialLoopError(ctx, err);
      }
      await next();
    },
  };
}
