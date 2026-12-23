export const INSIGHT_ALLOWED_SECTIONS = [
  'news',
  'tenders',
  'products',
  'companies',
  'industries',
  'applications',
  'exhibitions',
  'taxonomy',
] as const;

export type InsightAllowedSection = (typeof INSIGHT_ALLOWED_SECTIONS)[number];

export const INSIGHT_FORBIDDEN_SECTIONS = ['people'] as const;

export const INSIGHT_REC_TYPES = [
  'new_charter',
  'product_upgrade',
  'tech_preresearch',
  'tender_compliance',
] as const;

export type InsightRecType = (typeof INSIGHT_REC_TYPES)[number];

export const INSIGHT_REC_TYPE_LABELS: Record<InsightRecType, string> = {
  new_charter: '新产品立项建议',
  product_upgrade: '现有产品改进建议',
  tech_preresearch: '技术预研建议',
  tender_compliance: '招标/认证缺口响应',
};

export const INSIGHT_REC_TYPE_SHORT_LABELS: Record<InsightRecType, string> = {
  new_charter: '新产品立项',
  product_upgrade: '产品改进',
  tech_preresearch: '技术预研',
  tender_compliance: '招标合规',
};

export const INSIGHT_REC_PRIORITIES = ['P0', 'P1', 'P2'] as const;

export type InsightRecPriority = (typeof INSIGHT_REC_PRIORITIES)[number];

export const INSIGHT_REC_STATUSES = [
  'open',
  'adopted',
  'snoozed',
  'dismissed',
] as const;

export type InsightRecStatus = (typeof INSIGHT_REC_STATUSES)[number];

export const INSIGHT_REC_STATUS_LABELS: Record<InsightRecStatus, string> = {
  open: '待决策',
  adopted: '已采纳闭环',
  snoozed: '已暂缓',
  dismissed: '已忽略',
};

export const INSIGHT_CONVERT_TARGET_TYPES = [
  'business_case',
  'requirement',
  'ecr',
  'tech_trl',
  'ipd_task',
] as const;

export type InsightConvertTargetType = (typeof INSIGHT_CONVERT_TARGET_TYPES)[number];

export const INSIGHT_CONVERT_TARGET_LABELS: Record<InsightConvertTargetType, string> = {
  business_case: '商业论证草稿',
  requirement: 'PLM 研发需求',
  ecr: '工程变更申请 ECR',
  tech_trl: 'TRL 技术预研条目',
  ipd_task: 'IPD 合规攻关任务',
};

export const INSIGHT_REC_DEFAULT_TARGET: Record<InsightRecType, InsightConvertTargetType> = {
  new_charter: 'business_case',
  product_upgrade: 'requirement',
  tech_preresearch: 'tech_trl',
  tender_compliance: 'ipd_task',
};

export const INSIGHT_SYNC_STATUSES = ['idle', 'ok', 'degraded', 'error'] as const;

export type InsightSyncStatus = (typeof INSIGHT_SYNC_STATUSES)[number];

export const INSIGHT_PRODUCT_LINES = ['EL', 'IM', 'DA', 'SHARED'] as const;

export type InsightProductLine = (typeof INSIGHT_PRODUCT_LINES)[number];

export const INSIGHT_PRODUCT_LINE_LABELS: Record<InsightProductLine, string> = {
  EL: 'EL · 基础验证',
  IM: 'IM · 光学成像',
  DA: 'DA · 检测分析',
  SHARED: 'SHARED · 跨线共用',
};

/**
 * Strictly scoped DB-backed write roles for Insight Actions Engine.
 * Read-only roles (`rd_viewer`, `mcp_readonly`), `guest`, and `root` are excluded.
 */
export const INSIGHT_ACTIONS_WRITE_ROLES = [
  'rd_builder',
  'admin',
  'rd_pmo',
  'plm_admin',
] as const;

export interface InsightEvidenceItem {
  section: string;
  entityId: string;
  title: string;
  url: string | null;
  publishedAt: string | null;
}

export interface InsightComparisonGapMetric {
  metric: string;
  competitor: string;
  reference: string;
}

export interface InsightComparisonSummary {
  summary: string;
  competitorHighlight?: string;
  referenceBaseline?: string;
  gapMetrics?: InsightComparisonGapMetric[];
}

export interface InsightRecommendationRecord {
  id: number;
  rec_code: string;
  dedup_key: string;
  rec_type: InsightRecType;
  priority: InsightRecPriority;
  title: string;
  rationale: string;
  recommended_action: string;
  product_line: InsightProductLine;
  target_model_or_sap: string | null;
  confidence_score: number;
  signal_count: number;
  evidence_json: InsightEvidenceItem[];
  comparison_json: InsightComparisonSummary | null;
  status: InsightRecStatus;
  snooze_until: string | null;
  decision_reason: string | null;
  converted_target_type: InsightConvertTargetType | null;
  converted_target_id: number | null;
  converted_target_code: string | null;
  lock_version: number;
  decided_by_user_id: string | null;
  decided_by_name: string | null;
  created_at: string;
  updated_at: string;
}

export interface InsightSyncWatermarkRecord {
  id: number;
  section: InsightAllowedSection;
  last_as_of: string | null;
  last_synced_at: string | null;
  last_status: InsightSyncStatus;
  fetched_count: number;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface InsightRecListFilter {
  rec_type?: InsightRecType | 'ALL';
  status?: InsightRecStatus | 'ALL';
  priority?: InsightRecPriority | 'ALL';
  product_line?: InsightProductLine | 'ALL';
  q?: string;
  page?: number;
  pageSize?: number;
}

export interface InsightRecListResponse {
  rows: InsightRecommendationRecord[];
  total: number;
  page: number;
  pageSize: number;
  countsByType: Record<InsightRecType, number>;
  countsByStatus: Record<InsightRecStatus, number>;
}

export interface InsightRecStatsResponse {
  total: number;
  openCount: number;
  adoptedCount: number;
  snoozedCount: number;
  dismissedCount: number;
  p0OpenCount: number;
  adoptionRatePct: number;
  countsByType: Record<InsightRecType, number>;
  countsByStatus: Record<InsightRecStatus, number>;
  countsByPriority: Record<InsightRecPriority, number>;
}

export interface InsightSyncStatusResponse {
  configured: boolean;
  mode: 'live_api' | 'local_signals_only';
  endpoint_host: string | null;
  allowed_sections: readonly InsightAllowedSection[];
  watermarks: InsightSyncWatermarkRecord[];
  message: string;
}

export interface InsightRecGenerateInput {
  sections?: InsightAllowedSection[];
  maxPages?: number;
}

export interface InsightRecGenerateResponse {
  configured: boolean;
  mode: 'live_api' | 'local_signals_only';
  endpoint_host: string | null;
  created: number;
  updated: number;
  skipped: number;
  reopened: number;
  totalGenerated: number;
  recommendations: InsightRecommendationRecord[];
  message: string;
}

export interface InsightRecAdoptConvertInput {
  id: number;
  expected_lock_version: number;
  target_type?: InsightConvertTargetType;
  project_id?: string | number | null;
  project_code?: string;
  product_line?: InsightProductLine;
  product_id?: string;
  tech_domain?: string;
  decision_reason?: string;
  note?: string;
}

export interface InsightRecAdoptConvertResponse {
  recommendation: InsightRecommendationRecord;
  target_type: InsightConvertTargetType;
  target_id: number;
  target_code: string;
  target_record: Record<string, unknown>;
}

export interface InsightRecSnoozeInput {
  id: number;
  expected_lock_version: number;
  days?: number;
  decision_reason?: string;
}

export interface InsightRecDismissInput {
  id: number;
  expected_lock_version: number;
  decision_reason: string;
}

export interface InsightRecReopenInput {
  id: number;
  expected_lock_version: number;
  decision_reason?: string;
}
