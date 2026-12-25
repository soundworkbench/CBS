import { randomUUID } from 'node:crypto';
import type { Database } from '@nocobase/database';
import type { IpdActor } from '../../shared/ipd/types';
import {
  assertZeroPiiPayload, buildLockTxOpts, IpdServiceError, isUniqueConstraintError, parseJsonArray, parseJsonObject,
  requireCollection, runInTransaction, toPlainRow,
} from '../ipd/ipd-error';
import { applyApprovedDelays, lockedBaseline, readProject, type ReviewDelay } from '../ipd/stage-baseline-service';
import type { NotificationApp } from '../ipd-ops/work-item-notices';
import { projectScope } from '../project-scope';
import { approvalSteps, decision, detailQuery, draft, evaluateProposal, listQuery, transition, validate, type Step } from './approval';
import { REQUESTS } from './collections';
import { currentStep, notifyPlanChange } from './notifications';
import { readCalendar, readRules } from './rules';

type Row = Record<string, unknown>;
const conflict = () => new IpdServiceError('VERSION_CONFLICT', 409, '申请状态、项目版本或节点排期已变化，请刷新后重试');
const forbidden = () => new IpdServiceError('PLAN_CHANGE_FORBIDDEN', 403, '无权操作该申请');

function detail(row: Row) {
  return {
    requestNo: row.request_no, projectId: row.project_id, projectGrade: row.project_grade,
    lockVersion: Number(row.lock_version), status: row.status, applicantUserId: row.applicant_user_id,
    isSpecialApproval: row.is_special_approval, isPostDevReview: row.is_post_dev_review,
    reason: row.reason, versions: row.versions_json, impact: row.impact_json, checklist: row.checklist_json,
    approvalSteps: row.approval_steps_json, ruleVersion: row.rule_version, ruleSnapshot: row.rule_snapshot_json,
    baseProjectLockVersion: row.base_project_lock_version, submittedAt: row.submitted_at, decidedAt: row.decided_at,
    lastRemindedAt: row.last_reminded_at, createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

export async function listPlanChanges(db: Database, query: unknown) {
  const { projectId, status } = validate(listQuery, query);
  if (projectId) await readProject(db, projectId);
  const rows = await requireCollection(db, REQUESTS).model.findAll({
    where: { ...(projectId && { project_id: projectId }), ...(status && { status }) }, order: [['id', 'DESC']], raw: true,
  });
  return { total: rows.length, items: rows.map(row => detail(toPlainRow(row))) };
}

async function find(db: Database, projectId: string, requestNo: string, transaction?: unknown) {
  const record = await requireCollection(db, REQUESTS).model.findOne({
    where: { project_id: projectId, request_no: requestNo }, ...buildLockTxOpts(transaction),
  });
  if (!record) throw new IpdServiceError('PLAN_CHANGE_NOT_FOUND', 404, '未找到计划变更申请');
  return toPlainRow(record);
}

export async function getPlanChange(db: Database, query: unknown) {
  const { projectId, requestNo } = validate(detailQuery, query);
  await readProject(db, projectId);
  return detail(await find(db, projectId, requestNo));
}

async function persist(db: Database, actor: IpdActor, transaction: unknown, before: Row | undefined,
  values: Row, action: string, source = 'workbench') {
  const model = requireCollection(db, REQUESTS).model;
  const now = new Date();
  const patch = { ...values, updated_at: now, lock_version: Number(before?.lock_version ?? 0) + 1 };
  let row: Row;
  try {
    if (before) {
      const where = { request_no: before.request_no, project_id: before.project_id, lock_version: before.lock_version };
      const [count] = await model.update(patch, { where, transaction });
      if (count !== 1) throw conflict();
      row = { ...before, ...patch };
    } else {
      row = toPlainRow(await model.create({ ...patch, created_at: now }, { transaction }));
    }
  } catch (err) {
    if (isUniqueConstraintError(err)) throw conflict();
    throw err;
  }
  const audit = (r: Row) => ({ requestNo: r.request_no, status: r.status, lockVersion: r.lock_version,
    versions: r.versions_json, ruleVersion: r.rule_version, steps: r.approval_steps_json });
  await requireCollection(db, 'rd_node_audit_logs').model.create({
    project_work_item_id: row.project_id, node_key: '__project__', action: 'plan_change_' + action,
    actor_user_id: actor.userId, actor_role: actor.role, source_channel: source,
    before_json: before ? audit(before) : null, after_json: audit(row),
  }, { transaction });
  return row;
}

// Creation checks the project version. All later mutations check the request version.
export async function savePlanDraft(db: Database, input: unknown, actor: IpdActor, mcpTransaction?: unknown) {
  const proposal = validate(draft, input);
  const { projectId, expectedLockVersion, requestNo } = proposal;
  if (!actor.userId || (mcpTransaction && requestNo)) throw forbidden();
  assertZeroPiiPayload({ reason: proposal.reason, checklist: proposal.checklist }, '变更申请');
  await projectScope(db)?.requireProject(projectId);
  const { version, rules } = await readRules(db);
  return runInTransaction(db, async tx => {
    const before = requestNo ? await find(db, projectId, requestNo, tx) : undefined;
    if (before && before.applicant_user_id !== actor.userId) throw forbidden();
    if (before && (before.status !== 'draft' || before.lock_version !== expectedLockVersion)) throw conflict();
    const project = await readProject(db, projectId, tx);
    const state = await lockedBaseline(db, project, before ? Number(project.lock_version ?? 1) : expectedLockVersion,
      rules.completionFactor, tx);
    const { versions, impact, special } = evaluateProposal(state, proposal, rules);
    return detail(await persist(db, actor, tx, before, {
      request_no: requestNo ?? 'PC-' + randomUUID(), project_id: projectId,
      project_grade: project.is_key_project ? 'company' : 'department', status: 'draft',
      is_post_dev_review: false, is_special_approval: special, reason: proposal.reason,
      versions_json: versions, impact_json: impact, checklist_json: proposal.checklist,
      approval_steps_json: [], rule_version: version, rule_snapshot_json: rules,
      base_project_lock_version: state.version, applicant_user_id: actor.userId,
    }, 'draft', mcpTransaction ? 'mcp' : 'workbench'));
  }, mcpTransaction);
}

function checkNodeDates(state: Awaited<ReturnType<typeof lockedBaseline>>, delays: ReviewDelay[]) {
  if (!delays.length || delays.some(delay => {
    const node = state.input.nodes.find(n => n.nodeKey === delay.nodeKey);
    return !node || node.isTailoredOut || node.plannedEnd !== delay.nodeDate ||
      state.plan.stageBaselines.find(s => s.nodeKey === delay.nodeKey)?.plannedEnd !== delay.previous;
  })) throw conflict();
}

export async function transitionPlanChange(db: Database, operation: 'submit' | 'decide' | 'withdraw',
  input: unknown, actor: IpdActor, app?: NotificationApp) {
  const vote = operation === 'decide' ? validate(decision, input) : undefined;
  const { projectId, requestNo, expectedLockVersion } = vote ?? validate(transition, input);
  const id = actor.userId;
  if (!id) throw forbidden();
  if (vote?.comment) assertZeroPiiPayload(vote.comment, '审批意见');
  // A pending assignment replaces the write role only. Keep the viewer's project scope.
  await projectScope(db)?.requireProject(projectId);
  const { rules, version } = await readRules(db);
  const calendar = operation === 'submit' ? await readCalendar(db) : undefined;
  const result = await runInTransaction(db, async tx => {
    const row = await find(db, projectId, requestNo, tx);
    if (vote ? currentStep(row)?.userId !== id || row.applicant_user_id === id : row.applicant_user_id !== id) {
      throw forbidden();
    }
    if (row.lock_version !== expectedLockVersion || row.status !== (operation === 'submit' ? 'draft' : 'pending')) {
      throw conflict();
    }
    const now = new Date();
    if (operation === 'withdraw') {
      return persist(db, actor, tx, row, { status: 'withdrawn', decided_at: now }, 'withdraw');
    }
    const delays = parseJsonArray<ReviewDelay>(row.versions_json);
    async function baseline() {
      const project = await readProject(db, projectId, tx);
      const state = await lockedBaseline(db, project, Number(row.base_project_lock_version), rules.completionFactor, tx);
      checkNodeDates(state, delays);
      if ((project.is_key_project ? 'company' : 'department') !== row.project_grade) throw conflict();
      return state;
    }
    if (!vote) {
      const state = await baseline();
      const pending = await requireCollection(db, REQUESTS).model.findOne({
        where: { project_id: projectId, status: 'pending' }, transaction: tx,
      });
      if (pending) throw conflict();
      const impact = parseJsonObject(row.impact_json);
      const proposal = validate(draft, {
        projectId, expectedLockVersion, reason: row.reason, checklist: row.checklist_json,
        versions: delays.map(({ nodeKey, plannedEnd }) => ({ nodeKey, plannedEnd })),
        impact: { amountCny: impact?.amountCny, cumulativeDeviationPct: impact?.cumulativeDeviationPct },
      });
      const evaluated = evaluateProposal(state, proposal, rules, calendar);
      const steps = await approvalSteps(db, state.project, id, rules, evaluated.special, tx);
      return persist(db, actor, tx, row, {
        status: 'pending', submitted_at: now, last_reminded_at: null, approval_steps_json: steps,
        rule_snapshot_json: rules, rule_version: version, is_special_approval: evaluated.special,
        impact_json: evaluated.impact, versions_json: evaluated.versions,
      }, 'submit');
    }
    const steps = structuredClone(parseJsonArray<Step>(row.approval_steps_json));
    const current = steps.find(step => !step.decision)!;
    Object.assign(current, { decision: vote.decision, decidedAt: now.toISOString(), comment: vote.comment });
    const status = vote.decision === 'reject' ? 'rejected' : steps.every(step => step.decision) ? 'approved' : 'pending';
    const reviewer = { userId: id, role: current.roleKeys.join(',') };
    const postDev = status === 'approved' && await applyApprovedDelays(db, await baseline(), delays,
      String(row.reason), reviewer, tx, requestNo);
    return persist(db, reviewer, tx, row, {
      status, approval_steps_json: steps, is_post_dev_review: postDev,
      last_reminded_at: null, decided_at: status === 'pending' ? null : now,
    }, vote.decision);
  });
  if (app) await notifyPlanChange(app, result);
  return detail(result);
}
