import { createHash, randomUUID } from 'node:crypto';
import type { Database } from '@nocobase/database';
import { z } from 'zod';
import {
  SAP_RECTIFICATION_CATEGORIES,
  type SapRectificationBomAnomalies,
  type SapRectificationBomAnomalyEntry,
  type SapRectificationCategory,
  type SapRectificationItem,
  type SapRectificationListResponse,
  type SapRectificationRunSummary,
  type SapRectificationSeverity,
  type SapRectificationStatus,
  type SapRectificationSummary,
} from '../../shared/plm/sap-rectification';
import { scanZeroPiiStrict } from '../pii-guard';
import { isPostgresDb } from '../sap-plm-service';
import { PlmServiceError } from './common';
import { ensureSapRectificationSchema } from './sap-rectification-schema';

// ==================== Constants ====================

const CHINA_OFFSET_MS = 8 * 3_600_000;
const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
export const DEFAULT_MANUAL_SCAN_COOLDOWN_MS = 60_000;

const INACTIVE_BOM_STATUSES = new Set([
  'inactive',
  'deleted',
  'obsolete',
  'disabled',
  '停用',
  '作废',
  '废弃',
]);

const SMALL_CONTINUOUS_UNITS = new Set(['MM', 'CM', 'G', 'MG', 'ML', 'UL']);

const OBSOLETE_NAME_RE = /(作废|废弃|停用|停产)/;
const OBSOLETE_LIFECYCLE_RE = /(停用|冻结|作废|废弃|obsolete)/i;
const ELECTRONIC_CATEGORY_RE =
  /(电子|元器件|pcba|传感器|电容|电阻|芯片|电感|二极管|三极管|连接器|晶振|光耦|继电器|mosfet|mcu|ic|diode|resistor|capacitor|inductor|sensor|connector)/i;
const MECHANICAL_CATEGORY_RE = /(结构件|机械|包材|线缆|外壳|紧固件|螺丝|螺钉|螺母|垫片)/;
const INVALID_MPN_PLACEHOLDERS = new Set(['-', '--', 'N/A', 'NA', 'NONE', 'NULL', 'UNKNOWN', '无', '暂无']);

const SAP_CODE_PHONE_SKIP_KEYS = new Set([
  'findingKey',
  'finding_key',
  'parentSap',
  'parent_sap',
  'childSap',
  'child_sap',
  'sapCode',
  'sap_code',
  'bomKey',
  'bom_key',
  'bomKeys',
  'mpn',
  'lastScanRunId',
  'last_scan_run_id',
  'itemNo',
]);

type UnitFamily = 'count' | 'mass' | 'length' | 'volume' | 'area';
interface NormalizedUnit {
  canonical: string;
  family: UnitFamily;
  scale: number;
}

const UNIT_MAP: Record<string, NormalizedUnit> = {
  // Count
  EA: { canonical: 'EA', family: 'count', scale: 1 },
  PCS: { canonical: 'PCS', family: 'count', scale: 1 },
  PC: { canonical: 'PCS', family: 'count', scale: 1 },
  ST: { canonical: 'ST', family: 'count', scale: 1 },
  SET: { canonical: 'SET', family: 'count', scale: 1 },
  件: { canonical: '件', family: 'count', scale: 1 },
  个: { canonical: '个', family: 'count', scale: 1 },
  只: { canonical: '只', family: 'count', scale: 1 },
  台: { canonical: '台', family: 'count', scale: 1 },
  套: { canonical: '套', family: 'count', scale: 1 },
  颗: { canonical: '颗', family: 'count', scale: 1 },
  片: { canonical: '片', family: 'count', scale: 1 },
  根: { canonical: '根', family: 'count', scale: 1 },
  条: { canonical: '条', family: 'count', scale: 1 },
  块: { canonical: '块', family: 'count', scale: 1 },
  支: { canonical: '支', family: 'count', scale: 1 },
  副: { canonical: '副', family: 'count', scale: 1 },
  把: { canonical: '把', family: 'count', scale: 1 },
  张: { canonical: '张', family: 'count', scale: 1 },
  枚: { canonical: '枚', family: 'count', scale: 1 },
  组: { canonical: '组', family: 'count', scale: 1 },
  // Mass (base: G)
  MG: { canonical: 'MG', family: 'mass', scale: 0.001 },
  毫克: { canonical: 'MG', family: 'mass', scale: 0.001 },
  G: { canonical: 'G', family: 'mass', scale: 1 },
  克: { canonical: 'G', family: 'mass', scale: 1 },
  KG: { canonical: 'KG', family: 'mass', scale: 1000 },
  千克: { canonical: 'KG', family: 'mass', scale: 1000 },
  公斤: { canonical: 'KG', family: 'mass', scale: 1000 },
  T: { canonical: 'T', family: 'mass', scale: 1_000_000 },
  TON: { canonical: 'T', family: 'mass', scale: 1_000_000 },
  吨: { canonical: 'T', family: 'mass', scale: 1_000_000 },
  // Length (base: M)
  MM: { canonical: 'MM', family: 'length', scale: 0.001 },
  毫米: { canonical: 'MM', family: 'length', scale: 0.001 },
  CM: { canonical: 'CM', family: 'length', scale: 0.01 },
  厘米: { canonical: 'CM', family: 'length', scale: 0.01 },
  M: { canonical: 'M', family: 'length', scale: 1 },
  米: { canonical: 'M', family: 'length', scale: 1 },
  KM: { canonical: 'KM', family: 'length', scale: 1000 },
  千米: { canonical: 'KM', family: 'length', scale: 1000 },
  // Volume (base: L)
  UL: { canonical: 'UL', family: 'volume', scale: 0.000001 },
  ML: { canonical: 'ML', family: 'volume', scale: 0.001 },
  毫升: { canonical: 'ML', family: 'volume', scale: 0.001 },
  L: { canonical: 'L', family: 'volume', scale: 1 },
  升: { canonical: 'L', family: 'volume', scale: 1 },
  // Area (base: M2)
  MM2: { canonical: 'MM2', family: 'area', scale: 0.000001 },
  平方毫米: { canonical: 'MM2', family: 'area', scale: 0.000001 },
  CM2: { canonical: 'CM2', family: 'area', scale: 0.0001 },
  平方厘米: { canonical: 'CM2', family: 'area', scale: 0.0001 },
  M2: { canonical: 'M2', family: 'area', scale: 1 },
  平方米: { canonical: 'M2', family: 'area', scale: 1 },
};

// ==================== Concurrency & Cooldown State ====================

const inFlightScans = new WeakMap<Database, Promise<SapRectificationRunSummary>>();
const lastManualScanAt = new WeakMap<Database, number>();

export function resetSapRectificationStateForTests(db?: Database): void {
  if (db) {
    inFlightScans.delete(db);
    lastManualScanAt.delete(db);
  }
}

// ==================== Internal Types ====================

interface PartRow {
  sap_code: string;
  name: string;
  product_type: string | null;
  product_group: string | null;
  base_unit: string | null;
  unit: string | null;
  lifecycle: string | null;
  sap_deletion_flag: boolean;
  mfr_brand: string | null;
  mpn: string | null;
  eng_category: string | null;
  category: string | null;
  tool: string | null;
  preferred_grade: string | null;
  compliance_tags_json: unknown;
}

interface BomHeaderRow {
  bom_key: string;
  material: string;
  material_name: string | null;
  product_type: string | null;
  plant: string | null;
  bom_version_status: string | null;
  base_unit: string | null;
  base_qty: number | null;
}

interface BomRowData {
  bom_key: string | null;
  parent_material: string | null;
  child_material: string | null;
  sap_code: string | null;
  product_id: string | null;
  product_name: string | null;
  lvl: number | null;
  qty: number;
  unit: string | null;
  item_no: string | null;
  plant: string | null;
  diff_type: string | null;
}

interface SubstituteRow {
  parent_sap_code: string | null;
  primary_sap_code: string;
  substitute_sap_code: string;
  status: string;
}

interface ExGuardRow {
  parent_sap_code: string | null;
  part_sap_code: string;
  guard_type: string | null;
  status: string;
}

interface PartSpecRow {
  sap_code: string;
  taxonomy_standard: string | null;
  category_path: string | null;
  spec_normalized: string | null;
  package_case: string | null;
  mounting_type: string | null;
  mpn: string | null;
  manufacturer: string | null;
}

interface PartParamRow {
  sap_code: string;
  category_code: string;
  param_key: string;
  raw_display_value: string;
  numeric_base_value: number | null;
  unit: string;
  source: string;
  confidence: number;
}

interface CandidateFinding {
  findingKey: string;
  category: SapRectificationCategory;
  severity: SapRectificationSeverity;
  parentSap: string | null;
  parentName: string | null;
  childSap: string | null;
  childName: string | null;
  summary: string;
  detail: Record<string, unknown>;
}

// ==================== Pure Helpers ====================

export function emptyCategoryCounts(): Record<SapRectificationCategory, number> {
  return {
    qty_1000x: 0,
    self_reference: 0,
    unit_mismatch: 0,
    obsolete_child_in_active_bom: 0,
    duplicate_or_single_source: 0,
  };
}

function normalizeUnit(raw: string | null | undefined): NormalizedUnit | null {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/\.+$/, '')
    .toUpperCase();
  if (!cleaned) return null;
  return UNIT_MAP[cleaned] ?? UNIT_MAP[String(raw ?? '').trim()] ?? null;
}

function isBomHeaderActive(header: BomHeaderRow): boolean {
  const status = String(header.bom_version_status ?? '')
    .trim()
    .toLowerCase();
  if (!status) return true;
  return !INACTIVE_BOM_STATUSES.has(status);
}

function isFinishedOrWholeMachine(
  header: BomHeaderRow | undefined,
  parentPart: PartRow | undefined,
): boolean {
  const hType = String(header?.product_type ?? '')
    .trim()
    .toUpperCase();
  const pType = String(parentPart?.product_type ?? '')
    .trim()
    .toUpperCase();
  if (hType === 'FERT' || pType === 'FERT') return true;
  if (String(parentPart?.eng_category ?? '').trim() === '整机') return true;
  return false;
}

function getObsoleteReason(part: PartRow | undefined): {
  obsolete: boolean;
  matchedKeyword: string | null;
} {
  if (!part) return { obsolete: false, matchedKeyword: null };
  if (part.sap_deletion_flag === true) {
    return { obsolete: true, matchedKeyword: 'sap_deletion_flag' };
  }
  const lifecycle = String(part.lifecycle ?? '').trim();
  if (lifecycle && OBSOLETE_LIFECYCLE_RE.test(lifecycle)) {
    return { obsolete: true, matchedKeyword: lifecycle };
  }
  if (String(part.preferred_grade ?? '').trim() === '停产禁选') {
    return { obsolete: true, matchedKeyword: '停产禁选' };
  }
  const nameMatch = String(part.name ?? '').match(OBSOLETE_NAME_RE);
  if (nameMatch) {
    return { obsolete: true, matchedKeyword: nameMatch[1] };
  }
  return { obsolete: false, matchedKeyword: null };
}

function isElectronicPart(part: PartRow): boolean {
  const engCat = String(part.eng_category ?? '').trim();
  if (engCat === '电子元器件' || engCat === 'PCBA' || engCat === '传感器模组') return true;
  if (engCat && MECHANICAL_CATEGORY_RE.test(engCat)) return false;

  const tool = String(part.tool ?? '').trim();
  if (tool === 'Cadence' || tool === 'Altium') return true;

  const combined = `${part.category ?? ''} ${part.product_group ?? ''} ${part.name ?? ''}`;
  if (MECHANICAL_CATEGORY_RE.test(combined) && !ELECTRONIC_CATEGORY_RE.test(combined)) {
    return false;
  }
  return ELECTRONIC_CATEGORY_RE.test(combined);
}

function hasExComplianceTag(rawTags: unknown): boolean {
  if (!Array.isArray(rawTags)) return false;
  return rawTags.some((tag) => {
    const s = String(tag ?? '').trim();
    return /^ex$/i.test(s) || /防爆|ex-proof|atex|iecex/i.test(s);
  });
}

function normalizeMpn(raw: string | null | undefined): string | null {
  const trimmed = String(raw ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
  if (trimmed.length < 3) return null;
  if (INVALID_MPN_PLACEHOLDERS.has(trimmed)) return null;
  return trimmed;
}

function sanitizeTextForPii(raw: string | null | undefined, maxLen = 300): string | null {
  if (raw == null) return null;
  const trimmed = String(raw)
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[REDACTED]')
    .replace(/(?:^|[^\d])1[3-9]\d{9}(?:$|[^\d])/g, ' [REDACTED] ')
    .replace(/\b(?:ou|on)_[a-zA-Z0-9]{10,}\b/g, '[REDACTED]')
    .replace(/\b7[0-9]{18}\b/g, '[REDACTED]')
    .trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLen);
}

function assertFindingZeroPii(finding: CandidateFinding): void {
  const violations = scanZeroPiiStrict(finding, {
    skipPhonePatternKeys: SAP_CODE_PHONE_SKIP_KEYS,
  });
  if (violations.length > 0) {
    throw new PlmServiceError(
      'ZERO_PII_VIOLATION',
      400,
      `SAP 整改扫描结果触发零 PII 拦截：${violations[0]!.path}`,
    );
  }
}

function shortHash(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex').slice(0, 16);
}

function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  const s = String(value ?? '').trim();
  return s || new Date().toISOString();
}

function toNullableIso(value: unknown): string | null {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  const s = String(value).trim();
  return s || null;
}

// ==================== Safe Read-Only PG Query Helpers ====================

async function pgTableExists(db: Database, tableName: string): Promise<boolean> {
  const [rows] = await db.sequelize.query('SELECT to_regclass($1) AS reg', {
    bind: [tableName],
    logging: false,
  });
  const first = (rows as Array<{ reg?: string | null }>)[0];
  return Boolean(first?.reg);
}

async function pgTableColumns(db: Database, tableName: string): Promise<Set<string>> {
  const [rows] = await db.sequelize.query(
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema = current_schema() AND table_name = $1`,
    { bind: [tableName], logging: false },
  );
  return new Set((rows as Array<{ column_name: string }>).map((r) => r.column_name));
}

async function loadSourceData(db: Database): Promise<{
  parts: PartRow[];
  bomHeaders: BomHeaderRow[];
  bomRows: BomRowData[];
  substitutes: SubstituteRow[];
  exGuards: ExGuardRow[];
  partSpecs: PartSpecRow[];
  partParams: PartParamRow[];
}> {
  if (!isPostgresDb(db)) {
    throw new PlmServiceError('POSTGRES_REQUIRED', 503, 'SAP 整改扫描仅支持 PostgreSQL 数据库');
  }

  const [
    hasParts,
    hasHeaders,
    hasRows,
    hasSubs,
    hasExGuards,
    hasSpecs,
    hasParams,
  ] = await Promise.all([
    pgTableExists(db, 'rd_plm_parts'),
    pgTableExists(db, 'rd_plm_bom_headers'),
    pgTableExists(db, 'rd_plm_bom_rows'),
    pgTableExists(db, 'rd_plm_bom_substitutes'),
    pgTableExists(db, 'rd_plm_ex_guard_locks'),
    pgTableExists(db, 'rd_plm_part_specs'),
    pgTableExists(db, 'rd_plm_part_params'),
  ]);

  let parts: PartRow[] = [];
  if (hasParts) {
    const cols = await pgTableColumns(db, 'rd_plm_parts');
    const col = (name: string, fallback = 'NULL') => (cols.has(name) ? `"${name}"` : `${fallback} AS "${name}"`);
    const [rows] = await db.sequelize.query(
      `SELECT
        "sap_code",
        "name",
        ${col('product_type')},
        ${col('product_group')},
        ${col('base_unit')},
        ${col('unit')},
        ${col('lifecycle')},
        ${col('sap_deletion_flag', 'FALSE')},
        ${col('mfr_brand')},
        ${col('mpn')},
        ${col('eng_category')},
        ${col('category')},
        ${col('tool')},
        ${col('preferred_grade')},
        ${col('compliance_tags_json', "'[]'::jsonb")}
      FROM "rd_plm_parts"`,
      { logging: false },
    );
    parts = (rows as Array<Record<string, unknown>>).map((r) => ({
      sap_code: String(r.sap_code ?? '').trim(),
      name: String(r.name ?? '').trim(),
      product_type: r.product_type != null ? String(r.product_type) : null,
      product_group: r.product_group != null ? String(r.product_group) : null,
      base_unit: r.base_unit != null ? String(r.base_unit) : null,
      unit: r.unit != null ? String(r.unit) : null,
      lifecycle: r.lifecycle != null ? String(r.lifecycle) : null,
      sap_deletion_flag: r.sap_deletion_flag === true,
      mfr_brand: r.mfr_brand != null ? String(r.mfr_brand) : null,
      mpn: r.mpn != null ? String(r.mpn) : null,
      eng_category: r.eng_category != null ? String(r.eng_category) : null,
      category: r.category != null ? String(r.category) : null,
      tool: r.tool != null ? String(r.tool) : null,
      preferred_grade: r.preferred_grade != null ? String(r.preferred_grade) : null,
      compliance_tags_json: r.compliance_tags_json ?? [],
    }));
  }

  let bomHeaders: BomHeaderRow[] = [];
  if (hasHeaders) {
    const cols = await pgTableColumns(db, 'rd_plm_bom_headers');
    const col = (name: string, fallback = 'NULL') => (cols.has(name) ? `"${name}"` : `${fallback} AS "${name}"`);
    const [rows] = await db.sequelize.query(
      `SELECT
        "bom_key",
        "material",
        ${col('material_name')},
        ${col('product_type')},
        ${col('plant')},
        ${col('bom_version_status')},
        ${col('base_unit')},
        ${col('base_qty', '1')}
      FROM "rd_plm_bom_headers"`,
      { logging: false },
    );
    bomHeaders = (rows as Array<Record<string, unknown>>).map((r) => ({
      bom_key: String(r.bom_key ?? '').trim(),
      material: String(r.material ?? '').trim(),
      material_name: r.material_name != null ? String(r.material_name) : null,
      product_type: r.product_type != null ? String(r.product_type) : null,
      plant: r.plant != null ? String(r.plant) : null,
      bom_version_status: r.bom_version_status != null ? String(r.bom_version_status) : null,
      base_unit: r.base_unit != null ? String(r.base_unit) : null,
      base_qty: r.base_qty != null ? Number(r.base_qty) : 1,
    }));
  }

  let bomRows: BomRowData[] = [];
  if (hasRows) {
    const cols = await pgTableColumns(db, 'rd_plm_bom_rows');
    const col = (name: string, fallback = 'NULL') => (cols.has(name) ? `"${name}"` : `${fallback} AS "${name}"`);
    const [rows] = await db.sequelize.query(
      `SELECT
        ${col('bom_key')},
        ${col('parent_material')},
        ${col('child_material')},
        ${col('sap_code')},
        ${col('product_id')},
        ${col('product_name')},
        ${col('lvl', '1')},
        ${col('qty', '0')},
        ${col('unit')},
        ${col('item_no')},
        ${col('plant')},
        ${col('diff_type', "'same'")}
      FROM "rd_plm_bom_rows"
      WHERE COALESCE(${cols.has('diff_type') ? '"diff_type"' : "'same'"}, 'same') <> 'del'`,
      { logging: false },
    );
    bomRows = (rows as Array<Record<string, unknown>>).map((r) => ({
      bom_key: r.bom_key != null ? String(r.bom_key).trim() : null,
      parent_material: r.parent_material != null ? String(r.parent_material).trim() : null,
      child_material: r.child_material != null ? String(r.child_material).trim() : null,
      sap_code: r.sap_code != null ? String(r.sap_code).trim() : null,
      product_id: r.product_id != null ? String(r.product_id).trim() : null,
      product_name: r.product_name != null ? String(r.product_name).trim() : null,
      lvl: r.lvl != null ? Number(r.lvl) : null,
      qty: Number(r.qty ?? 0),
      unit: r.unit != null ? String(r.unit).trim() : null,
      item_no: r.item_no != null ? String(r.item_no).trim() : null,
      plant: r.plant != null ? String(r.plant).trim() : null,
      diff_type: r.diff_type != null ? String(r.diff_type).trim() : null,
    }));
  }

  let substitutes: SubstituteRow[] = [];
  if (hasSubs) {
    const [rows] = await db.sequelize.query(
      `SELECT "parent_sap_code", "primary_sap_code", "substitute_sap_code", "status"
       FROM "rd_plm_bom_substitutes"
       WHERE "status" = 'active'`,
      { logging: false },
    );
    substitutes = (rows as Array<Record<string, unknown>>).map((r) => ({
      parent_sap_code: r.parent_sap_code != null ? String(r.parent_sap_code).trim() : null,
      primary_sap_code: String(r.primary_sap_code ?? '').trim(),
      substitute_sap_code: String(r.substitute_sap_code ?? '').trim(),
      status: String(r.status ?? 'active'),
    }));
  }

  let exGuards: ExGuardRow[] = [];
  if (hasExGuards) {
    const [rows] = await db.sequelize.query(
      `SELECT "parent_sap_code", "part_sap_code", "guard_type", "status"
       FROM "rd_plm_ex_guard_locks"
       WHERE "status" = 'locked'`,
      { logging: false },
    );
    exGuards = (rows as Array<Record<string, unknown>>).map((r) => ({
      parent_sap_code: r.parent_sap_code != null ? String(r.parent_sap_code).trim() : null,
      part_sap_code: String(r.part_sap_code ?? '').trim(),
      guard_type: r.guard_type != null ? String(r.guard_type).trim() : null,
      status: String(r.status ?? 'locked'),
    }));
  }

  let partSpecs: PartSpecRow[] = [];
  if (hasSpecs) {
    const [rows] = await db.sequelize.query(
      `SELECT "sap_code", "taxonomy_standard", "category_path", "spec_normalized",
              "package_case", "mounting_type", "mpn", "manufacturer"
       FROM "rd_plm_part_specs"
       WHERE "superseded_at" IS NULL AND "cleansing_status" = 'approved'`,
      { logging: false },
    );
    partSpecs = (rows as Array<Record<string, unknown>>).map((r) => ({
      sap_code: String(r.sap_code ?? '').trim(),
      taxonomy_standard: r.taxonomy_standard != null ? String(r.taxonomy_standard) : null,
      category_path: r.category_path != null ? String(r.category_path) : null,
      spec_normalized: r.spec_normalized != null ? String(r.spec_normalized) : null,
      package_case: r.package_case != null ? String(r.package_case) : null,
      mounting_type: r.mounting_type != null ? String(r.mounting_type) : null,
      mpn: r.mpn != null ? String(r.mpn) : null,
      manufacturer: r.manufacturer != null ? String(r.manufacturer) : null,
    }));
  }

  let partParams: PartParamRow[] = [];
  if (hasParams) {
    const [rows] = await db.sequelize.query(
      `SELECT "sap_code", "category_code", "param_key", "raw_display_value",
              "numeric_base_value", "unit", "source", "confidence"
       FROM "rd_plm_part_params"
       WHERE "source" IN ('manual', 'external_catalog') OR "confidence" >= 0.95`,
      { logging: false },
    );
    partParams = (rows as Array<Record<string, unknown>>).map((r) => ({
      sap_code: String(r.sap_code ?? '').trim(),
      category_code: String(r.category_code ?? '').trim(),
      param_key: String(r.param_key ?? '').trim(),
      raw_display_value: String(r.raw_display_value ?? '').trim(),
      numeric_base_value: r.numeric_base_value != null ? Number(r.numeric_base_value) : null,
      unit: String(r.unit ?? '').trim(),
      source: String(r.source ?? 'manual'),
      confidence: Number(r.confidence ?? 1),
    }));
  }

  return { parts, bomHeaders, bomRows, substitutes, exGuards, partSpecs, partParams };
}

// ==================== 5-Rule Pure Detection Engine ====================

function evaluateFindings(data: Awaited<ReturnType<typeof loadSourceData>>): Map<string, CandidateFinding> {
  const findings = new Map<string, CandidateFinding>();

  const partMap = new Map<string, PartRow>();
  for (const part of data.parts) {
    if (part.sap_code) partMap.set(part.sap_code, part);
  }

  const headerMap = new Map<string, BomHeaderRow>();
  for (const header of data.bomHeaders) {
    if (header.bom_key) headerMap.set(header.bom_key, header);
  }

  // Track per-(parentSap, childSap) normalized qty across active alt BOMs for Rule 1b
  const altBomQtys = new Map<
    string,
    {
      parentSap: string;
      childSap: string;
      parentName: string | null;
      childName: string | null;
      entries: Array<{ bomKey: string; baseQty: number; qty: number; perUnit: number; unit: string }>;
    }
  >();

  // Track BOM reuse count: childSap -> Set<parentSap> (distinct active BOM parents)
  const bomReuseParents = new Map<string, Set<string>>();

  for (const row of data.bomRows) {
    const header = row.bom_key ? headerMap.get(row.bom_key) : undefined;
    if (header && !isBomHeaderActive(header)) continue;

    // Skip legacy seed root rows (lvl=0 without explicit parent_material & child_material)
    if (row.lvl === 0 && !row.parent_material && !row.child_material) continue;

    const parentSap = (row.parent_material || header?.material || row.product_id || '').trim();
    const childSap = (row.child_material || row.sap_code || '').trim();
    if (!parentSap || !childSap) continue;

    const parentPart = partMap.get(parentSap);
    const childPart = partMap.get(childSap);
    const parentName = sanitizeTextForPii(parentPart?.name ?? header?.material_name ?? row.product_name);
    const childName = sanitizeTextForPii(childPart?.name);
    const baseQty = header?.base_qty != null && Number.isFinite(header.base_qty) && header.base_qty > 0
      ? header.base_qty
      : 1;
    const qty = Number.isFinite(row.qty) ? row.qty : 0;
    const rowUnitRaw = (row.unit ?? '').trim();
    const normRowUnit = normalizeUnit(rowUnitRaw);

    // Track BOM reuse (exclude self-reference from reuse count)
    if (parentSap !== childSap) {
      let parents = bomReuseParents.get(childSap);
      if (!parents) {
        parents = new Set<string>();
        bomReuseParents.set(childSap, parents);
      }
      parents.add(parentSap);
    }

    // ---- Rule 2: Self-reference (P0) ----
    if (parentSap === childSap) {
      const key = `self_reference:${parentSap}:${childSap}`;
      if (!findings.has(key)) {
        findings.set(key, {
          findingKey: key,
          category: 'self_reference',
          severity: 'P0',
          parentSap,
          parentName,
          childSap,
          childName: childName ?? parentName,
          summary: `BOM 自引用循环：父件 ${parentSap} 直接引用自身作为子件`,
          detail: {
            rule: 'self_reference',
            bomKey: row.bom_key,
            plant: row.plant ?? header?.plant ?? null,
            itemNo: row.item_no,
            qty,
            unit: rowUnitRaw || null,
          },
        });
      }
      continue;
    }

    // ---- Rule 1: 1000x Quantity Anomaly (P0) ----
    const finished = isFinishedOrWholeMachine(header, parentPart);
    if (finished && qty > 0) {
      // 1a: base_qty == 1 and qty >= 1000 and integer multiple of 1000 (non-small-continuous unit)
      const isSmallContinuous = normRowUnit ? SMALL_CONTINUOUS_UNITS.has(normRowUnit.canonical) : false;
      if (
        Math.abs(baseQty - 1) < 1e-9 &&
        qty >= 1000 &&
        Math.abs(qty % 1000) < 1e-6 &&
        !isSmallContinuous
      ) {
        const key = `qty_1000x:${parentSap}:${childSap}`;
        if (!findings.has(key)) {
          findings.set(key, {
            findingKey: key,
            category: 'qty_1000x',
            severity: 'P0',
            parentSap,
            parentName,
            childSap,
            childName,
            summary: `成品 BOM 用量疑似千倍放大：${parentSap} → ${childSap}（基准数量 1，行用量 ${qty} ${rowUnitRaw || ''}）`.trim(),
            detail: {
              rule: 'qty_1000x',
              reason: 'single_bom_1000x_multiple',
              baseQty,
              qty,
              unit: rowUnitRaw || null,
              bomKey: row.bom_key,
            },
          });
        }
      }

      // Collect for 1b: alt-BOM 1000x ratio check
      if (row.bom_key) {
        const pairKey = `${parentSap}::${childSap}`;
        let group = altBomQtys.get(pairKey);
        if (!group) {
          group = { parentSap, childSap, parentName, childName, entries: [] };
          altBomQtys.set(pairKey, group);
        }
        group.entries.push({
          bomKey: row.bom_key,
          baseQty,
          qty,
          perUnit: qty / baseQty,
          unit: rowUnitRaw,
        });
      }
    }

    // ---- Rule 3: Unit Mismatch (P0) ----
    const partBaseUnitRaw = (childPart?.base_unit || childPart?.unit || '').trim();
    const normPartUnit = normalizeUnit(partBaseUnitRaw);
    if (normRowUnit && normPartUnit) {
      const differentFamily = normRowUnit.family !== normPartUnit.family;
      const differentScale =
        !differentFamily &&
        normRowUnit.family !== 'count' &&
        Math.abs(normRowUnit.scale - normPartUnit.scale) > 1e-9;

      if (differentFamily || differentScale) {
        const key = `unit_mismatch:${parentSap}:${childSap}`;
        if (!findings.has(key)) {
          const scaleRatio = differentFamily
            ? null
            : Number((normRowUnit.scale / normPartUnit.scale).toPrecision(6));
          findings.set(key, {
            findingKey: key,
            category: 'unit_mismatch',
            severity: 'P0',
            parentSap,
            parentName,
            childSap,
            childName,
            summary: `BOM 单位与物料基本单位错配：${parentSap} → ${childSap}（BOM 行 ${rowUnitRaw} vs 主数据 ${partBaseUnitRaw}）`,
            detail: {
              rule: 'unit_mismatch',
              bomUnit: rowUnitRaw,
              partBaseUnit: partBaseUnitRaw,
              bomFamily: normRowUnit.family,
              partFamily: normPartUnit.family,
              scaleRatio,
              bomKey: row.bom_key,
              qty,
            },
          });
        }
      }
    }

    // ---- Rule 4: Obsolete / Frozen Child in Active BOM (P1) ----
    const parentObs = getObsoleteReason(parentPart);
    const childObs = getObsoleteReason(childPart);
    if (!parentObs.obsolete && childObs.obsolete) {
      const key = `obsolete_child_in_active_bom:${parentSap}:${childSap}`;
      if (!findings.has(key)) {
        findings.set(key, {
          findingKey: key,
          category: 'obsolete_child_in_active_bom',
          severity: 'P1',
          parentSap,
          parentName,
          childSap,
          childName,
          summary: `在用父件引用已作废/冻结子件：${parentSap} → ${childSap}（命中：${childObs.matchedKeyword}）`,
          detail: {
            rule: 'obsolete_child_in_active_bom',
            childLifecycle: childPart?.lifecycle ?? null,
            childDeletionFlag: childPart?.sap_deletion_flag === true,
            matchedKeyword: childObs.matchedKeyword,
            bomKey: row.bom_key,
            qty,
            unit: rowUnitRaw || null,
          },
        });
      }
    }
  }

  // ---- Rule 1b: Alternative BOM 1000x ratio ----
  for (const group of altBomQtys.values()) {
    const distinctBoms = new Map<string, { bomKey: string; perUnit: number; qty: number; baseQty: number; unit: string }>();
    for (const entry of group.entries) {
      if (!distinctBoms.has(entry.bomKey)) {
        distinctBoms.set(entry.bomKey, entry);
      }
    }
    if (distinctBoms.size < 2) continue;
    const list = [...distinctBoms.values()];
    const minEntry = list.reduce((a, b) => (a.perUnit <= b.perUnit ? a : b));
    const maxEntry = list.reduce((a, b) => (a.perUnit >= b.perUnit ? a : b));
    if (minEntry.perUnit > 0) {
      const ratio = maxEntry.perUnit / minEntry.perUnit;
      if (Math.abs(ratio - 1000) <= 1e-3) {
        const key = `qty_1000x:${group.parentSap}:${group.childSap}`;
        if (!findings.has(key)) {
          findings.set(key, {
            findingKey: key,
            category: 'qty_1000x',
            severity: 'P0',
            parentSap: group.parentSap,
            parentName: group.parentName,
            childSap: group.childSap,
            childName: group.childName,
            summary: `备选 BOM 共同子件用量相差 1000 倍：${group.parentSap} → ${group.childSap}（${minEntry.perUnit} vs ${maxEntry.perUnit}）`,
            detail: {
              rule: 'qty_1000x',
              reason: 'alt_bom_1000x_ratio',
              minPerUnit: minEntry.perUnit,
              maxPerUnit: maxEntry.perUnit,
              altRatio: Number(ratio.toFixed(4)),
              bomKeys: [minEntry.bomKey, maxEntry.bomKey],
              unit: maxEntry.unit || minEntry.unit || null,
            },
          });
        }
      }
    }
  }

  // ---- Rule 5a: Strict duplicate spec cluster (P1) ----
  const specCoveredSaps = new Set<string>();
  const approvedSpecClusters = new Map<
    string,
    { category: string; specLabel: string; saps: Set<string> }
  >();

  for (const spec of data.partSpecs) {
    const part = partMap.get(spec.sap_code);
    if (!part || getObsoleteReason(part).obsolete) continue;
    const normSpec = String(spec.spec_normalized ?? '').trim();
    if (!normSpec) continue;
    const unit = (part.base_unit || part.unit || '').trim();
    const sig = JSON.stringify([
      spec.taxonomy_standard ?? '',
      spec.category_path ?? '',
      normSpec,
      spec.package_case ?? '',
      spec.mounting_type ?? '',
      unit,
    ]);
    let cluster = approvedSpecClusters.get(sig);
    if (!cluster) {
      cluster = {
        category: spec.category_path ?? '',
        specLabel: normSpec,
        saps: new Set<string>(),
      };
      approvedSpecClusters.set(sig, cluster);
    }
    cluster.saps.add(part.sap_code);
  }

  for (const [sig, cluster] of approvedSpecClusters.entries()) {
    if (cluster.saps.size < 2) continue;
    const sortedSaps = [...cluster.saps].sort();
    for (const sap of sortedSaps) specCoveredSaps.add(sap);
    const repSap = sortedSaps[0]!;
    const repPart = partMap.get(repSap);
    const key = `duplicate_spec:${shortHash(sig)}`;
    findings.set(key, {
      findingKey: key,
      category: 'duplicate_or_single_source',
      severity: 'P1',
      parentSap: null,
      parentName: null,
      childSap: repSap,
      childName: sanitizeTextForPii(repPart?.name),
      summary: `严格同参多料号簇（${sortedSaps.length} 料号）：${cluster.category || '标准件'} · ${cluster.specLabel.slice(0, 80)}`,
      detail: {
        subType: 'duplicate_spec_cluster',
        source: 'rd_plm_part_specs',
        category: cluster.category,
        specSignature: cluster.specLabel.slice(0, 160),
        memberCount: sortedSaps.length,
        members: sortedSaps.map((sap) => ({
          sapCode: sap,
          name: sanitizeTextForPii(partMap.get(sap)?.name),
          bomReuseCount: bomReuseParents.get(sap)?.size ?? 0,
        })),
        autoSubstituteTriggered: false,
      },
    });
  }

  // Fallback / complementary strict param cluster from `rd_plm_part_params`
  const paramsBySap = new Map<string, { categoryCode: string; entries: Array<[string, string]> }>();
  for (const param of data.partParams) {
    if (!param.sap_code || specCoveredSaps.has(param.sap_code)) continue;
    const part = partMap.get(param.sap_code);
    if (!part || getObsoleteReason(part).obsolete) continue;
    let bucket = paramsBySap.get(param.sap_code);
    if (!bucket) {
      bucket = { categoryCode: param.category_code, entries: [] };
      paramsBySap.set(param.sap_code, bucket);
    }
    const val =
      param.numeric_base_value != null && Number.isFinite(param.numeric_base_value)
        ? `N:${param.numeric_base_value}:${param.unit}`
        : `S:${param.raw_display_value.trim().toLowerCase()}`;
    bucket.entries.push([param.param_key, val]);
  }

  const paramClusters = new Map<string, { categoryCode: string; paramCount: number; saps: Set<string> }>();
  for (const [sap, bucket] of paramsBySap.entries()) {
    if (bucket.entries.length < 2) continue;
    bucket.entries.sort((a, b) => a[0].localeCompare(b[0]));
    const sig = JSON.stringify([bucket.categoryCode, bucket.entries]);
    let cluster = paramClusters.get(sig);
    if (!cluster) {
      cluster = {
        categoryCode: bucket.categoryCode,
        paramCount: bucket.entries.length,
        saps: new Set<string>(),
      };
      paramClusters.set(sig, cluster);
    }
    cluster.saps.add(sap);
  }

  for (const [sig, cluster] of paramClusters.entries()) {
    if (cluster.saps.size < 2) continue;
    const sortedSaps = [...cluster.saps].sort();
    const repSap = sortedSaps[0]!;
    const repPart = partMap.get(repSap);
    const key = `duplicate_param:${shortHash(sig)}`;
    findings.set(key, {
      findingKey: key,
      category: 'duplicate_or_single_source',
      severity: 'P1',
      parentSap: null,
      parentName: null,
      childSap: repSap,
      childName: sanitizeTextForPii(repPart?.name),
      summary: `严格同参多料号簇（${sortedSaps.length} 料号，分类 ${cluster.categoryCode}，${cluster.paramCount} 项参数完全一致）`,
      detail: {
        subType: 'duplicate_spec_cluster',
        source: 'rd_plm_part_params',
        category: cluster.categoryCode,
        paramCount: cluster.paramCount,
        memberCount: sortedSaps.length,
        members: sortedSaps.map((sap) => ({
          sapCode: sap,
          name: sanitizeTextForPii(partMap.get(sap)?.name),
          bomReuseCount: bomReuseParents.get(sap)?.size ?? 0,
        })),
        autoSubstituteTriggered: false,
      },
    });
  }

  // ---- Rule 5b: Same MPN suspected duplicate material code cluster (P1) ----
  const specMpnBySap = new Map<string, string>();
  for (const spec of data.partSpecs) {
    const mpn = normalizeMpn(spec.mpn);
    if (mpn && !specMpnBySap.has(spec.sap_code)) {
      specMpnBySap.set(spec.sap_code, mpn);
    }
  }

  const mpnClusters = new Map<string, Set<string>>();
  for (const part of data.parts) {
    if (!part.sap_code || getObsoleteReason(part).obsolete) continue;
    const normMpn = normalizeMpn(part.mpn) ?? specMpnBySap.get(part.sap_code) ?? null;
    if (!normMpn) continue;
    let saps = mpnClusters.get(normMpn);
    if (!saps) {
      saps = new Set<string>();
      mpnClusters.set(normMpn, saps);
    }
    saps.add(part.sap_code);
  }

  for (const [normMpn, saps] of mpnClusters.entries()) {
    if (saps.size < 2) continue;
    const sortedSaps = [...saps].sort();
    const repSap = sortedSaps[0]!;
    const repPart = partMap.get(repSap);
    const key = `duplicate_mpn:${normMpn.slice(0, 120)}`;
    findings.set(key, {
      findingKey: key,
      category: 'duplicate_or_single_source',
      severity: 'P1',
      parentSap: null,
      parentName: null,
      childSap: repSap,
      childName: sanitizeTextForPii(repPart?.name),
      summary: `同原厂型号（MPN: ${normMpn}）疑似一物多码（${sortedSaps.length} 料号）`,
      detail: {
        subType: 'duplicate_mpn_cluster',
        mpn: normMpn,
        memberCount: sortedSaps.length,
        members: sortedSaps.map((sap) => ({
          sapCode: sap,
          name: sanitizeTextForPii(partMap.get(sap)?.name),
          mfrBrand: sanitizeTextForPii(partMap.get(sap)?.mfr_brand, 80),
          bomReuseCount: bomReuseParents.get(sap)?.size ?? 0,
        })),
        autoSubstituteTriggered: false,
      },
    });
  }

  // ---- Rule 5c: High-frequency single-source electronic parts (>= 10 BOMs, no active substitute) (P1) ----
  const partsWithActiveSub = new Set<string>();
  for (const sub of data.substitutes) {
    if (sub.status === 'active' && sub.primary_sap_code) {
      partsWithActiveSub.add(sub.primary_sap_code);
    }
  }

  const exGuardByPart = new Map<string, string>();
  for (const guard of data.exGuards) {
    if (guard.status === 'locked' && guard.part_sap_code && !exGuardByPart.has(guard.part_sap_code)) {
      exGuardByPart.set(guard.part_sap_code, guard.guard_type ?? 'ex_proof_cdf');
    }
  }

  for (const [sapCode, parents] of bomReuseParents.entries()) {
    const reuseCount = parents.size;
    if (reuseCount < 10) continue;
    if (partsWithActiveSub.has(sapCode)) continue;
    const part = partMap.get(sapCode);
    if (!part || getObsoleteReason(part).obsolete) continue;
    if (!isElectronicPart(part)) continue;

    const exGuardType = exGuardByPart.get(sapCode) ?? null;
    const exProofIsolated = Boolean(exGuardType) || hasExComplianceTag(part.compliance_tags_json);
    const key = `single_source:${sapCode}`;
    findings.set(key, {
      findingKey: key,
      category: 'duplicate_or_single_source',
      severity: 'P1',
      parentSap: null,
      parentName: null,
      childSap: sapCode,
      childName: sanitizeTextForPii(part.name),
      summary: `高频单源电子件：${sapCode} 被 ${reuseCount} 套 BOM 复用且无有效二供${exProofIsolated ? '（涉防爆隔离，严禁自动替料）' : ''}`,
      detail: {
        subType: 'high_freq_single_source',
        bomReuseCount: reuseCount,
        hasActiveSubstitute: false,
        exProofIsolated,
        exProofGuardType: exGuardType,
        autoSubstituteTriggered: false,
      },
    });
  }

  return findings;
}

// ==================== Scan Execution & Persistence ====================

export interface ScanSapRectificationsOptions {
  triggerSource?: 'scheduled' | 'manual';
  now?: Date;
  cooldownMs?: number;
  bypassCooldown?: boolean;
}

export async function scanSapRectifications(
  db: Database,
  options: ScanSapRectificationsOptions = {},
): Promise<SapRectificationRunSummary> {
  const triggerSource = options.triggerSource ?? 'manual';
  const nowDate = options.now ?? new Date();
  const nowMs = nowDate.getTime();

  // Concurrency guard
  if (inFlightScans.has(db)) {
    throw new PlmServiceError('SCAN_IN_PROGRESS', 409, 'SAP 整改扫描正在执行中，请稍后再试');
  }

  // Cooldown guard for manual triggers
  if (triggerSource === 'manual' && !options.bypassCooldown) {
    const cooldownMs = options.cooldownMs ?? DEFAULT_MANUAL_SCAN_COOLDOWN_MS;
    const lastMs = lastManualScanAt.get(db);
    if (lastMs != null && cooldownMs > 0 && nowMs - lastMs < cooldownMs) {
      const retryAfterMs = cooldownMs - (nowMs - lastMs);
      throw new PlmServiceError(
        'SCAN_COOLDOWN',
        429,
        `手动重扫过于频繁，请 ${Math.ceil(retryAfterMs / 1000)} 秒后再试`,
        { retryAfterMs },
      );
    }
  }

  const task = (async (): Promise<SapRectificationRunSummary> => {
    const startedMs = Date.now();
    await ensureSapRectificationSchema(db);
    const sourceData = await loadSourceData(db);
    const detected = evaluateFindings(sourceData);

    // Zero-PII strict check on every candidate before writing
    for (const finding of detected.values()) {
      assertFindingZeroPii(finding);
    }

    const runId = `sap-rect-${nowDate.toISOString().slice(0, 10).replace(/-/g, '')}-${randomUUID().slice(0, 8)}`;
    const categoryCounts = emptyCategoryCounts();
    let newlyDetected = 0;
    let reopenedCount = 0;
    let autoResolved = 0;

    for (const finding of detected.values()) {
      categoryCounts[finding.category] += 1;
    }

    await db.sequelize.transaction(async (transaction: unknown) => {
      await db.sequelize.query(
        'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
        { bind: ['rd_plm_sap_rectification_scan'], transaction, logging: false },
      );

      const [existingRows] = await db.sequelize.query(
        `SELECT "id", "finding_key", "status" FROM "rd_plm_sap_rectifications"`,
        { transaction, logging: false },
      );
      const existingByKey = new Map<string, { id: number; status: SapRectificationStatus }>();
      for (const r of existingRows as Array<{ id: number; finding_key: string; status: SapRectificationStatus }>) {
        existingByKey.set(String(r.finding_key), { id: Number(r.id), status: r.status });
      }

      // Upsert / reopen detected findings
      for (const finding of detected.values()) {
        const prior = existingByKey.get(finding.findingKey);
        if (!prior) {
          newlyDetected += 1;
          await db.sequelize.query(
            `INSERT INTO "rd_plm_sap_rectifications" (
              "finding_key", "category", "severity", "status",
              "parent_sap", "parent_name", "child_sap", "child_name",
              "summary", "detail_json",
              "first_detected_at", "last_seen_at", "resolved_at", "last_scan_run_id",
              "created_at", "updated_at"
            ) VALUES (
              $1, $2, $3, 'open',
              $4, $5, $6, $7,
              $8, $9::jsonb,
              $10, $10, NULL, $11,
              $10, $10
            )`,
            {
              bind: [
                finding.findingKey,
                finding.category,
                finding.severity,
                finding.parentSap,
                finding.parentName,
                finding.childSap,
                finding.childName,
                finding.summary,
                JSON.stringify(finding.detail),
                nowDate,
                runId,
              ],
              transaction,
              logging: false,
            },
          );
        } else {
          if (prior.status === 'resolved') {
            reopenedCount += 1;
          }
          await db.sequelize.query(
            `UPDATE "rd_plm_sap_rectifications"
             SET "category" = $2,
                 "severity" = $3,
                 "status" = 'open',
                 "parent_sap" = $4,
                 "parent_name" = $5,
                 "child_sap" = $6,
                 "child_name" = $7,
                 "summary" = $8,
                 "detail_json" = $9::jsonb,
                 "last_seen_at" = $10,
                 "resolved_at" = NULL,
                 "last_scan_run_id" = $11,
                 "updated_at" = $10
             WHERE "id" = $1`,
            {
              bind: [
                prior.id,
                finding.category,
                finding.severity,
                finding.parentSap,
                finding.parentName,
                finding.childSap,
                finding.childName,
                finding.summary,
                JSON.stringify(finding.detail),
                nowDate,
                runId,
              ],
              transaction,
              logging: false,
            },
          );
        }
      }

      // Auto-resolve previously open findings no longer detected
      for (const [key, prior] of existingByKey.entries()) {
        if (prior.status === 'open' && !detected.has(key)) {
          autoResolved += 1;
          await db.sequelize.query(
            `UPDATE "rd_plm_sap_rectifications"
             SET "status" = 'resolved',
                 "resolved_at" = $2,
                 "last_scan_run_id" = $3,
                 "updated_at" = $2
             WHERE "id" = $1`,
            {
              bind: [prior.id, nowDate, runId],
              transaction,
              logging: false,
            },
          );
        }
      }

      const durationMs = Math.max(0, Date.now() - startedMs);
      await db.sequelize.query(
        `INSERT INTO "rd_plm_sap_rectification_runs" (
          "run_id", "trigger_source", "started_at", "finished_at", "duration_ms",
          "total_findings", "open_findings", "newly_detected", "reopened_count", "auto_resolved",
          "category_counts_json", "created_at"
        ) VALUES (
          $1, $2, $3, $4, $5,
          $6, $7, $8, $9, $10,
          $11::jsonb, $4
        )`,
        {
          bind: [
            runId,
            triggerSource,
            nowDate,
            nowDate,
            durationMs,
            detected.size,
            detected.size,
            newlyDetected,
            reopenedCount,
            autoResolved,
            JSON.stringify(categoryCounts),
          ],
          transaction,
          logging: false,
        },
      );
    });

    if (triggerSource === 'manual') {
      lastManualScanAt.set(db, nowMs);
    }

    const durationMs = Math.max(0, Date.now() - startedMs);
    return {
      runId,
      triggerSource,
      startedAt: nowDate.toISOString(),
      finishedAt: nowDate.toISOString(),
      durationMs,
      totalFindings: detected.size,
      openFindings: detected.size,
      newlyDetected,
      reopenedCount,
      autoResolved,
      byCategory: categoryCounts,
    };
  })();

  inFlightScans.set(db, task);
  try {
    return await task;
  } finally {
    if (inFlightScans.get(db) === task) {
      inFlightScans.delete(db);
    }
  }
}

// ==================== Read-Only Query API ====================

export const SapRectificationListQuerySchema = z.object({
  category: z.enum(SAP_RECTIFICATION_CATEGORIES).optional(),
  severity: z.enum(['P0', 'P1']).optional(),
  status: z.enum(['open', 'resolved', 'all']).default('open'),
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export type SapRectificationListQuery = z.input<typeof SapRectificationListQuerySchema>;

function addBomAnomaly(
  bucket: Record<string, SapRectificationBomAnomalyEntry>,
  sapCode: string,
  severity: SapRectificationSeverity,
  category: SapRectificationCategory,
): void {
  let entry = bucket[sapCode];
  if (!entry) {
    entry = { sapCode, count: 0, p0: 0, p1: 0, categories: [] };
    bucket[sapCode] = entry;
  }
  entry.count += 1;
  if (severity === 'P0') entry.p0 += 1;
  else entry.p1 += 1;
  if (!entry.categories.includes(category)) {
    entry.categories.push(category);
  }
}

export async function listSapRectifications(
  db: Database,
  rawQuery: SapRectificationListQuery = {},
  nowMs = Date.now(),
): Promise<SapRectificationListResponse> {
  const parsed = SapRectificationListQuerySchema.safeParse(rawQuery);
  if (!parsed.success) {
    throw new PlmServiceError('INVALID_QUERY', 400, 'SAP 整改查询参数无效');
  }
  const { category, severity, status, search, page, pageSize } = parsed.data;

  if (!isPostgresDb(db)) {
    return {
      items: [],
      total: 0,
      page,
      pageSize,
      summary: {
        totalOpen: 0,
        totalResolved: 0,
        p0Open: 0,
        p1Open: 0,
        byCategory: emptyCategoryCounts(),
        lastScanAt: null,
        lastScanRunId: null,
        lastScanDurationMs: null,
        weeklyNewCount: 0,
        weeklyResolvedCount: 0,
      },
      bomAnomalies: { byParentSap: {}, byChildSap: {} },
    };
  }

  await ensureSapRectificationSchema(db);

  // Build filtered query
  const conditions: string[] = [];
  const binds: unknown[] = [];
  if (status !== 'all') {
    binds.push(status);
    conditions.push(`"status" = $${binds.length}`);
  }
  if (category) {
    binds.push(category);
    conditions.push(`"category" = $${binds.length}`);
  }
  if (severity) {
    binds.push(severity);
    conditions.push(`"severity" = $${binds.length}`);
  }
  if (search) {
    binds.push(`%${search}%`);
    const idx = binds.length;
    conditions.push(
      `("finding_key" ILIKE $${idx} OR COALESCE("parent_sap", '') ILIKE $${idx} OR COALESCE("parent_name", '') ILIKE $${idx} OR COALESCE("child_sap", '') ILIKE $${idx} OR COALESCE("child_name", '') ILIKE $${idx} OR "summary" ILIKE $${idx})`,
    );
  }
  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const limitIdx = binds.length + 1;
  const offsetIdx = binds.length + 2;
  const [itemRows] = await db.sequelize.query(
    `SELECT "id", "finding_key", "category", "severity", "status",
            "parent_sap", "parent_name", "child_sap", "child_name",
            "summary", "detail_json", "first_detected_at", "last_seen_at",
            "resolved_at", "last_scan_run_id",
            COUNT(*) OVER()::int AS "total_count"
     FROM "rd_plm_sap_rectifications"
     ${whereClause}
     ORDER BY
       CASE "status" WHEN 'open' THEN 0 ELSE 1 END,
       CASE "severity" WHEN 'P0' THEN 0 ELSE 1 END,
       "last_seen_at" DESC,
       "id" ASC
     LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
    { bind: [...binds, pageSize, (page - 1) * pageSize], logging: false },
  );

  const rawItems = itemRows as Array<Record<string, unknown>>;
  const total = rawItems.length > 0 ? Number(rawItems[0]!.total_count ?? 0) : 0;
  const items: SapRectificationItem[] = rawItems.map((r) => ({
    id: Number(r.id),
    findingKey: String(r.finding_key),
    category: r.category as SapRectificationCategory,
    severity: r.severity as SapRectificationSeverity,
    status: r.status as SapRectificationStatus,
    parentSap: r.parent_sap != null ? String(r.parent_sap) : null,
    parentName: r.parent_name != null ? String(r.parent_name) : null,
    childSap: r.child_sap != null ? String(r.child_sap) : null,
    childName: r.child_name != null ? String(r.child_name) : null,
    summary: String(r.summary),
    detail: (r.detail_json && typeof r.detail_json === 'object'
      ? r.detail_json
      : {}) as Record<string, unknown>,
    firstDetectedAt: toIso(r.first_detected_at),
    lastSeenAt: toIso(r.last_seen_at),
    resolvedAt: toNullableIso(r.resolved_at),
    lastScanRunId: String(r.last_scan_run_id),
  }));

  // Summary & BOM anomalies across all findings
  const weekAgo = new Date(nowMs - WEEK_MS);
  const [allSummaryRows] = await db.sequelize.query(
    `SELECT "category", "severity", "status", "parent_sap", "child_sap",
            "first_detected_at", "resolved_at"
     FROM "rd_plm_sap_rectifications"`,
    { logging: false },
  );

  const byCategory = emptyCategoryCounts();
  let totalOpen = 0;
  let totalResolved = 0;
  let p0Open = 0;
  let p1Open = 0;
  let weeklyNewCount = 0;
  let weeklyResolvedCount = 0;
  const bomAnomalies: SapRectificationBomAnomalies = {
    byParentSap: {},
    byChildSap: {},
  };

  for (const r of allSummaryRows as Array<Record<string, unknown>>) {
    const rowStatus = r.status as SapRectificationStatus;
    const rowCat = r.category as SapRectificationCategory;
    const rowSev = r.severity as SapRectificationSeverity;
    const firstDetected = new Date(String(r.first_detected_at));
    const resolvedAt = r.resolved_at ? new Date(String(r.resolved_at)) : null;

    if (firstDetected >= weekAgo) weeklyNewCount += 1;
    if (rowStatus === 'resolved') {
      totalResolved += 1;
      if (resolvedAt && resolvedAt >= weekAgo) weeklyResolvedCount += 1;
    } else {
      totalOpen += 1;
      byCategory[rowCat] = (byCategory[rowCat] ?? 0) + 1;
      if (rowSev === 'P0') p0Open += 1;
      else p1Open += 1;

      if (r.parent_sap) {
        addBomAnomaly(bomAnomalies.byParentSap, String(r.parent_sap), rowSev, rowCat);
      }
      if (r.child_sap) {
        addBomAnomaly(bomAnomalies.byChildSap, String(r.child_sap), rowSev, rowCat);
      }
    }
  }

  const [latestRunRows] = await db.sequelize.query(
    `SELECT "run_id", "finished_at", "duration_ms"
     FROM "rd_plm_sap_rectification_runs"
     ORDER BY "finished_at" DESC, "id" DESC
     LIMIT 1`,
    { logging: false },
  );
  const latestRun = (latestRunRows as Array<Record<string, unknown>>)[0];

  const summary: SapRectificationSummary = {
    totalOpen,
    totalResolved,
    p0Open,
    p1Open,
    byCategory,
    lastScanAt: latestRun ? toIso(latestRun.finished_at) : null,
    lastScanRunId: latestRun ? String(latestRun.run_id) : null,
    lastScanDurationMs: latestRun ? Number(latestRun.duration_ms ?? 0) : null,
    weeklyNewCount,
    weeklyResolvedCount,
  };

  return {
    items,
    total,
    page,
    pageSize,
    summary,
    bomAnomalies,
  };
}

// ==================== Weekly Automatic Scheduler ====================

/**
 * Computes milliseconds until the next Monday 07:00:00.000 Beijing time (UTC+8)
 * strictly after `nowMs`.
 */
export function nextWeeklyScanDelay(nowMs: number): number {
  const bjtNow = nowMs + CHINA_OFFSET_MS;
  const bjtDate = new Date(bjtNow);
  const dayOfWeek = bjtDate.getUTCDay(); // 0=Sun, 1=Mon, ..., 6=Sat
  const startOfTodayBjt = Math.floor(bjtNow / DAY_MS) * DAY_MS;
  const daysUntilMonday = (1 - dayOfWeek + 7) % 7;
  let targetUtc = startOfTodayBjt + daysUntilMonday * DAY_MS + 7 * 3_600_000 - CHINA_OFFSET_MS;
  if (targetUtc <= nowMs) {
    targetUtc += WEEK_MS;
  }
  return targetUtc - nowMs;
}

export interface ScheduleSapRectificationOptions {
  env?: Record<string, string | undefined>;
  now?: () => number;
}

export function isWeeklyScanAutoEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (env.RD_SAP_RECTIFICATION_SCAN_ENABLED === 'true') return true;
  if (env.RD_SAP_RECTIFICATION_SCAN_ENABLED === 'false') return false;
  if (env.VITEST === 'true' || env.NODE_ENV === 'test') return false;
  return true;
}

/**
 * Schedules a weekly read-only SAP rectification scan (default: every Monday 07:00 BJT).
 * Disabled by default in test environments unless `RD_SAP_RECTIFICATION_SCAN_ENABLED=true`.
 * Returns a disposer function that cancels pending timers cleanly on plugin disable.
 */
export function scheduleSapRectificationScan(
  db: Database,
  onError: (err: unknown) => void,
  options: ScheduleSapRectificationOptions = {},
): () => void {
  const env = options.env ?? process.env;
  if (!isWeeklyScanAutoEnabled(env)) {
    return () => {};
  }

  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const nowFn = options.now ?? (() => Date.now());

  function arm(): void {
    if (stopped) return;
    if (timer) clearTimeout(timer);
    const delay = nextWeeklyScanDelay(nowFn());
    timer = setTimeout(() => {
      if (stopped) return;
      arm();
      if (inFlightScans.has(db)) return;
      void scanSapRectifications(db, {
        triggerSource: 'scheduled',
        bypassCooldown: true,
      }).catch(onError);
    }, delay);
    timer.unref?.();
  }

  arm();
  return () => {
    stopped = true;
    if (timer) {
      clearTimeout(timer);
      timer = undefined;
    }
  };
}
