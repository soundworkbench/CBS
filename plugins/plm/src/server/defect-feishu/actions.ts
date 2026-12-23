import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import {
  DEFECT_FEISHU_ACTION_NAMES,
  type DefectFeishuActionName,
} from '../../shared/defect-feishu/index';
import {
  getActorFromContext,
  getHeaderValue,
  getQueryString,
  getRequestBody,
  hydrateNocoBaseAuthIfNeeded,
  sendError,
} from '../auth-helpers';
import { handleFeishuUrlVerification } from '../collab-ops/feishu-open-client';
import { sendJson, type ResourcerActionHandler } from '../plugin-action-helpers';
import { PlmServiceError } from '../plm/common';
import {
  DEFECT_SYNC_ALLOWED_ROLES,
  DefectFeishuError,
  FEISHU_DISPATCH_ALLOWED_ROLES,
  isUniqueConstraintError,
  resolveDbUserAndRoles,
  sanitizeActorDisplayName,
} from './errors';
import {
  dispatchFeishuApprovalCard,
  handleFeishuApprovalCallback,
  listFeishuApprovalCards,
} from './feishu-duplex-service';
import { listUnifiedDefects, syncUnifiedDefect } from './unified-defect-service';

export { DEFECT_FEISHU_ACTION_NAMES };

/**
 * Wiring Guide for `plugin.ts` (Total Assembly):
 * 1. Register collections & idempotent DDL:
 *      registerDefectFeishuCollections(this.db);
 *      await ensureDefectFeishuTables(this.db, this.app.logger);
 * 2. Mount all 5 handlers on `plmWorkbench` resourcer via `createDefectFeishuActions(this)`.
 * 3. ACL registration:
 *      - `DEFECT_FEISHU_LOGGED_IN_ACTION_NAMES` -> `this.app.acl.allow('plmWorkbench', name, 'loggedIn')`
 *        (each handler also enforces DB-backed fail-closed 401 + RBAC 403).
 *      - `DEFECT_FEISHU_CALLBACK_ACTION_NAMES` (`feishuApprovalCallback`) ->
 *        `this.app.acl.allow('plmWorkbench', 'feishuApprovalCallback', 'public')`
 *        (protected by strict Fail-Closed HMAC-SHA256 + <= 300s anti-replay + timingSafeEqual +
 *        rawBody requirement + DB actor/role verification; preserve `ctx.request.rawBody`).
 */
export const DEFECT_FEISHU_LOGGED_IN_ACTION_NAMES = [
  'unifiedDefectsList',
  'unifiedDefectSync',
  'feishuApprovalDispatch',
  'feishuApprovalCardsList',
] as const;

export const DEFECT_FEISHU_CALLBACK_ACTION_NAMES = ['feishuApprovalCallback'] as const;

const GUEST_IDENTIFIERS = new Set(['anonymous', 'guest']);

export type DefectFeishuPluginLike =
  | Database
  | { db: Database }
  | { app: { db: Database } };

export interface CreateDefectFeishuActionsOptions {
  env?: Record<string, string | undefined>;
  fetchFn?: typeof fetch;
  hmacSecret?: string;
}

function resolveDb(pluginOrDb: DefectFeishuPluginLike): Database {
  if ('getCollection' in pluginOrDb && typeof pluginOrDb.getCollection === 'function') {
    return pluginOrDb as Database;
  }
  if ('db' in pluginOrDb && pluginOrDb.db) {
    return pluginOrDb.db;
  }
  if ('app' in pluginOrDb && pluginOrDb.app?.db) {
    return pluginOrDb.app.db;
  }
  throw new DefectFeishuError('DB_UNAVAILABLE', 500, '插件上下文未提供有效 Database 实例');
}

/**
 * Resolves authenticated actor and canonical DB-backed roles strictly Fail-Closed.
 * NEVER trusts client-supplied X-Role headers, unverified ctx.state.currentRole,
 * or client-side currentUser.roles when DB role repository is unavailable.
 */
async function resolveTrustedDefectFeishuActor(
  ctx: ActionContext,
  db: Database,
): Promise<{ userId: string; name: string; roles: string[] }> {
  await hydrateNocoBaseAuthIfNeeded(ctx);

  const user = ctx.state?.currentUser;
  if (!user || typeof user !== 'object') {
    throw new DefectFeishuError('UNAUTHORIZED', 401, '请先登录研发工作台有效账号后再执行此操作');
  }

  const baseActor = getActorFromContext(ctx);
  const rawUsername = String((user as any).username ?? '').trim().toLowerCase();
  if (
    !baseActor.userId ||
    GUEST_IDENTIFIERS.has(baseActor.userId.toLowerCase()) ||
    GUEST_IDENTIFIERS.has(rawUsername) ||
    (user as any).isGuest === true
  ) {
    throw new DefectFeishuError('UNAUTHORIZED', 401, '访客或匿名会话无权访问研发缺陷与审批接口');
  }

  const lookupDb = (ctx.db as Database | undefined) ?? db;
  const dbIdentity = await resolveDbUserAndRoles(lookupDb, baseActor.userId);

  if (dbIdentity.hasUsersSource && !dbIdentity.existsInUsersTable) {
    throw new DefectFeishuError('FORBIDDEN', 403, '当前账号不存在或已被停用，禁止访问');
  }

  // Strictly Fail-Closed: never fall back to untrusted currentUser.roles when DB role source is absent
  const cleanRoles = dbIdentity.hasDbRoleSource ? dbIdentity.roles : [];
  if (cleanRoles.length === 0) {
    throw new DefectFeishuError(
      'FORBIDDEN',
      403,
      `当前账号（用户 #${baseActor.userId}）无有效服务端授权角色，已 Fail-Closed 拒绝访问`,
      { userId: baseActor.userId },
    );
  }

  return {
    userId: baseActor.userId,
    name: sanitizeActorDisplayName(baseActor.name),
    roles: cleanRoles,
  };
}

function assertAllowedRole(
  actor: { userId: string; roles: string[] },
  allowed: ReadonlySet<string>,
  operationLabel: string,
): void {
  const matched = actor.roles.some((r) => allowed.has(r) || allowed.has(r.toLowerCase()));
  if (!matched) {
    throw new DefectFeishuError(
      'FORBIDDEN',
      403,
      `当前账号（用户 #${actor.userId}）无「${operationLabel}」执行权限`,
      { userId: actor.userId, operation: operationLabel },
    );
  }
}

function handleDefectFeishuActionError(ctx: ActionContext, error: unknown): void {
  if (error instanceof DefectFeishuError) {
    sendError(ctx, error.status, error.code, error.message, error.details);
    return;
  }
  if (error instanceof PlmServiceError) {
    sendError(ctx, error.status, error.code, error.message, error.details);
    return;
  }
  if (isUniqueConstraintError(error)) {
    sendError(ctx, 409, 'DUPLICATE_RECORD', '唯一键或桥接关系冲突，请刷新后重试');
    return;
  }
  console.error('[defect-feishu] internal action error:', error);
  sendError(ctx, 500, 'DEFECT_FEISHU_INTERNAL_ERROR', '统一缺陷与飞书双工审批服务内部错误');
}

export function createDefectFeishuActions(
  plugin: DefectFeishuPluginLike,
  options: CreateDefectFeishuActionsOptions = {},
): Record<DefectFeishuActionName, ResourcerActionHandler> {
  const db = resolveDb(plugin);
  const resolveEnv = () => options.env ?? process.env;

  return {
    unifiedDefectsList: async (ctx, next) => {
      try {
        await resolveTrustedDefectFeishuActor(ctx, db);
        const result = await listUnifiedDefects(db, {
          sourceOrigin: (getQueryString(ctx, 'sourceOrigin') as any) ?? 'all',
          severity: getQueryString(ctx, 'severity') as any,
          status: getQueryString(ctx, 'status') as any,
          projectId: getQueryString(ctx, 'projectId'),
          material: getQueryString(ctx, 'material'),
          q: getQueryString(ctx, 'q'),
        });
        sendJson(ctx, result);
      } catch (err) {
        handleDefectFeishuActionError(ctx, err);
      }
      await next();
    },

    unifiedDefectSync: async (ctx, next) => {
      try {
        const actor = await resolveTrustedDefectFeishuActor(ctx, db);
        assertAllowedRole(actor, DEFECT_SYNC_ALLOWED_ROLES, '统一缺陷双表桥接与状态同步');
        const body = getRequestBody(ctx);
        const result = await syncUnifiedDefect(db, body, {
          userId: actor.userId,
          name: actor.name,
        });
        sendJson(ctx, result);
      } catch (err) {
        handleDefectFeishuActionError(ctx, err);
      }
      await next();
    },

    feishuApprovalDispatch: async (ctx, next) => {
      try {
        const actor = await resolveTrustedDefectFeishuActor(ctx, db);
        assertAllowedRole(actor, FEISHU_DISPATCH_ALLOWED_ROLES, '发起飞书双工审批卡片');
        const body = getRequestBody(ctx);
        const result = await dispatchFeishuApprovalCard(
          db,
          body,
          { userId: actor.userId, name: actor.name },
          { env: resolveEnv(), fetchFn: options.fetchFn },
        );
        sendJson(ctx, result, 201);
      } catch (err) {
        handleDefectFeishuActionError(ctx, err);
      }
      await next();
    },

    feishuApprovalCallback: async (ctx, next) => {
      try {
        const currentEnv = resolveEnv();
        const rawBody =
          typeof (ctx.request as any)?.rawBody === 'string'
            ? String((ctx.request as any).rawBody)
            : '';
        const feishuSig = getHeaderValue(ctx, 'x-feishu-signature').trim();
        const larkSig =
          getHeaderValue(ctx, 'x-lark-signature').trim() ||
          getHeaderValue(ctx, 'x-lark-request-signature').trim();
        const signature = feishuSig || larkSig;
        const prefix = larkSig ? 'x-lark-request-' : 'x-feishu-';
        const timestamp = getHeaderValue(ctx, prefix + 'timestamp').trim();
        const nonce = getHeaderValue(ctx, prefix + 'nonce').trim();

        let parsedForHandshake: Record<string, unknown> | null = null;
        if (rawBody) {
          try {
            const p = JSON.parse(rawBody);
            if (p && typeof p === 'object' && !Array.isArray(p)) {
              parsedForHandshake = p as Record<string, unknown>;
            }
          } catch {
            // Defer JSON error handling to handleFeishuApprovalCallback
          }
        } else {
          const bodyObj = getRequestBody(ctx);
          if (bodyObj && typeof bodyObj === 'object' && Object.keys(bodyObj).length > 0) {
            parsedForHandshake = bodyObj;
          }
        }

        const urlCheck = handleFeishuUrlVerification({
          body: parsedForHandshake,
          rawBody,
          timestamp,
          nonce,
          signature,
          env: currentEnv,
          hmacSecret: options.hmacSecret,
        });
        if (urlCheck.isUrlVerification) {
          if (!urlCheck.valid) {
            sendError(ctx, urlCheck.status, urlCheck.code, urlCheck.message);
          } else {
            ctx.withoutDataWrapping = true;
            ctx.status = 200;
            ctx.body = { challenge: urlCheck.challenge };
          }
          await next();
          return;
        }

        if (larkSig && feishuSig) {
          throw new DefectFeishuError('CALLBACK_SIGNATURE_INVALID', 401, '飞书回调签名模式冲突');
        }
        const result = await handleFeishuApprovalCallback(
          db,
          {
            rawBody,
            timestamp,
            nonce,
            signature,
            signatureMode: larkSig ? 'lark' : 'hmac',
          },
          { env: currentEnv, secret: options.hmacSecret },
        );
        sendJson(ctx, result);
      } catch (err) {
        handleDefectFeishuActionError(ctx, err);
      }
      await next();
    },

    feishuApprovalCardsList: async (ctx, next) => {
      try {
        await resolveTrustedDefectFeishuActor(ctx, db);
        const result = await listFeishuApprovalCards(db, {
          status: getQueryString(ctx, 'status') as any,
          targetType: getQueryString(ctx, 'targetType') as any,
          deliveryMode: getQueryString(ctx, 'deliveryMode') as any,
          q: getQueryString(ctx, 'q'),
        });
        sendJson(ctx, result);
      } catch (err) {
        handleDefectFeishuActionError(ctx, err);
      }
      await next();
    },
  };
}
