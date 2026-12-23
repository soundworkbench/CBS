import type { Database } from '@nocobase/database';
import {
  scopeCoversCategory,
  type WorkboxApprovalItem,
  type WorkboxDelegationRecord,
  type WorkboxDeliverableItem,
  type WorkboxKpiSummary,
  type WorkboxSummaryResponse,
  type WorkboxSource,
  type WorkboxTaskItem,
} from '../../shared/workbox/index.js';
import { CLOSED_NODE_STATUSES } from '../workflow-node-query';
import { listDelegations } from './delegation-service.js';
import {
  parseBigIntUserId,
  sanitizeWorkboxActorName,
  WorkboxServiceError,
  type WorkboxActor,
} from './errors.js';
import {
  buildDelegationFields,
  buildIdentityMatchTokens,
  computeDueMeta,
  dedupeWorkboxApprovals,
  dedupeWorkboxTasks,
  extractRoundNumber,
  findMatchingReviewer,
  hasPlmEcrReviewRole,
  matchesCcbDepartment,
  matchesIdentity,
  normalizeStr,
  parseJsonArray,
  safeReadTable,
  sortApprovals,
  sortDeliverables,
  sortTasks,
  type ReviewerIdentity,
} from './workbox-query-helpers.js';

const DEFAULT_DUE_SOON_DAYS = 3;
const CLOSED_TASK_STATUSES = new Set(['done', 'cancelled', 'closed', 'finished', '已完成', '已取消']);
const CLOSED_ISSUE_STATUSES = new Set(['closed', 'resolved', 'cancelled', '已闭环', '已关闭']);

const WORKBOX_TABLES = {
  rd_projects: ['rd_projects'],
  rd_tasks: ['rd_ipd_tasks', 'rd_tasks'],
  rd_issues: ['rd_ipd_issues', 'rd_issues'],
  rd_workflow_nodes: ['rd_workflow_nodes'],
  rd_node_deliverables: ['rd_node_deliverables'],
  rd_plm_drawing_packages: ['rd_plm_drawing_packages'],
  rd_plm_drawing_signoffs: ['rd_plm_package_signoffs', 'rd_plm_drawing_signoffs'],
  rd_plm_ecrs: ['rd_plm_ecrs'],
  rd_plm_ecns: ['rd_plm_ecns'],
} satisfies Record<Exclude<WorkboxSource, 'rd_approval_delegations'>, readonly string[]>;

function readWorkboxDelegations(db: Database, actor: WorkboxActor, now?: Date) {
  if (!db.getCollection?.('rd_approval_delegations')?.model) {
    throw new WorkboxServiceError('WORKBOX_SOURCE_UNAVAILABLE', 503, '暂未取得代理转签数据');
  }
  return listDelegations(db, actor, { now });
}

export async function probeWorkboxSource(db: Database, actor: WorkboxActor, source: WorkboxSource) {
  if (source === 'rd_approval_delegations') {
    try {
      await readWorkboxDelegations(db, actor);
      return { source, available: true };
    } catch {
      return { source, available: false };
    }
  }
  const unavailable: string[] = [];
  await safeReadTable(db, source, WORKBOX_TABLES[source], unavailable, true);
  return { source, available: unavailable.length === 0 };
}

interface ProjectMeta {
  id: string;
  name: string;
  stage: string;
  plannedReleaseDate: string | null;
}

/**
 * Aggregates cross-project personal workbench items for the authenticated user:
 * 1. My open tasks & issues (`rd_ipd_tasks`, `rd_ipd_issues`)
 * 2. My pending approvals & signoffs (self + active valid business-trip delegations)
 *    aligned with production schemas for `rd_workflow_nodes`, `rd_plm_drawing_packages` +
 *    `rd_plm_package_signoffs`, `rd_plm_ecrs`, and `rd_plm_ecns` (including SoD guards)
 * 3. Cross-project due/incomplete stage deliverables (`rd_node_deliverables`)
 * 4. KPI summary counters
 *
 * Gracefully degrades with empty arrays + `degradedSources` whenever any source table is absent.
 */
export async function getWorkboxSummary(
  db: Database,
  actor: WorkboxActor,
  options: { now?: Date; dueSoonDays?: number; pendingOnly?: boolean } = {},
): Promise<WorkboxSummaryResponse> {
  if (!actor.userId || !actor.userId.trim()) {
    throw new WorkboxServiceError('UNAUTHENTICATED', 401, '请先登录研发工作台后再访问个人工作台');
  }
  const actorUserId = parseBigIntUserId(actor.userId, 'actor_user_id');
  const actorName = sanitizeWorkboxActorName(actor.name, actorUserId, actor.roles);
  const now = options.now ?? new Date();
  const nowMs = now.getTime();
  const dueSoonDays = options.dueSoonDays ?? DEFAULT_DUE_SOON_DAYS;
  const degradedSources: string[] = [];

  let activeDelegationsIn: WorkboxDelegationRecord[] = [];
  let activeDelegationsOut: WorkboxDelegationRecord[] = [];

  const [
    delegationsResult,
    projectRows,
    taskRows,
    issueRows,
    nodeRows,
    deliverableRows,
    drawingPkgRows,
    signoffRows,
    ecrRows,
    ecnRows,
  ] = await Promise.all([
    readWorkboxDelegations(db, actor, now).catch(() => null),
    options.pendingOnly ? [] : safeReadTable(db, 'rd_projects', WORKBOX_TABLES['rd_projects'], degradedSources),
    safeReadTable(db, 'rd_tasks', WORKBOX_TABLES['rd_tasks'], degradedSources),
    safeReadTable(db, 'rd_issues', WORKBOX_TABLES['rd_issues'], degradedSources),
    safeReadTable(db, 'rd_workflow_nodes', WORKBOX_TABLES['rd_workflow_nodes'], degradedSources, false, options.pendingOnly),
    options.pendingOnly ? [] : safeReadTable(db, 'rd_node_deliverables', WORKBOX_TABLES['rd_node_deliverables'], degradedSources),
    safeReadTable(db, 'rd_plm_drawing_packages', WORKBOX_TABLES['rd_plm_drawing_packages'], degradedSources),
    safeReadTable(db, 'rd_plm_drawing_signoffs', WORKBOX_TABLES.rd_plm_drawing_signoffs, degradedSources),
    safeReadTable(db, 'rd_plm_ecrs', WORKBOX_TABLES['rd_plm_ecrs'], degradedSources),
    safeReadTable(db, 'rd_plm_ecns', WORKBOX_TABLES['rd_plm_ecns'], degradedSources),
  ]);

  if (delegationsResult) {
    activeDelegationsOut = delegationsResult.items.filter((d) => d.effective_status === 'active');
    activeDelegationsIn = delegationsResult.incoming;
  } else {
    degradedSources.push('rd_approval_delegations');
  }

  const selfIdentity: ReviewerIdentity = {
    userId: actorUserId,
    name: actorName,
    roles: actor.roles,
    matchTokens: buildIdentityMatchTokens(actorName, actor.roles, Boolean(actor.dbRolesVerified)),
    isDelegated: false,
  };
  const reviewerIdentities: ReviewerIdentity[] = [
    selfIdentity,
    ...activeDelegationsIn.map((delegation) => ({
      userId: delegation.delegator_user_id,
      name: delegation.delegator_name,
      roles: [],
      matchTokens: buildIdentityMatchTokens(delegation.delegator_name, [], false),
      isDelegated: true,
      delegation,
    })),
  ];

  const projectMap = new Map<string, ProjectMeta>();
  for (const p of projectRows) {
    const pid = normalizeStr(p.work_item_id ?? p.id);
    if (!pid) continue;
    projectMap.set(pid, {
      id: pid,
      name: normalizeStr(p.name) || pid,
      stage: normalizeStr(p.stage) || '研发中',
      plannedReleaseDate: normalizeStr(p.planned_release_date) || null,
    });
  }

  const hasDrawingPackagesTable = !degradedSources.includes('rd_plm_drawing_packages');
  const drawingPkgMap = new Map<string, Record<string, any>>();
  for (const pkg of drawingPkgRows) {
    const pkgCode = normalizeStr(pkg.package_code);
    if (pkgCode) drawingPkgMap.set(pkgCode, pkg);
    const pkgId = normalizeStr(pkg.id);
    if (pkgId && !drawingPkgMap.has(pkgId)) drawingPkgMap.set(pkgId, pkg);
  }

  // ---- 1. My Open Tasks & Issues ----
  const myTasksRaw: WorkboxTaskItem[] = [];
  for (const row of taskRows) {
    const status = normalizeStr(row.status) || 'todo';
    if (CLOSED_TASK_STATUSES.has(status.toLowerCase()) || CLOSED_TASK_STATUSES.has(status)) {
      continue;
    }
    // P1-3: `rd_ipd_tasks` defaults `assignee_name` to `''`; fall back cleanly to `owner_role`
    const effectiveTaskOwnerLabel =
      normalizeStr(row.assignee_name) || normalizeStr(row.owner_role);
    const assigned = matchesIdentity(
      row.assignee_user_id ?? row.owner_user_id ?? row.user_id,
      effectiveTaskOwnerLabel,
      selfIdentity,
    );
    if (!assigned) continue;

    const projectId = normalizeStr(row.project_id ?? row.project_work_item_id);
    const proj = projectMap.get(projectId);
    const due = computeDueMeta(row.planned_end ?? row.due_date, nowMs, dueSoonDays);
    const code = normalizeStr(row.task_code) || `TASK-${row.id}`;
    const round = extractRoundNumber(row.verification_round ?? row.round, code);
    myTasksRaw.push({
      id: `task:${row.id ?? code}`,
      dedupeKey: `rd:task:${code}:r${round}`,
      round,
      source: 'task',
      code,
      title: normalizeStr(row.title) || code,
      projectId,
      projectName: proj?.name ?? (projectId || '跨项目研发'),
      phase: normalizeStr(row.phase) || proj?.stage || '开发',
      priority: normalizeStr(row.priority) || 'P1',
      status,
      assigneeName: effectiveTaskOwnerLabel || actorName,
      ...due,
      navigateTarget: {
        kind: 'ipd_task',
        refId: String(row.id ?? code),
        projectId: projectId || undefined,
        tab: 'tasks',
      },
    });
  }

  for (const row of issueRows) {
    const status = normalizeStr(row.status) || 'open';
    if (CLOSED_ISSUE_STATUSES.has(status.toLowerCase()) || CLOSED_ISSUE_STATUSES.has(status)) {
      continue;
    }
    const effectiveIssueOwner = normalizeStr(row.owner_name) || normalizeStr(row.assignee_name);
    const assigned = matchesIdentity(
      row.owner_user_id ?? row.assignee_user_id ?? row.user_id,
      effectiveIssueOwner,
      selfIdentity,
    );
    if (!assigned) continue;

    const projectId = normalizeStr(row.project_id ?? row.project_work_item_id);
    const proj = projectMap.get(projectId);
    const severity = normalizeStr(row.severity) || 'S1';
    const due = computeDueMeta(row.due_date ?? row.planned_end, nowMs, dueSoonDays, severity === 'S0');
    const code = normalizeStr(row.issue_code) || `ISS-${row.id}`;
    const round = extractRoundNumber(row.verification_round ?? row.round, code);
    myTasksRaw.push({
      id: `issue:${row.id ?? code}`,
      dedupeKey: `rd:issue:${code}:r${round}`,
      round,
      source: 'issue',
      code,
      title: normalizeStr(row.title) || code,
      projectId,
      projectName: proj?.name ?? (projectId || '跨项目缺陷'),
      phase: normalizeStr(row.source_type) || '缺陷整改',
      priority: severity,
      status,
      assigneeName: effectiveIssueOwner || actorName,
      ...due,
      navigateTarget: {
        kind: 'ipd_issue',
        refId: String(row.id ?? code),
        projectId: projectId || undefined,
        tab: 'issues',
      },
    });
  }

  // ---- 2. My Pending Approvals & Signoffs (Self + Active Incoming Delegations) ----
  const myApprovalsRaw: WorkboxApprovalItem[] = [];
  const nodeMap = new Map<string, Record<string, any>>();

  for (const node of nodeRows) {
    const status = normalizeStr(node.status);
    if (node.archived || node.is_tailored_out || CLOSED_NODE_STATUSES.includes(status)) continue;
    const projectId = normalizeStr(node.project_work_item_id ?? node.project_id);
    const nodeKey = normalizeStr(node.node_key ?? node.code ?? node.id);
    if (!options.pendingOnly && projectId && nodeKey) nodeMap.set(`${projectId}::${nodeKey}`, node);

    const isGate =
      normalizeStr(node.node_type) === 'gate' || normalizeStr(node.lane_key) === 'gate';
    if (!isGate || status === 'not_started') {
      continue;
    }

    const nodeOwnerLabel = normalizeStr(node.owner_name) || normalizeStr(node.owner_role);
    const matched = findMatchingReviewer(
      reviewerIdentities,
      'ipd_review',
      node.reviewer_user_id ?? node.owner_user_id,
      nodeOwnerLabel,
    );
    if (!matched) continue;

    const proj = projectMap.get(projectId);
    const delayDays = Number(node.delay_days ?? 0);
    // P1-3: Prefer top-level `node.planned_end` before `raw_json.planned_end` / project fallback
    const rawPlanned =
      node.planned_end ?? node.legacy_planned_end ?? node.raw_json?.planned_end ?? node.due_date ?? proj?.plannedReleaseDate;
    const due = computeDueMeta(rawPlanned, nowMs, dueSoonDays, delayDays > 0);
    const refCode = normalizeStr(node.code) || nodeKey;
    const round = extractRoundNumber(node.review_round ?? node.round);

    myApprovalsRaw.push({
      id: `ipd_review:${projectId}:${nodeKey}:${matched.userId}`,
      dedupeKey: `rd:ipd_gate:${projectId}:${nodeKey}:r${round}`,
      round,
      category: 'ipd_review',
      refCode,
      title: normalizeStr(node.name) || refCode,
      projectId: projectId || null,
      projectName: proj?.name ?? (projectId || null),
      stageLabel: normalizeStr(node.stage_label) || 'IPD 评审',
      status: status || 'doing',
      ...due,
      ...buildDelegationFields(matched),
      navigateTarget: {
        kind: 'ipd_node',
        refId: nodeKey,
        projectId: projectId || undefined,
        nodeKey,
        tab: 'flow',
      },
    });
  }

  // P0-2: Join `rd_plm_package_signoffs` with `rd_plm_drawing_packages` (`in_signoff`, current round, SoD)
  for (const signoff of signoffRows) {
    const decision = normalizeStr(signoff.decision ?? signoff.status).toLowerCase();
    if (decision && decision !== 'pending') continue;

    const pkgId =
      normalizeStr(signoff.package_id ?? signoff.drawing_package_id) || `PKG-${signoff.id}`;
    const pkg = drawingPkgMap.get(pkgId);

    if (hasDrawingPackagesTable) {
      if (!pkg) continue;
      if (normalizeStr(pkg.status) !== 'in_signoff') continue;
      if (Number(signoff.round ?? 1) !== Number(pkg.signoff_round ?? 1)) continue;

      const pkgOriginators = [
        pkg.created_by_user_id,
        pkg.owner_user_id,
        pkg.submitted_by_user_id,
      ]
        .map(normalizeStr)
        .filter(Boolean);
      if (pkgOriginators.includes(actorUserId)) continue;
    }

    const matched = findMatchingReviewer(
      reviewerIdentities,
      'drawing_signoff',
      signoff.signer_user_id,
      signoff.signer_name,
    );
    if (!matched) continue;

    const pkgLabel = pkg?.package_name ? `${pkgId} ${normalizeStr(pkg.package_name)}` : pkgId;
    const due = computeDueMeta(signoff.due_date, nowMs, dueSoonDays);
    const round = extractRoundNumber(signoff.round ?? pkg?.signoff_round);
    myApprovalsRaw.push({
      id: `drawing_signoff:${signoff.id ?? pkgId}:${matched.userId}`,
      dedupeKey: `rd:drawing_signoff:${pkgId}:r${round}`,
      round,
      category: 'drawing_signoff',
      refCode: pkgId,
      title: `${pkgLabel}（${normalizeStr(signoff.signer_role) || '会签'}）`,
      projectId: normalizeStr(signoff.project_id ?? pkg?.product_code) || null,
      projectName: normalizeStr(pkg?.product_name) || null,
      stageLabel: `第 ${Number(signoff.round ?? 1)} 轮会签`,
      status: 'pending',
      ...due,
      ...buildDelegationFields(matched),
      navigateTarget: { kind: 'drawing_pkg', refId: pkgId, tab: 'drawing_packages' },
    });
  }

  // P0-1: Real production `rd_plm_ecrs` (`status === 'evaluating'`, `evaluator_user_id` often null)
  for (const ecr of ecrRows) {
    const status = normalizeStr(ecr.status).toLowerCase();
    if (status !== 'evaluating') continue;
    const applicantUid = normalizeStr(ecr.applicant_user_id);
    if (applicantUid && applicantUid === actorUserId) continue;

    const excludeSet = applicantUid ? new Set([applicantUid]) : undefined;
    const hasExplicitEvaluator = Boolean(
      normalizeStr(ecr.evaluator_user_id) || normalizeStr(ecr.evaluator),
    );

    let matched: ReviewerIdentity | null = null;
    if (hasExplicitEvaluator) {
      matched = findMatchingReviewer(
        reviewerIdentities,
        'plm_change',
        ecr.evaluator_user_id,
        ecr.evaluator,
        excludeSet,
      );
    } else if (hasPlmEcrReviewRole(selfIdentity.roles)) {
      matched = selfIdentity;
    } else {
      matched =
        reviewerIdentities.find(
          (id) =>
            id.isDelegated &&
            id.delegation &&
            scopeCoversCategory(id.delegation.scope, 'plm_change') &&
            (!applicantUid || id.userId !== applicantUid),
        ) ?? null;
    }
    if (!matched) continue;

    const ecrNo = normalizeStr(ecr.ecr_no) || `ECR-${ecr.id}`;
    const due = computeDueMeta(ecr.due_date, nowMs, dueSoonDays);
    const round = extractRoundNumber(ecr.review_round ?? ecr.round);
    myApprovalsRaw.push({
      id: `plm_ecr:${ecrNo}:${matched.userId}`,
      dedupeKey: `rd:ecr:${ecrNo}:r${round}`,
      round,
      category: 'plm_change',
      refCode: ecrNo,
      title: normalizeStr(ecr.title) || ecrNo,
      projectId: null,
      projectName: null,
      stageLabel: 'ECR 影响评估',
      status: ecr.status,
      ...due,
      ...buildDelegationFields(matched),
      navigateTarget: { kind: 'plm_ecr', refId: ecrNo, tab: 'plm_change' },
    });
  }

  // P0-1: Real production `rd_plm_ecns` (`ccb_signoffs_json` camelCase `signerUserId`/`signer` + dept routing + initiator SoD)
  for (const ecn of ecnRows) {
    if (normalizeStr(ecn.status) !== '评审中') continue;
    const initiatorUid = normalizeStr(ecn.initiator_user_id);
    if (initiatorUid && initiatorUid === actorUserId) continue;

    const excludeSet = initiatorUid ? new Set([initiatorUid]) : undefined;
    const signoffs = parseJsonArray<Record<string, any>>(ecn.ccb_signoffs_json);

    for (const step of signoffs) {
      if (!step || typeof step !== 'object') continue;
      const stepStatus = normalizeStr(step.decision ?? step.status).toLowerCase();
      if (stepStatus && stepStatus !== 'pending' && stepStatus !== '待审') continue;

      const stepUserId = step.signerUserId ?? step.signer_user_id ?? step.user_id;
      const stepName = step.signer ?? step.signer_name ?? step.owner_name;
      const dept = normalizeStr(step.dept ?? step.role);
      const hasExplicitSigner = Boolean(normalizeStr(stepUserId) || normalizeStr(stepName));

      let matched: ReviewerIdentity | null = null;
      if (hasExplicitSigner) {
        matched = findMatchingReviewer(
          reviewerIdentities,
          'plm_change',
          stepUserId,
          stepName,
          excludeSet,
        );
      } else if (dept) {
        for (const id of reviewerIdentities) {
          if (excludeSet?.has(id.userId)) continue;
          if (id.isDelegated && id.delegation && !scopeCoversCategory(id.delegation.scope, 'plm_change')) {
            continue;
          }
          if (matchesCcbDepartment(dept, id)) {
            matched = id;
            break;
          }
        }
      }
      if (!matched) continue;

      const ecnNo = normalizeStr(ecn.ecn_no) || `ECN-${ecn.id}`;
      const due = computeDueMeta(ecn.due_date, nowMs, dueSoonDays);
      const round = extractRoundNumber(step.round ?? ecn.review_round ?? ecn.round);
      myApprovalsRaw.push({
        id: `plm_ecn:${ecnNo}:${dept || 'ccb'}:${matched.userId}`,
        dedupeKey: dept ? `rd:ecn:${ecnNo}:${dept}:r${round}` : `rd:ecn:${ecnNo}:r${round}`,
        round,
        category: 'plm_change',
        refCode: ecnNo,
        title: `${normalizeStr(ecn.title) || ecnNo}（${dept || 'CCB 会签'}）`,
        projectId: normalizeStr(ecn.feishu_proj_id) || null,
        projectName: projectMap.get(normalizeStr(ecn.feishu_proj_id))?.name ?? null,
        stageLabel: 'ECN 变更评审',
        status: '评审中',
        ...due,
        ...buildDelegationFields(matched),
        navigateTarget: { kind: 'plm_ecn', refId: ecnNo, tab: 'plm_change' },
      });
    }
  }

  // ---- 3. Cross-Project Due / Incomplete Deliverables ----
  const dueDeliverablesRaw: WorkboxDeliverableItem[] = [];
  for (const deliv of deliverableRows) {
    const verified = (deliv.last_verified_status === 'fail' ? 'block' : normalizeStr(deliv.last_verified_status) || 'pending') as
      | 'pending'
      | 'block'
      | 'pass';
    if (verified === 'pass') continue;

    const projectId = normalizeStr(deliv.project_work_item_id ?? deliv.project_id);
    const nodeKey = normalizeStr(deliv.node_key);
    const parentNode = nodeMap.get(`${projectId}::${nodeKey}`);
    // An explicit binding must not resurrect an archived or skipped parent.
    if (nodeKey && !parentNode && !degradedSources.includes('rd_workflow_nodes')) continue;

    const explicitDelivUserId = normalizeStr(deliv.bound_by_user_id ?? deliv.owner_user_id);
    const ownsDeliverable = explicitDelivUserId
      ? explicitDelivUserId === selfIdentity.userId
      : matchesIdentity(null, deliv.bound_by_role, selfIdentity) ||
        (parentNode
          ? matchesIdentity(
              parentNode.owner_user_id,
              normalizeStr(parentNode.owner_name) || normalizeStr(parentNode.owner_role),
              selfIdentity,
            )
          : false);
    if (!ownsDeliverable) continue;

    const proj = projectMap.get(projectId);
    const delayDays = Number(parentNode?.delay_days ?? 0);
    // P1-3: Include top-level `parentNode.planned_end`
    const dueRaw =
      deliv.due_date ??
      parentNode?.planned_end ??
      parentNode?.legacy_planned_end ??
      parentNode?.raw_json?.planned_end ??
      proj?.plannedReleaseDate;
    const due = computeDueMeta(dueRaw, nowMs, dueSoonDays, verified === 'block' || delayDays > 0);

    dueDeliverablesRaw.push({
      id: `deliv:${deliv.id ?? `${projectId}:${nodeKey}:${deliv.artifact_ref_id}`}`,
      projectId,
      projectName: proj?.name ?? (projectId || '研发项目'),
      nodeKey,
      nodeName: normalizeStr(parentNode?.name) || nodeKey,
      deliverableName: normalizeStr(deliv.deliverable_name) || '阶段交付件',
      artifactKind: normalizeStr(deliv.artifact_kind) || 'document',
      artifactRefId: normalizeStr(deliv.artifact_ref_id),
      isRequired: deliv.is_required !== false,
      verifiedStatus: verified,
      ...due,
      boundByRole: normalizeStr(deliv.bound_by_role) || actorName,
      navigateTarget: {
        kind: 'deliverable',
        refId: normalizeStr(deliv.artifact_ref_id) || String(deliv.id ?? nodeKey),
        projectId: projectId || undefined,
        nodeKey: nodeKey || undefined,
        tab: 'flow',
      },
    });
  }

  const myTasks = sortTasks(dedupeWorkboxTasks(myTasksRaw));
  const myApprovals = sortApprovals(dedupeWorkboxApprovals(myApprovalsRaw));
  const dueDeliverables = sortDeliverables(dueDeliverablesRaw);

  const allItems = [...myTasks, ...myApprovals, ...dueDeliverables];
  const kpi: WorkboxKpiSummary = {
    overdueCount: allItems.filter((item) => item.urgency === 'overdue').length,
    dueSoonCount: allItems.filter((item) => item.urgency === 'due_soon').length,
    pendingApprovals: myApprovals.length,
    delegatedToMeCount: myApprovals.filter((item) => item.isDelegated).length,
    totalOpen: allItems.length,
  };

  return {
    actor: { userId: actorUserId, name: actorName, roles: [...actor.roles] },
    generatedAt: now.toISOString(),
    kpi,
    myTasks,
    myApprovals,
    dueDeliverables,
    activeDelegationsOut,
    activeDelegationsIn,
    degradedSources: Array.from(new Set(degradedSources)),
  };
}
