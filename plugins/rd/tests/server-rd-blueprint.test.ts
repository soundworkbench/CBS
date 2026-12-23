import { existsSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import {
  evaluateLeafGateStatus, evaluateViewAndTabsCompliance, flattenBlueprintTree, summarizeBlueprintMetrics,
} from '../../../packages/workbench-kit/src/blueprint/gate';
import { createBlueprintRegistry } from '../../workbench-shell/src/shared/blueprint';
import { buildRdBlueprintSpec } from '../src/server/blueprint/rd-blueprint-spec';
import { feature, foldMcp, portfolio } from '../src/server/blueprint/features';
import { MCP_DOMAIN_COVERAGE_MANIFEST } from '../src/server/mcp/coverage';
import { MCP_TOOLS } from '../src/server/mcp/tools';
import { buildRdShellDomain } from '../src/shared/shell-domain';

vi.mock('@nocobase/database', () => ({ defineCollection: (value: unknown) => value }));
vi.mock('@nocobase/server', () => ({ Plugin: class {} }));

const planned = new Set([
  'plan-pre-research-handoff', 'plm-parts-domestic', 'plm-cad-desktop',
  'insights-ai-intelligence', 'plan-business-case-ai-charter', 'plan-business-case-ai-baff', 'plan-pre-research-ai-feasibility',
  'biz-growth-ai-presales', 'biz-growth-ai-localization', 'biz-growth-ai-launch',
  'projects-ai-flow', 'projects-ai-dossier', 'tasks-ai-ripple', 'issues-ai-root-cause', 'issues-ai-feedback',
  'tests-ai-rtm', 'reviews-ai-commercial', 'reviews-ai-technical', 'reviews-ai-final',
  'plm-parts-ai-hardware', 'plm-bom-ai-interfaces', 'plm-cad-ai-dfm', 'plm-cad-ai-manuals',
  'eng-prototypes-ai-sop', 'eng-certs-ai-compliance', 'eng-reuse-ai-allocation',
  'ai-orchestration-assistant', 'ai-orchestration-runner', 'ai-orchestration-templates', 'ai-orchestration-hooks',
  'ai-orchestration-capture', 'ai-orchestration-decompose', 'ai-orchestration-prefill', 'ai-orchestration-drift',
  'ai-orchestration-blind', 'ai-orchestration-feedback', 'ai-orchestration-approval', 'ai-orchestration-cancel',
]);

it('aligns all 27 modules with the owner menu and platform and keeps every view compliant', () => {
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
  expect(flat.filter(item => item.depth === 1)).toHaveLength(27);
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

const foldedEvidenceIds: Record<string, string> = {
  'biz-overview-summary': 'biz-overview-mcp-biz_overview_summary',
  'biz-products-filter': 'biz-products-mcp-product_catalog_list',
  'biz-products-links': 'biz-products-mcp-product_detail_get',
  'biz-products-versions': 'biz-products-mcp-product_versions_list',
  'biz-products-edit': 'biz-products-mcp-product_update',
  'biz-products-release': 'biz-products-mcp-product_version_upsert',
  'biz-growth-plans': 'biz-growth-mcp-gtm_launches_list',
};

it('shows 29 business actions with page and tool access in the same tree', () => {
  const biz = buildRdBlueprintSpec().nodes.find(node => node.id === 'biz')!;
  const flat = flattenBlueprintTree([biz]);
  const leaves = flat.filter(item => item.isLeaf);
  expect(leaves).toHaveLength(29);
  expect(new Set(leaves.map(({ node }) => node.title)).size).toBe(29);
  expect(biz.children!.map(module => [module.id, leaves.filter(item => item.ancestorIds[1] === module.id).length]))
    .toEqual([['biz-overview', 9], ['biz-products', 10], ['biz-growth', 10]]);
  for (const { node } of flat) {
    expect(node.id).not.toContain('-mcp');
    expect([node.title, node.viewForm, ...node.tabs!].join(' ')).not.toMatch(/[a-zA-Z_]/);
  }
  const folded = leaves.filter(({ node }) => node.entryCoverage!.mcp !== '不适用');
  expect(folded.map(({ node }) => node.id).sort()).toEqual(Object.keys(foldedEvidenceIds).sort());
  for (const { node, ancestorIds } of folded) {
    const module = biz.children!.find(item => item.id === ancestorIds[1])!;
    const page = '/plm/' + module.id.replace('-', '/');
    expect(node.entryCoverage!.page).toBe(page);
    expect(node.contract!.userEntrypoints).toContain(module.title + ' · ' + page);
    expect(node.tabs).toEqual(module.tabs);
    expect(node.viewForm).toBe(module.viewForm);
    expect(node.coveredPaths).toEqual(expect.arrayContaining([
      expect.stringMatching(/^plugins\/rd\/src\/client\//), expect.stringMatching(/^plugins\/rd\/src\/server\/mcp\/tools\//),
    ]));
    expect(foldedEvidenceIds[node.id]).toBe(module.id + '-mcp-' + node.entryCoverage!.mcp);
  }
  expect(leaves.filter(({ node }) => node.evidenceTier === 'L1').map(({ node }) => node.id).sort()).toEqual([
    'biz-growth-performance', 'biz-growth-profit', 'biz-overview-actions', 'biz-overview-hours', 'biz-products-projects',
  ]);
});

it('rejects duplicate or out-of-module bindings and keeps other tools available', () => {
  const build = (names: string[]) => feature('biz-products', '产品目录', '清单', [], 'client/product-hub/ProductsDirectoryView.tsx',
    { 资料: names.map((_, index) => String(index)) },
    ...names.map((name, index) => foldMcp(String(index), '修改资料', name, portfolio('甲', '乙', '丙'))));
  expect(() => build(['gtm_launches_list'])).toThrow(/Unknown or duplicate/);
  expect(() => build(['product_update', 'product_update'])).toThrow(/Unknown or duplicate/);
  const tools = build(['product_update']).children!.find(node => node.id === 'biz-products-area-mcp')!.children!;
  expect(tools).toHaveLength(4);
  expect(tools.map(node => node.entryCoverage!.mcp)).not.toContain('product_update');
});

it('maps every registered tool once under its business module with the correct write boundary', () => {
  const leaves = flattenBlueprintTree(buildRdBlueprintSpec().nodes).filter(item => item.isLeaf);
  const bound = leaves.filter(({ node }) => node.entryCoverage?.mcp !== '不适用');
  expect(bound).toHaveLength(62);
  expect(bound.map(({ node }) => node.entryCoverage!.mcp).sort()).toEqual(MCP_TOOLS.map(t => t.name).sort());
  const ownerOnlyCount = MCP_TOOLS.filter(t => t.ownerOnly).length;
  const regularCount = MCP_TOOLS.length - ownerOnlyCount;
  expect(ownerOnlyCount).toBe(4);
  expect(regularCount).toBe(58);
  expect(bound.filter(({ node }) => node.entryCoverage!.mcp!.startsWith('rd_pre_research_'))).toHaveLength(4);
  const accessMcpLeaf = leaves.find(({ node }) => node.id === 'access-mcp')?.node;
  expect(accessMcpLeaf?.contract?.observableBehaviors?.[0]).toContain(`${regularCount} 项常规工具与 ${ownerOnlyCount} 项负责人专属的预研工具`);
  for (const [domain, names] of Object.entries(MCP_DOMAIN_COVERAGE_MANIFEST.domains)) {
    const id = domain === 'pre-research' ? 'plan-pre-research' : domain;
    const actions = bound.filter(item => item.ancestorIds[1] === id);
    expect(actions.map(({ node }) => node.entryCoverage!.mcp).sort(), id).toEqual([...names].sort());
    for (const { node } of actions) {
      const name = node.entryCoverage!.mcp!;
      expect(node.contract!.userEntrypoints).toContain(name);
      if (!/^(ipd|plm|rd)_/.test(name)) expect(node.contract!.userEntrypoints).toContain('rd_' + name);
      const tool = MCP_TOOLS.find(t => t.name === name)!;
      const readonly = node.personaMatrix!.find(row => row.persona === 'readonly')!;
      expect(readonly.expected.includes('拒绝调用'), name).toBe(tool.actionKind === 'write');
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

const growthL2Passed = new Set([
  'biz-overview-trend', 'biz-overview-actuals', 'biz-overview-retry',
  'biz-overview-check', 'biz-overview-funnel', 'biz-overview-gaps',
  'biz-overview-mcp-biz_overview_summary',
  'biz-products-tree', 'biz-products-image', 'biz-products-check', 'biz-products-detail',
  'biz-products-mcp-product_catalog_list', 'biz-products-mcp-product_detail_get',
  'biz-products-mcp-product_versions_list', 'biz-products-mcp-product_update',
  'biz-growth-check', 'biz-growth-cards', 'biz-growth-kit', 'biz-growth-review',
  'biz-growth-mcp-gtm_launches_list',
]);

const planningL2Passed = new Set([
  'insights-check', 'insights-reconcile',
  'insights-mcp-insight_actions_list', 'insights-mcp-insight_idea_create',
  'plan-portfolio-score', 'plan-portfolio-drill', 'plan-portfolio-mcp-portfolio_matrix_list',
  'plan-roadmap-cycles', 'plan-roadmap-mcp-roadmap_list',
  'plan-business-case-check', 'plan-business-case-freeze', 'plan-business-case-variance',
  'plan-business-case-mcp-biz_cases_list', 'plan-business-case-mcp-biz_case_get', 'plan-business-case-mcp-biz_plr_list',
]);

const projectsBatch3aL2Passed = new Set([
  'projects-views', 'projects-weekly',
  'tasks-cycle', 'tasks-unscheduled', 'tasks-tree', 'tasks-check', 'tasks-gantt',
  'risks-check', 'risks-version', 'risks-matrix', 'risks-convert',
  'issues-ecr', 'issues-unified', 'issues-check',
  'projects-mcp-ipd_projects_list', 'projects-mcp-ipd_project_detail', 'projects-mcp-ipd_node_update',
  'projects-mcp-ipd_deliverables_list', 'projects-mcp-ipd_deliverable_upsert',
  'projects-mcp-ipd_project_context_get', 'projects-mcp-ipd_project_context_upsert',
  'projects-mcp-ipd_node_skills_list', 'projects-mcp-ipd_node_skill_upsert',
  'projects-mcp-ipd_node_task_pack_get', 'projects-mcp-ipd_events_poll', 'projects-mcp-ipd_event_ack',
  'tasks-mcp-ipd_tasks_list', 'tasks-mcp-ipd_task_create',
  'tasks-mcp-ipd_requirements_list', 'tasks-mcp-ipd_requirement_upsert',
  'risks-mcp-ipd_risks_list', 'risks-mcp-ipd_risk_upsert',
  'issues-mcp-ipd_issues_list', 'issues-mcp-ipd_issue_create', 'issues-mcp-ipd_issue_transition',
]);

const projectsBatch3bL2Passed = new Set([
  'tests-check', 'schedule-capacity', 'schedule-check', 'schedule-baseline', 'timesheet-check',
  'tests-mcp-test_plans_list', 'reviews-mcp-ipd_reviews_list', 'schedule-mcp-schedule_capacity_list',
]);

const plmBatch4aL2Passed = new Set([
  'plm-cad-revision', 'plm-cad-mcp-plm_vault_files_list',
]);

const plmBatch4aPartial = [
  'plm-parts-check', 'plm-parts-dedup', 'plm-parts-mcp-eng_materials_search', 'plm-parts-mcp-plm_parts_search',
  'plm-bom-explode', 'plm-bom-check', 'plm-bom-substitute', 'plm-bom-mcp-eng_bom_get', 'plm-bom-mcp-plm_ebom_query',
  'plm-cad-views', 'plm-cad-release',
];

const plmBatch4aFailed = ['plm-parts-cleanse', 'plm-bom-redline'];

const plmBatch4bL2Passed = new Set([
  'plm-ecn-check', 'eng-prototypes-failure', 'eng-prototypes-metrics', 'eng-reuse-check',
  'plm-ecn-mcp-eng_ecn_list', 'plm-ecn-mcp-plm_changes_list', 'plm-ecn-mcp-plm_ecr_draft_create',
  'eng-prototypes-mcp-plm_prototypes_list', 'eng-prototypes-mcp-plm_pilot_rma_log', 'eng-certs-mcp-plm_certs_avl_list',
]);

const plmBatch4bPartial = [
  'plm-ecn-impact', 'plm-ecn-notify', 'eng-certs-check', 'eng-certs-expiry', 'eng-certs-alternate',
  'eng-reuse-shelf', 'eng-reuse-score', 'eng-reuse-mcp-plm_reuse_list',
];
const plmBatch4bFailed = ['eng-prototypes-check'];

const b1Live20261223Passed = new Set([
  'biz-products-mcp-product_version_upsert',
  'plan-roadmap-check',
  'plan-roadmap-milestones',
  'plan-pre-research-check',
  'plan-pre-research-original',
  'plan-pre-research-reader',
  'plan-pre-research-categories',
  'plan-pre-research-mcp-rd_pre_research_list_topics',
  'plan-pre-research-mcp-rd_pre_research_list_documents',
  'plan-pre-research-mcp-rd_pre_research_get_document',
  'plan-pre-research-mcp-rd_pre_research_upsert_record',
  'access-check',
  'access-limits',
  'admin-cache',
  'admin-paging',
  'blueprint-mount',
]);

const b1PreResearchControlledIds = new Set([
  'plan-pre-research-check',
  'plan-pre-research-original',
  'plan-pre-research-reader',
  'plan-pre-research-categories',
  'plan-pre-research-mcp-rd_pre_research_list_topics',
  'plan-pre-research-mcp-rd_pre_research_list_documents',
  'plan-pre-research-mcp-rd_pre_research_get_document',
  'plan-pre-research-mcp-rd_pre_research_upsert_record',
]);

const b2Live20261223Passed = new Set([
  'projects-check',
  'projects-mcp-ipd_project_update',
  'tasks-readonly',
  'tasks-mcp-ipd_task_update',
  'tests-library',
  'tests-retest',
  'tests-requirement',
  'tests-mcp-test_run_record',
  'reviews-artifacts',
  'reviews-check',
  'reviews-mcp-ipd_review_criteria_get',
  'schedule-budget',
  'timesheet-isolation',
  'timesheet-mcp-ipd_timesheet_list',
  'timesheet-mcp-ipd_timesheet_log',
]);

const b1DefectsRemainingL1 = [
  'admin-audit',
  'plan-portfolio-check',
  'access-identity',
  'access-mcp',
];

const planningLiveOpen = [
  'insights-signals',
  'plan-portfolio-check',
];

const projectsBatch3aPartial = [
  'issues-complaint',
];

const projectsBatch3bPartial = [
  'tests-rtm', 'tests-coverage', 'tests-export',
  'tests-mcp-ipd_rtm_and_complaints_get',
  'reviews-precheck', 'reviews-mcp-ipd_review_findings_submit',
  'timesheet-daily',
];

it('closes only the 122 live-verified actions at L2 and keeps partial and failed actions open', () => {
  const spec = buildRdBlueprintSpec();
  const leaves = flattenBlueprintTree(spec.nodes).filter(item => item.isLeaf);
  const count = leaves.length;
  expect(count).toBe(204);
  expect(growthL2Passed.size).toBe(20);
  expect(planningL2Passed.size).toBe(15);
  expect(projectsBatch3aL2Passed.size).toBe(35);
  expect(projectsBatch3bL2Passed.size).toBe(8);
  expect(new Set(projectsBatch3bPartial).size).toBe(7);
  expect(plmBatch4aL2Passed.size).toBe(2);
  expect(new Set(plmBatch4aPartial).size).toBe(11);
  expect(plmBatch4bL2Passed.size).toBe(10);
  expect(new Set(plmBatch4bPartial).size).toBe(8);
  expect(b1Live20261223Passed.size).toBe(16);
  expect(b2Live20261223Passed.size).toBe(15);
  const allL2Passed = new Map<string, string>();
  for (const [ids, artifactRef] of [
    [growthL2Passed, 'live-verify-growth-20261222'],
    [planningL2Passed, 'live-verify-planning-20261222'],
    [projectsBatch3aL2Passed, 'live-verify-projects-3a-20261222'],
    [projectsBatch3bL2Passed, 'live-verify-projects-3b-20261222'],
    [plmBatch4aL2Passed, 'live-verify-plm-4a-20261222'],
    [plmBatch4bL2Passed, 'live-verify-plm-4b-20261222'],
    [b1Live20261223Passed, 'live-verify-b1-20261223'],
    [b2Live20261223Passed, 'live-verify-b2-20261223'],
  ] as const) {
    for (const id of ids) allL2Passed.set(id, artifactRef);
  }
  allL2Passed.set('admin-check', 'live-verify-platform-5-20261222');
  expect(allL2Passed.size).toBe(122);
  for (const [id, file] of [['risks-matrix', 'client-risk-matrix-convert.test.tsx'], ['risks-convert', 'server-risk-matrix-convert.test.ts']]) {
    expect(leaves.find(({ node }) => node.id === id)?.node).toMatchObject({
      status: 'done', evidenceTier: 'L2', coveredPaths: expect.arrayContaining(['plugins/rd/tests/' + file]),
    });
  }
  expect(new Set(leaves.filter(({ node }) => node.status === 'planned').map(({ node }) => node.id))).toEqual(planned);
  for (const openId of [
    ...planningLiveOpen, ...b1DefectsRemainingL1, ...projectsBatch3aPartial, ...projectsBatch3bPartial,
    ...plmBatch4aPartial, ...plmBatch4aFailed, ...plmBatch4bPartial, ...plmBatch4bFailed,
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
      expect(path).toMatch(/^plugins\/rd\/(src|tests)\//);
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
    if (node.evidenceTier === 'L0') {
      expect(node.entryCoverage!.mcp).not.toBe('不适用');
      expect(gate).toMatchObject({ claimedStatus: 'done', effectiveStatus: 'needs_evidence', hasEvidence: false });
      continue;
    }
    const evidenceId = foldedEvidenceIds[node.id] ?? node.id;
    const expectedArtifactRef = allL2Passed.get(evidenceId);
    if (expectedArtifactRef) {
      expect(node.evidenceTier).toBe('L2');
      expect(gate, node.title).toMatchObject({
        claimedStatus: 'done', completedContractSections: 4, hasEvidence: true, effectiveStatus: 'closed',
        verificationStatus: 'closed', downgraded: false,
      });
      const unitEvidences = node.evidences!.filter(ev => ev.kind === 'unit');
      const e2eEvidences = node.evidences!.filter(ev => ev.kind === 'e2e');
      expect(unitEvidences.length, node.id).toBeGreaterThan(0);
      expect(e2eEvidences, node.id).toEqual([expect.objectContaining({
        id: `${evidenceId}-live-l2`,
        kind: 'e2e',
        title: node.id === 'admin-check' ? '产品台配置回滚三画像验收'
          : plmBatch4aL2Passed.has(node.id) ? '受控图档三画像实驱验收'
          : plmBatch4bL2Passed.has(node.id) ? '工程变更、试制、合规与复用三画像验收' : '三画像真机实驱与 2× 实拍验收',
        verifiedAt: b1Live20261223Passed.has(evidenceId) || b2Live20261223Passed.has(evidenceId) ? '2026-12-23' : '2026-12-22',
        artifactRef: expectedArtifactRef,
      })]);
      expect(e2eEvidences[0].summary?.trim(), node.id).toBeTruthy();
      if (b1PreResearchControlledIds.has(node.id)) {
        expect(e2eEvidences[0].summary, node.id).toContain(
          '13400 容器内同版源码+实库+真实原件读取器+合成负责人受控实驱，站点 4 类非负责人均 403/无入口',
        );
      }
      if (node.id === 'admin-check') {
        expect(e2eEvidences[0].summary).toMatch(/projects.*v0.*v1.*回滚.*v2.*逐字段.*57.*58/);
      }
      for (const evidence of unitEvidences) {
        expect(node.coveredPaths).toContain('plugins/rd/tests/' + evidence.artifactRef);
        expect(evidence.artifactRef).toMatch(/^[a-z0-9-]+\.test\.tsx?$/);
        expect(existsSync(new URL(evidence.artifactRef!, import.meta.url)), evidence.artifactRef).toBe(true);
      }
      continue;
    }
    expect(node.evidenceTier).toBe('L1');
    expect(gate, node.title).toMatchObject({
      claimedStatus: 'done', completedContractSections: 4, hasEvidence: true, effectiveStatus: 'needs_evidence',
      verificationStatus: 'unit_only', downgraded: true,
    });
    for (const evidence of node.evidences!) {
      expect(evidence.kind).toBe('unit');
      expect(node.coveredPaths).toContain('plugins/rd/tests/' + evidence.artifactRef);
      expect(evidence.artifactRef).toMatch(/^[a-z0-9-]+\.test\.tsx?$/);
      expect(existsSync(new URL(evidence.artifactRef!, import.meta.url)), evidence.artifactRef).toBe(true);
    }
  }
  const metrics = summarizeBlueprintMetrics(spec.nodes, { strictPstackGate: true });
  expect(metrics).toMatchObject({
    totalLeaves: count, completeContractCount: count, planned: planned.size,
    closedWithEvidence: 122, l2RealDriverCount: 122, l3InvariantCount: 0, needsEvidence: 44,
  });
  expect(metrics.l1UnitOnlyCount).toBe(44);
  const registry = createBlueprintRegistry();
  registry.register(spec);
  expect(registry.listSummaries()).toEqual([expect.objectContaining({
    moduleCount: 5, architectureBlocksCount: 6, leafCount: count, contractsCount: count,
    verifiedCount: 122, needsEvidenceCount: 44, tabCompliantModules: count,
  })]);
});
