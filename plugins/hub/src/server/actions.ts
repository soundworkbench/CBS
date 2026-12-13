import type { ActionHandler } from '@nocobase/server';
import { directory, findEntries } from '../shared/directory.js';
import { hubModuleSearchPath } from '../shared/shell-registration.js';
import { scanForPii } from './privacy.js';
import { isSafeJson } from './input-guard.js';
import { z } from 'zod';

export function createActions(source: unknown, progress: unknown): Record<string, ActionHandler> {
  if (![source, progress].every(input => isSafeJson(input, 256 * 1024) && !scanForPii(input).length)) {
    throw new Error('Unsafe catalog');
  }
  const entries = directory(source);
  const stages = z.record(z.string().trim().min(1).max(40)).parse(progress);
  const ids = new Set(entries.map(item => item.id));
  if (Object.keys(stages).some(id => !ids.has(id))) throw new Error('Unknown module');
  const read = (data: (q: string) => unknown): ActionHandler => async (ctx, next) => {
    if (ctx.state?.currentUser?.id == null) { ctx.status = 401; return; }
    const q = ctx.action.params.q ?? ctx.request.query.q;
    ctx.body = data(typeof q === 'string' ? q : '');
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
