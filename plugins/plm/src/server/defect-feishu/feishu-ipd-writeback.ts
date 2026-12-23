import { randomUUID } from 'node:crypto';
import type { Database } from '@nocobase/database';
import type { FeishuApprovalCardRecord } from '../../shared/defect-feishu/index';
import { normalizeIpdNodeStatus } from '../ipd/ipd-mappers';
import { evaluateTrGateReadiness } from '../ipd/tr-gate-service';
import { DefectFeishuError, buildRowLockOpts, buildTxOpts, toPlain } from './errors';
import {
  assertAffectedOne,
  assertSodNotSelf,
  parseJsonField,
  type CallbackActorContext,
  type TargetWritebackResult,
} from './feishu-target-writeback';

function findEligibleIpdSuccessors(
  approvedNodeKey: string,
  allProjectNodes: Array<Record<string, any>>,
): Array<Record<string, any>> {
  const byKey = new Map(allProjectNodes.map((n) => [String(n.node_key ?? ''), n]));
  const getList = (n: Record<string, any>, prop: 'successors' | 'predecessors'): string[] => {
    const raw = parseJsonField<Record<string, unknown>>(n.raw_json, {});
    return Array.isArray(raw?.[prop]) ? (raw[prop] as string[]) : [];
  };

  const candidates = new Map<string, Record<string, any>>();
  const visited = new Set<string>([approvedNodeKey]);
  const start = byKey.get(approvedNodeKey);
  const queue: string[] = start ? [...getList(start, 'successors')] : [];

  while (queue.length > 0) {
    const key = queue.shift()!;
    if (visited.has(key)) continue;
    visited.add(key);
    const n = byKey.get(key);
    if (!n) continue;
    if (Boolean(n.is_tailored_out)) {
      for (const s of getList(n, 'successors')) if (!visited.has(s)) queue.push(s);
    } else {
      candidates.set(key, n);
    }
  }

  const allPredsDone = (candidateKey: string): boolean => {
    const backVisited = new Set<string>([candidateKey]);
    const cand = byKey.get(candidateKey);
    const backQueue: string[] = cand ? [...getList(cand, 'predecessors')] : [];
    while (backQueue.length > 0) {
      const pKey = backQueue.shift()!;
      if (backVisited.has(pKey)) continue;
      backVisited.add(pKey);
      const pNode = byKey.get(pKey);
      if (!pNode) continue;
      if (Boolean(pNode.is_tailored_out)) {
        for (const gp of getList(pNode, 'predecessors')) if (!backVisited.has(gp)) backQueue.push(gp);
      } else {
        const eff = pKey === approvedNodeKey ? 'done' : normalizeIpdNodeStatus(pNode.status);
        if (eff !== 'done') return false;
      }
    }
    return true;
  };

  const eligible: Array<Record<string, any>> = [];
  for (const [key, n] of candidates.entries()) {
    if (normalizeIpdNodeStatus(n.status) === 'not_started' && allPredsDone(key)) {
      eligible.push(n);
    }
  }
  return eligible;
}

/**
 * Collects real IPD stage-review submitters/owners from checklists, deliverables, and
 * `rd_node_audit_logs` (latest transition into `pre_review` and `project_created`).
 */
export async function collectIpdNodeSodUserIds(
  db: Database,
  projectId: string,
  nodeKey: string,
  txOpts: Record<string, unknown>,
): Promise<unknown[]> {
  const sodIds: unknown[] = [];

  const checklistCol = db.getCollection('rd_prereview_checklists');
  if (checklistCol) {
    const items = (
      await checklistCol.model.findAll({
        where: { project_work_item_id: projectId, node_key: nodeKey },
        ...txOpts,
      })
    ).map(toPlain);
    for (const c of items) {
      if (c.is_veto && c.checked_by_user_id) sodIds.push(c.checked_by_user_id);
    }
  }

  const delivCol = db.getCollection('rd_node_deliverables');
  if (delivCol) {
    const delivs = (
      await delivCol.model.findAll({
        where: { project_work_item_id: projectId, node_key: nodeKey },
        ...txOpts,
      })
    ).map(toPlain);
    for (const d of delivs) {
      if (d.bound_by_user_id) sodIds.push(d.bound_by_user_id);
    }
  }

  const auditCol = db.getCollection('rd_node_audit_logs');
  if (auditCol) {
    const audits = (
      await auditCol.model.findAll({
        where: { project_work_item_id: projectId },
        order: [['id', 'DESC']],
        ...txOpts,
      })
    ).map(toPlain);

    let foundLatestPreReviewSubmitter = false;
    for (const a of audits) {
      const action = String(a.action ?? '');
      const aNodeKey = String(a.node_key ?? '');
      const after = parseJsonField<Record<string, unknown>>(a.after_json, {});
      if (
        !foundLatestPreReviewSubmitter &&
        aNodeKey === nodeKey &&
        String(after?.status ?? '') === 'pre_review' &&
        a.actor_user_id
      ) {
        sodIds.push(a.actor_user_id);
        foundLatestPreReviewSubmitter = true;
      }
      if (action === 'project_created' && a.actor_user_id) {
        sodIds.push(a.actor_user_id);
      }
    }
  }

  return sodIds;
}

export async function applyIpdReviewDecision(
  db: Database,
  card: FeishuApprovalCardRecord,
  decision: 'approve' | 'reject',
  actor: CallbackActorContext,
  comment: string | undefined,
  nowMs: number,
  tx: unknown,
): Promise<TargetWritebackResult> {
  const lockOpts = buildRowLockOpts(tx);
  const txOpts = buildTxOpts(tx);
  const now = new Date(nowMs);
  const nowIso = now.toISOString();

  const projCol = db.getCollection('rd_projects');
  const nodeCol = db.getCollection('rd_workflow_nodes');
  if (!projCol || !nodeCol) {
    throw new DefectFeishuError('TARGET_TABLE_MISSING', 500, 'rd_projects 或 rd_workflow_nodes 表尚未注册');
  }
  const [projPart, keyPart] = card.targetId.includes('::')
    ? card.targetId.split('::', 2)
    : ['', card.targetId];
  const nodeWhere = projPart
    ? { project_work_item_id: projPart, node_key: keyPart }
    : { id: Number(keyPart) || card.targetId };
  const nodeRow = await nodeCol.model.findOne({ where: nodeWhere, ...lockOpts });
  if (!nodeRow) {
    throw new DefectFeishuError('TARGET_NOT_FOUND', 404, `未找到 IPD 阶段评审节点 ${card.targetId}`);
  }
  const node = toPlain(nodeRow);
  const projectId = String(node.project_work_item_id ?? projPart);
  const nodeKey = String(node.node_key ?? keyPart);

  const projRow = await projCol.model.findOne({ where: { work_item_id: projectId }, ...txOpts });
  if (!projRow) {
    throw new DefectFeishuError('PROJECT_NOT_FOUND', 404, `未找到研发项目 ${projectId}`);
  }
  const project = toPlain(projRow);
  if (String(project.source ?? 'meegle') !== 'native') {
    throw new DefectFeishuError(
      'PROJECT_READONLY_MEEGLE',
      409,
      `项目 ${projectId} 来自飞书项目只读同步轨道，禁止执行阶段评审写回`,
    );
  }
  if (node.node_type !== 'gate') {
    throw new DefectFeishuError('NOT_A_REVIEW_GATE', 400, `节点 ${nodeKey} 非阶段评审关口，禁止飞书评审回写`);
  }
  if (Boolean(node.is_tailored_out)) {
    throw new DefectFeishuError('NODE_TAILORED_OUT', 409, `阶段评审节点 ${nodeKey} 已被裁剪跳过`);
  }

  const currentStatus = normalizeIpdNodeStatus(node.status);
  if (currentStatus !== 'pre_review') {
    throw new DefectFeishuError(
      'INVALID_GATE_STATUS',
      409,
      `阶段评审节点 ${nodeKey} 当前状态为「${currentStatus}」，仅在「pre_review」态允许飞书审批回写`,
    );
  }

  const sodIds = await collectIpdNodeSodUserIds(db, projectId, nodeKey, txOpts);
  assertSodNotSelf(actor.userId, sodIds, `IPD 阶段评审 ${projectId}::${nodeKey}`);

  const verdict = await evaluateTrGateReadiness(db, projectId, nodeKey, txOpts, nowMs);
  if (decision === 'approve' && !verdict.canPass) {
    throw new DefectFeishuError(
      'TR_GATE_BLOCKED',
      409,
      `阶段评审 ${verdict.nodeName} 存在 ${verdict.blockers.length} 项红灯阻断（含 ${verdict.vetoFailures.length} 项一票否决），禁止放行`,
      { projectId, nodeKey, verdict },
    );
  }

  const currentLockVersion = Number(node.lock_version ?? 1);
  const nextStatus = decision === 'approve' ? 'done' : 'blocked';
  const nextLockVersion = currentLockVersion + 1;
  const nodeUpdate = await nodeCol.model.update(
    {
      status: nextStatus,
      lock_version: nextLockVersion,
      ...(decision === 'approve' ? { actual_end: nowIso.slice(0, 10) } : {}),
    },
    {
      where: { project_work_item_id: projectId, node_key: nodeKey, lock_version: currentLockVersion },
      ...txOpts,
    },
  );
  assertAffectedOne(nodeUpdate, `阶段评审节点 ${nodeKey}`);

  const activatedNextNodeKeys: string[] = [];
  if (decision === 'approve') {
    const allProjectNodes = (
      await nodeCol.model.findAll({ where: { project_work_item_id: projectId }, ...txOpts })
    ).map(toPlain);
    const eligible = findEligibleIpdSuccessors(nodeKey, allProjectNodes);
    for (const succ of eligible) {
      const sKey = String(succ.node_key ?? '');
      const sVer = Number(succ.lock_version ?? 1);
      const sRes = await nodeCol.model.update(
        { status: 'in_progress', actual_start: nowIso.slice(0, 10), lock_version: sVer + 1 },
        { where: { project_work_item_id: projectId, node_key: sKey, lock_version: sVer }, ...txOpts },
      );
      const sAffected = Array.isArray(sRes) ? Number(sRes[0] ?? 0) : Number(sRes ?? 0);
      if (sAffected === 1) activatedNextNodeKeys.push(sKey);
    }

    if (activatedNextNodeKeys.length > 0) {
      const firstNext = eligible.find((n) => String(n.node_key ?? '') === activatedNextNodeKeys[0]);
      const nextStageLabel = firstNext ? String(firstNext.stage_label ?? '') : '';
      const projLock = Number(project.lock_version ?? 1);
      if (nextStageLabel && nextStageLabel !== String(project.stage ?? '')) {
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
          summary_text: `通过 ${verdict.summary.passedChecks} 项，阻断 0 项，飞书双工评审放行`,
          trigger_user_id: actor.userId,
          trigger_role: actor.roleLabel,
          results_json: verdict.checks,
          started_at: now,
          finished_at: now,
        },
        txOpts,
      );
    }
  }

  const auditCol = db.getCollection('rd_node_audit_logs');
  if (auditCol) {
    await auditCol.model.create(
      {
        project_work_item_id: projectId,
        node_key: nodeKey,
        action: decision === 'approve' ? 'tr_approved' : 'tr_rejected',
        actor_user_id: actor.userId,
        actor_role: actor.roleLabel,
        source_channel: 'feishu_card',
        before_json: { status: currentStatus, lock_version: currentLockVersion },
        after_json: {
          status: nextStatus,
          lock_version: nextLockVersion,
          decision,
          comment: comment ?? null,
          cardToken: card.cardToken,
          activatedNextNodeKeys,
          verdictSummary: verdict.summary,
        },
        idempotency_key: `fcard:${card.cardToken}`,
      },
      txOpts,
    );
  }

  return {
    targetType: 'ipd_review',
    targetId: card.targetId,
    previousStatus: currentStatus,
    nextStatus,
    activatedNextNodeKeys,
  };
}
