import { randomUUID } from 'node:crypto';
import { appendAgentEvent } from './agent-events';
import type { Database } from '@nocobase/database';
import {
  ApproveTrGateInputSchema,
  type ApproveTrGateInput,
  type IpdActor,
  type IpdAutoCheckRule,
  type IpdNodeAuditLog,
  type IpdPreReviewStage,
  type IpdTrGateBlocker,
  type IpdTrGateCheckItem,
  type IpdTrGateVerdict,
  type IpdWorkflowNodeRecord,
} from '../../shared/ipd/index';
import {
  IpdServiceError,
  assertZeroPiiPayload,
  buildLockTxOpts,
  parseJsonObject,
  requireCollection,
  runInTransaction,
  toPlainRow,
} from './ipd-error';
import {
  extractNodeAutoRules,
  mapAuditRow,
  mapWorkflowNodeRow,
  normalizeIpdNodeStatus,
} from './ipd-mappers';
import {
  PMO_ACTIVE_PREREVIEW_GATES,
  PMO_PREREVIEW_DELIVERABLES,
  loadIpdTemplate,
} from './pmo-prereview-seed';
import {
  PLM_CONTROLLED_ARTIFACT_KINDS,
  evaluateSingleAutoPlmRule,
  type AutoRuleEvalResult,
} from './plm-link-verifier';
import {
  assertProjectTrlReadyForNpi,
  CbbTrlScoreError,
} from '../cbb-trl-score/index';

export { evaluateSingleAutoPlmRule, type AutoRuleEvalResult };

function isPdcpReviewGate(node: Record<string, unknown>, nodeKey: string): boolean {
  const key = nodeKey.trim().toLowerCase();
  const code = String(node.code ?? '').trim().toUpperCase();
  const name = String(node.name ?? '').trim().toUpperCase();
  return key === 'gate_pdcp' || code === 'PDCP' || /\bPDCP\b/.test(name);
}

/**
 * Authorized roles permitted to execute TR/DCP gate decisions (explicitly excludes 'root').
 */
export const TR_GATE_APPROVER_ROLES: ReadonlySet<string> = new Set([
  'PMO',
  'PDT经理',
  'LPDT',
  'TR评审专家',
]);

async function resolveProjectAndNode(
  db: Database,
  projectId: string,
  nodeKeyOrId: string,
  txOpts: Record<string, unknown> = {},
  lockTransaction?: unknown,
): Promise<{
  project: Record<string, unknown>;
  node: Record<string, unknown>;
}> {
  const projCol = requireCollection(db, 'rd_projects');
  const nodeCol = requireCollection(db, 'rd_workflow_nodes');
  const lockOpts = lockTransaction ? buildLockTxOpts(lockTransaction) : txOpts;

  const projRow = await projCol.model.findOne({
    where: { work_item_id: projectId },
    ...txOpts,
  });
  if (!projRow) {
    throw new IpdServiceError('PROJECT_NOT_FOUND', 404, `未找到研发项目 ${projectId}`, {
      projectId,
    });
  }
  const project = toPlainRow(projRow);

  let nodeRow = await nodeCol.model.findOne({
    where: { project_work_item_id: projectId, node_key: nodeKeyOrId },
    ...lockOpts,
  });
  if (!nodeRow) {
    const allProjectNodes = await nodeCol.model.findAll({
      where: { project_work_item_id: projectId },
      ...txOpts,
    });
    const matched = allProjectNodes.find(
      (r) => String(toPlainRow(r).id ?? '') === String(nodeKeyOrId),
    );
    if (matched) {
      const resolvedKey = String(toPlainRow(matched).node_key ?? '');
      nodeRow = await nodeCol.model.findOne({
        where: { project_work_item_id: projectId, node_key: resolvedKey },
        ...lockOpts,
      });
    }
  }
  if (!nodeRow) {
    throw new IpdServiceError(
      'NODE_NOT_FOUND',
      404,
      `项目 ${projectId} 下未找到节点 ${nodeKeyOrId}`,
      { projectId, nodeId: nodeKeyOrId },
    );
  }

  return { project, node: toPlainRow(nodeRow) };
}

function assertActorAuthorizedForTrApproval(actor: IpdActor): string {
  const userId = typeof actor.userId === 'string' ? actor.userId.trim() : '';
  if (!userId) {
    throw new IpdServiceError(
      'ACTOR_UNAUTHENTICATED',
      403,
      '阶段评审决策需要有效的已认证内部用户标识（userId 不可为空）',
    );
  }
  const roles = new Set<string>([actor.role, ...(actor.authorizedRoles ?? [])]);
  const hasApproverRole = Array.from(roles).some((r) => TR_GATE_APPROVER_ROLES.has(r));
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
 * Evaluates live TR gate readiness by querying same-DB PLM collections,
 * pre-review checklist items (blocking on BOTH failed and pending items),
 * required deliverables, and latest pre-review runs. Strictly Fail-Closed.
 */
export async function evaluateTrGateReadiness(
  db: Database,
  projectId: string,
  nodeKeyOrId: string,
  txOpts: Record<string, unknown> = {},
  nowMs = Date.now(),
): Promise<IpdTrGateVerdict> {
  const { project, node } = await resolveProjectAndNode(db, projectId, nodeKeyOrId, txOpts);
  const nodeKey = String(node.node_key ?? '');
  const nodeName = String(node.name ?? nodeKey);
  const rawMeta = parseJsonObject<Record<string, unknown>>(node.raw_json);
  const preReviewStage =
    typeof rawMeta?.preReviewStage === 'string' && rawMeta.preReviewStage.trim()
      ? (rawMeta.preReviewStage.trim() as IpdPreReviewStage)
      : null;
  const stageName = String(preReviewStage ?? node.stage_label ?? '');

  const checks: IpdTrGateCheckItem[] = [];
  const blockers: IpdTrGateBlocker[] = [];
  const vetoFailures: IpdTrGateBlocker[] = [];

  // 1. Collect all applicable PLM auto-rules
  const autoRules = new Set<IpdAutoCheckRule>(extractNodeAutoRules(node));

  const checklistCol = db.getCollection('rd_prereview_checklists');
  const checklistRows = checklistCol
    ? (
        await checklistCol.model.findAll({
          where: { project_work_item_id: projectId, node_key: nodeKey },
          ...txOpts,
        })
      ).map(toPlainRow)
    : [];

  for (const c of checklistRows) {
    const rule = c.auto_rule;
    if (
      rule === 'ebom_frozen' ||
      rule === 'markups_closed' ||
      rule === 'dvt_critical_zero' ||
      rule === 'vault_released'
    ) {
      autoRules.add(rule);
    }
  }

  const delivCol = db.getCollection('rd_node_deliverables');
  const nodeDeliverables = delivCol
    ? (
        await delivCol.model.findAll({
          where: { project_work_item_id: projectId, node_key: nodeKey },
          ...txOpts,
        })
      ).map(toPlainRow)
    : [];
  for (const d of nodeDeliverables) {
    const rule = d.auto_check_rule;
    if (
      rule === 'ebom_frozen' ||
      rule === 'markups_closed' ||
      rule === 'dvt_critical_zero' ||
      rule === 'vault_released'
    ) {
      autoRules.add(rule);
    }
  }

  // 2. Evaluate each live PLM auto-rule
  const autoRuleResults = new Map<IpdAutoCheckRule, AutoRuleEvalResult>();
  for (const rule of autoRules) {
    const res = await evaluateSingleAutoPlmRule(db, project, node, rule, txOpts, nowMs);
    autoRuleResults.set(rule, res);
    checks.push({
      key: `plm:${rule}`,
      source: 'plm_auto',
      label: res.label,
      status: res.passed ? 'pass' : 'fail',
      isVeto: rule === 'dvt_critical_zero',
      autoRule: rule,
      detail: res.detail,
      refIds: res.refIds,
    });
    if (!res.passed) {
      const blocker: IpdTrGateBlocker = {
        code: res.code ?? `PLM_AUTO_${rule.toUpperCase()}`,
        source: 'plm_auto',
        label: res.label,
        isVeto: rule === 'dvt_critical_zero',
        detail: res.detail,
        autoRule: rule,
        refIds: res.refIds,
      };
      blockers.push(blocker);
      if (blocker.isVeto) vetoFailures.push(blocker);
    }
  }

  // 3. Fail closed if gate belongs to an active PMO stage but checklist rows were never instantiated
  const isActivePmoStage =
    preReviewStage !== null &&
    (PMO_ACTIVE_PREREVIEW_GATES as readonly string[]).includes(preReviewStage);
  if (isActivePmoStage && checklistRows.length === 0) {
    const blocker: IpdTrGateBlocker = {
      code: 'CHECKLIST_NOT_INSTANTIATED',
      source: 'prereview_checklist',
      label: `阶段「${preReviewStage}」预评审清单未实例化`,
      isVeto: true,
      detail: '未检测到该阶段评审的预评审核验要素，禁止空清单放行（Fail-Closed）',
    };
    checks.push({
      key: 'crit:__missing__',
      source: 'prereview_checklist',
      label: blocker.label,
      status: 'fail',
      isVeto: true,
      detail: blocker.detail,
    });
    blockers.push(blocker);
    vetoFailures.push(blocker);
  }

  // 4. Evaluate EVERY pre-review checklist item (block on fail AND pending!)
  for (const row of checklistRows) {
    const itemKey = String(row.item_key ?? '');
    const title = String(row.title ?? itemKey);
    const isVeto = Boolean(row.is_veto);
    const isAutoPlmMode = row.check_mode === 'auto_plm';
    const autoRule =
      typeof row.auto_rule === 'string' && autoRuleResults.has(row.auto_rule as IpdAutoCheckRule)
        ? (row.auto_rule as IpdAutoCheckRule)
        : undefined;

    let effectiveVerdict = String(row.verdict ?? 'pending');
    let detail = String(row.evidence_note ?? '').trim();

    if (autoRule) {
      const live = autoRuleResults.get(autoRule)!;
      if (!live.passed) {
        effectiveVerdict = 'fail';
        detail = live.detail;
      } else {
        effectiveVerdict = 'pass';
        detail = live.detail;
      }
    } else if (isAutoPlmMode) {
      effectiveVerdict = 'fail';
      detail = '自动核验项缺少有效的 auto_rule 规则映射（Fail-Closed）';
    }

    // Veto items require explicit 'pass' (conditional_pass is insufficient for veto redlines)
    const status: 'pass' | 'fail' | 'pending' =
      effectiveVerdict === 'pass' || (!isVeto && effectiveVerdict === 'conditional_pass')
        ? 'pass'
        : effectiveVerdict === 'fail'
          ? 'fail'
          : 'pending';

    checks.push({
      key: `crit:${itemKey}`,
      source: 'prereview_checklist',
      label: title,
      status,
      isVeto,
      ...(autoRule ? { autoRule } : {}),
      detail:
        detail ||
        (status === 'pass'
          ? effectiveVerdict === 'conditional_pass'
            ? '有条件通过（已记录附带条件）'
            : '已核验通过'
          : status === 'fail'
            ? '预评审核验不通过'
            : '待预评审核验确认'),
    });

    if (status === 'fail') {
      const blocker: IpdTrGateBlocker = {
        code: isVeto ? `VETO_FAIL_${itemKey}` : `CRITERION_FAIL_${itemKey}`,
        source: 'prereview_checklist',
        label: title,
        isVeto,
        detail: detail || (isVeto ? '触发 PMO 一票否决红线，禁止放行' : '评审要素不通过，需整改闭环'),
        ...(autoRule ? { autoRule } : {}),
      };
      blockers.push(blocker);
      if (isVeto) vetoFailures.push(blocker);
    } else if (status === 'pending') {
      const blocker: IpdTrGateBlocker = {
        code: isVeto ? `VETO_PENDING_${itemKey}` : `CRITERION_PENDING_${itemKey}`,
        source: 'prereview_checklist',
        label: title,
        isVeto,
        detail: isVeto
          ? '一票否决要素尚未完成核验，默认闭环拦截（Fail-Closed）'
          : '预评审要素尚未完成核验（须明确为「通过」或「有条件通过」）',
      };
      blockers.push(blocker);
      if (isVeto) vetoFailures.push(blocker);
    }
  }

  // 5. Evaluate required deliverables for this gate stage
  if (preReviewStage) {
    const tplKey = String(project.template_key ?? '').trim();
    const tpl = tplKey ? await loadIpdTemplate(db, tplKey) : null;
    const deliverableCatalog = tpl?.deliverables ?? PMO_PREREVIEW_DELIVERABLES;
    const requiredSpecs = deliverableCatalog.filter(
      (d) => d.stage === preReviewStage && d.isRequired,
    );

    const boundByName = new Map<string, Array<Record<string, unknown>>>();
    for (const d of nodeDeliverables) {
      const name = String(d.deliverable_name ?? '').trim();
      if (!name) continue;
      const list = boundByName.get(name) ?? [];
      list.push(d);
      boundByName.set(name, list);
    }

    for (const spec of requiredSpecs) {
      const bindings = boundByName.get(spec.name) ?? [];
      const requiresExactPlmKind = PLM_CONTROLLED_ARTIFACT_KINDS.has(spec.suggestedArtifactKind);
      const validBinding = bindings.find((b) => {
        const statusOk = String(b.last_verified_status ?? '') === 'pass';
        if (!statusOk) return false;
        if (requiresExactPlmKind) {
          return String(b.artifact_kind ?? '') === spec.suggestedArtifactKind;
        }
        return true;
      });
      if (validBinding) {
        checks.push({
          key: `dlv:${spec.key}`,
          source: 'deliverable',
          label: `必交交付件：${spec.name}`,
          status: 'pass',
          isVeto: false,
          detail: `已挂接受控交付件（${String(validBinding.artifact_ref_id ?? '')}）`,
          refIds: [String(validBinding.artifact_ref_id ?? '')],
        });
      } else {
        const hasWrongKind =
          requiresExactPlmKind &&
          bindings.some((b) => String(b.artifact_kind ?? '') !== spec.suggestedArtifactKind);
        const hasBlocked = bindings.some((b) => String(b.last_verified_status ?? '') === 'block');
        const blocker: IpdTrGateBlocker = {
          code: hasBlocked
            ? `DELIVERABLE_BLOCKED_${spec.key}`
            : hasWrongKind
              ? `DELIVERABLE_KIND_MISMATCH_${spec.key}`
              : `DELIVERABLE_MISSING_${spec.key}`,
          source: 'deliverable',
          label: `必交交付件：${spec.name}`,
          isVeto: false,
          detail: hasBlocked
            ? `已挂接交付件「${spec.name}」但自动核验处于阻断态`
            : hasWrongKind
              ? `交付件「${spec.name}」必须挂接 PLM 类型「${spec.suggestedArtifactKind}」，不可使用普通文档替代`
              : `缺失阶段「${preReviewStage}」必交交付件「${spec.name}」`,
        };
        checks.push({
          key: `dlv:${spec.key}`,
          source: 'deliverable',
          label: blocker.label,
          status: 'fail',
          isVeto: false,
          detail: blocker.detail,
        });
        blockers.push(blocker);
      }
    }
  }

  // 6. Inspect latest pre-review run for failed batch / veto failure
  const runsCol = db.getCollection('rd_prereview_runs');
  if (runsCol) {
    const runs = (
      await runsCol.model.findAll({
        where: { project_work_item_id: projectId, node_key: nodeKey },
        order: [['started_at', 'DESC']],
        limit: 1,
        ...txOpts,
      })
    ).map(toPlainRow);

    if (runs.length > 0) {
      const latest = runs[0]!;
      const runStatus = String(latest.status ?? '');
      const runVetoFails = Number(latest.veto_failed_count ?? 0);
      if (runStatus === 'failed' || runVetoFails > 0) {
        const blocker: IpdTrGateBlocker = {
          code: 'PREREVIEW_RUN_FAILED',
          source: 'prereview_run',
          label: `最近预评审批次（${String(latest.run_key ?? '')}）存在阻断`,
          isVeto: runVetoFails > 0,
          detail:
            String(latest.summary_text ?? '').trim() ||
            `批次状态=${runStatus}，否决项失败数=${runVetoFails}`,
        };
        checks.push({
          key: `run:${String(latest.run_key ?? 'latest')}`,
          source: 'prereview_run',
          label: blocker.label,
          status: 'fail',
          isVeto: blocker.isVeto,
          detail: blocker.detail,
        });
        blockers.push(blocker);
        if (blocker.isVeto) vetoFailures.push(blocker);
      }
    }
  }

  const passedChecks = checks.filter((c) => c.status === 'pass').length;
  const failedChecks = checks.filter((c) => c.status === 'fail').length;
  const pendingChecks = checks.filter((c) => c.status === 'pending').length;

  return {
    projectId,
    nodeKey,
    nodeName,
    stageName,
    canPass: blockers.length === 0 && vetoFailures.length === 0,
    blockers,
    vetoFailures,
    checks,
    summary: {
      totalChecks: checks.length,
      passedChecks,
      failedChecks,
      pendingChecks,
      vetoFailureCount: vetoFailures.length,
    },
    evaluatedAt: new Date(nowMs).toISOString(),
  };
}

/**
 * BFS over all successors skipping tailored-out nodes, activating each downstream active node
 * only when ALL of its active (non-tailored-out) predecessors are in 'done' status.
 */
function findEligibleSuccessorsToActivate(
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

  return runInTransaction(db, async (transaction) => {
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
