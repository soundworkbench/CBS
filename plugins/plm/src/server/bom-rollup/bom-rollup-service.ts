import type { Database } from '@nocobase/database';
import {
  MAX_BOM_ROLLUP_DEPTH,
  type BomRiskFlag,
  type BomRollupPartItem,
  type BomRollupResult,
  type BomRollupStatus,
  type BomRollupSubAssemblySummary,
  type BomRollupTopContributor,
  type PartTargetCostRecord,
} from '../../shared/bom-rollup/index';
import type { WorkbenchActor } from '../auth-helpers';
import {
  batchLoadBomGraphData,
  buildEdgesByParent,
  classifyCostShareBand,
  classifyCostVarianceBand,
  classifyRiskSeverity,
  computeBomHealthScore,
  computeVariance,
  countValidAvlSuppliers,
  evaluateLeafOccurrenceRisks,
  explodeBomGraph,
  isPartCbbReuse,
  isPartEolOrFrozen,
  selectPreferredBomHeaders,
  severityRank,
} from './bom-rollup-helpers';
import {
  getModelOptional,
  listBomCostTargets,
  listPartTargetCosts,
  persistBomRollupSnapshotInTx,
  redactBomCostTargetForOrdinaryUser,
  upsertBomCostTarget,
  upsertPartTargetCost,
} from './cost-target-repository';
import { BomRollupServiceError, buildLockTxOpts, buildTxOpts, runInTransaction } from './errors';
import {
  BomRollupCalculateSchema,
  cleanQtyOutput,
  mapBomCostTargetRecord,
  mapPartTargetCostRecordStrict,
  normalizeOptionalString,
  parseOrThrow,
  roundMoney,
  roundPct,
  toPlain,
} from './schemas';

export {
  listBomCostTargets,
  listPartTargetCosts,
  upsertBomCostTarget,
  upsertPartTargetCost,
};

async function computeBomRollupCore(
  db: Database,
  params: {
    productSapCode: string;
    requestedBomKey?: string;
    requestedPlant?: string;
    maxDepth: number;
    canManageCosts: boolean;
    saveSnapshot: boolean;
    expectedLockVersion?: number;
    actor?: WorkbenchActor;
    roles?: readonly string[];
  },
  transaction?: unknown,
): Promise<BomRollupResult> {
  const { productSapCode, requestedBomKey, requestedPlant, maxDepth, canManageCosts } = params;
  const txOpts = buildTxOpts(transaction);

  const bomTargetModel = getModelOptional(db, 'rd_plm_bom_cost_targets');
  const bomTargetRaw = bomTargetModel
    ? await bomTargetModel.findOne({
        where: { product_sap_code: productSapCode },
        ...(params.saveSnapshot && transaction ? buildLockTxOpts(transaction) : txOpts),
      })
    : null;

  // 1. Batch-load BOM rows + BOM headers and explode up to 8 levels with full double precision
  const { rawBomRows, rawHeaders } = await batchLoadBomGraphData(
    db,
    productSapCode,
    maxDepth,
    transaction,
  );
  const headerSelection = selectPreferredBomHeaders(
    rawHeaders,
    productSapCode,
    requestedBomKey,
    requestedPlant,
  );
  const edgesByParent = buildEdgesByParent(
    rawBomRows,
    productSapCode,
    headerSelection,
    requestedBomKey,
    requestedPlant,
  );
  const explosion = explodeBomGraph(productSapCode, edgesByParent, maxDepth);
  const allCodes = explosion.allDiscoveredCodes;

  // 2. Parallel single-batch lookups across costs, Ex locks, substitutes
  const partsModel = getModelOptional(db, 'rd_plm_parts');
  const partCostModel = getModelOptional(db, 'rd_plm_part_target_costs');
  const exGuardModel = getModelOptional(db, 'rd_plm_ex_guard_locks');
  const subModel = getModelOptional(db, 'rd_plm_bom_substitutes');
  const ecrModel = getModelOptional(db, 'rd_plm_ecrs');

  const [partCostRows, exLockRows, subRows] = await Promise.all([
    partCostModel ? partCostModel.findAll({ where: { sap_code: allCodes }, ...txOpts }) : [],
    exGuardModel
      ? exGuardModel.findAll({ where: { part_sap_code: allCodes, status: 'locked' }, ...txOpts })
      : [],
    subModel
      ? subModel.findAll({ where: { primary_sap_code: allCodes, status: 'active' }, ...txOpts })
      : [],
  ]);

  // Include substitute SAP codes in single batch rd_plm_parts lookup so we can check substitute EOL viability
  const subPartCodes = new Set<string>();
  const referencedEcrNos = new Set<string>();
  const subsByPrimary = new Map<string, Record<string, any>[]>();
  for (const r of subRows) {
    const p = toPlain(r);
    const primary = normalizeOptionalString(p.primary_sap_code, 80);
    const subCode = normalizeOptionalString(p.substitute_sap_code, 80);
    const ecrNo = normalizeOptionalString(p.approval_ecr_no, 80);
    if (subCode) subPartCodes.add(subCode);
    if (ecrNo) referencedEcrNos.add(ecrNo);
    if (primary) {
      const list = subsByPrimary.get(primary) ?? [];
      list.push(p);
      subsByPrimary.set(primary, list);
    }
  }

  const allPartCodesToFetch = Array.from(new Set([...allCodes, ...subPartCodes]));
  const [partRows, ecrRows] = await Promise.all([
    partsModel
      ? partsModel.findAll({ where: { sap_code: allPartCodesToFetch }, ...txOpts })
      : [],
    ecrModel && referencedEcrNos.size > 0
      ? ecrModel.findAll({ where: { ecr_no: Array.from(referencedEcrNos) }, ...txOpts })
      : [],
  ]);

  const partsByCode = new Map<string, Record<string, any>>();
  for (const r of partRows) {
    const p = toPlain(r);
    if (p.sap_code) partsByCode.set(String(p.sap_code), p);
  }

  const ecrsByNo = new Map<string, Record<string, any>>();
  for (const r of ecrRows) {
    const p = toPlain(r);
    const no = normalizeOptionalString(p.ecr_no ?? p.code, 80);
    if (no) ecrsByNo.set(no, p);
  }

  // Strictly filter out corrupt (NaN / Infinity / negative) persisted cost records
  const costByCode = new Map<string, PartTargetCostRecord>();
  const invalidCostCodes: string[] = [];
  for (const r of partCostRows) {
    const p = toPlain(r);
    const code = normalizeOptionalString(p.sap_code, 80);
    if (!code) continue;
    const mapped = mapPartTargetCostRecordStrict(p);
    if (!mapped) {
      invalidCostCodes.push(code);
      continue;
    }
    costByCode.set(code, mapped);
  }

  const exLocksByPart = new Map<string, Record<string, any>[]>();
  for (const r of exLockRows) {
    const p = toPlain(r);
    const code = normalizeOptionalString(p.part_sap_code, 80);
    if (!code) continue;
    const list = exLocksByPart.get(code) ?? [];
    list.push(p);
    exLocksByPart.set(code, list);
  }

  // Determine explicit BOM status (product_not_found / empty_bom / cycle_detected / depth_truncated / complete)
  const rootPartExists = partsByCode.has(productSapCode);
  const rootHeaderExists = headerSelection.selectedRootHeader !== null;
  let bomStatus: BomRollupStatus;
  if (explosion.totalBomLines === 0) {
    bomStatus = rootPartExists || rootHeaderExists ? 'empty_bom' : 'product_not_found';
  } else if (explosion.cycleDetected) {
    bomStatus = 'cycle_detected';
  } else if (explosion.depthTruncated) {
    bomStatus = 'depth_truncated';
  } else if (explosion.leaves.size === 0) {
    bomStatus = 'empty_bom';
  } else {
    bomStatus = 'complete';
  }

  if (params.saveSnapshot) {
    if (bomStatus === 'product_not_found') {
      throw new BomRollupServiceError(
        'PRODUCT_NOT_FOUND',
        404,
        `整机料号 ${productSapCode} 在物料主数据与 BOM 抬头中均不存在，拒绝保存快照`,
        { product_sap_code: productSapCode, bom_status: bomStatus },
      );
    }
    if (bomStatus === 'empty_bom') {
      throw new BomRollupServiceError(
        'EMPTY_BOM_SNAPSHOT_FORBIDDEN',
        400,
        `整机料号 ${productSapCode} 当前无有效 BOM 明细行，拒绝保存空 BOM 快照`,
        { product_sap_code: productSapCode, bom_status: bomStatus },
      );
    }
    if (bomStatus === 'depth_truncated' || bomStatus === 'cycle_detected') {
      throw new BomRollupServiceError(
        'INCOMPLETE_BOM_SNAPSHOT_FORBIDDEN',
        400,
        bomStatus === 'cycle_detected'
          ? `整机料号 ${productSapCode} 存在 BOM 循环引用，拒绝保存不完整整机快照`
          : `整机料号 ${productSapCode} 超出最大展开深度发生截断，拒绝保存不完整整机快照`,
        { product_sap_code: productSapCode, bom_status: bomStatus },
      );
    }
  }

  // 3. Evaluate per-leaf cost (full precision) and per-occurrence 4-dimension risk
  let rawTotalCost = 0;
  let costedLeafParts = 0;
  let missingCostCount = 0;
  let eolPartCount = 0;
  let singleSourceCount = 0;
  let exCriticalCount = 0;
  let exCompoundedRiskCount = 0;
  let cbbReuseCount = 0;

  const nowMs = Date.now();
  const internalCostByLeaf = new Map<string, { unitCost: number; extendedRaw: number }>();
  const heatmapItems: BomRollupPartItem[] = [];

  for (const leaf of explosion.leaves.values()) {
    const part = partsByCode.get(leaf.sapCode);
    const costRec = costByCode.get(leaf.sapCode) ?? null;

    const unitCost = costRec ? costRec.target_unit_cost_cny : null;
    const extendedRaw = unitCost !== null ? leaf.totalQtyPerUnit * unitCost : null;
    const extendedCost = extendedRaw !== null ? roundMoney(extendedRaw) : null;

    if (extendedRaw !== null && unitCost !== null) {
      rawTotalCost += extendedRaw;
      costedLeafParts += 1;
      internalCostByLeaf.set(leaf.sapCode, { unitCost, extendedRaw });
    } else {
      missingCostCount += 1;
    }

    const validAvlCount = countValidAvlSuppliers(part?.avl_json);
    const occRisk = evaluateLeafOccurrenceRisks({
      sapCode: leaf.sapCode,
      occurrences: leaf.occurrenceList,
      partsByCode,
      exLocksByPart,
      subsByPrimary,
      ecrsByNo,
      hasEcrTable: Boolean(ecrModel),
      nowMs,
    });

    const isEolFrozen = isPartEolOrFrozen(part);
    const isSingleSource = validAvlCount <= 1 && occRisk.effectiveSubstituteCount === 0;
    const isExCritical = occRisk.isExCritical;
    const isMissingCost = unitCost === null;
    const isCbbReuse = isPartCbbReuse(part);

    if (isEolFrozen) eolPartCount += 1;
    if (isSingleSource) singleSourceCount += 1;
    if (isExCritical) {
      exCriticalCount += 1;
      if (isEolFrozen || isSingleSource) exCompoundedRiskCount += 1;
    }
    if (isCbbReuse) cbbReuseCount += 1;

    const riskFlags: BomRiskFlag[] = [];
    if (isEolFrozen) riskFlags.push('eol_frozen');
    if (isSingleSource) riskFlags.push('single_source');
    if (isExCritical) riskFlags.push('ex_critical');
    if (isMissingCost) riskFlags.push('missing_cost');

    heatmapItems.push({
      sap_code: leaf.sapCode,
      name: String(part?.name ?? leaf.sapCode),
      unit: leaf.unit || String(part?.unit ?? part?.base_unit ?? '件'),
      category: normalizeOptionalString(part?.eng_category ?? part?.category, 80),
      reuse_grade: normalizeOptionalString(part?.reuse_grade, 60),
      preferred_grade: normalizeOptionalString(part?.preferred_grade, 60),
      lifecycle: normalizeOptionalString(part?.lifecycle, 60),
      min_level: leaf.minLevel,
      max_level: leaf.maxLevel,
      occurrences: leaf.occurrences,
      total_qty_per_unit: cleanQtyOutput(leaf.totalQtyPerUnit),
      // P0 Confidentiality: ordinary R&D members NEVER receive per-part unit prices, shares, or free-text notes
      target_unit_cost_cny: canManageCosts ? unitCost : null,
      extended_cost_cny: canManageCosts ? extendedCost : null,
      cost_share_pct: canManageCosts ? 0 : null,
      cost_tier: costRec?.cost_tier ?? null,
      source_basis: costRec?.source_basis ?? null,
      effective_year: costRec?.effective_year ?? null,
      notes: canManageCosts ? (costRec?.notes ?? null) : null,
      cost_lock_version: canManageCosts ? (costRec?.lock_version ?? null) : null,
      valid_avl_count: validAvlCount,
      active_substitute_count: occRisk.effectiveSubstituteCount,
      is_eol_frozen: isEolFrozen,
      is_single_source: isSingleSource,
      is_ex_critical: isExCritical,
      is_missing_cost: isMissingCost,
      is_cbb_reuse: isCbbReuse,
      ex_signals: occRisk.exSignals,
      risk_flags: riskFlags,
      risk_severity: classifyRiskSeverity(riskFlags),
    });
  }

  const rolledUpTargetCostCny = roundMoney(rawTotalCost);
  const uniqueLeafParts = heatmapItems.length;
  const costCoveragePct =
    uniqueLeafParts > 0 ? roundPct((costedLeafParts / uniqueLeafParts) * 100) : 0;
  const cbbReusePct =
    uniqueLeafParts > 0 ? roundPct((cbbReuseCount / uniqueLeafParts) * 100) : 0;

  const itemByCode = new Map<string, BomRollupPartItem>();
  const internalShareByLeaf = new Map<string, number>();
  for (const item of heatmapItems) {
    const internal = internalCostByLeaf.get(item.sap_code);
    const sharePct =
      rawTotalCost > 0 && internal ? roundPct((internal.extendedRaw / rawTotalCost) * 100) : 0;
    internalShareByLeaf.set(item.sap_code, sharePct);
    if (canManageCosts) {
      item.cost_share_pct = sharePct;
    }
    itemByCode.set(item.sap_code, item);
  }

  // 4. Bottom-up sub-assembly rollup summaries (exact CNY strictly admin-only; null for ordinary R&D)
  const subAssemblies: BomRollupSubAssemblySummary[] = explosion.subAssemblies
    .map((sub) => {
      let subRawCost = 0;
      let subCosted = 0;
      let subRiskCount = 0;
      for (const [leafCode, leafQty] of sub.leafQtyBySap.entries()) {
        const internal = internalCostByLeaf.get(leafCode);
        if (internal) {
          subRawCost += leafQty * internal.unitCost;
          subCosted += 1;
        }
        const item = itemByCode.get(leafCode);
        if (item && item.risk_flags.length > 0) subRiskCount += 1;
      }
      const subCost = roundMoney(subRawCost);
      const subShare = rawTotalCost > 0 ? roundPct((subRawCost / rawTotalCost) * 100) : 0;
      const part = partsByCode.get(sub.sapCode);
      return {
        sap_code: sub.sapCode,
        name: String(part?.name ?? sub.sapCode),
        level: sub.level,
        qty_per_unit: cleanQtyOutput(sub.qtyPerUnit),
        rolled_up_cost_cny: canManageCosts ? subCost : null,
        cost_share_pct: canManageCosts ? subShare : null,
        leaf_part_count: sub.leafQtyBySap.size,
        costed_leaf_count: subCosted,
        risk_count: subRiskCount,
      };
    })
    .sort(
      (a, b) =>
        (b.rolled_up_cost_cny ?? -1) - (a.rolled_up_cost_cny ?? -1) ||
        a.sap_code.localeCompare(b.sap_code),
    );

  // 5. Top 10 cost contributors (ranked by true extended cost; exact unit/extended/share masked for ordinary R&D)
  const topCostContributors: BomRollupTopContributor[] = heatmapItems
    .filter((item) => {
      const internal = internalCostByLeaf.get(item.sap_code);
      return Boolean(internal && internal.extendedRaw > 0);
    })
    .sort((a, b) => {
      const extA = internalCostByLeaf.get(a.sap_code)?.extendedRaw ?? 0;
      const extB = internalCostByLeaf.get(b.sap_code)?.extendedRaw ?? 0;
      return extB - extA || a.sap_code.localeCompare(b.sap_code);
    })
    .slice(0, 10)
    .map((item) => {
      const internal = internalCostByLeaf.get(item.sap_code)!;
      const sharePct = internalShareByLeaf.get(item.sap_code) ?? 0;
      return {
        sap_code: item.sap_code,
        name: item.name,
        category: item.category,
        cost_tier: item.cost_tier,
        source_basis: item.source_basis,
        total_qty_per_unit: item.total_qty_per_unit,
        unit: item.unit,
        target_unit_cost_cny: canManageCosts ? internal.unitCost : null,
        extended_cost_cny: canManageCosts ? roundMoney(internal.extendedRaw) : null,
        cost_share_pct: canManageCosts ? sharePct : null,
        share_band: classifyCostShareBand(sharePct),
        risk_flags: item.risk_flags,
      };
    });

  heatmapItems.sort((a, b) => {
    const sevDiff = severityRank(a.risk_severity) - severityRank(b.risk_severity);
    if (sevDiff !== 0) return sevDiff;
    const extA = internalCostByLeaf.get(a.sap_code)?.extendedRaw ?? -1;
    const extB = internalCostByLeaf.get(b.sap_code)?.extendedRaw ?? -1;
    return extB - extA || a.sap_code.localeCompare(b.sap_code);
  });

  // 6. Health score & target variance
  const { riskScore, healthGrade } = computeBomHealthScore({
    uniqueLeafParts,
    eolPartCount,
    singleSourceCount,
    exCriticalCount,
    exCompoundedRiskCount,
    costCoveragePct,
    cycleDetected: explosion.cycleDetected,
    emptyOrMissingBom: bomStatus === 'product_not_found' || bomStatus === 'empty_bom',
  });

  let targetRecord = bomTargetRaw ? mapBomCostTargetRecord(bomTargetRaw) : null;
  const trueTargetBomCostCny = targetRecord ? targetRecord.target_bom_cost_cny : null;
  const trueVariance = computeVariance(rolledUpTargetCostCny, trueTargetBomCostCny);
  const costVarianceBand = classifyCostVarianceBand(trueVariance.variancePct);
  const rootPart = partsByCode.get(productSapCode);
  const resolvedSelectedPlant =
    headerSelection.selectedRootHeader?.plant || requestedPlant || null;

  // P0 Confidentiality: exact CNY totals, baselines, and snapshot amounts are strictly admin-only.
  // Ordinary R&D receives risk heatmap, coverage %, cost tiers, and coarse target variance band only.
  const summary: BomRollupResult['summary'] = {
    product_sap_code: productSapCode,
    product_name: String(rootPart?.name ?? productSapCode),
    bom_status: bomStatus,
    selected_bom_key: headerSelection.selectedRootHeader?.bomKey ?? requestedBomKey ?? null,
    selected_plant: resolvedSelectedPlant,
    depth_truncated: explosion.depthTruncated,
    max_depth_reached: explosion.maxDepthReached,
    cycle_detected: explosion.cycleDetected,
    cycle_paths: explosion.cyclePaths,
    invalid_cost_codes: invalidCostCodes,
    total_bom_lines: explosion.totalBomLines,
    unique_leaf_parts: uniqueLeafParts,
    costed_leaf_parts: costedLeafParts,
    missing_cost_count: missingCostCount,
    rolled_up_target_cost_cny: canManageCosts ? rolledUpTargetCostCny : null,
    cost_redacted_reason: canManageCosts ? null : 'role_restricted_exact_cost',
    target_bom_cost_cny: canManageCosts ? trueTargetBomCostCny : null,
    cost_variance_cny: canManageCosts ? trueVariance.varianceCny : null,
    cost_variance_pct: canManageCosts ? trueVariance.variancePct : null,
    cost_variance_band: costVarianceBand,
    cost_coverage_pct: costCoveragePct,
    risk_score: riskScore,
    health_grade: healthGrade,
    eol_part_count: eolPartCount,
    single_source_count: singleSourceCount,
    ex_critical_count: exCriticalCount,
    cbb_reuse_pct: cbbReusePct,
    computed_at: new Date().toISOString(),
  };

  let snapshotSaved = false;
  if (params.saveSnapshot && params.actor) {
    if (rolledUpTargetCostCny < 0) {
      throw new BomRollupServiceError('NEGATIVE_ROLLUP_COST', 400, '扣减后净成本为负，无法保存成本快照');
    }
    targetRecord = await persistBomRollupSnapshotInTx(
      db,
      { ...summary, rolled_up_target_cost_cny: rolledUpTargetCostCny },
      bomTargetRaw,
      params.actor,
      params.roles ?? [],
      transaction,
      params.expectedLockVersion,
    );
    snapshotSaved = true;
  }

  const visibleTargetRecord =
    targetRecord && !canManageCosts ? redactBomCostTargetForOrdinaryUser(targetRecord) : targetRecord;

  return {
    summary,
    target_record: visibleTargetRecord,
    sub_assemblies: subAssemblies,
    top_cost_contributors: topCostContributors,
    heatmap_items: heatmapItems,
    can_manage_costs: canManageCosts,
    snapshot_saved: snapshotSaved,
  };
}

/**
 * Multi-level BOM target cost roll-up & 4-dimension supply/compliance risk heatmap engine.
 * When `save_snapshot === true`, executes computation and snapshot write atomically inside
 * a single DB transaction holding a `FOR UPDATE` lock on the product target row.
 */
export async function calculateBomRollup(
  db: Database,
  rawInput: unknown,
  options: {
    canManageCosts: boolean;
    actor?: WorkbenchActor;
    roles?: readonly string[];
  },
): Promise<BomRollupResult> {
  const input = parseOrThrow(BomRollupCalculateSchema, rawInput);
  const maxDepth = Math.min(MAX_BOM_ROLLUP_DEPTH, input.max_depth);

  if (input.save_snapshot && !options.canManageCosts) {
    throw new BomRollupServiceError(
      'FORBIDDEN',
      403,
      '仅 rd_builder / admin / plm_admin 角色可落库保存 BOM 成本与风险快照',
    );
  }

  const coreParams = {
    productSapCode: input.product_sap_code,
    requestedBomKey: input.bom_key,
    requestedPlant: input.plant,
    maxDepth,
    canManageCosts: options.canManageCosts,
    saveSnapshot: input.save_snapshot,
    expectedLockVersion: input.expected_lock_version,
    actor: options.actor,
    roles: options.roles,
  };

  if (input.save_snapshot) {
    return runInTransaction(
      db,
      (tx) => computeBomRollupCore(db, coreParams, tx),
      { isolationLevel: 'REPEATABLE READ' },
    );
  }
  return computeBomRollupCore(db, coreParams);
}
