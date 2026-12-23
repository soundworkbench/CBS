export const INTEL_SOURCE_CHANNELS = [
  'insight_center_mcp',
  'competitor_watch',
  'customer_voc',
  'sales_field',
  'internal_idea',
] as const;

export type IntelSourceChannel = (typeof INTEL_SOURCE_CHANNELS)[number];

export const INTEL_SOURCE_CHANNEL_LABELS: Record<IntelSourceChannel, string> = {
  insight_center_mcp: '洞察中心同步',
  competitor_watch: '竞品动态监控',
  customer_voc: '客户之声 VOC',
  sales_field: '一线销售反馈',
  internal_idea: '内部研发创意',
};

export const INTEL_PRODUCT_LINES = ['EL', 'IM', 'DA', 'SHARED'] as const;

export type IntelProductLine = (typeof INTEL_PRODUCT_LINES)[number];

export const INTEL_PRODUCT_LINE_LABELS: Record<IntelProductLine, string> = {
  EL: 'EL · 基础验证',
  IM: 'IM · 光学成像',
  DA: 'DA · 检测分析',
  SHARED: 'SHARED · 跨线共用',
};

export const INTEL_CATEGORIES = [
  'competitor_move',
  'tech_trend',
  'customer_pain',
  'cert_regulation',
  'cost_down',
] as const;

export type IntelCategory = (typeof INTEL_CATEGORIES)[number];

export const INTEL_CATEGORY_LABELS: Record<IntelCategory, string> = {
  competitor_move: '竞品动向',
  tech_trend: '技术趋势',
  customer_pain: '客户痛点',
  cert_regulation: '认证法规',
  cost_down: '降本增效',
};

export const INTEL_STATUSES = [
  'new',
  'triaging',
  'shortlisted',
  'converted_req',
  'converted_project',
  'parked',
] as const;

export type IntelStatus = (typeof INTEL_STATUSES)[number];

export const INTEL_STATUS_LABELS: Record<IntelStatus, string> = {
  new: '新录入',
  triaging: '初筛评估中',
  shortlisted: '高价值入围',
  converted_req: '已转研发需求',
  converted_project: '已转立项池',
  parked: '暂缓搁置',
};

export const INTEL_CONVERT_TARGETS = ['requirement', 'project'] as const;
export type IntelConvertTarget = (typeof INTEL_CONVERT_TARGETS)[number];

export const INTEL_SCORE_WEIGHTS = {
  strategic: 0.35,
  revenue: 0.35,
  urgency: 0.2,
  effort: 0.1,
} as const;

export const INTEL_INTAKE_WRITE_ROLES = [
  'rd_builder',
  'rd_engineer',
  'rd_member',
  'rd_admin',
  'rd_manager',
  'plm_admin',
  'plm_engineer',
  'pdt_manager',
  'rd_pm',
  'pmo',
  'product_manager',
  'member',
  'admin',
  'root',
] as const;

export interface IntelScoreDimensions {
  score_strategic: number;
  score_revenue: number;
  score_urgency: number;
  score_effort: number;
}

/**
 * Deterministic Aha!-style weighted value scorecard formula:
 * weighted_score = round(((strategic*0.35 + revenue*0.35 + urgency*0.20 + (6-effort)*0.10) / 5) * 100, 1)
 */
export function computeWeightedScore(scores: IntelScoreDimensions): number {
  const raw =
    ((scores.score_strategic * INTEL_SCORE_WEIGHTS.strategic +
      scores.score_revenue * INTEL_SCORE_WEIGHTS.revenue +
      scores.score_urgency * INTEL_SCORE_WEIGHTS.urgency +
      (6 - scores.score_effort) * INTEL_SCORE_WEIGHTS.effort) /
      5) *
    100;
  return Math.round((raw + 1e-12) * 10) / 10;
}

export interface IntelSignalRecord {
  id: number;
  signal_code: string;
  external_uid: string | null;
  source_channel: IntelSourceChannel;
  product_line: IntelProductLine;
  category: IntelCategory;
  title: string;
  summary: string;
  source_url: string | null;
  score_strategic: number;
  score_revenue: number;
  score_urgency: number;
  score_effort: number;
  weighted_score: number;
  status: IntelStatus;
  linked_requirement_id: number | null;
  linked_project_id: number | null;
  lock_version: number;
  created_by_name: string;
  created_at: string;
  updated_at: string;
}

export interface IntelSignalListFilter {
  product_line?: IntelProductLine | 'ALL';
  source_channel?: IntelSourceChannel | 'ALL';
  category?: IntelCategory | 'ALL';
  status?: IntelStatus | 'ALL';
  q?: string;
  page?: number;
  pageSize?: number;
}

export interface IntelSignalListResponse {
  rows: IntelSignalRecord[];
  total: number;
  page: number;
  pageSize: number;
  avgWeightedScore: number;
  countsByStatus: Record<IntelStatus, number>;
  countsByProductLine: Record<IntelProductLine, number>;
}

export interface IntelSignalUpsertInput {
  id?: number;
  signal_code?: string;
  external_uid?: string | null;
  source_channel: IntelSourceChannel;
  product_line: IntelProductLine;
  category: IntelCategory;
  title: string;
  summary?: string;
  source_url?: string | null;
  score_strategic?: number;
  score_revenue?: number;
  score_urgency?: number;
  score_effort?: number;
  status?: IntelStatus;
  expected_lock_version?: number;
}

export interface IntelSignalScoreInput {
  id: number;
  score_strategic: number;
  score_revenue: number;
  score_urgency: number;
  score_effort: number;
  status?: Extract<IntelStatus, 'new' | 'triaging' | 'shortlisted' | 'parked'>;
  expected_lock_version: number;
}

export interface IntelSignalConvertInput {
  id: number;
  target_type: IntelConvertTarget;
  expected_lock_version: number;
  product_id?: string;
  linked_project_id?: number | null;
  note?: string;
}

export interface IntelConvertedRequirementSummary {
  id: number;
  req_no: string;
  title: string;
  product_id: string;
  status: string;
}

export interface IntelSignalConvertResponse {
  signal: IntelSignalRecord;
  target_type: IntelConvertTarget;
  requirement: IntelConvertedRequirementSummary | null;
  project_pool_marked: boolean;
}

export interface IntelImportItemInput {
  external_uid?: string | null;
  signal_code?: string;
  source_channel?: IntelSourceChannel;
  product_line?: IntelProductLine;
  category?: IntelCategory;
  title: string;
  summary?: string;
  source_url?: string | null;
  score_strategic?: number;
  score_revenue?: number;
  score_urgency?: number;
  score_effort?: number;
}

export interface IntelSyncInput {
  mode?: 'remote' | 'csv' | 'json';
  csvText?: string;
  items?: IntelImportItemInput[];
  limit?: number;
}

export interface IntelSyncResult {
  configured: boolean;
  mode: 'remote' | 'csv' | 'json';
  synced: number;
  created: number;
  updated: number;
  skipped: number;
  endpoint_host: string | null;
  message: string;
  signals: IntelSignalRecord[];
}
