import { RD_FINANCIAL_VIEW_ROLES } from '../access-control/types';
import type { CanonicalProductLineCode } from './canonical-lines';

export type PlanningLineFinancialSnapshot = {
  tableId: string;
  recordId: string;
  fiscalYear: string | null;
  month?: number | null;
  metrics: Record<string, number | null>;
} & ({
  isCombinedGroup: true;
  lineName: string;
  lineCode?: never;
  coveredLineCodes: string[];
  coveredLineNames: string[];
} | {
  isCombinedGroup?: false;
  lineCode?: string;
  lineName: string | null;
});

export const PRODUCT_LIFECYCLE_KINDS = ['candidate', 'formal'] as const;
export type ProductLifecycleKind = (typeof PRODUCT_LIFECYCLE_KINDS)[number];

export const PRODUCT_MATURITY_CODES = ['M1', 'M2', 'M3', 'M4'] as const;
export type ProductMaturityCode = (typeof PRODUCT_MATURITY_CODES)[number];

export const PRODUCT_IMAGE_ROLES = ['primary', 'gallery', 'diagram'] as const;
export type ProductImageRole = (typeof PRODUCT_IMAGE_ROLES)[number];

export const ALLOWED_PRODUCT_IMAGE_MIMES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/avif',
] as const;
export type AllowedProductImageMime = (typeof ALLOWED_PRODUCT_IMAGE_MIMES)[number];

export const MAX_PRODUCT_IMAGE_BYTES = 5 * 1024 * 1024;

export const PRODUCT_TREE_NODE_KINDS = ['family', 'series', 'product'] as const;
export type ProductTreeNodeKind = (typeof PRODUCT_TREE_NODE_KINDS)[number];

export const PRODUCT_LIFECYCLE_STAGES = [
  'planning',
  'developing',
  'on_sale',
  'eos',
  'eol',
  'retired',
] as const;
export type ProductLifecycleStage = (typeof PRODUCT_LIFECYCLE_STAGES)[number];

export const PRODUCT_VERSION_TRACKS = ['on_sale', 'in_dev', 'pilot', 'eol'] as const;
export type ProductVersionTrack = (typeof PRODUCT_VERSION_TRACKS)[number];

export const PRODUCT_VERSION_STATUSES = ['draft', 'active', 'released', 'deprecated'] as const;
export type ProductVersionStatus = (typeof PRODUCT_VERSION_STATUSES)[number];

export const PRODUCT_PROJECT_LINK_ROLES = [
  'primary_delivery',
  'version_iteration',
  'cost_down',
  'platform_cbb',
  'compliance_upgrade',
] as const;
export type ProductProjectLinkRole = (typeof PRODUCT_PROJECT_LINK_ROLES)[number];

export const LEAD_ATTRIBUTION_STATUSES = ['verified', 'pending_verify', 'unconnected'] as const;
export type LeadAttributionStatus = (typeof LEAD_ATTRIBUTION_STATUSES)[number];

export const METRIC_GAP_ACTION_STATUSES = ['open', 'in_verification', 'verified', 'closed'] as const;
export type MetricGapActionStatus = (typeof METRIC_GAP_ACTION_STATUSES)[number];

export const DATA_GAP_DOMAINS = ['commercial', 'planning', 'engineering', 'quality'] as const;
export type DataGapDomain = (typeof DATA_GAP_DOMAINS)[number];

export const DATA_GAP_STATUSES = ['connected', 'pending_verify', 'not_connected'] as const;
export type DataGapStatus = (typeof DATA_GAP_STATUSES)[number];

export const PRODUCT_WORKBENCH_READ_ROLES = [
  'rd_viewer',
  'rd_member',
  'rd_engineer',
  'rd_pmo',
  'plm_admin',
  'doc_control',
  'rd_builder',
  'planning_reader',
  ...RD_FINANCIAL_VIEW_ROLES,
] as const;

export const PRODUCT_WORKBENCH_WRITE_ROLES = [
  'root',
  'admin',
  'rd_builder',
  'rd_pmo',
  'plm_admin',
  'hub_admin',
  'planning_admin',
  'planning_approver',
  'planning_editor',
  'biz_exec',
] as const;

export const PRODUCT_WORKBENCH_FINANCIAL_READ_ROLES = RD_FINANCIAL_VIEW_ROLES;

export const PRODUCT_WORKBENCH_FINANCIAL_WRITE_ROLES = [
  'root',
  'admin',
  'hub_admin',
  'planning_admin',
  'planning_approver',
  'planning_editor',
  'biz_exec',
] as const;

export interface ProductSpecItem {
  key: string;
  label: string;
  values: string[];
}

export interface ProductCounterpartItem {
  id: string;
  company: string;
  model: string;
  strength: string;
  position: string;
  status: string;
}

export interface RdProductRecord {
  id: number | null;
  product_code: string;
  lifecycle_kind: ProductLifecycleKind;
  lifecycle_stage: ProductLifecycleStage;
  planning_line_code: string | null;
  planning_product_id: string | null;
  ontology_entity_id: string | null;
  primary_sap_code: string | null;
  display_name: string;
  family_code?: string | null;
  family_name?: string | null;
  series_key?: string | null;
  series_name?: string | null;
  maturity_code?: ProductMaturityCode | null;
  tags?: string[];
  note?: string;
  specs?: ProductSpecItem[];
  counterparts?: ProductCounterpartItem[];
  primary_image_id?: number | null;
  has_image?: boolean;
  eol_date: string | null;
  eol_replacement_product_id: number | null;
  quality_health_override: string | null;
  owner_role: string;
  lock_version: number;
  identity_source: 'rd_products' | 'ontology' | 'planning' | 'merged';
  parent_line_name?: string | null;
  linked_project_count?: number;
  version_count?: number;
  created_at: string;
  updated_at: string;
}

export interface RdProductFamilyRecord {
  id: number | null;
  canonical_line_code: CanonicalProductLineCode;
  family_code: string;
  display_name: string;
  status: string;
  note: string;
  sort_order: number;
  source_origin: 'rd_ssot' | 'planning' | 'ontology' | 'merged';
  lock_version: number;
  created_at: string;
  updated_at: string;
}

export interface RdProductSeriesRecord {
  id: number | null;
  canonical_line_code: CanonicalProductLineCode;
  family_code: string;
  series_key: string;
  display_name: string;
  status: string;
  in_research: boolean;
  note: string;
  sort_order: number;
  source_origin: 'rd_ssot' | 'planning' | 'ontology' | 'merged';
  lock_version: number;
  created_at: string;
  updated_at: string;
}

export interface ProductTreeSeriesNode {
  id: number | null;
  series_key: string;
  display_name: string;
  family_code: string;
  canonical_line_code: CanonicalProductLineCode;
  status: string;
  in_research: boolean;
  note: string;
  sort_order: number;
  source_origin: 'rd_ssot' | 'planning' | 'ontology' | 'merged';
  lock_version: number;
  products: RdProductRecord[];
}

export interface ProductTreeFamilyNode {
  id: number | null;
  family_code: string;
  display_name: string;
  canonical_line_code: CanonicalProductLineCode;
  status: string;
  note: string;
  sort_order: number;
  source_origin: 'rd_ssot' | 'planning' | 'ontology' | 'merged';
  lock_version: number;
  series: ProductTreeSeriesNode[];
  directProducts: RdProductRecord[];
  productCount: number;
}

export interface ProductTreeLineNode {
  lineCode: CanonicalProductLineCode;
  prefix: 'EL' | 'IM' | 'NO' | 'DA' | 'SE';
  shortLabel: string;
  displayName: string;
  ontologyEntityId: string | null;
  source: 'rd_ssot' | 'ontology' | 'planning' | 'merged';
  status: string;
  families: ProductTreeFamilyNode[];
  ungroupedProducts: RdProductRecord[];
  familyCount: number;
  seriesCount: number;
  productCount: number;
}

export interface RdProductImageRecord {
  id: number;
  product_code: string;
  product_id: number | null;
  image_role: ProductImageRole;
  is_primary: boolean;
  sha256: string;
  mime_type: AllowedProductImageMime;
  byte_size: number;
  width_px: number | null;
  height_px: number | null;
  alt_text: string;
  sort_order: number;
  uploaded_by_user_id: string;
  uploaded_by_role: string;
  lock_version: number;
  created_at: string;
  updated_at: string;
}

export interface RdProductVersionRecord {
  id: number;
  product_id: number;
  version_code: string;
  version_track: ProductVersionTrack;
  status: ProductVersionStatus;
  bom_key: string | null;
  bom_plant: string | null;
  frozen_baseline_no: string | null;
  launch_date: string | null;
  target_ga_date: string | null;
  lock_version: number;
  created_at: string;
  updated_at: string;
}

export interface RdProductProjectLinkRecord {
  id: number;
  product_id: number;
  project_work_item_id: string;
  target_version_id: number | null;
  link_role: ProductProjectLinkRole;
  is_primary: boolean;
  linked_by_user_id: string;
  linked_by_role: string;
  note: string;
  lock_version: number;
  created_at: string;
  updated_at: string;
}

export interface UnlinkedProjectSummary {
  work_item_id: string;
  name: string;
  stage: string;
  status: string;
  unlinked: true;
}

export interface RdProductLeadAttributionRecord {
  id: number;
  source_product_id: number;
  source_version_id: number | null;
  review_window: string;
  target_pro_product_id: number;
  qualified_leads_count: number | null;
  converted_orders_count: number | null;
  attributed_pipeline_k: number | null;
  attributed_booked_rev_k: number | null;
  attribution_rule: string;
  verification_status: LeadAttributionStatus;
  lock_version: number;
  updated_at: string;
}

export interface RdCommercialSimulationRecord {
  id: number;
  dataMode: 'simulation';
  product_id: number;
  product_version_id: number | null;
  base_plr_id: number | null;
  scenario_name: string;
  assumptions_json: Record<string, unknown>;
  simulated_metrics_json: Record<string, unknown>;
  created_by_user_id: string;
  created_at: string;
  updated_at: string;
}

export interface RdMetricGapActionRecord {
  id: number;
  idempotency_key: string;
  plr_id: number;
  product_id: number | null;
  product_version_id: number | null;
  metric_key: string;
  target_value: number | null;
  actual_value: number | null;
  gap_summary: string;
  requirement_id: number | null;
  verification_task_id: number | null;
  assignee_user_id: string;
  status: MetricGapActionStatus;
  verification_round: number;
  lock_version: number;
  created_by_user_id: string;
  created_at: string;
  updated_at: string;
}

export interface RdDataGapRegistryItem {
  id: number | null;
  metric_key: string;
  metric_label: string;
  domain: DataGapDomain;
  is_financial: boolean;
  sourceSystem: string;
  sourceField: string;
  definition: string;
  ownerRole: string;
  status: DataGapStatus;
  gapDescription: string;
  integrationPlanStatus: string;
  probeTable: string | null;
  probedRowCount: number | null;
  lock_version: number;
  updated_at: string | null;
}

export interface BomLinkedDocFileItem {
  fileId: string;
  sapCode: string;
  fileName: string;
  fileCategory: string;
  version: string;
  lifecycle: string;
  drawingPackageId: string | null;
  drawingNo: string | null;
  signoffLocked: boolean;
}

export interface BomLinkedDrawingPackageItem {
  packageCode: string;
  packageName: string;
  productCode: string;
  version: string;
  stageStamp: string;
  status: string;
  signoffRound: number;
  signBeforeDownload: boolean;
}

export interface BomLinkedExGuardItem {
  id: number;
  partSapCode: string;
  parentSapCode: string | null;
  guardType: string;
  status: string;
  certNo: string | null;
  reason: string | null;
}

export interface BomLinkedDocsEntry {
  sapCode: string;
  files: BomLinkedDocFileItem[];
  drawingPackages: BomLinkedDrawingPackageItem[];
  exGuardLocks: BomLinkedExGuardItem[];
  hasActiveExLock: boolean;
  signoffSummary: {
    totalPackages: number;
    releasedCount: number;
    inSignoffCount: number;
    draftCount: number;
  };
}
