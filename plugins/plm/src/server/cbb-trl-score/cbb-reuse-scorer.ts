import type { Database } from '@nocobase/database';
import type { PlanningBundleData } from '../../shared/types';
import {
  BOM_REUSE_AUDIT_STATUSES,
  CBB_TRL_MAX_BOM_DEPTH,
  REUSE_GRADE_META,
  computeReuseGrade,
  roundRatePct,
  type BomPartReuseCategory,
  type BomReuseAuditStatus,
  type BomReuseGrade,
  type BomReusePartDetail,
  type BomReuseScoreResult,
  type BomReuseSnapshotRecord,
  type BomReuseSnapshotSaveInput,
  type BomReuseSnapshotSaveResult,
  type BomReuseSnapshotsListResponse,
} from '../../shared/cbb-trl-score/index';
import {
  CONTROLLED_SAP_DATA_SOURCE,
  batchLoadDownwardBom,
  batchLoadUpwardControlledEdges,
  buildFilteredEdgesByParent,
  explodeBomEdges,
  isControlledSapRow,
  normStr,
  resolveRootBomSelection,
  selectPreferredHeaders,
  type RawBomEdge,
} from './bom-graph-loader';
import {
  CbbTrlScoreError,
  assertNoSensitivePii,
  buildTxOpts,
  getOptionalModel,
  parseNumericUserId,
  requireCbbTrlCollection,
  runInCbbTrlTransaction,
  toIsoTimestamp,
  toPlainRow,
  type CbbTrlScoreActor,
} from './errors';
import {
  batchLoadPlanningCbbEvidence,
  classifyBomPart,
  collectReachableFinishedProducts,
  isControlledFinishedProduct,
} from './planning-cbb-evidence';

export interface BomReuseScoreOptions {
  productSapCode: string;
  projectCode?: string | null;
  maxDepth?: number;
  bomKey?: string;
  plant?: string;
  planningBundle?: PlanningBundleData | null;
}

export interface BomReuseSnapshotsFilter {
  productSapCode?: string;
  projectCode?: string;
  reuseGrade?: string;
  limit?: number;
}

/**
 * Computes whole-machine BOM commonality, preferred-part ratio, CBB / Planning CBB / cross-finished
 * reuse ratio, dedicated new-custom part count, and A/B/C/D review grade under unified `sap_live` scope.
 */
export async function calculateBomReuseScore(
  db: Database,
  options: BomReuseScoreOptions,
  transaction?: unknown,
): Promise<BomReuseScoreResult> {
  const productSapCode = normStr(options.productSapCode, 80);
  if (!productSapCode) {
    throw new CbbTrlScoreError(
      'INVALID_PRODUCT_SAP_CODE',
      400,
      '请输入有效的整机 SAP 料号（例如 7019997377）',
    );
  }
  assertNoSensitivePii(productSapCode, '整机 SAP 料号');

  const projectCode = normStr(options.projectCode ?? null, 128);
  if (projectCode) {
    assertNoSensitivePii(projectCode, '研发项目编码');
  }

  const rawMaxDepth = options.maxDepth ?? CBB_TRL_MAX_BOM_DEPTH;
  const safeMaxDepth = Math.min(
    CBB_TRL_MAX_BOM_DEPTH,
    Math.max(1, Number.isFinite(rawMaxDepth) ? Math.floor(rawMaxDepth) : CBB_TRL_MAX_BOM_DEPTH),
  );

  const requestedBomKey = normStr(options.bomKey, 120) ?? undefined;
  const requestedPlant = normStr(options.plant, 32) ?? undefined;

  const { rawBomRows, rawHeaders, bomModelAvailable } = await batchLoadDownwardBom(
    db,
    productSapCode,
    safeMaxDepth,
    transaction,
  );

  const rootSel = resolveRootBomSelection(
    productSapCode,
    rawHeaders,
    rawBomRows,
    requestedBomKey,
    requestedPlant,
  );

  const knownParents = new Set<string>();
  const edgesByPlant = new Map<string, Map<string, RawBomEdge[]>>();
  const missingBoms = new Set<string>();
  const childrenOf = (material: string, parentPlant?: string) => {
    const plant = rootSel.effectivePlant || parentPlant || '';
    let edges = edgesByPlant.get(plant);
    if (!edges) {
      const key = rootSel.resolvedBomKey ?? undefined;
      const headers = selectPreferredHeaders(rawHeaders, productSapCode, key, plant, knownParents);
      edges = buildFilteredEdgesByParent(rawBomRows, headers, productSapCode, key, plant, knownParents);
      edgesByPlant.set(plant, edges);
    }
    const children = edges.get(material);
    if (!children && knownParents.has(material)) missingBoms.add(material);
    return children;
  };

  const exploded = explodeBomEdges(productSapCode, childrenOf, safeMaxDepth);
  const uniquePartCodes = Array.from(exploded.partAccMap.keys()).sort();

  const { parentsByChild, allAncestorCodes } = await batchLoadUpwardControlledEdges(
    db,
    uniquePartCodes,
    productSapCode,
    rootSel.resolvedBomKey,
    rootSel.effectivePlant,
    rawBomRows,
    rawHeaders,
    transaction,
  );

  const allLookupCodes = Array.from(
    new Set<string>([productSapCode, ...uniquePartCodes, ...allAncestorCodes]),
  );
  const partsModel = getOptionalModel(db, 'rd_plm_parts');
  const partMap = new Map<string, Record<string, any>>();
  if (partsModel && allLookupCodes.length > 0) {
    const rawParts = await partsModel.findAll({
      where: { sap_code: allLookupCodes },
      ...buildTxOpts(transaction),
    });
    for (const raw of Array.isArray(rawParts) ? rawParts : []) {
      const plain = toPlainRow(raw);
      const sap = normStr(plain.sap_code, 80);
      if (sap) partMap.set(sap, plain);
    }
  }

  const planningEvidenceMap = await batchLoadPlanningCbbEvidence(db, uniquePartCodes, {
    planningBundle: options.planningBundle,
    transaction,
  });

  const rootPart = partMap.get(productSapCode);
  const rootIsFinished = isControlledFinishedProduct(productSapCode, partMap);
  const formalSourceAvailable = Boolean(
    bomModelAvailable && partsModel && rootPart && isControlledSapRow(rootPart),
  );

  const parts: BomReusePartDetail[] = uniquePartCodes.map((code) => {
    const acc = exploded.partAccMap.get(code)!;
    const usedInFinishedProducts = collectReachableFinishedProducts(
      code,
      productSapCode,
      rootIsFinished,
      parentsByChild,
      partMap,
    );
    return classifyBomPart(
      code,
      acc,
      partMap.get(code),
      planningEvidenceMap.get(code),
      usedInFinishedProducts,
    );
  });

  const sortOrder: Record<BomPartReuseCategory, number> = {
    new_custom: 0,
    preferred_standard: 1,
    cbb_reused: 2,
    cbb_and_preferred: 3,
  };
  parts.sort(
    (a, b) =>
      sortOrder[a.classification] - sortOrder[b.classification] ||
      a.minLevel - b.minLevel ||
      a.sapCode.localeCompare(b.sapCode),
  );

  const totalUniqueParts = parts.length;
  const preferredPartCount = parts.filter((p) => p.isPreferred).length;
  const cbbPartCount = parts.filter((p) => p.isCbbOrReused).length;
  const planningCbbPartCount = parts.filter((p) => p.isPlanningCbb).length;
  const deFactoReusedPartCount = parts.filter((p) => p.isDeFactoReused).length;
  const newCustomParts = parts.filter((p) => p.isNewCustom);
  const newCustomPartCount = newCustomParts.length;

  const preferredRatePct = roundRatePct(preferredPartCount, totalUniqueParts);
  const cbbReuseRatePct = roundRatePct(cbbPartCount, totalUniqueParts);
  const compositeReuseRatePct = roundRatePct(
    totalUniqueParts - newCustomPartCount,
    totalUniqueParts,
  );
  const newCustomRatePct = roundRatePct(newCustomPartCount, totalUniqueParts);

  const reuseGrade: BomReuseGrade =
    totalUniqueParts === 0 ? 'D_high_bloat' : computeReuseGrade(compositeReuseRatePct);
  const gradeMeta = REUSE_GRADE_META[reuseGrade];

  for (const code of uniquePartCodes) {
    if (partMap.get(code)?.has_bom === true && !exploded.partAccMap.get(code)?.isAssembly) {
      missingBoms.add(code);
    }
  }
  let auditStatus: BomReuseAuditStatus = 'complete';
  if (!formalSourceAvailable || (totalUniqueParts === 0 && !exploded.cycleDetected)) {
    auditStatus = 'source_unavailable';
  } else if (exploded.cycleDetected) {
    auditStatus = 'cyclic';
  } else if (!rootIsFinished) {
    auditStatus = 'non_finished_product';
  } else if (missingBoms.size) {
    auditStatus = 'source_unavailable';
  } else if (exploded.depthTruncated) {
    auditStatus = 'truncated';
  }

  const gatePassRecommended =
    auditStatus === 'complete' && rootIsFinished && gradeMeta.gatePassRecommended;

  let reviewRecommendation = gradeMeta.summary;
  if (auditStatus === 'source_unavailable') {
    reviewRecommendation = missingBoms.size
      ? `当前工厂缺少 ${missingBoms.size} 项有效 BOM，未展开的物料按叶节点计入。请补齐同厂清单后重新评审。`
      : '受控 SAP 正式主档或有效多级 BOM 数据不可用，强制拒绝通过建议，请先完成 SAP 正本同步核验。';
  } else if (auditStatus === 'cyclic') {
    reviewRecommendation =
      '检测到 BOM 循环引用（含直接自环或间接环路），强制拒绝通过建议（gate_pass_recommended=false），请先修复循环结构。';
  } else if (auditStatus === 'non_finished_product') {
    reviewRecommendation = `当前料号主档类型（${normStr(rootPart?.product_type, 32) ?? '未知'}）不属于 FERT 整机成品，仅提供诊断预览，严禁签发整机评审通过凭据（gate_pass_recommended=false）。`;
  } else if (auditStatus === 'truncated') {
    reviewRecommendation =
      'BOM 展开存在层级截断，不完整口径禁止签发通过建议（gate_pass_recommended=false）。';
  }

  return {
    summary: {
      productSapCode,
      productName: normStr(rootPart?.name, 200) ?? productSapCode,
      productType: normStr(rootPart?.product_type, 32) ?? '',
      projectCode,
      dataSource: CONTROLLED_SAP_DATA_SOURCE,
      resolvedBomKey: rootSel.resolvedBomKey,
      resolvedPlant: rootSel.resolvedPlant,
      isFinishedProduct: rootIsFinished,
      formalSourceAvailable,
      auditStatus,
      totalUniqueParts,
      preferredPartCount,
      cbbPartCount,
      planningCbbPartCount,
      deFactoReusedPartCount,
      newCustomPartCount,
      preferredRatePct,
      cbbReuseRatePct,
      compositeReuseRatePct,
      newCustomRatePct,
      reuseGrade,
      reuseGradeLabel: gradeMeta.label,
      gatePassRecommended,
      reviewRecommendation,
      maxDepthReached: exploded.maxDepthReached,
      depthTruncated: exploded.depthTruncated,
      cycleDetected: exploded.cycleDetected,
      cyclePaths: exploded.cyclePaths,
      totalBomLines: exploded.totalBomLines,
      scoredAt: new Date().toISOString(),
    },
    parts,
    newCustomParts,
  };
}

function mapSnapshotRow(raw: unknown): BomReuseSnapshotRecord {
  const p = toPlainRow(raw);
  const gradeRaw = String(p.reuse_grade ?? 'D_high_bloat') as BomReuseGrade;
  const reuseGrade: BomReuseGrade = gradeRaw in REUSE_GRADE_META ? gradeRaw : 'D_high_bloat';
  const statusRaw = String(p.audit_status ?? 'complete');
  const auditStatus: BomReuseAuditStatus = (
    BOM_REUSE_AUDIT_STATUSES as readonly string[]
  ).includes(statusRaw)
    ? (statusRaw as BomReuseAuditStatus)
    : 'complete';
  const actorName = String(p.actor_name ?? '研发架构师');

  return {
    id: Number(p.id ?? 0),
    productSapCode: String(p.product_sap_code ?? ''),
    projectCode: normStr(p.project_code, 128),
    dataSource: String(p.data_source ?? CONTROLLED_SAP_DATA_SOURCE),
    resolvedBomKey: normStr(p.resolved_bom_key, 120),
    resolvedPlant: normStr(p.resolved_plant, 32),
    depthTruncated: Boolean(p.depth_truncated),
    cycleDetected: Boolean(p.cycle_detected),
    auditStatus,
    totalUniqueParts: Number(p.total_unique_parts ?? 0),
    preferredPartCount: Number(p.preferred_part_count ?? 0),
    cbbPartCount: Number(p.cbb_part_count ?? 0),
    newCustomPartCount: Number(p.new_custom_part_count ?? 0),
    preferredRatePct: Number(p.preferred_rate_pct ?? 0),
    cbbReuseRatePct: Number(p.cbb_reuse_rate_pct ?? 0),
    reuseGrade,
    gatePassRecommended: Boolean(p.gate_pass_recommended),
    snapshotAt: toIsoTimestamp(p.snapshot_at),
    actorName,
    evaluatedByName: actorName,
    actorUserId: parseNumericUserId(p.actor_user_id),
    createdAt: toIsoTimestamp(p.created_at ?? p.createdAt ?? p.snapshot_at),
  };
}

/**
 * Recomputes the BOM reuse score server-side using the FULL controlled server depth
 * (never allows client-supplied reduced `maxDepth` to produce a passing snapshot)
 * and persists an immutable TR2/TR3 review snapshot inside a mandatory transaction.
 */
export async function saveBomReuseSnapshot(
  db: Database,
  input: BomReuseSnapshotSaveInput,
  actor: CbbTrlScoreActor,
): Promise<BomReuseSnapshotSaveResult> {
  const col = requireCbbTrlCollection(db, 'rd_bom_reuse_snapshots');

  return runInCbbTrlTransaction(db, async (tx) => {
    const score = await calculateBomReuseScore(
      db,
      {
        productSapCode: input.productSapCode,
        projectCode: input.projectCode,
        maxDepth: CBB_TRL_MAX_BOM_DEPTH,
        bomKey: input.bomKey,
        plant: input.plant,
      },
      tx,
    );

    const nowIso = new Date().toISOString();
    const s = score.summary;
    const created = await col.model.create(
      {
        product_sap_code: s.productSapCode,
        project_code: s.projectCode,
        data_source: s.dataSource,
        resolved_bom_key: s.resolvedBomKey,
        resolved_plant: s.resolvedPlant,
        depth_truncated: s.depthTruncated,
        cycle_detected: s.cycleDetected,
        audit_status: s.auditStatus,
        total_unique_parts: s.totalUniqueParts,
        preferred_part_count: s.preferredPartCount,
        cbb_part_count: s.cbbPartCount,
        new_custom_part_count: s.newCustomPartCount,
        preferred_rate_pct: s.preferredRatePct,
        cbb_reuse_rate_pct: s.cbbReuseRatePct,
        reuse_grade: s.reuseGrade,
        gate_pass_recommended: s.gatePassRecommended,
        snapshot_at: nowIso,
        actor_name: actor.name,
        actor_user_id: actor.numericUserId,
        created_at: nowIso,
      },
      buildTxOpts(tx),
    );

    return {
      snapshot: mapSnapshotRow(created),
      score,
    };
  });
}

export async function listBomReuseSnapshots(
  db: Database,
  filter: BomReuseSnapshotsFilter = {},
): Promise<BomReuseSnapshotsListResponse> {
  const col = requireCbbTrlCollection(db, 'rd_bom_reuse_snapshots');
  const rawRows = await col.model.findAll();
  const productFilter = normStr(filter.productSapCode, 80)?.toLowerCase() ?? null;
  const projectFilter = normStr(filter.projectCode, 128)?.toLowerCase() ?? null;
  const gradeFilter = normStr(filter.reuseGrade, 32) ?? null;

  let items = (Array.isArray(rawRows) ? rawRows : []).map(mapSnapshotRow);

  if (productFilter) {
    items = items.filter((r) => r.productSapCode.toLowerCase().includes(productFilter));
  }
  if (projectFilter) {
    items = items.filter((r) => (r.projectCode ?? '').toLowerCase().includes(projectFilter));
  }
  if (gradeFilter) {
    items = items.filter((r) => r.reuseGrade === gradeFilter);
  }

  items.sort((a, b) => b.snapshotAt.localeCompare(a.snapshotAt) || b.id - a.id);

  const total = items.length;
  const limit = Math.min(200, Math.max(1, filter.limit ?? 50));
  return {
    total,
    items: items.slice(0, limit),
  };
}
