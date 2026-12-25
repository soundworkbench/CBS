import type { Database } from '@nocobase/database';
import type { AttachmentContext } from '../../../../workbench-shell/src/shared/server-registry';
import { z } from 'zod';
import { userId } from '../../../../workbench-shell/src/shared/notifications';
import { plmConstraints } from '../rbac-policy';
import { AI_PREREVIEW_STAGE_CODES, REVIEW_THRESHOLDS, type ReviewNodeKey } from '../../shared/ai-prereview';
import { mergeLocalEditedFields } from '../../shared/local-edit-fields';
import type {
  IpdActor,
  IpdFormalReviewOverallDecision,
  IpdFormalReviewStepStatus,
  IpdReviewerConflictDisclosure,
  IpdReviewerConflictPolicy,
  IpdReviewTodoItem,
  IpdRoleAssessment,
  IpdRoleAssessmentDecision,
  IpdRoleReviewerRef,
  IpdRoleReviewerVote,
} from '../../shared/ipd';
import { projectScope } from '../project-scope';
import { assertZeroPiiPayload, IpdServiceError, parseJsonObject, requireCollection, runInTransaction, toPlainRow } from './ipd-error';
import { normalizeIpdNodeStatus } from './ipd-mappers';
import { loadProjectAndActiveNode } from './node-agent-drawer-service';
import { assertAuthenticatedNodeOperator } from './node-operator';
import { indexTemplateCriteria } from './node-criteria';
import { projectTemplateKey, reviewDeliverables } from './node-deliverables';
import { requireReviewInitiator } from './review-initiator';
import { archiveSlots, reviewTransaction } from './review-archive';
import { loadIpdTemplate } from './pmo-prereview-seed';
import { currentReviewSnapshot } from './review-stage-upgrade';
import { assertUpstreamReviews, latestRound, rounds, signatures } from './formal-review-state';
import { notifyReviewers, reviewMaterials, type NotificationApp } from './formal-review-materials';
import { accountAttributes, fillAccountIds, isEnabledAccount } from './employee-directory-service';
import { getReviewRolePolicy, resolvePresetRoleReviewers } from './review-role-policy-service';
import { accountKeys, collectReviewerConflicts, reviewerConflictError, reviewerNames } from './reviewer-conflict';
import { findEligibleSuccessorsToActivate } from './tr-gate-service';

const CORE_STAGE_GATE_ORDER = [
  { nodeKey: 'node_1_13', stageKey: 'charter', stageLabel: '立项' },
  { nodeKey: 'node_2_17', stageKey: 'concept', stageLabel: '概念' },
  { nodeKey: 'node_3_22', stageKey: 'plan', stageLabel: '计划' },
  { nodeKey: 'node_4_17', stageKey: 'develop', stageLabel: '开发' },
  { nodeKey: 'node_5_24', stageKey: 'verify', stageLabel: '验证' },
  { nodeKey: 'node_6_15', stageKey: 'release', stageLabel: '发布' },
] as const;

async function activateSuccessorsAndAdvanceStage(
  db: Database,
  project: Row,
  projectId: string,
  nodeKey: ReviewNodeKey,
  transaction: unknown,
): Promise<{ activatedNextNodeKeys: string[]; advancedStage: string | null }> {
  const nodeCol = requireCollection(db, 'rd_workflow_nodes');
  const allProjectNodes = (
    await nodeCol.model.findAll({
      where: { project_work_item_id: projectId },
      transaction,
    })
  )
    .map(toPlainRow)
    .filter(n => n.archived !== true);

  const eligibleSuccessors = findEligibleSuccessorsToActivate(nodeKey, allProjectNodes);
  const todayIso = new Date().toISOString().slice(0, 10);
  const activatedNextNodeKeys: string[] = [];

  for (const succ of eligibleSuccessors) {
    const sKey = String(succ.node_key ?? '');
    if (!sKey) continue;
    const sVer = Number(succ.lock_version ?? 1);
    const patch: Row = {
      status: 'in_progress',
      lock_version: sVer + 1,
    };
    if (!succ.actual_start) {
      patch.actual_start = todayIso;
    }
    if (project.source === 'meegle') {
      patch.local_edited_fields = mergeLocalEditedFields(succ.local_edited_fields, ['status']);
      patch.raw_json = { ...parseJsonObject(succ.raw_json), s: 'in_progress' };
    }
    const sWhere: Row = { project_work_item_id: projectId, node_key: sKey };
    if (succ.lock_version !== undefined) sWhere.lock_version = succ.lock_version;
    const sRes = await nodeCol.model.update(patch, { where: sWhere, transaction });
    const sAffected = Array.isArray(sRes) ? Number(sRes[0] ?? 0) : Number(sRes ?? 0);
    if (sAffected === 1) {
      activatedNextNodeKeys.push(sKey);
    }
  }

  let advancedStage: string | null = null;
  const gateIdx = CORE_STAGE_GATE_ORDER.findIndex(item => item.nodeKey === nodeKey);
  if (gateIdx >= 0 && gateIdx < CORE_STAGE_GATE_ORDER.length - 1) {
    const activeNodes = allProjectNodes.filter(
      n => n.is_tailored_out !== true && normalizeIpdNodeStatus(n.status) !== 'skipped',
    );
    const nextStage = CORE_STAGE_GATE_ORDER.slice(gateIdx + 1).find(candidate =>
      activeNodes.some(
        n =>
          String(n.stage_key ?? '') === candidate.stageKey ||
          String(n.stage_label ?? '') === candidate.stageLabel ||
          String(n.node_key ?? '') === candidate.nodeKey,
      ),
    );
    if (nextStage) {
      const currentStageText = String(project.stage ?? '').trim();
      const currentStageIdx = CORE_STAGE_GATE_ORDER.findIndex(
        item => item.stageKey === currentStageText || item.stageLabel === currentStageText,
      );
      const nextStageIdx = CORE_STAGE_GATE_ORDER.findIndex(item => item.stageKey === nextStage.stageKey);
      if ((currentStageIdx < 0 || nextStageIdx > currentStageIdx) && currentStageText !== nextStage.stageLabel) {
        const projLock = Number(project.lock_version ?? 1);
        const projWhere: Row = { work_item_id: projectId };
        if (project.lock_version !== undefined) projWhere.lock_version = project.lock_version;
        const projRes = await requireCollection(db, 'rd_projects').model.update(
          { stage: nextStage.stageLabel, lock_version: projLock + 1 },
          { where: projWhere, transaction },
        );
        const projAffected = Array.isArray(projRes) ? Number(projRes[0] ?? 0) : Number(projRes ?? 0);
        if (projAffected === 1) {
          advancedStage = nextStage.stageLabel;
        }
      }
    }
  }

  return { activatedNextNodeKeys, advancedStage };
}

type Row = Record<string, unknown>;
const target = z.object({ projectId: z.string().trim().min(1).max(120), nodeKey: z.enum(AI_PREREVIEW_STAGE_CODES) }).strict();
const version = z.number().int().positive().max(2147483646);
const itemKey = z.string().trim().min(1).max(120);

const roleReviewerInputSchema = z.object({
  userId: z.union([userId, z.null()]).optional(),
  memberId: z.string().trim().max(120).nullable().optional(),
  displayName: z.string().trim().min(1).max(120).optional(),
}).strict();

const roleAssessmentInputSchema = z.object({
  roleKey: z.string().trim().min(1).max(80),
  roleName: z.string().trim().max(120).optional(),
  reviewerIds: z.array(userId).max(64).optional(),
  reviewers: z.array(roleReviewerInputSchema).max(64).optional(),
  decision: z.enum(['pending', 'yes', 'no']).optional(),
}).strict();

const reviewTodoItemSchema = z.object({
  text: z.string().trim().min(1).max(1000),
  owner: z.string().trim().max(120).optional(),
  dueDate: z.string().trim().max(40).optional(),
}).strict();

const startInput = target.extend({
  expectedLockVersion: version,
  assignments: z.array(z.object({ itemKey, reviewerUserIds: z.array(userId).min(1).max(64) }).strict()).min(1).max(500).optional(),
  roleAssessments: z.array(roleAssessmentInputSchema).max(64).optional(),
  overallDecision: z.enum(['pass', 'fail']).optional(),
  reviewTodos: z.union([z.string().max(4000), z.array(reviewTodoItemSchema).max(100)]).optional(),
});
const itemReplyInput = target.extend({
  roundNo: version, itemKey, verdict: z.enum(['pass', 'conditional', 'fail', 'na']),
  opinion: z.string().trim().max(2000).default(''),
}).strict();
const roleVoteInput = target.extend({
  roundNo: version,
  roleKey: z.string().trim().min(1).max(80),
  decision: z.enum(['yes', 'no']),
  opinion: z.string().trim().max(2000).optional(),
}).strict();
const concludeReviewInput = target.extend({
  roundNo: version,
  overallDecision: z.enum(['pass', 'fail']),
  reviewTodos: z.union([z.string().max(4000), z.array(reviewTodoItemSchema).max(100)]).optional(),
}).strict();
const replyInput = z.union([itemReplyInput, roleVoteInput, concludeReviewInput]);
type Target = z.infer<typeof target>;
type Criterion = { itemKey: string; title: string; isVeto: boolean };
type Decision = 'approve' | 'reject';

function normalizeReviewTodos(raw: z.infer<typeof startInput>['reviewTodos']): IpdReviewTodoItem[] {
  if (raw === undefined) return [];
  if (typeof raw === 'string') {
    const lines = raw
      .split(/\r?\n/)
      .map(line => line.trim())
      .filter(Boolean);
    for (const line of lines) assertZeroPiiPayload(line, '评审待办');
    return lines.map(text => ({ text }));
  }
  const out: IpdReviewTodoItem[] = [];
  for (const item of raw) {
    assertZeroPiiPayload(item.text, '评审待办');
    if (item.owner) assertZeroPiiPayload(item.owner, '待办责任人');
    out.push({
      text: item.text,
      ...(item.owner ? { owner: item.owner } : {}),
      ...(item.dueDate ? { dueDate: item.dueDate } : {}),
    });
  }
  return out;
}

function normalizeRoleAssessments(
  raw: z.infer<typeof startInput>['roleAssessments'],
  roleNameMap: Map<string, string>,
  returned = false,
): IpdRoleAssessment[] {
  if (!raw?.length) return [];
  return raw.map(item => {
    const roleName = (item.roleName?.trim() || roleNameMap.get(item.roleKey) || item.roleKey);
    assertZeroPiiPayload(roleName, '评审角色名称');
    const idSet = new Set<string>();
    const reviewers: IpdRoleReviewerRef[] = [];
    const seenReviewer = new Set<string>();
    for (const uid of item.reviewerIds ?? []) {
      idSet.add(uid);
      const key = `u:${uid}`;
      if (!seenReviewer.has(key)) {
        seenReviewer.add(key);
        reviewers.push({ userId: uid, memberId: null, displayName: '' });
      }
    }
    for (const rev of item.reviewers ?? []) {
      const uid = rev.userId ? String(rev.userId).trim() : null;
      const mid = rev.memberId ? String(rev.memberId).trim() : null;
      const displayName = (rev.displayName ?? '').trim();
      if (displayName) assertZeroPiiPayload(displayName, '评审人姓名');
      if (uid) idSet.add(uid);
      const key = uid ? `u:${uid}` : mid ? `m:${mid}` : `n:${displayName}`;
      if (seenReviewer.has(key)) {
        const existing = reviewers.find(r => (uid ? r.userId === uid : mid ? r.memberId === mid : r.displayName === displayName));
        if (existing) {
          if (displayName && !existing.displayName) existing.displayName = displayName;
          if (mid && !existing.memberId) existing.memberId = mid;
        }
      } else {
        seenReviewer.add(key);
        reviewers.push({ userId: uid, memberId: mid, displayName });
      }
    }
    // Only an immediate return records the initiator's assessment. Signatures start empty.
    const decision: IpdRoleAssessmentDecision = returned ? item.decision ?? 'pending' : 'pending';
    const reviewerIds = Array.from(idSet);
    const votes: IpdRoleReviewerVote[] = reviewerIds.map(uid => ({
      reviewerUserId: uid,
      displayName: reviewers.find(r => r.userId === uid)?.displayName || '',
      decision,
      votedAt: null,
    }));
    return {
      roleKey: item.roleKey,
      roleName,
      reviewerIds,
      reviewers,
      decision,
      votes,
    };
  });
}

function aggregateRoleDecision(
  reviewerIds: readonly string[],
  votes: readonly IpdRoleReviewerVote[],
): IpdRoleAssessmentDecision {
  if (votes.some(v => v.decision === 'no')) return 'no';
  if (reviewerIds.length > 0 && reviewerIds.every(uid => votes.find(v => v.reviewerUserId === uid)?.decision === 'yes')) {
    return 'yes';
  }
  return 'pending';
}

function conflict(): never {
  throw new IpdServiceError('VERSION_CONFLICT', 409, '节点、轮次或会签状态已变化，请刷新');
}

function invalid(message = '请核对评审节点、要素、审核人和版本'): never {
  throw new IpdServiceError('INVALID_INPUT', 400, message);
}

// Name the role and person behind an invalid account so the initiator can fix that row.
function invalidReviewers(raw: unknown, issues: z.ZodIssue[]): never {
  const roles = (raw as { roleAssessments?: unknown }).roleAssessments;
  const text = (value: unknown) => typeof value === 'string' ? value.trim().slice(0, 120) : '';
  const labels = new Set<string>();
  for (const { path } of issues) {
    const role = path[0] === 'roleAssessments' && Array.isArray(roles) ? roles[Number(path[1])] : null;
    const roleName = text(role?.roleName) || text(role?.roleKey);
    const person = path[2] === 'reviewers' ? text(role?.reviewers?.[Number(path[3])]?.displayName) : '';
    if (roleName) labels.add(person ? person + '（' + roleName + '）' : roleName);
  }
  invalid('请核对所选评审人的工作台账号，首次登录后再发起' +
    (labels.size ? '：' + [...labels].join('、') : ''));
}

function forbidden(message = '仅允许已授权的本人参与评审'): never {
  throw new IpdServiceError('REVIEW_FORBIDDEN', 403, message);
}

function actorId(actor: IpdActor) {
  const id = userId.safeParse(actor.userId);
  return id.success ? id.data : forbidden('请使用有效的工作台账号登录');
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

async function activeReviewerIds(db: Database, ids: string[], transaction?: unknown) {
  const model = requireCollection(db, 'users').model;
  const attributes = accountAttributes(model);
  const users = (await model.findAll({ where: { id: accountKeys(ids) }, attributes, transaction })).map(toPlainRow);
  return new Set(users.filter(isEnabledAccount).map(user => String(user.id)));
}

// Teams saved before a colleague's first login hold no account ID. Look it up again on every start.
async function linkRoleReviewers(db: Database, roles: z.infer<typeof startInput>['roleAssessments'], transaction: unknown) {
  if (!roles) return roles;
  const linked = await fillAccountIds(db, roles.flatMap(role => role.reviewers ?? []), transaction);
  let next = 0;
  return roles.map(role => ({ ...role, reviewers: role.reviewers?.map(() => linked[next++]) }));
}

async function validateReviewers(db: Database, assignments: z.infer<typeof startInput>['assignments'],
  roles: IpdRoleAssessment[] = [], transaction: unknown) {
  const refs = roles.flatMap(role => role.reviewers);
  const ids = new Set(assignments?.flatMap(a => a.reviewerUserIds));
  for (const role of roles) for (const id of role.reviewerIds) ids.add(id);
  if (ids.size > 64) invalid('单轮评审人不能超过 64 人，请精简后再发起');
  const active = ids.size ? await activeReviewerIds(db, [...ids], transaction) : new Set<string>();
  const missing = [...ids].filter(id => !active.has(id));
  if (missing.length || refs.some(ref => !ref.userId)) {
    const names = await reviewerNames(db, missing, roles, transaction);
    const people = new Map<string, { name: string; roleNames: Set<string> }>();
    const add = (key: string, name: string, roleName?: string) => {
      const person = people.get(key) ?? { name, roleNames: new Set<string>() };
      if (roleName) person.roleNames.add(roleName);
      people.set(key, person);
    };
    for (const id of missing) add(id, names.get(id)!);
    for (const role of roles) for (const ref of role.reviewers) {
      if (!ref.userId) add('name:' + ref.displayName, ref.displayName || '未命名评审人', role.roleName);
      else if (names.has(ref.userId)) add(ref.userId, names.get(ref.userId)!, role.roleName);
    }
    const label = [...people.values()].map(({ name, roleNames }) =>
      name + (roleNames.size ? '（' + [...roleNames].join('、') + '）' : '')).join('、');
    throw new IpdServiceError('REVIEWER_UNAVAILABLE', 400,
      '所选评审人「' + label + '」尚未开通工作台账号、未首次登录或账号已停用，请先启用账号并登录一次后再发起；如有同名人员，请从通讯录重新选择');
  }
}

async function requireActiveReviewer(db: Database, id: string, transaction?: unknown) {
  if (!(await activeReviewerIds(db, [id], transaction)).has(id)) forbidden('评审账号不存在或已停用');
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
  transaction: unknown, detail: Row, status?: 'in_progress' | 'pre_review' | 'done' | 'blocked',
  rawJsonPatch?: Row) {
  const lock = Number(node.lock_version);
  const patch: Row = { lock_version: lock + 1 };
  if (status && normalizeIpdNodeStatus(node.status) !== 'done') {
    patch.status = status;
    if (status === 'done') patch.actual_end = new Date().toISOString().slice(0, 10);
    if (project.source === 'meegle') {
      patch.local_edited_fields = mergeLocalEditedFields(node.local_edited_fields, ['status']);
      patch.raw_json = { ...parseJsonObject(node.raw_json), ...(rawJsonPatch ?? {}), s: status };
    } else if (rawJsonPatch) {
      patch.raw_json = { ...parseJsonObject(node.raw_json), ...rawJsonPatch };
    }
  } else if (rawJsonPatch) {
    patch.raw_json = { ...parseJsonObject(node.raw_json), ...rawJsonPatch };
  }
  const [updated] = await requireCollection(db, 'rd_workflow_nodes').model.update(patch, {
    where: { ...nodeWhere(t), id: node.id, lock_version: lock }, transaction,
  });
  if (updated !== 1) conflict();
  await requireCollection(db, 'rd_node_audit_logs').model.create({
    ...nodeWhere(t), action: (detail.itemKey || detail.roleKey || detail.concluded) ? 'formal_review_signed' : 'formal_review_started',
    actor_user_id: actorId(actor), actor_role: actor.role, source_channel: 'workbench',
    before_json: { status: node.status, lockVersion: lock },
    after_json: { ...detail, status: patch.status ?? node.status, lockVersion: lock + 1 },
  }, { transaction });
  return lock + 1;
}

export async function startFormalReview(db: Database, raw: unknown, actor: IpdActor, app: NotificationApp) {
  const parsed = startInput.safeParse(raw);
  if (!parsed.success) {
    if (parsed.error.issues.some(issue => issue.path.some(key =>
      key === 'userId' || key === 'reviewerIds' || key === 'reviewerUserIds'))) {
      invalidReviewers(raw, parsed.error.issues);
    }
    invalid();
  }
  const input = parsed.data;
  const initiator = actorId(actor);
  const overallDecision: IpdFormalReviewOverallDecision = input.overallDecision ?? 'pass';
  const hasEnhancedFields =
    input.roleAssessments !== undefined || input.overallDecision !== undefined || input.reviewTodos !== undefined;
  const reviewTodos = normalizeReviewTodos(input.reviewTodos);

  if (overallDecision === 'fail') {
    const failedResult = await runInTransaction(db, async transaction => {
      const { project, node } = await reviewNode(db, input, transaction);
      await requireReviewInitiator(db, project, actor, transaction);
      if (normalizeIpdNodeStatus(node.status) === 'done' || Number(node.lock_version) !== input.expectedLockVersion) conflict();
      await assertUpstreamReviews(db, input.projectId, input, transaction);
      const previous = await latestRound(db, input.projectId, input.nodeKey, transaction);
      if (previous && previous.status === 'pending') conflict();
      const roundNo = Number(previous?.round_no ?? 0) + 1;
      const key = roundWhere(input, roundNo);
      const policy = await getReviewRolePolicy(db, transaction);
      const roleNameMap = new Map(policy.roles.map(r => [r.roleKey, r.roleName]));
      const roleAssessments = normalizeRoleAssessments(
        await linkRoleReviewers(db, input.roleAssessments, transaction), roleNameMap, true);
      await validateReviewers(db, input.assignments, roleAssessments, transaction);
      const reviewStepStatus: IpdFormalReviewStepStatus = 'prereview';
      const snapshot = {
        prereview: {
          runId: '',
          verdict: 'failed' as const,
          score: 0,
          vetoFailures: 0,
          createdAt: '',
          risk: true,
          report: null,
          findings: [] as unknown[],
        },
        deliverables: [] as Array<{ name: string; version: number; id: number | string | null; fileIds: string[] }>,
        criteria: [] as Criterion[],
        threshold: REVIEW_THRESHOLDS[input.nodeKey],
        archiveSlots: [] as ReturnType<typeof archiveSlots>,
        roleAssessments,
        overallDecision: 'fail' as const,
        reviewTodos,
        reviewStepStatus,
      };
      const report = {
        passed: false,
        overallDecision: 'fail' as const,
        reviewStepStatus,
        roleAssessments,
        reviewTodos,
        failedRoles: roleAssessments.filter(r => r.decision === 'no').map(r => r.roleKey),
      };
      const now = new Date();
      const round = toPlainRow(await requireCollection(db, rounds).model.create({
        ...key, started_at: now, closed_at: now, initiator_id: initiator, status: 'returned',
        snapshot_json: snapshot, report_json: report,
      }, { transaction }));
      const nodeLockVersion = await recordChange(
        db, input, node, project, actor, transaction,
        { roundNo, overallDecision: 'fail', reviewStepStatus, reviewTodosCount: reviewTodos.length },
        'in_progress',
        { reviewStepStatus },
      );
      return {
        roundNo,
        roundId: String(round.id),
        status: 'returned' as const,
        nodeLockVersion,
        overallDecision: 'fail' as const,
        reviewStepStatus,
        roleAssessments,
        reviewTodos,
        snapshot,
        report,
      };
    });
    return {
      ...failedResult,
      notifications: { sent: 0, failed: 0, queued: 0, suppressed: 0 },
    };
  }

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
    const policy = await getReviewRolePolicy(db, transaction);
    const { reviewerConflictPolicy } = policy;

    let roleAssessments: IpdRoleAssessment[] | undefined;
    if (input.roleAssessments !== undefined) {
      const roleNameMap = new Map(policy.roles.map(r => [r.roleKey, r.roleName]));
      roleAssessments = normalizeRoleAssessments(
        await linkRoleReviewers(db, input.roleAssessments, transaction), roleNameMap);
    }
    const conflictDisclosures = await collectReviewerConflicts(db, {
      sources: {
        initiator: [initiator],
        deliverable_uploader: documents.map(d => d.bound_by_user_id),
        veto_checker: checks.filter(c => c.isVeto).map(c => c.checkedBy),
      },
      assignedIds: input.assignments?.flatMap(a => a.reviewerUserIds) ?? [],
      roles: roleAssessments ?? [],
    }, transaction);
    if (conflictDisclosures.length && reviewerConflictPolicy === 'strict_block') {
      throw reviewerConflictError(conflictDisclosures);
    }
    await validateReviewers(db, input.assignments, roleAssessments, transaction);
    if (!checks.length) invalid('当前节点尚无评审要素，请先维护评审要素后再发起');

    let assignmentEntries = input.assignments;
    if (!assignmentEntries) {
      if (!roleAssessments?.length) invalid('请至少为一个评审角色指定评审人');
      const aggregatedReviewerIds = Array.from(
        new Set(roleAssessments.flatMap(r => r.reviewerIds)),
      );
      if (!aggregatedReviewerIds.length) {
        invalid('以下评审角色尚未绑定评审人：' + roleAssessments.map(r => r.roleName).join('、') + '，请至少指定一位后再发起');
      }
      assignmentEntries = checks.map(c => ({ itemKey: c.itemKey, reviewerUserIds: aggregatedReviewerIds }));
    }

    const assignments = new Map(assignmentEntries.map(a => [a.itemKey, new Set(a.reviewerUserIds)]));
    const unassigned = checks.filter(c => !assignments.has(c.itemKey)).map(c => c.title);
    if (unassigned.length) invalid('以下评审要素尚未指定评审人：' + unassigned.join('、'));
    if (assignments.size !== assignmentEntries.length || checks.length !== assignments.size) invalid();
    const groups = new Map<string, number[]>();
    const items: Row[] = [];
    const criteria = checks.map(({ itemKey, title, isVeto }, index) => {
      const reviewers = assignments.get(itemKey);
      if (!reviewers) invalid();
      for (const reviewer of reviewers) {
        const indices = groups.get(reviewer) ?? [];
        indices.push(index + 1);
        groups.set(reviewer, indices);
        items.push({ ...key, item_key: itemKey, reviewer_id: reviewer, verdict: 'pending' });
      }
      return { itemKey, title, isVeto };
    });
    const specs = reviewDeliverables(template, node);
    const materials = await reviewMaterials(db, project, node, input.nodeKey, documents, transaction, template, specs);
    const snapshot = {
      ...materials,
      criteria,
      threshold: REVIEW_THRESHOLDS[input.nodeKey],
      archiveSlots: archiveSlots(specs),
      reviewerConflictPolicy,
      conflictDisclosures,
      ...(hasEnhancedFields ? {
        roleAssessments: roleAssessments ?? [],
        overallDecision: input.overallDecision ?? null,
        reviewTodos,
        reviewStepStatus: 'signoff' as const,
      } : {}),
    };
    const round = toPlainRow(await requireCollection(db, rounds).model.create({
      ...key, started_at: new Date(), initiator_id: initiator, status: 'pending', snapshot_json: snapshot,
    }, { transaction }));
    await requireCollection(db, signatures).model.bulkCreate(items, { transaction });
    const nodeLockVersion = await recordChange(
      db, input, node, project, actor, transaction,
      {
        roundNo,
        signatures: items.length,
        ...(conflictDisclosures.length ? { conflictDisclosures } : {}),
        ...(hasEnhancedFields ? { overallDecision: input.overallDecision ?? null, reviewStepStatus: 'signoff', reviewTodosCount: reviewTodos.length } : {}),
      },
      'pre_review',
      hasEnhancedFields ? { reviewStepStatus: 'signoff' } : undefined,
    );
    return {
      roundNo,
      roundId: String(round.id),
      status: 'pending' as const,
      nodeLockVersion,
      snapshot,
      groups,
      ...(hasEnhancedFields ? {
        overallDecision: input.overallDecision ?? null,
        reviewStepStatus: 'signoff' as const,
        roleAssessments: roleAssessments ?? [],
        reviewTodos,
      } : {}),
    };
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

export interface SignFormalReviewResult {
  roundNo: number;
  status?: 'passed' | 'returned';
  overallDecision?: IpdFormalReviewOverallDecision;
  reviewStepStatus?: IpdFormalReviewStepStatus;
  roleAssessments?: IpdRoleAssessment[];
  reviewTodos?: IpdReviewTodoItem[];
  report: {
    passed: boolean;
    threshold: number;
    vetoFailures: number;
    regularFailures: number;
    elements: Array<{ itemKey: string; title: string; isVeto: boolean; verdict: string; opinions: unknown[] }>;
    overallDecision?: IpdFormalReviewOverallDecision;
    reviewStepStatus?: IpdFormalReviewStepStatus;
    roleAssessments?: IpdRoleAssessment[];
    reviewTodos?: IpdReviewTodoItem[];
    failedRoles?: string[];
  } | null;
  nodeLockVersion: number;
  activatedNextNodeKeys?: string[];
  advancedStage?: string | null;
}

type ConflictSnapshot = {
  reviewerConflictPolicy?: IpdReviewerConflictPolicy;
  conflictDisclosures?: IpdReviewerConflictDisclosure[];
};

// The policy saved with the round governs it, so later configuration changes cannot strand signers.
// This only concerns the initiator's own assignment, which callers verify separately.
function assertSelfReview(round: Row, reviewer: string, snapshot: ConflictSnapshot | null) {
  if (round.initiator_id === reviewer && snapshot?.reviewerConflictPolicy !== 'allow_with_notice') forbidden();
}

// Check the exact assignment before accessing a node outside project scope.
// The transaction rechecks ownership and pending status under the node lock.
async function voteDatabase(db: Database, input: z.infer<typeof roleVoteInput> | z.infer<typeof itemReplyInput>,
  reviewer: string) {
  const scope = projectScope(db);
  if (!scope) return db;
  const key = roundWhere(input, input.roundNo);
  if ('roleKey' in input) {
    const round = await requireCollection(scope.source, rounds).model.findOne({
      where: key, attributes: ['snapshot_json'],
    });
    const snapshot = parseJsonObject<{ roleAssessments?: IpdRoleAssessment[] }>(toPlainRow(round).snapshot_json);
    if (!snapshot?.roleAssessments?.some(r => r.roleKey === input.roleKey && r.reviewerIds.includes(reviewer))) forbidden();
  } else {
    const own = await requireCollection(scope.source, signatures).model.findOne({
      where: { ...key, item_key: input.itemKey, reviewer_id: reviewer }, attributes: ['id'],
    });
    if (!own) forbidden();
  }
  return scope.source;
}

export async function signFormalReview(db: Database, raw: unknown, actor: IpdActor,
  authorize?: (decision: Decision) => Promise<boolean>, ctx?: AttachmentContext): Promise<SignFormalReviewResult> {
  if (raw && typeof raw === 'object' && ('reviewerUserId' in raw || 'userId' in raw)) forbidden();
  const parsed = replyInput.safeParse(raw);
  if (!parsed.success) invalid();
  const input = parsed.data;
  const reviewer = actorId(actor);
  const key = roundWhere(input, input.roundNo);
  if (!('overallDecision' in input)) db = await voteDatabase(db, input, reviewer);

  if ('roleKey' in input) {
    return reviewTransaction(db, reviewer, ctx, async (transaction) => {
      const { project, node } = await reviewNode(db, input, transaction);
      const round = await latestRound(db, input.projectId, input.nodeKey, transaction);
      if (!round || round.round_no !== input.roundNo || round.status !== 'pending') conflict();
      const snapshot = parseJsonObject<Row & ConflictSnapshot & { roleAssessments?: IpdRoleAssessment[] }>(round.snapshot_json);
      assertSelfReview(round, reviewer, snapshot);
      if (!snapshot || !Array.isArray(snapshot.roleAssessments)) conflict();
      const targetRole = snapshot.roleAssessments.find(r => r.roleKey === input.roleKey);
      if (!targetRole) invalid();
      if (!targetRole.reviewerIds.includes(reviewer)) forbidden();
      await requireActiveReviewer(db, reviewer, transaction);
      if (input.opinion) assertZeroPiiPayload(input.opinion, '评审意见');

      const nowIso = new Date().toISOString();
      const updatedRoleAssessments = snapshot.roleAssessments.map(role => {
        if (role.roleKey !== input.roleKey) return role;
        const existingVotes = new Map((role.votes ?? []).map(v => [v.reviewerUserId, v]));
        const nextVotes: IpdRoleReviewerVote[] = role.reviewerIds.map(uid => {
          const ref = role.reviewers.find(r => r.userId === uid);
          const prev = existingVotes.get(uid);
          // Older clients send no opinion, which keeps the saved one. An empty string clears it.
          const opinion = uid === reviewer ? input.opinion ?? prev?.opinion : prev?.opinion;
          if (uid === reviewer) {
            return {
              reviewerUserId: uid,
              displayName: prev?.displayName || ref?.displayName || '',
              decision: input.decision,
              votedAt: nowIso,
              ...(opinion && { opinion }),
            };
          }
          return {
            reviewerUserId: uid,
            displayName: prev?.displayName || ref?.displayName || '',
            decision: prev?.decision ?? 'pending',
            votedAt: prev?.votedAt ?? null,
            ...(opinion && { opinion }),
          };
        });
        return {
          ...role,
          votes: nextVotes,
          decision: aggregateRoleDecision(role.reviewerIds, nextVotes),
        };
      });

      const nextSnapshot = { ...snapshot, roleAssessments: updatedRoleAssessments };
      const [updated] = await requireCollection(db, rounds).model.update(
        { snapshot_json: nextSnapshot },
        { where: { ...key, status: 'pending' }, transaction },
      );
      if (updated !== 1) conflict();
      const nodeLockVersion = await recordChange(
        db, input, node, project, actor, transaction,
        { roundNo: input.roundNo, roleKey: input.roleKey, decision: input.decision,
          ...(input.opinion !== undefined && { opinion: input.opinion }) },
      );
      return { roundNo: input.roundNo, report: null, nodeLockVersion, roleAssessments: updatedRoleAssessments };
    });
  }

  if ('overallDecision' in input) {
    const reviewTodos = normalizeReviewTodos(input.reviewTodos);
    return reviewTransaction(db, reviewer, ctx, async (transaction, archive) => {
      const { project, node } = await reviewNode(db, input, transaction);
      const round = await latestRound(db, input.projectId, input.nodeKey, transaction);
      if (!round || round.round_no !== input.roundNo || round.status !== 'pending') conflict();
      if (round.initiator_id !== reviewer) {
        await requireReviewInitiator(db, project, actor, transaction);
      }
      const snapshot = parseJsonObject<Row & ConflictSnapshot & {
        criteria?: Criterion[];
        threshold?: number;
        archiveSlots?: ReturnType<typeof archiveSlots>;
        roleAssessments?: IpdRoleAssessment[];
      }>(round.snapshot_json);
      if (!snapshot) conflict();
      const roleAssessments = Array.isArray(snapshot.roleAssessments) ? snapshot.roleAssessments : [];
      const failedRoles = roleAssessments.filter(r => r.decision === 'no').map(r => r.roleKey);

      if (input.overallDecision === 'pass') {
        if (authorize && !await authorize('approve')) forbidden('无权通过本轮评审');
        const policy = await getReviewRolePolicy(db, transaction);
        if (policy.requireFullRoleSignoffWithoutReject && roleAssessments.length > 0) {
          const pendingRoles = roleAssessments.filter(r => r.decision === 'pending');
          const rejectedRoles = roleAssessments.filter(r => r.decision === 'no');
          if (pendingRoles.length > 0 || rejectedRoles.length > 0) {
            const parts: string[] = [];
            if (pendingRoles.length > 0) {
              parts.push('未完成表决：' + pendingRoles.map(r => r.roleName || r.roleKey).join('、'));
            }
            if (rejectedRoles.length > 0) {
              parts.push('表决为“否”：' + rejectedRoles.map(r => r.roleName || r.roleKey).join('、'));
            }
            throw new IpdServiceError(
              'ROLE_SIGNOFF_INCOMPLETE',
              409,
              `尚有参与角色未完成表决，或存在表决为“否”的角色，暂不可提交通过（${parts.join('；')}）`,
              {
                pendingRoles: pendingRoles.map(r => r.roleKey),
                rejectedRoles: rejectedRoles.map(r => r.roleKey),
              },
            );
          }
        }
        const elements = (snapshot.criteria ?? []).map(c => ({
          itemKey: c.itemKey,
          title: c.title,
          isVeto: c.isVeto,
          verdict: 'pass' as const,
          opinions: [] as unknown[],
        }));
        const report = {
          passed: true,
          threshold: snapshot.threshold ?? REVIEW_THRESHOLDS[input.nodeKey],
          vetoFailures: 0,
          regularFailures: 0,
          elements,
          overallDecision: 'pass' as const,
          reviewStepStatus: 'summary' as const,
          roleAssessments,
          reviewTodos,
          failedRoles,
        };
        const nextSnapshot = {
          ...snapshot,
          overallDecision: 'pass' as const,
          reviewTodos,
          reviewStepStatus: 'summary' as const,
        };
        const [closed] = await requireCollection(db, rounds).model.update({
          status: 'passed',
          snapshot_json: nextSnapshot,
          report_json: report,
          closed_at: new Date(),
        }, { where: { ...key, status: 'pending' }, transaction });
        if (closed !== 1) conflict();
        const slots = snapshot.archiveSlots ?? archiveSlots(reviewDeliverables(
          await loadIpdTemplate(db, projectTemplateKey(project)), node));
        const archived = await archive(project, node, slots,
          { roundNo: input.roundNo, ...report, conflictDisclosures: snapshot.conflictDisclosures });
        const nodeLockVersion = await recordChange(
          db, input, node, project, actor, transaction,
          { roundNo: input.roundNo, concluded: true, overallDecision: 'pass', reviewStepStatus: 'summary', reviewTodosCount: reviewTodos.length, passed: true, archived },
          'done',
          { reviewStepStatus: 'summary' },
        );
        const { activatedNextNodeKeys, advancedStage } = await activateSuccessorsAndAdvanceStage(
          db, project, input.projectId, input.nodeKey, transaction,
        );
        return {
          roundNo: input.roundNo,
          status: 'passed' as const,
          overallDecision: 'pass' as const,
          reviewStepStatus: 'summary' as const,
          roleAssessments,
          reviewTodos,
          report,
          nodeLockVersion,
          activatedNextNodeKeys,
          advancedStage,
        };
      }

      if (authorize && !await authorize('reject')) forbidden('无权退回本轮评审');
      const reviewStepStatus: IpdFormalReviewStepStatus = 'prereview';
      const report = {
        passed: false,
        threshold: snapshot.threshold ?? REVIEW_THRESHOLDS[input.nodeKey],
        vetoFailures: 0,
        regularFailures: 0,
        elements: [] as Array<{ itemKey: string; title: string; isVeto: boolean; verdict: 'fail'; opinions: unknown[] }>,
        overallDecision: 'fail' as const,
        reviewStepStatus,
        roleAssessments,
        reviewTodos,
        failedRoles,
      };
      const nextSnapshot = {
        ...snapshot,
        overallDecision: 'fail' as const,
        reviewTodos,
        reviewStepStatus,
      };
      const [closed] = await requireCollection(db, rounds).model.update({
        status: 'returned',
        snapshot_json: nextSnapshot,
        report_json: report,
        closed_at: new Date(),
      }, { where: { ...key, status: 'pending' }, transaction });
      if (closed !== 1) conflict();
      const nodeLockVersion = await recordChange(
        db, input, node, project, actor, transaction,
        { roundNo: input.roundNo, concluded: true, overallDecision: 'fail', reviewStepStatus, reviewTodosCount: reviewTodos.length, passed: false },
        'in_progress',
        { reviewStepStatus },
      );
      return {
        roundNo: input.roundNo,
        status: 'returned' as const,
        overallDecision: 'fail' as const,
        reviewStepStatus,
        roleAssessments,
        reviewTodos,
        report,
        nodeLockVersion,
      };
    });
  }

  return reviewTransaction(db, reviewer, ctx, async (transaction, archive) => {
    const { project, node } = await reviewNode(db, input, transaction);
    const round = await latestRound(db, input.projectId, input.nodeKey, transaction);
    if (!round || round.round_no !== input.roundNo || round.status !== 'pending') conflict();
    const model = requireCollection(db, signatures).model;
    const where = { ...key, item_key: input.itemKey, reviewer_id: reviewer };
    const own = await model.findOne({ where, transaction });
    if (!own) forbidden();
    const snapshot = parseJsonObject<ConflictSnapshot & {
      criteria: Criterion[]; threshold: number; archiveSlots?: ReturnType<typeof archiveSlots>;
    }>(round.snapshot_json);
    assertSelfReview(round, reviewer, snapshot);
    await requireActiveReviewer(db, reviewer, transaction);
    assertZeroPiiPayload(input.opinion, '整改意见');
    const [updated] = await model.update({
      verdict: input.verdict, opinion: input.opinion, submitted_at: new Date(),
    }, { where: { ...where, verdict: 'pending' }, transaction });
    if (updated !== 1) conflict();
    const votes = (await model.findAll({ where: key, order: [['id', 'ASC']], transaction })).map(toPlainRow);
    if (!snapshot) conflict();
    const report = summarizeReview(input.nodeKey, snapshot.criteria, votes, snapshot.threshold);
    let archived: Row[] = [];
    if (report) {
      if (authorize && !await authorize(report.passed ? 'approve' : 'reject')) forbidden('无权完成本轮评审');
      const [closed] = await requireCollection(db, rounds).model.update({
        status: report.passed ? 'passed' : 'returned', report_json: report, closed_at: new Date(),
      }, { where: { ...key, status: 'pending' }, transaction });
      if (closed !== 1) conflict();
      const slots = snapshot.archiveSlots ?? archiveSlots(reviewDeliverables(
        await loadIpdTemplate(db, projectTemplateKey(project)), node));
      archived = await archive(project, node, slots,
        { roundNo: input.roundNo, ...report, conflictDisclosures: snapshot.conflictDisclosures });
    }
    const nodeLockVersion = await recordChange(db, input, node, project, actor, transaction, {
      roundNo: input.roundNo, itemKey: input.itemKey, verdict: input.verdict, passed: report?.passed, archived,
    }, report ? report.passed ? 'done' : 'blocked' : undefined);
    if (report?.passed) {
      const { activatedNextNodeKeys, advancedStage } = await activateSuccessorsAndAdvanceStage(
        db, project, input.projectId, input.nodeKey, transaction,
      );
      return { roundNo: input.roundNo, report, nodeLockVersion, activatedNextNodeKeys, advancedStage };
    }
    return { roundNo: input.roundNo, report, nodeLockVersion };
  });
}

export async function getFormalReview(db: Database, raw: unknown, actor: IpdActor) {
  const parsed = z.union([
    z.object({ roundId: userId }).strict(),
    target.extend({ roundNo: version.optional(), prefill: z.boolean().optional() }),
  ]).safeParse(raw);
  if (!parsed.success) invalid();
  const input = parsed.data;
  const id = actorId(actor);
  const where = 'roundId' in input
    ? { id: Number.isSafeInteger(Number(input.roundId)) ? Number(input.roundId) : input.roundId }
    : { project_id: input.projectId, node_key: input.nodeKey, ...(input.roundNo && { round_no: input.roundNo }) };
  const scope = projectScope(db);
  const source = scope?.source ?? db;
  const assignedOnly = actor.roles !== undefined && !actor.roles.some(role => plmConstraints.accounts.has(role));
  const [found] = await requireCollection(source, rounds).model.findAll({ where, order: [['round_no', 'DESC']], limit: 1 });
  if (!found) {
    if ('prefill' in input && input.prefill === true) {
      if (assignedOnly) forbidden('无权查看项目预设评审人');
      await projectScope(db)?.requireProject(input.projectId);
      const { node } = await loadProjectAndActiveNode(db, input.projectId, input.nodeKey);
      assertAuthenticatedNodeOperator(actor, String(node.owner_role ?? ''), '查看正式评审');
      const presetRoleReviewers = await resolvePresetRoleReviewers(db, input.projectId, input.nodeKey);
      const policy = await getReviewRolePolicy(source);
      const rawNode = parseJsonObject<{ reviewStepStatus?: unknown }>(node.raw_json);
      const reviewStepStatus: IpdFormalReviewStepStatus =
        rawNode?.reviewStepStatus === 'prereview' ? 'prereview' : 'start';
      return {
        roundId: null,
        projectId: input.projectId,
        nodeKey: input.nodeKey,
        roundNo: 0,
        status: 'not_started',
        startedAt: null,
        closedAt: null,
        snapshot: null,
        report: null,
        items: [],
        presetRoleReviewers,
        roleAssessments: null,
        overallDecision: null,
        reviewTodos: [],
        reviewStepStatus,
        requireFullRoleSignoffWithoutReject: policy.requireFullRoleSignoffWithoutReject,
      };
    }
    throw new IpdServiceError('REVIEW_NOT_FOUND', 404, '未找到正式评审');
  }
  const round = toPlainRow(found);
  const projectId = String(round.project_id);
  const nodeKey = String(round.node_key) as ReviewNodeKey;
  const votes = (await requireCollection(source, signatures).model.findAll({
    where: { project_id: projectId, node_key: nodeKey, round_no: round.round_no }, order: [['id', 'ASC']],
  })).map(toPlainRow);
  const snapshotObj = parseJsonObject<{
    roleAssessments?: IpdRoleAssessment[];
    overallDecision?: IpdFormalReviewOverallDecision | null;
    reviewTodos?: IpdReviewTodoItem[];
    reviewStepStatus?: IpdFormalReviewStepStatus;
  }>(round.snapshot_json);
  const assigned = votes.some(v => v.reviewer_id === id) ||
    snapshotObj?.roleAssessments?.some(role => role.reviewerIds.includes(id));
  const reviewOnly = assignedOnly || (scope && !(await scope.visible()).codes.has(projectId));
  if (reviewOnly && !assigned) forbidden('无权查看该轮正式评审');
  if (assigned) await requireActiveReviewer(source, id);
  const { project, node } = await loadProjectAndActiveNode(reviewOnly ? source : db, projectId, nodeKey);
  if (round.initiator_id !== id && !assigned) {
    assertAuthenticatedNodeOperator(actor, String(node.owner_role ?? ''), '查看正式评审');
  }
  const presetRoleReviewers = reviewOnly ? [] : await resolvePresetRoleReviewers(db, projectId, nodeKey);
  const reviewStepStatus: IpdFormalReviewStepStatus =
    snapshotObj?.reviewStepStatus === 'prereview' && round.status === 'returned'
      ? 'prereview'
      : round.status === 'pending'
        ? 'signoff'
        : 'summary';
  const roleAssessments = Array.isArray(snapshotObj?.roleAssessments)
    ? snapshotObj.roleAssessments.map((role) => {
        const existingVotes = new Map((role.votes ?? []).map(v => [v.reviewerUserId, v]));
        const roleVotes: IpdRoleReviewerVote[] = role.reviewerIds.map(uid => {
          const saved = existingVotes.get(uid);
          const ref = role.reviewers.find(r => r.userId === uid);
          return {
            reviewerUserId: uid,
            displayName: saved?.displayName || ref?.displayName || '',
            decision: saved?.decision ?? (role.decision === 'yes' || role.decision === 'no' ? role.decision : 'pending'),
            votedAt: saved?.votedAt ?? null,
            ...(saved?.opinion && { opinion: saved.opinion }),
            mine: uid === id,
          };
        });
        return {
          ...role,
          decision: role.decision ?? 'pending',
          mine: role.reviewerIds.includes(id),
          votes: roleVotes,
        };
      })
    : null;
  let canConclude = false;
  if (!reviewOnly && round.status === 'pending') {
    if (round.initiator_id === id) {
      canConclude = true;
    } else {
      try {
        await requireReviewInitiator(db, project, actor);
        canConclude = true;
      } catch {
        canConclude = false;
      }
    }
  }
  const policy = await getReviewRolePolicy(source);
  return {
    roundId: String(round.id), projectId, nodeKey, roundNo: round.round_no, status: round.status,
    startedAt: round.started_at, closedAt: round.closed_at, snapshot: currentReviewSnapshot(round.snapshot_json),
    report: currentReviewSnapshot(round.report_json),
    presetRoleReviewers,
    roleAssessments,
    overallDecision: snapshotObj?.overallDecision ?? null,
    reviewTodos: snapshotObj?.reviewTodos ?? [],
    reviewStepStatus,
    canConclude,
    requireFullRoleSignoffWithoutReject: policy.requireFullRoleSignoffWithoutReject,
    items: votes.map(v => ({ itemKey: v.item_key, mine: v.reviewer_id === id, reviewerUserId: v.reviewer_id,
      verdict: v.verdict, opinion: v.opinion, submittedAt: v.submitted_at })),
  };
}
