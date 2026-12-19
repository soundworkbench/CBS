import { invalidatePartFacets } from '../plm/parts-facet-cache';
import { randomUUID } from 'node:crypto';
import type { Database } from '@nocobase/database';
import {
  hasFormulaInjectionPrefix,
  MAX_BULK_ENRICH_ROWS,
  PLM_ENGINEERING_WHITELIST_FIELDS,
  type BulkEnrichRequest,
  type BulkEnrichResult,
  type BulkEnrichRowError,
  type BulkEnrichRowPreview,
  type PartAuditDiffEntry,
  type PartEngineeringPatch,
  type PlmEngineeringFieldKey,
} from '../../shared/part-master/index.js';
import { scanMeegleSyncPii } from '../pii-guard.js';
import { isPostgresDb, runPgSelect } from '../sap-plm-service.js';
import {
  assertAuthorizedPartMasterEditor,
  BulkEnrichEnvelopeSchema,
  computeEngineeringDiff,
  findFinancialPriceViolation,
  findFormulaInjectionField,
  findSapLockedKeys,
  insertAuditLogRecord,
  normalizeComplianceTagsInput,
  PartEngineeringPatchSchema,
  PartMasterServiceError,
  pgUpdatePartEngineeringCas,
  PII_PHONE_SKIP_KEYS,
  toPlain,
  WHITELIST_FIELD_SET,
  type PartMasterActor,
} from './part-enrichment-validators.js';

interface ParsedBulkRow {
  orderIndex: number;
  rowIndex: number;
  sap_code: string;
  patch: PartEngineeringPatch;
}

export function validateBulkRow(
  rawRow: Record<string, unknown>,
  orderIndex: number,
): { ok: true; parsed: ParsedBulkRow } | { ok: false; error: BulkEnrichRowError } {
  const fallbackIndex = orderIndex + 1;
  const rowIndex =
    typeof rawRow.rowIndex === 'number' && Number.isInteger(rawRow.rowIndex) && rawRow.rowIndex > 0
      ? rawRow.rowIndex
      : fallbackIndex;

  const rawSap =
    typeof rawRow.sap_code === 'string' ? rawRow.sap_code : String(rawRow.sap_code ?? '');
  const sapCode = rawSap.trim();
  if (!sapCode) {
    return {
      ok: false,
      error: {
        rowIndex,
        sap_code: '',
        code: 'MISSING_SAP_CODE',
        field: 'sap_code',
        message: `第 ${rowIndex} 行缺少 SAP 料号 (sap_code)`,
      },
    };
  }
  if (hasFormulaInjectionPrefix(rawSap) || hasFormulaInjectionPrefix(sapCode)) {
    return {
      ok: false,
      error: {
        rowIndex,
        sap_code: sapCode,
        code: 'FORMULA_INJECTION_BLOCKED',
        field: 'sap_code',
        message: `第 ${rowIndex} 行料号包含禁止的公式前缀字符`,
      },
    };
  }

  // 1. Strictly reject SAP locked fields (other than sap_code lookup key)
  const forbiddenSapKeys = findSapLockedKeys(rawRow, { allowSapCodeIdentifier: true });
  if (forbiddenSapKeys.length > 0) {
    return {
      ok: false,
      error: {
        rowIndex,
        sap_code: sapCode,
        code: 'SAP_LOCKED_FIELD_FORBIDDEN',
        field: forbiddenSapKeys[0],
        message: `第 ${rowIndex} 行试图修改 SAP 锁定字段：${forbiddenSapKeys.join(', ')}`,
      },
    };
  }

  // 2. Reject unknown non-whitelisted fields
  const unknownKeys = Object.keys(rawRow).filter(
    (k) => k !== 'sap_code' && k !== 'rowIndex' && !WHITELIST_FIELD_SET.has(k),
  );
  if (unknownKeys.length > 0) {
    return {
      ok: false,
      error: {
        rowIndex,
        sap_code: sapCode,
        code: 'UNKNOWN_FIELD_FORBIDDEN',
        field: unknownKeys[0],
        message: `第 ${rowIndex} 行包含非工程白名单字段：${unknownKeys.join(', ')}`,
      },
    };
  }

  // 3. Phase 1 formula check on raw string values BEFORE trimming/normalization
  for (const field of PLM_ENGINEERING_WHITELIST_FIELDS) {
    if (!(field in rawRow) || rawRow[field] === undefined || rawRow[field] === null) continue;
    const hit = findFormulaInjectionField(rawRow[field], field);
    if (hit) {
      return {
        ok: false,
        error: {
          rowIndex,
          sap_code: sapCode,
          code: 'FORMULA_INJECTION_BLOCKED',
          field: hit.field,
          message: `第 ${rowIndex} 行字段 ${hit.field} 包含禁止的公式前缀字符（防公式注入拦截）`,
        },
      };
    }
  }

  // 4. Normalize candidate patch (including comma/semicolon-delimited compliance_tags_json)
  const candidate: Record<string, unknown> = {};
  for (const field of PLM_ENGINEERING_WHITELIST_FIELDS) {
    if (!(field in rawRow) || rawRow[field] === undefined) continue;
    const val = rawRow[field];
    if (field === 'compliance_tags_json') {
      const normTags = normalizeComplianceTagsInput(val);
      if (normTags && !Array.isArray(normTags)) {
        return {
          ok: false,
          error: {
            rowIndex,
            sap_code: sapCode,
            code: 'INVALID_FIELD_VALUE',
            field,
            message: `第 ${rowIndex} 行 ${normTags.error}`,
          },
        };
      }
      if (normTags !== undefined) {
        candidate.compliance_tags_json = normTags;
      }
      continue;
    }
    if (val === '' && (field === 'eng_category' || field === 'preferred_grade')) {
      continue;
    }
    candidate[field] = val;
  }

  // 5. Strict Zod validation
  const zodRes = PartEngineeringPatchSchema.safeParse(candidate);
  if (!zodRes.success) {
    const firstIssue = zodRes.error.issues[0];
    const fieldName = firstIssue?.path?.join('.') || undefined;
    return {
      ok: false,
      error: {
        rowIndex,
        sap_code: sapCode,
        code: 'INVALID_FIELD_VALUE',
        field: fieldName,
        message: `第 ${rowIndex} 行字段校验失败${fieldName ? ` (${fieldName})` : ''}：${firstIssue?.message ?? '格式无效'}`,
      },
    };
  }

  // 6. Phase 2 formula check AFTER `.trim()` and `compliance_tags_json` splitting (blocks " =CMD()" & "RoHS,=CMD()")
  const postNormFormulaHit = findFormulaInjectionField(zodRes.data);
  if (postNormFormulaHit) {
    return {
      ok: false,
      error: {
        rowIndex,
        sap_code: sapCode,
        code: 'FORMULA_INJECTION_BLOCKED',
        field: postNormFormulaHit.field,
        message: `第 ${rowIndex} 行字段 ${postNormFormulaHit.field} 规范化后包含禁止的公式前缀字符（防公式注入拦截）`,
      },
    };
  }

  // 7. Zero-PII check
  const piiHits = scanMeegleSyncPii(zodRes.data, { skipPhonePatternKeys: PII_PHONE_SKIP_KEYS });
  if (piiHits.length > 0) {
    return {
      ok: false,
      error: {
        rowIndex,
        sap_code: sapCode,
        code: 'PII_DETECTED',
        field: piiHits[0]?.path,
        message: `第 ${rowIndex} 行检测到禁止的个人敏感信息（${piiHits[0]?.detail ?? 'PII'}）`,
      },
    };
  }

  // 8. Financial price/cost text check
  const priceHit = findFinancialPriceViolation(zodRes.data);
  if (priceHit) {
    return {
      ok: false,
      error: {
        rowIndex,
        sap_code: sapCode,
        code: 'FINANCIAL_PRICE_FORBIDDEN',
        field: priceHit.field,
        message: `第 ${rowIndex} 行字段 ${priceHit.field} ${priceHit.detail}`,
      },
    };
  }

  return {
    ok: true,
    parsed: {
      orderIndex,
      rowIndex,
      sap_code: sapCode,
      patch: zodRes.data,
    },
  };
}

/**
 * Bulk engineering master enrichment from CSV/TSV/JSON parsed rows.
 * - Requires authenticated R&D role (401/403) with sanitized non-PII audit actor name.
 * - Hard batch cap: 1,000 rows per request.
 * - Matches exact `sap_code`, blocks SAP locked fields & two-phase formula injection,
 *   supports `dryRun: true` pre-flight check with zero DB mutations.
 * - Sorts `sap_code` lexicographically before acquiring `SELECT ... FOR UPDATE` locks
 *   in a single transaction to eliminate AB-BA deadlocks, and syncs counters/previews with
 *   actual transactional mutations.
 */
export async function bulkEnrichPartsFromRows(
  db: Database,
  rawRequest: BulkEnrichRequest | unknown,
  actor: PartMasterActor,
  nowMs = Date.now(),
): Promise<BulkEnrichResult> {
  const authActor = assertAuthorizedPartMasterEditor(actor);

  if (!rawRequest || typeof rawRequest !== 'object' || Array.isArray(rawRequest)) {
    throw new PartMasterServiceError('INVALID_BULK_REQUEST', 400, '批量导入请求体必须为对象');
  }

  const rawRows = (rawRequest as Record<string, unknown>).rows;
  if (Array.isArray(rawRows) && rawRows.length > MAX_BULK_ENRICH_ROWS) {
    throw new PartMasterServiceError(
      'BULK_LIMIT_EXCEEDED',
      400,
      `单批导入上限为 ${MAX_BULK_ENRICH_ROWS} 行，当前提交 ${rawRows.length} 行，请拆分后导入`,
      { maxRows: MAX_BULK_ENRICH_ROWS, receivedRows: rawRows.length },
    );
  }

  const parsedEnvelope = BulkEnrichEnvelopeSchema.safeParse(rawRequest);
  if (!parsedEnvelope.success) {
    throw new PartMasterServiceError(
      'INVALID_BULK_REQUEST',
      400,
      '批量工程属性导入请求格式校验失败',
      { issues: parsedEnvelope.error.issues.slice(0, 10) },
    );
  }

  const { rows, dryRun, source, reason } = parsedEnvelope.data;
  const nowDate = new Date(nowMs);
  const nowIso = nowDate.toISOString();
  const batchId = `BULK-${nowIso.slice(0, 10).replace(/-/g, '')}-${randomUUID().slice(0, 8).toUpperCase()}`;

  const errors: BulkEnrichRowError[] = [];
  const validRows: ParsedBulkRow[] = [];
  const seenSaps = new Set<string>();
  const previews: BulkEnrichRowPreview[] = new Array(rows.length);

  for (let i = 0; i < rows.length; i++) {
    const rawRow = rows[i] ?? {};
    const validated = validateBulkRow(rawRow, i);
    if (!validated.ok) {
      errors.push(validated.error);
      previews[i] = {
        rowIndex: validated.error.rowIndex,
        sap_code: validated.error.sap_code,
        name: '',
        status: 'error',
        changedFields: [],
        diff: [],
        error: validated.error.message,
      };
      continue;
    }

    if (seenSaps.has(validated.parsed.sap_code)) {
      const dupErr: BulkEnrichRowError = {
        rowIndex: validated.parsed.rowIndex,
        sap_code: validated.parsed.sap_code,
        code: 'DUPLICATE_SAP_CODE_IN_BATCH',
        field: 'sap_code',
        message: `第 ${validated.parsed.rowIndex} 行料号 ${validated.parsed.sap_code} 在同一批次中重复出现`,
      };
      errors.push(dupErr);
      previews[i] = {
        rowIndex: dupErr.rowIndex,
        sap_code: dupErr.sap_code,
        name: '',
        status: 'error',
        changedFields: [],
        diff: [],
        error: dupErr.message,
      };
      continue;
    }

    seenSaps.add(validated.parsed.sap_code);
    validRows.push(validated.parsed);
  }

  // Batch lookup existing parts by exact sap_code
  const candidateSaps = validRows.map((r) => r.sap_code);
  const existingBySap = new Map<string, Record<string, any>>();
  const usePg = isPostgresDb(db);

  if (candidateSaps.length > 0) {
    if (usePg) {
      const foundRows = await runPgSelect(
        db,
        'SELECT * FROM rd_plm_parts WHERE sap_code = ANY($1::text[])',
        [candidateSaps],
      );
      for (const r of foundRows) {
        existingBySap.set(String(r.sap_code), r);
      }
    } else {
      const partModel = db.getCollection('rd_plm_parts')?.model;
      const allParts = partModel ? await partModel.findAll() : [];
      const wanted = new Set(candidateSaps);
      for (const r of allParts) {
        const plain = toPlain(r);
        if (wanted.has(String(plain.sap_code))) {
          existingBySap.set(String(plain.sap_code), plain);
        }
      }
    }
  }

  interface ExecutableMutation {
    row: ParsedBulkRow;
    updateColumns: Record<string, unknown>;
    before: Record<string, unknown>;
    after: Record<string, unknown>;
    diff: PartAuditDiffEntry[];
    changedFields: PlmEngineeringFieldKey[];
  }

  const mutations: ExecutableMutation[] = [];

  for (const valid of validRows) {
    const existing = existingBySap.get(valid.sap_code);
    if (!existing) {
      previews[valid.orderIndex] = {
        rowIndex: valid.rowIndex,
        sap_code: valid.sap_code,
        name: '',
        status: 'not_found',
        changedFields: [],
        diff: [],
        error: `SAP 料号 ${valid.sap_code} 不存在`,
      };
      continue;
    }

    const computed = computeEngineeringDiff(existing, valid.patch);
    if (computed.changedFields.length === 0) {
      previews[valid.orderIndex] = {
        rowIndex: valid.rowIndex,
        sap_code: valid.sap_code,
        name: String(existing.name ?? ''),
        status: 'unchanged',
        changedFields: [],
        diff: [],
      };
      continue;
    }

    mutations.push({ row: valid, ...computed });
    previews[valid.orderIndex] = {
      rowIndex: valid.rowIndex,
      sap_code: valid.sap_code,
      name: String(existing.name ?? ''),
      status: 'matched',
      changedFields: computed.changedFields,
      diff: computed.diff,
    };
  }

  let updatedCount = 0;
  let auditedCount = 0;

  if (!dryRun && mutations.length > 0) {
    // Deterministic lexicographical lock order on sap_code eliminates Postgres AB-BA deadlocks (40P01)
    const sortedMutations = [...mutations].sort((a, b) =>
      a.row.sap_code.localeCompare(b.row.sap_code),
    );

    await db.sequelize.transaction(async (transaction: unknown) => {
      for (const mut of sortedMutations) {
        let currentRow: Record<string, any> | null = null;
        if (usePg) {
          const lockedRows = await runPgSelect(
            db,
            'SELECT * FROM rd_plm_parts WHERE sap_code = $1 FOR UPDATE',
            [mut.row.sap_code],
            transaction,
          );
          currentRow = lockedRows[0] ?? null;
        } else {
          const partModel = db.getCollection('rd_plm_parts')!.model;
          const found = await partModel.findOne({
            where: { sap_code: mut.row.sap_code },
            transaction,
          });
          currentRow = found ? toPlain(found) : null;
        }

        if (!currentRow) {
          previews[mut.row.orderIndex] = {
            rowIndex: mut.row.rowIndex,
            sap_code: mut.row.sap_code,
            name: '',
            status: 'not_found',
            changedFields: [],
            diff: [],
            error: `SAP 料号 ${mut.row.sap_code} 不存在`,
          };
          continue;
        }

        const recomputed = computeEngineeringDiff(currentRow, mut.row.patch);
        if (recomputed.changedFields.length === 0) {
          previews[mut.row.orderIndex] = {
            rowIndex: mut.row.rowIndex,
            sap_code: mut.row.sap_code,
            name: String(currentRow.name ?? ''),
            status: 'unchanged',
            changedFields: [],
            diff: [],
          };
          continue;
        }

        const rawVer = Number(currentRow.eng_lock_version);
        const currentVersion = Number.isInteger(rawVer) && rawVer >= 1 ? rawVer : 1;
        const nextVersion = currentVersion + 1;

        if (usePg) {
          const updated = await pgUpdatePartEngineeringCas(
            db,
            mut.row.sap_code,
            currentVersion,
            nextVersion,
            recomputed.updateColumns,
            nowDate,
            transaction,
          );
          if (!updated) {
            throw new PartMasterServiceError(
              'OPTIMISTIC_LOCK_CONFLICT',
              409,
              `批量落库时料号 ${mut.row.sap_code} 发生并发冲突，整批事务已回滚`,
              { sap_code: mut.row.sap_code, batchId },
            );
          }
        } else {
          const partModel = db.getCollection('rd_plm_parts')!.model;
          const whereClause: Record<string, unknown> = { sap_code: mut.row.sap_code };
          if (currentRow.eng_lock_version !== undefined && currentRow.eng_lock_version !== null) {
            whereClause.eng_lock_version = currentVersion;
          }
          const updateResult = await partModel.update(
            {
              ...recomputed.updateColumns,
              eng_lock_version: nextVersion,
            },
            { where: whereClause, transaction },
          );
          const affected = Array.isArray(updateResult)
            ? Number(updateResult[0] ?? 0)
            : Number(updateResult ?? 0);
          if (affected < 1) {
            throw new PartMasterServiceError(
              'OPTIMISTIC_LOCK_CONFLICT',
              409,
              `批量落库时料号 ${mut.row.sap_code} 发生并发冲突，整批事务已回滚`,
              { sap_code: mut.row.sap_code, batchId },
            );
          }
        }

        await insertAuditLogRecord(
          db,
          {
            sap_code: mut.row.sap_code,
            source,
            actor_user_id: authActor.userId,
            actor_name: authActor.name,
            before_json: recomputed.before,
            after_json: recomputed.after,
            diff_json: recomputed.diff,
            changed_fields_json: recomputed.changedFields,
            lock_version_before: currentVersion,
            lock_version_after: nextVersion,
            batch_id: batchId,
            reason: reason?.trim() || `批量富化导入 (${batchId})`,
            changed_at: nowIso,
          },
          nowDate,
          transaction,
        );

        previews[mut.row.orderIndex] = {
          rowIndex: mut.row.rowIndex,
          sap_code: mut.row.sap_code,
          name: String(currentRow.name ?? ''),
          status: 'matched',
          changedFields: recomputed.changedFields,
          diff: recomputed.diff,
        };
        updatedCount += 1;
        auditedCount += 1;
      }
    });
  }

  if (updatedCount) invalidatePartFacets(db);

  // Derive final summary counts directly from canonical previews so dryRun & commit never drift
  let matchedCount = 0;
  let unchangedCount = 0;
  const notFoundCodes: string[] = [];
  for (const p of previews) {
    if (!p) continue;
    if (p.status === 'matched') matchedCount += 1;
    else if (p.status === 'unchanged') unchangedCount += 1;
    else if (p.status === 'not_found') notFoundCodes.push(p.sap_code);
  }

  return {
    ok: true,
    dryRun,
    batchId,
    totalRows: rows.length,
    matchedCount,
    updatedCount,
    unchangedCount,
    notFoundCodes,
    errorCount: errors.length,
    errors,
    previews,
    auditedCount,
  };
}
