import { canceled } from '../api/feedback';
import { useEffect, useMemo } from 'react';
import type { APIClientLike } from '@nocobase/client';
import type {
  PostLaunchReviewCreateInput,
  PostLaunchReviewListFilter,
  PostLaunchReviewListResponse,
  PostLaunchReviewRecord,
  PlrReviewWindow,
} from '../../shared/commercial-loop/index';
import type {
  LeadAttributionStatus,
  RdCommercialSimulationRecord,
  RdDataGapRegistryItem,
  RdMetricGapActionRecord,
  RdProductLeadAttributionRecord,
} from '../../shared/product-workbench/index';
import type {
  GtmFirstOrderListFilter,
  GtmFirstOrderListResponse,
  GtmFirstOrderRecord,
  GtmFirstOrderUpsertInput,
  GtmLaunchPlanListFilter,
  GtmLaunchPlanListResponse,
  GtmLaunchPlanRecord,
  GtmLaunchPlanStatusUpdateInput,
  GtmLaunchPlanUpsertInput,
  GtmSalesKitExportCheckResult,
  GtmSalesKitListFilter,
  GtmSalesKitListResponse,
  GtmSalesKitPublishInput,
  GtmSalesKitRecord,
  GtmSalesKitUpsertInput,
  GtmSummaryResponse,
  GtmValuePropListFilter,
  GtmValuePropListResponse,
  GtmValuePropRecord,
  GtmValuePropStatusUpdateInput,
  GtmValuePropUpsertInput,
} from '../../shared/gtm/index';

export class GtmApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(status: number, code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'GtmApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface GrowthSummaryResponse {
  financialsRestricted: boolean;
  launchReadiness: GtmSummaryResponse['launch_plans'];
  valuePropositions: GtmSummaryResponse['value_propositions'];
  commercialPerformance?: {
    dataMode: 'actual';
    portfolioNetRevenueK: number | null;
    directProductRevenueK: number | null;
    proLeadAssistRevenueK: number | null;
    totalActualArrK: number | null;
    actualReviewsCount: number;
  };
  simulationsIsolated?: {
    dataMode: 'simulation';
    count: number;
  };
}

export interface LeadAttributionListFilter {
  source_product_id?: number;
  target_pro_product_id?: number;
  review_window?: PlrReviewWindow;
}

export interface LeadAttributionListResponse {
  items: RdProductLeadAttributionRecord[];
  total: number;
  nonAdditiveNotice: string;
  proLeadAssistRevenueK: number | null;
}

export interface LeadAttributionUpsertInput {
  id?: number;
  expected_lock_version?: number;
  source_product_id: number;
  source_version_id?: number | null;
  review_window?: PlrReviewWindow;
  target_pro_product_id: number;
  qualified_leads_count?: number | null;
  converted_orders_count?: number | null;
  attributed_pipeline_k?: number | null;
  attributed_booked_rev_k?: number | null;
  attribution_rule?: string;
  verification_status?: LeadAttributionStatus;
}

export interface CommercialSimulationListFilter {
  product_id?: number;
  product_version_id?: number;
  base_plr_id?: number;
}

export interface CommercialSimulationListResponse {
  dataMode: 'simulation';
  items: RdCommercialSimulationRecord[];
  total: number;
}

export interface CommercialSimulationCreateInput {
  product_id: number;
  product_version_id?: number | null;
  base_plr_id?: number | null;
  scenario_name: string;
  assumptions_json: Record<string, unknown>;
  simulated_metrics_json: Record<string, unknown>;
}

export interface PlrGapActionListFilter {
  plr_id?: number;
  product_id?: number;
  status?: string;
}

export interface PlrGapActionListResponse {
  items: RdMetricGapActionRecord[];
  total: number;
}

export interface PlrConvertGapToActionInput {
  idempotency_key: string;
  plr_id: number;
  product_id?: number | null;
  product_version_id?: number | null;
  metric_key: string;
  target_value?: number | null;
  actual_value?: number | null;
  gap_summary?: string;
  assignee_user_id: string;
  project_id?: string | null;
  title?: string;
  priority?: 'P0' | 'P1' | 'P2';
}

export interface PlrConvertGapToActionResult {
  gapAction: RdMetricGapActionRecord;
  requirement: Record<string, unknown> | null;
  task: Record<string, unknown> | null;
  idempotentHit: boolean;
}

export interface PlrReopenGapVerificationInput {
  gap_action_id: number;
  expected_lock_version: number;
  assignee_user_id?: string;
  reason?: string;
}

export interface PlrReopenGapVerificationResult {
  gapAction: RdMetricGapActionRecord;
  task: Record<string, unknown> | null;
  verificationRound: number;
}

export interface DataGapRegistryListResponse {
  items: RdDataGapRegistryItem[];
  total: number;
  summary: {
    connected: number;
    pending_verify: number;
    not_connected: number;
  };
  financialsRestricted: boolean;
}

export interface GrowthHubApiMethods {
  getGrowthSummary(options?: { includeFinancials?: boolean; refresh?: '1' }): Promise<GrowthSummaryResponse>;
  listPostLaunchReviews(filter?: PostLaunchReviewListFilter & { refresh?: '1' }): Promise<PostLaunchReviewListResponse>;
  createPostLaunchReview(input: PostLaunchReviewCreateInput): Promise<PostLaunchReviewRecord>;
  listLeadAttributions(filter?: LeadAttributionListFilter & { refresh?: '1' }): Promise<LeadAttributionListResponse>;
  upsertLeadAttribution(input: LeadAttributionUpsertInput): Promise<RdProductLeadAttributionRecord>;
  listCommercialSimulations(
    filter?: CommercialSimulationListFilter & { refresh?: '1' },
  ): Promise<CommercialSimulationListResponse>;
  createCommercialSimulation(
    input: CommercialSimulationCreateInput,
  ): Promise<RdCommercialSimulationRecord>;
  deleteCommercialSimulation(
    id: number,
  ): Promise<{ deleted: true; id: number; dataMode: 'simulation' }>;
  listPlrGapActions(filter?: PlrGapActionListFilter & { refresh?: '1' }): Promise<PlrGapActionListResponse>;
  convertPlrGapToAction(input: PlrConvertGapToActionInput): Promise<PlrConvertGapToActionResult>;
  reopenPlrGapVerification(
    input: PlrReopenGapVerificationInput,
  ): Promise<PlrReopenGapVerificationResult>;
  listDataGapRegistry(filter?: {
    domain?: string;
    status?: string;
    refresh?: '1';
  }): Promise<DataGapRegistryListResponse>;
}

export interface GtmApiClient extends Partial<GrowthHubApiMethods> {
  getSummary(options?: { refresh?: '1' }): Promise<GtmSummaryResponse>;
  listLaunchPlans(filter?: GtmLaunchPlanListFilter): Promise<GtmLaunchPlanListResponse>;
  upsertLaunchPlan(input: GtmLaunchPlanUpsertInput): Promise<GtmLaunchPlanRecord>;
  updateLaunchPlanStatus(input: GtmLaunchPlanStatusUpdateInput): Promise<GtmLaunchPlanRecord>;
  listValuePropositions(filter?: GtmValuePropListFilter): Promise<GtmValuePropListResponse>;
  upsertValueProposition(input: GtmValuePropUpsertInput): Promise<GtmValuePropRecord>;
  updateValuePropositionStatus(input: GtmValuePropStatusUpdateInput): Promise<GtmValuePropRecord>;
  listSalesKits(filter?: GtmSalesKitListFilter): Promise<GtmSalesKitListResponse>;
  upsertSalesKit(input: GtmSalesKitUpsertInput): Promise<GtmSalesKitRecord>;
  publishSalesKit(input: GtmSalesKitPublishInput): Promise<GtmSalesKitRecord>;
  checkSalesKitExport(id: number): Promise<GtmSalesKitExportCheckResult>;
  listFirstOrders(filter?: GtmFirstOrderListFilter): Promise<GtmFirstOrderListResponse>;
  upsertFirstOrder(input: GtmFirstOrderUpsertInput): Promise<GtmFirstOrderRecord>;
}

export type GtmGrowthApiClient = GtmApiClient & GrowthHubApiMethods;

let activeHostClient: APIClientLike | null = null;

export function setGtmApiClient(client: APIClientLike | null): void {
  activeHostClient = client;
}

type UseApiClientHook = () => APIClientLike | null;

function resolveHostUseApiClient(): UseApiClientHook | null {
  try {
    if (typeof require === 'function') {
      const mod = require('@nocobase/client') as { useAPIClient?: UseApiClientHook };
      if (typeof mod?.useAPIClient === 'function') {
        return mod.useAPIClient;
      }
    }
  } catch {
    // Peer dependency absent in standalone / Vitest JSDOM environment
  }
  const nbGlobal = (
    globalThis as unknown as { NocoBaseClient?: { useAPIClient?: UseApiClientHook } }
  ).NocoBaseClient;
  return typeof nbGlobal?.useAPIClient === 'function' ? nbGlobal.useAPIClient : null;
}

function getAuthHeaders(hostClient: APIClientLike | null): Record<string, string> {
  const headers: Record<string, string> = {};
  const authApi = (
    hostClient as unknown as {
      auth?: {
        getToken?: () => string;
        authenticator?: string;
        getAuthenticator?: () => string;
      };
    } | null
  )?.auth;

  try {
    const token = authApi?.getToken?.();
    if (typeof token === 'string' && token.trim()) {
      headers.Authorization = `Bearer ${token.trim()}`;
    }
    const authenticator = authApi?.getAuthenticator?.() ?? authApi?.authenticator;
    if (typeof authenticator === 'string' && authenticator.trim()) {
      headers['X-Authenticator'] = authenticator.trim();
    }
  } catch {
    // Ignore client auth lookup errors
  }

  if (typeof window !== 'undefined' && window.localStorage) {
    if (!headers.Authorization) {
      const stored = window.localStorage.getItem('NOCOBASE_TOKEN');
      if (stored) headers.Authorization = `Bearer ${stored}`;
    }
    if (!headers['X-Authenticator']) {
      const storedAuth = window.localStorage.getItem('NOCOBASE_AUTH');
      if (storedAuth) headers['X-Authenticator'] = storedAuth;
    }
  }
  return headers;
}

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

function extractError(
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
    `GTM_HTTP_${status}`;
  const message =
    (typeof nested?.message === 'string' && nested.message) ||
    (typeof obj?.message === 'string' && obj.message) ||
    (typeof firstNb?.message === 'string' && firstNb.message) ||
    fallbackMessage;
  const details =
    (nested?.details && typeof nested.details === 'object' ? nested.details : undefined) ??
    (obj?.details && typeof obj.details === 'object' ? obj.details : undefined);
  return { code, message, details };
}

export function createGtmApi(hostClient: APIClientLike | null = activeHostClient): GtmGrowthApiClient {
  async function request<T>(options: {
    action: string;
    method?: 'GET' | 'POST';
    params?: Record<string, unknown>;
    data?: unknown;
  }): Promise<T> {
    const method = options.method ?? 'GET';
    const client = hostClient ?? activeHostClient;

    if (client && typeof client.request === 'function') {
      try {
        const res = await client.request({
          url: `rdWorkbench:${options.action}`,
          method: method.toLowerCase(),
          params: options.params,
          data: options.data,
        });
        return unwrapData<T>(res.data);
      } catch (err: any) {
        if (canceled(err)) throw err;
        const status = Number(err?.response?.status ?? err?.status ?? 500);
        const { code, message, details } = extractError(
          status,
          err?.response?.data,
          err?.message || `GTM 请求失败 (${status})`,
        );
        throw new GtmApiError(status, code, message, details);
      }
    }

    const search = new URLSearchParams();
    if (options.params) {
      for (const [k, v] of Object.entries(options.params)) {
        if (v !== undefined && v !== null && v !== '') {
          search.set(k, String(v));
        }
      }
    }
    const qs = search.toString();
    const endpoint = `/api/rdWorkbench:${options.action}${qs ? `?${qs}` : ''}`;
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...getAuthHeaders(client),
    };
    const init: RequestInit = { method, credentials: 'same-origin', headers };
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
      const { code, message, details } = extractError(
        response.status,
        raw,
        `GTM 请求失败 (${response.status})`,
      );
      throw new GtmApiError(response.status, code, message, details);
    }
    return unwrapData<T>(raw);
  }

  return {
    getSummary: (options) =>
      request<GtmSummaryResponse>({
        action: 'gtmSummary',
        method: 'GET',
        params: options?.refresh ? { refresh: '1' } : undefined,
      }),
    listLaunchPlans: (filter = {}) =>
      request<GtmLaunchPlanListResponse>({
        action: 'gtmLaunchList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),
    upsertLaunchPlan: (input) =>
      request<GtmLaunchPlanRecord>({ action: 'gtmLaunchUpsert', method: 'POST', data: input }),
    updateLaunchPlanStatus: (input) =>
      request<GtmLaunchPlanRecord>({
        action: 'gtmLaunchStatusUpdate',
        method: 'POST',
        data: input,
      }),
    listValuePropositions: (filter = {}) =>
      request<GtmValuePropListResponse>({
        action: 'gtmValuePropList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),
    upsertValueProposition: (input) =>
      request<GtmValuePropRecord>({ action: 'gtmValuePropUpsert', method: 'POST', data: input }),
    updateValuePropositionStatus: (input) =>
      request<GtmValuePropRecord>({
        action: 'gtmValuePropStatusUpdate',
        method: 'POST',
        data: input,
      }),
    listSalesKits: (filter = {}) =>
      request<GtmSalesKitListResponse>({
        action: 'gtmSalesKitList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),
    upsertSalesKit: (input) =>
      request<GtmSalesKitRecord>({ action: 'gtmSalesKitUpsert', method: 'POST', data: input }),
    publishSalesKit: (input) =>
      request<GtmSalesKitRecord>({ action: 'gtmSalesKitPublish', method: 'POST', data: input }),
    checkSalesKitExport: (id) =>
      request<GtmSalesKitExportCheckResult>({
        action: 'gtmSalesKitExportCheck',
        method: 'GET',
        params: { id },
      }),
    listFirstOrders: (filter = {}) =>
      request<GtmFirstOrderListResponse>({
        action: 'gtmFirstOrdersList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),
    upsertFirstOrder: (input) =>
      request<GtmFirstOrderRecord>({ action: 'gtmFirstOrderUpsert', method: 'POST', data: input }),
    getGrowthSummary: (options = {}) =>
      request<GrowthSummaryResponse>({
        action: 'growthSummary',
        method: 'GET',
        params:
          options.includeFinancials || options.refresh
            ? {
                ...(options.includeFinancials ? { includeFinancials: 'true' } : {}),
                ...(options.refresh ? { refresh: '1' } : {}),
              }
            : undefined,
      }),
    listPostLaunchReviews: (filter = {}) =>
      request<PostLaunchReviewListResponse>({
        action: 'plrList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),
    createPostLaunchReview: (input) =>
      request<PostLaunchReviewRecord>({ action: 'plrCreate', method: 'POST', data: input }),
    listLeadAttributions: (filter = {}) =>
      request<LeadAttributionListResponse>({
        action: 'leadAttributionsList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),
    upsertLeadAttribution: (input) =>
      request<RdProductLeadAttributionRecord>({
        action: 'leadAttributionUpsert',
        method: 'POST',
        data: input,
      }),
    listCommercialSimulations: (filter = {}) =>
      request<CommercialSimulationListResponse>({
        action: 'commercialSimulationsList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),
    createCommercialSimulation: (input) =>
      request<RdCommercialSimulationRecord>({
        action: 'commercialSimulationCreate',
        method: 'POST',
        data: input,
      }),
    deleteCommercialSimulation: (id) =>
      request<{ deleted: true; id: number; dataMode: 'simulation' }>({
        action: 'commercialSimulationDelete',
        method: 'POST',
        data: { id },
      }),
    listPlrGapActions: (filter = {}) =>
      request<PlrGapActionListResponse>({
        action: 'plrGapActionsList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),
    convertPlrGapToAction: (input) =>
      request<PlrConvertGapToActionResult>({
        action: 'plrConvertGapToAction',
        method: 'POST',
        data: input,
      }),
    reopenPlrGapVerification: (input) =>
      request<PlrReopenGapVerificationResult>({
        action: 'plrReopenGapVerification',
        method: 'POST',
        data: input,
      }),
    listDataGapRegistry: (filter = {}) =>
      request<DataGapRegistryListResponse>({
        action: 'dataGapRegistryList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),
  };
}

export function useGtmApi(explicitClient?: APIClientLike | null): GtmGrowthApiClient {
  let contextClient: APIClientLike | null = null;
  const hostHook = resolveHostUseApiClient();
  if (hostHook) {
    try {
      contextClient = hostHook();
    } catch {
      contextClient = null;
    }
  }
  const resolved = explicitClient ?? contextClient;

  useEffect(() => {
    if (resolved) setGtmApiClient(resolved);
  }, [resolved]);

  return useMemo(() => createGtmApi(resolved), [resolved]);
}
