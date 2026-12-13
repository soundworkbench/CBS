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
  assertFirmwareAuthenticated,
  FirmwareBomError,
  isUniqueConstraintError,
  normalizeRoleList,
  parseNumericUserId,
  sanitizeFirmwareActorName,
  toPlain,
  type FirmwareBomActor,
} from './errors';
import {
  listFirmwareReleases,
  transitionFirmwareLifecycle,
  upsertFirmwareRelease,
} from './firmware-service';
import {
  deleteHwFwCompat,
  getProductSoftwareBom,
  listHwFwCompat,
  upsertHwFwCompat,
} from './hw-fw-compat-service';

export const FIRMWARE_BOM_ACTION_NAMES = [
  'firmwareList',
  'firmwareUpsert',
  'firmwareTransition',
  'hwFwCompatList',
  'hwFwCompatUpsert',
  'hwFwCompatDelete',
  'productSoftwareBomGet',
] as const;

export type FirmwareBomActionName = (typeof FIRMWARE_BOM_ACTION_NAMES)[number];

export type FirmwareBomPluginLike = { db: Database } | Database;

const GUEST_IDENTIFIERS = new Set(['anonymous', 'guest']);

function resolvePluginDb(pluginOrDb: FirmwareBomPluginLike): Database {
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
    // Fail closed when DB role table lookup fails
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
 * Resolves the authenticated actor and canonical DB-backed roles.
 * Strictly fail-closed:
 * - Rejects unauthenticated / guest / anonymous sessions with 401.
 * - NEVER reads client-supplied `X-Role` header or `ctx.state.currentRole`.
 * - Sanitizes actor display name so emails/PII are never stored in DB columns.
 */
async function resolveTrustedFirmwareActor(
  ctx: ActionContext,
  db: Database,
): Promise<FirmwareBomActor> {
  await hydrateNocoBaseAuthIfNeeded(ctx);

  const user = ctx.state?.currentUser;
  if (!user || typeof user !== 'object') {
    throw new FirmwareBomError('UNAUTHORIZED', 401, '请先登录研发工作台有效账号后再执行此操作');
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
    throw new FirmwareBomError('UNAUTHORIZED', 401, '访客或匿名会话无权访问固件与软硬配套库');
  }

  const lookupDb = (ctx.db as Database | undefined) ?? db;
  const { roles: rawDbRoles } = await queryCanonicalDbRoles(lookupDb, rawId);

  // Strictly Fail-Closed: ONLY trust canonical DB roles (never user.roles, X-Role, or currentRole)
  const nonGuestRoles = rawDbRoles.filter((r) => !GUEST_IDENTIFIERS.has(r.toLowerCase()));
  if (rawDbRoles.length > 0 && nonGuestRoles.length === 0) {
    throw new FirmwareBomError('UNAUTHORIZED', 401, '访客或匿名角色无权访问固件与软硬配套库');
  }
  if (nonGuestRoles.length === 0) {
    throw new FirmwareBomError(
      'FORBIDDEN',
      403,
      '当前账号未分配有效的研发工作台业务角色（或角色表不可用），拒绝访问',
    );
  }

  const rawDisplayName =
    (typeof user.nickname === 'string' && user.nickname.trim()) ||
    (typeof user.username === 'string' && user.username.trim()) ||
    '';

  const actor: FirmwareBomActor = {
    userId: rawId,
    numericUserId: parseNumericUserId(rawId),
    name: sanitizeFirmwareActorName(rawDisplayName, rawId, nonGuestRoles),
    roles: nonGuestRoles,
  };
  assertFirmwareAuthenticated(actor);
  return actor;
}

function handleFirmwareBomActionError(ctx: ActionContext, error: unknown): void {
  if (error instanceof FirmwareBomError) {
    sendError(ctx, error.status, error.code, error.message, error.details);
    return;
  }
  if (isUniqueConstraintError(error)) {
    sendError(ctx, 409, 'DUPLICATE_RECORD', '固件版本或软硬配套唯一键冲突，请刷新后重试');
    return;
  }
  console.error('[firmware-bom] internal action error:', error);
  sendError(ctx, 500, 'FIRMWARE_BOM_INTERNAL_ERROR', '嵌入式固件与软硬配套服务内部错误');
}

export function createFirmwareBomActions(
  plugin: FirmwareBomPluginLike,
): Record<FirmwareBomActionName, ResourcerActionHandler> {
  const db = resolvePluginDb(plugin);

  return {
    firmwareList: async (ctx, next) => {
      try {
        await resolveTrustedFirmwareActor(ctx, db);
        const result = await listFirmwareReleases(db, {
          q: getQueryString(ctx, 'q'),
          firmware_code: getQueryString(ctx, 'firmware_code'),
          firmware_kind: getQueryString(ctx, 'firmware_kind') as any,
          target_mcu: getQueryString(ctx, 'target_mcu'),
          lifecycle_state: getQueryString(ctx, 'lifecycle_state') as any,
          page: parseOptionalInt(getQueryString(ctx, 'page')),
          pageSize: parseOptionalInt(getQueryString(ctx, 'pageSize')),
        });
        sendJson(ctx, result);
      } catch (err) {
        handleFirmwareBomActionError(ctx, err);
      }
      await next();
    },

    firmwareUpsert: async (ctx, next) => {
      try {
        const actor = await resolveTrustedFirmwareActor(ctx, db);
        const body = getRequestBody(ctx);
        const queryId = parseOptionalInt(getQueryString(ctx, 'id'));
        const payload = queryId !== undefined && body.id === undefined ? { ...body, id: queryId } : body;
        const isCreate = payload.id === undefined || payload.id === null || payload.id === '';
        const record = await upsertFirmwareRelease(db, payload, actor);
        sendJson(ctx, record, isCreate ? 201 : 200);
      } catch (err) {
        handleFirmwareBomActionError(ctx, err);
      }
      await next();
    },

    firmwareTransition: async (ctx, next) => {
      try {
        const actor = await resolveTrustedFirmwareActor(ctx, db);
        const body = getRequestBody(ctx);
        const queryId = parseOptionalInt(getQueryString(ctx, 'id'));
        const payload = queryId !== undefined && body.id === undefined ? { ...body, id: queryId } : body;
        const updated = await transitionFirmwareLifecycle(db, payload, actor);
        sendJson(ctx, updated);
      } catch (err) {
        handleFirmwareBomActionError(ctx, err);
      }
      await next();
    },

    hwFwCompatList: async (ctx, next) => {
      try {
        await resolveTrustedFirmwareActor(ctx, db);
        const result = await listHwFwCompat(db, {
          product_sap_code: getQueryString(ctx, 'product_sap_code'),
          hw_board_sap_code: getQueryString(ctx, 'hw_board_sap_code'),
          hw_rev: getQueryString(ctx, 'hw_rev'),
          firmware_release_id: parseOptionalInt(getQueryString(ctx, 'firmware_release_id')),
          compat_status: getQueryString(ctx, 'compat_status') as any,
        });
        sendJson(ctx, result);
      } catch (err) {
        handleFirmwareBomActionError(ctx, err);
      }
      await next();
    },

    hwFwCompatUpsert: async (ctx, next) => {
      try {
        const actor = await resolveTrustedFirmwareActor(ctx, db);
        const body = getRequestBody(ctx);
        const queryId = parseOptionalInt(getQueryString(ctx, 'id'));
        const payload = queryId !== undefined && body.id === undefined ? { ...body, id: queryId } : body;
        const record = await upsertHwFwCompat(db, payload, actor);
        sendJson(ctx, record);
      } catch (err) {
        handleFirmwareBomActionError(ctx, err);
      }
      await next();
    },

    hwFwCompatDelete: async (ctx, next) => {
      try {
        const actor = await resolveTrustedFirmwareActor(ctx, db);
        const body = getRequestBody(ctx);
        const queryId = parseOptionalInt(getQueryString(ctx, 'id'));
        const queryLock = parseOptionalInt(getQueryString(ctx, 'expected_lock_version'));
        const payload = {
          ...body,
          ...(queryId !== undefined && body.id === undefined ? { id: queryId } : {}),
          ...(queryLock !== undefined && body.expected_lock_version === undefined
            ? { expected_lock_version: queryLock }
            : {}),
        };
        const result = await deleteHwFwCompat(db, payload, actor);
        sendJson(ctx, result);
      } catch (err) {
        handleFirmwareBomActionError(ctx, err);
      }
      await next();
    },

    productSoftwareBomGet: async (ctx, next) => {
      try {
        await resolveTrustedFirmwareActor(ctx, db);
        const productSapCode = String(
          getQueryString(ctx, 'product_sap_code') ??
            getQueryString(ctx, 'productSapCode') ??
            ctx.action?.params?.filterByTk ??
            '',
        ).trim();
        const result = await getProductSoftwareBom(db, productSapCode);
        sendJson(ctx, result);
      } catch (err) {
        handleFirmwareBomActionError(ctx, err);
      }
      await next();
    },
  };
}
