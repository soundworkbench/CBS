import { optionGuard } from '../admin-config/runtime';
import type { Database } from '@nocobase/database';
import type {
  PlmCcbDepartment,
  PlmEcn,
  PlmEcnSignoffResponse,
  PlmEcnVerifyCloseResponse,
  PlmEcr,
  PlmEcrAffectedProduct,
  PlmEcrReviewNode,
  PlmEcrStatus,
  PlmEcrTransitionResponse,
  PlmEcrsListResponse,
} from '../../shared/plm/index';
import type { WorkbenchActor } from '../auth-helpers';
import { safeDisplayName } from '../pii-guard';
import { getWhereUsed } from './bom-where-used-service';
import {
  mapEcnRow,
  normalizeCcbSignoffs,
  parseJsonArray,
  PlmServiceError,
  toIso,
  toPlain,
  unwrapStateMachineResult,
} from './common';
import { resolveReviewers } from './org-directory';
import { createEcn } from './ecn-service';
import { isEcnAutoNotifyEnabled, normalizeAndValidateReviewNodes, normalizeTargetMaterials } from './ecr-review-helpers';
import {
  EcnSignoffSchema,
  EcnVerifyCloseSchema,
  EcrCreateSchema,
  EcrTransitionSchema,
  nextSequenceNumber,
} from './p2p3-common';
import { evaluateEcnVerifyClose, evaluateEcrTransition } from './state-machines';

import { mapEcrRow } from './ecr-mapper';
export * from './ecr-review-service';

export async function listEcrs(
  db: Database,
  filter: {
    status?: string;
    reasonType?: string;
    involvesCertification?: boolean;
    notifyStatus?: string;
    q?: string;
    page?: number;
    pageSize?: number;
  } = {},
  env: Record<string, string | undefined> = process.env,
): Promise<PlmEcrsListResponse> {
  const status = (filter.status ?? '').trim();
  const reasonType = (filter.reasonType ?? '').trim();
  const notifyStatus = (filter.notifyStatus ?? '').trim();
  const q = (filter.q ?? '').trim().toLowerCase();

  const col = db.getCollection('rd_plm_ecrs');
  const rows = col ? await col.model.findAll({ order: [['id', 'DESC']] }) : [];
  const filtered = rows
    .map((r) => mapEcrRow(toPlain(r)))
    .filter((e) => {
      if (status && status !== 'ALL' && e.status !== status) return false;
      if (reasonType && reasonType !== 'ALL' && e.reasonType !== reasonType) return false;
      if (
        typeof filter.involvesCertification === 'boolean' &&
        Boolean(e.involvesCertification) !== filter.involvesCertification
      ) {
        return false;
      }
      if (notifyStatus && notifyStatus !== 'ALL' && (e.notifyStatus ?? 'unnotified') !== notifyStatus) {
        return false;
      }
      if (q) {
        const hit =
          e.ecrNo.toLowerCase().includes(q) ||
          (e.originalEcrNo ?? '').toLowerCase().includes(q) ||
          e.title.toLowerCase().includes(q) ||
          (e.beforeChangeDesc ?? '').toLowerCase().includes(q) ||
          (e.afterChangePlan ?? '').toLowerCase().includes(q) ||
          (e.productModel ?? '').toLowerCase().includes(q) ||
          (e.projectName ?? '').toLowerCase().includes(q) ||
          e.applicant.toLowerCase().includes(q) ||
          e.targetMaterials.some((m) => m.toLowerCase().includes(q)) ||
          (e.evalNote ?? '').toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });

  const total = filtered.length;
  const page = filter.page && filter.page > 0 ? filter.page : undefined;
  const pageSize = filter.pageSize && filter.pageSize > 0 ? Math.min(200, filter.pageSize) : undefined;
  const items =
    page && pageSize ? filtered.slice((page - 1) * pageSize, page * pageSize) : filtered;

  return {
    total,
    items,
    ...(page ? { page } : {}),
    ...(pageSize ? { pageSize } : {}),
    autoNotifyEnabled: isEcnAutoNotifyEnabled(env),
  };
}

function resolveApplicant(name: string | undefined, actor: WorkbenchActor): string {
  const applicant = safeDisplayName(name?.trim() || actor.name);
  if (!applicant) {
    throw new PlmServiceError('INVALID_ECR_APPLICANT', 400, '请填写申请人姓名，不得包含联系方式或个人标识');
  }
  return applicant;
}

async function auditEcrApplicant(
  db: Database,
  transaction: unknown,
  actor: WorkbenchActor,
  action: 'create' | 'update_applicant' | 'submit' | 'submit_review',
  ecrNo: string,
  applicantName: string,
  nowMs: number,
) {
  await db.getCollection('rd_workbox_audit_logs')!.model.create({
    action: action === 'create' ? 'plmEcrCreate' : 'plmEcrTransition',
    actor_user_id: actor.userId,
    actor_name: safeDisplayName(actor.name) ?? '研发成员',
    detail_json: { ecrNo, action, applicantName },
    created_at: new Date(nowMs),
  }, { transaction });
}

export async function createEcr(
  db: Database,
  input: unknown,
  actor: WorkbenchActor,
  nowMs = Date.now(),
  outerTransaction?: unknown,
): Promise<PlmEcr> {
  const parsed = EcrCreateSchema.safeParse(input);
  if (!parsed.success) {
    throw new PlmServiceError('INVALID_ECR_INPUT', 400, 'ECR 变更申请字段校验失败', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const data = parsed.data;
  (await optionGuard(db, 'change_scope', data.changeScope, outerTransaction))();
  const applicant = resolveApplicant(data.applicantName, actor);
  const targetMaterials = normalizeTargetMaterials(data.targetMaterials);
  if (targetMaterials.length === 0) {
    throw new PlmServiceError('INVALID_ECR_INPUT', 400, '请至少提供 1 个关联料号');
  }

  const isJlQa005 = data.formMode === 'jl_qa_005' || data.reviewNodes !== undefined;
  const involvesCertification = Boolean(data.involvesCertification);
  const reviewNodes = isJlQa005
    ? normalizeAndValidateReviewNodes(await resolveReviewers(db, data.reviewNodes ?? [], outerTransaction), {
        involvesCertification,
        requireDqeAssignee: data.submitImmediately !== false,
        applicantUserId: actor.userId,
        submittedByUserId: data.submitImmediately === false ? null : actor.userId,
      })
    : [];

  const txOpts = outerTransaction ? { transaction: outerTransaction } : {};

  // Auto-run multi-level Where-Used for every target material + check safety-critical compliance certs!
  const affectedMap = new Map<string, PlmEcrAffectedProduct>();
  const matsToCheckCerts = new Set<string>(targetMaterials);

  for (const sap of targetMaterials) {
    try {
      const wu = await getWhereUsed(db, sap, { maxDepth: 5 });
      for (const top of wu.topLevelProducts) {
        matsToCheckCerts.add(top.material);
        if (!affectedMap.has(top.material)) {
          affectedMap.set(top.material, {
            material: top.material,
            name: top.name,
            sourceSap: sap,
            productType: top.productType,
          });
        }
      }
      for (const bomRef of wu.bomRefs) {
        matsToCheckCerts.add(bomRef.productId);
        if (!affectedMap.has(bomRef.productId)) {
          affectedMap.set(bomRef.productId, {
            material: bomRef.productId,
            name: bomRef.productName,
            sourceSap: sap,
            productType: 'FERT',
          });
        }
      }
      if (wu.topLevelProducts.length === 0 && wu.bomRefs.length === 0) {
        for (const prodName of wu.usedInProducts) {
          if (!affectedMap.has(prodName)) {
            affectedMap.set(prodName, {
              material: sap,
              name: prodName,
              sourceSap: sap,
            });
          }
        }
      }
    } catch {
      // Target material may not yet exist in rd_plm_parts; continue gracefully
    }
  }

  // Check safety_critical compliance certs across all target & affected materials
  const certCol = db.getCollection('rd_plm_compliance_certs');
  const certRows = certCol ? (await certCol.model.findAll(txOpts)).map(toPlain) : [];
  let safetyImpactFlag = involvesCertification;
  const safetyCertsByMat = new Map<string, string[]>();

  for (const cert of certRows) {
    if (!cert.safety_critical) continue;
    const mat = String(cert.material ?? '').trim();
    const prod = String(cert.product_name ?? '').trim();
    const matchesMat = matsToCheckCerts.has(mat);
    const matchesProd = Array.from(affectedMap.values()).some(
      (ap) => ap.material === mat || (prod && ap.name.includes(prod)),
    );
    if (matchesMat || matchesProd) {
      safetyImpactFlag = true;
      const arr = safetyCertsByMat.get(mat) ?? [];
      arr.push(String(cert.cert_no));
      safetyCertsByMat.set(mat, arr);
    }
  }

  const affectedProducts = Array.from(affectedMap.values()).map((ap) => {
    const certs = [
      ...(safetyCertsByMat.get(ap.material) ?? []),
      ...(safetyCertsByMat.get(ap.sourceSap) ?? []),
    ];
    return certs.length > 0 ? { ...ap, safetyCertNos: Array.from(new Set(certs)) } : ap;
  });

  const model = db.getCollection('rd_plm_ecrs')!.model;
  const existing = (await model.findAll(txOpts)).map(toPlain);
  const nowIso = new Date(nowMs).toISOString();
  const year = nowIso.slice(0, 4);
  const seq = nextSequenceNumber(
    existing.map((r) => String(r.ecr_no ?? '')),
    /^ECR-\d{4}-(\d+)$/,
  );
  const ecrNo = `ECR-${year}-${String(seq).padStart(4, '0')}`;
  const status: PlmEcrStatus =
    data.submitImmediately === false ? 'draft' : isJlQa005 ? 'in_review' : 'evaluating';

  const insert = async (transaction: unknown) => {
    const created = await model.create({
      ecr_no: ecrNo,
      title: data.title,
      ...(data.changeScope && { change_scope: data.changeScope }),
      reason_type: data.reasonType ?? '品质整改',
      target_materials_json: targetMaterials,
      affected_products_json: affectedProducts,
      safety_impact_flag: safetyImpactFlag,
      mold_cost_est: data.moldCostEst ?? 0,
      obsolete_stock_est: data.obsoleteStockEst ?? 0,
      cycle_days_est: data.cycleDaysEst ?? 0,
      status,
      converted_ecn_no: null,
      applicant,
      applicant_user_id: actor.userId,
      submitted_by_user_id: data.submitImmediately === false ? null : actor.userId,
      evaluator: null,
      evaluator_user_id: null,
      eval_note: data.evalNote?.trim() || null,
      apply_date: data.applyDate?.trim() || nowIso.slice(0, 10),
      project_name: data.projectName?.trim() || null,
      product_model: data.productModel?.trim() || null,
      before_change_desc: data.beforeChangeDesc?.trim() || null,
      after_change_plan: data.afterChangePlan?.trim() || null,
      rohs_compliant: Boolean(data.rohsCompliant),
      rd_test_result: data.rdTestResult?.trim() || null,
      qa_test_result: data.qaTestResult?.trim() || null,
      pilot_run_qty: data.pilotRunQty ?? null,
      inventory_plan_json: data.inventoryPlan ?? null,
      involves_certification: involvesCertification,
      notify_departments_json: data.notifyDepartments ?? [],
      notify_status: 'unnotified',
      external_record_id: null,
      is_historical_import: false,
      review_nodes_json: reviewNodes,
      notified_at: null,
      notified_by: null,
      created_at: new Date(nowMs),
    }, { transaction });
    await auditEcrApplicant(db, transaction, actor, 'create', ecrNo, applicant, nowMs);
    return mapEcrRow(toPlain(created));
  };
  return outerTransaction ? insert(outerTransaction) : db.sequelize.transaction(insert);
}

export async function transitionEcr(
  db: Database,
  input: unknown,
  actor: WorkbenchActor,
  nowMsOrOptions: number | { nowMs?: number; isAdminOrPmo?: boolean } = Date.now(),
): Promise<PlmEcrTransitionResponse> {
  const nowMs = typeof nowMsOrOptions === 'number' ? nowMsOrOptions : (nowMsOrOptions.nowMs ?? Date.now());
  const isAdminOrPmo = typeof nowMsOrOptions === 'object' && nowMsOrOptions !== null && Boolean(nowMsOrOptions.isAdminOrPmo);
  const parsed = EcrTransitionSchema.safeParse(input);
  if (!parsed.success) {
    throw new PlmServiceError('INVALID_ECR_TRANSITION', 400, 'ECR 状态流转参数无效', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const { ecrNo, action, evalNote, switchMode, tool, overrideReason, reviewNodes: inputReviewNodes } = parsed.data;

  // P1-2: Atomic transaction + FOR UPDATE lock prevents double-convert races and enforces SoD on approve!
  return db.sequelize.transaction(async (transaction: any) => {
    const ecrModel = db.getCollection('rd_plm_ecrs')!.model;
    const row = await ecrModel.findOne({
      where: { ecr_no: ecrNo },
      transaction,
      lock: transaction?.LOCK?.UPDATE ?? 'UPDATE',
    });
    if (!row) {
      throw new PlmServiceError('ECR_NOT_FOUND', 404, `未找到变更申请单：${ecrNo}`);
    }
    const plain = toPlain(row);
    const ecr = mapEcrRow(plain);

    const transitionPlan = unwrapStateMachineResult(
      evaluateEcrTransition({
        ecrNo,
        currentStatus: ecr.status,
        action,
        convertedEcnNo: ecr.convertedEcnNo,
        applicantUserId: ecr.applicantUserId,
        submittedByUserId: ecr.submittedByUserId,
        actor,
        overrideReason,
        // Preserve legacy HTTP 409 conflict status for existing API consumers
        illegalTransitionStatus: 409,
      }),
    );

    const { applicantName, expectedApplicant } = parsed.data;
    if (action === 'update_applicant' || action === 'submit' || action === 'submit_review') {
      if (ecr.isHistoricalImport) {
        throw new PlmServiceError('HISTORICAL_IMPORT_READONLY', 409, '历史导入记录不可编辑或提交');
      }
      const isOwner = Boolean(actor.userId && ecr.applicantUserId && actor.userId === ecr.applicantUserId);
      const editing = action === 'update_applicant' || applicantName !== undefined;
      if (editing && !isOwner) {
        throw new PlmServiceError('ECR_EDIT_FORBIDDEN', 403, '仅原发起人可修改申请人');
      }
      const isSubmitting = action === 'submit' || action === 'submit_review';
      if (isSubmitting && !isOwner && !isAdminOrPmo) {
        throw new PlmServiceError('ECR_EDIT_FORBIDDEN', 403, '仅原创建人或管理员/PMO 可提交草稿');
      }
      if ((editing || expectedApplicant !== undefined) && expectedApplicant !== ecr.applicant) {
        throw new PlmServiceError('ECR_EDIT_CONFLICT', 409, '申请人信息已变化，请刷新后重试');
      }
      // Submitting an existing draft without an edit must retain its delegated applicant.
      const applicant = resolveApplicant(editing ? applicantName : ecr.applicant, actor);
      let validatedNodes: PlmEcrReviewNode[] | undefined;
      if (action === 'submit_review') {
        const sourceNodes =
          inputReviewNodes ??
          (ecr.reviewNodes ?? []).map((n) => ({
            nodeId: n.nodeId,
            role: n.role,
            roleLabel: n.roleLabel,
            assigneeName: n.assigneeName,
            assigneeUserId: n.assigneeUserId ?? null,
            assigneeMemberKey: n.assigneeMemberKey ?? null,
            required: n.required,
          }));
        validatedNodes = normalizeAndValidateReviewNodes(await resolveReviewers(db, sourceNodes, transaction), {
          involvesCertification: Boolean(ecr.involvesCertification),
          requireDqeAssignee: true,
          applicantUserId: ecr.applicantUserId ?? actor.userId,
          submittedByUserId: actor.userId,
        });
      }
      const changes = {
        applicant,
        status: transitionPlan.nextStatus,
        ...(isSubmitting && { submitted_by_user_id: actor.userId }),
        ...(validatedNodes && { review_nodes_json: validatedNodes }),
        ...(action !== 'update_applicant' && evalNote !== undefined && { eval_note: evalNote }),
      };
      await ecrModel.update(changes, { where: { ecr_no: ecrNo }, transaction });
      await auditEcrApplicant(db, transaction, actor, action, ecrNo, applicant, nowMs);
      return { ok: true as const, ecr: mapEcrRow({ ...plain, ...changes }) };
    }
    if (applicantName !== undefined || expectedApplicant !== undefined) {
      throw new PlmServiceError('INVALID_ECR_TRANSITION', 400, '当前操作不允许修改申请人');
    }

    if (action === 'approve' || action === 'reject') {
      let finalNote = evalNote?.trim() || (plain.eval_note ? String(plain.eval_note) : null);
      if (transitionPlan.sodAuditNote) {
        finalNote = [finalNote, transitionPlan.sodAuditNote].filter(Boolean).join(' · ');
      }
      const nextStatus: PlmEcrStatus = transitionPlan.nextStatus;
      await ecrModel.update(
        {
          status: nextStatus,
          evaluator: actor.name,
          evaluator_user_id: actor.userId,
          eval_note: finalNote,
        },
        { where: { ecr_no: ecrNo }, transaction },
      );
      return {
        ok: true as const,
        ecr: {
          ...ecr,
          status: nextStatus,
          evaluator: actor.name,
          evaluatorUserId: actor.userId,
          evalNote: finalNote,
        },
      };
    }

    // action === 'convert_to_ecn' (approved & non-converted already enforced by evaluateEcrTransition)

    const impactLines: string[] = [];
    if (ecr.affectedProducts.length > 0) {
      impactLines.push(
        `Where-Used 自动反查影响 ${ecr.affectedProducts.length} 款产品：${ecr.affectedProducts.map((p) => `${p.material} ${p.name}`).join(' / ')}`,
      );
    }
    if (ecr.safetyImpactFlag) {
      impactLines.push('⚠️ 涉及防爆/安规关键件认证（需同步评估合规证书复测）');
    }
    if (ecr.moldCostEst > 0 || ecr.obsoleteStockEst > 0 || ecr.cycleDaysEst > 0) {
      impactLines.push(
        `预估成本：改模 ¥${ecr.moldCostEst.toLocaleString()} · 呆滞库存 ¥${ecr.obsoleteStockEst.toLocaleString()} · 预计周期 ${ecr.cycleDaysEst} 天`,
      );
    }

    const createdEcn = await createEcn(
      db,
      {
        title: `[${ecr.reasonType}] ${ecr.title}`,
        tool: tool?.trim() || 'SolidWorks / 跨专业',
        switchMode: switchMode?.trim() || '自然切换（待核验批次）',
        feishuLink: `来源 ${ecr.ecrNo}`,
        impact: impactLines.length > 0 ? impactLines : undefined,
        changes: ecr.targetMaterials.map((sap) => ({
          op: '升版' as const,
          sap,
          desc: `${ecr.ecrNo} · ${ecr.title}`,
        })),
        submitImmediately: true,
        sourceEcrNo: ecr.ecrNo,
      },
      actor,
      nowMs,
      transaction,
    );

    await ecrModel.update(
      {
        status: 'converted',
        converted_ecn_no: createdEcn.id,
        evaluator: ecr.evaluator || actor.name,
        evaluator_user_id: ecr.evaluatorUserId || actor.userId,
        eval_note: evalNote ?? plain.eval_note,
      },
      { where: { ecr_no: ecrNo }, transaction },
    );

    // If any quality issue links this ECR, also write back linked_ecn_no atomically!
    const qiCol = db.getCollection('rd_plm_quality_issues');
    if (qiCol) {
      const linkedIssues = await qiCol.model.findAll({
        where: { linked_ecr_no: ecrNo },
        transaction,
      });
      for (const issueRow of linkedIssues) {
        const iPlain = toPlain(issueRow);
        await qiCol.model.update(
          { linked_ecn_no: createdEcn.id },
          { where: { issue_no: iPlain.issue_no }, transaction },
        );
      }
    }

    return {
      ok: true as const,
      ecr: {
        ...ecr,
        status: 'converted',
        convertedEcnNo: createdEcn.id,
        evaluator: ecr.evaluator || actor.name,
        evaluatorUserId: ecr.evaluatorUserId || actor.userId,
        evalNote: evalNote ?? ecr.evalNote,
      },
      createdEcn,
    };
  });
}

export async function signoffEcnCcb(
  db: Database,
  input: unknown,
  actor: WorkbenchActor,
  nowMs = Date.now(),
): Promise<PlmEcnSignoffResponse> {
  const parsed = EcnSignoffSchema.safeParse(input);
  if (!parsed.success) {
    throw new PlmServiceError('INVALID_CCB_SIGNOFF', 400, 'CCB 会签参数无效', {
      issues: parsed.error.issues.slice(0, 6),
    });
  }
  const { ecnId, dept, decision, comment } = parsed.data;
  const nowIso = new Date(nowMs).toISOString();

  return db.sequelize.transaction(async (transaction: any) => {
    const ecnModel = db.getCollection('rd_plm_ecns')!.model;
    const row = await ecnModel.findOne({
      where: { ecn_no: ecnId },
      transaction,
      lock: transaction?.LOCK?.UPDATE ?? 'UPDATE',
    });
    if (!row) {
      throw new PlmServiceError('ECN_NOT_FOUND', 404, `未找到工程变更单：${ecnId}`);
    }
    const plain = toPlain(row);
    const signoffs = normalizeCcbSignoffs(plain.ccb_signoffs_json).map((item) => {
      if (item.dept !== (dept as PlmCcbDepartment)) return item;
      return {
        dept: item.dept,
        decision,
        signer: actor.name,
        signerUserId: actor.userId,
        signedAt: nowIso,
        comment: comment?.trim() || (decision === 'approved' ? `${dept}会签同意` : `${dept}会签提出异议`),
      };
    });

    await ecnModel.update(
      { ccb_signoffs_json: signoffs },
      { where: { ecn_no: ecnId }, transaction },
    );

    const updatedEcn: PlmEcn = mapEcnRow({
      ...plain,
      ccb_signoffs_json: signoffs,
      updatedAt: nowIso,
    });
    const allApproved = signoffs.every((s) => s.decision === 'approved');
    return { ok: true as const, ecn: updatedEcn, allApproved };
  });
}

export async function verifyCloseEcn(
  db: Database,
  input: unknown,
  actor: WorkbenchActor,
  nowMs = Date.now(),
): Promise<PlmEcnVerifyCloseResponse> {
  const parsed = EcnVerifyCloseSchema.safeParse(input);
  if (!parsed.success) {
    throw new PlmServiceError('INVALID_ECN_CLOSE_INPUT', 400, '生效批次/工单核验参数无效', {
      issues: parsed.error.issues.slice(0, 6),
    });
  }
  const { ecnId, effectiveBatchOrWo, note } = parsed.data;
  const nowIso = new Date(nowMs).toISOString();

  return db.sequelize.transaction(async (transaction: any) => {
    const ecnModel = db.getCollection('rd_plm_ecns')!.model;
    const row = await ecnModel.findOne({
      where: { ecn_no: ecnId },
      transaction,
      lock: transaction?.LOCK?.UPDATE ?? 'UPDATE',
    });
    if (!row) {
      throw new PlmServiceError('ECN_NOT_FOUND', 404, `未找到工程变更单：${ecnId}`);
    }
    const plain = toPlain(row);
    unwrapStateMachineResult(
      evaluateEcnVerifyClose({
        ecnId,
        currentStatus: String(plain.status ?? ''),
        closedVerifiedAt: plain.closed_verified_at ? toIso(plain.closed_verified_at) : null,
        effectiveBatchOrWo: plain.effective_batch_or_wo ? String(plain.effective_batch_or_wo) : null,
        // Preserve legacy HTTP 409 conflict status for existing API consumers
        illegalTransitionStatus: 409,
      }),
    );

    const steps = parseJsonArray<any>(plain.steps_json);
    const filteredSteps = steps.filter((s) => s?.name !== '产线切换核验闭环');
    filteredSteps.push({
      name: '产线切换核验闭环',
      state: 'done',
      actor: actor.name,
      at: nowIso,
      comment: `生效批次/工单：${effectiveBatchOrWo}${note ? ` · ${note}` : ''}`,
    });

    await ecnModel.update(
      {
        effective_batch_or_wo: effectiveBatchOrWo,
        closed_verified_at: new Date(nowMs),
        steps_json: filteredSteps,
        sap_sync: `已生效 · 已核验闭环（${effectiveBatchOrWo}）`,
      },
      { where: { ecn_no: ecnId }, transaction },
    );

    const updatedEcn = mapEcnRow({
      ...plain,
      effective_batch_or_wo: effectiveBatchOrWo,
      closed_verified_at: nowIso,
      steps_json: filteredSteps,
      sap_sync: `已生效 · 已核验闭环（${effectiveBatchOrWo}）`,
      updatedAt: nowIso,
    });

    return { ok: true as const, ecn: updatedEcn };
  });
}
