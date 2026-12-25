import { expect, it, vi } from 'vitest';
import { flattenBlueprintTree, summarizeBlueprintMetrics } from '../../../packages/workbench-kit/src/blueprint/gate';
import { serverBlueprintRegistry, serverMcpRegistry, serverWorkbenchRegistry } from '../../workbench-shell/src/shared/server-registry';
import { platformRegistration } from '../src/shell-registration';
import { PLATFORM_BLUEPRINT_SPEC as spec } from '../src/server/blueprint';
import { PluginOntologyCoreServer } from '../src/server/plugin';

vi.mock('@nocobase/server', () => ({ Plugin: class {} }));

const tree = flattenBlueprintTree(spec.nodes);
const leaves = tree.filter(item => item.isLeaf);
const metrics = summarizeBlueprintMetrics(spec.nodes, { strictPstackGate: true });

it('covers all platform menus and governance at exactly four levels with connected domains', () => {
  expect(spec).toMatchObject({ id: 'platform', title: '数智底座', version: 'v1.0', gatePolicy: 'pstack-v2' });
  expect(new Set(tree.map(item => item.node.id)).size).toBe(tree.length);
  expect(leaves.length).toBeGreaterThanOrEqual(28);
  expect(leaves.every(item => item.depth === 3)).toBe(true);
  const modules = tree.filter(item => item.depth === 1).map(item => item.node.title);
  const platform = platformRegistration('zh-CN');
  expect(modules).toEqual(expect.arrayContaining([...platform.menus.map(menu => menu.label), '防篡改审计', '授权治理']));
  expect(modules).not.toContain('设计系统');
  expect(spec.architecture?.layers?.[0]?.components).toContain('六项业务菜单');
  expect(spec.domainNodes).toEqual(spec.nodes.map(({ id, title }) => ({ id, title })));
  const endpoints = spec.domainRelations?.flatMap(({ from, to }) => [from, to]);
  expect(new Set(endpoints)).toEqual(new Set(spec.nodes.map(node => node.id)));
});

it('meets the strict contract, gen3 and view targets without unsupported completion claims', () => {
  expect(metrics).toMatchObject({
    totalLeaves: leaves.length, completeContractCount: leaves.length,
    benchmarkCoveredCount: leaves.length, benchmarkFullyMetCount: leaves.length,
    viewAndTabsCompliantCount: leaves.length, needsEvidence: 0, downgradedCount: 0,
  });
  for (const { node } of leaves) {
    expect(node.tabs?.length).toBeGreaterThan(0);
    expect(node.entryCoverage).toMatchObject({
      page: expect.any(String), drawer: expect.any(String), detail: expect.any(String),
      mcp: expect.any(String), sync: expect.any(String),
    });
    expect(node.contract?.userEntrypoints).toContain(node.entryCoverage?.detail);
    const benchmarks = node.benchmarks?.filter(item => item.era === 'gen3');
    expect(new Set(benchmarks?.map(item => item.product)).size).toBeGreaterThanOrEqual(2);
    if (!node.evidences?.length) {
      expect(['planned', 'in_progress']).toContain(node.status);
      expect(node.evidenceTier).toBe('L0');
    }
  }
});

function createPlugin() {
  const plugin = new PluginOntologyCoreServer();
  Object.assign(plugin, {
    db: { collection: () => ({ model: { addHook: vi.fn() } }), sequelize: {} },
    app: { resourceManager: { use: vi.fn(), define: vi.fn() }, acl: { allow: vi.fn() } },
  });
  return plugin;
}

it('publishes all six architecture sections through the plugin and unregisters on disable', async () => {
  const plugin = createPlugin();
  const registry = serverBlueprintRegistry(plugin.app);
  expect(registry.get('platform')).toBeNull();
  await plugin.load();
  await plugin.load();
  expect(registry.get('platform')).toEqual(spec);
  expect(registry.listSummaries()).toEqual([expect.objectContaining({
    id: 'platform', version: 'v1.0', architectureBlocksCount: 6, leafCount: leaves.length,
    contractsCount: leaves.length, tabCompliantModules: leaves.length, needsEvidenceCount: 0,
  })]);
  expect(spec.architecture?.permissionMatrix?.rows.length).toBeGreaterThan(0);
  expect(spec.architecture?.permissionMatrix?.securityGuards.length).toBeGreaterThan(0);
  await plugin.afterDisable();
  expect(registry.get('platform')).toBeNull();
  expect(registry.listSummaries()).toEqual([]);
});

it('rolls back the workbench and tools if the blueprint cannot be registered', async () => {
  const plugin = createPlugin();
  const registry = serverBlueprintRegistry(plugin.app);
  vi.spyOn(registry, 'register').mockImplementationOnce(() => { throw new Error('Registration failed'); });
  await expect(plugin.load()).rejects.toThrow('Registration failed');
  expect(registry.listSummaries()).toEqual([]);
  expect(serverWorkbenchRegistry(plugin.app).getSnapshot()).toEqual([]);
  expect(serverMcpRegistry(plugin.app).countTools()).toBe(0);
});
