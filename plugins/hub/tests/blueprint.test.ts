import { readFileSync } from 'node:fs';
import type { Application } from '@nocobase/server';
import { expect, it, vi } from 'vitest';
import { flattenBlueprintTree, inferEvidenceTier, summarizeBlueprintMetrics } from '../../../packages/workbench-kit/src/blueprint/gate';
import { serverBlueprintRegistry, serverWorkbenchRegistry } from '../../workbench-shell/src/shared/server-registry.js';
import { HUB_BLUEPRINT_SPEC as spec } from '../src/server/blueprint.js';
import PluginHubWorkbench from '../src/server/index.js';
import { scanForPii } from '../src/shared/privacy.js';

vi.mock('@nocobase/server', () => ({
  Plugin: class { constructor(public app: Application) {} },
}));

const tree = flattenBlueprintTree(spec.nodes);
const leaves = tree.filter(item => item.isLeaf);

it('covers all four domains with four levels and complete contracts, benchmarks and views', () => {
  expect(spec).toMatchObject({ id: 'hub', title: '经营工作台', version: 'v1.0', gatePolicy: 'pstack-v2' });
  expect(spec.nodes.map(node => node.title)).toEqual(['经营总览', '建设总览', '治理台账', '权限与安全']);
  expect(new Set(tree.map(({ node }) => node.id)).size).toBe(tree.length);
  expect(leaves.length).toBeGreaterThanOrEqual(24);
  for (const { node, depth } of leaves) {
    expect(depth).toBe(3);
    expect(node.entryCoverage?.page).toBeTruthy();
    expect(node.contract?.userEntrypoints).toContain(node.entryCoverage?.page);
    expect(node.tabs?.length).toBeGreaterThan(0);
    expect(node.benchmarks?.filter(b => b.era === 'gen3' && b.summary.trim()).length).toBeGreaterThanOrEqual(2);
  }
  const total = leaves.length;
  for (const strictPstackGate of [false, true]) {
    expect(summarizeBlueprintMetrics(spec.nodes, { strictPstackGate })).toMatchObject({
      totalLeaves: total, completeContractCount: total, benchmarkCoveredCount: total,
      benchmarkFullyMetCount: total, viewAndTabsCompliantCount: total, needsEvidence: 0, downgradedCount: 0,
    });
  }
  expect(scanForPii(spec)).toEqual([]);
});

it('ties evidence levels to local checks and leaves unbuilt features at L0', () => {
  const metrics = summarizeBlueprintMetrics(spec.nodes, { strictPstackGate: true });
  expect(metrics.closedWithEvidence).toBeGreaterThan(0);
  expect(metrics.planned).toBeGreaterThan(0);
  for (const { node } of leaves) {
    const tier = inferEvidenceTier({ evidences: node.evidences, title: node.title, id: node.id });
    expect(node.evidenceTier).toBe(tier);
    expect(node.status).toBe(tier === 'L0' ? 'planned' : tier === 'L1' ? 'in_progress' : 'done');
    for (const evidence of node.evidences ?? []) {
      const [file, title] = evidence.artifactRef!.split('#');
      expect(file).toMatch(/^plugins\/hub\/tests\/[\w-]+\.test\.tsx?$/);
      expect(title).toBe(evidence.title);
      expect(readFileSync('../../' + file, 'utf8')).toContain("'" + title + "'");
    }
  }
});

it('connects the four domains and describes all six architecture sections', () => {
  const ids = spec.nodes.map(node => node.id);
  expect(spec.domainNodes?.map(node => node.id)).toEqual(ids);
  expect(new Set(spec.domainRelations?.flatMap(({ from, to }) => [from, to]))).toEqual(new Set(ids));
  const architecture = spec.architecture!;
  expect(architecture.layers).toHaveLength(4);
  for (const section of [architecture.stateMachines, architecture.dataBoundaries, architecture.permissionMatrix?.rows,
    architecture.permissionMatrix?.securityGuards, architecture.qualityBaselines, architecture.adrs, architecture.trimmed]) {
    expect(section?.length).toBeGreaterThan(0);
  }
});

it('registers one blueprint per host across reload and removes it on disable', async () => {
  const app = { resourceManager: {}, resourcer: { define: vi.fn() }, acl: { allow: vi.fn() } } as unknown as Application;
  const plugin = new PluginHubWorkbench(app);
  const registry = serverBlueprintRegistry(app);
  await plugin.load();
  expect(registry.get('hub')).toEqual(spec);
  expect(serverBlueprintRegistry({ resourceManager: {} }).get('hub')).toBeNull();
  await plugin.load();
  expect(registry.listSummaries()).toEqual([expect.objectContaining({
    id: 'hub', version: 'v1.0', moduleCount: 4, leafCount: leaves.length, contractsCount: leaves.length,
    tabCompliantModules: leaves.length, needsEvidenceCount: 0, architectureBlocksCount: 6,
  })]);
  await plugin.afterDisable();
  expect(registry.get('hub')).toBeNull();
  expect(serverWorkbenchRegistry(app).getSnapshot()).toEqual([]);
});
