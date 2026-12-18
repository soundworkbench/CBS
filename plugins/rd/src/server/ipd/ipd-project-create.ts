import { templateNodeRow } from './ipd-template-node';
import { randomUUID } from 'node:crypto';
import type { Database } from '@nocobase/database';
import {
  CreateNativeProjectInputSchema, type CreateNativeProjectInput, type IpdActor, type IpdNodeAuditLog,
  type IpdNodeStatus, type IpdProjectRecord, type IpdWorkflowNodeRecord,
} from '../../shared/ipd/index';
import {
  IpdServiceError, assertZeroPiiPayload, isUniqueConstraintError, parseJsonObject,
  requireCollection, runInTransaction, toPlainRow,
} from './ipd-error';
import { mapAuditRow, mapProjectRow, mapWorkflowNodeRow, normalizeIpdNodeStatus } from './ipd-mappers';
import { loadIpdTemplate, tailorTemplateNodesForGrade } from './pmo-prereview-seed';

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
 * Atomically creates a native IPD project, instantiates tailored workflow nodes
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
      return templateNodeRow(workItemId, n, isInitialActive ? 'in_progress' : 'not_started',
        nowDate.toISOString().slice(0, 10), { tailoredOut: n.isTailoredOut, required: reqTotal });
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
