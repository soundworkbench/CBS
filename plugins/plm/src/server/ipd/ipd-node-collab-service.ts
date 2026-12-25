import { mergeLocalEditedFields } from '../../shared/local-edit-fields';
import { assertReviewEditable, assertUpstreamReviews } from './formal-review-state';
import { isReleaseReview } from './release-bom';
import { projectTemplateKey, resolveNodeDeliverables, supportsLocalDeliverables } from './node-deliverables';
import { projectScope } from '../project-scope';
import type { Database } from '@nocobase/database';
import {
  AddNodeCommentInputSchema,
  BindNodeDeliverableInputSchema,
  type AddNodeCommentInput,
  type BindNodeDeliverableInput,
  type IpdActor,
  type IpdTemplate,
  type IpdNodeAuditLog,
  type IpdNodeComment,
  type IpdNodeDeliverable,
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
  mapDeliverableRow,
  normalizeIpdNodeStatus,
} from './ipd-mappers';
import {
  evaluateSingleAutoPlmRule,
  validateArtifactEligibility,
} from './plm-link-verifier';

import { currentReviewText } from '../../shared/ipd/reviewRenames';
import { assertAuthenticatedNodeOperator } from './node-operator';

export { togglePreReviewItem, type TogglePreReviewItemResult } from './checklist-service';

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

export interface BindNodeDeliverableResult {
  deliverable: IpdNodeDeliverable;
  progressDone: number;
  nodeLockVersion: number;
  auditLog: IpdNodeAuditLog;
}

/**
 * Validates caller authorization and live PLM artifact eligibility before binding a controlled
 * artifact to a local IPD node record, locks the node row, CAS-bumps lock_version, and recomputes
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
  await projectScope(db)?.requireProject(input.projectId);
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
    if (!supportsLocalDeliverables(project)) {
      throw new IpdServiceError('NODE_READONLY', 409, '当前项目不支持挂接交付件');
    }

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

    if (node.archived || node.deleted_at || node.is_tailored_out || normalizeIpdNodeStatus(node.status) === 'skipped') {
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
    await assertReviewEditable(db, input.projectId, input.nodeKey, transaction);
    await assertUpstreamReviews(db, input.projectId, input, transaction);
    const existing = await delivCol.model.findOne({
      where: {
        project_work_item_id: input.projectId,
        node_key: input.nodeKey,
        artifact_kind: input.artifactKind,
        artifact_ref_id: input.artifactRefId,
      },
      ...txOpts,
    });

    const autoRule = input.autoCheckRule === 'ebom_frozen' && !isReleaseReview(node)
      ? null : input.autoCheckRule;
    const payload = {
      project_work_item_id: input.projectId,
      node_key: input.nodeKey,
      deliverable_name: currentReviewText(input.deliverableName),
      artifact_kind: input.artifactKind,
      artifact_ref_id: input.artifactRefId,
      is_required: input.isRequired,
      auto_check_rule: autoRule ?? null,
      status: 'verified',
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

    if (autoRule) {
      const evalRes = await evaluateSingleAutoPlmRule(
        db,
        project,
        node,
        autoRule,
        txOpts,
      );
      await delivCol.model.update(
        {
          status: evalRes.passed ? 'verified' : 'blocked',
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

    const { progressDone, nextLockVersion } = await refreshDeliverableProgress(db, project, node, transaction);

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

// Called under the node lock. Local counters never enter the upstream writeback queue.
export async function refreshDeliverableProgress(
  db: Database, project: Record<string, unknown>, node: Record<string, unknown>,
  transaction: unknown, template?: IpdTemplate | null,
) {
  const input = { projectId: String(project.work_item_id), nodeKey: String(node.node_key) };
  const txOpts = { transaction };
  const synced = project.source === 'meegle';
  const currentLockVersion = Number(node.lock_version ?? 1);
  const projCol = requireCollection(db, 'rd_projects');
  const nodeCol = requireCollection(db, 'rd_workflow_nodes');
  const delivCol = requireCollection(db, 'rd_node_deliverables');
  const allNodeDeliverables = (
    await delivCol.model.findAll({
      where: { project_work_item_id: input.projectId, node_key: input.nodeKey },
      order: [['id', 'ASC']],
      ...txOpts,
    })
  ).map(toPlainRow);

  const progress = resolveNodeDeliverables(projectTemplateKey(project), node, allNodeDeliverables.map(mapDeliverableRow), template);
  const progressDone = progress.progressDone ?? 0;
  const progressTotal = progress.progressTotal ?? Number(node.progress_total ?? 0);

  const nextLockVersion = currentLockVersion + 1;
  const nodeUpd = await nodeCol.model.update(
    {
      // Summary columns belong to the child-status rollup.
      ...(!node.is_summary && { progress_done: progressDone, progress_total: progressTotal }),
      ...(synced && !node.is_summary && {
        local_edited_fields: mergeLocalEditedFields(node.local_edited_fields, ['progress_done', 'progress_total']),
      }),
      lock_version: nextLockVersion,
    },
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
    {
      missing_deliverables_count: missingTotal,
      ...(synced && {
        local_edited_fields: mergeLocalEditedFields(project.local_edited_fields, ['missing_deliverables_count']),
      }),
    },
    { where: { work_item_id: input.projectId }, ...txOpts },
  );
  return { progressDone, progressTotal, nextLockVersion };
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
