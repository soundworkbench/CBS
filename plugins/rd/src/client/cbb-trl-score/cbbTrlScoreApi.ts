import { registerTransport } from '../api/injectAllApiClients';
import { useEffect } from 'react';
import type { APIClientLike } from '@nocobase/client';
import type {
  BomReuseScoreResult,
  BomReuseSnapshotSaveInput,
  BomReuseSnapshotSaveResult,
  BomReuseSnapshotsListResponse,
  ProjectTrlBottleneckResult,
  TechTrlAssessmentRecord,
  TechTrlCreateInput,
  TechTrlListResponse,
  TechTrlUpdateInput,
} from '../../shared/cbb-trl-score/index';

export class CbbTrlScoreApiError extends Error {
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
    this.name = 'CbbTrlScoreApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

let activeCbbTrlClient: APIClientLike | null = null;

export function setCbbTrlScoreApiClient(client: APIClientLike | null): void {
  activeCbbTrlClient = client;
}

export function getCbbTrlScoreApiClient(): APIClientLike | null {
  return activeCbbTrlClient;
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

export function useCbbTrlScoreAuth(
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
      setCbbTrlScoreApiClient(resolvedClient);
    }
  }, [resolvedClient]);

  return resolvedClient;
}

function getAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  const authApi = (
    activeCbbTrlClient as unknown as {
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
    const locale =
      window.localStorage.getItem('NOCOBASE_LOCALE') ||
      (typeof navigator !== 'undefined' ? navigator.language : '');
    if (locale) headers['X-Locale'] = locale;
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

function extractApiError(err: unknown, fallbackMessage: string): CbbTrlScoreApiError {
  if (err instanceof CbbTrlScoreApiError) return err;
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
  return new CbbTrlScoreApiError(status, code, message, details);
}

async function requestCbbTrlAction<T>(
  action: string,
  options: {
    method?: 'GET' | 'POST';
    params?: Record<string, string | number | undefined | null>;
    data?: unknown;
  } = {},
): Promise<T> {
  const method = options.method ?? 'GET';
  const cleanParams: Record<string, string> = {};
  if (options.params) {
    for (const [k, v] of Object.entries(options.params)) {
      if (v !== undefined && v !== null && String(v).trim() !== '') {
        cleanParams[k] = String(v);
      }
    }
  }

  const client = activeCbbTrlClient;
  if (client && typeof client.request === 'function') {
    try {
      const resp = await client.request({
        url: `rdWorkbench:${action}`,
        method,
        params: Object.keys(cleanParams).length > 0 ? cleanParams : undefined,
        data: method === 'POST' ? options.data : undefined,
      });
      const body = resp && typeof resp === 'object' && 'data' in resp ? resp.data : resp;
      return unwrapResponseData<T>(body);
    } catch (err) {
      throw extractApiError(err, `调用 rdWorkbench:${action} 失败`);
    }
  }

  const query = new URLSearchParams(cleanParams).toString();
  const url = `/api/rdWorkbench:${action}${query ? `?${query}` : ''}`;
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
    throw new CbbTrlScoreApiError(
      res.status,
      String(firstErr?.code ?? parsed?.code ?? `HTTP_${res.status}`),
      String(firstErr?.message ?? parsed?.message ?? `请求失败 (${res.status})`),
      firstErr?.details,
    );
  }

  return unwrapResponseData<T>(parsed);
}

export async function fetchBomReuseScoreApi(params: {
  productSapCode: string;
  projectCode?: string;
  maxDepth?: number;
  bomKey?: string;
  plant?: string;
}): Promise<BomReuseScoreResult> {
  return requestCbbTrlAction<BomReuseScoreResult>('bomReuseScore', {
    method: 'GET',
    params,
  });
}

export async function fetchBomReuseSnapshotsApi(params?: {
  productSapCode?: string;
  projectCode?: string;
  reuseGrade?: string;
  limit?: number;
}): Promise<BomReuseSnapshotsListResponse> {
  return requestCbbTrlAction<BomReuseSnapshotsListResponse>('bomReuseSnapshotsList', {
    method: 'GET',
    params,
  });
}

export async function saveBomReuseSnapshotApi(
  input: BomReuseSnapshotSaveInput,
): Promise<BomReuseSnapshotSaveResult> {
  return requestCbbTrlAction<BomReuseSnapshotSaveResult>('bomReuseSnapshotSave', {
    method: 'POST',
    data: input,
  });
}

export async function fetchTechTrlListApi(params?: {
  techDomain?: string;
  riskFlag?: string;
  projectCode?: string;
  search?: string;
}): Promise<TechTrlListResponse> {
  return requestCbbTrlAction<TechTrlListResponse>('techTrlList', {
    method: 'GET',
    params,
  });
}

export async function createTechTrlApi(
  input: TechTrlCreateInput,
): Promise<TechTrlAssessmentRecord> {
  return requestCbbTrlAction<TechTrlAssessmentRecord>('techTrlCreate', {
    method: 'POST',
    data: input,
  });
}

export async function updateTechTrlApi(
  input: TechTrlUpdateInput,
): Promise<TechTrlAssessmentRecord> {
  return requestCbbTrlAction<TechTrlAssessmentRecord>('techTrlUpdate', {
    method: 'POST',
    data: input,
  });
}

export async function deleteTechTrlApi(
  id: number,
): Promise<{ deleted: true; id: number; techCode: string }> {
  return requestCbbTrlAction<{ deleted: true; id: number; techCode: string }>(
    'techTrlDelete',
    {
      method: 'POST',
      data: { id },
    },
  );
}

export async function fetchProjectTrlBottleneckApi(
  projectCode: string,
): Promise<ProjectTrlBottleneckResult> {
  return requestCbbTrlAction<ProjectTrlBottleneckResult>('techTrlProjectBottleneck', {
    method: 'GET',
    params: { projectCode },
  });
}

registerTransport(setCbbTrlScoreApiClient);
