import { canManageSunset, readSunsetState, requireManager, updateSunsetState } from './sunset-controls';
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
  getCadPilotDashboard,
  recordCadPilotHeartbeat,
  registerCadPilotAgent,
  verifyCadPilotAgent,
} from './cad-pilot-service';
import {
  assertWave4Authenticated,
  isUniqueConstraintError,
  normalizeRoleList,
  parseNumericUserId,
  sanitizeWave4ActorName,
  toPlain,
  Wave4ReadinessError,
  type Wave4ReadinessActor,
} from './errors';
import {
  getFeishuSunsetReadiness,
  type FeishuSunsetOptions,
} from './feishu-sunset-service';
import {
  approveSapWritebackStaging,
  createSapWritebackStaging,
  executeSapWritebackDryRun,
  listSapWritebackStagings,
  revalidateSapWritebackStaging,
} from './sap-writeback-staging-service';

export const WAVE4_READINESS_ACTION_NAMES = [
  'sapWritebackList',
  'sapWritebackCreate',
  'sapWritebackRevalidate',
  'sapWritebackApprove',
  'sapWritebackDryRun',
  'feishuSunsetReadiness', 'feishuSunsetControls', 'feishuSunsetUpdate',
  'cadPilotList',
  'cadPilotRegister',
  'cadPilotHeartbeat',
  'cadPilotVerify',
] as const;

export type Wave4ReadinessActionName = (typeof WAVE4_READINESS_ACTION_NAMES)[number];

/**
 * Restricted collections excluded from NocoBase default `loggedIn` native REST `list`/`get`
 * so all reads and writes MUST pass through RBAC/SoD/zero-PII guarded `plmWorkbench:*` actions.
 */
export const WAVE4_READINESS_RESTRICTED_REST_COLLECTION_NAMES = [
  'rd_sap_writeback_staging',
  'rd_cad_pilot_agents',
] as const;

export type Wave4ReadinessPluginLike = { db: Database } | Database;

const GUEST_IDENTIFIERS = new Set(['anonymous', 'guest']);

function resolvePluginDb(pluginOrDb: Wave4ReadinessPluginLike): Database {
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
    // Fail closed when rolesUsers lookup errors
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
 * Resolves the authenticated actor strictly from canonical DB roles (fail-closed).
 * NEVER reads `X-Role`, `ctx.state.currentRole`, or unverified client `user.roles`.
 */
export async function resolveTrustedWave4Actor(
  ctx: ActionContext,
  db: Database,
): Promise<Wave4ReadinessActor> {
  await hydrateNocoBaseAuthIfNeeded(ctx);

  const user = ctx.state?.currentUser;
  if (!user || typeof user !== 'object') {
    throw new Wave4ReadinessError('UNAUTHORIZED', 401, '请先登录研发工作台有效账号后再执行此操作');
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
    throw new Wave4ReadinessError('UNAUTHORIZED', 401, '访客或匿名会话无权访问 Wave 4 就绪工作台');
  }

  const numericUserId = parseNumericUserId(rawId);
  if (numericUserId === null) {
    throw new Wave4ReadinessError('UNAUTHORIZED', 401, '无效的用户 ID 格式，拒绝访问');
  }

  const lookupDb = (ctx.db as Database | undefined) ?? db;
  const { roles: rawDbRoles } = await queryCanonicalDbRoles(lookupDb, rawId);

  const nonGuestRoles = rawDbRoles.filter((r) => !GUEST_IDENTIFIERS.has(r.toLowerCase()));
  if (rawDbRoles.length > 0 && nonGuestRoles.length === 0) {
    throw new Wave4ReadinessError('UNAUTHORIZED', 401, '访客或匿名角色无权访问 Wave 4 就绪工作台');
  }
  if (nonGuestRoles.length === 0) {
    throw new Wave4ReadinessError(
      'FORBIDDEN',
      403,
      '当前账号未分配有效的研发工作台业务角色（或角色表不可用），拒绝访问',
    );
  }

  const rawDisplayName =
    (typeof user.nickname === 'string' && user.nickname.trim()) ||
    (typeof user.username === 'string' && user.username.trim()) ||
    '';

  const actor: Wave4ReadinessActor = {
    userId: rawId,
    numericUserId,
    name: sanitizeWave4ActorName(rawDisplayName, rawId, nonGuestRoles),
    roles: nonGuestRoles,
  };
  assertWave4Authenticated(actor);
  return actor;
}

function handleWave4ActionError(ctx: ActionContext, error: unknown): void {
  if (error instanceof Wave4ReadinessError) {
    sendError(ctx, error.status, error.code, error.message, error.details);
    return;
  }
  if (isUniqueConstraintError(error)) {
    sendError(ctx, 409, 'DUPLICATE_RECORD', '记录唯一键冲突，请刷新后重试');
    return;
  }
  console.error('[wave4-readiness] internal action error:', error);
  sendError(ctx, 500, 'WAVE4_READINESS_INTERNAL_ERROR', 'Wave 4 就绪工作台服务内部错误');
}

function mergeIdAndLockFromQuery(ctx: ActionContext, body: Record<string, unknown>): Record<string, unknown> {
  const queryId = parseOptionalInt(getQueryString(ctx, 'id'));
  const queryLock = parseOptionalInt(getQueryString(ctx, 'expected_lock_version'));
  return {
    ...body,
    ...(queryId !== undefined && body.id === undefined ? { id: queryId } : {}),
    ...(queryLock !== undefined && body.expected_lock_version === undefined
      ? { expected_lock_version: queryLock }
      : {}),
  };
}

export function createWave4ReadinessActions(
  plugin: Wave4ReadinessPluginLike,
  options: FeishuSunsetOptions = {},
): Record<Wave4ReadinessActionName, ResourcerActionHandler> {
  const db = resolvePluginDb(plugin);

  return {
    sapWritebackList: async (ctx, next) => {
      try {
        const actor = await resolveTrustedWave4Actor(ctx, db);
        const result = await listSapWritebackStagings(
          db,
          {
            q: getQueryString(ctx, 'q'),
            operation_type: getQueryString(ctx, 'operation_type') as any,
            status: getQueryString(ctx, 'status') as any,
            page: parseOptionalInt(getQueryString(ctx, 'page')),
            pageSize: parseOptionalInt(getQueryString(ctx, 'pageSize')),
          },
          actor,
        );
        sendJson(ctx, result);
      } catch (err) {
        handleWave4ActionError(ctx, err);
      }
      await next();
    },

    sapWritebackCreate: async (ctx, next) => {
      try {
        const actor = await resolveTrustedWave4Actor(ctx, db);
        const body = getRequestBody(ctx);
        const created = await createSapWritebackStaging(db, body as any, actor);
        sendJson(ctx, created, 201);
      } catch (err) {
        handleWave4ActionError(ctx, err);
      }
      await next();
    },

    sapWritebackRevalidate: async (ctx, next) => {
      try {
        const actor = await resolveTrustedWave4Actor(ctx, db);
        const payload = mergeIdAndLockFromQuery(ctx, getRequestBody(ctx));
        const updated = await revalidateSapWritebackStaging(db, payload as any, actor);
        sendJson(ctx, updated);
      } catch (err) {
        handleWave4ActionError(ctx, err);
      }
      await next();
    },

    sapWritebackApprove: async (ctx, next) => {
      try {
        const actor = await resolveTrustedWave4Actor(ctx, db);
        const payload = mergeIdAndLockFromQuery(ctx, getRequestBody(ctx));
        const updated = await approveSapWritebackStaging(db, payload as any, actor);
        sendJson(ctx, updated);
      } catch (err) {
        handleWave4ActionError(ctx, err);
      }
      await next();
    },

    sapWritebackDryRun: async (ctx, next) => {
      try {
        const actor = await resolveTrustedWave4Actor(ctx, db);
        const payload = mergeIdAndLockFromQuery(ctx, getRequestBody(ctx));
        const updated = await executeSapWritebackDryRun(db, payload as any, actor);
        sendJson(ctx, updated);
      } catch (err) {
        handleWave4ActionError(ctx, err);
      }
      await next();
    },

    feishuSunsetControls: async (ctx, next) => {
      try {
        requireManager(await resolveTrustedWave4Actor(ctx, db));
        sendJson(ctx, await readSunsetState(db));
      } catch (err) {
        handleWave4ActionError(ctx, err);
      }
      await next();
    },

    feishuSunsetUpdate: async (ctx, next) => {
      try {
        const actor = await resolveTrustedWave4Actor(ctx, db);
        requireManager(actor);
        if (ctx.request?.method?.toUpperCase() !== 'POST') {
          throw new Wave4ReadinessError('METHOD_NOT_ALLOWED', 405, '请使用 POST 提交');
        }
        sendJson(ctx, await updateSunsetState(db, actor, getRequestBody(ctx)));
      } catch (err) {
        handleWave4ActionError(ctx, err);
      }
      await next();
    },

    feishuSunsetReadiness: async (ctx, next) => {
      try {
        const actor = await resolveTrustedWave4Actor(ctx, db);
        const report = await getFeishuSunsetReadiness(db, options);
        sendJson(ctx, { ...report, canManage: canManageSunset(actor) });
      } catch (err) {
        handleWave4ActionError(ctx, err);
      }
      await next();
    },

    cadPilotList: async (ctx, next) => {
      try {
        const actor = await resolveTrustedWave4Actor(ctx, db);
        const dashboard = await getCadPilotDashboard(
          db,
          {
            cad_tool: getQueryString(ctx, 'cad_tool') as any,
            status: getQueryString(ctx, 'status') as any,
            q: getQueryString(ctx, 'q'),
          },
          actor,
        );
        sendJson(ctx, dashboard);
      } catch (err) {
        handleWave4ActionError(ctx, err);
      }
      await next();
    },

    cadPilotRegister: async (ctx, next) => {
      try {
        const actor = await resolveTrustedWave4Actor(ctx, db);
        const body = getRequestBody(ctx);
        const created = await registerCadPilotAgent(db, body as any, actor);
        sendJson(ctx, created, 201);
      } catch (err) {
        handleWave4ActionError(ctx, err);
      }
      await next();
    },

    cadPilotHeartbeat: async (ctx, next) => {
      try {
        const actor = await resolveTrustedWave4Actor(ctx, db);
        const body = getRequestBody(ctx);
        const updated = await recordCadPilotHeartbeat(db, body as any, actor);
        sendJson(ctx, updated);
      } catch (err) {
        handleWave4ActionError(ctx, err);
      }
      await next();
    },

    cadPilotVerify: async (ctx, next) => {
      try {
        const actor = await resolveTrustedWave4Actor(ctx, db);
        const payload = mergeIdAndLockFromQuery(ctx, getRequestBody(ctx));
        const updated = await verifyCadPilotAgent(db, payload as any, actor);
        sendJson(ctx, updated);
      } catch (err) {
        handleWave4ActionError(ctx, err);
      }
      await next();
    },
  };
}
