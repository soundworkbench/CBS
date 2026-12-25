import type { RdProject, WorkflowNode } from './types';
import type { StageKey, WarningLevel } from './ipd/planCompletionRate';

export const PROJECT_STAGES = [
  { key: 'charter', label: '立项', shortLabel: '立项' },
  { key: 'concept', label: '概念', shortLabel: '概念' },
  { key: 'plan', label: '计划', shortLabel: '计划' },
  { key: 'develop', label: '开发EVT', shortLabel: '开发' },
  { key: 'verify', label: '验证DVT', shortLabel: '验证' },
  { key: 'pilot', label: '试产PVT', shortLabel: '试产' },
  { key: 'release', label: '发布MP', shortLabel: '发布' },
] as const;

export const PRODUCT_DEV_FLOW_STAGES = [
  { key: 'charter', label: '立项', shortLabel: '立项' },
  { key: 'concept', label: '概念', shortLabel: '概念' },
  { key: 'plan', label: '计划', shortLabel: '计划' },
  { key: 'develop', label: '开发', shortLabel: '开发' },
  { key: 'verify', label: '验证', shortLabel: '验证' },
  { key: 'release', label: '发布', shortLabel: '发布' },
] as const;

export const TREND_DEV_FLOW_TEMPLATE_KEY = 'ipd_trend_dev_v1';
export const PRODUCT_IMPROVEMENT_FLOW_TEMPLATE_KEY = 'ipd_product_improvement_v1';
export const PRE_RESEARCH_FLOW_TEMPLATE_KEY = 'ipd_pre_research_v1';
export const TREND_DEV_FLOW_STAGES = PRODUCT_DEV_FLOW_STAGES.slice(1);
export const PRODUCT_IMPROVEMENT_FLOW_STAGES = PRODUCT_DEV_FLOW_STAGES.slice(2);
export const PRE_RESEARCH_FLOW_STAGES = [
  { key: 'pr_charter', label: '立项', shortLabel: '立项' },
  { key: 'pr_scheme', label: '方案', shortLabel: '方案' },
  { key: 'pr_prototype', label: '原型', shortLabel: '原型' },
] as const;

export const PUBLIC_RD_TASK_FLOW_TEMPLATE_KEY = 'ipd_public_rd_task_v1';
export const PUBLIC_RD_TASK_FLOW_STAGES = [
  { key: 'pub_start', label: '启动', shortLabel: '启动' },
  { key: 'pub_execute', label: '执行', shortLabel: '执行' },
  { key: 'pub_close', label: '收尾', shortLabel: '收尾' },
] as const;

export const CUSTOMER_FLOW_TEMPLATE_KEY = 'ipd_customer_custom_v1';
export const CUSTOMER_FLOW_STAGES = [
  { key: 'presales', label: '需求确认', shortLabel: '需求确认' },
  { key: 'custom_develop', label: '开发阶段', shortLabel: '开发阶段' },
  { key: 'custom_verify', label: '验证阶段', shortLabel: '验证阶段' },
  { key: 'commercial', label: '商务', shortLabel: '商务' },
  { key: 'shipment', label: '发货', shortLabel: '发货' },
  { key: 'acceptance', label: '验收', shortLabel: '验收' },
  { key: 'closed', label: '已结项', shortLabel: '已结项' },
] as const;

export const SOFTWARE_FLOW_TEMPLATE_KEY = 'ipd_software_v1';
export const CBB_FLOW_TEMPLATE_KEY = 'ipd_cbb_v1';
export const SOFTWARE_FLOW_STAGES = [
  PRODUCT_DEV_FLOW_STAGES[0],
  { key: 'design', label: '设计', shortLabel: '设计' },
  PRODUCT_DEV_FLOW_STAGES[3], PRODUCT_DEV_FLOW_STAGES[4], PRODUCT_DEV_FLOW_STAGES[5],
] as const;
export const CBB_FLOW_STAGES = [
  PRODUCT_DEV_FLOW_STAGES[0],
  { key: 'detail_design', label: '详设', shortLabel: '详设' },
  { key: 'result1', label: '成果1', shortLabel: '成果1' },
  { key: 'result2', label: '成果2', shortLabel: '成果2' },
  { key: 'result3', label: '成果3', shortLabel: '成果3' },
  { key: 'result4', label: '成果4', shortLabel: '成果4' },
  { key: 'delivery', label: '交付', shortLabel: '交付' },
  PRODUCT_DEV_FLOW_STAGES[5],
] as const;

export type ProjectStage = (typeof PRE_RESEARCH_FLOW_STAGES)[number]
  | (typeof PUBLIC_RD_TASK_FLOW_STAGES)[number]
  | (typeof SOFTWARE_FLOW_STAGES)[number] | (typeof CBB_FLOW_STAGES)[number]
  | (typeof CUSTOMER_FLOW_STAGES)[number] | (typeof PROJECT_STAGES)[number] | (typeof PRODUCT_DEV_FLOW_STAGES)[number];
export type ProjectStageKey = ProjectStage['key'];

export function isSixStageTemplate(templateKey?: string | null): boolean {
  return String(templateKey ?? '').trim() === 'ipd_product_dev_flow_20260923';
}

export function isLocalFlowTemplate(templateKey?: string | null): boolean {
  return getProjectStagesForTemplate(templateKey) !== PROJECT_STAGES;
}

// Historical imports may identify the flow only by its display name.
export function flowKeyFromName(tpl: string) {
  if (/公共研发任务/.test(tpl)) return PUBLIC_RD_TASK_FLOW_TEMPLATE_KEY;
  if (/软研/.test(tpl)) return SOFTWARE_FLOW_TEMPLATE_KEY;
  if (/CBB/i.test(tpl)) return CBB_FLOW_TEMPLATE_KEY;
  if (/客户定制|应用开发/.test(tpl)) return CUSTOMER_FLOW_TEMPLATE_KEY;
  if (/预研/.test(tpl)) return PRE_RESEARCH_FLOW_TEMPLATE_KEY;
  if (/趋势|\btrend\b/i.test(tpl)) return TREND_DEV_FLOW_TEMPLATE_KEY;
  if (/产品改进|legacy_improvement/i.test(tpl)) return PRODUCT_IMPROVEMENT_FLOW_TEMPLATE_KEY;
}

export function stageTemplateKey({ templateKey, tpl }: Pick<RdProject, 'templateKey' | 'tpl'>) {
  if (isLocalFlowTemplate(templateKey) || templateKey === 'pdp_demo_v1') return templateKey;
  return flowKeyFromName(tpl) ?? templateKey;
}

export function getProjectStagesForTemplate(templateKey?: string | null): readonly ProjectStage[] {
  if (templateKey === TREND_DEV_FLOW_TEMPLATE_KEY) return TREND_DEV_FLOW_STAGES;
  if (templateKey === PRODUCT_IMPROVEMENT_FLOW_TEMPLATE_KEY) return PRODUCT_IMPROVEMENT_FLOW_STAGES;
  if (templateKey === PRE_RESEARCH_FLOW_TEMPLATE_KEY) return PRE_RESEARCH_FLOW_STAGES;
  if (templateKey === PUBLIC_RD_TASK_FLOW_TEMPLATE_KEY) return PUBLIC_RD_TASK_FLOW_STAGES;
  if (templateKey === SOFTWARE_FLOW_TEMPLATE_KEY) return SOFTWARE_FLOW_STAGES;
  if (templateKey === CBB_FLOW_TEMPLATE_KEY) return CBB_FLOW_STAGES;
  if (templateKey === CUSTOMER_FLOW_TEMPLATE_KEY) return CUSTOMER_FLOW_STAGES;
  return isSixStageTemplate(templateKey) ? PRODUCT_DEV_FLOW_STAGES : PROJECT_STAGES;
}

const aliases: Record<(typeof PROJECT_STAGES)[number]['key'], RegExp> = {
  charter: /立项|启动|\b(?:charter|initiation|dcp0)\b/i,
  concept: /概念|需求|\b(?:concept|cdcp|dcp1|tr1)\b/i,
  plan: /计划|规划|总设计|总体设计|\b(?:plan|planning|pdcp|tr2|dcp2)\b/i,
  develop: /开发|研制|研发评审|设计|\b(?:develop|development|evt|tr[34])\b/i,
  verify: /验证|测试|\b(?:verify|verification|validation|dvt|tr4a|tr5)\b/i,
  pilot: /试产|小批|试生产|\b(?:pvt|pilot|tr6)\b/i,
  release: /发布|上市|量产|结项|生命周期|\b(?:mp|ga|adcp|release|launch|lifecycle)\b/i,
};

function matchStage(raw: string, sixStage = false) {
  const text = String(raw ?? '').replace(/_/g, ' ').trim();
  if (sixStage) {
    if (/\bpvt\b|试产|小批|\b(?:ga|mp)\b|量产|上市|发布/i.test(text)) return PRODUCT_DEV_FLOW_STAGES[5];
    if (/\bdvt\b/i.test(text)) return PRODUCT_DEV_FLOW_STAGES[4];
    if (/\bevt\b/i.test(text)) return PRODUCT_DEV_FLOW_STAGES[3];
    return PRODUCT_DEV_FLOW_STAGES.find(stage => aliases[stage.key].test(text));
  }
  // Explicit industry codes disambiguate legacy labels such as “PVT 验证”.
  if (/\bpvt\b|试产|小批/i.test(text)) return PROJECT_STAGES[5];
  if (/\b(?:ga|mp)\b|量产|上市/i.test(text)) return PROJECT_STAGES[6];
  if (/\bdvt\b/i.test(text)) return PROJECT_STAGES[4];
  if (/\bevt\b/i.test(text)) return PROJECT_STAGES[3];
  return PROJECT_STAGES.find(stage => aliases[stage.key].test(text));
}

// Old workflows put pilot activities under verification. Other explicit phases
// take precedence over incidental words in the task name (e.g. 设计验证).
export function normalizeProjectStage(raw: string, code?: string, name?: string): (typeof PROJECT_STAGES)[number];
export function normalizeProjectStage(raw: string, code: string, name: string, templateKey?: string | null): ProjectStage;
export function normalizeProjectStage(raw: string, code = '', name = '', templateKey?: string | null): ProjectStage {
  if (templateKey === PRE_RESEARCH_FLOW_TEMPLATE_KEY || templateKey === PUBLIC_RD_TASK_FLOW_TEMPLATE_KEY) {
    const stages = getProjectStagesForTemplate(templateKey);
    return stages.find(stage => stage.key === raw || raw.includes(stage.label))
      ?? stages[Number(code.split('.')[0]) - 1] ?? stages[0];
  }
  if (templateKey === TREND_DEV_FLOW_TEMPLATE_KEY || templateKey === PRODUCT_IMPROVEMENT_FLOW_TEMPLATE_KEY) {
    const stages = getProjectStagesForTemplate(templateKey);
    const stage = matchStage(raw, true) ?? matchStage(code, true) ?? matchStage(name, true);
    return stages.find(s => s.key === stage?.key) ?? stages[0];
  }
  if (templateKey === CUSTOMER_FLOW_TEMPLATE_KEY) {
    if (raw === '售前') return CUSTOMER_FLOW_STAGES[0];
    return CUSTOMER_FLOW_STAGES.find(stage => stage.key === raw || stage.label === raw)
      ?? CUSTOMER_FLOW_STAGES[Number(code.split('.')[0]) - 1] ?? CUSTOMER_FLOW_STAGES[0];
  }
  if (templateKey === SOFTWARE_FLOW_TEMPLATE_KEY || templateKey === CBB_FLOW_TEMPLATE_KEY) {
    const stages = getProjectStagesForTemplate(templateKey);
    return stages.find(stage => stage.key === raw || stage.label === raw) ?? stages[0];
  }
  const sixStage = isSixStageTemplate(templateKey);
  const stage = matchStage(raw, sixStage);
  if (!sixStage && stage?.key === 'verify' && /^(验证(阶段)?|verify)$/i.test(raw.trim())
    && /试产|小批|试生产|\bpvt\b/i.test(code + ' ' + name)) return PROJECT_STAGES[5];
  return stage ?? matchStage(code, sixStage) ?? matchStage(name, sixStage)
    ?? (sixStage ? PRODUCT_DEV_FLOW_STAGES[1] : PROJECT_STAGES[1]);
}

export function nodeStage(node: Pick<WorkflowNode, 'st' | 't' | 'n'>, templateKey?: string | null): ProjectStage {
  return normalizeProjectStage(node.st, node.t, node.n, templateKey);
}

export function currentProjectStage(project: RdProject, nodes: WorkflowNode[], templateKey = stageTemplateKey(project)): ProjectStage {
  if (project.localEditedFields?.includes('stage')) return normalizeProjectStage(project.st, '', '', templateKey);
  if (project.fin) return getProjectStagesForTemplate(templateKey).at(-1)!;
  const active = nodes.find(node => node.s === 'doing');
  return active
    ? nodeStage(active, templateKey) : normalizeProjectStage(project.st, '', '', templateKey);
}

export function workflowStatus(status: string): Pick<WorkflowNode, 's' | 'reviewStatus'> {
  switch (status) {
    case 'finished':
    case 'completed':
    case 'done': return { s: 'finished' };
    case 'skipped':
    case 'not_applicable': return { s: 'skipped' };
    case 'blocked':
    case 'pre_review': return { s: 'doing', reviewStatus: status };
    case 'doing':
    case 'in_progress': return { s: 'doing' };
    default: return { s: 'not_started' };
  }
}

type GateFields = Pick<WorkflowNode, 'g' | 'bd'>;

function isGate(node: GateFields) {
  return node.g === 1 || node.bd === 'gate';
}

export const PRODUCT_DEV_CORE_GATE_KEYS: ReadonlySet<string> = new Set([
  'node_1_13',
  'node_2_17',
  'node_3_22',
  'node_4_17',
  'node_5_24',
  'node_6_15',
]);

export function isProductDevCoreGate(node: Partial<Pick<WorkflowNode, 'k'>>): boolean {
  return typeof node.k === 'string' && PRODUCT_DEV_CORE_GATE_KEYS.has(node.k);
}

export function reviewEvidence(
  status: Pick<WorkflowNode, 's' | 'reviewStatus'> & GateFields & Partial<Pick<WorkflowNode, 'k'>>,
  criteria: { verdict: string; isVeto: boolean }[],
  deliverables: { isRequired: boolean; lastVerifiedStatus: string }[],
): WorkflowNode['reviewStatus'] {
  if (status.reviewStatus === 'blocked' || criteria.some(c => c.verdict === 'fail')
    || deliverables.some(d => d.isRequired && ['block', 'fail'].includes(d.lastVerifiedStatus)))
    return 'blocked';
  if (isGate(status) && status.s === 'finished' && !isProductDevCoreGate(status)
    && criteria.some(c => c.verdict === 'pending' || (c.isVeto && c.verdict !== 'pass')))
    return 'pre_review';
  return status.reviewStatus;
}

export type ProgressNode = GateFields & Pick<WorkflowNode, 's' | 'reviewStatus' | 'approvalStatus' | 'dl' | 'rf'> & Partial<Pick<WorkflowNode, 'k'>>;

export function reviewState(nodes: ProgressNode[]) {
  const active = nodes.filter(n => n.s !== 'skipped');
  const coreGatePassed = active.some(
    n => isProductDevCoreGate(n) && n.s === 'finished'
      && n.reviewStatus !== 'blocked' && n.approvalStatus !== 'rejected',
  );
  if (coreGatePassed)
    return { status: 'passed', tone: 'ok', label: '已完成' } as const;
  if (active.some(n => n.reviewStatus === 'blocked' || n.approvalStatus === 'rejected'
    || (n.s !== 'finished' && n.dl > 0)))
    return { status: 'blocked', tone: 'danger', label: '有卡点' } as const;
  // Upload counts and instant-finish flags are risk signals, not review decisions.
  const waitingForGate = active.some(n => isGate(n) && n.s === 'not_started')
    && active.some(n => !isGate(n)) && active.every(n => isGate(n) || n.s === 'finished');
  if (waitingForGate || active.some(n => n.reviewStatus === 'pre_review' || n.approvalStatus === 'pending'
    || (isGate(n) && n.s === 'doing')))
    return { status: 'pending', tone: 'warn', label: '待核验' } as const;
  if (active.length && active.every(n => n.s === 'finished'))
    return { status: 'passed', tone: 'ok', label: '已完成' } as const;
  if (active.some(n => n.s !== 'not_started' || n.rf > 0))
    return { status: 'in_progress', tone: 'info', label: '进行中' } as const;
  return { status: 'not_started', tone: 'quiet', label: '未开始' } as const;
}

export type ProjectStageSummary = (ReturnType<typeof reviewState> | {
  status: 'not_applicable'; tone: 'quiet'; label: '不适用';
}) & {
  key: ProjectStageKey;
  stage: ProjectStage['label'];
  done: number;
  total: number;
};

export function summarizeStages(
  nodes: (ProgressNode & Pick<WorkflowNode, 'st' | 't' | 'n'>)[],
  templateKey?: string | null,
): ProjectStageSummary[] {
  const stages = getProjectStagesForTemplate(templateKey);
  const standard = stages === PROJECT_STAGES || stages === PRODUCT_DEV_FLOW_STAGES;
  const groups = new Map<ProjectStageKey, ProgressNode[]>();
  for (const node of nodes) {
    const { key } = nodeStage(node, templateKey);
    const group = groups.get(key) ?? [];
    if (node.s !== 'skipped') group.push(node);
    groups.set(key, group);
  }
  return stages.map(({ key, label }) => {
    const group = groups.get(key) ?? [];
    if (!standard && groups.has(key) && !group.length) {
      return { key, stage: label, status: 'not_applicable', tone: 'quiet', label: '不适用', total: 0, done: 0 };
    }
    return { key, stage: label, ...reviewState(group), total: group.length,
      done: group.filter(n => n.s === 'finished').length };
  });
}

export const PLAN_STAGE_LABELS: Readonly<Record<StageKey, string>> = {
  charter: '立项',
  concept: '概念',
  plan: '计划',
  develop: '开发',
  verify: '验证',
  release: '发布',
};

export const PLAN_STAGE_OPTIONS: ReadonlyArray<{ value: 'current' | StageKey; label: string }> = [
  { value: 'current', label: '当前阶段' },
  { value: 'charter', label: '立项' },
  { value: 'concept', label: '概念' },
  { value: 'plan', label: '计划' },
  { value: 'develop', label: '开发' },
  { value: 'verify', label: '验证' },
  { value: 'release', label: '发布' },
];

export function formatPlanRate(rate: number | null | undefined): string {
  if (rate == null || !Number.isFinite(rate)) return '—';
  return `${rate.toFixed(1)}%`;
}

export function resolveProjectGradeLabel(
  project: Pick<RdProject, 'lv' | 'projectGradeLabel'>,
): '公司级' | '部门级' {
  if (project.projectGradeLabel === '公司级' || project.projectGradeLabel === '部门级') {
    return project.projectGradeLabel;
  }
  return project.lv === '公司级' ? '公司级' : '部门级';
}

export function resolveWarningLevel(
  project: Pick<RdProject, 'warningLevel' | 'planCompletionRate'>,
): WarningLevel {
  if (project.warningLevel) return project.warningLevel;
  const rate = project.planCompletionRate ?? null;
  if (rate === null || rate >= 90) return 'none';
  if (rate >= 80) return 'level3';
  return rate >= 70 ? 'level2' : 'level1';
}

export function warningLevelMeta(level: WarningLevel | null | undefined): {
  label: string;
  tone: 'info' | 'warn' | 'danger' | null;
} {
  if (level === 'level1') return { label: '一级预警', tone: 'danger' };
  if (level === 'level2') return { label: '二级预警', tone: 'warn' };
  if (level === 'level3') return { label: '三级预警', tone: 'info' };
  return { label: '—', tone: null };
}

export function resolveStageDates(
  project: Pick<RdProject, 'stageBaselines'>,
  stageKey: string,
  fallbackEnd?: string | null,
): { plannedEnd: string | null; actualEnd: string | null } {
  const normalizedKey = stageKey === 'pilot' ? 'verify' : stageKey;
  const baseline = project.stageBaselines?.find((b) => b.stageKey === normalizedKey);
  if (baseline) {
    return {
      plannedEnd: baseline.plannedEnd ?? null,
      actualEnd: baseline.actualEnd ?? null,
    };
  }
  return {
    plannedEnd: fallbackEnd ?? null,
    actualEnd: null,
  };
}
