import type { Database } from '@nocobase/database';
import { z } from 'zod';
import {
  CATEGORY_CODE_REGEX,
  type BatchAutoParseInput,
  type BatchAutoParseResponse,
  type BatchAutoParseSample,
} from '../../shared/parametric-lib/index';
import { isPostgresDb } from '../sap-plm-service';
import {
  assertParametricBatchAuthorized,
  buildLockTxOpts,
  buildTxOpts,
  isUniqueConstraintError,
  ParametricLibError,
  runInTransaction,
  sanitizeParametricActorName,
  toPlain,
  type ParametricLibActor,
} from './errors';
import {
  getPartParamsModel,
  mapPartParamRow,
} from './parametric-service';
import { getCategoryRegistry } from '../plm/category-registry';
import { invalidatePartFacets } from '../plm/parts-facet-cache';
import { parseSapPartText } from './sap-part-auto-parser';

export const MAX_BATCH_PARSE_LIMIT = 2000;

let batchAutoParseInFlight = false;

export function __resetBatchAutoParseFlightLockForTests(): void {
  batchAutoParseInFlight = false;
}

const BatchAutoParseSchema = z.object({
  mode: z.enum(['dry_run', 'apply']).optional().default('dry_run'),
  limit: z.coerce.number().int().min(1).max(MAX_BATCH_PARSE_LIMIT).optional().default(200),
  offset: z.coerce.number().int().min(0).max(1000000).optional().default(0),
  sap_codes: z.array(z.string().trim().min(1).max(80)).max(MAX_BATCH_PARSE_LIMIT).optional(),
  category_filter: z.string().trim().regex(CATEGORY_CODE_REGEX).optional(),
});

const PG_INSERT_CONFLICT_IGNORE_SQL = `INSERT INTO "rd_plm_part_params" (
  "sap_code",
  "category_code",
  "param_key",
  "raw_display_value",
  "numeric_base_value",
  "unit",
  "source",
  "confidence",
  "lock_version",
  "updated_by_name",
  "created_at",
  "updated_at",
  "createdAt",
  "updatedAt"
) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 1, $9, $10, $10, $10, $10)
ON CONFLICT ("sap_code", "param_key") DO NOTHING
RETURNING "id"`;

function extractAffectedCount(updateResult: unknown): number {
  const raw = Array.isArray(updateResult) ? Number(updateResult[0] ?? 0) : Number(updateResult ?? 0);
  return Number.isFinite(raw) ? raw : 0;
}

export async function batchAutoParseSapParts(
  db: Database,
  rawInput: unknown,
  actor: ParametricLibActor,
): Promise<BatchAutoParseResponse> {
  assertParametricBatchAuthorized(actor, '批量自动解析 SAP 物料参数');

  const parsed = BatchAutoParseSchema.safeParse(rawInput ?? {});
  if (!parsed.success) {
    throw new ParametricLibError(
      'VALIDATION_ERROR',
      400,
      parsed.error.issues[0]?.message ?? '批量自动解析参数非法（单批上限 2000 条）',
      { issues: parsed.error.issues },
    );
  }
  const input: Required<Pick<BatchAutoParseInput, 'mode' | 'limit' | 'offset'>> & BatchAutoParseInput =
    parsed.data;

  if (batchAutoParseInFlight) {
    throw new ParametricLibError(
      'BATCH_PARSE_IN_PROGRESS',
      409,
      '已有批量 SAP 参数解析任务正在执行中，请等待当前批次完成后再试',
    );
  }

  batchAutoParseInFlight = true;
  try {
    const registry = await getCategoryRegistry(db);
    const partsCol = db.getCollection('rd_plm_parts');
    if (!partsCol?.model) {
      throw new ParametricLibError('COLLECTION_MISSING', 500, '数据表 rd_plm_parts 尚未注册');
    }
    const paramModel = getPartParamsModel(db);
    const safeActorName = sanitizeParametricActorName('', actor.userId, actor.roles);
    const usePgAtomicInsert =
      isPostgresDb(db) && Boolean(db.sequelize && typeof db.sequelize.query === 'function');

    // Push filter, sort, and pagination (limit + 1 probe) directly down to DB
    const queryWhere: Record<string, unknown> = {};
    if (input.sap_codes && input.sap_codes.length > 0) {
      queryWhere.sap_code = input.sap_codes;
    }
    const fetchedRows = await partsCol.model.findAll({
      ...(Object.keys(queryWhere).length > 0 ? { where: queryWhere } : {}),
      order: [['id', 'ASC']],
      limit: input.limit + 1,
      offset: input.offset,
    });
    const plainFetched = fetchedRows.map(toPlain);
    const hasMore = plainFetched.length > input.limit;
    const batchSlice = hasMore ? plainFetched.slice(0, input.limit) : plainFetched;

    let matchedParts = 0;
    let unmatchedParts = 0;
    let createdParams = 0;
    let updatedParams = 0;
    let skippedManual = 0;
    const categoryBreakdown: Record<string, number> = {};
    const samples: BatchAutoParseSample[] = [];

    for (const part of batchSlice) {
      const sapCode = String(part.sap_code ?? '').trim();
      const name = String(part.name ?? '').trim();
      const spec = String(part.spec ?? '').trim();
      if (!sapCode || !name) {
        unmatchedParts += 1;
        continue;
      }

      const res = parseSapPartText({ sap_code: sapCode, name, spec }, registry);
      if (!res.category_code || res.params.length === 0) {
        unmatchedParts += 1;
        continue;
      }
      if (input.category_filter && res.category_code !== input.category_filter) {
        continue;
      }

      matchedParts += 1;
      categoryBreakdown[res.category_code] = (categoryBreakdown[res.category_code] ?? 0) + 1;
      const skippedKeysForPart: string[] = [];

      if (input.mode === 'apply') {
        if (usePgAtomicInsert) {
          // Single PG transaction using atomic `ON CONFLICT DO NOTHING RETURNING id`
          // so concurrent manual inserts NEVER trigger 23505 / 25P02 transaction abort.
          const partDelta = await runInTransaction(db, async (tx) => {
            const existingRows = await paramModel.findAll({
              where: { sap_code: sapCode },
              ...buildLockTxOpts(tx),
            });
            const existingByKey = new Map(
              existingRows.map(mapPartParamRow).map((r) => [r.param_key, r]),
            );
            const now = new Date();
            let partCreated = 0;
            let partUpdated = 0;
            let partSkipped = 0;
            const partSkippedKeys: string[] = [];

            for (const item of res.params) {
              const existing = existingByKey.get(item.param_key);
              if (existing) {
                if (existing.source === 'manual') {
                  partSkipped += 1;
                  partSkippedKeys.push(item.param_key);
                  continue;
                }
                const updateRes = await paramModel.update(
                  {
                    category_code: res.category_code,
                    raw_display_value: item.raw_display_value,
                    numeric_base_value: item.numeric_base_value,
                    unit: item.unit,
                    source: 'auto_parsed',
                    confidence: item.confidence,
                    lock_version: existing.lock_version + 1,
                    updated_by_name: safeActorName,
                    updated_at: now,
                  },
                  {
                    where: {
                      id: existing.id,
                      lock_version: existing.lock_version,
                      source: existing.source,
                    },
                    ...buildTxOpts(tx),
                  },
                );
                if (extractAffectedCount(updateRes) >= 1) {
                  partUpdated += 1;
                } else {
                  partSkipped += 1;
                  partSkippedKeys.push(item.param_key);
                }
              } else {
                const [inserted] = (await db.sequelize.query(PG_INSERT_CONFLICT_IGNORE_SQL, {
                  bind: [
                    sapCode,
                    res.category_code,
                    item.param_key,
                    item.raw_display_value,
                    item.numeric_base_value,
                    item.unit,
                    'auto_parsed',
                    item.confidence,
                    safeActorName,
                    now,
                  ],
                  transaction: tx as any,
                })) as [Array<{ id?: number }>, unknown];
                if (Array.isArray(inserted) && inserted.length >= 1) {
                  partCreated += 1;
                } else {
                  partSkipped += 1;
                  partSkippedKeys.push(item.param_key);
                }
              }
            }
            return { partCreated, partUpdated, partSkipped, partSkippedKeys };
          });

          // Only accumulate counters AFTER the transaction has committed cleanly
          createdParams += partDelta.partCreated;
          updatedParams += partDelta.partUpdated;
          skippedManual += partDelta.partSkipped;
          skippedKeysForPart.push(...partDelta.partSkippedKeys);
        } else {
          // Non-PG fallback: isolate each parameter write in its own transaction so a 23505
          // unique conflict on one item can never roll back or abort sibling parameter inserts.
          for (const item of res.params) {
            try {
              const itemOutcome = await runInTransaction(db, async (tx) => {
                const existingRow = await paramModel.findOne({
                  where: { sap_code: sapCode, param_key: item.param_key },
                  ...buildLockTxOpts(tx),
                });
                const existing = existingRow ? mapPartParamRow(existingRow) : null;
                const now = new Date();

                if (existing) {
                  if (existing.source === 'manual') return 'skipped' as const;
                  const updateRes = await paramModel.update(
                    {
                      category_code: res.category_code,
                      raw_display_value: item.raw_display_value,
                      numeric_base_value: item.numeric_base_value,
                      unit: item.unit,
                      source: 'auto_parsed',
                      confidence: item.confidence,
                      lock_version: existing.lock_version + 1,
                      updated_by_name: safeActorName,
                      updated_at: now,
                    },
                    {
                      where: {
                        id: existing.id,
                        lock_version: existing.lock_version,
                        source: existing.source,
                      },
                      ...buildTxOpts(tx),
                    },
                  );
                  return extractAffectedCount(updateRes) >= 1
                    ? ('updated' as const)
                    : ('skipped' as const);
                }

                await paramModel.create(
                  {
                    sap_code: sapCode,
                    category_code: res.category_code,
                    param_key: item.param_key,
                    raw_display_value: item.raw_display_value,
                    numeric_base_value: item.numeric_base_value,
                    unit: item.unit,
                    source: 'auto_parsed',
                    confidence: item.confidence,
                    lock_version: 1,
                    updated_by_name: safeActorName,
                    created_at: now,
                    updated_at: now,
                  },
                  buildTxOpts(tx),
                );
                return 'created' as const;
              });

              if (itemOutcome === 'created') createdParams += 1;
              else if (itemOutcome === 'updated') updatedParams += 1;
              else {
                skippedManual += 1;
                skippedKeysForPart.push(item.param_key);
              }
            } catch (err) {
              if (isUniqueConstraintError(err)) {
                skippedManual += 1;
                skippedKeysForPart.push(item.param_key);
              } else {
                throw err;
              }
            }
          }
        }
      } else {
        const existingRows = (await paramModel.findAll({ where: { sap_code: sapCode } })).map(
          mapPartParamRow,
        );
        const existingByKey = new Map(existingRows.map((r) => [r.param_key, r]));
        for (const item of res.params) {
          const existing = existingByKey.get(item.param_key);
          if (existing?.source === 'manual') {
            skippedManual += 1;
            skippedKeysForPart.push(item.param_key);
          } else if (existing) {
            updatedParams += 1;
          } else {
            createdParams += 1;
          }
        }
      }

      if (samples.length < 20) {
        samples.push({
          sap_code: sapCode,
          name,
          category_code: res.category_code,
          mfr: res.mfr,
          mpn: res.mpn,
          parsed_param_count: res.params.length,
          skipped_manual_keys: skippedKeysForPart,
          confidence: res.confidence,
        });
      }
    }

    return {
      mode: input.mode,
      scanned_count: batchSlice.length,
      matched_parts_count: matchedParts,
      unmatched_parts_count: unmatchedParts,
      created_params_count: createdParams,
      updated_params_count: updatedParams,
      skipped_manual_count: skippedManual,
      has_more: hasMore,
      next_offset: input.offset + batchSlice.length,
      category_breakdown: categoryBreakdown,
      samples,
    };
  } finally {
    if (input.mode === 'apply') invalidatePartFacets(db);
    batchAutoParseInFlight = false;
  }
}
