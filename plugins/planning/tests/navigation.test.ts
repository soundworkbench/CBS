import { expect, it, vi } from 'vitest';
import type { Query } from '../src/server/database';
import { pendingPlanning } from '../src/server/workbench/adapters';
import { menuLinks, workbenchDomainSchema, workbenchRegistrationSchema } from '../../workbench-shell/src/shared/registration';
import { createWorkbenchRegistry } from '../../workbench-shell/src/shared/registry';
import organization from '../src/shared/default-organization.json';
import { legacyPaths, planningDestination, planningDomain, planningRoles, registerPlanning } from '../src/shared/workbench';

const child = { key: 'inner', label: '内页', path: '/plan/inner', alert: 'orange' as const, badge: 0 };
const menu = { ...planningDomain.menus[0], group: '经营规划', alert: 'red' as const, badge: 3, children: [child] };
const sampleSetting = { key: 'sample', label: '示例设置', path: '/plan/settings/sample', scope: 'workbench' as const, requiredRoles: planningRoles };
const domain = { ...planningDomain, menus: [menu], settings: [sampleSetting] };

it('registers the complete shared navigation without legacy mcp-credentials setting and with both adapters', async () => {
  const registry = createWorkbenchRegistry();
  const pending = { count: 0, items: [] };
  registerPlanning(registry, { ...planningDomain, searchAdapter: async () => [], pendingCountAdapter: async () => pending });
  const [registered] = registry.getSnapshot();
  expect(registered).toMatchObject(planningDomain);
  expect(registered.settings ?? []).not.toEqual(expect.arrayContaining([expect.objectContaining({ key: 'mcp-credentials' })]));
  expect(registered.settings).toBeUndefined();
  expect(registered.menus.map(({ label, icon }) => [label, icon])).toEqual([
    ['年度计划', 'calendar'], ['三年规划', 'milestone'], ['细腰架构', 'network'],
    ['产品树', 'folder-tree'], ['技术树', 'flask'], ['市场总览', 'globe'], ['预算编制', 'calculator'],
  ]);
  expect(registered.menus.filter(({ children }) => children?.length)).toHaveLength(0);
  expect(registered.id).toBe('planning');
  expect(registered.basePath).toBe('/plan');
  expect(registered.legacyPaths).toContain('/planning');
  expect(registered.legacyPaths?.length).toBeLessThanOrEqual(20);
  expect(registered.menus.map(({ key, path }) => [key, path])).toEqual([
    ['overview', '/plan'], ['targets', '/plan/targets'], ['architecture', '/plan/products/architecture'],
    ['catalog', '/plan/products/catalog'], ['tech', '/plan/tech-tree'], ['markets', '/plan/markets'],
    ['budget', '/plan/budget'],
  ]);
  expect(menuLinks(registered.menus).some(({ path }) => path.includes('credentials'))).toBe(false);
  for (const item of registered.menus) {
    expect(item).not.toHaveProperty('group');
    expect(item).not.toHaveProperty('children');
    expect(planningDestination(item.path)).toBe(item.path);
  }
  await expect(registered.searchAdapter?.('')).resolves.toEqual([]);
  await expect(registered.pendingCountAdapter?.()).resolves.toEqual(pending);
});

it('validates strict links and checks keys and paths across menus, children and settings', () => {
  for (const schema of [workbenchDomainSchema, workbenchRegistrationSchema]) {
    expect(schema.parse(domain)).toEqual(domain);
    for (const bad of [{ alert: true }, { alert: 'blue' }, { badge: -1 }, { badge: 0.5 }]) {
      expect(schema.safeParse({ ...domain, menus: [{ ...menu, ...bad }] }).success).toBe(false);
    }
    for (const bad of [{ icon: 'grid' }, { group: '业务' }, { alert: false }, { children: [] },
      { path: '/plan-other' }, { key: menu.key }, { path: menu.path }, { key: sampleSetting.key }, { path: sampleSetting.path }]) {
      expect(schema.safeParse({ ...domain, menus: [{ ...menu, children: [{ ...child, ...bad }] }] }).success).toBe(false);
    }
    const withIcon = { ...domain, settings: [{ ...sampleSetting, icon: 'file' }] };
    expect(schema.parse(withIcon)).toEqual(withIcon);
    for (const bad of [{ scope: 'other' }, { path: '/other' }, { key: menu.key }, { icon: 'bad icon' }, { unknown: 'file' },
      { requiredRoles: Array(51).fill('root') }]) {
      expect(schema.safeParse({ ...domain, settings: [{ ...domain.settings[0], ...bad }] }).success).toBe(false);
    }
    const links = Array.from({ length: 31 }, (_, i) => ({ key: 'item-' + i, path: '/plan/item-' + i, label: '项' }));
    expect(schema.safeParse({ ...domain, menus: [{ ...menu, children: links }] }).success).toBe(false);
    expect(schema.safeParse({ ...domain, settings: links.slice(0, 21) }).success).toBe(false);
  }
});

it('only removes explicitly rejected metadata and leaves roles and the original declaration intact', () => {
  const registry = createWorkbenchRegistry();
  const register = vi.spyOn(registry, 'register').mockImplementationOnce(() => {
    throw { issues: [
      { code: 'unrecognized_keys', path: [], keys: ['settings', 'displayTitle'] },
      { code: 'unrecognized_keys', path: ['menus', 0], keys: ['icon', 'group', 'alert', 'badge'] },
      { code: 'unrecognized_keys', path: ['menus', 0, 'children', 0], keys: ['alert', 'badge'] },
    ] };
  });
  registerPlanning(registry, domain);
  expect(register).toHaveBeenCalledTimes(2);
  const [result] = registry.getSnapshot();
  expect(result.requiredRoles).toEqual(planningRoles);
  expect(result.layoutMode).toBe('inset');
  expect(result.menus).toEqual([{ key: 'overview', label: '年度计划', path: '/plan',
    children: [{ key: 'inner', label: '内页', path: '/plan/inner' }] }]);
  expect(result.menus[0].children?.[0]).not.toHaveProperty('icon');
  expect(domain.menus[0].children[0].alert).toBe('orange');
  const failure = new Error('unsupported role restriction');
  register.mockImplementationOnce(() => { throw Object.assign(failure, {
    issues: [{ code: 'unrecognized_keys', path: [], keys: ['requiredRoles'] }],
  }); });
  expect(() => registerPlanning(registry, domain)).toThrow(failure);
  expect(register).toHaveBeenCalledTimes(3);
});

it('falls back retired mcp credential paths safely to /plan without dropping unrelated query or hash data', () => {
  expect(planningDestination('/legacy-12/mcp-guide', '?line=P1', '#help')).toBe('/plan?line=P1#help');
  expect(planningDestination('/planning/annual/mcp-credentials', '?line=P1')).toBe('/plan?line=P1');
  expect(planningDestination('/planning', '?credentials=1&line=P1')).toBe('/plan?line=P1');
  expect(planningDestination('/planning/settings/mcp-credentials', '?line=P1', '#s')).toBe('/plan?line=P1#s');
  expect(planningDestination('/plan/settings/mcp-credentials')).toBe('/plan');
});

it('normalizes /planning/* and all organization redirects to /plan/* in one step with legacyPaths <= 20', () => {
  expect(legacyPaths).toContain('/planning');
  expect(legacyPaths.length).toBe(13);
  expect(legacyPaths.length).toBeLessThanOrEqual(20);
  expect(planningDestination('/planning')).toBe('/plan');
  expect(planningDestination('/planning/')).toBe('/plan');
  expect(planningDestination('/planning/overview', '?line=P1', '#top')).toBe('/plan?line=P1#top');
  expect(planningDestination('/plan/overview', '?line=P1', '#top')).toBe('/plan?line=P1#top');
  expect(planningDestination('/planning/products/tree', '?line=L1', '#item')).toBe('/plan/products/catalog?line=L1#item');
  expect(planningDestination('/planning/products/line/L1/architecture', '?v=1', '#node')).toBe('/plan/products/line/L1/architecture?v=1#node');
  expect(planningDestination('/planning/annual/company', '?a=1', '#2.1')).toBe('/plan/annual/CO?a=1#2.1');
  expect(planningDestination('/planning/markets', '?q=1', '#m')).toBe('/plan/markets?q=1#m');
  for (const [legacy, target] of Object.entries(organization.redirects)) {
    const expected = target === '/annual' ? '/plan' : '/plan' + target;
    expect(planningDestination(legacy, '?from=legacy', '#h')).toBe(expected + '?from=legacy#h');
  }
});

it('scopes pendingPlanning items by actor roles and emits deterministic dedupeKeys', async () => {
  const query: Query = (async (sql: string) => {
    if (sql.includes('plan_working_versions')) return [{ line: 'P1', name: '甲线' }, { line: 'P2', name: '乙线' }];
    return [{ total: '3' }];
  }) as Query;

  const reader = await pendingPlanning(query, { userId: 'u-r', roles: ['planning_reader'] });
  expect(reader).toEqual({ count: 0, items: [] });

  const approver = await pendingPlanning(query, { userId: 'u-a', roles: ['planning_approver'] });
  expect(approver).toEqual({
    count: 2,
    items: [expect.objectContaining({ id: 'draft-review', path: '/plan/budget?status=review', count: 2, dedupeKey: 'planning:draft-review', actionableByUserId: 'u-a' })],
  });

  const editor = await pendingPlanning(query, { userId: 'u-e', roles: ['planning_editor'] });
  expect(editor).toEqual({
    count: 3,
    items: [expect.objectContaining({ id: 'section-confirmation', path: '/plan/budget?status=confirmation', count: 3, dedupeKey: 'planning:section-confirmation', actionableByUserId: 'u-e' })],
  });

  const admin = await pendingPlanning(query, { userId: 'u-admin', roles: ['planning_admin'] });
  expect(admin.count).toBe(5);
  expect(admin.items.map((item) => item.dedupeKey)).toEqual(['planning:draft-review', 'planning:section-confirmation']);

  const legacy = await pendingPlanning(query);
  expect(legacy.count).toBe(5);
  expect(legacy.items.map((item) => item.dedupeKey)).toEqual(['planning:draft-review', 'planning:section-confirmation']);
});
