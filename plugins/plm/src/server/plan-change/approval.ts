import type { Database } from '@nocobase/database';
import { z } from 'zod/v4';
import { addWorkingDays, type WorkCalendar } from '../../../../workbench-shell/src/shared/platform-config';
import { userId } from '../../../../workbench-shell/src/shared/notifications';
import { IpdServiceError, parseJsonObject, toPlainRow } from '../ipd/ipd-error';
import { projectRoleMembers } from '../ipd/review-role-policy-service';
import type { lockedBaseline } from '../ipd/stage-baseline-service';
import { reviewKeys, type Rules } from './rules';

const projectId = z.string().trim().min(1).max(120);
const requestNo = z.string().regex(/^PC-[0-9a-f-]{36}$/);
const expectedLockVersion = z.int().positive();
const text = z.string().trim().min(1).max(600);
export const listQuery = z.strictObject({
  projectId: projectId.optional(), status: z.enum(['draft', 'pending', 'approved', 'rejected', 'withdrawn']).optional(),
});
export const detailQuery = z.strictObject({ projectId, requestNo });
export const transition = detailQuery.extend({ expectedLockVersion });
export const decision = transition.extend({ decision: z.enum(['approve', 'reject']), comment: text.optional() });
export const createDraft = z.strictObject({
  projectId, expectedLockVersion, reason: text,
  versions: z.array(z.strictObject({
    nodeKey: z.string().refine(key => reviewKeys.includes(key)), plannedEnd: z.iso.date(),
  })).min(1).max(6).refine(items => new Set(items.map(i => i.nodeKey)).size === items.length),
  impact: z.strictObject({
    amountCny: z.number().nonnegative().max(1e12), cumulativeDeviationPct: z.number().nonnegative().max(1e6),
  }),
  checklist: z.strictObject({
    cause: text.optional(), impact: text.optional(), correction: text.optional(),
    correctionDue: z.iso.date().optional(), retrospective: text.optional(),
  }),
});
export const draft = createDraft.extend({ requestNo: requestNo.optional() });
type Proposal = z.infer<typeof createDraft>;
type Baseline = Awaited<ReturnType<typeof lockedBaseline>>;

export function validate<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new IpdServiceError('INVALID_INPUT', 400, '计划变更参数无效，请核对日期、版本和必填项');
  return parsed.data;
}

function invalid(message: string): never {
  throw new IpdServiceError('INVALID_PLAN_CHANGE', 422, message);
}

export function evaluateProposal(state: Baseline, proposal: Proposal, rules: Rules, calendar?: WorkCalendar) {
  const versions = proposal.versions.map(({ nodeKey, plannedEnd }) => {
    const previous = state.plan.stageBaselines.find(s => s.nodeKey === nodeKey)?.plannedEnd;
    const node = state.input.nodes.find(n => n.nodeKey === nodeKey);
    if (!rules.controlledReviews.includes(nodeKey) || !previous || previous >= plannedEnd ||
        !node || node.isTailoredOut) invalid('仅可申请已有计划日期的受控评审延期');
    return { nodeKey, previous, plannedEnd, nodeDate: node.plannedEnd };
  });
  const initialRelease = state.initial('release');
  const initialCharter = state.initial('charter') ?? state.plan.planCompletionSummary.t0;
  const release = versions.find(v => v.nodeKey === 'node_6_15')?.plannedEnd ??
    state.plan.stageBaselines.find(s => s.stageKey === 'release')?.plannedEnd;
  const delayPct = initialRelease && initialCharter && release && initialRelease > initialCharter
    ? 100 * (Date.parse(release) - Date.parse(initialRelease)) / (Date.parse(initialRelease) - Date.parse(initialCharter))
    : null;
  const special = (delayPct !== null && delayPct > rules.redlinePct) ||
    proposal.impact.amountCny > rules.specialApproval.amountCny ||
    proposal.impact.cumulativeDeviationPct > rules.specialApproval.pct;
  if (calendar) {
    const check = proposal.checklist;
    if (!check.cause || !check.impact || !check.correction || !check.correctionDue ||
        (state.plan.planCompletionSummary.changeCount > 0 && !check.retrospective)) {
      invalid('请填写原因、影响、纠偏措施和截止日，第二次及以后还须填写上轮复盘');
    }
    const offset = calendar.utcOffsetMinutes * 60000;
    const ready = addWorkingDays(Date.parse(check.correctionDue) - offset, rules.bufferWorkingDays, calendar);
    if (versions.some(v => ready.getTime() + offset > Date.parse(v.plannedEnd))) {
      invalid('纠偏截止日至新评审日的工作日不足');
    }
  }
  return { versions, impact: { ...proposal.impact, initialCharter, initialRelease, delayPct }, special };
}

export type Step = {
  roleKeys: string[];
  userId: string;
  special: boolean;
  decision?: 'approve' | 'reject';
  decidedAt?: string;
  comment?: string;
};

export async function approvalSteps(db: Database, project: Record<string, unknown>, applicant: string,
  rules: Rules, special: boolean, transaction: unknown) {
  const team = await projectRoleMembers(db, String(project.work_item_id), transaction);
  const roles = [...(project.is_key_project ? rules.companyChain : rules.departmentChain)];
  const gm = 'general_manager';
  if (special && !roles.includes(gm)) roles.push(gm);
  const steps: Step[] = [];
  for (const key of roles) {
    const candidates: unknown[] = team.filter(m => m.roleKey === key && m.userId).map(m => m.userId);
    if (!candidates.length && key === 'product_line_owner') {
      const raw = parseJsonObject(project.raw_json);
      candidates.push(project.line_owner_user_id ?? raw?.line_owner_user_id ?? parseJsonObject(raw?.project)?.line_owner_user_id);
    }
    if (!candidates.length && key === 'pmo') {
      const pmos = await db.getCollection('rolesUsers')?.model.findAll({
        where: { roleName: 'rd_pmo' }, attributes: ['userId'], order: [['userId', 'ASC']], transaction,
      });
      for (const pmo of pmos ?? []) candidates.push(toPlainRow(pmo).userId);
    }
    const ids = candidates.map(id => userId.safeParse(id).data).filter(Boolean);
    if (!ids.length) invalid('缺少审批角色对应的账号 ' + key);
    const id = ids.find(id => id !== applicant);
    if (!id) invalid('申请人不得自审，请调整审批角色');
    const existing = rules.dedupeSameApprover && steps.find(step => step.userId === id);
    if (existing) {
      existing.roleKeys.push(key);
      existing.special ||= special && key === gm;
    } else {
      steps.push({ roleKeys: [key], userId: id, special: special && key === gm });
    }
  }
  return steps;
}
