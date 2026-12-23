import type { Database } from '@nocobase/database';
import type {
  ListPartAuditLogsResponse,
  PartMasterEnrichedRecord,
  UpdatePartEngineeringResult,
} from '../../shared/part-master/index.js';
import { scanMeegleSyncPii } from '../pii-guard.js';
import { isPostgresDb, runPgSelect } from '../sap-plm-service.js';
import {
  assertAuthorizedPartMasterEditor,
  computeEngineeringDiff,
  findFinancialPriceViolation,
  findFormulaInjectionField,
  findSapLockedKeys,
  insertAuditLogRecord,
  mapAuditRow,
  mapRowToPartMasterEnriched,
  PartMasterServiceError,
  pgUpdatePartEngineeringCas,
  PII_PHONE_SKIP_KEYS,
  toPlain,
  UpdatePartEngineeringInputSchema,
  type PartMasterActor,
} from './part-enrichment-validators.js';

export {
  assertAuthorizedPartMasterEditor,
  mapRowToPartMasterEnriched,
  PartMasterServiceError,
  sanitizeAuditActorName,
  UpdatePartEngineeringInputSchema,
  type PartMasterActor,
} from './part-enrichment-validators.js';

export { bulkEnrichPartsFromRows } from './part-bulk-enrich-service.js';

// ==================== Single-Part Read, Update & Audit Services ====================

export async function getPartMasterEnriched(
  db: Database,
  sapCode: string,
): Promise<PartMasterEnrichedRecord> {
  const cleanSap = String(sapCode ?? '').trim();
  if (!cleanSap) {
    throw new PartMasterServiceError('INVALID_SAP_CODE', 400, '缺少必填参数 sap_code');
  }
  if (isPostgresDb(db)) {
    const rows = await runPgSelect(
      db,
      'SELECT * FROM rd_plm_parts WHERE sap_code = $1 LIMIT 1',
      [cleanSap],
    );
    if (!rows[0]) {
      throw new PartMasterServiceError('PART_NOT_FOUND', 404, `未找到 SAP 料号：${cleanSap}`);
    }
    return mapRowToPartMasterEnriched(rows[0]);
  }
  const partModel = db.getCollection('rd_plm_parts')?.model;
  const found = partModel ? await partModel.findOne({ where: { sap_code: cleanSap } }) : null;
  if (!found) {
    throw new PartMasterServiceError('PART_NOT_FOUND', 404, `未找到 SAP 料号：${cleanSap}`);
  }
  return mapRowToPartMasterEnriched(toPlain(found));
}

/**
 * Controlled update of PLM engineering master attributes on `rd_plm_parts`.
 * - Enforces login + R&D role authorization (401/403) and zero-PII audit actor sanitization.
 * - Strictly rejects any SAP financial/backbone/readonly extended field with HTTP 400.
 * - Enforces two-phase formula injection guard (pre-trim raw + post-trim parsed), Zod `.strict()`,
 *   zero-PII guard, and financial price/cost text guard.
 * - Enforces optimistic lock CAS (`expectedLockVersion`, returning HTTP 409 on conflict).
 * - Writes field-level before/after diff into `rd_plm_part_audit_logs` in the same DB transaction.
 */
export async function updatePartEngineeringProps(
  db: Database,
  sapCode: string,
  rawPatch: unknown,
  actor: PartMasterActor,
  nowMs = Date.now(),
): Promise<UpdatePartEngineeringResult> {
  const authActor = assertAuthorizedPartMasterEditor(actor);
  const cleanSap = String(sapCode ?? '').trim();
  if (!cleanSap) {
    throw new PartMasterServiceError('INVALID_SAP_CODE', 400, '缺少必填参数 sap_code');
  }

  if (!rawPatch || typeof rawPatch !== 'object' || Array.isArray(rawPatch)) {
    throw new PartMasterServiceError(
      'INVALID_ENGINEERING_PATCH',
      400,
      '工程属性更新载荷必须为 JSON 对象',
    );
  }

  const rawObj = rawPatch as Record<string, unknown>;
  const forbiddenSapKeys = findSapLockedKeys(rawObj, { allowSapCodeIdentifier: false });
  if (forbiddenSapKeys.length > 0) {
    throw new PartMasterServiceError(
      'SAP_LOCKED_FIELD_FORBIDDEN',
      400,
      `严禁修改 SAP 财务/主干只读字段：${forbiddenSapKeys.join(', ')}`,
      { forbiddenFields: forbiddenSapKeys },
    );
  }

  // Phase 1 formula check BEFORE Zod `.trim()` so raw leading `\t`, `\r`, or space-padded formulas are caught
  const rawFormulaHit = findFormulaInjectionField(rawObj);
  if (rawFormulaHit) {
    throw new PartMasterServiceError(
      'FORMULA_INJECTION_BLOCKED',
      400,
      `字段 ${rawFormulaHit.field} 包含禁止的公式前缀字符（= / + / - / @ / 控制字符）`,
      { field: rawFormulaHit.field },
    );
  }

  const parsed = UpdatePartEngineeringInputSchema.safeParse(rawObj);
  if (!parsed.success) {
    throw new PartMasterServiceError(
      'INVALID_ENGINEERING_PATCH',
      400,
      'PLM 工程属性更新参数校验失败',
      { issues: parsed.error.issues.slice(0, 10) },
    );
  }

  // Phase 2 formula check AFTER Zod `.trim()` to guarantee zero trimmed formula bypass
  const parsedFormulaHit = findFormulaInjectionField(parsed.data);
  if (parsedFormulaHit) {
    throw new PartMasterServiceError(
      'FORMULA_INJECTION_BLOCKED',
      400,
      `字段 ${parsedFormulaHit.field} 包含禁止的公式前缀字符（= / + / - / @）`,
      { field: parsedFormulaHit.field },
    );
  }

  const piiViolations = scanMeegleSyncPii(parsed.data, {
    skipPhonePatternKeys: PII_PHONE_SKIP_KEYS,
  });
  if (piiViolations.length > 0) {
    throw new PartMasterServiceError(
      'PII_DETECTED',
      422,
      '工程属性字段包含禁止的个人敏感信息（邮箱/手机号/飞书个人ID）',
      { violations: piiViolations.slice(0, 8) },
    );
  }

  const priceHit = findFinancialPriceViolation(parsed.data);
  if (priceHit) {
    throw new PartMasterServiceError(
      'FINANCIAL_PRICE_FORBIDDEN',
      422,
      `字段 ${priceHit.field} ${priceHit.detail}`,
      { field: priceHit.field },
    );
  }

  const { expectedLockVersion, source, reason, ...engPatch } = parsed.data;
  const nowDate = new Date(nowMs);
  const nowIso = nowDate.toISOString();
  const usePg = isPostgresDb(db);

  return db.sequelize.transaction(async (transaction: unknown) => {
    let existing: Record<string, any> | null = null;
    if (usePg) {
      const rows = await runPgSelect(
        db,
        'SELECT * FROM rd_plm_parts WHERE sap_code = $1 FOR UPDATE',
        [cleanSap],
        transaction,
      );
      existing = rows[0] ?? null;
    } else {
      const partModel = db.getCollection('rd_plm_parts')?.model;
      const found = partModel
        ? await partModel.findOne({ where: { sap_code: cleanSap }, transaction })
        : null;
      existing = found ? toPlain(found) : null;
    }

    if (!existing) {
      throw new PartMasterServiceError('PART_NOT_FOUND', 404, `未找到 SAP 料号：${cleanSap}`);
    }

    const rawCurrentVer = Number(existing.eng_lock_version);
    const currentVersion =
      Number.isInteger(rawCurrentVer) && rawCurrentVer >= 1 ? rawCurrentVer : 1;

    if (expectedLockVersion !== currentVersion) {
      throw new PartMasterServiceError(
        'OPTIMISTIC_LOCK_CONFLICT',
        409,
        `物料 ${cleanSap} 已被其他用户更新（当前版本锁 v${currentVersion}，提交预期 v${expectedLockVersion}），请刷新后重试`,
        {
          sap_code: cleanSap,
          expectedLockVersion,
          currentLockVersion: currentVersion,
          latestPart: mapRowToPartMasterEnriched(existing),
        },
      );
    }

    const { updateColumns, before, after, diff, changedFields } = computeEngineeringDiff(
      existing,
      engPatch,
    );

    if (changedFields.length === 0) {
      return {
        ok: true,
        part: mapRowToPartMasterEnriched(existing),
        auditLog: null,
        changedFields: [],
      };
    }

    const nextVersion = currentVersion + 1;
    let updatedRow: Record<string, any>;

    if (usePg) {
      const casRow = await pgUpdatePartEngineeringCas(
        db,
        cleanSap,
        currentVersion,
        nextVersion,
        updateColumns,
        nowDate,
        transaction,
      );
      if (!casRow) {
        const latestRows = await runPgSelect(
          db,
          'SELECT * FROM rd_plm_parts WHERE sap_code = $1 LIMIT 1',
          [cleanSap],
          transaction,
        );
        const latest = latestRows[0] ? mapRowToPartMasterEnriched(latestRows[0]) : undefined;
        throw new PartMasterServiceError(
          'OPTIMISTIC_LOCK_CONFLICT',
          409,
          `物料 ${cleanSap} 并发写入冲突，请刷新最新数据后重试`,
          {
            sap_code: cleanSap,
            expectedLockVersion,
            currentLockVersion: latest?.eng_lock_version ?? currentVersion,
            latestPart: latest,
          },
        );
      }
      updatedRow = casRow;
    } else {
      const partModel = db.getCollection('rd_plm_parts')!.model;
      const whereClause: Record<string, unknown> = { sap_code: cleanSap };
      if (existing.eng_lock_version !== undefined && existing.eng_lock_version !== null) {
        whereClause.eng_lock_version = currentVersion;
      }
      const updateResult = await partModel.update(
        {
          ...updateColumns,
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
          `物料 ${cleanSap} 并发写入冲突，请刷新最新数据后重试`,
          {
            sap_code: cleanSap,
            expectedLockVersion,
            currentLockVersion: currentVersion,
          },
        );
      }
      updatedRow = {
        ...existing,
        ...updateColumns,
        eng_lock_version: nextVersion,
        updatedAt: nowDate,
      };
    }

    const auditLog = await insertAuditLogRecord(
      db,
      {
        sap_code: cleanSap,
        source,
        actor_user_id: authActor.userId,
        actor_name: authActor.name,
        before_json: before,
        after_json: after,
        diff_json: diff,
        changed_fields_json: changedFields,
        lock_version_before: currentVersion,
        lock_version_after: nextVersion,
        batch_id: null,
        reason: reason?.trim() || null,
        changed_at: nowIso,
      },
      nowDate,
      transaction,
    );

    return {
      ok: true,
      part: mapRowToPartMasterEnriched(updatedRow),
      auditLog,
      changedFields,
    };
  });
}

export async function listPartAuditLogs(
  db: Database,
  sapCode: string,
  options: { limit?: number; offset?: number } = {},
): Promise<ListPartAuditLogsResponse> {
  const cleanSap = String(sapCode ?? '').trim();
  if (!cleanSap) {
    throw new PartMasterServiceError('INVALID_SAP_CODE', 400, '缺少必填参数 sap_code');
  }
  const limit = Math.min(200, Math.max(1, Math.floor(Number(options.limit) || 50)));
  const offset = Math.max(0, Math.floor(Number(options.offset) || 0));

  if (isPostgresDb(db)) {
    const [countRows, rows] = await Promise.all([
      runPgSelect<{ total: number }>(
        db,
        'SELECT COUNT(*)::int AS total FROM rd_plm_part_audit_logs WHERE sap_code = $1',
        [cleanSap],
      ),
      runPgSelect(
        db,
        `SELECT * FROM rd_plm_part_audit_logs
         WHERE sap_code = $1
         ORDER BY changed_at DESC, id DESC
         LIMIT $2 OFFSET $3`,
        [cleanSap, limit, offset],
      ),
    ]);
    return {
      sap_code: cleanSap,
      total: Number(countRows[0]?.total ?? 0),
      items: rows.map(mapAuditRow),
    };
  }

  const auditModel = db.getCollection('rd_plm_part_audit_logs')?.model;
  if (!auditModel) {
    return { sap_code: cleanSap, total: 0, items: [] };
  }
  const allRows = await auditModel.findAll({
    where: { sap_code: cleanSap },
    order: [
      ['changed_at', 'DESC'],
      ['id', 'DESC'],
    ],
  });
  const mapped = allRows.map((r) => mapAuditRow(toPlain(r)));
  return {
    sap_code: cleanSap,
    total: mapped.length,
    items: mapped.slice(offset, offset + limit),
  };
}
