import { canceled } from '../api/feedback';
import { registerTransport } from '../api/injectAllApiClients';
import { useEffect } from 'react';
import type { APIClientLike } from '@nocobase/client';
import type {
  BulkEnrichRequest,
  BulkEnrichResult,
  ListPartAuditLogsResponse,
  PartMasterEnrichedRecord,
  UpdatePartEngineeringInput,
  UpdatePartEngineeringResult,
} from '../../shared/part-master/index.js';

let activePartMasterApiClient: APIClientLike | null = null;

export function setPartMasterApiClient(client: APIClientLike | null): void {
  activePartMasterApiClient = client;
}

export function getPartMasterApiClient(): APIClientLike | null {
  return activePartMasterApiClient;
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
    // Peer dependency absent in standalone / Vitest JSDOM environments
  }
  const nbGlobal = (
    globalThis as unknown as { NocoBaseClient?: { useAPIClient?: UseApiClientHook } }
  ).NocoBaseClient;
  if (typeof nbGlobal?.useAPIClient === 'function') {
    return nbGlobal.useAPIClient;
  }
  return null;
}

/**
 * Automatically inherits the host NocoBase `useAPIClient()` auth session (or an
 * explicit override) so all `/api/plmWorkbench:plmPart*` requests carry canonical
 * Authorization / X-Role / X-Authenticator interceptors.
 */
export function useNocoBasePartMasterAuth(
  explicitApiClient?: APIClientLike | null,
): APIClientLike | null {
  let contextClient: APIClientLike | null = null;
  const hostHook = resolveHostUseApiClient();
  if (hostHook) {
    try {
      contextClient = hostHook();
    } catch {
      contextClient = null;
    }
  }

  const resolvedClient = explicitApiClient !== undefined ? explicitApiClient : contextClient;
  const shouldSync = explicitApiClient !== undefined || hostHook !== null;

  useEffect(() => {
    if (shouldSync) {
      setPartMasterApiClient(resolvedClient);
    }
  }, [shouldSync, resolvedClient]);

  return resolvedClient;
}

export class PartMasterApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'PartMasterApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface PartMasterApiClientConfig {
  baseUrl?: string;
  token?: string;
  role?: string;
  authenticator?: string;
  fetcher?: typeof fetch;
}

function resolveEffectiveBaseUrl(config?: PartMasterApiClientConfig): string {
  if (config?.baseUrl) return config.baseUrl.replace(/\/$/, '');
  const clientBase = (activePartMasterApiClient as any)?.axios?.defaults?.baseURL;
  if (typeof clientBase === 'string' && clientBase.trim()) {
    return clientBase.trim().replace(/\/$/, '');
  }
  return '/api';
}

function buildAuthHeaders(config?: PartMasterApiClientConfig): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };

  let token = config?.token?.trim() ?? '';
  let role = config?.role?.trim() ?? '';
  let authenticator = config?.authenticator?.trim() ?? '';

  try {
    if (!token) {
      const clientToken = (activePartMasterApiClient as any)?.auth?.getToken?.();
      if (typeof clientToken === 'string' && clientToken.trim()) token = clientToken.trim();
    }
    if (!role) {
      const clientRole = (activePartMasterApiClient as any)?.auth?.getRole?.();
      if (typeof clientRole === 'string' && clientRole.trim()) role = clientRole.trim();
    }
    if (!authenticator) {
      const clientAuth =
        (activePartMasterApiClient as any)?.auth?.getAuthenticator?.() ??
        (activePartMasterApiClient as any)?.auth?.authenticator;
      if (typeof clientAuth === 'string' && clientAuth.trim()) authenticator = clientAuth.trim();
    }
  } catch {
    // ignore client auth accessor errors
  }

  if (typeof window !== 'undefined' && window.localStorage) {
    if (!token) token = window.localStorage.getItem('NOCOBASE_TOKEN') ?? '';
    if (!role) role = window.localStorage.getItem('NOCOBASE_ROLE') ?? '';
    if (!authenticator) {
      authenticator = window.localStorage.getItem('NOCOBASE_AUTH_AUTHENTICATOR') ?? '';
    }
  }

  if (token) headers.Authorization = `Bearer ${token}`;
  if (role) headers['X-Role'] = role;
  if (authenticator) headers['X-Authenticator'] = authenticator;
  return headers;
}

function unwrapPayload<T>(payload: unknown): T {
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
  body: unknown,
  fallbackMessage: string,
): PartMasterApiError {
  const obj = body && typeof body === 'object' ? (body as Record<string, any>) : null;
  const nested = obj?.error && typeof obj.error === 'object' ? obj.error : null;
  const code =
    (typeof nested?.code === 'string' && nested.code) ||
    (typeof obj?.code === 'string' && obj.code) ||
    `HTTP_${status}`;
  const message =
    (typeof nested?.message === 'string' && nested.message) ||
    (typeof obj?.message === 'string' && obj.message) ||
    fallbackMessage;
  const details: Record<string, unknown> = { ...(obj ?? {}), ...(nested ?? {}) };
  delete details.error;
  return new PartMasterApiError(status, code, message, details);
}

async function callPartMasterAction<T>(
  action: string,
  options: {
    method?: 'GET' | 'POST';
    query?: Record<string, string | undefined>;
    body?: unknown;
    config?: PartMasterApiClientConfig;
  } = {},
): Promise<T> {
  const method = options.method ?? 'GET';
  if (!options.config?.fetcher && !options.config?.baseUrl && activePartMasterApiClient?.request) {
    const cleanParams: Record<string, string> = {};
    if (options.query) {
      for (const [k, v] of Object.entries(options.query)) {
        if (v !== undefined && v !== '') cleanParams[k] = v;
      }
    }
    try {
      const res = await activePartMasterApiClient.request({
        url: `plmWorkbench:${action}`,
        method: method.toLowerCase(),
        params: Object.keys(cleanParams).length > 0 ? cleanParams : undefined,
        data: method === 'POST' ? (options.body ?? {}) : undefined,
      });
      return unwrapPayload<T>(res?.data ?? res);
    } catch (err: any) {
      if (canceled(err)) throw err;
      const status = Number(err?.response?.status ?? err?.status ?? 500);
      const data = err?.response?.data ?? err?.data ?? { message: err?.message };
      throw extractApiError(status, data, `请求 /api/plmWorkbench:${action} 失败`);
    }
  }

  const baseUrl = resolveEffectiveBaseUrl(options.config);
  const search = new URLSearchParams();
  if (options.query) {
    for (const [k, v] of Object.entries(options.query)) {
      if (v !== undefined && v !== '') search.set(k, v);
    }
  }
  const qs = search.toString();
  const url = `${baseUrl}/plmWorkbench:${action}${qs ? `?${qs}` : ''}`;

  const headers = buildAuthHeaders(options.config);
  if (method === 'POST') {
    headers['Content-Type'] = 'application/json';
  }

  const doFetch = options.config?.fetcher ?? fetch;
  const response = await doFetch(url, {
    method,
    headers,
    body: method === 'POST' ? JSON.stringify(options.body ?? {}) : undefined,
    credentials: 'same-origin',
  });

  const text = await response.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { message: text };
    }
  }

  if (!response.ok) {
    throw extractApiError(response.status, parsed, `请求 /api/plmWorkbench:${action} 失败`);
  }

  return unwrapPayload<T>(parsed);
}

// ==================== Typed Part Master API Functions ====================

export async function fetchPartMasterDetailApi(
  sapCode: string,
  config?: PartMasterApiClientConfig,
): Promise<PartMasterEnrichedRecord> {
  return callPartMasterAction<PartMasterEnrichedRecord>('plmPartMasterDetail', {
    method: 'GET',
    query: { sap_code: sapCode },
    config,
  });
}

export async function updatePartEngineeringApi(
  sapCode: string,
  input: UpdatePartEngineeringInput,
  config?: PartMasterApiClientConfig,
): Promise<UpdatePartEngineeringResult> {
  return callPartMasterAction<UpdatePartEngineeringResult>('plmPartEngineeringUpdate', {
    method: 'POST',
    query: { sap_code: sapCode },
    body: input,
    config,
  });
}

export async function bulkEnrichPartsApi(
  request: BulkEnrichRequest,
  config?: PartMasterApiClientConfig,
): Promise<BulkEnrichResult> {
  return callPartMasterAction<BulkEnrichResult>('plmPartBulkEnrich', {
    method: 'POST',
    body: request,
    config,
  });
}

export async function fetchPartAuditLogsApi(
  sapCode: string,
  options: { limit?: number; offset?: number } = {},
  config?: PartMasterApiClientConfig,
): Promise<ListPartAuditLogsResponse> {
  return callPartMasterAction<ListPartAuditLogsResponse>('plmPartAuditLogs', {
    method: 'GET',
    query: {
      sap_code: sapCode,
      limit: options.limit !== undefined ? String(options.limit) : undefined,
      offset: options.offset !== undefined ? String(options.offset) : undefined,
    },
    config,
  });
}

registerTransport(setPartMasterApiClient);
