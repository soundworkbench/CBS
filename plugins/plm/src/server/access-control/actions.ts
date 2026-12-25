import type { Database } from '@nocobase/database';
import type { ActionContext, Plugin } from '@nocobase/server';
import {
  computeWorkbenchCapabilities,
  type AccessAllowlistToggleInput,
  type AccessAllowlistUpsertInput,
  type AccessMemberRolesUpdateInput,
  type AccessProfileMeResponse,
} from '../../shared/access-control/index';
import { projectDeletionRole } from '../rbac-policy';
import { safeDisplayName } from '../pii-guard';
import { getActorFromContext, getQueryString, getRequestBody, sendError } from '../auth-helpers';
import {
  parseOptionalInt,
  sendJson,
  type ResourcerActionHandler,
} from '../plugin-action-helpers';
import {
  listAccessAllowlist,
  toggleAccessAllowlistStatus,
  upsertAccessAllowlist,
} from './allowlist-service';
import { listAccessAuditLogs } from './audit-log-service';
import { requireAccessAdminActor, resolveTrustedAccessActor } from './auth-resolver';
import {
  ACCESS_CONTROL_RESTRICTED_REST_COLLECTION_NAMES,
  RESTRICTED_REST_COLLECTION_NAMES,
} from './collections';
import { AccessControlError, isUniqueConstraintError } from './errors';
import { listAccessMembers, updateAccessMemberRoles } from './member-service';

export {
  ACCESS_CONTROL_RESTRICTED_REST_COLLECTION_NAMES,
  RESTRICTED_REST_COLLECTION_NAMES,
};

export const ACCESS_CONTROL_ACTION_NAMES = [
  'accessProfileMe',
  'accessMembersList',
  'accessMemberRolesUpdate',
  'accessAllowlistList',
  'accessAllowlistUpsert',
  'accessAllowlistToggle',
  'accessAuditLogsList',
] as const;

export type AccessControlActionName = (typeof ACCESS_CONTROL_ACTION_NAMES)[number];

export type AccessControlPluginLike = Plugin | { db: Database } | Database;

function extractDb(pluginOrDb: AccessControlPluginLike): Database {
  if (pluginOrDb && typeof pluginOrDb === 'object' && 'db' in pluginOrDb && pluginOrDb.db) {
    return pluginOrDb.db;
  }
  return pluginOrDb as Database;
}

function handleAccessControlActionError(ctx: ActionContext, error: unknown): void {
  if (error instanceof AccessControlError) {
    sendError(ctx, error.status, error.code, error.message, error.details);
    return;
  }
  if (isUniqueConstraintError(error)) {
    sendError(ctx, 409, 'DUPLICATE_RECORD', '记录唯一键冲突，请刷新后重试');
    return;
  }
  console.error('[access-control] internal action error:', error);
  sendError(ctx, 500, 'ACCESS_CONTROL_INTERNAL_ERROR', '权限与成员治理服务内部错误');
}

export function createAccessControlActions(
  pluginOrDb: AccessControlPluginLike,
): Record<AccessControlActionName, ResourcerActionHandler> {
  const db = extractDb(pluginOrDb);

  return {
    accessProfileMe: async (ctx, next) => {
      try {
        const actor = await resolveTrustedAccessActor(ctx, db);
        if (!actor.rolesVerifiedFromDb) {
          throw new AccessControlError('AUTH_ROLE_VERIFICATION_FAILED', 503, '无法核验当前账号的数据库角色');
        }
        const computed = computeWorkbenchCapabilities(actor.effectiveRoles, {
          rolesVerifiedFromDb: actor.rolesVerifiedFromDb,
        });
        const payload: AccessProfileMeResponse = {
          userId: actor.userId,
          displayName: safeDisplayName(getActorFromContext(ctx).name),
          roles: actor.effectiveRoles,
          standardRoles: computed.standardRoles,
          primaryRole: computed.primaryRole,
          primaryRoleLabel: computed.primaryRoleLabel,
          isAdmin: computed.isAdmin,
          accessAdminEnabled: process.env.RD_ACCESS_ADMIN_ENABLED === 'true',
          capabilities: { ...computed.capabilities, canDeleteProject: !!projectDeletionRole(actor.effectiveRoles) },
        };
        sendJson(ctx, payload);
      } catch (err) {
        handleAccessControlActionError(ctx, err);
      }
      await next();
    },

    accessMembersList: async (ctx, next) => {
      try {
        await requireAccessAdminActor(ctx, db, '检索研发成员与角色列表');
        const result = await listAccessMembers(db, {
          role: getQueryString(ctx, 'role'),
          status: getQueryString(ctx, 'status'),
          search: getQueryString(ctx, 'search'),
          page: parseOptionalInt(getQueryString(ctx, 'page')),
          pageSize: parseOptionalInt(getQueryString(ctx, 'pageSize')),
        });
        sendJson(ctx, result);
      } catch (err) {
        handleAccessControlActionError(ctx, err);
      }
      await next();
    },

    accessMemberRolesUpdate: async (ctx, next) => {
      try {
        const actor = await requireAccessAdminActor(ctx, db, '调整研发成员标准角色');
        const body = getRequestBody(ctx) as unknown as AccessMemberRolesUpdateInput;
        const result = await updateAccessMemberRoles(db, body, actor);
        sendJson(ctx, result);
      } catch (err) {
        handleAccessControlActionError(ctx, err);
      }
      await next();
    },

    accessAllowlistList: async (ctx, next) => {
      try {
        await requireAccessAdminActor(ctx, db, '检索动态试用准入白名单');
        const result = await listAccessAllowlist(db, {
          identifierType: getQueryString(ctx, 'identifierType'),
          status: getQueryString(ctx, 'status'),
          search: getQueryString(ctx, 'search'),
          page: parseOptionalInt(getQueryString(ctx, 'page')),
          pageSize: parseOptionalInt(getQueryString(ctx, 'pageSize')),
        });
        sendJson(ctx, result);
      } catch (err) {
        handleAccessControlActionError(ctx, err);
      }
      await next();
    },

    accessAllowlistUpsert: async (ctx, next) => {
      try {
        const actor = await requireAccessAdminActor(ctx, db, '新增或更新试用白名单');
        const body = getRequestBody(ctx) as unknown as AccessAllowlistUpsertInput;
        const result = await upsertAccessAllowlist(db, body, actor);
        sendJson(ctx, result, result.createdCount > 0 && result.updatedCount === 0 ? 201 : 200);
      } catch (err) {
        handleAccessControlActionError(ctx, err);
      }
      await next();
    },

    accessAllowlistToggle: async (ctx, next) => {
      try {
        const actor = await requireAccessAdminActor(ctx, db, '切换试用白名单启用状态');
        const body = getRequestBody(ctx) as Record<string, unknown>;
        const idFromQuery = getQueryString(ctx, 'id');
        const payload: AccessAllowlistToggleInput = {
          ...(body as unknown as AccessAllowlistToggleInput),
          id:
            body.id !== undefined && body.id !== null && String(body.id).trim() !== ''
              ? (body.id as string | number)
              : (idFromQuery ?? ''),
        };
        const result = await toggleAccessAllowlistStatus(db, payload, actor);
        sendJson(ctx, result);
      } catch (err) {
        handleAccessControlActionError(ctx, err);
      }
      await next();
    },

    accessAuditLogsList: async (ctx, next) => {
      try {
        await requireAccessAdminActor(ctx, db, '检索权限与敏感操作审计台账');
        const result = await listAccessAuditLogs(db, {
          eventType: getQueryString(ctx, 'eventType'),
          search: getQueryString(ctx, 'search'),
          page: parseOptionalInt(getQueryString(ctx, 'page')),
          pageSize: parseOptionalInt(getQueryString(ctx, 'pageSize')),
        });
        sendJson(ctx, result);
      } catch (err) {
        handleAccessControlActionError(ctx, err);
      }
      await next();
    },
  };
}
