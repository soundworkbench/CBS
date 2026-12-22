import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import {
  getActorFromContext,
  getRequestBody,
  hydrateNocoBaseAuthIfNeeded,
  isAuthorizedForSync,
  sendError,
} from '../auth-helpers';
import {
  sendJson,
  type ResourcerActionHandler,
} from '../plugin-action-helpers';
import { PlmServiceError } from '../plm/common';
import {
  assertWave2Authenticated,
  assertWave2HasAllowedRole,
  isWave2UniqueConstraintError,
  normalizeRoleList,
  WAVE2_AVL_IMPORT_ALLOWED_ROLES,
  WAVE2_CERT_IMPORT_ALLOWED_ROLES,
  WAVE2_RECONCILE_ALLOWED_ROLES,
  Wave2OpsError,
  type Wave2AuthenticatedActor,
} from './errors';
import {
  getInsightsReconcileStatus,
  InsightsReconcileRequestSchema,
  runThreeWayReconciliation,
} from './insights-reconciler';
import {
  bulkImportAvlSuppliers,
  bulkImportComplianceCerts,
} from './quality-bulk-import';

export const WAVE2_OPS_ACTION_NAMES = [
  'insightsReconcileStatus',
  'insightsReconcileRun',
  'plmComplianceBulkImport',
  'plmAvlBulkImport',
] as const;

const GUEST_IDENTIFIERS = new Set(['anonymous', 'guest']);

function toPlainRow(row: unknown): Record<string, any> {
  if (!row || typeof row !== 'object') return {};
  return typeof (row as any).toJSON === 'function' ? (row as any).toJSON() : (row as Record<string, any>);
}

/**
 * Resolves the authenticated actor and canonical DB-backed roles.
 * NEVER trusts client-supplied X-Role headers or unverified ctx.state.currentRole.
 */
async function resolveTrustedWave2Actor(
  ctx: ActionContext,
  db: Database,
  operation: 'import' | 'reconcile' = 'reconcile',
): Promise<{ userId: string; name: string; roles: string[] }> {
  await hydrateNocoBaseAuthIfNeeded(ctx);

  const user = ctx.state?.currentUser;
  if (!user || typeof user !== 'object') {
    throw new Wave2OpsError('UNAUTHORIZED', 401, '请先登录研发工作台有效账号后再执行此操作');
  }

  const baseActor = getActorFromContext(ctx);
  const rawUsername = String((user as any).username ?? '').trim().toLowerCase();
  if (
    !baseActor.userId ||
    GUEST_IDENTIFIERS.has(baseActor.userId.toLowerCase()) ||
    GUEST_IDENTIFIERS.has(rawUsername) ||
    (user as any).isGuest === true
  ) {
    throw new Wave2OpsError('UNAUTHORIZED', 401, '访客或匿名会话无权执行此操作，请先登录');
  }

  // Strictly query canonical roles from DB whenever rolesUsers or users repository is present
  const dbRoles = new Set<string>();
  let hasDbRoleSource = false;

  const lookupDb = (ctx.db as Database | undefined) ?? db;
  const userIdCandidates: Array<string | number> = [baseActor.userId];
  const numericId = Number(baseActor.userId);
  if (Number.isInteger(numericId) && String(numericId) === baseActor.userId) {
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
      // Also support snake_case user_id in custom/test schemas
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
    // Fail closed if DB role query errors when DB role source exists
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

  // Only fall back to currentUser.roles when no DB role repository exists (never trust X-Role / currentRole!)
  const resolvedRoles = hasDbRoleSource
    ? Array.from(dbRoles)
    : normalizeRoleList((user as any).roles);

  const actor: Wave2AuthenticatedActor = {
    userId: baseActor.userId,
    name: baseActor.name,
    roles: resolvedRoles,
  };
  assertWave2Authenticated(actor, operation);

  return {
    userId: actor.userId,
    name: actor.name,
    roles: resolvedRoles.filter((r) => !GUEST_IDENTIFIERS.has(r.toLowerCase())),
  };
}

function handleWave2OpsError(ctx: ActionContext, error: unknown): void {
  if (error instanceof Wave2OpsError) {
    sendError(ctx, error.status, error.code, error.message, error.details);
    return;
  }
  if (error instanceof PlmServiceError) {
    sendError(ctx, error.status, error.code, error.message, error.details);
    return;
  }
  if (isWave2UniqueConstraintError(error)) {
    sendError(ctx, 409, 'DUPLICATE_RECORD', '记录唯一键冲突，请刷新后重试');
    return;
  }
  console.error('[wave2-ops] internal action error:', error);
  sendError(ctx, 500, 'WAVE2_OPS_INTERNAL_ERROR', '三源对账与批量导入服务内部错误');
}

export function createWave2OpsActions(
  db: Database,
): Record<(typeof WAVE2_OPS_ACTION_NAMES)[number], ResourcerActionHandler> {
  return {
    insightsReconcileStatus: async (ctx, next) => {
      try {
        await resolveTrustedWave2Actor(ctx, db);
        sendJson(ctx, getInsightsReconcileStatus());
      } catch (err) {
        handleWave2OpsError(ctx, err);
      }
      await next();
    },

    insightsReconcileRun: async (ctx, next) => {
      try {
        const body = getRequestBody(ctx);
        const parsed = InsightsReconcileRequestSchema.safeParse(body);
        if (!parsed.success) {
          const msg = parsed.error.issues[0]?.message ?? '对账请求参数无效';
          throw new Wave2OpsError('INVALID_RECONCILE_INPUT', 400, `三源对账参数校验失败：${msg}`, {
            issues: parsed.error.issues.slice(0, 8),
          });
        }

        let actor: { userId: string; name: string; roles: string[] };
        if (parsed.data.trigger === 'scheduled' && (await isAuthorizedForSync(ctx))) {
          const base = getActorFromContext(ctx);
          actor = {
            userId: base.userId ?? 'system:scheduled-sync',
            name: base.userId ? base.name : '三源定时对账任务',
            roles: ['rd_meegle_sync'],
          };
        } else {
          const trusted = await resolveTrustedWave2Actor(ctx, db);
          actor = assertWave2HasAllowedRole(
            trusted,
            WAVE2_RECONCILE_ALLOWED_ROLES,
            '三源自动对账',
          );
        }

        const summary = await runThreeWayReconciliation(db, {
          marketingSkus: parsed.data.marketingSkus,
          forceRefreshPlanning: parsed.data.forceRefreshPlanning,
          trigger: parsed.data.trigger ?? 'manual',
          actor: { id: actor.userId, name: actor.name, roles: actor.roles },
        });
        sendJson(ctx, summary);
      } catch (err) {
        handleWave2OpsError(ctx, err);
      }
      await next();
    },

    plmComplianceBulkImport: async (ctx, next) => {
      try {
        const trusted = await resolveTrustedWave2Actor(ctx, db, 'import');
        const actor = assertWave2HasAllowedRole(
          trusted,
          WAVE2_CERT_IMPORT_ALLOWED_ROLES,
          '合规认证证书批量导入',
          'import',
        );
        const body = getRequestBody(ctx);
        const result = await bulkImportComplianceCerts(db, body, actor);
        sendJson(ctx, result);
      } catch (err) {
        handleWave2OpsError(ctx, err);
      }
      await next();
    },

    plmAvlBulkImport: async (ctx, next) => {
      try {
        const trusted = await resolveTrustedWave2Actor(ctx, db, 'import');
        const actor = assertWave2HasAllowedRole(
          trusted,
          WAVE2_AVL_IMPORT_ALLOWED_ROLES,
          '采购 AVL 优选清单批量导入',
          'import',
        );
        const body = getRequestBody(ctx);
        const result = await bulkImportAvlSuppliers(db, body, actor);
        sendJson(ctx, result);
      } catch (err) {
        handleWave2OpsError(ctx, err);
      }
      await next();
    },
  };
}
