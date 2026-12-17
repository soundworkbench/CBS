import { currentProjectStage, nodeStage, normalizeProjectStage, PROJECT_STAGES, reviewState, summarizeStages } from '../../shared/projectStages';
import type { RdProject, RoadmapItem, WorkflowData, WorkflowNode } from '../../shared/types';
import { parseRoadmapDate } from '../lib/ipd';

export type ProjectTab = 'list' | 'gantt' | 'board' | 'weekly';
export type DetailTab = 'overview' | 'review' | 'ai';
export type OpenProject = (project: RdProject, tab?: DetailTab, nodeKey?: string) => void;
export const stages = PROJECT_STAGES.map(s => s.label);
export const phase = (label: string) => normalizeProjectStage(label).label;
export { reviewState };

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
    const summaries = project.stageSummaries ?? summarizeStages(nodes);
    const category = project.category ?? (project.fin ? '已结项' : '进行中');
    const isClosed = Boolean(project.fin) || category === '已结项';
    const delay = project.rel && !isClosed ? project.od : 0;
    const risk = (!isClosed && delay > 0) || project.ws?.delay || summaries.some(s => s.tone === 'danger')
      ? '延期阻塞' : project.ws?.suspect || summaries.some(s => s.tone === 'warn') ? '待核验' : '正常';
    const childrenByStage = new Map<string, WorkflowNode[]>();
    for (const node of nodes) {
      const stage = nodeStage(node).label;
      const group = childrenByStage.get(stage) ?? [];
      group.push(node);
      childrenByStage.set(stage, group);
    }
    const groups = summaries.map(summary => {
      const { stage } = summary;
      const children = childrenByStage.get(stage) ?? [];
      const gates = children.filter(reviewCode);
      return { stage, summary, children, gates, ...period(children) };
    });
    const span = period(nodes);
    const start = validDate(item?.start) ? item.start : span.start;
    const end = project.rel;
    const owner = project.localEditedFields?.includes('lpdt_role_code')
      ? project.lpdtRoleCode
      : (project.source === 'meegle' && project.lpdtRoleCode) || item?.owner || project.lpdtRoleCode ||
        nodes.find(n => /项目经理|LPDT|PDT经理/i.test(n.rl) && n.ow?.length)?.ow.join('、');
    return { project, nodes, groups, risk, category, start, end, delay, owner: owner || '待分配',
      stage: currentProjectStage(project, nodes).label };
  });
}
export type ProjectRow = ReturnType<typeof projectRows>[number];
