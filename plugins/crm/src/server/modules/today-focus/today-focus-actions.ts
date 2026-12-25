import type { Database } from '@nocobase/database';
import type { ActionContext, Handler } from '@nocobase/server';
import { activeRoleScope } from '../../../../../workbench-shell/src/server/roles';
import { isCrmRole } from '../../../shared/roles';
import { CrmDenied, previewAs, type ActorReader, type CrmActor } from '../../access';
import { LeadError } from '../../lead-input';
import { createTodayFocusService } from './today-focus-service';

const ALLOWED_QUERY_KEYS = new Set(['scope', 'windowDays', 'productLine', 'previewUserId']);

function requireLogin(ctx: ActionContext) {
  const id = ctx.state.currentUser?.id;
  if (id === undefined || id === null || id === '') ctx.throw(401, 'UNAUTHENTICATED');
}

async function currentActor(ctx: ActionContext, read: ActorReader): Promise<CrmActor> {
  requireLogin(ctx);
  const { activeRole, activeRoles, isApiKey } = activeRoleScope(ctx.state);
  if (isApiKey || !activeRole || activeRole === 'anonymous') throw new CrmDenied();
  const roles =
    activeRole === '__union__' && Array.isArray(activeRoles)
      ? activeRoles.filter(isCrmRole)
      : [activeRole].filter(isCrmRole);
  const actor = await read(ctx.state.currentUser?.id, roles);
  actor.impersonating = ctx.state.impersonating === true;
  const query = ctx.query ?? {};
  return Object.hasOwn(query, 'previewUserId') ? previewAs(actor, query.previewUserId, read) : actor;
}

export function todayFocusActions(
  db: Database,
  read: ActorReader,
  options?: { now?: () => Date },
): Record<string, Handler> {
  const service = createTodayFocusService(db, options);

  const todayFocus: Handler = async (ctx, next) => {
    ctx.set('Cache-Control', 'no-store');
    if (ctx.request.method !== 'GET') ctx.throw(405, 'METHOD_NOT_ALLOWED');
    try {
      const actor = await currentActor(ctx, read);
      const query = (ctx.query ?? {}) as Record<string, unknown>;
      for (const key of Object.keys(query)) {
        if (!ALLOWED_QUERY_KEYS.has(key)) {
          throw new LeadError(400, 'INVALID_QUERY');
        }
      }
      ctx.body = await service.getTodayFocus(actor, {
        scope: query.scope,
        windowDays: query.windowDays,
        productLine: query.productLine,
      });
    } catch (error) {
      if (error instanceof CrmDenied || error instanceof LeadError) {
        ctx.throw(error.status, error.code);
      }
      throw error;
    }
    return next();
  };

  return { todayFocus };
}
