import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { queryCanonicalDbRoles } from '../access-control/auth-resolver';
import { getProjectQuery, getQueryString, getRequestBody, resolveLiveRoleNames } from '../auth-helpers';
import { IpdServiceError } from '../ipd/ipd-error';
import type { NotificationApp } from '../ipd-ops/work-item-notices';
import { handleActionError, sendJson, type ResourcerActionHandler } from '../plugin-action-helpers';
import { canPlmAction } from '../rbac-policy';
import { getPlanChange, listPlanChanges, savePlanDraft, transitionPlanChange } from './service';

export const planChangeActions = [
  'ipdPlanChangeList', 'ipdPlanChangeGet', 'ipdPlanChangeSaveDraft',
  'ipdPlanChangeSubmit', 'ipdPlanChangeDecide', 'ipdPlanChangeWithdraw',
] as const;

function personalSession(ctx: ActionContext) {
  return !ctx.state.feishuOidcSignoff && !ctx.state.isApiKey && !ctx.state.authTokenRole &&
    ctx.state.sourceChannel !== 'mcp';
}

export function personalPlanDecision(name: string, ctx: ActionContext) {
  return name === 'ipdPlanChangeDecide' && personalSession(ctx);
}

export function createPlanChangeActions(db: Database, app?: NotificationApp) {
  const handlers: Record<string, ResourcerActionHandler> = {};
  for (const name of planChangeActions) {
    handlers[name] = async (ctx, next) => {
      try {
        const read = name === 'ipdPlanChangeList' || name === 'ipdPlanChangeGet';
        if (ctx.request.method !== (read ? 'GET' : 'POST')) {
          throw new IpdServiceError('METHOD_NOT_ALLOWED', 405, read ? '请使用 GET' : '请使用 POST');
        }
        const user = ctx.state.currentUser;
        if (!user?.id || user.isGuest) throw new IpdServiceError('UNAUTHENTICATED', 401, '请先登录');
        const userId = String(user.id);
        const body = getRequestBody(ctx);
        if (!read && !personalSession(ctx)) throw new IpdServiceError('FORBIDDEN', 403, '计划变更须由本人操作');
        if (personalPlanDecision(name, ctx)) {
          const grants = await queryCanonicalDbRoles(ctx.db ?? db, userId, ctx);
          if (!grants.verifiedFromDb || grants.dbQueryFailed || grants.hasOnlyGuestRole) {
            throw new IpdServiceError('FORBIDDEN', 403, '无法核验审批账号');
          }
          sendJson(ctx, await transitionPlanChange(db, 'decide', body, { userId, role: '审批人' }, app));
        } else {
          const roles = await resolveLiveRoleNames(ctx, db, { requireActiveRole: !read });
          const role = roles.find(key => canPlmAction(read ? 'ipd.read' : 'ipd.write', [key]));
          if (!role) throw new IpdServiceError('FORBIDDEN', 403, '无权访问计划变更');
          const projectId = getProjectQuery(ctx);
          if (name === 'ipdPlanChangeList') {
            sendJson(ctx, await listPlanChanges(db, { projectId, status: getQueryString(ctx, 'status') }));
          } else if (name === 'ipdPlanChangeGet') {
            sendJson(ctx, await getPlanChange(db, { projectId, requestNo: getQueryString(ctx, 'requestNo') }));
          } else if (name === 'ipdPlanChangeSaveDraft') {
            sendJson(ctx, await savePlanDraft(db, body, { userId, role }));
          } else {
            const operation = name === 'ipdPlanChangeSubmit' ? 'submit' : 'withdraw';
            sendJson(ctx, await transitionPlanChange(db, operation, body, { userId, role }, app));
          }
        }
      } catch (error) {
        handleActionError(ctx, error);
      }
      await next();
    };
  }
  return handlers;
}
