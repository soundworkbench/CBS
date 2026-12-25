import { activeRuns } from '../test-mgmt/errors';
import { nodeAttributes, unarchivedNodes } from '../workflow-node-query';
import { criterionNodeKeys } from '../ipd/node-criteria';
import { normalizeProjectStage } from '../../shared/projectStages';
import { currentReviewName } from '../../shared/ipd/reviewRenames';
import type { Database } from '@nocobase/database';
import type {
  IpdPreReviewCriterionTemplate,
  IpdTemplateDeliverableSpec,
} from '../../shared/ipd/index';
import {
  IPD_SIX_CHINESE_STAGES,
  type IpdReviewApprovalStatus,
  type IpdReviewCriteriaListFilter,
  type IpdReviewCriteriaListResponse,
  type IpdReviewCriterionStandardItem,
  type IpdReviewDeliverableStandardItem,
  type IpdReviewFlowRecord,
  type IpdReviewFlowsListFilter,
  type IpdReviewFlowsListResponse,
  type IpdReviewGateStatus,
  type IpdReviewStageCriteriaGroup,
  type IpdReviewVetoStatus,
  type IpdSixChineseStage,
} from '../../shared/ipd-ops/wave2a';
import {
  DEFAULT_IPD_PDP_TEMPLATE,
  PMO_PREREVIEW_CRITERIA,
  PMO_PREREVIEW_DELIVERABLES,
} from '../ipd/pmo-prereview-seed';
import {
  buildReviewFlowTestReadiness,
  type ReviewFlowTestReadiness,
  type ReviewLinkedTestPlanSummary,
} from '../test-mgmt/hooks';
import { toPlain } from './errors';

export type { ReviewFlowTestReadiness, ReviewLinkedTestPlanSummary };

export interface IpdReviewFlowRecordWithTestReadiness extends IpdReviewFlowRecord {
  testReadiness: ReviewFlowTestReadiness;
}

export interface IpdReviewFlowsWithTestReadinessResponse
  extends Omit<IpdReviewFlowsListResponse, 'items'> {
  items: IpdReviewFlowRecordWithTestReadiness[];
}

const GATE_STATUSES: readonly IpdReviewGateStatus[] = [
  'not_started',
  'in_progress',
  'pre_review',
  'done',
  'blocked',
];

const APPROVAL_STATUSES: readonly IpdReviewApprovalStatus[] = [
  'none',
  'pending',
  'approved',
  'rejected',
  'expired',
  'cancelled',
];

const VETO_STATUSES: readonly IpdReviewVetoStatus[] = ['pass', 'veto_blocked', 'pending'];

// The separate review library still exposes six legacy filter values.
export function normalizeToSixChineseStage(raw: unknown, nodeCode = ''): IpdSixChineseStage {
  const { shortLabel } = normalizeProjectStage(String(raw ?? ''), nodeCode);
  return shortLabel === '立项' ? '概念' : shortLabel;
}

function normalizeGateStatus(raw: unknown): IpdReviewGateStatus {
  const s = String(raw ?? '').trim().toLowerCase();
  if (s === 'done' || s === 'finished' || s === 'completed') return 'done';
  if (s === 'pre_review') return 'pre_review';
  if (s === 'blocked') return 'blocked';
  if (s === 'doing' || s === 'in_progress') return 'in_progress';
  return 'not_started';
}

function normalizeApprovalStatus(raw: unknown): IpdReviewApprovalStatus {
  const s = String(raw ?? '').trim().toLowerCase();
  if (
    s === 'pending' ||
    s === 'approved' ||
    s === 'rejected' ||
    s === 'expired' ||
    s === 'cancelled'
  ) {
    return s;
  }
  return 'none';
}

const reviewFields = {
  rd_projects: ['id', 'work_item_id', 'name', 'line_name', 'source', 'data_source'],
  rd_node_deliverables: ['project_work_item_id', 'node_key', 'is_required', 'last_verified_status'],
  rd_prereview_checklists: ['project_work_item_id', 'node_key', 'verdict', 'is_veto'],
  rd_feishu_approval_cards: ['id', 'target_type', 'target_id', 'status', 'decided_at', 'decided_by_name'],
  rd_test_plans: ['current_round', 'id', 'project_id', 'review_gate_key', 'plan_code', 'name', 'stage', 'test_type', 'status'],
  rd_test_plan_runs: ['round_no', 'case_id', 'plan_id', 'result', 'linked_issue_id'],
  rd_ipd_issues: ['id', 'status', 'severity'],
  rd_ipd_templates: ['is_active', 'template_key', 'name', 'deliverables_schema_json', 'criteria_schema_json'],
};

async function readRowsSafe(
  db: Database,
  collectionName: keyof typeof reviewFields | 'rd_workflow_nodes',
  where?: Record<string, unknown>,
): Promise<Array<Record<string, any>>> {
  const col = db.getCollection(collectionName);
  if (!col?.model || typeof col.model.findAll !== 'function') return [];
  try {
    const attributes = collectionName === 'rd_workflow_nodes'
      ? nodeAttributes(db, ['project_work_item_id', 'node_key', 'node_type', 'lane_key', 'archived',
        'is_tailored_out', 'name', 'stage_label', 'stage_key', 'code', 'status', 'progress_total',
        'progress_done', 'owner_role', 'owner_name', 'planned_end', 'actual_end', 'delay_days'], ['g'])
      : reviewFields[collectionName];
    const rows = await col.model.findAll({ raw: true, attributes, where });
    return Array.isArray(rows) ? rows.map((r: any) => toPlain(r)) : [];
  } catch {
    return [];
  }
}

function isGateNode(row: Record<string, any>): boolean {
  if (row.archived === true || row.is_tailored_out === true) return false;
  if (String(row.node_type ?? '').toLowerCase() === 'gate') return true;
  if (String(row.lane_key ?? '').toLowerCase() === 'gate') return true;
  const raw = row.raw_json as Record<string, any> | undefined;
  return Boolean(raw && Number(raw.g) === 1);
}

export interface ProjectReviewGate {
  projectId: string;
  nodeKey: string;
  nodeCode: string;
  nodeName: string;
}

/** Active review gates of the given projects. Read failures propagate so callers never mistake them for "no gate". */
export async function listProjectReviewGates(
  db: Database,
  projectIds: readonly string[],
): Promise<ProjectReviewGate[]> {
  const ids = Array.from(new Set(projectIds.map((id) => id.trim()).filter(Boolean)));
  const model = db.getCollection('rd_workflow_nodes')?.model;
  if (!ids.length || !model) return [];
  const rows: unknown[] = await model.findAll({
    raw: true,
    attributes: nodeAttributes(db, ['project_work_item_id', 'node_key', 'node_type', 'lane_key',
      'archived', 'is_tailored_out', 'name', 'code'], ['g']) as any,
    where: { project_work_item_id: ids.length === 1 ? ids[0] : ids, ...unarchivedNodes(db) } as any,
  });
  return rows
    .map((row) => toPlain(row as any) as Record<string, any>)
    .filter(isGateNode)
    .map((row) => ({
      projectId: String(row.project_work_item_id ?? '').trim(),
      nodeKey: String(row.node_key ?? '').trim(),
      nodeCode: String(row.code ?? '').trim(),
      nodeName: currentReviewName(row.node_key, String(row.name ?? row.node_key ?? '').trim()),
    }))
    .filter((gate) => gate.projectId && gate.nodeKey);
}

/**
 * Cross-project aggregation of IPD stage gate reviews combining:
 * - `rd_workflow_nodes` gate nodes
 * - `rd_node_deliverables` (with fallback to node progress / raw_json.dv)
 * - `rd_prereview_checklists` veto/pass status
 * - `rd_feishu_approval_cards` approval decision status
 */
export async function listIpdReviewFlows(
  db: Database,
  filter: IpdReviewFlowsListFilter = {},
): Promise<IpdReviewFlowsWithTestReadinessResponse> {
  const projectFilter = (filter.projectId ?? '').trim();
  const projectNodeWhere = projectFilter ? { project_work_item_id: projectFilter } : undefined;
  const projectPlanWhere = projectFilter ? { project_id: projectFilter } : undefined;
  const [
    nodeRows,
    projectRows,
    deliverableRows,
    checklistRows,
    approvalCardRows,
    testPlanRows,
    testPlanRunRows,
    issueRows,
  ] = await Promise.all([
    readRowsSafe(db, 'rd_workflow_nodes', { ...projectNodeWhere, ...unarchivedNodes(db) }),
    readRowsSafe(db, 'rd_projects'),
    readRowsSafe(db, 'rd_node_deliverables', projectNodeWhere),
    readRowsSafe(db, 'rd_prereview_checklists', projectNodeWhere),
    readRowsSafe(db, 'rd_feishu_approval_cards', { target_type: 'ipd_review' }),
    readRowsSafe(db, 'rd_test_plans', projectPlanWhere),
    readRowsSafe(db, 'rd_test_plan_runs'),
    readRowsSafe(db, 'rd_ipd_issues'),
  ]);

  const runsByPlanId = new Map<number, Array<Record<string, any>>>();
  for (const run of await activeRuns(db, testPlanRunRows)) {
    const pid = Number(run.plan_id ?? 0);
    if (!pid) continue;
    const list = runsByPlanId.get(pid) ?? [];
    list.push(run);
    runsByPlanId.set(pid, list);
  }
  const issuesById = new Map<number, Record<string, any>>();
  for (const iss of issueRows) {
    const iid = Number(iss.id ?? 0);
    if (iid) issuesById.set(iid, iss);
  }

  const projectById = new Map<string, Record<string, any>>();
  for (const p of projectRows) {
    const wid = String(p.work_item_id ?? '').trim();
    if (wid) projectById.set(wid, p);
    if (p.id !== undefined && p.id !== null) projectById.set(String(p.id), p);
  }

  const deliverablesByKey = new Map<string, Array<Record<string, any>>>();
  for (const d of deliverableRows) {
    const k = `${String(d.project_work_item_id ?? '').trim()}::${String(d.node_key ?? '').trim()}`;
    const list = deliverablesByKey.get(k) ?? [];
    list.push(d);
    deliverablesByKey.set(k, list);
  }

  const checklistsByKey = new Map<string, Array<Record<string, any>>>();
  for (const c of checklistRows) {
    const k = `${String(c.project_work_item_id ?? '').trim()}::${String(c.node_key ?? '').trim()}`;
    const list = checklistsByKey.get(k) ?? [];
    list.push(c);
    checklistsByKey.set(k, list);
  }

  // Index approval cards for target_type === 'ipd_review' (latest card wins per target_id)
  const approvalCardByTarget = new Map<string, Record<string, any>>();
  const sortedCards = approvalCardRows
    .filter((card) => String(card.target_type ?? '') === 'ipd_review')
    .sort((a, b) => Number(b.id ?? 0) - Number(a.id ?? 0));
  for (const card of sortedCards) {
    const targetId = String(card.target_id ?? '').trim();
    if (!targetId || approvalCardByTarget.has(targetId)) continue;
    approvalCardByTarget.set(targetId, card);
  }

  const allFlows: IpdReviewFlowRecordWithTestReadiness[] = [];
  for (const node of nodeRows) {
    if (!isGateNode(node)) continue;
    const projectId = String(node.project_work_item_id ?? '').trim();
    const nodeKey = String(node.node_key ?? '').trim();
    if (!projectId || !nodeKey) continue;

    const proj = projectById.get(projectId);
    const projectName = String(proj?.name ?? projectId);
    const projectLine = String(proj?.line_name ?? '');
    const projectSource =
      proj?.source === 'native' || proj?.data_source === 'native' || projectId.startsWith('NAT-')
        ? 'native'
        : 'meegle';

    const rawStage = String(node.stage_label ?? node.stage_key ?? '概念').trim() || '概念';
    const nodeCode = String(node.code ?? '').trim();
    const stage = nodeKey === 'node_1_13' ? '立项' : normalizeToSixChineseStage(rawStage, `${nodeCode} ${String(node.name ?? '')}`);
    const status = normalizeGateStatus(node.status);
    const joinKey = `${projectId}::${nodeKey}`;

    // Deliverables completeness
    const nodeDeliverables = deliverablesByKey.get(joinKey) ?? [];
    let delivTotal = 0;
    let delivReqTotal = 0;
    let delivPassed = 0;
    let delivBlocked = 0;
    let delivPending = 0;

    if (nodeDeliverables.length > 0) {
      delivTotal = nodeDeliverables.length;
      for (const d of nodeDeliverables) {
        if (d.is_required !== false) delivReqTotal += 1;
        const st = String(d.last_verified_status ?? 'pending').toLowerCase();
        if (st === 'pass') delivPassed += 1;
        else if (st === 'block' || st === 'fail') delivBlocked += 1;
        else delivPending += 1;
      }
    } else {
      const progressTotal = Number(node.progress_total ?? 0);
      const progressDone = Number(node.progress_done ?? 0);
      if (progressTotal > 0) {
        delivTotal = progressTotal;
        delivReqTotal = progressTotal;
        delivPassed = Math.min(progressTotal, Math.max(0, progressDone));
        delivPending = Math.max(0, delivTotal - delivPassed);
      }
    }
    const completenessPct =
      delivTotal > 0 ? Math.round((delivPassed / delivTotal) * 100) : status === 'done' ? 100 : 0;

    // Pre-review checklist veto/pass rollup
    const items = checklistsByKey.get(joinKey) ?? [];
    let passCount = 0;
    let failCount = 0;
    let pendingCount = 0;
    let vetoTotal = 0;
    let vetoFailedCount = 0;
    for (const item of items) {
      const verdict = String(item.verdict ?? 'pending').toLowerCase();
      const isVeto = Boolean(item.is_veto);
      if (isVeto) vetoTotal += 1;
      if (verdict === 'pass' || verdict === 'conditional_pass') {
        passCount += 1;
      } else if (verdict === 'fail') {
        failCount += 1;
        if (isVeto) vetoFailedCount += 1;
      } else {
        pendingCount += 1;
      }
    }
    const vetoStatus: IpdReviewVetoStatus =
      vetoFailedCount > 0
        ? 'veto_blocked'
        : items.length > 0 && pendingCount === 0 && failCount === 0
          ? 'pass'
          : 'pending';

    // Approval card lookup strictly scoped by projectId + nodeKey (no unscoped nodeKey fallback)
    const card =
      approvalCardByTarget.get(`${projectId}:${nodeKey}`) ??
      approvalCardByTarget.get(`${projectId}/${nodeKey}`) ??
      null;

    allFlows.push({
      projectId,
      projectName,
      projectLine,
      projectSource,
      nodeKey,
      nodeCode,
      nodeName: currentReviewName(nodeKey, String(node.name ?? nodeKey)),
      stage,
      rawStage: nodeKey === 'node_1_13' ? '立项' : rawStage,
      status,
      ownerRole: String(node.owner_role ?? 'PMO'),
      ownerName: String(node.owner_name ?? ''),
      plannedEnd: node.planned_end ? String(node.planned_end) : null,
      actualEnd: node.actual_end ? String(node.actual_end) : null,
      delayDays: Number(node.delay_days ?? 0),
      deliverables: {
        total: delivTotal,
        requiredTotal: delivReqTotal,
        passed: delivPassed,
        blocked: delivBlocked,
        pending: delivPending,
        completenessPct,
      },
      prereview: {
        total: items.length,
        passCount,
        failCount,
        pendingCount,
        vetoTotal,
        vetoFailedCount,
        vetoStatus,
      },
      approval: {
        cardId: card?.id !== undefined && card?.id !== null ? Number(card.id) : null,
        status: card ? normalizeApprovalStatus(card.status) : 'none',
        decidedAt: card?.decided_at ? String(card.decided_at) : null,
        decidedByName: card?.decided_by_name ? String(card.decided_by_name) : null,
      },
      testReadiness: buildReviewFlowTestReadiness({
        projectId,
        nodeKey,
        nodeCode,
        stage,
        testPlans: testPlanRows,
        runsByPlanId,
        issuesById,
      }),
    });
  }

  const stageFilter = (filter.stage ?? '').trim();
  const statusFilter = (filter.status ?? '').trim();
  const approvalFilter = (filter.approvalStatus ?? '').trim();
  const vetoFilter = (filter.vetoStatus ?? '').trim();
  const keyword = (filter.search ?? filter.q ?? '').trim().toLowerCase();

  const baseScoped = allFlows.filter((flow) => {
    if (projectFilter && flow.projectId !== projectFilter) return false;
    if (keyword) {
      const hit =
        flow.projectId.toLowerCase().includes(keyword) ||
        flow.projectName.toLowerCase().includes(keyword) ||
        flow.nodeKey.toLowerCase().includes(keyword) ||
        flow.nodeCode.toLowerCase().includes(keyword) ||
        flow.nodeName.toLowerCase().includes(keyword) ||
        flow.ownerRole.toLowerCase().includes(keyword) ||
        flow.ownerName.toLowerCase().includes(keyword);
      if (!hit) return false;
    }
    return true;
  });

  const stageOrder = ['立项', ...IPD_SIX_CHINESE_STAGES];
  const byStage = {} as IpdReviewFlowsListResponse['facets']['byStage'];
  for (const s of IPD_SIX_CHINESE_STAGES) byStage[s] = 0;
  const byStatus = {} as Record<IpdReviewGateStatus, number>;
  for (const s of GATE_STATUSES) byStatus[s] = 0;
  const byApprovalStatus = {} as Record<IpdReviewApprovalStatus, number>;
  for (const s of APPROVAL_STATUSES) byApprovalStatus[s] = 0;
  const byVetoStatus = {} as Record<IpdReviewVetoStatus, number>;
  for (const s of VETO_STATUSES) byVetoStatus[s] = 0;

  for (const flow of baseScoped) {
    byStage[flow.stage] = (byStage[flow.stage] ?? 0) + 1;
    byStatus[flow.status] += 1;
    byApprovalStatus[flow.approval.status] += 1;
    byVetoStatus[flow.prereview.vetoStatus] += 1;
  }

  const items = baseScoped
    .filter((flow) => {
      if (stageFilter && stageFilter !== 'ALL' && flow.stage !== stageFilter) return false;
      if (statusFilter && statusFilter !== 'ALL' && flow.status !== statusFilter) return false;
      if (approvalFilter && approvalFilter !== 'ALL' && flow.approval.status !== approvalFilter) {
        return false;
      }
      if (vetoFilter && vetoFilter !== 'ALL' && flow.prereview.vetoStatus !== vetoFilter) {
        return false;
      }
      return true;
    })
    .sort((a, b) => {
      const stageDiff =
        stageOrder.indexOf(a.stage) - stageOrder.indexOf(b.stage);
      if (stageDiff !== 0) return stageDiff;
      if (b.delayDays !== a.delayDays) return b.delayDays - a.delayDays;
      return a.projectId.localeCompare(b.projectId);
    });

  return {
    total: items.length,
    facets: {
      byStage,
      byStatus,
      byApprovalStatus,
      byVetoStatus,
    },
    items,
  };
}

/**
 * Flattened 6-stage standard deliverables & veto criteria library from `rd_ipd_templates`
 * with fallback to built-in `PMO_PREREVIEW_DELIVERABLES` + `PMO_PREREVIEW_CRITERIA`.
 * Always emits pure Chinese 6-stage labels (`概念/计划/开发/验证/试产/发布`).
 */
export async function listIpdReviewCriteria(
  db: Database,
  filter: IpdReviewCriteriaListFilter = {},
): Promise<IpdReviewCriteriaListResponse> {
  const activeTemplates = (await readRowsSafe(db, 'rd_ipd_templates')).filter(
    (row) => row.is_active !== false,
  );
  const standardTemplates = activeTemplates.filter(
    row => !/demo/i.test(String(row.template_key ?? '')) && !String(row.name ?? '').includes('示例'),
  );
  const allowExamples = standardTemplates.length === 0;
  const tplRows = allowExamples ? activeTemplates : standardTemplates;

  const rawDeliverables: IpdReviewDeliverableStandardItem[] = [];
  const rawCriteria: IpdReviewCriterionStandardItem[] = [];

  if (tplRows.length > 0) {
    for (const tpl of tplRows) {
      const templateKey = String(tpl.template_key ?? DEFAULT_IPD_PDP_TEMPLATE.templateKey);
      const delivs = Array.isArray(tpl.deliverables_schema_json)
        ? (tpl.deliverables_schema_json as IpdTemplateDeliverableSpec[])
        : [];
      for (const d of delivs) {
        const rawStage = String(d.stage ?? '概念');
        rawDeliverables.push({
          key: String(d.key ?? ''),
          stage: normalizeToSixChineseStage(rawStage, d.name),
          rawStage,
          sortOrder: Number(d.sortOrder ?? 0),
          name: String(d.name ?? ''),
          isRequired: d.isRequired !== false,
          suggestedArtifactKind: String(d.suggestedArtifactKind ?? 'document'),
          autoRule: d.autoRule ? String(d.autoRule) : null,
          templateKey,
        });
      }

      const crits = Array.isArray(tpl.criteria_schema_json)
        ? (tpl.criteria_schema_json as IpdPreReviewCriterionTemplate[])
        : [];
      for (const c of crits) {
        const rawStage = String(c.stage ?? '概念');
        const keys = criterionNodeKeys(c);
        rawCriteria.push({
          itemKey: String(c.itemKey ?? ''),
          nodeKey: keys.length === 1 ? keys[0] : (typeof c.nodeKey === 'string' && c.nodeKey.trim()) || undefined,
          nodeKeys: Array.isArray(c.nodeKeys) ? keys : undefined,
          nodeCode: typeof c.nodeCode === 'string' ? c.nodeCode : undefined,
          nodeName: typeof c.nodeName === 'string' ? c.nodeName : undefined,
          category: typeof c.category === 'string' ? c.category : undefined,
          stage: normalizeToSixChineseStage(rawStage, c.title),
          rawStage,
          sortOrder: Number(c.sortOrder ?? 0),
          title: String(c.title ?? ''),
          isVeto: Boolean(c.isVeto),
          checkMode: String(c.checkMode ?? 'manual'),
          autoRule: c.autoRule ? String(c.autoRule) : null,
          crossStageRef: c.crossStageRef ? String(c.crossStageRef) : null,
          criteriaPrompt: String(c.criteriaPrompt ?? ''),
          templateKey,
        });
      }
    }
  }

  // Empty lists on active standard templates must stay empty.
  if (allowExamples && rawDeliverables.length === 0) {
    for (const d of PMO_PREREVIEW_DELIVERABLES) {
      const rawStage = String(d.stage);
      rawDeliverables.push({
        key: d.key,
        stage: normalizeToSixChineseStage(rawStage, d.name),
        rawStage,
        sortOrder: d.sortOrder,
        name: d.name,
        isRequired: d.isRequired,
        suggestedArtifactKind: d.suggestedArtifactKind,
        autoRule: d.autoRule ?? null,
        templateKey: DEFAULT_IPD_PDP_TEMPLATE.templateKey,
      });
    }
  }
  if (allowExamples && rawCriteria.length === 0) {
    for (const c of PMO_PREREVIEW_CRITERIA) {
      const rawStage = String(c.stage);
      rawCriteria.push({
        itemKey: c.itemKey,
        stage: normalizeToSixChineseStage(rawStage, c.title),
        rawStage,
        sortOrder: c.sortOrder,
        title: c.title,
        isVeto: c.isVeto,
        checkMode: c.checkMode,
        autoRule: c.autoRule ?? null,
        crossStageRef: c.crossStageRef ?? null,
        criteriaPrompt: c.criteriaPrompt,
        templateKey: DEFAULT_IPD_PDP_TEMPLATE.templateKey,
      });
    }
  }

  const stageFilter = (filter.stage ?? '').trim();
  const vetoOnly = filter.vetoOnly === true;
  const checkMode = (filter.checkMode ?? '').trim();
  const keyword = (filter.search ?? filter.q ?? '').trim().toLowerCase();

  const deliverables = rawDeliverables.filter((d) => {
    if (stageFilter && stageFilter !== 'ALL' && d.stage !== stageFilter) return false;
    if (keyword) {
      const hit =
        d.name.toLowerCase().includes(keyword) ||
        d.key.toLowerCase().includes(keyword) ||
        d.stage.includes(keyword);
      if (!hit) return false;
    }
    return true;
  });

  const criteria = rawCriteria.filter((c) => {
    if (stageFilter && stageFilter !== 'ALL' && c.stage !== stageFilter) return false;
    if (vetoOnly && !c.isVeto) return false;
    if (checkMode && checkMode !== 'ALL' && c.checkMode !== checkMode) return false;
    if (keyword) {
      const hit =
        c.title.toLowerCase().includes(keyword) ||
        c.nodeName?.toLowerCase().includes(keyword) ||
        c.itemKey.toLowerCase().includes(keyword) ||
        c.criteriaPrompt.toLowerCase().includes(keyword) ||
        c.stage.includes(keyword);
      if (!hit) return false;
    }
    return true;
  });

  const byStage: IpdReviewStageCriteriaGroup[] = IPD_SIX_CHINESE_STAGES.map((stage) => {
    const stageDelivs = deliverables
      .filter((d) => d.stage === stage)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    const stageCrits = criteria
      .filter((c) => c.stage === stage)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    return {
      stage,
      deliverableCount: stageDelivs.length,
      requiredDeliverableCount: stageDelivs.filter((d) => d.isRequired).length,
      criteriaCount: stageCrits.length,
      vetoCount: stageCrits.filter((c) => c.isVeto).length,
      deliverables: stageDelivs,
      criteria: stageCrits,
    };
  });

  return {
    stages: [...IPD_SIX_CHINESE_STAGES],
    totalDeliverables: deliverables.length,
    totalCriteria: criteria.length,
    vetoCriteriaCount: criteria.filter((c) => c.isVeto).length,
    byStage,
    deliverables,
    criteria,
  };
}
