import type { APIClientLike } from '@nocobase/client';
import { registerTransport } from '../api/injectAllApiClients';
import { getAuthHeaders, PlmApiError, requestAction } from '../api/workbenchApi';

export type PlanChangeStatus = 'draft' | 'pending' | 'approved' | 'rejected' | 'withdrawn';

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

export type PlanChangeChecklistKey =
  | 'cause'
  | 'impact'
  | 'correction'
  | 'correctionDue'
  | 'retrospective';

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

export interface PlanChangeRequestRecord {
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
  ruleSnapshot?: PlanChangeRules | null;
  baseProjectLockVersion: number;
  submittedAt?: string | null;
  decidedAt?: string | null;
  lastRemindedAt?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface PlanChangeListResponse {
  total: number;
  items: PlanChangeRequestRecord[];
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

export interface PlanChangeRulesEnvelope {
  value: PlanChangeRules;
  version: number;
  source: 'db' | 'default';
}

export const PLAN_CHANGE_REVIEWS = [
  { stageKey: 'charter', nodeKey: 'node_1_13', label: '任务书评审' },
  { stageKey: 'concept', nodeKey: 'node_2_17', label: '市场评审' },
  { stageKey: 'plan', nodeKey: 'node_3_22', label: '研发评审' },
  { stageKey: 'develop', nodeKey: 'node_4_17', label: '验证评审' },
  { stageKey: 'verify', nodeKey: 'node_5_24', label: '研发交付评审' },
  { stageKey: 'release', nodeKey: 'node_6_15', label: '发布评审' },
] as const;

export const PLAN_CHANGE_REVIEW_LABEL_BY_KEY: Readonly<Record<string, string>> = Object.fromEntries(
  PLAN_CHANGE_REVIEWS.map((r) => [r.nodeKey, r.label]),
);

export const PLAN_CHANGE_ROLE_LABELS: Readonly<Record<string, string>> = {
  product_line_owner: '产线负责人',
  pmo: 'PMO',
  general_manager: '总经理',
  project_owner: '项目经理',
  rd_admin: '研发管理员',
};

export const DEFAULT_PLAN_CHANGE_RULES: PlanChangeRules = {
  controlledReviews: PLAN_CHANGE_REVIEWS.map((r) => r.nodeKey),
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

export function planChangeRoleLabel(roleKey: string): string {
  return PLAN_CHANGE_ROLE_LABELS[roleKey] ?? roleKey;
}

let shellApiClient: APIClientLike | null = null;
registerTransport((client) => {
  shellApiClient = client;
});

function unwrapData<T>(payload: unknown): T {
  if (
    payload &&
    typeof payload === 'object' &&
    'data' in (payload as Record<string, unknown>) &&
    (payload as Record<string, unknown>).data !== undefined
  ) {
    return (payload as Record<string, unknown>).data as T;
  }
  return payload as T;
}

async function requestShellConfig<T>(options: {
  action: 'platformConfigRuntime' | 'platformConfigChange';
  method: 'GET' | 'POST';
  params?: Record<string, string>;
  data?: unknown;
  signal?: AbortSignal;
}): Promise<T> {
  const url = `workbenchShell:${options.action}`;
  if (shellApiClient && typeof shellApiClient.request === 'function') {
    try {
      const res = await shellApiClient.request({
        ...(options.signal && { signal: options.signal }),
        url,
        method: options.method.toLowerCase(),
        params: options.params,
        data: options.data,
      });
      return unwrapData<T>(res.data);
    } catch (err: any) {
      const status = Number(err?.response?.status ?? err?.status ?? 500);
      const raw = err?.response?.data;
      const msg =
        raw?.error?.message ||
        raw?.message ||
        raw?.errors?.[0]?.message ||
        err?.message ||
        `请求失败 (${status})`;
      const code = raw?.error?.code || raw?.code || `SHELL_CONFIG_HTTP_${status}`;
      throw new PlmApiError(status, code, msg);
    }
  }
  const qs = options.params ? `?${new URLSearchParams(options.params).toString()}` : '';
  const headers: Record<string, string> = { Accept: 'application/json', ...getAuthHeaders() };
  if (options.data !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`/api/${url}${qs}`, {
    method: options.method,
    credentials: 'include',
    headers,
    signal: options.signal,
    ...(options.data !== undefined ? { body: JSON.stringify(options.data) } : {}),
  });
  const text = await res.text();
  let parsed: any = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  if (!res.ok) {
    const code = parsed?.error?.code || parsed?.code || `SHELL_CONFIG_HTTP_${res.status}`;
    const msg = parsed?.error?.message || parsed?.message || `请求失败 (${res.status})`;
    throw new PlmApiError(res.status, code, msg);
  }
  return unwrapData<T>(parsed);
}

export async function listPlanChanges(
  params: { projectId: string; status?: PlanChangeStatus },
  signal?: AbortSignal,
): Promise<PlanChangeListResponse> {
  const { data } = await requestAction<PlanChangeListResponse>({
    action: 'ipdPlanChangeList',
    method: 'GET',
    params: { projectId: params.projectId, ...(params.status ? { status: params.status } : {}) },
    signal,
  });
  return data;
}

export async function getPlanChange(
  params: { projectId: string; requestNo: string },
  signal?: AbortSignal,
): Promise<PlanChangeRequestRecord> {
  const { data } = await requestAction<PlanChangeRequestRecord>({
    action: 'ipdPlanChangeGet',
    method: 'GET',
    params,
    signal,
  });
  return data;
}

export async function savePlanChangeDraft(
  input: SavePlanChangeDraftInput,
): Promise<PlanChangeRequestRecord> {
  const { data } = await requestAction<PlanChangeRequestRecord>({
    action: 'ipdPlanChangeSaveDraft',
    method: 'POST',
    data: input,
  });
  return data;
}

export async function submitPlanChange(input: {
  projectId: string;
  requestNo: string;
  expectedLockVersion: number;
}): Promise<PlanChangeRequestRecord> {
  const { data } = await requestAction<PlanChangeRequestRecord>({
    action: 'ipdPlanChangeSubmit',
    method: 'POST',
    data: input,
  });
  return data;
}

export async function decidePlanChange(input: {
  projectId: string;
  requestNo: string;
  expectedLockVersion: number;
  decision: 'approve' | 'reject';
  comment?: string;
}): Promise<PlanChangeRequestRecord> {
  const { data } = await requestAction<PlanChangeRequestRecord>({
    action: 'ipdPlanChangeDecide',
    method: 'POST',
    data: input,
  });
  return data;
}

export async function withdrawPlanChange(input: {
  projectId: string;
  requestNo: string;
  expectedLockVersion: number;
}): Promise<PlanChangeRequestRecord> {
  const { data } = await requestAction<PlanChangeRequestRecord>({
    action: 'ipdPlanChangeWithdraw',
    method: 'POST',
    data: input,
  });
  return data;
}

export async function getPlanChangeRules(signal?: AbortSignal): Promise<PlanChangeRulesEnvelope> {
  return requestShellConfig<PlanChangeRulesEnvelope>({
    action: 'platformConfigRuntime',
    method: 'GET',
    params: { namespace: 'plm', module: 'plan_change_rules' },
    signal,
  });
}

export async function savePlanChangeRules(input: {
  expectedVersion: number;
  payload: PlanChangeRules;
}): Promise<PlanChangeRulesEnvelope> {
  return requestShellConfig<PlanChangeRulesEnvelope>({
    action: 'platformConfigChange',
    method: 'POST',
    data: {
      namespace: 'plm',
      module: 'plan_change_rules',
      expectedVersion: input.expectedVersion,
      payload: input.payload,
    },
  });
}
