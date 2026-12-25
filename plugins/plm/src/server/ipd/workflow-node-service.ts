import { guardDelay, readRules, reviewKeys } from '../plan-change/rules';
import { canPlmAction, plmRoles } from '../rbac-policy';
import { projectScope } from '../project-scope';
import { isReviewNodeKey } from '../../shared/ai-prereview';
import { assertReviewEditable } from './formal-review-state';
import { hasNodeWriteRole, nodeDomainRoles } from './node-operator';
import { identifier, localFields, nodeFields } from '../meegle-writeback/contract';
import { enqueueEdits } from '../meegle-writeback/enqueue';
import type { Database } from '@nocobase/database';
import {
  UpdateWorkflowNodeInputSchema,
  type IpdActor,
  type IpdTemplate,
  type IpdNodeAuditLog,
  type IpdNodeStatus,
  type IpdProjectGrade,
  type IpdWorkflowNodeRecord,
  type UpdateWorkflowNodeInput,
} from '../../shared/ipd/index';
import { mergeLocalEditedFields } from '../../shared/local-edit-fields';
import { calendarDay } from '../../shared/ipd/calendarDay';
import {
  IpdServiceError,
  assertZeroPiiPayload,
  buildLockTxOpts,
  parseJsonObject,
  requireCollection,
  runInTransaction,
  toPlainRow,
} from './ipd-error';
import { mapAuditRow, mapWorkflowNodeRow, normalizeIpdNodeStatus } from './ipd-mappers';
import { canTailorOutNode } from './pmo-prereview-seed';
import { isLocalFlowTemplate } from '../../shared/projectStages';
import { isLocalOrdinaryNode } from './node-deliverables';
import { completionDates, nodeTemplate, requiredDeliverables } from './non-gate-deliverables';

const ALLOWED_STATUS_TRANSITIONS: Record<IpdNodeStatus, readonly IpdNodeStatus[]> = {
  not_started: ['in_progress', 'blocked', 'skipped'],
  in_progress: ['pre_review', 'done', 'blocked', 'skipped'],
  pre_review: ['done', 'in_progress', 'blocked', 'skipped'],
  blocked: ['in_progress', 'pre_review', 'skipped'],
  done: ['in_progress', 'skipped'],
  skipped: ['not_started', 'in_progress'],
};

function assertAuthenticatedNodeUpdater(actor: IpdActor, nodeOwnerRole: string, project: Record<string, unknown>): {
  userId: string;
  cleanRoles: Set<string>;
} {
  const userId = typeof actor.userId === 'string' ? actor.userId.trim() : '';
  if (!userId) {
    throw new IpdServiceError(
      'ACTOR_UNAUTHENTICATED',
      403,
      '更新流程节点需要有效的已认证内部用户标识（userId 不可为空）',
    );
  }
  const cleanRoles = nodeDomainRoles(actor);
  if (String(project.project_manager_user_id ?? '') === userId) cleanRoles.add('项目经理');
  if (Array.isArray(project.project_members)) {
    for (const member of project.project_members) {
      if (String(member?.userId ?? member?.user_id ?? '') !== userId) continue;
      const role = String(member.role ?? member.roleCode ?? '').trim();
      if (role && role !== 'root') cleanRoles.add(role);
    }
  }
  const allowed = hasNodeWriteRole(actor) || cleanRoles.has(nodeOwnerRole) ||
    canPlmAction('ipd.node.manage', [...cleanRoles]) || canPlmAction('ipd.node.reopen', [...cleanRoles]);
  if (!allowed) {
    throw new IpdServiceError(
      'ACTOR_UNAUTHORIZED',
      403,
      `角色「${actor.role}」无权更新责任角色为「${nodeOwnerRole || '未指定'}」的流程节点`,
      { actorRole: actor.role, nodeOwnerRole },
    );
  }
  return { userId, cleanRoles };
}

export function validateNodeStatusTransition(
  from: IpdNodeStatus,
  to: IpdNodeStatus,
  nodeType: 'gate' | 'activity',
): void {
  if (from === to) return;
  if (nodeType === 'gate' && to === 'done') {
    throw new IpdServiceError(
      'TR_GATE_REQUIRES_APPROVAL',
      409,
      '阶段评审节点不可直接手工置为已完成，必须通过阶段评审准出核验（approveTrGate）放行',
      { from, to, nodeType },
    );
  }
  const allowed = ALLOWED_STATUS_TRANSITIONS[from] ?? [];
  if (!allowed.includes(to)) {
    throw new IpdServiceError(
      'INVALID_STATUS_TRANSITION',
      409,
      `节点状态不允许从「${from}」直接流转至「${to}」`,
      { from, to, allowed },
    );
  }
}

function nodeWriteMode(
  project: Record<string, unknown>,
  node: Record<string, unknown>,
  projectId: string,
): 'native' | 'synced' {
  if (project.source === 'native') return 'native';
  const templateKey = String(project.template_key ?? '').trim();
  if (project.source === 'meegle' && project.status !== 'archived') {
    if (isReviewNodeKey(String(node.node_key))) return 'native';
    // Rematching keeps the project source but creates native workflow nodes.
    if (isLocalFlowTemplate(templateKey) && node.source === 'native') return 'native';
    if (project.data_source === 'live' && !/^NAT-/i.test(projectId)) return 'synced';
  }
  throw new IpdServiceError(
    'PROJECT_READONLY_MEEGLE',
    409,
    `项目 ${projectId} 为飞书项目（Meegle）只读同步轨道，禁止直接编辑`,
    { projectId, source: project.source, templateKey },
  );
}

export async function recomputeSummaryParentProgress(
  db: Database,
  projectId: string,
  txOpts: { transaction?: unknown } = {},
): Promise<Array<{ nodeKey: string; progressDone: number; progressTotal: number; status: IpdNodeStatus }>> {
  const nodeCol = requireCollection(db, 'rd_workflow_nodes');
  const allRows = await nodeCol.model.findAll({
    where: { project_work_item_id: projectId },
    ...txOpts,
  });

  const activeNodes = allRows
    .map((r) => toPlainRow(r))
    .filter((r) => r.archived !== true);

  const byKey = new Map<string, Record<string, unknown>>();
  const childrenByParent = new Map<string, Record<string, unknown>[]>();
  const summaryNodes: Record<string, unknown>[] = [];

  for (const row of activeNodes) {
    const key = String(row.node_key ?? '');
    if (!key) continue;
    byKey.set(key, row);
    const rawMeta = parseJsonObject<Record<string, unknown>>(row.raw_json);
    const parentKey =
      typeof row.parent_node_key === 'string' && row.parent_node_key.trim()
        ? row.parent_node_key.trim()
        : typeof rawMeta?.parentNodeKey === 'string' && rawMeta.parentNodeKey.trim()
          ? rawMeta.parentNodeKey.trim()
          : null;
    if (parentKey) {
      const list = childrenByParent.get(parentKey) ?? [];
      list.push(row);
      childrenByParent.set(parentKey, list);
    }
    const isSummary = row.is_summary === true || rawMeta?.isSummary === true;
    if (isSummary) {
      summaryNodes.push(row);
    }
  }

  if (summaryNodes.length === 0) return [];

  // Process deepest summary nodes first (e.g. 5.9.1 before 5.9) so parent rollups reflect updated child summaries
  summaryNodes.sort((a, b) => {
    const depthA = String(a.code ?? '').split('.').length;
    const depthB = String(b.code ?? '').split('.').length;
    return depthB - depthA;
  });

  const updated: Array<{ nodeKey: string; progressDone: number; progressTotal: number; status: IpdNodeStatus }> = [];

  for (const summary of summaryNodes) {
    const key = String(summary.node_key ?? '');
    const children = childrenByParent.get(key) ?? [];
    if (children.length === 0) continue;

    const applicable = children.filter(
      (c) => c.is_tailored_out !== true && normalizeIpdNodeStatus(c.status) !== 'skipped',
    );
    const total = applicable.length;
    const done = applicable.filter((c) => normalizeIpdNodeStatus(c.status) === 'done').length;

    let nextStatus: IpdNodeStatus;
    if (total === 0) {
      nextStatus = 'skipped';
    } else if (done === total) {
      nextStatus = 'done';
    } else if (applicable.some((c) => normalizeIpdNodeStatus(c.status) === 'blocked')) {
      nextStatus = 'blocked';
    } else if (
      done > 0 ||
      applicable.some((c) => {
        const s = normalizeIpdNodeStatus(c.status);
        return s === 'in_progress' || s === 'pre_review';
      })
    ) {
      nextStatus = 'in_progress';
    } else {
      nextStatus = 'not_started';
    }

    const prevStatus = normalizeIpdNodeStatus(summary.status);
    const prevDone = Number(summary.progress_done ?? 0);
    const prevTotal = Number(summary.progress_total ?? 0);

    if (prevStatus !== nextStatus || prevDone !== done || prevTotal !== total) {
      summary.status = nextStatus;
      summary.progress_done = done;
      summary.progress_total = total;
      await nodeCol.model.update(
        {
          status: nextStatus,
          progress_done: done,
          progress_total: total,
        },
        {
          where: { project_work_item_id: projectId, node_key: key },
          ...txOpts,
        },
      );
      updated.push({ nodeKey: key, progressDone: done, progressTotal: total, status: nextStatus });
    }
  }

  return updated;
}

export interface UpdateWorkflowNodeResult {
  node: IpdWorkflowNodeRecord;
  auditLog: IpdNodeAuditLog;
  idempotentReplay: boolean;
}

/**
 * Updates native IPD nodes or a restricted set of live synced node fields with
 * row-level LOCK.UPDATE, optimistic CAS (`expectedLockVersion`), scoped idempotency,
 * symmetric tailoring policy, and immutable audit logging.
 */
export async function updateWorkflowNode(
  db: Database,
  rawInput: UpdateWorkflowNodeInput,
  actor: IpdActor,
  verifiedWriteRole?: string,
): Promise<UpdateWorkflowNodeResult> {
  const parsed = UpdateWorkflowNodeInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new IpdServiceError(
      'INVALID_INPUT',
      400,
      `更新流程节点参数校验失败：${parsed.error.issues[0]?.message ?? '格式错误'}`,
      { issues: parsed.error.issues },
    );
  }
  const input = parsed.data;
  await projectScope(db)?.requireProject(input.projectId);
  if (input.ownerRole || input.note) {
    assertZeroPiiPayload({ ownerRole: input.ownerRole, note: input.note }, '节点更新内容');
  }
  if (input.ownerName) {
    assertZeroPiiPayload(input.ownerName, '节点责任人');
  }

  const config = input.plannedEnd !== undefined && reviewKeys.includes(input.nodeKey) ? await readRules(db) : null;
  return runInTransaction(db, async (transaction) => {
    const txOpts = { transaction };
    const lockOpts = buildLockTxOpts(transaction);
    const projCol = requireCollection(db, 'rd_projects');
    const nodeCol = requireCollection(db, 'rd_workflow_nodes');
    const auditCol = requireCollection(db, 'rd_node_audit_logs');

    const projRow = await projCol.model.findOne({
      where: { work_item_id: input.projectId },
      ...lockOpts,
    });
    if (!projRow) {
      throw new IpdServiceError('PROJECT_NOT_FOUND', 404, `未找到研发项目 ${input.projectId}`, {
        projectId: input.projectId,
      });
    }
    const project = toPlainRow(projRow);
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
    if (node.archived === true) {
      throw new IpdServiceError(
        'NODE_ARCHIVED',
        409,
        `节点 ${input.nodeKey} 已被软归档，禁止直接更新`,
        { projectId: input.projectId, nodeKey: input.nodeKey },
      );
    }

    const synced = nodeWriteMode(project, node, input.projectId) === 'synced';
    const localReview = project.source === 'meegle' && isReviewNodeKey(input.nodeKey);
    if (localReview && node.source !== 'native' &&
        Object.keys(input).some(k => !['projectId', 'nodeKey', 'expectedLockVersion', 'status', 'note',
          'plannedStart', 'plannedEnd', 'actualStart', 'actualEnd', 'ownerRole', 'ownerName', 'idempotencyKey'].includes(k))) {
      throw new IpdServiceError('INVALID_INPUT', 400, '同步评审节点仅允许本地更新排期、责任人、状态和进展备注');
    }
    // Only the named HTTP action passes the active role intersected with host membership.
    // MCP and callback callers retain their native-only permissions.
    if (synced) {
      if (!actor.userId || !identifier.safeParse(actor.userId).success ||
          !plmRoles('ipd.node.write').some(role => role === verifiedWriteRole)) {
        throw new IpdServiceError('ACTOR_UNAUTHORIZED', 403, '需要已核验的工作台编辑权限');
      }
      if (node.source !== 'meegle' || !identifier.safeParse(input.nodeKey).success ||
          !identifier.safeParse(input.projectId).success || node.is_tailored_out ||
          Object.keys(input).some(key => !['projectId', 'nodeKey', 'expectedLockVersion',
            'plannedStart', 'plannedEnd', 'status', 'note', 'idempotencyKey'].includes(key))) {
        throw new IpdServiceError('INVALID_INPUT', 400, '同步节点仅允许更新排期、状态和进展备注');
      }
      assertZeroPiiPayload(input, '节点更新内容');
    }
    const { userId: actorUserId, cleanRoles } = synced
      ? { userId: actor.userId!, cleanRoles: new Set<string>() }
      : assertAuthenticatedNodeUpdater(actor, String(node.owner_role ?? ''), project);

    if (input.idempotencyKey) {
      const existingAudit = await auditCol.model.findOne({
        where: { idempotency_key: input.idempotencyKey },
        ...txOpts,
      });
      if (existingAudit) {
        const ex = toPlainRow(existingAudit);
        const sameScope =
          (!synced || String(ex.actor_user_id) === actorUserId) &&
          String(ex.project_work_item_id ?? '') === input.projectId &&
          String(ex.node_key ?? '') === input.nodeKey &&
          (String(ex.action ?? '') === 'status_changed' ||
            String(ex.action ?? '') === 'node_updated');
        if (!sameScope) {
          throw new IpdServiceError(
            'IDEMPOTENCY_KEY_REUSED',
            409,
            '幂等键已被其他项目、节点或动作占用，禁止跨作用域复用',
            { idempotencyKey: input.idempotencyKey },
          );
        }
        return {
          node: mapWorkflowNodeRow(node),
          auditLog: mapAuditRow(ex),
          idempotentReplay: true,
        };
      }
    }

    const currentLockVersion = Number(node.lock_version ?? 1);
    if (currentLockVersion !== input.expectedLockVersion) {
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

    if (config) {
      const current = calendarDay(node.planned_end ?? parseJsonObject(node.raw_json)?.ef);
      const proposed = calendarDay(input.plannedEnd);
      guardDelay(config.rules, input.nodeKey, current, proposed);
      // A manually scheduled baseline can predate creation of the workflow node.
      const baseline = await auditCol.model.findOne({
        where: { project_work_item_id: input.projectId, node_key: input.nodeKey, action: 'stage_baseline_updated' },
        order: [['id', 'DESC']], transaction,
      });
      const after = parseJsonObject(toPlainRow(baseline).after_json);
      guardDelay(config.rules, input.nodeKey, calendarDay(parseJsonObject(after?.overrides)?.plannedEnd), proposed);
    }
    const nodeType: 'gate' | 'activity' = node.node_type === 'gate' || isReviewNodeKey(input.nodeKey) ? 'gate' : 'activity';
    const currentStatus = normalizeIpdNodeStatus(node.status);
    if (isReviewNodeKey(input.nodeKey) && (input.status !== undefined || input.isTailoredOut !== undefined)) {
      if (currentStatus === 'done' && (input.status !== 'done' || input.isTailoredOut)) {
        throw new IpdServiceError('NODE_ALREADY_DONE', 409, '历史已完成评审节点不可回退');
      }
      await assertReviewEditable(db, input.projectId, input.nodeKey, transaction, input.status === 'done');
    }

    if (Boolean(node.is_tailored_out) && input.isTailoredOut !== false && input.status !== undefined) {
      throw new IpdServiceError(
        'NODE_TAILORED_OUT',
        409,
        `节点 ${input.nodeKey} 已被当前项目等级裁剪跳过，如需恢复执行请先取消裁剪`,
        { projectId: input.projectId, nodeKey: input.nodeKey },
      );
    }

    const completing = input.status === 'done' && currentStatus !== 'done' && !synced &&
      isLocalOrdinaryNode(project, input.isTailoredOut === false ? { ...node, is_tailored_out: false } : node);
    if (completing && input.isTailoredOut) {
      throw new IpdServiceError('NODE_TAILORED_OUT', 409, '不能同时裁剪和完成节点');
    }
    let directCompletion = false;
    if (completing) {
      const required = await requiredDeliverables(db, project, node, transaction, await nodeTemplate(db, project, transaction));
      if (!required.ready) {
        throw new IpdServiceError('REQUIRED_DELIVERABLES_PENDING', 409,
          '尚有必交交付件未完成上传与核验，请先上传并核验交付件');
      }
      directCompletion = currentStatus === 'not_started' && !required.hasRequired;
    }
    if (input.status !== undefined && !directCompletion) {
      validateNodeStatusTransition(currentStatus, input.status, nodeType);
    }

    // [P2-4] Reopening an already-done gate is restricted strictly to TR approver roles
    const isReopeningDoneGate =
      nodeType === 'gate' && currentStatus === 'done' && input.status === 'in_progress';
    if (isReopeningDoneGate) {
      const canReopen = canPlmAction('ipd.node.reopen', [...cleanRoles]);
      if (!canReopen) {
        throw new IpdServiceError(
          'GATE_REOPEN_FORBIDDEN',
          403,
          `阶段评审节点 ${input.nodeKey} 已放行完成，仅授权评审角色允许重开`,
          { projectId: input.projectId, nodeKey: input.nodeKey, actorRole: actor.role },
        );
      }
    }

    if (input.isTailoredOut === true) {
      const rawMeta = parseJsonObject<Record<string, unknown>>(node.raw_json);
      const mandatoryGrades = Array.isArray(rawMeta?.mandatoryGrades)
        ? (rawMeta.mandatoryGrades as string[])
        : [];
      const projGrade: IpdProjectGrade =
        project.grade === 'S' || project.grade === 'B' ? project.grade : 'A';
      if (!canTailorOutNode(nodeType, mandatoryGrades, projGrade)) {
        throw new IpdServiceError(
          nodeType === 'gate' ? 'MANDATORY_GATE_LOCKED' : 'MANDATORY_ACTIVITY_LOCKED',
          409,
          `${nodeType === 'gate' ? '核心阶段评审节点' : '必选活动节点'} ${input.nodeKey} 对 ${projGrade} 级项目强制必选，禁止裁剪跳过`,
          { projectId: input.projectId, nodeKey: input.nodeKey, grade: projGrade, nodeType },
        );
      }
    }

    if (!synced) {
      for (const [label, value] of [
        ['计划开始日期', input.plannedStart],
        ['计划完成日期', input.plannedEnd],
        ['实际开始日期', input.actualStart],
        ['实际完成日期', input.actualEnd],
      ] as const) {
        if (typeof value === 'string' && !calendarDay(value)) {
          throw new IpdServiceError('INVALID_INPUT', 400, `${label}无效：${value}`);
        }
      }
      const effPlannedStart = calendarDay(input.plannedStart === undefined ? node.planned_start : input.plannedStart);
      const effPlannedEnd = calendarDay(input.plannedEnd === undefined ? node.planned_end : input.plannedEnd);
      if ((input.plannedStart !== undefined || input.plannedEnd !== undefined) &&
          effPlannedStart && effPlannedEnd && effPlannedStart > effPlannedEnd) {
        throw new IpdServiceError('INVALID_INPUT', 400, '计划开始日期不能晚于计划完成日期');
      }
      const effActualStart = calendarDay(input.actualStart === undefined ? node.actual_start : input.actualStart);
      const effActualEnd = calendarDay(input.actualEnd === undefined ? node.actual_end : input.actualEnd);
      if ((input.actualStart !== undefined || input.actualEnd !== undefined) &&
          effActualStart && effActualEnd && effActualStart > effActualEnd) {
        throw new IpdServiceError('INVALID_INPUT', 400, '实际开始日期不能晚于实际完成日期');
      }
    }

    const nextLockVersion = currentLockVersion + 1;
    const patch: Record<string, unknown> = {
      lock_version: nextLockVersion,
    };
    if (input.status !== undefined) patch.status = input.status;
    if (input.ownerRole !== undefined) {
      patch.owner_role = input.ownerRole;
      if (input.ownerName === undefined) {
        patch.owner_name = input.ownerRole;
      }
    }
    if (input.ownerName !== undefined) {
      patch.owner_name = input.ownerName;
    }
    if (input.plannedStart !== undefined) patch.planned_start = input.plannedStart;
    if (input.plannedEnd !== undefined) patch.planned_end = input.plannedEnd;
    if (input.actualStart !== undefined) patch.actual_start = input.actualStart;
    if (input.actualEnd !== undefined) patch.actual_end = input.actualEnd;
    if (completing) Object.assign(patch, completionDates(input.actualStart ?? node.actual_start, input.actualEnd ?? node.actual_end));
    if (input.isTailoredOut !== undefined) patch.is_tailored_out = input.isTailoredOut;

    if (localReview) {
      if (input.note !== undefined) patch.note = input.note;
      const localNodeKeys = [
        'planned_start', 'planned_end', 'actual_start', 'actual_end',
        'owner_role', 'owner_name', 'status', 'note',
      ].filter(k => k in patch);
      patch.local_edited_fields = mergeLocalEditedFields(node.local_edited_fields, localNodeKeys);
      patch.raw_json = {
        ...parseJsonObject(node.raw_json),
        s: patch.status ?? node.status,
        ...(input.note !== undefined && { note: input.note }),
        ...(input.plannedStart !== undefined && { es: input.plannedStart }),
        ...(input.plannedEnd !== undefined && { ef: input.plannedEnd }),
        ...(input.actualStart !== undefined && { as: input.actualStart }),
        ...(input.actualEnd !== undefined && { af: input.actualEnd }),
        ...(input.ownerRole !== undefined && { rl: input.ownerRole }),
        ...(patch.owner_name !== undefined && {
          ow: typeof patch.owner_name === 'string' && patch.owner_name.trim()
            ? patch.owner_name.split('、').filter(Boolean)
            : [],
        }),
      };
    }
    if (synced) {
      const raw = parseJsonObject<Record<string, unknown>>(node.raw_json) ?? {};
      node.planned_start ??= raw.es ?? null;
      node.planned_end ??= raw.ef ?? null;
      if (input.note !== undefined) patch.note = input.note;
      if (input.status !== undefined) {
        patch.status = input.status === 'done' ? 'finished' :
          input.status === 'in_progress' ? 'doing' : input.status;
      }
      const fields = Object.fromEntries(localFields.node.filter(k => k in patch).map(k => [k, patch[k]]));
      const start = input.plannedStart === undefined ? node.planned_start : input.plannedStart;
      const end = input.plannedEnd === undefined ? node.planned_end : input.plannedEnd;
      const changed = Object.keys(fields).filter(k => (node[k] ?? null) !== fields[k]);
      if (!changed.length || !nodeFields.safeParse(fields).success ||
          ((input.plannedStart !== undefined || input.plannedEnd !== undefined) &&
            (!nodeFields.safeParse({ planned_start: start, planned_end: end }).success ||
             (typeof start === 'string' && typeof end === 'string' && start > end)))) {
        throw new IpdServiceError('INVALID_INPUT', 400, '请检查节点排期、状态及变更内容');
      }
      patch.local_edited_fields = mergeLocalEditedFields(node.local_edited_fields, changed);
      patch.raw_json = { ...raw, es: start, ef: end, s: patch.status ?? node.status,
        ...(input.note !== undefined && { note: input.note }) };
      await enqueueEdits(db, transaction, { userId: actorUserId }, [{ kind: 'node', row: node, patch }]);
    }

    const updateRes = await nodeCol.model.update(patch, {
      where: {
        project_work_item_id: input.projectId,
        node_key: input.nodeKey,
        lock_version: currentLockVersion,
      },
      ...txOpts,
    });
    const affected = Array.isArray(updateRes) ? Number(updateRes[0] ?? 0) : Number(updateRes ?? 0);
    if (affected !== 1) {
      throw new IpdServiceError(
        'VERSION_CONFLICT',
        409,
        `节点 ${input.nodeKey} 已被其他会话并发更新，请刷新后重试`,
        { projectId: input.projectId, nodeKey: input.nodeKey },
      );
    }

    const beforeSnapshot = synced ? {
      status: node.status, planned_start: node.planned_start, planned_end: node.planned_end,
      note: node.note ?? null, lock_version: currentLockVersion,
    } : {
      status: currentStatus,
      owner_role: node.owner_role,
      owner_name: node.owner_name ?? null,
      planned_start: node.planned_start ?? null,
      planned_end: node.planned_end ?? null,
      actual_start: node.actual_start ?? null,
      actual_end: node.actual_end ?? null,
      is_tailored_out: Boolean(node.is_tailored_out),
      lock_version: currentLockVersion,
    };
    const afterSnapshot = synced ? {
      ...beforeSnapshot, lock_version: nextLockVersion,
      ...Object.fromEntries(localFields.node.filter(k => k in patch).map(k => [k, patch[k]])),
    } : {
      ...beforeSnapshot,
      ...patch,
      ...(input.note ? { note: input.note } : {}),
    };

    const action = isReopeningDoneGate
      ? 'tr_reopened'
      : input.status !== undefined && input.status !== currentStatus
        ? 'status_changed'
        : 'node_updated';

    const createdAudit = await auditCol.model.create(
      {
        project_work_item_id: input.projectId,
        node_key: input.nodeKey,
        action,
        actor_user_id: actorUserId,
        actor_role: synced ? verifiedWriteRole : actor.role,
        source_channel: input.sourceChannel ?? 'workbench',
        before_json: beforeSnapshot,
        after_json: afterSnapshot,
        idempotency_key: input.idempotencyKey ?? null,
      },
      txOpts,
    );

    if (!synced && (input.status !== undefined || input.isTailoredOut !== undefined)) {
      await recomputeSummaryParentProgress(db, input.projectId, txOpts);
    }

    const refreshed = await nodeCol.model.findOne({
      where: { project_work_item_id: input.projectId, node_key: input.nodeKey },
      ...txOpts,
    });

    return {
      node: mapWorkflowNodeRow(refreshed ? toPlainRow(refreshed) : { ...node, ...patch }),
      auditLog: mapAuditRow(toPlainRow(createdAudit)),
      idempotentReplay: false,
    };
  });
}

// The caller holds the project, node and deliverable locks in this transaction.
export async function applyDeliverableDecision(db: Database, transaction: unknown,
  project: Record<string, unknown>, node: Record<string, unknown>, actor: IpdActor,
  deliverable: Record<string, unknown>, template: IpdTemplate | null) {
  const before = normalizeIpdNodeStatus(node.status);
  const reopen = deliverable.status === 'blocked';
  if (reopen) {
    if (before !== 'done' || deliverable.is_required === false) return;
  } else {
    if (before !== 'not_started' && before !== 'in_progress') return;
    const required = await requiredDeliverables(db, project, node, transaction, template);
    if (!required.hasRequired || !required.ready) return;
  }
  const version = Number(node.lock_version ?? 1);
  const key = { project_work_item_id: project.work_item_id, node_key: node.node_key };
  const patch = {
    status: reopen ? 'in_progress' : 'done',
    lock_version: version + 1,
    ...(reopen ? { actual_end: null } : completionDates(node.actual_start, node.actual_end)),
  };
  const [count] = await requireCollection(db, 'rd_workflow_nodes').model.update(patch, {
    where: { ...key, id: node.id, lock_version: version }, transaction,
  });
  if (count !== 1) throw new IpdServiceError('VERSION_CONFLICT', 409, '节点版本冲突，请刷新后重试');
  const summaries = await recomputeSummaryParentProgress(db, String(project.work_item_id), { transaction });
  await requireCollection(db, 'rd_node_audit_logs').model.create({
    ...key, actor_user_id: actor.userId, actor_role: actor.role, source_channel: 'workbench',
    action: reopen ? 'reopened_by_rejection' : 'auto_completed_by_precheck',
    before_json: { status: before, lock_version: version, actual_start: node.actual_start, actual_end: node.actual_end },
    after_json: { ...patch, deliverableId: deliverable.id, summaries },
  }, { transaction });
}
