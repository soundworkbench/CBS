import { assertReviewEditable } from './formal-review-state';
import type { Database } from '@nocobase/database';
import {
  TogglePreReviewItemInputSchema, type IpdActor, type IpdAutoCheckRule,
  type IpdNodeAuditLog, type IpdPreReviewCriterion, type IpdPreReviewVerdict, type TogglePreReviewItemInput,
} from '../../shared/ipd';
import {
  IpdServiceError, assertZeroPiiPayload, buildLockTxOpts, requireCollection, runInTransaction, toPlainRow,
} from './ipd-error';
import { mapAuditRow, mapCriterionRow, normalizeIpdNodeStatus } from './ipd-mappers';
import { evaluateSingleAutoPlmRule } from './plm-link-verifier';
import { assertAuthenticatedNodeOperator } from './node-operator';
import { projectScope } from '../project-scope';

export interface TogglePreReviewItemOptions {
  transaction?: unknown;
  sourceChannel?: string;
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
  options?: TogglePreReviewItemOptions,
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

  await projectScope(db)?.requireProject(input.projectId);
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
    // Local checklist, version and audit only. Keep external node edits on their separate action.
    if (!['native', 'meegle', 'external'].includes(String(project.source))) {
      throw new IpdServiceError('PROJECT_READONLY', 409, '当前项目来源不支持评审清单更新');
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

    await assertReviewEditable(db, input.projectId, input.nodeKey, transaction);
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
        source_channel: options?.sourceChannel ?? 'workbench',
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
  }, options?.transaction);
}
