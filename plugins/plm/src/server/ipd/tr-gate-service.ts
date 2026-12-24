import { canPlmAction, plmDefaults } from '../rbac-policy';
import { assertReviewEditable } from './formal-review-state';
import type { AttachmentContext } from '../../../../workbench-shell/src/shared/server-registry';
import { archiveSlots, reviewTransaction } from './review-archive';
import { projectTemplateKey, reviewDeliverables } from './node-deliverables';
import { loadIpdTemplate } from './pmo-prereview-seed';
import { nodeDomainRoles } from './node-operator';
import { randomUUID } from 'node:crypto';
import { appendAgentEvent } from './agent-events';
import type { Database } from '@nocobase/database';
import {
  ApproveTrGateInputSchema,
  type ApproveTrGateInput,
  type IpdActor,
  type IpdNodeAuditLog,
  type IpdTrGateVerdict,
  type IpdWorkflowNodeRecord,
} from '../../shared/ipd/index';
import {
  IpdServiceError,
  assertZeroPiiPayload,
  parseJsonObject,
  requireCollection,
  toPlainRow,
} from './ipd-error';
import {
  mapAuditRow,
  mapWorkflowNodeRow,
  normalizeIpdNodeStatus,
} from './ipd-mappers';
import { evaluateTrGateReadiness, resolveProjectAndNode } from './tr-readiness';
export { evaluateTrGateReadiness } from './tr-readiness';
import { CbbTrlScoreError } from '../cbb-trl-score/errors';
import { assertProjectTrlReadyForNpi } from '../cbb-trl-score/tech-trl-service';

export { evaluateSingleAutoPlmRule, type AutoRuleEvalResult } from './plm-link-verifier';

function isPdcpReviewGate(node: Record<string, unknown>, nodeKey: string): boolean {
  const key = nodeKey.trim().toLowerCase();
  const code = String(node.code ?? '').trim().toUpperCase();
  const name = String(node.name ?? '').trim().toUpperCase();
  return key === 'gate_pdcp' || code === 'PDCP' || /\bPDCP\b/.test(name);
}

/**
 * Authorized roles permitted to execute TR/DCP gate decisions (explicitly excludes 'root').
 */
export const TR_GATE_APPROVER_ROLES = new Set<string>(plmDefaults['ipd.gate.approve']);

function assertActorAuthorizedForTrApproval(actor: IpdActor): string {
  const userId = typeof actor.userId === 'string' ? actor.userId.trim() : '';
  if (!userId) {
    throw new IpdServiceError(
      'ACTOR_UNAUTHENTICATED',
      403,
      '阶段评审决策需要有效的已认证内部用户标识（userId 不可为空）',
    );
  }
  const hasApproverRole = canPlmAction('ipd.gate.approve', [...nodeDomainRoles(actor)]);
  if (!hasApproverRole) {
    throw new IpdServiceError(
      'APPROVER_ROLE_FORBIDDEN',
      403,
      `当前角色「${actor.role}」不在阶段评审审批授权角色清单内`,
      { actorRole: actor.role },
    );
  }
  return userId;
}

/**
 * BFS over all successors skipping tailored-out nodes, activating each downstream active node
 * only when ALL of its active (non-tailored-out) predecessors are in 'done' status.
 */
export function findEligibleSuccessorsToActivate(
  approvedNodeKey: string,
  allProjectNodes: Array<Record<string, unknown>>,
): Array<Record<string, unknown>> {
  const byKey = new Map(allProjectNodes.map((n) => [String(n.node_key ?? ''), n]));
  const getSuccs = (n: Record<string, unknown>): string[] => {
    const raw = parseJsonObject<Record<string, unknown>>(n.raw_json);
    return Array.isArray(raw?.successors) ? (raw.successors as string[]) : [];
  };
  const getPreds = (n: Record<string, unknown>): string[] => {
    const raw = parseJsonObject<Record<string, unknown>>(n.raw_json);
    return Array.isArray(raw?.predecessors) ? (raw.predecessors as string[]) : [];
  };

  // BFS forward from approvedNodeKey across any tailored-out bridges to collect active candidates
  const candidates = new Map<string, Record<string, unknown>>();
  const visitedForward = new Set<string>([approvedNodeKey]);
  const startNode = byKey.get(approvedNodeKey);
  const queue: string[] = startNode ? [...getSuccs(startNode)] : [];

  while (queue.length > 0) {
    const key = queue.shift()!;
    if (visitedForward.has(key)) continue;
    visitedForward.add(key);
    const n = byKey.get(key);
    if (!n) continue;
    if (Boolean(n.is_tailored_out)) {
      for (const s of getSuccs(n)) {
        if (!visitedForward.has(s)) queue.push(s);
      }
    } else {
      candidates.set(key, n);
    }
  }

  // Helper: check all effective active predecessors of a candidate are 'done'
  const allActivePredecessorsDone = (candidateKey: string): boolean => {
    const visitedBack = new Set<string>([candidateKey]);
    const cand = byKey.get(candidateKey);
    const backQueue: string[] = cand ? [...getPreds(cand)] : [];
    while (backQueue.length > 0) {
      const pKey = backQueue.shift()!;
      if (visitedBack.has(pKey)) continue;
      visitedBack.add(pKey);
      const pNode = byKey.get(pKey);
      if (!pNode) continue;
      if (Boolean(pNode.is_tailored_out)) {
        for (const gp of getPreds(pNode)) {
          if (!visitedBack.has(gp)) backQueue.push(gp);
        }
      } else {
        const effectiveStatus =
          pKey === approvedNodeKey ? 'done' : normalizeIpdNodeStatus(pNode.status);
        if (effectiveStatus !== 'done') {
          return false;
        }
      }
    }
    return true;
  };

  const eligible: Array<Record<string, unknown>> = [];
  for (const [key, n] of candidates.entries()) {
    if (normalizeIpdNodeStatus(n.status) === 'not_started' && allActivePredecessorsDone(key)) {
      eligible.push(n);
    }
  }
  return eligible;
}

export interface ApproveTrGateResult {
  projectId: string;
  node: IpdWorkflowNodeRecord;
  activatedNextNodeKeys: string[];
  decision: 'approve' | 'reject';
  verdict: IpdTrGateVerdict;
  auditLog: IpdNodeAuditLog;
  idempotentReplay: boolean;
}

/**
 * Atomically enforces authorization, Separation of Duties (SoD), row-level LOCK.UPDATE,
 * pre_review gate status, live TR readiness re-evaluation, optimistic CAS, BFS successor
 * activation, and immutable run/audit logging inside a single transaction.
 */
export async function approveTrGate(
  db: Database,
  projectId: string,
  nodeKeyOrId: string,
  actor: IpdActor,
  decisionInput: ApproveTrGateInput,
  ctx?: AttachmentContext,
): Promise<ApproveTrGateResult> {
  const parsed = ApproveTrGateInputSchema.safeParse(decisionInput);
  if (!parsed.success) {
    throw new IpdServiceError(
      'INVALID_INPUT',
      400,
      `阶段评审决策参数校验失败：${parsed.error.issues[0]?.message ?? '格式错误'}`,
      { issues: parsed.error.issues },
    );
  }
  const input = parsed.data;
  if (input.comment) {
    assertZeroPiiPayload({ comment: input.comment }, '阶段评审意见');
  }

  // 1. Authorization check (authenticated userId + allowed approver role, no 'root')
  const approverUserId = assertActorAuthorizedForTrApproval(actor);

  return reviewTransaction(db, approverUserId, ctx, async (transaction, archive) => {
    const txOpts = { transaction };
    // 2. Acquire row-level LOCK.UPDATE on workflow node BEFORE reading checklists/deliverables
    const { project, node } = await resolveProjectAndNode(
      db,
      projectId,
      nodeKeyOrId,
      txOpts,
      transaction,
    );
    const nodeKey = String(node.node_key ?? '');
    await assertReviewEditable(db, projectId, nodeKey, transaction, true);

    if (String(project.source ?? 'meegle') !== 'native') {
      throw new IpdServiceError(
        'PROJECT_READONLY_MEEGLE',
        409,
        `项目 ${projectId} 来自飞书项目只读同步轨道，禁止在工作台执行阶段评审写操作`,
        { projectId, source: project.source ?? 'meegle' },
      );
    }

    if (node.node_type !== 'gate') {
      throw new IpdServiceError(
        'NOT_A_REVIEW_GATE',
        400,
        `节点 ${nodeKey} 为普通活动节点，非阶段评审关口，请使用 updateWorkflowNode 更新`,
        { projectId, nodeKey, nodeType: node.node_type },
      );
    }

    if (Boolean(node.is_tailored_out)) {
      throw new IpdServiceError(
        'NODE_TAILORED_OUT',
        409,
        `阶段评审节点 ${nodeKey} 已被当前项目等级裁剪跳过，不可执行评审决策`,
        { projectId, nodeKey },
      );
    }

    // 3. Scoped idempotency check inside locked transaction
    const auditCol = requireCollection(db, 'rd_node_audit_logs');
    const targetAuditAction = input.decision === 'approve' ? 'tr_approved' : 'tr_rejected';
    if (input.idempotencyKey) {
      const existingAudit = await auditCol.model.findOne({
        where: { idempotency_key: input.idempotencyKey },
        ...txOpts,
      });
      if (existingAudit) {
        const ex = toPlainRow(existingAudit);
        const sameScope =
          String(ex.project_work_item_id ?? '') === projectId &&
          String(ex.node_key ?? '') === nodeKey &&
          String(ex.action ?? '') === targetAuditAction;
        if (!sameScope) {
          throw new IpdServiceError(
            'IDEMPOTENCY_KEY_REUSED',
            409,
            '幂等键已被其他项目、节点或决策动作占用，禁止跨作用域复用',
            { idempotencyKey: input.idempotencyKey },
          );
        }
        const recordedAfter = parseJsonObject<Record<string, unknown>>(ex.after_json);
        const recordedDecision =
          recordedAfter?.decision === 'reject' ? 'reject' : 'approve';
        const verdict = await evaluateTrGateReadiness(db, projectId, nodeKey, txOpts);
        return {
          projectId,
          node: mapWorkflowNodeRow(node),
          activatedNextNodeKeys: [],
          decision: recordedDecision,
          verdict,
          auditLog: mapAuditRow(ex),
          idempotentReplay: true,
        };
      }
    }

    // 4. Optimistic concurrency check (expectedLockVersion is required)
    const currentLockVersion = Number(node.lock_version ?? 1);
    if (currentLockVersion !== input.expectedLockVersion) {
      throw new IpdServiceError(
        'VERSION_CONFLICT',
        409,
        `节点 ${nodeKey} 已被其他操作更新（期望版本 ${input.expectedLockVersion}，当前版本 ${currentLockVersion}），请刷新后重试`,
        {
          projectId,
          nodeKey,
          expectedLockVersion: input.expectedLockVersion,
          actualLockVersion: currentLockVersion,
        },
      );
    }

    // 5. Require node status === 'pre_review' for both approve and reject
    const currentStatus = normalizeIpdNodeStatus(node.status);
    if (currentStatus !== 'pre_review') {
      throw new IpdServiceError(
        'INVALID_GATE_STATUS',
        409,
        `阶段评审节点 ${nodeKey} 当前状态为「${currentStatus}」，仅在「pre_review」状态下允许执行审批或退回决策`,
        { projectId, nodeKey, currentStatus },
      );
    }

    // 6. Enforce Separation of Duties (SoD): approver cannot be the same user who toggled veto items or bound deliverables on this node
    const checklistCol = requireCollection(db, 'rd_prereview_checklists');
    const delivCol = requireCollection(db, 'rd_node_deliverables');
    const [nodeChecklists, nodeDelivs] = await Promise.all([
      checklistCol.model.findAll({
        where: { project_work_item_id: projectId, node_key: nodeKey },
        ...txOpts,
      }),
      delivCol.model.findAll({
        where: { project_work_item_id: projectId, node_key: nodeKey },
        ...txOpts,
      }),
    ]);

    const selfVetoItem = nodeChecklists
      .map(toPlainRow)
      .find(
        (c) =>
          Boolean(c.is_veto) &&
          typeof c.checked_by_user_id === 'string' &&
          c.checked_by_user_id.trim() === approverUserId,
      );
    const selfDeliverable = nodeDelivs
      .map(toPlainRow)
      .find(
        (d) =>
          typeof d.bound_by_user_id === 'string' && d.bound_by_user_id.trim() === approverUserId,
      );
    if (selfVetoItem || selfDeliverable) {
      throw new IpdServiceError(
        'SOD_VIOLATION',
        403,
        `职责分离（SoD）拦截：用户 ${approverUserId} 曾提交/核验该节点的否决要素或交付件，禁止自行审批阶段评审`,
        {
          projectId,
          nodeKey,
          actorUserId: approverUserId,
          conflictItemKey: selfVetoItem ? String(selfVetoItem.item_key) : null,
          conflictDeliverableRef: selfDeliverable ? String(selfDeliverable.artifact_ref_id) : null,
        },
      );
    }

    // 7. Re-evaluate live TR readiness under the node row lock
    const verdict = await evaluateTrGateReadiness(db, projectId, nodeKey, txOpts);
    if (input.decision === 'approve' && !verdict.canPass) {
      throw new IpdServiceError(
        'TR_GATE_BLOCKED',
        409,
        `阶段评审 ${verdict.nodeName} 存在 ${verdict.blockers.length} 项红灯阻断（含 ${verdict.vetoFailures.length} 项一票否决），禁止放行`,
        { projectId, nodeKey, verdict },
      );
    }

    // 7b. Mandatory TRL >= Math.max(6, target_trl) + valid evidence hard admission check on PDCP approval
    if (input.decision === 'approve' && isPdcpReviewGate(node, nodeKey)) {
      try {
        await assertProjectTrlReadyForNpi(db, projectId, { transaction });
      } catch (err) {
        if (err instanceof CbbTrlScoreError) {
          throw new IpdServiceError(err.code, err.status, err.message, {
            projectId,
            nodeKey,
            ...(err.details ?? {}),
          });
        }
        throw err;
      }
    }

    const nowIso = new Date().toISOString();
    const nextStatus = input.decision === 'approve' ? 'done' : 'blocked';
    const nextLockVersion = currentLockVersion + 1;

    const nodeCol = requireCollection(db, 'rd_workflow_nodes');
    const updateRes = await nodeCol.model.update(
      {
        status: nextStatus,
        lock_version: nextLockVersion,
        ...(input.decision === 'approve' ? { actual_end: nowIso.slice(0, 10) } : {}),
      },
      {
        where: {
          project_work_item_id: projectId,
          node_key: nodeKey,
          lock_version: currentLockVersion,
        },
        ...txOpts,
      },
    );
    const affected = Array.isArray(updateRes) ? Number(updateRes[0] ?? 0) : Number(updateRes ?? 0);
    if (affected !== 1) {
      throw new IpdServiceError(
        'VERSION_CONFLICT',
        409,
        `节点 ${nodeKey} 并发更新冲突，请刷新后重试`,
        { projectId, nodeKey, expectedLockVersion: currentLockVersion },
      );
    }

    // 8. BFS multi-branch successor activation with predecessor-join & CAS
    const activatedNextNodeKeys: string[] = [];
    if (input.decision === 'approve') {
      const allProjectNodes = (
        await nodeCol.model.findAll({
          where: { project_work_item_id: projectId },
          ...txOpts,
        })
      ).map(toPlainRow);

      const eligibleSuccessors = findEligibleSuccessorsToActivate(nodeKey, allProjectNodes);
      for (const succ of eligibleSuccessors) {
        const sKey = String(succ.node_key ?? '');
        const sVer = Number(succ.lock_version ?? 1);
        const sRes = await nodeCol.model.update(
          {
            status: 'in_progress',
            actual_start: nowIso.slice(0, 10),
            lock_version: sVer + 1,
          },
          {
            where: {
              project_work_item_id: projectId,
              node_key: sKey,
              lock_version: sVer,
            },
            ...txOpts,
          },
        );
        const sAffected = Array.isArray(sRes) ? Number(sRes[0] ?? 0) : Number(sRes ?? 0);
        if (sAffected === 1) {
          activatedNextNodeKeys.push(sKey);
        }
      }

      if (activatedNextNodeKeys.length > 0) {
        const firstNext = eligibleSuccessors.find(
          (n) => String(n.node_key ?? '') === activatedNextNodeKeys[0],
        );
        const nextStageLabel = firstNext ? String(firstNext.stage_label ?? '') : '';
        const projLock = Number(project.lock_version ?? 1);
        if (nextStageLabel && nextStageLabel !== String(project.stage ?? '')) {
          const projCol = requireCollection(db, 'rd_projects');
          await projCol.model.update(
            { stage: nextStageLabel, lock_version: projLock + 1 },
            { where: { work_item_id: projectId, lock_version: projLock }, ...txOpts },
          );
        }
      }

      const runsCol = db.getCollection('rd_prereview_runs');
      if (runsCol) {
        await runsCol.model.create(
          {
            run_key: `RUN-${randomUUID().slice(0, 8).toUpperCase()}`,
            project_work_item_id: projectId,
            node_key: nodeKey,
            stage: verdict.stageName || String(node.stage_label ?? ''),
            status: 'completed',
            pass_count: verdict.summary.passedChecks,
            fail_count: verdict.summary.failedChecks,
            pending_count: verdict.summary.pendingChecks,
            veto_failed_count: verdict.summary.vetoFailureCount,
            summary_text: `通过 ${verdict.summary.passedChecks} 项，阻断 0 项，阶段评审放行`,
            trigger_user_id: approverUserId,
            trigger_role: actor.role,
            results_json: verdict.checks,
            started_at: new Date(nowIso),
            finished_at: new Date(nowIso),
          },
          txOpts,
        );
      }
    }

    const slots = archiveSlots(reviewDeliverables(await loadIpdTemplate(db, projectTemplateKey(project)), node));
    const prior = slots.length ? await auditCol.model.findAll({
      where: { project_work_item_id: projectId, node_key: nodeKey, action: ['tr_approved', 'tr_rejected'] },
      attributes: ['id'], transaction,
    }) : [];
    const archived = await archive(project, node, slots, {
      roundNo: prior.length + 1, passed: input.decision === 'approve', comment: input.comment,
      elements: verdict.checks.filter(c => c.source === 'prereview_checklist').map(c => ({
        title: c.label, isVeto: c.isVeto, verdict: c.status, opinions: [c.detail],
      })),
    });
    const createdAudit = await auditCol.model.create(
      {
        project_work_item_id: projectId,
        node_key: nodeKey,
        action: targetAuditAction,
        actor_user_id: approverUserId,
        actor_role: actor.role,
        source_channel: input.sourceChannel,
        before_json: {
          status: currentStatus,
          lock_version: currentLockVersion,
        },
        after_json: {
          status: nextStatus,
          lock_version: nextLockVersion,
          decision: input.decision,
          comment: input.comment ?? null,
          activatedNextNodeKeys,
          verdictSummary: verdict.summary,
          archived,
        },
        idempotency_key: input.idempotencyKey ?? null,
      },
      txOpts,
    );

    await appendAgentEvent(db, transaction, projectId, nodeKey, {
      event_type: 'gate_decided',
      payload_json: { decision: input.decision, status: nextStatus, lock_version: nextLockVersion },
    });
    const updatedNodeRow = await nodeCol.model.findOne({
      where: { project_work_item_id: projectId, node_key: nodeKey },
      ...txOpts,
    });

    return {
      projectId,
      node: mapWorkflowNodeRow(
        updatedNodeRow
          ? toPlainRow(updatedNodeRow)
          : { ...node, status: nextStatus, lock_version: nextLockVersion },
      ),
      activatedNextNodeKeys,
      decision: input.decision,
      verdict,
      auditLog: mapAuditRow(toPlainRow(createdAudit)),
      idempotentReplay: false,
    };
  });
}
