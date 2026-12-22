import type { ActionContext, ActionHandler } from '@nocobase/server';
import { directory, findEntries } from '../shared/directory.js';
import { HUB_READ_ROLES, hubModuleSearchPath } from '../shared/shell-registration.js';
import { scanForPii } from './privacy.js';
import { isSafeJson } from './input-guard.js';
import { z } from 'zod';

function includesRole(roles: ActionContext['state']['currentRoles'], name: string) {
  return Array.isArray(roles) && roles.some(role =>
    (typeof role === 'string' ? role : role?.name ?? role?.roleName) === name);
}

export function hubReadStatus(state: ActionContext['state']) {
  const user = state?.currentUser;
  const id = user?.id;
  const identified = typeof id === 'number' ? Number.isFinite(id) && id > 0 : typeof id === 'string' && id.trim();
  if (!user || !identified) return 401;

  // A pinned role or explicit selection must never widen to other assigned roles.
  const scoped = state.authTokenRole != null || state.isApiKey === true;
  const active = scoped ? state.authTokenRole : state.currentRole;
  const useList = !scoped && (active == null || active === '__union__');
  const allowed = HUB_READ_ROLES.some(name =>
    (useList ? includesRole(state.currentRoles, name) : active === name) &&
    (user.roles === undefined || includesRole(user.roles, name)));
  return allowed ? 200 : 403;
}

export function createActions(source: unknown, progress: unknown): Record<string, ActionHandler> {
  if (![source, progress].every(input => isSafeJson(input, 256 * 1024) && !scanForPii(input).length)) {
    throw new Error('Unsafe catalog');
  }
  const entries = directory(source);
  const stages = z.record(z.string().trim().min(1).max(40)).parse(progress);
  const ids = new Set(entries.map(item => item.id));
  if (Object.keys(stages).some(id => !ids.has(id))) throw new Error('Unknown module');
  const read = (data: (q: string) => unknown): ActionHandler => async (ctx, next) => {
    const status = hubReadStatus(ctx.state);
    if (status !== 200) {
      ctx.body = undefined;
      ctx.status = status;
      return;
    }
    const q = ctx.action?.params?.q ?? ctx.request?.query?.q;
    ctx.body = data(typeof q === 'string' ? q : '');
    ctx.status = status;
    await next();
  };
  return {
    session: read(() => ({ authenticated: true, user: { name: '成员' } })),
    summary: read(() => ({ entries })),
    build: read(() => ({ stages })),
    shellPending: read(() => ({ count: 0, items: [] })),
    shellSearch: read(q => findEntries(entries, q).slice(0, 30).map(({ id, name, group }) =>
      ({ id, label: name, detail: group, path: hubModuleSearchPath(id) }))),
  };
}
