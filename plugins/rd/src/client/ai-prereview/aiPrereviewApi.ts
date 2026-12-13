import { canceled } from '../api/feedback';
import { registerTransport } from '../api/injectAllApiClients';
import { useEffect, useMemo } from 'react';
import type { APIClientLike } from '@nocobase/client';
import type {
  AiPrereviewBriefResponse,
  AiPrereviewHistoryFilter,
  AiPrereviewHistoryResponse,
  AiPrereviewRunInput,
  AiPrereviewRunResponse,
} from '../../shared/ai-prereview/index';

export class AiPrereviewApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'AiPrereviewApiError';
    this.status = status;
    this.code = code;
  }
}

export interface AiPrereviewApiClient {
  runPrereview(input: AiPrereviewRunInput): Promise<AiPrereviewRunResponse>;
  listHistory(filter?: AiPrereviewHistoryFilter): Promise<AiPrereviewHistoryResponse>;
  getBrief(params: {
    run_id?: number | string;
    project_id?: number | string;
    project_code?: string;
    stage_code?: string;
  }): Promise<AiPrereviewBriefResponse>;
}

let activeClient: APIClientLike | null = null;

export function setAiPrereviewApiClient(client: APIClientLike | null): void {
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
    // ignore in standalone test environments
  }
  if (typeof window !== 'undefined' && window.localStorage && !headers.Authorization) {
    const stored = window.localStorage.getItem('NOCOBASE_TOKEN');
    if (stored) headers.Authorization = `Bearer ${stored}`;
  }
  return headers;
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
    `AI_PREREVIEW_HTTP_${status}`;
  const message =
    (typeof nested?.message === 'string' && nested.message) ||
    (typeof obj?.message === 'string' && obj.message) ||
    (typeof firstNb?.message === 'string' && firstNb.message) ||
    fallbackMessage;
  return { code, message };
}

async function requestAiPrereview<T>(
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
  const resolvedClient = client ?? activeClient;

  if (resolvedClient && typeof resolvedClient.request === 'function') {
    try {
      const res = await resolvedClient.request({
        url: actionUrl,
        method: method.toLowerCase(),
        params: options.params,
        data: options.data,
      });
      return unwrapResponseData<T>(res.data);
    } catch (err: any) {
      if (canceled(err)) throw err;
      const status = Number(err?.response?.status ?? err?.status ?? 500);
      const { code, message } = extractApiError(
        status,
        err?.response?.data,
        err?.message || `请求失败 (${status})`,
      );
      throw new AiPrereviewApiError(status, code, message);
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
    ...getAuthHeaders(resolvedClient),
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
    const { code, message } = extractApiError(
      response.status,
      raw,
      `请求失败 (${response.status})`,
    );
    throw new AiPrereviewApiError(response.status, code, message);
  }
  return unwrapResponseData<T>(raw);
}

export function createAiPrereviewApi(client?: APIClientLike | null): AiPrereviewApiClient {
  return {
    runPrereview: (input) =>
      requestAiPrereview<AiPrereviewRunResponse>(client, {
        action: 'aiPrereviewRun',
        method: 'POST',
        data: input,
      }),

    listHistory: (filter = {}) =>
      requestAiPrereview<AiPrereviewHistoryResponse>(client, {
        action: 'aiPrereviewHistoryList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),

    getBrief: (params) =>
      requestAiPrereview<AiPrereviewBriefResponse>(client, {
        action: 'aiPrereviewBriefGet',
        method: 'GET',
        params: params as Record<string, unknown>,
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
    // Peer dependency absent in standalone JSDOM test environment
  }
  const nbGlobal = (
    globalThis as unknown as { NocoBaseClient?: { useAPIClient?: UseApiClientHook } }
  ).NocoBaseClient;
  return typeof nbGlobal?.useAPIClient === 'function' ? nbGlobal.useAPIClient : null;
}

export function useAiPrereviewApi(explicitClient?: APIClientLike | null): AiPrereviewApiClient {
  const hostHook = resolveHostUseApiClient();
  let hostClient: APIClientLike | null = null;
  try {
    hostClient = hostHook ? hostHook() : null;
  } catch {
    hostClient = null;
  }
  const resolved = explicitClient ?? hostClient ?? null;

  useEffect(() => {
    if (resolved) setAiPrereviewApiClient(resolved);
  }, [resolved]);

  return useMemo(() => createAiPrereviewApi(resolved), [resolved]);
}

registerTransport(setAiPrereviewApiClient);
