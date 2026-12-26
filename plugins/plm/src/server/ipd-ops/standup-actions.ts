import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { AccessControlError } from '../access-control/errors';
import { getActorFromContext, getQueryString, getRequestBody, resolveLiveRoleNames } from '../auth-helpers';
import { sendJson, type ResourcerActionHandler } from '../plugin-action-helpers';
import { IpdOpsServiceError } from './errors';
import type { StandupViewer } from './standup-data';
import {
  getStandupBoard, saveStandupFocus, saveStandupScope, markStandupItem, quickUpdateStandupItem, createStandupAction,
} from './standup-service';

export function createStandupActions(
  db: Database,
  handleIpdOpsActionError: (ctx: ActionContext, error: unknown) => void,
): Record<string, ResourcerActionHandler> {
  function standupAction(run: (db: Database, input: unknown, viewer: StandupViewer) => Promise<unknown>,
    read = false): ResourcerActionHandler {
    return async (ctx, next) => {
      try {
        if (!read && ctx.request?.method?.toUpperCase() !== 'POST') {
          throw new IpdOpsServiceError('METHOD_NOT_ALLOWED', 405, '请使用 POST 提交');
        }
        const roles = await resolveLiveRoleNames(ctx, db, { requireActiveRole: !read });
        const user = ctx.state?.currentUser;
        if (!user?.id || user.isGuest) throw new AccessControlError('UNAUTHORIZED', 401, '请先登录研发工作台');
        const input = read ? { lineCode: getQueryString(ctx, 'lineCode') } : getRequestBody(ctx);
        sendJson(ctx, await run(db, input, {
          userId: String(user.id), roles, role: getActorFromContext(ctx, roles).role,
          displayName: user.nickname || user.username, tenantId: String(ctx.state.tenantId ?? ''),
        }), run === createStandupAction ? 201 : 200);
      } catch (error) {
        handleIpdOpsActionError(ctx, error);
      }
      await next();
    };
  }

  return {
    ipdStandupBoardGet: standupAction(getStandupBoard, true),
    ipdStandupFocusSave: standupAction(saveStandupFocus),
    ipdStandupScopeSave: standupAction(saveStandupScope),
    ipdStandupItemMark: standupAction(markStandupItem),
    ipdStandupItemQuickUpdate: standupAction(quickUpdateStandupItem),
    ipdStandupActionCreate: standupAction(createStandupAction),
  };
}
