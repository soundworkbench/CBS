import { existsSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import {
  evaluateLeafGateStatus, evaluateViewAndTabsCompliance, flattenBlueprintTree, summarizeBlueprintMetrics,
} from '../../../packages/workbench-kit/src/blueprint/gate';
import { createBlueprintRegistry } from '../../workbench-shell/src/shared/blueprint';
import { area, feature, leaf, portfolio } from '../src/server/blueprint/features';
import {
  ENGINEERING_LIVE_HISTORY, LIVE_L2_EVIDENCES, PLANNING_LIVE_HISTORY, PLATFORM_LIVE_HISTORY, PROJECTS_LIVE_HISTORY,
} from '../src/server/blueprint/live-evidences';
import { toolCases } from '../src/server/blueprint/tool-cases';
import { buildRdBlueprintSpec } from '../src/server/blueprint/rd-blueprint-spec';
import { MCP_DOMAIN_COVERAGE_MANIFEST } from '../src/server/mcp/coverage';
import { MCP_TOOLS } from '../src/server/mcp/tools';
import { buildRdShellDomain } from '../src/shared/shell-domain';

vi.mock('@nocobase/database', () => ({ defineCollection: (value: unknown) => value }));
vi.mock('@nocobase/server', () => ({ Plugin: class {} }));

const planned = new Set([
  'pr-dossier-handoff', 'parts-domestic-api', 'cad-desktop-bidirectional-sync',
  'insights-ai-cross-domain', 'bc-ai-charter-pnl', 'bc-ai-baff-voice', 'pr-ai-five-dim-eval',
  'growth-ai-presales-deck', 'growth-ai-multilingual-kit', 'growth-ai-channel-reconcile',
  'projects-ai-flow-tailor', 'projects-ai-stage-dossier', 'tasks-ai-change-ripple', 'issues-ai-fourway-rca', 'issues-ai-criteria-feedback',
  'tests-ai-spec-derive', 'reviews-ai-commercial-redteam', 'reviews-ai-tech-reconcile', 'reviews-ai-release-audit',
  'parts-ai-hardware-audit', 'bom-left-catalog-tree', 'bom-ai-interface-check', 'cad-ai-dfm-moldflow', 'cad-ai-manual-datasheet',
  'proto-ai-mfg-sop', 'certs-ai-global-compliance', 'reuse-ai-req-allocation',
  'ai-orchestration-assistant', 'ai-orchestration-runner', 'ai-orchestration-templates', 'ai-orchestration-hooks',
  'ai-orchestration-capture', 'ai-orchestration-decompose', 'ai-orchestration-prefill', 'ai-orchestration-drift',
  'ai-orchestration-blind', 'ai-orchestration-feedback', 'ai-orchestration-approval', 'ai-orchestration-cancel',
]);

it('aligns all 29 modules with the owner menu and platform and keeps every view compliant', () => {
  const spec = buildRdBlueprintSpec();
  expect(spec).toMatchObject({ version: 'v7.0', updatedAt: '2026-12-23', gatePolicy: 'pstack-v2' });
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
  expect(flat.filter(item => item.depth === 0)).toHaveLength(5);
  expect(flat.filter(item => item.depth === 1)).toHaveLength(30);
  expect(flat.filter(item => item.depth === 2)).toHaveLength(98);
  expect(flat.filter(item => item.isLeaf)).toHaveLength(206);
  expect(flat.filter(({ node }) => node.id.endsWith('-area-mcp'))).toHaveLength(0);
  expect(flat.filter(({ node, isLeaf }) => isLeaf && node.viewForm === '个人 MCP')).toHaveLength(0);
  expect(flat.filter(({ node, isLeaf }) => isLeaf && node.id.includes('-mcp-') && !node.id.startsWith('access-mcp-'))).toHaveLength(0);
  expect(flat.find(({ node }) => node.id === 'ai-orchestration')?.node).toMatchObject({
    viewForm: '节点助手与事件编排', tabs: ['节点助手', '档案袋', '活模板', '事件钩子'],
  });
  expect(new Set(flat.map(({ node }) => node.id)).size).toBe(flat.length);
  for (const { node, depth, isLeaf } of flat) {
    expect(node.title).not.toMatch(/^\s*(?:\d|[一二三四五六七八九十]+[、.])/);
    expect(evaluateViewAndTabsCompliance(node).issues, node.title).toEqual([]);
    expect(Array.isArray(node.tabs)).toBe(true);
    if (isLeaf) expect(depth, node.id).toBe(3);
    else expect(depth, node.id).toBeLessThan(3);
  }
});

it('keeps the growth hierarchy, tool assignments and benchmark slots stable for overlays', () => {
  const modules = buildRdBlueprintSpec().nodes.find(node => node.id === 'biz')!.children!;
  expect(modules.map(module => module.children!.map(group => [group.id, group.children!.map(node => node.id)]))).toEqual([
    [
      ['biz-overview-kpi', ['overview-north-star-kpi', 'overview-line-actuals', 'overview-weekly-trend']],
      ['biz-overview-delivery', ['overview-ipd-funnel', 'overview-line-lifecycle', 'overview-hours-ranking']],
      ['biz-overview-governance', ['overview-action-cards', 'overview-data-gaps']],
    ],
    [
      ['biz-products-hierarchy', ['products-four-level-tree', 'products-visual-gallery', 'products-ssot-maintain']],
      ['biz-products-admission', ['products-candidate-promote', 'products-controlled-images', 'products-three-source-recon']],
      ['biz-products-versions', ['products-version-ledger', 'products-project-binding']],
      ['biz-products-panorama', ['products-detail-commercial', 'products-detail-engineering']],
    ],
    [
      ['biz-growth-performance', ['growth-90d-actuals', 'growth-lead-attribution', 'growth-profit-sandbox', 'growth-gap-remediation']],
      ['biz-growth-launch', ['growth-launch-readiness', 'growth-lighthouse-orders']],
      ['biz-growth-enablement', ['growth-value-battlecards', 'growth-sales-kit-vault']],
      ['biz-growth-ai-release', ['growth-ai-presales-deck', 'growth-ai-multilingual-kit', 'growth-ai-channel-reconcile']],
    ],
  ]);
  const flat = flattenBlueprintTree(modules);
  const leaves = flat.filter(item => item.isLeaf);
  expect(leaves).toHaveLength(29);
  for (const { node } of flat) expect(node.title).toMatch(/^[一-鿿]+$/u);
  for (const { node } of leaves) {
    expect(node.evidenceTier, node.id).toBe(planned.has(node.id) ? 'L0' : 'L1');
    expect(node.benchmarks!.map(item => item.era)).toEqual(['gen1', 'gen3', 'gen3']);
    expect(node.entryCoverage!.page).not.toBe('仅通过 MCP 调用');
  }
  expect(leaves.filter(({ node }) => node.entryCoverage!.mcp !== '不适用')
    .map(({ node }) => [node.id, node.entryCoverage!.mcp])).toEqual([
    ['overview-north-star-kpi', 'biz_overview_summary'],
    ['products-four-level-tree', 'product_catalog_list'],
    ['products-ssot-maintain', 'product_update'],
    ['products-version-ledger', 'product_versions_list, product_version_upsert'],
    ['products-detail-commercial', 'product_detail_get'],
    ['growth-launch-readiness', 'gtm_launches_list'],
  ]);
});

it('keeps the planning hierarchy, tool evidence and benchmark slots stable for overlays', () => {
  const modules = buildRdBlueprintSpec().nodes.find(node => node.id === 'plan')!.children!;
  expect(modules.map(module => module.children!.map(group => [group.id, group.children!.map(node => node.id)]))).toEqual([
    [
      ['insights-signal-intake', ['insights-action-engine', 'insights-intel-scoring', 'insights-ai-cross-domain']],
      ['insights-conversion', ['insights-adopt-convert', 'insights-idea-rice-pool']],
      ['insights-reconciliation', ['insights-three-source-diff']],
    ],
    [
      ['portfolio-matrix-kpi', ['portfolio-line-matrix', 'portfolio-commercial-gaps']],
      ['portfolio-span-scoring', ['portfolio-span-quadrant', 'portfolio-bubble-drilldown']],
      ['portfolio-capacity-balance', ['portfolio-quarterly-fte']],
    ],
    [
      ['roadmap-multi-gen', ['roadmap-generation-plan', 'roadmap-version-timeline']],
      ['roadmap-dependencies', ['roadmap-delay-propagation', 'roadmap-cycle-guard']],
      ['roadmap-tech-baseline', ['roadmap-tech-trl-track', 'roadmap-baseline-drift']],
    ],
    [
      ['bc-charter-input', ['bc-ledger-and-gaps', 'bc-ai-charter-pnl', 'bc-ai-baff-voice']],
      ['bc-financial-baseline', ['bc-scenario-sandbox', 'bc-baseline-freeze']],
      ['bc-review-plr', ['bc-cdcp-project-handoff', 'bc-post-launch-variance']],
    ],
    [
      ['pr-confidential-vault', ['pr-owner-isolated-entry', 'pr-revoke-instant-clear', 'pr-topic-portfolio']],
      ['pr-document-library', ['pr-feasibility-viewer', 'pr-structured-reader', 'pr-category-catalog', 'pr-verified-download']],
      ['pr-review-transfer', ['pr-blind-review-patents', 'pr-dossier-handoff', 'pr-ai-five-dim-eval']],
    ],
  ]);
  const flat = flattenBlueprintTree(modules);
  const leaves = flat.filter(item => item.isLeaf);
  expect(leaves).toHaveLength(34);
  for (const { node } of flat) expect(node.title).toMatch(/^[一-鿿]+$/u);
  for (const { node, ancestorIds } of leaves) {
    expect(node.evidenceTier, node.id).toBe(planned.has(node.id) ? 'L0' : 'L1');
    expect(node.benchmarks!.map(item => item.era)).toEqual(['gen1', 'gen3', 'gen3']);
    expect(node.entryCoverage!.page).not.toBe('仅通过 MCP 调用');
    for (const tool of toolCases[ancestorIds[0]]) {
      if (!node.contract!.userEntrypoints.includes(tool.name)) continue;
      expect(node.evidences, tool.name).toContainEqual(expect.objectContaining({
        kind: 'unit', artifactRef: tool.test, summary: expect.stringContaining(tool.behavior),
      }));
    }
  }
  expect(leaves.filter(({ node }) => node.entryCoverage!.mcp !== '不适用')
    .map(({ node }) => [node.id, node.entryCoverage!.mcp])).toEqual([
    ['insights-action-engine', 'insight_actions_list'],
    ['insights-adopt-convert', 'insight_idea_create'],
    ['portfolio-line-matrix', 'portfolio_matrix_list'],
    ['roadmap-generation-plan', 'roadmap_list'],
    ['bc-ledger-and-gaps', 'biz_cases_list, biz_case_get'],
    ['bc-post-launch-variance', 'biz_plr_list'],
    ['pr-owner-isolated-entry', 'rd_pre_research_list_topics, rd_pre_research_upsert_record'],
    ['pr-structured-reader', 'rd_pre_research_get_document'],
    ['pr-category-catalog', 'rd_pre_research_list_documents'],
  ]);
});

it('keeps unassigned tools separate during incremental migration and rejects duplicate assignments', () => {
  const action = leaf('biz-products-catalog', '产品清单', 'client-product-hub.test.tsx',
    '筛选可见产品', '选择产品线', '限授权范围', portfolio('清单', '目录', '检索'), ['product_catalog_list']);
  const build = (...items: typeof action[]) => feature('biz-products', '产品目录', '产品树', [], 'catalog.ts',
    [area('biz-products-hierarchy', '产品层级', ...items)]);
  const groups = build(action).children!;
  expect(groups[0].children![0].id).toBe('biz-products-catalog');
  expect(groups[1].children!.map(node => node.id)).toEqual([
    'biz-products-mcp-product_detail_get', 'biz-products-mcp-product_versions_list',
    'biz-products-mcp-product_update', 'biz-products-mcp-product_version_upsert',
  ]);
  expect(() => build(action, { ...action, key: 'products-other' })).toThrow(/duplicate blueprint tool/);
});

it('maps every registered tool once under its business module with the correct write boundary', () => {
  const leaves = flattenBlueprintTree(buildRdBlueprintSpec().nodes).filter(item => item.isLeaf);
  const bound = leaves.flatMap(item => {
    const names = item.node.entryCoverage!.mcp!;
    return names === '不适用' ? [] : names.split(',').map(name => ({ ...item, name: name.trim() }));
  });
  expect(bound).toHaveLength(76);
  expect(bound.map(({ name }) => name).sort()).toEqual(MCP_TOOLS.map(t => t.name).sort());
  const ownerOnlyCount = MCP_TOOLS.filter(t => t.ownerOnly).length;
  const regularCount = MCP_TOOLS.length - ownerOnlyCount;
  expect(ownerOnlyCount).toBe(4);
  expect(regularCount).toBe(72);
  expect(bound.filter(({ name }) => name.startsWith('rd_pre_research_'))).toHaveLength(4);
  const accessMcpLeaf = leaves.find(({ node }) => node.id === 'access-mcp-catalog-auth')?.node;
  expect(accessMcpLeaf?.contract?.observableBehaviors?.[0]).toContain(`${regularCount} 项常规工具与 ${ownerOnlyCount} 项负责人专属的预研工具`);
  for (const [domain, names] of Object.entries(MCP_DOMAIN_COVERAGE_MANIFEST.domains)) {
    const id = domain === 'pre-research' ? 'plan-pre-research' : domain;
    const actions = bound.filter(item => item.ancestorIds[1] === id);
    expect(actions.map(({ name }) => name).sort(), id).toEqual([...names].sort());
    for (const { node, name } of actions) {
      expect(node.contract!.userEntrypoints).toContain(name);
      if (!/^(ipd|plm|rd)_/.test(name)) expect(node.contract!.userEntrypoints).toContain('rd_' + name);
      const tool = MCP_TOOLS.find(t => t.name === name)!;
      const readonly = node.personaMatrix!.find(row => row.persona === 'readonly')!;
      expect(toolCases[id].find(entry => entry.name === name)?.ownerOnly, name).toBe(Boolean(tool.ownerOnly));
      expect(readonly.expected.includes('拒绝调用') && readonly.expected.includes(name), name).toBe(tool.actionKind === 'write');
      if (tool.ownerOnly) expect(node.personaMatrix![0].expected).toContain('仅限预研负责人');
    }
  }
});

it('keeps all four AI-IPD areas explicitly planned without claiming driver evidence', () => {
  const areas = flattenBlueprintTree(buildRdBlueprintSpec().nodes).filter(item => item.parentId === 'ai-orchestration');
  expect(areas.map(item => item.node.title)).toEqual([
    '多模态智能输入与自动拆解', '活模板预起草与知识防漂移', '独立冷读红队审视与闭环飞轮', '受控AI编排与人机协同治理',
  ]);
  for (const { node } of areas) {
    expect(node.children!.length).toBeGreaterThanOrEqual(2);
    for (const action of node.children!) expect(action).toMatchObject({ status: 'planned', evidenceTier: 'L0' });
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

it('retains the original planning checks without promoting partial coverage to live evidence', () => {
  const plan = buildRdBlueprintSpec().nodes.find(node => node.id === 'plan')!;
  const leaves = flattenBlueprintTree([plan]).filter(item => item.isLeaf);
  const [planning, batchOne] = PLANNING_LIVE_HISTORY;
  expect(planning).toMatchObject({ artifactRef: 'live-verify-planning-20261222', verifiedAt: '2026-12-22' });
  expect(batchOne).toMatchObject({ artifactRef: 'live-verify-b1-20261223', verifiedAt: '2026-12-23' });
  expect(Object.values(planning.summaries).flat()).toHaveLength(15);
  expect(Object.values(batchOne.summaries).flat()).toHaveLength(10);
  for (const batch of PLANNING_LIVE_HISTORY) {
    for (const [id, checks] of Object.entries(batch.summaries)) {
      expect(leaves.find(({ node }) => node.id === id)?.node.evidenceTier, id).toBe('L1');
      expect(LIVE_L2_EVIDENCES[id]).toBeUndefined();
      for (const summary of checks) expect(summary).toContain(batch.verifiedAt);
    }
  }
  const controlled = Object.entries(batchOne.summaries).filter(([id]) => id.startsWith('pr-')).flatMap(([, checks]) => checks);
  expect(controlled).toHaveLength(8);
  for (const summary of controlled) {
    expect(summary).toContain('13400 容器内同版源码+实库+真实原件读取器+合成负责人受控实驱，站点 4 类非负责人均 403/无入口');
  }
});

it('keeps the projects hierarchy, tool evidence and benchmark slots stable for overlays', () => {
  const modules = buildRdBlueprintSpec().nodes.find(node => node.id === 'dev')!.children!;
  expect(modules.map(module => module.id)).toEqual(['rd-dashboard', 'projects', 'weekly', 'tasks', 'risks', 'issues', 'tests', 'reviews', 'plan-changes', 'schedule', 'timesheet']);
  expect(modules.map(module => module.children!.map(group => [group.id, group.children!.map(node => node.id)]))).toEqual([
    [
      ['rd-dashboard-overview', ['rd-dashboard-line-overview']],
      ['rd-dashboard-warnings', ['rd-dashboard-plan-warning']],
      ['rd-dashboard-quality', ['rd-dashboard-issue-summary']],
    ],
    [
      ['projects-portfolio-views', ['projects-four-view-ledger', 'projects-wizard-create']],
      ['projects-delivery-cockpit', ['projects-detail-cockpit']],
      ['projects-ai-orchestration', ['projects-node-skill-pack', 'projects-ai-flow-tailor', 'projects-ai-stage-dossier']],
    ],
    [
      ['projects-weekly-snapshot', ['projects-weekly-board']],
      ['weekly-board-grouping', ['weekly-grouping-layout']],
      ['weekly-board-filtering', ['weekly-filter-scope']],
      ['weekly-standup', ['weekly-standup-board']],
    ],
    [
      ['tasks-wbs-hierarchy', ['tasks-wbs-tree-manage', 'tasks-req-hierarchy']],
      ['tasks-phase-schedule', ['tasks-gantt-schedule']],
      ['tasks-change-ripple', ['tasks-ai-change-ripple']],
    ],
    [
      ['risks-ledger', ['risks-ledger-mitigation']],
      ['risks-matrix', ['risks-prob-impact-matrix']],
      ['risks-mitigation-action', ['risks-convert-to-task']],
    ],
    [
      ['issues-unified-triage', ['issues-three-source-hub', 'issues-complaint-8d']],
      ['issues-resolution-ecr', ['issues-severity-closure', 'issues-escalate-ecr']],
      ['issues-ai-quality-loop', ['issues-ai-fourway-rca', 'issues-ai-criteria-feedback']],
    ],
    [
      ['tests-plan-case-library', ['tests-suite-batch-plan', 'tests-ai-spec-derive']],
      ['tests-execution-defect-loop', ['tests-step-execution', 'tests-fail-issue-retest']],
      ['tests-rtm-coverage-report', ['tests-rtm-gap-fill', 'tests-coverage-csv-export']],
    ],
    [
      ['reviews-prereview-readiness', ['reviews-criteria-library', 'reviews-ai-precheck', 'reviews-deliverable-readiness']],
      ['reviews-formal-signoff', ['reviews-five-step-signoff']],
      ['reviews-ai-redteam', ['reviews-ai-commercial-redteam', 'reviews-ai-tech-reconcile', 'reviews-ai-release-audit']],
    ],
    [
      ['plan-changes-proposal', ['plan-changes-draft-submit']],
      ['plan-changes-approval', ['plan-changes-decide-withdraw']],
      ['plan-changes-discount', ['plan-changes-rate-discount']],
    ],
    [
      ['schedule-weekly-load', ['schedule-sixweek-load']],
      ['schedule-dept-capacity', ['schedule-dept-fte-heatmap']],
      ['schedule-milestone-baseline', ['schedule-baseline-variance']],
    ],
    [
      ['timesheet-daily-logging', ['timesheet-quick-daily-log']],
      ['timesheet-period-analytics', ['timesheet-period-summary']],
      ['timesheet-accounting-remind', ['timesheet-export-remind']],
    ],
  ]);
  const flat = flattenBlueprintTree(modules);
  const leaves = flat.filter(item => item.isLeaf);
  expect(flat.filter(item => item.depth === 1)).toHaveLength(34);
  expect(leaves).toHaveLength(48);
  expect(leaves.flatMap(({ node }) => node.entryCoverage!.mcp === '不适用' ? [] : node.entryCoverage!.mcp!.split(', ')))
    .toHaveLength(46);
  for (const [id, drawer] of [
    ['tests-suite-batch-plan', '用例详情'], ['tests-step-execution', '计划执行'], ['timesheet-quick-daily-log', '工时编辑'],
  ]) {
    expect(leaves.find(({ node }) => node.id === id)?.node.entryCoverage?.drawer, id).toBe(drawer);
  }
  for (const { node, ancestorIds } of leaves) {
    expect(node.title).toMatch(/^[一-鿿]+$/u);
    expect(node.evidenceTier, node.id).toBe(planned.has(node.id) ? 'L0' : 'L1');
    expect(node.benchmarks!.map(item => item.era)).toEqual(['gen1', 'gen3', 'gen3']);
    expect(node.entryCoverage!.page).not.toBe('仅通过 MCP 调用');
    expect(LIVE_L2_EVIDENCES[node.id]).toBeUndefined();
    for (const tool of toolCases[ancestorIds[0]]) {
      if (!node.contract!.userEntrypoints.includes(tool.name)) continue;
      expect(node.coveredPaths, tool.name).toContain('plugins/plm/tests/' + tool.test);
      if (planned.has(node.id)) {
        expect(tool.name).toBe('ipd_review_findings_submit');
        expect(node.evidences).toEqual([]);
        continue;
      }
      expect(node.evidences, tool.name).toContainEqual(expect.objectContaining({
        kind: 'unit', artifactRef: tool.test, summary: expect.stringContaining(tool.behavior),
      }));
    }
  }
  expect(leaves.filter(({ node }) => node.entryCoverage!.mcp !== '不适用')
    .map(({ node }) => [node.id, node.entryCoverage!.mcp])).toEqual([
    ['rd-dashboard-line-overview', 'plm_get_rd_dashboard'],
    ['projects-four-view-ledger', 'ipd_projects_list'],
    ['projects-wizard-create', 'ipd_project_update'],
    [
      'projects-detail-cockpit',
      'ipd_project_detail, ipd_node_update, ipd_deliverables_list, ipd_deliverable_upsert, ipd_node_attachment_upload, ipd_node_attachment_upload_init, ipd_project_context_get, ipd_project_context_upsert',
    ],
    [
      'projects-node-skill-pack',
      'ipd_node_skills_list, ipd_node_skill_upsert, ipd_node_task_pack_get, ipd_events_poll, ipd_event_ack',
    ],
    ['weekly-standup-board', 'plm_standup_board_get, plm_standup_focus_save, plm_standup_item_mark'],
    ['tasks-wbs-tree-manage', 'ipd_tasks_list, ipd_task_create, ipd_task_update, ipd_member_directory_list'],
    ['tasks-req-hierarchy', 'ipd_requirements_list, ipd_requirement_upsert'],
    ['risks-ledger-mitigation', 'ipd_risks_list, ipd_risk_upsert'],
    ['issues-three-source-hub', 'ipd_issues_list, ipd_issue_create'],
    ['issues-severity-closure', 'ipd_issue_transition'],
    ['tests-suite-batch-plan', 'test_plans_list'],
    ['tests-step-execution', 'test_run_record'],
    ['tests-rtm-gap-fill', 'ipd_rtm_and_complaints_get'],
    ['reviews-criteria-library', 'ipd_reviews_list, ipd_review_criteria_get, ipd_prereview_checklist_toggle, ipd_node_attachment_read, ipd_node_comment_create, ipd_node_comments_list'],
    ['reviews-ai-commercial-redteam', 'ipd_review_findings_submit'],
    ['plan-changes-draft-submit', 'ipd_plan_changes_list, ipd_plan_change_detail, ipd_plan_change_draft_create'],
    ['schedule-sixweek-load', 'schedule_capacity_list'],
    ['timesheet-quick-daily-log', 'ipd_timesheet_list, ipd_timesheet_log'],
  ]);
  const [batch3a, batch3b, batch2] = PROJECTS_LIVE_HISTORY;
  expect(batch3b).toMatchObject({ artifactRef: 'live-verify-projects-3b-20261222', verifiedAt: '2026-12-22' });
  expect(batch3a).toMatchObject({ artifactRef: 'live-verify-projects-3a-20261222', verifiedAt: '2026-12-22' });
  expect(batch2).toMatchObject({ artifactRef: 'live-verify-b2-20261223', verifiedAt: '2026-12-23' });
  expect(Object.values(batch3a.summaries).flat()).toHaveLength(35);
  expect(Object.values(batch3b.summaries).flat()).toHaveLength(8);
  expect(Object.values(batch2.summaries).flat()).toHaveLength(15);
  expect(batch3b.summaries).toEqual({
    'tests-suite-batch-plan': [expect.stringContaining('test_plans_list')],
    'tests-step-execution': [expect.stringContaining('50%')],
    'reviews-criteria-library': [expect.stringContaining('ipd_reviews_list')],
    'schedule-sixweek-load': [expect.stringContaining('schedule_capacity_list')],
    'schedule-dept-fte-heatmap': [expect.stringContaining('42 格'), expect.stringContaining('105%')],
    'schedule-baseline-variance': [expect.stringContaining('SCHEDULE_CONFLICT')],
    'timesheet-quick-daily-log': [expect.stringContaining('HOURS_LIMIT_EXCEEDED')],
  });
  expect(batch2.summaries).toMatchObject({
    'tests-suite-batch-plan': [expect.stringContaining('四选三')],
    'tests-step-execution': [expect.stringContaining('多需求'), expect.stringContaining('复测后通过率')],
    'tests-fail-issue-retest': [expect.stringContaining('retest_needed')],
    'reviews-deliverable-readiness': [expect.stringContaining('空清单')],
    'reviews-five-step-signoff': [expect.stringContaining('SOD_VIOLATION')],
    'reviews-criteria-library': [expect.stringContaining('2 条否决')],
    'schedule-dept-fte-heatmap': [expect.stringContaining('2.5 FTE')],
    'timesheet-quick-daily-log': [
      expect.stringContaining('迟到响应'), expect.stringContaining('本人查询'), expect.stringContaining('日累计'),
    ],
  });
  for (const batch of PROJECTS_LIVE_HISTORY) {
    for (const [id, checks] of Object.entries(batch.summaries)) {
      expect(leaves.find(({ node }) => node.id === id)?.node.evidenceTier, id).toBe('L1');
      expect(LIVE_L2_EVIDENCES[id]).toBeUndefined();
      for (const summary of checks) expect(summary).toContain(batch.verifiedAt);
    }
  }
});

it('keeps the parts and bom hierarchy, tool evidence and benchmark slots stable for overlays', () => {
  const modules = buildRdBlueprintSpec().nodes.find(node => node.id === 'eng')!.children!
    .filter(module => module.id === 'plm-parts' || module.id === 'plm-bom');
  expect(modules.map(module => [module.id, module.tabs])).toEqual([
    ['plm-parts', ['物料台账', '器件选型', '数据治理']],
    ['plm-bom', ['结构树', '替代料', '固件清单', '成本与风险']],
  ]);
  expect(modules.map(module => module.children!.map(group => [group.id, group.children!.map(node => node.id)]))).toEqual([
    [
      ['plm-parts-catalog', [
        'parts-catalog-tree', 'parts-multiword-search', 'parts-si-param-filter', 'parts-catalog-export', 'parts-bulk-enrich',
      ]],
      ['plm-parts-selector', [
        'parts-dual-source-search', 'parts-four-way-compare', 'parts-external-import-dedup', 'parts-domestic-api',
      ]],
      ['plm-parts-detail-request', [
        'parts-fullscreen-detail', 'parts-datasheet-3d-preview', 'parts-similar-param-replace',
        'parts-eng-master-avl', 'parts-new-request-dedup',
      ]],
      ['plm-parts-governance', [
        'parts-batch-parse-enrich', 'parts-cleansing-dual-approve', 'parts-normalization-prefer',
        'parts-deadstock-governance', 'parts-ai-hardware-audit',
      ]],
    ],
    [
      ['plm-bom-browse', [
        'bom-multilevel-explode', 'bom-where-used', 'bom-linked-docs-badges',
        'bom-cad-csv-diff', 'bom-columns-export', 'bom-left-catalog-tree',
      ]],
      ['plm-bom-draft-redline', [
        'bom-draft-editor', 'bom-draft-csv-import', 'bom-baseline-freeze', 'bom-baseline-redline-diff',
      ]],
      ['plm-bom-substitute-ex', [
        'bom-local-global-sub', 'bom-ex-proof-guard', 'bom-substitute-audit',
      ]],
      ['plm-bom-firmware', [
        'bom-firmware-archive', 'bom-hw-fw-matrix', 'bom-ai-interface-check',
      ]],
      ['plm-bom-cost-risk', [
        'bom-target-cost-rollup', 'bom-supply-risk-heatmap',
      ]],
    ],
  ]);
  const flat = flattenBlueprintTree(modules);
  const leaves = flat.filter(item => item.isLeaf);
  expect(flat.filter(item => item.depth === 1)).toHaveLength(9);
  expect(leaves).toHaveLength(37);
  for (const { node, ancestorIds } of leaves) {
    expect(node.evidenceTier, node.id).toBe(planned.has(node.id) ? 'L0' : 'L1');
    expect(node.benchmarks!.map(item => item.era)).toEqual(['gen1', 'gen3', 'gen3']);
    expect(node.entryCoverage!.page).not.toBe('仅通过 MCP 调用');
    expect(LIVE_L2_EVIDENCES[node.id]).toBeUndefined();
    for (const tool of toolCases[ancestorIds[0]]) {
      if (!node.contract!.userEntrypoints.includes(tool.name)) continue;
      expect(node.evidences, tool.name).toContainEqual(expect.objectContaining({
        kind: 'unit', artifactRef: tool.test, summary: expect.stringContaining(tool.behavior),
      }));
    }
  }
  expect(leaves.filter(({ node }) => node.entryCoverage!.mcp !== '不适用')
    .map(({ node }) => [node.id, node.entryCoverage!.mcp])).toEqual([
    ['parts-multiword-search', 'plm_parts_search'],
    ['parts-deadstock-governance', 'eng_materials_search'],
    ['bom-multilevel-explode', 'plm_ebom_query'],
    ['bom-draft-editor', 'eng_bom_get'],
  ]);
});

it('keeps the remaining engineering modules hierarchy, tool evidence and live history stable for overlays', () => {
  const modules = buildRdBlueprintSpec().nodes.find(node => node.id === 'eng')!.children!
    .filter(module => module.id !== 'plm-parts' && module.id !== 'plm-bom');
  expect(modules.map(module => module.id)).toEqual(['plm-cad', 'plm-ecn', 'eng-prototypes', 'eng-certs', 'eng-reuse']);
  expect(modules.map(module => module.children!.map(group => [group.id, group.children!.map(node => node.id)]))).toEqual([
    [
      ['plm-cad-browse-3d', ['cad-vault-browse', 'cad-3d-viewer-markup', 'cad-2d-ecad-diff']],
      ['plm-cad-version-review', ['cad-immutable-version', 'cad-git-merge-signoff', 'cad-drawing-package-stamp']],
      ['plm-cad-release-bridge', ['cad-watermark-release-pkg', 'cad-ecad-bridge-export', 'cad-desktop-bidirectional-sync']],
      ['plm-cad-ai-review', ['cad-ai-dfm-moldflow', 'cad-ai-manual-datasheet']],
    ],
    [
      ['plm-ecn-ecr-workflow', ['ecn-ecr-intake-convert', 'ecn-ccb-signoff-notify']],
      ['plm-ecn-impact-analysis', ['ecn-multilevel-impact']],
      ['plm-ecn-disposition-replace', ['ecn-four-quadrant-disposition', 'ecn-cross-product-mass-replace']],
    ],
    [
      ['eng-proto-pilot-rma', ['proto-pilot-yield-trend', 'proto-rma-feedback-loop', 'proto-doc-template-number']],
      ['eng-proto-dfmea-lab', ['proto-dfmea-task-loop', 'proto-lab-metric-compare']],
      ['eng-proto-mfg-sop', ['proto-ai-mfg-sop']],
    ],
    [
      ['eng-certs-compliance-alert', ['certs-bulk-import-precheck', 'certs-expiry-alert-board']],
      ['eng-certs-avl-global', ['certs-avl-concurrent-merge', 'certs-ai-global-compliance']],
      ['eng-certs-quality-boundary', ['certs-dvt-8d-rtm-trace', 'certs-sap-dryrun-boundary']],
    ],
    [
      ['eng-reuse-shelf-techtree', ['reuse-cbb-shelf-trace', 'reuse-tech-tree-mapping']],
      ['eng-reuse-score-trl', ['reuse-bom-score-snapshot', 'reuse-trl-evidence-gate']],
      ['eng-reuse-req-allocation', ['reuse-ai-req-allocation']],
    ],
  ]);
  const flat = flattenBlueprintTree(modules);
  const leaves = flat.filter(item => item.isLeaf);
  expect(flat.filter(item => item.depth === 1)).toHaveLength(16);
  expect(leaves).toHaveLength(33);
  for (const { node, ancestorIds } of leaves) {
    expect(node.evidenceTier, node.id).toBe(planned.has(node.id) ? 'L0' : 'L1');
    expect(node.benchmarks!.map(item => item.era)).toEqual(['gen1', 'gen3', 'gen3']);
    expect(node.benchmarks!.every(item => !/Linear|Aha!/i.test(item.product + item.summary)), node.id).toBe(true);
    expect(node.entryCoverage!.page).not.toBe('仅通过 MCP 调用');
    expect(LIVE_L2_EVIDENCES[node.id]).toBeUndefined();
    for (const tool of toolCases[ancestorIds[0]]) {
      if (!node.contract!.userEntrypoints.includes(tool.name)) continue;
      expect(node.evidences, tool.name).toContainEqual(expect.objectContaining({
        kind: 'unit', artifactRef: tool.test, summary: expect.stringContaining(tool.behavior),
      }));
    }
  }
  expect(leaves.filter(({ node }) => node.entryCoverage!.mcp !== '不适用')
    .map(({ node }) => [node.id, node.entryCoverage!.mcp])).toEqual([
    ['cad-vault-browse', 'plm_vault_files_list'],
    ['ecn-ecr-intake-convert', 'plm_changes_list, plm_ecr_draft_create, eng_ecn_list'],
    ['proto-pilot-yield-trend', 'plm_prototypes_list'],
    ['proto-rma-feedback-loop', 'plm_pilot_rma_log'],
    ['certs-avl-concurrent-merge', 'plm_certs_avl_list'],
    ['reuse-cbb-shelf-trace', 'plm_reuse_list'],
  ]);
  const [batch4a, batch4b] = ENGINEERING_LIVE_HISTORY;
  expect(batch4a).toMatchObject({ artifactRef: 'live-verify-plm-4a-20261222', verifiedAt: '2026-12-22' });
  expect(batch4b).toMatchObject({ artifactRef: 'live-verify-plm-4b-20261222', verifiedAt: '2026-12-22' });
  expect(Object.values(batch4a.summaries).flat()).toHaveLength(2);
  expect(Object.values(batch4b.summaries).flat()).toHaveLength(10);
  for (const batch of ENGINEERING_LIVE_HISTORY) {
    for (const [id, checks] of Object.entries(batch.summaries)) {
      expect(leaves.find(({ node }) => node.id === id)?.node.evidenceTier, id).toBe('L1');
      expect(LIVE_L2_EVIDENCES[id]).toBeUndefined();
      for (const summary of checks) expect(summary).toContain(batch.verifiedAt);
    }
  }
});

it('keeps the platform hierarchy, secondary entries and benchmark slots stable for overlays', () => {
  const modules = buildRdBlueprintSpec().nodes.find(node => node.id === 'platform')!.children!;
  expect(modules.map(module => module.children!.map(group => [group.id, group.children!.map(node => node.id)]))).toEqual([
    [
      ['access-role-governance', ['access-member-role-assign']],
      ['access-allowlist-entry', ['access-trial-allowlist']],
      ['access-personal-mcp', ['access-mcp-catalog-auth', 'access-mcp-key-quota']],
    ],
    [
      ['admin-config-versioning', ['admin-ledger-columns-config', 'admin-dict-version-rollback']],
      ['admin-ops-governance', ['admin-sunset-readiness', 'admin-signoff-escalation']],
      ['admin-security-audit', ['admin-dlp-security-posture', 'admin-audit-ledger-export']],
    ],
    [
      ['blueprint-shell-mount', ['blueprint-shell-auto-mount']],
      ['blueprint-route-compat', ['blueprint-legacy-route-compat']],
      ['blueprint-acl-governance', ['blueprint-independent-acl']],
    ],
    [
      ['ai-orchestration-area-capture', ['ai-orchestration-capture', 'ai-orchestration-decompose']],
      ['ai-orchestration-area-templates', ['ai-orchestration-templates', 'ai-orchestration-prefill', 'ai-orchestration-drift']],
      ['ai-orchestration-area-blind', ['ai-orchestration-blind', 'ai-orchestration-feedback']],
      ['ai-orchestration-area-assistant', [
        'ai-orchestration-assistant', 'ai-orchestration-runner', 'ai-orchestration-hooks',
        'ai-orchestration-approval', 'ai-orchestration-cancel',
      ]],
    ],
  ]);
  const flat = flattenBlueprintTree(modules);
  const leaves = flat.filter(item => item.isLeaf);
  expect(flat.filter(item => item.depth === 1)).toHaveLength(13);
  expect(leaves).toHaveLength(25);
  expect(leaves.filter(({ node }) => node.evidenceTier === 'L1')).toHaveLength(13);
  expect(leaves.filter(({ node }) => node.status === 'planned')).toHaveLength(12);
  for (const { node } of leaves) {
    expect(node.evidenceTier, node.id).toBe(planned.has(node.id) ? 'L0' : 'L1');
    expect(node.benchmarks!.map(item => item.era)).toEqual(['gen1', 'gen3', 'gen3']);
    expect(LIVE_L2_EVIDENCES[node.id]).toBeUndefined();
  }
  expect(leaves.filter(({ node }) => node.entryCoverage!.detail !== '不适用')
    .map(({ node }) => [node.id, node.entryCoverage!.detail])).toEqual([
    ['access-mcp-catalog-auth', '/plm/settings/mcp'],
    ['access-mcp-key-quota', '/plm/settings/mcp'],
    ['blueprint-legacy-route-compat', '/plm/overview'],
  ]);
});

it('retains six historical platform checks without promoting new actions to live coverage', () => {
  const [rollback, batchOne] = PLATFORM_LIVE_HISTORY;
  expect(rollback).toMatchObject({
    artifactRef: 'live-verify-platform-5-20261222', verifiedAt: '2026-12-22', title: '产品台配置回滚三画像验收',
  });
  expect(Object.keys(rollback.summaries)).toEqual(['admin-dict-version-rollback']);
  expect(rollback.summaries['admin-dict-version-rollback']).toMatch(/projects.*v0.*v1.*回滚.*v2.*逐字段.*57.*58/);
  expect(batchOne).toMatchObject({
    artifactRef: 'live-verify-b1-20261223', verifiedAt: '2026-12-23', title: '三画像真机实驱与 2× 实拍验收',
  });
  expect(Object.keys(batchOne.summaries)).toEqual([
    'access-member-role-assign', 'access-mcp-key-quota', 'admin-cache', 'admin-paging', 'blueprint-shell-auto-mount',
  ]);
  for (const batch of PLATFORM_LIVE_HISTORY) {
    for (const [id, summary] of Object.entries(batch.summaries)) {
      expect(summary).toContain(batch.verifiedAt);
      expect(LIVE_L2_EVIDENCES[id]).toBeUndefined();
    }
  }
});

const b1DefectsRemainingL1 = [
  'admin-dlp-security-posture',
  'portfolio-commercial-gaps',
  'access-member-role-assign',
  'access-mcp-catalog-auth',
];

const planningLiveOpen = [
  'insights-action-engine',
  'portfolio-commercial-gaps',
];

const projectsBatch3aPartial = [
  'issues-complaint-8d',
];

const projectsBatch3bPartial = [
  'tests-rtm-gap-fill', 'tests-coverage-csv-export', 'reviews-ai-precheck', 'timesheet-quick-daily-log',
];

it('keeps all 167 implemented v7.0 actions at L1 until live re-verification and leaves zero standalone MCP leaves', () => {
  const spec = buildRdBlueprintSpec();
  const leaves = flattenBlueprintTree(spec.nodes).filter(item => item.isLeaf);
  const count = leaves.length;
  expect(count).toBe(206);
  expect(leaves.filter(({ node }) => node.viewForm === '个人 MCP')).toHaveLength(0);
  expect(leaves.filter(({ node }) => node.id.includes('-mcp-') && !node.id.startsWith('access-mcp-'))).toHaveLength(0);
  expect(leaves.filter(({ node }) => node.entryCoverage!.page === '仅通过 MCP 调用')).toHaveLength(0);
  expect(leaves.filter(item => item.node.evidenceTier === 'L2')).toHaveLength(0);
  expect(Object.keys(LIVE_L2_EVIDENCES)).toEqual([]);
  expect(new Set(projectsBatch3bPartial).size).toBe(4);
  for (const [id, file] of [['risks-prob-impact-matrix', 'client-risk-matrix-convert.test.tsx'], ['risks-convert-to-task', 'server-risk-matrix-convert.test.ts']]) {
    expect(leaves.find(({ node }) => node.id === id)?.node).toMatchObject({
      status: 'done', evidenceTier: 'L1', coveredPaths: expect.arrayContaining(['plugins/plm/tests/' + file]),
    });
  }
  expect(new Set(leaves.filter(({ node }) => node.status === 'planned').map(({ node }) => node.id))).toEqual(planned);
  for (const openId of [
    ...planningLiveOpen, ...b1DefectsRemainingL1, ...projectsBatch3aPartial, ...projectsBatch3bPartial,
  ]) {
    const openNode = leaves.find(({ node }) => node.id === openId)?.node;
    expect(openNode, openId).toBeDefined();
    expect(openNode!.evidenceTier, openId).toBe('L1');
    expect(evaluateLeafGateStatus(openNode!, { strictPstackGate: true }), openId).toMatchObject({
      effectiveStatus: 'needs_evidence', verificationStatus: 'unit_only', downgraded: true,
    });
  }
  for (const { node } of leaves) {
    const gate = evaluateLeafGateStatus(node, { strictPstackGate: true });
    expect(node.verifiedCommit).toBeUndefined();
    expect(node.coveredPaths!.length).toBeGreaterThan(0);
    for (const path of node.coveredPaths!) {
      expect(path).toMatch(/^plugins\/plm\/(src|tests)\//);
      expect(existsSync(new URL('../../../' + path, import.meta.url)), path).toBe(true);
    }
    for (const key of ['page', 'drawer', 'detail', 'mcp', 'sync'] as const) {
      expect(node.entryCoverage?.[key]?.trim(), node.id).toBeTruthy();
    }
    expect(node.personaMatrix!.map(row => row.persona)).toEqual(['admin', 'member', 'readonly']);
    for (const row of node.personaMatrix!) {
      expect(row.expected.trim()).toBeTruthy();
      expect(row.passed).toBeUndefined();
      expect(row.actual).toBeUndefined();
    }
    if (planned.has(node.id)) {
      expect(node.evidenceTier).toBe('L0');
      expect(gate, node.title).toMatchObject({ effectiveStatus: 'planned', hasEvidence: false });
      continue;
    }
    expect(node.evidenceTier).toBe('L1');
    expect(gate, node.title).toMatchObject({
      claimedStatus: 'done', completedContractSections: 4, hasEvidence: true, effectiveStatus: 'needs_evidence',
      verificationStatus: 'unit_only', downgraded: true,
    });
    for (const evidence of node.evidences!) {
      expect(evidence.kind).toBe('unit');
      expect(node.coveredPaths).toContain('plugins/plm/tests/' + evidence.artifactRef);
      expect(evidence.artifactRef).toMatch(/^[a-z0-9-]+\.test\.tsx?$/);
      expect(existsSync(new URL(evidence.artifactRef!, import.meta.url)), evidence.artifactRef).toBe(true);
    }
  }
  const metrics = summarizeBlueprintMetrics(spec.nodes, { strictPstackGate: true });
  expect(metrics).toMatchObject({
    totalLeaves: count, completeContractCount: count, planned: planned.size,
    closedWithEvidence: 0, l2RealDriverCount: 0, l3InvariantCount: 0, needsEvidence: 167,
  });
  expect(metrics.l1UnitOnlyCount).toBe(167);
  const registry = createBlueprintRegistry();
  registry.register(spec);
  expect(registry.listSummaries()).toEqual([expect.objectContaining({
    moduleCount: 5, architectureBlocksCount: 6, leafCount: count, contractsCount: count,
    verifiedCount: 0, needsEvidenceCount: 167, tabCompliantModules: count,
  })]);
});
