import {
  CBB_FLOW_STAGES, CBB_FLOW_TEMPLATE_KEY, CUSTOMER_FLOW_STAGES, CUSTOMER_FLOW_TEMPLATE_KEY,
  PRE_RESEARCH_FLOW_STAGES, PRE_RESEARCH_FLOW_TEMPLATE_KEY,
  PUBLIC_RD_TASK_FLOW_STAGES, PUBLIC_RD_TASK_FLOW_TEMPLATE_KEY,
  PRODUCT_IMPROVEMENT_FLOW_STAGES, PRODUCT_IMPROVEMENT_FLOW_TEMPLATE_KEY,
  SOFTWARE_FLOW_STAGES, SOFTWARE_FLOW_TEMPLATE_KEY,
  TREND_DEV_FLOW_STAGES, TREND_DEV_FLOW_TEMPLATE_KEY,
  currentProjectStage, isSixStageTemplate,
  nodeStage, normalizeProjectStage, PROJECT_STAGES, reviewState, stageTemplateKey, summarizeStages, type ProjectStage, type ProjectStageKey,
} from '../../shared/projectStages';
import type { RdProject, RoadmapItem, WorkflowData, WorkflowNode } from '../../shared/types';
import { parseRoadmapDate } from '../lib/ipd';

export type ProjectTab = 'list' | 'board';
export type DetailTab = 'overview' | 'review' | 'ai';
export type OpenProject = (project: RdProject, tab?: DetailTab, nodeKey?: string) => void;
export const stages = PROJECT_STAGES.map(s => s.label);
export const projectFlows = ['全部', '产品开发', '趋势开发', '产品改进', '预研开发', '应用开发', '软研', 'CBB', '公共研发任务流程'] as const;
export type ProjectFlow = typeof projectFlows[number];

const AI_PREREVIEW_FLOWS: ReadonlySet<ProjectFlow> = new Set(['全部', '产品开发', '趋势开发', '产品改进']);
export function supportsAiPrereviewFlow(flow: ProjectFlow): boolean {
  return AI_PREREVIEW_FLOWS.has(flow);
}

const templates = [
  { flow: '趋势开发', key: TREND_DEV_FLOW_TEMPLATE_KEY, stages: TREND_DEV_FLOW_STAGES },
  { flow: '产品改进', key: PRODUCT_IMPROVEMENT_FLOW_TEMPLATE_KEY, stages: PRODUCT_IMPROVEMENT_FLOW_STAGES },
  { flow: '预研开发', key: PRE_RESEARCH_FLOW_TEMPLATE_KEY, stages: PRE_RESEARCH_FLOW_STAGES },
  { flow: '应用开发', key: CUSTOMER_FLOW_TEMPLATE_KEY, stages: CUSTOMER_FLOW_STAGES },
  { flow: '软研', key: SOFTWARE_FLOW_TEMPLATE_KEY, stages: SOFTWARE_FLOW_STAGES },
  { flow: 'CBB', key: CBB_FLOW_TEMPLATE_KEY, stages: CBB_FLOW_STAGES },
  { flow: '公共研发任务流程', key: PUBLIC_RD_TASK_FLOW_TEMPLATE_KEY, stages: PUBLIC_RD_TASK_FLOW_STAGES },
] as const;

export function projectFlow(project: RdProject): ProjectFlow | undefined {
  const templateKey = stageTemplateKey(project);
  const template = templates.find(t => t.key === templateKey);
  if (template) return template.flow;
  if (isSixStageTemplate(templateKey) || templateKey === 'pdp_demo_v1') return '产品开发';
  return /产品开发|PDP|标准研发流程/i.test(project.tpl) ? '产品开发' : undefined;
}

export function flowStages(flow: ProjectFlow): readonly ProjectStage[] {
  return templates.find(t => t.flow === flow)?.stages ?? PROJECT_STAGES;
}

const extraLabels = new Set<string>(templates.map(t => t.stages).flat()
  .filter(stage => !PROJECT_STAGES.some(p => p.key === stage.key)).map(stage => stage.label));
export const phase = (label: string) => label === '售前' ? CUSTOMER_FLOW_STAGES[0].label
  : extraLabels.has(label) ? label : normalizeProjectStage(label).label;

export function listStages(rows: ProjectRow[]): readonly ProjectStage[] {
  const keys = new Set(rows.map(row => stageTemplateKey(row.project) ?? ''));
  const groups: (readonly ProjectStage[])[] = [];
  if (!keys.size || [...keys].some(key => !templates.some(t => t.key === key))) groups.push(PROJECT_STAGES);
  for (const { key, stages } of templates) if (keys.has(key)) groups.push(stages);
  const stages = new Map<ProjectStageKey, ProjectStage>();
  for (const stage of groups.flat()) if (!stages.has(stage.key)) stages.set(stage.key, stage);
  return [...stages.values()];
}
export { PROJECT_STAGES, reviewState };

export function reviewCode(node: WorkflowNode) {
  if (!node.g && node.bd !== 'gate') return '';
  return node.t?.trim() || node.n.match(/(?:[CPAL]?DCP\d*|TR\d+[A-Z]?)/i)?.[0] || '评审';
}

export function validDate(date?: string | null): date is string {
  return !!date && Number.isFinite(parseRoadmapDate(date));
}

export function period(nodes: WorkflowNode[]) {
  const dates = nodes.flatMap(n => [n.es || n.as, n.ef || n.af]).filter(validDate).sort();
  return { start: dates.at(0), end: dates.at(-1) };
}

export function projectRows(projects: RdProject[], roadmap: RoadmapItem[], workflows: Record<string, WorkflowData>) {
  const items = new Map(roadmap.map(item => [item.id, item]));
  return projects.map(project => {
    const item = items.get(project.id);
    const nodes = workflows[project.id]?.nodes ?? [];
    const templateKey = stageTemplateKey(project);
    const expected = templates.find(t => t.key === templateKey)?.stages;
    const supplied = project.stageSummaries;
    const summaries = supplied?.length && (!expected || supplied.every(s => expected.some(stage => stage.key === s.key)))
      ? supplied.map(s => s.key === 'presales' ? { ...s, stage: CUSTOMER_FLOW_STAGES[0].label } : s)
      : summarizeStages(nodes, templateKey);
    const category = project.category ?? (project.fin ? '已结项' : '进行中');
    const isClosed = Boolean(project.fin) || category === '已结项';
    const delay = project.rel && !isClosed ? project.od : 0;
    const risk = (!isClosed && delay > 0) || project.ws?.delay || summaries.some(s => s.tone === 'danger')
      ? '延期阻塞' : project.ws?.suspect || summaries.some(s => s.tone === 'warn') ? '待核验' : '正常';
    const childrenByStageKey = new Map<ProjectStageKey, WorkflowNode[]>();
    for (const node of nodes) {
      const stageKey = nodeStage(node, templateKey).key;
      const group = childrenByStageKey.get(stageKey) ?? [];
      group.push(node);
      childrenByStageKey.set(stageKey, group);
    }
    const groups = summaries.map(summary => {
      const { key, stage } = summary;
      const children = childrenByStageKey.get(key) ?? [];
      const gates = children.filter(reviewCode);
      return { key, stage, summary, children, gates, ...period(children) };
    });
    const groupsByKey = new Map<ProjectStageKey, (typeof groups)[number]>(
      groups.map(group => [group.key, group]),
    );
    const span = period(nodes);
    const start = validDate(item?.start) ? item.start : span.start;
    const end = project.rel;
    const owner = project.localEditedFields?.includes('lpdt_role_code')
      ? project.lpdtRoleCode
      : project.lpdtRoleCode || item?.owner ||
        nodes.find(n => /项目经理|LPDT|PDT经理/i.test(n.rl) && n.ow?.length)?.ow.join('、');
    const currentStage = currentProjectStage(project, nodes, templateKey);
    return { project, nodes, groups, groupsByKey, risk, category, start, end, delay, owner: owner || '待分配',
      stage: currentStage.label, stageKey: currentStage.key };
  });
}
export type ProjectRow = ReturnType<typeof projectRows>[number];
