import type { Database } from '@nocobase/database';
import {
  AddNodeCommentInputSchema,
  BindNodeDeliverableInputSchema,
  TogglePreReviewItemInputSchema,
  type AddNodeCommentInput,
  type BindNodeDeliverableInput,
  type IpdActor,
  type IpdAutoCheckRule,
  type IpdNodeAuditLog,
  type IpdNodeComment,
  type IpdNodeDeliverable,
  type IpdPreReviewCriterion,
  type IpdPreReviewVerdict,
  type TogglePreReviewItemInput,
} from '../../shared/ipd/index';
import {
  IpdServiceError,
  assertZeroPiiPayload,
  buildLockTxOpts,
  requireCollection,
  runInTransaction,
  toPlainRow,
} from './ipd-error';
import {
  mapAuditRow,
  mapCommentRow,
  mapCriterionRow,
  mapDeliverableRow,
  normalizeIpdNodeStatus,
} from './ipd-mappers';
import {
  evaluateSingleAutoPlmRule,
  validateArtifactEligibility,
} from './plm-link-verifier';

const DELIVERABLE_BIND_PRIVILEGED_ROLES: ReadonlySet<string> = new Set([
  'PMO',
  'PDT经理',
  'LPDT',
  'TR评审专家',
]);

function assertNativeWritableProject(project: Record<string, unknown>, projectId: string): void {
  const source = String(project.source ?? 'meegle');
  if (source !== 'native') {
    throw new IpdServiceError(
      'PROJECT_READONLY_MEEGLE',
      409,
      `项目 ${projectId} 为飞书项目（Meegle）只读同步轨道，禁止直接编辑`,
      { projectId, source },
    );
  }
}

function assertAuthenticatedNodeOperator(
  actor: IpdActor,
  nodeOwnerRole: string,
  actionLabel: string,
): string {
  const userId = typeof actor.userId === 'string' ? actor.userId.trim() : '';
  if (!userId) {
    throw new IpdServiceError(
      'ACTOR_UNAUTHENTICATED',
      403,
      `${actionLabel}需要有效的已认证内部用户标识（userId 不可为空）`,
    );
  }
  const roles = new Set<string>(
    [actor.role, ...(actor.authorizedRoles ?? [])].map((r) => r.trim()).filter((r) => r && r !== 'root'),
  );
  const allowed = Array.from(roles).some(
    (r) => (nodeOwnerRole && r === nodeOwnerRole) || DELIVERABLE_BIND_PRIVILEGED_ROLES.has(r),
  );
  if (!allowed) {
    throw new IpdServiceError(
      'ACTOR_UNAUTHORIZED',
      403,
      `角色「${actor.role}」无权对责任角色为「${nodeOwnerRole || '未指定'}」的节点执行${actionLabel}`,
      { actorRole: actor.role, nodeOwnerRole },
    );
  }
  return userId;
}

export interface BindNodeDeliverableResult {
  deliverable: IpdNodeDeliverable;
  progressDone: number;
  nodeLockVersion: number;
  auditLog: IpdNodeAuditLog;
}

/**
 * Validates caller authorization and live PLM artifact eligibility before binding a controlled
 * artifact to a native IPD node; locks the node row, CAS-bumps lock_version, and recomputes
 * distinct verified progress counters.
 */
export async function bindNodeDeliverable(
  db: Database,
  rawInput: BindNodeDeliverableInput,
  actor: IpdActor,
): Promise<BindNodeDeliverableResult> {
  const parsed = BindNodeDeliverableInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new IpdServiceError(
      'INVALID_INPUT',
      400,
      `绑定交付件参数校验失败：${parsed.error.issues[0]?.message ?? '格式错误'}`,
      { issues: parsed.error.issues },
    );
  }
  const input = parsed.data;
  assertZeroPiiPayload(
    { deliverableName: input.deliverableName, note: input.note },
    '交付件绑定说明',
  );

  return runInTransaction(db, async (transaction) => {
    const txOpts = { transaction };
    const lockOpts = buildLockTxOpts(transaction);
    const projCol = requireCollection(db, 'rd_projects');
    const nodeCol = requireCollection(db, 'rd_workflow_nodes');
    const delivCol = requireCollection(db, 'rd_node_deliverables');
    const auditCol = requireCollection(db, 'rd_node_audit_logs');

    const projRow = await projCol.model.findOne({
      where: { work_item_id: input.projectId },
      ...txOpts,
    });
    if (!projRow) {
      throw new IpdServiceError('PROJECT_NOT_FOUND', 404, `未找到研发项目 ${input.projectId}`, {
        projectId: input.projectId,
      });
    }
    const project = toPlainRow(projRow);
    assertNativeWritableProject(project, input.projectId);

    const nodeRow = await nodeCol.model.findOne({
      where: { project_work_item_id: input.projectId, node_key: input.nodeKey },
      ...lockOpts,
    });
    if (!nodeRow) {
      throw new IpdServiceError(
        'NODE_NOT_FOUND',
        404,
        `项目 ${input.projectId} 下未找到节点 ${input.nodeKey}`,
        { projectId: input.projectId, nodeKey: input.nodeKey },
      );
    }
    const node = toPlainRow(nodeRow);

    const actorUserId = assertAuthenticatedNodeOperator(
      actor,
      String(node.owner_role ?? ''),
      '挂接受控交付件',
    );

    if (Boolean(node.is_tailored_out)) {
      throw new IpdServiceError(
        'NODE_TAILORED_OUT',
        409,
        `节点 ${input.nodeKey} 已裁剪跳过，禁止挂接交付件`,
        { projectId: input.projectId, nodeKey: input.nodeKey },
      );
    }
    if (normalizeIpdNodeStatus(node.status) === 'done') {
      throw new IpdServiceError(
        'NODE_ALREADY_DONE',
        409,
        `节点 ${input.nodeKey} 已完成放行，禁止变更受控交付件`,
        { projectId: input.projectId, nodeKey: input.nodeKey },
      );
    }

    const currentLockVersion = Number(node.lock_version ?? 1);
    if (
      input.expectedLockVersion !== undefined &&
      currentLockVersion !== input.expectedLockVersion
    ) {
      throw new IpdServiceError(
        'VERSION_CONFLICT',
        409,
        `节点 ${input.nodeKey} 并发版本号冲突（期望 ${input.expectedLockVersion}，当前 ${currentLockVersion}）`,
        {
          projectId: input.projectId,
          nodeKey: input.nodeKey,
          expectedLockVersion: input.expectedLockVersion,
          actualLockVersion: currentLockVersion,
        },
      );
    }

    await validateArtifactEligibility(
      db,
      project,
      node,
      input.artifactKind,
      input.artifactRefId,
      txOpts,
    );

    const now = new Date();
    const existing = await delivCol.model.findOne({
      where: {
        project_work_item_id: input.projectId,
        node_key: input.nodeKey,
        artifact_kind: input.artifactKind,
        artifact_ref_id: input.artifactRefId,
      },
      ...txOpts,
    });

    const payload = {
      project_work_item_id: input.projectId,
      node_key: input.nodeKey,
      deliverable_name: input.deliverableName,
      artifact_kind: input.artifactKind,
      artifact_ref_id: input.artifactRefId,
      is_required: input.isRequired,
      auto_check_rule: input.autoCheckRule ?? null,
      last_verified_status: 'pass' as 'pass' | 'block' | 'pending',
      last_verified_at: now as Date | null,
      bound_by_user_id: actorUserId,
      bound_by_role: actor.role,
      note: input.note ?? null,
    };

    if (existing) {
      await delivCol.model.update(payload, {
        where: {
          project_work_item_id: input.projectId,
          node_key: input.nodeKey,
          artifact_kind: input.artifactKind,
          artifact_ref_id: input.artifactRefId,
        },
        ...txOpts,
      });
    } else {
      await delivCol.model.create(payload, txOpts);
    }

    if (input.autoCheckRule) {
      const evalRes = await evaluateSingleAutoPlmRule(
        db,
        project,
        node,
        input.autoCheckRule,
        txOpts,
      );
      await delivCol.model.update(
        {
          last_verified_status: evalRes.passed ? 'pass' : 'block',
          last_verified_at: now,
        },
        {
          where: {
            project_work_item_id: input.projectId,
            node_key: input.nodeKey,
            artifact_kind: input.artifactKind,
            artifact_ref_id: input.artifactRefId,
          },
          ...txOpts,
        },
      );
    }

    const allNodeDeliverables = (
      await delivCol.model.findAll({
        where: { project_work_item_id: input.projectId, node_key: input.nodeKey },
        ...txOpts,
      })
    ).map(toPlainRow);

    const verifiedRequiredNames = new Set<string>();
    for (const d of allNodeDeliverables) {
      if (d.is_required !== false && String(d.last_verified_status ?? '') !== 'block') {
        const dName = String(d.deliverable_name ?? '').trim();
        if (dName) verifiedRequiredNames.add(dName);
      }
    }
    const progressTotal = Number(node.progress_total ?? 0);
    const progressDone =
      progressTotal > 0
        ? Math.min(progressTotal, verifiedRequiredNames.size)
        : verifiedRequiredNames.size;

    const nextLockVersion = currentLockVersion + 1;
    const nodeUpd = await nodeCol.model.update(
      { progress_done: progressDone, lock_version: nextLockVersion },
      {
        where: {
          project_work_item_id: input.projectId,
          node_key: input.nodeKey,
          lock_version: currentLockVersion,
        },
        ...txOpts,
      },
    );
    const affected = Array.isArray(nodeUpd) ? Number(nodeUpd[0] ?? 0) : Number(nodeUpd ?? 0);
    if (affected !== 1) {
      throw new IpdServiceError(
        'VERSION_CONFLICT',
        409,
        `节点 ${input.nodeKey} 并发更新冲突，请刷新后重试`,
        { projectId: input.projectId, nodeKey: input.nodeKey },
      );
    }

    const allProjectNodes = (
      await nodeCol.model.findAll({
        where: { project_work_item_id: input.projectId },
        ...txOpts,
      })
    ).map(toPlainRow);
    const missingTotal = allProjectNodes
      .filter((n) => !Boolean(n.is_tailored_out))
      .reduce(
        (sum, n) => sum + Math.max(0, Number(n.progress_total ?? 0) - Number(n.progress_done ?? 0)),
        0,
      );
    await projCol.model.update(
      { missing_deliverables_count: missingTotal },
      { where: { work_item_id: input.projectId }, ...txOpts },
    );

    const savedRow = await delivCol.model.findOne({
      where: {
        project_work_item_id: input.projectId,
        node_key: input.nodeKey,
        artifact_kind: input.artifactKind,
        artifact_ref_id: input.artifactRefId,
      },
      ...txOpts,
    });
    const deliverable = mapDeliverableRow(savedRow ? toPlainRow(savedRow) : payload);

    const createdAudit = await auditCol.model.create(
      {
        project_work_item_id: input.projectId,
        node_key: input.nodeKey,
        action: 'deliverable_bound',
        actor_user_id: actorUserId,
        actor_role: actor.role,
        source_channel: 'workbench',
        before_json: existing ? toPlainRow(existing) : null,
        after_json: {
          deliverableName: deliverable.deliverableName,
          artifactKind: deliverable.artifactKind,
          artifactRefId: deliverable.artifactRefId,
          lastVerifiedStatus: deliverable.lastVerifiedStatus,
          progressDone,
          nodeLockVersion: nextLockVersion,
        },
        idempotency_key: null,
      },
      txOpts,
    );

    return {
      deliverable,
      progressDone,
      nodeLockVersion: nextLockVersion,
      auditLog: mapAuditRow(toPlainRow(createdAudit)),
    };
  });
}

export interface AddNodeCommentResult {
  comment: IpdNodeComment;
  auditLog: IpdNodeAuditLog;
}

/**
 * Adds a zero-PII collaboration comment to a native IPD node and appends an immutable audit entry.
 */
export async function addNodeComment(
  db: Database,
  rawInput: AddNodeCommentInput,
  actor: IpdActor,
): Promise<AddNodeCommentResult> {
  const parsed = AddNodeCommentInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new IpdServiceError(
      'INVALID_INPUT',
      400,
      `节点评论参数校验失败：${parsed.error.issues[0]?.message ?? '格式错误'}`,
      { issues: parsed.error.issues },
    );
  }
  const input = parsed.data;
  assertZeroPiiPayload(
    { body: input.body, mentionRoles: input.mentionRoles },
    '节点协作评论',
  );

  return runInTransaction(db, async (transaction) => {
    const txOpts = { transaction };
    const projCol = requireCollection(db, 'rd_projects');
    const nodeCol = requireCollection(db, 'rd_workflow_nodes');
    const commentCol = requireCollection(db, 'rd_node_comments');
    const auditCol = requireCollection(db, 'rd_node_audit_logs');

    const projRow = await projCol.model.findOne({
      where: { work_item_id: input.projectId },
      ...txOpts,
    });
    if (!projRow) {
      throw new IpdServiceError('PROJECT_NOT_FOUND', 404, `未找到研发项目 ${input.projectId}`, {
        projectId: input.projectId,
      });
    }
    assertNativeWritableProject(toPlainRow(projRow), input.projectId);

    const nodeRow = await nodeCol.model.findOne({
      where: { project_work_item_id: input.projectId, node_key: input.nodeKey },
      ...txOpts,
    });
    if (!nodeRow) {
      throw new IpdServiceError(
        'NODE_NOT_FOUND',
        404,
        `项目 ${input.projectId} 下未找到节点 ${input.nodeKey}`,
        { projectId: input.projectId, nodeKey: input.nodeKey },
      );
    }

    const createdComment = await commentCol.model.create(
      {
        project_work_item_id: input.projectId,
        node_key: input.nodeKey,
        author_user_id: actor.userId,
        author_role: actor.role,
        mention_roles: input.mentionRoles,
        body: input.body,
        source_channel: input.sourceChannel,
        feishu_message_id: input.feishuMessageId ?? null,
      },
      txOpts,
    );

    const createdAudit = await auditCol.model.create(
      {
        project_work_item_id: input.projectId,
        node_key: input.nodeKey,
        action: 'comment_added',
        actor_user_id: actor.userId,
        actor_role: actor.role,
        source_channel: input.sourceChannel,
        before_json: null,
        after_json: {
          commentId: toPlainRow(createdComment).id ?? null,
          mentionRoles: input.mentionRoles,
          bodyPreview: input.body.slice(0, 120),
        },
        idempotency_key: null,
      },
      txOpts,
    );

    return {
      comment: mapCommentRow(toPlainRow(createdComment)),
      auditLog: mapAuditRow(toPlainRow(createdAudit)),
    };
  });
}

export interface TogglePreReviewItemResult {
  criterion: IpdPreReviewCriterion;
  nodeLockVersion: number;
  auditLog: IpdNodeAuditLog;
}

/**
 * Toggles a pre-review checklist item under a row-level LOCK.UPDATE on the parent node,
 * CAS-bumping the node's lock_version (preventing write-skew with approveTrGate),
 * rejecting edits on completed gates, and failing closed against PLM auto-rule spoofing.
 */
export async function togglePreReviewItem(
  db: Database,
  rawInput: TogglePreReviewItemInput,
  actor: IpdActor,
): Promise<TogglePreReviewItemResult> {
  const parsed = TogglePreReviewItemInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new IpdServiceError(
      'INVALID_INPUT',
      400,
      `预评审自检项更新参数校验失败：${parsed.error.issues[0]?.message ?? '格式错误'}`,
      { issues: parsed.error.issues },
    );
  }
  const input = parsed.data;
  if (input.evidenceNote) {
    assertZeroPiiPayload({ evidenceNote: input.evidenceNote }, '预评审依据说明');
  }

  return runInTransaction(db, async (transaction) => {
    const txOpts = { transaction };
    const lockOpts = buildLockTxOpts(transaction);
    const projCol = requireCollection(db, 'rd_projects');
    const nodeCol = requireCollection(db, 'rd_workflow_nodes');
    const checklistCol = requireCollection(db, 'rd_prereview_checklists');
    const auditCol = requireCollection(db, 'rd_node_audit_logs');

    const projRow = await projCol.model.findOne({
      where: { work_item_id: input.projectId },
      ...txOpts,
    });
    if (!projRow) {
      throw new IpdServiceError('PROJECT_NOT_FOUND', 404, `未找到研发项目 ${input.projectId}`, {
        projectId: input.projectId,
      });
    }
    const project = toPlainRow(projRow);
    assertNativeWritableProject(project, input.projectId);

    const nodeRow = await nodeCol.model.findOne({
      where: { project_work_item_id: input.projectId, node_key: input.nodeKey },
      ...lockOpts,
    });
    if (!nodeRow) {
      throw new IpdServiceError(
        'NODE_NOT_FOUND',
        404,
        `项目 ${input.projectId} 下未找到节点 ${input.nodeKey}`,
        { projectId: input.projectId, nodeKey: input.nodeKey },
      );
    }
    const node = toPlainRow(nodeRow);

    // [P2-3] Require authenticated userId + authorized role (owner role or PMO/PDT/TR, no 'root')
    const actorUserId = assertAuthenticatedNodeOperator(
      actor,
      String(node.owner_role ?? ''),
      '更新预评审自检项',
    );

    if (Boolean(node.is_tailored_out)) {
      throw new IpdServiceError(
        'NODE_TAILORED_OUT',
        409,
        `节点 ${input.nodeKey} 已裁剪跳过，禁止修改预评审要素`,
        { projectId: input.projectId, nodeKey: input.nodeKey },
      );
    }
    if (normalizeIpdNodeStatus(node.status) === 'done') {
      throw new IpdServiceError(
        'NODE_ALREADY_DONE',
        409,
        `阶段评审节点 ${input.nodeKey} 已放行完成，禁止事后修改预评审核验结论`,
        { projectId: input.projectId, nodeKey: input.nodeKey },
      );
    }

    const currentLockVersion = Number(node.lock_version ?? 1);
    if (
      input.expectedLockVersion !== undefined &&
      currentLockVersion !== input.expectedLockVersion
    ) {
      throw new IpdServiceError(
        'VERSION_CONFLICT',
        409,
        `节点 ${input.nodeKey} 并发版本号冲突（期望 ${input.expectedLockVersion}，当前 ${currentLockVersion}）`,
        {
          projectId: input.projectId,
          nodeKey: input.nodeKey,
          expectedLockVersion: input.expectedLockVersion,
          actualLockVersion: currentLockVersion,
        },
      );
    }

    const itemRow = await checklistCol.model.findOne({
      where: {
        project_work_item_id: input.projectId,
        node_key: input.nodeKey,
        item_key: input.itemKey,
      },
      ...txOpts,
    });
    if (!itemRow) {
      throw new IpdServiceError(
        'CHECKLIST_ITEM_NOT_FOUND',
        404,
        `节点 ${input.nodeKey} 下未找到预评审要素 ${input.itemKey}`,
        { projectId: input.projectId, nodeKey: input.nodeKey, itemKey: input.itemKey },
      );
    }
    const item = toPlainRow(itemRow);

    const targetVerdict: IpdPreReviewVerdict =
      input.verdict ?? (input.isChecked ? 'pass' : 'pending');
    const targetChecked =
      input.isChecked !== undefined
        ? input.isChecked
        : targetVerdict === 'pass' || targetVerdict === 'conditional_pass';

    const autoRule = item.auto_rule as IpdAutoCheckRule | null;
    const isAutoPlm = Boolean(autoRule) || item.check_mode === 'auto_plm';
    const attemptingPass =
      targetVerdict === 'pass' || targetVerdict === 'conditional_pass' || targetChecked;

    if (isAutoPlm && attemptingPass) {
      if (!autoRule) {
        throw new IpdServiceError(
          'AUTO_RULE_MISCONFIGURED',
          409,
          `预评审要素 ${input.itemKey} 为 PLM 自动核验模式但缺少 auto_rule 配置，按 Fail-Closed 策略禁止手工勾选通过`,
          { projectId: input.projectId, nodeKey: input.nodeKey, itemKey: input.itemKey },
        );
      }
      const liveEval = await evaluateSingleAutoPlmRule(db, project, node, autoRule, txOpts);
      if (!liveEval.passed) {
        throw new IpdServiceError(
          'AUTO_RULE_BLOCKED',
          409,
          `禁止人工勾选通过：PLM 实时核验规则「${liveEval.label}」仍处于红灯阻断状态（${liveEval.detail}）`,
          {
            projectId: input.projectId,
            nodeKey: input.nodeKey,
            itemKey: input.itemKey,
            autoRule,
            liveEvaluation: liveEval,
          },
        );
      }
    }

    const now = new Date();
    const patch = {
      verdict: targetVerdict,
      is_checked: targetChecked,
      checked_by_role: actor.role,
      checked_by_user_id: actorUserId,
      checked_at: now,
      evidence_note:
        input.evidenceNote !== undefined
          ? input.evidenceNote
          : typeof item.evidence_note === 'string'
            ? item.evidence_note
            : null,
    };

    await checklistCol.model.update(patch, {
      where: {
        project_work_item_id: input.projectId,
        node_key: input.nodeKey,
        item_key: input.itemKey,
      },
      ...txOpts,
    });

    const nextLockVersion = currentLockVersion + 1;
    const nodeUpd = await nodeCol.model.update(
      { lock_version: nextLockVersion },
      {
        where: {
          project_work_item_id: input.projectId,
          node_key: input.nodeKey,
          lock_version: currentLockVersion,
        },
        ...txOpts,
      },
    );
    const affected = Array.isArray(nodeUpd) ? Number(nodeUpd[0] ?? 0) : Number(nodeUpd ?? 0);
    if (affected !== 1) {
      throw new IpdServiceError(
        'VERSION_CONFLICT',
        409,
        `节点 ${input.nodeKey} 并发更新冲突，请刷新后重试`,
        { projectId: input.projectId, nodeKey: input.nodeKey },
      );
    }

    const createdAudit = await auditCol.model.create(
      {
        project_work_item_id: input.projectId,
        node_key: input.nodeKey,
        action: 'checklist_toggled',
        actor_user_id: actorUserId,
        actor_role: actor.role,
        source_channel: 'workbench',
        before_json: {
          itemKey: input.itemKey,
          verdict: item.verdict,
          isChecked: Boolean(item.is_checked),
          nodeLockVersion: currentLockVersion,
        },
        after_json: {
          itemKey: input.itemKey,
          verdict: targetVerdict,
          isChecked: targetChecked,
          evidenceNote: patch.evidence_note,
          nodeLockVersion: nextLockVersion,
        },
        idempotency_key: null,
      },
      txOpts,
    );

    const updated = await checklistCol.model.findOne({
      where: {
        project_work_item_id: input.projectId,
        node_key: input.nodeKey,
        item_key: input.itemKey,
      },
      ...txOpts,
    });

    return {
      criterion: mapCriterionRow(updated ? toPlainRow(updated) : { ...item, ...patch }),
      nodeLockVersion: nextLockVersion,
      auditLog: mapAuditRow(toPlainRow(createdAudit)),
    };
  });
}
