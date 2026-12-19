import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { computeWorkbenchCapabilities } from '../../shared/access-control';
import { AccessControlError } from '../access-control/errors';
import { getQueryString, getRequestBody, sendError } from '../auth-helpers';
import {
  parseOptionalInt,
  sendJson,
  type ResourcerActionHandler,
} from '../plugin-action-helpers';
import type { RdReadCache } from '../read-cache';
import { requireMcpAdminActor, resolveMcpSessionActor } from './auth-guard';
import {
  adminRevokeMcpKey,
  appendMcpAuditLog,
  createPersonalMcpKey,
  listAdminMcpAuditLogs,
  listAdminMcpKeys,
  listPersonalMcpAuditLogs,
  listPersonalMcpKeys,
  revokePersonalMcpKey,
} from './key-service';
import { handleMcpProtocolRequest } from './protocol-handler';
import { listVisibleMcpToolsForContext } from './tools';
import {
  MCP_ACTION_KINDS,
  MCP_ALLOWED_TTL_DAYS,
  MCP_AUDIT_STATUSES,
  MCP_ENDPOINT_PATH,
  MCP_MAX_ACTIVE_KEYS_PER_USER,
  McpServiceError,
  type McpActionKind,
  type McpAuditStatus,
  type McpKeyStatus,
} from './types';

export const MCP_TOKEN_ACTION_NAMES = ['mcp'] as const;

export const MCP_LOGGED_IN_ACTION_NAMES = [
  'mcpKeysList',
  'mcpKeyCreate',
  'mcpKeyRevoke',
  'mcpAuditList',
  'mcpAdminKeysList',
  'mcpAdminKeyRevoke',
  'mcpAdminAuditList',
] as const;

export const MCP_ALL_ACTION_NAMES = [
  ...MCP_TOKEN_ACTION_NAMES,
  ...MCP_LOGGED_IN_ACTION_NAMES,
] as const;

export interface CreateMcpActionsOptions {
  readCache?: RdReadCache;
  toolTimeoutMs?: number;
  nowMs?: () => number;
}

function resolveHttpMethod(ctx: ActionContext): string {
  return String(
    ctx.request?.method ?? (ctx as { method?: string }).method ?? 'GET',
  ).toUpperCase();
}

function handleMcpActionError(ctx: ActionContext, err: unknown): void {
  if (err instanceof McpServiceError || err instanceof AccessControlError) {
    sendError(ctx, err.status, err.code, err.message, err.details);
    return;
  }
  console.error('[mcp] internal action error:', err);
  sendError(ctx, 500, 'MCP_INTERNAL_ERROR', 'MCP 自助接入服务内部错误');
}

function parseAuditStatus(raw: string | undefined): McpAuditStatus | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  return (MCP_AUDIT_STATUSES as readonly string[]).includes(trimmed)
    ? (trimmed as McpAuditStatus)
    : undefined;
}

function parseActionKind(raw: string | undefined): McpActionKind | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  return (MCP_ACTION_KINDS as readonly string[]).includes(trimmed)
    ? (trimmed as McpActionKind)
    : undefined;
}

function parseKeyStatus(raw: string | undefined): McpKeyStatus | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  return trimmed === 'active' || trimmed === 'revoked' || trimmed === 'expired'
    ? trimmed
    : undefined;
}

export function createMcpActions(
  db: Database,
  options: CreateMcpActionsOptions = {},
): Record<string, ResourcerActionHandler> {
  const nowFn = options.nowMs ?? (() => Date.now());

  return {
    // ---- Single-Endpoint Streamable HTTP MCP (TOKEN_OR_ROLE_ACTIONS / public ACL + Fail-Closed Bearer Guard) ----
    mcp: async (ctx, next) => {
      await handleMcpProtocolRequest(ctx, db, options);
      await next();
    },

    // ---- Personal Self-Service: List caller's own keys (masked) & live capabilities ----
    mcpKeysList: async (ctx, next) => {
      try {
        const actor = await resolveMcpSessionActor(ctx, db);
        const nowMs = nowFn();
        const { items, total, activeCount } = await listPersonalMcpKeys(db, actor.userId, nowMs);
        const visibleTools = listVisibleMcpToolsForContext({
          canRead: actor.rolesVerifiedFromDb && actor.roles.length > 0,
          canWrite: actor.canWrite,
          canWriteProduct: actor.canWriteProduct,
          canViewFinancials: actor.canViewFinancials,
        });
        sendJson(ctx, {
          items,
          total,
          activeCount,
          maxActiveKeys: MCP_MAX_ACTIVE_KEYS_PER_USER,
          allowedTtlDays: [...MCP_ALLOWED_TTL_DAYS],
          endpointPath: MCP_ENDPOINT_PATH,
          canManageTeam: actor.canManageTeam,
          canManageMcpKeys: actor.rolesVerifiedFromDb && computeWorkbenchCapabilities(actor.roles).capabilities.canManageMcpKeys,
          canViewFinancials: actor.canViewFinancials,
          canWrite: actor.canWrite,
          canWriteProduct: actor.canWriteProduct,
          roles: actor.roles,
          availableToolsCount: visibleTools.length,
        });
      } catch (err) {
        handleMcpActionError(ctx, err);
      }
      await next();
    },

    // ---- Personal Self-Service: Create key (returns plaintext token ONCE) ----
    mcpKeyCreate: async (ctx, next) => {
      try {
        if (resolveHttpMethod(ctx) !== 'POST') {
          sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '创建 MCP 密钥仅支持 POST 请求');
          await next();
          return;
        }
        const actor = await resolveMcpSessionActor(ctx, db);
        if (!actor.rolesVerifiedFromDb || !computeWorkbenchCapabilities(actor.roles).capabilities.canManageMcpKeys) {
          throw new McpServiceError('MCP_KEY_CREATE_FORBIDDEN', 403, '仅管理员可创建个人密钥');
        }
        const body = getRequestBody(ctx);
        const nowMs = nowFn();
        const created = await createPersonalMcpKey(db, actor.userId, body, nowMs);
        try {
          await appendMcpAuditLog(
            db,
            {
              keyId: created.key.keyId,
              userId: actor.userId,
              toolName: 'mcp_key_create',
              actionKind: 'write',
              targetEntity: 'rd_mcp_api_keys',
              targetId: created.key.keyId,
              status: 'ok',
              deniedReason: '',
              durationMs: 0,
            },
            nowMs,
          );
        } catch {
          // Best-effort audit in minimal mock harnesses
        }
        sendJson(
          ctx,
          {
            ok: true,
            token: created.token,
            key: created.key,
            endpointPath: MCP_ENDPOINT_PATH,
          },
          201,
        );
      } catch (err) {
        handleMcpActionError(ctx, err);
      }
      await next();
    },

    // ---- Personal Self-Service: Revoke caller's own key ONLY ----
    mcpKeyRevoke: async (ctx, next) => {
      try {
        if (resolveHttpMethod(ctx) !== 'POST') {
          sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '吊销 MCP 密钥仅支持 POST 请求');
          await next();
          return;
        }
        const actor = await resolveMcpSessionActor(ctx, db);
        const body = getRequestBody(ctx);
        const result = await revokePersonalMcpKey(db, actor.userId, body, nowFn());
        sendJson(ctx, {
          ok: true,
          key: result.key,
          alreadyRevoked: result.alreadyRevoked,
        });
      } catch (err) {
        handleMcpActionError(ctx, err);
      }
      await next();
    },

    // ---- Personal Self-Service: List caller's own audit logs ----
    mcpAuditList: async (ctx, next) => {
      try {
        const actor = await resolveMcpSessionActor(ctx, db);
        const result = await listPersonalMcpAuditLogs(db, actor.userId, {
          keyId: getQueryString(ctx, 'keyId'),
          status: parseAuditStatus(getQueryString(ctx, 'status')),
          toolName: getQueryString(ctx, 'toolName'),
          actionKind: parseActionKind(getQueryString(ctx, 'actionKind')),
          limit: parseOptionalInt(getQueryString(ctx, 'limit')),
          offset: parseOptionalInt(getQueryString(ctx, 'offset')),
        });
        sendJson(ctx, result);
      } catch (err) {
        handleMcpActionError(ctx, err);
      }
      await next();
    },

    // ---- Admin Governance: List ALL users' masked keys with live safe display name & DB roles ----
    mcpAdminKeysList: async (ctx, next) => {
      try {
        await requireMcpAdminActor(ctx, db, '查看团队 MCP 密钥台账');
        const result = await listAdminMcpKeys(
          db,
          {
            userId: getQueryString(ctx, 'userId'),
            status: parseKeyStatus(getQueryString(ctx, 'status')),
            q: getQueryString(ctx, 'q'),
            limit: parseOptionalInt(getQueryString(ctx, 'limit')),
            offset: parseOptionalInt(getQueryString(ctx, 'offset')),
          },
          nowFn(),
        );
        sendJson(ctx, result);
      } catch (err) {
        handleMcpActionError(ctx, err);
      }
      await next();
    },

    // ---- Admin Governance: Force-revoke ANY user's key ----
    mcpAdminKeyRevoke: async (ctx, next) => {
      try {
        if (resolveHttpMethod(ctx) !== 'POST') {
          sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '管理员吊销 MCP 密钥仅支持 POST 请求');
          await next();
          return;
        }
        const admin = await requireMcpAdminActor(ctx, db, '强制吊销团队 MCP 密钥');
        const body = getRequestBody(ctx);
        const result = await adminRevokeMcpKey(db, admin.userId, body, nowFn());
        sendJson(ctx, {
          ok: true,
          key: result.key,
          alreadyRevoked: result.alreadyRevoked,
        });
      } catch (err) {
        handleMcpActionError(ctx, err);
      }
      await next();
    },

    // ---- Admin Governance: List team audit logs ----
    mcpAdminAuditList: async (ctx, next) => {
      try {
        await requireMcpAdminActor(ctx, db, '查看团队 MCP 调用审计');
        const result = await listAdminMcpAuditLogs(db, {
          userId: getQueryString(ctx, 'userId'),
          keyId: getQueryString(ctx, 'keyId'),
          status: parseAuditStatus(getQueryString(ctx, 'status')),
          toolName: getQueryString(ctx, 'toolName'),
          actionKind: parseActionKind(getQueryString(ctx, 'actionKind')),
          limit: parseOptionalInt(getQueryString(ctx, 'limit')),
          offset: parseOptionalInt(getQueryString(ctx, 'offset')),
        });
        sendJson(ctx, result);
      } catch (err) {
        handleMcpActionError(ctx, err);
      }
      await next();
    },
  };
}
