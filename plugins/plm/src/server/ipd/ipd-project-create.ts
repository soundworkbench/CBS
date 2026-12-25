import { catalogKey, STANDARD_IPD_TEMPLATE_KEY } from '../../shared/ipd/templateCatalog';
import { PROJECT_MILESTONES } from '../../shared/ipd/projectMilestones';
import { optionCode, optionGuard } from '../admin-config/runtime';
import { projectScope } from '../project-scope';
import { recomputeSummaryParentProgress } from './workflow-node-service';
import { templateOutputs } from './node-deliverables';
import { indexTemplateCriteria } from './node-criteria';
import { templateNodeRow } from './ipd-template-node';
import { randomUUID } from 'node:crypto';
import type { Database } from '@nocobase/database';
import {
  CreateNativeProjectInputSchema, type CreateNativeProjectInput, type IpdActor, type IpdNodeAuditLog,
  type IpdProjectRecord, type IpdWorkflowNodeRecord,
} from '../../shared/ipd/index';
import {
  IpdServiceError, assertZeroPiiPayload, isUniqueConstraintError,
  requireCollection, runInTransaction, toPlainRow,
} from './ipd-error';
import { mapAuditRow, mapProjectRow, mapWorkflowNodeRow } from './ipd-mappers';
import { loadIpdTemplate, tailorTemplateNodesForGrade } from './pmo-prereview-seed';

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

  const result = await runInTransaction(db, async (transaction) => {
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

    const outputs = tailoredNodes.map(n => templateOutputs(template, n));
    const milestoneEnds = new Map(Object.entries(input.milestonePlannedEnds ?? {}));
    const active = tailoredNodes.filter(n => !n.isTailoredOut && !n.isSummary);
    const byKey = new Map(active.map(node => [node.nodeKey, node]));
    const lastPhase = template.phases.at(-1)?.key;
    let releaseDate: string | undefined;
    for (const key of milestoneEnds.keys()) {
      const node = byKey.get(key);
      // The legacy seven-phase wizard can submit the standard six dates even though its gate IDs differ.
      if (!node && catalogKey(template.templateKey) === STANDARD_IPD_TEMPLATE_KEY && Object.hasOwn(PROJECT_MILESTONES, key)) {
        milestoneEnds.delete(key);
        continue;
      }
      if (!node || (node.nodeType !== 'gate' && active.some(n => n.phaseKey === node.phaseKey && n.order > node.order))) {
        throw new IpdServiceError('INVALID_INPUT', 400, '里程碑须为当前模板的有效评审或阶段末节点');
      }
    }
    for (const node of active) {
      if (node.phaseKey === lastPhase && milestoneEnds.has(node.nodeKey)) releaseDate = milestoneEnds.get(node.nodeKey);
    }
    const activeDeliverablesTotal = tailoredNodes.reduce(
      (sum, n, i) => sum + (n.isTailoredOut ? 0 : outputs[i].deliverables.length - outputs[i].optionalDeliverables.length), 0,
    );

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
          created_by_user_id: actor.userId,
          grade: input.grade,
          planning_product_code: input.planningProductCode ?? null,
          lpdt_role_code: input.lpdtRoleCode ?? 'PDT经理',
          stage: template.phases[0]?.label ?? '立项',
          status: 'open',
          project_category: projectCategory,
          is_key_project: isKeyProject,
          is_test: false,
          planned_release_date: input.plannedReleaseDate ?? releaseDate ?? null,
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
    const nodePayloads = tailoredNodes.map((n, i) => {
      const isInitialActive = !n.isTailoredOut && !n.isSummary && !startedFirst;
      if (isInitialActive) startedFirst = true;
      return templateNodeRow(workItemId, n, isInitialActive ? 'in_progress' : 'not_started',
        nowDate.toISOString().slice(0, 10), {
          tailoredOut: n.isTailoredOut, ...outputs[i], plannedEnd: milestoneEnds.get(n.nodeKey),
        });
    });

    const createdNodes = await nodeCol.model.bulkCreate(nodePayloads, txOpts);
    const summaryUpdates = await recomputeSummaryParentProgress(db, workItemId, txOpts);
    const summaryMap = new Map(summaryUpdates.map((u) => [u.nodeKey, u]));

    const criteriaForNode = indexTemplateCriteria(template.criteria);
    const checklistPayloads: Array<Record<string, unknown>> = [];
    for (const n of tailoredNodes) {
      if (n.isTailoredOut) continue;
      for (const crit of criteriaForNode(n)) {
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
  // A concurrent request may have cached the creator's pre-commit project list.
  projectScope(db)?.expireViewerMembership();
  return result;
}
