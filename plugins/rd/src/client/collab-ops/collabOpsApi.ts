import { canceled } from '../api/feedback';
import { registerTransport } from '../api/injectAllApiClients';
import { useEffect } from 'react';
import type { APIClientLike } from '@nocobase/client';
import type {
  CommentCreateRequest,
  CommentCreateResponse,
  CommentDeleteResponse,
  CommentListRequest,
  CommentListResponse,
  EscalationLogsListRequest,
  EscalationLogsListResponse,
  EscalationScanRequest,
  EscalationScanSummary,
} from '../../shared/collab-ops/index';

export class CollabOpsApiError extends Error {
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
    this.name = 'CollabOpsApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

let activeCollabClient: APIClientLike | null = null;

export function setCollabOpsApiClient(client: APIClientLike | null): void {
  activeCollabClient = client;
}

export function getCollabOpsApiClient(): APIClientLike | null {
  return activeCollabClient;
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

export function useCollabOpsAuth(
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
      setCollabOpsApiClient(resolvedClient);
    }
  }, [resolvedClient]);

  return resolvedClient;
}

function getAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  const authApi = (
    activeCollabClient as unknown as {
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
    const role = window.localStorage.getItem('NOCOBASE_ROLE');
    if (role) headers['X-Role'] = role;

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

function extractApiError(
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
    `COLLAB_OPS_HTTP_${status}`;
  const message =
    (typeof nested?.message === 'string' && nested.message) ||
    (typeof obj?.message === 'string' && obj.message) ||
    (typeof firstNb?.message === 'string' && firstNb.message) ||
    fallbackMessage;
  let details: Record<string, unknown> | undefined =
    (nested?.details && typeof nested.details === 'object' ? nested.details : undefined) ??
    (obj?.details && typeof obj.details === 'object' ? obj.details : undefined);

  if (!details) {
    const source = nested ?? obj;
    if (source && typeof source === 'object') {
      const extracted: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(source)) {
        if (k === 'code' || k === 'message' || k === 'error' || k === 'errors') continue;
        extracted[k] = v;
      }
      if (Object.keys(extracted).length > 0) {
        details = extracted;
      }
    }
  }

  return { code, message, details };
}

async function requestCollabOps<T>(options: {
  action: string;
  method?: 'GET' | 'POST';
  params?: Record<string, unknown>;
  data?: unknown;
}): Promise<T> {
  const method = options.method ?? 'GET';
  const actionUrl = `rdWorkbench:${options.action}`;

  if (activeCollabClient && typeof activeCollabClient.request === 'function') {
    try {
      const res = await activeCollabClient.request({
        url: actionUrl,
        method: method.toLowerCase(),
        params: options.params,
        data: options.data,
      });
      return unwrapResponseData<T>(res.data);
    } catch (err: any) {
      if (canceled(err)) throw err;
      const status = Number(err?.response?.status ?? err?.status ?? 500);
      const { code, message, details } = extractApiError(
        status,
        err?.response?.data,
        err?.message || `请求失败 (${status})`,
      );
      throw new CollabOpsApiError(status, code, message, details);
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
    ...getAuthHeaders(),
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
    const { code, message, details } = extractApiError(
      response.status,
      raw,
      `请求失败 (${response.status})`,
    );
    throw new CollabOpsApiError(response.status, code, message, details);
  }
  return unwrapResponseData<T>(raw);
}

// ==================== Collab-Ops API Functions ====================

export function fetchCommentsApi(
  params: Partial<CommentListRequest> & Pick<CommentListRequest, 'entityType' | 'entityId'>,
): Promise<CommentListResponse> {
  return requestCollabOps<CommentListResponse>({
    action: 'commentsList',
    method: 'GET',
    params,
  });
}

export function createCommentApi(
  input: Omit<CommentCreateRequest, 'mentions'> & {
    mentions?: CommentCreateRequest['mentions'];
  },
): Promise<CommentCreateResponse> {
  return requestCollabOps<CommentCreateResponse>({
    action: 'commentsCreate',
    method: 'POST',
    data: input,
  });
}

export function deleteCommentApi(id: number): Promise<CommentDeleteResponse> {
  return requestCollabOps<CommentDeleteResponse>({
    action: 'commentsDelete',
    method: 'POST',
    data: { id },
  });
}

export function runEscalationScanApi(
  input: Partial<EscalationScanRequest> = { dryRun: true },
): Promise<EscalationScanSummary> {
  return requestCollabOps<EscalationScanSummary>({
    action: 'escalationScanRun',
    method: 'POST',
    data: { dryRun: true, ...input },
  });
}

export function fetchEscalationLogsApi(
  params: Partial<EscalationLogsListRequest> = {},
): Promise<EscalationLogsListResponse> {
  return requestCollabOps<EscalationLogsListResponse>({
    action: 'escalationLogsList',
    method: 'GET',
    params,
  });
}

registerTransport(setCollabOpsApiClient);
