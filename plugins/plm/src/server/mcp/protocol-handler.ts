import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { DocRmaPilotError } from '../doc-rma-pilot/errors';
import { GtmServiceError } from '../gtm/guards';
import { InsightActionsError } from '../insight-actions/errors';
import { PlmServiceError } from '../plm/common';
import { TestMgmtError } from '../test-mgmt/errors';
import { AccessControlError } from '../access-control/errors';
import { getRequestBody } from '../auth-helpers';
import { CommercialLoopError } from '../commercial-loop/errors';
import type { NotificationApp } from '../ipd/formal-review-materials';
import { IpdServiceError } from '../ipd/index';
import { IpdOpsServiceError } from '../ipd-ops/errors';
import { ProductWorkbenchError } from '../product-workbench/errors';
import type { RdReadCache } from '../read-cache';
import { authenticateMcpBearerRequest } from './auth-guard';
import { appendMcpAuditLog } from './key-service';
import {
  executeMcpTool,
  getMcpToolByName,
  isToolAllowedForContext,
  listVisibleMcpToolsForContext,
  loadRuntimeMcpRolePolicy,
} from './tools';
import {
  MCP_DEFAULT_TOOL_TIMEOUT_MS,
  MCP_MAX_TOOL_TIMEOUT_MS,
  MCP_PROTOCOL_VERSION,
  MCP_SERVER_NAME,
  MCP_SERVER_VERSION,
  McpServiceError,
  type McpAuthenticatedContext,
} from './types';

export const MCP_SERVER_INSTRUCTIONS = [
  '本服务为产品工作台个人 MCP 接入端点（Streamable HTTP 2025-03-26）。',
  '1. 权限实时继承自您的数据库账号角色，变更或降权立即生效；只读角色仅暴露查询工具，财务受控域仅向授权财务视图角色开放。',
  '2. 所有编辑工具须先查询获取最新 lockVersion / expectedLockVersion（乐观锁并发控制），严禁提交个人邮箱、手机号或个人标识。',
  '3. 对飞书同步项目与任务的编辑会自动写入 local_edited_fields 防覆盖保护，后续同步不会覆盖本地修改。',
  '4. 硬删除、项目软删除、批量删除与回收站恢复、权限/白名单变更、系统配置及密钥签发吊销均属安全红线，永久禁止经由 MCP 执行。',
].join('\n');

export interface McpProtocolHandlerOptions {
  readCache?: RdReadCache;
  app?: NotificationApp;
  toolTimeoutMs?: number;
  rateLimits?: { read?: number; write?: number };
  nowMs?: () => number;
}

const minute = 60_000;
type Windows = { read: number[]; write: number[] };
const usage = new WeakMap<Database, { keys: Map<string, Windows>; sweepAt: number }>();

// Admission is synchronous so overlapping calls cannot claim the same slot.
function admitCall(db: Database, keyId: string, kind: 'read' | 'write', now: number,
  limits: McpProtocolHandlerOptions['rateLimits']): boolean {
  let state = usage.get(db);
  if (!state) {
    state = { keys: new Map(), sweepAt: now + minute };
    usage.set(db, state);
  }
  const cutoff = now - minute;
  if (now >= state.sweepAt) {
    for (const [id, windows] of state.keys) {
      if (Math.max(windows.read.at(-1) ?? -Infinity, windows.write.at(-1) ?? -Infinity) <= cutoff) {
        state.keys.delete(id);
      }
    }
    state.sweepAt = now + minute;
  }
  const windows = state.keys.get(keyId) ?? { read: [], write: [] };
  const calls = windows[kind];
  while (calls.length && calls[0] <= cutoff) calls.shift();
  if (calls.length >= (limits?.[kind] ?? (kind === 'read' ? 120 : 30))) return false;
  calls.push(now);
  state.keys.set(keyId, windows);
  return true;
}

function sendJsonRpc(
  ctx: ActionContext,
  payload: Record<string, unknown>,
  status = 200,
): void {
  ctx.withoutDataWrapping = true;
  ctx.status = status;
  const maybeSet = (ctx as unknown as { set?: (k: string, v: string) => void }).set;
  if (typeof maybeSet === 'function') {
    maybeSet.call(ctx, 'Content-Type', 'application/json; charset=utf-8');
  }
  ctx.body = payload;
}

function sendJsonRpcError(
  ctx: ActionContext,
  id: string | number | null,
  rpcCode: number,
  message: string,
  httpStatus: number,
  data?: Record<string, unknown>,
): void {
  sendJsonRpc(
    ctx,
    {
      jsonrpc: '2.0',
      id,
      error: {
        code: rpcCode,
        message,
        ...(data ? { data } : {}),
      },
    },
    httpStatus,
  );
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val && typeof val === 'object' && !Array.isArray(val));
}

function resolveRequestMethod(ctx: ActionContext): string {
  return String(
    ctx.request?.method ?? (ctx as { method?: string }).method ?? 'POST',
  ).toUpperCase();
}

function extractRawRpcPayload(ctx: ActionContext): Record<string, unknown> | null {
  const fromBody = ctx.request?.body;
  if (isPlainRecord(fromBody) && Object.keys(fromBody).length > 0) {
    return fromBody;
  }
  const fallback = getRequestBody(ctx);
  if (isPlainRecord(fallback) && Object.keys(fallback).length > 0) {
    return fallback;
  }
  return null;
}

function classifyToolError(err: unknown): {
  status: number;
  code: string;
  message: string;
} {
  if (
    err instanceof McpServiceError ||
    err instanceof IpdServiceError ||
    err instanceof IpdOpsServiceError ||
    err instanceof ProductWorkbenchError ||
    err instanceof CommercialLoopError ||
    err instanceof DocRmaPilotError ||
    err instanceof GtmServiceError ||
    err instanceof InsightActionsError ||
    err instanceof PlmServiceError ||
    err instanceof TestMgmtError ||
    err instanceof AccessControlError
  ) {
    return {
      status: err.status,
      code: err.code,
      message: err.message,
    };
  }
  return {
    status: 500,
    code: 'MCP_TOOL_INTERNAL_ERROR',
    message: '工具执行发生内部错误，请稍后重试',
  };
}

async function runWithTimeout<T>(
  timeoutMs: number,
  fn: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const effectiveTimeout = Math.min(
    Math.max(100, timeoutMs),
    MCP_MAX_TOOL_TIMEOUT_MS,
  );
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      fn(controller.signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(
            new McpServiceError(
              'MCP_TOOL_TIMEOUT',
              504,
              `MCP 工具执行超时（超过 ${effectiveTimeout}ms 上限）`,
            ),
          );
        }, effectiveTimeout);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

async function safeAppendAudit(
  db: Database,
  entry: Parameters<typeof appendMcpAuditLog>[1],
  nowMs: number,
): Promise<void> {
  try {
    await appendMcpAuditLog(db, entry, nowMs);
  } catch {
    // Never mask primary JSON-RPC response if audit write fails in degraded mock environments
  }
}

export async function handleMcpProtocolRequest(
  ctx: ActionContext,
  db: Database,
  options: McpProtocolHandlerOptions = {},
): Promise<void> {
  const nowFn = options.nowMs ?? (() => Date.now());
  const nowMs = nowFn();
  const method = resolveRequestMethod(ctx);

  if (method !== 'POST' && method !== 'DELETE') {
    sendJsonRpcError(
      ctx,
      null,
      -32600,
      'MCP Streamable HTTP 仅支持 POST 与 DELETE 方法',
      405,
      { code: 'METHOD_NOT_ALLOWED' },
    );
    return;
  }

  // LINE 1: STRICT FAIL-CLOSED BEARER GUARD (ignores Cookie, session, X-Role; rejects query tokens)
  let auth: McpAuthenticatedContext;
  try {
    auth = await authenticateMcpBearerRequest(ctx, db, nowMs);
  } catch (err) {
    if (err instanceof McpServiceError) {
      sendJsonRpcError(
        ctx,
        null,
        err.status === 403 ? -32003 : -32001,
        err.message,
        err.status,
        { code: err.code, ...(err.details ?? {}) },
      );
      return;
    }
    sendJsonRpcError(ctx, null, -32001, 'MCP Bearer 鉴权失败', 401, {
      code: 'UNAUTHORIZED_BEARER',
    });
    return;
  }

  // Stateless Streamable HTTP session termination
  if (method === 'DELETE') {
    sendJsonRpc(ctx, { ok: true }, 200);
    return;
  }

  const rpcBody = extractRawRpcPayload(ctx);
  const rawId = rpcBody?.id;
  const reqId: string | number | null =
    typeof rawId === 'string' || typeof rawId === 'number' ? rawId : null;

  if (!rpcBody || rpcBody.jsonrpc !== '2.0' || typeof rpcBody.method !== 'string') {
    sendJsonRpcError(ctx, reqId, -32600, '无效的 JSON-RPC 2.0 请求体', 400, {
      code: 'INVALID_JSONRPC_REQUEST',
    });
    return;
  }

  const rpcMethod = rpcBody.method.trim();
  const params = isPlainRecord(rpcBody.params) ? rpcBody.params : {};

  // ---- initialize ----
  if (rpcMethod === 'initialize') {
    await safeAppendAudit(
      db,
      {
        keyId: auth.keyId,
        userId: auth.userId,
        toolName: 'initialize',
        actionKind: 'protocol',
        targetEntity: 'mcp_session',
        targetId: MCP_PROTOCOL_VERSION,
        status: 'ok',
        deniedReason: '',
        durationMs: Math.max(0, nowFn() - nowMs),
      },
      nowMs,
    );
    sendJsonRpc(
      ctx,
      {
        jsonrpc: '2.0',
        id: reqId,
        result: {
          protocolVersion: MCP_PROTOCOL_VERSION,
          // Strictly tools-only capability surface (NO prompts, NO elicitation, NO subscriptions)
          capabilities: {
            tools: {},
          },
          serverInfo: {
            name: MCP_SERVER_NAME,
            version: MCP_SERVER_VERSION,
          },
          instructions: MCP_SERVER_INSTRUCTIONS,
        },
      },
      200,
    );
    return;
  }

  // ---- notifications/initialized ----
  if (rpcMethod === 'notifications/initialized') {
    sendJsonRpc(ctx, { ok: true }, 202);
    return;
  }

  // ---- ping ----
  if (rpcMethod === 'ping') {
    sendJsonRpc(
      ctx,
      {
        jsonrpc: '2.0',
        id: reqId,
        result: {},
      },
      200,
    );
    return;
  }

  // ---- tools/list ----
  if (rpcMethod === 'tools/list') {
    let rolePolicyState: Awaited<ReturnType<typeof loadRuntimeMcpRolePolicy>>;
    try {
      rolePolicyState = await loadRuntimeMcpRolePolicy(db);
    } catch (err) {
      const classified = classifyToolError(err);
      sendJsonRpcError(
        ctx,
        reqId,
        -32003,
        classified.message,
        classified.status >= 400 ? classified.status : 503,
        {
          code: classified.code,
          status: 'error',
        },
      );
      return;
    }
    const { policy, configured } = rolePolicyState;
    const visibleTools = listVisibleMcpToolsForContext(auth, configured ? policy : null);
    sendJsonRpc(
      ctx,
      {
        jsonrpc: '2.0',
        id: reqId,
        result: {
          tools: visibleTools.map((tool) => ({
            name: tool.name,
            description: tool.description,
            inputSchema: tool.inputSchema,
            annotations: {
              readOnlyHint: tool.actionKind === 'read',
              destructiveHint: false,
              openWorldHint: false,
            },
          })),
        },
      },
      200,
    );
    return;
  }

  // ---- tools/call ----
  if (rpcMethod === 'tools/call') {
    const callStartMs = nowFn();
    const toolName = typeof params.name === 'string' ? params.name.trim() : '';
    const toolArgs = isPlainRecord(params.arguments) ? params.arguments : {};

    if (!toolName) {
      await safeAppendAudit(
        db,
        {
          keyId: auth.keyId,
          userId: auth.userId,
          toolName: '<missing>',
          actionKind: 'protocol',
          targetEntity: '',
          targetId: '',
          status: 'denied',
          deniedReason: 'INVALID_TOOL_NAME',
          durationMs: Math.max(0, nowFn() - callStartMs),
        },
        callStartMs,
      );
      sendJsonRpcError(ctx, reqId, -32602, 'tools/call 缺少有效的工具名称（params.name）', 400, {
        code: 'INVALID_TOOL_NAME',
        status: 'denied',
      });
      return;
    }

    const tool = getMcpToolByName(toolName);
    if (!tool) {
      await safeAppendAudit(
        db,
        {
          keyId: auth.keyId,
          userId: auth.userId,
          toolName,
          actionKind: 'protocol',
          targetEntity: '',
          targetId: '',
          status: 'denied',
          deniedReason: 'TOOL_BLOCKED_OR_UNKNOWN',
          durationMs: Math.max(0, nowFn() - callStartMs),
        },
        callStartMs,
      );
      sendJsonRpcError(
        ctx,
        reqId,
        -32601,
        `工具 ${toolName} 不存在或属于永久禁用红线范围`,
        403,
        {
          code: 'TOOL_BLOCKED_OR_UNKNOWN',
          status: 'denied',
          toolName,
        },
      );
      return;
    }

    // Double-check live DB RBAC & financial isolation BEFORE executing ANY tool
    let rolePolicyState: Awaited<ReturnType<typeof loadRuntimeMcpRolePolicy>>;
    try {
      rolePolicyState = await loadRuntimeMcpRolePolicy(db);
    } catch (err) {
      const classified = classifyToolError(err);
      await safeAppendAudit(
        db,
        {
          keyId: auth.keyId,
          userId: auth.userId,
          toolName: tool.name,
          actionKind: tool.actionKind,
          targetEntity: tool.targetEntity,
          targetId: '',
          status: 'denied',
          deniedReason: classified.code,
          durationMs: Math.max(0, nowFn() - callStartMs),
        },
        callStartMs,
      );
      sendJsonRpcError(
        ctx,
        reqId,
        -32003,
        classified.message,
        classified.status >= 400 ? classified.status : 503,
        {
          code: classified.code,
          status: 'denied',
          toolName: tool.name,
        },
      );
      return;
    }
    const { policy, configured } = rolePolicyState;
    const accessCheck = isToolAllowedForContext(tool, auth, configured ? policy : null);
    if (!accessCheck.allowed) {
      await safeAppendAudit(
        db,
        {
          keyId: auth.keyId,
          userId: auth.userId,
          toolName: tool.name,
          actionKind: tool.actionKind,
          targetEntity: tool.targetEntity,
          targetId: '',
          status: 'denied',
          deniedReason: accessCheck.code,
          durationMs: Math.max(0, nowFn() - callStartMs),
        },
        callStartMs,
      );
      sendJsonRpcError(ctx, reqId, -32003, accessCheck.message, 403, {
        code: accessCheck.code,
        status: 'denied',
        toolName: tool.name,
      });
      return;
    }

    const kind = tool.actionKind === 'write' ? 'write' : 'read';
    if (!admitCall(db, auth.keyId, kind, callStartMs, options.rateLimits) ||
        (toolName === 'ipd_node_attachment_upload' &&
          !admitCall(db, 'attachment-upload:' + auth.userId, kind, callStartMs, { write: 20 }))) {
      await safeAppendAudit(db, {
        keyId: auth.keyId, userId: auth.userId, toolName, actionKind: kind,
        targetEntity: tool.targetEntity, targetId: '', status: 'denied',
        deniedReason: 'RATE_LIMITED', durationMs: Math.max(0, nowFn() - callStartMs),
      }, callStartMs);
      sendJsonRpcError(ctx, reqId, -32029, '工具调用频率超限，请稍后重试', 429, {
        code: 'RATE_LIMITED', status: 'denied', toolName,
      });
      return;
    }

    const timeoutMs = options.toolTimeoutMs ?? MCP_DEFAULT_TOOL_TIMEOUT_MS;
    try {
      const execResult = await runWithTimeout(timeoutMs, (signal) =>
        executeMcpTool(tool, db, toolArgs, auth, signal, options.readCache, options.app),
      );

      const durationMs = Math.max(0, nowFn() - callStartMs);
      if (!execResult.auditRecorded) await safeAppendAudit(
        db,
        {
          keyId: auth.keyId,
          userId: auth.userId,
          toolName: tool.name,
          actionKind: tool.actionKind,
          targetEntity: execResult.targetEntity || tool.targetEntity,
          targetId: execResult.targetId || '',
          status: 'ok',
          deniedReason: '',
          durationMs,
        },
        callStartMs,
      );

      sendJsonRpc(
        ctx,
        {
          jsonrpc: '2.0',
          id: reqId,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify(execResult.data),
              },
            ],
            structuredContent: execResult.data,
            isError: false,
          },
        },
        200,
      );
      return;
    } catch (err) {
      const classified = classifyToolError(err);
      const durationMs = Math.max(0, nowFn() - callStartMs);
      const auditStatus = classified.status === 403 ? 'denied' : 'error';

      await safeAppendAudit(
        db,
        {
          keyId: auth.keyId,
          userId: auth.userId,
          toolName: tool.name,
          actionKind: tool.actionKind,
          targetEntity: tool.targetEntity,
          targetId: classified.code === 'ZERO_PII_VIOLATION' ? '' : String(toolArgs.projectId ?? toolArgs.id ?? ''),
          status: auditStatus,
          deniedReason: classified.code,
          durationMs,
        },
        callStartMs,
      );

      if (classified.status === 403) {
        sendJsonRpcError(ctx, reqId, -32003, classified.message, 403, {
          code: classified.code,
          status: 'denied',
          toolName: tool.name,
        });
        return;
      }

      if (classified.code === 'MCP_TOOL_TIMEOUT') {
        sendJsonRpcError(ctx, reqId, -32004, classified.message, 504, {
          code: classified.code,
          status: 'error',
          toolName: tool.name,
        });
        return;
      }

      if (tool.name === 'ipd_node_attachment_upload' && classified.status >= 400 && classified.status < 500) {
        sendJsonRpcError(ctx, reqId, -32000, classified.message, classified.status, {
          code: classified.code, status: 'error', toolName: tool.name,
        });
        return;
      }
      if ((err instanceof IpdServiceError && err.code === 'UPSTREAM_REVIEW_REQUIRED') ||
          (err instanceof McpServiceError && ['NODE_NOT_FOUND', 'DELIVERABLE_NOT_FOUND', 'VERSION_CONFLICT'].includes(err.code))) {
        sendJsonRpcError(ctx, reqId, -32000, err.message, err.status, {
          code: err.code, status: 'error', toolName: tool.name,
        });
        return;
      }

      sendJsonRpc(
        ctx,
        {
          jsonrpc: '2.0',
          id: reqId,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  error: {
                    code: classified.code,
                    message: classified.message,
                  },
                }),
              },
            ],
            isError: true,
          },
        },
        200,
      );
      return;
    }
  }

  // Any unsupported / disabled MCP method (e.g. prompts/*, elicitation/*, resources/subscribe)
  sendJsonRpcError(
    ctx,
    reqId,
    -32601,
    `不支持的 MCP 方法：${rpcMethod}`,
    200,
    { code: 'METHOD_NOT_FOUND', method: rpcMethod },
  );
}
