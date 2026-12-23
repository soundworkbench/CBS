import { invalidatePartFacets } from './plm/parts-facet-cache';
import { randomUUID } from 'node:crypto';
import type { Database } from '@nocobase/database';
import { z } from 'zod';
import type {
  SapPlmSyncBatchInput,
  SapPlmSyncBatchResponse,
  SapPlmSyncBomHeaderItem,
  SapPlmSyncBomRowItem,
  SapPlmSyncPartItem,
  SapPlmSyncStats,
} from '../shared/plm/index';
import { scanZeroPiiStrict } from './pii-guard';
import { buildLockTxOpts } from './shared/db-error-utils';
import { upsertSapPartsBatch } from './sap-plm-parts-upsert';

const MAX_BATCH_ITEMS = 2000;
const PG_CHUNK_SIZE = 250;
const SAP_CODE_PHONE_SKIP_KEYS = new Set([
  'sapCode',
  'productOldId',
  'material',
  'parentMaterial',
  'childMaterial',
  'bomKey',
  'bomNo',
  'itemNo',
]);

export class SapPlmSyncError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(
    code: string,
    status: number,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'SapPlmSyncError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

// ==================== Zod Schemas ====================

const SapPlmSyncPartItemSchema = z
  .object({
    sapCode: z.string().trim().min(1).max(80),
    name: z.string().trim().min(1).max(300),
    productType: z.string().trim().max(32).optional(),
    productGroup: z.string().trim().max(64).optional(),
    baseUnit: z.string().trim().max(24).optional(),
    plants: z.array(z.string().trim().min(1).max(32)).max(50).optional(),
    sapChangedAt: z.string().trim().max(64).nullable().optional(),
    spec: z.string().trim().max(1000).optional(),
    productOldId: z.string().trim().max(120).nullable().optional(),
    materialShelf: z.string().trim().max(120).nullable().optional(),
    customAttr1: z.string().trim().max(255).nullable().optional(),
    lowLevelCode: z.string().trim().max(32).nullable().optional(),
    procurementType: z.string().trim().max(16).nullable().optional(),
    sapDeletionFlag: z.union([z.boolean(), z.string().trim().max(16)]).nullable().optional(),
    serialProfile: z.string().trim().max(64).nullable().optional(),
    batchManaged: z.union([z.boolean(), z.string().trim().max(16)]).nullable().optional(),
    purchaseText: z.string().trim().max(4000).nullable().optional(),
  })
  .strict();

const SapPlmSyncBomHeaderItemSchema = z
  .object({
    bomKey: z.string().trim().min(1).max(180),
    material: z.string().trim().min(1).max(80),
    materialName: z.string().trim().max(300).optional(),
    productType: z.string().trim().max(32).optional(),
    plant: z.string().trim().min(1).max(32),
    bomUsage: z.string().trim().min(1).max(32),
    bomNo: z.string().trim().min(1).max(64),
    bomVersionStatus: z.string().trim().max(64).optional(),
    baseUnit: z.string().trim().max(24).optional(),
    baseQty: z.number().finite().min(0).max(1e9).optional(),
    itemCount: z.number().int().min(0).max(100000).optional(),
  })
  .strict();

const SapPlmSyncBomRowItemSchema = z
  .object({
    bomKey: z.string().trim().min(1).max(180),
    parentMaterial: z.string().trim().min(1).max(80),
    childMaterial: z.string().trim().min(1).max(80),
    itemNo: z.string().trim().max(32).optional(),
    refDes: z.string().trim().max(2000).nullable().optional(),
    seq: z.number().int().min(0).max(1000000),
    qty: z.number().finite().min(-1e9).max(1e9),
    unit: z.string().trim().max(24).optional(),
    plant: z.string().trim().max(32).optional(),
    note: z.string().trim().max(500).optional(),
  })
  .strict();

export const SapPlmSyncBatchInputSchema = z.discriminatedUnion('mode', [
  z
    .object({
      mode: z.literal('parts_batch'),
      syncRunId: z.string().trim().min(1).max(120),
      items: z.array(SapPlmSyncPartItemSchema).max(MAX_BATCH_ITEMS),
    })
    .strict(),
  z
    .object({
      mode: z.literal('bom_headers_batch'),
      syncRunId: z.string().trim().min(1).max(120),
      items: z.array(SapPlmSyncBomHeaderItemSchema).max(MAX_BATCH_ITEMS),
    })
    .strict(),
  z
    .object({
      mode: z.literal('bom_items_batch'),
      syncRunId: z.string().trim().min(1).max(120),
      replaceBomKeys: z.array(z.string().trim().min(1).max(180)).max(MAX_BATCH_ITEMS).optional(),
      items: z.array(SapPlmSyncBomRowItemSchema).max(MAX_BATCH_ITEMS),
    })
    .strict(),
  z
    .object({
      mode: z.literal('finalize'),
      syncRunId: z.string().trim().min(1).max(120),
      pruneStaleSap: z.boolean().optional(),
      counts: z
        .object({
          parts: z.number().int().min(0).optional(),
          bomHeaders: z.number().int().min(0).optional(),
          bomItems: z.number().int().min(0).optional(),
        })
        .strict()
        .optional(),
    })
    .strict(),
]);

// ==================== DB Helpers ====================

export function isPostgresDb(db: Database): boolean {
  const seq = db?.sequelize as any;
  if (!seq || typeof seq.query !== 'function') return false;
  const dialect =
    typeof seq.getDialect === 'function'
      ? seq.getDialect()
      : seq.options?.dialect;
  return dialect === 'postgres';
}

export async function runPgSelect<T = Record<string, any>>(
  db: Database,
  sql: string,
  bind: unknown[] = [],
  transaction?: unknown,
): Promise<T[]> {
  const res = await db.sequelize.query(sql, {
    bind,
    ...(transaction ? { transaction } : {}),
  });
  if (Array.isArray(res) && Array.isArray(res[0])) {
    return res[0] as T[];
  }
  return Array.isArray(res) ? (res as T[]) : [];
}

function toPlain<T = Record<string, any>>(row: any): T {
  if (!row) return row;
  return typeof row.toJSON === 'function' ? row.toJSON() : row;
}

export const RD_PLM_SCALE_INDEX_STATEMENTS = [
  'CREATE INDEX IF NOT EXISTS idx_rd_plm_parts_product_type ON rd_plm_parts (product_type)',
  'CREATE INDEX IF NOT EXISTS idx_rd_plm_parts_data_source ON rd_plm_parts (data_source)',
  'CREATE INDEX IF NOT EXISTS idx_rd_plm_parts_has_bom ON rd_plm_parts (has_bom)',
  'CREATE INDEX IF NOT EXISTS idx_rd_plm_bom_headers_material ON rd_plm_bom_headers (material)',
  'CREATE INDEX IF NOT EXISTS idx_rd_plm_bom_headers_plant ON rd_plm_bom_headers (plant)',
  'CREATE INDEX IF NOT EXISTS idx_rd_plm_bom_rows_bom_key ON rd_plm_bom_rows (bom_key)',
  'CREATE INDEX IF NOT EXISTS idx_rd_plm_bom_rows_parent_material ON rd_plm_bom_rows (parent_material)',
  'CREATE INDEX IF NOT EXISTS idx_rd_plm_bom_rows_child_material ON rd_plm_bom_rows (child_material)',
  'CREATE INDEX IF NOT EXISTS idx_rd_plm_bom_baselines_material ON rd_plm_bom_baselines (material)',
  'CREATE INDEX IF NOT EXISTS idx_rd_plm_files_sap_lifecycle ON rd_plm_files (sap_code, lifecycle)',
  'CREATE INDEX IF NOT EXISTS idx_rd_plm_quality_issues_material_status ON rd_plm_quality_issues (material, status)',
  'CREATE INDEX IF NOT EXISTS idx_rd_plm_compliance_certs_material_expires ON rd_plm_compliance_certs (material, expires_at)',
  'CREATE INDEX IF NOT EXISTS idx_rd_plm_requirements_type_material ON rd_plm_requirements (record_type, material)',
  'CREATE INDEX IF NOT EXISTS idx_rd_plm_file_markups_file ON rd_plm_file_markups (file_id)',
  'CREATE INDEX IF NOT EXISTS idx_rd_plm_file_markups_sap ON rd_plm_file_markups (sap_code)',
] as const;

export const RD_PG_SCALE_INDEX_STATEMENTS = [
  'CREATE INDEX IF NOT EXISTS idx_rd_plm_parts_sap_norm_prefix ON rd_plm_parts (lower(btrim(sap_code)) text_pattern_ops)',
  'CREATE INDEX IF NOT EXISTS idx_rd_projects_work_item_norm_prefix ON rd_projects (lower(btrim(work_item_id)) text_pattern_ops)',
  'CREATE INDEX IF NOT EXISTS idx_rd_plm_bom_headers_src_type ON rd_plm_bom_headers (data_source, product_type, item_count DESC)',
  'CREATE INDEX IF NOT EXISTS idx_rd_wf_nodes_proj_type ON rd_workflow_nodes (project_work_item_id, node_type)',
  'CREATE INDEX IF NOT EXISTS idx_rd_ipd_ts_user_date ON rd_ipd_timesheets (submitted_by_user_id, entry_date DESC)',
  'CREATE INDEX IF NOT EXISTS idx_rd_ipd_tasks_proj_status ON rd_ipd_tasks (project_id, status)',
  'CREATE INDEX IF NOT EXISTS idx_rd_ipd_issues_proj_status ON rd_ipd_issues (project_id, status)',
  'CREATE INDEX IF NOT EXISTS idx_rd_nodes_active_stage ON rd_workflow_nodes (project_work_item_id, stage_key, node_key) WHERE archived IS NOT TRUE',
  'CREATE INDEX IF NOT EXISTS idx_rd_parts_page ON rd_plm_parts ((COALESCE(has_bom, false)) DESC, sap_code)',
  "CREATE INDEX IF NOT EXISTS idx_rd_parts_type_page ON rd_plm_parts (upper(COALESCE(product_type, '')), (COALESCE(has_bom, false)) DESC, sap_code)",
  'CREATE INDEX IF NOT EXISTS idx_rd_files_uploaded ON rd_plm_files (uploaded_at DESC, id DESC)',
  'CREATE INDEX IF NOT EXISTS idx_rd_files_latest ON rd_plm_files (doc_master_id, uploaded_at DESC, id DESC) WHERE COALESCE(is_latest, TRUE)',
  'CREATE INDEX IF NOT EXISTS idx_rd_tasks_proj_status_updated ON rd_ipd_tasks (project_id, status, "updatedAt" DESC)',
  'CREATE INDEX IF NOT EXISTS idx_rd_issues_proj_status_updated ON rd_ipd_issues (project_id, status, "updatedAt" DESC)',
  'CREATE INDEX IF NOT EXISTS idx_rd_recs_status_prio_updated ON rd_insight_recommendations (status, priority, updated_at DESC)',
] as const;

const RD_PLM_ECN_MIGRATION_STATEMENTS = [
  'ALTER TABLE rd_plm_ecns ADD COLUMN IF NOT EXISTS initiator_user_id VARCHAR(255)',
  "ALTER TABLE rd_plm_ecns ADD COLUMN IF NOT EXISTS ccb_signoffs_json JSONB DEFAULT '[]'::jsonb",
  'ALTER TABLE rd_plm_ecns ADD COLUMN IF NOT EXISTS effective_batch_or_wo VARCHAR(255)',
  'ALTER TABLE rd_plm_ecns ADD COLUMN IF NOT EXISTS closed_verified_at TIMESTAMP WITH TIME ZONE',
  'ALTER TABLE rd_plm_ecns ADD COLUMN IF NOT EXISTS source_ecr_no VARCHAR(255)',
  'ALTER TABLE rd_plm_requirements ADD COLUMN IF NOT EXISTS created_by_user_id VARCHAR(255)',
  // Vault 4-pillar hardening: additive Document Master -> Immutable Revision Chain columns on rd_plm_files
  'ALTER TABLE rd_plm_files ADD COLUMN IF NOT EXISTS doc_master_id VARCHAR(255)',
  "ALTER TABLE rd_plm_files ADD COLUMN IF NOT EXISTS major_rev VARCHAR(32) DEFAULT 'A'",
  'ALTER TABLE rd_plm_files ADD COLUMN IF NOT EXISTS minor_iter INTEGER DEFAULT 1',
  'ALTER TABLE rd_plm_files ADD COLUMN IF NOT EXISTS is_latest BOOLEAN DEFAULT TRUE',
  'ALTER TABLE rd_plm_files ADD COLUMN IF NOT EXISTS superseded_by_file_id VARCHAR(255)',
  'ALTER TABLE rd_plm_files ADD COLUMN IF NOT EXISTS ecn_no VARCHAR(255)',
  "UPDATE rd_plm_files SET doc_master_id = 'DOC-' || file_id, major_rev = COALESCE(NULLIF(UPPER((regexp_match(COALESCE(version, ''), '^([A-Za-z]+)\\.(\\d+)'))[1]), ''), COALESCE(NULLIF(UPPER(major_rev), ''), 'A')), minor_iter = COALESCE(NULLIF((regexp_match(COALESCE(version, ''), '^([A-Za-z]+)\\.(\\d+)'))[2], '')::integer, COALESCE(minor_iter, 1)), is_latest = COALESCE(is_latest, TRUE) WHERE doc_master_id IS NULL OR doc_master_id = ''",
  'CREATE INDEX IF NOT EXISTS idx_rd_plm_files_doc_master ON rd_plm_files (doc_master_id)',
  'CREATE INDEX IF NOT EXISTS idx_rd_plm_files_is_latest ON rd_plm_files (is_latest)',
] as const;

export async function ensurePlmScaleIndexes(
  db: Database,
  logger?: { info?(...args: unknown[]): void; warn?(...args: unknown[]): void },
): Promise<void> {
  const seq = db?.sequelize as any;
  if (!seq || typeof seq.query !== 'function') return;
  if (isPostgresDb(db)) {
    for (const sql of RD_PLM_ECN_MIGRATION_STATEMENTS) {
      try {
        await seq.query(sql);
      } catch (err) {
        logger?.warn?.(
          `[@soundworkbench/plugin-plm] Skipped ECN column migration (${sql}): ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  }
  const indexes = isPostgresDb(db)
    ? [...RD_PLM_SCALE_INDEX_STATEMENTS, ...RD_PG_SCALE_INDEX_STATEMENTS]
    : RD_PLM_SCALE_INDEX_STATEMENTS;
  for (const sql of indexes) {
    try {
      await seq.query(sql);
    } catch (err) {
      logger?.warn?.(
        `[@soundworkbench/plugin-plm] Skipped index creation (${sql}): ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}

// ==================== Deduplication Helpers ====================

function dedupeParts(items: SapPlmSyncPartItem[]): SapPlmSyncPartItem[] {
  const map = new Map<string, SapPlmSyncPartItem>();
  for (const item of items) {
    const prev = map.get(item.sapCode);
    if (!prev) {
      map.set(item.sapCode, item);
    } else {
      const mergedPlants = Array.from(new Set([...(prev.plants ?? []), ...(item.plants ?? [])]));
      map.set(item.sapCode, {
        ...prev,
        ...item,
        plants: mergedPlants,
      });
    }
  }
  return Array.from(map.values());
}

function dedupeBomHeaders(items: SapPlmSyncBomHeaderItem[]): SapPlmSyncBomHeaderItem[] {
  const map = new Map<string, SapPlmSyncBomHeaderItem>();
  for (const item of items) {
    map.set(item.bomKey, item);
  }
  return Array.from(map.values());
}

function chunkArray<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    out.push(arr.slice(i, i + size));
  }
  return out;
}

export function bomRowKey(bomKey: string, itemNo: string, childMaterial: string): string {
  // Escape delimiters inside components so distinct rows never share a designator.
  return [bomKey, itemNo, childMaterial]
    .map(value => value.replaceAll('%', '%25').replaceAll('|', '%7C')).join('||');
}

// Row locks alone cannot span deletion and recreation of the same logical BOM.
export async function lockBomKeys(db: Database, keys: string[], transaction: unknown) {
  if (!keys.length || !isPostgresDb(db)) return;
  await db.sequelize.query(
    `SELECT pg_advisory_xact_lock(hashtext('rd_plm_bom_rows'), key_id)
     FROM (SELECT DISTINCT hashtext(k) AS key_id FROM unnest($1::text[]) AS t(k)) keys
     ORDER BY key_id`,
    { bind: [keys], transaction },
  );
}

async function loadBomRefDes(db: Database, keys: string[], transaction: unknown) {
  const existing = new Map<string, string>();
  if (!keys.length) return existing;
  const rows = isPostgresDb(db)
    ? await runPgSelect(db,
        `SELECT bom_key, item_no, child_material, ref_des FROM rd_plm_bom_rows
         WHERE data_source = 'sap_live' AND bom_key = ANY($1::text[])
           AND ref_des IS NOT NULL AND btrim(ref_des) <> '' FOR UPDATE`,
        [keys], transaction)
    : await db.getCollection('rd_plm_bom_rows')!.model.findAll({
        attributes: ['bom_key', 'item_no', 'child_material', 'ref_des'],
        where: { data_source: 'sap_live', bom_key: keys },
        ...buildLockTxOpts(transaction),
      });
  for (const row of rows) {
    const { bom_key, item_no, child_material, ref_des } = toPlain(row);
    if (item_no != null && child_material != null && ref_des?.trim()) {
      existing.set(bomRowKey(bom_key, item_no, child_material), ref_des);
    }
  }
  return existing;
}

// ==================== Batch Sync Execution ====================

export async function syncSapPlmBatch(
  db: Database,
  rawInput: unknown,
  nowMs = Date.now(),
): Promise<SapPlmSyncBatchResponse> {
  // 1. Strict Zero-PII Guard BEFORE Zod parsing (skip phone regex on numeric SAP code fields only)
  const piiViolations = scanZeroPiiStrict(rawInput, {
    skipPhonePatternKeys: SAP_CODE_PHONE_SKIP_KEYS,
  });
  if (piiViolations.length > 0) {
    throw new SapPlmSyncError(
      'PII_DETECTED',
      422,
      'SAP 同步载荷包含禁止的敏感 PII 字段或格式（邮箱/手机/飞书ID/姓名键）',
      { violations: piiViolations.slice(0, 10) },
    );
  }

  // 2. Strict Zod validation
  const parsed = SapPlmSyncBatchInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new SapPlmSyncError('INVALID_SAP_SYNC_BATCH', 400, 'SAP 批量同步载荷格式校验失败', {
      issues: parsed.error.issues.slice(0, 10),
    });
  }

  const input: SapPlmSyncBatchInput = parsed.data;
  const nowDate = new Date(nowMs);
  const syncedAt = nowDate.toISOString();
  const usePg = isPostgresDb(db);

  if (input.mode === 'parts_batch') {
    const deduped = dedupeParts(input.items);
    if (deduped.length === 0) {
      return { ok: true, mode: 'parts_batch', syncRunId: input.syncRunId, upserted: 0, syncedAt };
    }

    await db.sequelize.transaction(async (transaction: unknown) => {
      await upsertSapPartsBatch(db, deduped, nowDate, usePg, transaction);
    });
    invalidatePartFacets(db);

    return {
      ok: true,
      mode: 'parts_batch',
      syncRunId: input.syncRunId,
      upserted: deduped.length,
      syncedAt,
    };
  }

  if (input.mode === 'bom_headers_batch') {
    const deduped = dedupeBomHeaders(input.items);
    if (deduped.length === 0) {
      return {
        ok: true,
        mode: 'bom_headers_batch',
        syncRunId: input.syncRunId,
        upserted: 0,
        updatedHasBom: 0,
        syncedAt,
      };
    }

    let updatedHasBom = 0;
    const materials = Array.from(new Set(deduped.map((h) => h.material)));

    await db.sequelize.transaction(async (transaction: unknown) => {
      if (usePg) {
        // Lookup existing part names/types for enrichment when missing
        const partLookupRows = await runPgSelect<{
          sap_code: string;
          name: string;
          product_type: string | null;
        }>(
          db,
          'SELECT sap_code, name, product_type FROM rd_plm_parts WHERE sap_code = ANY($1::text[])',
          [materials],
          transaction,
        );
        const partBySap = new Map(partLookupRows.map((r) => [r.sap_code, r]));

        for (const chunk of chunkArray(deduped, PG_CHUNK_SIZE)) {
          const params: unknown[] = [];
          const tuples: string[] = [];
          for (const h of chunk) {
            const pInfo = partBySap.get(h.material);
            const materialName = h.materialName?.trim() || pInfo?.name || h.material;
            const productType =
              h.productType?.trim().toUpperCase() || pInfo?.product_type || null;
            const baseIdx = params.length;
            params.push(
              h.bomKey,
              h.material,
              materialName,
              productType,
              h.plant,
              h.bomUsage,
              h.bomNo,
              h.bomVersionStatus?.trim() || 'Active',
              h.baseUnit?.trim() || 'EA',
              h.baseQty ?? 1,
              h.itemCount ?? 0,
              'sap_live',
              nowDate,
              nowDate,
              nowDate,
            );
            tuples.push(
              `($${baseIdx + 1}, $${baseIdx + 2}, $${baseIdx + 3}, $${baseIdx + 4}, $${baseIdx + 5}, $${baseIdx + 6}, $${baseIdx + 7}, $${baseIdx + 8}, $${baseIdx + 9}, $${baseIdx + 10}, $${baseIdx + 11}, $${baseIdx + 12}, $${baseIdx + 13}, $${baseIdx + 14}, $${baseIdx + 15})`,
            );
          }

          const sql = `
            INSERT INTO rd_plm_bom_headers (
              bom_key, material, material_name, product_type, plant, bom_usage, bom_no,
              bom_version_status, base_unit, base_qty, item_count, data_source, synced_at,
              "createdAt", "updatedAt"
            ) VALUES ${tuples.join(', ')}
            ON CONFLICT (bom_key) DO UPDATE SET
              material = EXCLUDED.material,
              material_name = EXCLUDED.material_name,
              product_type = COALESCE(EXCLUDED.product_type, rd_plm_bom_headers.product_type),
              plant = EXCLUDED.plant,
              bom_usage = EXCLUDED.bom_usage,
              bom_no = EXCLUDED.bom_no,
              bom_version_status = EXCLUDED.bom_version_status,
              base_unit = EXCLUDED.base_unit,
              base_qty = EXCLUDED.base_qty,
              item_count = EXCLUDED.item_count,
              data_source = 'sap_live',
              synced_at = EXCLUDED.synced_at,
              "updatedAt" = EXCLUDED."updatedAt"
          `;
          await db.sequelize.query(sql, { bind: params, transaction });
        }

        const updatedRows = await runPgSelect<{ sap_code: string }>(
          db,
          'UPDATE rd_plm_parts SET has_bom = true, "updatedAt" = $1 WHERE sap_code = ANY($2::text[]) RETURNING sap_code',
          [nowDate, materials],
          transaction,
        );
        updatedHasBom = updatedRows.length;
      } else {
        const headerModel = db.getCollection('rd_plm_bom_headers')!.model;
        const partModel = db.getCollection('rd_plm_parts')!.model;
        const txOpts = { transaction };

        const allParts = await partModel.findAll(txOpts);
        const partBySap = new Map<string, Record<string, any>>();
        for (const r of allParts) {
          const p = toPlain(r);
          partBySap.set(String(p.sap_code), p);
        }

        const existingHeaders = await headerModel.findAll(txOpts);
        const existingByKey = new Map<string, Record<string, any>>();
        for (const r of existingHeaders) {
          const h = toPlain(r);
          existingByKey.set(String(h.bom_key), h);
        }

        const toCreate: Array<Record<string, unknown>> = [];
        for (const h of deduped) {
          const pInfo = partBySap.get(h.material);
          const rowPayload = {
            bom_key: h.bomKey,
            material: h.material,
            material_name: h.materialName?.trim() || (pInfo?.name ? String(pInfo.name) : h.material),
            product_type:
              h.productType?.trim().toUpperCase() ||
              (pInfo?.product_type ? String(pInfo.product_type) : null),
            plant: h.plant,
            bom_usage: h.bomUsage,
            bom_no: h.bomNo,
            bom_version_status: h.bomVersionStatus?.trim() || 'Active',
            base_unit: h.baseUnit?.trim() || 'EA',
            base_qty: h.baseQty ?? 1,
            item_count: h.itemCount ?? 0,
            data_source: 'sap_live',
            synced_at: nowDate,
          };
          if (existingByKey.has(h.bomKey)) {
            await headerModel.update(rowPayload, { where: { bom_key: h.bomKey }, ...txOpts });
          } else {
            toCreate.push(rowPayload);
          }
        }
        if (toCreate.length > 0) {
          await headerModel.bulkCreate(toCreate, txOpts);
        }

        for (const mat of materials) {
          if (partBySap.has(mat)) {
            await partModel.update({ has_bom: true }, { where: { sap_code: mat }, ...txOpts });
            updatedHasBom++;
          }
        }
      }
    });
    invalidatePartFacets(db);

    return {
      ok: true,
      mode: 'bom_headers_batch',
      syncRunId: input.syncRunId,
      upserted: deduped.length,
      updatedHasBom,
      syncedAt,
    };
  }

  if (input.mode === 'bom_items_batch') {
    const keysToReplace = Array.from(
      new Set(
        input.replaceBomKeys !== undefined
          ? input.replaceBomKeys
          : input.items.map((item) => item.bomKey),
      ),
    );
    let deleted = 0;

    await db.sequelize.transaction(async (transaction: unknown) => {
      const itemBomKeys = Array.from(new Set(input.items.map(item => item.bomKey)));
      await lockBomKeys(db, [...keysToReplace, ...itemBomKeys], transaction);
      const existingRefDesMap = await loadBomRefDes(db, keysToReplace, transaction);
      const refDesFor = (item: SapPlmSyncBomRowItem) =>
        existingRefDesMap.get(bomRowKey(item.bomKey, item.itemNo ?? String(item.seq), item.childMaterial))
        ?? item.refDes ?? null;
      if (usePg) {
        if (keysToReplace.length > 0) {
          const delRes = await runPgSelect<{ id: number }>(
            db,
            `DELETE FROM rd_plm_bom_rows WHERE data_source = 'sap_live' AND bom_key = ANY($1::text[]) RETURNING id`,
            [keysToReplace],
            transaction,
          );
          deleted = delRes.length;
        }

        if (input.items.length > 0) {
          const headerRows = await runPgSelect<{ bom_key: string; material_name: string | null }>(
            db,
            'SELECT bom_key, material_name FROM rd_plm_bom_headers WHERE bom_key = ANY($1::text[])',
            [itemBomKeys],
            transaction,
          );
          const headerNameMap = new Map(headerRows.map((h) => [h.bom_key, h.material_name]));

          for (const chunk of chunkArray(input.items, PG_CHUNK_SIZE)) {
            const params: unknown[] = [];
            const tuples: string[] = [];
            for (const item of chunk) {
              const prodName = headerNameMap.get(item.bomKey) || item.parentMaterial;
              const baseIdx = params.length;
              params.push(
                item.parentMaterial,
                prodName,
                'SAP',
                'SAP',
                '',
                'SAP S/4HANA 实时同步',
                1,
                item.seq,
                item.childMaterial,
                item.qty,
                item.unit?.trim() || 'EA',
                'same',
                null,
                item.note ?? null,
                item.bomKey,
                item.parentMaterial,
                item.childMaterial,
                item.itemNo ?? String(item.seq),
                refDesFor(item),
                item.plant ?? '',
                'sap_live',
                nowDate,
                nowDate,
              );
              const placeholders = params.slice(baseIdx).map((_, i) => `$${baseIdx + i + 1}`);
              tuples.push(`(${placeholders.join(', ')})`);
            }
            const sql = `
              INSERT INTO rd_plm_bom_rows (
                product_id, product_name, base_rev, draft_rev, feishu_proj_id, sap_status,
                lvl, seq, sap_code, qty, unit, diff_type, diff_text, note,
                bom_key, parent_material, child_material, item_no, ref_des, plant, data_source,
                "createdAt", "updatedAt"
              ) VALUES ${tuples.join(', ')}
            `;
            await db.sequelize.query(sql, { bind: params, transaction });
          }
        }
      } else {
        const bomRowModel = db.getCollection('rd_plm_bom_rows')!.model;
        const headerModel = db.getCollection('rd_plm_bom_headers')!.model;
        const txOpts = { transaction };

        for (const bk of keysToReplace) {
          const removed = await bomRowModel.destroy({
            where: { bom_key: bk, data_source: 'sap_live' },
            ...txOpts,
          });
          deleted += Number(removed ?? 0);
        }

        const headers = await headerModel.findAll(txOpts);
        const headerNameMap = new Map<string, string>();
        for (const h of headers) {
          const plain = toPlain(h);
          headerNameMap.set(String(plain.bom_key), String(plain.material_name ?? plain.material));
        }

        const toInsert: Array<Record<string, unknown>> = input.items.map(
          (item: SapPlmSyncBomRowItem) => ({
            product_id: item.parentMaterial,
            product_name: headerNameMap.get(item.bomKey) ?? item.parentMaterial,
            base_rev: 'SAP',
            draft_rev: 'SAP',
            feishu_proj_id: '',
            sap_status: 'SAP S/4HANA 实时同步',
            lvl: 1,
            seq: item.seq,
            sap_code: item.childMaterial,
            qty: item.qty,
            unit: item.unit?.trim() || 'EA',
            diff_type: 'same',
            diff_text: null,
            note: item.note ?? null,
            bom_key: item.bomKey,
            parent_material: item.parentMaterial,
            child_material: item.childMaterial,
            item_no: item.itemNo ?? String(item.seq),
            ref_des: refDesFor(item),
            plant: item.plant ?? '',
            data_source: 'sap_live',
          }),
        );
        if (toInsert.length > 0) {
          await bomRowModel.bulkCreate(toInsert, txOpts);
        }
      }
    });
    invalidatePartFacets(db);

    return {
      ok: true,
      mode: 'bom_items_batch',
      syncRunId: input.syncRunId,
      upserted: input.items.length,
      deleted,
      syncedAt,
    };
  }

  // mode === 'finalize'
  let stats: SapPlmSyncStats = {
    totalParts: 0,
    sapLiveParts: 0,
    totalBomHeaders: 0,
    totalBomItems: 0,
  };

  await db.sequelize.transaction(async (transaction: unknown) => {
    if (usePg) {
      // Refresh has_bom across rd_plm_parts only for rows whose flag actually changed
      await db.sequelize.query(
        `UPDATE rd_plm_parts p
         SET has_bom = computed.next_has_bom,
             "updatedAt" = $1
         FROM (
           SELECT
             id,
             (
               EXISTS (SELECT 1 FROM rd_plm_bom_headers h WHERE h.material = p2.sap_code)
               OR EXISTS (SELECT 1 FROM rd_plm_bom_rows r WHERE COALESCE(r.data_source, 'seed') = 'seed' AND r.lvl = 0 AND r.sap_code = p2.sap_code)
             ) AS next_has_bom
           FROM rd_plm_parts p2
         ) computed
         WHERE p.id = computed.id
           AND p.has_bom IS DISTINCT FROM computed.next_has_bom`,
        { bind: [nowDate], transaction },
      );

      // Refresh item_count on rd_plm_bom_headers only where row count changed
      await db.sequelize.query(
        `UPDATE rd_plm_bom_headers h
         SET item_count = sub.cnt, "updatedAt" = $1
         FROM (
           SELECT bom_key, COUNT(*)::int AS cnt
           FROM rd_plm_bom_rows
           WHERE data_source = 'sap_live' AND bom_key IS NOT NULL
           GROUP BY bom_key
         ) sub
         WHERE h.bom_key = sub.bom_key
           AND h.item_count IS DISTINCT FROM sub.cnt`,
        { bind: [nowDate], transaction },
      );

      const [partStats, headerStats, itemStats] = await Promise.all([
        runPgSelect<{ total: number; sap_live: number }>(
          db,
          `SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE data_source = 'sap_live')::int AS sap_live FROM rd_plm_parts`,
          [],
          transaction,
        ),
        runPgSelect<{ total: number }>(
          db,
          `SELECT COUNT(*)::int AS total FROM rd_plm_bom_headers`,
          [],
          transaction,
        ),
        runPgSelect<{ total: number }>(
          db,
          `SELECT COUNT(*)::int AS total FROM rd_plm_bom_rows`,
          [],
          transaction,
        ),
      ]);

      stats = {
        totalParts: Number(partStats[0]?.total ?? 0),
        sapLiveParts: Number(partStats[0]?.sap_live ?? 0),
        totalBomHeaders: Number(headerStats[0]?.total ?? 0),
        totalBomItems: Number(itemStats[0]?.total ?? 0),
      };
    } else {
      const partModel = db.getCollection('rd_plm_parts')!.model;
      const headerModel = db.getCollection('rd_plm_bom_headers')!.model;
      const bomRowModel = db.getCollection('rd_plm_bom_rows')!.model;
      const txOpts = { transaction };

      const [allParts, allHeaders, allBomRows] = await Promise.all([
        partModel.findAll(txOpts),
        headerModel.findAll(txOpts),
        bomRowModel.findAll(txOpts),
      ]);

      const materialsWithBom = new Set<string>();
      const rowCountByBomKey = new Map<string, number>();

      for (const h of allHeaders) {
        const plain = toPlain(h);
        if (plain.material) materialsWithBom.add(String(plain.material));
      }
      for (const r of allBomRows) {
        const plain = toPlain(r);
        if ((plain.data_source ?? 'seed') === 'seed' && Number(plain.lvl) === 0 && plain.sap_code) {
          materialsWithBom.add(String(plain.sap_code));
        }
        if (plain.data_source === 'sap_live' && plain.bom_key) {
          const bk = String(plain.bom_key);
          rowCountByBomKey.set(bk, (rowCountByBomKey.get(bk) ?? 0) + 1);
        }
      }

      for (const h of allHeaders) {
        const plain = toPlain(h);
        const bk = String(plain.bom_key);
        const actualCount = rowCountByBomKey.get(bk);
        if (actualCount !== undefined && actualCount !== Number(plain.item_count ?? 0)) {
          await headerModel.update({ item_count: actualCount }, { where: { bom_key: bk }, ...txOpts });
        }
      }

      let sapLiveParts = 0;
      for (const p of allParts) {
        const plain = toPlain(p);
        const sapCode = String(plain.sap_code);
        if (plain.data_source === 'sap_live') sapLiveParts++;
        const nextHasBom = materialsWithBom.has(sapCode);
        if (Boolean(plain.has_bom) !== nextHasBom) {
          await partModel.update({ has_bom: nextHasBom }, { where: { sap_code: sapCode }, ...txOpts });
        }
      }

      stats = {
        totalParts: allParts.length,
        sapLiveParts,
        totalBomHeaders: allHeaders.length,
        totalBomItems: allBomRows.length,
      };
    }

    // Record zero-PII sync summary in rd_plm_sap_jobs
    const sapJobModel = db.getCollection('rd_plm_sap_jobs')?.model;
    if (sapJobModel) {
      const jobNo = `sapsync_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
      await sapJobModel.create(
        {
          job_no: jobNo,
          target_type: 'part',
          target_id: input.syncRunId.slice(0, 64),
          target_label: `SAP S/4HANA 只读全量同步 (${input.syncRunId.slice(0, 24)})`,
          mode: 'queue',
          status: 'synced',
          passed: true,
          checks_json: [],
          requested_by: 'SAP S/4HANA Sync',
          requested_at: nowDate,
          completed_at: nowDate,
          sap_doc_no: input.syncRunId.slice(0, 64),
          message: `同步完成：物料 ${stats.sapLiveParts}/${stats.totalParts}，BOM 抬头 ${stats.totalBomHeaders}，BOM 明细 ${stats.totalBomItems}`,
        },
        { transaction },
      );
    }
  });
  invalidatePartFacets(db);

  return {
    ok: true,
    mode: 'finalize',
    syncRunId: input.syncRunId,
    stats,
    syncedAt,
  };
}
