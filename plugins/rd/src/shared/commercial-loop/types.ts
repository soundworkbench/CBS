/**
 * Shared types and RBAC role constants for Planning × R&D Commercial Loop (Business Case P&L/NPV + Multi-Gen Roadmap Dependencies + Post-Launch Review).
 */

export const COMMERCIAL_LOOP_READ_ROLES = [
  'rd_viewer',
  'rd_member',
  'rd_builder',
  'admin',
  'root',
] as const;

export const COMMERCIAL_LOOP_WRITE_ROLES = [
  'rd_member',
  'rd_builder',
  'admin',
  'root',
] as const;

/**
 * Strictly restricted to `rd_builder` and `admin` (no implicit root bypass).
 */
export const COMMERCIAL_LOOP_FREEZE_ROLES = [
  'rd_builder',
  'admin',
] as const;

export const BUSINESS_CASE_SCENARIOS = ['base', 'bull', 'bear'] as const;
export type BusinessCaseScenario = (typeof BUSINESS_CASE_SCENARIOS)[number];

export const BUSINESS_CASE_STATUSES = [
  'draft',
  'under_review',
  'baseline_frozen',
  'superseded',
] as const;
export type BusinessCaseStatus = (typeof BUSINESS_CASE_STATUSES)[number];

export const ROADMAP_DEPENDENCY_TYPES = [
  'finish_to_start',
  'start_to_start',
  'cbb_ready',
  'cert_ready',
] as const;
export type RoadmapDependencyType = (typeof ROADMAP_DEPENDENCY_TYPES)[number];

export const ROADMAP_RISK_LEVELS = ['low', 'medium', 'high', 'critical'] as const;
export type RoadmapRiskLevel = (typeof ROADMAP_RISK_LEVELS)[number];

export const ROADMAP_DEPENDENCY_STATUSES = ['active', 'mitigated', 'resolved'] as const;
export type RoadmapDependencyStatus = (typeof ROADMAP_DEPENDENCY_STATUSES)[number];

export const PLR_REVIEW_WINDOWS = ['day_90', 'day_180', 'day_365'] as const;
export type PlrReviewWindow = (typeof PLR_REVIEW_WINDOWS)[number];

export const PLR_VERDICTS = [
  'exceeded',
  'on_track',
  'below_plan',
  'pivot_needed',
] as const;
export type PlrVerdict = (typeof PLR_VERDICTS)[number];

export interface YearlyPlanInput {
  year: number;
  units: number;
  asp: number;
  unitCost: number;
  opexK: number;
}

export interface YearlyPlanRow extends YearlyPlanInput {
  revenueK: number;
  grossProfitK: number;
  netCashflowK: number;
}

export interface FinancialModelInput {
  discountRatePct: number;
  rdCapexK: number;
  rdOpexK: number;
  yearlyPlan: readonly YearlyPlanInput[];
}

export interface FinancialModelOutput {
  yearlyPlan: YearlyPlanRow[];
  totalInvestmentK: number;
  totalRevenueK: number;
  totalGrossProfitK: number;
  totalOpexK: number;
  totalNetCashflowK: number;
  grossMarginPct: number;
  npvK: number;
  irrPct: number | null;
  paybackMonths: number | null;
}

export interface BusinessCaseRecord {
  id: number;
  project_id: number | null;
  project_code: string;
  product_line: string;
  title: string;
  scenario: BusinessCaseScenario;
  discount_rate_pct: number;
  rd_capex_k: number;
  rd_opex_k: number;
  yearly_plan_json: YearlyPlanRow[];
  npv_k: number;
  irr_pct: number | null;
  payback_months: number | null;
  gross_margin_pct: number;
  status: BusinessCaseStatus;
  lock_version: number;
  created_by_name: string;
  created_at: string;
  updated_at: string;
}

export interface BusinessCaseCreateInput {
  project_id?: number | null;
  project_code: string;
  product_line: string;
  title: string;
  scenario?: BusinessCaseScenario;
  discount_rate_pct?: number;
  rd_capex_k: number;
  rd_opex_k: number;
  yearly_plan_json: YearlyPlanInput[];
  status?: 'draft' | 'under_review';
}

export interface BusinessCaseUpdateInput {
  project_id?: number | null;
  product_line?: string;
  title?: string;
  discount_rate_pct?: number;
  rd_capex_k?: number;
  rd_opex_k?: number;
  yearly_plan_json?: YearlyPlanInput[];
  status?: 'draft' | 'under_review';
  lock_version: number;
}

export interface BusinessCaseFreezeInput {
  lock_version: number;
}

export interface BusinessCaseListFilter {
  project_id?: number;
  project_code?: string;
  product_line?: string;
  scenario?: BusinessCaseScenario;
  status?: BusinessCaseStatus;
  q?: string;
}

export interface BusinessCaseListResponse {
  items: BusinessCaseRecord[];
  total: number;
}

export interface ScenarioDeltaMetrics {
  revenueDeltaK: number;
  npvDeltaK: number;
  grossMarginDeltaPct: number;
  irrDeltaPct: number | null;
  paybackDeltaMonths: number | null;
}

export interface ScenarioComparisonResult {
  project_code: string;
  base: BusinessCaseRecord | null;
  bull: BusinessCaseRecord | null;
  bear: BusinessCaseRecord | null;
  deltas: {
    bullVsBase: ScenarioDeltaMetrics | null;
    bearVsBase: ScenarioDeltaMetrics | null;
  };
}

export interface RoadmapDependencyRecord {
  id: number;
  upstream_project_id: number;
  upstream_milestone: string;
  downstream_project_id: number;
  downstream_milestone: string;
  dependency_type: RoadmapDependencyType;
  lag_days: number;
  risk_level: RoadmapRiskLevel;
  status: RoadmapDependencyStatus;
  notes: string | null;
  lock_version: number;
  created_by_name: string;
  created_at: string;
  updated_at: string;
}

export interface RoadmapDependencyCreateInput {
  upstream_project_id: number;
  upstream_milestone: string;
  downstream_project_id: number;
  downstream_milestone: string;
  dependency_type?: RoadmapDependencyType;
  lag_days?: number;
  risk_level?: RoadmapRiskLevel;
  status?: RoadmapDependencyStatus;
  notes?: string | null;
}

export interface RoadmapDependencyUpdateInput {
  upstream_project_id?: number;
  upstream_milestone?: string;
  downstream_project_id?: number;
  downstream_milestone?: string;
  dependency_type?: RoadmapDependencyType;
  lag_days?: number;
  risk_level?: RoadmapRiskLevel;
  status?: RoadmapDependencyStatus;
  notes?: string | null;
  lock_version: number;
}

export interface RoadmapDelayPropagationAlert {
  dependency_id: number;
  upstream_project_id: number;
  upstream_project_name: string;
  upstream_milestone: string;
  upstream_delay_days: number;
  downstream_project_id: number;
  downstream_project_name: string;
  downstream_milestone: string;
  dependency_type: RoadmapDependencyType;
  lag_days: number;
  propagated_delay_days: number;
  redline_alert: boolean;
  severity: 'normal' | 'warning' | 'redline';
  risk_level: RoadmapRiskLevel;
  status: RoadmapDependencyStatus;
  impact_summary: string;
}

export interface RoadmapDepsListFilter {
  project_id?: number;
  upstream_project_id?: number;
  downstream_project_id?: number;
  risk_level?: RoadmapRiskLevel;
  status?: RoadmapDependencyStatus;
}

export interface RoadmapDepsListResponse {
  items: RoadmapDependencyRecord[];
  alerts: RoadmapDelayPropagationAlert[];
  summary: {
    total: number;
    activeCount: number;
    redlineCount: number;
    maxPropagatedDelayDays: number;
  };
}

export interface PlrActionItem {
  id: string;
  title: string;
  ownerRole: string;
  dueDate?: string | null;
  status: 'open' | 'in_progress' | 'done';
}

export interface PostLaunchReviewRecord {
  id: number;
  project_id: number;
  business_case_id: number | null;
  review_window: PlrReviewWindow;
  planned_revenue_k: number;
  actual_revenue_k: number;
  planned_margin_pct: number;
  actual_margin_pct: number;
  variance_pct: number;
  verdict: PlrVerdict;
  lessons_learned_md: string;
  action_items_json: PlrActionItem[];
  lock_version: number;
  created_by_name: string;
  created_at: string;
  updated_at: string;
}

export interface PostLaunchReviewCreateInput {
  project_id: number;
  business_case_id?: number | null;
  review_window: PlrReviewWindow;
  planned_revenue_k?: number | null;
  actual_revenue_k: number;
  planned_margin_pct?: number | null;
  actual_margin_pct: number;
  verdict?: PlrVerdict;
  lessons_learned_md?: string;
  action_items_json?: PlrActionItem[];
}

export interface PostLaunchReviewUpdateInput {
  business_case_id?: number | null;
  planned_revenue_k?: number;
  actual_revenue_k?: number;
  planned_margin_pct?: number;
  actual_margin_pct?: number;
  verdict?: PlrVerdict;
  lessons_learned_md?: string;
  action_items_json?: PlrActionItem[];
  lock_version: number;
}

export interface PostLaunchReviewListFilter {
  project_id?: number;
  business_case_id?: number;
  review_window?: PlrReviewWindow;
  verdict?: PlrVerdict;
}

export interface PostLaunchReviewListResponse {
  items: PostLaunchReviewRecord[];
  total: number;
}
