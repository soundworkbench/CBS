import type { Database } from '@nocobase/database';
import type { ActionContext, Plugin } from '@nocobase/server';
import type {
  BomReuseSnapshotSaveInput,
  TechTrlCreateInput,
  TechTrlUpdateInput,
} from '../../shared/cbb-trl-score/index';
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
  calculateBomReuseScore,
  listBomReuseSnapshots,
  saveBomReuseSnapshot,
} from './cbb-reuse-scorer';
import {
  CBB_TRL_SCORE_RESTRICTED_REST_COLLECTION_NAMES,
  RESTRICTED_REST_COLLECTION_NAMES,
} from './collections';
import {
  CBB_TRL_SCORE_WRITE_ROLES,
  CbbTrlScoreError,
  isUniqueConstraintError,
  normalizeRoleList,
  parseNumericUserId,
  resolveActorRoleTitle,
  toPlainRow,
  type CbbTrlScoreActor,
} from './errors';
import {
  createTechTrlAssessment,
  deleteTechTrlAssessment,
  getProjectTrlBottleneck,
  getTechTrlAssessment,
  listTechTrlAssessments,
  updateTechTrlAssessment,
} from './tech-trl-service';

export {
  CBB_TRL_SCORE_RESTRICTED_REST_COLLECTION_NAMES,
  RESTRICTED_REST_COLLECTION_NAMES,
};

export const CBB_TRL_SCORE_ACTION_NAMES = [
  'bomReuseScore',
  'bomReuseSnapshotsList',
  'bomReuseSnapshotSave',
  'techTrlList',
  'techTrlGet',
  'techTrlCreate',
  'techTrlUpdate',
  'techTrlDelete',
  'techTrlProjectBottleneck',
] as const;

export type CbbTrlScoreActionName = (typeof CBB_TRL_SCORE_ACTION_NAMES)[number];

export type CbbTrlScorePluginLike = Plugin | { db: Database } | Database;

const GUEST_IDENTIFIERS = new Set(['anonymous', 'guest']);

function extractDb(pluginOrDb: CbbTrlScorePluginLike): Database {
  if (pluginOrDb && typeof pluginOrDb === 'object' && 'db' in pluginOrDb && pluginOrDb.db) {
    return pluginOrDb.db;
  }
  return pluginOrDb as Database;
}

/**
 * Strictly DB-only fail-closed actor & role resolver.
 * - Rejects unauthenticated or guest/anonymous sessions with 401.
 * - NEVER trusts client-supplied `X-Role`, `ctx.state.currentRole`, or session `user.roles`.
 * - Resolves canonical roles ONLY from DB (`rolesUsers` camelCase/snake_case, `users` fallback).
 * - When DB role sources are missing or queries fail, `rolesVerifiedFromDb = false` and `roles = []`
 *   so all write operations strictly fail closed with 403.
 * - Derives `actor.name` purely from canonical DB role titles (ZERO OIDC nickname/username PII).
 */
export async function resolveTrustedCbbTrlActor(
  ctx: ActionContext,
  db: Database,
): Promise<CbbTrlScoreActor> {
  await hydrateNocoBaseAuthIfNeeded(ctx);

  const user = ctx.state?.currentUser;
  if (!user || typeof user !== 'object') {
    throw new CbbTrlScoreError(
      'UNAUTHORIZED',
      401,
      '请先登录研发工作台有效账号后再访问 CBB 复用率与 TRL 成熟度服务',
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
    throw new CbbTrlScoreError(
      'UNAUTHORIZED',
      401,
      '访客或匿名会话无权访问 CBB 复用率与 TRL 成熟度服务，请先登录',
    );
  }

  const dbRoles = new Set<string>();
  let rolesVerifiedFromDb = false;

  const lookupDb = (ctx.db as Database | undefined) ?? db;
  const userIdCandidates: Array<string | number> = [rawId];
  const numericUserId = parseNumericUserId(rawId);
  if (numericUserId !== null) {
    userIdCandidates.push(numericUserId);
  }

  const collectRoleRows = (rows: unknown): void => {
    if (!Array.isArray(rows)) return;
    for (const r of rows) {
      const p = toPlainRow(r);
      const roleName = String(p.roleName ?? p.role_name ?? p.name ?? '').trim();
      if (roleName) dbRoles.add(roleName);
    }
  };

  try {
    const rolesUsersCol = lookupDb?.getCollection?.('rolesUsers');
    if (rolesUsersCol?.model && typeof rolesUsersCol.model.findAll === 'function') {
      for (const uid of userIdCandidates) {
        const rows = await rolesUsersCol.model.findAll({ where: { userId: uid } });
        collectRoleRows(rows);
        if (dbRoles.size > 0) break;
      }
      if (dbRoles.size === 0) {
        for (const uid of userIdCandidates) {
          const rows = await rolesUsersCol.model.findAll({ where: { user_id: uid } });
          collectRoleRows(rows);
          if (dbRoles.size > 0) break;
        }
      }
      rolesVerifiedFromDb = true;
    } else if (typeof lookupDb?.getRepository === 'function') {
      const rolesUsersRepo = lookupDb.getRepository('rolesUsers');
      if (rolesUsersRepo && typeof rolesUsersRepo.find === 'function') {
        for (const uid of userIdCandidates) {
          const rows = await rolesUsersRepo.find({ filter: { userId: uid } });
          collectRoleRows(rows);
          if (dbRoles.size > 0) break;
        }
        if (dbRoles.size === 0) {
          for (const uid of userIdCandidates) {
            const rows = await rolesUsersRepo.find({ filter: { user_id: uid } });
            collectRoleRows(rows);
            if (dbRoles.size > 0) break;
          }
        }
        rolesVerifiedFromDb = true;
      }
    }
  } catch {
    // Query failure must NOT mark DB roles as verified; try users fallback below
  }

  if (dbRoles.size === 0) {
    try {
      const usersRepo =
        typeof lookupDb?.getRepository === 'function' ? lookupDb.getRepository('users') : null;
      if (usersRepo && typeof usersRepo.findOne === 'function') {
        for (const uid of userIdCandidates) {
          const record = await usersRepo.findOne({ filterByTk: uid, appends: ['roles'] });
          if (record) {
            const plain = toPlainRow(record);
            for (const r of normalizeRoleList(plain.roles)) {
              dbRoles.add(r);
            }
            if (dbRoles.size > 0) break;
          }
        }
        rolesVerifiedFromDb = true;
      } else {
        const usersCol = lookupDb?.getCollection?.('users');
        if (usersCol?.model && typeof usersCol.model.findOne === 'function') {
          for (const uid of userIdCandidates) {
            const record = await usersCol.model.findOne({ where: { id: uid } });
            if (record) {
              const plain = toPlainRow(record);
              for (const r of normalizeRoleList(plain.roles)) {
                dbRoles.add(r);
              }
              if (dbRoles.size > 0) break;
            }
          }
          rolesVerifiedFromDb = true;
        }
      }
    } catch {
      // Fail-closed: leave rolesVerifiedFromDb unchanged
    }
  }

  // Strictly DB-only: NEVER fall back to session user.roles, currentRole, or X-Role
  const verifiedRoles = rolesVerifiedFromDb
    ? Array.from(dbRoles).filter((r) => !GUEST_IDENTIFIERS.has(r.toLowerCase()))
    : [];

  return {
    userId: rawId,
    numericUserId,
    name: resolveActorRoleTitle(verifiedRoles),
    roles: verifiedRoles,
    rolesVerifiedFromDb,
  };
}

function assertHasWriteRole(actor: CbbTrlScoreActor, actionLabel: string): void {
  if (!actor.rolesVerifiedFromDb) {
    throw new CbbTrlScoreError(
      'FORBIDDEN',
      403,
      `数据库角色来源不可验证，已按 fail-closed 拒绝执行「${actionLabel}」`,
      { requiredRoles: [...CBB_TRL_SCORE_WRITE_ROLES], reason: 'db_role_source_unverified' },
    );
  }
  const allowed = actor.roles.some((r) =>
    (CBB_TRL_SCORE_WRITE_ROLES as readonly string[]).includes(r),
  );
  if (!allowed) {
    throw new CbbTrlScoreError(
      'FORBIDDEN',
      403,
      `当前账号角色无权执行「${actionLabel}」（仅限 ${CBB_TRL_SCORE_WRITE_ROLES.join(' / ')} 权限）`,
      { requiredRoles: [...CBB_TRL_SCORE_WRITE_ROLES] },
    );
  }
}

function handleCbbTrlActionError(ctx: ActionContext, error: unknown): void {
  if (error instanceof CbbTrlScoreError) {
    sendError(ctx, error.status, error.code, error.message, error.details);
    return;
  }
  if (isUniqueConstraintError(error)) {
    sendError(ctx, 409, 'DUPLICATE_RECORD', '记录唯一键冲突，请刷新后重试');
    return;
  }
  console.error('[cbb-trl-score] internal action error:', error);
  sendError(ctx, 500, 'CBB_TRL_SCORE_INTERNAL_ERROR', 'CBB 复用率与 TRL 成熟度服务内部错误');
}

export function createCbbTrlScoreActions(
  pluginOrDb: CbbTrlScorePluginLike,
): Record<CbbTrlScoreActionName, ResourcerActionHandler> {
  const db = extractDb(pluginOrDb);

  return {
    bomReuseScore: async (ctx, next) => {
      try {
        await resolveTrustedCbbTrlActor(ctx, db);
        const body = getRequestBody(ctx);
        const productSapCode =
          getQueryString(ctx, 'productSapCode') ??
          (typeof body.productSapCode === 'string' ? body.productSapCode : '');
        const projectCode =
          getQueryString(ctx, 'projectCode') ??
          (typeof body.projectCode === 'string' ? body.projectCode : undefined);
        const maxDepth =
          parseOptionalInt(getQueryString(ctx, 'maxDepth')) ??
          (typeof body.maxDepth === 'number' ? body.maxDepth : undefined);
        const bomKey =
          getQueryString(ctx, 'bomKey') ??
          (typeof body.bomKey === 'string' ? body.bomKey : undefined);
        const plant =
          getQueryString(ctx, 'plant') ??
          (typeof body.plant === 'string' ? body.plant : undefined);

        const result = await calculateBomReuseScore(db, {
          productSapCode,
          projectCode,
          maxDepth,
          bomKey,
          plant,
        });
        sendJson(ctx, result);
      } catch (err) {
        handleCbbTrlActionError(ctx, err);
      }
      await next();
    },

    bomReuseSnapshotsList: async (ctx, next) => {
      try {
        await resolveTrustedCbbTrlActor(ctx, db);
        const result = await listBomReuseSnapshots(db, {
          productSapCode: getQueryString(ctx, 'productSapCode'),
          projectCode: getQueryString(ctx, 'projectCode'),
          reuseGrade: getQueryString(ctx, 'reuseGrade'),
          limit: parseOptionalInt(getQueryString(ctx, 'limit')),
        });
        sendJson(ctx, result);
      } catch (err) {
        handleCbbTrlActionError(ctx, err);
      }
      await next();
    },

    bomReuseSnapshotSave: async (ctx, next) => {
      try {
        const actor = await resolveTrustedCbbTrlActor(ctx, db);
        assertHasWriteRole(actor, '保存整机 BOM CBB 复用率评审快照');
        const body = getRequestBody(ctx) as unknown as BomReuseSnapshotSaveInput;
        const result = await saveBomReuseSnapshot(db, body, actor);
        sendJson(ctx, result, 201);
      } catch (err) {
        handleCbbTrlActionError(ctx, err);
      }
      await next();
    },

    techTrlList: async (ctx, next) => {
      try {
        await resolveTrustedCbbTrlActor(ctx, db);
        const result = await listTechTrlAssessments(db, {
          techDomain: getQueryString(ctx, 'techDomain'),
          riskFlag: getQueryString(ctx, 'riskFlag'),
          projectCode: getQueryString(ctx, 'projectCode'),
          search: getQueryString(ctx, 'search'),
        });
        sendJson(ctx, result);
      } catch (err) {
        handleCbbTrlActionError(ctx, err);
      }
      await next();
    },

    techTrlGet: async (ctx, next) => {
      try {
        await resolveTrustedCbbTrlActor(ctx, db);
        const result = await getTechTrlAssessment(db, {
          id: parseOptionalInt(getQueryString(ctx, 'id')),
          techCode: getQueryString(ctx, 'techCode'),
        });
        sendJson(ctx, result);
      } catch (err) {
        handleCbbTrlActionError(ctx, err);
      }
      await next();
    },

    techTrlCreate: async (ctx, next) => {
      try {
        const actor = await resolveTrustedCbbTrlActor(ctx, db);
        assertHasWriteRole(actor, '新增核心技术 TRL 成熟度评估');
        const body = getRequestBody(ctx) as unknown as TechTrlCreateInput;
        const result = await createTechTrlAssessment(db, body, actor);
        sendJson(ctx, result, 201);
      } catch (err) {
        handleCbbTrlActionError(ctx, err);
      }
      await next();
    },

    techTrlUpdate: async (ctx, next) => {
      try {
        const actor = await resolveTrustedCbbTrlActor(ctx, db);
        assertHasWriteRole(actor, '更新核心技术 TRL 成熟度评估');
        const body = getRequestBody(ctx) as Record<string, unknown>;
        const idFromQuery = parseOptionalInt(getQueryString(ctx, 'id'));
        const payload: TechTrlUpdateInput = {
          ...(body as unknown as TechTrlUpdateInput),
          id:
            typeof body.id === 'number'
              ? body.id
              : typeof body.id === 'string' && body.id.trim()
                ? Number.parseInt(body.id, 10)
                : (idFromQuery ?? 0),
        };
        const result = await updateTechTrlAssessment(db, payload, actor);
        sendJson(ctx, result);
      } catch (err) {
        handleCbbTrlActionError(ctx, err);
      }
      await next();
    },

    techTrlDelete: async (ctx, next) => {
      try {
        const actor = await resolveTrustedCbbTrlActor(ctx, db);
        assertHasWriteRole(actor, '删除核心技术 TRL 成熟度评估');
        const body = getRequestBody(ctx);
        const id =
          parseOptionalInt(getQueryString(ctx, 'id')) ??
          (typeof body.id === 'number'
            ? body.id
            : typeof body.id === 'string'
              ? Number.parseInt(body.id, 10)
              : 0);
        const result = await deleteTechTrlAssessment(db, id);
        sendJson(ctx, result);
      } catch (err) {
        handleCbbTrlActionError(ctx, err);
      }
      await next();
    },

    techTrlProjectBottleneck: async (ctx, next) => {
      try {
        await resolveTrustedCbbTrlActor(ctx, db);
        const projectCode =
          getQueryString(ctx, 'projectCode') ??
          getQueryString(ctx, 'productSapCode') ??
          '';
        const result = await getProjectTrlBottleneck(db, projectCode);
        sendJson(ctx, result);
      } catch (err) {
        handleCbbTrlActionError(ctx, err);
      }
      await next();
    },
  };
}
