import { canceled } from '../api/feedback';
import { useEffect, useMemo } from 'react';
import type { APIClientLike } from '@nocobase/client';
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

export interface GtmApiClient {
  getSummary(): Promise<GtmSummaryResponse>;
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

export function createGtmApi(hostClient: APIClientLike | null = activeHostClient): GtmApiClient {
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
    getSummary: () => request<GtmSummaryResponse>({ action: 'gtmSummary', method: 'GET' }),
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
  };
}

export function useGtmApi(explicitClient?: APIClientLike | null): GtmApiClient {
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
