import {
  PLM_ENGINEERING_WHITELIST_FIELDS,
  SAP_FROZEN_LIFECYCLE,
  type SapReadonlyExtendedFields,
} from '../../shared/part-master/index.js';

// ==================== SAP S/4HANA OData Input Shapes ====================

export interface SapODataProductPlantRaw {
  Product?: string;
  Plant?: string;
  ProcurementType?: string | null;
  SerialNumberProfile?: string | null;
  IsBatchManagementRequired?: boolean | string | null;
  IsMarkedForDeletion?: boolean | string | null;
}

export interface SapODataProductPurchaseTextRaw {
  Product?: string;
  Language?: string | null;
  LongText?: string | null;
  PurchaseOrderText?: string | null;
}

export interface SapODataProductRaw {
  Product?: string;
  ProductOldID?: string | null;
  ProductType?: string | null;
  ProductGroup?: string | null;
  BaseUnit?: string | null;
  LowLevelCode?: string | number | null;
  IsMarkedForDeletion?: boolean | string | null;
  IsBatchManagementRequired?: boolean | string | null;
  SerialNumberProfile?: string | null;
  YY1_ZH_MaterialShelf_PRD?: string | null;
  YY1_F_attribute1_PRD?: string | null;
  to_Plant?: SapODataProductPlantRaw[] | { results?: SapODataProductPlantRaw[] };
  to_ProductPurchaseText?:
    | SapODataProductPurchaseTextRaw[]
    | { results?: SapODataProductPurchaseTextRaw[] };
}

export interface MapSapExtendedInput {
  product: SapODataProductRaw;
  plants?: SapODataProductPlantRaw[];
  purchaseTexts?: SapODataProductPurchaseTextRaw[];
}

export interface SapMappedExtendedPayload extends SapReadonlyExtendedFields {
  sap_code: string;
  /**
   * Populated as `'已停用/冻结'` whenever `sap_deletion_flag === true`,
   * otherwise `undefined` so active existing lifecycle states are preserved unless
   * a previously frozen part is un-deleted in SAP.
   */
  lifecycle_override?: string;
  deletion_alert: boolean;
}

/**
 * R&D-owned PLM engineering master columns that SAP sync MUST NEVER overwrite.
 */
export const PROTECTED_PLM_ENGINEERING_COLUMNS = [
  ...PLM_ENGINEERING_WHITELIST_FIELDS,
  'eng_lock_version',
] as const;

const PROTECTED_ENGINEERING_SET: ReadonlySet<string> = new Set<string>(
  PROTECTED_PLM_ENGINEERING_COLUMNS,
);

// ==================== Pure Normalization Helpers ====================

function normalizeOptionalString(value: unknown, maxLen: number): string | null {
  if (value === undefined || value === null) return null;
  const trimmed = String(value).trim();
  if (!trimmed) return null;
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

function parseSapBoolean(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') {
    const upper = value.trim().toUpperCase();
    return upper === 'TRUE' || upper === 'X' || upper === '1' || upper === 'YES';
  }
  return false;
}

function unwrapODataCollection<T>(input?: T[] | { results?: T[] }): T[] {
  if (!input) return [];
  if (Array.isArray(input)) return input;
  if (Array.isArray(input.results)) return input.results;
  return [];
}

function resolveProcurementType(plants: SapODataProductPlantRaw[]): string | null {
  const seen = new Set<string>();
  for (const plant of plants) {
    const raw = normalizeOptionalString(plant.ProcurementType, 16);
    if (!raw) continue;
    const upper = raw.toUpperCase();
    if (upper === 'X') return 'X';
    seen.add(upper);
  }
  if (seen.has('E') && seen.has('F')) return 'X';
  if (seen.has('E')) return 'E';
  if (seen.has('F')) return 'F';
  const first = Array.from(seen)[0];
  return first ?? null;
}

function resolvePurchaseText(texts: SapODataProductPurchaseTextRaw[]): string | null {
  if (texts.length === 0) return null;

  const normalized = texts
    .map((entry) => ({
      lang: (entry.Language ?? '').trim().toUpperCase(),
      text: normalizeOptionalString(entry.LongText ?? entry.PurchaseOrderText, 4000),
    }))
    .filter((item): item is { lang: string; text: string } => item.text !== null);

  if (normalized.length === 0) return null;

  // Prefer Simplified Chinese (SAP OData 'ZH' / SAP internal '1'), then English, then first available.
  const zh = normalized.find((item) => item.lang === 'ZH' || item.lang === '1' || item.lang === 'ZH-CN');
  if (zh) return zh.text;
  const en = normalized.find((item) => item.lang === 'EN' || item.lang === 'E');
  if (en) return en.text;
  return normalized[0]?.text ?? null;
}

// ==================== Main Pure Mappers ====================

/**
 * Pure mapper from SAP S/4HANA OData `A_Product` + `A_ProductPlant` + `A_ProductPurchaseText`
 * to the 5 groups (9 fields) of read-only SAP extended attributes.
 *
 * When `sap_deletion_flag` is true (product-level deletion flag or every plant marked
 * for deletion), `lifecycle_override` is automatically set to `'已停用/冻结'` so
 * engineers are alerted against selecting frozen/obsolete parts.
 */
export function mapSapExtendedFields(input: MapSapExtendedInput): SapMappedExtendedPayload {
  const { product } = input;
  const plants =
    input.plants && input.plants.length > 0
      ? input.plants
      : unwrapODataCollection(product.to_Plant);
  const purchaseTexts =
    input.purchaseTexts && input.purchaseTexts.length > 0
      ? input.purchaseTexts
      : unwrapODataCollection(product.to_ProductPurchaseText);

  const sapCode = normalizeOptionalString(product.Product, 80) ?? '';
  const productOldId = normalizeOptionalString(product.ProductOldID, 120);
  const materialShelf = normalizeOptionalString(product.YY1_ZH_MaterialShelf_PRD, 120);
  const customAttr1 = normalizeOptionalString(product.YY1_F_attribute1_PRD, 255);
  const lowLevelCode = normalizeOptionalString(product.LowLevelCode, 32);
  const procurementType = resolveProcurementType(plants);

  const productDeleted = parseSapBoolean(product.IsMarkedForDeletion);
  const allPlantsDeleted =
    plants.length > 0 && plants.every((plant) => parseSapBoolean(plant.IsMarkedForDeletion));
  const sapDeletionFlag = productDeleted || allPlantsDeleted;

  const serialProfile =
    plants
      .map((plant) => normalizeOptionalString(plant.SerialNumberProfile, 64))
      .find((val): val is string => val !== null) ??
    normalizeOptionalString(product.SerialNumberProfile, 64);

  const batchManaged =
    parseSapBoolean(product.IsBatchManagementRequired) ||
    plants.some((plant) => parseSapBoolean(plant.IsBatchManagementRequired));

  const purchaseText = resolvePurchaseText(purchaseTexts);

  return {
    sap_code: sapCode,
    product_old_id: productOldId,
    material_shelf: materialShelf,
    custom_attr1: customAttr1,
    low_level_code: lowLevelCode,
    procurement_type: procurementType,
    sap_deletion_flag: sapDeletionFlag,
    serial_profile: serialProfile,
    batch_managed: batchManaged,
    purchase_text: purchaseText,
    ...(sapDeletionFlag ? { lifecycle_override: SAP_FROZEN_LIFECYCLE } : {}),
    deletion_alert: sapDeletionFlag,
  };
}

/**
 * Produces the strict SAP-sync column patch to apply onto `rd_plm_parts` without
 * EVER touching any R&D-maintained engineering master columns (`spec`, `eng_category`,
 * `mfr_brand`, `mpn`, `package_spec`, `preferred_grade`, `avl_json`, `owner_name`,
 * `compliance_tags_json`, `datasheet_file_id`, `eng_lock_version`).
 */
export function buildSapExtendedSyncPatch(
  mapped: SapMappedExtendedPayload,
  existingLifecycle?: string | null,
): Record<string, unknown> {
  const patch: Record<string, unknown> = {
    product_old_id: mapped.product_old_id,
    material_shelf: mapped.material_shelf,
    custom_attr1: mapped.custom_attr1,
    low_level_code: mapped.low_level_code,
    procurement_type: mapped.procurement_type,
    sap_deletion_flag: mapped.sap_deletion_flag,
    serial_profile: mapped.serial_profile,
    batch_managed: mapped.batch_managed,
    purchase_text: mapped.purchase_text,
  };

  if (mapped.sap_deletion_flag) {
    patch.lifecycle = SAP_FROZEN_LIFECYCLE;
  } else if (existingLifecycle === SAP_FROZEN_LIFECYCLE) {
    patch.lifecycle = '已发布';
  }

  // Defense-in-depth invariant: guarantee no protected engineering column ever leaks into SAP sync patch.
  for (const key of Object.keys(patch)) {
    if (PROTECTED_ENGINEERING_SET.has(key)) {
      delete patch[key];
    }
  }

  return patch;
}

/**
 * Pure merge helper combining an existing `rd_plm_parts` row with a mapped SAP
 * extended payload. Preserves 100% of existing PLM engineering master fields.
 */
export function mergeSapExtendedIntoExistingPart<T extends object>(
  existingRow: T,
  mapped: SapMappedExtendedPayload,
): T & SapReadonlyExtendedFields & { lifecycle: string } {
  const existingRecord = existingRow as Record<string, unknown>;
  const sapPatch = buildSapExtendedSyncPatch(
    mapped,
    typeof existingRecord.lifecycle === 'string' ? existingRecord.lifecycle : null,
  );

  const merged: Record<string, unknown> = {
    ...existingRecord,
    ...sapPatch,
    lifecycle:
      typeof sapPatch.lifecycle === 'string'
        ? sapPatch.lifecycle
        : typeof existingRecord.lifecycle === 'string'
          ? existingRecord.lifecycle
          : '已发布',
  };

  // Explicitly restore all R&D engineering master fields from existingRow
  for (const col of PROTECTED_PLM_ENGINEERING_COLUMNS) {
    if (col in existingRecord) {
      merged[col] = existingRecord[col];
    }
  }

  return merged as T & SapReadonlyExtendedFields & { lifecycle: string };
}
