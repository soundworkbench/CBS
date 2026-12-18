import { isDeepStrictEqual } from 'node:util';
import type { Database } from '@nocobase/database';
import type {
  PlmCcbDepartment,
  PlmEcn,
  PlmEcnSignoffResponse,
  PlmEcnVerifyCloseResponse,
  PlmEcr,
  PlmEcrAffectedProduct,
  PlmEcrHistoricalImportResponse,
  PlmEcrInventoryPlan,
  PlmEcrNodeSignoffResponse,
  PlmEcrNotifyDispatchResponse,
  PlmEcrNotifyPreviewResponse,
  PlmEcrNotifyStatus,
  PlmEcrReasonType,
  PlmEcrReviewNode,
  PlmEcrStatus,
  PlmEcrTransitionResponse,
  PlmEcrsListResponse,
} from '../../shared/plm/index';
import type { WorkbenchActor } from '../auth-helpers';
import { safeDisplayName } from '../pii-guard';
import { isPostgresDb } from '../sap-plm-service';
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
import {
  buildEcrNotifyPreview,
  isEcnAutoNotifyEnabled,
  isValidAssigneeName,
  normalizeAndValidateReviewNodes,
  normalizeTargetMaterials,
} from './ecr-review-helpers';
import {
  EcnSignoffSchema,
  EcnVerifyCloseSchema,
  EcrCreateSchema,
  EcrHistoricalImportSchema,
  EcrNodeSignoffSchema,
  EcrNotifyDispatchSchema,
  EcrTransitionSchema,
  nextSequenceNumber,
} from './p2p3-common';
import { evaluateEcnVerifyClose, evaluateEcrTransition } from './state-machines';

// ==================== P2-E: ECR Pre-Evaluation + JL-QA-005 V1.5 + ECN CCB Signoff ====================

function parseInventoryPlan(raw: unknown): PlmEcrInventoryPlan | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  return {
    currentStock: obj.currentStock != null ? Number(obj.currentStock) : null,
    inTransitPo: obj.inTransitPo != null ? Number(obj.inTransitPo) : null,
    supplierWip: obj.supplierWip != null ? Number(obj.supplierWip) : null,
    disposition: obj.disposition != null ? String(obj.disposition) : null,
  };
}

function mapEcrRow(raw: Record<string, any>): PlmEcr {
  const involvesCert = Boolean(raw.involves_certification ?? raw.safety_impact_flag);
  const notifyStatus: PlmEcrNotifyStatus =
    raw.notify_status === 'notified' || raw.status === 'notified_archived'
      ? 'notified'
      : 'unnotified';

  return {
    id: Number(raw.id ?? 0),
    ecrNo: String(raw.ecr_no),
    title: String(raw.title),
    reasonType: (raw.reason_type || '品质整改') as PlmEcrReasonType,
    targetMaterials: parseJsonArray<string>(raw.target_materials_json).map(String),
    affectedProducts: parseJsonArray<PlmEcrAffectedProduct>(raw.affected_products_json),
    safetyImpactFlag: Boolean(raw.safety_impact_flag),
    moldCostEst: Number(raw.mold_cost_est ?? 0),
    obsoleteStockEst: Number(raw.obsolete_stock_est ?? 0),
    cycleDaysEst: Number(raw.cycle_days_est ?? 0),
    status: (raw.status || 'evaluating') as PlmEcrStatus,
    convertedEcnNo: raw.converted_ecn_no ? String(raw.converted_ecn_no) : null,
    applicant: String(raw.applicant ?? ''),
    applicantUserId: raw.applicant_user_id ? String(raw.applicant_user_id) : null,
    submittedByUserId: raw.submitted_by_user_id ? String(raw.submitted_by_user_id) : null,
    evaluator: raw.evaluator ? String(raw.evaluator) : null,
    evaluatorUserId: raw.evaluator_user_id ? String(raw.evaluator_user_id) : null,
    evalNote: raw.eval_note ? String(raw.eval_note) : null,
    applyDate: raw.apply_date ? String(raw.apply_date) : toIso(raw.created_at ?? raw.createdAt ?? new Date()).slice(0, 10),
    projectName: raw.project_name ? String(raw.project_name) : null,
    productModel: raw.product_model ? String(raw.product_model) : null,
    beforeChangeDesc: raw.before_change_desc ? String(raw.before_change_desc) : null,
    afterChangePlan: raw.after_change_plan ? String(raw.after_change_plan) : null,
    rohsCompliant: Boolean(raw.rohs_compliant),
    rdTestResult: raw.rd_test_result ? String(raw.rd_test_result) : null,
    qaTestResult: raw.qa_test_result ? String(raw.qa_test_result) : null,
    pilotRunQty: raw.pilot_run_qty != null ? Number(raw.pilot_run_qty) : null,
    inventoryPlan: parseInventoryPlan(raw.inventory_plan_json),
    involvesCertification: involvesCert,
    notifyDepartments: parseJsonArray<string>(raw.notify_departments_json).map(String),
    notifyStatus,
    originalEcrNo: raw.original_ecr_no ? String(raw.original_ecr_no) : null,
    externalTableKey: raw.external_table_key ? String(raw.external_table_key) : null,
    externalRecordId: raw.external_record_id ? String(raw.external_record_id) : null,
    isHistoricalImport: Boolean(raw.is_historical_import),
    reviewNodes: parseJsonArray<PlmEcrReviewNode>(raw.review_nodes_json),
    notifiedAt: raw.notified_at ? toIso(raw.notified_at) : null,
    notifiedBy: raw.notified_by ? String(raw.notified_by) : null,
    createdAt: toIso(raw.created_at ?? raw.createdAt ?? new Date()),
    updatedAt: toIso(raw.updatedAt ?? raw.updated_at ?? new Date()),
  };
}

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

// ==================== JL-QA-005 V1.5 Electronic Signoff, Notify Preview & Historical Import ====================

export async function signoffEcrReviewNode(
  db: Database,
  input: unknown,
  actor: WorkbenchActor,
  options: { nowMs?: number; isAdmin?: boolean } = {},
): Promise<PlmEcrNodeSignoffResponse> {
  const parsed = EcrNodeSignoffSchema.safeParse(input);
  if (!parsed.success) {
    throw new PlmServiceError('INVALID_ECR_SIGNOFF', 400, '会签电子签批参数无效', {
      issues: parsed.error.issues.slice(0, 6),
    });
  }
  const { ecrNo, nodeId, decision, comment } = parsed.data;
  const nowMs = options.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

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

    if (ecr.isHistoricalImport) {
      throw new PlmServiceError(
        'HISTORICAL_IMPORT_READONLY',
        409,
        `历史导入记录 ${ecrNo} 为只读归档，不允许执行会签签批`,
      );
    }
    if (ecr.status !== 'in_review') {
      throw new PlmServiceError(
        'INVALID_ECR_STATE',
        409,
        `变更申请 ${ecrNo} 当前状态为「${ecr.status}」，仅会签评审中（in_review）可执行电子签批`,
      );
    }

    const nodes = [...(ecr.reviewNodes ?? [])];
    const targetIdx = nodes.findIndex((n) => n.nodeId === nodeId);
    if (targetIdx < 0) {
      throw new PlmServiceError('REVIEW_NODE_NOT_FOUND', 404, `未找到会签节点：${nodeId}`);
    }
    let targetNode = nodes[targetIdx]!;
    if (targetNode.status !== 'pending') {
      throw new PlmServiceError(
        'NODE_ALREADY_SIGNED',
        409,
        `会签节点「${targetNode.roleLabel}」已由 ${targetNode.signedBy ?? targetNode.assigneeName} 签批，不可重复签署`,
      );
    }

    // Strict node ownership & user-ID binding validation (no name-only fallback!)
    if (!isValidAssigneeName(targetNode.assigneeName)) {
      throw new PlmServiceError(
        'REVIEW_NODE_UNASSIGNED',
        403,
        `会签节点「${targetNode.roleLabel}」尚未指定具体确认人，禁止任意用户代签`,
        { nodeId, role: targetNode.role },
      );
    }

    if (targetNode.assigneeMemberKey) {
      [targetNode] = await resolveReviewers(db, [targetNode], transaction, true);
    }
    const expectedUserId = targetNode.assigneeUserId?.trim() || null;
    const actorUserId = actor.userId?.trim() || null;

    if (!expectedUserId && (targetNode.assigneeMemberKey || !options.isAdmin)) {
      throw new PlmServiceError(
        'REVIEW_NODE_UNBOUND_USER',
        403,
        `会签节点「${targetNode.roleLabel}」未绑定系统用户 ID，禁止凭姓名代签，请重新指派绑定账号`,
        { nodeId, role: targetNode.role, expectedAssignee: targetNode.assigneeName },
      );
    }

    const matchesUserId = Boolean(expectedUserId && actorUserId && expectedUserId === actorUserId);
    const allowed = Boolean((options.isAdmin && !targetNode.assigneeMemberKey) || matchesUserId);
    if (!allowed) {
      throw new PlmServiceError(
        'REVIEW_NODE_FORBIDDEN',
        403,
        `节点归属校验失败：会签节点「${targetNode.roleLabel}」指定确认人为 ${targetNode.assigneeName}，当前操作人 ${actor.name} 无权代签`,
        {
          nodeId,
          expectedAssignee: targetNode.assigneeName,
          expectedAssigneeUserId: expectedUserId,
          actorName: actor.name,
          actorUserId,
        },
      );
    }

    // Separation of Duties (SoD): applicant and actual submitter MUST NOT sign off their own ECR
    const applicantId = ecr.applicantUserId?.trim() || null;
    const submitterId = ecr.submittedByUserId?.trim() || null;
    const applicantName = ecr.applicant?.trim() || null;
    const isSameApplicantById = Boolean(applicantId && actorUserId && applicantId === actorUserId);
    const isSameSubmitterById = Boolean(submitterId && actorUserId && submitterId === actorUserId);
    const isSameApplicantByLegacyName = Boolean(
      !applicantId && applicantName && actor.name.trim() && applicantName === actor.name.trim(),
    );
    if (isSameApplicantById || isSameSubmitterById || isSameApplicantByLegacyName) {
      throw new PlmServiceError(
        'SOD_VIOLATION',
        403,
        isSameSubmitterById && !isSameApplicantById
          ? `变更申请 ${ecrNo} 触发职责分离（SoD）约束：实际提交人（${actor.name}）严禁自行签批会签节点「${targetNode.roleLabel}」`
          : `变更申请 ${ecrNo} 触发职责分离（SoD）约束：申请人（${actor.name}）严禁自行签批会签节点「${targetNode.roleLabel}」`,
        {
          ecrNo,
          nodeId,
          applicantUserId: applicantId,
          submittedByUserId: submitterId,
          actorUserId,
        },
      );
    }

    const signedNode: PlmEcrReviewNode = {
      ...targetNode,
      status: decision,
      comment: comment?.trim() || (decision === 'approved' ? '同意变更' : '不予变更'),
      signedAt: nowIso,
      signedBy: actor.name,
      signedByUserId: actor.userId,
    };
    nodes[targetIdx] = signedNode;

    const requiredNodes = nodes.filter((n) => n.required !== false);
    const allRequiredApproved =
      requiredNodes.length > 0 && requiredNodes.every((n) => n.status === 'approved');

    let nextStatus: PlmEcrStatus = ecr.status;
    if (decision === 'rejected') {
      nextStatus = 'rejected';
    } else if (allRequiredApproved) {
      nextStatus = 'approved_pending_notify';
    }

    const updatePayload: Record<string, unknown> = {
      review_nodes_json: nodes,
      status: nextStatus,
    };
    if (nextStatus !== 'in_review') {
      updatePayload.evaluator = actor.name;
      updatePayload.evaluator_user_id = actor.userId;
      updatePayload.eval_note = signedNode.comment;
    }

    await ecrModel.update(updatePayload, { where: { ecr_no: ecrNo }, transaction });

    const updatedEcr: PlmEcr = {
      ...ecr,
      status: nextStatus,
      reviewNodes: nodes,
      evaluator: nextStatus !== 'in_review' ? actor.name : ecr.evaluator,
      evaluatorUserId: nextStatus !== 'in_review' ? actor.userId : ecr.evaluatorUserId,
      evalNote: nextStatus !== 'in_review' ? signedNode.comment ?? ecr.evalNote : ecr.evalNote,
      updatedAt: nowIso,
    };

    return {
      ok: true as const,
      ecr: updatedEcr,
      signedNode,
      allRequiredApproved,
    };
  });
}

export async function previewEcrNotification(
  db: Database,
  ecrNo: string,
  options: { departments?: string[]; env?: Record<string, string | undefined> } = {},
): Promise<PlmEcrNotifyPreviewResponse> {
  const cleanNo = ecrNo.trim();
  const col = db.getCollection('rd_plm_ecrs');
  const row = col ? await col.model.findOne({ where: { ecr_no: cleanNo } }) : null;
  if (!row) {
    throw new PlmServiceError('ECR_NOT_FOUND', 404, `未找到变更申请单：${cleanNo}`);
  }
  const ecr = mapEcrRow(toPlain(row));
  return buildEcrNotifyPreview(ecr, options);
}

export async function dispatchEcrNotification(
  db: Database,
  input: unknown,
  actor: WorkbenchActor,
  options: { nowMs?: number; env?: Record<string, string | undefined> } = {},
): Promise<PlmEcrNotifyDispatchResponse> {
  const parsed = EcrNotifyDispatchSchema.safeParse(input);
  if (!parsed.success) {
    throw new PlmServiceError('INVALID_NOTIFY_INPUT', 400, '通告分发参数无效', {
      issues: parsed.error.issues.slice(0, 6),
    });
  }
  const { ecrNo, departments, note } = parsed.data;
  const mode = parsed.data.mode ?? 'dry_run';
  const nowMs = options.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const autoNotifyEnabled = isEcnAutoNotifyEnabled(options.env);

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
    const effectiveDepts =
      departments && departments.length > 0 ? departments : ecr.notifyDepartments ?? [];

    const preview = buildEcrNotifyPreview(
      { ...ecr, notifyDepartments: effectiveDepts },
      { departments: effectiveDepts, env: options.env },
    );

    if (mode === 'dry_run') {
      return {
        ok: true as const,
        ecr,
        mode,
        autoNotifyEnabled,
        externalSent: false,
        blockedBySafetySwitch: Boolean(ecr.isHistoricalImport) || !autoNotifyEnabled,
        preview,
      };
    }

    // mode === 'mark_notified'
    if (ecr.isHistoricalImport) {
      return {
        ok: true as const,
        ecr,
        mode,
        autoNotifyEnabled,
        externalSent: false,
        blockedBySafetySwitch: true,
        preview,
      };
    }
    if (
      ecr.status !== 'approved_pending_notify' &&
      ecr.status !== 'approved' &&
      ecr.status !== 'notified_archived'
    ) {
      throw new PlmServiceError(
        'INVALID_ECR_NOTIFY_STATE',
        409,
        `变更申请 ${ecrNo} 当前状态为「${ecr.status}」，仅评审通过待通告（approved_pending_notify）可执行通告归档`,
      );
    }

    await ecrModel.update(
      {
        status: 'notified_archived',
        notify_status: 'notified',
        notify_departments_json: effectiveDepts,
        notified_at: new Date(nowMs),
        notified_by: actor.name,
        notify_payload_json: {
          mode,
          autoNotifyEnabled,
          externalSent: false,
          note: note?.trim() || null,
          deepLink: preview.deepLink,
          departmentMappings: preview.departmentMappings,
          archivedAt: nowIso,
          archivedBy: actor.name,
        },
      },
      { where: { ecr_no: ecrNo }, transaction },
    );

    const updatedEcr: PlmEcr = {
      ...ecr,
      status: 'notified_archived',
      notifyStatus: 'notified',
      notifyDepartments: effectiveDepts,
      notifiedAt: nowIso,
      notifiedBy: actor.name,
      updatedAt: nowIso,
    };

    return {
      ok: true as const,
      ecr: updatedEcr,
      mode,
      autoNotifyEnabled,
      externalSent: false,
      blockedBySafetySwitch: !autoNotifyEnabled,
      preview: {
        ...preview,
        status: 'notified_archived',
        notifyStatus: 'notified',
      },
    };
  });
}

// Legacy imports without a table ID occupy a separate namespace. Explicit keys are non-empty.
function historicalSourceKey(tableKey: string, recordId: string): string {
  return JSON.stringify([tableKey, recordId]);
}

// ecr_no remains the unique action/deep-link key. Keep the full source number separately.
function availableHistoricalNo(base: string, taken: ReadonlyMap<string, unknown>): string {
  let candidate = base;
  for (let n = 2; taken.has(candidate); n++) {
    const suffix = '-H' + n;
    candidate = base.slice(0, 64 - suffix.length) + suffix;
  }
  return candidate;
}

export async function importHistoricalEcrs(
  db: Database,
  input: unknown,
  actor: WorkbenchActor,
  nowMs = Date.now(),
): Promise<PlmEcrHistoricalImportResponse> {
  const parsed = EcrHistoricalImportSchema.safeParse(input);
  if (!parsed.success) {
    throw new PlmServiceError('INVALID_HISTORICAL_IMPORT', 400, '历史 ECR 导入参数校验失败', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }

  const nowIso = new Date(nowMs).toISOString();
  const year = nowIso.slice(0, 4);

  return db.sequelize.transaction(async (transaction: any) => {
    const ecrModel = db.getCollection('rd_plm_ecrs')!.model;
    // Concurrent batches can compete for the same number even across different tables.
    if (isPostgresDb(db)) {
      await db.sequelize.query("SELECT pg_advisory_xact_lock(hashtext('rd_plm_ecrs:history'))", { transaction });
    }
    const existingRows = (await ecrModel.findAll({ transaction })).map(toPlain);
    const bySource = new Map<string, Record<string, any>>();
    const byEcrNo = new Map<string, Record<string, any>>();

    for (const r of existingRows) {
      if (r.external_record_id) {
        bySource.set(historicalSourceKey(r.external_table_key ?? '', r.external_record_id), r);
      }
      if (r.ecr_no) byEcrNo.set(String(r.ecr_no), r);
    }

    let seq = nextSequenceNumber([...byEcrNo.keys()], /^ECR-\d{4}-(\d+)$/);
    let createdCount = 0;
    let updatedCount = 0;
    let skippedCount = 0;
    const items: PlmEcr[] = [];

    for (const rec of parsed.data.records) {
      const tableKey = rec.externalTableKey ?? parsed.data.externalTableKey ?? '';
      const extId = rec.externalRecordId;
      const sourceKey = historicalSourceKey(tableKey, extId);
      const matched = bySource.get(sourceKey);
      const requestedEcrNo = rec.ecrNo;
      const matchedByNo = requestedEcrNo ? byEcrNo.get(requestedEcrNo) : undefined;

      if (matched && !matched.is_historical_import) {
        throw new PlmServiceError(
          'HISTORICAL_IMPORT_CONFLICT',
          409,
          `外部记录 ${extId} 命中非历史现网变更单 ${String(matched.ecr_no)}，禁止通过历史导入覆盖`,
          { externalRecordId: extId, ecrNo: String(matched.ecr_no) },
        );
      }

      if (!matched && matchedByNo && !matchedByNo.is_historical_import) {
        throw new PlmServiceError(
          'HISTORICAL_IMPORT_CONFLICT',
          409,
          `变更单号 ${requestedEcrNo} 已被非历史现网变更单占用（状态：${String(matchedByNo.status ?? '')}），禁止通过历史导入覆盖`,
          { externalRecordId: extId, ecrNo: requestedEcrNo, existingStatus: matchedByNo.status ?? null },
        );
      }

      const materials = normalizeTargetMaterials(rec.targetMaterials);
      const safeStatus: PlmEcrStatus = rec.status === 'rejected' ? 'rejected' : 'notified_archived';
      const ecrNo = matched
        ? String(matched.ecr_no)
        : availableHistoricalNo(requestedEcrNo ?? `ECR-${year}-${String(seq++).padStart(4, '0')}`, byEcrNo);

      const payload: Record<string, unknown> = {
        ecr_no: ecrNo,
        original_ecr_no: requestedEcrNo ?? matched?.original_ecr_no ?? null,
        title: rec.title,
        reason_type: rec.reasonType ?? '品质整改',
        target_materials_json: materials,
        safety_impact_flag: Boolean(rec.involvesCertification),
        status: safeStatus,
        applicant: rec.applicant || matched?.applicant || actor.name,
        apply_date: rec.applyDate || matched?.apply_date || nowIso.slice(0, 10),
        project_name: rec.projectName?.trim() || null,
        product_model: rec.productModel?.trim() || null,
        before_change_desc: rec.beforeChangeDesc?.trim() || null,
        after_change_plan: rec.afterChangePlan?.trim() || null,
        rohs_compliant: Boolean(rec.rohsCompliant),
        rd_test_result: rec.rdTestResult?.trim() || null,
        qa_test_result: rec.qaTestResult?.trim() || null,
        pilot_run_qty: rec.pilotRunQty ?? null,
        inventory_plan_json: rec.inventoryPlan ?? null,
        involves_certification: Boolean(rec.involvesCertification),
        notify_departments_json: rec.notifyDepartments ?? [],
        notify_status: 'notified',
        external_table_key: tableKey,
        external_record_id: extId,
        is_historical_import: true,
        review_nodes_json: Array.isArray(rec.reviewNodes) ? rec.reviewNodes : [],
        eval_note: rec.evalNote?.trim() || '2026 历史变更评审单只读归档导入',
        notified_at: matched?.notified_at ?? new Date(nowMs),
        notified_by: matched?.notified_by ?? actor.name,
      };

      if (matched) {
        if (Object.entries(payload).every(([field, value]) => isDeepStrictEqual(matched[field], value))) {
          skippedCount++;
          items.push(mapEcrRow(matched));
          continue;
        }
        await ecrModel.update(payload, { where: { id: matched.id, is_historical_import: true }, transaction });
        const merged = { ...matched, ...payload, updatedAt: nowIso };
        bySource.set(sourceKey, merged);
        byEcrNo.set(ecrNo, merged);
        updatedCount++;
        items.push(mapEcrRow(merged));
      } else {
        const created = await ecrModel.create(
          {
            ...payload,
            affected_products_json: [],
            mold_cost_est: 0,
            obsolete_stock_est: 0,
            cycle_days_est: 0,
            converted_ecn_no: null,
            applicant_user_id: actor.userId,
            evaluator: '历史归档',
            evaluator_user_id: null,
            created_at: new Date(nowMs),
          },
          { transaction },
        );
        const plainCreated = toPlain(created);
        bySource.set(sourceKey, plainCreated);
        byEcrNo.set(ecrNo, plainCreated);
        createdCount++;
        items.push(mapEcrRow(plainCreated));
      }
    }

    return {
      ok: true as const,
      created: createdCount,
      updated: updatedCount,
      skipped: skippedCount,
      externalNotificationsSent: 0 as const,
      items,
    };
  });
}
