import type { Database } from '@nocobase/database';
import type { AttachmentContext } from '../../../../workbench-shell/src/shared/server-registry';
import { z } from 'zod';
import { userId } from '../../../../workbench-shell/src/shared/notifications';
import { WORKBENCH_WRITE_ALLOWED_ROLES } from '../../shared/access-control/roles';
import { AI_PREREVIEW_STAGE_CODES, REVIEW_THRESHOLDS, type ReviewNodeKey } from '../../shared/ai-prereview';
import { mergeLocalEditedFields } from '../../shared/local-edit-fields';
import type { IpdActor } from '../../shared/ipd';
import { forProjectViewer, projectScope } from '../project-scope';
import { resolveSafeUserDisplayName } from '../mcp/key-service';
import { assertZeroPiiPayload, IpdServiceError, parseJsonObject, requireCollection, runInTransaction, toPlainRow } from './ipd-error';
import { normalizeIpdNodeStatus } from './ipd-mappers';
import { loadProjectAndActiveNode } from './node-agent-drawer-service';
import { assertAuthenticatedNodeOperator } from './node-operator';
import { indexTemplateCriteria } from './node-criteria';
import { projectTemplateKey, reviewDeliverables } from './node-deliverables';
import { requireReviewInitiator } from './review-initiator';
import { archiveSlots, reviewTransaction } from './review-archive';
import { loadIpdTemplate } from './pmo-prereview-seed';
import { assertUpstreamReviews, latestRound, rounds, signatures } from './formal-review-state';
import { notifyReviewers, reviewMaterials, type NotificationApp } from './formal-review-materials';

type Row = Record<string, unknown>;
const target = z.object({ projectId: z.string().trim().min(1).max(120), nodeKey: z.enum(AI_PREREVIEW_STAGE_CODES) }).strict();
const version = z.number().int().positive().max(2147483646);
const itemKey = z.string().trim().min(1).max(120);
const startInput = target.extend({
  expectedLockVersion: version,
  assignments: z.array(z.object({ itemKey, reviewerUserIds: z.array(userId).min(1).max(64) }).strict()).min(1).max(500),
});
const replyInput = target.extend({
  roundNo: version, itemKey, verdict: z.enum(['pass', 'conditional', 'fail', 'na']),
  opinion: z.string().trim().max(2000).default(''),
});
type Target = z.infer<typeof target>;
type Criterion = { itemKey: string; title: string; isVeto: boolean };
type Decision = 'approve' | 'reject';

function conflict(): never {
  throw new IpdServiceError('VERSION_CONFLICT', 409, '节点、轮次或会签状态已变化，请刷新');
}

function invalid(): never {
  throw new IpdServiceError('INVALID_INPUT', 400, '请核对评审节点、要素、审核人和版本');
}

function forbidden(): never {
  throw new IpdServiceError('REVIEW_FORBIDDEN', 403, '仅允许已授权的本人参与评审');
}

function actorId(actor: IpdActor) {
  const id = userId.safeParse(actor.userId);
  return id.success ? id.data : forbidden();
}

function nodeWhere(t: Target) {
  return { project_work_item_id: t.projectId, node_key: t.nodeKey };
}

function roundWhere(t: Target, roundNo: number) {
  return { project_id: t.projectId, node_key: t.nodeKey, round_no: roundNo };
}

async function reviewNode(db: Database, t: Target, transaction: unknown) {
  await projectScope(db)?.requireProject(t.projectId);
  const context = await loadProjectAndActiveNode(db, t.projectId, t.nodeKey, transaction);
  if (!['native', 'meegle'].includes(String(context.project.source)) ||
    normalizeIpdNodeStatus(context.node.status) === 'skipped') conflict();
  return context;
}

async function reviewerAccess(db: Database, projectId: string, ids: string[], transaction: unknown) {
  const source = projectScope(db)?.source ?? db;
  const roles = (await requireCollection(source, 'rolesUsers').model.findAll({
    where: { userId: ids }, attributes: ['userId', 'roleName'], transaction,
  })).map(toPlainRow);
  for (const id of ids) {
    const assigned = roles.filter(r => String(r.userId) === id).map(r => String(r.roleName));
    if (!WORKBENCH_WRITE_ALLOWED_ROLES.some(role => role !== 'root' && assigned.includes(role))) forbidden();
    const viewer = forProjectViewer(source, {
      userId: id, roles: assigned, loadDisplayName: () => resolveSafeUserDisplayName(source, id),
    });
    const scope = projectScope(viewer);
    if (scope && !(await scope.visible()).codes.has(projectId)) forbidden();
  }
}

async function criteriaFor(db: Database, t: Target, project: Row, transaction: unknown) {
  const rows = (await requireCollection(db, 'rd_prereview_checklists').model.findAll({
    where: nodeWhere(t), order: [['sort_order', 'ASC'], ['id', 'ASC']], transaction,
  })).map(toPlainRow);
  if (rows.length) return rows.map(r => ({
    itemKey: String(r.item_key), title: String(r.title), isVeto: r.is_veto === true || r.is_veto === 1 || r.is_veto === 'true',
    checkedBy: String(r.checked_by_user_id ?? ''),
  }));
  const key = projectTemplateKey(project);
  const template = key && await loadIpdTemplate(db, key);
  const node = template && template.nodes.find(n => n.nodeKey === t.nodeKey);
  if (!template || !node) return [];
  return indexTemplateCriteria(template.criteria)(node).map(({ itemKey, title, isVeto }) =>
    ({ itemKey, title, isVeto, checkedBy: '' }));
}

async function recordChange(db: Database, t: Target, node: Row, project: Row, actor: IpdActor,
  transaction: unknown, detail: Row, status?: 'pre_review' | 'done' | 'blocked') {
  const lock = Number(node.lock_version);
  const patch: Row = { lock_version: lock + 1 };
  if (status && normalizeIpdNodeStatus(node.status) !== 'done') {
    patch.status = status;
    if (status === 'done') patch.actual_end = new Date().toISOString().slice(0, 10);
    if (project.source === 'meegle') {
      patch.local_edited_fields = mergeLocalEditedFields(node.local_edited_fields, ['status']);
      patch.raw_json = { ...parseJsonObject(node.raw_json), s: status };
    }
  }
  const [updated] = await requireCollection(db, 'rd_workflow_nodes').model.update(patch, {
    where: { ...nodeWhere(t), id: node.id, lock_version: lock }, transaction,
  });
  if (updated !== 1) conflict();
  await requireCollection(db, 'rd_node_audit_logs').model.create({
    ...nodeWhere(t), action: detail.itemKey ? 'formal_review_signed' : 'formal_review_started',
    actor_user_id: actorId(actor), actor_role: actor.role, source_channel: 'workbench',
    before_json: { status: node.status, lockVersion: lock },
    after_json: { ...detail, status: patch.status ?? node.status, lockVersion: lock + 1 },
  }, { transaction });
  return lock + 1;
}

export async function startFormalReview(db: Database, raw: unknown, actor: IpdActor, app: NotificationApp) {
  const parsed = startInput.safeParse(raw);
  if (!parsed.success) invalid();
  const input = parsed.data;
  const initiator = actorId(actor);
  const result = await runInTransaction(db, async transaction => {
    const { project, node } = await reviewNode(db, input, transaction);
    const template = await requireReviewInitiator(db, project, actor, transaction);
    if (normalizeIpdNodeStatus(node.status) === 'done' || Number(node.lock_version) !== input.expectedLockVersion) conflict();
    await assertUpstreamReviews(db, input.projectId, input, transaction);
    const [finding] = await requireCollection(db, 'rd_ipd_review_findings').model.findAll({
      where: { project_id: input.projectId, node_key: input.nodeKey },
      order: [['created_at', 'DESC'], ['id', 'DESC']], limit: 1, transaction,
    });
    if (toPlainRow(finding).status === 'returned_for_fix') {
      throw new IpdServiceError('REVIEW_FIX_REQUIRED', 409, '请完成 P0 整改并重新预审');
    }
    const previous = await latestRound(db, input.projectId, input.nodeKey, transaction);
    if (previous && previous.status !== 'returned') conflict();
    const roundNo = Number(previous?.round_no ?? 0) + 1;
    const key = roundWhere(input, roundNo);
    const checks = await criteriaFor(db, input, project, transaction);
    const documents = (await requireCollection(db, 'rd_node_deliverables').model.findAll({
      where: nodeWhere(input), order: [['id', 'ASC']], transaction,
    })).map(toPlainRow);
    const excluded = new Set([initiator, ...documents.map(d => String(d.bound_by_user_id)),
      ...checks.filter(c => c.isVeto).map(c => c.checkedBy)]);
    const assignments = new Map(input.assignments.map(a => [a.itemKey, new Set(a.reviewerUserIds)]));
    if (!checks.length || assignments.size !== input.assignments.length || checks.length !== assignments.size) invalid();
    const groups = new Map<string, number[]>();
    const items: Row[] = [];
    const criteria = checks.map(({ itemKey, title, isVeto }, index) => {
      const reviewers = assignments.get(itemKey);
      if (!reviewers) invalid();
      for (const reviewer of reviewers) {
        if (excluded.has(reviewer)) forbidden();
        const indices = groups.get(reviewer) ?? [];
        indices.push(index + 1);
        groups.set(reviewer, indices);
        items.push({ ...key, item_key: itemKey, reviewer_id: reviewer, verdict: 'pending' });
      }
      return { itemKey, title, isVeto };
    });
    if (groups.size > 64) invalid();
    await reviewerAccess(db, input.projectId, [...groups.keys()], transaction);
    const specs = reviewDeliverables(template, node);
    const materials = await reviewMaterials(db, project, node, input.nodeKey, documents, transaction, specs);
    const snapshot = { ...materials, criteria, threshold: REVIEW_THRESHOLDS[input.nodeKey], archiveSlots: archiveSlots(specs) };
    const round = toPlainRow(await requireCollection(db, rounds).model.create({
      ...key, started_at: new Date(), initiator_id: initiator, status: 'pending', snapshot_json: snapshot,
    }, { transaction }));
    await requireCollection(db, signatures).model.bulkCreate(items, { transaction });
    const nodeLockVersion = await recordChange(db, input, node, project, actor, transaction,
      { roundNo, signatures: items.length }, 'pre_review');
    return { roundNo, roundId: String(round.id), nodeLockVersion, snapshot, groups };
  });
  const { groups, ...round } = result;
  const notifications = await notifyReviewers(app, input.nodeKey, round.roundId, round.roundNo, groups, round.snapshot);
  return { ...round, notifications };
}

export function summarizeReview(nodeKey: ReviewNodeKey, criteria: Criterion[], votes: Row[],
  threshold = REVIEW_THRESHOLDS[nodeKey]) {
  if (!criteria.length || votes.some(v => v.verdict === 'pending')) return null;
  const elements = criteria.map(({ itemKey, isVeto, title }) => {
    const replies = votes.filter(v => v.item_key === itemKey);
    if (!replies.length) conflict();
    const verdicts = replies.map(v => v.verdict);
    const verdict = verdicts.includes('fail') ? 'fail' : verdicts.includes('conditional') ? 'conditional'
      : verdicts.includes('pass') ? 'pass' : 'na';
    return { itemKey, title, isVeto, verdict, opinions: replies.map(v => v.opinion).filter(Boolean) };
  });
  const failed = elements.filter(e => e.verdict === 'fail');
  const vetoFailures = failed.filter(e => e.isVeto).length;
  const regularFailures = failed.length - vetoFailures;
  const passed = vetoFailures === 0 && regularFailures < threshold;
  return { passed, threshold, vetoFailures, regularFailures, elements };
}

export async function signFormalReview(db: Database, raw: unknown, actor: IpdActor,
  authorize?: (decision: Decision) => Promise<boolean>, ctx?: AttachmentContext) {
  if (raw && typeof raw === 'object' && ('reviewerUserId' in raw || 'userId' in raw)) forbidden();
  const parsed = replyInput.safeParse(raw);
  if (!parsed.success) invalid();
  const input = parsed.data;
  const reviewer = actorId(actor);
  const key = roundWhere(input, input.roundNo);
  return reviewTransaction(db, reviewer, ctx, async (transaction, archive) => {
    const { project, node } = await reviewNode(db, input, transaction);
    const round = await latestRound(db, input.projectId, input.nodeKey, transaction);
    if (!round || round.round_no !== input.roundNo || round.status !== 'pending') conflict();
    const model = requireCollection(db, signatures).model;
    const where = { ...key, item_key: input.itemKey, reviewer_id: reviewer };
    const own = await model.findOne({ where, transaction });
    if (!own || round.initiator_id === reviewer) forbidden();
    assertZeroPiiPayload(input.opinion, '整改意见');
    const [updated] = await model.update({
      verdict: input.verdict, opinion: input.opinion, submitted_at: new Date(),
    }, { where: { ...where, verdict: 'pending' }, transaction });
    if (updated !== 1) conflict();
    const votes = (await model.findAll({ where: key, order: [['id', 'ASC']], transaction })).map(toPlainRow);
    const snapshot = parseJsonObject<{
      criteria: Criterion[]; threshold: number; archiveSlots?: ReturnType<typeof archiveSlots>;
    }>(round.snapshot_json);
    if (!snapshot) conflict();
    const report = summarizeReview(input.nodeKey, snapshot.criteria, votes, snapshot.threshold);
    let archived: Row[] = [];
    if (report) {
      if (authorize && !await authorize(report.passed ? 'approve' : 'reject')) forbidden();
      const [closed] = await requireCollection(db, rounds).model.update({
        status: report.passed ? 'passed' : 'returned', report_json: report, closed_at: new Date(),
      }, { where: { ...key, status: 'pending' }, transaction });
      if (closed !== 1) conflict();
      const slots = snapshot.archiveSlots ?? archiveSlots(reviewDeliverables(
        await loadIpdTemplate(db, projectTemplateKey(project)), node));
      archived = await archive(project, node, slots, { roundNo: input.roundNo, ...report });
    }
    const nodeLockVersion = await recordChange(db, input, node, project, actor, transaction, {
      roundNo: input.roundNo, itemKey: input.itemKey, verdict: input.verdict, passed: report?.passed, archived,
    }, report ? report.passed ? 'done' : 'blocked' : undefined);
    return { roundNo: input.roundNo, report, nodeLockVersion };
  });
}

export async function getFormalReview(db: Database, raw: unknown, actor: IpdActor) {
  const parsed = z.union([z.object({ roundId: userId }).strict(), target.extend({ roundNo: version.optional() })]).safeParse(raw);
  if (!parsed.success) invalid();
  const input = parsed.data;
  const id = actorId(actor);
  const where = 'roundId' in input
    ? { id: Number.isSafeInteger(Number(input.roundId)) ? Number(input.roundId) : input.roundId }
    : { project_id: input.projectId, node_key: input.nodeKey, ...(input.roundNo && { round_no: input.roundNo }) };
  const [found] = await requireCollection(db, rounds).model.findAll({ where, order: [['round_no', 'DESC']], limit: 1 });
  if (!found) throw new IpdServiceError('REVIEW_NOT_FOUND', 404, '未找到正式评审');
  const round = toPlainRow(found);
  const projectId = String(round.project_id);
  const nodeKey = String(round.node_key);
  await projectScope(db)?.requireProject(projectId);
  const { node } = await loadProjectAndActiveNode(db, projectId, nodeKey);
  const votes = (await requireCollection(db, signatures).model.findAll({
    where: { project_id: projectId, node_key: nodeKey, round_no: round.round_no }, order: [['id', 'ASC']],
  })).map(toPlainRow);
  if (round.initiator_id !== id && !votes.some(v => v.reviewer_id === id)) {
    assertAuthenticatedNodeOperator(actor, String(node.owner_role ?? ''), '查看正式评审');
  }
  return {
    roundId: String(round.id), projectId, nodeKey, roundNo: round.round_no, status: round.status,
    startedAt: round.started_at, closedAt: round.closed_at, snapshot: round.snapshot_json, report: round.report_json,
    items: votes.map(v => ({ itemKey: v.item_key, mine: v.reviewer_id === id, reviewerUserId: v.reviewer_id,
      verdict: v.verdict, opinion: v.opinion, submittedAt: v.submitted_at })),
  };
}
