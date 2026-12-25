// Every product line view already loads this module, so the defaults share its chunk.
import '../../shared/product-lines';
import { canceled } from './feedback';
import type { APIClientLike } from '@nocobase/client';
import type {
  SapRectificationCategory,
  SapRectificationListResponse,
  SapRectificationScanResponse,
  SapRectificationSeverity,
  SapRectificationStatus,
} from '../../shared/plm/sap-rectification';
import type {
  PlmAvlQualApproveInput,
  PlmAvlQualApproveResponse,
  PlmBaselineDiffResponse,
  PlmBaselineFreezeInput,
  PlmBaselinesListResponse,
  PlmBomBaseline,
  PlmBomDiffSummary,
  PlmBomResponse,
  PlmBomSearchFilter,
  PlmBomSearchResponse,
  PlmCadBomImportInput,
  PlmCadBomImportResponse,
  PlmCadBridgeExportFormat,
  PlmCadBridgeExportResponse,
  PlmCadLockInput,
  PlmCadLockResponse,
  PlmCertCreateInput,
  PlmCertsListResponse,
  PlmCertUpdateInput,
  PlmComplianceCert,
  PlmCreateEcnInput,
  PlmEcn,
  PlmEcnSignoffInput,
  PlmEcnSignoffResponse,
  PlmEcnsFilter,
  PlmEcnsListResponse,
  PlmEcnTransitionInput,
  PlmEcnTransitionResponse,
  PlmEcnVerifyCloseInput,
  PlmEcnVerifyCloseResponse,
  PlmEcr,
  PlmDirectoryMember,
  PlmEcrCreateInput,
  PlmEcrUpdateInput,
  PlmEcrHistoricalImportInput,
  PlmEcrHistoricalImportResponse,
  PlmEcrNodeSignoffInput,
  PlmEcrNodeSignoffResponse,
  PlmEcrNotifyDispatchInput,
  PlmEcrNotifyDispatchResponse,
  PlmEcrNotifyPreviewResponse,
  PlmEcrsListResponse,
  PlmEcrTransitionInput,
  PlmEcrTransitionResponse,
  PlmFileMarkup,
  PlmFileMarkupCreateInput,
  PlmFileMarkupsListResponse,
  PlmFileMarkupToIssueInput,
  PlmFileMarkupToIssueResponse,
  PlmFileMarkupUpdateInput,
  PlmOverviewResponse,
  PlmBomOverviewResponse,
  PlmPartDetailResponse,
  PlmPartRequest,
  PlmPartRequestCreateInput,
  PlmPartRequestReviewInput,
  PlmPartRequestReviewResponse,
  PlmPartRequestsListResponse,
  PlmPartsFilter,
  PlmPartSimilarResponse,
  PlmPartsListResponse,
  PlmQualityCreateInput,
  PlmQualityIssue,
  PlmQualityIssuesListResponse,
  PlmQualityToEcrInput,
  PlmQualityToEcrResponse,
  PlmQualityUpdateInput,
  PlmReleasePackage,
  PlmReleasePackagesListResponse,
  PlmReleasePkgCreateInput,
  PlmReleasePkgDownloadResponse,
  PlmRequirementCreateInput,
  PlmRequirementRecord,
  PlmRequirementsListResponse,
  PlmRequirementUpdateInput,
  PlmSapSyncActionResponse,
  PlmSapSyncQueueResponse,
  PlmSapSyncRequest,
  PlmSyncHealthResponse,
  PlmTrReadinessResponse,
  PlmVaultFile,
  PlmVaultFilesListResponse,
  PlmVaultHistoryResponse,
  PlmVaultReleaseInput,
  PlmVaultUploadChunkInput,
  PlmVaultUploadChunkResponse,
  PlmVaultUploadInitInput,
  PlmVaultUploadInitResponse,
  PlmVaultUploadInput,
  PlmWhereUsedResult,
} from '../../shared/plm/index';
import type {
  CbbShelfResponse,
  InsightCreateInput,
  InsightIssue,
  InsightsListResponse,
  InsightUpdateInput,
  PlanningBundleResponse,
  RdSnapshotResponse,
  RefreshRequestRecord,
} from '../../shared/types';

export class PlmApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'PlmApiError';
    this.status = status;
    this.code = code;
  }
}

let activeApiClient: APIClientLike | null = null;

export function setWorkbenchApiClient(client: APIClientLike | null): void {
  activeApiClient = client;
}

export function getAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  try {
    const token = (activeApiClient as any)?.auth?.getToken?.();
    if (typeof token === 'string' && token.trim()) {
      headers.Authorization = `Bearer ${token.trim()}`;
    }
  } catch {
    // ignore
  }
  if (typeof window !== 'undefined' && window.localStorage) {
    if (!headers.Authorization) {
      const storedToken = window.localStorage.getItem('NOCOBASE_TOKEN');
      if (storedToken) headers.Authorization = `Bearer ${storedToken}`;
    }
    const role = window.localStorage.getItem('NOCOBASE_ROLE');
    if (role) headers['X-Role'] = role;
  }
  return headers;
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

function extractErrorInfo(
  status: number,
  data: unknown,
  fallbackCode: string,
  fallbackMessage: string,
): { code: string; message: string } {
  const obj = (data && typeof data === 'object' ? data : null) as Record<string, any> | null;
  const nestedErr = obj?.error && typeof obj.error === 'object' ? obj.error : null;
  const firstNbErr = Array.isArray(obj?.errors) ? obj.errors[0] : null;
  const code =
    (typeof nestedErr?.code === 'string' && nestedErr.code) ||
    (typeof obj?.code === 'string' && obj.code) ||
    (typeof firstNbErr?.code === 'string' && firstNbErr.code) ||
    fallbackCode;
  const message =
    (typeof nestedErr?.message === 'string' && nestedErr.message) ||
    (typeof obj?.message === 'string' && obj.message) ||
    (typeof firstNbErr?.message === 'string' && firstNbErr.message) ||
    fallbackMessage;
  return { code, message };
}

interface ReadContext { client?: APIClientLike | null; signal?: AbortSignal }

export async function requestAction<T>(options: ReadContext & {
  action: string;
  method?: 'GET' | 'POST';
  params?: Record<string, unknown>;
  data?: unknown;
  allowStatus?: number[];
}): Promise<{ status: number; data: T }> {
  const method = options.method ?? 'GET';
  const url = `plmWorkbench:${options.action}`;

  const client = options.client ?? activeApiClient;
  if (client && typeof client.request === 'function') {
    try {
      const res = await client.request({
        ...(options.signal && { signal: options.signal }),
        url,
        method: method.toLowerCase(),
        params: options.params,
        data: options.data,
      });
      return {
        status: res.status ?? 200,
        data: unwrapNocoBaseData<T>(res.data),
      };
    } catch (err: any) {
      if (canceled(err)) throw err;
      const status = Number(err?.response?.status ?? err?.status ?? 500);
      const rawData = err?.response?.data;
      if (options.allowStatus?.includes(status) && rawData) {
        return {
          status,
          data: unwrapNocoBaseData<T>(rawData),
        };
      }
      const { code, message } = extractErrorInfo(
        status,
        rawData,
        `RD_WORKBENCH_HTTP_${status}`,
        err?.message || `请求失败 (${status})`,
      );
      throw new PlmApiError(status, code, message);
    }
  }

  // Fallback for standalone / non-NocoBase context using standard /api/plmWorkbench:* endpoint
  const search = new URLSearchParams();
  if (options.params) {
    for (const [k, v] of Object.entries(options.params)) {
      if (v !== undefined && v !== null && v !== '') {
        search.set(k, String(v));
      }
    }
  }
  const qs = search.toString();
  const fullUrl = `/api/${url}${qs ? `?${qs}` : ''}`;
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...getAuthHeaders(),
  };
  if (options.data !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(fullUrl, {
    signal: options.signal,
    method,
    credentials: 'include',
    headers,
    body: options.data !== undefined ? JSON.stringify(options.data) : undefined,
  });

  let rawData: unknown = null;
  try {
    rawData = await res.json();
  } catch {
    rawData = null;
  }

  if (!res.ok) {
    if (options.allowStatus?.includes(res.status) && rawData) {
      return { status: res.status, data: unwrapNocoBaseData<T>(rawData) };
    }
    const { code, message } = extractErrorInfo(
      res.status,
      rawData,
      `RD_WORKBENCH_HTTP_${res.status}`,
      `请求失败 (${res.status})`,
    );
    throw new PlmApiError(res.status, code, message);
  }

  return { status: res.status, data: unwrapNocoBaseData<T>(rawData) };
}

// ==================== RD & Planning API ====================

export async function fetchRdSnapshot(context?: ReadContext, view: 'full' | 'roadmap' | 'projects' = 'full'): Promise<RdSnapshotResponse> {
  const { data } = await requestAction<RdSnapshotResponse>({
    action: 'snapshot', ...context, params: view === 'full' ? undefined : { view },
  });
  return data;
}

export async function scheduleProject(projectId: string, release: string, expectedVersion: number) {
  await requestAction({ action: 'ipdProjectSchedule', method: 'POST', data: { projectId, release, expectedVersion } });
}

export async function fetchPlanningBundle(forceRefresh = false, context?: ReadContext): Promise<PlanningBundleResponse> {
  const { data } = await requestAction<PlanningBundleResponse>({
    action: 'planningBundle', ...context,
    params: forceRefresh ? { refresh: '1' } : undefined,
  });
  return data;
}

export async function fetchCbbShelf(forceRefresh = false): Promise<CbbShelfResponse> {
  const { data } = await requestAction<CbbShelfResponse>({
    action: 'cbbShelf',
    params: forceRefresh ? { refresh: '1' } : undefined,
  });
  return data;
}

export async function fetchInsightsList(filter?: {
  category?: string;
  severity?: string;
  status?: string;
  productLine?: string;
  q?: string;
  includeLiveAlerts?: boolean;
}): Promise<InsightsListResponse> {
  const params: Record<string, unknown> = {};
  if (filter?.category && filter.category !== 'ALL') params.category = filter.category;
  if (filter?.severity && filter.severity !== 'ALL') params.severity = filter.severity;
  if (filter?.status && filter.status !== 'ALL') params.status = filter.status;
  if (filter?.productLine && filter.productLine !== 'ALL') params.productLine = filter.productLine;
  if (filter?.q) params.q = filter.q;
  if (filter?.includeLiveAlerts === false) params.includeLiveAlerts = '0';
  const { data } = await requestAction<InsightsListResponse>({
    action: 'insightsList',
    params,
  });
  return data;
}

export async function createInsightIssueApi(
  input: InsightCreateInput,
): Promise<{ ok: true; issue: InsightIssue }> {
  const { data } = await requestAction<{ ok: true; issue: InsightIssue }>({
    action: 'insightsCreate',
    method: 'POST',
    data: input,
  });
  return data;
}

export async function updateInsightIssueApi(
  input: InsightUpdateInput,
): Promise<{ ok: true; issue: InsightIssue }> {
  const { data } = await requestAction<{ ok: true; issue: InsightIssue }>({
    action: 'insightsUpdate',
    method: 'POST',
    data: input,
  });
  return data;
}

export interface SystemOverviewResponse { html: string }

export async function fetchSystemOverview(): Promise<SystemOverviewResponse> {
  const { data } = await requestAction<SystemOverviewResponse>({
    action: 'systemOverview',
  });
  return data;
}

export async function triggerProjectRefresh(
  workItemId: string,
): Promise<{ ok: boolean; request: RefreshRequestRecord }> {
  const { data } = await requestAction<{ ok: boolean; request: RefreshRequestRecord }>({
    action: 'requestRefresh',
    method: 'POST',
    data: { workItemId },
  });
  return data;
}

export async function fetchProjectRefreshStatus(
  workItemId: string,
): Promise<{ ok: boolean; workItemId: string; request: RefreshRequestRecord | null }> {
  const { data } = await requestAction<{
    ok: boolean;
    workItemId: string;
    request: RefreshRequestRecord | null;
  }>({
    action: 'refreshStatus',
    params: { workItemId },
  });
  return data;
}

// ==================== PLM P0 / P1 API ====================

export async function fetchPlmOverview(): Promise<PlmOverviewResponse> {
  const { data } = await requestAction<PlmOverviewResponse>({ action: 'plmOverview' });
  return data;
}

export async function fetchPlmBomOverview(): Promise<PlmBomOverviewResponse> {
  const { data } = await requestAction<PlmBomOverviewResponse>({
    action: 'plmOverview',
    params: { scope: 'bom' },
  });
  return data;
}

export async function fetchPlmParts(
  filter?: PlmPartsFilter,
): Promise<PlmPartsListResponse> {
  const params: Record<string, unknown> = {};
  if (filter?.q) params.q = filter.q;
  if (filter?.cleansingStatus) params.cleansingStatus = filter.cleansingStatus;
  if (filter?.excludeProductTypes) params.excludeProductTypes = filter.excludeProductTypes;
  if (filter?.productType && filter.productType !== 'ALL') {
    params.productType = filter.productType;
  }
  if (filter?.productGroup) params.productGroup = filter.productGroup;
  if (filter?.dataSource && filter.dataSource !== 'all') {
    params.dataSource = filter.dataSource;
  }
  if (filter?.tool && filter.tool !== 'ALL') params.tool = filter.tool;
  if (filter?.lifecycle) params.lifecycle = filter.lifecycle;
  if (filter?.reuse) params.reuse = filter.reuse;
  if (filter?.lockedOnly) params.lockedOnly = '1';
  if (typeof filter?.hasBom === 'boolean') {
    params.hasBom = filter.hasBom ? '1' : '0';
  }
  if (filter?.category) params.category = filter.category;
  if (typeof filter?.page === 'number' && filter.page > 0) params.page = filter.page;
  if (typeof filter?.pageSize === 'number' && filter.pageSize > 0) {
    params.pageSize = filter.pageSize;
  }
  const { data } = await requestAction<PlmPartsListResponse>({
    action: 'plmParts',
    params,
  });
  return data;
}

export async function searchPlmBoms(
  filter?: PlmBomSearchFilter,
): Promise<PlmBomSearchResponse> {
  const params: Record<string, unknown> = {};
  if (filter?.q) params.q = filter.q;
  if (filter?.plant) params.plant = filter.plant;
  if (filter?.productType && filter.productType !== 'ALL') {
    params.productType = filter.productType;
  }
  if (filter?.dataSource && filter.dataSource !== 'all') {
    params.dataSource = filter.dataSource;
  }
  if (typeof filter?.page === 'number' && filter.page > 0) params.page = filter.page;
  if (typeof filter?.pageSize === 'number' && filter.pageSize > 0) {
    params.pageSize = filter.pageSize;
  }
  const { data } = await requestAction<PlmBomSearchResponse>({
    action: 'plmBomSearch',
    params,
  });
  return data;
}

export async function fetchPlmPartDetail(sap: string): Promise<PlmPartDetailResponse> {
  const { data } = await requestAction<PlmPartDetailResponse>({
    action: 'plmPartDetail',
    params: { sap },
  });
  return data;
}

export async function fetchPlmWhereUsed(
  sap: string,
  opts?: { maxDepth?: number },
): Promise<PlmWhereUsedResult> {
  const params: Record<string, unknown> = { sap };
  if (typeof opts?.maxDepth === 'number' && opts.maxDepth > 0) {
    params.maxDepth = opts.maxDepth;
  }
  const { data } = await requestAction<PlmWhereUsedResult>({
    action: 'plmWhereUsed',
    params,
  });
  return data;
}

export async function fetchPlmBom(
  productId: string,
  opts?: { plant?: string; bomKey?: string; maxDepth?: number },
): Promise<PlmBomResponse> {
  const params: Record<string, unknown> = { productId };
  if (opts?.plant) params.plant = opts.plant;
  if (opts?.bomKey) params.bomKey = opts.bomKey;
  if (typeof opts?.maxDepth === 'number' && opts.maxDepth > 0) {
    params.maxDepth = opts.maxDepth;
  }
  const { data } = await requestAction<PlmBomResponse>({
    action: 'plmBom',
    params,
  });
  return data;
}

export async function fetchPlmBomDiff(productId: string): Promise<PlmBomDiffSummary> {
  const { data } = await requestAction<PlmBomDiffSummary>({
    action: 'plmBomDiff',
    params: { productId },
  });
  return data;
}

export async function fetchPlmEcns(filter?: PlmEcnsFilter): Promise<PlmEcnsListResponse> {
  const params: Record<string, unknown> = {};
  if (filter?.status) params.status = filter.status;
  if (filter?.q) params.q = filter.q;
  if (filter?.tool && filter.tool !== 'ALL') params.tool = filter.tool;
  const { data } = await requestAction<PlmEcnsListResponse>({
    action: 'plmEcns',
    params,
  });
  return data;
}

export async function createPlmEcn(
  input: PlmCreateEcnInput,
): Promise<{ ok: true; ecn: PlmEcn }> {
  const { data } = await requestAction<{ ok: true; ecn: PlmEcn }>({
    action: 'plmCreateEcn',
    method: 'POST',
    data: input,
  });
  return data;
}

export async function transitionPlmEcn(
  id: string,
  input: PlmEcnTransitionInput,
): Promise<PlmEcnTransitionResponse> {
  const { data } = await requestAction<PlmEcnTransitionResponse>({
    action: 'plmTransitionEcn',
    method: 'POST',
    data: { id, ...input },
  });
  return data;
}

export async function togglePlmCadLock(input: PlmCadLockInput): Promise<PlmCadLockResponse> {
  const { data } = await requestAction<PlmCadLockResponse>({
    action: 'plmCadLock',
    method: 'POST',
    data: input,
  });
  return data;
}

export async function fetchPlmSapSyncQueue(): Promise<PlmSapSyncQueueResponse> {
  const { data } = await requestAction<PlmSapSyncQueueResponse>({
    action: 'plmSapSync',
    method: 'GET',
  });
  return data;
}

export async function runPlmSapSync(
  input: PlmSapSyncRequest,
): Promise<PlmSapSyncActionResponse & { error?: string }> {
  const { data } = await requestAction<PlmSapSyncActionResponse & { error?: string }>({
    action: 'plmSapSync',
    method: 'POST',
    data: input,
    allowStatus: [422],
  });
  return data;
}

// ==================== PLM P2-C: Material Dedup & Part Requests ====================

export async function fetchPlmPartSimilar(params: {
  q: string;
  productType?: string;
  limit?: number;
}): Promise<PlmPartSimilarResponse> {
  const { data } = await requestAction<PlmPartSimilarResponse>({
    action: 'plmPartSimilar',
    params: {
      q: params.q,
      productType: params.productType || undefined,
      limit: params.limit ?? 10,
    },
  });
  return data;
}

export async function fetchPlmPartRequests(filter?: {
  status?: string;
  q?: string;
}): Promise<PlmPartRequestsListResponse> {
  const { data } = await requestAction<PlmPartRequestsListResponse>({
    action: 'plmPartRequests',
    params: {
      status: filter?.status && filter.status !== 'ALL' ? filter.status : undefined,
      q: filter?.q || undefined,
    },
  });
  return data;
}

export async function createPlmPartRequest(
  input: PlmPartRequestCreateInput,
): Promise<{ ok: true; request: PlmPartRequest }> {
  const { data } = await requestAction<{ ok: true; request: PlmPartRequest }>({
    action: 'plmPartRequestCreate',
    method: 'POST',
    data: input,
  });
  return data;
}

export async function reviewPlmPartRequest(
  input: PlmPartRequestReviewInput,
): Promise<PlmPartRequestReviewResponse> {
  const { data } = await requestAction<PlmPartRequestReviewResponse>({
    action: 'plmPartRequestReview',
    method: 'POST',
    data: input,
  });
  return data;
}

// ==================== PLM P2-D: BOM Baselines & Diff ====================

export async function fetchPlmBaselines(filter?: {
  productId?: string;
  plant?: string;
  bomKey?: string;
  material?: string;
  stageTag?: string;
}): Promise<PlmBaselinesListResponse> {
  const { data } = await requestAction<PlmBaselinesListResponse>({
    action: 'plmBaselines',
    params: {
      productId: filter?.productId || undefined,
      plant: filter?.plant,
      bomKey: filter?.bomKey,
      material: filter?.material || undefined,
      stageTag: filter?.stageTag && filter.stageTag !== 'ALL' ? filter.stageTag : undefined,
    },
  });
  return data;
}

export async function freezePlmBaseline(
  input: PlmBaselineFreezeInput,
): Promise<{ ok: true; baseline: PlmBomBaseline }> {
  const { data } = await requestAction<{ ok: true; baseline: PlmBomBaseline }>({
    action: 'plmBaselineFreeze',
    method: 'POST',
    data: input,
  });
  return data;
}

export async function fetchPlmBaselineDiff(
  fromBaseline: string,
  toBaseline: string,
): Promise<PlmBaselineDiffResponse> {
  const { data } = await requestAction<PlmBaselineDiffResponse>({
    action: 'plmBaselineDiff',
    params: { fromBaseline, toBaseline },
  });
  return data;
}

// ==================== PLM P2-E: ECR & ECN CCB Signoff / Close ====================

export async function fetchPlmEcrs(filter?: {
  status?: string;
  reasonType?: string;
  involvesCertification?: boolean;
  notifyStatus?: string;
  q?: string;
  page?: number;
  pageSize?: number;
}): Promise<PlmEcrsListResponse> {
  const { data } = await requestAction<PlmEcrsListResponse>({
    action: 'plmEcrs',
    params: {
      status: filter?.status && filter.status !== 'ALL' ? filter.status : undefined,
      reasonType: filter?.reasonType && filter.reasonType !== 'ALL' ? filter.reasonType : undefined,
      involvesCertification:
        typeof filter?.involvesCertification === 'boolean'
          ? String(filter.involvesCertification)
          : undefined,
      notifyStatus:
        filter?.notifyStatus && filter.notifyStatus !== 'ALL' ? filter.notifyStatus : undefined,
      q: filter?.q || undefined,
      page: filter?.page,
      pageSize: filter?.pageSize,
    },
  });
  return data;
}

export async function createPlmEcr(
  input: PlmEcrCreateInput,
): Promise<{ ok: true; ecr: PlmEcr }> {
  const { data } = await requestAction<{ ok: true; ecr: PlmEcr }>({
    action: 'plmEcrCreate',
    method: 'POST',
    data: input,
  });
  return data;
}

export async function updatePlmEcr(
  input: PlmEcrUpdateInput,
): Promise<{ ok: true; ecr: PlmEcr }> {
  const { data } = await requestAction<{ ok: true; ecr: PlmEcr }>({
    action: 'plmEcrUpdate',
    method: 'POST',
    data: input,
  });
  return data;
}

export async function transitionPlmEcr(
  input: PlmEcrTransitionInput,
): Promise<PlmEcrTransitionResponse> {
  const { data } = await requestAction<PlmEcrTransitionResponse>({
    action: 'plmEcrTransition',
    method: 'POST',
    data: input,
  });
  return data;
}

export async function signoffPlmEcrNode(
  input: PlmEcrNodeSignoffInput,
): Promise<PlmEcrNodeSignoffResponse> {
  const { data } = await requestAction<PlmEcrNodeSignoffResponse>({
    action: 'plmEcrNodeSignoff',
    method: 'POST',
    data: input,
  });
  return data;
}

export async function fetchPlmEcrNotifyPreview(
  ecrNo: string,
  departments?: string[],
): Promise<PlmEcrNotifyPreviewResponse> {
  const { data } = await requestAction<PlmEcrNotifyPreviewResponse>({
    action: 'plmEcrNotifyPreview',
    method: departments ? 'POST' : 'GET',
    params: { ecrNo },
    data: departments ? { ecrNo, departments } : undefined,
  });
  return data;
}

export async function dispatchPlmEcrNotify(
  input: PlmEcrNotifyDispatchInput,
): Promise<PlmEcrNotifyDispatchResponse> {
  const { data } = await requestAction<PlmEcrNotifyDispatchResponse>({
    action: 'plmEcrNotifyDispatch',
    method: 'POST',
    data: input,
  });
  return data;
}

export async function importPlmHistoricalEcrs(
  input: PlmEcrHistoricalImportInput,
): Promise<PlmEcrHistoricalImportResponse> {
  const { data } = await requestAction<PlmEcrHistoricalImportResponse>({
    action: 'plmEcrHistoricalImport',
    method: 'POST',
    data: input,
  });
  return data;
}

export async function searchPlmEmployeeDirectory(
  q: string,
  limit = 12,
): Promise<{ items: PlmDirectoryMember[]; total: number }> {
  const { data } = await requestAction<{
    items: PlmDirectoryMember[];
    total: number;
  }>({
    action: 'plmEmployeeDirectory',
    params: { q: q.trim() || undefined, limit },
  });
  return data ?? { items: [], total: 0 };
}

export async function signoffPlmEcn(
  input: PlmEcnSignoffInput,
): Promise<PlmEcnSignoffResponse> {
  const { data } = await requestAction<PlmEcnSignoffResponse>({
    action: 'plmEcnSignoff',
    method: 'POST',
    data: input,
  });
  return data;
}

export async function verifyClosePlmEcn(
  input: PlmEcnVerifyCloseInput,
): Promise<PlmEcnVerifyCloseResponse> {
  const { data } = await requestAction<PlmEcnVerifyCloseResponse>({
    action: 'plmEcnVerifyClose',
    method: 'POST',
    data: input,
  });
  return data;
}

// ==================== PLM P2-F: Vault & Release Packages ====================

export async function fetchPlmVaultFiles(filter?: {
  sapCode?: string;
  fileCategory?: string;
  category?: string;
  lifecycle?: string;
  lifecycleState?: string;
  status?: string;
  docMasterId?: string;
  latestOnly?: boolean;
  q?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}): Promise<PlmVaultFilesListResponse> {
  const category = filter?.fileCategory ?? filter?.category;
  const lifecycle = filter?.lifecycle ?? filter?.lifecycleState ?? filter?.status;
  const query = filter?.q ?? filter?.search;
  const { data } = await requestAction<PlmVaultFilesListResponse>({
    action: 'plmVaultFiles',
    params: {
      sapCode: filter?.sapCode || undefined,
      fileCategory: category && category !== 'ALL' ? category : undefined,
      lifecycle: lifecycle && lifecycle !== 'ALL' ? lifecycle : undefined,
      docMasterId: filter?.docMasterId || undefined,
      latestOnly: filter?.latestOnly ? '1' : undefined,
      q: query || undefined,
      page: filter?.page,
      pageSize: filter?.pageSize,
    },
  });
  return data;
}

/**
 * Paginates through all matching vault files for scoped lookups (e.g., per-part 3D lookup)
 * so records beyond the default 50-row page are never silently truncated.
 */
export async function fetchAllPlmVaultFiles(
  filter?: {
    sapCode?: string;
    fileCategory?: string;
    lifecycle?: string;
    docMasterId?: string;
    latestOnly?: boolean;
    q?: string;
  },
  pageSize = 200,
): Promise<PlmVaultFilesListResponse> {
  const collected: PlmVaultFile[] = [];
  const seenIds = new Set<string>();
  let page = 1;
  let total = 0;
  let totalAll: number | undefined;
  const maxPages = 100;

  while (page <= maxPages) {
    const res = await fetchPlmVaultFiles({ ...filter, page, pageSize });
    const batch = res.items ?? res.files ?? [];
    if (typeof res.total === 'number') total = res.total;
    if (typeof res.totalAll === 'number') totalAll = res.totalAll;

    let added = 0;
    for (const item of batch) {
      if (!seenIds.has(item.fileId)) {
        seenIds.add(item.fileId);
        collected.push(item);
        added += 1;
      }
    }

    const effectiveSize =
      typeof res.pageSize === 'number' && res.pageSize > 0 ? res.pageSize : pageSize;
    if (batch.length === 0 || added === 0) break;
    if (typeof res.totalPages === 'number' && page >= res.totalPages) break;
    if (typeof res.total === 'number' && collected.length >= res.total) break;
    if (typeof res.totalPages !== 'number' && batch.length < effectiveSize) break;
    page += 1;
  }

  return {
    total: Math.max(total, collected.length),
    totalAll,
    page: 1,
    pageSize: collected.length || pageSize,
    totalPages: 1,
    items: collected,
    files: collected,
  };
}

export async function fetchPlmVaultHistory(
  docMasterId: string,
): Promise<PlmVaultHistoryResponse> {
  const { data } = await requestAction<PlmVaultHistoryResponse>({
    action: 'plmVaultHistory',
    params: { docMasterId },
  });
  return data;
}

export async function uploadPlmVaultFile(
  input: PlmVaultUploadInput,
): Promise<{ ok: true; file: PlmVaultFile }> {
  const { data } = await requestAction<{ ok: true; file: PlmVaultFile }>({
    action: 'plmVaultUpload',
    method: 'POST',
    data: input,
  });
  return data;
}

export async function initPlmVaultChunkUpload(
  input: PlmVaultUploadInitInput,
): Promise<PlmVaultUploadInitResponse> {
  const { data } = await requestAction<PlmVaultUploadInitResponse>({
    action: 'plmVaultUploadInit',
    method: 'POST',
    data: input,
  });
  return data;
}

export async function uploadPlmVaultChunk(
  input: PlmVaultUploadChunkInput,
): Promise<PlmVaultUploadChunkResponse> {
  const { data } = await requestAction<PlmVaultUploadChunkResponse>({
    action: 'plmVaultUploadChunk',
    method: 'POST',
    data: input,
  });
  return data;
}

export async function completePlmVaultChunkUpload(
  uploadId: string,
): Promise<{ ok: true; file: PlmVaultFile }> {
  const { data } = await requestAction<{ ok: true; file: PlmVaultFile }>({
    action: 'plmVaultUploadComplete',
    method: 'POST',
    data: { uploadId },
  });
  return data;
}

export function getPlmVaultDownloadUrl(fileId: string, inline = false): string {
  const qs = new URLSearchParams({ fileId });
  if (inline) qs.set('preview', 'file');
  return `/api/plmWorkbench:plmVaultDownload?${qs.toString()}`;
}

export async function fetchPlmVaultFileBlob(
  fileId: string,
  inline = false,
): Promise<{ blob: Blob; mimeType: string }> {
  const url = getPlmVaultDownloadUrl(fileId, inline);
  const res = await fetch(url, {
    method: 'GET',
    credentials: 'include',
    headers: getAuthHeaders(),
  });
  if (!res.ok) {
    let rawData: unknown = null;
    try {
      rawData = await res.json();
    } catch {
      rawData = null;
    }
    const { code, message } = extractErrorInfo(
      res.status,
      rawData,
      `VAULT_DOWNLOAD_HTTP_${res.status}`,
      `文件获取失败 (${res.status})`,
    );
    throw new PlmApiError(res.status, code, message);
  }
  const blob = await res.blob();
  const mimeType = res.headers.get('Content-Type') || blob.type || 'application/octet-stream';
  return { blob, mimeType };
}

export async function fetchPlmVaultFileArrayBuffer(fileId: string): Promise<ArrayBuffer> {
  const url = getPlmVaultDownloadUrl(fileId, true);
  const res = await fetch(url, {
    method: 'GET',
    credentials: 'include',
    headers: getAuthHeaders(),
  });
  if (!res.ok) {
    let rawData: unknown = null;
    try {
      rawData = await res.json();
    } catch {
      rawData = null;
    }
    const { code, message } = extractErrorInfo(
      res.status,
      rawData,
      `VAULT_DOWNLOAD_HTTP_${res.status}`,
      `3D 图档加载失败 (${res.status})`,
    );
    throw new PlmApiError(res.status, code, message);
  }
  return res.arrayBuffer();
}

export async function releasePlmVaultFile(
  input: PlmVaultReleaseInput,
): Promise<{ ok: true; file: PlmVaultFile }> {
  const { data } = await requestAction<{ ok: true; file: PlmVaultFile }>({
    action: 'plmVaultRelease',
    method: 'POST',
    data: input,
  });
  return data;
}

export async function fetchPlmReleasePkgs(filter?: {
  status?: string;
  supplierName?: string;
  q?: string;
}): Promise<PlmReleasePackagesListResponse> {
  const { data } = await requestAction<PlmReleasePackagesListResponse>({
    action: 'plmReleasePkgs',
    params: {
      status: filter?.status && filter.status !== 'ALL' ? filter.status : undefined,
      supplierName: filter?.supplierName || undefined,
      q: filter?.q || undefined,
    },
  });
  return data;
}

export async function createPlmReleasePkg(
  input: PlmReleasePkgCreateInput,
): Promise<{ ok: true; pkg: PlmReleasePackage }> {
  const { data } = await requestAction<{ ok: true; pkg: PlmReleasePackage }>({
    action: 'plmReleasePkgCreate',
    method: 'POST',
    data: input,
  });
  return data;
}

export async function downloadPlmReleasePkg(
  pkgNo: string,
): Promise<PlmReleasePkgDownloadResponse> {
  const { data } = await requestAction<PlmReleasePkgDownloadResponse>({
    action: 'plmReleasePkgDownload',
    method: 'POST',
    data: { pkgNo },
  });
  return data;
}

export function getPlmReleasePkgFileDownloadUrl(pkgNo: string, fileId: string): string {
  const qs = new URLSearchParams({ pkgNo, fileId });
  return `/api/plmWorkbench:plmReleasePkgFileDownload?${qs.toString()}`;
}

export async function fetchPlmReleasePkgFileBlob(
  pkgNo: string,
  fileId: string,
): Promise<{ blob: Blob; mimeType: string; watermarked: boolean; fileName: string | null }> {
  const url = getPlmReleasePkgFileDownloadUrl(pkgNo, fileId);
  const res = await fetch(url, {
    method: 'GET',
    credentials: 'include',
    headers: getAuthHeaders(),
  });
  if (!res.ok) {
    let rawData: unknown = null;
    try {
      rawData = await res.json();
    } catch {
      rawData = null;
    }
    const { code, message } = extractErrorInfo(
      res.status,
      rawData,
      `RELEASE_PKG_FILE_HTTP_${res.status}`,
      `下载外发受控文件失败 (${res.status})`,
    );
    throw new PlmApiError(res.status, code, message);
  }
  const blob = await res.blob();
  const mimeType = res.headers.get('Content-Type') || blob.type || 'application/octet-stream';
  const watermarked = res.headers.get('X-PLM-Watermarked') === 'true';
  const cd = res.headers.get('Content-Disposition') || '';
  const utf8Match = /filename\*=UTF-8''([^;]+)/i.exec(cd);
  const plainMatch = /filename="([^"]+)"/i.exec(cd);
  const fileName = utf8Match?.[1]
    ? decodeURIComponent(utf8Match[1])
    : plainMatch?.[1] || null;
  return { blob, mimeType, watermarked, fileName };
}

export async function revokePlmReleasePkg(
  pkgNo: string,
): Promise<{ ok: true; pkg: PlmReleasePackage }> {
  const { data } = await requestAction<{ ok: true; pkg: PlmReleasePackage }>({
    action: 'plmReleasePkgRevoke',
    method: 'POST',
    data: { pkgNo },
  });
  return data;
}

// ==================== PLM P3-A: DVT Quality Issues / CAPA ====================

export async function fetchPlmQualityIssues(filter?: {
  severity?: string;
  status?: string;
  stage?: string;
  material?: string;
  projectWorkItemId?: string;
  q?: string;
}): Promise<PlmQualityIssuesListResponse> {
  const { data } = await requestAction<PlmQualityIssuesListResponse>({
    action: 'plmQualityIssues',
    params: {
      severity: filter?.severity && filter.severity !== 'ALL' ? filter.severity : undefined,
      status: filter?.status && filter.status !== 'ALL' ? filter.status : undefined,
      stage: filter?.stage && filter.stage !== 'ALL' ? filter.stage : undefined,
      material: filter?.material || undefined,
      projectWorkItemId: filter?.projectWorkItemId || undefined,
      q: filter?.q || undefined,
    },
  });
  return data;
}

export async function createPlmQualityIssue(
  input: PlmQualityCreateInput,
): Promise<{ ok: true; issue: PlmQualityIssue }> {
  const { data } = await requestAction<{ ok: true; issue: PlmQualityIssue }>({
    action: 'plmQualityCreate',
    method: 'POST',
    data: input,
  });
  return data;
}

export async function updatePlmQualityIssue(
  input: PlmQualityUpdateInput,
): Promise<{ ok: true; issue: PlmQualityIssue }> {
  const { data } = await requestAction<{ ok: true; issue: PlmQualityIssue }>({
    action: 'plmQualityUpdate',
    method: 'POST',
    data: input,
  });
  return data;
}

export async function convertPlmQualityToEcr(
  input: PlmQualityToEcrInput,
): Promise<PlmQualityToEcrResponse> {
  const { data } = await requestAction<PlmQualityToEcrResponse>({
    action: 'plmQualityToEcr',
    method: 'POST',
    data: input,
  });
  return data;
}

// ==================== PLM P3-B: Compliance Certs ====================

export async function fetchPlmCerts(filter?: {
  certType?: string;
  status?: string;
  material?: string;
  safetyCritical?: boolean;
  q?: string;
}): Promise<PlmCertsListResponse> {
  const { data } = await requestAction<PlmCertsListResponse>({
    action: 'plmCerts',
    params: {
      certType: filter?.certType && filter.certType !== 'ALL' ? filter.certType : undefined,
      status: filter?.status && filter.status !== 'ALL' ? filter.status : undefined,
      material: filter?.material || undefined,
      safetyCritical:
        typeof filter?.safetyCritical === 'boolean'
          ? filter.safetyCritical
            ? '1'
            : '0'
          : undefined,
      q: filter?.q || undefined,
    },
  });
  return data;
}

export async function createPlmCert(
  input: PlmCertCreateInput,
): Promise<{ ok: true; cert: PlmComplianceCert }> {
  const { data } = await requestAction<{ ok: true; cert: PlmComplianceCert }>({
    action: 'plmCertCreate',
    method: 'POST',
    data: input,
  });
  return data;
}

export async function updatePlmCert(
  input: PlmCertUpdateInput,
): Promise<{ ok: true; cert: PlmComplianceCert }> {
  const { data } = await requestAction<{ ok: true; cert: PlmComplianceCert }>({
    action: 'plmCertUpdate',
    method: 'POST',
    data: input,
  });
  return data;
}

// ==================== PLM P3-C: Requirements RTM & AVL Qual ====================

export async function fetchPlmRequirements(filter?: {
  recordType?: 'rtm' | 'avl_qual';
  productId?: string;
  material?: string;
  status?: string;
  testResult?: string;
  q?: string;
}): Promise<PlmRequirementsListResponse> {
  const { data } = await requestAction<PlmRequirementsListResponse>({
    action: 'plmRequirements',
    params: {
      recordType: filter?.recordType || undefined,
      productId: filter?.productId || undefined,
      material: filter?.material || undefined,
      status: filter?.status && filter.status !== 'ALL' ? filter.status : undefined,
      testResult: filter?.testResult && filter.testResult !== 'ALL' ? filter.testResult : undefined,
      q: filter?.q || undefined,
    },
  });
  return data;
}

export async function createPlmRequirement(
  input: PlmRequirementCreateInput,
): Promise<{ ok: true; record: PlmRequirementRecord }> {
  const { data } = await requestAction<{ ok: true; record: PlmRequirementRecord }>({
    action: 'plmRequirementCreate',
    method: 'POST',
    data: input,
  });
  return data;
}

export async function updatePlmRequirement(
  input: PlmRequirementUpdateInput,
): Promise<{ ok: true; record: PlmRequirementRecord }> {
  const { data } = await requestAction<{ ok: true; record: PlmRequirementRecord }>({
    action: 'plmRequirementUpdate',
    method: 'POST',
    data: input,
  });
  return data;
}

export async function approvePlmAvlQual(
  input: PlmAvlQualApproveInput,
): Promise<PlmAvlQualApproveResponse> {
  const { data } = await requestAction<PlmAvlQualApproveResponse>({
    action: 'plmAvlQualApprove',
    method: 'POST',
    data: input,
  });
  return data;
}

// ==================== PLM P3-D: TR / DCP Readiness ====================

export async function fetchTrReadiness(params: {
  projectId?: string;
  material?: string;
}): Promise<PlmTrReadinessResponse> {
  const { data } = await requestAction<PlmTrReadinessResponse>({
    action: 'trReadiness',
    params: {
      projectId: params.projectId || undefined,
      material: params.material || undefined,
    },
  });
  return data;
}

// ==================== PLM P3-E: CAD Integration Bridge ====================

export async function exportPlmCadBridge(params: {
  format: PlmCadBridgeExportFormat;
  q?: string;
  limit?: number;
}): Promise<PlmCadBridgeExportResponse> {
  const { data } = await requestAction<PlmCadBridgeExportResponse>({
    action: 'plmCadBridgeExport',
    params: {
      format: params.format,
      q: params.q || undefined,
      limit: params.limit ?? 500,
    },
  });
  return data;
}

export async function importPlmCadBom(
  input: PlmCadBomImportInput,
): Promise<PlmCadBomImportResponse> {
  const { data } = await requestAction<PlmCadBomImportResponse>({
    action: 'plmCadBomImport',
    method: 'POST',
    data: input,
  });
  return data;
}

// ==================== PLM P2-G: Sync Freshness & Health ====================

export async function fetchPlmSyncHealth(): Promise<PlmSyncHealthResponse> {
  const { data } = await requestAction<PlmSyncHealthResponse>({
    action: 'plmSyncHealth',
  });
  return data;
}

// ==================== 3D CAD Viewer File Markups ====================

export async function fetchPlmFileMarkups(
  fileId: string,
): Promise<PlmFileMarkupsListResponse> {
  const { data } = await requestAction<PlmFileMarkupsListResponse>({
    action: 'plmFileMarkups',
    params: { fileId },
  });
  return data;
}

export async function createPlmFileMarkup(
  input: PlmFileMarkupCreateInput,
): Promise<{ ok: true; markup: PlmFileMarkup }> {
  const { data } = await requestAction<{ ok: true; markup: PlmFileMarkup }>({
    action: 'plmFileMarkupCreate',
    method: 'POST',
    data: input,
  });
  return data;
}

export async function updatePlmFileMarkup(
  input: PlmFileMarkupUpdateInput,
): Promise<{ ok: true; markup: PlmFileMarkup }> {
  const { data } = await requestAction<{ ok: true; markup: PlmFileMarkup }>({
    action: 'plmFileMarkupUpdate',
    method: 'POST',
    data: input,
  });
  return data;
}

export async function convertPlmFileMarkupToIssue(
  input: PlmFileMarkupToIssueInput,
): Promise<PlmFileMarkupToIssueResponse> {
  const { data } = await requestAction<PlmFileMarkupToIssueResponse>({
    action: 'plmFileMarkupToIssue',
    method: 'POST',
    data: input,
  });
  return data;
}

export async function deletePlmFileMarkup(
  markupNo: string,
): Promise<{ ok: true; markupNo: string }> {
  const { data } = await requestAction<{ ok: true; markupNo: string }>({
    action: 'plmFileMarkupDelete',
    method: 'POST',
    data: { markupNo },
  });
  return data;
}

// ==================== SAP Rectification Weekly Audit ====================

export interface SapRectificationListParams {
  category?: SapRectificationCategory | string;
  severity?: SapRectificationSeverity | string;
  status?: SapRectificationStatus | 'all' | string;
  search?: string;
  page?: number;
  pageSize?: number;
}

export async function fetchSapRectificationList(
  params?: SapRectificationListParams,
  options?: { client?: APIClientLike | null; signal?: AbortSignal },
): Promise<SapRectificationListResponse> {
  const { data } = await requestAction<SapRectificationListResponse>({
    action: 'sapRectificationList',
    method: 'GET',
    params: {
      category: params?.category || undefined,
      severity: params?.severity || undefined,
      status: params?.status || undefined,
      search: params?.search?.trim() || undefined,
      page: params?.page,
      pageSize: params?.pageSize,
    },
    client: options?.client,
    signal: options?.signal,
  });
  return data;
}

export async function triggerSapRectificationScan(
  options?: { client?: APIClientLike | null; signal?: AbortSignal },
): Promise<SapRectificationScanResponse> {
  const { data } = await requestAction<SapRectificationScanResponse>({
    action: 'sapRectificationScan',
    method: 'POST',
    data: {},
    client: options?.client,
    signal: options?.signal,
  });
  return data;
}
