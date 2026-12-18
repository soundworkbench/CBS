import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { requireAccessAdminActor, resolveTrustedAccessActor } from '../access-control/auth-resolver';
import { AccessControlError, isUniqueConstraintError } from '../access-control/errors';
import { getRequestBody, sendError } from '../auth-helpers';
import { IPD_WAVE2A_READ_ALLOWED_ROLES } from '../ipd-ops/actions';
import { sendJson, type ResourcerActionHandler } from '../plugin-action-helpers';
import { runtimeSettings } from './runtime';
import { adminData, changeConfig } from './service';

export const configActions = ['adminConfigRuntime', 'adminConfigList', 'adminConfigChange'] as const;

export function createConfigActions(db: Database) {
  function handle(run: (ctx: ActionContext) => Promise<unknown>): ResourcerActionHandler {
    return async (ctx, next) => {
      try {
        sendJson(ctx, await run(ctx));
      } catch (error) {
        if (error instanceof AccessControlError) sendError(ctx, error.status, error.code, error.message);
        else if (isUniqueConstraintError(error)) sendError(ctx, 409, 'VERSION_CONFLICT', '配置已更新，请刷新后重试');
        else sendError(ctx, 500, 'CONFIG_ERROR', '配置服务暂不可用');
      }
      await next();
    };
  }
  return {
    adminConfigRuntime: handle(async ctx => {
      const actor = await resolveTrustedAccessActor(ctx, db);
      if (!actor.rolesVerifiedFromDb || !IPD_WAVE2A_READ_ALLOWED_ROLES.some(role => actor.effectiveRoles.includes(role))) {
        throw new AccessControlError('FORBIDDEN', 403, '仅研发成员可查看工作台默认配置');
      }
      return runtimeSettings(db);
    }),
    adminConfigList: handle(async ctx => {
      await requireAccessAdminActor(ctx, db, '查看配置中心');
      return adminData(db);
    }),
    adminConfigChange: handle(async ctx => {
      const actor = await requireAccessAdminActor(ctx, db, '修改工作台配置');
      if (ctx.request.method !== 'POST') throw new AccessControlError('METHOD', 405, '请使用 POST');
      return changeConfig(db, getRequestBody(ctx), actor.userId);
    }),
  };
}
