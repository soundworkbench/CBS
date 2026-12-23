import type { Database } from '@nocobase/database';
import type {
  BomCostTargetRecord,
  BomCostTargetsListFilter,
  BomCostTargetsListResponse,
  BomRollupSummary,
  CostSourceBasis,
  PartTargetCostRecord,
  PartTargetCostsListFilter,
  PartTargetCostsListResponse,
} from '../../shared/bom-rollup/index';
import type { WorkbenchActor } from '../auth-helpers';
import {
  assertCasAffectedOne,
  assertNoConfidentialProcurementData,
  BomRollupServiceError,
  buildLockTxOpts,
  buildTxOpts,
  runInTransaction,
  sanitizeBomRollupActorName,
} from './errors';
import {
  BomCostTargetUpsertSchema,
  mapBomCostTargetRecord,
  mapPartTargetCostRecord,
  mapPartTargetCostRecordStrict,
  normalizeOptionalString,
  parseOrThrow,
  parseValidNonNegativeNumber,
  PartTargetCostUpsertSchema,
  roundMoney,
  roundUnitCost,
  toPlain,
} from './schemas';

export function getModelOrThrow(db: Database, collectionName: string) {
  const col = db.getCollection(collectionName);
  if (!col?.model) {
    throw new BomRollupServiceError(
      'COLLECTION_NOT_FOUND',
      500,
      `数据表 ${collectionName} 尚未注册`,
    );
  }
  return col.model;
}

export function getModelOptional(db: Database, collectionName: string) {
  return db.getCollection(collectionName)?.model ?? null;
}

/**
 * Strips exact CNY amounts from a BOM cost target / snapshot record for ordinary R&D members
 * so neither small-sample snapshots nor cross-version differentials can reveal exact costs.
 */
export function redactBomCostTargetForOrdinaryUser(
  record: BomCostTargetRecord,
): BomCostTargetRecord {
  return {
    ...record,
    target_bom_cost_cny: null,
    last_rollup_cost_cny: null,
  };
}

/**
 * Fail-closed server-side verification against `rd_plm_cost_source_approvals`:
 * confirms the referenced engineering cost basis exists, is formally `approved`,
 * belongs to this exact `target_type` + `sap_code` + `source_basis`, and matches
 * the approved desensitized cost amount.
 */
async function verifyApprovedCostSourceInTx(
  db: Database,
  params: {
    targetType: 'part' | 'bom';
    sapCode: string;
    sourceBasis: CostSourceBasis;
    basisRef: string;
    submittedCostCny: number;
  },
  tx: unknown,
): Promise<void> {
  const approvalModel = getModelOptional(db, 'rd_plm_cost_source_approvals');
  if (!approvalModel) {
    throw new BomRollupServiceError(
      'UNVERIFIED_COST_SOURCE',
      400,
      '系统尚未注册工程参考成本批准来源库（rd_plm_cost_source_approvals），拒绝写入未核验成本',
      { basis_ref: params.basisRef },
    );
  }

  const foundRaw = await approvalModel.findOne({
    where: { basis_ref: params.basisRef },
    ...buildTxOpts(tx),
  });
  if (!foundRaw) {
    throw new BomRollupServiceError(
      'UNVERIFIED_COST_SOURCE',
      400,
      `工程参考依据编号 ${params.basisRef} 在已批准来源库中不存在，拒绝写入未登记来源的成本`,
      { basis_ref: params.basisRef, sap_code: params.sapCode },
    );
  }

  const approval = toPlain(foundRaw);
  const status = String(approval.status ?? '').trim().toLowerCase();
  if (status !== 'approved') {
    throw new BomRollupServiceError(
      'COST_SOURCE_NOT_APPROVED',
      400,
      `工程参考依据 ${params.basisRef} 当前状态为「${status || '未知'}」，尚未评审批准`,
      { basis_ref: params.basisRef, status },
    );
  }

  const boundType = String(approval.target_type ?? '').trim();
  const boundSap = normalizeOptionalString(approval.sap_code, 80);
  if (boundType !== params.targetType || boundSap !== params.sapCode) {
    throw new BomRollupServiceError(
      'COST_SOURCE_SCOPE_MISMATCH',
      400,
      `工程参考依据 ${params.basisRef} 绑定对象为 ${boundType}:${boundSap ?? ''}，与当前目标 ${params.targetType}:${params.sapCode} 不匹配`,
      { basis_ref: params.basisRef, bound_sap_code: boundSap, requested_sap_code: params.sapCode },
    );
  }

  const boundBasis = String(approval.source_basis ?? '').trim();
  if (boundBasis !== params.sourceBasis) {
    throw new BomRollupServiceError(
      'COST_SOURCE_BASIS_MISMATCH',
      400,
      `声明的来源类型（${params.sourceBasis}）与已批准来源记录（${boundBasis}）不一致`,
      { basis_ref: params.basisRef, expected_basis: boundBasis, actual_basis: params.sourceBasis },
    );
  }

  const approvedCost = parseValidNonNegativeNumber(approval.approved_cost_cny);
  if (approvedCost === null || Math.abs(approvedCost - params.submittedCostCny) > 0.0001) {
    throw new BomRollupServiceError(
      'COST_SOURCE_AMOUNT_MISMATCH',
      400,
      `提交金额与已批准来源 ${params.basisRef} 的脱敏工程参考成本不一致，拒绝篡改金额`,
      { basis_ref: params.basisRef },
    );
  }
}

/**
 * Persists a BOM rollup snapshot inside an active transaction (caller already holds row lock
 * if a baseline exists). NEVER fabricates `target_bom_cost_cny` when no formal baseline exists.
 */
export async function persistBomRollupSnapshotInTx(
  db: Database,
  summary: BomRollupSummary,
  existingLockedRaw: unknown,
  actor: WorkbenchActor,
  roles: readonly string[],
  tx: unknown,
  expectedLockVersion?: number,
): Promise<BomCostTargetRecord> {
  const model = getModelOrThrow(db, 'rd_plm_bom_cost_targets');
  const safeActorName = sanitizeBomRollupActorName(actor.name, roles, 'PLM管理员');
  const now = new Date();

  if (!existingLockedRaw) {
    if (expectedLockVersion !== undefined) {
      throw new BomRollupServiceError(
        'OPTIMISTIC_LOCK_CONFLICT',
        409,
        `整机目标成本快照(${summary.product_sap_code}) 尚未建立，版本校验失败，请刷新后重试`,
        { product_sap_code: summary.product_sap_code, expected_lock_version: expectedLockVersion },
      );
    }
    const created = await model.create(
      {
        product_sap_code: summary.product_sap_code,
        target_bom_cost_cny: null,
        last_rollup_cost_cny: summary.rolled_up_target_cost_cny,
        cost_coverage_pct: summary.cost_coverage_pct,
        risk_score: summary.risk_score,
        single_source_count: summary.single_source_count,
        eol_part_count: summary.eol_part_count,
        ex_critical_count: summary.ex_critical_count,
        cbb_reuse_pct: summary.cbb_reuse_pct,
        snapshot_at: now,
        lock_version: 1,
        updated_by_name: safeActorName,
        created_at: now,
        updated_at: now,
      },
      buildTxOpts(tx),
    );
    return mapBomCostTargetRecord(created);
  }

  const existing = mapBomCostTargetRecord(existingLockedRaw);
  if (expectedLockVersion === undefined) {
    throw new BomRollupServiceError(
      'OPTIMISTIC_LOCK_VERSION_REQUIRED',
      409,
      `整机目标成本快照(${summary.product_sap_code}) 已存在，更新快照必须携带当前 expected_lock_version 乐观锁版本`,
      {
        product_sap_code: summary.product_sap_code,
        current_lock_version: existing.lock_version,
      },
    );
  }
  if (expectedLockVersion !== existing.lock_version) {
    throw new BomRollupServiceError(
      'OPTIMISTIC_LOCK_CONFLICT',
      409,
      `整机目标成本快照(${summary.product_sap_code}) 已被并发修改，请刷新后重试`,
      {
        product_sap_code: summary.product_sap_code,
        expected_lock_version: expectedLockVersion,
        current_lock_version: existing.lock_version,
      },
    );
  }

  const nextVersion = existing.lock_version + 1;
  const updateRes = await model.update(
    {
      last_rollup_cost_cny: summary.rolled_up_target_cost_cny,
      cost_coverage_pct: summary.cost_coverage_pct,
      risk_score: summary.risk_score,
      single_source_count: summary.single_source_count,
      eol_part_count: summary.eol_part_count,
      ex_critical_count: summary.ex_critical_count,
      cbb_reuse_pct: summary.cbb_reuse_pct,
      snapshot_at: now,
      lock_version: nextVersion,
      updated_by_name: safeActorName,
      updated_at: now,
    },
    {
      where: { id: existing.id, lock_version: existing.lock_version },
      ...buildTxOpts(tx),
    },
  );
  assertCasAffectedOne(
    updateRes,
    `整机目标成本快照(${summary.product_sap_code})`,
    existing.lock_version,
  );

  const refreshed = await model.findOne({ where: { id: existing.id }, ...buildTxOpts(tx) });
  return mapBomCostTargetRecord(refreshed);
}

/**
 * Admin-only upsert of an engineering target reference unit cost (`rd_plm_part_target_costs`).
 * Enforces P0 confidentiality redline, required `source_basis`, non-negative finite check,
 * mandatory `expected_lock_version` on updates, and canonical role-title zero-PII actor storage.
 */
export async function upsertPartTargetCost(
  db: Database,
  rawBody: Record<string, unknown>,
  actor: WorkbenchActor,
  roles: readonly string[],
): Promise<{ record: PartTargetCostRecord; created: boolean }> {
  assertNoConfidentialProcurementData(rawBody, [
    typeof rawBody.notes === 'string' ? rawBody.notes : null,
    typeof rawBody.basis_ref === 'string' ? rawBody.basis_ref : null,
  ]);
  const input = parseOrThrow(PartTargetCostUpsertSchema, rawBody);
  assertNoConfidentialProcurementData(null, [input.notes ?? null, input.basis_ref]);

  const model = getModelOrThrow(db, 'rd_plm_part_target_costs');
  const safeActorName = sanitizeBomRollupActorName(actor.name, roles, 'PLM管理员');
  const now = new Date();
  const unitCost = roundUnitCost(input.target_unit_cost_cny);

  return runInTransaction(db, async (tx) => {
    await verifyApprovedCostSourceInTx(
      db,
      {
        targetType: 'part',
        sapCode: input.sap_code,
        sourceBasis: input.source_basis,
        basisRef: input.basis_ref,
        submittedCostCny: unitCost,
      },
      tx,
    );

    const existingRaw = await model.findOne({
      where: { sap_code: input.sap_code },
      ...buildLockTxOpts(tx),
    });

    if (!existingRaw) {
      if (input.expected_lock_version !== undefined) {
        throw new BomRollupServiceError(
          'OPTIMISTIC_LOCK_CONFLICT',
          409,
          `物料工程参考价(${input.sap_code}) 不存在，无法按版本 ${input.expected_lock_version} 更新`,
          { sap_code: input.sap_code, expected_lock_version: input.expected_lock_version },
        );
      }
      const created = await model.create(
        {
          sap_code: input.sap_code,
          target_unit_cost_cny: unitCost,
          cost_tier: input.cost_tier,
          source_basis: input.source_basis,
          basis_ref: input.basis_ref,
          effective_year: input.effective_year,
          notes: input.notes ?? null,
          lock_version: 1,
          updated_by_name: safeActorName,
          created_at: now,
          updated_at: now,
        },
        buildTxOpts(tx),
      );
      return { record: mapPartTargetCostRecord(created), created: true };
    }

    const existing = mapPartTargetCostRecordStrict(existingRaw);
    const existingId = Number((existingRaw as any).id ?? existing?.id ?? 0);
    const currentLockVersion = Number((existingRaw as any).lock_version ?? existing?.lock_version ?? 1);

    if (input.expected_lock_version === undefined) {
      throw new BomRollupServiceError(
        'OPTIMISTIC_LOCK_VERSION_REQUIRED',
        409,
        `物料工程参考价(${input.sap_code}) 已存在，更新必须携带当前 expected_lock_version 乐观锁版本`,
        { sap_code: input.sap_code, current_lock_version: currentLockVersion },
      );
    }

    if (input.expected_lock_version !== currentLockVersion) {
      throw new BomRollupServiceError(
        'OPTIMISTIC_LOCK_CONFLICT',
        409,
        `物料工程参考价(${input.sap_code}) 已被并发修改，请刷新后重试`,
        {
          sap_code: input.sap_code,
          expected_lock_version: input.expected_lock_version,
          current_lock_version: currentLockVersion,
        },
      );
    }

    const nextVersion = currentLockVersion + 1;
    const updateRes = await model.update(
      {
        target_unit_cost_cny: unitCost,
        cost_tier: input.cost_tier,
        source_basis: input.source_basis,
        basis_ref: input.basis_ref,
        effective_year: input.effective_year,
        notes: input.notes !== undefined ? input.notes : (existing?.notes ?? null),
        lock_version: nextVersion,
        updated_by_name: safeActorName,
        updated_at: now,
      },
      {
        where: { id: existingId, lock_version: currentLockVersion },
        ...buildTxOpts(tx),
      },
    );
    assertCasAffectedOne(updateRes, `物料工程参考价(${input.sap_code})`, currentLockVersion);

    const refreshed = await model.findOne({ where: { id: existingId }, ...buildTxOpts(tx) });
    return { record: mapPartTargetCostRecord(refreshed), created: false };
  });
}

export async function listPartTargetCosts(
  db: Database,
  filter: PartTargetCostsListFilter = {},
): Promise<PartTargetCostsListResponse> {
  const model = getModelOrThrow(db, 'rd_plm_part_target_costs');
  const where: Record<string, unknown> = {};
  if (filter.sap_code?.trim()) where.sap_code = filter.sap_code.trim();
  if (filter.cost_tier) where.cost_tier = filter.cost_tier;
  if (filter.effective_year !== undefined) where.effective_year = filter.effective_year;

  const rawRows = await model.findAll({
    where: Object.keys(where).length > 0 ? where : undefined,
  });

  let items = rawRows
    .map(mapPartTargetCostRecordStrict)
    .filter((r): r is PartTargetCostRecord => r !== null);

  const q = filter.q?.trim().toLowerCase();
  if (q) {
    items = items.filter(
      (item) =>
        item.sap_code.toLowerCase().includes(q) ||
        (item.notes ?? '').toLowerCase().includes(q),
    );
  }
  items.sort(
    (a, b) => b.updated_at.localeCompare(a.updated_at) || a.sap_code.localeCompare(b.sap_code),
  );

  const total = items.length;
  const offset = Math.max(0, filter.offset ?? 0);
  const limit = Math.min(200, Math.max(1, filter.limit ?? 100));
  return { total, items: items.slice(offset, offset + limit) };
}

/**
 * Admin-only upsert of a product BOM target cost baseline (`rd_plm_bom_cost_targets`).
 * Enforces mandatory `expected_lock_version` when updating an existing record.
 */
export async function upsertBomCostTarget(
  db: Database,
  rawBody: Record<string, unknown>,
  actor: WorkbenchActor,
  roles: readonly string[],
): Promise<{ record: BomCostTargetRecord; created: boolean }> {
  assertNoConfidentialProcurementData(rawBody, [
    typeof rawBody.basis_ref === 'string' ? rawBody.basis_ref : null,
  ]);
  const input = parseOrThrow(BomCostTargetUpsertSchema, rawBody);
  assertNoConfidentialProcurementData(null, [input.basis_ref]);

  const model = getModelOrThrow(db, 'rd_plm_bom_cost_targets');
  const safeActorName = sanitizeBomRollupActorName(actor.name, roles, 'PLM管理员');
  const now = new Date();
  const targetCost = roundMoney(input.target_bom_cost_cny);

  return runInTransaction(db, async (tx) => {
    await verifyApprovedCostSourceInTx(
      db,
      {
        targetType: 'bom',
        sapCode: input.product_sap_code,
        sourceBasis: input.source_basis,
        basisRef: input.basis_ref,
        submittedCostCny: targetCost,
      },
      tx,
    );

    const existingRaw = await model.findOne({
      where: { product_sap_code: input.product_sap_code },
      ...buildLockTxOpts(tx),
    });

    if (!existingRaw) {
      if (input.expected_lock_version !== undefined) {
        throw new BomRollupServiceError(
          'OPTIMISTIC_LOCK_CONFLICT',
          409,
          `整机目标成本基线(${input.product_sap_code}) 不存在，无法按版本 ${input.expected_lock_version} 更新`,
          {
            product_sap_code: input.product_sap_code,
            expected_lock_version: input.expected_lock_version,
          },
        );
      }
      const created = await model.create(
        {
          product_sap_code: input.product_sap_code,
          target_bom_cost_cny: targetCost,
          source_basis: input.source_basis,
          basis_ref: input.basis_ref,
          last_rollup_cost_cny: null,
          cost_coverage_pct: null,
          risk_score: null,
          single_source_count: 0,
          eol_part_count: 0,
          ex_critical_count: 0,
          cbb_reuse_pct: null,
          snapshot_at: null,
          lock_version: 1,
          updated_by_name: safeActorName,
          created_at: now,
          updated_at: now,
        },
        buildTxOpts(tx),
      );
      return { record: mapBomCostTargetRecord(created), created: true };
    }

    const existing = mapBomCostTargetRecord(existingRaw);
    if (input.expected_lock_version === undefined) {
      throw new BomRollupServiceError(
        'OPTIMISTIC_LOCK_VERSION_REQUIRED',
        409,
        `整机目标成本基线(${input.product_sap_code}) 已存在，更新必须携带当前 expected_lock_version 乐观锁版本`,
        {
          product_sap_code: input.product_sap_code,
          current_lock_version: existing.lock_version,
        },
      );
    }

    if (input.expected_lock_version !== existing.lock_version) {
      throw new BomRollupServiceError(
        'OPTIMISTIC_LOCK_CONFLICT',
        409,
        `整机目标成本基线(${input.product_sap_code}) 已被并发修改，请刷新后重试`,
        {
          product_sap_code: input.product_sap_code,
          expected_lock_version: input.expected_lock_version,
          current_lock_version: existing.lock_version,
        },
      );
    }

    const nextVersion = existing.lock_version + 1;
    const updateRes = await model.update(
      {
        target_bom_cost_cny: targetCost,
        source_basis: input.source_basis,
        basis_ref: input.basis_ref,
        lock_version: nextVersion,
        updated_by_name: safeActorName,
        updated_at: now,
      },
      {
        where: { id: existing.id, lock_version: existing.lock_version },
        ...buildTxOpts(tx),
      },
    );
    assertCasAffectedOne(
      updateRes,
      `整机目标成本基线(${input.product_sap_code})`,
      existing.lock_version,
    );

    const refreshed = await model.findOne({ where: { id: existing.id }, ...buildTxOpts(tx) });
    return { record: mapBomCostTargetRecord(refreshed), created: false };
  });
}

export async function listBomCostTargets(
  db: Database,
  filter: BomCostTargetsListFilter = {},
  options: { canManageCosts?: boolean } = {},
): Promise<BomCostTargetsListResponse> {
  const model = getModelOrThrow(db, 'rd_plm_bom_cost_targets');
  const where: Record<string, unknown> = {};
  if (filter.product_sap_code?.trim()) {
    where.product_sap_code = filter.product_sap_code.trim();
  }

  const rawRows = await model.findAll({
    where: Object.keys(where).length > 0 ? where : undefined,
  });

  const canManageCosts = Boolean(options.canManageCosts);
  let items = rawRows.map((row: unknown) => {
    const mapped = mapBomCostTargetRecord(row);
    return canManageCosts ? mapped : redactBomCostTargetForOrdinaryUser(mapped);
  });
  const q = filter.q?.trim().toLowerCase();
  if (q) {
    items = items.filter((item) => item.product_sap_code.toLowerCase().includes(q));
  }
  items.sort(
    (a, b) =>
      b.updated_at.localeCompare(a.updated_at) ||
      a.product_sap_code.localeCompare(b.product_sap_code),
  );

  const total = items.length;
  const offset = Math.max(0, filter.offset ?? 0);
  const limit = Math.min(200, Math.max(1, filter.limit ?? 50));
  return { total, items: items.slice(offset, offset + limit) };
}
