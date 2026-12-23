import { isDeepStrictEqual } from 'node:util';
import { randomUUID } from 'node:crypto';
import { notification, serverNotifications, userId } from '../../../../workbench-shell/src/shared/notifications';
import type { Database } from '@nocobase/database';
import type {
  PlmEcn,
  PlmEcr,
  PlmEcrHistoricalImportResponse,
  PlmEcrNodeSignoffResponse,
  PlmEcrNotifyDispatchResponse,
  PlmEcrNotifyPreviewResponse,
  PlmEcrReviewNode,
  PlmEcrStatus,
} from '../../shared/plm/index';
import type { WorkbenchActor } from '../auth-helpers';
import { isPostgresDb } from '../sap-plm-service';
import { CCB_DEPARTMENTS, PlmServiceError, toPlain } from './common';
import { buildEcrNotifyPreview, isEcnAutoNotifyEnabled, isValidAssigneeName, normalizeTargetMaterials } from './ecr-review-helpers';
import { EcrHistoricalImportSchema, EcrNodeSignoffSchema, EcrNotifyDispatchSchema, nextSequenceNumber } from './p2p3-common';

import { mapEcrRow } from './ecr-mapper';
import { prepareDepartmentNotice, type NotificationApp } from './ecr-department-notice';
import { forbidden, ownedSignoffNodes, type PersonalActor } from './signoff-access';

// Like the ECR preview, address only the signer on a fresh unbound channel.
// No title, comments, names or contact data from the ECN enter the message.
export async function prepareEcnNotice(
  db: Database, transaction: unknown, ecn: PlmEcn, actorId: string | null, stage: 'ccb' | 'approved', nowMs: number,
) {
  const recipient = userId.safeParse(actorId);
  if (!recipient.success || !/^ECN-(?:\d{4}-)?\d{1,8}$/.test(ecn.id)) return;
  const message = notification.parse({
    channel: 'rd_ecn_preview_' + randomUUID(), domain: 'rd', eventType: 'status_change',
    objectId: ecn.id, recipientUserId: recipient.data,
    dedupeKey: ['rd', 'ecn', stage, ecn.id, nowMs].join(':'),
    title: '预演 · 工程变更通告 ' + ecn.id,
    summary: stage === 'ccb' ? '四部门会签已通过，待终审。' : '工程变更终审已批准。',
    actionUrl: '/plm/plm/ecn?ecnId=' + ecn.id,
    payload: { ecnNo: ecn.id, stage, departments: CCB_DEPARTMENTS, dryRun: true },
  });
  const audit = db.getCollection('rd_workbox_audit_logs')!.model;
  const entry = {
    action: 'ecn_department_notice', actor_user_id: recipient.data, actor_name: '工程变更通告',
    created_at: new Date(nowMs), detail_json: message.payload,
  };
  await audit.create(entry, { transaction });
  const app: NotificationApp | undefined = db.app;
  if (app?.resourceManager) {
    // Shell delivery opens its own transaction only after the signature commits.
    return async () => {
      try {
        await serverNotifications(app).send(message);
      } catch {
        await audit.create({ ...entry, action: 'ecn_department_delivery_failed' })
          .catch(() => console.warn('工程变更通告回执记录失败'));
      }
    };
  }

  // Database-only callers have no adapter registry. Persist the suppressed
  // receipt atomically in the shell collection, never queue a delivery.
  await db.getCollection('sw_notification_deliveries')?.model.create({
    id: randomUUID(), dedupe_key: message.dedupeKey, channel: message.channel, domain: message.domain,
    object_id: message.objectId, actor_user_id: 'system', event_type: message.eventType,
    recipient_user_id: recipient.data, effective_recipient_user_id: recipient.data,
    title: message.title, summary: message.summary, action_url: message.actionUrl, payload_json: message.payload,
    status: 'suppressed', retry_count: 0, created_at: new Date(nowMs), sent_at: null, next_attempt_at: null,
  }, { transaction });
}

// ==================== JL-QA-005 V1.5 Electronic Signoff, Notify Preview & Historical Import ====================

export async function signoffEcrReviewNode(
  db: Database,
  input: unknown,
  actor: WorkbenchActor,
  options: { nowMs?: number; isAdmin?: boolean; personal?: PersonalActor; app?: NotificationApp } = {},
): Promise<PlmEcrNodeSignoffResponse> {
  const parsed = EcrNodeSignoffSchema.safeParse(input);
  if (!parsed.success) {
    throw new PlmServiceError('INVALID_ECR_SIGNOFF', 400, '会签电子签批参数无效', {
      issues: parsed.error.issues.slice(0, 6),
    });
  }
  const { ecrNo, nodeId, decision, comment, isProxySignoff, proxyReason } = parsed.data;
  const actorUserId = actor.userId?.trim();
  const canProxy = options.isAdmin === true && !options.personal;
  if (!actorUserId || actor.sourceChannel === 'mcp' || (isProxySignoff && !canProxy)) forbidden();
  const nowMs = options.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const { response, deliver } = await db.sequelize.transaction(async (transaction: any) => {
    const ecrModel = db.getCollection('rd_plm_ecrs')!.model;
    const row = await ecrModel.findOne({
      where: { ecr_no: ecrNo },
      transaction,
      lock: transaction?.LOCK?.UPDATE ?? 'UPDATE',
    });
    if (!row) {
      if (options.personal) forbidden();
      throw new PlmServiceError('ECR_NOT_FOUND', 404, `未找到变更申请单：${ecrNo}`);
    }
    const plain = toPlain(row);
    const ecr = mapEcrRow(plain);
    const personal = options.personal;
    const nodes = [...(ecr.reviewNodes ?? [])];
    const targetIdx = nodes.findIndex(n => n.nodeId === nodeId);
    const targetNode = nodes[targetIdx];
    if (personal && (personal.userId !== actorUserId || ecr.isHistoricalImport || !targetNode ||
        (targetNode.status === 'pending' && ecr.status !== 'in_review'))) forbidden();

    const signer = personal ?? { userId: actorUserId, name: actor.name, internal: true, memberKey: null };
    const { directory, mine } = await ownedSignoffNodes(db, signer, nodes, transaction);
    const ownsTarget = mine.includes(targetNode);
    if (personal && !ownsTarget) forbidden();
    if (personal && directory) actor = { ...actor, name: directory.name };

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

    if (!targetNode) {
      throw new PlmServiceError('REVIEW_NODE_NOT_FOUND', 404, `未找到会签节点：${nodeId}`);
    }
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

    if (!ownsTarget && !canProxy) forbidden();
    if (!ownsTarget && (!isProxySignoff || !proxyReason)) {
      throw new PlmServiceError('INVALID_ECR_SIGNOFF', 400, '请勾选授权代签并填写代签原因');
    }
    if (ownsTarget && (isProxySignoff || proxyReason)) {
      throw new PlmServiceError('INVALID_ECR_SIGNOFF', 400, '本人节点请直接签批，无需代签');
    }
    const proxy = !ownsTarget ? {
      isProxySignoff: true,
      proxySignerUserId: actorUserId,
      proxySignerName: actor.name,
      originalAssigneeName: targetNode.assigneeName,
      proxyReason,
    } : undefined;
    const signedNode: PlmEcrReviewNode = {
      ...targetNode,
      ...(ownsTarget ? { assigneeUserId: actorUserId } : proxy),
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

    // Claim the single final approval under the existing ECR row lock, including previews.
    const notice = nextStatus === 'approved_pending_notify' && nodes.every(n => n.status === 'approved') &&
      ecr.notifyStatus !== 'notified' && !ecr.notifiedAt && !plain.notify_payload_json?.departmentNotice
      ? await prepareDepartmentNotice(db, transaction, ecr, actor.userId, nowIso, options.app)
      : undefined;
    if (notice) updatePayload.notify_payload_json = { ...plain.notify_payload_json, departmentNotice: nowIso };
    await ecrModel.update(updatePayload, { where: { ecr_no: ecrNo }, transaction });
    await db.getCollection('rd_workbox_audit_logs')!.model.create({
      action: 'plmEcrNodeSignoff', actor_user_id: actor.userId, actor_name: actor.name,
      detail_json: { ecrNo, nodeId, decision, nextStatus, ...proxy }, created_at: new Date(nowMs),
    }, { transaction });

    const updatedEcr: PlmEcr = {
      ...ecr,
      status: nextStatus,
      reviewNodes: nodes,
      signoffScope: { userId: actorUserId, nodeIds: mine.filter(n => n !== targetNode && n.status === 'pending').map(n => n.nodeId) },
      evaluator: nextStatus !== 'in_review' ? actor.name : ecr.evaluator,
      evaluatorUserId: nextStatus !== 'in_review' ? actor.userId : ecr.evaluatorUserId,
      evalNote: nextStatus !== 'in_review' ? signedNode.comment ?? ecr.evalNote : ecr.evalNote,
      updatedAt: nowIso,
    };

    return { response: { ok: true as const, ecr: updatedEcr, signedNode, allRequiredApproved }, deliver: notice?.deliver };
  });
  // The shell owns its own transaction. A rolled-back signature must never reach it.
  await deliver?.();
  return response;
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
