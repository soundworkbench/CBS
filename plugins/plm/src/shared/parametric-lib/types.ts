// ==================== PLM Parametric Library Domain Types ====================

export const PARAM_PARENT_GROUPS = [
  'passive',
  'semiconductor',
  'measurement_sensor',
  'interconnect_power',
  'mechanical',
] as const;

export type ParamParentGroup = string;

export const PARAM_PARENT_GROUP_LABELS: Record<ParamParentGroup, string> = {
  passive: '无源基础器件',
  semiconductor: '半导体与集成电路',
  measurement_sensor: '测量与传感器件',
  interconnect_power: '互连与电源显示',
  mechanical: '结构件与板卡辅材',
};

export const PARAM_CATEGORY_CODES = [
  // passive (5)
  'resistor_smd',
  'capacitor_mlcc',
  'capacitor_elec',
  'inductor',
  'crystal_osc',
  'through_hole_passive',
  // semiconductor (3)
  'diode_mos',
  'analog_ic',
  'mcu_soc',
  // measurement_sensor (3)
  'mems_mic',
  'acoustic_transducer',
  'sensor_module',
  // interconnect_power (4)
  'connector',
  'battery_pack',
  'power_module',
  'display_input',
  // mechanical (5)
  'enclosure_machined',
  'molded_plastic',
  'fastener_mech',
  'pcb_board',
  'packaging_aux',
] as const;

export type ParamCategoryCode = string;

export const PARAM_DATA_TYPES = [
  'number_si',
  'enum',
  'text',
  'boolean',
] as const;

export type ParamDataType = (typeof PARAM_DATA_TYPES)[number];

export const PARAM_VALUE_SOURCES = [
  'auto_parsed',
  'manual',
  'external_catalog',
] as const;

export type ParamValueSource = (typeof PARAM_VALUE_SOURCES)[number];

export const PARAM_VALUE_SOURCE_LABELS: Record<ParamValueSource, string> = {
  auto_parsed: '规则自动解析',
  manual: '工程师手工录入',
  external_catalog: '外部器件库拉参',
};

const parametricLibPolicy = {
  batchPrivileged: ['rd_builder', 'admin', 'plm_admin'] as const,
};

/**
 * Privileged roles allowed to trigger bulk SAP part auto-parsing.
 * Checked strictly against canonical DB roles (never client X-Role headers).
 */
export const PARAMETRIC_BATCH_PRIVILEGED_ROLES = parametricLibPolicy.batchPrivileged;

export const PARAM_KEY_REGEX = /^[a-z][a-z0-9_]{0,63}$/;
export const CATEGORY_CODE_REGEX = /^[a-z][a-z0-9_]{0,63}$/;

// ==================== Template & Category Entities ====================

export interface ParamTemplateRecord {
  external_aliases_json?: string[];
  is_enabled?: boolean;
  id: number;
  category_code: string;
  category_name: string;
  parent_group: ParamParentGroup;
  param_key: string;
  param_label: string;
  data_type: ParamDataType;
  base_unit: string;
  display_units_json: string[];
  enum_options_json: string[];
  is_required: boolean;
  sort_order: number;
  lock_version: number;
  created_at: string;
  updated_at: string;
}

export interface ParamCategorySummary {
  category_code: string;
  category_name: string;
  parent_group: ParamParentGroup;
  template_count: number;
  part_count: number;
}

export interface ParamCategoryGroupTree {
  parent_group: ParamParentGroup;
  group_label: string;
  categories: ParamCategorySummary[];
}

export interface CategoryTreeResponse {
  groups: ParamCategoryGroupTree[];
  total_categories: number;
  total_templates: number;
}

// ==================== Part Parametric Values ====================

export interface PartParamRecord {
  id: number;
  sap_code: string;
  category_code: string;
  param_key: string;
  raw_display_value: string;
  numeric_base_value: number | null;
  unit: string;
  source: ParamValueSource;
  confidence: number;
  lock_version: number;
  updated_by_name: string;
  created_at: string;
  updated_at: string;
}

export interface PartParamUpsertItem {
  param_key: string;
  raw_display_value: string;
  unit?: string;
  source?: ParamValueSource;
  confidence?: number;
  expected_lock_version?: number;
}

export interface PartParamsSaveInput {
  sap_code: string;
  category_code: string;
  params: PartParamUpsertItem[];
  replace_category?: boolean;
}

export interface PartParamsGetResponse {
  sap_code: string;
  part_name: string | null;
  part_spec: string | null;
  reuse_grade: string | null;
  lifecycle: string | null;
  category_code: string | null;
  suggested_category_code?: ParamCategoryCode;
  draft_spec_status?: 'external_draft' | 'pending_review' | 'conflict';
  draft_spec_summary?: string;
  templates: ParamTemplateRecord[];
  params: PartParamRecord[];
}

export interface PartParamsSaveResponse {
  sap_code: string;
  category_code: string;
  saved_count: number;
  params: PartParamRecord[];
}

// ==================== SI Parsing & SAP Auto-Parser ====================

export interface SiParseResult {
  numeric_base_value: number;
  base_unit: string;
  display_unit: string;
  normalized_display: string;
}

export interface ParsedPartParam {
  param_key: string;
  raw_display_value: string;
  numeric_base_value: number | null;
  unit: string;
  confidence: number;
  source?: ParamValueSource;
}

export interface SapPartParseInput {
  sap_code?: string;
  name: string;
  spec?: string;
  mpn?: string;
  category_hint?: string;
}

export interface SapPartParseResult {
  category_code: ParamCategoryCode | null;
  category_name: string | null;
  mfr: string | null;
  mpn: string | null;
  confidence: number;
  params: ParsedPartParam[];
  unparsed_tokens: string[];
}

// ==================== Parametric Range Search ====================

export interface ParamFilterCriterion {
  param_key: string;
  min?: number | string | null;
  max?: number | string | null;
  unit?: string;
  equals?: string | boolean | number | null;
  in_values?: string[];
}

export interface ParametricSearchInput {
  category_code: string;
  filters?: ParamFilterCriterion[];
  reuse_grade?: string;
  lifecycle?: string;
  keyword?: string;
  page?: number;
  pageSize?: number;
}

export interface ParametricSearchHit {
  sap_code: string;
  name: string;
  rev: string;
  spec: string;
  reuse_grade: string;
  lifecycle: string;
  category_code: string;
  params: Record<string, {
    raw_display_value: string;
    numeric_base_value: number | null;
    unit: string;
    source: ParamValueSource;
  }>;
}

export interface ParametricSearchResponse {
  category_code: string;
  templates: ParamTemplateRecord[];
  rows: ParametricSearchHit[];
  total: number;
  page: number;
  pageSize: number;
}

// ==================== Batch Auto-Parse ====================

export type BatchAutoParseMode = 'dry_run' | 'apply';

export interface BatchAutoParseInput {
  mode?: BatchAutoParseMode;
  limit?: number;
  offset?: number;
  sap_codes?: string[];
  category_filter?: string;
}

export interface BatchAutoParseSample {
  sap_code: string;
  name: string;
  category_code: string | null;
  mfr: string | null;
  mpn: string | null;
  parsed_param_count: number;
  skipped_manual_keys: string[];
  confidence: number;
}

export interface BatchAutoParseResponse {
  mode: BatchAutoParseMode;
  scanned_count: number;
  matched_parts_count: number;
  unmatched_parts_count: number;
  created_params_count: number;
  updated_params_count: number;
  skipped_manual_count: number;
  has_more: boolean;
  next_offset: number;
  category_breakdown: Record<string, number>;
  samples: BatchAutoParseSample[];
}

// ==================== External Catalog Adapter ====================

export type ExternalCatalogProvider = 'lcsc' | 'digikey' | 'auto';

export interface ExternalCatalogLookupInput {
  mpn: string;
  part_name?: string;
  provider?: ExternalCatalogProvider;
}

export type ExternalCatalogStatus =
  | 'fetched_specs'
  | 'metadata_only'
  | 'not_found'
  | 'api_key_unconfigured'
  | 'upstream_error';

export interface ExternalCatalogLookupResponse {
  mpn: string;
  provider: ExternalCatalogProvider;
  external_configured: boolean;
  external_status: ExternalCatalogStatus;
  notice: string;
  category_code: ParamCategoryCode | null;
  mfr: string | null;
  datasheet_url: string | null;
  params: ParsedPartParam[];
  local_parse: SapPartParseResult;
}
