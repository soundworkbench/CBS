import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext, runInNewContext } from 'node:vm';
import * as lucide from '../../../packages/workbench-kit/src/shared-icons';
import * as kit from '@soundworkbench/workbench-kit';
import React from 'react';
import ReactDOM from 'react-dom';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ENV, NEWS, NEXT_PROJECTION, page, respond } from './fixtures';
import type { InsightsSyncEngine } from '../src/server/sync/sync-engine';
import { FakeDatabase } from './native-host-fixture';
import { shellProtocol } from './shell-protocol-fixture';
import { insightsWorkbench, workbenchRoutes } from '../src/shared/workbench-registration';
import type { WorkbenchRegistry } from '../src/shared/workbench-registry';

const shared: Record<string, unknown> = {
  '@soundworkbench/workbench-kit': kit,
  'lucide-react': lucide,
};

const ROOT = new URL('../', import.meta.url);
const read = (relative: string) => readFileSync(new URL(relative, ROOT), 'utf8');
const manifest = JSON.parse(read('package.json'));
const archive = `soundworkbench-plugin-insights-${manifest.version}.tgz`;
// Source builds run the same runtime checks directly against dist. Release
// builds also require every archived entry to match the local build.
const packaged = existsSync(new URL('dist-tar', ROOT));
function extract(entry: string) {
  const local = read(entry);
  expect(local.length).toBeGreaterThan(0);
  if (!packaged) return local;
  const content = execFileSync('tar', [
    '-xOzf', fileURLToPath(new URL(`dist-tar/${archive}`, ROOT)), `package/${entry}`,
  ], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  expect(content).toBe(local);
  return content;
}

function loadClientArtifact(browser: EventTarget & { __SW_WORKBENCH_SHELL__?: WorkbenchRegistry }) {
  const module = { exports: {} };
  const HostPlugin = class {
    app = { addComponents: vi.fn(), router: { add: vi.fn() } };
  };
  runInNewContext(extract('dist/client/index.js'), {
    window: browser, module, URL,
    require(name: string) {
      if (Object.hasOwn(shared, name)) return shared[name];
      if (name === 'react') return React;
      if (name === 'react-dom') return ReactDOM;
      return name === '@nocobase/client' ? { Plugin: HostPlugin } : {};
    },
  });
  return module.exports as {
    default: new () => InstanceType<typeof HostPlugin> & { load(): Promise<void>; afterDisable(): Promise<void> };
    InsightsWorkbenchView: React.ComponentType;
    WorkbenchRegistration: typeof import('../src/client/workbench-registration').WorkbenchRegistration;
  };
}

describe('plugin artifacts', () => {
  it('checks the matching CJS and UMD build and release manifest', () => {
    const locked = JSON.parse(read('../../package-lock.json')).packages['plugins/insights'];
    expect(manifest).toMatchObject({ name: locked.name, version: locked.version, main: './dist/server/index.js' });
    expect(manifest.files).toEqual(expect.arrayContaining(['server.js', 'client.js', 'dist']));
    if (packaged) {
      expect(readdirSync(new URL('dist-tar', ROOT)).filter((entry) => entry.endsWith('.tgz'))).toEqual([archive]);
    } else {
      expect(readdirSync(new URL('dist', ROOT)).sort()).toEqual(['client', 'externalVersion.js', 'organization.json', 'server']);
    }
    expect(JSON.parse(extract('package.json'))).toEqual(manifest);
    expect(extract('server.js')).toContain("require('./dist/server/index.js')");
    expect(extract('client.js')).toContain("require('./dist/client/index.js')");
    expect(extract('dist/externalVersion.js')).toContain('"@nocobase/client":"2.2.57"');
    expect(JSON.parse(extract('dist/organization.json')).brandName).toBe('SoundWorkbench');
  });

  it('loads the client UMD through named AMD with the provided React instance and scoped styles', async () => {
    const HostPlugin = class {
      app = { addComponents: vi.fn(), router: { add: vi.fn() } };
    };
    const externals = ['@soundworkbench/plugin-workbench-shell', 'react', 'react-dom', 'antd', '@nocobase/client'];
    let loaded: { default: new () => InstanceType<typeof HostPlugin> & { load(): Promise<void> }; InsightsWorkbenchView: React.ComponentType } | undefined;
    const define = Object.assign((name: string, dependencies: string[], factory: (...hosts: unknown[]) => typeof loaded) => {
      expect(name).toBe(manifest.name);
      expect(dependencies).toEqual(externals);
      loaded = factory({ sharedRuntime: shared }, React, ReactDOM, {}, { Plugin: HostPlugin });
    }, { amd: {} });
    const client = extract('dist/client/index.js');
    expect(Buffer.byteLength(client)).toBeLessThanOrEqual(384 * 1024);
    expect(client).not.toMatch(/ag-grid-community|ag-grid-react|ag-charts-community/);
    runInNewContext(client, { define, URLSearchParams });
    const plugin = new loaded!.default();
    expect(plugin).toBeInstanceOf(HostPlugin);
    await plugin.load();
    const Component = plugin.app.addComponents.mock.calls[0][0].InsightsWorkbenchView;
    const html = renderToStaticMarkup(React.createElement(Component));
    expect(React.version).toBe('18.2.0');
    expect(html).toContain('class="cry-ins-root"');
    expect(html).toMatch(/<header class="sw-page-header"><div><h1>概览<\/h1><\/div>/);
    expect(html).toMatch(/<style>\.cry-ins-root\s*\{/);
  });

  it.each([false, true])('registers only client metadata, with an existing browser registry = %s', async (preload) => {
    const protocol = shellProtocol();
    const window: EventTarget & { __SW_WORKBENCH_SHELL__?: WorkbenchRegistry } = new EventTarget();
    const hostRegistry = preload ? protocol.createWorkbenchRegistry() : undefined;
    window.__SW_WORKBENCH_SHELL__ = hostRegistry;
    const { default: Client, WorkbenchRegistration: registration } = loadClientArtifact(window);
    expect(protocol.workbenchDomainSchema.parse(registration)).toStrictEqual(insightsWorkbench);
    expect(Object.isFrozen(registration.menus)).toBe(true);
    const client = new Client();
    await client.load();
    const registry = window.__SW_WORKBENCH_SHELL__!;
    if (hostRegistry) expect(registry).toBe(hostRegistry);
    const Component = client.app.addComponents.mock.calls[0][0].InsightsWorkbenchView;
    expect(client.app.router.add.mock.calls).toEqual(workbenchRoutes(insightsWorkbench).map(({ key, path }) =>
      ['insights:' + key, { path, Component }]));
    const observer = vi.fn();
    registry.subscribe(observer);
    await new Client().load();
    expect(observer).not.toHaveBeenCalled();
    expect(registry.getSnapshot()).toEqual([registration]);
    const invalid = { ...registration, id: 'other', basePath: '/other', legacyPaths: [], menus: [], unexpected: 'value' };
    expect(() => registry.register(invalid)).toThrow();
  });

  it('unregisters the owning browser instance on disable, reload and page unload', async () => {
    const window = Object.assign(new EventTarget(), { __SW_WORKBENCH_SHELL__: shellProtocol().createWorkbenchRegistry() });
    const registry = window.__SW_WORKBENCH_SHELL__;
    const { default: Client, WorkbenchRegistration: registration } = loadClientArtifact(window);
    const client = new Client();
    await client.load();

    const otherInstance = new Client();
    await otherInstance.load();
    await otherInstance.afterDisable();
    window.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: true }));
    expect(registry.getSnapshot()).toEqual([registration]);

    const observer = vi.fn(() => registry.getSnapshot());
    registry.subscribe(observer);
    await client.load();
    expect(observer.mock.results.map(({ value }) => value)).toEqual([[], [registration]]);

    await client.afterDisable();
    await client.afterDisable();
    expect(registry.getSnapshot()).toEqual([]);
    expect(observer).toHaveBeenCalledTimes(3);

    await client.load();
    window.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: false }));
    expect(registry.getSnapshot()).toEqual([]);
  });

  it.each([false, true])('shares the resource-manager registry, with an existing server registry = %s', async (preload) => {
    const protocol = shellProtocol();
    const manager = { use: vi.fn(), define: vi.fn() };
    const registries = new WeakMap<object, WorkbenchRegistry>();
    const upstream = preload ? protocol.createWorkbenchRegistry() : undefined;
    if (upstream) registries.set(manager, upstream);
    const registryKey = Symbol.for('soundworkbench.shell.registries');
    const FakePlugin = class {
      app = { resourceManager: manager, acl: { allow: vi.fn() } };
      db = new FakeDatabase();
    };
    const module = { exports: {} };
    const sandbox: Record<PropertyKey, unknown> = { module, exports: module.exports, URL, AbortSignal, performance, structuredClone, process: { env: {} } };
    const actualRequire = createRequire(import.meta.url);
    sandbox.require = (name: string) => name === '@nocobase/server' ? { Plugin: FakePlugin } : actualRequire(name);
    if (preload) sandbox[registryKey] = registries;
    const context = createContext(sandbox);
    runInContext(extract('dist/server/index.js'), context);
    const { default: Server } = module.exports as {
      default: new () => InstanceType<typeof FakePlugin> & {
        load(): Promise<void>; afterDisable(): Promise<void>; afterEnable(): Promise<void>;
      };
    };
    const plugin = new Server();
    await plugin.load();
    const shared = runInContext("globalThis[Symbol.for('soundworkbench.shell.registries')]", context) as
      WeakMap<object, WorkbenchRegistry>;
    if (preload) expect(shared).toBe(registries);
    expect(shared.get(plugin.app)).toBeUndefined();
    const registry = shared.get(manager)!;
    if (upstream) expect(registry).toBe(upstream);
    const [registration] = registry.getSnapshot();
    const { searchAdapter, pendingCountAdapter, ...metadata } = protocol.workbenchRegistrationSchema.parse(registration);
    expect(protocol.workbenchDomainSchema.parse(metadata)).toStrictEqual(insightsWorkbench);
    expect(searchAdapter).toBeTypeOf('function');
    expect(pendingCountAdapter).toBeTypeOf('function');
    const search = await searchAdapter!('测试查询');
    const signal = new AbortController().signal;
    const reportCategory = vi.fn();
    const reportCategoryStart = vi.fn();
    const ctx = Object.freeze({ signal, limit: 20, deadlineAtMs: Date.now() + 1200, reportCategory, reportCategoryStart });
    expect(await searchAdapter!('测试查询', signal, ctx)).toEqual(search);
    const categories = ['companies', 'markets', 'news', 'products', 'tenders'];
    expect(reportCategoryStart.mock.calls.map(([key]) => key).sort()).toEqual(categories);
    expect(reportCategory.mock.calls.map(([e]) => [e.category, e.count, e.status]).sort()).toEqual(
      categories.map((name) => [name, 0, 'ok']));
    expect(await searchAdapter!('测试查询', signal)).toEqual(search);
    const pending = await pendingCountAdapter!();
    expect(search.map((item) => protocol.shellSearchResultSchema.parse(item))).toEqual([]);
    expect(protocol.shellPendingSummarySchema.parse(pending)).toStrictEqual({ count: 0, items: [] });

    const observer = vi.fn();
    const unsubscribe = registry.subscribe(observer);
    await plugin.afterDisable();
    await plugin.afterDisable();
    expect(registry.getSnapshot()).toEqual([]);
    expect(observer).toHaveBeenCalledTimes(1);
    await plugin.afterEnable();
    expect(registry.getSnapshot()).toHaveLength(1);
    expect(observer).toHaveBeenCalledTimes(2);
    unsubscribe();
    await plugin.afterDisable();
    const reloaded = new Server();
    await reloaded.load();
    expect(registry.getSnapshot()).toHaveLength(1);
    await reloaded.afterDisable();
  });

  it('loads server CJS with the host plugin and blocks direct writes to protected tables', async () => {
    const FakePlugin = class {
      app = { resourceManager: { use: vi.fn(), define: vi.fn() }, acl: { allow: vi.fn() } };
      db = new FakeDatabase();
    };
    const module = { exports: {} };
    const requireFromHere = createRequire(import.meta.url);
    const fetcher = vi.fn();
    runInNewContext(extract('dist/server/index.js'), {
      fetch: fetcher, URL, AbortSignal, structuredClone, process: { env: {} },
      module, exports: module.exports,
      require(name: string) {
        if (name === '@nocobase/server') return { Plugin: FakePlugin };
        expect(['node:crypto', 'node:async_hooks', 'node:stream']).toContain(name);
        return requireFromHere(name);
      },
    });
    const { default: Server } = module.exports as {
      default: new () => InstanceType<typeof FakePlugin> & {
        load(): Promise<void>;
        install(): Promise<void>;
        upgrade(): Promise<void>;
        createSyncEngine(env: typeof ENV): InsightsSyncEngine;
      };
    };
    const plugin = new Server();
    expect(plugin).toBeInstanceOf(FakePlugin);
    await plugin.load();
    const tenderTable = plugin.db.getCollection('ins_tenders')!;
    const legacy = { user_id: '7', status: 'useful', source_urn: 'urn:default:ins:news:demo-1' };
    const triageTable = plugin.db.getCollection('ins_triage_records')!;
    await triageTable.model.create(legacy, {});
    tenderTable.model.queryInterface.describeTable.mockResolvedValueOnce({ source_id: { type: 'VARCHAR(255)' } });
    await plugin.upgrade();
    await plugin.upgrade();
    expect(triageTable.model.rows.map((row) => row.get())).toMatchObject([legacy]);
    expect(plugin.db.sync).not.toHaveBeenCalled();
    expect(tenderTable.model.queryInterface.changeColumn)
      .toHaveBeenCalledExactlyOnceWith('ins_tenders', 'source_id', { type: 'TEXT', allowNull: false });
    expect(plugin.db.collections.size).toBe(12);
    expect(plugin.db.enqueueDb2cm).toHaveBeenCalledTimes(12);
    for (const item of plugin.db.collections.values()) {
      expect(item.sync).toHaveBeenCalledTimes(2);
      expect(item.sync).toHaveBeenCalledWith({ force: false, alter: { drop: false } });
    }
    const listMeta = [...plugin.db.collections.values()].filter(({ options }) => options.loadedFromCollectionManager);
    expect(listMeta.map(({ name }) => name)).toEqual([...plugin.db.collections.keys()]);
    expect(listMeta.every(({ options }) => options.fields.every((field) => field.interface && field.uiSchema))).toBe(true);
    const [middleware] = plugin.app.resourceManager.use.mock.calls[0];
    const next = vi.fn();
    const reject = vi.fn((status: number) => { throw new Error(String(status)); });
    const [authenticate, order] = plugin.app.resourceManager.use.mock.calls[1];
    expect(order).toMatchObject({ after: 'auth', before: 'setCurrentRole' });
    await expect(authenticate({ action: { resourceName: 'insightsWorkbench' }, throw: reject }, next))
      .rejects.toThrow('401');
    for (const resourceName of ['ins_news_items', 'ins_sync_watermarks', 'ins_ontology_conversions', 'companies.ins_tenders']) {
      await expect(middleware({ action: { resourceName, actionName: 'create' }, throw: reject }, next)).rejects.toThrow('403');
    }
    expect(next).not.toHaveBeenCalled();
    await middleware({ action: { resourceName: 'ins_news_items', actionName: 'list' }, throw: reject }, next);
    const mergeParams = vi.fn();
    await middleware({ state: { currentUser: { id: 5 } }, action: { resourceName: 'ins_user_follows', actionName: 'list', mergeParams }, throw: reject }, next);
    expect(mergeParams).toHaveBeenCalledWith({ filter: { user_id: '5' } });
    expect(next).toHaveBeenCalledTimes(2);
    const message = 'Insights mirror writes require a managed sync transaction';
    for (const collection of listMeta) {
      const { model, options } = collection;
      if (!options.readOnly) {
        await expect(model.create({ fixture: true }, {})).resolves.toBeDefined();
        continue;
      }
      const hooks = ['beforeCreate', 'beforeUpdate', 'beforeDestroy', 'beforeBulkCreate', 'beforeBulkUpdate', 'beforeBulkDestroy'];
      for (const name of hooks) expect(model.hooks.has(name)).toBe(true);
      await plugin.db.sequelize.transaction(async (transaction) => {
        const params = { transaction, hooks: false };
        expect(() => model.hooks.get('beforeCreate')?.({}, params)).toThrow(message);
        await expect(collection.repository.update({ example: true }, params)).rejects.toThrow(message);
        await expect(model.create({ example: true }, params)).rejects.toThrow(message);
        await expect(model.bulkCreate([{ example: true }], params)).rejects.toThrow(message);
        await expect(model.destroy(params)).rejects.toThrow(message);
        await expect(model.increment('revision', params)).rejects.toThrow(message);
        await expect(new model({}).save(params)).rejects.toThrow(message);
      });
    }

    const model = plugin.db.collections.get('ins_news_items')!.model;
    const watermark = plugin.db.collections.get('ins_sync_watermarks')!.model;
    fetcher.mockResolvedValueOnce(respond(page('news', [NEWS])));
    const engine = plugin.createSyncEngine(ENV);
    await expect(engine.sync('news')).resolves.toMatchObject({ mode: 'full', writes: 1 });
    expect(model.rows[0].values).toMatchObject({ source_id: NEWS.id, payload_json: NEWS });
    expect(watermark.rows[0].values).toMatchObject({ section: 'news', revision: 1, policy_mode: null });
    const amended = { ...NEWS, title: '更新行业资讯' };
    fetcher.mockResolvedValueOnce(respond(page('news', [{ ...amended, changedAt: NEXT_PROJECTION }], null, NEXT_PROJECTION)));
    await expect(engine.sync('news')).resolves.toMatchObject({ mode: 'incremental', writes: 1 });
    expect(model.rows[0].values).toMatchObject({ payload_json: amended });
    expect(watermark.rows[0].values).toMatchObject({ revision: 2, as_of: NEXT_PROJECTION });
    await expect(model.rows[0].update({ deleted: true }, {})).rejects.toThrow(message);
  });

  it('clears the opted-in scheduler when the server plugin is disabled', async () => {
    const FakePlugin = class {
      app = { resourceManager: { use: vi.fn(), define: vi.fn() }, acl: { allow: vi.fn() } };
      db = new FakeDatabase();
    };
    const module = { exports: {} };
    const handle = { unref: vi.fn() };
    const setInterval = vi.fn(() => handle);
    const clearInterval = vi.fn();
    const requireFromHere = createRequire(import.meta.url);
    runInNewContext(extract('dist/server/index.js'), {
      module, exports: module.exports, setInterval, clearInterval, structuredClone,
      process: { env: { INSIGHTS_SYNC_ENABLED: 'true' } },
      require: (name: string) => name === '@nocobase/server' ? { Plugin: FakePlugin } : requireFromHere(name),
    });
    const Server = (module.exports as { default: new () => { load(): Promise<void>; afterDisable(): Promise<void> } }).default;
    const instance = new Server();
    await instance.load();
    expect(setInterval).toHaveBeenCalledExactlyOnceWith(expect.any(Function), 600_000);
    await instance.afterDisable();
    expect(clearInterval).toHaveBeenCalledExactlyOnceWith(handle);
  });
});
