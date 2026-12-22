import { existsSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { evaluateLeafGateStatus, flattenBlueprintTree, summarizeBlueprintMetrics } from '@soundworkbench/workbench-kit/blueprint';
import { serverBlueprintRegistry, serverMcpRegistry, serverWorkbenchRegistry } from '../../workbench-shell/src/shared/server-registry';
import { INSIGHTS_BLUEPRINT_SPEC as spec, PluginInsightsWorkbenchServer } from '../src/server';
import { FakeDatabase } from './native-host-fixture';

vi.mock('@nocobase/server', () => ({ Plugin: class {} }));

const flat = flattenBlueprintTree(spec.nodes);
const leaves = flat.filter(item => item.isLeaf).map(item => item.node);
const strict = { strictPstackGate: true };
const metrics = summarizeBlueprintMetrics(spec.nodes, strict);

function fixture() {
  const app = { resourceManager: { define: vi.fn(), use: vi.fn() }, acl: { allow: vi.fn() } };
  const plugin = new PluginInsightsWorkbenchServer();
  Object.assign(plugin, { app, db: new FakeDatabase() });
  return { app, plugin, registry: serverBlueprintRegistry(app) };
}

describe('Insights pstack-v2 blueprint', () => {
  it('maps all five domains to four levels with unique IDs and valid relations', () => {
    expect(spec).toMatchObject({ id: 'insights', title: '洞察工作台', gatePolicy: 'pstack-v2' });
    expect(spec.nodes.map(node => node.title)).toEqual([
      '情报采集与同步', '资讯研判与简报', '竞品与市场雷达', '跨台本体转化与个人关注', '统一搜索、MCP 工具与权限管控',
    ]);
    expect(new Set(flat.map(({ node }) => node.id)).size).toBe(flat.length);
    const domains = spec.nodes.map(node => node.id);
    expect(spec.domainNodes?.map(node => node.id)).toEqual(domains);
    for (const relation of spec.domainRelations!) {
      expect(domains).toContain(relation.from);
      expect(domains).toContain(relation.to);
    }
    for (const item of flat) {
      expect(item.node.title.trim()).not.toBe('');
      expect(item.isLeaf, item.node.id).toBe(item.depth === 3);
    }
  });

  it('meets every contract, benchmark and view rule without promoting desktop plans', () => {
    expect(metrics).toMatchObject({
      totalLeaves: leaves.length, completeContractCount: leaves.length, benchmarkFullyMetCount: leaves.length,
      viewAndTabsCompliantCount: leaves.length, needsEvidence: 0, downgradedCount: 0, staleCount: 0,
      closedWithEvidence: metrics.l2RealDriverCount, planned: metrics.l0Count,
    });
    expect(metrics.closedWithEvidence).toBeGreaterThan(0);
    expect(metrics.planned).toBeGreaterThan(0);
    expect(metrics.closedWithEvidence + metrics.planned).toBe(leaves.length);
    for (const node of leaves) {
      const gate = evaluateLeafGateStatus(node, strict);
      expect(gate, node.id).toMatchObject({ completedContractSections: 4, viewAndTabsCompliant: true });
      expect(gate.gen3BenchmarkCount).toBeGreaterThanOrEqual(2);
      expect(new Set(node.benchmarks!.filter(b => b.era === 'gen3').map(b => b.summary.trim())).size).toBeGreaterThanOrEqual(2);
      expect(node.tabs!.length).toBeLessThanOrEqual(4);
      for (const tab of node.tabs!) expect(tab).toMatch(/^\p{Script=Han}{1,5}$/u);
      if (node.status === 'planned') {
        expect(gate).toMatchObject({ evidenceTier: 'L0', hasEvidence: false, effectiveStatus: 'planned' });
        continue;
      }
      expect(gate).toMatchObject({ evidenceTier: 'L2', hasEvidence: true, effectiveStatus: 'closed' });
      expect(node.coveredPaths?.some(path => path.startsWith('plugins/insights/src/server/'))).toBe(true);
      for (const path of node.coveredPaths!) expect(existsSync(new URL('../../../' + path, import.meta.url)), path).toBe(true);
      for (const evidence of node.evidences!) {
        expect(evidence.artifactRef).toMatch(/^plugins\/insights\/tests\/.+\.test\.ts$/);
        expect(node.coveredPaths).toContain(evidence.artifactRef);
        expect(evidence.summary?.trim()).toBeTruthy();
      }
    }
    for (const key of ['shared-drawer', 'graph', 'command', 'confirmation']) {
      expect(leaves.find(node => node.id === 'insights.' + key)).toMatchObject({ status: 'planned', evidenceTier: 'L0' });
    }
  });

  it('registers six architecture blocks, matches live HTTP and MCP entrypoints and cleans up on disable', async () => {
    const { plugin, app, registry } = fixture();
    await plugin.load();
    expect(registry.get('insights')).toEqual(spec);
    expect(serverBlueprintRegistry({ resourceManager: app.resourceManager }).get('insights')).toEqual(spec);
    expect(serverBlueprintRegistry({ resourceManager: {} }).get('insights')).toBeNull();
    expect(registry.listSummaries()).toEqual([expect.objectContaining({
      id: 'insights', architectureBlocksCount: 6, leafCount: leaves.length, verifiedCount: metrics.closedWithEvidence,
      contractsCount: leaves.length, tabCompliantModules: leaves.length, needsEvidenceCount: 0,
    })]);
    const [resource] = app.resourceManager.define.mock.calls[0];
    const actions = Object.keys(resource.actions).map(key => resource.name + ':' + key);
    expect(actions).toHaveLength(12);
    expect(leaves.find(node => node.id === 'insights.http')?.contract?.userEntrypoints).toEqual(actions);
    const tools = serverMcpRegistry(app).listToolsForActor({
      userId: '42', numericUserId: 42, displayName: '', roles: ['insights_reader'], keyId: '', keyPrefix: '', keyName: '',
    });
    expect(tools).toHaveLength(9);
    expect(leaves.flatMap(node => node.entryCoverage?.mcp ?? [])).toEqual(tools.map(tool => tool.name));
    expect(tools.every(tool => tool.tier === 'read')).toBe(true);

    await plugin.afterEnable();
    expect(registry.listSummaries()).toHaveLength(1);
    await plugin.afterDisable();
    await plugin.afterDisable();
    expect(registry.get('insights')).toBeNull();
    expect(registry.listSummaries()).toEqual([]);
    await plugin.afterEnable();
    expect(registry.get('insights')).toEqual(spec);
    await plugin.afterDisable();
    expect(registry.get('insights')).toBeNull();
  });

  it('rolls back related registrations if blueprint registration fails', async () => {
    const { app, plugin, registry } = fixture();
    vi.spyOn(registry, 'register').mockImplementationOnce(() => { throw new Error('registration failed'); });
    await expect(plugin.load()).rejects.toThrow('registration failed');
    expect(serverWorkbenchRegistry(app).getSnapshot()).toEqual([]);
    expect(serverMcpRegistry(app).countTools()).toBe(0);
    expect(registry.get('insights')).toBeNull();
    await plugin.afterEnable();
    expect(registry.get('insights')).toEqual(spec);
    await plugin.afterDisable();
  });
});
