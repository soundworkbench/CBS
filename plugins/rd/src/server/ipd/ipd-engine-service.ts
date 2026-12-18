import { optionCode, optionGuard } from '../admin-config/runtime';
import { projectScope } from '../project-scope';
import { weeklyFields } from '../../shared/weekly';
import { captureWeekly, weeklyColumns } from '../weekly';
import { channelOf, enqueueEdits } from '../meegle-writeback/enqueue';
import { randomUUID } from 'node:crypto';
import type { Database } from '@nocobase/database';
import {
  CreateNativeProjectInputSchema,
  UpdateIpdProjectInputSchema,
  type CreateNativeProjectInput,
  type IpdActor,
  type IpdNodeAuditLog,
  type IpdProjectRecord,
  type IpdWorkflowNodeRecord,
  type UpdateIpdProjectInput,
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
import { mapAuditRow, mapProjectRow, mapWorkflowNodeRow, normalizeProjectCategory } from './ipd-mappers';
import { loadIpdTemplate, tailorTemplateNodesForGrade } from './pmo-prereview-seed';

import { recomputeSummaryParentProgress } from './workflow-node-service';
export * from './workflow-node-service';

export {
  addNodeComment,
  bindNodeDeliverable,
  togglePreReviewItem,
  type AddNodeCommentResult,
  type BindNodeDeliverableResult,
  type TogglePreReviewItemResult,
} from './ipd-node-collab-service';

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
  const parsed = CreateNativeProjectInputSchema.extend({
    projectCategory: CreateNativeProjectInputSchema.shape.projectCategory.or(optionCode),
  }).safeParse(rawInput);
  if (!parsed.success) {
    throw new IpdServiceError(
      'INVALID_INPUT',
      400,
      `新建原生 IPD 项目参数校验失败：${parsed.error.issues[0]?.message ?? '格式错误'}`,
      { issues: parsed.error.issues },
    );
  }
  const input = parsed.data;
  (await optionGuard(db, 'project_category', input.projectCategory ?? '进行中'))();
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
  const parsed = UpdateIpdProjectInputSchema.extend({
    projectCategory: UpdateIpdProjectInputSchema.shape.projectCategory.or(optionCode),
  }).safeParse(rawInput);
  if (!parsed.success) {
    throw new IpdServiceError(
      'INVALID_INPUT',
      400,
      `更新研发项目参数校验失败：${parsed.error.issues[0]?.message ?? '格式错误'}`,
      { issues: parsed.error.issues },
    );
  }
  const input = parsed.data;
  const checkCategory = await optionGuard(db, 'project_category', input.projectCategory);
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
    checkCategory(currentCategory);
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
