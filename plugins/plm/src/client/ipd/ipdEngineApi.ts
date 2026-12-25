/**
 * Authenticated API client & React hook for Native IPD Project Engine (`/api/plmWorkbench:ipd*`).
 * Mirrors `Blocks.tsx` `useAPIClient()` injection and sends `Authorization`, `X-Authenticator`,
 * `X-Role`, and `X-Locale` headers in standalone `fetch` fallback mode.
 */

import { useEffect } from 'react';
import type { APIClientLike } from '@nocobase/client';
import { registerTransport } from '../api/injectAllApiClients';
import { buildAuthHeaders } from '../part-selector/partSelectorApi';
import type {
  AddNodeCommentInput,
  AddNodeCommentResult,
  ApproveTrGateRequest,
  ApproveTrGateResult,
  BindNodeDeliverableInput,
  BindNodeDeliverableResult,
  CreateNativeProjectInput,
  CreateNativeProjectResult,
  FormalReviewDetailResponse,
  GetFormalReviewParams,
  IpdEmployeeDirectoryResponse,
  IpdNodeAgentDrawerResponse,
  IpdPlmCandidateArtifact,
  IpdProjectRecord,
  IpdProjectTeamResponse,
  IpdReviewRolePolicy,
  IpdTemplatesResponse,
  IpdTrGateBlocker,
  IpdTrGateVerdict,
  IpdWorkflowNodeDetail,
  IpdWorkflowNodeRecord,
  SaveDeliverableContentInput,
  SaveDeliverableContentResult,
  SaveProjectTeamInput,
  SaveReviewRolePolicyInput,
  SendFeishuCardInput,
  SendFeishuCardResult,
  StageBaselineResponse,
  StartFormalReviewInput,
  StartFormalReviewResult,
  SubmitFormalReviewInput,
  SubmitFormalReviewResult,
  TogglePreReviewItemInput,
  TogglePreReviewItemResult,
  TriggerNodeAgentEventInput,
  TriggerNodeAgentEventResult,
  UpdateIpdProjectInput,
  UpdateIpdProjectResult,
  UpdateStageBaselineInput,
  UpdateStageBaselineResult,
  UpdateWorkflowNodeInput,
  UpdateWorkflowNodeResult,
} from './ipdClientTypes.js';

export interface IpdApiConflictDetails {
  currentLockVersion?: number;
  latestNode?: Partial<IpdWorkflowNodeRecord>;
  blockers?: IpdTrGateBlocker[];
  vetoFailures?: IpdTrGateBlocker[];
}

export class IpdApiError extends Error {
  status: number;
  code: string;
  conflict?: IpdApiConflictDetails;

  constructor(
    status: number,
    code: string,
    message: string,
    conflict?: IpdApiConflictDetails,
  ) {
    super(message);
    this.name = 'IpdApiError';
    this.status = status;
    this.code = code;
    this.conflict = conflict;
  }
}

let activeIpdApiClient: APIClientLike | null = null;

export function setIpdApiClient(client: APIClientLike | null): void {
  activeIpdApiClient = client;
}

export function getIpdApiClient(): APIClientLike | null {
  return activeIpdApiClient;
}

/**
 * Syncs an explicit NocoBase APIClient instance into the IPD API layer when provided.
 * For automatic NocoBase context binding inside `RdWorkbenchApp`/`Blocks`, call
 * `useNocoBaseIpdAuth()` from `./useNocoBaseIpdAuth.js`.
 */
export function useIpdApiClientSync(apiClient?: APIClientLike | null): void {
  useEffect(() => {
    if (apiClient) {
      setIpdApiClient(apiClient);
    }
  }, [apiClient]);
}

export function getIpdAuthHeaders(): Record<string, string> {
  return buildAuthHeaders(activeIpdApiClient, {
    authenticator: true,
    role: 'storage',
    locale: true,
  });
}

function getAuthHeaders(): Record<string, string> {
  return getIpdAuthHeaders();
}

function unwrapNocoBaseData<T>(payload: unknown): T {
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

function extractErrorDetails(
  status: number,
  rawData: unknown,
  fallbackMessage: string,
): { code: string; message: string; conflict?: IpdApiConflictDetails } {
  const obj =
    rawData && typeof rawData === 'object'
      ? (rawData as Record<string, unknown>)
      : null;
  const nestedErr =
    obj?.error && typeof obj.error === 'object'
      ? (obj.error as Record<string, unknown>)
      : null;
  const details =
    (obj?.details && typeof obj.details === 'object'
      ? (obj.details as Record<string, unknown>)
      : null) ??
    (nestedErr?.details && typeof nestedErr.details === 'object'
      ? (nestedErr.details as Record<string, unknown>)
      : null);
  const firstNbErr = Array.isArray(obj?.errors)
    ? (obj.errors[0] as Record<string, unknown> | undefined)
    : undefined;

  const code =
    (typeof nestedErr?.code === 'string' && nestedErr.code) ||
    (typeof obj?.code === 'string' && obj.code) ||
    (typeof firstNbErr?.code === 'string' && firstNbErr.code) ||
    `IPD_ENGINE_HTTP_${status}`;

  const message =
    (typeof nestedErr?.message === 'string' && nestedErr.message) ||
    (typeof obj?.message === 'string' && obj.message) ||
    (typeof firstNbErr?.message === 'string' && firstNbErr.message) ||
    fallbackMessage;

  const verdictObj =
    details?.verdict && typeof details.verdict === 'object'
      ? (details.verdict as Partial<IpdTrGateVerdict>)
      : obj?.verdict && typeof obj.verdict === 'object'
        ? (obj.verdict as Partial<IpdTrGateVerdict>)
        : undefined;

  const currentLockVersion =
    typeof details?.actualLockVersion === 'number'
      ? details.actualLockVersion
      : typeof details?.currentLockVersion === 'number'
        ? details.currentLockVersion
        : typeof obj?.actualLockVersion === 'number'
          ? obj.actualLockVersion
          : typeof obj?.currentLockVersion === 'number'
            ? obj.currentLockVersion
            : typeof nestedErr?.actualLockVersion === 'number'
              ? nestedErr.actualLockVersion
              : typeof nestedErr?.currentLockVersion === 'number'
                ? nestedErr.currentLockVersion
                : undefined;
  const latestNode =
    (details?.latestNode as Partial<IpdWorkflowNodeRecord> | undefined) ??
    (obj?.latestNode as Partial<IpdWorkflowNodeRecord> | undefined) ??
    (nestedErr?.latestNode as Partial<IpdWorkflowNodeRecord> | undefined);
  const blockers =
    (Array.isArray(details?.blockers) ? (details.blockers as IpdTrGateBlocker[]) : undefined) ??
    (Array.isArray(verdictObj?.blockers) ? verdictObj.blockers : undefined) ??
    (Array.isArray(obj?.blockers) ? (obj.blockers as IpdTrGateBlocker[]) : undefined) ??
    (Array.isArray(nestedErr?.blockers) ? (nestedErr.blockers as IpdTrGateBlocker[]) : undefined);
  const vetoFailures =
    (Array.isArray(details?.vetoFailures) ? (details.vetoFailures as IpdTrGateBlocker[]) : undefined) ??
    (Array.isArray(verdictObj?.vetoFailures) ? verdictObj.vetoFailures : undefined) ??
    (Array.isArray(obj?.vetoFailures) ? (obj.vetoFailures as IpdTrGateBlocker[]) : undefined);

  const conflict =
    currentLockVersion !== undefined || latestNode || blockers || vetoFailures
      ? { currentLockVersion, latestNode, blockers, vetoFailures }
      : undefined;

  return { code, message, conflict };
}

export async function requestIpdAction<T>(options: {
  action: string;
  method?: 'GET' | 'POST';
  params?: Record<string, unknown>;
  data?: unknown;
  signal?: AbortSignal;
}): Promise<T> {
  const method = options.method ?? 'GET';
  const resourceAction = `plmWorkbench:${options.action}`;

  if (activeIpdApiClient && typeof activeIpdApiClient.request === 'function') {
    try {
      const res = await activeIpdApiClient.request({
        url: resourceAction,
        method: method.toLowerCase(),
        params: options.params,
        data: options.data,
        signal: options.signal,
      });
      return unwrapNocoBaseData<T>(res.data);
    } catch (err: unknown) {
      const errObj = err as {
        response?: { status?: number; data?: unknown };
        status?: number;
        message?: string;
      };
      const status = Number(errObj?.response?.status ?? errObj?.status ?? 500);
      const { code, message, conflict } = extractErrorDetails(
        status,
        errObj?.response?.data,
        errObj?.message || `请求失败 (${status})`,
      );
      throw new IpdApiError(status, code, message, conflict);
    }
  }

  const search = new URLSearchParams();
  if (options.params) {
    for (const [key, val] of Object.entries(options.params)) {
      if (val !== undefined && val !== null && val !== '') {
        search.set(key, String(val));
      }
    }
  }
  const qs = search.toString();
  const fullUrl = `/api/${resourceAction}${qs ? `?${qs}` : ''}`;

  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...getAuthHeaders(),
  };
  if (options.data !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(fullUrl, {
    method,
    credentials: 'include',
    headers,
    signal: options.signal,
    body: options.data !== undefined ? JSON.stringify(options.data) : undefined,
  });

  let rawData: unknown = null;
  try {
    rawData = await res.json();
  } catch {
    rawData = null;
  }

  if (!res.ok) {
    const { code, message, conflict } = extractErrorDetails(
      res.status,
      rawData,
      `请求失败 (${res.status})`,
    );
    throw new IpdApiError(res.status, code, message, conflict);
  }

  return unwrapNocoBaseData<T>(rawData);
}

export async function fetchIpdTemplates(
  signal?: AbortSignal,
): Promise<IpdTemplatesResponse> {
  return requestIpdAction<IpdTemplatesResponse>({
    action: 'ipdTemplates',
    method: 'GET',
    signal,
  });
}

export async function downloadDeliverable(id: string, filename: string, projectId?: string, deliverableId?: string | number | null) {
  // Reference templates are standalone shell files. Node attachments may span multiple storage objects.
  const scoped = projectId && deliverableId != null;
  const url = scoped ? 'plmWorkbench:ipdDeliverablePreview' : 'workbenchShell:attachmentsGet';
  const params: Record<string, string> = scoped
    ? { projectId, deliverableId: String(deliverableId), attachmentId: id, download: '1' } : { id };
  let blob: Blob;
  if (activeIpdApiClient?.request) {
    const response = await activeIpdApiClient.request<Blob>({ url, method: 'get', params, responseType: 'blob' });
    blob = response.data;
  } else {
    const response = await fetch('/api/' + url + '?' + new URLSearchParams(params), {
      credentials: 'include', headers: getAuthHeaders(),
    });
    if (!response.ok) throw new Error('附件下载失败');
    blob = await response.blob();
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export async function fetchIpdEmployeeDirectory(
  params?: { q?: string; search?: string; limit?: number },
  signal?: AbortSignal,
): Promise<IpdEmployeeDirectoryResponse> {
  const searchTerm = params?.q ?? params?.search;
  return requestIpdAction<IpdEmployeeDirectoryResponse>({
    action: 'ipdEmployeeDirectory',
    method: 'GET',
    params: searchTerm || params?.limit
      ? {
          ...(searchTerm ? { q: searchTerm } : {}),
          ...(params?.limit ? { limit: params.limit } : {}),
        }
      : undefined,
    signal,
  });
}

export async function createIpdProject(
  input: CreateNativeProjectInput,
): Promise<CreateNativeProjectResult> {
  return requestIpdAction<CreateNativeProjectResult>({
    action: 'ipdProjectCreate',
    method: 'POST',
    data: input,
  });
}

export interface BatchDeleteIpdProjectsInput {
  items: Array<{ projectId: string; lockVersion: number; confirmName: string }>;
  confirmIds: string[];
}

export interface BatchDeleteIpdProjectsResult {
  deleted: Array<{ id: string; name: string; hiddenNodes: number }>;
  failed: Array<{ id: string; name: string; code: string; reason: string }>;
}

export interface RecycleBinProjectItem {
  id: number | string | null;
  work_item_id: string;
  name: string;
  source: 'native' | 'meegle' | string | null;
  line_name: string | null;
  stage: string | null;
  status: string | null;
  lock_version: number;
  deleted_at: string | null;
  deleted_by_user_id: string | null;
  deleted_by_nickname: string | null;
}

export interface IpdProjectRecycleBinResponse {
  page: number;
  pageSize: number;
  total: number;
  items: RecycleBinProjectItem[];
}

export interface RestoreIpdProjectResult {
  projectId: string;
  lockVersion: number;
  refreshQueued?: boolean;
}

export function deleteIpdProject(input: { projectId: string; lockVersion: number; confirmName: string }) {
  return requestIpdAction<{ projectId: string; hiddenNodes?: number }>({
    action: 'ipdProjectDelete',
    method: 'POST',
    data: input,
  });
}

export function batchDeleteIpdProjects(input: BatchDeleteIpdProjectsInput) {
  return requestIpdAction<BatchDeleteIpdProjectsResult>({
    action: 'ipdProjectBatchDelete',
    method: 'POST',
    data: input,
  });
}

export function fetchIpdProjectRecycleBin(
  params?: { page?: number; pageSize?: number },
  signal?: AbortSignal,
) {
  return requestIpdAction<IpdProjectRecycleBinResponse>({
    action: 'ipdProjectRecycleBinList',
    method: 'GET',
    params,
    signal,
  });
}

export function restoreIpdProject(input: { projectId: string; lockVersion: number }) {
  return requestIpdAction<RestoreIpdProjectResult>({
    action: 'ipdProjectRestore',
    method: 'POST',
    data: input,
  });
}

export async function updateIpdProject(
  input: UpdateIpdProjectInput,
): Promise<UpdateIpdProjectResult> {
  return requestIpdAction<UpdateIpdProjectResult>({
    action: 'ipdProjectUpdate',
    method: 'POST',
    data: input,
  });
}

export async function updateIpdNode(
  input: UpdateWorkflowNodeInput,
): Promise<UpdateWorkflowNodeResult> {
  return requestIpdAction<UpdateWorkflowNodeResult>({
    action: 'ipdNodeUpdate',
    method: 'POST',
    data: input,
  });
}

export async function bindIpdDeliverable(
  input: BindNodeDeliverableInput,
): Promise<BindNodeDeliverableResult> {
  return requestIpdAction<BindNodeDeliverableResult>({
    action: 'ipdDeliverableBind',
    method: 'POST',
    data: input,
  });
}

export async function toggleIpdPreReview(
  input: TogglePreReviewItemInput,
): Promise<TogglePreReviewItemResult> {
  return requestIpdAction<TogglePreReviewItemResult>({
    action: 'ipdPreReviewToggle',
    method: 'POST',
    data: input,
  });
}

export async function createIpdComment(
  input: AddNodeCommentInput,
): Promise<AddNodeCommentResult> {
  return requestIpdAction<AddNodeCommentResult>({
    action: 'ipdCommentCreate',
    method: 'POST',
    data: input,
  });
}

export async function evaluateIpdTr(
  params: { projectId: string; nodeKey: string },
  signal?: AbortSignal,
): Promise<IpdTrGateVerdict> {
  return requestIpdAction<IpdTrGateVerdict>({
    action: 'ipdTrEvaluate',
    method: 'GET',
    params,
    signal,
  });
}

export async function decideIpdTr(
  input: ApproveTrGateRequest,
): Promise<ApproveTrGateResult> {
  const { projectId, nodeKey, ...strictBody } = input;
  return requestIpdAction<ApproveTrGateResult>({
    action: 'ipdTrDecide',
    method: 'POST',
    params: { projectId, nodeKey },
    data: strictBody,
  });
}

export interface IpdProjectDetailResponse {
  project: IpdProjectRecord;
  nodes: IpdWorkflowNodeDetail[];
  availableArtifacts: IpdPlmCandidateArtifact[];
}

export async function fetchIpdProjectDetail(
  projectId: string,
  signal?: AbortSignal,
): Promise<IpdProjectDetailResponse> {
  return requestIpdAction<IpdProjectDetailResponse>({
    action: 'ipdProjectDetail',
    method: 'GET',
    params: { projectId },
    signal,
  });
}

export async function sendIpdFeishuCard(
  input: SendFeishuCardInput,
): Promise<SendFeishuCardResult> {
  return requestIpdAction<SendFeishuCardResult>({
    action: 'ipdFeishuCardSend',
    method: 'POST',
    data: input,
  });
}

export async function fetchIpdNodeAgentDrawer(
  params: { projectId: string; nodeKey: string },
  signal?: AbortSignal,
): Promise<IpdNodeAgentDrawerResponse> {
  return requestIpdAction<IpdNodeAgentDrawerResponse>({
    action: 'ipdNodeAgentDrawer',
    method: 'GET',
    params,
    signal,
  });
}

export async function saveIpdDeliverableContent(
  input: SaveDeliverableContentInput,
): Promise<SaveDeliverableContentResult> {
  return requestIpdAction<SaveDeliverableContentResult>({
    action: 'ipdDeliverableContentSave',
    method: 'POST',
    data: input,
  });
}

export async function triggerIpdNodeAgentEvent(
  input: TriggerNodeAgentEventInput,
): Promise<TriggerNodeAgentEventResult> {
  return requestIpdAction<TriggerNodeAgentEventResult>({
    action: 'ipdNodeAgentEventTrigger',
    method: 'POST',
    data: input,
  });
}

export async function startIpdFormalReview(
  input: StartFormalReviewInput,
): Promise<StartFormalReviewResult> {
  return requestIpdAction<StartFormalReviewResult>({
    action: 'ipdFormalReviewStart',
    method: 'POST',
    data: input,
  });
}

export async function submitIpdFormalReview(
  input: SubmitFormalReviewInput,
): Promise<SubmitFormalReviewResult> {
  return requestIpdAction<SubmitFormalReviewResult>({
    action: 'ipdFormalReviewSubmit',
    method: 'POST',
    data: input,
  });
}

export async function fetchIpdFormalReview(
  params: GetFormalReviewParams,
  signal?: AbortSignal,
): Promise<FormalReviewDetailResponse> {
  return requestIpdAction<FormalReviewDetailResponse>({
    action: 'ipdFormalReviewGet',
    method: 'GET',
    params: params as Record<string, unknown>,
    signal,
  });
}

export async function fetchIpdProjectTeam(
  projectId: string,
  signal?: AbortSignal,
): Promise<IpdProjectTeamResponse> {
  return requestIpdAction<IpdProjectTeamResponse>({
    action: 'ipdProjectTeamGet',
    method: 'GET',
    params: { projectId },
    signal,
  });
}

export async function saveIpdProjectTeam(
  input: SaveProjectTeamInput,
): Promise<IpdProjectTeamResponse> {
  return requestIpdAction<IpdProjectTeamResponse>({
    action: 'ipdProjectTeamSave',
    method: 'POST',
    data: input,
  });
}

export async function fetchIpdReviewRolePolicy(
  signal?: AbortSignal,
): Promise<IpdReviewRolePolicy> {
  return requestIpdAction<IpdReviewRolePolicy>({
    action: 'ipdReviewRolePolicyGet',
    method: 'GET',
    signal,
  });
}

export async function saveIpdReviewRolePolicy(
  input: SaveReviewRolePolicyInput,
): Promise<IpdReviewRolePolicy> {
  return requestIpdAction<IpdReviewRolePolicy>({
    action: 'ipdReviewRolePolicySave',
    method: 'POST',
    data: input,
  });
}

registerTransport(setIpdApiClient);

export async function fetchWeeklyBoard(weekStart: string, ids: string[], signal: AbortSignal) {
  type Item = import('../../shared/weekly').Weekly & { projectId: string };
  const snapshots = new Map<string, Item>();
  for (let start = 0; start < ids.length && !signal.aborted; start += 40) {
    const projectIds = JSON.stringify(ids.slice(start, start + 40));
    const { items } = await requestIpdAction<{ items: Item[] }>({
      action: 'ipdWeeklyHistory', params: { weekStart, projectIds }, signal,
    });
    for (const item of items) snapshots.set(item.projectId, item);
  }
  return snapshots;
}

export function fetchWeeklyHistory(projectId: string, signal: AbortSignal) {
  return requestIpdAction<{ items: import('../../shared/weekly').WeeklySnapshot[] }>({
    action: 'ipdWeeklyHistory', params: { projectId }, signal,
  });
}

export async function fetchIpdStageBaseline(
  projectId: string,
  signal?: AbortSignal,
): Promise<StageBaselineResponse> {
  return requestIpdAction<StageBaselineResponse>({
    action: 'ipdStageBaselineGet',
    method: 'GET',
    params: { projectId },
    signal,
  });
}

export async function updateIpdStageBaseline(
  input: UpdateStageBaselineInput,
): Promise<UpdateStageBaselineResult> {
  return requestIpdAction<UpdateStageBaselineResult>({
    action: 'ipdStageBaselineUpdate',
    method: 'POST',
    data: input,
  });
}

export * from './ipdProjectDocsApi.js';
