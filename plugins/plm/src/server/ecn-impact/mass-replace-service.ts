import crypto from 'node:crypto';
import type { Database } from '@nocobase/database';
import type {
  MassReplaceAppliedParent,
  MassReplaceEligibleParent,
  MassReplaceExBlockedParent,
  MassReplaceExecuteResponse,
  MassReplaceJobsListFilter,
  MassReplaceJobsListResponse,
  MassReplacePreviewResponse,
  MassReplaceStatus,
} from '../../shared/ecn-impact/index';
import type { WorkbenchActor } from '../auth-helpers';
import {
  buildTxOpts,
  EcnImpactServiceError,
  normalizeOptionalString,
  parseActorUserIdBigInt,
  runInTransaction,
  sanitizeEcnImpactActorName,
  toPlain,
} from './errors';
import {
  evaluateApprovedEcnOverride,
  evaluateParentExIsolation,
  loadBatchExContext,
} from './ex-policy';
import { analyzePartChangeImpact } from './impact-analyzer';
import {
  assertNewPartNotFrozen,
  resolveVerifiedDraftBoms,
} from './mass-replace-draft-loader';
import {
  applyMassReplaceToDraftBoms,
  applyMassReplaceToLocalSubstitutes,
} from './mass-replace-helpers';
import { mapMassReplaceJobRecord, MassReplaceInputSchema } from './schemas';

const SAP_LIVE_PROTECTED_NOTE =
  '受控安全护栏：本次批量替料仅写入可编辑草稿 EBOM（rd_plm_draft_bom_rows）与明确行级局部替代台账，严禁篡改 SAP 只读正式 BOM（sap_live）。';

function getMassReplaceJobsModel(db: Database) {
  const col = db.getCollection('rd_plm_mass_replace_jobs');
  if (!col?.model) {
    throw new EcnImpactServiceError(
      'COLLECTION_MISSING',
      500,
      '数据表 rd_plm_mass_replace_jobs 尚未注册',
    );
  }
  return col.model;
}

function generateMassReplaceJobCode(): string {
  const now = new Date();
  const stamp = [
    now.getUTCFullYear(),
    String(now.getUTCMonth() + 1).padStart(2, '0'),
    String(now.getUTCDate()).padStart(2, '0'),
  ].join('');
  const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `MRJ-${stamp}-${suffix}`;
}

async function evaluateMassReplacePlan(
  db: Database,
  rawInput: unknown,
  options: { transaction?: unknown; lockGuards?: boolean } = {},
) {
  const parsed = MassReplaceInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new EcnImpactServiceError(
      'INVALID_INPUT',
      400,
      parsed.error.issues[0]?.message ?? '跨整机批量替料参数校验失败',
      { issues: parsed.error.issues },
    );
  }
  const input = parsed.data;
  if (input.old_sap_code === input.new_sap_code) {
    throw new EcnImpactServiceError(
      'SELF_REPLACE_FORBIDDEN',
      400,
      `旧料号与新料号相同（${input.old_sap_code}），拒绝执行无效替料`,
    );
  }

  const newPartPlain = await assertNewPartNotFrozen(db, input.new_sap_code, options.transaction);
  const {
    verifiedPartsBySap,
    draftBomIdsByOwner,
    draftRowCountByBomId,
    draftIntermediatesByParent,
    unverifiedDrafts,
  } = await resolveVerifiedDraftBoms(db, input.old_sap_code, options.transaction);

  const explicitTargetParents = Array.from(
    new Set((input.target_parents ?? []).map((p) => p.trim()).filter(Boolean)),
  );
  const isAutoDiscovery = explicitTargetParents.length === 0;

  let targetParents = [...explicitTargetParents];
  if (isAutoDiscovery) {
    const impact = await analyzePartChangeImpact(
      db,
      { part_sap_code: input.old_sap_code },
      { transaction: options.transaction },
    );
    if (impact.truncated) {
      throw new EcnImpactServiceError(
        'IMPACT_ANALYSIS_TRUNCATED',
        409,
        `改料影响分析存在截断（${impact.truncation_reasons.join('/')}），禁止自动确定批量替料范围，请显式指定目标整机清单`,
        { truncation_reasons: impact.truncation_reasons },
      );
    }
    // P1-7: Only verified FERT finished goods from impact analysis + verified NPI draft bindings
    const discovered = new Set<string>(impact.affected_finished_products.map((p) => p.sap_code));
    for (const owner of draftBomIdsByOwner.keys()) {
      discovered.add(owner);
    }
    targetParents = Array.from(discovered);
  }

  // Track unverified drafts that match requested targets or were found during auto-discovery
  const exBlocked: MassReplaceExBlockedParent[] = [];
  const unverifiedDraftKeys = new Set<string>();
  for (const uv of unverifiedDrafts) {
    const requestedMatch =
      explicitTargetParents.includes(uv.draftCode) ||
      (uv.planningModelCode !== null && explicitTargetParents.includes(uv.planningModelCode));
    if (isAutoDiscovery || requestedMatch) {
      exBlocked.push({
        parent_sap_code: uv.planningModelCode ?? uv.draftCode,
        parent_name: null,
        guard_source: 'unverified_draft_binding',
        guard_type: 'draft_binding_unverified',
        cert_no: null,
        lock_ids: [],
        allow_ecn_override: false,
        reason: uv.reason,
      });
      unverifiedDraftKeys.add(uv.draftCode);
      if (uv.planningModelCode) unverifiedDraftKeys.add(uv.planningModelCode);
    }
  }

  if (targetParents.length === 0 && exBlocked.length === 0) {
    throw new EcnImpactServiceError(
      'NO_TARGET_PARENTS',
      400,
      `未指定目标整机且未在 BOM 中检索到使用旧料号 ${input.old_sap_code} 的已核验整机`,
    );
  }

  const allOwnersToEvaluate = Array.from(
    new Set([
      ...targetParents.filter((p) => !unverifiedDraftKeys.has(p)),
      ...Array.from(draftBomIdsByOwner.keys()),
    ]),
  );

  const [ecnEval, exCtx] = await Promise.all([
    evaluateApprovedEcnOverride(db, input.ecn_no, options.transaction),
    loadBatchExContext(db, [input.old_sap_code, input.new_sap_code, ...allOwnersToEvaluate], {
      oldSapCode: input.old_sap_code,
      targetParents: allOwnersToEvaluate,
      draftIntermediatesByParent,
      transaction: options.transaction,
      lockGuards: options.lockGuards,
    }),
  ]);

  const subsCol = db.getCollection('rd_plm_bom_substitutes');
  const existingLocalSubs = subsCol?.model
    ? (
        await subsCol.model.findAll({
          where: { primary_sap_code: input.old_sap_code, scope: 'local_row' },
          ...buildTxOpts(options.transaction),
        })
      ).map(toPlain)
    : [];

  const blockedDraftBomIds = new Set<number>(unverifiedDrafts.map((u) => u.bomId));
  for (const [owner, bomIds] of draftBomIdsByOwner.entries()) {
    const ownerDecision = evaluateParentExIsolation({
      oldSapCode: input.old_sap_code,
      newSapCode: input.new_sap_code,
      parentSapCode: owner,
      ecnNo: input.ecn_no ?? null,
      ecnEval,
      exCtx,
    });
    if (ownerDecision.blocked) {
      for (const id of bomIds) blockedDraftBomIds.add(id);
    }
  }

  const eligible: Array<{
    summary: MassReplaceEligibleParent;
    exTriggered: boolean;
    candidateDraftBomIds: number[];
    evaluatedDraftIntermediates: Set<string>;
  }> = [];

  for (const parentSap of targetParents) {
    if (unverifiedDraftKeys.has(parentSap)) continue;

    const decision = evaluateParentExIsolation({
      oldSapCode: input.old_sap_code,
      newSapCode: input.new_sap_code,
      parentSapCode: parentSap,
      ecnNo: input.ecn_no ?? null,
      ecnEval,
      exCtx,
    });

    if (decision.blocked && decision.blockInfo) {
      exBlocked.push(decision.blockInfo);
      for (const id of draftBomIdsByOwner.get(parentSap) ?? []) {
        blockedDraftBomIds.add(id);
      }
      continue;
    }

    const parentName = normalizeOptionalString(exCtx.partsBySap.get(parentSap)?.name, 200);
    const candidateDraftBomIds = (draftBomIdsByOwner.get(parentSap) ?? []).filter(
      (id) => !blockedDraftBomIds.has(id) && (draftRowCountByBomId.get(id) ?? 0) > 0,
    );
    const draftRowsMatched = candidateDraftBomIds.reduce(
      (acc, id) => acc + (draftRowCountByBomId.get(id) ?? 0),
      0,
    );
    const subCount = existingLocalSubs.filter(
      (s) =>
        normalizeOptionalString(s.parent_sap_code, 80) === parentSap &&
        String(s.status ?? '') !== 'retired',
    ).length;

    eligible.push({
      summary: {
        parent_sap_code: parentSap,
        parent_name: parentName,
        draft_rows_matched: draftRowsMatched,
        existing_local_sub_count: subCount,
        override_ecn_no: decision.overrideEcnNo,
        override_ecr_no: decision.overrideEcrNo,
        sap_live_untouched: true,
      },
      exTriggered: decision.exTriggered,
      candidateDraftBomIds,
      evaluatedDraftIntermediates: new Set(draftIntermediatesByParent.get(parentSap) ?? []),
    });
  }

  return {
    input,
    newPartPlain,
    targetParents,
    ecnEval,
    exCtx,
    verifiedPartsBySap,
    eligible,
    exBlocked,
    blockedDraftBomIds,
  };
}

export async function runMassReplacePreview(
  db: Database,
  rawInput: unknown,
  actor: WorkbenchActor,
  actorRoles: readonly string[] = [],
): Promise<MassReplacePreviewResponse> {
  const safeActorName = sanitizeEcnImpactActorName(null, actorRoles);

  return runInTransaction(db, async (tx) => {
    const plan = await evaluateMassReplacePlan(db, rawInput, { transaction: tx });
    const jobsModel = getMassReplaceJobsModel(db);
    const jobCode = generateMassReplaceJobCode();

    const createdJob = await jobsModel.create(
      {
        job_code: jobCode,
        ecn_no: plan.input.ecn_no ?? null,
        old_sap_code: plan.input.old_sap_code,
        new_sap_code: plan.input.new_sap_code,
        target_parents_json: plan.targetParents,
        ex_blocked_parents_json: plan.exBlocked,
        applied_parents_json: [],
        status: 'previewed',
        actor_user_id: parseActorUserIdBigInt(actor.userId),
        actor_name: safeActorName,
        created_at: new Date(),
      },
      buildTxOpts(tx),
    );

    return {
      job: mapMassReplaceJobRecord(createdJob),
      old_sap_code: plan.input.old_sap_code,
      new_sap_code: plan.input.new_sap_code,
      ecn_no: plan.input.ecn_no ?? null,
      ecn_valid_for_override: plan.ecnEval.approved,
      ecn_validation_note: plan.ecnEval.note,
      target_parents: plan.targetParents,
      eligible_parents: plan.eligible.map((e) => e.summary),
      ex_blocked_parents: plan.exBlocked,
      sap_live_protected_note: SAP_LIVE_PROTECTED_NOTE,
    };
  });
}

export async function executeMassReplace(
  db: Database,
  rawInput: unknown,
  actor: WorkbenchActor,
  actorRoles: readonly string[] = [],
): Promise<MassReplaceExecuteResponse> {
  const safeActorName = sanitizeEcnImpactActorName(null, actorRoles);

  return runInTransaction(db, async (tx) => {
    const plan = await evaluateMassReplacePlan(db, rawInput, {
      transaction: tx,
      lockGuards: true,
    });
    const jobsModel = getMassReplaceJobsModel(db);
    const jobCode = generateMassReplaceJobCode();
    const newPartName = normalizeOptionalString(plan.newPartPlain?.name, 200);
    const auditTag = `[MassReplace ${jobCode}${plan.input.ecn_no ? ` / ${plan.input.ecn_no}` : ''}: ${
      plan.input.old_sap_code
    } -> ${plan.input.new_sap_code}]`;

    const appliedParents: MassReplaceAppliedParent[] = [];
    let totalDraftRowsUpdated = 0;
    let totalLocalSubstitutesWritten = 0;

    for (const item of plan.eligible) {
      let updatedDraftBomIds: number[] = [];
      let draftRowsUpdated = 0;
      if (plan.input.apply_to_draft_eboms !== false) {
        const draftRes = await applyMassReplaceToDraftBoms({
          db,
          tx,
          parentSapCode: item.summary.parent_sap_code,
          candidateDraftBomIds: item.candidateDraftBomIds,
          blockedDraftBomIds: plan.blockedDraftBomIds,
          verifiedPartsBySap: plan.verifiedPartsBySap,
          evaluatedDraftIntermediates: item.evaluatedDraftIntermediates,
          oldSapCode: plan.input.old_sap_code,
          newSapCode: plan.input.new_sap_code,
          newPartName,
          auditTag,
        });
        updatedDraftBomIds = draftRes.updatedDraftBomIds;
        draftRowsUpdated = draftRes.draftRowsUpdated;
        totalDraftRowsUpdated += draftRowsUpdated;
      }

      let localSubId: number | null = null;
      let localSubAction: 'created' | 'updated' | 'skipped' = 'skipped';
      let localSubSkipReason: string | null = null;
      if (plan.input.apply_to_local_substitutes !== false) {
        const subRes = await applyMassReplaceToLocalSubstitutes({
          db,
          tx,
          parentSapCode: item.summary.parent_sap_code,
          oldSapCode: plan.input.old_sap_code,
          newSapCode: plan.input.new_sap_code,
          ecnNo: plan.input.ecn_no ?? null,
          ecnEval: plan.ecnEval,
          exCtx: plan.exCtx,
          exTriggered: item.exTriggered,
          overrideEcrNo: item.summary.override_ecr_no,
          auditTag,
          actor,
          actorRoles,
          safeActorName,
        });
        localSubId = subRes.localSubId;
        localSubAction = subRes.action;
        localSubSkipReason = subRes.skipReason;
        totalLocalSubstitutesWritten += subRes.writtenCount;
      }

      appliedParents.push({
        parent_sap_code: item.summary.parent_sap_code,
        parent_name: item.summary.parent_name,
        draft_bom_ids: updatedDraftBomIds,
        draft_rows_updated: draftRowsUpdated,
        local_substitute_id: localSubId,
        local_substitute_action: localSubAction,
        local_substitute_skip_reason: localSubSkipReason,
        sap_live_untouched: true,
        override_ecn_no: item.summary.override_ecn_no,
        override_ecr_no: item.summary.override_ecr_no,
      });
    }

    const status: MassReplaceStatus =
      plan.exBlocked.length > 0 ? 'partial_blocked' : 'executed';

    const createdJob = await jobsModel.create(
      {
        job_code: jobCode,
        ecn_no: plan.input.ecn_no ?? null,
        old_sap_code: plan.input.old_sap_code,
        new_sap_code: plan.input.new_sap_code,
        target_parents_json: plan.targetParents,
        ex_blocked_parents_json: plan.exBlocked,
        applied_parents_json: appliedParents,
        status,
        actor_user_id: parseActorUserIdBigInt(actor.userId),
        actor_name: safeActorName,
        created_at: new Date(),
      },
      buildTxOpts(tx),
    );

    return {
      job: mapMassReplaceJobRecord(createdJob),
      status,
      applied_parents: appliedParents,
      ex_blocked_parents: plan.exBlocked,
      total_draft_rows_updated: totalDraftRowsUpdated,
      total_local_substitutes_written: totalLocalSubstitutesWritten,
      sap_live_untouched: true,
    };
  });
}

export async function listMassReplaceJobs(
  db: Database,
  filter: MassReplaceJobsListFilter = {},
): Promise<MassReplaceJobsListResponse> {
  const jobsModel = getMassReplaceJobsModel(db);
  const where: Record<string, unknown> = {};
  if (filter.ecn_no?.trim()) where.ecn_no = filter.ecn_no.trim();
  if (filter.old_sap_code?.trim()) where.old_sap_code = filter.old_sap_code.trim();
  if (filter.new_sap_code?.trim()) where.new_sap_code = filter.new_sap_code.trim();
  if (filter.status) where.status = filter.status;

  const rows = await jobsModel.findAll({ where });
  const mapped = rows
    .map(mapMassReplaceJobRecord)
    .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id);

  const offset = Math.max(0, filter.offset ?? 0);
  const limit = Math.min(200, Math.max(1, filter.limit ?? 50));
  return {
    total: mapped.length,
    items: mapped.slice(offset, offset + limit),
  };
}
