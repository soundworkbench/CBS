import { canceled } from '../api/feedback';
import { useEffect, useMemo } from 'react';
import type { APIClientLike } from '@nocobase/client';
import type {
  InsightRecAdoptConvertInput,
  InsightRecAdoptConvertResponse,
  InsightRecDismissInput,
  InsightRecGenerateInput,
  InsightRecGenerateResponse,
  InsightRecListFilter,
  InsightRecListResponse,
  InsightRecommendationRecord,
  InsightRecReopenInput,
  InsightRecSnoozeInput,
  InsightRecStatsResponse,
  InsightSyncStatusResponse,
} from '../../shared/insight-actions/index';

export class InsightActionsApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'InsightActionsApiError';
    this.status = status;
    this.code = code;
  }
}

export interface InsightActionsApiClient {
  listRecs(filter?: InsightRecListFilter): Promise<InsightRecListResponse>;
  getStats(): Promise<InsightRecStatsResponse>;
  getSyncStatus(): Promise<InsightSyncStatusResponse>;
  generateRecs(input?: InsightRecGenerateInput): Promise<InsightRecGenerateResponse>;
  adoptConvert(input: InsightRecAdoptConvertInput): Promise<InsightRecAdoptConvertResponse>;
  snoozeRec(input: InsightRecSnoozeInput): Promise<InsightRecommendationRecord>;
  dismissRec(input: InsightRecDismissInput): Promise<InsightRecommendationRecord>;
  reopenRec(input: InsightRecReopenInput): Promise<InsightRecommendationRecord>;
}

let activeClient: APIClientLike | null = null;

export function setInsightActionsApiClient(client: APIClientLike | null): void {
  activeClient = client;
}

function getAuthHeaders(client?: APIClientLike | null): Record<string, string> {
  const headers: Record<string, string> = {};
  const source = client ?? activeClient;
  try {
    const token = source?.auth?.getToken?.();
    if (typeof token === 'string' && token.trim()) {
      headers.Authorization = `Bearer ${token.trim()}`;
    }
  } catch {
    // ignore standalone
  }
  if (typeof window !== 'undefined' && window.localStorage && !headers.Authorization) {
    const stored = window.localStorage.getItem('NOCOBASE_TOKEN');
    if (stored) headers.Authorization = `Bearer ${stored}`;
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

function extractApiError(
  status: number,
  payload: unknown,
  fallbackMessage: string,
): { code: string; message: string } {
  const obj = (payload && typeof payload === 'object' ? payload : null) as Record<
    string,
    any
  > | null;
  const nested = obj?.error && typeof obj.error === 'object' ? obj.error : null;
  const firstNb = Array.isArray(obj?.errors) ? obj.errors[0] : null;
  const code =
    (typeof nested?.code === 'string' && nested.code) ||
    (typeof obj?.code === 'string' && obj.code) ||
    (typeof firstNb?.code === 'string' && firstNb.code) ||
    `INSIGHT_ACTIONS_HTTP_${status}`;
  const message =
    (typeof nested?.message === 'string' && nested.message) ||
    (typeof obj?.message === 'string' && obj.message) ||
    (typeof firstNb?.message === 'string' && firstNb.message) ||
    fallbackMessage;
  return { code, message };
}

async function requestInsightAction<T>(
  client: APIClientLike | null | undefined,
  options: {
    action: string;
    method?: 'GET' | 'POST';
    params?: Record<string, unknown>;
    data?: unknown;
  },
): Promise<T> {
  const method = options.method ?? 'GET';
  const actionUrl = `rdWorkbench:${options.action}`;
  const resolved = client ?? activeClient;

  if (resolved && typeof resolved.request === 'function') {
    try {
      const res = await resolved.request({
        url: actionUrl,
        method: method.toLowerCase(),
        params: options.params,
        data: options.data,
      });
      return unwrapData<T>(res.data);
    } catch (err: any) {
      if (canceled(err)) throw err;
      const status = Number(err?.response?.status ?? err?.status ?? 500);
      const { code, message } = extractApiError(
        status,
        err?.response?.data,
        err?.message || `请求失败 (${status})`,
      );
      throw new InsightActionsApiError(status, code, message);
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
  const endpoint = `/api/rdWorkbench:${options.action}${qs ? `?${qs}` : ''}`;
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...getAuthHeaders(resolved),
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
    const { code, message } = extractApiError(response.status, raw, `请求失败 (${response.status})`);
    throw new InsightActionsApiError(response.status, code, message);
  }
  return unwrapData<T>(raw);
}

export function createInsightActionsApi(
  client?: APIClientLike | null,
): InsightActionsApiClient {
  return {
    listRecs: (filter = {}) =>
      requestInsightAction<InsightRecListResponse>(client, {
        action: 'insightRecsList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),

    getStats: () =>
      requestInsightAction<InsightRecStatsResponse>(client, {
        action: 'insightRecStats',
        method: 'GET',
      }),

    getSyncStatus: () =>
      requestInsightAction<InsightSyncStatusResponse>(client, {
        action: 'insightSyncStatus',
        method: 'GET',
      }),

    generateRecs: (input = {}) =>
      requestInsightAction<InsightRecGenerateResponse>(client, {
        action: 'insightRecsGenerate',
        method: 'POST',
        data: input,
      }),

    adoptConvert: (input) =>
      requestInsightAction<InsightRecAdoptConvertResponse>(client, {
        action: 'insightRecAdoptConvert',
        method: 'POST',
        params: { id: input.id },
        data: input,
      }),

    snoozeRec: (input) =>
      requestInsightAction<InsightRecommendationRecord>(client, {
        action: 'insightRecSnooze',
        method: 'POST',
        params: { id: input.id },
        data: input,
      }),

    dismissRec: (input) =>
      requestInsightAction<InsightRecommendationRecord>(client, {
        action: 'insightRecDismiss',
        method: 'POST',
        params: { id: input.id },
        data: input,
      }),

    reopenRec: (input) =>
      requestInsightAction<InsightRecommendationRecord>(client, {
        action: 'insightRecReopen',
        method: 'POST',
        params: { id: input.id },
        data: input,
      }),
  };
}

type UseApiClientHook = () => APIClientLike | null;

function resolveHostUseApiClient(): UseApiClientHook | null {
  try {
    if (typeof require === 'function') {
      const mod = require('@nocobase/client') as { useAPIClient?: UseApiClientHook };
      if (typeof mod?.useAPIClient === 'function') return mod.useAPIClient;
    }
  } catch {
    // Peer dependency absent in standalone / Vitest JSDOM
  }
  const nbGlobal = (
    globalThis as unknown as { NocoBaseClient?: { useAPIClient?: UseApiClientHook } }
  ).NocoBaseClient;
  return typeof nbGlobal?.useAPIClient === 'function' ? nbGlobal.useAPIClient : null;
}

export function useInsightActionsApi(
  explicitClient?: APIClientLike | null,
): InsightActionsApiClient {
  let nbClient: APIClientLike | null = null;
  const hostHook = resolveHostUseApiClient();
  if (hostHook) {
    try {
      nbClient = hostHook();
    } catch {
      nbClient = null;
    }
  }
  const resolved = explicitClient ?? nbClient;
  useEffect(() => {
    if (resolved) setInsightActionsApiClient(resolved);
  }, [resolved]);
  return useMemo(() => createInsightActionsApi(resolved), [resolved]);
}
