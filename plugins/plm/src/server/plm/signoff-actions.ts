import { canPlmAction } from '../rbac-policy';
import type { Database } from '@nocobase/database';
import { getActorFromContext, getQueryString, getRequestBody, sendError } from '../auth-helpers';
import { resolveTrustedAccessActor } from '../access-control/auth-resolver';
import { AccessControlError } from '../access-control/errors';
import { sendJson, type ResourcerActionHandler } from '../plugin-action-helpers';
import { PlmServiceError } from './common';
import type { NotificationApp } from './ecr-department-notice';
import { linkDirectoryAccount } from './directory-account-link';
import { signoffEcrReviewNode } from './ecr-review-service';
import { personalActor, readSignoff } from './signoff-access';
import { manualRun, reminderSettings, runReminders, saveRule } from './signoff-reminders';

export const reminderActions = ['plmEcrReminderSettings', 'plmEcrReminderConfigure', 'plmEcrReminderRun'];

export function signoffActions(db: Database): Record<string, ResourcerActionHandler> {
  type Handler = (ctx: Parameters<ResourcerActionHandler>[0]) => Promise<unknown>;
  function endpoint(method: string, handle: Handler): ResourcerActionHandler {
    return async (ctx, next) => {
      ctx.set?.('Cache-Control', 'private, no-store');
      if (ctx.request.method !== method) return sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '请求方法无效');
      try {
        sendJson(ctx, await handle(ctx));
      } catch (err) {
        if (err instanceof PlmServiceError || err instanceof AccessControlError) {
          sendError(ctx, err.status, err.code, err.status === 403 ? (
            err.code === 'SOD_VIOLATION' ? '申请人及实际提交人不能自行签批' : '无权访问该记录'
          ) : err.message);
        } else sendError(ctx, 500, 'SIGNOFF_ERROR', '会签服务暂不可用');
      }
      await next();
    };
  }

  function manager(method: string, execute: (body: unknown, id: string, name: string, app: NotificationApp) => Promise<unknown>) {
    return endpoint(method, async ctx => {
      const actor = await resolveTrustedAccessActor(ctx, db);
      if (ctx.state.feishuOidcSignoff || !actor.rolesVerifiedFromDb ||
          !canPlmAction('sunset.manage', actor.effectiveRoles)) {
        throw new PlmServiceError('FORBIDDEN', 403, '仅限管理员或 PMO');
      }
      return execute(getRequestBody(ctx), actor.userId, getActorFromContext(ctx).name, ctx.app);
    });
  }

  return {
    plmEcrSignoffSummary: endpoint('GET', async ctx => {
      const actor = await personalActor(ctx, db);
      await linkDirectoryAccount(ctx, db);
      return readSignoff(db, actor, getQueryString(ctx, 'ecrId')?.trim() ?? '');
    }),
    plmEcrSignoffDecision: endpoint('POST', async ctx => {
      const actor = await personalActor(ctx, db);
      await linkDirectoryAccount(ctx, db);
      await signoffEcrReviewNode(db, getRequestBody(ctx), actor, { personal: actor, app: ctx.app });
      return { ok: true };
    }),
    plmEcrReminderSettings: manager('GET', () => reminderSettings(db)),
    plmEcrReminderConfigure: manager('POST', async (body, id, name) => {
      await saveRule(db, body, id, name);
      return reminderSettings(db);
    }),
    plmEcrReminderRun: manager('POST', async (body, id, _name, app) => {
      const parsed = manualRun.safeParse(body);
      if (!parsed.success) throw new PlmServiceError('INVALID_REMINDER', 400, '催办参数无效');
      return runReminders(db, 'manual', { ...parsed.data, actorId: id }, { app });
    }),
  };
}
