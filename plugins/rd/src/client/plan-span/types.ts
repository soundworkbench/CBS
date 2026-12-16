/**
 * Types and canonical IPD SPAN Portfolio Matrix constants.
 *
 * Self-contained under `plugins/rd/src/client/plan-span/**` so convergence
 * simply imports `PlanSpanMatrix` into `PlanPortfolioView` with zero conflicts.
 */

export const CANONICAL_SPAN_LINE_CODES = ['L1', 'L2', 'L3', 'L4', 'L5'] as const;
export type CanonicalSpanLineCode = (typeof CANONICAL_SPAN_LINE_CODES)[number];

export interface CanonicalSpanLineMeta {
  code: CanonicalSpanLineCode;
  shortCode: 'EL' | 'IM' | 'NO' | 'DA' | 'SE';
  shortName: string;
  label: string;
  colorVar: string;
  aliases: readonly string[];
}

export const CANONICAL_SPAN_LINES: readonly CanonicalSpanLineMeta[] = [
  {
    code: 'L1',
    shortCode: 'EL',
    shortName: '电声',
    label: 'L1/EL 电声',
    colorVar: 'var(--chart-1)',
    aliases: ['L1', 'EL', 'L1/EL', 'LINE-EL', 'PL-EL', 'ELECTROACOUSTIC', '电声', '电声产品线', '信号产品线'],
  },
  {
    code: 'L2',
    shortCode: 'IM',
    shortName: '声像',
    label: 'L2/IM 声像',
    colorVar: 'var(--chart-2)',
    aliases: ['L2', 'IM', 'L2/IM', 'LINE-IM', 'PL-IM', 'IMAGING', '声像', '声像产品线', '声学成像', '光测产品线'],
  },
  {
    code: 'L3',
    shortCode: 'NO',
    shortName: '噪声',
    label: 'L3/NO 噪声',
    colorVar: 'var(--chart-3)',
    aliases: ['L3', 'NO', 'L3/NO', 'LINE-NO', 'PL-NO', 'NOISE', '噪声', '噪声产品线'],
  },
  {
    code: 'L4',
    shortCode: 'DA',
    shortName: '数采',
    label: 'L4/DA 数采',
    colorVar: 'var(--chart-4)',
    aliases: ['L4', 'DA', 'L4/DA', 'LINE-DA', 'PL-DA', 'DAQ', '数采', '数采产品线', '数据采集'],
  },
  {
    code: 'L5',
    shortCode: 'SE',
    shortName: '传感',
    label: 'L5/SE 传感',
    colorVar: 'var(--chart-5)',
    aliases: ['L5', 'SE', 'L5/SE', 'LINE-SE', 'PL-SE', 'SENSOR', '传感', '传感产品线', '传感器'],
  },
] as const;

export const SPAN_QUADRANT_IDS = [
  'grow_invest',
  'acquire_skills',
  'harvest_cash',
  'avoid_exit',
] as const;
export type SpanQuadrantId = (typeof SPAN_QUADRANT_IDS)[number];

export interface SpanQuadrantMeta {
  id: SpanQuadrantId;
  label: string;
  shortLabel: string;
  tone: 'ok' | 'info' | 'warn' | 'danger';
  recommendation: string;
  actionTag: string;
}

export const SPAN_QUADRANTS: Record<SpanQuadrantId, SpanQuadrantMeta> = {
  grow_invest: {
    id: 'grow_invest',
    label: '增长/投资（明星）',
    shortLabel: '增长投资',
    tone: 'ok',
    recommendation:
      '市场吸引力与竞争地位双高，建议优先倾斜研发预算与核心资源，加快版本演进与市场扩张，巩固头部壁垒。',
    actionTag: '重点投入',
  },
  acquire_skills: {
    id: 'acquire_skills',
    label: '技能获取（机会）',
    shortLabel: '技能培育',
    tone: 'info',
    recommendation:
      '赛道潜力突出但竞争地位偏弱，建议围绕核心短板开展关键技术攻关、平台 CBB 复用或生态合作，择机突破。',
    actionTag: '补齐能力',
  },
  harvest_cash: {
    id: 'harvest_cash',
    label: '收获/现金牛',
    shortLabel: '获利维护',
    tone: 'warn',
    recommendation:
      '竞争优势稳固但市场增速趋缓，建议严控新增研发投入，聚焦降本增效、质量维稳与存量客户价值最大化。',
    actionTag: '稳健回流',
  },
  avoid_exit: {
    id: 'avoid_exit',
    label: '避免/退出',
    shortLabel: '回避退出',
    tone: 'danger',
    recommendation:
      '市场吸引力与竞争地位均处于低位，建议停止追加研发预算，评估产品收口、替代迁移或有序退市。',
    actionTag: '收缩退出',
  },
};

export type SpanViewMode = 'line' | 'product';

export type SpanScoreDimension = 'marketAttractiveness' | 'competitivePosition';

export interface SpanScoreEntry {
  targetType: 'line' | 'product';
  /** Canonical line code (e.g. 'L1' / 'EL') or product identifier (product_code / id / project_code) */
  targetKey: string;
  marketAttractiveness: number | null | undefined;
  competitivePosition: number | null | undefined;
  note?: string | null;
  updatedAt?: string | null;
}

export interface SpanScoreSavePayload {
  targetType: 'line' | 'product';
  targetKey: string;
  targetLabel: string;
  lineCode: CanonicalSpanLineCode | '__unassigned__';
  marketAttractiveness: number;
  competitivePosition: number;
  note?: string;
}

/**
 * Structurally compatible with `RdProductRecord` so `PlanPortfolioView`
 * can pass `products` straight in without adapter boilerplate.
 */
export interface SpanProductInput {
  id: number | null;
  product_code: string;
  display_name: string;
  lifecycle_kind: 'candidate' | 'formal' | string;
  lifecycle_stage?: string;
  planning_line_code: string | null;
  parent_line_name?: string | null;
  linked_project_count?: number;
  /** Optional real SPAN score fields if embedded on the product record */
  market_attractiveness?: number | null;
  competitive_position?: number | null;
  /** Optional real revenue in thousands (masked whenever financialsRestricted=true) */
  revenue_k?: number | null;
  planned_investment_k?: number | null;
}

/**
 * Structurally compatible with `ProductLineSummary`.
 */
export interface SpanLineInput {
  lineCode: string;
  displayName: string;
  market_attractiveness?: number | null;
  competitive_position?: number | null;
  revenue_k?: number | null;
}

/**
 * Structurally compatible with `BusinessCaseRecord`.
 */
export interface SpanBusinessCaseInput {
  id?: number;
  product_id?: number | null;
  project_code: string;
  product_line: string;
  title: string;
  rd_capex_k: number;
  rd_opex_k: number;
  status?: string;
  market_attractiveness?: number | null;
  competitive_position?: number | null;
  revenue_k?: number | null;
}

/**
 * Structurally compatible with `PlanningLineFinancialSnapshot`.
 */
export interface SpanLineFinancialInput {
  isCombinedGroup?: boolean;
  lineName: string | null;
  lineCode?: string | null;
  metrics: Record<string, number | null>;
}

export type SpanBubbleSizeBasis = 'revenue_k' | 'governed_count';

export interface SpanPlottedPoint {
  id: string;
  targetType: 'line' | 'product';
  targetKey: string;
  label: string;
  sublabel: string;
  lineCode: CanonicalSpanLineCode | '__unassigned__';
  lineLabel: string;
  colorVar: string;
  /** Y-axis coordinate (0..100) */
  marketAttractiveness: number;
  /** X-axis coordinate (0..100) */
  competitivePosition: number;
  quadrant: SpanQuadrantId;
  quadrantLabel: string;
  recommendation: string;
  /** Normalized SVG bubble radius in px */
  radiusPx: number;
  /** Real metric value driving bubble size */
  sizeMetricValue: number;
  sizeMetricBasis: SpanBubbleSizeBasis;
  formalProductCount: number;
  candidateProductCount: number;
  totalProductCount: number;
  linkedProjectCount: number;
  businessCaseCount: number;
  /** Always null when financialsRestricted=true */
  revenueK: number | null;
  /** Always null when financialsRestricted=true */
  plannedInvestmentK: number | null;
  productKey: string | null;
  note: string | null;
  updatedAt: string | null;
}

export interface SpanPendingItem {
  id: string;
  targetType: 'line' | 'product';
  targetKey: string;
  label: string;
  sublabel: string;
  lineCode: CanonicalSpanLineCode | '__unassigned__';
  lineLabel: string;
  colorVar: string;
  marketAttractiveness: number | null;
  competitivePosition: number | null;
  missingDimensions: SpanScoreDimension[];
  formalProductCount: number;
  candidateProductCount: number;
  totalProductCount: number;
  linkedProjectCount: number;
  businessCaseCount: number;
  /** Always null when financialsRestricted=true */
  revenueK: number | null;
  /** Always null when financialsRestricted=true */
  plannedInvestmentK: number | null;
  productKey: string | null;
}

export interface ComputeSpanPointsInput {
  viewMode: SpanViewMode;
  products?: readonly SpanProductInput[];
  productLines?: readonly SpanLineInput[];
  businessCases?: readonly SpanBusinessCaseInput[];
  lineFinancials?: readonly SpanLineFinancialInput[];
  spanScores?: readonly SpanScoreEntry[];
  selectedLines?: readonly string[];
  financialsRestricted?: boolean;
}

export interface ComputeSpanPointsResult {
  plotted: SpanPlottedPoint[];
  pending: SpanPendingItem[];
  quadrantCounts: Record<SpanQuadrantId, number>;
  lineCounts: Record<CanonicalSpanLineCode, number>;
  sizeBasis: SpanBubbleSizeBasis;
  totalEvaluated: number;
  totalPending: number;
}
