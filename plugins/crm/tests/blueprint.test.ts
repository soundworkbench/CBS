import { expect, it } from 'vitest';
import { evaluateViewAndTabsCompliance, flattenBlueprintTree, summarizeBlueprintMetrics } from '../../../packages/workbench-kit/src/blueprint/gate';
import { buildCrmBlueprintSpec } from '../src/server/blueprint';

it('publishes four levels of unique planned nodes with complete contracts and benchmark metadata', () => {
  const spec = buildCrmBlueprintSpec();
  expect(spec.gatePolicy).toBe('pstack-v2');
  const flat = flattenBlueprintTree(spec.nodes);
  expect([0, 1, 2, 3].map(depth => flat.filter(item => item.depth === depth).length)).toEqual([7, 21, 49, 85]);
  expect(new Set(flat.map(({ node }) => node.id)).size).toBe(flat.length);
  for (const { node, depth, isLeaf, ancestorIds } of flat) {
    expect(evaluateViewAndTabsCompliance(node).issues).toEqual([]);
    expect(isLeaf).toBe(depth === 3);
    if (!isLeaf) continue;
    expect(node.id.split('.').slice(0, 2)).toEqual(['crm', ancestorIds[0]]);
    expect(node.id).toMatch(/^crm\.[a-z]+\.[a-z]+(?:-[a-z]+)*$/);
    expect(node).toMatchObject({ status: 'planned', evidenceTier: 'L0', evidences: [] });
  }
  expect(summarizeBlueprintMetrics(spec.nodes, { strictPstackGate: true })).toMatchObject({
    totalLeaves: 85, planned: 85, l0Count: 85, closedWithEvidence: 0,
    completeContractCount: 85, benchmarkFullyMetCount: 85, benchmarkVisualMetCount: 0,
    viewAndTabsCompliantCount: 85,
  });
});
