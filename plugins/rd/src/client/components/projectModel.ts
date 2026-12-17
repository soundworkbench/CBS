import type { RdProject, RoadmapItem, WorkflowData, WorkflowNode } from '../../shared/types';
import { parseRoadmapDate } from '../lib/ipd';

export type ProjectTab = 'list' | 'gantt' | 'board';
export type DetailTab = 'overview' | 'review' | 'ai';
export type OpenProject = (project: RdProject, tab?: DetailTab, nodeKey?: string) => void;
export const stages = ['概念', '计划', '开发', '验证', '试产', '发布'] as const;

export function phase(label: string) {
  if (/发布|上市|量产|结项|生命周期|GA/i.test(label)) return stages[5];
  if (/试产|小批|PVT/i.test(label)) return stages[4];
  if (/验证|测试|DVT/i.test(label)) return stages[3];
  if (/开发|设计|研制|EVT/i.test(label)) return stages[2];
  if (/计划|规划/.test(label)) return stages[1];
  return stages[0];
}

export function reviewCode(node: WorkflowNode) {
  if (!node.g && node.bd !== 'gate') return '';
  return node.t?.trim() || node.n.match(/(?:[CPAL]?DCP\d*|TR\d+[A-Z]?)/i)?.[0] || '评审';
}

export function reviewState(nodes: WorkflowNode[]) {
  if (!nodes.length) return { tone: 'quiet', label: '暂无评审' } as const;
  if (nodes.some(n => n.s !== 'finished' && n.dl > 0)) return { tone: 'danger', label: '延期阻塞' } as const;
  if (nodes.some(n => n.sp || (n.s === 'finished' && n.rf < n.rc))) return { tone: 'warn', label: '待核验' } as const;
  if (nodes.every(n => n.s === 'finished')) return { tone: 'ok', label: '已通过' } as const;
  if (nodes.some(n => n.s !== 'not_started')) return { tone: 'warn', label: '评审中' } as const;
  return { tone: 'quiet', label: '未开始' } as const;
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
    const delay = Math.max(project.od, item?.od ?? 0);
    const risk = (!project.fin && delay > 0) || project.ws?.delay || reviewState(nodes).tone === 'danger'
      ? '延期阻塞' : project.ws?.suspect || nodes.some(n => n.sp || (n.s === 'finished' && n.rf < n.rc)) ? '待核验' : '正常';
    const groups = stages.map(stage => {
      const children = nodes.filter(n => phase(n.st) === stage);
      const gates = children.filter(reviewCode);
      return { stage, children, gates, ...period(children) };
    }).filter(group => group.children.length);
    const span = period(nodes);
    const start = validDate(item?.start) ? item.start : span.start;
    const end = item?.rel ?? project.rel;
    const owner = project.localEditedFields?.includes('lpdt_role_code')
      ? project.lpdtRoleCode
      : (project.source === 'meegle' && project.lpdtRoleCode) || item?.owner ||
        nodes.find(n => /项目经理|LPDT|PDT经理/i.test(n.rl) && n.ow?.length)?.ow.join('、');
    return { project, nodes, groups, risk, start, end, delay, owner: owner || '待分配',
      stage: project.fin ? stages[5] : phase(project.st) };
  });
}
export type ProjectRow = ReturnType<typeof projectRows>[number];
