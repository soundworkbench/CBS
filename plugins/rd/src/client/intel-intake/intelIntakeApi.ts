import { canceled } from '../api/feedback';
import { registerTransport } from '../api/injectAllApiClients';
import { useEffect, useMemo } from 'react';
import type { APIClientLike } from '@nocobase/client';
import type {
  IntelSignalConvertInput,
  IntelSignalConvertResponse,
  IntelSignalListFilter,
  IntelSignalListResponse,
  IntelSignalRecord,
  IntelSignalScoreInput,
  IntelSignalUpsertInput,
  IntelSyncInput,
  IntelSyncResult,
} from '../../shared/intel-intake/index';

export class IntelIntakeApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'IntelIntakeApiError';
    this.status = status;
    this.code = code;
  }
}

export interface IntelIntakeApiClient {
  listSignals(filter?: IntelSignalListFilter): Promise<IntelSignalListResponse>;
  upsertSignal(input: IntelSignalUpsertInput): Promise<IntelSignalRecord>;
  scoreSignal(input: IntelSignalScoreInput): Promise<IntelSignalRecord>;
  convertSignal(input: IntelSignalConvertInput): Promise<IntelSignalConvertResponse>;
  syncFromInsightCenter(input?: IntelSyncInput): Promise<IntelSyncResult>;
}

let activeClient: APIClientLike | null = null;

export function setIntelIntakeApiClient(client: APIClientLike | null): void {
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
    // ignore in standalone mode
  }
  if (typeof window !== 'undefined' && window.localStorage && !headers.Authorization) {
    const storedToken = window.localStorage.getItem('NOCOBASE_TOKEN');
    if (storedToken) headers.Authorization = `Bearer ${storedToken}`;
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
    `INTEL_INTAKE_HTTP_${status}`;
  const message =
    (typeof nested?.message === 'string' && nested.message) ||
    (typeof obj?.message === 'string' && obj.message) ||
    (typeof firstNb?.message === 'string' && firstNb.message) ||
    fallbackMessage;
  return { code, message };
}

async function requestIntelIntake<T>(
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
      throw new IntelIntakeApiError(status, code, message);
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
    throw new IntelIntakeApiError(response.status, code, message);
  }
  return unwrapResponseData<T>(raw);
}

export function createIntelIntakeApi(client?: APIClientLike | null): IntelIntakeApiClient {
  return {
    listSignals: (filter = {}) =>
      requestIntelIntake<IntelSignalListResponse>(client, {
        action: 'intelSignalsList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),

    upsertSignal: (input) =>
      requestIntelIntake<IntelSignalRecord>(client, {
        action: 'intelSignalUpsert',
        method: 'POST',
        params: input.id !== undefined ? { id: input.id } : undefined,
        data: input,
      }),

    scoreSignal: (input) =>
      requestIntelIntake<IntelSignalRecord>(client, {
        action: 'intelSignalScore',
        method: 'POST',
        params: { id: input.id },
        data: input,
      }),

    convertSignal: (input) =>
      requestIntelIntake<IntelSignalConvertResponse>(client, {
        action: 'intelSignalConvert',
        method: 'POST',
        params: { id: input.id },
        data: input,
      }),

    syncFromInsightCenter: (input = {}) =>
      requestIntelIntake<IntelSyncResult>(client, {
        action: 'intelSyncFromInsightCenter',
        method: 'POST',
        data: input,
      }),
  };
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
  if (typeof nbGlobal?.useAPIClient === 'function') {
    return nbGlobal.useAPIClient;
  }
  return null;
}

export function useIntelIntakeApi(explicitClient?: APIClientLike | null): IntelIntakeApiClient {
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
    if (resolved) setIntelIntakeApiClient(resolved);
  }, [resolved]);
  return useMemo(() => createIntelIntakeApi(resolved), [resolved]);
}

const defaultApi = createIntelIntakeApi(null);

export const fetchIntelSignalsApi = defaultApi.listSignals;
export const upsertIntelSignalApi = defaultApi.upsertSignal;
export const scoreIntelSignalApi = defaultApi.scoreSignal;
export const convertIntelSignalApi = defaultApi.convertSignal;
export const syncInsightCenterApi = defaultApi.syncFromInsightCenter;

registerTransport(setIntelIntakeApiClient);
