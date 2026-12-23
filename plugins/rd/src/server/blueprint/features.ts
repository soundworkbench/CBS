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
  comparisons: ReturnType<typeof portfolio>,
) {
  return { key, title, evidence, behavior, steps, redline, comparisons };
}

export function foldMcp(key: string, title: string, toolName: string, comparisons: ReturnType<typeof portfolio>) {
  return { key, title, toolName, comparisons };
}

const shell = buildRdShellDomain(true);
const pages = new Map([...shell.menus.flatMap(group => group.children), ...shell.settings]
  .map(link => [link.key, link.path]));
pages.set('access', '/plm/admin');
pages.set('blueprint', '/blueprint/plm');

const secondaryEntries: Record<string, { drawer?: string; detail?: string; sync?: string }> = {
  'biz-overview-gaps': { drawer: '指标缺口详情' },
  'biz-products-detail': { detail: '产品详情' },
  'biz-products-links': { drawer: '产品预览', detail: '产品详情' },
  'biz-products-projects': { detail: '产品详情 → 项目', drawer: '绑定项目' },
  'biz-products-versions': { detail: '产品详情 → 版本' },
  'biz-products-release': { detail: '产品详情 → 版本' },
  'insights-reconcile': { detail: '产品目录对账差异', sync: '三源对账重算' },
  'plan-portfolio-drill': { detail: '组合气泡 → 产品详情' },
  'plan-pre-research-report': { detail: '课题详情 → 主报告' },
  'plan-pre-research-reader': { detail: '文档阅读页' },
  'plan-pre-research-revoked': { drawer: '资料预览' },
  'plan-pre-research-original': { drawer: '资料预览', detail: '文档阅读页' },
  'projects-views': { detail: '项目详情' },
  'tasks-gantt': { drawer: '任务编辑' },
  'tasks-ai-ripple': { sync: '规划中 · 变更影响增量刷新' },
  'risks-check': { sync: '上游风险只读字段' },
  'risks-matrix': { drawer: '风险评估', sync: '本地概率和影响程度保留' },
  'risks-convert': { drawer: '风险详情与处置任务', sync: '同项目回链保护' },
  'risks-version': { sync: '同步风险版本核验' },
  'issues-complaint': { sync: '客诉优先级更新' },
  'issues-ai-feedback': { sync: '规划中 · 评审要素与模板自检项同步' },
  'tests-library': { drawer: '用例详情' },
  'tests-check': { drawer: '计划执行' },
  'tests-requirement': { drawer: '计划执行' },
  'timesheet-daily': { drawer: '工时编辑' },
  'plm-parts-dedup': { drawer: '候选器件', detail: '物料全屏详情' },
  'plm-cad-desktop': { sync: '规划中 · CAD 桌面双向同步' },
  'eng-certs-expiry': { sync: '认证有效期同步' },
  'eng-reuse-shelf': { detail: '组件详情 → 工程清单' },
  'access-mcp': { detail: '/plm/settings/mcp' },
  'blueprint-check': { detail: '/plm/overview' },
  'ai-orchestration-hooks': { sync: '规划中 · 签核与变更事件' },
};

function personas(module: string, action: string, tool?: ToolCase) {
  const owner = module === 'plan-pre-research';
  const boundary = owner ? '仅限预研负责人，撤权后立即拒绝'
    : module === 'timesheet' && tool ? '仅限本人记录'
    : module === 'plan-business-case' ? '查看测算金额须有财务查看权'
    : module === 'biz-products' && tool?.write ? '须有产品主档写权限'
    : module === 'access' || module === 'admin' ? '管理操作须单独授权'
    : module === 'blueprint' ? '须有蓝图查看权'
    : module === 'ai-orchestration' ? '仅限获授权节点，最终签核归真人'
    : '限已授权的业务范围，切换身份后重新核权';
  return [
    { persona: 'admin', label: '管理员', expected: `核验「${action}」的权限边界，${boundary}。` },
    { persona: 'member', label: '普通成员', expected: `${boundary}，未获「${action}」所需权限时拒绝操作。` },
    { persona: 'readonly', label: '只读角色', expected: tool?.write ? `${boundary}，只读时拒绝调用 ${tool.name}，业务数据不变。`
      : `${boundary}，仅可查看获准内容，禁止写入和签核。` },
  ];
}

const integration = compare('传统业务接口目录', '云端协作平台', '智能工具编排平台');

export function feature(
  id: string, title: string, viewForm: string, tabs: string[], source: string,
  areas: Record<string, string[]>, ...items: ReturnType<typeof leaf | typeof foldMcp>[]
): BlueprintFeatureNode {
  function atom(item: ReturnType<typeof leaf>, tool?: ToolCase, toolOnly = false): BlueprintFeatureNode {
    const { key, title: action, evidence, behavior, steps, redline, comparisons } = item;
    const leafId = `${id}-${key}`;
    const planned = evidence === 'planned';
    const tests = evidence === 'planned' || evidence === 'unverified' ? [] : Array.isArray(evidence) ? evidence : [evidence];
    const page = planned ? `规划中 · ${title} → ${action}` : pages.get(id);
    const secondary = secondaryEntries[leafId];
    const entryCoverage = {
      page: toolOnly ? '仅通过 MCP 调用' : page,
      drawer: secondary?.drawer ?? '不适用',
      detail: secondary?.detail ?? '不适用',
      mcp: tool?.name ?? '不适用',
      sync: tool?.sync ?? secondary?.sync ?? '不适用',
    };
    const userEntrypoints = toolOnly ? [] : [planned ? page! : `${title} · ${page}`, ...Object.values(secondary ?? {})];
    if (tool) userEntrypoints.push(tool.name);
    if (tool && !/^(rd|ipd|plm)_/.test(tool.name)) userEntrypoints.push('rd_' + tool.name);
    if (tool?.sync) userEntrypoints.push(tool.sync);
    // Keep the original verification record when moving a tool into a business area.
    const evidenceId = tool ? `${id}-mcp-${tool.name}` : leafId;
    const liveEvidence = planned ? undefined : getLiveL2Evidence(evidenceId);
    const unitEvidences: BlueprintVerificationEvidence[] = tests.map((artifactRef, index) => ({
      id: `${leafId}-unit-${index}`, kind: 'unit', title: action + '单测', summary: tool ? artifactRef : behavior, artifactRef,
    }));
    return {
      id: leafId, title: action, viewForm: toolOnly ? '个人 MCP' : viewForm, tabs: toolOnly ? [] : [...tabs],
      status: planned ? 'planned' : 'done', evidenceTier: liveEvidence ? 'L2' : (tests.length ? 'L1' : 'L0'),
      coveredPaths: [
        ...(toolOnly ? [] : ['plugins/rd/src/' + source]),
        ...(tool ? [`plugins/rd/src/server/mcp/tools/${tool.source}.ts`] : []),
        ...tests.map(test => 'plugins/rd/tests/' + test),
      ],
      entryCoverage, personaMatrix: personas(id, action, tool),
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
  const tools = new Map(toolCases[id]?.map(tool => [tool.name, tool]));
  const children: BlueprintFeatureNode[] = Object.entries(areas).map(([label, keys]) => ({
    id: `${id}-area-${keys[0]}`, title: label, viewForm, tabs,
    children: keys.map(key => {
      const item = remaining.get(key);
      if (!item) throw new Error(`Invalid blueprint action ${id}-${key}`);
      remaining.delete(key);
      if ('toolName' in item) {
        const tool = tools.get(item.toolName);
        if (!tool) throw new Error(`Unknown or duplicate blueprint tool ${id}: ${item.toolName}`);
        tools.delete(tool.name);
        return atom(leaf(key, item.title, tool.test ?? 'unverified', tool.behavior, tool.steps, tool.redline, item.comparisons), tool);
      }
      return atom(item);
    }),
  }));
  if (remaining.size || items.length !== Object.values(areas).flat().length) {
    throw new Error(`Unmapped blueprint actions in ${id}`);
  }
  if (tools.size) children.push({
    id: id + '-area-mcp', title: title + ' MCP', viewForm: '个人 MCP', tabs: [],
    children: [...tools.values()].map(tool => atom(leaf(
      'mcp-' + tool.name, tool.title, tool.test ?? 'unverified', tool.behavior, tool.steps, tool.redline,
      integration(`接口目录按业务列出「${tool.title}」，本台以 ${tool.name} 独立暴露该动作。`,
        `协作平台按身份开放「${tool.title}」，本台核验调用者后返回业务结果。${tool.behavior}`,
        `智能编排按动作限制工具，${tool.title}需满足以下约束。${tool.redline}`),
    ), tool, true)),
  });
  return { id, title, viewForm, tabs, children };
}
