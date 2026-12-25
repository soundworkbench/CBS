import type { ActionContext, Handler, Plugin } from '@nocobase/server';
import { activeRoleScope, recoverStaleRoleHeader } from '../../../../../workbench-shell/src/server/roles';
import { serverNotifications } from '../../../../../workbench-shell/src/shared/server-registry';
import { isCrmRole } from '../../../shared/roles';
import { CrmDenied, readGrants, userId, type ActorReader } from '../../access';
import { LeadError } from '../../lead-input';
import { allowed, operations, reads, type Kind } from './common';
import { registerSettings } from './pricing';
import { privateTables, upgradeQuotes } from './schema';
import { createQuoteService, type QuoteService } from './service';
import { nativeWorkflow } from './workflow';

export { upgradeQuotes };
const resources = { quote: 'crmQuotes', channel: 'crmChannelRegistrations' };

function requireLogin(ctx: ActionContext) {
  const id = ctx.state.currentUser?.id;
  if (id == null || id === '') ctx.throw(401, 'UNAUTHENTICATED');
}

export function handlers(kind: Kind, read: ActorReader, service: QuoteService) {
  const actions: Record<string, Handler> = {};
  for (const action of operations[kind]) {
    const method = reads.includes(action) || action === 'products' ? 'GET' : 'POST';
    actions[action] = async (ctx, next) => {
      ctx.set('Cache-Control', 'no-store');
      requireLogin(ctx);
      if (ctx.request.method !== method) ctx.throw(405, 'METHOD_NOT_ALLOWED');
      try {
        const { activeRole, activeRoles, isApiKey } = activeRoleScope(ctx.state);
        allowed(!isApiKey && !Object.hasOwn(ctx.query ?? {}, 'previewUserId'));
        const roles = activeRole === '__union__' && Array.isArray(activeRoles)
          ? activeRoles.filter(isCrmRole) : [activeRole].filter(isCrmRole);
        allowed(roles.length);
        const actor = await read(ctx.state.currentUser?.id, roles);
        actor.impersonating = ctx.state.impersonating === true;
        const { params } = (ctx.action ?? {}) as { params?: { values?: unknown } };
        const input = method === 'GET' ? ctx.query ?? {} : params?.values ?? (ctx.request as { body?: unknown }).body;
        ctx.body = await service.execute(kind, action, actor, input);
      } catch (error) {
        const known = error instanceof CrmDenied || error instanceof LeadError;
        const status = known ? error.status : 503;
        const code = known ? error.code : 'CRM_UNAVAILABLE';
        const fail = ctx.throw as (this: ActionContext, status: number, message: string, extra: object) => never;
        fail.call(ctx, status, code, { code });
      }
      return next();
    };
  }
  return actions;
}

export async function registerQuotes({ db, app }: Plugin, read: ActorReader) {
  await upgradeQuotes(db);
  const notifications = serverNotifications(app);
  const service = createQuoteService(db, read, {
    workflow: nativeWorkflow(app, db), notify: input => notifications.send(input),
    effective: id => notifications.resolveEffectiveApprover(id, 'crm'),
  });
  app.acl.use(async (ctx, next) => {
    const name = ctx.action?.resourceName ?? '';
    if (name.split('.').some(part => privateTables.has(part))) {
      requireLogin(ctx);
      ctx.throw(403, 'CRM_ACCESS_DENIED');
    }
    if (Object.values(resources).includes(name)) requireLogin(ctx);
    return next();
  });
  app.resourceManager.use(async (ctx, next) => {
    if (Object.values(resources).includes(ctx.action?.resourceName ?? '')) {
      await recoverStaleRoleHeader(ctx, value => readGrants(db, userId(value)));
    }
    return next();
  }, { tag: 'crm-quote-role-recovery', after: 'auth', before: 'setCurrentRole' });

  for (const kind of ['quote', 'channel'] as const) {
    const actions = handlers(kind, read, service);
    const name = resources[kind];
    app.resourceManager.define({ name, only: Object.keys(actions), actions });
    app.acl.allow(name, Object.keys(actions), 'loggedIn');
  }

  const remove = registerSettings(db);
  const host = app as { cronJobManager?: {
    addJob(options: { name: string; cronTime: string; onTick(): Promise<void>; start: boolean }): unknown;
    removeJob(name: string): unknown;
  } };
  const name = 'crm-quote-expiration';
  let running = false;
  host.cronJobManager?.addJob({ name, cronTime: '* * * * *', start: true, async onTick() {
    if (running) return;
    running = true;
    try { await service.sweep(); }
    catch { console.warn('[crm] quote maintenance failed'); }
    finally { running = false; }
  } });
  return () => { remove(); host.cronJobManager?.removeJob(name); };
}
