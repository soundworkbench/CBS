import type { Database } from '@nocobase/database';
import type {
  RoadmapDelayPropagationAlert,
  RoadmapDependencyRecord,
  RoadmapDependencyStatus,
  RoadmapDependencyType,
  RoadmapRiskLevel,
} from '../../shared/commercial-loop/index';
import { toIsoTimestamp, toPlainRow } from './errors';

export interface DirectedEdgeLike {
  id?: number;
  upstream_project_id: number;
  downstream_project_id: number;
  status?: RoadmapDependencyStatus;
}

/**
 * Pure DFS directed-graph cycle detector for multi-generation product roadmaps.
 * Detects self-loops (A -> A) and transitive cycles (A -> B -> C -> A).
 */
export function detectDependencyCycle(
  existingEdges: readonly DirectedEdgeLike[],
  candidate: { upstream_project_id: number; downstream_project_id: number; excludeId?: number },
): { hasCycle: boolean; cyclePath: number[] } {
  const { upstream_project_id: u, downstream_project_id: d, excludeId } = candidate;
  if (u === d) {
    return { hasCycle: true, cyclePath: [u, d] };
  }

  const adj = new Map<number, number[]>();
  for (const edge of existingEdges) {
    if (excludeId !== undefined && edge.id === excludeId) continue;
    if (edge.status === 'resolved') continue;
    const list = adj.get(edge.upstream_project_id) ?? [];
    list.push(edge.downstream_project_id);
    adj.set(edge.upstream_project_id, list);
  }

  const visited = new Set<number>();
  const path: number[] = [];

  function dfs(current: number): boolean {
    if (current === u) {
      path.push(current);
      return true;
    }
    if (visited.has(current)) return false;
    visited.add(current);
    path.push(current);
    for (const next of adj.get(current) ?? []) {
      if (dfs(next)) return true;
    }
    path.pop();
    return false;
  }

  if (dfs(d)) {
    return { hasCycle: true, cyclePath: [u, ...path] };
  }
  return { hasCycle: false, cyclePath: [] };
}

export function mapRoadmapDepRecord(row: unknown): RoadmapDependencyRecord {
  const p = toPlainRow(row);
  return {
    id: Number(p.id),
    upstream_project_id: Number(p.upstream_project_id),
    upstream_milestone: String(p.upstream_milestone ?? ''),
    downstream_project_id: Number(p.downstream_project_id),
    downstream_milestone: String(p.downstream_milestone ?? ''),
    dependency_type: (p.dependency_type ?? 'finish_to_start') as RoadmapDependencyType,
    lag_days: Number(p.lag_days ?? 0),
    risk_level: (p.risk_level ?? 'medium') as RoadmapRiskLevel,
    status: (p.status ?? 'active') as RoadmapDependencyStatus,
    notes: p.notes === null || p.notes === undefined ? null : String(p.notes),
    lock_version: Number(p.lock_version ?? 1),
    created_by_name: String(p.created_by_name ?? 'PDT经理'),
    created_at: toIsoTimestamp(p.created_at ?? p.createdAt),
    updated_at: toIsoTimestamp(p.updated_at ?? p.updatedAt),
  };
}

interface ProjectMeta {
  id: number;
  work_item_id: string;
  name: string;
  overdue_days: number;
  status: string;
}

interface WorkflowNodeMeta {
  project_work_item_id: string;
  node_key: string;
  code: string;
  name: string;
  stage_label: string;
  status: string;
  delay_days: number;
  progress_done: number;
  progress_total: number;
  actual_start: string | null;
  actual_end: string | null;
  cbb_ready: boolean | null;
  cert_ready: boolean | null;
}

async function loadProjectsAndNodes(
  db: Database,
  referencedProjectIds: readonly number[],
): Promise<{
  projectsById: Map<number, ProjectMeta>;
  nodesByWorkItemId: Map<string, WorkflowNodeMeta[]>;
}> {
  const projectsById = new Map<number, ProjectMeta>();
  const nodesByWorkItemId = new Map<string, WorkflowNodeMeta[]>();
  const uniqueProjectIds = Array.from(
    new Set(referencedProjectIds.filter((id) => Number.isSafeInteger(id))),
  );

  const projCol = db.getCollection('rd_projects');
  const nodeCol = db.getCollection('rd_workflow_nodes');

  // Scope rd_projects to ONLY referenced IDs with lean raw projection (skips huge raw_json blobs)
  const projRows =
    projCol?.model && typeof projCol.model.findAll === 'function'
      ? await projCol.model.findAll({
          ...(uniqueProjectIds.length > 0 ? { where: { id: uniqueProjectIds } } : {}),
          attributes: ['id', 'work_item_id', 'name', 'overdue_days', 'status'],
          raw: true,
        })
      : [];

  const workItemIds: string[] = [];
  for (const r of projRows) {
    const p = toPlainRow(r);
    const id = Number(p.id);
    if (!Number.isSafeInteger(id)) continue;
    const workItemId = String(p.work_item_id ?? '').trim();
    if (workItemId) workItemIds.push(workItemId);
    projectsById.set(id, {
      id,
      work_item_id: workItemId,
      name: String(p.name ?? `项目#${id}`),
      overdue_days: Math.max(0, Number(p.overdue_days ?? 0) || 0),
      status: String(p.status ?? 'open'),
    });
  }

  // Scope rd_workflow_nodes to ONLY the referenced projects' work_item_ids
  const nodeRows =
    workItemIds.length > 0 && nodeCol?.model && typeof nodeCol.model.findAll === 'function'
      ? await nodeCol.model.findAll({
          where: { project_work_item_id: workItemIds },
          attributes: [
            'project_work_item_id',
            'node_key',
            'code',
            'name',
            'stage_label',
            'status',
            'delay_days',
            'progress_done',
            'progress_total',
            'actual_start',
            'actual_end',
            'raw_json',
          ],
          raw: true,
        })
      : [];

  for (const r of nodeRows) {
    const p = toPlainRow(r);
    const key = String(p.project_work_item_id ?? '').trim();
    if (!key) continue;
    const list = nodesByWorkItemId.get(key) ?? [];
    const rawObj =
      p.raw_json && typeof p.raw_json === 'object'
        ? (p.raw_json as Record<string, unknown>)
        : null;
    const actualStart =
      typeof p.actual_start === 'string' && p.actual_start.trim()
        ? p.actual_start.trim()
        : null;
    const actualEnd =
      typeof p.actual_end === 'string' && p.actual_end.trim()
        ? p.actual_end.trim()
        : null;
    list.push({
      project_work_item_id: key,
      node_key: String(p.node_key ?? ''),
      code: String(p.code ?? ''),
      name: String(p.name ?? ''),
      stage_label: String(p.stage_label ?? ''),
      status: String(p.status ?? 'doing').trim().toLowerCase(),
      delay_days: Math.max(0, Number(p.delay_days ?? 0) || 0),
      progress_done: Math.max(0, Number(p.progress_done ?? 0) || 0),
      progress_total: Math.max(0, Number(p.progress_total ?? 0) || 0),
      actual_start: actualStart,
      actual_end: actualEnd,
      cbb_ready: typeof rawObj?.cbb_ready === 'boolean' ? rawObj.cbb_ready : null,
      cert_ready: typeof rawObj?.cert_ready === 'boolean' ? rawObj.cert_ready : null,
    });
    nodesByWorkItemId.set(key, list);
  }

  return { projectsById, nodesByWorkItemId };
}

/**
 * Canonical IPD milestone sequence rank for accurate milestone-level causal propagation.
 * Returns `null` when a custom milestone name has no recognized IPD phase token.
 */
export function resolveMilestoneRank(milestone: string): number | null {
  const normalized = milestone.trim().toLowerCase();
  if (!normalized) return null;

  const patterns: Array<[RegExp, number]> = [
    [/\b(?:cdcp|dcp1)\b|立项|概念/, 10],
    [/\btr1\b/, 15],
    [/\btr2\b/, 20],
    [/\b(?:pdcp|dcp2)\b|计划/, 25],
    [/\btr3\b/, 30],
    [/\btr4a\b/, 45],
    [/\btr4\b|开发/, 40],
    [/\btr5\b|验证/, 50],
    [/\b(?:tr6|pvt)\b|试产/, 60],
    [/\b(?:adcp|ga)\b|发布|量产/, 70],
  ];

  for (const [re, rank] of patterns) {
    if (re.test(normalized)) return rank;
  }
  return null;
}

function normalizeToken(raw: string): string {
  return raw.trim().toLowerCase();
}

function extractLeadingCode(milestone: string): string | null {
  const match = /^([A-Za-z0-9_-]+)(?:\s|$)/.exec(milestone.trim());
  return match ? match[1]!.toLowerCase() : null;
}

interface UpstreamGateState {
  gateSatisfied: boolean;
  directDelayDays: number;
}

/**
 * Supports both Native IPD (`in_progress` / `pre_review` / `done`) and Meegle-synced (`doing` / `finished`)
 * workflow node statuses, plus explicit `actual_start` / `actual_end` timestamps.
 */
const COMPLETED_NODE_STATUSES = new Set(['done', 'finished']);
const INCOMPLETE_NODE_STATUSES = new Set([
  'not_started',
  'pending',
  'in_progress',
  'pre_review',
  'doing',
  'blocked',
]);
const STARTED_NODE_STATUSES = new Set([
  'in_progress',
  'pre_review',
  'doing',
  'done',
  'finished',
]);
const NOT_STARTED_NODE_STATUSES = new Set(['not_started', 'pending']);

function isNodeCompleted(node: WorkflowNodeMeta): boolean {
  if (COMPLETED_NODE_STATUSES.has(node.status)) return true;
  // Explicit non-completed status (e.g. reopened to in_progress/pre_review/doing/pending/blocked)
  // takes strict precedence over any leftover historical actual_end timestamp.
  if (INCOMPLETE_NODE_STATUSES.has(node.status)) return false;
  return Boolean(node.actual_end);
}

function isNodeStarted(node: WorkflowNodeMeta): boolean {
  if (STARTED_NODE_STATUSES.has(node.status)) return true;
  if (node.status === 'blocked') {
    // Distinguish post-start blocked (has valid actual_start -> already started, SS satisfied)
    // from pre-start blocked (no actual_start -> SS still blocked and propagates delay).
    return Boolean(node.actual_start);
  }
  if (NOT_STARTED_NODE_STATUSES.has(node.status)) return false;
  return Boolean(node.actual_start) || Boolean(node.actual_end);
}

function isNodeGateSatisfied(
  node: WorkflowNodeMeta,
  dependencyType: RoadmapDependencyType,
): boolean {
  if (dependencyType === 'start_to_start') {
    // Once an upstream node has started (native in_progress/pre_review/done, Meegle doing/finished, or actual_start), SS is satisfied!
    return isNodeStarted(node);
  }
  const deliverablesComplete =
    node.progress_total === 0 || node.progress_done >= node.progress_total;
  if (dependencyType === 'cbb_ready') {
    if (node.cbb_ready === true) return true;
    if (node.cbb_ready === false) return false;
    return isNodeCompleted(node) && deliverablesComplete;
  }
  if (dependencyType === 'cert_ready') {
    if (node.cert_ready === true) return true;
    if (node.cert_ready === false) return false;
    return isNodeCompleted(node) && deliverablesComplete;
  }
  // finish_to_start
  return isNodeCompleted(node);
}

/**
 * Evaluates actual upstream node readiness AND direct delay strictly via canonical
 * `rd_projects.work_item_id = rd_workflow_nodes.project_work_item_id` and exact node identity.
 * When `gateSatisfied` is true at a hop, NEITHER direct NOR inherited delay may cross that hop.
 */
function evaluateUpstreamGateState(
  dep: RoadmapDependencyRecord,
  projectsById: Map<number, ProjectMeta>,
  nodesByWorkItemId: Map<string, WorkflowNodeMeta[]>,
): UpstreamGateState {
  const proj = projectsById.get(dep.upstream_project_id);
  if (!proj || !proj.work_item_id) {
    return { gateSatisfied: false, directDelayDays: 0 };
  }

  const nodes = nodesByWorkItemId.get(proj.work_item_id) ?? [];
  const target = normalizeToken(dep.upstream_milestone);
  const leadingCode = extractLeadingCode(dep.upstream_milestone);

  // Priority 1: exact normalized match on node_key, code, name, or stage_label
  let matched = nodes.filter((n) => {
    const fields = [n.node_key, n.code, n.name, n.stage_label].map(normalizeToken);
    return fields.includes(target);
  });

  // Priority 2: exact token match on leading milestone code (e.g. "TR4 硬件冻结" -> code "TR4"), never matching "TR4A"/"TR40"
  if (matched.length === 0 && leadingCode) {
    matched = nodes.filter(
      (n) => normalizeToken(n.code) === leadingCode || normalizeToken(n.node_key) === leadingCode,
    );
  }

  if (matched.length > 0) {
    const gateSatisfied =
      dep.dependency_type === 'start_to_start'
        ? matched.some((n) => isNodeGateSatisfied(n, dep.dependency_type))
        : matched.every((n) => isNodeGateSatisfied(n, dep.dependency_type));

    if (gateSatisfied) {
      return { gateSatisfied: true, directDelayDays: 0 };
    }

    let maxNodeDelay = 0;
    for (const n of matched) {
      if (!isNodeGateSatisfied(n, dep.dependency_type) && n.delay_days > maxNodeDelay) {
        maxNodeDelay = n.delay_days;
      }
    }
    return { gateSatisfied: false, directDelayDays: maxNodeDelay };
  }

  if (COMPLETED_NODE_STATUSES.has(proj.status.trim().toLowerCase())) {
    return { gateSatisfied: true, directDelayDays: 0 };
  }
  if (nodes.length === 0 && proj.overdue_days > 0) {
    return {
      gateSatisfied: false,
      directDelayDays: dep.dependency_type === 'start_to_start' ? 0 : proj.overdue_days,
    };
  }
  return { gateSatisfied: false, directDelayDays: 0 };
}

/**
 * Applies dependency-type and lag-days adjustment to an upstream delay.
 * - `lag_days > 0`: mandatory handoff/integration lag adds onto active upstream slip.
 * - `lag_days < 0`: parallel lead/buffer absorbs slip down to 0 (no alert if absorbed).
 * - Zero upstream delay always yields 0 propagated delay.
 */
export function applyDependencyDelayTransmission(
  upstreamDelayDays: number,
  lagDays: number,
  _dependencyType: RoadmapDependencyType,
): number {
  if (upstreamDelayDays <= 0) return 0;
  return Math.max(0, upstreamDelayDays + lagDays);
}

interface IncomingMilestoneDelay {
  milestone: string;
  normalizedMilestone: string;
  rank: number | null;
  delayDays: number;
}

function resolveInheritedMilestoneDelay(
  incomingList: readonly IncomingMilestoneDelay[] | undefined,
  upstreamMilestone: string,
): number {
  if (!incomingList || incomingList.length === 0) return 0;
  const outNorm = normalizeToken(upstreamMilestone);
  const outCode = extractLeadingCode(upstreamMilestone);
  const outRank = resolveMilestoneRank(upstreamMilestone);

  let maxInherited = 0;
  for (const inc of incomingList) {
    const exactMatch =
      inc.normalizedMilestone === outNorm ||
      (outCode !== null && extractLeadingCode(inc.milestone) === outCode);
    const causalOrderMatch =
      inc.rank !== null && outRank !== null && inc.rank <= outRank;

    if ((exactMatch || causalOrderMatch) && inc.delayDays > maxInherited) {
      maxInherited = inc.delayDays;
    }
  }
  return maxInherited;
}

/**
 * Joins `rd_roadmap_dependencies` with `rd_projects` + `rd_workflow_nodes` via canonical
 * `work_item_id`, computing milestone-ordered, dependency-type & lag-aware DAG delay propagation.
 */
export async function computeRoadmapDelayPropagation(
  db: Database,
  allDeps: readonly RoadmapDependencyRecord[],
): Promise<RoadmapDelayPropagationAlert[]> {
  if (allDeps.length === 0) return [];
  const referencedProjectIds: number[] = [];
  for (const dep of allDeps) {
    referencedProjectIds.push(dep.upstream_project_id, dep.downstream_project_id);
  }
  const { projectsById, nodesByWorkItemId } = await loadProjectsAndNodes(db, referencedProjectIds);

  const gateStateByDepId = new Map<number, UpstreamGateState>();
  for (const dep of allDeps) {
    const state: UpstreamGateState =
      dep.status === 'resolved'
        ? { gateSatisfied: true, directDelayDays: 0 }
        : evaluateUpstreamGateState(dep, projectsById, nodesByWorkItemId);
    gateStateByDepId.set(dep.id, state);
  }

  // Milestone-level fixed-point propagation along acyclic DAG, gated per-hop by actual node readiness
  const incomingByProject = new Map<number, Map<string, IncomingMilestoneDelay>>();

  const maxPasses = Math.max(1, allDeps.length);
  for (let pass = 0; pass < maxPasses; pass++) {
    let changed = false;
    for (const dep of allDeps) {
      if (dep.status === 'resolved') continue;
      const gateState = gateStateByDepId.get(dep.id);
      if (!gateState || gateState.gateSatisfied) continue;

      const incomingList = Array.from(incomingByProject.get(dep.upstream_project_id)?.values() ?? []);
      const inherited = resolveInheritedMilestoneDelay(incomingList, dep.upstream_milestone);
      const effectiveUpstream = Math.max(gateState.directDelayDays, inherited);
      const transmitted = applyDependencyDelayTransmission(
        effectiveUpstream,
        dep.lag_days,
        dep.dependency_type,
      );
      if (transmitted <= 0) continue;

      let downMap = incomingByProject.get(dep.downstream_project_id);
      if (!downMap) {
        downMap = new Map();
        incomingByProject.set(dep.downstream_project_id, downMap);
      }
      const downNorm = normalizeToken(dep.downstream_milestone);
      const prev = downMap.get(downNorm);
      if (!prev || transmitted > prev.delayDays) {
        downMap.set(downNorm, {
          milestone: dep.downstream_milestone,
          normalizedMilestone: downNorm,
          rank: resolveMilestoneRank(dep.downstream_milestone),
          delayDays: transmitted,
        });
        changed = true;
      }
    }
    if (!changed) break;
  }

  return allDeps.map((dep) => {
    const upProj = projectsById.get(dep.upstream_project_id);
    const downProj = projectsById.get(dep.downstream_project_id);
    const upName = upProj?.name ?? `项目#${dep.upstream_project_id}`;
    const downName = downProj?.name ?? `项目#${dep.downstream_project_id}`;

    const gateState = gateStateByDepId.get(dep.id) ?? { gateSatisfied: false, directDelayDays: 0 };
    const blockedBySatisfiedGate = dep.status === 'resolved' || gateState.gateSatisfied;
    const incomingList = blockedBySatisfiedGate
      ? []
      : Array.from(incomingByProject.get(dep.upstream_project_id)?.values() ?? []);
    const inheritedDelay = blockedBySatisfiedGate
      ? 0
      : resolveInheritedMilestoneDelay(incomingList, dep.upstream_milestone);
    const upstreamDelayDays = blockedBySatisfiedGate
      ? 0
      : Math.max(gateState.directDelayDays, inheritedDelay);
    const propagatedDelayDays = blockedBySatisfiedGate
      ? 0
      : applyDependencyDelayTransmission(upstreamDelayDays, dep.lag_days, dep.dependency_type);

    let severity: 'normal' | 'warning' | 'redline' = 'normal';
    let redlineAlert = false;
    if (dep.status !== 'resolved' && propagatedDelayDays > 0) {
      if (dep.status === 'active') {
        redlineAlert = true;
        severity = 'redline';
      } else {
        severity = 'warning';
      }
    }

    const impactSummary =
      propagatedDelayDays > 0
        ? `上游「${upName} · ${dep.upstream_milestone}」延期 ${upstreamDelayDays} 天（时滞 ${dep.lag_days} 天），已向下游「${downName} · ${dep.downstream_milestone}」传导 ${propagatedDelayDays} 天`
        : `上游「${upName} · ${dep.upstream_milestone}」未对下游里程碑形成延期传导`;

    return {
      dependency_id: dep.id,
      upstream_project_id: dep.upstream_project_id,
      upstream_project_name: upName,
      upstream_milestone: dep.upstream_milestone,
      upstream_delay_days: upstreamDelayDays,
      downstream_project_id: dep.downstream_project_id,
      downstream_project_name: downName,
      downstream_milestone: dep.downstream_milestone,
      dependency_type: dep.dependency_type,
      lag_days: dep.lag_days,
      propagated_delay_days: propagatedDelayDays,
      redline_alert: redlineAlert,
      severity,
      risk_level: dep.risk_level,
      status: dep.status,
      impact_summary: impactSummary,
    };
  });
}
