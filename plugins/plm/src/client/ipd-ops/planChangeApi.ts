import type { APIClientLike } from '@nocobase/client';
import { getAuthHeaders, PlmApiError, requestAction } from '../api/workbenchApi';

export type PlanChangeStatus = 'draft' | 'pending' | 'approved' | 'rejected' | 'withdrawn';
export type PlanChangeChecklistKey = 'cause' | 'impact' | 'correction' | 'correctionDue' | 'retrospective';

export interface ControlledReviewMeta {
  readonly stageKey: 'charter' | 'concept' | 'plan' | 'develop' | 'verify' | 'release';
  readonly nodeKey: string;
  readonly label: string;
}

// Local lightweight copy to avoid pulling shared/ipd/planCompletionRate into ipd-wave2b-bundle.
export const CONTROLLED_REVIEWS: readonly ControlledReviewMeta[] = [
  { stageKey: 'charter', nodeKey: 'node_1_13', label: '任务书评审' },
  { stageKey: 'concept', nodeKey: 'node_2_17', label: '市场评审' },
  { stageKey: 'plan', nodeKey: 'node_3_22', label: '研发评审' },
  { stageKey: 'develop', nodeKey: 'node_4_17', label: '验证评审' },
  { stageKey: 'verify', nodeKey: 'node_5_24', label: '研发交付评审' },
  { stageKey: 'release', nodeKey: 'node_6_15', label: '发布评审' },
];

export const REVIEW_LABEL_BY_NODE = new Map<string, string>(
  CONTROLLED_REVIEWS.map((r) => [r.nodeKey, r.label]),
);

export const PLAN_CHANGE_ROLE_LABELS: Readonly<Record<string, string>> = {
  product_line_owner: '产线负责人',
  pmo: 'PMO',
  general_manager: '总经理',
  project_manager: '项目经理',
  rd_lead: '研发负责人',
};

export const PLAN_CHANGE_STATUS_META: Readonly<
  Record<PlanChangeStatus, { label: string; tone: 'quiet' | 'info' | 'ok' | 'danger' | 'warn' }>
> = {
  draft: { label: '草稿', tone: 'quiet' },
  pending: { label: '审批中', tone: 'info' },
  approved: { label: '已通过', tone: 'ok' },
  rejected: { label: '已驳回', tone: 'danger' },
  withdrawn: { label: '已撤回', tone: 'quiet' },
};

export interface PlanChangeVersionItem {
  nodeKey: string;
  previous: string;
  plannedEnd: string;
  nodeDate?: string | null;
}

export interface PlanChangeImpact {
  amountCny: number;
  cumulativeDeviationPct: number;
  initialCharter?: string | null;
  initialRelease?: string | null;
  delayPct?: number | null;
}

export interface PlanChangeChecklist {
  cause?: string;
  impact?: string;
  correction?: string;
  correctionDue?: string;
  retrospective?: string;
}

export interface PlanChangeApprovalStep {
  roleKeys: string[];
  userId: string;
  special: boolean;
  decision?: 'approve' | 'reject';
  decidedAt?: string;
  comment?: string;
}

export interface PlanChangeRules {
  controlledReviews: string[];
  departmentChain: string[];
  companyChain: string[];
  redlinePct: number;
  specialApproval: { pct: number; amountCny: number };
  completionFactor: number;
  bufferWorkingDays: number;
  reminderHours: number;
  dedupeSameApprover: boolean;
  checklist: PlanChangeChecklistKey[];
}

export const DEFAULT_PLAN_CHANGE_RULES: PlanChangeRules = {
  controlledReviews: CONTROLLED_REVIEWS.map((r) => r.nodeKey),
  departmentChain: ['product_line_owner', 'pmo'],
  companyChain: ['product_line_owner', 'pmo', 'general_manager'],
  redlinePct: 20,
  specialApproval: { pct: 10, amountCny: 50000 },
  completionFactor: 0.9,
  bufferWorkingDays: 3,
  reminderHours: 48,
  dedupeSameApprover: true,
  checklist: ['cause', 'impact', 'correction', 'correctionDue', 'retrospective'],
};

export interface PlanChangeRecord {
  requestNo: string;
  projectId: string;
  projectGrade: 'company' | 'department';
  lockVersion: number;
  status: PlanChangeStatus;
  applicantUserId: string;
  isSpecialApproval: boolean;
  isPostDevReview: boolean;
  reason: string;
  versions: PlanChangeVersionItem[];
  impact: PlanChangeImpact;
  checklist: PlanChangeChecklist;
  approvalSteps: PlanChangeApprovalStep[];
  ruleVersion: number;
  ruleSnapshot: PlanChangeRules | null;
  baseProjectLockVersion: number;
  submittedAt: string | null;
  decidedAt: string | null;
  lastRemindedAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface PlanChangeListResponse {
  total: number;
  items: PlanChangeRecord[];
}

export interface SavePlanChangeDraftInput {
  projectId: string;
  expectedLockVersion: number;
  requestNo?: string;
  reason: string;
  versions: Array<{ nodeKey: string; plannedEnd: string }>;
  impact: { amountCny: number; cumulativeDeviationPct: number };
  checklist: PlanChangeChecklist;
}

export interface TransitionPlanChangeInput {
  projectId: string;
  requestNo: string;
  expectedLockVersion: number;
}

export interface DecidePlanChangeInput extends TransitionPlanChangeInput {
  decision: 'approve' | 'reject';
  comment?: string;
}

export function formatRoleLabel(roleKey: string): string {
  return PLAN_CHANGE_ROLE_LABELS[roleKey] ?? roleKey;
}

export function diffCalendarDays(from: string | null | undefined, to: string | null | undefined): number | null {
  if (!from || !to) return null;
  const a = Date.parse(from);
  const b = Date.parse(to);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.round((b - a) / 86_400_000);
}

export async function fetchPlanChanges(params?: {
  projectId?: string;
  status?: PlanChangeStatus;
}): Promise<PlanChangeListResponse> {
  const { data } = await requestAction<PlanChangeListResponse>({
    action: 'ipdPlanChangeList',
    params: params as Record<string, unknown> | undefined,
  });
  return data;
}

export async function fetchPlanChangeDetail(projectId: string, requestNo: string): Promise<PlanChangeRecord> {
  const { data } = await requestAction<PlanChangeRecord>({
    action: 'ipdPlanChangeGet',
    params: { projectId, requestNo },
  });
  return data;
}

export async function savePlanChangeDraft(input: SavePlanChangeDraftInput): Promise<PlanChangeRecord> {
  const { data } = await requestAction<PlanChangeRecord>({
    action: 'ipdPlanChangeSaveDraft',
    method: 'POST',
    data: input,
  });
  return data;
}

export async function submitPlanChange(input: TransitionPlanChangeInput): Promise<PlanChangeRecord> {
  const { data } = await requestAction<PlanChangeRecord>({
    action: 'ipdPlanChangeSubmit',
    method: 'POST',
    data: input,
  });
  return data;
}

export async function decidePlanChange(input: DecidePlanChangeInput): Promise<PlanChangeRecord> {
  const { data } = await requestAction<PlanChangeRecord>({
    action: 'ipdPlanChangeDecide',
    method: 'POST',
    data: input,
  });
  return data;
}

export async function withdrawPlanChange(input: TransitionPlanChangeInput): Promise<PlanChangeRecord> {
  const { data } = await requestAction<PlanChangeRecord>({
    action: 'ipdPlanChangeWithdraw',
    method: 'POST',
    data: input,
  });
  return data;
}

export async function fetchPlanChangeRulesSnapshot(
  client?: APIClientLike | null,
): Promise<{ value: PlanChangeRules; version: number; source: 'db' | 'default' }> {
  const params = { namespace: 'plm', module: 'plan_change_rules' };
  if (client && typeof client.request === 'function') {
    const res = await client.request({
      url: 'workbenchShell:platformConfigRuntime',
      method: 'get',
      params,
    });
    const raw = (res.data && typeof res.data === 'object' && 'data' in res.data)
      ? (res.data as { data: unknown }).data
      : res.data;
    return raw as { value: PlanChangeRules; version: number; source: 'db' | 'default' };
  }
  const qs = new URLSearchParams(params).toString();
  const res = await fetch(`/api/workbenchShell:platformConfigRuntime?${qs}`, {
    method: 'GET',
    credentials: 'include',
    headers: { Accept: 'application/json', ...getAuthHeaders() },
  });
  const body = await res.json().catch(() => null) as { data?: unknown; message?: string } | null;
  if (!res.ok) {
    throw new PlmApiError(res.status, `SHELL_CONFIG_${res.status}`, body?.message ?? `加载规则失败 (${res.status})`);
  }
  return ((body && 'data' in body && body.data) ? body.data : body) as {
    value: PlanChangeRules;
    version: number;
    source: 'db' | 'default';
  };
}
