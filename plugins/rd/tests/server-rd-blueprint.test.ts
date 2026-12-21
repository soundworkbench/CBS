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
  'insights-ai-intelligence', 'plan-business-case-ai-charter', 'plan-business-case-ai-baff', 'plan-pre-research-ai-feasibility',
  'biz-growth-ai-presales', 'biz-growth-ai-localization', 'biz-growth-ai-launch',
  'projects-ai-flow', 'projects-ai-dossier', 'tasks-ai-ripple', 'issues-ai-root-cause', 'issues-ai-feedback',
  'tests-ai-rtm', 'reviews-ai-commercial', 'reviews-ai-technical', 'reviews-ai-final',
  'plm-parts-ai-hardware', 'plm-bom-ai-interfaces', 'plm-cad-ai-dfm', 'plm-cad-ai-manuals',
  'eng-prototypes-ai-sop', 'eng-certs-ai-compliance', 'eng-reuse-ai-allocation',
  'ai-orchestration-assistant', 'ai-orchestration-runner', 'ai-orchestration-templates', 'ai-orchestration-hooks',
]);

it('aligns all 27 modules with the owner menu and platform and keeps every view compliant', () => {
  const spec = buildRdBlueprintSpec();
  expect(spec).toMatchObject({ version: 'v6.2', updatedAt: '2026-12-21' });
  expect(spec.nodes.map(node => node.title)).toEqual(['经营增长', '产品规划', '研发项目', '工程数据', '平台底座']);
  const groups = [...buildRdShellDomain(true).menus, {
    key: 'platform', children: [
      { key: 'access', label: '成员权限' }, { key: 'admin', label: '产品台配置' }, { key: 'blueprint', label: '系统蓝图' },
      { key: 'ai-orchestration', label: '智能编排' },
    ],
  }];
  for (const group of groups) {
    const modules = spec.nodes.find(node => node.id === group.key)!.children!;
    expect(modules.map(({ id, title }) => ({ key: id, label: title }))).toEqual(
      group.children.map(({ key, label }) => ({ key, label })),
    );
    for (const module of modules) {
      expect(module.children?.length, module.title).toBeGreaterThanOrEqual(3);
      expect(module.children?.length, module.title).toBeLessThanOrEqual(7);
    }
  }
  const flat = flattenBlueprintTree(spec.nodes);
  expect(flat.filter(item => item.depth === 1)).toHaveLength(27);
  expect(flat.find(({ node }) => node.id === 'ai-orchestration')?.node).toMatchObject({
    viewForm: '节点助手与事件编排', tabs: ['节点助手', '档案袋', '活模板', '事件钩子'],
  });
  expect(new Set(flat.map(({ node }) => node.id)).size).toBe(flat.length);
  for (const { node, depth, isLeaf } of flat) {
    expect(node.title).not.toMatch(/^\s*(?:\d|[一二三四五六七八九十]+[、.])/);
    expect(evaluateViewAndTabsCompliance(node).issues, node.title).toEqual([]);
    expect(Array.isArray(node.tabs)).toBe(true);
    if (isLeaf) expect(depth).toBe(2);
  }
});

it('describes isolated AI execution and change handling across all six dossier stages', () => {
  const architecture = buildRdBlueprintSpec().architecture!;
  expect(architecture.layers?.find(layer => layer.id === 'ai-execution')?.components)
    .toEqual(['工作伙伴隔离短容器', '内网源码构建 Runner 容器']);
  const dossier = architecture.stateMachines!.find(machine => machine.objectName === '项目共享定稿档案袋')!;
  const stages = [
    'C1 商业立项', 'C2 客户原话与初版基线', 'C3 冻结基线与架构契约',
    'C4 详设实测与早期售前', 'C5 试产认证与资料母版', 'C6 量产主档与上市工具包',
  ];
  const pending = '变更标黄待同步';
  expect(dossier.states).toEqual([...stages, pending]);
  for (const [index, stage] of stages.entries()) {
    const outgoing = dossier.transitions.filter(edge => edge.from === stage).map(edge => edge.to);
    expect(new Set(outgoing)).toEqual(new Set([...stages.slice(index + 1, index + 2), pending]));
    expect(dossier.transitions).toContainEqual(expect.objectContaining({
      from: pending, to: stage, guard: expect.stringContaining('仅返回原阶段'),
    }));
  }
  expect(architecture.dataBoundaries?.find(boundary => boundary.id === 'source-boundary')?.contract).toContain('不得出网');
  expect(architecture.permissionMatrix?.rows.find(row => row.role.includes('物理隔离冷读红队'))?.approve).toContain('放行权归真人');
  expect(architecture.qualityBaselines?.map(rule => rule.dimension)).toContain('AI 预填防幻觉与最小权限边界');
  expect(architecture.adrs?.find(adr => adr.id === 'ai-orchestration')?.decision).toContain('节点专业技能模板包');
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
    expect(benchmarks, node.title).toHaveLength(3);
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
  expect(count).toBeGreaterThanOrEqual(110);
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
