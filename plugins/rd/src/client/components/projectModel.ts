import { CUSTOMER_FLOW_STAGES, CUSTOMER_FLOW_TEMPLATE_KEY, currentProjectStage, nodeStage, normalizeProjectStage, PROJECT_STAGES, reviewState, summarizeStages, type ProjectStageKey } from '../../shared/projectStages';
import type { RdProject, RoadmapItem, WorkflowData, WorkflowNode } from '../../shared/types';
import { parseRoadmapDate } from '../lib/ipd';

export type ProjectTab = 'list' | 'gantt' | 'board' | 'weekly';
export type DetailTab = 'overview' | 'review' | 'ai';
export type OpenProject = (project: RdProject, tab?: DetailTab, nodeKey?: string) => void;
export const stages = PROJECT_STAGES.map(s => s.label);
export const phase = (label: string) =>
  CUSTOMER_FLOW_STAGES.find(stage => stage.label === label)?.label ?? normalizeProjectStage(label).label;

export function listStages(rows: ProjectRow[]) {
  if (!rows.some(row => row.project.templateKey === CUSTOMER_FLOW_TEMPLATE_KEY)) return PROJECT_STAGES;
  return rows.every(row => row.project.templateKey === CUSTOMER_FLOW_TEMPLATE_KEY)
    ? CUSTOMER_FLOW_STAGES : [...PROJECT_STAGES, ...CUSTOMER_FLOW_STAGES];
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
    const summaries = project.stageSummaries ?? summarizeStages(nodes, project.templateKey);
    const category = project.category ?? (project.fin ? '已结项' : '进行中');
    const isClosed = Boolean(project.fin) || category === '已结项';
    const delay = project.rel && !isClosed ? project.od : 0;
    const risk = (!isClosed && delay > 0) || project.ws?.delay || summaries.some(s => s.tone === 'danger')
      ? '延期阻塞' : project.ws?.suspect || summaries.some(s => s.tone === 'warn') ? '待核验' : '正常';
    const childrenByStageKey = new Map<ProjectStageKey, WorkflowNode[]>();
    for (const node of nodes) {
      const stageKey = nodeStage(node, project.templateKey).key;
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
      : (project.source === 'meegle' && project.lpdtRoleCode) || item?.owner || project.lpdtRoleCode ||
        nodes.find(n => /项目经理|LPDT|PDT经理/i.test(n.rl) && n.ow?.length)?.ow.join('、');
    const currentStage = currentProjectStage(project, nodes);
    return { project, nodes, groups, groupsByKey, risk, category, start, end, delay, owner: owner || '待分配',
      stage: currentStage.label, stageKey: currentStage.key };
  });
}
export type ProjectRow = ReturnType<typeof projectRows>[number];
