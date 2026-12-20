import { existsSync } from 'node:fs';
import { expect, it } from 'vitest';
import {
  evaluateLeafGateStatus, evaluateViewAndTabsCompliance, flattenBlueprintTree,
} from '../../../packages/workbench-kit/src/blueprint/gate';
import { createBlueprintRegistry } from '../../workbench-shell/src/shared/blueprint';
import { buildRdBlueprintSpec } from '../src/server/blueprint/rd-blueprint-spec';
import { buildRdShellDomain } from '../src/shared/shell-domain';

it('covers every product module with a compliant view and traceable acceptance evidence', () => {
  const spec = buildRdBlueprintSpec();
  expect(spec.nodes.map(node => node.title)).toEqual(['经营增长', '产品规划', '研发项目', '工程数据', '平台底座']);
  for (const group of buildRdShellDomain(true).menus) {
    const modules = spec.nodes.find(node => node.id === group.key)!.children!;
    expect(modules.map(module => module.title)).toEqual(group.children.map(child => child.label));
  }
  const flat = flattenBlueprintTree(spec.nodes);
  expect(new Set(flat.map(({ node }) => node.id)).size).toBe(flat.length);
  for (const { node, depth, isLeaf } of flat) {
    expect(node.title).not.toMatch(/^\s*(?:\d|[一二三四五六七八九十]+[、.])/);
    expect(evaluateViewAndTabsCompliance(node).issues, node.title).toEqual([]);
    expect(Array.isArray(node.tabs)).toBe(true);
    if (!isLeaf) continue;
    expect(depth).toBeGreaterThanOrEqual(2);
    expect(evaluateLeafGateStatus(node)).toMatchObject({
      completedContractSections: 4, hasEvidence: true, effectiveStatus: 'closed',
    });
    for (const evidence of node.evidences!) {
      expect(evidence.kind).toBe('unit');
      expect(evidence.artifactRef).toMatch(/^[a-z0-9-]+\.test\.tsx?$/);
      expect(existsSync(new URL(evidence.artifactRef!, import.meta.url)), evidence.artifactRef).toBe(true);
    }
  }
  const registry = createBlueprintRegistry();
  registry.register(spec);
  const count = flat.filter(item => item.isLeaf).length;
  expect(registry.listSummaries()).toEqual([expect.objectContaining({
    moduleCount: 5, architectureBlocksCount: 6, leafCount: count, contractsCount: count,
    verifiedCount: count, needsEvidenceCount: 0, tabCompliantModules: count,
  })]);
});
