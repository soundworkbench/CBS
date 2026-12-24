import type { RdFinancialViewRole } from '../access-control/types';

/**
 * Shared types, domain enums, and RBAC constants for SoundWorkbench R&D Workbench GTM Hub.
 * Zero personal PII: all ownership fields use user IDs or generic role titles.
 */

export const GTM_SUB_TABS = [
  'gtm-launch',
  'gtm-value-prop',
  'gtm-sales-kit',
  'gtm-first-orders',
] as const;
export type GtmSubTab = (typeof GTM_SUB_TABS)[number];

export const GTM_SUB_TAB_LABELS = {
  'gtm-launch': '上市计划',
  'gtm-value-prop': '卖点与竞争',
  'gtm-sales-kit': '销售工具包',
  'gtm-first-orders': '样板与复盘',
} as const satisfies Record<GtmSubTab, string>;

const gtmRolePolicy = {
  read: [
    'root',
    'rd_builder',
    'rd_pmo',
    'plm_admin',
    'doc_control',
    'rd_member',
    'rd_viewer',
    'admin',
  ] as const,
  write: ['root', 'rd_builder', 'rd_pmo', 'plm_admin', 'admin'] as const,
  financialRead: [
    'root',
    'admin',
    'hub_admin',
    'hub_viewer',
    'planning_admin',
    'planning_approver',
    'planning_editor',
    'biz_exec',
    'finance_viewer',
    'product_business_viewer',
  ] as const satisfies readonly RdFinancialViewRole[],
  financialWrite: [
    'root',
    'admin',
    'hub_admin',
    'planning_admin',
    'planning_approver',
    'planning_editor',
    'biz_exec',
  ] as const satisfies readonly RdFinancialViewRole[],
};

/**
 * DB-only positive RBAC allowlists enforced by GTM server actions (fail-closed).
 */
export const GTM_READ_ROLES = gtmRolePolicy.read;

export const GTM_WRITE_ROLES = gtmRolePolicy.write;

export const GTM_FINANCIAL_READ_ROLES = gtmRolePolicy.financialRead;

export const GTM_FINANCIAL_WRITE_ROLES = gtmRolePolicy.financialWrite;

// ==================== 1. Launch Plans & Readiness ====================

export const GTM_LAUNCH_TIERS = [
  'tier1_flagship',
  'tier2_major',
  'tier3_update',
] as const;
export type GtmLaunchTier = (typeof GTM_LAUNCH_TIERS)[number];

export const GTM_IPD_GATE_ANCHORS = [
  'CDCP',
  'PDCP',
  'TR4A',
  'TR5',
  'LDCP_GA',
] as const;
export type GtmIpdGateAnchor = (typeof GTM_IPD_GATE_ANCHORS)[number];

export const GTM_READINESS_DOMAINS = [
  'rd',
  'marketing',
  'sales',
  'service',
  'supply_chain',
  'compliance',
] as const;
export type GtmReadinessDomain = (typeof GTM_READINESS_DOMAINS)[number];

export const GTM_READINESS_ITEM_STATUSES = [
  'not_started',
  'in_progress',
  'ready',
  'blocked',
] as const;
export type GtmReadinessItemStatus = (typeof GTM_READINESS_ITEM_STATUSES)[number];

export const GTM_LAUNCH_PLAN_STATUSES = [
  'draft',
  'active',
  'ready_for_ga',
  'launched',
  'archived',
] as const;
export type GtmLaunchPlanStatus = (typeof GTM_LAUNCH_PLAN_STATUSES)[number];

export interface GtmReadinessCheckItem {
  id: string;
  domain: GtmReadinessDomain;
  title: string;
  owner_role: string;
  status: GtmReadinessItemStatus;
  is_blocking: boolean;
  evidence_note?: string;
}

export interface GtmLaunchPlanRecord {
  id: number;
  project_id: number | null;
  product_tree_node_id: string | null;
  plan_code: string;
  title: string;
  product_line: string;
  launch_tier: GtmLaunchTier;
  target_ga_date: string | null;
  ipd_gate_anchor: GtmIpdGateAnchor;
  readiness_items_json: GtmReadinessCheckItem[];
  readiness_score: number;
  blocking_count: number;
  status: GtmLaunchPlanStatus;
  lock_version: number;
  created_by_user_id: string;
  updated_by_user_id: string;
  created_at: string;
  updated_at: string;
}

export interface GtmLaunchPlanListFilter {
  project_id?: number;
  product_tree_node_id?: string;
  product_line?: string;
  launch_tier?: GtmLaunchTier;
  ipd_gate_anchor?: GtmIpdGateAnchor;
  status?: GtmLaunchPlanStatus;
  q?: string;
}

export interface GtmLaunchPlanUpsertInput {
  id?: number;
  expected_lock_version?: number;
  project_id?: number | null;
  product_tree_node_id?: string | null;
  plan_code: string;
  title: string;
  product_line: string;
  launch_tier: GtmLaunchTier;
  target_ga_date?: string | null;
  ipd_gate_anchor: GtmIpdGateAnchor;
  readiness_items_json: GtmReadinessCheckItem[];
  status?: GtmLaunchPlanStatus;
}

export interface GtmLaunchPlanStatusUpdateInput {
  id: number;
  expected_lock_version: number;
  status: GtmLaunchPlanStatus;
}

export interface GtmLaunchPlanListResponse {
  items: GtmLaunchPlanRecord[];
  total: number;
  avg_readiness_score: number;
  total_blocking_count: number;
}

// ==================== 2. Value Propositions & Competitive ====================

export const GTM_VALUE_PROP_ITEM_TYPES = [
  'appeals_profile',
  'ffab_card',
  'battlecard',
] as const;
export type GtmValuePropItemType = (typeof GTM_VALUE_PROP_ITEM_TYPES)[number];

export const GTM_VALUE_PROP_STATUSES = [
  'draft',
  'verified',
  'archived',
] as const;
export type GtmValuePropStatus = (typeof GTM_VALUE_PROP_STATUSES)[number];

export const GTM_APPEALS_DIMENSIONS = [
  'price',
  'availability',
  'packaging',
  'performance',
  'ease_of_use',
  'assurances',
  'life_cycle_cost',
  'social_acceptance',
] as const;
export type GtmAppealsDimension = (typeof GTM_APPEALS_DIMENSIONS)[number];

export interface GtmAppealsScoreEntry {
  reference: number;
  competitor: number;
  weight?: number;
  note?: string;
}

export type GtmAppealsScores = Record<GtmAppealsDimension, GtmAppealsScoreEntry>;

export interface GtmFfabPayload {
  feature: string;
  function: string;
  advantage: string;
  benefit: string;
  proof_refs?: string[];
}

export interface GtmBattlecardPayload {
  competitor_brand: string;
  competitor_claim: string;
  reference_counter: string;
  evidence_refs: string[];
}

export interface GtmValuePropRecord {
  id: number;
  project_id: number | null;
  product_tree_node_id: string | null;
  item_type: GtmValuePropItemType;
  title: string;
  target_segment: string;
  appeals_scores_json: GtmAppealsScores | null;
  ffab_json: GtmFfabPayload | null;
  battlecard_json: GtmBattlecardPayload | null;
  status: GtmValuePropStatus;
  lock_version: number;
  created_by_user_id: string;
  created_at: string;
  updated_at: string;
}

export interface GtmValuePropListFilter {
  project_id?: number;
  product_tree_node_id?: string;
  item_type?: GtmValuePropItemType;
  status?: GtmValuePropStatus;
  target_segment?: string;
  q?: string;
}

export interface GtmValuePropUpsertInput {
  id?: number;
  expected_lock_version?: number;
  project_id?: number | null;
  product_tree_node_id?: string | null;
  item_type: GtmValuePropItemType;
  title: string;
  target_segment: string;
  appeals_scores_json?: GtmAppealsScores | null;
  ffab_json?: GtmFfabPayload | null;
  battlecard_json?: GtmBattlecardPayload | null;
  status?: GtmValuePropStatus;
}

export interface GtmValuePropStatusUpdateInput {
  id: number;
  expected_lock_version: number;
  status: GtmValuePropStatus;
}

export interface GtmValuePropListResponse {
  items: GtmValuePropRecord[];
  total: number;
}

// ==================== 3. Sales Kits (656 Hub) ====================

export const GTM_SALES_KIT_TYPES = [
  'one_pager',
  'presales_deck',
  'config_quote',
  'sales_playbook',
  'internal_faq',
  'case_study',
] as const;
export type GtmSalesKitType = (typeof GTM_SALES_KIT_TYPES)[number];

const gtmTargetAudiences = [
  'sales',
  'presales_fae',
  'channel_partner',
  'key_account_mgr',
  'executive_visit',
] as const;

export const GTM_TARGET_ROLES = gtmTargetAudiences;
export type GtmTargetRole = (typeof GTM_TARGET_ROLES)[number];

export const GTM_AUDIENCE_SCOPES = [
  'internal_only',
  'channel',
  'customer',
] as const;
export type GtmAudienceScope = (typeof GTM_AUDIENCE_SCOPES)[number];

export const GTM_SALES_KIT_APPROVAL_STATUSES = [
  'draft',
  'in_review',
  'published',
  'superseded',
] as const;
export type GtmSalesKitApprovalStatus = (typeof GTM_SALES_KIT_APPROVAL_STATUSES)[number];

export interface GtmOnePagerGuidance {
  word_count: number;
  target_min: 300;
  target_max: 500;
  status: 'too_short' | 'optimal' | 'too_long';
  message: string;
}

export interface GtmSalesKitRecord {
  id: number;
  project_id: number | null;
  product_tree_node_id: string | null;
  kit_code: string;
  kit_type: GtmSalesKitType;
  target_roles_json: GtmTargetRole[];
  title: string;
  summary_content: string;
  word_count: number;
  one_pager_guidance?: GtmOnePagerGuidance | null;
  audience_scope: GtmAudienceScope;
  external_share_allowed: boolean;
  version_label: string;
  approval_status: GtmSalesKitApprovalStatus;
  created_by_user_id: string;
  reviewer_user_id: string | null;
  published_at: string | null;
  lock_version: number;
  created_at: string;
  updated_at: string;
}

export interface GtmSalesKitListFilter {
  project_id?: number;
  product_tree_node_id?: string;
  kit_type?: GtmSalesKitType;
  audience_scope?: GtmAudienceScope;
  approval_status?: GtmSalesKitApprovalStatus;
  q?: string;
}

export interface GtmSalesKitUpsertInput {
  id?: number;
  expected_lock_version?: number;
  project_id?: number | null;
  product_tree_node_id?: string | null;
  kit_code: string;
  kit_type: GtmSalesKitType;
  target_roles_json: GtmTargetRole[];
  title: string;
  summary_content: string;
  audience_scope?: GtmAudienceScope;
  external_share_allowed?: boolean;
  version_label: string;
}

export interface GtmSalesKitPublishInput {
  id: number;
  expected_lock_version: number;
  target_status: GtmSalesKitApprovalStatus;
}

export interface GtmSalesKitExportCheckResult {
  allowed: boolean;
  kit_id: number;
  kit_code: string;
  kit_type: GtmSalesKitType;
  audience_scope: GtmAudienceScope;
  version_label: string;
  watermark_notice: string;
}

export interface GtmSalesKitListResponse {
  items: GtmSalesKitRecord[];
  total: number;
  internal_faq_locked_count: number;
}

// ==================== 4. First Orders & Commercial Win/Loss ====================

export const GTM_FIRST_ORDER_RECORD_TYPES = [
  'lighthouse_order',
  'win_loss_review',
] as const;
export type GtmFirstOrderRecordType = (typeof GTM_FIRST_ORDER_RECORD_TYPES)[number];

export const GTM_ORDER_SLOTS = ['1', '2', '3', 'scale'] as const;
export type GtmOrderSlot = (typeof GTM_ORDER_SLOTS)[number];

export const GTM_FUNNEL_STAGES = [
  'target_customer',
  'validation_proto',
  'first_three_lighthouse',
  'scale_replication',
] as const;
export type GtmFunnelStage = (typeof GTM_FUNNEL_STAGES)[number];

export const GTM_ORDER_OUTCOMES = ['in_progress', 'won', 'lost'] as const;
export type GtmOrderOutcome = (typeof GTM_ORDER_OUTCOMES)[number];

export const GTM_WIN_LOSS_REASON_TAGS = [
  'price',
  'performance',
  'lead_time',
  'ex_proof_cert',
  'service',
  'competitor_relation',
  'ecosystem',
  'delivery_quality',
] as const;
export type GtmWinLossReasonTag = (typeof GTM_WIN_LOSS_REASON_TAGS)[number];

export interface GtmWinLossReasonEntry {
  tag: GtmWinLossReasonTag;
  impact: 'positive' | 'negative' | 'neutral';
  detail?: string;
}

export interface GtmFirstOrderRecord {
  id: number;
  project_id: number | null;
  product_tree_node_id: string | null;
  record_type: GtmFirstOrderRecordType;
  order_slot: GtmOrderSlot | null;
  customer_segment_label: string;
  funnel_stage: GtmFunnelStage;
  is_existing_customer: boolean;
  outcome: GtmOrderOutcome;
  win_loss_reasons_json: GtmWinLossReasonEntry[];
  product_line: string;
  shelf_promotion_recommended: boolean;
  shelf_promotion_notice?: string | null;
  lighthouse_won_count?: number;
  lock_version: number;
  created_by_user_id: string;
  created_at: string;
  updated_at: string;
}

export interface GtmFirstOrderListFilter {
  project_id?: number;
  product_tree_node_id?: string;
  record_type?: GtmFirstOrderRecordType;
  funnel_stage?: GtmFunnelStage;
  outcome?: GtmOrderOutcome;
  product_line?: string;
  is_existing_customer?: boolean;
  q?: string;
}

export interface GtmFirstOrderUpsertInput {
  id?: number;
  expected_lock_version?: number;
  project_id?: number | null;
  product_tree_node_id?: string | null;
  record_type: GtmFirstOrderRecordType;
  order_slot?: GtmOrderSlot | null;
  customer_segment_label: string;
  funnel_stage: GtmFunnelStage;
  is_existing_customer: boolean;
  outcome: GtmOrderOutcome;
  win_loss_reasons_json: GtmWinLossReasonEntry[];
  product_line: string;
}

export interface GtmShelfPromotionGroup {
  group_key: string;
  product_line: string;
  product_tree_node_id: string | null;
  won_lighthouse_count: number;
  recommended: boolean;
  notice: string;
}

export interface GtmFirstOrderListResponse {
  items: GtmFirstOrderRecord[];
  total: number;
  funnel_counts: Record<GtmFunnelStage, number>;
  existing_customer_ratio_pct: number;
  shelf_promotion_groups: GtmShelfPromotionGroup[];
}

// ==================== 5. Hub Summary ====================

export interface GtmSummaryResponse {
  financials_restricted?: boolean;
  launch_plans: {
    total: number;
    active: number;
    ready_for_ga: number;
    launched: number;
    avg_readiness_score: number;
    total_blocking_items: number;
  };
  value_propositions: {
    total: number;
    verified: number;
    appeals_count: number;
    ffab_count: number;
    battlecard_count: number;
  };
  sales_kits: {
    total: number;
    published: number;
    in_review: number;
    internal_faq_locked_count: number;
  };
  first_orders: {
    total: number;
    lighthouse_won: number;
    win_loss_reviews: number;
    existing_customer_ratio_pct: number;
    shelf_promotion_ready_groups: GtmShelfPromotionGroup[];
  };
}
