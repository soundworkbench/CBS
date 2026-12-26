import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import vm from 'node:vm';
import React from 'react';
import * as kit from '@soundworkbench/workbench-kit';
import * as patterns from '@soundworkbench/workbench-kit/patterns';
import * as viewer from '@soundworkbench/workbench-kit/viewer';
import * as icons from 'lucide-react';
import * as ReactDOM from 'react-dom';
import * as ReactRouterDOM from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { ONTOLOGY_COLLECTIONS, TABLE } from '../src/server/collections';
import { readConfig } from '../src/server/config';
import { RdReadonlyBridge } from '../src/server/rd-readonly-bridge';
import { isNativeOntologyResource, NativeStore } from '../src/server/store';
import { previewReconciliation } from '../src/server/reconciliation';

it('declares thirteen native collections with separate IDs, temporal columns and indexed URNs', () => {
  expect(ONTOLOGY_COLLECTIONS.map((item) => item.name)).toEqual(Object.values(TABLE));
  expect(ONTOLOGY_COLLECTIONS).toHaveLength(13);
  const byName = (table: string) => ONTOLOGY_COLLECTIONS.find((item) => item.name === table)!;
  expect(byName(TABLE.snippets).indexes.map(index => index.fields)).toEqual([
    ['status', 'layer', 'domain_id'], ['snippet_key', 'status'], ['entity_ref', 'status'],
  ]);
  expect(byName(TABLE.lockedNodes).indexes).toEqual([
    { name: 'ont_locked_target', unique: true, fields: ['target_kind', 'target_key'] },
  ]);
  expect(byName(TABLE.lockedNodes).fields).toEqual(expect.arrayContaining([
    expect.objectContaining({ name: 'id', primaryKey: true, type: 'uuid' }),
    expect.objectContaining({ name: 'active', defaultValue: true }),
    expect.objectContaining({ name: 'lock_reason', length: 500 }),
    expect.objectContaining({ name: 'lock_version', defaultValue: 0 }),
  ]));
  expect(byName(TABLE.feedback).indexes[0]?.fields).toEqual(['ref_type', 'ref_id', 'created_at']);
  expect(byName(TABLE.metrics).indexes[0]?.fields).toEqual(['domain_id', 'status']);
  expect(byName(TABLE.metrics).fields.find(field => field.name === 'metric_code')?.unique).toBe(true);
  for (const table of [TABLE.models, TABLE.links, TABLE.entities, TABLE.relations]) {
    expect(byName(table).fields.map((field) => field.name)).toEqual(expect.arrayContaining(['valid_at', 'invalid_at', 'created_at', 'expired_at']));
  }
  expect(byName(TABLE.entities).indexes.map((idx) => idx.fields)).toEqual(expect.arrayContaining([
    ['entity_id', 'lock_version'],
    ['entity_id', 'expired_at'],
    ['entity_type', 'canonical_code', 'expired_at'],
  ]));
  expect(byName(TABLE.relations).indexes.map((idx) => idx.fields)).toEqual(expect.arrayContaining([
    ['from_entity_id', 'relation_type', 'expired_at'],
    ['to_entity_id', 'relation_type', 'expired_at'],
  ]));
  expect(byName(TABLE.syncRuns).fields.map((field) => field.name)).toEqual(expect.arrayContaining([
    'source_system', 'entity_type', 'status', 'watermark_value', 'scanned_count', 'upserted_count', 'linked_count', 'conflict_count',
  ]));
  expect(byName(TABLE.crosswalk).fields.filter((field) => field.primaryKey).map((field) => field.name)).toEqual(['id']);
  expect(byName(TABLE.crosswalk).fields.find((field) => field.name === 'urn')?.unique).toBe(true);
  expect(byName(TABLE.conflicts).indexes.flatMap((index) => index.fields)).toContain('statement_hash');
  expect(byName(TABLE.audit).fields.find((field) => field.name === 'seq_id')?.primaryKey).toBe(true);
  const indexes = ONTOLOGY_COLLECTIONS.flatMap((item) => item.indexes.map((index) => index.name));
  expect(new Set(indexes).size).toBe(indexes.length);
  expect(indexes.every((name) => Buffer.byteLength(name) <= 63)).toBe(true);
  expect(isNativeOntologyResource('sample.ont_action_audit_logs')).toBe(true);
  expect(isNativeOntologyResource('ontologyWorkbench')).toBe(false);
});

it('blocks direct ORM writes and audit edits even inside an authorized transaction', async () => {
  const hooks = new Map<string, (...args: unknown[]) => void>();
  const model = {
    findOne: vi.fn(),
    findAll: vi.fn(),
    create: vi.fn(async (_, options) => { hooks.get('beforeCreate')?.({}, options); return { get: () => ({}) }; }),
    update: vi.fn(async (_, options): Promise<[number]> => { hooks.get('beforeBulkUpdate')?.(options); return [1]; }),
    addHook: (event: string, _name: string, fn: (...args: unknown[]) => void) => { hooks.set(event, fn); },
  };
  const query = vi.fn();
  const store = new NativeStore({
    collection: () => ({ model }),
    getCollection: () => ({ model }),
    getRepository: () => undefined,
    sync: async () => undefined,
    sequelize: {
      getDialect: () => 'postgres', query,
      transaction: async (_options, fn) => fn({ fixture: true }),
    },
  });
  store.protect(TABLE.audit, model);
  expect(() => hooks.get('beforeCreate')?.({}, { transaction: {} })).toThrow('authorized');
  expect(() => hooks.get('beforeBulkDestroy')?.({})).toThrow('cannot be deleted');
  await store.write((tx) => tx.insert(TABLE.audit, {}));
  expect(query).toHaveBeenCalledWith(expect.stringContaining('pg_advisory_xact_lock'), expect.any(Object));
  await expect(store.write((tx) => tx.update(TABLE.audit, {}, {}))).rejects.toThrow('audit entries edited');
});

it('enforces read-only SAP configuration and binds input parameters to an allowlisted projection', async () => {
  expect(readConfig({})).toEqual({
    SAP_LIVE_WRITE_ENABLED: 'false', ONTOLOGY_SPLINK_WORKER_URL: 'http://127.0.0.1:18790',
    ONTOLOGY_SPLINK_TIMEOUT_MS: 60_000, ONTOLOGY_ACTION_REQUIRE_CONFIRMATION: true,
    ONTOLOGY_READONLY_RD_SCHEMA: 'public',
  });
  expect(() => readConfig({ SAP_LIVE_WRITE_ENABLED: 'true' })).toThrow('SAP_LIVE_WRITE_ENABLED');
  expect(() => readConfig({ ONTOLOGY_READONLY_RD_SCHEMA: 'public.invalid' })).toThrow('ONTOLOGY_READONLY_RD_SCHEMA');

  const query = vi.fn().mockResolvedValueOnce([{ name: 'id' }, { name: 'sap_code' }, { name: 'owner_name' }])
    .mockResolvedValueOnce([{ sap_code: 'ZX-4500' }]).mockResolvedValueOnce([]);
  const bridge = new RdReadonlyBridge({ getDialect: () => 'postgres', query, transaction: vi.fn() }, 'public');
  const value = "ZX-4500's reserved";
  await expect(bridge.lookup({ table: 'rd_plm_parts', key: 'sap_code', value })).resolves.toEqual([{ sap_code: 'ZX-4500' }]);
  expect(query.mock.calls[1]?.[0]).toMatch(/^SELECT "sap_code", "id" FROM "public"\."rd_plm_parts"/);
  expect(query.mock.calls[1]?.[0]).not.toContain('owner_name');
  expect(query.mock.calls[1]?.[1]).toEqual({ type: 'SELECT', replacements: { value } });
  await expect(bridge.lookup({ table: 'rd_plm_vault_files', key: 'id', value: 'fixture' })).resolves.toEqual([]);
  await expect(bridge.lookup({ table: 'unlisted', key: 'id', value: 'fixture' })).rejects.toMatchObject({ status: 400 });
});

it('uses parameterized SELECTs for SQLite schema discovery and evidence lookup', async () => {
  expect(readConfig({ ONTOLOGY_READONLY_RD_SCHEMA: 'RdEvidence' }).ONTOLOGY_READONLY_RD_SCHEMA).toBe('RdEvidence');
  expect(() => readConfig({ ONTOLOGY_READONLY_RD_SCHEMA: 'r'.repeat(64) })).toThrow('ONTOLOGY_READONLY_RD_SCHEMA');
  const query = vi.fn().mockResolvedValueOnce([{ name: 'id' }, { name: 'deleted_at' }]).mockResolvedValueOnce([{ id: 'fixture' }])
    .mockResolvedValueOnce([]);
  const sql = { getDialect: () => 'sqlite', query, transaction: vi.fn() };
  expect(() => new RdReadonlyBridge(sql, 'invalid.schema')).toThrow('Invalid read-only RD schema');
  const bridge = new RdReadonlyBridge(sql, 'RdEvidence');
  await expect(bridge.lookup({ table: 'rd_projects', key: 'id', value: 'fixture' })).resolves.toEqual([{ id: 'fixture' }]);
  expect(query.mock.calls[0]).toEqual(['SELECT name FROM pragma_table_info(:table, :schema)', {
    type: 'SELECT', replacements: { schema: 'RdEvidence', table: 'rd_projects' },
  }]);
  expect(query.mock.calls[1]?.[0]).toMatch(/^SELECT "id" FROM "RdEvidence"\."rd_projects" .* = :value/);
  expect(query.mock.calls[1]?.[1]).toEqual({ type: 'SELECT', replacements: { value: 'fixture' } });
  await expect(bridge.lookup({ table: 'rd_plm_parts', key: 'id', value: 'fixture' })).resolves.toEqual([]);
});

it('excludes deleted projects from both project code matches and direct ID lookups', async () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`
      CREATE TABLE rd_projects (id INTEGER PRIMARY KEY, project_code TEXT, work_item_id TEXT, name TEXT, deleted_at TEXT);
      INSERT INTO rd_projects VALUES
        (1, 'P-1', 'W-1', 'Deleted by code', '2026-01-01'),
        (2, 'P-2', 'P-1', 'Deleted by work item', '2026-01-02'),
        (3, 'P-1', 'W-3', 'Active', NULL);
    `);
    const bridge = new RdReadonlyBridge({
      getDialect: () => 'sqlite',
      transaction: vi.fn(),
      query: async (sql, options) => db.prepare(sql).all(options?.replacements as Record<string, string>),
    }, 'public');
    const active = { id: 3, project_code: 'P-1', work_item_id: 'W-3', name: 'Active' };
    const lookup = (key: string, value: string) => bridge.lookup({ table: 'rd_projects', key, value });
    await expect(lookup('project_code', 'P-1')).resolves.toEqual([active]);
    await expect(lookup('project_code', 'W-3')).resolves.toEqual([active]);
    await expect(lookup('id', '1')).resolves.toEqual([]);
    await expect(lookup('id', '3')).resolves.toEqual([active]);
  } finally {
    db.close();
  }
});

it('calls the configured reconciliation worker with a bounded timeout and a dry-run response', async () => {
  const result = { dry_run: true, counts: { auto_link_candidate: 0, conflict: 0, reject: 0 }, results: [] };
  const mock = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(JSON.stringify(result)))
    .mockResolvedValueOnce(new Response(JSON.stringify({ ...result, dry_run: false })))
    .mockResolvedValueOnce(new Response(null, { status: 504 }));
  const config = readConfig({});
  await expect(previewReconciliation(config, { left: [], right: [] }, mock)).resolves.toEqual(result);
  expect(String(mock.mock.calls[0]?.[0])).toBe('http://127.0.0.1:18790/reconcile');
  expect(mock.mock.calls[0]?.[1]).toMatchObject({ method: 'POST', redirect: 'error', signal: expect.any(AbortSignal) });
  await expect(previewReconciliation(config, { left: [], right: [] }, mock)).rejects.toMatchObject({ status: 502 });
  await expect(previewReconciliation(config, { left: [], right: [] }, mock)).rejects.toMatchObject({ status: 504 });
});

it('loads the built client as named AMD and UMD and registers the route and page block', async () => {
  const js = readFileSync(new URL('../dist/client/index.js', import.meta.url), 'utf8');
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const add = vi.fn();
  const addComponents = vi.fn();
  class ClientPlugin {
    app = { router: { add }, addComponents, apiClient: {} };
  }
  const dependencies = ['react', 'react-dom', 'antd', '@nocobase/client', 'react-router-dom',
    '@soundworkbench/workbench-kit', '@soundworkbench/workbench-kit/patterns', '@soundworkbench/workbench-kit/viewer', 'lucide-react'];
  const amdDependencies = ['@soundworkbench/plugin-workbench-shell', 'react', 'react-dom', 'antd', '@nocobase/client', 'react-router-dom'];
  const shared = { '@soundworkbench/workbench-kit': kit, '@soundworkbench/workbench-kit/patterns': patterns,
    '@soundworkbench/workbench-kit/viewer': viewer, 'lucide-react': icons };
  const host: Record<string, unknown> = {
    ...shared,
    '@soundworkbench/plugin-workbench-shell': { sharedRuntime: shared },
    react: React, 'react-dom': ReactDOM, antd: {}, '@nocobase/client': { Plugin: ClientPlugin }, 'react-router-dom': ReactRouterDOM,
  };
  expect(manifest.peerDependencies['react-router-dom']).toBe('6.x');
  expect(manifest.devDependencies['react-router-dom']).toBe('6.30.1');
  const versions = { exports: {} };
  vm.runInNewContext(readFileSync(new URL('../dist/externalVersion.js', import.meta.url), 'utf8'), { module: versions });
  expect(versions.exports).toEqual({
    react: '18.2.0', 'react-dom': '18.2.0', antd: '5.24.2', '@nocobase/client': '2.2.57', 'react-router-dom': '6.30.1',
  });
  let PluginClass: typeof ClientPlugin | undefined;
  const define = Object.assign((name: string, deps: string[], factory: (...args: unknown[]) => { default: typeof ClientPlugin }) => {
    expect(name).toBe(manifest.name);
    expect(deps).toEqual(amdDependencies);
    PluginClass = factory(...deps.map((name) => host[name])).default;
  }, { amd: true });
  vm.runInNewContext(js, { define });
  expect(PluginClass).toBeDefined();
  await (new PluginClass!() as ClientPlugin & { load: () => Promise<void> }).load();
  expect(add).toHaveBeenCalledWith('ontology-workbench', expect.objectContaining({ path: '/ontology-workbench' }));
  expect(add).toHaveBeenCalledWith('ontology-workbench:platform-root', expect.objectContaining({ path: '/platform' }));
  expect(add).toHaveBeenCalledWith('ontology-workbench:platform', expect.objectContaining({ path: '/platform/*' }));
  expect(addComponents).toHaveBeenCalledWith({ OntologyWorkbenchBlock: expect.any(Function) });
  const cjs = { module: { exports: {} }, require: vi.fn((name: string) => host[name]) };
  vm.runInNewContext(js, cjs);
  expect(cjs.require.mock.calls.flat()).toEqual(dependencies);
  expect(cjs.module.exports).toHaveProperty('default');
  const browser = { ...shared, React, ReactDOM, antd: host.antd, NocoBaseClient: host['@nocobase/client'], ReactRouterDOM };
  vm.runInNewContext(js, browser);
  expect(browser).toHaveProperty([manifest.name, 'default']);
});

it('loads the built server in CJS and registers the custom resource and native protections', async () => {
  const js = readFileSync(new URL('../dist/server/index.js', import.meta.url), 'utf8');
  const use = vi.fn();
  const model = { addHook: vi.fn() };
  const define = vi.fn();
  const allow = vi.fn();
  const collection = vi.fn(() => ({ model }));
  const find = vi.fn().mockResolvedValue([
    { roleName: 'planning_admin' }, { roleName: 'root', default: true }, { roleName: 'mcp_readonly' },
  ]);
  const query = vi.fn();
  class ServerPlugin {
    db = { collection, sequelize: { getDialect: () => 'postgres', query }, getRepository: () => ({ find }) };
    app = { resourceManager: { use, define }, acl: { allow } };
  }
  const cjs = {
    module: { exports: {} },
    process: { env: {} },
    Buffer,
    structuredClone,
    URL,
    require: (name: string) => name === '@nocobase/server' ? { Plugin: ServerPlugin } : {},
  };
  vm.runInNewContext(js, cjs);
  const PluginClass = (cjs.module.exports as { default: new () => ServerPlugin & { load: () => Promise<void> } }).default;
  await new PluginClass().load();
  expect(collection).toHaveBeenCalledTimes(13);
  expect(define).toHaveBeenCalledWith({ name: 'ontologyWorkbench', actions: expect.objectContaining({
    setNodeLock: expect.any(Function),
    listLockedNodes: expect.any(Function),
    previewDraftImpact: expect.any(Function),
    applyConflictAction: expect.any(Function),
    issueConfirmation: expect.any(Function),
    listEntities: expect.any(Function),
    getEntity360: expect.any(Function),
    listRelations: expect.any(Function),
    listSyncRuns: expect.any(Function),
    ingestBatch: expect.any(Function),
    upsertEntity: expect.any(Function),
    upsertRelation: expect.any(Function),
  }) });
  const [resource, allowed, strategy] = allow.mock.calls[0]!;
  expect([resource, strategy]).toEqual(['ontologyWorkbench', 'loggedIn']);
  expect(Array.from(allowed)).toContain('applyConflictAction');
  expect(Array.from(allowed)).toEqual(expect.arrayContaining([
    'setNodeLock', 'listLockedNodes', 'previewDraftImpact',
    'mcp', 'searchKnowledge', 'listDrafts', 'proposeDraft', 'reviewDraft', 'submitFeedback',
    'listKnowledgeHealth', 'listMetrics', 'upsertMetricView', 'queryMetric',
  ]));
  const [guard] = use.mock.calls[0]!;
  const next = vi.fn();
  for (const resourceName of [...Object.values(TABLE), `parent.${TABLE.models}`]) {
    for (const actionName of ['create', 'update', 'destroy']) {
      await expect(guard({ action: { resourceName, actionName },
        throw: (status: number) => { throw new Error(String(status)); },
      }, next)).rejects.toThrow('403');
    }
  }
  expect(next).not.toHaveBeenCalled();

  const { session } = define.mock.calls[0]![0].actions;
  const [recover, order] = use.mock.calls[1]!;
  expect(order).toMatchObject({ after: 'auth', before: 'setCurrentRole' });
  const request = (state: { currentRole?: string; currentRoles?: string[]; authTokenRole?: string; isApiKey?: boolean }, header = 'member') => ({
    request: { method: 'POST' }, state: { currentUser: { id: 1 }, ...state },
    action: { resourceName: 'ontologyWorkbench' }, headers: { 'x-role': header },
    body: undefined as unknown, set: vi.fn(),
    throw(status: number): never { throw new Error(String(status)); },
  });
  const stale = request({});
  await recover(stale, async () => {
    expect(stale.headers['x-role']).toBe('root');
    stale.state.currentRole = stale.headers['x-role'];
    await session(stale, next);
  });
  expect(stale.body).toMatchObject({ data: { actor: { id: '1', roles: ['root'] } } });
  expect(find).toHaveBeenCalledWith({ filter: { userId: 1 }, fields: ['roleName', 'default'], raw: true });
  await expect(session(request({ currentRole: 'planning_admin' }), next)).rejects.toThrow('403');
  const union = request({ currentRole: '__union__', currentRoles: ['root', 'planning_admin'] });
  await session(union, next);
  expect(union.body).toMatchObject({ data: { actor: { roles: ['planning_admin', 'root'] } } });
  await expect(session(request({ currentRole: 'root', authTokenRole: 'member' }), next)).rejects.toThrow('403');
  await expect(session(request({
    currentRole: '__union__', currentRoles: ['root', 'planning_admin'], authTokenRole: 'mcp_readonly',
  }), next)).rejects.toThrow('403');
  await expect(session(request({ currentRole: 'root', isApiKey: true }), next)).rejects.toThrow('403');
  find.mockResolvedValueOnce([]);
  await expect(session(request({ currentRole: 'root' }), next)).rejects.toThrow('403');

  const evidence = {
    ...request({ currentRole: 'ontology_reader' }, 'ontology_reader'),
    action: { params: { values: { table: 'rd_plm_bom_rows', key: 'bom_key', value: 'BOM' } } },
  };
  find.mockResolvedValueOnce([{ roleName: 'ontology_reader' }, { roleName: 'root' }]);
  query.mockResolvedValueOnce([{ name: 'id' }, { name: 'bom_key' }, { name: 'feishu_proj_id' }])
    .mockResolvedValueOnce([{ name: 'work_item_id' }, { name: 'deleted_at' }])
    .mockResolvedValueOnce([{ name: 'project_id' }, { name: 'user_id' }])
    .mockResolvedValueOnce(Array.from({ length: 101 }, (_, id) => ({ id, bom_key: 'BOM' })));
  await define.mock.calls[0]![0].actions.getRdEvidence(evidence, next);
  expect(query).toHaveBeenLastCalledWith(expect.stringContaining('"rd_ipd_project_team_members"'), {
    type: 'SELECT', replacements: { value: 'BOM', actorId: '1' },
  });
  expect(evidence.body).toMatchObject({ meta: { truncated: true } });
  expect(JSON.parse(JSON.stringify(evidence.body)).data).toHaveLength(100);

  const designRole = 'design_system_viewer';
  find.mockResolvedValue([{ roleName: designRole }, { roleName: 'root' }]);
  const actions = define.mock.calls[0]![0].actions;
  expect(Object.keys(actions)).toEqual(expect.arrayContaining([
    'session', 'getRdEvidence', 'listConflicts', 'listCrosswalk', 'listEntities', 'getEntity360',
    'listRelations', 'listSyncRuns', 'listAudit', 'previewReconciliation', 'proposeDraft', 'submitFeedback',
  ]));
  const deniedNext = vi.fn();
  for (const name of Object.keys(actions)) {
    const ctx = request({ currentRole: designRole }, designRole);
    await expect(actions[name](ctx, deniedNext), name).rejects.toThrow(/^403$/);
    expect(ctx.body).toBeUndefined();
  }
  expect(deniedNext).not.toHaveBeenCalled();
  await expect(session(request({ currentRole: '__union__', currentRoles: [designRole, 'root'] }), next))
    .rejects.toThrow(/^403$/);

  const { mcp } = define.mock.calls[0]![0].actions;
  const initialize = { jsonrpc: '2.0', method: 'initialize', id: 1 };
  const rpc = (body: unknown) => ({
    ...request({ currentRole: 'root' }), request: { method: 'POST', body },
  });
  const setup = rpc(initialize);
  await mcp(setup, next);
  expect(setup.body).toMatchObject({ jsonrpc: '2.0', id: 1, result: { protocolVersion: '2025-03-26' } });
  expect(setup).toMatchObject({ withoutDataWrapping: true });
  expect(setup.set).toHaveBeenCalledWith('Cache-Control', 'no-store');
  const ready = rpc({ jsonrpc: '2.0', method: 'notifications/initialized' });
  await mcp(ready, next);
  expect(ready).toMatchObject({ body: null, status: 202 });
  await expect(mcp({ ...rpc(initialize), state: {} }, next)).rejects.toThrow('401');
  find.mockResolvedValueOnce([]);
  await expect(mcp(rpc(initialize), next)).rejects.toThrow('403');
  await expect(mcp({ ...rpc(initialize), headers: { origin: 'null' } }, next)).rejects.toThrow('403');
});
