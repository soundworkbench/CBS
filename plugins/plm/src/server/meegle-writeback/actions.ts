import { canPlmAction } from '../rbac-policy';
import type { Database } from '@nocobase/database';
import type { ActionContext, ActionHandler } from '@nocobase/server';
import { ZodError } from 'zod';
import { resolveTrustedAccessActor } from '../access-control/auth-resolver';
import { AccessControlError } from '../access-control/errors';
import { getRequestBody, isAuthorizedForSync, sendError } from '../auth-helpers';
import { sendJson } from '../plugin-action-helpers';
import { ackWriteback, claimWriteback, toggleWriteback, writebackStatus, WritebackConflict } from './worker';

export function writebackActions(db: Database) {
  function action(
    guard: 'admin' | 'status' | 'sync', method: 'GET' | 'POST',
    run: (ctx: ActionContext, userId: string) => Promise<unknown>,
  ): ActionHandler {
    return async (ctx, next) => {
      try {
        if (ctx.request.method?.toUpperCase() !== method) {
          return sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '请求方法不正确');
        }
        let userId = '';
        if (guard === 'sync') {
          if (!await isAuthorizedForSync(ctx)) return sendError(ctx, 403, 'SYNC_FORBIDDEN', '需要同步权限');
        } else {
          const actor = await resolveTrustedAccessActor(ctx, db);
          const action = guard === 'status' ? 'writeback.status' : 'writeback.admin';
          if (!actor.rolesVerifiedFromDb || !canPlmAction(action, actor.effectiveRoles)) {
            return sendError(ctx, 403, 'FORBIDDEN', guard === 'status' ? '无权查看回写状态' : '仅系统管理员可操作');
          }
          userId = actor.userId;
        }
        ctx.set?.('Cache-Control', 'no-store');
        sendJson(ctx, await run(ctx, userId));
      } catch (err) {
        if (err instanceof ZodError) sendError(ctx, 400, 'INVALID_WRITEBACK_INPUT', '回写参数无效');
        else if (err instanceof AccessControlError) sendError(ctx, err.status, err.code, err.message);
        else if (err instanceof WritebackConflict) sendError(ctx, 409, 'WRITEBACK_CONFLICT', '版本、绑定或领取凭据已变化');
        else sendError(ctx, 500, 'WRITEBACK_FAILED', '回写事务失败');
      } finally {
        await next();
      }
    };
  }
  return {
    meegleWritebackClaim: action('sync', 'POST', ctx => claimWriteback(db, getRequestBody(ctx))),
    meegleWritebackAck: action('sync', 'POST', ctx => ackWriteback(db, getRequestBody(ctx))),
    meegleWritebackStatus: action('status', 'GET', () => writebackStatus(db)),
    meegleWritebackToggle: action('admin', 'POST', (ctx, id) => toggleWriteback(db, getRequestBody(ctx), id)),
  };
}
