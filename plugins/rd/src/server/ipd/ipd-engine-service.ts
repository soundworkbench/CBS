import { projectScope } from '../project-scope';
import { weeklyFields } from '../../shared/weekly';
import { captureWeekly, weeklyColumns } from '../weekly';
import { WORKBENCH_WRITE_ALLOWED_ROLES } from '../../shared/access-control/roles';
import { identifier, localFields, nodeFields } from '../meegle-writeback/contract';
import { channelOf, enqueueEdits } from '../meegle-writeback/enqueue';
import { randomUUID } from 'node:crypto';
import type { Database } from '@nocobase/database';
import {
  CreateNativeProjectInputSchema,
  UpdateIpdProjectInputSchema,
  UpdateWorkflowNodeInputSchema,
  type CreateNativeProjectInput,
  type IpdActor,
  type IpdNodeAuditLog,
  type IpdNodeStatus,
  type IpdProjectGrade,
  type IpdProjectRecord,
  type IpdWorkflowNodeRecord,
  type UpdateIpdProjectInput,
  type UpdateWorkflowNodeInput,
} from '../../shared/ipd/index';
import { mergeLocalEditedFields, parseLocalEditedFields } from '../../shared/local-edit-fields';
import {
  IpdServiceError,
  assertZeroPiiPayload,
  buildLockTxOpts,
  isUniqueConstraintError,
  parseJsonObject,
  requireCollection,
  runInTransaction,
  toPlainRow,
} from './ipd-error';
import {
  mapAuditRow,
  mapProjectRow,
  mapWorkflowNodeRow,
  normalizeIpdNodeStatus,
  normalizeProjectCategory,
} from './ipd-mappers';
import {
  PRODUCT_DEV_FLOW_TEMPLATE_KEY,
  canTailorOutNode,
  loadIpdTemplate,
  tailorTemplateNodesForGrade,
} from './pmo-prereview-seed';

export {
  addNodeComment,
  bindNodeDeliverable,
  togglePreReviewItem,
  type AddNodeCommentResult,
  type BindNodeDeliverableResult,
  type TogglePreReviewItemResult,
} from './ipd-node-collab-service';

const ALLOWED_STATUS_TRANSITIONS: Record<IpdNodeStatus, readonly IpdNodeStatus[]> = {
  not_started: ['in_progress', 'blocked', 'skipped'],
  in_progress: ['pre_review', 'done', 'blocked', 'skipped'],
  pre_review: ['done', 'in_progress', 'blocked', 'skipped'],
  blocked: ['in_progress', 'pre_review', 'skipped'],
  done: ['in_progress', 'skipped'],
  skipped: ['not_started', 'in_progress'],
};

const NODE_PRIVILEGED_ROLES: ReadonlySet<string> = new Set([
  'PMO',
  'PDT经理',
  'LPDT',
  'TR评审专家',
  '项目经理',
]);

function assertAuthenticatedNodeUpdater(actor: IpdActor, nodeOwnerRole: string): {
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
  const cleanRoles = new Set<string>(
    [actor.role, ...(actor.authorizedRoles ?? [])]
      .map((r) => r.trim())
      .filter((r) => r && r !== 'root'),
  );
  const allowed = Array.from(cleanRoles).some(
    (r) => (nodeOwnerRole && r === nodeOwnerRole) || NODE_PRIVILEGED_ROLES.has(r),
  );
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
    // Rematching keeps the project source but creates native workflow nodes.
    if (templateKey === PRODUCT_DEV_FLOW_TEMPLATE_KEY && node.source === 'native') return 'native';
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

export interface CreateNativeProjectResult {
  project: IpdProjectRecord;
  nodes: IpdWorkflowNodeRecord[];
  activeNodeCount: number;
  tailoredOutNodeCount: number;
  checklistItemCount: number;
  auditLog: IpdNodeAuditLog;
}

/**
 * Atomically creates a native IPD project, instantiates tailored 6-phase 4-swimlane workflow nodes
 * and PMO Pre-Review checklists, and records the initial immutable audit log.
 */
export async function createNativeProject(
  db: Database,
  rawInput: CreateNativeProjectInput,
  actor: IpdActor,
): Promise<CreateNativeProjectResult> {
  const parsed = CreateNativeProjectInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new IpdServiceError(
      'INVALID_INPUT',
      400,
      `新建原生 IPD 项目参数校验失败：${parsed.error.issues[0]?.message ?? '格式错误'}`,
      { issues: parsed.error.issues },
    );
  }
  const input = parsed.data;
  assertZeroPiiPayload(
    {
      name: input.name,
      lineName: input.lineName,
      planningProductCode: input.planningProductCode,
      lpdtRoleCode: input.lpdtRoleCode,
    },
    '原生项目立项信息',
  );

  const template = await loadIpdTemplate(db, input.templateKey);
  if (!template) {
    throw new IpdServiceError(
      'TEMPLATE_NOT_FOUND',
      404,
      `未找到 IPD 流程模板 ${input.templateKey}`,
      { templateKey: input.templateKey },
    );
  }
  if (!template.isActive) {
    throw new IpdServiceError(
      'TEMPLATE_INACTIVE',
      409,
      `IPD 流程模板 ${input.templateKey} 已停用，禁止基于停用模板新建项目`,
      { templateKey: input.templateKey },
    );
  }

  const workItemId =
    input.workItemId?.trim() || `NAT-${randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase()}`;

  return runInTransaction(db, async (transaction) => {
    const txOpts = { transaction };
    const projCol = requireCollection(db, 'rd_projects');
    const nodeCol = requireCollection(db, 'rd_workflow_nodes');
    const checklistCol = requireCollection(db, 'rd_prereview_checklists');
    const auditCol = requireCollection(db, 'rd_node_audit_logs');

    const existing = await projCol.model.findOne({
      where: { work_item_id: workItemId },
      ...txOpts,
    });
    if (existing) {
      throw new IpdServiceError(
        'PROJECT_ALREADY_EXISTS',
        409,
        `项目编号 ${workItemId} 已存在，请勿重复创建`,
        { workItemId },
      );
    }

    const tailoredNodes = tailorTemplateNodesForGrade(
      template,
      input.grade,
      input.tailoredOutNodeKeys ?? [],
    );

    const deliverablesByStage = new Map<string, number>();
    for (const d of template.deliverables) {
      if (d.isRequired) {
        deliverablesByStage.set(d.stage, (deliverablesByStage.get(d.stage) ?? 0) + 1);
      }
    }

    const activeDeliverablesTotal = tailoredNodes
      .filter((n) => !n.isTailoredOut && n.preReviewStage)
      .reduce((sum, n) => sum + (deliverablesByStage.get(n.preReviewStage!) ?? 0), 0);

    const nowDate = new Date();
    const isKeyProject = input.isKeyProject ?? (input.grade === 'S');
    const projectCategory = input.projectCategory ?? '进行中';
    let createdProj: unknown;
    try {
      createdProj = await projCol.model.create(
        {
          work_item_id: workItemId,
          name: input.name,
          line_name: input.lineName,
          template_key: template.templateKey,
          template_name: template.name,
          source: 'native',
          grade: input.grade,
          planning_product_code: input.planningProductCode ?? null,
          lpdt_role_code: input.lpdtRoleCode ?? 'PDT经理',
          stage: template.phases[0]?.label ?? '立项',
          status: 'open',
          project_category: projectCategory,
          is_key_project: isKeyProject,
          is_test: false,
          planned_release_date: input.plannedReleaseDate ?? null,
          overdue_days: 0,
          missing_deliverables_count: activeDeliverablesTotal,
          data_source: 'native',
          lock_version: 1,
          synced_at: nowDate,
          raw_json: {
            owner_user_id: actor.userId,
            templateKey: template.templateKey,
            templateVersion: template.version,
            grade: input.grade,
            isKeyProject,
            projectCategory,
            phases: template.phases,
            lanes: template.lanes,
          },
        },
        txOpts,
      );
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new IpdServiceError(
          'PROJECT_ALREADY_EXISTS',
          409,
          `项目编号 ${workItemId} 并发重复创建冲突`,
          { workItemId },
        );
      }
      throw err;
    }

    let startedFirst = false;
    const nodePayloads = tailoredNodes.map((n) => {
      const isInitialActive = !n.isTailoredOut && !startedFirst;
      if (isInitialActive) startedFirst = true;
      const reqTotal = n.preReviewStage ? (deliverablesByStage.get(n.preReviewStage) ?? 0) : 0;
      return {
        project_work_item_id: workItemId,
        node_key: n.nodeKey,
        stage_key: n.phaseKey,
        stage_label: n.phaseLabel,
        lane_key: n.laneKey,
        node_type: n.nodeType,
        name: n.name,
        code: n.code,
        status: isInitialActive ? 'in_progress' : 'not_started',
        source: 'native',
        owner_role: n.ownerRole,
        owner_name: n.ownerRole,
        is_tailored_out: n.isTailoredOut,
        planned_start: null,
        planned_end: null,
        actual_start: isInitialActive ? nowDate.toISOString().slice(0, 10) : null,
        actual_end: null,
        delay_days: 0,
        progress_done: 0,
        progress_total: reqTotal,
        lock_version: 1,
        parent_node_key: n.parentNodeKey ?? null,
        is_summary: Boolean(n.isSummary),
        plan_level: n.planLevel ?? null,
        archived: false,
        legacy_snapshot_id: null,
        raw_json: {
          order: n.order,
          mandatoryGrades: n.mandatoryGrades,
          preReviewStage: n.preReviewStage ?? null,
          autoRules: n.autoRules ?? [],
          predecessors: n.predecessors,
          successors: n.successors,
          foolproofTip: n.foolproofTip ?? null,
          parentNodeKey: n.parentNodeKey ?? null,
          isSummary: Boolean(n.isSummary),
          planLevel: n.planLevel ?? null,
          wbsLevel: n.wbsLevel ?? null,
          isCritical: Boolean(n.isCritical),
          reviewType: n.reviewType ?? null,
          durationDays: n.durationDays ?? null,
          deliverables: n.deliverables ?? [],
        },
      };
    });

    const createdNodes = await nodeCol.model.bulkCreate(nodePayloads, txOpts);
    const summaryUpdates = await recomputeSummaryParentProgress(db, workItemId, txOpts);
    const summaryMap = new Map(summaryUpdates.map((u) => [u.nodeKey, u]));

    const criteriaByStage = new Map<string, typeof template.criteria>();
    for (const c of template.criteria) {
      const list = criteriaByStage.get(c.stage) ?? [];
      list.push(c);
      criteriaByStage.set(c.stage, list);
    }

    const checklistPayloads: Array<Record<string, unknown>> = [];
    for (const n of tailoredNodes) {
      if (n.isTailoredOut || !n.preReviewStage) continue;
      const stageCriteria = criteriaByStage.get(n.preReviewStage) ?? [];
      for (const crit of stageCriteria) {
        checklistPayloads.push({
          project_work_item_id: workItemId,
          node_key: n.nodeKey,
          item_key: crit.itemKey,
          stage: crit.stage,
          sort_order: crit.sortOrder,
          title: crit.title,
          is_veto: crit.isVeto,
          check_mode: crit.checkMode,
          auto_rule: crit.autoRule ?? null,
          cross_stage_ref: crit.crossStageRef ?? null,
          related_docs_json: crit.relatedDocs,
          criteria_prompt: crit.criteriaPrompt,
          verdict: 'pending',
          is_checked: false,
          checked_by_role: null,
          checked_by_user_id: null,
          checked_at: null,
          evidence_note: null,
        });
      }
    }

    if (checklistPayloads.length > 0) {
      await checklistCol.model.bulkCreate(checklistPayloads, txOpts);
    }

    const activeNodeCount = tailoredNodes.filter((n) => !n.isTailoredOut).length;
    const tailoredOutNodeCount = tailoredNodes.length - activeNodeCount;

    const createdAudit = await auditCol.model.create(
      {
        project_work_item_id: workItemId,
        node_key: '__project__',
        action: 'project_created',
        actor_user_id: actor.userId,
        actor_role: actor.role,
        source_channel: 'workbench',
        before_json: null,
        after_json: {
          workItemId,
          name: input.name,
          grade: input.grade,
          isKeyProject,
          projectCategory,
          templateKey: template.templateKey,
          activeNodeCount,
          tailoredOutNodeCount,
          checklistItemCount: checklistPayloads.length,
        },
        idempotency_key: null,
      },
      txOpts,
    );

    return {
      project: mapProjectRow(toPlainRow(createdProj)),
      nodes: createdNodes.map((r) => {
        const mapped = mapWorkflowNodeRow(toPlainRow(r));
        const su = summaryMap.get(mapped.nodeKey);
        return su
          ? { ...mapped, status: su.status, progressDone: su.progressDone, progressTotal: su.progressTotal }
          : mapped;
      }),
      activeNodeCount,
      tailoredOutNodeCount,
      checklistItemCount: checklistPayloads.length,
      auditLog: mapAuditRow(toPlainRow(createdAudit)),
    };
  });
}

export interface UpdateIpdProjectResult {
  project: IpdProjectRecord;
  auditLog: IpdNodeAuditLog;
  changedFields: string[];
}

/**
 * Updates core project metadata on BOTH native and Feishu-synced (`meegle`) projects
 * with strict Zod allowlist, Zero-PII check, row-level LOCK.UPDATE + optimistic CAS
 * (`expectedLockVersion`), immutable audit logging in the same transaction, and
 * `local_edited_fields` tracking + `raw_json` mirroring for synced projects so
 * inbound Meegle syncs preserve every locally edited column.
 */
export async function updateIpdProject(
  db: Database,
  rawInput: UpdateIpdProjectInput,
  actor: IpdActor & { sourceChannel?: 'mcp' | 'workbench' },
  nowMs = Date.now(),
): Promise<UpdateIpdProjectResult> {
  const parsed = UpdateIpdProjectInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new IpdServiceError(
      'INVALID_INPUT',
      400,
      `更新研发项目参数校验失败：${parsed.error.issues[0]?.message ?? '格式错误'}`,
      { issues: parsed.error.issues },
    );
  }
  const input = parsed.data;
  await projectScope(db)?.requireProject(input.projectId);
  const actorUserId = typeof actor.userId === 'string' ? actor.userId.trim() : '';
  if (!actorUserId) {
    throw new IpdServiceError(
      'ACTOR_UNAUTHENTICATED',
      403,
      '更新研发项目需要有效的已认证内部用户标识（userId 不可为空）',
    );
  }

  assertZeroPiiPayload(
    {
      name: input.name,
      stage: input.stage,
      lineName: input.lineName,
      lpdtRoleCode: input.lpdtRoleCode,
      planningProductCode: input.planningProductCode,
      weekly: input.weekly,
    },
    '研发项目更新内容',
  );

  return runInTransaction(db, async (transaction) => {
    const txOpts = { transaction };
    const lockOpts = buildLockTxOpts(transaction);
    const projCol = requireCollection(db, 'rd_projects');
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
    const existing = toPlainRow(projRow);

    const currentLockVersion = Number(existing.lock_version ?? 1);
    if (currentLockVersion !== input.expectedLockVersion) {
      throw new IpdServiceError(
        'VERSION_CONFLICT',
        409,
        `项目 ${input.projectId} 已被其他成员更新（期望 v${input.expectedLockVersion}，当前 v${currentLockVersion}），请刷新后重试`,
        {
          projectId: input.projectId,
          expectedLockVersion: input.expectedLockVersion,
          actualLockVersion: currentLockVersion,
        },
      );
    }

    const patch: Record<string, unknown> = {};
    const beforeSnapshot: Record<string, unknown> = {};
    const afterSnapshot: Record<string, unknown> = {};
    const isSynced = String(existing.source ?? 'meegle') !== 'native' && existing.data_source !== 'native';
    const changedFields: string[] = [];

    const applyField = (col: string, nextVal: unknown, currentVal: unknown) => {
      if (nextVal === undefined) return;
      const curNorm = currentVal === undefined ? null : currentVal;
      // Pinning the upstream value is itself a change, even when the dates coincide.
      const pinDate = col === 'planned_release_date' && isSynced && nextVal !== null
        && !parseLocalEditedFields(existing.local_edited_fields).has(col);
      if (nextVal === curNorm && !pinDate) return;
      patch[col] = nextVal;
      beforeSnapshot[col] = curNorm;
      afterSnapshot[col] = nextVal;
      changedFields.push(col);
    };

    for (const { key, column } of weeklyFields) {
      applyField(column, input.weekly?.[key], existing[column]);
    }
    applyField('name', input.name, existing.name ?? '');
    applyField('stage', input.stage, existing.stage ?? '');
    applyField('status', input.status, existing.status ?? 'open');
    applyField('line_name', input.lineName, existing.line_name ?? '');
    applyField(
      'planned_release_date',
      input.plannedReleaseDate,
      existing.planned_release_date ?? null,
    );
    applyField('pvt_date', input.pvtDate, existing.pvt_date ?? null);
    applyField('lpdt_role_code', input.lpdtRoleCode, existing.lpdt_role_code ?? null);
    if (input.projectMembers && JSON.stringify(input.projectMembers) !== JSON.stringify(existing.project_members ?? [])) {
      applyField('project_members', input.projectMembers, existing.project_members ?? []);
    }
    applyField('is_key_project', input.isKeyProject, Boolean(existing.is_key_project));
    const rawJson = parseJsonObject<Record<string, any>>(existing.raw_json) ?? {};
    const currentCategory = normalizeProjectCategory(
      (typeof existing.project_category === 'string' && existing.project_category.trim()) ||
        rawJson.project?.category,
      existing.status,
      rawJson.project?.fin,
    );
    applyField('project_category', input.projectCategory, currentCategory);
    applyField('grade', input.grade, existing.grade ?? 'A');
    applyField(
      'planning_product_code',
      input.planningProductCode,
      existing.planning_product_code ?? null,
    );

    if (changedFields.length === 0) {
      throw new IpdServiceError('NO_CHANGES', 400, '未检测到任何字段变更');
    }

    const nowDate = new Date(nowMs);
    if (isSynced) {
      patch.local_edited_fields = mergeLocalEditedFields(existing.local_edited_fields, changedFields);
      patch.local_edited_at = nowDate;
      patch.local_edited_by = actorUserId;
    }

    // Mirror edited metadata into raw_json.project & raw_json.roadmap so snapshot projection stays 100% consistent
    let rawJsonTouched = false;
    const nextRawJson: Record<string, any> = { ...rawJson };
    if (rawJson.project && typeof rawJson.project === 'object') {
      const nextProj = { ...rawJson.project };
      if ('project_members' in patch) nextProj.projectMembers = patch.project_members;
      if ('name' in patch) nextProj.n = patch.name;
      if ('stage' in patch) nextProj.st = patch.stage;
      if ('status' in patch) nextProj.fin = patch.status === 'done' || patch.status === 'archived' ? 1 : 0;
      if ('line_name' in patch) nextProj.ln = patch.line_name;
      if ('is_key_project' in patch) nextProj.lv = patch.is_key_project ? '公司级' : '部门级';
      if ('project_category' in patch) nextProj.category = patch.project_category;
      if ('planned_release_date' in patch) nextProj.rel = patch.planned_release_date;
      if ('lpdt_role_code' in patch) nextProj.lpdtRoleCode = patch.lpdt_role_code;
      nextRawJson.project = nextProj;
      rawJsonTouched = true;
    }
    if (rawJson.roadmap && typeof rawJson.roadmap === 'object') {
      const nextRm = { ...rawJson.roadmap };
      if ('name' in patch) nextRm.n = patch.name;
      if ('stage' in patch) nextRm.st = patch.stage;
      if ('line_name' in patch) nextRm.ln = patch.line_name;
      if ('is_key_project' in patch) nextRm.lv = patch.is_key_project ? '公司级' : '部门级';
      if ('planned_release_date' in patch) nextRm.rel = patch.planned_release_date;
      if ('pvt_date' in patch) nextRm.pvt = patch.pvt_date;
      if ('lpdt_role_code' in patch) nextRm.owner = patch.lpdt_role_code ?? undefined;
      nextRawJson.roadmap = nextRm;
      rawJsonTouched = true;
    }
    if (rawJsonTouched) {
      patch.raw_json = nextRawJson;
    }

    const nextLockVersion = currentLockVersion + 1;
    patch.lock_version = nextLockVersion;

    const updateRes = await projCol.model.update(patch, {
      where: {
        work_item_id: input.projectId,
        lock_version: currentLockVersion,
      },
      ...txOpts,
    });
    const affected = Array.isArray(updateRes) ? Number(updateRes[0] ?? 0) : Number(updateRes ?? 0);
    if (affected !== 1) {
      throw new IpdServiceError(
        'VERSION_CONFLICT',
        409,
        `项目 ${input.projectId} 已被其他会话并发更新，请刷新后重试`,
        {
          projectId: input.projectId,
          expectedLockVersion: input.expectedLockVersion,
        },
      );
    }

    const createdAudit = await auditCol.model.create(
      {
        project_work_item_id: input.projectId,
        node_key: '__project__',
        action: 'project_updated',
        actor_user_id: actorUserId,
        actor_role: actor.role,
        source_channel: channelOf(actor),
        before_json: { ...beforeSnapshot, lock_version: currentLockVersion },
        after_json: {
          ...afterSnapshot,
          lock_version: nextLockVersion,
          changedFields,
          ...(isSynced ? { localEditedFields: patch.local_edited_fields } : {}),
        },
        idempotency_key: null,
      },
      txOpts,
    );

    if (weeklyColumns.some(column => column in patch)) {
      await captureWeekly(db, transaction, input.projectId, nowDate);
    }
    if (isSynced) await enqueueEdits(db, transaction, actor, [{ kind: 'project', row: existing, patch }]);
    const refreshed = await projCol.model.findOne({
      where: { work_item_id: input.projectId },
      ...txOpts,
    });

    return {
      project: mapProjectRow(refreshed ? toPlainRow(refreshed) : { ...existing, ...patch }),
      auditLog: mapAuditRow(toPlainRow(createdAudit)),
      changedFields,
    };
  });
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
    // Only the named HTTP action passes the active role intersected with host membership.
    // MCP and callback callers retain their native-only permissions.
    if (synced) {
      if (!actor.userId || !identifier.safeParse(actor.userId).success ||
          !WORKBENCH_WRITE_ALLOWED_ROLES.some(role => role === verifiedWriteRole)) {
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
      : assertAuthenticatedNodeUpdater(actor, String(node.owner_role ?? ''));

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

    const nodeType: 'gate' | 'activity' = node.node_type === 'gate' ? 'gate' : 'activity';
    const currentStatus = normalizeIpdNodeStatus(node.status);

    if (Boolean(node.is_tailored_out) && input.isTailoredOut !== false && input.status !== undefined) {
      throw new IpdServiceError(
        'NODE_TAILORED_OUT',
        409,
        `节点 ${input.nodeKey} 已被当前项目等级裁剪跳过，如需恢复执行请先取消裁剪`,
        { projectId: input.projectId, nodeKey: input.nodeKey },
      );
    }

    if (input.status !== undefined) {
      validateNodeStatusTransition(currentStatus, input.status, nodeType);
    }

    // [P2-4] Reopening an already-done gate is restricted strictly to TR approver roles
    const isReopeningDoneGate =
      nodeType === 'gate' && currentStatus === 'done' && input.status === 'in_progress';
    if (isReopeningDoneGate) {
      const canReopen = Array.from(cleanRoles).some((r) => NODE_PRIVILEGED_ROLES.has(r));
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

    const nextLockVersion = currentLockVersion + 1;
    const patch: Record<string, unknown> = {
      lock_version: nextLockVersion,
    };
    if (input.status !== undefined) patch.status = input.status;
    if (input.ownerRole !== undefined) {
      patch.owner_role = input.ownerRole;
      patch.owner_name = input.ownerRole;
    }
    if (input.plannedStart !== undefined) patch.planned_start = input.plannedStart;
    if (input.plannedEnd !== undefined) patch.planned_end = input.plannedEnd;
    if (input.actualStart !== undefined) patch.actual_start = input.actualStart;
    if (input.actualEnd !== undefined) patch.actual_end = input.actualEnd;
    if (input.isTailoredOut !== undefined) patch.is_tailored_out = input.isTailoredOut;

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
