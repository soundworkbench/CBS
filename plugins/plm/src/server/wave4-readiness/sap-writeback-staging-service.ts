import { randomBytes } from 'node:crypto';
import type { Database } from '@nocobase/database';
import {
  SAP_WRITEBACK_STATUSES,
  SapWritebackActionByIdSchema,
  SapWritebackCreateSchema,
  type SapComplianceSnapshot,
  type SapDryRunDiff,
  type SapWritebackActionByIdInput,
  type SapWritebackCreateInput,
  type SapWritebackListFilter,
  type SapWritebackListResponse,
  type SapWritebackOperationType,
  type SapWritebackStagingRecord,
  type SapWritebackStatus,
} from '../../shared/wave4-readiness/index';
import {
  assertSapApproverAuthorized,
  assertWave4Authenticated,
  assertZeroPiiAndNoPrivatePath,
  buildTxOpts,
  getModelOrThrow,
  hasWave4PrivilegedRole,
  isUniqueConstraintError,
  projectSafeRoleDisplayName,
  redactPiiInText,
  runInTransaction,
  toIsoStringOrNull,
  toPlain,
  Wave4ReadinessError,
  type Wave4ReadinessActor,
} from './errors';
import {
  projectSafeDryRunDiff,
  projectSafeValidationErrors,
  projectStrictAuditablePayload,
} from './sap-writeback-projection';
import {
  evaluateSapWritebackDryRun,
  sanitizeSapPayload,
  SAP_LIVE_WRITE_ENABLED,
} from './sap-writeback-validator';

export {
  evaluateSapWritebackDryRun,
  sanitizeSapPayload,
  SAP_LIVE_WRITE_ENABLED,
} from './sap-writeback-validator';

/**
 * HARD SECURITY REDLINE:
 * Strictly 100% READ-ONLY against live SAP S/4HANA.
 * NEVER imports or invokes fetch/http/https/axios and NEVER sends any
 * outbound POST/PATCH/DELETE request to SAP.
 */
export const SAP_READ_ONLY_BANNER =
  'SAP 现网处于严格只读保护模式：本工作台仅执行本地字段合规预检、双签评审与只读差异预演，严禁向生产 SAP 发起任何写请求。';

function generateStagingCode(): string {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  const suffix = randomBytes(3).toString('hex').toUpperCase();
  return `SAPWB-${y}${m}${d}-${suffix}`;
}

function mapStagingRecord(row: unknown): SapWritebackStagingRecord {
  const p = toPlain(row);
  const operationType = String(p.operation_type ?? 'create_material') as SapWritebackOperationType;
  const targetSapCode = redactPiiInText(p.target_sap_code ?? '');
  const submittedByUserId = Number(p.submitted_by_user_id ?? 0);
  const approvedByUserId =
    p.approved_by_user_id !== null && p.approved_by_user_id !== undefined
      ? Number(p.approved_by_user_id)
      : null;
  const { payload, isLegacyFallback } = projectStrictAuditablePayload(operationType, p.payload_json);
  return {
    id: Number(p.id),
    staging_code: redactPiiInText(p.staging_code ?? ''),
    operation_type: operationType,
    target_sap_code: targetSapCode,
    payload_json: payload,
    validation_errors_json: projectSafeValidationErrors(p.validation_errors_json),
    dry_run_diff_json: projectSafeDryRunDiff(p.dry_run_diff_json, targetSapCode, operationType, isLegacyFallback),
    status: String(p.status ?? 'draft') as SapWritebackStatus,
    submitted_by_user_id: submittedByUserId,
    submitted_by_name: projectSafeRoleDisplayName(p.submitted_by_name, submittedByUserId),
    approved_by_user_id: approvedByUserId,
    approved_by_name:
      approvedByUserId !== null
        ? projectSafeRoleDisplayName(p.approved_by_name, approvedByUserId)
        : null,
    lock_version: Number(p.lock_version ?? 1),
    created_at: toIsoStringOrNull(p.created_at ?? p.createdAt),
    updated_at: toIsoStringOrNull(p.updated_at ?? p.updatedAt),
  };
}

export async function listSapWritebackStagings(
  db: Database,
  filter: SapWritebackListFilter = {},
  actor?: Wave4ReadinessActor,
): Promise<SapWritebackListResponse> {
  const model = getModelOrThrow(db, 'rd_sap_writeback_staging');
  const allRows: SapWritebackStagingRecord[] = (
    await model.findAll({ order: [['id', 'DESC']] })
  ).map(mapStagingRecord);

  const countsByStatus: Record<SapWritebackStatus, number> = {
    draft: 0,
    validated: 0,
    approved_for_dryrun: 0,
    dryrun_passed: 0,
    blocked: 0,
  };
  for (const row of allRows) {
    if (SAP_WRITEBACK_STATUSES.includes(row.status)) {
      countsByStatus[row.status] += 1;
    }
  }

  const q = (filter.q ?? '').trim().toLowerCase();
  const filtered = allRows.filter((row) => {
    if (filter.operation_type && filter.operation_type !== 'ALL' && row.operation_type !== filter.operation_type) {
      return false;
    }
    if (filter.status && filter.status !== 'ALL' && row.status !== filter.status) {
      return false;
    }
    if (q) {
      const hay = `${row.staging_code} ${row.target_sap_code} ${row.submitted_by_name} ${row.dry_run_diff_json.summary}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const page = Math.max(1, Number(filter.page ?? 1) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(filter.pageSize ?? 50) || 50));
  const paged = filtered.slice((page - 1) * pageSize, page * pageSize);

  const canPrivileged = actor ? hasWave4PrivilegedRole(actor.roles) : false;

  return {
    rows: paged,
    total: filtered.length,
    countsByStatus,
    permissions: {
      canApproveSapWriteback: canPrivileged,
      canExecuteDryRun: canPrivileged,
      currentUserId: actor?.numericUserId ?? 0,
    },
    sapReadOnlyGuard: {
      mode: 'READ_ONLY_DRYRUN',
      liveWriteEnabled: SAP_LIVE_WRITE_ENABLED,
      bannerText: SAP_READ_ONLY_BANNER,
    },
  };
}

export async function createSapWritebackStaging(
  db: Database,
  rawInput: SapWritebackCreateInput,
  actor: Wave4ReadinessActor,
): Promise<SapWritebackStagingRecord> {
  assertWave4Authenticated(actor);
  const parsed = SapWritebackCreateSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new Wave4ReadinessError('INVALID_INPUT', 400, 'SAP 准写回预演请求参数校验失败', {
      issues: parsed.error.issues,
    });
  }

  const data = parsed.data;
  assertZeroPiiAndNoPrivatePath(data.target_sap_code, '目标 SAP 料号');
  if (data.staging_code) {
    assertZeroPiiAndNoPrivatePath(data.staging_code, '预演单号');
  }
  const sanitizedPayload = sanitizeSapPayload(data.operation_type, data.payload_json);

  const model = getModelOrThrow(db, 'rd_sap_writeback_staging');
  return runInTransaction(db, async (tx) => {
    const { errors, diff } = await evaluateSapWritebackDryRun(
      db,
      data.operation_type,
      data.target_sap_code,
      sanitizedPayload,
      tx,
    );
    const hasBlockingErrors = errors.some((e) => e.severity === 'error');
    const nextStatus: SapWritebackStatus = data.save_as_draft
      ? 'draft'
      : hasBlockingErrors
        ? 'blocked'
        : 'validated';

    const now = new Date();
    try {
      const created = await model.create(
        {
          staging_code: data.staging_code ?? generateStagingCode(),
          operation_type: data.operation_type,
          target_sap_code: data.target_sap_code,
          payload_json: sanitizedPayload,
          validation_errors_json: errors,
          dry_run_diff_json: diff,
          status: nextStatus,
          submitted_by_user_id: actor.numericUserId,
          submitted_by_name: actor.name,
          approved_by_user_id: null,
          approved_by_name: null,
          lock_version: 1,
          created_at: now,
          updated_at: now,
        },
        buildTxOpts(tx, false),
      );
      return mapStagingRecord(created);
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new Wave4ReadinessError('DUPLICATE_STAGING_CODE', 409, '预演单号已存在，请更换单号后重试');
      }
      throw err;
    }
  });
}

export async function revalidateSapWritebackStaging(
  db: Database,
  rawInput: SapWritebackActionByIdInput,
  actor: Wave4ReadinessActor,
): Promise<SapWritebackStagingRecord> {
  assertWave4Authenticated(actor);
  const parsed = SapWritebackActionByIdSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new Wave4ReadinessError('INVALID_INPUT', 400, '重新预检参数校验失败', {
      issues: parsed.error.issues,
    });
  }

  const { id, expected_lock_version } = parsed.data;
  const model = getModelOrThrow(db, 'rd_sap_writeback_staging');

  return runInTransaction(db, async (tx) => {
    const row = await model.findOne({ where: { id }, ...buildTxOpts(tx, true) });
    if (!row) {
      throw new Wave4ReadinessError('NOT_FOUND', 404, `未找到编号为 ${id} 的 SAP 准写回预演单`);
    }
    const existing = mapStagingRecord(row);
    if (existing.lock_version !== expected_lock_version) {
      throw new Wave4ReadinessError(
        'LOCK_VERSION_CONFLICT',
        409,
        `预演单 ${existing.staging_code} 已被他人更新（当前版本 ${existing.lock_version}），请刷新后重试`,
      );
    }
    if (existing.status === 'dryrun_passed') {
      throw new Wave4ReadinessError('ALREADY_PASSED', 409, '该预演单已完成只读预演归档，不可重复预检');
    }

    const sanitizedPayload = sanitizeSapPayload(existing.operation_type, existing.payload_json);
    const { errors, diff } = await evaluateSapWritebackDryRun(
      db,
      existing.operation_type,
      existing.target_sap_code,
      sanitizedPayload,
      tx,
    );
    const nextStatus: SapWritebackStatus = errors.some((e) => e.severity === 'error')
      ? 'blocked'
      : 'validated';

    const [updatedCount] = await model.update(
      {
        payload_json: sanitizedPayload,
        validation_errors_json: errors,
        dry_run_diff_json: diff,
        status: nextStatus,
        approved_by_user_id: null,
        approved_by_name: null,
        lock_version: existing.lock_version + 1,
        updated_at: new Date(),
      },
      { where: { id, lock_version: expected_lock_version }, ...buildTxOpts(tx, false) },
    );
    if (!updatedCount) {
      throw new Wave4ReadinessError('LOCK_VERSION_CONFLICT', 409, '预演单乐观锁冲突，请刷新后重试');
    }
    const refreshed = await model.findOne({ where: { id }, ...buildTxOpts(tx, false) });
    return mapStagingRecord(refreshed);
  });
}

export async function approveSapWritebackStaging(
  db: Database,
  rawInput: SapWritebackActionByIdInput,
  actor: Wave4ReadinessActor,
): Promise<SapWritebackStagingRecord> {
  assertSapApproverAuthorized(actor, 'SAP 准写回预演双签审批');
  const parsed = SapWritebackActionByIdSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new Wave4ReadinessError('INVALID_INPUT', 400, '审批参数校验失败', {
      issues: parsed.error.issues,
    });
  }

  const { id, expected_lock_version } = parsed.data;
  const model = getModelOrThrow(db, 'rd_sap_writeback_staging');

  return runInTransaction(db, async (tx) => {
    const row = await model.findOne({ where: { id }, ...buildTxOpts(tx, true) });
    if (!row) {
      throw new Wave4ReadinessError('NOT_FOUND', 404, `未找到编号为 ${id} 的 SAP 准写回预演单`);
    }
    const existing = mapStagingRecord(row);
    if (existing.lock_version !== expected_lock_version) {
      throw new Wave4ReadinessError(
        'LOCK_VERSION_CONFLICT',
        409,
        `预演单 ${existing.staging_code} 已被更新（当前版本 ${existing.lock_version}），请刷新后重试`,
      );
    }
    if (existing.submitted_by_user_id === actor.numericUserId) {
      throw new Wave4ReadinessError(
        'SOD_VIOLATION',
        403,
        '职责分离（SoD）阻断：提交人不可审批本人提交的 SAP 准写回预演单',
      );
    }
    if (existing.status !== 'validated') {
      throw new Wave4ReadinessError(
        'INVALID_STATUS_TRANSITION',
        409,
        `仅「预检通过待双签（validated）」状态可审批放行，当前状态为「${existing.status}」`,
      );
    }

    // Re-evaluate PLM compliance inside the SAME transaction before recording approval
    const sanitizedPayload = sanitizeSapPayload(existing.operation_type, existing.payload_json);
    const { errors, diff } = await evaluateSapWritebackDryRun(
      db,
      existing.operation_type,
      existing.target_sap_code,
      sanitizedPayload,
      tx,
    );
    if (errors.some((e) => e.severity === 'error')) {
      throw new Wave4ReadinessError(
        'VALIDATION_BLOCKED',
        409,
        '审批前实时事务核验发现合规阻断项，拒绝双签放行，请先重新预检并修复',
        { validationErrors: errors },
      );
    }

    const approvedDiff: SapDryRunDiff = {
      ...diff,
      approvalComplianceSnapshot: diff.complianceSnapshot ?? null,
      executionComplianceSnapshot: null,
    };

    const [updatedCount] = await model.update(
      {
        validation_errors_json: errors,
        dry_run_diff_json: approvedDiff,
        status: 'approved_for_dryrun',
        approved_by_user_id: actor.numericUserId,
        approved_by_name: actor.name,
        lock_version: existing.lock_version + 1,
        updated_at: new Date(),
      },
      { where: { id, lock_version: expected_lock_version }, ...buildTxOpts(tx, false) },
    );
    if (!updatedCount) {
      throw new Wave4ReadinessError('LOCK_VERSION_CONFLICT', 409, '双签审批并发冲突，请刷新后重试');
    }
    const refreshed = await model.findOne({ where: { id }, ...buildTxOpts(tx, false) });
    return mapStagingRecord(refreshed);
  });
}

export async function executeSapWritebackDryRun(
  db: Database,
  rawInput: SapWritebackActionByIdInput,
  actor: Wave4ReadinessActor,
): Promise<SapWritebackStagingRecord> {
  assertSapApproverAuthorized(actor, '执行 SAP 只读预演模拟');
  const parsed = SapWritebackActionByIdSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new Wave4ReadinessError('INVALID_INPUT', 400, '预演执行参数校验失败', {
      issues: parsed.error.issues,
    });
  }

  const { id, expected_lock_version } = parsed.data;
  const model = getModelOrThrow(db, 'rd_sap_writeback_staging');

  return runInTransaction(db, async (tx) => {
    const row = await model.findOne({ where: { id }, ...buildTxOpts(tx, true) });
    if (!row) {
      throw new Wave4ReadinessError('NOT_FOUND', 404, `未找到编号为 ${id} 的 SAP 准写回预演单`);
    }
    const rawPlain = toPlain(row);
    const existingStatus = String(rawPlain.status ?? 'draft') as SapWritebackStatus;
    const existingLockVersion = Number(rawPlain.lock_version ?? 1);
    const existingStagingCode = String(rawPlain.staging_code ?? '');
    const existingOperationType = String(rawPlain.operation_type ?? 'create_material') as SapWritebackOperationType;
    const existingTargetSapCode = String(rawPlain.target_sap_code ?? '');
    const existingSubmittedBy = Number(rawPlain.submitted_by_user_id ?? 0);
    const existingApprovedBy =
      rawPlain.approved_by_user_id !== null && rawPlain.approved_by_user_id !== undefined
        ? Number(rawPlain.approved_by_user_id)
        : null;

    if (existingLockVersion !== expected_lock_version) {
      throw new Wave4ReadinessError(
        'LOCK_VERSION_CONFLICT',
        409,
        `预演单 ${existingStagingCode} 乐观锁版本冲突，请刷新后重试`,
      );
    }
    if (existingStatus !== 'approved_for_dryrun') {
      throw new Wave4ReadinessError(
        'INVALID_STATUS_TRANSITION',
        409,
        `仅「已双签待预演（approved_for_dryrun）」状态可执行只读预演，当前状态为「${existingStatus}」`,
      );
    }
    if (!existingApprovedBy || existingApprovedBy === existingSubmittedBy) {
      throw new Wave4ReadinessError(
        'SOD_VIOLATION',
        403,
        '缺少合规的双签审批记录（提交人与审批人必须分离），拒绝执行预演',
      );
    }

    const rawPayload =
      rawPlain.payload_json && typeof rawPlain.payload_json === 'object'
        ? (rawPlain.payload_json as Record<string, unknown>)
        : {};
    const sanitizedPayload = sanitizeSapPayload(existingOperationType, rawPayload);
    const { errors, diff } = await evaluateSapWritebackDryRun(
      db,
      existingOperationType,
      existingTargetSapCode,
      sanitizedPayload,
      tx,
    );
    const hasBlocking = errors.some((e) => e.severity === 'error');
    const nextStatus: SapWritebackStatus = hasBlocking ? 'blocked' : 'dryrun_passed';

    // Preserve the ORIGINAL untruncated approvalComplianceSnapshot directly from DB (never via list projection!)
    const rawStoredDiff =
      rawPlain.dry_run_diff_json &&
      typeof rawPlain.dry_run_diff_json === 'object' &&
      !Array.isArray(rawPlain.dry_run_diff_json)
        ? (rawPlain.dry_run_diff_json as Record<string, unknown>)
        : {};
    const rawApprovalSnap =
      rawStoredDiff.approvalComplianceSnapshot &&
      typeof rawStoredDiff.approvalComplianceSnapshot === 'object' &&
      !Array.isArray(rawStoredDiff.approvalComplianceSnapshot)
        ? rawStoredDiff.approvalComplianceSnapshot
        : rawStoredDiff.complianceSnapshot &&
            typeof rawStoredDiff.complianceSnapshot === 'object' &&
            !Array.isArray(rawStoredDiff.complianceSnapshot)
          ? rawStoredDiff.complianceSnapshot
          : null;
    const preservedApprovalSnapshot = rawApprovalSnap as SapComplianceSnapshot | null;

    const finalDiff: SapDryRunDiff = {
      ...diff,
      mode: 'READ_ONLY_DRYRUN',
      sapLiveWriteEnabled: SAP_LIVE_WRITE_ENABLED,
      sapOutboundHttpCalls: 0,
      approvalComplianceSnapshot: preservedApprovalSnapshot,
      executionComplianceSnapshot: diff.complianceSnapshot ?? null,
      summary: hasBlocking
        ? diff.summary
        : `只读预演执行完成（零 SAP 写请求外发）：${existingOperationType} / ${existingTargetSapCode} 已通过全部合规与差异核验。`,
    };

    const [updatedCount] = await model.update(
      {
        validation_errors_json: errors,
        dry_run_diff_json: finalDiff,
        status: nextStatus,
        lock_version: existingLockVersion + 1,
        updated_at: new Date(),
      },
      { where: { id, lock_version: expected_lock_version }, ...buildTxOpts(tx, false) },
    );
    if (!updatedCount) {
      throw new Wave4ReadinessError('LOCK_VERSION_CONFLICT', 409, '预演执行并发冲突，请刷新后重试');
    }
    const refreshed = await model.findOne({ where: { id }, ...buildTxOpts(tx, false) });
    return mapStagingRecord(refreshed);
  });
}
