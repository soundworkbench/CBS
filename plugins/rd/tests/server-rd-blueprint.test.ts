import { existsSync } from 'node:fs';
import { expect, it } from 'vitest';
import {
  evaluateLeafGateStatus, evaluateViewAndTabsCompliance, flattenBlueprintTree, summarizeBlueprintMetrics,
} from '../../../packages/workbench-kit/src/blueprint/gate';
import { createBlueprintRegistry } from '../../workbench-shell/src/shared/blueprint';
import { buildRdBlueprintSpec } from '../src/server/blueprint/rd-blueprint-spec';
import { buildRdShellDomain } from '../src/shared/shell-domain';

const planned = new Set([
  'plan-pre-research-handoff', 'risks-matrix', 'risks-convert', 'plm-parts-domestic', 'plm-cad-desktop',
]);

it('aligns all 26 modules with the owner menu and platform and keeps every view compliant', () => {
  const spec = buildRdBlueprintSpec();
  expect(spec).toMatchObject({ version: 'v6.1', updatedAt: '2026-12-21' });
  expect(spec.nodes.map(node => node.title)).toEqual(['经营增长', '产品规划', '研发项目', '工程数据', '平台底座']);
  const groups = [...buildRdShellDomain(true).menus, {
    key: 'platform', children: [
      { key: 'access', label: '成员权限' }, { key: 'admin', label: '产品台配置' }, { key: 'blueprint', label: '系统蓝图' },
    ],
  }];
  for (const group of groups) {
    const modules = spec.nodes.find(node => node.id === group.key)!.children!;
    expect(modules.map(({ id, title }) => ({ key: id, label: title }))).toEqual(
      group.children.map(({ key, label }) => ({ key, label })),
    );
    for (const module of modules) {
      expect(module.children?.length, module.title).toBeGreaterThanOrEqual(3);
      expect(module.children?.length, module.title).toBeLessThanOrEqual(4);
    }
  }
  const flat = flattenBlueprintTree(spec.nodes);
  expect(flat.filter(item => item.depth === 1)).toHaveLength(26);
  expect(new Set(flat.map(({ node }) => node.id)).size).toBe(flat.length);
  for (const { node, depth, isLeaf } of flat) {
    expect(node.title).not.toMatch(/^\s*(?:\d|[一二三四五六七八九十]+[、.])/);
    expect(evaluateViewAndTabsCompliance(node).issues, node.title).toEqual([]);
    expect(Array.isArray(node.tabs)).toBe(true);
    if (isLeaf) expect(depth).toBe(2);
  }
});

it('requires complete contracts and distinct traditional and cloud benchmarks even for planned leaves', () => {
  const { nodes } = buildRdBlueprintSpec();
  const leaves = flattenBlueprintTree(nodes).filter(item => item.isLeaf);
  const summaries = new Set<string>();
  for (const { node } of leaves) {
    const gate = evaluateLeafGateStatus(node);
    expect(gate, node.title).toMatchObject({ completedContractSections: 4, hasCompleteContract: true, benchmarkMet: true });
    expect(gate.gen3BenchmarkCount, node.title).toBeGreaterThanOrEqual(2);
    const benchmarks = node.benchmarks!;
    expect(benchmarks.some(item => item.era === 'gen1'), node.title).toBe(true);
    expect(new Set(benchmarks.map(item => item.product)).size).toBe(benchmarks.length);
    for (const item of benchmarks) {
      expect(item.id.trim()).toBeTruthy();
      expect(item.product.trim()).toBeTruthy();
      expect(item.caption?.trim()).toBeTruthy();
      expect(item.summary.trim()).toBeTruthy();
      expect(summaries.has(item.summary), item.summary).toBe(false);
      summaries.add(item.summary);
    }
  }
  expect(summarizeBlueprintMetrics(nodes).benchmarkFullyMetCount).toBe(leaves.length);
});

it('closes only implemented leaves with local unit evidence and reports full contract coverage', () => {
  const spec = buildRdBlueprintSpec();
  const leaves = flattenBlueprintTree(spec.nodes).filter(item => item.isLeaf);
  const count = leaves.length;
  expect(count).toBeGreaterThanOrEqual(80);
  expect(new Set(leaves.filter(({ node }) => node.status === 'planned').map(({ node }) => node.id))).toEqual(planned);
  for (const { node } of leaves) {
    const gate = evaluateLeafGateStatus(node);
    if (planned.has(node.id)) {
      expect(gate, node.title).toMatchObject({ effectiveStatus: 'planned', hasEvidence: false });
      continue;
    }
    expect(gate, node.title).toMatchObject({
      claimedStatus: 'done', completedContractSections: 4, hasEvidence: true, effectiveStatus: 'closed',
    });
    for (const evidence of node.evidences!) {
      expect(evidence.kind).toBe('unit');
      expect(evidence.artifactRef).toMatch(/^[a-z0-9-]+\.test\.tsx?$/);
      expect(existsSync(new URL(evidence.artifactRef!, import.meta.url)), evidence.artifactRef).toBe(true);
    }
  }
  const registry = createBlueprintRegistry();
  registry.register(spec);
  expect(registry.listSummaries()).toEqual([expect.objectContaining({
    moduleCount: 5, architectureBlocksCount: 6, leafCount: count, contractsCount: count,
    verifiedCount: count - planned.size, needsEvidenceCount: 0, tabCompliantModules: count,
  })]);
});
