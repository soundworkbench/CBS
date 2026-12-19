import type { Database } from '@nocobase/database';
import type { ActionContext, ServerApplication } from '@nocobase/server';
import { describe, expect, it, vi } from 'vitest';
import PluginQmsWorkbench from '../src/server';

vi.mock('@nocobase/server', () => ({ Plugin: class {} }));

async function loadHost() {
  const grants: Record<string, { roleName: string; default?: boolean }[]> = {
    '1': [{ roleName: 'admin' }],
    '2': [{ roleName: 'member' }, { roleName: 'qms_qe', default: true }],
    '3': [{ roleName: 'member' }],
    '4': [],
  };
  const find = vi.fn(async ({ filter }: { filter: { userId: number | string } }) =>
    grants[filter.userId] ?? []);
  const db = {
    getCollection: () => undefined,
    collection: vi.fn(),
    getRepository: (name: string) => name === 'rolesUsers' ? { find } : undefined,
  } as unknown as Database;
  const use = vi.fn<ServerApplication['resourceManager']['use']>();
  const define = vi.fn<ServerApplication['resourcer']['define']>();
  const plugin = new PluginQmsWorkbench();
  plugin.db = db;
  plugin.app = { db, resourceManager: { use }, resourcer: { define }, acl: { allow: vi.fn() } };
  await plugin.load();
  expect(use).toHaveBeenCalledWith(expect.any(Function), {
    tag: 'qms-workbench-stale-role-recovery', after: 'auth', before: 'setCurrentRole',
  });
  const [recover] = use.mock.calls[0];
  const { actions, name } = define.mock.calls[0][0];
  expect(name).toBe('qmsWorkbench');

  async function run(id: number, requested?: string, actionName = 'access') {
    const headers: Record<string, string> = requested ? { 'x-role': requested } : {};
    const ctx: ActionContext = {
      action: { resourceName: name, actionName },
      request: { method: 'GET', headers },
      headers,
      state: { currentUser: { id, roles: ['root'] } },
      status: 0,
      body: undefined,
    };
    await recover(ctx, async () => {
      const selected = headers['x-role'];
      if (grants[id].length) {
        expect(grants[id].some(({ roleName }) => roleName === selected)).toBe(true);
      } else {
        expect(selected).toBeUndefined();
      }
      ctx.state.currentRole = selected;
      await actions[actionName](ctx, async () => {});
    });
    expect(ctx.withoutDataWrapping).toBe(true);
    return { status: ctx.status, body: ctx.body, role: headers['x-role'] };
  }
  return { run, recover, grants, find };
}

describe('QMS middleware before host role selection', () => {
  it('recovers an administrator without a base or default role and respects valid selections', async () => {
    const { run } = await loadHost();
    expect(await run(1)).toMatchObject({
      role: 'admin', status: 200, body: { userId: '1', capabilities: { canManageSettings: true } },
    });
    expect(await run(2, 'retired')).toMatchObject({
      role: 'qms_qe', status: 200, body: { userId: '2', capabilities: { canManageSettings: false } },
    });
    expect(await run(2, 'member')).toMatchObject({ role: 'member', status: 200 });
  });

  it('rechecks grants after revocation and denies non-QMS members except for the blueprint', async () => {
    const { run, grants } = await loadHost();
    expect((await run(2, 'qms_qe')).status).toBe(200);
    grants[2] = [{ roleName: 'member' }];
    expect(await run(2, 'qms_qe')).toMatchObject({ role: 'member', status: 403 });
    expect(await run(3, 'root')).toEqual({
      role: 'member', status: 403, body: { error: { code: 'FORBIDDEN', message: '当前账号无权执行该操作' } },
    });
    expect(await run(3, 'root', 'systemBlueprint')).toMatchObject({
      role: 'member', status: 200, body: { html: expect.stringContaining('质量工作台系统蓝图') },
    });
    expect(await run(4, 'root')).toMatchObject({ role: undefined, status: 403 });
  });

  it('leaves unrelated resources, unauthenticated requests and host-scoped roles alone', async () => {
    const { recover, find } = await loadHost();
    const currentUser = { id: 1 };
    for (const [resourceName, state, role] of [
      ['other', { currentUser }, 'old'],
      ['qmsWorkbench', {}, 'old'],
      ['qmsWorkbench', { currentUser: { id: 1, isGuest: true } }, 'old'],
      ['qmsWorkbench', { currentUser, authTokenRole: 'member' }, 'old'],
      ['qmsWorkbench', { currentUser, isApiKey: true }, 'old'],
      ['qmsWorkbench', { currentUser, attachRoles: [{ name: 'attached' }] }, 'attached'],
      ['qmsWorkbench', { currentUser }, '__union__'],
      ['qmsWorkbench', { currentUser }, 'anonymous'],
    ] as const) {
      const headers = { 'x-role': role };
      const next = vi.fn(async () => {});
      await recover({ action: { resourceName }, headers, state, status: 0, body: undefined }, next);
      expect(next).toHaveBeenCalledOnce();
      expect(headers['x-role']).toBe(role);
    }
    expect(find).not.toHaveBeenCalled();
  });
});
