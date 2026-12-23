import type { Database } from '@nocobase/database';
import type {
  FeishuApprovalCardRecord,
  FeishuApprovalTargetType,
} from '../../shared/defect-feishu/index';
import { DefectFeishuError, buildRowLockOpts, buildTxOpts, toPlain } from './errors';
import { applyIpdReviewDecision, collectIpdNodeSodUserIds } from './feishu-ipd-writeback';

export interface TargetWritebackResult {
  targetType: FeishuApprovalTargetType;
  targetId: string;
  previousStatus: string;
  nextStatus: string;
  activatedNextNodeKeys?: string[];
  unlockedFilesCount?: number;
}

export interface CallbackActorContext {
  userId: string;
  displayName: string;
  roleLabel: string;
  candidateNames: string[];
}

export function parseJsonField<T>(raw: unknown, fallback: T): T {
  if (raw === null || raw === undefined) return fallback;
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }
  return raw as T;
}

/**
 * Enforces Separation of Duties (SoD) strictly by user ID, with fallback name comparison
 * (and Fail-Closed rejection when both initiator ID and initiator name are missing on legacy rows).
 */
export function assertSodNotSelf(
  actorUserId: string,
  creatorUserIds: Array<unknown>,
  targetLabel: string,
  fallback?: {
    initiatorName?: unknown;
    actorNames?: readonly string[];
    requireAtLeastOneAttribution?: boolean;
  },
): void {
  const cleanActor = actorUserId.trim();
  let hasAnyUserId = false;

  for (const rawCreator of creatorUserIds) {
    if (rawCreator === null || rawCreator === undefined) continue;
    const creator = String(rawCreator).trim();
    if (!creator) continue;
    hasAnyUserId = true;
    if (creator === cleanActor) {
      throw new DefectFeishuError(
        'SOD_SELF_APPROVAL_FORBIDDEN',
        403,
        `职责分离核验阻断：申请人/发起人（用户 #${cleanActor}）不可审批本人发起的 ${targetLabel}`,
        { actorUserId: cleanActor, targetLabel },
      );
    }
  }

  if (!hasAnyUserId && fallback) {
    const initName =
      typeof fallback.initiatorName === 'string' ? fallback.initiatorName.trim() : '';
    if (!initName && fallback.requireAtLeastOneAttribution) {
      throw new DefectFeishuError(
        'SOD_INITIATOR_MISSING',
        403,
        `${targetLabel} 缺少发起人标识，职责分离护栏 Fail-Closed 拦截审批（请先补齐发起人用户 ID）`,
        { targetLabel },
      );
    }
    if (initName && Array.isArray(fallback.actorNames)) {
      const normalizedInit = initName.toLowerCase();
      const matched = fallback.actorNames.some(
        (n) => n.trim().toLowerCase() === normalizedInit,
      );
      if (matched) {
        throw new DefectFeishuError(
          'SOD_SELF_APPROVAL_FORBIDDEN',
          403,
          `职责分离核验阻断：历史单据发起人「${initName}」与当前审批人一致，禁止自审 ${targetLabel}`,
          { actorUserId: cleanActor, targetLabel },
        );
      }
    }
  }
}

export function assertAffectedOne(updateRes: unknown, entityLabel: string): void {
  const affected = Array.isArray(updateRes) ? Number(updateRes[0] ?? 0) : Number(updateRes ?? 0);
  if (affected !== 1) {
    throw new DefectFeishuError(
      'LOCK_VERSION_CONFLICT',
      409,
      `${entityLabel} 发生并发状态或版本冲突，请刷新后重试`,
      { entityLabel },
    );
  }
}

function buildUpdatedFourStepEcnSteps(
  rawSteps: unknown,
  decision: 'approve' | 'reject',
  prevStatus: string,
  actorName: string,
  nowIso: string,
  comment?: string,
): Array<Record<string, unknown>> {
  const parsed = parseJsonField<Array<Record<string, unknown>>>(rawSteps, []);
  const steps = Array.isArray(parsed) ? parsed : [];
  const step0 = { name: '研发发起', state: 'done', ...(steps[0] ?? {}) };
  const step1 = { name: '技术审核', state: 'done', ...(steps[1] ?? {}) };
  const step2 = { name: '跨部门会签', state: 'doing', ...(steps[2] ?? {}) };
  const step3 = { name: '批准推 SAP', state: 'wait', ...(steps[3] ?? {}) };

  if (decision === 'approve') {
    return [
      { ...step0, state: 'done' },
      { ...step1, state: 'done' },
      {
        ...step2,
        state: 'done',
        actor: actorName,
        at: nowIso,
        comment: comment?.trim() || 'CCB 飞书双工审批通过',
      },
      { ...step3, state: 'doing' },
    ];
  }

  const activeIndex = prevStatus === '评审中' ? 2 : 3;
  const base = [step0, step1, step2, step3];
  return base.map((step, idx) => {
    if (idx === activeIndex) {
      return {
        ...step,
        state: 'rejected',
        actor: actorName,
        at: nowIso,
        comment: comment?.trim() || '飞书双工审批驳回，请补充材料后重新提交',
      };
    }
    if (idx > activeIndex) return { ...step, state: 'wait' };
    return step;
  });
}

/**
 * P2-1 Dispatch Preflight: verifies target exists (when table is registered) and fails fast
 * if the bound `approverUserId` violates SoD before creating or posting an approval card.
 */
export async function preflightApprovalDispatchTarget(
  db: Database,
  targetType: FeishuApprovalTargetType,
  targetId: string,
  approverUserId: number | null,
): Promise<void> {
  const approverStr = approverUserId != null ? String(approverUserId) : '';

  if (targetType === 'plm_ecr') {
    const col = db.getCollection('rd_plm_ecrs');
    if (!col) return;
    const row = await col.model.findOne({ where: { ecr_no: targetId } });
    if (!row) throw new DefectFeishuError('TARGET_NOT_FOUND', 404, `未找到 ECR ${targetId}`);
    const ecr = toPlain(row);
    if (approverStr) assertSodNotSelf(approverStr, [ecr.applicant_user_id], `ECR ${targetId}`);
    return;
  }

  if (targetType === 'plm_ecn') {
    const col = db.getCollection('rd_plm_ecns');
    if (!col) return;
    const row = await col.model.findOne({ where: { ecn_no: targetId } });
    if (!row) throw new DefectFeishuError('TARGET_NOT_FOUND', 404, `未找到 ECN ${targetId}`);
    const ecn = toPlain(row);
    if (approverStr) assertSodNotSelf(approverStr, [ecn.initiator_user_id], `ECN ${targetId}`);
    return;
  }

  if (targetType === 'drawing_signoff') {
    const col = db.getCollection('rd_plm_drawing_packages');
    if (!col) return;
    const row = await col.model.findOne({ where: { package_code: targetId } });
    if (!row) throw new DefectFeishuError('TARGET_NOT_FOUND', 404, `未找到图纸发布包 ${targetId}`);
    const pkg = toPlain(row);
    if (approverStr) {
      assertSodNotSelf(
        approverStr,
        [pkg.created_by_user_id, pkg.owner_user_id, pkg.submitted_by_user_id],
        `图纸发布包 ${targetId}`,
      );
    }
    return;
  }

  const nodeCol = db.getCollection('rd_workflow_nodes');
  if (!nodeCol) return;
  const [projPart, keyPart] = targetId.includes('::') ? targetId.split('::', 2) : ['', targetId];
  const nodeWhere = projPart
    ? { project_work_item_id: projPart, node_key: keyPart }
    : { id: Number(keyPart) || targetId };
  const row = await nodeCol.model.findOne({ where: nodeWhere });
  if (!row) throw new DefectFeishuError('TARGET_NOT_FOUND', 404, `未找到 IPD 阶段评审节点 ${targetId}`);
  const node = toPlain(row);
  if (approverStr && node.project_work_item_id && node.node_key) {
    const sodIds = await collectIpdNodeSodUserIds(
      db,
      String(node.project_work_item_id),
      String(node.node_key),
      {},
    );
    assertSodNotSelf(approverStr, sodIds, `IPD 阶段评审 ${targetId}`);
  }
}

export async function applyFeishuTargetDecision(
  db: Database,
  card: FeishuApprovalCardRecord,
  decision: 'approve' | 'reject',
  actor: CallbackActorContext,
  comment: string | undefined,
  nowMs: number,
  tx: unknown,
): Promise<TargetWritebackResult> {
  if (card.targetType === 'ipd_review') {
    return applyIpdReviewDecision(db, card, decision, actor, comment, nowMs, tx);
  }

  const lockOpts = buildRowLockOpts(tx);
  const txOpts = buildTxOpts(tx);
  const now = new Date(nowMs);
  const nowIso = now.toISOString();
  const actorNames = Array.from(new Set([actor.displayName, ...actor.candidateNames]));

  if (card.targetType === 'plm_ecr') {
    const col = db.getCollection('rd_plm_ecrs');
    if (!col) throw new DefectFeishuError('TARGET_TABLE_MISSING', 500, 'rd_plm_ecrs 表尚未注册');
    const row = await col.model.findOne({ where: { ecr_no: card.targetId }, ...lockOpts });
    if (!row) throw new DefectFeishuError('TARGET_NOT_FOUND', 404, `未找到 ECR ${card.targetId}`);
    const ecr = toPlain(row);
    assertSodNotSelf(actor.userId, [ecr.applicant_user_id], `ECR ${card.targetId}`, {
      initiatorName: ecr.applicant,
      actorNames,
      requireAtLeastOneAttribution: true,
    });
    const prev = String(ecr.status ?? '');
    if (prev !== 'evaluating') {
      throw new DefectFeishuError(
        'INVALID_TARGET_STATUS',
        409,
        `ECR ${card.targetId} 当前状态为「${prev}」，不可执行飞书审批回写`,
      );
    }
    const next = decision === 'approve' ? 'approved' : 'rejected';
    const note = [
      ecr.eval_note ? String(ecr.eval_note) : null,
      comment ? `[飞书审批] ${comment}` : null,
    ]
      .filter(Boolean)
      .join(' | ');
    const res = await col.model.update(
      {
        status: next,
        evaluator: actor.displayName,
        evaluator_user_id: actor.userId,
        eval_note: note || null,
      },
      { where: { ecr_no: card.targetId, status: 'evaluating' }, ...txOpts },
    );
    assertAffectedOne(res, `ECR ${card.targetId}`);
    return { targetType: 'plm_ecr', targetId: card.targetId, previousStatus: prev, nextStatus: next };
  }

  if (card.targetType === 'plm_ecn') {
    const col = db.getCollection('rd_plm_ecns');
    if (!col) throw new DefectFeishuError('TARGET_TABLE_MISSING', 500, 'rd_plm_ecns 表尚未注册');
    const row = await col.model.findOne({ where: { ecn_no: card.targetId }, ...lockOpts });
    if (!row) throw new DefectFeishuError('TARGET_NOT_FOUND', 404, `未找到 ECN ${card.targetId}`);
    const ecn = toPlain(row);
    assertSodNotSelf(actor.userId, [ecn.initiator_user_id], `ECN ${card.targetId}`, {
      initiatorName: ecn.owner_name,
      actorNames,
      requireAtLeastOneAttribution: true,
    });
    const prev = String(ecn.status ?? '');
    if (prev !== '评审中' && !(decision === 'reject' && prev === '待推 SAP')) {
      throw new DefectFeishuError(
        'INVALID_TARGET_STATUS',
        409,
        `ECN ${card.targetId} 当前状态为「${prev}」，不可执行飞书审批回写`,
      );
    }
    const next = decision === 'approve' ? '待推 SAP' : '已驳回';
    const nextSteps = buildUpdatedFourStepEcnSteps(
      ecn.steps_json,
      decision,
      prev,
      actor.displayName,
      nowIso,
      comment,
    );
    const res = await col.model.update(
      {
        status: next,
        sap_sync: decision === 'approve' ? '审批通过 · 等待 SAP 对账写入' : '已驳回 · 变更已挂起',
        steps_json: nextSteps,
      },
      { where: { ecn_no: card.targetId, status: prev }, ...txOpts },
    );
    assertAffectedOne(res, `ECN ${card.targetId}`);
    return { targetType: 'plm_ecn', targetId: card.targetId, previousStatus: prev, nextStatus: next };
  }

  // targetType === 'drawing_signoff'
  const pkgCol = db.getCollection('rd_plm_drawing_packages');
  const signoffCol = db.getCollection('rd_plm_package_signoffs');
  if (!pkgCol || !signoffCol) {
    throw new DefectFeishuError(
      'TARGET_TABLE_MISSING',
      500,
      'rd_plm_drawing_packages 或 rd_plm_package_signoffs 表尚未注册',
    );
  }
  const row = await pkgCol.model.findOne({ where: { package_code: card.targetId }, ...lockOpts });
  if (!row) throw new DefectFeishuError('TARGET_NOT_FOUND', 404, `未找到图纸发布包 ${card.targetId}`);
  const pkg = toPlain(row);
  assertSodNotSelf(
    actor.userId,
    [pkg.created_by_user_id, pkg.owner_user_id, pkg.submitted_by_user_id],
    `图纸发布包 ${card.targetId}`,
  );
  const prev = String(pkg.status ?? '');
  if (prev !== 'in_signoff') {
    throw new DefectFeishuError(
      'INVALID_TARGET_STATUS',
      409,
      `图纸发布包 ${card.targetId} 当前状态为「${prev}」，不可会签`,
    );
  }

  const round = Number(pkg.signoff_round ?? 1);
  const currentRound = (
    await signoffCol.model.findAll({ where: { package_id: card.targetId }, ...txOpts })
  )
    .map(toPlain)
    .filter((s) => Number(s.round ?? 1) === round);
  if (currentRound.length === 0) {
    throw new DefectFeishuError(
      'SIGNOFF_RECORD_NOT_FOUND',
      404,
      `图纸发布包 ${card.targetId} 第 ${round} 轮无有效会签名单，禁止审批`,
    );
  }
  const matched = currentRound.find((s) => String(s.signer_user_id ?? '').trim() === actor.userId);
  if (!matched) {
    throw new DefectFeishuError(
      'SIGNER_MISMATCH',
      403,
      `用户 #${actor.userId} 不在图纸发布包 ${card.targetId} 当前轮次会签名单内，禁止越权回写`,
    );
  }
  if (matched.decision !== 'pending') {
    throw new DefectFeishuError(
      'SIGNOFF_ALREADY_DECIDED',
      409,
      `该会签节点已完成决策（${String(matched.decision)}），禁止重复修改`,
    );
  }

  const signoffDecision = decision === 'approve' ? 'approved' : 'rejected';
  const signoffUpdate = await signoffCol.model.update(
    { decision: signoffDecision, comment: comment ?? null, signed_at: now },
    { where: { id: matched.id, decision: 'pending' }, ...txOpts },
  );
  assertAffectedOne(signoffUpdate, `会签记录 #${matched.id}`);

  const refreshedCurrent = (
    await signoffCol.model.findAll({ where: { package_id: card.targetId }, ...txOpts })
  )
    .map(toPlain)
    .filter((s) => Number(s.round ?? 1) === round);

  const nextPkgStatus =
    decision === 'reject'
      ? 'draft'
      : refreshedCurrent.length > 0 && refreshedCurrent.every((s) => s.decision === 'approved')
        ? 'approved'
        : 'in_signoff';

  const pkgLockVersion = Number(pkg.lock_version ?? 1);
  const pkgUpdate = await pkgCol.model.update(
    { status: nextPkgStatus, lock_version: pkgLockVersion + 1 },
    {
      where: { package_code: card.targetId, lock_version: pkgLockVersion, status: 'in_signoff' },
      ...txOpts,
    },
  );
  assertAffectedOne(pkgUpdate, `图纸发布包 ${card.targetId}`);

  let unlockedFilesCount = 0;
  if (nextPkgStatus === 'approved') {
    const fileCol = db.getCollection('rd_plm_files');
    if (fileCol) {
      const unlockRes = await fileCol.model.update(
        { signoff_locked: false },
        { where: { drawing_package_id: card.targetId }, ...txOpts },
      );
      unlockedFilesCount = Array.isArray(unlockRes)
        ? Number(unlockRes[0] ?? 0)
        : Number(unlockRes ?? 0);
    }
  }

  return {
    targetType: 'drawing_signoff',
    targetId: card.targetId,
    previousStatus: prev,
    nextStatus: nextPkgStatus,
    unlockedFilesCount,
  };
}
