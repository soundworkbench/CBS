import { useEffect } from 'react';
import type { APIClientLike } from '@nocobase/client';
import type {
  AccessAllowlistListResponse,
  AccessAllowlistRecord,
  AccessAllowlistToggleInput,
  AccessAllowlistUpsertInput,
  AccessAllowlistUpsertResult,
  AccessAuditLogsListResponse,
  AccessMemberRolesUpdateInput,
  AccessMemberRolesUpdateResult,
  AccessMembersListResponse,
  AccessProfileMeResponse,
} from '../../shared/access-control/index';

export class AccessControlApiError extends Error {
  status: number;
  code: string;
  details?: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'AccessControlApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

let activeAccessControlClient: APIClientLike | null = null;

export function setAccessControlApiClient(client: APIClientLike | null): void {
  activeAccessControlClient = client;
}

export function getAccessControlApiClient(): APIClientLike | null {
  return activeAccessControlClient;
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
    // Peer dependency absent in Vitest JSDOM / standalone environments
  }
  const nbGlobal = (
    globalThis as unknown as { NocoBaseClient?: { useAPIClient?: UseApiClientHook } }
  ).NocoBaseClient;
  if (typeof nbGlobal?.useAPIClient === 'function') {
    return nbGlobal.useAPIClient;
  }
  return null;
}

export function useAccessControlAuth(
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

  const resolvedClient = explicitApiClient ?? contextClient;

  useEffect(() => {
    if (resolvedClient) {
      setAccessControlApiClient(resolvedClient);
    }
  }, [resolvedClient]);

  return resolvedClient;
}

function getAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  const authApi = (
    activeAccessControlClient as unknown as {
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
    // ignore
  }

  if (typeof window !== 'undefined' && window.localStorage) {
    if (!headers.Authorization) {
      const storedToken = window.localStorage.getItem('NOCOBASE_TOKEN');
      if (storedToken) headers.Authorization = `Bearer ${storedToken}`;
    }
    if (!headers['X-Authenticator']) {
      const storedAuth = window.localStorage.getItem('NOCOBASE_AUTH');
      if (storedAuth) headers['X-Authenticator'] = storedAuth;
    }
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

function extractApiError(err: unknown, fallbackMessage: string): AccessControlApiError {
  if (err instanceof AccessControlApiError) return err;
  const e = err as Record<string, any> | undefined;
  const status = Number(e?.response?.status ?? e?.status ?? 500) || 500;
  const respData = e?.response?.data ?? e?.data;
  const firstErr = Array.isArray(respData?.errors) ? respData.errors[0] : respData?.error;
  const code = String(firstErr?.code ?? respData?.code ?? 'REQUEST_FAILED');
  const message = String(
    firstErr?.message ?? respData?.message ?? e?.message ?? fallbackMessage,
  );
  const details =
    firstErr?.details && typeof firstErr.details === 'object'
      ? (firstErr.details as Record<string, unknown>)
      : undefined;
  return new AccessControlApiError(status, code, message, details);
}

export async function requestAccessControlAction<T>(
  action: string,
  options: {
    method?: 'GET' | 'POST';
    params?: Record<string, string | number | undefined | null>;
    data?: unknown;
  } = {},
): Promise<T> {
  const method = options.method ?? 'GET';
  const endpoint = action === 'attachmentsRegister' ? 'workbenchShell:attachmentsRegister' : `plmWorkbench:${action}`;
  const cleanParams: Record<string, string> = {};
  if (options.params) {
    for (const [k, v] of Object.entries(options.params)) {
      if (v !== undefined && v !== null && String(v).trim() !== '') {
        cleanParams[k] = String(v);
      }
    }
  }

  const client = activeAccessControlClient;
  if (client && typeof client.request === 'function') {
    try {
      const resp = await client.request({
        url: endpoint,
        method,
        params: Object.keys(cleanParams).length > 0 ? cleanParams : undefined,
        data: method === 'POST' ? options.data : undefined,
      });
      const body = resp && typeof resp === 'object' && 'data' in resp ? resp.data : resp;
      return unwrapResponseData<T>(body);
    } catch (err) {
      throw extractApiError(err, `调用 ${endpoint} 失败`);
    }
  }

  const query = new URLSearchParams(cleanParams).toString();
  const url = `/api/${endpoint}${query ? `?${query}` : ''}`;
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...getAuthHeaders(),
  };
  if (method === 'POST') {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(url, {
    method,
    headers,
    credentials: 'include',
    body: method === 'POST' ? JSON.stringify(options.data ?? {}) : undefined,
  });

  let parsed: any = null;
  try {
    parsed = await res.json();
  } catch {
    parsed = null;
  }

  if (!res.ok) {
    const firstErr = Array.isArray(parsed?.errors) ? parsed.errors[0] : parsed?.error;
    throw new AccessControlApiError(
      res.status,
      String(firstErr?.code ?? parsed?.code ?? `HTTP_${res.status}`),
      String(firstErr?.message ?? parsed?.message ?? `请求失败 (${res.status})`),
      firstErr?.details,
    );
  }

  return unwrapResponseData<T>(parsed);
}

export async function fetchAccessProfileMeApi(): Promise<AccessProfileMeResponse> {
  return requestAccessControlAction<AccessProfileMeResponse>('accessProfileMe', {
    method: 'GET',
  });
}

export async function fetchAccessMembersApi(params?: {
  role?: string;
  status?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}): Promise<AccessMembersListResponse> {
  return requestAccessControlAction<AccessMembersListResponse>('accessMembersList', {
    method: 'GET',
    params,
  });
}

export async function updateAccessMemberRolesApi(
  input: AccessMemberRolesUpdateInput,
): Promise<AccessMemberRolesUpdateResult> {
  return requestAccessControlAction<AccessMemberRolesUpdateResult>('accessMemberRolesUpdate', {
    method: 'POST',
    data: input,
  });
}

export async function fetchAccessAllowlistApi(params?: {
  identifierType?: string;
  status?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}): Promise<AccessAllowlistListResponse> {
  return requestAccessControlAction<AccessAllowlistListResponse>('accessAllowlistList', {
    method: 'GET',
    params,
  });
}

export async function upsertAccessAllowlistApi(
  input: AccessAllowlistUpsertInput,
): Promise<AccessAllowlistUpsertResult> {
  return requestAccessControlAction<AccessAllowlistUpsertResult>('accessAllowlistUpsert', {
    method: 'POST',
    data: input,
  });
}

export async function toggleAccessAllowlistApi(
  input: AccessAllowlistToggleInput,
): Promise<AccessAllowlistRecord> {
  return requestAccessControlAction<AccessAllowlistRecord>('accessAllowlistToggle', {
    method: 'POST',
    data: input,
  });
}

export async function fetchAccessAuditLogsApi(params?: {
  eventType?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}): Promise<AccessAuditLogsListResponse> {
  return requestAccessControlAction<AccessAuditLogsListResponse>('accessAuditLogsList', {
    method: 'GET',
    params,
  });
}
