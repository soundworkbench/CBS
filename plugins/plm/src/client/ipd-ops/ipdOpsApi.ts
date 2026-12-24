import { canceled } from '../api/feedback';
import { registerTransport } from '../api/injectAllApiClients';
import { buildAuthHeaders } from '../part-selector/partSelectorApi';
import type { APIClientLike } from '@nocobase/client';
import type {
  IpdDeriveIssueInput,
  IpdDeriveResult,
  IpdDeriveRiskInput,
  IpdDeriveTaskInput,
  IpdIssueCreateInput,
  IpdIssueEscalateEcrInput,
  IpdIssueEscalateEcrResponse,
  IpdIssueListFilter,
  IpdIssueListResponse,
  IpdIssueRecord,
  IpdIssueTransitionInput,
  IpdIssueUpdateInput,
  IpdLinkEntityType,
  IpdRequirementCreateInput,
  IpdRequirementListFilter,
  IpdRequirementListResponse,
  IpdRequirementRecord,
  IpdRequirementUpdateInput,
  IpdReviewCriteriaListFilter,
  IpdReviewCriteriaListResponse,
  IpdReviewFlowsListFilter,
  IpdReviewFlowsListResponse,
  IpdRiskConversion,
  IpdRiskCreateInput,
  IpdRiskListFilter,
  IpdRiskListResponse,
  IpdRiskRecord,
  IpdRiskUpdateInput,
  IpdScheduleWeeklyLoadFilter,
  IpdScheduleWeeklyLoadResponse,
  IpdTaskCreateInput,
  IpdTaskListFilter,
  IpdTaskListResponse,
  IpdTaskRecord,
  IpdTaskUpdateInput,
  IpdTimesheetCreateInput,
  IpdTimesheetDepartmentsResponse,
  IpdTimesheetListFilter,
  IpdTimesheetListResponse,
  IpdTimesheetRecord,
  IpdTimesheetSummaryFilter,
  IpdTimesheetSummaryResponse,
  IpdTimesheetUpdateInput,
  IpdUnclosedLinksResult,
  IpdWorkItemLink,
  IpdWorkItemLinksResponse,
} from '../../shared/ipd-ops/index';

export class IpdOpsApiError extends Error {
  status: number;
  code: string;
  details?: Record<string, unknown>;

  constructor(status: number, code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'IpdOpsApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function extractUnclosedLinksFromError(err: unknown): IpdUnclosedLinksResult | null {
  if (!err || typeof err !== 'object') return null;
  const e = err as { code?: unknown; details?: Record<string, unknown>; hasUnclosedLinks?: unknown; unclosedLinks?: unknown };
  const details = e.details && typeof e.details === 'object' ? e.details : e;
  const hasUnclosed = details.hasUnclosedLinks === true || e.code === 'UNCLOSED_LINKS';
  if (!hasUnclosed) return null;
  const unclosedLinks = Array.isArray(details.unclosedLinks) ? (details.unclosedLinks as IpdWorkItemLink[]) : [];
  return { hasUnclosedLinks: true, unclosedLinks };
}

let activeIpdOpsClient: APIClientLike | null = null;

export function setIpdOpsApiClient(client: APIClientLike | null): void {
  activeIpdOpsClient = client;
}

function getAuthHeaders(): Record<string, string> {
  return buildAuthHeaders(activeIpdOpsClient, { role: 'storage' });
}

function unwrapResponseData<T>(payload: unknown): T {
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

function extractApiError(
  status: number,
  payload: unknown,
  fallbackMessage: string,
): { code: string; message: string; details?: Record<string, unknown> } {
  const obj = (payload && typeof payload === 'object' ? payload : null) as Record<string, any> | null;
  const nested = obj?.error && typeof obj.error === 'object' ? obj.error : null;
  const firstNb = Array.isArray(obj?.errors) ? obj.errors[0] : null;
  const code =
    (typeof nested?.code === 'string' && nested.code) ||
    (typeof obj?.code === 'string' && obj.code) ||
    (typeof firstNb?.code === 'string' && firstNb.code) ||
    `IPD_OPS_HTTP_${status}`;
  const message =
    (typeof nested?.message === 'string' && nested.message) ||
    (typeof obj?.message === 'string' && obj.message) ||
    (typeof firstNb?.message === 'string' && firstNb.message) ||
    fallbackMessage;
  const details = nested ?? obj ?? undefined;
  return { code, message, details };
}

async function requestIpdOps<T>(options: {
  action: string;
  method?: 'GET' | 'POST';
  params?: Record<string, unknown>;
  data?: unknown;
}): Promise<T> {
  const method = options.method ?? 'GET';
  const actionUrl = `plmWorkbench:${options.action}`;

  if (activeIpdOpsClient && typeof activeIpdOpsClient.request === 'function') {
    try {
      const res = await activeIpdOpsClient.request({
        url: actionUrl,
        method: method.toLowerCase(),
        params: options.params,
        data: options.data,
      });
      return unwrapResponseData<T>(res.data);
    } catch (err: any) {
      if (canceled(err)) throw err;
      const status = Number(err?.response?.status ?? err?.status ?? 500);
      const { code, message, details } = extractApiError(
        status,
        err?.response?.data,
        err?.message || `请求失败 (${status})`,
      );
      throw new IpdOpsApiError(status, code, message, details);
    }
  }

  const search = new URLSearchParams();
  if (options.params) {
    for (const [k, v] of Object.entries(options.params)) {
      if (v !== undefined && v !== null && v !== '' && v !== 'ALL') {
        search.set(k, String(v));
      }
    }
  }
  const qs = search.toString();
  const endpoint = `/api/plmWorkbench:${options.action}${qs ? `?${qs}` : ''}`;
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...getAuthHeaders(),
  };
  const init: RequestInit = {
    method,
    credentials: 'same-origin',
    headers,
  };
  if (method === 'POST' && options.data !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(options.data);
  }

  const response = await fetch(endpoint, init);
  let raw: unknown = null;
  try {
    raw = await response.json();
  } catch {
    raw = null;
  }
  if (!response.ok) {
    const { code, message, details } = extractApiError(
      response.status,
      raw,
      `请求失败 (${response.status})`,
    );
    throw new IpdOpsApiError(response.status, code, message, details);
  }
  return unwrapResponseData<T>(raw);
}

// ---- Tasks WBS API ----

export function fetchIpdTasks(filter: IpdTaskListFilter = {}): Promise<IpdTaskListResponse> {
  return requestIpdOps<IpdTaskListResponse>({
    action: 'ipdTasksList',
    method: 'GET',
    params: { ...filter, productLines: filter.productLines?.length ? JSON.stringify(filter.productLines) : undefined },
  });
}

export function createIpdTaskApi(input: IpdTaskCreateInput): Promise<IpdTaskRecord> {
  return requestIpdOps<IpdTaskRecord>({
    action: 'ipdTasksCreate',
    method: 'POST',
    data: input,
  });
}

export function updateIpdTaskApi(
  id: number,
  input: IpdTaskUpdateInput,
): Promise<IpdTaskRecord> {
  return requestIpdOps<IpdTaskRecord>({
    action: 'ipdTasksUpdate',
    method: 'POST',
    params: { id },
    data: { id, ...input },
  });
}

export function deleteIpdTaskApi(
  id: number,
  cascade = false,
  lockVersion?: number,
): Promise<{ deletedIds: number[] }> {
  return requestIpdOps<{ deletedIds: number[] }>({
    action: 'ipdTasksDelete',
    method: 'POST',
    params: { id, cascade },
    data: { id, cascade, lockVersion },
  });
}

// ---- Unified Issues API ----

export function deleteIpdIssueApi(id: number, lockVersion: number) {
  return requestIpdOps<{ deletedId: number }>({
    action: 'ipdIssuesDelete', method: 'POST', data: { id, lockVersion },
  });
}

export function fetchIpdIssues(filter: IpdIssueListFilter = {}): Promise<IpdIssueListResponse> {
  return requestIpdOps<IpdIssueListResponse>({
    action: 'ipdIssuesList',
    method: 'GET',
    params: filter as Record<string, unknown>,
  });
}

export function createIpdIssueApi(input: IpdIssueCreateInput): Promise<IpdIssueRecord> {
  return requestIpdOps<IpdIssueRecord>({
    action: 'ipdIssuesCreate',
    method: 'POST',
    data: input,
  });
}

export function updateIpdIssueApi(
  id: number,
  input: IpdIssueUpdateInput,
): Promise<IpdIssueRecord> {
  return requestIpdOps<IpdIssueRecord>({
    action: 'ipdIssuesUpdate',
    method: 'POST',
    params: { id },
    data: { id, ...input },
  });
}

export function transitionIpdIssueApi(
  id: number,
  input: IpdIssueTransitionInput,
): Promise<IpdIssueRecord> {
  return requestIpdOps<IpdIssueRecord>({
    action: 'ipdIssuesTransition',
    method: 'POST',
    params: { id },
    data: { id, ...input },
  });
}

export function escalateIpdIssueToEcrApi(
  id: number,
  input: IpdIssueEscalateEcrInput,
): Promise<IpdIssueEscalateEcrResponse> {
  return requestIpdOps<IpdIssueEscalateEcrResponse>({
    action: 'ipdIssuesEscalateEcr',
    method: 'POST',
    params: { id },
    data: { id, ...input },
  });
}

// ---- Lightweight Daily Timesheet API ----

export function fetchIpdTimesheets(
  filter: IpdTimesheetListFilter = {},
): Promise<IpdTimesheetListResponse> {
  return requestIpdOps<IpdTimesheetListResponse>({
    action: 'ipdTimesheetList',
    method: 'GET',
    params: filter as Record<string, unknown>,
  });
}

export function createIpdTimesheetApi(
  input: IpdTimesheetCreateInput,
): Promise<IpdTimesheetRecord> {
  return requestIpdOps<IpdTimesheetRecord>({
    action: 'ipdTimesheetCreate',
    method: 'POST',
    data: input,
  });
}

export function updateIpdTimesheetApi(
  id: number,
  input: IpdTimesheetUpdateInput,
): Promise<IpdTimesheetRecord> {
  return requestIpdOps<IpdTimesheetRecord>({
    action: 'ipdTimesheetUpdate',
    method: 'POST',
    params: { id },
    data: { id, ...input },
  });
}

export function deleteIpdTimesheetApi(id: number): Promise<{ deletedId: number }> {
  return requestIpdOps<{ deletedId: number }>({
    action: 'ipdTimesheetDelete',
    method: 'POST',
    params: { id },
    data: { id },
  });
}

export function fetchIpdTimesheetSummary(
  filter: IpdTimesheetSummaryFilter = {},
): Promise<IpdTimesheetSummaryResponse> {
  return requestIpdOps<IpdTimesheetSummaryResponse>({
    action: 'ipdTimesheetSummary',
    method: 'GET',
    params: filter as Record<string, unknown>,
  });
}

export function fetchIpdTimesheetDepartments(): Promise<IpdTimesheetDepartmentsResponse> {
  return requestIpdOps<IpdTimesheetDepartmentsResponse>({
    action: 'ipdTimesheetDepartmentsList',
    method: 'GET',
  });
}

// ---- Wave 2A/2B: Requirements, Risks, Reviews, Weekly Schedule ----

export function fetchIpdRequirements(
  filter: IpdRequirementListFilter = {},
): Promise<IpdRequirementListResponse> {
  return requestIpdOps<IpdRequirementListResponse>({
    action: 'ipdRequirementsList',
    method: 'GET',
    params: filter as Record<string, unknown>,
  });
}

export function createIpdRequirementApi(
  input: IpdRequirementCreateInput,
): Promise<IpdRequirementRecord> {
  return requestIpdOps<IpdRequirementRecord>({
    action: 'ipdRequirementsCreate',
    method: 'POST',
    data: input,
  });
}

export function updateIpdRequirementApi(
  id: number,
  input: IpdRequirementUpdateInput,
): Promise<IpdRequirementRecord> {
  return requestIpdOps<IpdRequirementRecord>({
    action: 'ipdRequirementsUpdate',
    method: 'POST',
    params: { id },
    data: { id, ...input },
  });
}

export function deleteIpdRequirementApi(
  id: number,
  lockVersion?: number,
): Promise<{ deletedId: number }> {
  return requestIpdOps<{ deletedId: number }>({
    action: 'ipdRequirementsDelete',
    method: 'POST',
    params: { id, ...(lockVersion ? { lockVersion } : {}) },
    data: { id, ...(lockVersion ? { lockVersion } : {}) },
  });
}

export function fetchIpdRisks(filter: IpdRiskListFilter = {}): Promise<IpdRiskListResponse> {
  return requestIpdOps<IpdRiskListResponse>({
    action: 'ipdRisksList',
    method: 'GET',
    params: filter as Record<string, unknown>,
  });
}

export function createIpdRiskApi(input: IpdRiskCreateInput): Promise<IpdRiskRecord> {
  return requestIpdOps<IpdRiskRecord>({
    action: 'ipdRisksCreate',
    method: 'POST',
    data: input,
  });
}

export function updateIpdRiskApi(
  id: number,
  input: IpdRiskUpdateInput,
): Promise<IpdRiskRecord> {
  return requestIpdOps<IpdRiskRecord>({
    action: 'ipdRisksUpdate',
    method: 'POST',
    params: { id },
    data: { id, ...input },
  });
}

export function convertIpdRiskToTaskApi(input: { id: number; projectId: string; lockVersion: number }): Promise<IpdRiskConversion> {
  return requestIpdOps<IpdRiskConversion>({ action: 'ipdRiskConvertToTask', method: 'POST', data: input });
}

export function deleteIpdRiskApi(
  id: number,
  lockVersion?: number,
): Promise<{ deletedId: number }> {
  return requestIpdOps<{ deletedId: number }>({
    action: 'ipdRisksDelete',
    method: 'POST',
    params: { id, ...(lockVersion ? { lockVersion } : {}) },
    data: { id, ...(lockVersion ? { lockVersion } : {}) },
  });
}

export function fetchIpdReviewFlows(
  filter: IpdReviewFlowsListFilter = {},
): Promise<IpdReviewFlowsListResponse> {
  return requestIpdOps<IpdReviewFlowsListResponse>({
    action: 'ipdReviewFlowsList',
    method: 'GET',
    params: filter as Record<string, unknown>,
  });
}

export function fetchIpdReviewCriteria(
  filter: IpdReviewCriteriaListFilter = {},
): Promise<IpdReviewCriteriaListResponse> {
  return requestIpdOps<IpdReviewCriteriaListResponse>({
    action: 'ipdReviewCriteriaList',
    method: 'GET',
    params: filter as Record<string, unknown>,
  });
}

export function fetchIpdScheduleWeeklyLoad(
  filter: IpdScheduleWeeklyLoadFilter = {},
): Promise<IpdScheduleWeeklyLoadResponse> {
  return requestIpdOps<IpdScheduleWeeklyLoadResponse>({
    action: 'ipdScheduleWeeklyLoad',
    method: 'GET',
    params: filter as Record<string, unknown>,
  });
}

registerTransport(setIpdOpsApiClient);

// ---- Bidirectional Work Item Links & Derivation ----

export function fetchIpdWorkItemLinks(
  entityType: IpdLinkEntityType,
  entityId: number,
): Promise<IpdWorkItemLinksResponse> {
  return requestIpdOps<IpdWorkItemLinksResponse>({
    action: 'ipdWorkItemLinks',
    method: 'GET',
    params: { entityType, entityId },
  });
}

export function checkIpdWorkItemClose(
  entityType: IpdLinkEntityType,
  entityId: number,
): Promise<IpdUnclosedLinksResult> {
  return requestIpdOps<IpdUnclosedLinksResult>({
    action: 'ipdWorkItemCloseCheck',
    method: 'GET',
    params: { entityType, entityId },
  });
}

export function deriveIssueFromTaskApi(
  input: IpdDeriveIssueInput,
): Promise<IpdDeriveResult<'task', 'issue'>> {
  return requestIpdOps<IpdDeriveResult<'task', 'issue'>>({
    action: 'ipdTaskDeriveIssue',
    method: 'POST',
    data: input,
  });
}

export function deriveIssueFromRiskApi(
  input: IpdDeriveIssueInput,
): Promise<IpdDeriveResult<'risk', 'issue'>> {
  return requestIpdOps<IpdDeriveResult<'risk', 'issue'>>({
    action: 'ipdRiskDeriveIssue',
    method: 'POST',
    data: input,
  });
}

export function deriveRiskFromIssueApi(
  input: IpdDeriveRiskInput,
): Promise<IpdDeriveResult<'issue', 'risk'>> {
  return requestIpdOps<IpdDeriveResult<'issue', 'risk'>>({
    action: 'ipdIssueDeriveRisk',
    method: 'POST',
    data: input,
  });
}

export function deriveTaskFromWorkItemApi(
  input: IpdDeriveTaskInput,
): Promise<IpdDeriveResult<'issue' | 'risk', 'task'>> {
  return requestIpdOps<IpdDeriveResult<'issue' | 'risk', 'task'>>({
    action: 'ipdWorkItemDeriveTask',
    method: 'POST',
    data: input,
  });
}

export function complaintRequest<T>(
  action: 'complaintGet' | 'complaintSave' | 'complaintRule' | 'complaintConfigure' | 'complaintScan',
  data: unknown = {},
) {
  return requestIpdOps<T>({ action, method: 'POST', data });
}
