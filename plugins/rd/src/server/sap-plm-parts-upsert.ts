import type { Database } from '@nocobase/database';
import { SAP_FROZEN_LIFECYCLE } from '../shared/part-master/index';
import type { PlmCadTool, PlmDataSource, SapPlmSyncPartItem } from '../shared/plm/index';
import {
  buildSapExtendedSyncPatch,
  mapSapExtendedFields,
  PROTECTED_PLM_ENGINEERING_COLUMNS,
  type SapMappedExtendedPayload,
} from './part-master/sap-extended-mapper';

const PG_CHUNK_SIZE = 250;

function toPlain<T = Record<string, any>>(row: any): T {
  if (!row) return row;
  return typeof row.toJSON === 'function' ? row.toJSON() : row;
}

function inferToolFromProductType(productType?: string): PlmCadTool {
  const pt = (productType ?? '').trim().toUpperCase();
  if (pt === 'FERT' || pt === 'HALB') return 'SolidWorks';
  return '采购标准件';
}

function inferCategoryFromProductType(productType?: string): string {
  const pt = (productType ?? '').trim().toUpperCase();
  if (pt === 'FERT') return '成品';
  if (pt === 'HALB') return '半成品';
  if (pt === 'ROH') return '原材料';
  if (pt === 'HAWA') return '贸易件';
  return pt || 'SAP 物料';
}

function chunkArray<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    out.push(arr.slice(i, i + size));
  }
  return out;
}

export function hasExplicitSapExtendedFields(item: SapPlmSyncPartItem): boolean {
  return (
    item.productOldId !== undefined ||
    item.materialShelf !== undefined ||
    item.customAttr1 !== undefined ||
    item.lowLevelCode !== undefined ||
    item.procurementType !== undefined ||
    item.sapDeletionFlag !== undefined ||
    item.serialProfile !== undefined ||
    item.batchManaged !== undefined ||
    item.purchaseText !== undefined
  );
}

export function mapSyncPartItemExtended(item: SapPlmSyncPartItem): SapMappedExtendedPayload {
  return mapSapExtendedFields({
    product: {
      Product: item.sapCode,
      ProductOldID: item.productOldId ?? null,
      YY1_ZH_MaterialShelf_PRD: item.materialShelf ?? null,
      YY1_F_attribute1_PRD: item.customAttr1 ?? null,
      LowLevelCode: item.lowLevelCode ?? null,
      IsMarkedForDeletion: item.sapDeletionFlag ?? false,
      SerialNumberProfile: item.serialProfile ?? null,
      IsBatchManagementRequired: item.batchManaged ?? false,
    },
    plants:
      item.procurementType !== undefined && item.procurementType !== null
        ? [{ ProcurementType: item.procurementType }]
        : undefined,
    purchaseTexts:
      item.purchaseText !== undefined && item.purchaseText !== null
        ? [{ Language: 'ZH', LongText: item.purchaseText }]
        : undefined,
  });
}

async function runPgUpsertBucket(
  db: Database,
  items: SapPlmSyncPartItem[],
  nowDate: Date,
  transaction: unknown,
  opts: {
    hasExtended: boolean;
    hasSapDeletionFlag: boolean;
    hasBatchManaged: boolean;
  },
): Promise<void> {
  const params: unknown[] = [];
  const tuples: string[] = [];

  for (const item of items) {
    const unit = item.baseUnit?.trim() || 'EA';
    const productType = item.productType?.trim().toUpperCase() || null;
    const productGroup = item.productGroup?.trim() || null;
    const plantsJson = JSON.stringify(item.plants ?? []);
    const spec = item.spec?.trim() ?? '';
    const tool = inferToolFromProductType(productType ?? undefined);
    const category = inferCategoryFromProductType(productType ?? undefined);
    const mappedExt = opts.hasExtended ? mapSyncPartItemExtended(item) : null;
    const lifecycleVal =
      opts.hasSapDeletionFlag && mappedExt?.sap_deletion_flag ? SAP_FROZEN_LIFECYCLE : '已发布';
    const baseIdx = params.length;

    const baseValues: unknown[] = [
      item.sapCode,
      item.name,
      'A.1',
      tool,
      category,
      '专用件',
      lifecycleVal,
      '已受控',
      '已同步',
      'enclosure',
      '',
      spec,
      unit,
      '[]',
      '[]',
      '[]',
      productType,
      productGroup,
      unit,
      plantsJson,
      item.sapChangedAt ?? null,
      'sap_live',
      false,
    ];

    if (!opts.hasExtended) {
      params.push(...baseValues, nowDate, nowDate);
      tuples.push(
        `($${baseIdx + 1}, $${baseIdx + 2}, $${baseIdx + 3}, $${baseIdx + 4}, $${baseIdx + 5}, $${baseIdx + 6}, $${baseIdx + 7}, $${baseIdx + 8}, $${baseIdx + 9}, $${baseIdx + 10}, $${baseIdx + 11}, $${baseIdx + 12}, $${baseIdx + 13}, $${baseIdx + 14}::jsonb, $${baseIdx + 15}::jsonb, $${baseIdx + 16}::jsonb, $${baseIdx + 17}, $${baseIdx + 18}, $${baseIdx + 19}, $${baseIdx + 20}::jsonb, $${baseIdx + 21}, $${baseIdx + 22}, $${baseIdx + 23}, $${baseIdx + 24}, $${baseIdx + 25})`,
      );
    } else {
      params.push(
        ...baseValues,
        mappedExt!.product_old_id,
        mappedExt!.material_shelf,
        mappedExt!.custom_attr1,
        mappedExt!.low_level_code,
        mappedExt!.procurement_type,
        opts.hasSapDeletionFlag ? mappedExt!.sap_deletion_flag : false,
        mappedExt!.serial_profile,
        opts.hasBatchManaged ? mappedExt!.batch_managed : false,
        mappedExt!.purchase_text,
        nowDate,
        nowDate,
      );
      tuples.push(
        `($${baseIdx + 1}, $${baseIdx + 2}, $${baseIdx + 3}, $${baseIdx + 4}, $${baseIdx + 5}, $${baseIdx + 6}, $${baseIdx + 7}, $${baseIdx + 8}, $${baseIdx + 9}, $${baseIdx + 10}, $${baseIdx + 11}, $${baseIdx + 12}, $${baseIdx + 13}, $${baseIdx + 14}::jsonb, $${baseIdx + 15}::jsonb, $${baseIdx + 16}::jsonb, $${baseIdx + 17}, $${baseIdx + 18}, $${baseIdx + 19}, $${baseIdx + 20}::jsonb, $${baseIdx + 21}, $${baseIdx + 22}, $${baseIdx + 23}, $${baseIdx + 24}, $${baseIdx + 25}, $${baseIdx + 26}, $${baseIdx + 27}, $${baseIdx + 28}, $${baseIdx + 29}, $${baseIdx + 30}, $${baseIdx + 31}, $${baseIdx + 32}, $${baseIdx + 33}, $${baseIdx + 34})`,
      );
    }
  }

  // Bulk upsert PRESERVING:
  // 1. All R&D engineering master fields (spec when non-empty, eng_category, mfr_brand, mpn, package_spec, preferred_grade, compliance_tags_json, datasheet_file_id, owner_name, avl_json, eng_lock_version, rev, tool, category, reuse_grade, lock_status, used_in_json, history_json, has_bom)
  // 2. Existing sap_deletion_flag / batch_managed when omitted (undefined) in partial or mixed batches (P1-2)
  // 3. Engineering lifecycle states (WIP / 变更中 / 已停用 / 已发布) — only frozen on sap_deletion_flag=TRUE and unfrozen from '已停用/冻结' on explicit sap_deletion_flag=FALSE
  const extColsSql = opts.hasExtended
    ? `product_old_id, material_shelf, custom_attr1, low_level_code, procurement_type,
              sap_deletion_flag, serial_profile, batch_managed, purchase_text,`
    : '';

  const extUpdateClauses: string[] = [];
  if (opts.hasExtended) {
    extUpdateClauses.push(
      'product_old_id = COALESCE(EXCLUDED.product_old_id, rd_plm_parts.product_old_id)',
      'material_shelf = COALESCE(EXCLUDED.material_shelf, rd_plm_parts.material_shelf)',
      'custom_attr1 = COALESCE(EXCLUDED.custom_attr1, rd_plm_parts.custom_attr1)',
      'low_level_code = COALESCE(EXCLUDED.low_level_code, rd_plm_parts.low_level_code)',
      'procurement_type = COALESCE(EXCLUDED.procurement_type, rd_plm_parts.procurement_type)',
      'serial_profile = COALESCE(EXCLUDED.serial_profile, rd_plm_parts.serial_profile)',
      'purchase_text = COALESCE(EXCLUDED.purchase_text, rd_plm_parts.purchase_text)',
    );
    if (opts.hasSapDeletionFlag) {
      extUpdateClauses.push('sap_deletion_flag = EXCLUDED.sap_deletion_flag');
    }
    if (opts.hasBatchManaged) {
      extUpdateClauses.push('batch_managed = EXCLUDED.batch_managed');
    }
  }

  const lifecycleClause = opts.hasSapDeletionFlag
    ? `lifecycle = CASE WHEN EXCLUDED.sap_deletion_flag THEN '${SAP_FROZEN_LIFECYCLE}' WHEN rd_plm_parts.lifecycle = '${SAP_FROZEN_LIFECYCLE}' THEN '已发布' ELSE COALESCE(NULLIF(rd_plm_parts.lifecycle, ''), '已发布') END`
    : `lifecycle = COALESCE(NULLIF(rd_plm_parts.lifecycle, ''), '已发布')`;
  extUpdateClauses.push(lifecycleClause);

  const sql = `
    INSERT INTO rd_plm_parts (
      sap_code, name, rev, tool, category, reuse_grade, lifecycle, lock_status,
      sap_sync_status, shape, owner_name, spec, unit, avl_json, used_in_json, history_json,
      product_type, product_group, base_unit, plants_json, sap_changed_at, data_source, has_bom,
      ${extColsSql}
      "createdAt", "updatedAt"
    ) VALUES ${tuples.join(', ')}
    ON CONFLICT (sap_code) DO UPDATE SET
      name = EXCLUDED.name,
      product_type = COALESCE(EXCLUDED.product_type, rd_plm_parts.product_type),
      product_group = COALESCE(EXCLUDED.product_group, rd_plm_parts.product_group),
      base_unit = COALESCE(EXCLUDED.base_unit, rd_plm_parts.base_unit),
      unit = CASE WHEN rd_plm_parts.unit IS NULL OR rd_plm_parts.unit = '' THEN EXCLUDED.unit ELSE rd_plm_parts.unit END,
      plants_json = EXCLUDED.plants_json,
      sap_changed_at = COALESCE(EXCLUDED.sap_changed_at, rd_plm_parts.sap_changed_at),
      data_source = 'sap_live',
      sap_sync_status = '已同步',
      ${extUpdateClauses.join(',\n      ')},
      spec = CASE WHEN (rd_plm_parts.spec IS NULL OR rd_plm_parts.spec = '') AND EXCLUDED.spec <> '' THEN EXCLUDED.spec ELSE rd_plm_parts.spec END,
      "updatedAt" = EXCLUDED."updatedAt"
  `;
  await db.sequelize.query(sql, { bind: params, transaction });
}

export async function upsertSapPartsBatch(
  db: Database,
  deduped: SapPlmSyncPartItem[],
  nowDate: Date,
  usePg: boolean,
  transaction: unknown,
): Promise<void> {
  if (usePg) {
    for (const chunk of chunkArray(deduped, PG_CHUNK_SIZE)) {
      const hasExtended = chunk.some(hasExplicitSapExtendedFields);
      if (!hasExtended) {
        await runPgUpsertBucket(db, chunk, nowDate, transaction, {
          hasExtended: false,
          hasSapDeletionFlag: false,
          hasBatchManaged: false,
        });
        continue;
      }

      // Partition mixed chunks by explicit boolean presence (max 4 buckets) so omitted
      // sapDeletionFlag / batchManaged NEVER overwrite existing TRUE values with FALSE.
      const buckets = new Map<
        string,
        { hasDel: boolean; hasBatch: boolean; items: SapPlmSyncPartItem[] }
      >();
      for (const item of chunk) {
        const hasDel = item.sapDeletionFlag !== undefined && item.sapDeletionFlag !== null;
        const hasBatch = item.batchManaged !== undefined && item.batchManaged !== null;
        const key = `${hasDel ? 1 : 0}:${hasBatch ? 1 : 0}`;
        const bucket = buckets.get(key) ?? { hasDel, hasBatch, items: [] };
        bucket.items.push(item);
        buckets.set(key, bucket);
      }

      for (const bucket of buckets.values()) {
        await runPgUpsertBucket(db, bucket.items, nowDate, transaction, {
          hasExtended: true,
          hasSapDeletionFlag: bucket.hasDel,
          hasBatchManaged: bucket.hasBatch,
        });
      }
    }
    return;
  }

  const partModel = db.getCollection('rd_plm_parts')!.model;
  const txOpts = { transaction };
  const existingRows = await partModel.findAll(txOpts);
  const existingBySap = new Map<string, Record<string, any>>();
  for (const r of existingRows) {
    const p = toPlain(r);
    existingBySap.set(String(p.sap_code), p);
  }

  const toCreate: Array<Record<string, unknown>> = [];
  const protectedCols = new Set<string>(PROTECTED_PLM_ENGINEERING_COLUMNS);
  for (const item of deduped) {
    const existing = existingBySap.get(item.sapCode);
    const unit = item.baseUnit?.trim() || 'EA';
    const productType = item.productType?.trim().toUpperCase() || null;
    const productGroup = item.productGroup?.trim() || null;
    const plants = item.plants ?? [];
    const hasExt = hasExplicitSapExtendedFields(item);
    const mappedExt = hasExt ? mapSyncPartItemExtended(item) : null;
    const hasExplicitDel = item.sapDeletionFlag !== undefined && item.sapDeletionFlag !== null;
    const hasExplicitBatch = item.batchManaged !== undefined && item.batchManaged !== null;

    if (existing) {
      const existingLifecycle =
        typeof existing.lifecycle === 'string' && existing.lifecycle.trim()
          ? existing.lifecycle.trim()
          : null;
      const updatePatch: Record<string, unknown> = {
        name: item.name,
        product_type: productType ?? existing.product_type ?? null,
        product_group: productGroup ?? existing.product_group ?? null,
        base_unit: item.baseUnit?.trim() || existing.base_unit || existing.unit || 'EA',
        unit: existing.unit || unit,
        plants_json: plants,
        sap_changed_at: item.sapChangedAt ?? existing.sap_changed_at ?? null,
        data_source: 'sap_live' as PlmDataSource,
        sap_sync_status: '已同步',
      };

      if (hasExt && mappedExt) {
        if (item.productOldId !== undefined) updatePatch.product_old_id = mappedExt.product_old_id;
        if (item.materialShelf !== undefined) updatePatch.material_shelf = mappedExt.material_shelf;
        if (item.customAttr1 !== undefined) updatePatch.custom_attr1 = mappedExt.custom_attr1;
        if (item.lowLevelCode !== undefined) updatePatch.low_level_code = mappedExt.low_level_code;
        if (item.procurementType !== undefined) updatePatch.procurement_type = mappedExt.procurement_type;
        if (item.serialProfile !== undefined) updatePatch.serial_profile = mappedExt.serial_profile;
        if (item.purchaseText !== undefined) updatePatch.purchase_text = mappedExt.purchase_text;
        if (hasExplicitBatch) updatePatch.batch_managed = mappedExt.batch_managed;
        if (hasExplicitDel) {
          updatePatch.sap_deletion_flag = mappedExt.sap_deletion_flag;
          const extPatch = buildSapExtendedSyncPatch(mappedExt, existingLifecycle);
          if (typeof extPatch.lifecycle === 'string') {
            updatePatch.lifecycle = extPatch.lifecycle;
          }
        }
      }

      if (!existingLifecycle && !updatePatch.lifecycle) {
        updatePatch.lifecycle = '已发布';
      }

      for (const key of Object.keys(updatePatch)) {
        if (protectedCols.has(key)) {
          delete updatePatch[key];
        }
      }
      const existingSpec = typeof existing.spec === 'string' ? existing.spec.trim() : '';
      if (!existingSpec && item.spec?.trim()) {
        updatePatch.spec = item.spec.trim();
      }

      await partModel.update(updatePatch, { where: { sap_code: item.sapCode }, ...txOpts });
    } else {
      toCreate.push({
        sap_code: item.sapCode,
        name: item.name,
        rev: 'A.1',
        tool: inferToolFromProductType(productType ?? undefined),
        category: inferCategoryFromProductType(productType ?? undefined),
        reuse_grade: '专用件',
        lifecycle:
          hasExplicitDel && mappedExt?.sap_deletion_flag ? SAP_FROZEN_LIFECYCLE : '已发布',
        lock_status: '已受控',
        sap_sync_status: '已同步',
        shape: 'enclosure',
        owner_name: '',
        spec: item.spec?.trim() ?? '',
        unit,
        base_unit: unit,
        product_type: productType,
        product_group: productGroup,
        plants_json: plants,
        sap_changed_at: item.sapChangedAt ?? null,
        data_source: 'sap_live',
        has_bom: false,
        avl_json: [],
        used_in_json: [],
        history_json: [],
        product_old_id: mappedExt?.product_old_id ?? null,
        material_shelf: mappedExt?.material_shelf ?? null,
        custom_attr1: mappedExt?.custom_attr1 ?? null,
        low_level_code: mappedExt?.low_level_code ?? null,
        procurement_type: mappedExt?.procurement_type ?? null,
        sap_deletion_flag: hasExplicitDel ? Boolean(mappedExt?.sap_deletion_flag) : false,
        serial_profile: mappedExt?.serial_profile ?? null,
        batch_managed: hasExplicitBatch ? Boolean(mappedExt?.batch_managed) : false,
        purchase_text: mappedExt?.purchase_text ?? null,
      });
    }
  }
  if (toCreate.length > 0) {
    await partModel.bulkCreate(toCreate, txOpts);
  }
}
