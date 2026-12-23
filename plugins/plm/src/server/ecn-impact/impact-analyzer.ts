import type { Database } from '@nocobase/database';
import { isPostgresDb, runPgSelect } from '../sap-plm-service';
import type {
  ImpactedAssemblyNode,
  ImpactedComplianceCertRef,
  ImpactedExGuardLockRef,
  PartChangeImpactResult,
} from '../../shared/ecn-impact/index';
import {
  hasExComplianceSignal,
  isActiveExComplianceCert,
} from '../bom-substitute/ex-guard-evaluator';
import {
  buildTxOpts,
  EcnImpactServiceError,
  normalizeOptionalString,
  toIsoString,
  toPlain,
} from './errors';
import {
  computeRiskAndReviewDepts,
  extractEdgeFromBomRow,
  isFinishedProductNode,
  matchImpactedProjects,
  MAX_DISCOVERED_NODES,
  traverseUpwardWithCycleGuard,
  type UpwardBomEdge,
} from './impact-graph-helpers';
import { AnalyzeImpactInputSchema } from './schemas';

/**
 * Batched, cycle-safe upward BOM edge fetcher (up to 8 levels, zero N+1 queries).
 * Explicitly reports truncation if frontier node cap or depth limit is reached.
 */
export async function fetchUpwardBomGraph(
  db: Database,
  rootSapCodes: string | readonly string[],
  maxDepth: number,
  options: { transaction?: unknown; maxDiscoveredNodes?: number; requireBomCollection?: boolean } = {},
): Promise<{
  edgesByChild: Map<string, UpwardBomEdge[]>;
  feishuProjIds: Set<string>;
  parentsWithUpstream: Set<string>;
  truncated: boolean;
  truncationReasons: string[];
}> {
  const seeds = Array.from(
    new Set((Array.isArray(rootSapCodes) ? rootSapCodes : [rootSapCodes]).map((s) => s.trim()).filter(Boolean)),
  );
  const maxNodes = options.maxDiscoveredNodes ?? MAX_DISCOVERED_NODES;
  const edgesByChild = new Map<string, UpwardBomEdge[]>();
  const feishuProjIds = new Set<string>();
  const parentsWithUpstream = new Set<string>();
  const truncationReasons = new Set<string>();

  const bomCol = db.getCollection('rd_plm_bom_rows');
  if (!bomCol?.model) {
    if (options.requireBomCollection) {
      throw new EcnImpactServiceError(
        'EX_GUARD_DATA_UNAVAILABLE',
        503,
        '关键安全数据表 rd_plm_bom_rows 未注册，拒绝在缺失 BOM 关系时放行防爆核验',
      );
    }
    return {
      edgesByChild,
      feishuProjIds,
      parentsWithUpstream,
      truncated: false,
      truncationReasons: [],
    };
  }

  const txOpts = buildTxOpts(options.transaction);
  const queriedChildren = new Set<string>();
  const seenRowKeys = new Set<string>();
  let frontier: string[] = [...seeds];

  for (let wave = 0; wave < maxDepth && frontier.length > 0; wave++) {
    const batch = frontier.filter((c) => !queriedChildren.has(c));
    if (batch.length === 0) break;
    for (const c of batch) queriedChildren.add(c);

    const [byChildMat, bySapCode] = await Promise.all([
      bomCol.model.findAll({ where: { child_material: batch }, ...txOpts }),
      bomCol.model.findAll({ where: { sap_code: batch }, ...txOpts }),
    ]);

    const nextFrontier = new Set<string>();

    for (const raw of [...byChildMat, ...bySapCode]) {
      const plain = toPlain(raw);
      const dedupeKey =
        plain.id !== undefined && plain.id !== null
          ? `id:${String(plain.id)}`
          : `${String(plain.parent_material ?? plain.product_id ?? '')}::${String(
              plain.child_material ?? plain.sap_code ?? '',
            )}::${String(plain.bom_key ?? '')}::${String(plain.item_no ?? '')}::${String(
              plain.seq ?? '',
            )}::${String(plain.data_source ?? '')}`;
      if (seenRowKeys.has(dedupeKey)) continue;
      seenRowKeys.add(dedupeKey);

      for (const edge of extractEdgeFromBomRow(plain)) {
        if (!queriedChildren.has(edge.child)) continue;
        let list = edgesByChild.get(edge.child);
        if (!list) {
          list = [];
          edgesByChild.set(edge.child, list);
        }
        list.push(edge);
        if (edge.feishuProjId) feishuProjIds.add(edge.feishuProjId);
        if (!queriedChildren.has(edge.parent)) {
          nextFrontier.add(edge.parent);
        }
      }
    }

    if (nextFrontier.size > maxNodes) {
      truncationReasons.add('frontier_node_cap');
      frontier = Array.from(nextFrontier).slice(0, maxNodes);
    } else {
      frontier = Array.from(nextFrontier);
    }
  }

  // One extra batch check on remaining leaf frontier nodes to accurately compute is_top_level & depth truncation
  const unqueriedParents = frontier.filter((c) => !queriedChildren.has(c));
  if (unqueriedParents.length > 0) {
    const [byChildMat, bySapCode] = await Promise.all([
      bomCol.model.findAll({ where: { child_material: unqueriedParents }, ...txOpts }),
      bomCol.model.findAll({ where: { sap_code: unqueriedParents }, ...txOpts }),
    ]);
    for (const raw of [...byChildMat, ...bySapCode]) {
      const plain = toPlain(raw);
      for (const edge of extractEdgeFromBomRow(plain)) {
        parentsWithUpstream.add(edge.child);
        truncationReasons.add('depth_limit_reached');
      }
    }
  }
  for (const [child, list] of edgesByChild.entries()) {
    if (list.length > 0) parentsWithUpstream.add(child);
  }

  return {
    edgesByChild,
    feishuProjIds,
    parentsWithUpstream,
    truncated: truncationReasons.size > 0,
    truncationReasons: Array.from(truncationReasons),
  };
}

type MaterialImpact = PartChangeImpactResult & {
  affected_files: Array<{ file_id: string; sap_code: string; file_category: string | null; version: string | null }>;
  affected_inventory: Array<{ sap_code: string; stockQty: number; unit: string | null }>;
  summary: PartChangeImpactResult['summary'] & { file_count: number; stockQty: number };
};

function documentCode(value: unknown) {
  const code = normalizeOptionalString(value, 80);
  return code && /^[\p{L}\d_-][\p{L}\d_.-]*$/u.test(code) ? code : null;
}

/** Multi-level cycle-safe upward Where-Used impact analyzer. */
export async function analyzePartChangeImpact(
  db: Database,
  rawInput: unknown,
  options: { transaction?: unknown; maxDiscoveredNodes?: number; maxPathExpansions?: number } = {},
): Promise<MaterialImpact> {
  const parsed = AnalyzeImpactInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new EcnImpactServiceError(
      'INVALID_INPUT',
      400,
      parsed.error.issues[0]?.message ?? '变更影响分析参数校验失败',
      { issues: parsed.error.issues },
    );
  }

  const { part_sap_code: partSapCode, max_depth: maxDepth } = parsed.data;
  const txOpts = buildTxOpts(options.transaction);

  const {
    edgesByChild,
    feishuProjIds,
    parentsWithUpstream,
    truncated: graphTruncated,
    truncationReasons: graphTruncReasons,
  } = await fetchUpwardBomGraph(db, partSapCode, maxDepth, {
    transaction: options.transaction,
    maxDiscoveredNodes: options.maxDiscoveredNodes,
  });

  const {
    accumulators,
    reachedDepth,
    cycleDetected,
    cyclesSkipped,
    truncated: travTruncated,
    truncationReasons: travTruncReasons,
  } = traverseUpwardWithCycleGuard(partSapCode, edgesByChild, maxDepth, {
    maxDiscoveredNodes: options.maxDiscoveredNodes,
    maxPathExpansions: options.maxPathExpansions,
  });
  const truncationReasons = Array.from(new Set([...graphTruncReasons, ...travTruncReasons]));
  const truncated = graphTruncated || travTruncated;

  const ancestorCodes = Array.from(accumulators.keys());
  const allCodes = [partSapCode, ...ancestorCodes];

  const partsCol = db.getCollection('rd_plm_parts');
  const certsCol = db.getCollection('rd_plm_compliance_certs');
  const locksCol = db.getCollection('rd_plm_ex_guard_locks');
  const projectsCol = db.getCollection('rd_projects');

  const filesCol = db.getCollection('rd_plm_files');
  const [rawParts, rawCerts, rawLocks, rawProjects, rawFiles, inventory] = await Promise.all([
    partsCol?.model
      ? partsCol.model.findAll({ where: { sap_code: allCodes }, ...txOpts })
      : Promise.resolve([]),
    certsCol?.model
      ? certsCol.model.findAll({ where: { material: allCodes }, ...txOpts })
      : Promise.resolve([]),
    locksCol?.model
      ? locksCol.model.findAll({
          where: { part_sap_code: allCodes, status: 'locked' },
          ...txOpts,
        })
      : Promise.resolve([]),
    projectsCol?.model ? projectsCol.model.findAll({ ...txOpts }) : Promise.resolve([]),
    filesCol?.model.findAll({
      attributes: ['file_id', 'sap_code', 'file_category', 'version', 'is_latest', 'superseded_by_file_id'],
      where: { sap_code: allCodes, lifecycle: '已发布' },
      ...txOpts,
    }) ?? [],
    isPostgresDb(db) ? runPgSelect(db,
      'SELECT sap_code, total_stock_qty FROM rd_plm_part_inventory WHERE sap_code = ANY($1::text[]) ORDER BY sap_code',
      [allCodes], options.transaction) : [],
  ]);

  const partsBySap = new Map<string, Record<string, unknown>>();
  for (const raw of rawParts) {
    const plain = toPlain(raw);
    const code = normalizeOptionalString(plain.sap_code, 80);
    if (code) partsBySap.set(code, plain);
  }

  const allCodeSet = new Set(allCodes);
  const affectedFiles: MaterialImpact['affected_files'] = [];
  for (const raw of rawFiles) {
    const file = toPlain(raw);
    const sap = normalizeOptionalString(file.sap_code, 80);
    const id = documentCode(file.file_id);
    if (!id || !sap || !allCodeSet.has(sap) || file.is_latest === false || file.superseded_by_file_id) continue;
    affectedFiles.push({
      file_id: id, sap_code: sap, file_category: documentCode(file.file_category), version: documentCode(file.version),
    });
  }
  const affectedInventory: MaterialImpact['affected_inventory'] = [];
  for (const row of inventory) {
    const sap = String(row.sap_code);
    const stockQty = Number(row.total_stock_qty);
    if (!allCodeSet.has(sap) || !Number.isFinite(stockQty) || stockQty < 0) continue;
    affectedInventory.push({ sap_code: sap, stockQty, unit: normalizeOptionalString(partsBySap.get(sap)?.unit, 32) });
  }
  const certsByMaterial = new Map<string, ImpactedComplianceCertRef[]>();
  const affectedCerts: ImpactedComplianceCertRef[] = [];

  for (const raw of rawCerts) {
    const plain = toPlain(raw);
    const certNo = normalizeOptionalString(plain.cert_no, 120);
    const material = normalizeOptionalString(plain.material, 80);
    if (!certNo || !material) continue;
    const certRef: ImpactedComplianceCertRef = {
      id: Number.isFinite(Number(plain.id)) && Number(plain.id) > 0 ? Number(plain.id) : null,
      cert_no: certNo,
      cert_type: normalizeOptionalString(plain.cert_type, 64) ?? 'CE',
      material,
      product_name: normalizeOptionalString(plain.product_name, 160),
      authority: normalizeOptionalString(plain.authority, 160),
      status: normalizeOptionalString(plain.status, 32) ?? 'valid',
      safety_critical: Boolean(plain.safety_critical),
      is_ex_cert: isActiveExComplianceCert(plain),
      expires_at: plain.expires_at ? toIsoString(plain.expires_at) : null,
    };
    affectedCerts.push(certRef);
    const list = certsByMaterial.get(material);
    if (list) list.push(certRef);
    else certsByMaterial.set(material, [certRef]);
  }

  const affectedExLocks: ImpactedExGuardLockRef[] = [];
  const lockIdsByCode = new Map<string, number[]>();
  for (const raw of rawLocks) {
    const plain = toPlain(raw);
    const lockPart = normalizeOptionalString(plain.part_sap_code, 80);
    const lockParent = normalizeOptionalString(plain.parent_sap_code, 80);
    if (!lockPart) continue;
    if (lockParent && !allCodeSet.has(lockParent)) continue;
    const lockId = Number(plain.id ?? 0);
    affectedExLocks.push({
      id: lockId,
      parent_sap_code: lockParent,
      part_sap_code: lockPart,
      guard_type: normalizeOptionalString(plain.guard_type, 40) ?? 'ex_proof_cdf',
      cert_no: normalizeOptionalString(plain.cert_no, 120),
      allow_substitute_with_ecr: Boolean(plain.allow_substitute_with_ecr),
      reason: normalizeOptionalString(plain.reason, 500),
      status: normalizeOptionalString(plain.status, 32) ?? 'locked',
    });
    const targetCode = lockParent ?? lockPart;
    const list = lockIdsByCode.get(targetCode);
    if (list) list.push(lockId);
    else lockIdsByCode.set(targetCode, [lockId]);
  }

  const rootPartPlain = partsBySap.get(partSapCode) ?? null;
  const rootExSignal = hasExComplianceSignal(rootPartPlain);
  const rootExCerts = (certsByMaterial.get(partSapCode) ?? []).filter((c) => c.is_ex_cert);
  const rootGlobalLocks = affectedExLocks.filter(
    (l) => l.part_sap_code === partSapCode && l.parent_sap_code === null,
  );

  const affectedAssemblies: ImpactedAssemblyNode[] = Array.from(accumulators.values())
    .map((acc) => {
      const partRow = partsBySap.get(acc.sapCode);
      const productType = normalizeOptionalString(partRow?.product_type, 32);
      const isTopLevel = !parentsWithUpstream.has(acc.sapCode);
      const isFinished = isFinishedProductNode(acc.sapCode, productType);
      const nodeSignal = hasExComplianceSignal(partRow);
      const nodeCerts = certsByMaterial.get(acc.sapCode) ?? [];
      const nodeExCerts = nodeCerts.filter((c) => c.is_ex_cert);
      const uniqueLockIds = Array.from(
        new Set([...(lockIdsByCode.get(acc.sapCode) ?? []), ...rootGlobalLocks.map((l) => l.id)]),
      );
      const signals = [
        ...nodeSignal.signals,
        ...nodeExCerts.map((c) => `防爆证书:${c.cert_no}`),
        ...(uniqueLockIds.length > 0 ? [`防爆禁替锁:${uniqueLockIds.length}条`] : []),
      ];

      return {
        sap_code: acc.sapCode,
        name: normalizeOptionalString(partRow?.name, 200) ?? acc.fallbackName ?? acc.sapCode,
        product_type: productType,
        category: normalizeOptionalString(partRow?.category, 80),
        lifecycle: normalizeOptionalString(partRow?.lifecycle, 40),
        min_depth: acc.minDepth,
        max_depth: acc.maxDepth,
        per_unit_qty: acc.perUnitQty,
        unit: acc.unit,
        is_finished_product: isFinished,
        is_top_level: isTopLevel,
        data_sources: Array.from(acc.dataSources).sort(),
        sample_path: acc.samplePath,
        ex_protected:
          nodeSignal.matched ||
          nodeExCerts.length > 0 ||
          uniqueLockIds.length > 0 ||
          rootExSignal.matched ||
          rootExCerts.length > 0,
        ex_signals: Array.from(new Set(signals)),
        cert_nos: nodeCerts.map((c) => c.cert_no),
        lock_ids: uniqueLockIds,
      };
    })
    .sort((a, b) => {
      if (a.is_finished_product !== b.is_finished_product) return a.is_finished_product ? -1 : 1;
      if (a.min_depth !== b.min_depth) return a.min_depth - b.min_depth;
      return a.sap_code.localeCompare(b.sap_code);
    });

  const affectedFinishedProducts = affectedAssemblies.filter((a) => a.is_finished_product);
  const affectedProjects = matchImpactedProjects(
    rawProjects,
    feishuProjIds,
    affectedFinishedProducts,
    affectedAssemblies,
  );

  const exCertCount = affectedCerts.filter((c) => c.is_ex_cert && c.status !== 'expired').length;
  const hasExImpact =
    rootExSignal.matched ||
    exCertCount > 0 ||
    affectedExLocks.length > 0 ||
    affectedAssemblies.some((a) => a.ex_protected);

  const { riskScore, riskLevel, reviewDepts } = computeRiskAndReviewDepts({
    partPlain: rootPartPlain,
    finishedProducts: affectedFinishedProducts,
    assemblies: affectedAssemblies,
    projects: affectedProjects,
    certs: affectedCerts,
    exLocks: affectedExLocks,
    reachedDepth,
    hasExImpact,
  });

  return {
    part_sap_code: partSapCode,
    part_name: normalizeOptionalString(rootPartPlain?.name, 200) ?? partSapCode,
    part_rev: normalizeOptionalString(rootPartPlain?.rev, 32),
    part_category: normalizeOptionalString(rootPartPlain?.category, 80),
    part_tool: normalizeOptionalString(rootPartPlain?.tool, 80),
    part_lifecycle: normalizeOptionalString(rootPartPlain?.lifecycle, 40),
    max_depth_used: maxDepth,
    reached_depth: reachedDepth,
    cycle_detected: cycleDetected,
    cycles_skipped: cyclesSkipped,
    truncated,
    truncation_reasons: truncationReasons,
    affected_assemblies: affectedAssemblies,
    affected_finished_products: affectedFinishedProducts,
    affected_projects: affectedProjects,
    affected_certs: affectedCerts,
    affected_files: affectedFiles,
    affected_inventory: affectedInventory,
    affected_ex_locks: affectedExLocks,
    has_ex_impact: hasExImpact,
    risk_score: riskScore,
    risk_level: riskLevel,
    recommended_review_depts: reviewDepts,
    summary: {
      assembly_count: affectedAssemblies.length,
      finished_product_count: affectedFinishedProducts.length,
      active_project_count: affectedProjects.length,
      cert_count: affectedCerts.length,
      file_count: affectedFiles.length,
      stockQty: affectedInventory.reduce((sum, row) => sum + row.stockQty, 0),
      ex_cert_count: exCertCount,
      ex_lock_count: affectedExLocks.length,
    },
  };
}
