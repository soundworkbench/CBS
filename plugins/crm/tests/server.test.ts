import { expect, it, vi } from 'vitest';
import { serverBlueprintRegistry, serverMcpRegistry, serverWorkbenchRegistry } from '../../workbench-shell/src/shared/server-registry';
import PluginCrm from '../src/server';
import type { Context, CrmApp, CrmDatabase } from '../src/server/host';

vi.mock('@nocobase/server', () => ({ Plugin: class {} }));

function host() {
  const define = vi.fn<CrmApp['resourceManager']['define']>();
  const use = vi.fn<CrmApp['resourceManager']['use']>();
  const allow = vi.fn();
  const find = vi.fn(async () => [{ roleName: 'admin', default: true }]);
  const plugin = new PluginCrm();
  plugin.app = { resourceManager: { define, use }, acl: { allow } };
  plugin.db = { getRepository: () => ({ find }) } as unknown as CrmDatabase;
  return { plugin, define, use, allow, find };
}

it('registers five flat entries and one shared blueprint, then releases all registrations', async () => {
  const { plugin, allow } = host();
  await plugin.load();
  const registry = serverWorkbenchRegistry(plugin.app);
  const [domain] = registry.getSnapshot();
  expect(domain).toMatchObject({ id: 'crm', layoutMode: 'inset', group: 'core-process', shortName: '销售',
    displayTitle: '销售工作台', basePath: '/crm', systemBlueprint: { route: '/blueprint/crm' } });
  expect(domain.menus.map(m => m.label)).toEqual(['今日聚焦', '线索', '客户', '商机', '公海']);
  expect(domain.menus.every(m => m.group === '营销' && !m.children?.length)).toBe(true);
  for (const query of ['系统蓝图', '蓝图', '架构']) {
    expect(await domain.searchAdapter!(query)).toEqual([expect.objectContaining({ path: '/blueprint/crm' })]);
  }
  expect(allow).toHaveBeenCalledWith('crmWorkbench', ['access'], 'loggedIn');
  expect(serverBlueprintRegistry(plugin.app).listSummaries()).toMatchObject([{
    id: 'crm', leafCount: 85, architectureBlocksCount: 6, contractsCount: 85, verifiedCount: 0,
  }]);
  await plugin.afterDisable();
  expect(registry.getSnapshot()).toEqual([]);
  expect(serverBlueprintRegistry(plugin.app).get('crm')).toBeNull();
  expect(serverMcpRegistry(plugin.app).countTools()).toBe(0);
});

it('recovers stale role selection for an administrator without a base role and rechecks every request', async () => {
  const { plugin, define, use, find } = host();
  await plugin.load();
  const ctx: Context = { action: { resourceName: 'crmWorkbench' }, headers: { 'x-role': 'former' },
    state: { currentUser: { id: 9 } }, set: vi.fn() };
  await use.mock.calls[0][0](ctx, async () => { ctx.state.currentRole = ctx.headers?.['x-role']; });
  expect(ctx.state.currentRole).toBe('admin');
  const { access } = define.mock.calls[0][0].actions;
  await access(ctx);
  expect(ctx.body).toEqual({ data: { canAccess: true } });
  find.mockResolvedValueOnce([]);
  await expect(access(ctx)).rejects.toMatchObject({ status: 403 });
});

it('limits the read-only tool to current members and exposes only blueprint statistics', async () => {
  const { plugin, find } = host();
  await plugin.load();
  const registry = serverMcpRegistry(plugin.app);
  const actor = { userId: '9', numericUserId: 9, roles: ['admin'], displayName: '', keyId: '', keyName: '', keyPrefix: '' };
  expect(registry.listToolsForActor({ ...actor, roles: ['member'] })).toEqual([]);
  const [tool] = registry.listToolsForActor(actor);
  expect(tool.tier).toBe('read');
  const ctx = { actor, signal: new AbortController().signal };
  expect(await tool.execute({}, ctx)).toMatchObject({ id: 'crm', leafCount: 85 });
  await expect(tool.execute({ extra: true }, ctx)).rejects.toThrow('Invalid arguments');
  find.mockResolvedValueOnce([]);
  await expect(tool.execute({}, ctx)).rejects.toMatchObject({ status: 403 });
});
