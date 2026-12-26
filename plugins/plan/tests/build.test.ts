import { z } from 'zod';
import * as kit from '@soundworkbench/workbench-kit';
import * as patterns from '@soundworkbench/workbench-kit/patterns';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import React from 'react';
import ReactDOM from 'react-dom';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import postcss from 'postcss';
import { workbenchRegistrationSchema } from '../../workbench-shell/src/shared/registration';
import { createWorkbenchRegistry, type WorkbenchRegistry } from '../../workbench-shell/src/shared/registry';
import type { PlanningWorkbenchView } from '../src/client/Workbench';
import { planningCollections } from '../src/server/collections';
import { platformConfigRegistry, serverBlueprintRegistry, serverMcpRegistry, serverWorkbenchRegistry } from '../../workbench-shell/src/shared/server-registry';
import { legacyPaths, planningDestination, planningDomain, registerPlanning } from '../src/shared/workbench';
// @ts-expect-error Build script is plain Node ESM.
import { buildPlanning, hostVersions, maxClientBytes, verifyClient, verifyStyles } from '../scripts/build.mjs';

it('loads named AMD against React 18 and scopes every selector including vendor CSS', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'planning-build-'));
  try {
    const { css, metafile, bytes, chunks } = await buildPlanning(directory);
    expect(bytes).toBeLessThan(maxClientBytes);
    verifyClient(metafile);
    for (const dependency of ['react', 'react-dom', '@heroui/react', 'echarts', 'recharts', '@reactodia/react', 'ag-grid-enterprise']) {
      expect(() => verifyClient({ inputs: { ['../../node_modules/' + dependency + '/index.js']: {} }, outputs: {} })).toThrow();
    }
    expect(() => verifyClient({ inputs: { 'src/client/domain-data.json': { bytes: 42_000_000 } }, outputs: {} })).toThrow();
    expect(() => verifyStyles('.wb-plan-root .panel, body { margin: 0 }')).toThrow();
    expect(() => verifyStyles('.wb-plan-root[data-theme=dark] + .host { display: none }')).toThrow();
    expect(() => verifyStyles('.wb-plan-sidebar[data-theme=dark] ~ .host { display: none }')).toThrow();
    expect(() => verifyStyles('@font-face { font-family: host }')).toThrow();
    const styles = postcss.parse(css);
    styles.walkRules((rule) => { rule.selectors.forEach((selector) => expect(selector).toMatch(/^\.wb-plan-root(?:\s|\[|$)/)); });
    expect(css).not.toMatch(/@import|@font-face|@property|@keyframes/);
    expect(css).not.toContain('--cs-');
    expect(css).toContain('box-shadow: var(--shadow-card)');
    expect(css).toContain('outline: 2px solid var(--ring)');
    expect(css).toContain('.wb-plan-root[data-layout="standalone"][data-theme="dark"]');
    expect(css).not.toContain('.wb-plan-sidebar');
    for (const selector of ['.sw-page-header', '.plan-metrics', '.plan-tabs', '.plan-form-grid', '.plan-table-toolbar']) {
      expect(css).toContain('.wb-plan-root ' + selector);
    }
    expect(css).toContain('.wb-plan-root .plan-grid .ag-root');
    expect(css).toContain('.wb-plan-root .plan-waist');
    const properties = (suffix: string) => {
      const declarations: Record<string, string> = {};
      styles.walkRules(rule => {
        if (rule.selectors.some(selector => selector.endsWith(suffix))) {
          rule.walkDecls(decl => { declarations[decl.prop] = decl.value; });
        }
      });
      return declarations;
    };
    expect(properties('.plan-market-table thead th')['min-width']).toBe('96px');
    expect(properties('.plan-market-table .plan-market-cell')).toMatchObject({ 'white-space': 'nowrap', display: 'inline-flex' });
    expect(properties('.plan-market-cell .plan-market-gap').position).toBeUndefined();
    expect(properties('.plan-market-table tr > :last-child')).toMatchObject({ position: 'sticky', right: '0' });
    expect(properties('.plan-market-scroll .sw-table-frame').overflow).toBe('visible');
    expect(properties('.wb-plan-root').isolation).toBeUndefined();
    expect(properties('.wb-plan-root[data-layout="inset"]').isolation).toBeUndefined();
    expect(properties('.wb-plan-root[data-layout="standalone"]').isolation).toBe('isolate');
    expect(css).toContain('.wb-plan-root .sw-rc-tree');
    expect(css).toContain('.wb-plan-root .sw-cv-toolbar');
    expect(css).toContain('.wb-plan-root .sw-rc-view-modified');
    expect(css).toContain('.wb-plan-root .sw-rc-section');
    expect(css).not.toContain('.plan-modal-layer');
    expect(css).not.toContain('.plan-row-drawer');
    expect(css).not.toContain('.plan-catalog-tree');
    expect(css).not.toContain('.plan-tech-table');
    expect(properties('.plan-tech-status .sw-status-pill')).toMatchObject({
      display: 'inline-flex', width: 'fit-content', flex: 'none',
    });
    const routes: string[] = [];
    let browserRegistry = createWorkbenchRegistry();
    class HostPlugin {
      app = {
        router: { add: (_name: string, route: { path: string }) => routes.push(route.path) },
        apiClient: { request: async () => ({ data: { data: [] } }) },
      };
    }
    const code = await readFile(join(directory, 'client/index.js'), 'utf8');
    expect(code).not.toContain('sw-inset-sidebar-slot');
    const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
    expect(Object.keys(chunks).sort()).toEqual(Object.keys(manifest.clientChunks).sort());
    for (const id of Object.keys(chunks)) {
      const source = await readFile(join(directory, 'client/chunks', id + '.js'), 'utf8');
      expect(Buffer.byteLength(source)).toBeLessThanOrEqual(maxClientBytes);
      expect(code).toContain(chunks[id].sha256);
      const define = Object.assign((name: string, dependencies: string[]) => {
        expect(name).toBe(manifest.name + '/dist/client/chunks/' + id);
        expect([...dependencies].slice(0, 3)).toEqual(Object.keys(hostVersions));
        if (id !== 'markdown') expect(dependencies).toContain(manifest.name);
        if (id === 'targets') {
          expect(dependencies).toEqual(expect.arrayContaining(['@soundworkbench/plugin-workbench-shell', 'ag-grid-react', 'ag-charts-community']));
          expect(dependencies).not.toContain('@soundworkbench/workbench-kit');
        }
      }, { amd: true });
      runInNewContext(source, { define });
    }
    const define = Object.assign(async (name: string, dependencies: string[], factory: (...args: unknown[]) => {
      default: new () => HostPlugin & { load(): Promise<void> }; WorkbenchRegistration: unknown;
      PlanningWorkbenchView: typeof PlanningWorkbenchView;
    }) => {
      expect(name).toBe('@soundworkbench/plugin-plan');
      expect(dependencies[0]).toBe('require');
      expect([...dependencies].slice(1, 4)).toEqual(Object.keys(hostVersions));
      expect(dependencies).toContain('@soundworkbench/plugin-workbench-shell');
      expect(dependencies).not.toContain('@soundworkbench/workbench-kit');
      expect(dependencies).not.toContain('ag-grid-react');
      expect(dependencies).not.toContain('ag-charts-community');
      const provided: Record<string, unknown> = {
        require: () => {},
        react: React, 'react-dom': ReactDOM, '@nocobase/client': { Plugin: HostPlugin },
        '@soundworkbench/plugin-workbench-shell': {
          sharedRuntime: { '@soundworkbench/workbench-kit': kit, '@soundworkbench/workbench-kit/patterns': patterns },
        },
      };
      const load = createRequire(import.meta.url);
      const { default: Plugin, WorkbenchRegistration, PlanningWorkbenchView: View } = factory(...dependencies.map(id => provided[id] ?? load(id)));
      const contract = workbenchRegistrationSchema.parse(WorkbenchRegistration);
      expect(contract).toMatchObject({
        id: 'planning', shortName: '规划', group: 'strategy', basePath: '/plan',
        layoutMode: 'inset', displayTitle: '规划工作台', legacyPaths,
      });
      expect(legacyPaths).toContain('/planning');
      expect(legacyPaths.length).toBeLessThanOrEqual(20);
      expect(contract.menus.map(({ label, path }) => [label, planningDestination(path)])).toEqual([
        ['年度计划', '/plan'], ['三年规划', '/plan/targets'], ['细腰架构', '/plan/products/architecture'],
        ['产品树', '/plan/products/catalog'], ['技术树', '/plan/tech-tree'],
        ['市场总览', '/plan/markets'], ['预算编制', '/plan/budget'],
      ]);
      expect(contract.menus.filter(item => 'children' in item)).toEqual([]);
      expect(contract.menus.map(item => item.path)).toEqual(planningDomain.menus.map(item => item.path));
      expect(workbenchRegistrationSchema.safeParse({ ...contract, menus: [...contract.menus, ...contract.menus] }).success).toBe(false);
      const plugin = new Plugin();
      await plugin.load();
      if (browserRegistry.supportsPrefetch) {
        expect(browserRegistry.getSnapshot()).toEqual([{ ...contract, prefetch: expect.any(Function) }]);
      } else {
        expect(browserRegistry.getSnapshot()).toEqual([contract]);
      }
      expect(browserRegistry.getSnapshot()[0].searchAdapter).toBeUndefined();
      expect(browserRegistry.getSnapshot()[0].pendingCountAdapter).toBeUndefined();
      const props = { client: plugin.app.apiClient, location: { pathname: '/plan', search: '', hash: '' } };
      expect(renderToStaticMarkup(React.createElement(View, props)).match(/aria-label="规划工作台菜单"/g)).toHaveLength(1);
    }, { amd: true });
    const loadClient = async () => {
      routes.length = 0;
      await runInNewContext(code, { define, console, URLSearchParams, window: { __SW_WORKBENCH_SHELL__: browserRegistry } });
      expect(routes).toEqual(['/plan/*', ...legacyPaths.map((path) => path + '/*')]);
    };
    expect(browserRegistry.supportsPrefetch).toBe(true);
    await loadClient();
    browserRegistry = { ...createWorkbenchRegistry(), supportsPrefetch: undefined };
    await loadClient();
    await verifyServerLifecycle(await readFile(join(directory, 'server/index.js'), 'utf8'));
  } finally { await rm(directory, { recursive: true, force: true }); }
}, 60_000);

it('preserves legacy deep links and switches them to the matching W2 panel', () => {
  expect(legacyPaths).toContain('/planning');
  expect(legacyPaths.length).toBeLessThanOrEqual(20);
  expect(planningDestination('/planning')).toBe('/plan');
  expect(planningDestination('/planning/')).toBe('/plan');
  expect(planningDestination('/planning/targets', '?line=P1', '#top')).toBe('/plan/targets?line=P1#top');
  expect(planningDestination('/planning/products/architecture/line1', '?v=1', '#node')).toBe('/plan/products/architecture/line1?v=1#node');
  expect(planningDestination('/planning/products')).toBe('/plan/products/architecture');
  expect(planningDestination('/plan/products/')).toBe('/plan/products/architecture');
  expect(planningDestination('/legacy-1/products/tree', '?line=L3', '#item')).toBe('/plan/products/catalog?line=L3#item');
  expect(planningDestination('/legacy-12/P1/3', '?step=paths', '#3.3')).toBe('/plan/annual/P1/3?step=paths#3.3');
  expect(planningDestination('/legacy-3')).toBe('/plan/products/architecture');
  expect(planningDestination('/legacy-4')).toBe('/plan/products/architecture');
  expect(planningDestination('/legacy-5')).toBe('/plan/products/architecture/line1');
  expect(planningDestination('/legacy-6')).toBe('/plan/products/architecture/line2');
  expect(planningDestination('/legacy-7')).toBe('/plan/products/architecture/line3');
  expect(planningDestination('/legacy-8')).toBe('/plan/products/architecture/line4');
  expect(planningDestination('/legacy-9')).toBe('/plan/products/architecture/line5');
  expect(planningDestination('/legacy-10')).toBe('/plan/products/catalog');
  expect(planningDestination('/legacy-2')).toBe('/plan/targets');
  expect(planningDestination('/legacy-12')).toBe('/plan');
  expect(planningDestination('/planning/overview', '?line=P1')).toBe('/plan?line=P1');
  expect(planningDestination('/plan/overview', '?line=P1')).toBe('/plan?line=P1');
  expect(planningDestination('/legacy-12/company/2', '', '#2.1')).toBe('/plan/annual/CO/2#2.1');
  expect(planningDestination('/plan/annual/company/2', '', '#2.1')).toBe('/plan/annual/CO/2#2.1');
  expect(planningDestination('/planning/annual/IN', '', '#3.1')).toBe('/plan/annual/IN#3.1');
  expect(planningDestination('/plan/annual/IN', '', '#3.1')).toBe('/plan/annual/IN#3.1');
  expect(planningDestination('/legacy-11')).toBe('/plan/tech-tree');
  expect(planningDestination('/planning/markets')).toBe('/plan/markets');
  expect(planningDestination('/plan/markets')).toBe('/plan/markets');
  for (const path of ['/plan', '/plan/targets', '/plan/products/catalog']) {
    expect(planningDestination(path + '/')).toBe(path);
  }
  for (const [legacy, tab] of [['my', 'my'], ['target-comparison', 'comparison'], ['materials', 'materials']]) {
    expect(planningDestination('/planning/annual/' + legacy, '?line=P1', '#detail')).toBe('/plan?line=P1&tab=' + tab + '#detail');
    expect(planningDestination('/plan/annual/' + legacy, '?line=P1', '#detail')).toBe('/plan?line=P1&tab=' + tab + '#detail');
  }
  expect(planningDestination('/planning/targets', '?tab=growth', '#detail')).toBe('/plan/targets?tab=growth#detail');
  expect(planningDestination('/plan/targets', '?tab=growth', '#detail')).toBe('/plan/targets?tab=growth#detail');
  expect(planningDestination('/planning/products/tree', '?line=L3', '#item')).toBe('/plan/products/catalog?line=L3#item');
  expect(planningDestination('/plan/products/tree', '?line=L3', '#item')).toBe('/plan/products/catalog?line=L3#item');
  expect(planningDestination('/planning/products/cbb', '?q=120')).toBe('/plan/products/catalog/cbb?q=120');
  expect(planningDestination('/plan/products/cbb', '?q=120')).toBe('/plan/products/catalog/cbb?q=120');
  expect(planningDestination('/planning/growth', '?line=P1')).toBe('/plan/growth?line=P1');
  expect(planningDestination('/plan/growth', '?line=P1')).toBe('/plan/growth?line=P1');
  expect(planningDestination('/planning/products/catalog/cbb', '?q=120')).toBe('/plan/products/catalog/cbb?q=120');
  expect(planningDestination('/plan/products/catalog/cbb', '?q=120')).toBe('/plan/products/catalog/cbb?q=120');
  expect(planningDestination('/planning/settings/mcp-credentials', '?line=P1', '#top')).toBe('/plan?line=P1#top');
  expect(planningDestination('/plan/settings/mcp-credentials', '?line=P1', '#top')).toBe('/plan?line=P1#top');
});

it('registers with a pre-inset shell without losing menus or adapters', async () => {
  const legacy = z.object({
    id: z.string(), shortName: z.string(), group: z.string(), basePath: z.string(),
    legacyPaths: z.array(z.string()), requiredRoles: z.array(z.string()),
    menus: z.array(z.object({ key: z.string(), label: z.string(), path: z.string() }).strict()),
    searchAdapter: z.function().optional(), pendingCountAdapter: z.function().optional(),
  }).strict();
  const current = createWorkbenchRegistry();
  const registry: WorkbenchRegistry = { ...current, register(domain) {
    legacy.parse(domain);
    return current.register(domain);
  } };
  expect(() => registry.register(planningDomain)).toThrow(/Unrecognized key/);
  const dispose = registerPlanning(registry, { ...planningDomain, searchAdapter: async () => [] });
  const [registered] = registry.getSnapshot();
  expect(registered.menus).toMatchObject(planningDomain.menus.map(({ key, label, path }) => ({ key, label, path })));
  expect(registered.settings).toBeUndefined();
  for (const menu of registered.menus) {
    expect(menu.children).toBeUndefined();
    expect(menu.group).toBeUndefined();
  }
  expect(registered.layoutMode).toBeUndefined();
  expect(registered.displayTitle).toBeUndefined();
  await expect(registered.searchAdapter?.('')).resolves.toEqual([]);
  expect(() => registerPlanning(registry, planningDomain)).toThrow(/Conflicting workbench registration/);
  dispose();
  expect(registry.getSnapshot()).toEqual([]);
});

it('shares planning registration across NocoBase app proxies for the same resource manager', () => {
  const resourceManager = {};
  const pluginRegistry = serverWorkbenchRegistry({ resourceManager });
  const remove = pluginRegistry.register(planningDomain);
  const shellRegistry = serverWorkbenchRegistry({ resourceManager });
  expect(shellRegistry.getSnapshot().map(({ id }) => id)).toEqual(['planning']);
  expect(serverWorkbenchRegistry({ resourceManager: {} }).getSnapshot()).toEqual([]);
  remove();
  expect(shellRegistry.getSnapshot()).toEqual([]);
});

async function verifyServerLifecycle(code: string) {
  const statements: string[] = [];
  const collections: string[] = [];
  const query = async (sql: string) => {
    statements.push(sql);
    if (sql.includes("to_regclass('planning.plan_records')")) return [{ legacy: false }];
    if (sql.includes('l.line_id AS id, l.name')) return [
      { id: 'P1', name: '甲线规划' },
      { id: 'PRIVATE', name: 'contact@example.org' },
      { id: 'person@example.org', name: '用户邮箱' },
      { id: 'PHONE', name: '+1' + '5'.repeat(10) },
    ];
    if (sql.includes('s.section_number AS section, s.title')) return [
      { line: 'P1', name: '甲线规划', section: '3.1', title: '甲线目标' },
      { line: 'P1', name: '甲线规划', section: '3.2', title: 'contact@example.org' },
    ];
    if (sql.includes('l.line_id AS line, l.name')) return [{ line: 'P1', name: '甲线规划' }];
    if (sql.includes('count(*)::text AS total FROM planning.plan_sections')) return [{ total: '1' }];
    return [];
  };
  const db = {
    sequelize: { getDialect: () => 'postgres', query, transaction: (run: (tx: object) => Promise<unknown>) => run({}) },
    options: {},
    collection: ({ name }: { name: string }) => collections.push(name),
    getRepository: () => ({ create: () => Promise.resolve() }),
    sync: () => { throw new Error('Unexpected global db.sync'); },
  };
  const registeredActions = new Map<string, object>();
  const grants: unknown[][] = [];
  const resourceManager = {
    define: ({ name, actions }: { name: string; actions: object }) => registeredActions.set(name, actions),
    use: (_middleware: unknown, order: object) => expect(order).toMatchObject({ after: 'auth', before: 'setCurrentRole' }),
  };
  const app = { resourceManager, acl: { use: () => {}, allow: (...args: unknown[]) => grants.push(args) }, use: () => {} };
  class ServerHost {
    db = db;
    app = app;
  }
  const required = createRequire(import.meta.url);
  const module = { exports: {} as { default?: new () => { install(): Promise<void>; load(): Promise<void>; afterDisable(): Promise<void> } } };
  runInNewContext(code, {
    module, exports: module.exports, process, URL, URLSearchParams, globalThis, structuredClone,
    require: (name: string) => {
      if (name === '@nocobase/server') return { Plugin: ServerHost };
      if (name === '@nocobase/utils') return { getAuthCookieName: () => 'nb_role_main' };
      return required(name);
    },
  });
  const Server = module.exports.default!;
  const plugin = new Server();
  await plugin.install();
  const names = planningCollections.map(({ name }) => name);
  const created = statements.flatMap((sql) => /CREATE TABLE IF NOT EXISTS "planning"\."([^"]+)"/.exec(sql)?.[1] ?? []);
  expect(created).toEqual(names);
  expect(created).toHaveLength(24);
  await plugin.load();
  expect(collections).toEqual(names);
  expect([...registeredActions.keys()]).toEqual(['planWorkbench', 'planningWorkbench']);
  const actions = registeredActions.get('planWorkbench')!;
  expect(registeredActions.get('planningWorkbench')).toBe(actions);
  expect(Object.keys(actions)).toEqual(expect.arrayContaining(['units', 'saveBudgetVersion']));
  expect(grants).toEqual(['planWorkbench', 'planningWorkbench'].map(name => [name, Object.keys(actions), 'loggedIn']));
  const configs = platformConfigRegistry(db);
  expect(configs.list('planning').map(({ module }) => module)).toEqual(['annual_rules']);
  const registry = serverWorkbenchRegistry({ resourceManager });
  const [registered] = registry.getSnapshot();
  expect(registered).toMatchObject(planningDomain);
  expect(registered.settings).toBeUndefined();
  const mcpRegistry = serverMcpRegistry({ resourceManager });
  expect(mcpRegistry.countTools()).toBe(16);
  const reader = { userId: 'u1', numericUserId: 1, displayName: 'Reader', roles: ['planning_reader'], keyId: 'k1', keyPrefix: 'sw', keyName: 'test' };
  const outsider = { ...reader, roles: ['member'] };
  expect(mcpRegistry.resolveTool('plan_list_lines', reader).status).toBe('ok');
  expect(mcpRegistry.resolveTool('planning_list_lines', reader).status).toBe('ok');
  expect(mcpRegistry.resolveTool('plan_list_lines', outsider).status).toBe('denied');
  const registeredNames = mcpRegistry.listToolsForActor(reader).flatMap(tool => [tool.name, ...tool.legacyAliases ?? []]);
  expect(new Set(registeredNames).size).toBe(28);
  const editor = { ...reader, roles: ['planning_editor'] };
  const allNames = mcpRegistry.listToolsForActor(editor).flatMap(tool => [tool.name, ...tool.legacyAliases ?? []]);
  expect(new Set(allNames).size).toBe(32);
  for (const name of allNames) expect(mcpRegistry.resolveTool(name, editor).status).toBe('ok');
  const blueprintRegistry = serverBlueprintRegistry({ resourceManager });
  expect(blueprintRegistry.listSummaries()).toEqual([expect.objectContaining({
    id: 'planning',
    version: '2026-12-22',
    moduleCount: 8,
    leafCount: 37,
    architectureBlocksCount: 6,
    verifiedCount: 30,
    needsEvidenceCount: 0,
    contractsCount: 37,
    tabCompliantModules: 37,
  })]);
  await expect(registered.searchAdapter?.('甲线')).resolves.toEqual([{
    id: 'unit:P1', label: '甲线规划', path: '/plan/annual/P1', detail: '规划单元',
  }, {
    id: 'chapter:P1:3.1', label: '甲线目标', path: '/plan/annual/P1#3.1', detail: '甲线规划 · 3.1',
  }]);
  await expect(registered.pendingCountAdapter?.()).resolves.toMatchObject({
    count: 2,
    items: [
      expect.objectContaining({ id: 'draft-review', path: '/plan/budget?status=review' }),
      expect.objectContaining({ id: 'section-confirmation', path: '/plan/budget?status=confirmation' }),
    ],
  });
  await plugin.afterDisable();
  expect(configs.list('planning')).toEqual([]);
  expect(registry.getSnapshot()).toEqual([]);
  expect(mcpRegistry.countTools()).toBe(0);
  for (const name of registeredNames) expect(mcpRegistry.resolveTool(name, reader).status).toBe('not_found');
  for (const name of allNames) expect(mcpRegistry.resolveTool(name, editor).status).toBe('not_found');
  expect(blueprintRegistry.listSummaries()).toEqual([]);
}
