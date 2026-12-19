import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { QMS_AUDIT_READ_ROLES } from '../shared/roles';
import {
  listQmsAuditLogs,
  QMS_RESTRICTED_REST_COLLECTIONS,
  QmsAccessError,
  requireQmsRole,
  resolveTrustedQmsActor,
} from './access-control';
import { resolveQmsBlueprintHtml } from './blueprint';

function sendJson(ctx: ActionContext, data: unknown, status = 200): void {
  ctx.status = status;
  ctx.body = data;
}

function sendError(ctx: ActionContext, status: number, code: string, message: string): void {
  ctx.status = status;
  ctx.body = { error: { code, message } };
}

function requestMethod(ctx: ActionContext): string {
  return String(
    (ctx.request as { method?: string } | undefined)?.method
      ?? (ctx as { method?: string }).method
      ?? 'GET',
  ).toUpperCase();
}

export function createQmsActions(db: Database) {
  return {
    /**
     * GET /api/qmsWorkbench:systemBlueprint
     * Anonymous -> 401; any authenticated non-guest user -> 200 neutral HTML (or private override).
     */
    systemBlueprint: async (ctx: ActionContext, next: () => Promise<void>) => {
      try {
        if (requestMethod(ctx) !== 'GET') {
          sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '系统蓝图接口仅支持 GET 请求');
          await next();
          return;
        }
        await resolveTrustedQmsActor(ctx, db);
        const html = await resolveQmsBlueprintHtml();
        if (typeof ctx.set === 'function') {
          ctx.set('Cache-Control', 'no-store');
        }
        sendJson(ctx, { html }, 200);
      } catch (err) {
        if (err instanceof QmsAccessError) {
          sendError(ctx, err.status, err.code, err.message);
        } else {
          sendError(ctx, 500, 'INTERNAL_ERROR', '系统蓝图暂时不可用');
        }
      }
      await next();
    },

    /**
     * GET /api/qmsWorkbench:access
     * Anonymous -> 401; authenticated without QMS role -> 403; authorized -> 200 capabilities + Chinese roleLabel.
     */
    access: async (ctx: ActionContext, next: () => Promise<void>) => {
      try {
        if (requestMethod(ctx) !== 'GET') {
          sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '权限查询接口仅支持 GET 请求');
          await next();
          return;
        }
        const actor = await requireQmsRole(ctx, db);
        if (typeof ctx.set === 'function') {
          ctx.set('Cache-Control', 'no-store');
        }
        sendJson(
          ctx,
          {
            userId: actor.userId,
            roleLabel: actor.roleLabel,
            capabilities: actor.capabilities,
            canAccess: actor.capabilities.canAccessWorkbench,
          },
          200,
        );
      } catch (err) {
        if (err instanceof QmsAccessError) {
          sendError(ctx, err.status, err.code, err.message);
        } else {
          sendError(ctx, 500, 'INTERNAL_ERROR', '权限核验暂时不可用');
        }
      }
      await next();
    },

    /**
     * GET /api/qmsWorkbench:auditLogs
     * Anonymous -> 401; non-audit-reader -> 403; qms_admin / qms_qa_mgr / root / admin -> 200.
     */
    auditLogs: async (ctx: ActionContext, next: () => Promise<void>) => {
      try {
        if (requestMethod(ctx) !== 'GET') {
          sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '审计日志接口仅支持只读 GET 请求');
          await next();
          return;
        }
        await requireQmsRole(ctx, db, QMS_AUDIT_READ_ROLES);
        const rawLimit = Number(
          (ctx.action?.params as { limit?: unknown } | undefined)?.limit ?? 50,
        );
        const items = await listQmsAuditLogs(db, {
          limit: Number.isFinite(rawLimit) ? rawLimit : 50,
        });
        sendJson(ctx, { items }, 200);
      } catch (err) {
        if (err instanceof QmsAccessError) {
          sendError(ctx, err.status, err.code, err.message);
        } else {
          sendError(ctx, 500, 'INTERNAL_ERROR', '审计日志查询暂时不可用');
        }
      }
      await next();
    },
  };
}

/**
 * Middleware enforcing Fail-Closed REST restriction on `qms_audit_logs`:
 * - Anonymous -> 401
 * - All mutations (create/update/destroy) -> 403
 * - Ordinary roles on native REST read -> 403 (must use governed `qmsWorkbench:auditLogs` action)
 */
export function createQmsRestGuardMiddleware(db: Database) {
  const restricted = new Set<string>(QMS_RESTRICTED_REST_COLLECTIONS);
  return async function qmsRestGuard(ctx: ActionContext, next: () => Promise<void>) {
    const resourceName = String(ctx.action?.resourceName ?? '');
    if (!restricted.has(resourceName)) {
      await next();
      return;
    }

    try {
      await resolveTrustedQmsActor(ctx, db);
    } catch (err) {
      if (err instanceof QmsAccessError) {
        sendError(ctx, err.status, err.code, err.message);
        return;
      }
      sendError(ctx, 401, 'UNAUTHENTICATED', '请先登录后再访问');
      return;
    }

    // Native REST on qms_audit_logs is strictly closed (403) for all ordinary roles and all mutations.
    sendError(
      ctx,
      403,
      'RESTRICTED_AUDIT_REST',
      '审计日志为不可变受控资源，禁止通过原生接口直接读写',
    );
  };
}
