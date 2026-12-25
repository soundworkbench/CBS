import {
  CBB_FLOW_TEMPLATE_KEY, CUSTOMER_FLOW_TEMPLATE_KEY, PRE_RESEARCH_FLOW_TEMPLATE_KEY, PRODUCT_IMPROVEMENT_FLOW_TEMPLATE_KEY,
  PUBLIC_RD_TASK_FLOW_TEMPLATE_KEY, SOFTWARE_FLOW_TEMPLATE_KEY, stageTemplateKey, TREND_DEV_FLOW_TEMPLATE_KEY,
} from '../projectStages';
import { calendarDay } from './calendarDay';
import { PRODUCT_DEV_FLOW_NODES } from './productDevFlowTemplate';

export const PLAN_REVIEWS = [
  { stageKey: 'charter', nodeKey: 'node_1_13', label: '任务书评审' },
  { stageKey: 'concept', nodeKey: 'node_2_17', label: '市场评审' },
  { stageKey: 'plan', nodeKey: 'node_3_22', label: '研发评审' },
  { stageKey: 'develop', nodeKey: 'node_4_17', label: '验证评审' },
  { stageKey: 'verify', nodeKey: 'node_5_24', label: '研发交付评审' },
  { stageKey: 'release', nodeKey: 'node_6_15', label: '发布评审' },
] as const;

export const LEVEL1_PLAN_MILESTONE_KEYS = [
  'node_3_10',
  'node_4_9',
  'node_5_1',
  'node_5_12',
  'node_6_3',
] as const;

const LEVEL1_PLAN_MILESTONE_KEY_SET: ReadonlySet<string> = new Set(LEVEL1_PLAN_MILESTONE_KEYS);

export function isLevel1PlanMilestone(nodeKey: string): boolean {
  return LEVEL1_PLAN_MILESTONE_KEY_SET.has(String(nodeKey ?? '').trim());
}

// Filter scope only. The five milestones here never contribute to the score,
// which is driven solely by PLAN_REVIEWS.
export const DECISION_REVIEW_NODE_KEYS: readonly string[] = [
  'node_1_13', 'node_2_17', 'node_3_10', 'node_3_22', 'node_4_9', 'node_4_17',
  'node_5_1', 'node_5_12', 'node_5_24', 'node_6_3', 'node_6_15',
];

export type StageKey = typeof PLAN_REVIEWS[number]['stageKey'];
export type WarningLevel = 'none' | 'level3' | 'level2' | 'level1';

export function warningLevelForRate(rate: number | null): WarningLevel {
  if (rate === null || rate >= 90) return 'none';
  if (rate >= 80) return 'level3';
  return rate >= 70 ? 'level2' : 'level1';
}

const levels = new Map(PRODUCT_DEV_FLOW_NODES.map(node => [node.code, node.planLevel]));
export function resolvePlanLevel(nodeKey: string, code?: string, planLevel?: string | null) {
  const number = nodeKey.replace(/^node_/, '').replaceAll('_', '.');
  return planLevel?.trim() || levels.get(number) || levels.get(code?.trim() ?? '') || undefined;
}

export function classifyPlanNode(nodeKey: string, code?: string, planLevel?: string | null) {
  if (DECISION_REVIEW_NODE_KEYS.includes(nodeKey)) return 'decision_review';
  return resolvePlanLevel(nodeKey, code, planLevel)?.startsWith('营销二级') ? 'mkt_plan' : 'eng_plan';
}

export interface StageDates {
  plannedEnd?: string | null;
  actualEnd?: string | null;
}
export type StageOverrides = Partial<Record<StageKey, StageDates>>;
export interface PlanNode {
  nodeKey: string;
  status: string;
  plannedStart?: string | null;
  plannedEnd?: string | null;
  actualEnd?: string | null;
  isTailoredOut?: boolean;
}
export interface PlanInput {
  approvedChangeCount?: number;
  changeFactor?: number;
  nodes: readonly PlanNode[];
  asOf: string;
  scheduledStart?: string | null;
  templateKey?: string;
  templateName?: string;
  mergedReview?: boolean;
  terminated?: boolean;
  stage?: string;
  baselines?: StageOverrides;
  unapprovedChangeAnomaly?: boolean;
  recordAnomalies?: readonly string[];
}

// Only formal passes and the first open review are eligible. A missing row
// still occupies its place in the sequence, unlike an approved exclusion.
export function calculatePlanCompletionRate(input: PlanInput) {
  const asOf = calendarDay(input.asOf);
  const flow = stageTemplateKey({ templateKey: input.templateKey, tpl: input.templateName ?? '' });
  const skip = [PRE_RESEARCH_FLOW_TEMPLATE_KEY, CUSTOMER_FLOW_TEMPLATE_KEY, SOFTWARE_FLOW_TEMPLATE_KEY,
    CBB_FLOW_TEMPLATE_KEY, PUBLIC_RD_TASK_FLOW_TEMPLATE_KEY].includes(flow ?? '');
  const firstReview = skip ? PLAN_REVIEWS.length : flow === TREND_DEV_FLOW_TEMPLATE_KEY ? 1
    : flow === PRODUCT_IMPROVEMENT_FLOW_TEMPLATE_KEY || input.mergedReview ? 2 : 0;
  const anomalies: string[] = [...input.recordAnomalies ?? []];
  if (input.unapprovedChangeAnomaly) anomalies.push('公司级项目存在未经审批的基线改期');
  const nodes = new Map(input.nodes.map(node => [node.nodeKey, node]));
  let start = calendarDay(input.scheduledStart);
  for (const node of input.nodes) {
    const date = !node.isTailoredOut && calendarDay(node.plannedStart);
    if (date && (!start || date < start)) start = date;
  }
  const reviews = PLAN_REVIEWS.map((review, index) => {
    const node = nodes.get(review.nodeKey);
    const override = input.baselines?.[review.stageKey];
    const applicable = index >= firstReview && !node?.isTailoredOut;
    const passed = !!node && ['passed', 'done', 'finished', 'completed', '已通过'].includes(node.status);
    const rawPassedAt = passed ? calendarDay(node?.actualEnd) : null;
    const overrideActualEnd = override?.actualEnd === undefined ? undefined : calendarDay(override.actualEnd);
    const passedAt = passed ? (overrideActualEnd ?? rawPassedAt) : null;
    const plannedEnd = calendarDay(override?.plannedEnd === undefined ? node?.plannedEnd : override.plannedEnd);
    const actualEnd = overrideActualEnd !== undefined ? overrideActualEnd : calendarDay(node?.actualEnd);
    if (applicable && !node) anomalies.push(review.label + '节点缺失');
    if (applicable && passed && !passedAt) anomalies.push(review.label + '缺少实际通过日');
    return { ...review, applicable, missing: !node, passed, rawPassedAt, passedAt, plannedEnd, actualEnd };
  });
  const charter = reviews[0];
  const t0 = firstReview > 0 ? start : charter.plannedEnd ?? charter.passedAt ?? start;
  const entered = !charter.applicable || charter.passed;
  const current = reviews.find(review => review.applicable && !review.passed);
  const expectedStage = current?.stageKey ?? 'release';
  if (!skip && input.stage && input.stage !== expectedStage) anomalies.push('项目阶段与评审记录不一致，请核对');
  let sum = 0, scoredCount = 0, placeholderCount = 0;
  const items = reviews.slice(1).map((review, offset) => {
    const base = offset === 0 || offset + 1 === firstReview ? t0 : reviews[offset].plannedEnd;
    const isCurrent = current === review;
    const end = review.passed ? review.passedAt : isCurrent && !review.missing && entered ? asOf : null;
    const plan = review.plannedEnd;
    let score: number | null = null;
    if (review.applicable && !review.missing) {
      if (review.passed && current && reviews.indexOf(current) < offset + 1) {
        anomalies.push(review.label + '跳级通过，请核对前序评审');
      }
      if (!plan || !base) anomalies.push(review.label + '缺少' + (!plan ? '计划完成日' : '基准日'));
      else if (plan < base) anomalies.push(review.label + '计划完成日早于基准日');
      else {
        if (plan === base) anomalies.push(review.label + '起止同日，请复核');
        if (end && entered && !input.terminated) {
          score = end <= plan ? 100 : 100 * (Date.parse(plan) - Date.parse(base)) / (Date.parse(end) - Date.parse(base));
          sum += score;
          scoredCount++;
        }
      }
    }
    const isPlaceholder = isCurrent && score === 100;
    if (isPlaceholder) placeholderCount++;
    return { ...review, base, end, score, isCurrent, isPlaceholder };
  });
  const baseRate = scoredCount ? Math.round(sum * 10 / scoredCount) / 10 : null;
  const changeCount = input.approvedChangeCount ?? 0;
  const changeFactor = input.changeFactor ?? 0.9;
  const rate = baseRate === null || !changeCount ? baseRate :
    Math.round(baseRate * changeFactor ** changeCount * 10) / 10;
  return {
    baseRate, changeCount, changeFactor, rate, warningLevel: warningLevelForRate(rate), t0, asOf, scoredCount, placeholderCount,
    totalCount: items.filter(item => item.applicable).length, charter, items, anomalies,
    unapprovedChangeAnomaly: !!input.unapprovedChangeAnomaly,
    stageBaselines: reviews.map(({ stageKey, nodeKey, plannedEnd, actualEnd }) =>
      ({ stageKey, nodeKey, plannedEnd, actualEnd })),
  };
}

export type PlanCompletionSummary = ReturnType<typeof calculatePlanCompletionRate>;
export interface ProjectPlanFields {
  projectGradeLabel: '公司级' | '部门级';
  planCompletionRate: number | null;
  warningLevel: WarningLevel;
  planCompletionSummary: PlanCompletionSummary;
  stageBaselines: PlanCompletionSummary['stageBaselines'];
}
