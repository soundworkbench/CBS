import type { Database } from '@nocobase/database';
import type { MassReplaceExBlockedParent } from '../../shared/ecn-impact/index';
import {
  hasExComplianceSignal,
  isActiveExComplianceCert,
} from '../bom-substitute/ex-guard-evaluator';
import { isPostgresDb } from '../sap-plm-service';
import {
  doesEcnCoverMassReplaceTarget,
  evaluateApprovedEcnOverride,
  verifyEcnReplacementScope,
  type EcnOverrideEvaluation,
  type EcnReplacementScopeCheck,
  type StructuredEcnChangeEntry,
  type VerifiedEcrContext,
} from './ecn-override-policy';
import {
  buildLockTxOpts,
  buildTxOpts,
  EcnImpactServiceError,
  normalizeOptionalString,
  toPlain,
} from './errors';
import { fetchUpwardBomGraph } from './impact-analyzer';
import type { UpwardBomEdge } from './impact-graph-helpers';

export {
  doesEcnCoverMassReplaceTarget,
  evaluateApprovedEcnOverride,
  verifyEcnReplacementScope,
  type EcnOverrideEvaluation,
  type EcnReplacementScopeCheck,
  type StructuredEcnChangeEntry,
  type VerifiedEcrContext,
};

export interface ParentExGuardDecision {
  blocked: boolean;
  exTriggered: boolean;
  overrideEcnNo: string | null;
  overrideEcrNo: string | null;
  blockInfo: MassReplaceExBlockedParent | null;
}

export interface BatchExContext {
  edgesByChild: Map<string, UpwardBomEdge[]>;
  ancestorsBySap: Map<string, string[]>;
  ancestorsTruncatedBySap: Set<string>;
  sapIntermediatesByParent: Map<string, string[]>;
  draftIntermediatesByParent: Map<string, string[]>;
  intermediatesByParent: Map<string, string[]>;
  fetchedNodeSet: Set<string>;
  partsBySap: Map<string, Record<string, unknown>>;
  activeCertsByMaterial: Map<string, Record<string, unknown>[]>;
  lockedGuards: Array<{
    id: number;
    parent_sap_code: string | null;
    part_sap_code: string;
    guard_type: string;
    cert_no: string | null;
    allow_substitute_with_ecr: boolean;
    reason: string | null;
  }>;
  pathTruncated: boolean;
  truncationReasons: string[];
}

export function collectReachableUpwardWithStatus(
  start: string,
  edgesByChild: Map<string, UpwardBomEdge[]>,
  maxDepth = 8,
  maxNodes = 300,
): { nodes: Set<string>; truncated: boolean } {
  const visited = new Set<string>();
  const seen = new Set<string>([start]);
  let truncated = false;
  const queue: Array<{ node: string; depth: number }> = [{ node: start, depth: 0 }];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const edges = edgesByChild.get(cur.node) ?? [];
    if (cur.depth >= maxDepth) {
      if (edges.some((e) => !seen.has(e.parent))) truncated = true;
      continue;
    }
    for (const edge of edges) {
      if (seen.has(edge.parent)) continue;
      if (visited.size >= maxNodes) {
        truncated = true;
        break;
      }
      seen.add(edge.parent);
      visited.add(edge.parent);
      queue.push({ node: edge.parent, depth: cur.depth + 1 });
    }
  }
  return { nodes: visited, truncated };
}

export function inspectSharedBindingUpstream(
  bindingParent: string,
  exCtx: BatchExContext,
): { upstreamCodes: string[]; truncated: boolean; reasons: string[] } {
  const upward = collectReachableUpwardWithStatus(bindingParent, exCtx.edgesByChild, 8);
  const upstreamCodes = Array.from(new Set([bindingParent, ...upward.nodes]));
  const reasons: string[] = [];
  if (exCtx.pathTruncated) reasons.push(...exCtx.truncationReasons);
  if (upward.truncated || exCtx.ancestorsTruncatedBySap.has(bindingParent)) {
    reasons.push('binding_upstream_truncated');
  }
  if (upstreamCodes.some((c) => !exCtx.fetchedNodeSet.has(c))) reasons.push('unfetched_upstream_node');
  return { upstreamCodes, truncated: reasons.length > 0, reasons: Array.from(new Set(reasons)) };
}

/**
 * Computes ALL nodes lying on any directed upward SAP BOM path `oldSapCode -> ... -> targetParent`,
 * preserving single-origin depth/node truncation status.
 */
export function computeIntermediateNodes(
  oldSapCode: string,
  targetParent: string,
  edgesByChild: Map<string, UpwardBomEdge[]>,
): { nodes: string[]; truncated: boolean } {
  const forward = collectReachableUpwardWithStatus(oldSapCode, edgesByChild, 8);
  if (!forward.nodes.has(targetParent)) return { nodes: [], truncated: forward.truncated };

  const childrenByParent = new Map<string, Set<string>>();
  for (const [child, edges] of edgesByChild.entries()) {
    for (const edge of edges) {
      let set = childrenByParent.get(edge.parent);
      if (!set) {
        set = new Set<string>();
        childrenByParent.set(edge.parent, set);
      }
      set.add(child);
    }
  }

  const backwardFromParent = new Set<string>();
  const queue: string[] = [targetParent];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const child of childrenByParent.get(cur) ?? []) {
      if (backwardFromParent.has(child)) continue;
      backwardFromParent.add(child);
      queue.push(child);
    }
  }

  const intermediates: string[] = [];
  for (const node of forward.nodes) {
    if (node !== oldSapCode && node !== targetParent && backwardFromParent.has(node)) {
      intermediates.push(node);
    }
  }
  return { nodes: intermediates, truncated: forward.truncated };
}

function requireSecurityCollection(db: Database, name: string) {
  const col = db.getCollection(name);
  if (!col?.model) {
    throw new EcnImpactServiceError(
      'EX_GUARD_DATA_UNAVAILABLE',
      503,
      `关键防爆/安规数据表 ${name} 未注册，按 Fail-Closed 原则拒绝继续核验`,
      { missingCollection: name },
    );
  }
  return col.model;
}

/**
 * P0-3: Serializes concurrent brand-new `INSERT` and `UPDATE` in `upsertExGuardLock`
 * without requiring changes to `bom-substitute/ex-guard-lock-service.ts`.
 * `LOCK TABLE ... IN SHARE MODE` allows concurrent read-only queries (`ACCESS SHARE`)
 * while strictly blocking concurrent `ROW EXCLUSIVE` writes (`INSERT`/`UPDATE`/`FOR UPDATE`).
 */
async function acquirePgExGuardTableShareLock(
  db: Database,
  transaction: unknown,
): Promise<void> {
  if (!transaction || !isPostgresDb(db) || !db.sequelize || typeof db.sequelize.query !== 'function') {
    return;
  }
  await db.sequelize.query(
    `LOCK TABLE "rd_plm_ex_guard_locks" IN SHARE MODE`,
    { transaction } as any,
  );
}

export async function loadBatchExContext(
  db: Database,
  partCodes: readonly string[],
  options: {
    oldSapCode?: string;
    targetParents?: readonly string[];
    draftIntermediatesByParent?: ReadonlyMap<string, readonly string[]>;
    transaction?: unknown;
    lockGuards?: boolean;
  } = {},
): Promise<BatchExContext> {
  // P0-3 Fail-closed: ALL security collections MUST be registered
  const partsModel = requireSecurityCollection(db, 'rd_plm_parts');
  const certsModel = requireSecurityCollection(db, 'rd_plm_compliance_certs');
  const locksModel = requireSecurityCollection(db, 'rd_plm_ex_guard_locks');
  requireSecurityCollection(db, 'rd_plm_bom_rows');

  const draftExtraCodes: string[] = [];
  if (options.draftIntermediatesByParent) {
    for (const codes of options.draftIntermediatesByParent.values()) {
      for (const c of codes) draftExtraCodes.push(c);
    }
  }

  const uniqueSeeds = Array.from(
    new Set([...partCodes, ...draftExtraCodes].map((s) => s.trim()).filter(Boolean)),
  );
  const graph = await fetchUpwardBomGraph(db, uniqueSeeds, 8, {
    transaction: options.transaction,
    requireBomCollection: true,
  });

  const ancestorsBySap = new Map<string, string[]>();
  const ancestorsTruncatedBySap = new Set<string>();
  const allNodesSet = new Set<string>(uniqueSeeds);
  for (const seed of uniqueSeeds) {
    const upward = collectReachableUpwardWithStatus(seed, graph.edgesByChild, 8);
    ancestorsBySap.set(seed, Array.from(upward.nodes));
    if (upward.truncated) ancestorsTruncatedBySap.add(seed);
    for (const a of upward.nodes) allNodesSet.add(a);
  }

  const sapIntermediatesByParent = new Map<string, string[]>();
  const draftIntermediatesByParent = new Map<string, string[]>();
  const intermediatesByParent = new Map<string, string[]>();
  if (options.oldSapCode && options.targetParents) {
    for (const parent of options.targetParents) {
      const sapMidRes = computeIntermediateNodes(options.oldSapCode, parent, graph.edgesByChild);
      if (sapMidRes.truncated) ancestorsTruncatedBySap.add(options.oldSapCode);
      const draftMids = Array.from(new Set(options.draftIntermediatesByParent?.get(parent) ?? []));
      const mergedMids = Array.from(new Set([...sapMidRes.nodes, ...draftMids]));
      sapIntermediatesByParent.set(parent, sapMidRes.nodes);
      draftIntermediatesByParent.set(parent, draftMids);
      intermediatesByParent.set(parent, mergedMids);
      for (const m of mergedMids) {
        allNodesSet.add(m);
        if (!ancestorsBySap.has(m)) {
          const mUpward = collectReachableUpwardWithStatus(m, graph.edgesByChild, 8);
          ancestorsBySap.set(m, Array.from(mUpward.nodes));
          if (mUpward.truncated) ancestorsTruncatedBySap.add(m);
        }
        for (const anc of ancestorsBySap.get(m) ?? []) allNodesSet.add(anc);
      }
    }
  }

  // Ensure EVERY node present anywhere in the fetched SAP BOM graph is included in `allNodesSet`
  // so parts, compliance certs, and Ex locks are prefetched for unselected affected products & their intermediates!
  for (const [child, edges] of graph.edgesByChild.entries()) {
    allNodesSet.add(child);
    for (const e of edges) allNodesSet.add(e.parent);
  }

  const allNodes = Array.from(allNodesSet).sort();
  const fetchedNodeSet = new Set(allNodes);
  const txOpts = buildTxOpts(options.transaction);
  const pgDialect = isPostgresDb(db);

  // P0-3 (deadlock-free lock order):
  // On PostgreSQL, acquire table-level SHARE lock to serialize concurrent INSERT/UPDATE writes
  // in `upsertExGuardLock`, then read `rd_plm_ex_guard_locks` with a PLAIN SELECT (NO FOR UPDATE!)
  // so `SHARE` never collides with `FOR UPDATE` row locks held by `upsertExGuardLock`.
  if (options.lockGuards && pgDialect) {
    await acquirePgExGuardTableShareLock(db, options.transaction);
  }
  const lockReadOpts = options.lockGuards && !pgDialect ? buildLockTxOpts(options.transaction) : txOpts;

  const [rawParts, rawCerts, rawLocksAllStatuses] = await Promise.all([
    allNodes.length > 0
      ? partsModel.findAll({ where: { sap_code: allNodes }, ...txOpts })
      : Promise.resolve([]),
    allNodes.length > 0
      ? certsModel.findAll({ where: { material: allNodes }, ...txOpts })
      : Promise.resolve([]),
    allNodes.length > 0
      ? locksModel.findAll({ where: { part_sap_code: allNodes }, ...lockReadOpts })
      : Promise.resolve([]),
  ]);

  const partsBySap = new Map<string, Record<string, unknown>>();
  for (const raw of rawParts) {
    const plain = toPlain(raw);
    const code = normalizeOptionalString(plain.sap_code, 80);
    if (code) partsBySap.set(code, plain);
  }

  const activeCertsByMaterial = new Map<string, Record<string, unknown>[]>();
  for (const raw of rawCerts) {
    const plain = toPlain(raw);
    if (String(plain.status ?? 'valid').toLowerCase() === 'expired') continue;
    const mat = normalizeOptionalString(plain.material, 80);
    if (!mat) continue;
    const list = activeCertsByMaterial.get(mat);
    if (list) list.push(plain);
    else activeCertsByMaterial.set(mat, [plain]);
  }

  const lockedGuards = rawLocksAllStatuses
    .map(toPlain)
    .filter((plain) => String(plain.status ?? '').trim() === 'locked')
    .map((plain) => ({
      id: Number(plain.id ?? 0),
      parent_sap_code: normalizeOptionalString(plain.parent_sap_code, 80),
      part_sap_code: normalizeOptionalString(plain.part_sap_code, 80) ?? '',
      guard_type: normalizeOptionalString(plain.guard_type, 40) ?? 'ex_proof_cdf',
      cert_no: normalizeOptionalString(plain.cert_no, 120),
      allow_substitute_with_ecr: Boolean(plain.allow_substitute_with_ecr),
      reason: normalizeOptionalString(plain.reason, 500),
    }));

  return {
    edgesByChild: graph.edgesByChild,
    ancestorsBySap,
    ancestorsTruncatedBySap,
    sapIntermediatesByParent,
    draftIntermediatesByParent,
    intermediatesByParent,
    fetchedNodeSet,
    partsBySap,
    activeCertsByMaterial,
    lockedGuards,
    pathTruncated: graph.truncated,
    truncationReasons: graph.truncationReasons,
  };
}

/**
 * Checks whether a disposition target parent/part (including intermediates & ancestors) hits active Ex certs.
 */
export async function findActiveExCertsForDisposition(
  db: Database,
  partSapCode: string,
  parentSapCode: string,
  transaction?: unknown,
): Promise<string[]> {
  const ctx = await loadBatchExContext(db, [partSapCode, parentSapCode], {
    oldSapCode: partSapCode,
    targetParents: [parentSapCode],
    transaction,
  });
  const inspectCodes = new Set<string>([
    partSapCode,
    parentSapCode,
    ...(ctx.intermediatesByParent.get(parentSapCode) ?? []),
    ...(ctx.ancestorsBySap.get(parentSapCode) ?? []),
  ]);
  const certNos: string[] = [];
  for (const code of inspectCodes) {
    for (const cert of ctx.activeCertsByMaterial.get(code) ?? []) {
      if (isActiveExComplianceCert(cert)) {
        const no = normalizeOptionalString(cert.cert_no, 120);
        if (no) certNos.push(no);
      }
    }
  }
  return Array.from(new Set(certNos));
}

/**
 * Evaluates Ex-proof hard isolation for a single target parent across the FULL BOM path:
 * `oldSapCode -> intermediate sub-assemblies -> parentSapCode -> upward ancestors`.
 */
export function evaluateParentExIsolation(params: {
  oldSapCode: string;
  newSapCode: string;
  parentSapCode: string;
  ecnNo: string | null;
  ecnEval: EcnOverrideEvaluation;
  exCtx: BatchExContext;
  extraInspectionNodes?: readonly string[];
}): ParentExGuardDecision {
  const { oldSapCode, newSapCode, parentSapCode, ecnEval, exCtx, extraInspectionNodes = [] } =
    params;
  const precomputedMids = exCtx.intermediatesByParent.get(parentSapCode);
  const midRes = precomputedMids
    ? { nodes: precomputedMids, truncated: exCtx.ancestorsTruncatedBySap.has(oldSapCode) }
    : computeIntermediateNodes(oldSapCode, parentSapCode, exCtx.edgesByChild);
  const intermediates = midRes.nodes;
  let singleOriginTruncated = midRes.truncated || exCtx.ancestorsTruncatedBySap.has(parentSapCode);
  const intermediateAncestors: string[] = [];
  for (const m of intermediates) {
    const preM = exCtx.ancestorsBySap.get(m);
    if (preM) {
      if (exCtx.ancestorsTruncatedBySap.has(m)) singleOriginTruncated = true;
      intermediateAncestors.push(...preM);
    } else {
      const dynM = collectReachableUpwardWithStatus(m, exCtx.edgesByChild, 8);
      if (dynM.truncated) singleOriginTruncated = true;
      intermediateAncestors.push(...dynM.nodes);
    }
  }
  const precomputedAncs = exCtx.ancestorsBySap.get(parentSapCode);
  const dynamicAncs = precomputedAncs
    ? { nodes: new Set(precomputedAncs), truncated: exCtx.ancestorsTruncatedBySap.has(parentSapCode) }
    : collectReachableUpwardWithStatus(parentSapCode, exCtx.edgesByChild, 8);
  if (dynamicAncs.truncated) singleOriginTruncated = true;
  const parentAncestors = Array.from(dynamicAncs.nodes);
  const fullInspectionOrder = Array.from(
    new Set([
      oldSapCode,
      ...extraInspectionNodes,
      ...intermediates,
      ...intermediateAncestors,
      parentSapCode,
      ...parentAncestors,
    ]),
  );
  const fullInspectionSet = new Set(fullInspectionOrder);
  const hasUnfetchedPathNode = fullInspectionOrder.some((c) => !exCtx.fetchedNodeSet.has(c));
  const effectivePathTruncated = exCtx.pathTruncated || singleOriginTruncated || hasUnfetchedPathNode;
  const parentName = normalizeOptionalString(exCtx.partsBySap.get(parentSapCode)?.name, 200);

  // 1. Explicit locks anywhere on the full BOM path (SAP + draft intermediates + upward ancestors)
  const matchedLocks = exCtx.lockedGuards.filter(
    (lock) =>
      fullInspectionSet.has(lock.part_sap_code) &&
      (lock.parent_sap_code === null || fullInspectionSet.has(lock.parent_sap_code)),
  );

  // 1a. Absolute locks ALWAYS take highest priority
  if (matchedLocks.length > 0 && !matchedLocks.every((l) => l.allow_substitute_with_ecr)) {
    const primaryLock = matchedLocks.find((l) => !l.allow_substitute_with_ecr) ?? matchedLocks[0]!;
    const lockIds = matchedLocks.map((l) => l.id);
    const certNo = matchedLocks.find((l) => l.cert_no)?.cert_no ?? null;
    return {
      blocked: true,
      exTriggered: true,
      overrideEcnNo: null,
      overrideEcrNo: null,
      blockInfo: {
        parent_sap_code: parentSapCode,
        parent_name: parentName,
        guard_source: 'explicit_lock',
        guard_type: primaryLock.guard_type,
        cert_no: certNo,
        lock_ids: lockIds,
        allow_ecn_override: false,
        reason: primaryLock.reason
          ? `命中防爆/安规绝对禁替锁：${primaryLock.reason}（批量替料强制拦截）`
          : `整机 ${parentSapCode} 及其组件链路命中防爆绝对禁替锁，禁止跨整机批量替料`,
      },
    };
  }

  // 1b. P0-3: Path truncation or incomplete prefetch MUST precede any ECN-overridable early allow,
  // because unexplored upstream branches may contain an absolute Ex lock.
  if (effectivePathTruncated) {
    const reasons = [
      ...exCtx.truncationReasons,
      ...(singleOriginTruncated ? ['depth_limit_reached'] : []),
      ...(hasUnfetchedPathNode ? ['unfetched_path_node'] : []),
    ];
    return {
      blocked: true,
      exTriggered: true,
      overrideEcnNo: null,
      overrideEcrNo: null,
      blockInfo: {
        parent_sap_code: parentSapCode,
        parent_name: parentName,
        guard_source: 'path_truncated',
        guard_type: 'ex_proof_cdf',
        cert_no: matchedLocks.find((l) => l.cert_no)?.cert_no ?? null,
        lock_ids: matchedLocks.map((l) => l.id),
        allow_ecn_override: false,
        reason: `BOM 上溯链路存在截断或不完整（${Array.from(new Set(reasons)).join('/')}），无法排除未探明分支上的防爆禁替风险，按 Fail-Closed 策略强制拦截`,
      },
    };
  }

  const scopeCheck = verifyEcnReplacementScope(ecnEval, oldSapCode, newSapCode, parentSapCode);

  if (matchedLocks.length > 0) {
    const primaryLock = matchedLocks[0]!;
    const lockIds = matchedLocks.map((l) => l.id);
    const certNo = matchedLocks.find((l) => l.cert_no)?.cert_no ?? null;

    if (!scopeCheck.valid) {
      return {
        blocked: true,
        exTriggered: true,
        overrideEcnNo: null,
        overrideEcrNo: null,
        blockInfo: {
          parent_sap_code: parentSapCode,
          parent_name: parentName,
          guard_source: 'explicit_lock',
          guard_type: primaryLock.guard_type,
          cert_no: certNo,
          lock_ids: lockIds,
          allow_ecn_override: true,
          reason: `整机 ${parentSapCode} 命中防爆禁替锁，${scopeCheck.reason ?? '缺少有效替换审批'}`,
        },
      };
    }

    return {
      blocked: false,
      exTriggered: true,
      overrideEcnNo: scopeCheck.overrideEcnNo,
      overrideEcrNo: scopeCheck.overrideEcrNo,
      blockInfo: null,
    };
  }

  // 3. Active Ex-proof compliance certs anywhere on the full BOM path (including intermediate sub-assemblies!)
  for (const code of fullInspectionOrder) {
    const activeExCert = (exCtx.activeCertsByMaterial.get(code) ?? []).find(isActiveExComplianceCert);
    if (activeExCert) {
      const certNo = normalizeOptionalString(activeExCert.cert_no, 120);
      if (!scopeCheck.valid) {
        return {
          blocked: true,
          exTriggered: true,
          overrideEcnNo: null,
          overrideEcrNo: null,
          blockInfo: {
            parent_sap_code: parentSapCode,
            parent_name: parentName,
            guard_source: 'compliance_cert',
            guard_type: 'ex_proof_cdf',
            cert_no: certNo,
            lock_ids: [],
            allow_ecn_override: true,
            reason: `链路节点 ${code} 关联有效防爆认证证书 ${certNo ?? ''}，${scopeCheck.reason ?? '缺少有效替换审批'}`,
          },
        };
      }
      return {
        blocked: false,
        exTriggered: true,
        overrideEcnNo: scopeCheck.overrideEcnNo,
        overrideEcrNo: scopeCheck.overrideEcrNo,
        blockInfo: null,
      };
    }
  }

  // 4. Ex compliance signals anywhere on the full BOM path
  for (const code of fullInspectionOrder) {
    const sig = hasExComplianceSignal(exCtx.partsBySap.get(code));
    if (sig.matched) {
      if (!scopeCheck.valid) {
        return {
          blocked: true,
          exTriggered: true,
          overrideEcnNo: null,
          overrideEcrNo: null,
          blockInfo: {
            parent_sap_code: parentSapCode,
            parent_name: parentName,
            guard_source: 'part_compliance',
            guard_type: 'ex_proof_cdf',
            cert_no: null,
            lock_ids: [],
            allow_ecn_override: true,
            reason: `链路节点 ${code} 触发防爆合规护栏（${sig.signals.join('/')}），${scopeCheck.reason ?? '缺少有效替换审批'}`,
          },
        };
      }
      return {
        blocked: false,
        exTriggered: true,
        overrideEcnNo: scopeCheck.overrideEcnNo,
        overrideEcrNo: scopeCheck.overrideEcrNo,
        blockInfo: null,
      };
    }
  }

  return {
    blocked: false,
    exTriggered: false,
    overrideEcnNo: null,
    overrideEcrNo: null,
    blockInfo: null,
  };
}
