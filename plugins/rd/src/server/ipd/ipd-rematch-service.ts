import { randomUUID } from 'node:crypto';
import type { Database } from '@nocobase/database';
import {
  PRODUCT_DEV_FLOW_TEMPLATE_KEY,
  RematchProjectsInputSchema,
  RollbackProjectRematchInputSchema,
  type IpdActor,
  type IpdNodeStatus,
  type IpdPhaseKey,
  type IpdTemplate,
  type IpdTemplateNode,
  type RematchProjectsInput,
  type RollbackProjectRematchInput,
} from '../../shared/ipd/index';
import { ACCESS_CONTROL_ADMIN_ROLES } from '../access-control/errors';
import {
  buildLockTxOpts,
  IpdServiceError,
  parseJsonObject,
  requireCollection,
  runInTransaction,
  toPlainRow,
} from './ipd-error';
import { recomputeSummaryParentProgress } from './ipd-engine-service';
import { loadIpdTemplate } from './pmo-prereview-seed';

const PHASE_ORDER: Record<IpdPhaseKey, number> = {
  charter: 1,
  concept: 2,
  plan: 3,
  develop: 4,
  verify: 5,
  pilot: 6, // PVT maps to the first half of release in the six-stage flow.
  release: 6,
};

export interface BusinessDataRowCounts {
  tasks: number;
  requirements: number;
  issues: number;
  risks: number;
  reviews: number;
  timesheets: number;
  bomAndFiles: number;
  weeklySnapshots: number;
}

export interface LegacyStageMappingOutcome {
  legacyStage: string;
  isClosed: boolean;
  targetPhaseKey: IpdPhaseKey;
  targetStageLabel: string;
  mappingRule:
    | 'charter_to_stage1'
    | 'concept_to_stage2'
    | 'plan_to_stage3'
    | 'develop_to_stage4'
    | 'verify_to_stage5'
    | 'pvt_to_stage6_front_half'
    | 'mp_open_to_stage6_back_half'
    | 'mp_closed_all_done';
  activeNodeRange: string;
}

export interface ProjectRematchItemResult {
  projectId: string;
  projectName: string;
  previousTemplateKey: string;
  targetTemplateKey: string;
  mapping: LegacyStageMappingOutcome;
  legacySnapshotId: string;
  legacyNodesArchived: number;
  newNodesCreated: number;
  doneNodesCount: number;
  activeNodesCount: number;
  notStartedNodesCount: number;
  businessCountsBefore: BusinessDataRowCounts;
  businessCountsAfter: BusinessDataRowCounts;
  businessDataIntact: boolean;
}

export interface RematchProjectsResult {
  dryRun: boolean;
  targetTemplateKey: string;
  processedCount: number;
  items: ProjectRematchItemResult[];
}

export interface RollbackProjectRematchResult {
  dryRun: boolean;
  projectId: string;
  legacySnapshotId: string;
  restoredTemplateKey: string;
  restoredStage: string;
  restoredLegacyNodes: number;
  archivedRematchedNodes: number;
  businessCountsBefore: BusinessDataRowCounts;
  businessCountsAfter: BusinessDataRowCounts;
  businessDataIntact: boolean;
}

export interface BatchRollbackProjectRematchResult {
  dryRun: boolean;
  processedCount: number;
  items: RollbackProjectRematchResult[];
}

interface RollbackMetadata {
  legacySnapshotId: string;
  rematchedAt: string;
  previousTemplateKey: string;
  previousTemplateName: string;
  previousStage: string;
  previousStatus: string;
  previousFlow?: {
    templateVersion?: unknown;
    phases?: unknown;
    lanes?: unknown;
    workflowMeta?: unknown;
  };
  targetTemplateKey: string;
  legacyArchivedCount: number;
  newNodesCreated: number;
  businessCountsBefore: BusinessDataRowCounts;
}

function assertRematchAdmin(actor: IpdActor): { userId: string; role: string } {
  const userId = typeof actor.userId === 'string' ? actor.userId.trim() : '';
  if (!userId) {
    throw new IpdServiceError(
      'ACTOR_UNAUTHENTICATED',
      403,
      '存量项目模板重匹配需要有效的已认证管理员标识',
    );
  }
  if (!ACCESS_CONTROL_ADMIN_ROLES.some(role => role === actor.role)) {
    throw new IpdServiceError(
      'ACTOR_UNAUTHORIZED',
      403,
      `角色「${actor.role}」无权执行存量项目模板重匹配操作`,
      { actorRole: actor.role },
    );
  }
  return { userId, role: actor.role };
}

export function resolveLegacyStageMapping(
  rawStage: unknown,
  rawStatus?: unknown,
  rawCategory?: unknown,
): LegacyStageMappingOutcome {
  const text = String(rawStage ?? '').trim();
  const isClosed =
    rawStatus === 'done' ||
    rawStatus === 'archived' ||
    String(rawCategory ?? '').trim() === '已结项';

  if (isClosed) {
    return {
      legacyStage: text || '发布MP',
      isClosed: true,
      targetPhaseKey: 'release',
      targetStageLabel: '发布',
      mappingRule: 'mp_closed_all_done',
      activeNodeRange: 'all_done',
    };
  }
  if (/\b(?:pvt|pilot)\b|试产|小批/i.test(text)) {
    return {
      legacyStage: text,
      isClosed: false,
      targetPhaseKey: 'release',
      targetStageLabel: '发布',
      mappingRule: 'pvt_to_stage6_front_half',
      activeNodeRange: '6.1-6.9',
    };
  }
  if (/\b(?:mp|ga)\b|发布|上市|量产|结项/i.test(text)) {
    return {
      legacyStage: text,
      isClosed: false,
      targetPhaseKey: 'release',
      targetStageLabel: '发布',
      mappingRule: 'mp_open_to_stage6_back_half',
      activeNodeRange: '6.10-6.15',
    };
  }
  if (/\bdvt\b|验证|测试/i.test(text)) {
    return {
      legacyStage: text,
      isClosed: false,
      targetPhaseKey: 'verify',
      targetStageLabel: '验证',
      mappingRule: 'verify_to_stage5',
      activeNodeRange: '5.x',
    };
  }
  if (/\bevt\b|开发|研制|设计/i.test(text)) {
    return {
      legacyStage: text,
      isClosed: false,
      targetPhaseKey: 'develop',
      targetStageLabel: '开发',
      mappingRule: 'develop_to_stage4',
      activeNodeRange: '4.x',
    };
  }
  if (/计划|规划/i.test(text)) {
    return {
      legacyStage: text,
      isClosed: false,
      targetPhaseKey: 'plan',
      targetStageLabel: '计划',
      mappingRule: 'plan_to_stage3',
      activeNodeRange: '3.x',
    };
  }
  if (/概念|需求/i.test(text)) {
    return {
      legacyStage: text,
      isClosed: false,
      targetPhaseKey: 'concept',
      targetStageLabel: '概念',
      mappingRule: 'concept_to_stage2',
      activeNodeRange: '2.x',
    };
  }
  return {
    legacyStage: text || '立项',
    isClosed: false,
    targetPhaseKey: 'charter',
    targetStageLabel: '立项',
    mappingRule: 'charter_to_stage1',
    activeNodeRange: '1.x',
  };
}

function getStage6MinorIndex(code: string): number {
  const parts = code.split('.');
  if (parts[0] !== '6' || parts.length < 2) return 0;
  const minor = Number(parts[1]);
  return Number.isFinite(minor) ? minor : 0;
}

export function deriveRematchedNodeStatus(
  node: IpdTemplateNode,
  mapping: LegacyStageMappingOutcome,
  firstActiveTracker: { activated: boolean },
): IpdNodeStatus {
  if (mapping.mappingRule === 'mp_closed_all_done') {
    return 'done';
  }

  const nodePhaseOrd = PHASE_ORDER[node.phaseKey] ?? 1;
  const targetPhaseOrd = PHASE_ORDER[mapping.targetPhaseKey] ?? 1;

  if (nodePhaseOrd < targetPhaseOrd) {
    return 'done';
  }
  if (nodePhaseOrd > targetPhaseOrd) {
    return 'not_started';
  }

  // Same phase as targetPhaseKey
  if (mapping.mappingRule === 'pvt_to_stage6_front_half') {
    const minor = getStage6MinorIndex(node.code);
    if (minor >= 1 && minor <= 9) {
      if (!node.isSummary && !firstActiveTracker.activated) {
        firstActiveTracker.activated = true;
        return 'in_progress';
      }
      return 'not_started';
    }
    return 'not_started';
  }

  if (mapping.mappingRule === 'mp_open_to_stage6_back_half') {
    const minor = getStage6MinorIndex(node.code);
    if (minor >= 1 && minor <= 9) {
      return 'done';
    }
    if (minor >= 10 && minor <= 15) {
      if (!node.isSummary && !firstActiveTracker.activated) {
        firstActiveTracker.activated = true;
        return 'in_progress';
      }
      return 'not_started';
    }
    return 'not_started';
  }

  // Standard stages 1..5
  if (!node.isSummary && !firstActiveTracker.activated) {
    firstActiveTracker.activated = true;
    return 'in_progress';
  }
  return 'not_started';
}

async function countCollectionRows(
  db: Database,
  collectionName: string,
  where: Record<string, unknown>,
  txOpts: { transaction?: unknown },
): Promise<number> {
  const col = db.getCollection(collectionName);
  if (!col?.model) return 0;
  try {
    if (typeof col.model.count === 'function') {
      return Number(await col.model.count({ where, ...txOpts }));
    }
    const rows = await col.model.findAll({ where, ...txOpts });
    return Array.isArray(rows) ? rows.length : 0;
  } catch {
    return 0;
  }
}

async function countWeeklySnapshots(
  db: Database,
  projectId: string,
  txOpts: { transaction?: unknown },
): Promise<number> {
  const col = db.getCollection('rd_project_weekly_snapshots');
  if (col?.model) {
    return countCollectionRows(db, 'rd_project_weekly_snapshots', { project_id: projectId }, txOpts);
  }
  if (db.sequelize && typeof db.sequelize.query === 'function') {
    try {
      const [rows] = await db.sequelize.query(
        `SELECT COUNT(*)::int AS cnt FROM rd_project_weekly_snapshots WHERE project_id = $1`,
        { bind: [projectId], ...(txOpts.transaction ? { transaction: txOpts.transaction as any } : {}) },
      );
      const first = Array.isArray(rows) ? (rows[0] as Record<string, unknown> | undefined) : undefined;
      return Number(first?.cnt ?? 0);
    } catch {
      return 0;
    }
  }
  return 0;
}

export async function collectProjectBusinessDataCounts(
  db: Database,
  projectId: string,
  planningProductCode: string | null,
  txOpts: { transaction?: unknown } = {},
): Promise<BusinessDataRowCounts> {
  const [tasks, requirements, issues, risks, reviews, timesheets, links, baselines, files, weeklySnapshots] =
    await Promise.all([
      countCollectionRows(db, 'rd_ipd_tasks', { project_id: projectId }, txOpts),
      countCollectionRows(db, 'rd_ipd_requirements', { project_id: projectId }, txOpts),
      countCollectionRows(db, 'rd_ipd_issues', { project_id: projectId }, txOpts),
      countCollectionRows(db, 'rd_ipd_risks', { project_id: projectId }, txOpts),
      countCollectionRows(db, 'rd_prereview_runs', { project_work_item_id: projectId }, txOpts),
      countCollectionRows(db, 'rd_ipd_timesheets', { project_id: projectId }, txOpts),
      countCollectionRows(db, 'rd_product_project_links', { project_work_item_id: projectId }, txOpts),
      planningProductCode
        ? countCollectionRows(db, 'rd_plm_bom_baselines', { product_id: planningProductCode }, txOpts)
        : Promise.resolve(0),
      planningProductCode
        ? countCollectionRows(db, 'rd_plm_files', { sap_code: planningProductCode }, txOpts)
        : Promise.resolve(0),
      countWeeklySnapshots(db, projectId, txOpts),
    ]);

  return {
    tasks,
    requirements,
    issues,
    risks,
    reviews,
    timesheets,
    bomAndFiles: links + baselines + files,
    weeklySnapshots,
  };
}

function countsEqual(a: BusinessDataRowCounts, b: BusinessDataRowCounts): boolean {
  return (
    a.tasks === b.tasks &&
    a.requirements === b.requirements &&
    a.issues === b.issues &&
    a.risks === b.risks &&
    a.reviews === b.reviews &&
    a.timesheets === b.timesheets &&
    a.bomAndFiles === b.bomAndFiles &&
    a.weeklySnapshots === b.weeklySnapshots
  );
}

/**
 * Parameterized, admin-controlled legacy project template rematch service.
 * - Defaults to `dryRun: true` (zero mutations) and requires an explicit `projectIds` allowlist.
 * - Soft-archives legacy workflow nodes (`archived = true`, `legacy_snapshot_id`), NEVER executes physical DELETE.
 * - Preserves 100% of all 8 non-workflow business data categories with before/after row count reconciliation.
 * - Persists rollback metadata on `rd_projects.rematch_rollback_json` and writes immutable audit logs.
 */
export async function rematchLegacyProjectsToTemplate(
  db: Database,
  rawInput: RematchProjectsInput,
  actor: IpdActor,
): Promise<RematchProjectsResult> {
  const { userId: actorUserId, role: actorRole } = assertRematchAdmin(actor);
  const parsed = RematchProjectsInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new IpdServiceError(
      'INVALID_INPUT',
      400,
      `存量项目重匹配参数校验失败：${parsed.error.issues[0]?.message ?? '格式错误'}`,
      { issues: parsed.error.issues },
    );
  }
  const input = parsed.data;
  const targetTemplateKey = input.targetTemplateKey || PRODUCT_DEV_FLOW_TEMPLATE_KEY;
  const template: IpdTemplate | null = await loadIpdTemplate(db, targetTemplateKey);
  if (!template) {
    throw new IpdServiceError(
      'TEMPLATE_NOT_FOUND',
      404,
      `未找到目标流程模板 ${targetTemplateKey}`,
      { targetTemplateKey },
    );
  }

  const uniqueProjectIds = Array.from(new Set(input.projectIds.map((id) => id.trim()).filter(Boolean)));
  const items: ProjectRematchItemResult[] = [];

  for (const projectId of uniqueProjectIds) {
    const result = await runInTransaction(db, async (transaction) => {
      const txOpts = { transaction };
      const projCol = requireCollection(db, 'rd_projects');
      const nodeCol = requireCollection(db, 'rd_workflow_nodes');
      const auditCol = requireCollection(db, 'rd_node_audit_logs');

      const projRow = await projCol.model.findOne({
        where: { work_item_id: projectId },
        ...buildLockTxOpts(transaction),
      });
      if (!projRow) {
        throw new IpdServiceError('PROJECT_NOT_FOUND', 404, `未找到研发项目 ${projectId}`, {
          projectId,
        });
      }
      const project = toPlainRow(projRow);
      const currentTemplateKey = String(project.template_key ?? '').trim();
      const prevRawJson = parseJsonObject<Record<string, unknown>>(project.raw_json) ?? {};

      // Guard 1: Exclude test projects when excludeTest !== false (default true)
      const isTestProject =
        project.is_test === true ||
        project.is_test === 1 ||
        prevRawJson.tst === 1 ||
        prevRawJson.tst === true ||
        prevRawJson.isTest === true ||
        prevRawJson.is_test === true;
      if (input.excludeTest !== false && isTestProject) {
        throw new IpdServiceError(
          'PROJECT_TEST_EXCLUDED',
          409,
          `项目 ${projectId} 为测试项目，已触发 excludeTest 守卫拒绝重匹配`,
          { projectId, isTest: true },
        );
      }

      // Guard 2: Optional requireTemplateName check to prevent accidentally rematching wrong legacy flow
      if (input.requireTemplateName) {
        const currentTemplateName = String(project.template_name ?? prevRawJson.tpl ?? '').trim();
        if (currentTemplateName !== input.requireTemplateName) {
          throw new IpdServiceError(
            'PROJECT_TEMPLATE_NAME_MISMATCH',
            409,
            `项目 ${projectId} 当前模板名称「${currentTemplateName || '未设置'}」与守卫要求「${input.requireTemplateName}」不一致，已拒绝重匹配`,
            {
              projectId,
              currentTemplateName,
              requireTemplateName: input.requireTemplateName,
            },
          );
        }
      }
      const existingRollbackMeta = (parseJsonObject<Record<string, unknown>>(
        project.rematch_rollback_json,
      ) ?? parseJsonObject<Record<string, unknown>>(prevRawJson.rematchRollback)) as
        | RollbackMetadata
        | null;

      if (currentTemplateKey === template.templateKey) {
        throw new IpdServiceError(
          'PROJECT_ALREADY_ON_TARGET_TEMPLATE',
          409,
          `项目 ${projectId} 已处于目标流程模板 ${template.templateKey}，严禁重复重匹配；如需重新匹配请先执行回滚`,
          {
            projectId,
            currentTemplateKey,
            targetTemplateKey: template.templateKey,
            existingLegacySnapshotId: existingRollbackMeta?.legacySnapshotId ?? null,
          },
        );
      }

      if (existingRollbackMeta?.legacySnapshotId) {
        throw new IpdServiceError(
          'PROJECT_ALREADY_REMATCHED',
          409,
          `项目 ${projectId} 存在未清理的重匹配回滚快照 ${existingRollbackMeta.legacySnapshotId}，请先回滚后再执行新的模板重匹配`,
          {
            projectId,
            currentTemplateKey,
            targetTemplateKey: template.templateKey,
            existingLegacySnapshotId: existingRollbackMeta.legacySnapshotId,
          },
        );
      }

      const planningProductCode =
        typeof project.planning_product_code === 'string' && project.planning_product_code.trim()
          ? project.planning_product_code.trim()
          : null;

      const businessCountsBefore = await collectProjectBusinessDataCounts(
        db,
        projectId,
        planningProductCode,
        txOpts,
      );

      const existingRows = await nodeCol.model.findAll({
        where: { project_work_item_id: projectId },
        ...txOpts,
      });
      const activeLegacyRows = existingRows
        .map((r) => toPlainRow(r))
        .filter((r) => r.archived !== true);

      const mapping = resolveLegacyStageMapping(
        project.stage,
        project.status,
        project.project_category,
      );
      const legacySnapshotId = `rematch_${randomUUID().replace(/-/g, '').slice(0, 12)}`;

      const tracker = { activated: false };
      const nowIso = new Date().toISOString().slice(0, 10);
      const sortedTemplateNodes = template.nodes.slice().sort((a, b) => a.order - b.order);

      const newNodePayloads = sortedTemplateNodes.map((n) => {
        const status = deriveRematchedNodeStatus(n, mapping, tracker);
        return {
          project_work_item_id: projectId,
          node_key: n.nodeKey,
          stage_key: n.phaseKey,
          stage_label: n.phaseLabel,
          lane_key: n.laneKey,
          node_type: n.nodeType,
          name: n.name,
          code: n.code,
          status,
          source: 'native',
          owner_role: n.ownerRole,
          owner_name: n.ownerRole,
          is_tailored_out: false,
          planned_start: null,
          planned_end: null,
          actual_start: status === 'in_progress' || status === 'done' ? nowIso : null,
          actual_end: status === 'done' ? nowIso : null,
          delay_days: 0,
          progress_done: 0,
          progress_total: 0,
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
            rematchedFromSnapshotId: legacySnapshotId,
          },
        };
      });

      const doneCount = newNodePayloads.filter((p) => p.status === 'done').length;
      const activeCount = newNodePayloads.filter((p) => p.status === 'in_progress').length;
      const notStartedCount = newNodePayloads.filter((p) => p.status === 'not_started').length;

      if (input.dryRun) {
        return {
          projectId,
          projectName: String(project.name ?? projectId),
          previousTemplateKey: String(project.template_key ?? ''),
          targetTemplateKey: template.templateKey,
          mapping,
          legacySnapshotId,
          legacyNodesArchived: activeLegacyRows.length,
          newNodesCreated: newNodePayloads.length,
          doneNodesCount: doneCount,
          activeNodesCount: activeCount,
          notStartedNodesCount: notStartedCount,
          businessCountsBefore,
          businessCountsAfter: businessCountsBefore,
          businessDataIntact: true,
        };
      }

      // 1. Soft-archive all active legacy nodes (NEVER physical DELETE)
      for (const legacyRow of activeLegacyRows) {
        const origKey = String(legacyRow.node_key ?? '');
        const archivedKey = `archived::${legacySnapshotId}::${origKey}`;
        const prevRaw = parseJsonObject<Record<string, unknown>>(legacyRow.raw_json) ?? {};
        await nodeCol.model.update(
          {
            node_key: archivedKey,
            archived: true,
            legacy_snapshot_id: legacySnapshotId,
            raw_json: {
              ...prevRaw,
              archivedOriginalNodeKey: origKey,
              legacySnapshotId,
            },
          },
          {
            where:
              legacyRow.id !== undefined
                ? { id: legacyRow.id }
                : { project_work_item_id: projectId, node_key: origKey },
            ...txOpts,
          },
        );
      }

      // 2. Insert new template nodes and aggregate summary parent progress
      await nodeCol.model.bulkCreate(newNodePayloads, txOpts);
      await recomputeSummaryParentProgress(db, projectId, txOpts);

      // 3. Persist rollback metadata & update project template/stage
      const rollbackMeta: RollbackMetadata = {
        legacySnapshotId,
        rematchedAt: new Date().toISOString(),
        previousTemplateKey: String(project.template_key ?? ''),
        previousTemplateName: String(project.template_name ?? ''),
        previousStage: String(project.stage ?? ''),
        previousStatus: String(project.status ?? 'open'),
        previousFlow: {
          templateVersion: prevRawJson.templateVersion,
          phases: prevRawJson.phases,
          lanes: prevRawJson.lanes,
          workflowMeta: prevRawJson.workflowMeta,
        },
        targetTemplateKey: template.templateKey,
        legacyArchivedCount: activeLegacyRows.length,
        newNodesCreated: newNodePayloads.length,
        businessCountsBefore,
      };
      const nextLockVersion = Number(project.lock_version ?? 1) + 1;

      const [updated] = await projCol.model.update(
        {
          template_key: template.templateKey,
          template_name: template.name,
          stage: mapping.targetStageLabel,
          lock_version: nextLockVersion,
          rematch_rollback_json: rollbackMeta,
          raw_json: {
            ...prevRawJson,
            templateKey: template.templateKey,
            templateVersion: template.version,
            workflowMeta: { stages: template.phases.map(phase => phase.label) },
            phases: template.phases,
            lanes: template.lanes,
            rematchRollback: rollbackMeta,
          },
        },
        {
          where: { work_item_id: projectId, lock_version: project.lock_version ?? null },
          ...txOpts,
        },
      );
      if (updated !== 1) {
        throw new IpdServiceError('VERSION_CONFLICT', 409, '项目版本已变化，请刷新后重试');
      }

      // 4. Reconcile all 8 non-workflow business tables after migration
      const businessCountsAfter = await collectProjectBusinessDataCounts(
        db,
        projectId,
        planningProductCode,
        txOpts,
      );
      const businessDataIntact = countsEqual(businessCountsBefore, businessCountsAfter);

      // 5. Immutable audit log
      await auditCol.model.create(
        {
          project_work_item_id: projectId,
          node_key: '__project__',
          action: 'template_rematched',
          actor_user_id: actorUserId,
          actor_role: actorRole,
          source_channel: 'workbench',
          before_json: {
            templateKey: rollbackMeta.previousTemplateKey,
            stage: rollbackMeta.previousStage,
            legacyNodesCount: activeLegacyRows.length,
            businessCountsBefore,
          },
          after_json: {
            templateKey: template.templateKey,
            stage: mapping.targetStageLabel,
            mappingRule: mapping.mappingRule,
            legacySnapshotId,
            newNodesCreated: newNodePayloads.length,
            businessCountsAfter,
            businessDataIntact,
            reason: input.reason ?? null,
          },
          idempotency_key: null,
        },
        txOpts,
      );

      return {
        projectId,
        projectName: String(project.name ?? projectId),
        previousTemplateKey: rollbackMeta.previousTemplateKey,
        targetTemplateKey: template.templateKey,
        mapping,
        legacySnapshotId,
        legacyNodesArchived: activeLegacyRows.length,
        newNodesCreated: newNodePayloads.length,
        doneNodesCount: doneCount,
        activeNodesCount: activeCount,
        notStartedNodesCount: notStartedCount,
        businessCountsBefore,
        businessCountsAfter,
        businessDataIntact,
      };
    });

    items.push(result);
  }

  return {
    dryRun: input.dryRun,
    targetTemplateKey: template.templateKey,
    processedCount: items.length,
    items,
  };
}

async function rollbackSingleProjectTemplateRematch(
  db: Database,
  params: {
    projectId: string;
    legacySnapshotId?: string;
    dryRun: boolean;
    reason?: string;
  },
  actor: { userId: string; role: string },
): Promise<RollbackProjectRematchResult> {
  const { userId: actorUserId, role: actorRole } = actor;
  const input = params;

  return runInTransaction(db, async (transaction) => {
    const txOpts = { transaction };
    const projCol = requireCollection(db, 'rd_projects');
    const nodeCol = requireCollection(db, 'rd_workflow_nodes');
    const auditCol = requireCollection(db, 'rd_node_audit_logs');

    const projRow = await projCol.model.findOne({
      where: { work_item_id: input.projectId },
      ...buildLockTxOpts(transaction),
    });
    if (!projRow) {
      throw new IpdServiceError('PROJECT_NOT_FOUND', 404, `未找到研发项目 ${input.projectId}`, {
        projectId: input.projectId,
      });
    }
    const project = toPlainRow(projRow);
    const rawJson = parseJsonObject<Record<string, unknown>>(project.raw_json) ?? {};
    const rollbackMeta = (parseJsonObject<Record<string, unknown>>(project.rematch_rollback_json) ??
      parseJsonObject<Record<string, unknown>>(rawJson.rematchRollback)) as RollbackMetadata | null;

    if (!rollbackMeta || !rollbackMeta.legacySnapshotId) {
      throw new IpdServiceError(
        'ROLLBACK_METADATA_MISSING',
        409,
        `项目 ${input.projectId} 缺少可回滚的模板重匹配快照元数据`,
        { projectId: input.projectId },
      );
    }

    const requestedSnapshotId =
      typeof input.legacySnapshotId === 'string' && input.legacySnapshotId.trim()
        ? input.legacySnapshotId.trim()
        : null;
    if (requestedSnapshotId && requestedSnapshotId !== rollbackMeta.legacySnapshotId) {
      throw new IpdServiceError(
        'ROLLBACK_SNAPSHOT_MISMATCH',
        409,
        `项目 ${input.projectId} 请求回滚的快照 ${requestedSnapshotId} 与当前回滚元数据快照 ${rollbackMeta.legacySnapshotId} 不一致，已中止回滚`,
        {
          projectId: input.projectId,
          requestedSnapshotId,
          expectedSnapshotId: rollbackMeta.legacySnapshotId,
        },
      );
    }

    const snapshotId = rollbackMeta.legacySnapshotId;

    const planningProductCode =
      typeof project.planning_product_code === 'string' && project.planning_product_code.trim()
        ? project.planning_product_code.trim()
        : null;
    const businessCountsBefore = await collectProjectBusinessDataCounts(
      db,
      input.projectId,
      planningProductCode,
      txOpts,
    );

    const allNodes = (
      await nodeCol.model.findAll({
        where: { project_work_item_id: input.projectId },
        ...txOpts,
      })
    ).map((r) => toPlainRow(r));

    const legacyArchivedNodes = allNodes.filter(
      (n) => n.archived === true && String(n.legacy_snapshot_id ?? '') === snapshotId,
    );
    const currentActiveNodes = allNodes.filter((n) => n.archived !== true);

    const expectedLegacyCount = rollbackMeta.legacyArchivedCount;
    if (!Number.isSafeInteger(expectedLegacyCount) || legacyArchivedNodes.length !== expectedLegacyCount) {
      throw new IpdServiceError(
        'ROLLBACK_SNAPSHOT_NODES_MISMATCH',
        409,
        `项目 ${input.projectId} 快照 ${snapshotId} 待恢复节点数量与回滚元数据不一致（预期 ${expectedLegacyCount ?? '未知'}，实际 ${legacyArchivedNodes.length}），已中止回滚以防止流程数据损坏`,
        {
          projectId: input.projectId,
          legacySnapshotId: snapshotId,
          expectedLegacyNodes: expectedLegacyCount,
          foundLegacyNodes: legacyArchivedNodes.length,
        },
      );
    }

    if (input.dryRun) {
      return {
        dryRun: true,
        projectId: input.projectId,
        legacySnapshotId: snapshotId,
        restoredTemplateKey: rollbackMeta.previousTemplateKey,
        restoredStage: rollbackMeta.previousStage,
        restoredLegacyNodes: legacyArchivedNodes.length,
        archivedRematchedNodes: currentActiveNodes.length,
        businessCountsBefore,
        businessCountsAfter: businessCountsBefore,
        businessDataIntact: true,
      };
    }

    const rollbackSnapshotId = `rollback_${randomUUID().replace(/-/g, '').slice(0, 12)}`;

    // 1. Soft-archive current rematched nodes
    for (const activeRow of currentActiveNodes) {
      const currKey = String(activeRow.node_key ?? '');
      const prevRaw = parseJsonObject<Record<string, unknown>>(activeRow.raw_json) ?? {};
      await nodeCol.model.update(
        {
          node_key: `archived::${rollbackSnapshotId}::${currKey}`,
          archived: true,
          legacy_snapshot_id: rollbackSnapshotId,
          raw_json: {
            ...prevRaw,
            archivedOriginalNodeKey: currKey,
            rollbackSnapshotId,
          },
        },
        {
          where:
            activeRow.id !== undefined
              ? { id: activeRow.id }
              : { project_work_item_id: input.projectId, node_key: currKey },
          ...txOpts,
        },
      );
    }

    // 2. Restore archived legacy nodes
    for (const legacyRow of legacyArchivedNodes) {
      const prevRaw = parseJsonObject<Record<string, unknown>>(legacyRow.raw_json) ?? {};
      const currKey = String(legacyRow.node_key ?? '');
      const archivePrefix = `archived::${snapshotId}::`;
      const restoredKey =
        typeof prevRaw.archivedOriginalNodeKey === 'string' && prevRaw.archivedOriginalNodeKey.trim()
          ? prevRaw.archivedOriginalNodeKey.trim()
          : currKey.startsWith(archivePrefix)
            ? currKey.slice(archivePrefix.length)
            : currKey;
      const cleanedRaw = { ...prevRaw };
      delete cleanedRaw.archivedOriginalNodeKey;
      delete cleanedRaw.legacySnapshotId;
      await nodeCol.model.update(
        {
          node_key: restoredKey,
          archived: false,
          legacy_snapshot_id: null,
          raw_json: cleanedRaw,
        },
        {
          where:
            legacyRow.id !== undefined
              ? { id: legacyRow.id }
              : { project_work_item_id: input.projectId, node_key: currKey },
          ...txOpts,
        },
      );
    }

    // 3. Restore project metadata
    const nextRawJson = { ...rawJson };
    delete nextRawJson.rematchRollback;
    // A workflow-only refresh uses the cached project when projectPatch is absent.
    // Restore its flow fields without reverting members or owners synced since rematch.
    if (project.source === 'meegle') {
      const cachedProject = parseJsonObject(rawJson.project);
      const cachedRoadmap = parseJsonObject(rawJson.roadmap);
      const st = rollbackMeta.previousStage || '立项';
      if (cachedProject) nextRawJson.project = { ...cachedProject, st, tpl: rollbackMeta.previousTemplateName };
      if (cachedRoadmap) nextRawJson.roadmap = { ...cachedRoadmap, st };
    }
    for (const key of ['templateVersion', 'phases', 'lanes', 'workflowMeta'] as const) {
      const previous = rollbackMeta.previousFlow?.[key];
      if (previous === undefined) delete nextRawJson[key];
      else nextRawJson[key] = previous;
    }
    if (rollbackMeta.previousTemplateKey) {
      nextRawJson.templateKey = rollbackMeta.previousTemplateKey;
    } else {
      delete nextRawJson.templateKey;
    }
    const [updated] = await projCol.model.update(
      {
        template_key: rollbackMeta.previousTemplateKey || null,
        template_name: rollbackMeta.previousTemplateName || null,
        stage: rollbackMeta.previousStage || '立项',
        lock_version: Number(project.lock_version ?? 1) + 1,
        rematch_rollback_json: null,
        raw_json: nextRawJson,
      },
      {
        where: { work_item_id: input.projectId, lock_version: project.lock_version ?? null },
        ...txOpts,
      },
    );
    if (updated !== 1) {
      throw new IpdServiceError('VERSION_CONFLICT', 409, '项目版本已变化，请刷新后重试');
    }

    const businessCountsAfter = await collectProjectBusinessDataCounts(
      db,
      input.projectId,
      planningProductCode,
      txOpts,
    );
    const businessDataIntact = countsEqual(businessCountsBefore, businessCountsAfter);

    await auditCol.model.create(
      {
        project_work_item_id: input.projectId,
        node_key: '__project__',
        action: 'template_rematch_rolled_back',
        actor_user_id: actorUserId,
        actor_role: actorRole,
        source_channel: 'workbench',
        before_json: {
          templateKey: String(project.template_key ?? ''),
          stage: String(project.stage ?? ''),
          legacySnapshotId: snapshotId,
        },
        after_json: {
          restoredTemplateKey: rollbackMeta.previousTemplateKey,
          restoredStage: rollbackMeta.previousStage,
          restoredLegacyNodes: legacyArchivedNodes.length,
          archivedRematchedNodes: currentActiveNodes.length,
          businessCountsAfter,
          businessDataIntact,
          reason: input.reason ?? null,
        },
        idempotency_key: null,
      },
      txOpts,
    );

    return {
      dryRun: false,
      projectId: input.projectId,
      legacySnapshotId: snapshotId,
      restoredTemplateKey: rollbackMeta.previousTemplateKey,
      restoredStage: rollbackMeta.previousStage,
      restoredLegacyNodes: legacyArchivedNodes.length,
      archivedRematchedNodes: currentActiveNodes.length,
      businessCountsBefore,
      businessCountsAfter,
      businessDataIntact,
    };
  });
}

/**
 * Safely rolls back one (`projectId`) or multiple (`projectIds`) previously rematched projects
 * using their stored rollback metadata.
 * Soft-archives the rematched nodes, restores the archived legacy nodes (cleaning residual archive
 * metadata from `raw_json`), and performs zero physical DELETE.
 */
export async function rollbackProjectTemplateRematch(
  db: Database,
  rawInput: RollbackProjectRematchInput & { projectId: string; projectIds?: never },
  actor: IpdActor,
): Promise<RollbackProjectRematchResult>;
export async function rollbackProjectTemplateRematch(
  db: Database,
  rawInput: RollbackProjectRematchInput & { projectIds: string[]; projectId?: never },
  actor: IpdActor,
): Promise<BatchRollbackProjectRematchResult>;
export async function rollbackProjectTemplateRematch(
  db: Database,
  rawInput: RollbackProjectRematchInput,
  actor: IpdActor,
): Promise<RollbackProjectRematchResult | BatchRollbackProjectRematchResult>;
export async function rollbackProjectTemplateRematch(
  db: Database,
  rawInput: RollbackProjectRematchInput,
  actor: IpdActor,
): Promise<RollbackProjectRematchResult | BatchRollbackProjectRematchResult> {
  const admin = assertRematchAdmin(actor);
  const parsed = RollbackProjectRematchInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new IpdServiceError(
      'INVALID_INPUT',
      400,
      `重匹配回滚参数校验失败：${parsed.error.issues[0]?.message ?? '格式错误'}`,
      { issues: parsed.error.issues },
    );
  }
  const input = parsed.data;

  if (input.projectIds && input.projectIds.length > 0) {
    const uniqueProjectIds = Array.from(new Set(input.projectIds.map((id) => id.trim()).filter(Boolean)));
    if (uniqueProjectIds.length > 1 && input.legacySnapshotId) {
      throw new IpdServiceError(
        'INVALID_INPUT',
        400,
        '批量回滚多个项目时不支持指定单个 legacySnapshotId，请省略该参数按各项目元数据回滚',
      );
    }
    const items: RollbackProjectRematchResult[] = [];
    for (const pid of uniqueProjectIds) {
      const res = await rollbackSingleProjectTemplateRematch(
        db,
        {
          projectId: pid,
          legacySnapshotId: uniqueProjectIds.length === 1 ? input.legacySnapshotId : undefined,
          dryRun: input.dryRun,
          reason: input.reason,
        },
        admin,
      );
      items.push(res);
    }
    return {
      dryRun: input.dryRun,
      processedCount: items.length,
      items,
    };
  }

  return rollbackSingleProjectTemplateRematch(
    db,
    {
      projectId: input.projectId!,
      legacySnapshotId: input.legacySnapshotId,
      dryRun: input.dryRun,
      reason: input.reason,
    },
    admin,
  );
}
