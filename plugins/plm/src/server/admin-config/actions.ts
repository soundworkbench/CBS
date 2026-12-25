import { canPlmAction } from '../rbac-policy';
import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { PMO_MANAGEABLE_CONFIG_MODULES, type RuntimeSettings } from '../../shared/adminConfig';
import { readPlatformLines } from '../platform-lines';
import { listIpdTemplatesAdmin, saveIpdTemplateAdmin, saveIpdTemplateReference } from '../ipd/template-admin-service';
import { resolveTrustedAccessActor } from '../access-control/auth-resolver';
import { AccessControlError, isUniqueConstraintError } from '../access-control/errors';
import { getRequestBody, sendError } from '../auth-helpers';
import { sendJson, type ResourcerActionHandler } from '../plugin-action-helpers';
import { runtimeSettings } from './runtime';
import { adminData, changeConfig } from './service';

export const configActions = ['adminConfigRuntime', 'adminConfigList', 'adminConfigChange',
  'ipdTemplateAdminList', 'ipdTemplateAdminSave', 'ipdTemplateReferenceSave'] as const;

export function createConfigActions(db: Database) {
  async function manager(ctx: ActionContext) {
    const actor = await resolveTrustedAccessActor(ctx, db);
    const admin = canPlmAction('config.admin', actor.effectiveRoles);
    if (!actor.rolesVerifiedFromDb || (!admin && !actor.effectiveRoles.includes('rd_pmo'))) {
      throw new AccessControlError('FORBIDDEN', 403, '无配置管理权限');
    }
    return { userId: actor.userId, admin };
  }
  function handle(run: (ctx: ActionContext) => Promise<unknown>): ResourcerActionHandler {
    return async (ctx, next) => {
      try {
        sendJson(ctx, await run(ctx));
      } catch (error) {
        if (error instanceof AccessControlError) sendError(ctx, error.status, error.code, error.message,
          error.details?.errorFields ? { errorFields: error.details.errorFields } : undefined);
        else if (isUniqueConstraintError(error)) sendError(ctx, 409, 'VERSION_CONFLICT', '配置已更新，请刷新后重试');
        else sendError(ctx, 500, 'CONFIG_ERROR', '配置服务暂不可用');
      }
      await next();
    };
  }
  return {
    adminConfigRuntime: handle(async ctx => {
      const actor = await resolveTrustedAccessActor(ctx, db);
      if (!actor.rolesVerifiedFromDb || !canPlmAction('ipd.read', actor.effectiveRoles)) {
        throw new AccessControlError('FORBIDDEN', 403, '仅研发成员可查看工作台默认配置');
      }
      const settings: RuntimeSettings = await runtimeSettings(db);
      return { ...settings, platform_lines: await readPlatformLines(db) };
    }),
    adminConfigList: handle(async ctx => {
      const actor = await manager(ctx);
      return adminData(db, actor.admin ? undefined : PMO_MANAGEABLE_CONFIG_MODULES);
    }),
    adminConfigChange: handle(async ctx => {
      const actor = await manager(ctx);
      const body = getRequestBody(ctx);
      if (!actor.admin && !PMO_MANAGEABLE_CONFIG_MODULES.some(key => key === body.module)) {
        throw new AccessControlError('FORBIDDEN', 403, '无权修改此模块');
      }
      if (ctx.request.method !== 'POST') throw new AccessControlError('METHOD', 405, '请使用 POST');
      return changeConfig(db, body, actor.userId);
    }),
    ipdTemplateAdminList: handle(async ctx => {
      await manager(ctx);
      return listIpdTemplatesAdmin(db);
    }),
    ipdTemplateAdminSave: handle(async ctx => {
      const actor = await manager(ctx);
      if (ctx.request.method !== 'POST') throw new AccessControlError('METHOD', 405, '请使用 POST');
      return saveIpdTemplateAdmin(db, getRequestBody(ctx), actor.userId);
    }),
    ipdTemplateReferenceSave: handle(async ctx => {
      const actor = await manager(ctx);
      if (ctx.request.method !== 'POST') throw new AccessControlError('METHOD', 405, '请使用 POST');
      return saveIpdTemplateReference(db, getRequestBody(ctx), actor.userId);
    }),
  };
}
