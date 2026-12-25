import type { Database } from '@nocobase/database';
import { z } from 'zod';
import { computeWorkbenchCapabilities } from '../../shared/access-control/types';
import { calendarDay, shanghaiDay } from '../../shared/ipd/calendarDay';
import {
  calculatePlanCompletionRate, PLAN_REVIEWS, type PlanInput, type PlanNode,
  type ProjectPlanFields, type StageKey, type StageOverrides,
} from '../../shared/ipd/planCompletionRate';
import { PRODUCT_DEV_FLOW_TEMPLATE_KEY } from '../../shared/ipd/productDevFlowTemplate';
import { DEFAULT_IPD_TEMPLATE_KEY } from '../../shared/ipd/demo';
import type { IpdActor } from '../../shared/ipd/types';
import { normalizeProjectStage } from '../../shared/projectStages';
import { manualReleaseDay } from '../project-release';
import { projectScope } from '../project-scope';
import { nodeAttributes, unarchivedNodes } from '../workflow-node-query';
import {
  assertZeroPiiPayload, buildLockTxOpts, IpdServiceError, parseJsonObject, requireCollection,
  runInTransaction, toIsoString, toPlainRow,
} from './ipd-error';

type Row = Record<string, unknown>;
const action = 'stage_baseline_updated';
const projectIdSchema = z.string().trim().min(1).max(120);
const dates = z.object({
  plannedEnd: z.string().date().nullable().optional(),
  actualEnd: z.string().date().nullable().optional(),
}).strict();
const updateSchema = dates.extend({
  projectId: projectIdSchema,
  stageKey: z.enum(['charter', 'concept', 'plan', 'develop', 'verify', 'release']),
  expectedLockVersion: z.number().int().positive().safe(),
  reason: z.string().trim().min(1).max(600),
  approved: z.boolean().default(false),
}).strict().refine(input => input.plannedEnd !== undefined || input.actualEnd !== undefined);

function planInput(project: Row, asOf: string, evidence: Evidence): PlanInput {
  const raw = parseJsonObject(project.raw_json);
  const snapshot = parseJsonObject(raw?.project);
  const stage = String(project.stage || snapshot?.st || '');
  const category = project.project_category || snapshot?.category || raw?.projectCategory;
  const templateKey = String(project.template_key || raw?.templateKey || snapshot?.templateKey || '');
  const templateName = [project.template_name, snapshot?.tpl, category, snapshot?.projectType].filter(Boolean).join(' ');
  const start = calendarDay(parseJsonObject(raw?.roadmap)?.start);
  const { earliestStart, nodes, baselines, unapprovedChangeAnomaly, recordAnomalies } = evidence;
  return {
    asOf, nodes, baselines, unapprovedChangeAnomaly, recordAnomalies,
    scheduledStart: earliestStart && (!start || earliestStart < start) ? earliestStart : start,
    templateKey, templateName,
    terminated: [project.status, stage, category].some(value => /^(?:terminated|cancell?ed|已?终止|已?取消)$/i.test(String(value))),
    stage: stage && normalizeProjectStage(stage, '', '', PRODUCT_DEV_FLOW_TEMPLATE_KEY).key,
  };
}

function projectPlan(project: Row, input: PlanInput): ProjectPlanFields {
  const summary = calculatePlanCompletionRate(input);
  return {
    projectGradeLabel: project.is_key_project ? '公司级' : '部门级',
    planCompletionRate: summary.rate, warningLevel: summary.warningLevel,
    planCompletionSummary: summary, stageBaselines: summary.stageBaselines,
  };
}

type Evidence = {
  nodes: PlanNode[];
  earliestStart: string | null;
  baselines: StageOverrides;
  unapprovedChangeAnomaly: boolean;
  recordAnomalies: string[];
};

// Legacy rows may have no version. Reads and writes must agree on version 1.
function projectVersion(project: Row) {
  return Number(project.lock_version ?? 1);
}

// The list can skip workflow nodes only when neither the release schedule nor
// the plan can use them. Bundled projects own their schedule and have no formal
// reviews until a local template is applied (any sync marks the row live). The
// legacy native template has none either, but an undated one derives its release.
export function needsPlanNodes(project: Row) {
  if (project.data_source === 'seed') return !!project.template_key;
  return !(project.source === 'native' && project.template_key === DEFAULT_IPD_TEMPLATE_KEY && manualReleaseDay(project));
}

// Batch by visible project IDs. The immutable audit stream stores only explicit
// overrides, so an actual-only edit never freezes a future upstream plan date.
async function loadEvidence(db: Database, projects: Row[], nodes: unknown[], audits?: unknown[], transaction?: unknown) {
  const groups = new Map<string, Evidence>();
  for (const row of projects) {
    groups.set(String(row.work_item_id), {
      nodes: [], earliestStart: null, baselines: {}, unapprovedChangeAnomaly: false, recordAnomalies: [],
    });
  }
  for (const record of nodes) {
    const row = toPlainRow(record);
    const group = groups.get(String(row.project_work_item_id));
    if (!group || row.archived || row.deleted_at) continue;
    const raw = parseJsonObject(row.raw_json);
    const start = calendarDay(row.planned_start ?? raw?.es);
    if (!row.is_tailored_out && start && (!group.earliestStart || start < group.earliestStart)) group.earliestStart = start;
    const nodeKey = String(row.node_key || raw?.k || '');
    if (!PLAN_REVIEWS.some(review => review.nodeKey === nodeKey)) continue;
    group.nodes.push({
      nodeKey, isTailoredOut: row.is_tailored_out === true,
      status: String(row.status ?? raw?.s ?? ''),
      plannedEnd: calendarDay(row.planned_end ?? raw?.ef),
      actualEnd: calendarDay(row.actual_end ?? raw?.af),
    });
  }
  // Without a formal review there is nothing to schedule from. This also keeps
  // T0 identical whether or not the caller loaded the project's other nodes.
  for (const group of groups.values()) if (!group.nodes.length) group.earliestStart = null;

  const reviewIds = [...groups.keys()].filter(id => groups.get(id)!.nodes.length);
  // A manual baseline increments the project version even if its workflow
  // has no formal nodes yet, or has subsequently been replaced.
  const baselineIds = projects.filter(row =>
    Number(row.lock_version) > 1 || groups.get(String(row.work_item_id))!.nodes.length,
  ).map(row => String(row.work_item_id));
  const [roundRows, changes] = await Promise.all([
    reviewIds.length ? db.getCollection('rd_ipd_formal_review_rounds')?.model.findAll({
      where: { project_id: reviewIds, node_key: PLAN_REVIEWS.map(r => r.nodeKey) },
      attributes: ['project_id', 'node_key', 'round_no', 'status', 'closed_at'],
      order: [['round_no', 'ASC']], raw: true, transaction,
    }) ?? [] : [],
    audits ?? (baselineIds.length ? db.getCollection('rd_node_audit_logs')?.model.findAll({
      where: { project_work_item_id: baselineIds, action }, order: [['id', 'DESC']],
      attributes: ['project_work_item_id', 'node_key', 'action', 'after_json'], raw: true, transaction,
    }) ?? [] : []),
  ]);
  for (const record of roundRows) {
    const row = toPlainRow(record);
    const node = groups.get(String(row.project_id))?.nodes.find(item => item.nodeKey === row.node_key);
    if (!node) continue;
    node.status = String(row.status);
    node.actualEnd = row.status === 'passed' ? calendarDay(row.closed_at) : null;
  }
  for (const record of changes) {
    const row = toPlainRow(record);
    if (row.action !== action) continue;
    const group = groups.get(String(row.project_work_item_id));
    const review = PLAN_REVIEWS.find(item => item.nodeKey === row.node_key);
    if (!group || !review) continue;
    const after = parseJsonObject(row.after_json);
    if (after?.unapprovedChangeAnomaly === true) group.unapprovedChangeAnomaly = true;
    if (group.baselines[review.stageKey]) continue;
    // A malformed record falls back to the previous valid one and is reported.
    const overrides = dates.safeParse(after?.overrides);
    if (overrides.success) group.baselines[review.stageKey] = overrides.data;
    else {
      const message = review.label + '基线变更记录无效，请核对';
      if (!group.recordAnomalies.includes(message)) group.recordAnomalies.push(message);
    }
  }
  return groups;
}

export async function projectPlans(db: Database, projects: Row[], nodes: unknown[], now = Date.now(), audits?: unknown[]) {
  const groups = await loadEvidence(db, projects, nodes, audits);
  const plans = new Map<string, ProjectPlanFields>();
  const today = shanghaiDay(now);
  for (const project of projects) {
    const id = String(project.work_item_id);
    plans.set(id, projectPlan(project, planInput(project, today, groups.get(id)!)));
  }
  return plans;
}

async function readProject(db: Database, projectId: string, transaction?: unknown) {
  await projectScope(db)?.requireProject(projectId);
  const row = await requireCollection(db, 'rd_projects').model.findOne({
    where: { work_item_id: projectId }, ...buildLockTxOpts(transaction),
  });
  if (!row || toPlainRow(row).deleted_at) throw new IpdServiceError('PROJECT_NOT_FOUND', 404, '未找到研发项目');
  return toPlainRow(row);
}

async function stageEvidence(db: Database, project: Row, transaction?: unknown) {
  const projectId = String(project.work_item_id);
  const [nodes, changes] = await Promise.all([
    requireCollection(db, 'rd_workflow_nodes').model.findAll({
      where: { project_work_item_id: projectId, ...unarchivedNodes(db) },
      attributes: nodeAttributes(db, ['project_work_item_id', 'node_key', 'planned_start', 'planned_end',
        'actual_end', 'status', 'is_tailored_out', 'archived', 'deleted_at'], ['k', 's', 'es', 'ef', 'af']),
      transaction, raw: true,
    }),
    requireCollection(db, 'rd_node_audit_logs').model.findAll({
      where: { project_work_item_id: projectId, action }, transaction, order: [['id', 'DESC']],
    }),
  ]);
  const groups = await loadEvidence(db, [project], nodes, changes, transaction);
  return { evidence: groups.get(projectId)!, changes };
}

function mapChange(record: unknown) {
  const row = toPlainRow(record);
  const after = parseJsonObject(row.after_json);
  return {
    id: row.id, stageKey: after?.stageKey, actorUserId: row.actor_user_id, actorRole: row.actor_role,
    createdAt: toIsoString(row.createdAt ?? row.created_at), reason: after?.reason, approved: after?.approved,
    unapprovedChangeAnomaly: after?.unapprovedChangeAnomaly, before: parseJsonObject(row.before_json), after,
  };
}

export async function getStageBaseline(db: Database, id: unknown, now = Date.now()) {
  const parsed = projectIdSchema.safeParse(id);
  if (!parsed.success) throw new IpdServiceError('INVALID_INPUT', 400, '请指定项目');
  const projectId = parsed.data;
  const project = await readProject(db, projectId);
  const { evidence, changes } = await stageEvidence(db, project);
  return {
    projectId, lockVersion: projectVersion(project),
    ...projectPlan(project, planInput(project, shanghaiDay(now), evidence)),
    changes: changes.map(mapChange),
  };
}

function snapshot(plan: ProjectPlanFields, stageKey: StageKey, lockVersion: number) {
  const stage = plan.stageBaselines.find(item => item.stageKey === stageKey)!;
  return {
    ...stage, lockVersion, planCompletionRate: plan.planCompletionRate,
    score: plan.planCompletionSummary.items.find(item => item.stageKey === stageKey)?.score ?? null,
  };
}

export async function updateStageBaseline(db: Database, body: unknown, actor: IpdActor, now = Date.now()) {
  if (!actor.userId?.trim() || !computeWorkbenchCapabilities([actor.role]).capabilities.canFreezeBaseline) {
    throw new IpdServiceError('FORBIDDEN_WRITE_ROLE', 403, '需要项目基线管理权限');
  }
  const parsed = updateSchema.safeParse(body);
  if (!parsed.success) throw new IpdServiceError('INVALID_INPUT', 400, '阶段、日期、原因或项目版本无效');
  const { projectId, stageKey, expectedLockVersion, reason, approved, ...patch } = parsed.data;
  assertZeroPiiPayload({ reason }, '阶段基线变更原因');
  const conflict = () => new IpdServiceError('VERSION_CONFLICT', 409, '项目已更新，请刷新后重试');
  return runInTransaction(db, async transaction => {
    const project = await readProject(db, projectId, transaction);
    if (projectVersion(project) !== expectedLockVersion) throw conflict();
    const { evidence } = await stageEvidence(db, project, transaction);
    const input = planInput(project, shanghaiDay(now), evidence);
    const before = snapshot(projectPlan(project, input), stageKey, expectedLockVersion);
    const overrides = { ...evidence.baselines[stageKey], ...patch };
    const unapprovedChangeAnomaly = project.is_key_project === true && !approved &&
      patch.plannedEnd !== undefined && patch.plannedEnd !== before.plannedEnd;
    const plan = projectPlan(project, {
      ...input, baselines: { ...input.baselines, [stageKey]: overrides },
      unapprovedChangeAnomaly: evidence.unapprovedChangeAnomaly || unapprovedChangeAnomaly,
    });
    const lockVersion = expectedLockVersion + 1;
    const [count] = await requireCollection(db, 'rd_projects').model.update(
      { lock_version: lockVersion },
      { where: { work_item_id: projectId, lock_version: project.lock_version ?? null }, transaction },
    );
    if (count !== 1) throw conflict();
    const change = await requireCollection(db, 'rd_node_audit_logs').model.create({
      project_work_item_id: projectId, node_key: before.nodeKey, action,
      actor_user_id: actor.userId, actor_role: actor.role, source_channel: 'workbench',
      before_json: before,
      after_json: { ...snapshot(plan, stageKey, lockVersion), overrides, reason, approved, unapprovedChangeAnomaly },
    }, { transaction });
    return { projectId, lockVersion, ...plan, change: mapChange(change) };
  });
}
