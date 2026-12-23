import type { Database } from '@nocobase/database';
import type { WorkbenchActor } from '../auth-helpers';
import {
  filterDomainEdgesForCycleCheck,
  hasPathInSubstituteGraph,
} from '../bom-substitute/bom-graph-helpers';
import { recordSubstituteAudit } from '../bom-substitute/ex-guard-evaluator';
import { mapSubstituteRecord } from '../bom-substitute/schemas';
import {
  assertCasAffectedOne,
  buildLockTxOpts,
  buildTxOpts,
  EcnImpactServiceError,
  normalizeOptionalString,
  toPlain,
} from './errors';
import {
  collectReachableUpwardWithStatus,
  computeIntermediateNodes,
  evaluateParentExIsolation,
  inspectSharedBindingUpstream,
  type BatchExContext,
  type EcnOverrideEvaluation,
} from './ex-policy';
import { isFinishedProductNode } from './impact-graph-helpers';

export interface DraftParentBindingResult {
  verified: boolean;
  parentSapCode: string | null;
  draftCode: string | null;
  planningModelCode: string | null;
  reason: string | null;
}

/**
 * P0-2 / P1-7: Strictly resolves a draft EBOM header to a VERIFIED finished product (`FERT`)
 * registered in `rd_plm_parts` via `planning_model_code`.
 * NEVER treats an arbitrary/auto-generated `draft_code` or unverified text as a finished product SAP code.
 */
export function resolveVerifiedDraftParentBinding(
  header: Record<string, unknown>,
  partsBySap: ReadonlyMap<string, Record<string, unknown>>,
): DraftParentBindingResult {
  const draftCode = normalizeOptionalString(header.draft_code, 80);
  const planningCode = normalizeOptionalString(header.planning_model_code, 80);

  if (!planningCode) {
    return {
      verified: false,
      parentSapCode: null,
      draftCode,
      planningModelCode: null,
      reason: `草稿 BOM (${draftCode ?? '未命名'}) 未绑定规划型号 planning_model_code，无法唯一归属整机，保留草稿不写入`,
    };
  }

  const partRow = partsBySap.get(planningCode);
  if (!partRow) {
    return {
      verified: false,
      parentSapCode: null,
      draftCode,
      planningModelCode: planningCode,
      reason: `草稿 BOM (${draftCode ?? planningCode}) 绑定的规划型号 ${planningCode} 未在物料主数据 rd_plm_parts 中登记，无法验证整机身份，保留草稿不写入`,
    };
  }

  const productType = normalizeOptionalString(partRow.product_type, 32);
  if (!isFinishedProductNode(planningCode, productType)) {
    return {
      verified: false,
      parentSapCode: null,
      draftCode,
      planningModelCode: planningCode,
      reason: `草稿 BOM (${draftCode ?? planningCode}) 绑定的 ${planningCode}（类型 ${productType ?? '未知'}）不是经核验的 FERT 整机成品，保留草稿不写入`,
    };
  }

  return {
    verified: true,
    parentSapCode: planningCode,
    draftCode,
    planningModelCode: planningCode,
    reason: null,
  };
}

/**
 * P0-3C: Walks `parent_row_id` upward inside a draft EBOM tree from every row matching `oldSapCode`
 * to collect all draft-only intermediate assembly `sap_code`s (cycle-safe).
 */
export function collectDraftRowAncestorCodes(
  allDraftRows: readonly Record<string, unknown>[],
  oldSapCode: string,
): string[] {
  const rowById = new Map<number, Record<string, unknown>>();
  for (const row of allDraftRows) {
    const idNum = Number(row.id);
    if (Number.isInteger(idNum) && idNum > 0) {
      rowById.set(idNum, row);
    }
  }

  const ancestors = new Set<string>();
  for (const row of allDraftRows) {
    if (normalizeOptionalString(row.sap_code, 80) !== oldSapCode) continue;
    const visitedIds = new Set<number>();
    const startId = Number(row.id);
    if (Number.isInteger(startId) && startId > 0) visitedIds.add(startId);

    let parentId = Number(row.parent_row_id);
    let hops = 0;
    while (Number.isInteger(parentId) && parentId > 0 && hops < 20) {
      if (visitedIds.has(parentId)) break;
      visitedIds.add(parentId);
      const parentRow = rowById.get(parentId);
      if (!parentRow) break;
      const parentSap = normalizeOptionalString(parentRow.sap_code, 80);
      if (parentSap && parentSap !== oldSapCode) {
        ancestors.add(parentSap);
      }
      parentId = Number(parentRow.parent_row_id);
      hops += 1;
    }
  }

  return Array.from(ancestors).sort();
}

/**
 * Shared concurrency protocol with `draft-ebom` (`freezeDraftBom` / `updateDraftBomRow`, P0-4):
 * 1) Lock `rd_plm_draft_boms` headers in sorted `id ASC` order with `FOR UPDATE`.
 * 2) Inside the lock, re-verify `status === 'draft'` AND verified finished-product ownership === `parentSapCode`.
 * 3) Lock all rows of that draft BOM in sorted `id ASC` order with `FOR UPDATE`.
 * 4) Re-verify draft `parent_row_id` ancestor chain did not introduce any unevaluated intermediate assembly.
 * 5) Atomically CAS-bump header `lock_version` with `WHERE id AND lock_version AND status = 'draft'`.
 * 6) Atomically CAS-update each matching row with `WHERE id AND draft_bom_id AND lock_version`.
 */
export async function applyMassReplaceToDraftBoms(params: {
  db: Database;
  tx: unknown;
  parentSapCode: string;
  candidateDraftBomIds: readonly number[];
  blockedDraftBomIds: ReadonlySet<number>;
  verifiedPartsBySap: ReadonlyMap<string, Record<string, unknown>>;
  evaluatedDraftIntermediates: ReadonlySet<string>;
  oldSapCode: string;
  newSapCode: string;
  newPartName: string | null;
  auditTag: string;
}): Promise<{ updatedDraftBomIds: number[]; draftRowsUpdated: number }> {
  const {
    db,
    tx,
    parentSapCode,
    candidateDraftBomIds,
    blockedDraftBomIds,
    verifiedPartsBySap,
    evaluatedDraftIntermediates,
    oldSapCode,
    newSapCode,
    newPartName,
    auditTag,
  } = params;

  const draftBomsCol = db.getCollection('rd_plm_draft_boms');
  const draftRowsCol = db.getCollection('rd_plm_draft_bom_rows');
  if (!draftBomsCol?.model || !draftRowsCol?.model) {
    return { updatedDraftBomIds: [], draftRowsUpdated: 0 };
  }

  const sortedBomIds = Array.from(new Set(candidateDraftBomIds))
    .filter((id) => Number.isInteger(id) && id > 0 && !blockedDraftBomIds.has(id))
    .sort((a, b) => a - b);

  const updatedDraftBomIds: number[] = [];
  let draftRowsUpdated = 0;

  for (const draftBomId of sortedBomIds) {
    const lockedHeaderRaw = await draftBomsCol.model.findOne({
      where: { id: draftBomId },
      ...buildLockTxOpts(tx),
    });
    if (!lockedHeaderRaw) continue;
    const lockedHeader = toPlain(lockedHeaderRaw);

    const currentStatus = String(lockedHeader.status ?? '').trim();
    if (currentStatus !== 'draft') {
      throw new EcnImpactServiceError(
        'DRAFT_BOM_CONCURRENTLY_FROZEN',
        409,
        `草稿 BOM #${draftBomId} 当前状态为「${currentStatus}」（已冻结或已转正），拒绝写入替料变更`,
        { draft_bom_id: draftBomId, status: currentStatus },
      );
    }

    const binding = resolveVerifiedDraftParentBinding(lockedHeader, verifiedPartsBySap);
    if (!binding.verified || binding.parentSapCode !== parentSapCode) {
      throw new EcnImpactServiceError(
        'DRAFT_BOM_OWNER_MISMATCH',
        409,
        `草稿 BOM #${draftBomId} 锁定后核验归属为 ${binding.parentSapCode ?? '未核验'}，与目标整机 ${parentSapCode} 不一致`,
        { draft_bom_id: draftBomId, locked_owner: binding.parentSapCode, parent_sap_code: parentSapCode },
      );
    }

    const lockedRowsRaw = await draftRowsCol.model.findAll({
      where: { draft_bom_id: draftBomId },
      ...buildLockTxOpts(tx),
    });
    const lockedRowsPlain = lockedRowsRaw.map(toPlain);

    // P0-3C: Ensure concurrent parent_row_id reparenting did not introduce an unevaluated intermediate assembly
    const lockedAncestors = collectDraftRowAncestorCodes(lockedRowsPlain, oldSapCode);
    const unexpectedAncestors = lockedAncestors.filter(
      (code) => code !== parentSapCode && !evaluatedDraftIntermediates.has(code),
    );
    if (unexpectedAncestors.length > 0) {
      throw new EcnImpactServiceError(
        'DRAFT_BOM_CONCURRENTLY_MODIFIED',
        409,
        `草稿 BOM #${draftBomId} 的父行树结构已并发变更（新增未核验中间组件 ${unexpectedAncestors.join('、')}），请重新预演后执行`,
        { draft_bom_id: draftBomId, unexpected_ancestors: unexpectedAncestors },
      );
    }

    const matchingRows = lockedRowsPlain
      .filter((r) => normalizeOptionalString(r.sap_code, 80) === oldSapCode)
      .sort((a, b) => Number(a.id) - Number(b.id));

    if (matchingRows.length === 0) continue;

    const headerLock = Math.max(1, Number(lockedHeader.lock_version ?? 1));
    const headerCasRes = await draftBomsCol.model.update(
      { lock_version: headerLock + 1 },
      {
        where: { id: draftBomId, lock_version: headerLock, status: 'draft' },
        ...buildTxOpts(tx),
      },
    );
    assertCasAffectedOne(headerCasRes, `草稿 BOM #${draftBomId}`, headerLock);

    for (const lockedRow of matchingRows) {
      const rowId = Number(lockedRow.id);
      const rowLock = Math.max(1, Number(lockedRow.lock_version ?? 1));
      const existingNotes = String(lockedRow.notes ?? '').trim();
      const nextNotes = existingNotes ? `${existingNotes}\n${auditTag}` : auditTag;
      const rowCasRes = await draftRowsCol.model.update(
        {
          sap_code: newSapCode,
          part_name: newPartName ?? String(lockedRow.part_name ?? newSapCode),
          notes: nextNotes,
          lock_version: rowLock + 1,
        },
        {
          where: { id: rowId, draft_bom_id: draftBomId, lock_version: rowLock },
          ...buildTxOpts(tx),
        },
      );
      assertCasAffectedOne(rowCasRes, `草稿 BOM 行 #${rowId}`, rowLock);
      draftRowsUpdated += 1;
    }

    updatedDraftBomIds.push(draftBomId);
  }

  return { updatedDraftBomIds, draftRowsUpdated };
}

interface ConcreteBomRowBinding {
  bomRowId: number;
  immediateParent: string;
  isIndirect: boolean;
}

/**
 * P1-6: Resolves concrete positive integer `rd_plm_bom_rows.id` rows using `oldSapCode`
 * under `parentSapCode` (either directly on `parentSapCode` or via an intermediate sub-assembly
 * on the `oldSapCode -> subAssembly -> ... -> parentSapCode` path).
 * NEVER synthesizes a `bom_row_id = NULL` fallback!
 */
async function resolveConcreteBomRowBindings(
  db: Database,
  parentSapCode: string,
  oldSapCode: string,
  intermediates: readonly string[],
  tx: unknown,
): Promise<ConcreteBomRowBinding[]> {
  const bomCol = db.getCollection('rd_plm_bom_rows');
  if (!bomCol?.model) return [];
  const txOpts = buildTxOpts(tx);
  const [byChild, bySap] = await Promise.all([
    bomCol.model.findAll({ where: { child_material: oldSapCode }, ...txOpts }),
    bomCol.model.findAll({ where: { sap_code: oldSapCode }, ...txOpts }),
  ]);

  const intermediateSet = new Set(intermediates);
  const seenIds = new Set<number>();
  const bindings: ConcreteBomRowBinding[] = [];

  for (const raw of [...byChild, ...bySap]) {
    const plain = toPlain(raw);
    const idNum = Number(plain.id);
    if (!Number.isInteger(idNum) || idNum <= 0 || seenIds.has(idNum)) continue;
    const immediateParent =
      normalizeOptionalString(plain.parent_material, 80) ??
      normalizeOptionalString(plain.product_id, 80);
    if (!immediateParent) continue;

    if (immediateParent === parentSapCode) {
      seenIds.add(idNum);
      bindings.push({ bomRowId: idNum, immediateParent, isIndirect: false });
    } else if (intermediateSet.has(immediateParent)) {
      seenIds.add(idNum);
      bindings.push({ bomRowId: idNum, immediateParent, isIndirect: true });
    }
  }

  return bindings.sort((a, b) => a.bomRowId - b.bomRowId);
}

/**
 * P0-1 & P1-6: Controlled local substitute upsert reusing `bom-substitute` domain rules:
 * - Resolves concrete `bom_row_id` (NEVER writes `bom_row_id = NULL`!).
 * - For indirect multi-level sub-assembly rows, re-verifies Ex isolation on the sub-assembly itself
 *   (preventing leakage into shared Ex-certified sibling products!).
 * - Enforces substitution graph cycle detection (`hasPathInSubstituteGraph`).
 * - Writes `rd_plm_substitute_audits` inside the same transaction.
 */
export async function applyMassReplaceToLocalSubstitutes(params: {
  db: Database;
  tx: unknown;
  parentSapCode: string;
  oldSapCode: string;
  newSapCode: string;
  ecnNo: string | null;
  ecnEval: EcnOverrideEvaluation;
  exCtx: BatchExContext;
  exTriggered: boolean;
  overrideEcrNo: string | null;
  auditTag: string;
  actor: WorkbenchActor;
  actorRoles: readonly string[];
  safeActorName: string;
}): Promise<{
  localSubId: number | null;
  action: 'created' | 'updated' | 'skipped';
  skipReason: string | null;
  writtenCount: number;
}> {
  const {
    db,
    tx,
    parentSapCode,
    oldSapCode,
    newSapCode,
    ecnNo,
    ecnEval,
    exCtx,
    exTriggered,
    overrideEcrNo,
    auditTag,
    actor,
    actorRoles,
    safeActorName,
  } = params;

  const subsCol = db.getCollection('rd_plm_bom_substitutes');
  if (!subsCol?.model) {
    return {
      localSubId: null,
      action: 'skipped',
      skipReason: '替代料台账表未注册，已跳过',
      writtenCount: 0,
    };
  }

  if (exTriggered && !overrideEcrNo) {
    return {
      localSubId: null,
      action: 'skipped',
      skipReason: '防爆受控整机写入行级替代需关联已批 ECR (source_ecr_no)，已跳过',
      writtenCount: 0,
    };
  }

  // P1-6: Strictly use SAP BOM intermediates (NEVER draft-only parent_row_id paths) to bind formal rd_plm_bom_rows!
  const sapIntermediates = exCtx.sapIntermediatesByParent.get(parentSapCode) ?? [];
  const concreteBindings = await resolveConcreteBomRowBindings(
    db,
    parentSapCode,
    oldSapCode,
    sapIntermediates,
    tx,
  );

  // P1-6: NEVER create/update a bom_row_id = NULL substitute!
  if (concreteBindings.length === 0) {
    return {
      localSubId: null,
      action: 'skipped',
      skipReason: `未在正式 BOM 明细中定位到使用旧料号 ${oldSapCode} 的明确行 (bom_row_id)，保持替代关系原样`,
      writtenCount: 0,
    };
  }

  const allSubs = (await subsCol.model.findAll({ where: {}, ...buildLockTxOpts(tx) })).map(
    mapSubstituteRecord,
  );

  let lastSubId: number | null = null;
  let lastAction: 'created' | 'updated' | 'skipped' = 'skipped';
  let writtenCount = 0;
  const skippedReasons: string[] = [];

  for (const binding of concreteBindings) {
    // Verify the binding parent itself AND EVERY affected upstream finished product without losing truncation status!
    const bindingScope = inspectSharedBindingUpstream(binding.immediateParent, exCtx);
    const affectedFinished = bindingScope.upstreamCodes.filter((code) => {
      const pt = normalizeOptionalString(exCtx.partsBySap.get(code)?.product_type, 32);
      return isFinishedProductNode(code, pt);
    });

    let bindingEcrNo = overrideEcrNo;
    let blockedForBinding: string | null = null;

    if (bindingScope.truncated) {
      blockedForBinding = `共享组件 ${binding.immediateParent} 上溯祖先枚举截断或不完整（${bindingScope.reasons.join('/')}），按 Fail-Closed 策略跳过行 #${binding.bomRowId} 局部替代`;
    } else if (binding.isIndirect && affectedFinished.length === 0) {
      const subDecision = evaluateParentExIsolation({
        oldSapCode,
        newSapCode,
        parentSapCode: binding.immediateParent,
        ecnNo,
        ecnEval,
        exCtx,
      });
      if (subDecision.blocked) {
        blockedForBinding = `子组件 ${binding.immediateParent} 触发防爆隔离，已跳过行 #${binding.bomRowId} 局部替代`;
      } else if (subDecision.exTriggered && !subDecision.overrideEcrNo) {
        blockedForBinding = `子组件 ${binding.immediateParent} 缺少已批 ECR 授权，已跳过行 #${binding.bomRowId} 局部替代`;
      } else {
        bindingEcrNo = subDecision.overrideEcrNo ?? bindingEcrNo;
      }
    }

    // P0: Compute complete SAP BOM path from shared row (`binding.immediateParent`) to EVERY affected
    // finished product (including unselected products and all upper intermediate sub-assemblies between them).
    if (!blockedForBinding) {
      for (const fp of affectedFinished) {
        const betweenRes =
          fp === binding.immediateParent
            ? { nodes: [] as string[], truncated: false }
            : computeIntermediateNodes(binding.immediateParent, fp, exCtx.edgesByChild);
        const fpUpward = collectReachableUpwardWithStatus(fp, exCtx.edgesByChild, 8);
        const fullPathNodes = Array.from(
          new Set([binding.immediateParent, ...betweenRes.nodes, fp, ...fpUpward.nodes]),
        );
        const pathIncomplete =
          exCtx.pathTruncated ||
          betweenRes.truncated ||
          fpUpward.truncated ||
          fullPathNodes.some((n) => !exCtx.fetchedNodeSet.has(n));
        if (pathIncomplete) {
          blockedForBinding = `共享组件 ${binding.immediateParent} 通往整机 ${fp} 的路径存在截断或不完整，按 Fail-Closed 策略跳过行 #${binding.bomRowId} 局部替代`;
          break;
        }
        const fpDecision = evaluateParentExIsolation({
          oldSapCode,
          newSapCode,
          parentSapCode: fp,
          ecnNo,
          ecnEval,
          exCtx,
          extraInspectionNodes: fullPathNodes,
        });
        if (fpDecision.blocked) {
          blockedForBinding = `共享组件 ${binding.immediateParent} 波及未获定向审批的防爆整机 ${fp}，已跳过行 #${binding.bomRowId} 局部替代`;
          break;
        }
        if (fpDecision.exTriggered) {
          if (!fpDecision.overrideEcrNo) {
            blockedForBinding = `共享组件 ${binding.immediateParent} 波及防爆整机 ${fp}，缺少覆盖该整机的已批 ECR 授权，已跳过行 #${binding.bomRowId} 局部替代`;
            break;
          }
          bindingEcrNo = fpDecision.overrideEcrNo;
        }
      }
    }

    if (blockedForBinding) {
      skippedReasons.push(blockedForBinding);
      continue;
    }

    const domainEdges = filterDomainEdgesForCycleCheck(allSubs, 'local_row', binding.immediateParent);
    if (hasPathInSubstituteGraph(domainEdges, newSapCode, oldSapCode)) {
      throw new EcnImpactServiceError(
        'CIRCULAR_SUBSTITUTION_DETECTED',
        409,
        `父件 ${binding.immediateParent} 检测到循环替代链路（${oldSapCode} ⇄ ${newSapCode}），拒绝写入替代关系`,
        { parent_sap_code: binding.immediateParent, old_sap_code: oldSapCode, new_sap_code: newSapCode },
      );
    }

    const existing = allSubs.find(
      (row) =>
        row.status !== 'retired' &&
        row.scope === 'local_row' &&
        row.parent_sap_code === binding.immediateParent &&
        row.bom_row_id === binding.bomRowId &&
        row.primary_sap_code === oldSapCode &&
        row.substitute_sap_code === newSapCode,
    );

    const now = new Date();
    if (existing) {
      const res = await subsCol.model.update(
        {
          status: 'active',
          approval_ecr_no: bindingEcrNo ?? existing.approval_ecr_no,
          reason: auditTag,
          lock_version: existing.lock_version + 1,
          updated_at: now,
        },
        { where: { id: existing.id, lock_version: existing.lock_version }, ...buildTxOpts(tx) },
      );
      assertCasAffectedOne(res, `局部替代记录 #${existing.id}`, existing.lock_version);
      await recordSubstituteAudit(
        db,
        {
          action: 'update_substitute',
          parent_sap_code: binding.immediateParent,
          primary_sap_code: oldSapCode,
          substitute_sap_code: newSapCode,
          result: 'allowed',
          block_reason: auditTag,
          actor: { userId: actor.userId, name: safeActorName },
          actorRoles,
        },
        tx,
      );
      lastSubId = existing.id;
      lastAction = 'updated';
      writtenCount += 1;
    } else {
      const created = await subsCol.model.create(
        {
          scope: 'local_row',
          parent_sap_code: binding.immediateParent,
          bom_row_id: binding.bomRowId,
          primary_sap_code: oldSapCode,
          substitute_sap_code: newSapCode,
          priority: 10,
          qty_ratio: 1.0,
          status: 'active',
          approval_ecr_no: bindingEcrNo,
          reason: auditTag,
          lock_version: 1,
          created_by_name: safeActorName,
          created_at: now,
          updated_at: now,
        },
        buildTxOpts(tx),
      );
      await recordSubstituteAudit(
        db,
        {
          action: 'add_substitute',
          parent_sap_code: binding.immediateParent,
          primary_sap_code: oldSapCode,
          substitute_sap_code: newSapCode,
          result: 'allowed',
          block_reason: auditTag,
          actor: { userId: actor.userId, name: safeActorName },
          actorRoles,
        },
        tx,
      );
      lastSubId = Number(toPlain(created).id ?? 0) || null;
      lastAction = 'created';
      writtenCount += 1;
    }
  }

  return {
    localSubId: lastSubId,
    action: lastAction,
    skipReason: skippedReasons.length > 0 ? skippedReasons.join('；') : null,
    writtenCount,
  };
}
