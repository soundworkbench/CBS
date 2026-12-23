import type {
  BlueprintBenchmarkEvidence, BlueprintFeatureNode, BlueprintVerificationEvidence,
} from '@soundworkbench/workbench-kit/blueprint';
import { buildRdShellDomain } from '../../shared/shell-domain';
import { getLiveL2Evidence } from './live-evidences';
import { toolCases, type ToolCase } from './tool-cases';

type TestFile = `${string}.test.ts` | `${string}.test.tsx`;
type Evidence = TestFile | [TestFile, ...TestFile[]] | 'planned' | 'unverified';

export function compare(traditional: string, cloudA: string, cloudB: string) {
  return (legacy: string, first: string, second: string) => [
    { product: traditional, era: 'gen1', summary: legacy },
    { product: cloudA, era: 'gen3', summary: first },
    { product: cloudB, era: 'gen3', summary: second },
  ] as const;
}

export const portfolio = compare('传统投资组合管理系统', '云原生路标平台', '智能产品分析平台');

export function leaf(
  key: string, title: string, evidence: Evidence,
  behavior: string, steps: string, redline: string,
  comparisons: ReturnType<typeof portfolio>, mcpTools?: readonly string[],
) {
  return { key, title, evidence, behavior, steps, redline, comparisons, mcpTools };
}

type Leaf = ReturnType<typeof leaf>;

export function area(id: string, title: string, ...items: Leaf[]) {
  return { id, title, items };
}

const shell = buildRdShellDomain(true);
const pages = new Map([...shell.menus.flatMap(group => group.children), ...shell.settings]
  .map(link => [link.key, link.path]));
pages.set('access', '/plm/admin');
pages.set('blueprint', '/blueprint/plm');

const secondaryEntries: Record<string, { drawer?: string; detail?: string; sync?: string }> = {
  'overview-data-gaps': { drawer: '指标缺口详情' },
  'products-three-source-recon': { detail: '产品目录对账差异', sync: '三源对账重算' },
  'products-detail-engineering': { detail: '产品详情' },
  'products-detail-commercial': { detail: '产品详情' },
  'insights-three-source-diff': { detail: '产品目录对账差异', sync: '三源对账重算' },
  'portfolio-bubble-drilldown': { detail: '组合气泡 → 产品详情' },
  'pr-feasibility-viewer': { detail: '课题详情 → 主报告' },
  'pr-structured-reader': { detail: '文档阅读页' },
  'pr-revoke-instant-clear': { drawer: '资料预览' },
  'pr-verified-download': { drawer: '资料预览', detail: '文档阅读页' },
  'projects-four-view-ledger': { detail: '项目详情' },
  'projects-detail-cockpit': { detail: '项目详情' },
  'tasks-gantt-schedule': { drawer: '任务编辑' },
  'tasks-ai-change-ripple': { sync: '规划中 · 变更影响增量刷新' },
  'risks-ledger-mitigation': { sync: '上游风险只读字段与版本核验' },
  'risks-prob-impact-matrix': { drawer: '风险评估', sync: '本地概率和影响程度保留' },
  'risks-convert-to-task': { drawer: '风险详情与处置任务', sync: '同项目回链保护' },
  'issues-complaint-8d': { sync: '客诉优先级更新' },
  'issues-ai-criteria-feedback': { sync: '规划中 · 评审要素与模板自检项同步' },
  'tests-suite-batch-plan': { drawer: '用例详情' },
  'tests-step-execution': { drawer: '计划执行' },
  'timesheet-quick-daily-log': { drawer: '工时编辑' },
  'parts-fullscreen-detail': { drawer: '候选器件', detail: '物料全屏详情' },
  'plm-cad-desktop': { sync: '规划中 · CAD 桌面双向同步' },
  'eng-certs-expiry': { sync: '认证有效期同步' },
  'eng-reuse-shelf': { detail: '组件详情 → 工程清单' },
  'access-mcp-catalog-auth': { detail: '/plm/settings/mcp' },
  'access-mcp-key-quota': { detail: '/plm/settings/mcp' },
  'blueprint-legacy-route-compat': { detail: '/plm/overview' },
  'ai-orchestration-hooks': { sync: '规划中 · 签核与变更事件' },
};

function personas(module: string, action: string, tools: ToolCase[]) {
  const owner = module === 'plan-pre-research' || tools.some(tool => tool.ownerOnly);
  const writes = tools.filter(tool => tool.write).map(tool => tool.name);
  const boundary = owner ? '仅限预研负责人，撤权后立即拒绝'
    : module === 'timesheet' && tools.length ? '仅限本人记录'
    : module === 'plan-business-case' ? '查看测算金额须有财务查看权'
    : module === 'biz-products' && writes.length ? '写入须有产品主档写权限'
    : module === 'access' || module === 'admin' ? '管理操作须单独授权'
    : module === 'blueprint' ? '须有蓝图查看权'
    : module === 'ai-orchestration' ? '仅限获授权节点，最终签核归真人'
    : '限已授权的业务范围，切换身份后重新核权';
  return [
    { persona: 'admin', label: '管理员', expected: `核验「${action}」的权限边界，${boundary}。` },
    { persona: 'member', label: '普通成员', expected: `${boundary}，未获「${action}」所需权限时拒绝操作。` },
    { persona: 'readonly', label: '只读角色', expected: writes.length ? `${boundary}，只读时拒绝调用 ${writes.join('、')}，业务数据不变。`
      : `${boundary}，仅可查看获准内容，禁止写入和签核。` },
  ];
}

const integration = compare('传统业务接口目录', '云端协作平台', '智能工具编排平台');

export function feature(
  id: string, title: string, viewForm: string, tabs: string[], source: string,
  areas: Record<string, string[]> | ReturnType<typeof area>[], ...items: Leaf[]
): BlueprintFeatureNode {
  const unassigned = new Map(toolCases[id]?.map(tool => [tool.name, tool]));

  function atom(item: Leaf, standalone?: ToolCase): BlueprintFeatureNode {
    const { key: leafId, title: action, evidence, behavior, steps, redline, comparisons, mcpTools = [] } = item;
    const tools = standalone ? [standalone] : mcpTools.map(name => {
      const tool = unassigned.get(name);
      if (!tool) throw new Error(`Unknown or duplicate blueprint tool ${name} in ${id}`);
      unassigned.delete(name);
      return tool;
    });
    const planned = evidence === 'planned';
    const tests = evidence === 'planned' || evidence === 'unverified' ? [] : Array.isArray(evidence) ? [...evidence] : [evidence];
    // 规划项可追溯已有工具的测试路径，但工具单测不算整项业务的验收证据。
    for (const tool of tools) {
      if (tool.test && !tests.includes(tool.test)) tests.push(tool.test);
    }
    const page = planned ? `规划中 · ${title} → ${action}` : pages.get(id);
    const secondary = secondaryEntries[leafId];
    const entryCoverage = {
      page: standalone ? '仅通过 MCP 调用' : page,
      drawer: secondary?.drawer ?? '不适用',
      detail: secondary?.detail ?? '不适用',
      mcp: tools.map(tool => tool.name).join(', ') || '不适用',
      sync: [...new Set([secondary?.sync, ...tools.map(tool => tool.sync)].filter(Boolean))].join('、') || '不适用',
    };
    const userEntrypoints = standalone ? [] : [planned ? page! : `${title} · ${page}`, ...Object.values(secondary ?? {})];
    for (const tool of tools) {
      userEntrypoints.push(tool.name);
      if (!/^(rd|ipd|plm)_/.test(tool.name)) userEntrypoints.push('rd_' + tool.name);
      if (tool.sync) userEntrypoints.push(tool.sync);
    }
    const liveEvidence = planned ? undefined : getLiveL2Evidence(leafId);
    const unitEvidences: BlueprintVerificationEvidence[] = planned ? [] : tests.map((artifactRef, index) => ({
      id: `${leafId}-unit-${index}`, kind: 'unit', title: action + '单测', artifactRef,
      summary: standalone ? artifactRef : tools.filter(tool => tool.test === artifactRef)
        .map(tool => tool.behavior).join('') || behavior,
    }));
    return {
      id: leafId, title: action, viewForm: standalone ? '个人 MCP' : viewForm, tabs: standalone ? [] : [...tabs],
      status: planned ? 'planned' : 'done', evidenceTier: liveEvidence ? 'L2' : (unitEvidences.length ? 'L1' : 'L0'),
      coveredPaths: [
        ...(standalone ? [] : ['plugins/rd/src/' + source]),
        ...new Set(tools.map(tool => `plugins/rd/src/server/mcp/tools/${tool.source}.ts`)),
        ...tests.map(test => 'plugins/rd/tests/' + test),
      ],
      entryCoverage, personaMatrix: personas(id, action, tools),
      contract: {
        observableBehaviors: [behavior], userEntrypoints,
        preconditionsAndSteps: [steps], knownPitfallsAndRedlines: [redline],
      },
      evidences: liveEvidence ? [...unitEvidences, liveEvidence] : unitEvidences,
      benchmarks: comparisons.map((value, index): BlueprintBenchmarkEvidence => ({
        ...value, id: `${leafId}-benchmark-${index}`, caption: `${value.product} · ${action}`,
      })),
    };
  }

  const remaining = new Map(items.map(item => [item.key, item]));
  const groups = Array.isArray(areas) ? areas : Object.entries(areas).map(([label, keys]) =>
    area(`${id}-area-${keys[0]}`, label, ...keys.map(key => {
      const item = remaining.get(key);
      if (!item) throw new Error(`Invalid blueprint action ${id}-${key}`);
      remaining.delete(key);
      return { ...item, key: `${id}-${key}` };
    })));
  if (remaining.size || (!Array.isArray(areas) && items.length !== Object.values(areas).flat().length)) {
    throw new Error(`Unmapped blueprint actions in ${id}`);
  }
  const children: BlueprintFeatureNode[] = groups.map(group => ({
    id: group.id, title: group.title, viewForm, tabs,
    children: group.items.map(item => atom(item)),
  }));
  if (unassigned.size) children.push({
    id: id + '-area-mcp', title: title + ' MCP', viewForm: '个人 MCP', tabs: [],
    children: [...unassigned.values()].map(tool => atom(leaf(
      id + '-mcp-' + tool.name, tool.title, tool.test ?? 'unverified', tool.behavior, tool.steps, tool.redline,
      integration(`接口目录按业务列出「${tool.title}」，本台以 ${tool.name} 独立暴露该动作。`,
        `协作平台按身份开放「${tool.title}」，本台核验调用者后返回业务结果。${tool.behavior}`,
        `智能编排按动作限制工具，${tool.title}需满足以下约束。${tool.redline}`),
    ), tool)),
  });
  return { id, title, viewForm, tabs, children };
}
