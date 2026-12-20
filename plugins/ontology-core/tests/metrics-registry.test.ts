import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';

vi.mock('@nocobase/server', () => ({ Plugin: class {} }));
import { serverMcpRegistry, serverWorkbenchRegistry } from '../../workbench-shell/src/shared/server-registry';
import { ROLE } from '../src/server/authorization';
import { TABLE } from '../src/server/collections';
import { readConfig } from '../src/server/config';
import { MetricQueryRegistry, MetricService } from '../src/server/metrics';
import { PluginOntologyCoreServer } from '../src/server/plugin';
import { decider, maker, MemoryStore, SELECTED_ID } from './fixtures';

const reader = { id: 'fixture-reader', roles: [ROLE.reader] };
const root = { id: 'fixture-root', roles: [ROLE.admin] };
const entity = {
  id: SELECTED_ID, entity_id: SELECTED_ID, entity_type: 'product_model', expired_at: null,
  canonical_code: 'sample', display_name: 'Sample entry', owner_line: 'catalog', status: 'active',
};

function setup() {
  const store = new MemoryStore();
  store.tables.set(TABLE.entities, [entity]);
  const registry = new MetricQueryRegistry();
  const metrics = new MetricService(store, registry);
  return { store, registry, metrics };
}

function createPluginHarness() {
  const actionsByResource = new Map<string, Record<string, (ctx: unknown, next: () => Promise<unknown>) => Promise<unknown>>>();
  const model = {
    addHook: vi.fn(),
    findOne: vi.fn().mockResolvedValue(null),
    findAll: vi.fn().mockResolvedValue([]),
  };
  const sequelize = { marker: 'fixture-sequelize' };
  const plugin = new PluginOntologyCoreServer();
  Object.assign(plugin, {
    db: {
      collection: vi.fn(() => ({ model })),
      getCollection: vi.fn(() => ({ model })),
      getRepository: vi.fn(() => ({
        find: vi.fn().mockResolvedValue([{ roleName: ROLE.reader, default: true }, { roleName: ROLE.steward }]),
      })),
      sequelize,
    },
    app: {
      resourceManager: {
        use: vi.fn(),
        define: vi.fn(({ name, actions }: { name: string; actions: Record<string, (ctx: unknown, next: () => Promise<unknown>) => Promise<unknown>> }) => {
          actionsByResource.set(name, actions);
        }),
      },
      acl: { allow: vi.fn() },
    },
  });
  return { plugin, sequelize, actionsByResource };
}

it('registers and removes the platform and its MCP tools together across reloads', async () => {
  const { plugin } = createPluginHarness();
  const gateway = serverMcpRegistry(plugin.app);
  const workbenches = serverWorkbenchRegistry(plugin.app);
  const actor = {
    userId: reader.id, numericUserId: null, displayName: 'Reader', roles: reader.roles,
    keyId: 'fixture', keyPrefix: 'fixture', keyName: 'Test',
  };
  await plugin.load();
  for (const hook of ['disable', 'afterDisable', 'remove'] as const) {
    await plugin.load();
    expect(workbenches.getSnapshot()).toMatchObject([{ id: 'platform' }]);
    expect(gateway.listToolsForActor(actor)).toHaveLength(7);
    expect(gateway.resolveTool('preview_draft_impact', actor)).toMatchObject({
      status: 'ok', tool: { name: 'ontology_preview_draft_impact' },
    });
    await plugin[hook]();
    await plugin[hook]();
    expect(workbenches.getSnapshot()).toEqual([]);
    expect(gateway.listToolsForActor(actor)).toEqual([]);
    expect(gateway.resolveTool('preview_draft_impact', actor).status).toBe('not_found');
  }
});

it('rolls back platform registration on MCP name collisions without removing the existing tool', async () => {
  const { plugin } = createPluginHarness();
  const gateway = serverMcpRegistry(plugin.app);
  const release = gateway.register({
    domainId: 'fixture', namespacePrefixes: ['preview_'], canAccess: () => true,
    tools: [{ name: 'preview_draft_impact', description: 'Fixture', tier: 'read', inputSchema: {}, execute: async () => ({}) }],
  });
  await expect(plugin.load()).rejects.toThrow('duplicate MCP tool name');
  expect(serverWorkbenchRegistry(plugin.app).getSnapshot()).toEqual([]);
  await expect(plugin.load()).rejects.toThrow('duplicate MCP tool name');
  release();
  await plugin.load();
  await plugin.remove();
});

it('validates code-registered views, enforces deterministic ids, and isolates visibility by role', async () => {
  const { registry, metrics } = setup();
  const baseView = {
    metric_code: 'sample_certified_count',
    display_name: 'Sample certified count',
    domain_id: 'catalog',
    description: 'Neutral sample metric',
    source_view_key: 'ontology_entity_counts',
    allowed_dimensions_json: ['entity_type'],
    visibility_roles_json: [ROLE.steward],
  };

  expect(() => registry.registerView({ ...baseView, source_view_key: 'missing_source' }))
    .toThrow('Unsupported metric source or dimension');
  expect(() => registry.registerView({ ...baseView, allowed_dimensions_json: ['unknown_dim'] }))
    .toThrow('Unsupported metric source or dimension');
  expect(() => registry.registerView({ ...baseView, extra_field: true }))
    .toThrow('Invalid input');

  const unregister = registry.registerView(baseView);
  expect(() => registry.registerView(baseView)).toThrow('Metric view already registered');

  const firstView = registry.getView(baseView.metric_code);
  expect(firstView).toMatchObject({
    metric_code: baseView.metric_code,
    display_name: baseView.display_name,
    lock_version: 0,
    status: 'active',
  });
  expect(firstView?.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(registry.listViews()).toHaveLength(1);

  unregister();
  expect(registry.getView(baseView.metric_code)).toBeUndefined();
  expect(registry.listViews()).toEqual([]);

  const unregisterAgain = registry.registerView(baseView);
  expect(registry.getView(baseView.metric_code)?.id).toBe(firstView?.id);

  registry.registerView({
    ...baseView,
    metric_code: 'sample_public_count',
    display_name: 'Sample public count',
    domain_id: 'operations',
    visibility_roles_json: [],
  });

  // Strict role isolation on listMetrics and queryMetric
  expect((await metrics.listMetrics(reader, {})).items.map((item) => item.metric_code))
    .toEqual(['sample_public_count']);
  expect((await metrics.listMetrics(decider, {})).items.map((item) => item.metric_code))
    .toEqual(['sample_public_count']);
  expect((await metrics.listMetrics(maker, {})).items.map((item) => item.metric_code).sort())
    .toEqual(['sample_certified_count', 'sample_public_count']);
  expect((await metrics.listMetrics(maker, { domain_id: 'catalog' })).items.map((item) => item.metric_code))
    .toEqual(['sample_certified_count']);

  await expect(metrics.queryMetric(reader, { metric_code: baseView.metric_code, dimensions: ['entity_type'] }))
    .rejects.toMatchObject({ status: 403 });
  await expect(metrics.queryMetric(decider, { metric_code: baseView.metric_code, dimensions: ['entity_type'] }))
    .rejects.toMatchObject({ status: 403 });
  await expect(metrics.queryMetric(maker, { metric_code: baseView.metric_code, dimensions: ['status'] }))
    .rejects.toMatchObject({ status: 400 });
  await expect(metrics.queryMetric(maker, { metric_code: baseView.metric_code, dimensions: ['entity_type'] }))
    .resolves.toMatchObject({
      metric_code: baseView.metric_code,
      display_name: baseView.display_name,
      dimensions: ['entity_type'],
      rows: [{ dimensions: { entity_type: 'product_model' }, value: 1 }],
    });
  await expect(metrics.queryMetric(root, { metric_code: baseView.metric_code, dimensions: ['entity_type'] }))
    .resolves.toMatchObject({
      rows: [{ dimensions: { entity_type: 'product_model' }, value: 1 }],
    });

  unregisterAgain();
});

it('prefers database upsertMetricView over code-registered default views for the same metric_code', async () => {
  const { registry, metrics } = setup();
  registry.registerView({
    metric_code: 'sample_override_metric',
    display_name: 'Code Default Name',
    domain_id: 'catalog',
    source_view_key: 'ontology_entity_counts',
    allowed_dimensions_json: ['entity_type'],
    visibility_roles_json: [],
  });

  expect((await metrics.listMetrics(reader, {})).items).toMatchObject([
    { metric_code: 'sample_override_metric', display_name: 'Code Default Name', lock_version: 0 },
  ]);

  await metrics.upsertMetricView(root, {
    metric_code: 'sample_override_metric',
    display_name: 'Database Override Name',
    domain_id: 'catalog',
    source_view_key: 'ontology_entity_counts',
    allowed_dimensions_json: ['entity_type', 'status'],
    visibility_roles_json: [ROLE.admin],
  });

  // DB record restricts visibility to admin; reader must NOT fall back to code default view
  expect((await metrics.listMetrics(reader, {})).items).toEqual([]);
  await expect(metrics.queryMetric(reader, { metric_code: 'sample_override_metric', dimensions: ['entity_type'] }))
    .rejects.toMatchObject({ status: 403 });

  // Admin sees only the single overridden DB view and can query newly allowed dimensions
  const adminList = await metrics.listMetrics(root, {});
  expect(adminList.items).toHaveLength(1);
  expect(adminList.items[0]).toMatchObject({
    metric_code: 'sample_override_metric',
    display_name: 'Database Override Name',
    allowed_dimensions_json: ['entity_type', 'status'],
  });
  await expect(metrics.queryMetric(root, { metric_code: 'sample_override_metric', dimensions: ['status'] }))
    .resolves.toMatchObject({
      metric_code: 'sample_override_metric',
      display_name: 'Database Override Name',
      rows: [{ dimensions: { status: 'active' }, value: 1 }],
    });
});

it('validates ONTOLOGY_METRICS_REGISTRY_PATH and dynamically loads external metric adapters on plugin load', async () => {
  expect(() => readConfig({ ONTOLOGY_METRICS_REGISTRY_PATH: 'relative/adapter.mjs' }))
    .toThrow('ONTOLOGY_METRICS_REGISTRY_PATH');

  const tempDir = mkdtempSync(path.join(tmpdir(), 'ont-metrics-adapter-'));
  const prevRegistryPath = process.env.ONTOLOGY_METRICS_REGISTRY_PATH;
  const prevOrgDir = process.env.WORKBENCH_ORG_CONFIG_DIR;
  try {
    const adapterPath = path.join(tempDir, 'neutral-adapter.mjs');
    writeFileSync(adapterPath, [
      'export async function registerOntologyMetrics(registry, ctx) {',
      '  registry.register("neutral_trial_source", ["bucket"], async (_reader, dims) => {',
      '    const marker = ctx?.sequelize?.marker ?? "none";',
      '    return [{ dimensions: dims.includes("bucket") ? { bucket: marker } : {}, value: 42 }];',
      '  });',
      '  registry.registerView({',
      '    metric_code: "neutral_trial_metric",',
      '    display_name: "Neutral Trial Metric",',
      '    domain_id: "sample_domain",',
      '    source_view_key: "neutral_trial_source",',
      '    allowed_dimensions_json: ["bucket"],',
      '    visibility_roles_json: ["ontology_reader"],',
      '  });',
      '}',
    ].join('\n'), 'utf8');

    expect(readConfig({ ONTOLOGY_METRICS_REGISTRY_PATH: adapterPath }).ONTOLOGY_METRICS_REGISTRY_PATH).toBe(adapterPath);

    // Explicit invalid extension or missing file must throw
    const badExtPath = path.join(tempDir, 'adapter.txt');
    writeFileSync(badExtPath, 'not js', 'utf8');
    process.env.ONTOLOGY_METRICS_REGISTRY_PATH = badExtPath;
    delete process.env.WORKBENCH_ORG_CONFIG_DIR;
    await expect(createPluginHarness().plugin.load()).rejects.toThrow('ONTOLOGY_METRICS_REGISTRY_PATH');

    process.env.ONTOLOGY_METRICS_REGISTRY_PATH = path.join(tempDir, 'missing-adapter.mjs');
    await expect(createPluginHarness().plugin.load()).rejects.toThrow('ONTOLOGY_METRICS_REGISTRY_PATH');

    // Valid explicit adapter loads and serves listMetrics + queryMetric
    process.env.ONTOLOGY_METRICS_REGISTRY_PATH = adapterPath;
    const { plugin, actionsByResource } = createPluginHarness();
    await plugin.load();
    await plugin.afterDisable();

    const actions = actionsByResource.get('ontologyWorkbench')!;
    const callAction = async (name: string, values: unknown) => {
      const ctx = {
        request: { method: 'POST' },
        state: { currentUser: { id: 'u-1' }, currentRole: ROLE.reader },
        action: { resourceName: 'ontologyWorkbench', actionName: name, params: { values } },
        body: undefined as unknown,
        set: vi.fn(),
        throw(status: number, message: string): never { throw Object.assign(new Error(message), { status }); },
      };
      await actions[name]!(ctx, async () => undefined);
      return (ctx.body as { data: unknown }).data;
    };

    expect(await callAction('listMetrics', {})).toMatchObject({
      items: [{ metric_code: 'neutral_trial_metric', display_name: 'Neutral Trial Metric' }],
    });
    expect(await callAction('queryMetric', { metric_code: 'neutral_trial_metric', dimensions: ['bucket'] }))
      .toEqual({
        metric_code: 'neutral_trial_metric',
        display_name: 'Neutral Trial Metric',
        dimensions: ['bucket'],
        evidence_grade: 'certified_rule',
        rows: [{ dimensions: { bucket: 'fixture-sequelize' }, value: 42, evidence_grade: 'certified_rule' }],
      });

    // Runtime error inside adapter logs error and does not block core plugin startup
    const failingAdapterPath = path.join(tempDir, 'failing-adapter.mjs');
    writeFileSync(failingAdapterPath, 'export function registerOntologyMetrics() { throw new Error("boom"); }\n', 'utf8');
    process.env.ONTOLOGY_METRICS_REGISTRY_PATH = failingAdapterPath;
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const failingHarness = createPluginHarness();
      await failingHarness.plugin.load();
      await failingHarness.plugin.afterDisable();
      expect(failingHarness.actionsByResource.has('ontologyWorkbench')).toBe(true);
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('boom'));
    } finally {
      errorSpy.mockRestore();
    }

    // Fallback probe via WORKBENCH_ORG_CONFIG_DIR silently skips when absent and loads when present
    delete process.env.ONTOLOGY_METRICS_REGISTRY_PATH;
    const orgConfigDir = path.join(tempDir, 'org', 'active');
    mkdirSync(orgConfigDir, { recursive: true });
    writeFileSync(path.join(orgConfigDir, 'organization.json'), JSON.stringify({ locale: 'en-US' }), 'utf8');
    process.env.WORKBENCH_ORG_CONFIG_DIR = orgConfigDir;

    const absentHarness = createPluginHarness();
    await absentHarness.plugin.load();
    await absentHarness.plugin.afterDisable();
    expect(absentHarness.plugin.metricQueries.listViews()).toEqual([]);

    const metricsDir = path.join(tempDir, 'metrics');
    mkdirSync(metricsDir, { recursive: true });
    writeFileSync(path.join(metricsDir, 'runtime-adapter.mjs'), [
      'export function registerOntologyMetrics(registry) {',
      '  registry.registerView({',
      '    metric_code: "auto_probed_metric",',
      '    display_name: "Auto Probed Metric",',
      '    domain_id: "catalog",',
      '    source_view_key: "ontology_entity_counts",',
      '    allowed_dimensions_json: ["entity_type"],',
      '    visibility_roles_json: [],',
      '  });',
      '}',
    ].join('\n'), 'utf8');

    const probedHarness = createPluginHarness();
    await probedHarness.plugin.load();
    await probedHarness.plugin.afterDisable();
    expect(probedHarness.plugin.metricQueries.getView('auto_probed_metric')).toMatchObject({
      metric_code: 'auto_probed_metric',
      display_name: 'Auto Probed Metric',
    });
  } finally {
    if (prevRegistryPath === undefined) delete process.env.ONTOLOGY_METRICS_REGISTRY_PATH;
    else process.env.ONTOLOGY_METRICS_REGISTRY_PATH = prevRegistryPath;
    if (prevOrgDir === undefined) delete process.env.WORKBENCH_ORG_CONFIG_DIR;
    else process.env.WORKBENCH_ORG_CONFIG_DIR = prevOrgDir;
    rmSync(tempDir, { recursive: true, force: true });
  }
});
