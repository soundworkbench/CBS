import type { PlmAvlSupplier } from '../plm/parts.js';

// ==================== Part Master Enrichment Domain Constants ====================

export const SAP_FROZEN_LIFECYCLE = '已停用/冻结' as const;

export const PART_ENG_CATEGORIES = [
  '整机',
  '结构件',
  'PCBA',
  '电子元器件',
  '传感器模组',
  '线缆包材',
  '软件固件',
] as const;

export type PartEngCategory = (typeof PART_ENG_CATEGORIES)[number];

export const PART_PREFERRED_GRADES = ['优选', 'CBB', '慎用', '停产禁选'] as const;

export type PartPreferredGrade = (typeof PART_PREFERRED_GRADES)[number];

export const PART_COMPLIANCE_TAG_PRESETS = [
  'RoHS',
  'REACH',
  'Ex',
  'CE',
  'FCC',
  '带锂电池',
] as const;

export type PartComplianceTagPreset = (typeof PART_COMPLIANCE_TAG_PRESETS)[number];

export const PART_AUDIT_SOURCES = ['manual', 'excel_import', 'cbb_tag'] as const;

export type PartAuditSource = (typeof PART_AUDIT_SOURCES)[number];

export const PART_AUDIT_SOURCE_LABELS: Record<PartAuditSource, string> = {
  manual: '手动编辑',
  excel_import: '批量导入',
  cbb_tag: 'CBB 打标',
};

export const SAP_PROCUREMENT_TYPE_LABELS: Record<string, string> = {
  E: '自制生产 (E)',
  F: '外部采购 (F)',
  X: '自制/外购均可 (X)',
};

const partMasterPolicy = {
  edit: [
    'rd_builder',
    'rd_engineer',
    'rd_admin',
    'root',
    'admin',
    'plm_admin',
    'rd_pm',
    'pdt_manager',
  ] as const,
};

export const RD_PART_MASTER_EDIT_ROLES = partMasterPolicy.edit;

export const MAX_BULK_ENRICH_ROWS = 1000;

/**
 * SAP S/4HANA read-only backbone & extended fields.
 * Strictly forbidden from any PLM frontend edit or bulk import override.
 */
export const SAP_LOCKED_FIELD_KEYS = [
  'sap_code',
  'sap',
  'name',
  'product_type',
  'productType',
  'product_group',
  'productGroup',
  'base_unit',
  'baseUnit',
  'unit',
  'plants_json',
  'plants',
  'sap_changed_at',
  'sapChangedAt',
  'sap_sync_status',
  'sapSyncStatus',
  'data_source',
  'dataSource',
  'has_bom',
  'hasBom',
  'lifecycle',
  'product_old_id',
  'productOldId',
  'material_shelf',
  'materialShelf',
  'custom_attr1',
  'customAttr1',
  'low_level_code',
  'lowLevelCode',
  'procurement_type',
  'procurementType',
  'sap_deletion_flag',
  'sapDeletionFlag',
  'serial_profile',
  'serialProfile',
  'batch_managed',
  'batchManaged',
  'purchase_text',
  'purchaseText',
] as const;

export const SAP_LOCKED_FIELD_SET: ReadonlySet<string> = new Set<string>(SAP_LOCKED_FIELD_KEYS);

/**
 * PLM engineering master fields owned by R&D.
 * SAP sync MUST NEVER overwrite these once maintained by engineering.
 */
export const PLM_ENGINEERING_WHITELIST_FIELDS = [
  'spec',
  'eng_category',
  'mfr_brand',
  'mpn',
  'package_spec',
  'preferred_grade',
  'compliance_tags_json',
  'datasheet_file_id',
  'owner_name',
  'avl_json',
] as const;

export type PlmEngineeringFieldKey = (typeof PLM_ENGINEERING_WHITELIST_FIELDS)[number];

export const PLM_ENGINEERING_FIELD_LABELS: Record<PlmEngineeringFieldKey, string> = {
  spec: '规格描述',
  eng_category: '工程分类',
  mfr_brand: '原厂品牌 (MFR)',
  mpn: '原厂型号 (MPN)',
  package_spec: '封装 / 表面工艺',
  preferred_grade: '优选等级',
  compliance_tags_json: '合规标签',
  datasheet_file_id: '受控规格书 ID',
  owner_name: '责任角色',
  avl_json: 'AVL 供应商/替代料',
};

// ==================== Core Data Contracts ====================

export interface SapReadonlyExtendedFields {
  product_old_id: string | null;
  material_shelf: string | null;
  custom_attr1: string | null;
  low_level_code: string | null;
  procurement_type: string | null;
  sap_deletion_flag: boolean;
  serial_profile: string | null;
  batch_managed: boolean;
  purchase_text: string | null;
}

export interface PlmEngineeringMasterFields {
  spec: string;
  eng_category: PartEngCategory | null;
  mfr_brand: string | null;
  mpn: string | null;
  package_spec: string | null;
  preferred_grade: PartPreferredGrade | null;
  compliance_tags_json: string[];
  datasheet_file_id: string | null;
  owner_name: string | null;
  avl_json: PlmAvlSupplier[];
  eng_lock_version: number;
}

export interface PartMasterEnrichedRecord
  extends SapReadonlyExtendedFields,
    PlmEngineeringMasterFields {
  sap_code: string;
  name: string;
  product_type: string | null;
  product_group: string | null;
  base_unit: string | null;
  plants_json: string[];
  lifecycle: string;
  sap_sync_status: string;
  sap_changed_at: string | null;
  data_source: string;
  updated_at: string;
}

export interface PartEngineeringPatch {
  spec?: string;
  eng_category?: PartEngCategory | null;
  mfr_brand?: string | null;
  mpn?: string | null;
  package_spec?: string | null;
  preferred_grade?: PartPreferredGrade | null;
  compliance_tags_json?: string[];
  datasheet_file_id?: string | null;
  owner_name?: string | null;
  avl_json?: PlmAvlSupplier[];
}

export interface UpdatePartEngineeringInput extends PartEngineeringPatch {
  expectedLockVersion: number;
  source?: PartAuditSource;
  reason?: string;
}

export interface PartAuditDiffEntry {
  field: string;
  before: unknown;
  after: unknown;
}

export interface PartAuditLogEntry {
  id?: number;
  sap_code: string;
  source: PartAuditSource;
  actor_user_id: string | null;
  actor_name: string;
  before_json: Record<string, unknown>;
  after_json: Record<string, unknown>;
  diff_json: PartAuditDiffEntry[];
  changed_fields_json: string[];
  lock_version_before: number;
  lock_version_after: number;
  batch_id: string | null;
  reason: string | null;
  changed_at: string;
}

export interface UpdatePartEngineeringResult {
  ok: true;
  part: PartMasterEnrichedRecord;
  auditLog: PartAuditLogEntry | null;
  changedFields: string[];
}

export interface BulkEnrichRowInput {
  sap_code: string;
  rowIndex?: number;
  spec?: string;
  eng_category?: PartEngCategory | string | null;
  mfr_brand?: string | null;
  mpn?: string | null;
  package_spec?: string | null;
  preferred_grade?: PartPreferredGrade | string | null;
  compliance_tags_json?: string[] | string;
  datasheet_file_id?: string | null;
  owner_name?: string | null;
  avl_json?: PlmAvlSupplier[];
  [extraKey: string]: unknown;
}

export interface BulkEnrichRequest {
  rows: BulkEnrichRowInput[];
  dryRun?: boolean;
  source?: PartAuditSource;
  reason?: string;
}

export interface BulkEnrichRowError {
  rowIndex: number;
  sap_code: string;
  code: string;
  field?: string;
  message: string;
}

export interface BulkEnrichRowPreview {
  rowIndex: number;
  sap_code: string;
  name: string;
  status: 'matched' | 'unchanged' | 'not_found' | 'error';
  changedFields: string[];
  diff: PartAuditDiffEntry[];
  error?: string;
}

export interface BulkEnrichResult {
  ok: true;
  dryRun: boolean;
  batchId: string;
  totalRows: number;
  matchedCount: number;
  updatedCount: number;
  unchangedCount: number;
  notFoundCodes: string[];
  errorCount: number;
  errors: BulkEnrichRowError[];
  previews: BulkEnrichRowPreview[];
  auditedCount: number;
}

export interface ListPartAuditLogsResponse {
  sap_code: string;
  total: number;
  items: PartAuditLogEntry[];
}

// ==================== Shared Pure Utilities ====================

const FORMULA_INJECTION_LEADING_RE = /^[\s\uFEFF]*[=+@-]/;

/**
 * Detects OWASP CSV / Excel formula injection prefixes (`=`, `+`, `-`, `@`, `\t`, `\r`),
 * including leading whitespace / BOM variants that would otherwise turn into raw formulas
 * after `.trim()`.
 */
export function hasFormulaInjectionPrefix(value: string): boolean {
  if (!value) return false;
  if (value.startsWith('\t') || value.startsWith('\r')) return true;
  return FORMULA_INJECTION_LEADING_RE.test(value);
}

/**
 * Detects whether a part carries a lithium battery attribute from either
 * SAP `custom_attr1` (`YY1_F_attribute1_PRD`) or PLM `compliance_tags_json`.
 */
export function hasLithiumBatteryFlag(
  customAttr1?: string | null,
  complianceTags?: readonly string[] | null,
): boolean {
  const attr = (customAttr1 ?? '').toLowerCase();
  if (attr.includes('锂电池') || attr.includes('lithium') || attr.includes('li-ion')) {
    return true;
  }
  if (Array.isArray(complianceTags)) {
    return complianceTags.some((tag) => {
      const lower = String(tag ?? '').toLowerCase();
      return lower.includes('锂电池') || lower.includes('lithium');
    });
  }
  return false;
}
